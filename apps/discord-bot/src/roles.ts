/**
 * Role prompts: /roles posts a message with a button per role, and pressing
 * one gives the presser that role, or takes it back. The button's custom_id
 * holds the role, so there's nothing to store and prompts outlive deploys.
 *
 * Giving out roles takes the bot's token (DISCORD_BOT_TOKEN), the bot in the
 * server with Manage Roles, and the bot's own role above the ones it gives.
 *
 * A prompt gives its roles to anyone who can see it, so /roles only takes a
 * role its author could give by hand, and never one that moderates. That is
 * worked out from the server's roles: the permissions Discord sends with an
 * interaction are the channel's, where the Manage Roles bit only means
 * "Manage Permissions" of that channel.
 */
import {
  API,
  ButtonStyle,
  clip,
  ComponentType,
  editOriginal,
  EPHEMERAL,
  LIMITS,
  optionValue,
  ResponseType,
  userOf,
  type Interaction,
  type InteractionResponse,
  type MessageData,
} from "./discord.js";

export const ROLES_COMMAND = "roles";

/** /roles' role options: one row of buttons. The first is required. */
export const ROLE_OPTIONS = ["role", "role2", "role3", "role4", "role5"] as const;

const ADMINISTRATOR = 1n << 3n;
export const MANAGE_ROLES = 1n << 28n;

/** Permissions that moderate or run a server: a role with any isn't given out. */
const MODERATING = [
  1n << 1n, // Kick Members
  1n << 2n, // Ban Members
  ADMINISTRATOR,
  1n << 4n, // Manage Channels
  1n << 5n, // Manage Server
  1n << 7n, // View Audit Log
  1n << 13n, // Manage Messages
  1n << 17n, // Mention @everyone, @here and All Roles
  1n << 22n, // Mute Members
  1n << 23n, // Deafen Members
  1n << 24n, // Move Members
  1n << 27n, // Manage Nicknames
  MANAGE_ROLES,
  1n << 29n, // Manage Webhooks
  1n << 30n, // Manage Expressions
  1n << 33n, // Manage Events
  1n << 34n, // Manage Threads
  1n << 40n, // Timeout Members
  1n << 51n, // Pin Messages
].reduce((all, p) => all | p, 0n);

const DEFAULT_MESSAGE = "Press a button to get its role. Press it again to take it off.";
const NOT_SET_UP = "I can't give out roles yet: my bot token isn't set.";
const NOT_IN_SERVER =
  "I can't see this server's roles. Invite me with the bot scope and the Manage Roles permission.";
const CANT_GIVE =
  "I can't change that role. A moderator needs to give me Manage Roles and move my role above it.";
const FAILED = "Discord didn't answer that. Try again in a moment.";
const BAD_TOKEN = "Discord doesn't accept my bot token. Whoever runs me needs to replace it.";
const GONE = "That role is gone.";
const UNSURE = "I can't tell whether that worked. Check your roles before you press it again.";

/** How long a press's requests may take: a Worker gets 30 seconds after its reply. */
const PRESS_MS = 15_000;
/** How long to then check what a change that got no answer did. */
const CHECK_MS = 5_000;
/** The waits before trying again to send a press's answer. */
const ANSWER_RETRIES_MS = [500, 1000, 2000];

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A button's custom_id: `role:<role id>`. */
const buttonId = (role: string) => `role:${role}`;

interface Role {
  id: string;
  name: string;
  /** A bit set, as a decimal string. */
  permissions: string;
  position: number;
  /** An integration's: a bot's own role, or the boosters'. */
  managed: boolean;
}

interface Guild {
  id: string;
  owner_id: string;
  roles: Role[];
}

/** Discord's error codes that say what a 403 or 404 is about. */
const ErrorCode = { UnknownGuild: 10004, UnknownRole: 10011, MissingAccess: 50001 } as const;

/** Discord answered a request with an error status, and maybe its own code. */
class DiscordError extends Error {
  constructor(
    readonly status: number,
    readonly code?: number,
  ) {
    super(`Discord answered ${status} (code ${code ?? "none"})`);
  }
}

/** What to tell the user about a failed request; the unexpected ones are logged. */
function trouble(e: unknown): string {
  if (e instanceof DiscordError) {
    if (e.code === ErrorCode.UnknownRole) return GONE;
    if (e.code === ErrorCode.UnknownGuild || e.code === ErrorCode.MissingAccess)
      return NOT_IN_SERVER;
    if (e.status === 403) return CANT_GIVE;
  }
  console.error("roles:", e instanceof Error ? e.message : e);
  return e instanceof DiscordError && e.status === 401 ? BAD_TOKEN : FAILED;
}

/** A request with the bot's token, waiting out rate limits that end by `deadline`. */
async function asBot(
  token: string,
  method: string,
  path: string,
  deadline: number,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const res = await fetcher(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bot ${token}`,
      // What the server's audit log says about a role given or taken.
      ...(method === "GET" ? {} : { "x-audit-log-reason": "Pressed a role button" }),
    },
    signal: AbortSignal.timeout(Math.max(0, deadline - Date.now())),
  });
  if (res.ok) return res;
  const body = (await res.json().catch(() => null)) as { code?: number } | null;
  if (res.status === 429) {
    const wait = (Number(res.headers.get("retry-after")) || 1) * 1000;
    if (Date.now() + wait < deadline) {
      await sleep(wait);
      return asBot(token, method, path, deadline, fetcher);
    }
  }
  throw new DiscordError(res.status, body?.code);
}

type Rank = Pick<Role, "id" | "position">;

/** Whether `a` is above `b` in the server's roles: at one position, the lower ID is. */
const outranks = (a: Rank, b: Rank) =>
  a.position > b.position || (a.position === b.position && BigInt(a.id) < BigInt(b.id));

/** What a member may do with roles in the server, from the roles they have. */
function standing(
  guild: Guild,
  userId: string,
  roleIds: readonly string[],
): { managesRoles: boolean; top: Rank } {
  if (userId === guild.owner_id)
    return { managesRoles: true, top: { id: guild.id, position: Infinity } };
  // Everyone has @everyone, whose ID is the server's.
  const roles = guild.roles.filter((r) => r.id === guild.id || roleIds.includes(r.id));
  const permissions = roles.reduce((all, r) => all | BigInt(r.permissions), 0n);
  return {
    managesRoles: (permissions & (ADMINISTRATOR | MANAGE_ROLES)) !== 0n,
    top: roles.reduce<Rank>((top, r) => (outranks(r, top) ? r : top), {
      id: guild.id,
      position: 0,
    }),
  };
}

/** Why a role is never given out by a button, or null. */
function unfit(guild: Guild, role: Role): string | null {
  if (role.id === guild.id) return "everyone has it already";
  if (role.managed) return "it belongs to a bot or an integration";
  if (BigInt(role.permissions) & MODERATING) return "it has moderator permissions";
  return null;
}

const say = (content: string): MessageData => ({ content, allowed_mentions: { parse: [] } });

const onlyYou = (content: string): InteractionResponse => ({
  type: ResponseType.ChannelMessage,
  data: { ...say(content), flags: EPHEMERAL },
});

/** /roles: the prompt, or (only to who asked) why not. */
export async function rolesPrompt(
  interaction: Interaction,
  token: string | undefined,
  fetcher?: typeof fetch,
): Promise<InteractionResponse> {
  const { guild_id: guildId, member, application_id: botId } = interaction;
  if (!guildId || !member) return onlyYou("Role prompts only work in a server.");
  if (!token) return onlyYou(NOT_SET_UP);

  let guild: Guild;
  let bot: { roles: string[] };
  // Discord waits 3 seconds for the reply.
  const deadline = Date.now() + 2000;
  try {
    // A bot's user ID is its application's.
    [guild, bot] = await Promise.all([
      asBot(token, "GET", `/guilds/${guildId}`, deadline, fetcher).then(
        (r) => r.json() as Promise<Guild>,
      ),
      asBot(token, "GET", `/guilds/${guildId}/members/${botId}`, deadline, fetcher).then(
        (r) => r.json() as Promise<{ roles: string[] }>,
      ),
    ]);
  } catch (e) {
    const missing = e instanceof DiscordError && (e.status === 403 || e.status === 404);
    return onlyYou(missing ? NOT_IN_SERVER : trouble(e));
  }

  const author = standing(guild, member.user.id, member.roles ?? []);
  if (!author.managesRoles) return onlyYou("You need the Manage Roles permission for that.");
  const me = standing(guild, botId, bot.roles);
  if (!me.managesRoles) return onlyYou("I need the Manage Roles permission for that.");

  const ids = new Set(ROLE_OPTIONS.flatMap((o) => optionValue(interaction, o) ?? []));
  const roles: Role[] = [];
  const problems: string[] = [];
  for (const id of ids) {
    const role = guild.roles.find((r) => r.id === id);
    if (!role) {
      problems.push("One of those roles is gone.");
      continue;
    }
    const why =
      unfit(guild, role) ??
      (outranks(author.top, role) ? null : "it isn't below your highest role") ??
      (outranks(me.top, role) ? null : "it isn't below my highest role (Server Settings > Roles)");
    if (why) problems.push(`I can't give out <@&${id}>: ${why}.`);
    else roles.push(role);
  }
  if (problems.length) return onlyYou(problems.join("\n"));
  if (!roles.length) return onlyYou("Pick at least one role.");

  return {
    type: ResponseType.ChannelMessage,
    data: {
      ...say(optionValue(interaction, "message")?.trim() || DEFAULT_MESSAGE),
      components: [
        {
          type: ComponentType.ActionRow,
          components: roles.map((r) => ({
            type: ComponentType.Button,
            style: ButtonStyle.Secondary,
            label: clip(r.name, LIMITS.buttonLabel),
            custom_id: buttonId(r.id),
          })),
        },
      ],
    },
  };
}

/** Gives the presser the role, or takes it back, and says which. */
async function toggle(
  guildId: string,
  userId: string,
  roleId: string,
  has: boolean,
  token: string,
  fetcher?: typeof fetch,
): Promise<string> {
  const deadline = Date.now() + PRESS_MS;
  const member = `/guilds/${guildId}/members/${userId}`;
  const done = has ? `You no longer have <@&${roleId}>.` : `You now have <@&${roleId}>.`;
  try {
    if (!has) {
      // The role may have changed since the prompt was posted.
      const res = await asBot(token, "GET", `/guilds/${guildId}`, deadline, fetcher);
      const guild = (await res.json()) as Guild;
      const role = guild.roles.find((r) => r.id === roleId);
      if (!role) return GONE;
      const why = unfit(guild, role);
      if (why) return `I can't give out <@&${roleId}>: ${why}.`;
    }
  } catch (e) {
    return trouble(e);
  }
  try {
    await asBot(token, has ? "DELETE" : "PUT", `${member}/roles/${roleId}`, deadline, fetcher);
    return done;
  } catch (e) {
    const said = trouble(e);
    if (e instanceof DiscordError && e.status < 500) return said;
    // No answer, but Discord may have made the change, and "try again" would undo it.
    try {
      const res = await asBot(token, "GET", member, Date.now() + CHECK_MS, fetcher);
      const { roles } = (await res.json()) as { roles: string[] };
      return roles.includes(roleId) === has ? said : done;
    } catch {
      return UNSURE;
    }
  }
}

/**
 * Sends a press's answer. It can get to Discord before the deferred reply it
 * edits, which Discord then doesn't know yet, so it's tried again.
 */
async function answer(
  interaction: Interaction,
  said: string,
  fetcher?: typeof fetch,
): Promise<void> {
  for (const wait of [...ANSWER_RETRIES_MS, null]) {
    try {
      return await editOriginal(interaction, say(said), fetcher);
    } catch (e) {
      if (wait === null)
        console.error("roles: answer not sent:", e instanceof Error ? e.message : e);
      else await sleep(wait);
    }
  }
}

/**
 * The reply to a press of a role button, or null for any other interaction.
 * It's deferred, since it takes a request or two to Discord, and only the
 * presser sees it.
 */
export function rolePress(
  interaction: Interaction,
  token: string | undefined,
  waitUntil: (work: Promise<unknown>) => void,
  fetcher?: typeof fetch,
): InteractionResponse | null {
  const role = /^role:(\d+)$/.exec(interaction.data?.custom_id ?? "")?.[1];
  if (!role) return null;
  const user = userOf(interaction);
  if (!interaction.guild_id || !user) return onlyYou("Role buttons only work in a server.");
  if (!token) return onlyYou(NOT_SET_UP);
  const has = interaction.member?.roles?.includes(role) ?? false;
  waitUntil(
    toggle(interaction.guild_id, user.id, role, has, token, fetcher).then((said) =>
      answer(interaction, said, fetcher),
    ),
  );
  return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
}
