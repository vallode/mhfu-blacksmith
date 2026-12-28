/**
 * Live roles: roles in the Discord server for players who link a Whetstone
 * hunter (link.ts, docs/account-linking.md).
 *
 * - Linked Hunter (LINKED_ROLE_ID): every account with a linked hunter.
 * - Online: In-game (ONLINE_ROLE_ID): while a linked hunter is on the ad hoc
 *   server, unless the account turned it off with /liveroles (on by default
 *   for now). That choice is kept on the server (apps/adhoc-server/src/live.ts),
 *   so the server never tells the bot about an account that turned it off.
 *
 * Every minute the cron asks the server who should have which (its signed
 * /linked and /online) and compares that with what it gave last time, which
 * it keeps in the STATUS_MESSAGE Durable Object: only the differences go to
 * Discord, at most MAX_CHANGES a run, the rest the next minute. A change that
 * fails isn't remembered as made, so it's tried again the next minute; a
 * missing permission, a role above the bot's, a bad token or a rate limit
 * ends the run there. Nothing is recorded that didn't happen, so the roles
 * catch up with the server on their own once it's fixed.
 *
 * Discord takes every role off a member who leaves, so each run also looks up
 * MEMBER_CHECKS of the accounts with roles: one that left, or joined again
 * since, is forgotten and given its roles afresh.
 *
 * Every role is optional, and LIVE_ROLES_GUILD_ID names the server they're
 * in; without it, or the bot token, or the API secret, the cron gives none.
 */
import {
  API,
  editOriginal,
  EPHEMERAL,
  InteractionType,
  optionValue,
  ResponseType,
  userOf,
  type Interaction,
  type InteractionResponse,
} from "./discord.js";
import { callServer, type LinkEnv } from "./link.js";

export const LIVE_ROLES_COMMAND = "liveroles";

export interface LiveRolesEnv extends LinkEnv {
  DISCORD_BOT_TOKEN?: string;
  /** The Discord server the roles are in. */
  LIVE_ROLES_GUILD_ID?: string;
  LINKED_ROLE_ID?: string;
  ONLINE_ROLE_ID?: string;
}

/** The roles set up, by what each is for. */
export interface LiveRoles {
  guild: string;
  token: string;
  linked?: string;
  online?: string;
}

const isSnowflake = (v: string | undefined): v is string => !!v && /^\d{1,24}$/.test(v);

/** The roles the env sets up, or undefined when it gives none. */
export function liveRoles(env: LiveRolesEnv): LiveRoles | undefined {
  const guild = env.LIVE_ROLES_GUILD_ID;
  const token = env.DISCORD_BOT_TOKEN;
  if (!isSnowflake(guild) || !token || !env.ADHOC_API_SECRET) return undefined;
  const id = (v: string | undefined) => (isSnowflake(v) ? v : undefined);
  const roles: LiveRoles = {
    guild,
    token,
    linked: id(env.LINKED_ROLE_ID),
    online: id(env.ONLINE_ROLE_ID),
  };
  return roles.linked || roles.online ? roles : undefined;
}

/** The roles that follow whether players are online, set up or not. */
const presenceRoles = (r: LiveRoles) => [r.online].filter(isSnowflake);
const accountRoles = (r: LiveRoles) => [r.linked].filter(isSnowflake);

/** A linked account, from /linked (which also says when it linked, unused here). */
export interface Account {
  discordId: string;
}

/** An account online that didn't opt out, from /online (which also says where, unused here). */
export interface Place {
  discordId: string;
}

/** Who has which roles: user ID → role IDs. */
export type Holders = Record<string, string[]>;

/** What the cron keeps between runs. */
export interface LiveState {
  /** The roles it gave (or found given) and hasn't taken off. */
  given: Holders;
  /** When the server last said who's online, ms. */
  onlineAt?: number;
  /**
   * Users Discord said aren't in the server when given a role, and when (ms):
   * nothing is given them until ABSENT_MS has passed, then it's tried again,
   * so someone who links before joining gets their roles within the hour.
   */
  absent?: Record<string, number>;
  /** When each account with roles joined the Discord server, as last looked up. */
  joined?: Record<string, string>;
  /** The account looked up last: the next run goes on after it. */
  checked?: string;
}

/** Changes to Discord a run makes at most; the rest wait for the next minute. */
export const MAX_CHANGES = 20;
/**
 * How long the server may not answer before the presence roles come off:
 * long enough that a blip changes nothing, short enough that no one stays
 * "Online" for long on a server that's down.
 */
export const STALE_MS = 10 * 60 * 1000;
/** The longest wait for a rate limit's bucket to fill again within a run. */
const MAX_WAIT_MS = 5000;
/**
 * How long a run may take: well inside the cron's minute, so runs never
 * overlap (two would load the same state and the last to save would win).
 */
export const RUN_BUDGET_MS = 40_000;
/** Accounts with roles a run looks up, to see whether they left or rejoined. */
export const MEMBER_CHECKS = 5;
/** How long before a user who wasn't in the server is given roles again. */
export const ABSENT_MS = 60 * 60 * 1000;

/** Who should have which role, from what the server said; undefined where it didn't answer. */
export function wanted(
  roles: LiveRoles,
  accounts: Account[] | undefined,
  online: Place[] | undefined,
  state: LiveState,
  now: number,
): Holders {
  const out = new Map<string, Set<string>>();
  const give = (user: string, role: string | undefined) => {
    if (!role) return;
    let set = out.get(user);
    if (!set) out.set(user, (set = new Set()));
    set.add(role);
  };
  /** Keeps these roles as they are, for lack of anything better to go on. */
  const keep = (kept: string[]) => {
    for (const [user, has] of Object.entries(state.given))
      for (const role of has) if (kept.includes(role)) give(user, role);
  };
  if (accounts) {
    for (const a of accounts) give(a.discordId, roles.linked);
  } else keep(accountRoles(roles));
  if (online) {
    for (const p of online) give(p.discordId, roles.online);
  } else if (state.onlineAt !== undefined && now - state.onlineAt < STALE_MS) {
    keep(presenceRoles(roles));
  }
  return Object.fromEntries([...out].map(([user, set]) => [user, [...set]]));
}

export interface Change {
  user: string;
  role: string;
  on: boolean;
}

/**
 * What to change to go from `given` to `want`: presence roles first, since
 * they go stale in minutes, then taking off before giving.
 */
export function changes(roles: LiveRoles, given: Holders, want: Holders): Change[] {
  const out: Change[] = [];
  for (const user of new Set([...Object.keys(given), ...Object.keys(want)])) {
    const has = new Set(given[user] ?? []);
    const should = new Set(want[user] ?? []);
    for (const role of should) if (!has.has(role)) out.push({ user, role, on: true });
    for (const role of has) if (!should.has(role)) out.push({ user, role, on: false });
  }
  const presence = new Set(presenceRoles(roles));
  const rank = (c: Change) => (presence.has(c.role) ? 0 : 2) + (c.on ? 1 : 0);
  return out.sort((a, b) => rank(a) - rank(b));
}

/** Discord's error codes the cron tells apart. */
const UNKNOWN_MEMBER = 10007;
const UNKNOWN_ROLE = 10011;

/** Why a run ended before its changes were made. */
export type Stopped =
  "forbidden" | "token" | "rate limit" | "time" | "no role" | "discord" | "unreachable";

/** Stops that are flow control, not failures: logged, not as errors. */
const ROUTINE: ReadonlySet<Stopped> = new Set(["rate limit", "time"]);

export interface SyncResult {
  made: Change[];
  /** Changes left for the next run. */
  left: number;
  stopped?: Stopped;
}

/** One change, as the Discord answer says it went. */
async function apply(
  roles: LiveRoles,
  change: Change,
  fetcher: typeof fetch,
): Promise<{ done: boolean; stopped?: Stopped; waitMs?: number; absent?: boolean }> {
  let res: Response;
  try {
    res = await fetcher(
      `${API}/guilds/${roles.guild}/members/${change.user}/roles/${change.role}`,
      {
        method: change.on ? "PUT" : "DELETE",
        headers: {
          authorization: `Bot ${roles.token}`,
          "x-audit-log-reason": change.on ? "Live roles: given" : "Live roles: taken off",
        },
        signal: AbortSignal.timeout(MAX_WAIT_MS),
      },
    );
  } catch {
    return { done: false, stopped: "unreachable" };
  }
  // The bucket is empty: wait for it if it's soon, or leave the rest for the next run.
  const remaining = res.headers.get("x-ratelimit-remaining");
  const resetMs = Number(res.headers.get("x-ratelimit-reset-after")) * 1000;
  const waitMs =
    remaining === "0" ? (resetMs > 0 && resetMs <= MAX_WAIT_MS ? resetMs : Infinity) : 0;
  if (res.ok) return { done: true, waitMs };
  const code = ((await res.json().catch(() => null)) as { code?: number } | null)?.code;
  // Not in the server (left, or never joined): nothing to take off; a role to
  // give isn't given, and is tried again once they may have joined.
  if (res.status === 404 && code === UNKNOWN_MEMBER)
    return change.on ? { done: false, absent: true, waitMs } : { done: true, waitMs };
  // A role that's gone is off everyone already; one to give that's gone is set up wrong.
  if (res.status === 404 && code === UNKNOWN_ROLE)
    return change.on ? { done: false, stopped: "no role" } : { done: true, waitMs };
  if (res.status === 401) return { done: false, stopped: "token" };
  // Missing Manage Roles, or the role is above the bot's own.
  if (res.status === 403) return { done: false, stopped: "forbidden" };
  if (res.status === 429) return { done: false, stopped: "rate limit" };
  return { done: false, stopped: "discord" };
}

/**
 * Looks up the next MEMBER_CHECKS accounts with roles and forgets the roles of
 * those who left the Discord server or joined again since, so the run gives
 * them afresh. An account looked up for the first time counts as rejoined if
 * it lacks Linked Hunter. Any answer but a member's ends the look-ups quietly:
 * the next run goes on from there.
 */
async function checkMembers(
  roles: LiveRoles,
  state: LiveState,
  now: number,
  fetcher: typeof fetch,
): Promise<void> {
  const users = Object.keys(state.given).sort();
  const joined = state.joined ?? {};
  for (const user of Object.keys(joined)) if (!(user in state.given)) delete joined[user];
  const from = users.findIndex((u) => u > (state.checked ?? ""));
  const next = from < 0 ? users : [...users.slice(from), ...users.slice(0, from)];
  for (const user of next.slice(0, MEMBER_CHECKS)) {
    let res: Response;
    let body: { code?: number; joined_at?: string | null; roles?: string[] } | null;
    try {
      res = await fetcher(`${API}/guilds/${roles.guild}/members/${user}`, {
        headers: { authorization: `Bot ${roles.token}` },
        signal: AbortSignal.timeout(MAX_WAIT_MS),
      });
      body = (await res.json()) as typeof body;
    } catch {
      break;
    }
    if (res.status === 404 && body?.code === UNKNOWN_MEMBER) {
      delete state.given[user];
      delete joined[user];
      (state.absent ??= {})[user] = now;
    } else if (res.ok && body?.joined_at && Array.isArray(body.roles)) {
      const known = joined[user];
      const lost =
        known === undefined
          ? !!roles.linked &&
            state.given[user]!.includes(roles.linked) &&
            !body.roles.includes(roles.linked)
          : known !== body.joined_at;
      if (lost) delete state.given[user];
      joined[user] = body.joined_at;
    } else break;
    state.checked = user;
    if (res.headers.get("x-ratelimit-remaining") === "0") break;
  }
  if (Object.keys(joined).length) state.joined = joined;
  else delete state.joined;
}

/** What the cron keeps, in the STATUS_MESSAGE Durable Object (adhoc-status.ts). */
export interface StateStore {
  load(): Promise<LiveState>;
  save(state: LiveState): Promise<void>;
}

/** A Durable Object of its own in the STATUS_MESSAGE namespace, named "live-roles". */
export function stateStore(namespace: {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(url: string, init?: RequestInit): Promise<Response> };
}): StateStore {
  const object = namespace.get(namespace.idFromName("live-roles"));
  const url = "https://status/live-roles";
  return {
    async load() {
      const text = await (await object.fetch(url)).text();
      try {
        const s = JSON.parse(text) as LiveState;
        if (s && typeof s.given === "object") return s;
      } catch {
        // Never saved.
      }
      return { given: {} };
    },
    async save(state) {
      await object.fetch(url, { method: "PUT", body: JSON.stringify(state) });
    },
  };
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** One cron run: asks the server, then gives and takes off what changed. */
export async function syncLiveRoles(
  env: LiveRolesEnv,
  store: StateStore,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
  clock: () => number = Date.now,
): Promise<SyncResult | undefined> {
  const started = clock();
  const roles = liveRoles(env);
  if (!roles) return undefined;
  const ask = <T>(path: string, pick: (r: T) => unknown) =>
    callServer<T>(env, path, {}, fetcher)
      .then(pick)
      .catch(() => undefined);
  const [accounts, online] = await Promise.all([
    accountRoles(roles).length
      ? ask<{ accounts: Account[] }>("/linked", (r) => valid(r.accounts, isAccount))
      : [],
    presenceRoles(roles).length
      ? ask<{ online: Place[] }>("/online", (r) => valid(r.online, isPlace))
      : [],
  ]);
  const state = await store.load();
  const before = JSON.stringify(state);
  if (online) state.onlineAt = now;
  await checkMembers(roles, state, now, fetcher);
  const absent = state.absent ?? {};
  for (const [user, at] of Object.entries(absent)) if (now - at >= ABSENT_MS) delete absent[user];
  const todo = changes(
    roles,
    state.given,
    wanted(roles, accounts as Account[] | undefined, online as Place[] | undefined, state, now),
  ).filter((c) => !(c.on && c.user in absent));
  const made: Change[] = [];
  let stopped: Stopped | undefined;
  const batch = todo.slice(0, MAX_CHANGES);
  let tried = 0;
  let skipped = 0;
  for (const change of batch) {
    if (clock() - started >= RUN_BUDGET_MS) {
      stopped = "time";
      break;
    }
    const result = await apply(roles, change, fetcher);
    tried++;
    if (result.absent) {
      absent[change.user] = now;
      skipped++;
    }
    if (result.done) {
      made.push(change);
      const has = new Set(state.given[change.user] ?? []);
      if (change.on) has.add(change.role);
      else has.delete(change.role);
      if (has.size) state.given[change.user] = [...has];
      else delete state.given[change.user];
    }
    if (result.stopped) {
      stopped = result.stopped;
      break;
    }
    // The last change of the run needs no wait for the next.
    if (tried === batch.length || !result.waitMs) continue;
    if (result.waitMs === Infinity) {
      stopped = "rate limit";
      break;
    }
    if (clock() - started + result.waitMs >= RUN_BUDGET_MS) {
      stopped = "time";
      break;
    }
    await sleep(result.waitMs);
  }
  if (Object.keys(absent).length) state.absent = absent;
  else delete state.absent;
  if (stopped) {
    const line = `live roles: stopped (${stopped}) after ${made.length} changes`;
    if (ROUTINE.has(stopped)) console.log(line);
    else console.error(line);
  }
  if (JSON.stringify(state) !== before) await store.save(state);
  return { made, left: todo.length - made.length - skipped, stopped };
}

const isAccount = (a: Account | Place) =>
  typeof a?.discordId === "string" && /^\d{1,24}$/.test(a.discordId);
const isPlace = isAccount;

/** The list if it's one of what's expected, all through, or undefined: a server that answers nonsense didn't answer. */
function valid<T>(list: T[] | undefined, ok: (item: T) => boolean): T[] | undefined {
  return Array.isArray(list) && list.every(ok) ? list : undefined;
}

const onlyYou = (content: string): InteractionResponse => ({
  type: ResponseType.ChannelMessage,
  data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } },
});

/** The roles /live-roles turns on, as mentions (shown, never pinged). */
function presenceList(roles: LiveRoles): string {
  return presenceRoles(roles)
    .map((r) => `<@&${r}>`)
    .join(", ");
}

/** /liveroles: turns them on or off (`show`), or says which they are. Undefined for anything else. */
export async function liveRolesInteraction(
  interaction: Interaction,
  env: LiveRolesEnv,
  waitUntil: (work: Promise<unknown>) => void,
  fetcher: typeof fetch = fetch,
): Promise<InteractionResponse | undefined> {
  if (
    interaction.type !== InteractionType.ApplicationCommand ||
    interaction.data?.name !== LIVE_ROLES_COMMAND
  )
    return undefined;
  const roles = liveRoles(env);
  if (!roles || !presenceRoles(roles).length) return onlyYou("Live roles aren't set up yet.");
  const user = userOf(interaction);
  if (!user) return onlyYou("I can't tell who you are.");
  if (env.LINK_LIMITER && !(await env.LINK_LIMITER.limit({ key: user.id })).success)
    return onlyYou("That's a lot at once. Try again in a minute.");
  const show = optionValue(interaction, "show");
  const on = show === "on" ? true : show === "off" ? false : undefined;

  const work = async (): Promise<string> => {
    const r = await callServer<{ on: boolean; linked: boolean }>(
      env,
      "/presence",
      { discordId: user.id, ...(on === undefined ? {} : { on }) },
      fetcher,
    );
    const list = presenceList(roles);
    if (!r.linked)
      return "Link a hunter first with `/link`: live roles follow your linked hunters.";
    if (on === true)
      return `Live roles are on. While a linked hunter is online you get ${list}. It changes within a minute.`;
    if (on === false)
      return "Live roles are off. Nothing says you're online, and the role comes off within a minute.";
    return r.on
      ? `Live roles are on: ${list}. \`/liveroles show:off\` turns them off.`
      : `Live roles are off. \`/liveroles show:on\` shows ${list} while you play.`;
  };
  waitUntil(
    work()
      .catch(() => "Whetstone's server isn't answering. Try again in a minute.")
      .then((content) => editOriginal(interaction, { content }, fetcher))
      .catch(() => {}),
  );
  return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
}
