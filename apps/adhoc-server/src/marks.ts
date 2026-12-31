/**
 * Hunter marks: a small icon a Discord account has earned, which Whetstone
 * draws on its hunters' name tags: in the Online Gathering Hall in place of
 * the weapon icon, and in Pokke Village left of the name
 * (packages/whetstone/blob/hunter-marks.c).
 *
 * Marks belong to the Discord account, so every hunter linked to it shows
 * the account's mark, and all but Team are kept forever: an account keeps its marks
 * when it unlinks its last hunter, and has them again when it links another.
 * A mark's number is the disc's icon for it (packages/whetstone/assets/marks/).
 *
 * - Early Tester (1): every account that linked a hunter before
 *   `earlyTesterUntil`. Given as the link is made (`linked`), so linking the
 *   hunter again later, which stamps it anew, can't lose it; accounts that
 *   linked before marks existed get it on the first ask instead, from their
 *   hunters' link times, or as the server starts (server.ts). With no cutoff,
 *   every link is early. Playtesters who linked late, or not yet, get it from
 *   the bot's /mark, which knows them by their Discord role (`playtester`).
 * - Hall Regular (2): an account whose linked hunters have spent
 *   HALL_REGULAR_SECONDS between them in the Online Gathering Halls (stats.ts's
 *   hall time). Given on the first ask after that, which is in a hall, as
 *   hall time only grows there.
 * - Team (3): the accounts in `team` (TEAM_ACCOUNTS), and only while they're
 *   there: it says who a hunter really is, so it's never kept in the store.
 * - Bug Hunter (4): whoever reported a bug that was fixed, when a moderator says
 *   so to the bot, by closing the report as resolved or with /bughunter
 *   (`bugHunter`).
 *
 * An account shows the mark it chose (the bot's /mark, through api.ts's
 * /marks), or none; until it chooses, Team if it has it, else its lowest.
 *
 * The disc asks with a MARKS_ASK link packet (link.ts's header) to the
 * beacon, from a PDP socket of its own (MARKS_PORT), every few seconds. The
 * hub answers from the beacon with MARKS: who of those asked about has a
 * mark, by MAC.
 *
 * - In a hall the ask has no body: the whole hall, the asker too.
 * - In the village (HUB_GROUP), which holds far more hunters than a MARKS
 *   lists, the ask names the MACs whose tags the disc draws, and only those
 *   in the asker's group are answered. A village ask that names none goes
 *   unanswered.
 *
 *   MARKS_ASK  game    nothing, or count [1], 0 [3], then MAC [6] per hunter
 *   MARKS      server  count [1], 0 [3], then per hunter: MAC [6], mark [1], 0 [1]
 */

import { HEADER, LINK_MAGIC, type LinkStore, remember } from "./link.js";

/** The port the disc asks from, on the beacon's MAC: the Wardrobe's is 20102. */
export const MARKS_PORT = 20103;
export const MARKS_ASK = 11;
export const MARKS = 12;

export const EARLY_TESTER = 1;
export const HALL_REGULAR = 2;
export const TEAM = 3;
export const BUG_HUNTER = 4;
/** The end of 22 December 2026 (Pacific), before Whetstone's holiday beta: EARLY_TESTER_UNTIL's default. */
export const DEFAULT_EARLY_TESTER_UNTIL = "2026-12-23T00:00:00-08:00";
/** Hall time an account's hunters need for Hall Regular: 12 hours. */
export const HALL_REGULAR_SECONDS = 12 * 60 * 60;

/** The shortest time between two MARKS_ASKs the hub answers from one connection (the disc asks every 3 s). */
export const MARKS_ASK_GAP_MS = 1000;

/** Hunters listed in one MARKS, or asked about in one MARKS_ASK, at most: a hall room holds six. */
export const MARKS_MAX = 16;
const ENTRY = 8;
const MAC_BYTES = 6;

/** Where marks are kept: store.ts's SQLite file, or memory in the tests. */
export interface MarkStore {
  /** The account's marks, lowest first. */
  marks(discordId: string): number[];
  /** Gives the account a mark (again is no change). */
  give(discordId: string, mark: number, at: number): void;
  /** The mark the account chose to show, 0 for none; undefined when it hasn't chosen. */
  chosen(discordId: string): number | undefined;
  choose(discordId: string, mark: number, at: number): void;
  /** Calls `changed` with each account whose marks or choice change from here on (give, choose). */
  watch?(changed: (discordId: string) => void): void;
}

/** What an account's marks come to. */
interface Standing {
  marks: readonly number[];
  shown: number;
}

export interface MarksOptions {
  links: LinkStore;
  store: MarkStore;
  /** Accounts that first linked before this (ms) are Early Testers; undefined: all are. */
  earlyTesterUntil?: number;
  /** The Discord accounts with the Team mark. */
  team?: ReadonlySet<string>;
  /** A linked hunter's time in the halls, in seconds (stats.ts); none: no Hall Regular. */
  hallSeconds?: (hunter: string) => number;
  now?: () => number;
}

/** A hall member, for `packet`: its MAC and the linked hunter it proved to be, if any. */
export interface Member {
  mac: Uint8Array;
  hunter?: string;
}

export class Marks {
  private readonly now: () => number;
  /**
   * Accounts' marks as last worked out: discs ask every few seconds. The
   * stores say when an account changes (`watch`); hall time is
   * `invalidateHunter`'s. Unused when a store can't say.
   */
  private readonly standings: Map<string, Standing> | undefined;

  constructor(private readonly options: MarksOptions) {
    this.now = options.now ?? Date.now;
    const { links, store } = options;
    if (!links.watch || !store.watch) return;
    this.standings = new Map();
    const changed = (discordId: string) => this.invalidate(discordId);
    links.watch(changed);
    store.watch(changed);
  }

  /** Forgets what's kept of an account, or of all of them: the next ask reads the stores. */
  invalidate(discordId?: string): void {
    if (discordId === undefined) this.standings?.clear();
    else this.standings?.delete(discordId);
  }

  /**
   * A hunter's hall time changed (StatsStore.onHallSecondsChanged): its
   * account is worked out again, unless it's a Hall Regular already, which
   * hall time can't change.
   */
  invalidateHunter(hunter: string): void {
    if (!this.standings?.size) return;
    const discordId = this.options.links.get(hunter)?.discordId;
    if (discordId === undefined) return;
    if (!this.standings.get(discordId)?.marks.includes(HALL_REGULAR)) this.invalidate(discordId);
  }

  private standing(discordId: string): Standing {
    const kept = this.standings?.get(discordId);
    if (kept) return kept;
    const marks = this.earned(discordId);
    const standing = { marks, shown: this.pick(marks, this.options.store.chosen(discordId)) };
    if (this.standings) remember(this.standings, discordId, standing);
    return standing;
  }

  /** The account's marks, lowest first, with any it has earned since it last asked. */
  marksOf(discordId: string): number[] {
    return [...this.standing(discordId).marks];
  }

  /** `marksOf` from the stores, giving what's due. */
  private earned(discordId: string): number[] {
    // Team is the list's alone, whatever the store says.
    const marks = this.options.store.marks(discordId).filter((m) => m !== TEAM);
    const hunters = this.options.links.byDiscord(discordId);
    const due = [this.earlyTester(marks, hunters), this.hallRegular(marks, hunters)];
    for (const mark of due) if (mark) this.options.store.give(discordId, mark, this.now());
    const all = [...marks, ...due.filter((m): m is number => !!m)];
    if (this.options.team?.has(discordId)) all.push(TEAM);
    return all.sort((a, b) => a - b);
  }

  /** Early Tester, if the account lacks it and has a hunter that first linked before the cutoff. */
  private earlyTester(marks: number[], hunters: { linkedAt: number }[]): number | undefined {
    const { earlyTesterUntil } = this.options;
    if (marks.includes(EARLY_TESTER) || !hunters.length) return undefined;
    const since = Math.min(...hunters.map((r) => r.linkedAt));
    return earlyTesterUntil !== undefined && since >= earlyTesterUntil ? undefined : EARLY_TESTER;
  }

  /** Hall Regular, if the account lacks it and its hunters' hall time has reached it. */
  private hallRegular(marks: number[], hunters: { id: string }[]): number | undefined {
    const { hallSeconds } = this.options;
    if (!hallSeconds || marks.includes(HALL_REGULAR)) return undefined;
    let total = 0;
    for (const { id } of hunters) total += hallSeconds(id);
    return total >= HALL_REGULAR_SECONDS ? HALL_REGULAR : undefined;
  }

  /** A hunter was linked to the account at `at` (ms): Early Tester, if that's before the cutoff. */
  linked(discordId: string, at: number): void {
    const { store, earlyTesterUntil } = this.options;
    if (earlyTesterUntil !== undefined && at >= earlyTesterUntil) return;
    if (!store.marks(discordId).includes(EARLY_TESTER)) store.give(discordId, EARLY_TESTER, at);
  }

  /** The account has the Discord server's Playtester role: Early Tester, whenever it linked. */
  playtester(discordId: string): void {
    this.options.store.give(discordId, EARLY_TESTER, this.now());
  }

  /** The account reported a bug that was fixed: Bug Hunter, whether it has linked a hunter yet or not. */
  bugHunter(discordId: string): void {
    this.options.store.give(discordId, BUG_HUNTER, this.now());
  }

  /** The mark the account shows: the one it chose, if it still has it, else Team, else its lowest; 0 for none. */
  shownBy(discordId: string): number {
    return this.standing(discordId).shown;
  }

  private pick(marks: readonly number[], chosen: number | undefined): number {
    if (chosen === 0) return 0;
    if (chosen !== undefined && marks.includes(chosen)) return chosen;
    return marks.includes(TEAM) ? TEAM : (marks[0] ?? 0);
  }

  /** Shows one of the account's marks, or none (0); false if it doesn't have that mark. */
  show(discordId: string, mark: number): boolean {
    if (mark !== 0 && !this.marksOf(discordId).includes(mark)) return false;
    this.options.store.choose(discordId, mark, this.now());
    return true;
  }

  /** The mark a linked hunter shows, 0 for none. */
  markOf(hunter: string): number {
    const row = this.options.links.get(hunter);
    return row ? this.shownBy(row.discordId) : 0;
  }

  /** The MARKS packet for these members: each that has a mark, at most MARKS_MAX. */
  packet(members: Iterable<Member>): Uint8Array {
    const entries: [Uint8Array, number][] = [];
    for (const m of members) {
      if (entries.length === MARKS_MAX) break;
      const mark = m.hunter ? this.markOf(m.hunter) : 0;
      if (mark) entries.push([m.mac, mark]);
    }
    const out = new Uint8Array(HEADER + 4 + entries.length * ENTRY);
    new DataView(out.buffer).setUint32(0, LINK_MAGIC, true);
    out[4] = MARKS;
    out[HEADER] = entries.length;
    entries.forEach(([mac, mark], k) => {
      out.set(mac, HEADER + 4 + k * ENTRY);
      out[HEADER + 4 + k * ENTRY + 6] = mark;
    });
    return out;
  }
}

/** Whether a packet to the beacon is a MARKS_ASK. */
export function isMarksAsk(payload: Uint8Array): boolean {
  return (
    payload.length >= HEADER &&
    new DataView(payload.buffer, payload.byteOffset, payload.length).getUint32(0, true) ===
      LINK_MAGIC &&
    payload[4] === MARKS_ASK
  );
}

/**
 * The MACs a MARKS_ASK names (as hex): undefined when it has no body (the
 * whole hall), null when its body doesn't read.
 */
export function askedMacs(payload: Uint8Array): Set<string> | undefined | null {
  if (payload.length === HEADER) return undefined;
  const count = payload[HEADER];
  if (payload.length < HEADER + 4 || count === undefined || count > MARKS_MAX) return null;
  if (payload.length < HEADER + 4 + count * MAC_BYTES) return null;
  const out = new Set<string>();
  for (let k = 0; k < count; k++) {
    const at = HEADER + 4 + k * MAC_BYTES;
    out.add(macHex(payload.subarray(at, at + MAC_BYTES)));
  }
  return out;
}

/** A MAC's bytes as lower-case hex, for `askedMacs`'s set. */
export function macHex(mac: Uint8Array): string {
  let out = "";
  for (const b of mac) out += b.toString(16).padStart(2, "0");
  return out;
}

/** EARLY_TESTER_UNTIL: a date (2027-01-31) or a time; undefined when empty, and an error when unreadable. */
export function parseCutoff(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const at = Date.parse(text);
  if (Number.isNaN(at)) throw new Error(`EARLY_TESTER_UNTIL isn't a date: ${text}`);
  return at;
}

/** One of TEAM_ACCOUNTS: an account, and a name only it may go by (names.ts), if given. */
export interface TeamEntry {
  name?: string;
  discordId: string;
}

/**
 * TEAM_ACCOUNTS: Discord account IDs, each alone or as `name=id`, with commas
 * between (an account may be there twice, for two names); an error for
 * anything else.
 */
export function parseTeam(text: string | undefined): TeamEntry[] {
  const entries = (text ?? "").split(",").map((e) => e.trim());
  return entries.filter(Boolean).map((entry) => {
    const m = /^(?:([^=]*[^=\s])\s*=\s*)?(\d{1,24})$/.exec(entry);
    if (!m) throw new Error(`TEAM_ACCOUNTS has something not an ID or name=ID: ${entry}`);
    return { name: m[1], discordId: m[2]! };
  });
}
