/**
 * Roles people give themselves: /playtest puts them in the playtest queue and
 * /color gives their name a color. Running the same one again takes the role
 * off, and another color replaces the one they have. The roles are one
 * server's, by ID, so the commands give nothing in any other.
 *
 * Giving out roles takes the bot's token (DISCORD_BOT_TOKEN), the bot in the
 * server with Manage Roles, and the bot's own role above the ones it gives.
 * Anyone can run the commands, so a role that has come to moderate isn't given.
 * Each user gets a few /color changes an hour (color-limit.ts).
 */
import {
  COLOR_CHANGES,
  releaseChange,
  takeChange,
  type ColorLimiterNamespace,
} from "./color-limit.js";
import {
  API,
  editOriginal,
  EPHEMERAL,
  optionValue,
  ResponseType,
  type Interaction,
  type InteractionResponse,
} from "./discord.js";

export const PLAYTEST_COMMAND = "playtest";
export const COLOR_COMMAND = "color";

export const PLAYTEST_ROLE = "1577766217689595904";

/** /color's choices, in the order Discord lists them, and the role of each. */
export const COLOR_ROLES = new Map([
  ["red", "1577772637881376819"],
  ["orange", "1577772471862427709"],
  ["yellow", "1577772393970147348"],
  ["green", "1577772075458760724"],
  ["blue", "1577771816171208735"],
  ["white", "1577771586247983164"],
  ["purple", "1577770922490724383"],
]);

/** Permissions that moderate or run a server: a role with any isn't given out. */
const MODERATING = [
  1n << 1n, // Kick Members
  1n << 2n, // Ban Members
  1n << 3n, // Administrator
  1n << 4n, // Manage Channels
  1n << 5n, // Manage Server
  1n << 7n, // View Audit Log
  1n << 13n, // Manage Messages
  1n << 17n, // Mention @everyone, @here and All Roles
  1n << 22n, // Mute Members
  1n << 23n, // Deafen Members
  1n << 24n, // Move Members
  1n << 27n, // Manage Nicknames
  1n << 28n, // Manage Roles
  1n << 29n, // Manage Webhooks
  1n << 30n, // Manage Expressions
  1n << 33n, // Manage Events
  1n << 34n, // Manage Threads
  1n << 40n, // Timeout Members
  1n << 51n, // Pin Messages
].reduce((all, p) => all | p, 0n);

const NOT_SET_UP = "I can't give out roles yet: my bot token isn't set.";
const NOT_IN_SERVER =
  "I can't see this server's roles. Invite me with the bot scope and the Manage Roles permission.";
const CANT_GIVE =
  "I can't change that role. A moderator needs to give me Manage Roles and move my role above it.";
const FAILED = "Discord didn't take that. Try again in a moment.";
const BAD_TOKEN = "Discord doesn't accept my bot token. Whoever runs me needs to replace it.";
const NO_ROLE = "This server doesn't have that role.";
const UNSURE = "I can't tell whether that worked. Check your roles before you try again.";

/** How long a command's requests may take: a Worker gets 30 seconds after its reply. */
const CHANGE_MS = 15_000;
/** How long after that it may still check what a change that got no answer did. */
const CHECK_MS = 5_000;
/** The waits before trying again to send a command's answer. */
const ANSWER_RETRIES_MS = [500, 1000, 2000];

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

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

/** A change got no answer, and neither did asking what it did. */
class Unsure extends Error {}

/** What to tell the user about a failed change; the unexpected ones are logged. */
function trouble(e: unknown): string {
  if (e instanceof DiscordError) {
    if (e.code === ErrorCode.UnknownRole) return NO_ROLE;
    if (e.code === ErrorCode.UnknownGuild || e.code === ErrorCode.MissingAccess)
      return NOT_IN_SERVER;
    if (e.status === 403) return CANT_GIVE;
  }
  console.error("roles:", e instanceof Error ? e.message : e);
  if (e instanceof Unsure) return UNSURE;
  return e instanceof DiscordError && e.status === 401 ? BAD_TOKEN : FAILED;
}

/** A request with the bot's token, waiting out rate limits that end by `deadline`. */
async function asBot(
  method: "GET" | "PUT" | "DELETE",
  path: string,
  reason: string,
  token: string,
  deadline: number,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const res = await fetcher(`${API}${path}`, {
    method,
    // The reason is what the server's audit log says about the change.
    headers: { authorization: `Bot ${token}`, "x-audit-log-reason": reason },
    signal: AbortSignal.timeout(Math.max(0, deadline - Date.now())),
  });
  if (res.ok) return res;
  const body = (await res.json().catch(() => null)) as { code?: number } | null;
  if (res.status === 429) {
    const wait = (Number(res.headers.get("retry-after")) || 1) * 1000;
    if (Date.now() + wait < deadline) {
      await sleep(wait);
      return asBot(method, path, reason, token, deadline, fetcher);
    }
  }
  throw new DiscordError(res.status, body?.code);
}

/**
 * Sends a command's answer. It can get to Discord before the deferred reply it
 * edits, which Discord then doesn't know yet, so it's tried again.
 */
async function answer(
  interaction: Interaction,
  content: string,
  fetcher?: typeof fetch,
): Promise<void> {
  for (const wait of [...ANSWER_RETRIES_MS, null]) {
    try {
      return await editOriginal(interaction, { content }, fetcher);
    } catch (e) {
      if (wait === null)
        console.error("roles: answer not sent:", e instanceof Error ? e.message : e);
      else await sleep(wait);
    }
  }
}

const onlyYou = (content: string): InteractionResponse => ({
  type: ResponseType.ChannelMessage,
  data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } },
});

/**
 * The reply to /playtest or /color, or null for any other command. It's
 * deferred, since it takes a request or more to Discord, and only the one who
 * ran the command sees it.
 */
export function roleCommand(
  interaction: Interaction,
  token: string | undefined,
  colorLimiter: ColorLimiterNamespace | undefined,
  waitUntil: (work: Promise<unknown>) => void,
  fetcher?: typeof fetch,
): InteractionResponse | null {
  const name = interaction.data?.name;
  if (name !== PLAYTEST_COMMAND && name !== COLOR_COMMAND) return null;
  const role =
    name === PLAYTEST_COMMAND
      ? PLAYTEST_ROLE
      : COLOR_ROLES.get(optionValue(interaction, "color") ?? "");
  if (!role) return onlyYou(`Pick a color: ${[...COLOR_ROLES.keys()].join(", ")}.`);
  const { guild_id: guildId, member } = interaction;
  if (!guildId || !member) return onlyYou("That only works in a server.");
  if (!token) return onlyYou(NOT_SET_UP);

  const colors = name === COLOR_COMMAND ? [...COLOR_ROLES.values()] : [];
  const otherColors = (roles: string[]) => colors.filter((r) => r !== role && roles.includes(r));
  const has = member.roles ?? [];
  // With another color still on, a swap was cut short: finish it.
  const takeOff = has.includes(role) && otherColors(has).length === 0;
  // Only a new color counts: taking one off or finishing a swap is never turned away.
  const limiter = name === COLOR_COMMAND && !has.includes(role) ? colorLimiter : undefined;
  /** Whether this gave a color they didn't have, or may have. */
  let gave = false;

  const change = async (): Promise<string> => {
    const deadline = Date.now() + CHANGE_MS;
    const memberPath = `/guilds/${guildId}/members/${member.user.id}`;
    const send = (method: "GET" | "PUT" | "DELETE", path: string, by = deadline) =>
      asBot(method, path, `Ran /${name}`, token, by, fetcher);
    const rolesNow = async (by?: number) =>
      ((await (await send("GET", memberPath, by)).json()) as { roles: string[] }).roles;
    const setRole = async (id: string, on: boolean) => {
      try {
        await send(on ? "PUT" : "DELETE", `${memberPath}/roles/${id}`);
      } catch (e) {
        if (e instanceof DiscordError && e.status < 500) throw e;
        // No answer, but Discord may have made the change, and "try again" would undo it.
        const roles = await rolesNow(deadline + CHECK_MS).catch(() => {
          throw new Unsure(e instanceof Error ? e.message : String(e));
        });
        if (roles.includes(id) !== on) throw e;
      }
    };

    try {
      if (takeOff) {
        await setRole(role, false);
        return `You no longer have <@&${role}>.`;
      }
      const res = await send("GET", `/guilds/${guildId}/roles`);
      const found = ((await res.json()) as { id: string; permissions: string }[]).find(
        (r) => r.id === role,
      );
      if (!found) return NO_ROLE;
      if (BigInt(found.permissions) & MODERATING)
        return `I can't give out <@&${role}>: it has moderator permissions.`;
      // Sent twice, the first may have given it by now, and that one counts.
      const isNew = !!limiter && !(await rolesNow()).includes(role);
      // The new color first: if it can't be given, the old one stays.
      try {
        await setRole(role, true);
        gave = isNew;
      } catch (e) {
        gave = isNew && e instanceof Unsure;
        throw e;
      }
    } catch (e) {
      return trouble(e);
    }
    try {
      // Read again, since another /color may have given one after this was sent.
      if (colors.length)
        for (const other of otherColors(await rolesNow())) await setRole(other, false);
    } catch (e) {
      return `You now have <@&${role}>, but another color may still be on. ${trouble(e)}`;
    }
    return `You now have <@&${role}>. Run the same command again to take it off.`;
  };

  const reply = (said: string) => answer(interaction, said, fetcher);
  /** Makes the change if the user has one left this hour. One that isn't made doesn't count. */
  const run = async (): Promise<void> => {
    if (!limiter) return reply(await change());
    const user = member.user.id;
    // A limiter that's down shouldn't take /color with it.
    const failed = (e: unknown) =>
      console.error("roles: color limiter:", e instanceof Error ? e.message : e);
    const taken = await takeChange(limiter, user).catch(failed);
    if (taken && "retryAt" in taken) {
      // Discord shows the time as "in 12 minutes", and keeps it current.
      const at = Math.ceil(taken.retryAt / 1000);
      return reply(
        `You can change your color ${COLOR_CHANGES} times an hour. Try again <t:${at}:R>.`,
      );
    }
    const said = await change();
    await Promise.all([
      reply(said),
      taken && !gave ? releaseChange(limiter, user, taken.at).catch(failed) : undefined,
    ]);
  };
  waitUntil(run());
  return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
}
