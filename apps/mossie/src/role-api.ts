/**
 * The parts of Discord's role API that /color (roles.ts) and /pings
 * (pings.ts) share: requests with the bot's token that wait out rate limits,
 * what Discord's errors mean, and sending a deferred command's answer.
 */
import { API, editOriginal, type Interaction } from "./discord.js";

/** Permissions that moderate or run a server: a role with any isn't given out. */
export const MODERATING_PERMISSIONS = [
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

export const NOT_SET_UP = "I can't give out roles yet: my bot token isn't set.";
const NOT_IN_SERVER =
  "I can't see this server's roles. Invite me with the bot scope and the Manage Roles permission.";
const CANT_GIVE =
  "I can't change that role. A moderator needs to give me Manage Roles and move my role above it.";
const FAILED = "Discord didn't take that. Try again in a moment.";
const BAD_TOKEN = "Discord doesn't accept my bot token. Whoever runs me needs to replace it.";
const NO_ROLE = "This server doesn't have that role.";
const UNSURE = "I can't tell whether that worked. Check your roles before you try again.";

/** How long a command's requests may take: a Worker gets 30 seconds after its reply. */
export const CHANGE_MS = 15_000;
/** How long after that it may still check what a change that got no answer did. */
export const CHECK_MS = 5_000;
/** The waits before trying again to send a command's answer. */
const ANSWER_RETRIES_MS = [500, 1000, 2000];

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Discord's error codes that say what a 403 or 404 is about. */
const ErrorCode = { UnknownGuild: 10004, UnknownRole: 10011, MissingAccess: 50001 } as const;

/** Discord answered a request with an error status, and maybe its own code. */
export class DiscordError extends Error {
  constructor(
    readonly status: number,
    readonly code?: number,
  ) {
    super(`Discord answered ${status} (code ${code ?? "none"})`);
  }
}

/** A change got no answer, and neither did asking what it did. */
export class Unsure extends Error {}

/** What to tell the user about a failed change; the unexpected ones are logged. */
export function trouble(e: unknown): string {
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
export async function asBot(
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
export async function answer(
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
