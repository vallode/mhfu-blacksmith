/**
 * Roles people give themselves: /playtest puts them in the playtest queue and
 * /color gives their name a color. Running the same one again takes the role
 * off, and another color replaces the one they have. The roles are the
 * server's own, by ID, so the commands do nothing in any other server.
 *
 * Giving out roles takes the bot's token (DISCORD_BOT_TOKEN), the bot in the
 * server with Manage Roles, and the bot's own role above the ones it gives.
 */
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

/** What to tell the user about a failed change; the unexpected ones are logged. */
function trouble(e: unknown): string {
  if (e instanceof DiscordError) {
    if (e.code === ErrorCode.UnknownRole) return NO_ROLE;
    if (e.code === ErrorCode.UnknownGuild || e.code === ErrorCode.MissingAccess)
      return NOT_IN_SERVER;
    if (e.status === 403) return CANT_GIVE;
  }
  console.error("roles:", e instanceof Error ? e.message : e);
  // Without an answer Discord may have made the change, and the same command would undo it.
  if (!(e instanceof DiscordError) || e.status >= 500) return UNSURE;
  return e.status === 401 ? BAD_TOKEN : FAILED;
}

/** Gives (PUT) or takes (DELETE) a role, waiting out rate limits that end by `deadline`. */
async function changeRole(
  method: "PUT" | "DELETE",
  path: string,
  reason: string,
  token: string,
  deadline: number,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const res = await fetcher(`${API}${path}`, {
    method,
    // The reason is what the server's audit log says about the change.
    headers: { authorization: `Bot ${token}`, "x-audit-log-reason": reason },
    signal: AbortSignal.timeout(Math.max(0, deadline - Date.now())),
  });
  if (res.ok) return;
  const body = (await res.json().catch(() => null)) as { code?: number } | null;
  if (res.status === 429) {
    const wait = (Number(res.headers.get("retry-after")) || 1) * 1000;
    if (Date.now() + wait < deadline) {
      await sleep(wait);
      return changeRole(method, path, reason, token, deadline, fetcher);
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

  const has = new Set(member.roles);
  // The colors a new one replaces: a name shows only its highest role's.
  const others =
    name === COLOR_COMMAND ? [...COLOR_ROLES.values()].filter((r) => r !== role && has.has(r)) : [];
  // With another color still on, a swap was cut short: finish it.
  const takeOff = has.has(role) && others.length === 0;

  const change = async (): Promise<string> => {
    const deadline = Date.now() + CHANGE_MS;
    const send = (method: "PUT" | "DELETE", id: string) =>
      changeRole(
        method,
        `/guilds/${guildId}/members/${member.user.id}/roles/${id}`,
        `Ran /${name}`,
        token,
        deadline,
        fetcher,
      );
    try {
      if (takeOff) {
        await send("DELETE", role);
        return `You no longer have <@&${role}>.`;
      }
      // The new color first: if it can't be given, the old one stays.
      await send("PUT", role);
      for (const other of others) await send("DELETE", other);
      return `You now have <@&${role}>. Run the same command again to take it off.`;
    } catch (e) {
      return trouble(e);
    }
  };
  waitUntil(change().then((said) => answer(interaction, said, fetcher)));
  return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
}
