/**
 * Live roles: roles in the Discord server for players who link a Whetstone
 * hunter (link.ts, docs/account-linking.md).
 *
 * - Linked (LINKED_ROLE_ID): every account with a linked hunter.
 * - Early (EARLY_ROLE_ID): accounts whose earliest hunter still linked was
 *   linked before EARLY_BEFORE, a date: the first hunters to link.
 * - Online (ONLINE_ROLE_ID), In Pokke Village (VILLAGE_ROLE_ID) and In the
 *   Gathering Hall (HALL_ROLE_ID): while a linked hunter is on the ad hoc
 *   server, for accounts that turned them on with /liveroles. That choice is
 *   kept on the server (apps/adhoc-server/src/live.ts), so the server never
 *   tells the bot where anyone else is.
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
  EARLY_ROLE_ID?: string;
  /** Accounts linked before this date (ISO 8601, e.g. 2027-01-01) get EARLY_ROLE_ID. */
  EARLY_BEFORE?: string;
  ONLINE_ROLE_ID?: string;
  VILLAGE_ROLE_ID?: string;
  HALL_ROLE_ID?: string;
}

/** The roles set up, by what each is for. */
export interface LiveRoles {
  guild: string;
  token: string;
  linked?: string;
  early?: { role: string; before: number };
  online?: string;
  village?: string;
  hall?: string;
}

const isSnowflake = (v: string | undefined): v is string => !!v && /^\d{1,24}$/.test(v);

/** The roles the env sets up, or undefined when it gives none. */
export function liveRoles(env: LiveRolesEnv): LiveRoles | undefined {
  const guild = env.LIVE_ROLES_GUILD_ID;
  const token = env.DISCORD_BOT_TOKEN;
  if (!isSnowflake(guild) || !token || !env.ADHOC_API_SECRET) return undefined;
  const id = (v: string | undefined) => (isSnowflake(v) ? v : undefined);
  const before = env.EARLY_BEFORE ? Date.parse(env.EARLY_BEFORE) : NaN;
  const roles: LiveRoles = {
    guild,
    token,
    linked: id(env.LINKED_ROLE_ID),
    early:
      isSnowflake(env.EARLY_ROLE_ID) && Number.isFinite(before)
        ? { role: env.EARLY_ROLE_ID, before }
        : undefined,
    online: id(env.ONLINE_ROLE_ID),
    village: id(env.VILLAGE_ROLE_ID),
    hall: id(env.HALL_ROLE_ID),
  };
  return roles.linked || roles.early || presenceRoles(roles).length ? roles : undefined;
}

/** The roles that follow where players are, set up or not. */
const presenceRoles = (r: LiveRoles) => [r.online, r.village, r.hall].filter(isSnowflake);
const accountRoles = (r: LiveRoles) => [r.linked, r.early?.role].filter(isSnowflake);

export interface Account {
  discordId: string;
  since: number;
}

export interface Place {
  discordId: string;
  village: boolean;
  halls: number[];
}

/** Who has which roles: user ID → role IDs. */
export type Holders = Record<string, string[]>;

/** What the cron keeps between runs. */
export interface LiveState {
  /** The roles it gave (or found given) and hasn't taken off. */
  given: Holders;
  /** When the server last said who's online, ms. */
  onlineAt?: number;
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
    for (const a of accounts) {
      give(a.discordId, roles.linked);
      if (roles.early && a.since < roles.early.before) give(a.discordId, roles.early.role);
    }
  } else keep(accountRoles(roles));
  if (online) {
    for (const p of online) {
      give(p.discordId, roles.online);
      if (p.village) give(p.discordId, roles.village);
      if (p.halls.length) give(p.discordId, roles.hall);
    }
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
export type Stopped = "forbidden" | "token" | "rate limit" | "no role" | "discord" | "unreachable";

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
): Promise<{ done: boolean; stopped?: Stopped; waitMs?: number }> {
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
  // Not in the server (left, or never joined): nothing to give or take.
  if (res.status === 404 && code === UNKNOWN_MEMBER) return { done: true, waitMs };
  // A role that's gone is off everyone already; one to give that's gone is set up wrong.
  if (res.status === 404 && code === UNKNOWN_ROLE)
    return change.on ? { done: false, stopped: "no role" } : { done: true, waitMs };
  if (res.status === 401) return { done: false, stopped: "token" };
  // Missing Manage Roles, or the role is above the bot's own.
  if (res.status === 403) return { done: false, stopped: "forbidden" };
  if (res.status === 429) return { done: false, stopped: "rate limit" };
  return { done: false, stopped: "discord" };
}

/** What the cron keeps, in the STATUS_MESSAGE Durable Object (adhoc-status.ts). */
export interface StateStore {
  load(): Promise<LiveState>;
  save(state: LiveState): Promise<void>;
}

/** The binding as the status message's own (one object, its own key). */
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
): Promise<SyncResult | undefined> {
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
  const todo = changes(
    roles,
    state.given,
    wanted(roles, accounts as Account[] | undefined, online as Place[] | undefined, state, now),
  );
  const made: Change[] = [];
  let stopped: Stopped | undefined;
  for (const change of todo.slice(0, MAX_CHANGES)) {
    const result = await apply(roles, change, fetcher);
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
    if (result.waitMs === Infinity) {
      stopped = "rate limit";
      break;
    }
    if (result.waitMs) await sleep(result.waitMs);
  }
  if (stopped) console.error(`live roles: stopped (${stopped}) after ${made.length} changes`);
  if (JSON.stringify(state) !== before) await store.save(state);
  return { made, left: todo.length - made.length, stopped };
}

const isAccount = (a: Account) =>
  typeof a?.discordId === "string" && /^\d{1,24}$/.test(a.discordId) && Number.isFinite(a.since);
const isPlace = (p: Place) =>
  typeof p?.discordId === "string" &&
  /^\d{1,24}$/.test(p.discordId) &&
  typeof p.village === "boolean" &&
  Array.isArray(p.halls);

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
      return `Live roles are on. While a linked hunter is online you get ${list}. They change within a minute.`;
    if (on === false)
      return "Live roles are off. Nothing says where you are, and yours come off within a minute.";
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
