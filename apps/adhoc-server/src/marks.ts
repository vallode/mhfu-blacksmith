/**
 * Hunter marks: a small icon a Discord account has earned, which Whetstone
 * draws on its hunters' name tags in the Online Gathering Hall in place of
 * the weapon icon (packages/whetstone/blob/hunter-marks.c).
 *
 * Marks belong to the Discord account, so every hunter linked to it shows
 * the account's mark, and they are kept forever: an account keeps its marks
 * when it unlinks its last hunter, and has them again when it links another.
 * A mark's number is the disc's icon for it (packages/whetstone/assets/marks/).
 *
 * - Early Tester (1): every account that linked a hunter before
 *   `earlyTesterUntil`. Given as the link is made (`linked`), so linking the
 *   hunter again later, which stamps it anew, can't lose it; accounts that
 *   linked before marks existed get it on the first ask instead, from their
 *   hunters' link times. With no cutoff set yet, every link is still early.
 *
 * An account shows the mark it chose (the bot's /mark, through api.ts's
 * /marks), or none; until it chooses, its lowest.
 *
 * The disc asks in a hall: a MARKS_ASK link packet (link.ts's header, no body)
 * to the beacon, from a PDP socket of its own (MARKS_PORT), every few seconds.
 * The hub answers from the beacon with MARKS: who in the asker's hall has a
 * mark, by MAC, the asker too.
 *
 *   MARKS_ASK  game    (nothing)
 *   MARKS      server  count [1], 0 [3], then per hunter: MAC [6], mark [1], 0 [1]
 */

import { HEADER, LINK_MAGIC, type LinkStore } from "./link.js";

/** The port the disc asks from, on the beacon's MAC: the Wardrobe's is 20102. */
export const MARKS_PORT = 20103;
export const MARKS_ASK = 11;
export const MARKS = 12;

export const EARLY_TESTER = 1;

/** The shortest time between two MARKS_ASKs the hub answers from one connection (the disc asks every 3 s). */
export const MARKS_ASK_GAP_MS = 1000;

/** Hunters listed in one MARKS, at most: a hall room holds six. */
export const MARKS_MAX = 16;
const ENTRY = 8;

/** Where marks are kept: store.ts's SQLite file, or memory in the tests. */
export interface MarkStore {
  /** The account's marks, lowest first. */
  marks(discordId: string): number[];
  /** Gives the account a mark (again is no change). */
  give(discordId: string, mark: number, at: number): void;
  /** The mark the account chose to show, 0 for none; undefined when it hasn't chosen. */
  chosen(discordId: string): number | undefined;
  choose(discordId: string, mark: number, at: number): void;
}

export interface MarksOptions {
  links: LinkStore;
  store: MarkStore;
  /** Accounts that first linked before this (ms) are Early Testers; none set: all are, so far. */
  earlyTesterUntil?: number;
  now?: () => number;
}

/** A hall member, for `packet`: its MAC and the linked hunter it proved to be, if any. */
export interface Member {
  mac: Uint8Array;
  hunter?: string;
}

export class Marks {
  private readonly now: () => number;

  constructor(private readonly options: MarksOptions) {
    this.now = options.now ?? Date.now;
  }

  /**
   * The account's marks, lowest first, Early Tester given first if it's due:
   * the account has a hunter that first linked before the cutoff.
   */
  marksOf(discordId: string): number[] {
    const { links, store, earlyTesterUntil } = this.options;
    const marks = store.marks(discordId);
    if (marks.includes(EARLY_TESTER)) return marks;
    const hunters = links.byDiscord(discordId);
    const since = Math.min(...hunters.map((r) => r.linkedAt));
    if (!hunters.length || (earlyTesterUntil !== undefined && since >= earlyTesterUntil))
      return marks;
    store.give(discordId, EARLY_TESTER, this.now());
    return [...marks, EARLY_TESTER].sort((a, b) => a - b);
  }

  /** A hunter was linked to the account at `at` (ms): Early Tester, if that's before the cutoff. */
  linked(discordId: string, at: number): void {
    const { store, earlyTesterUntil } = this.options;
    if (earlyTesterUntil !== undefined && at >= earlyTesterUntil) return;
    if (!store.marks(discordId).includes(EARLY_TESTER)) store.give(discordId, EARLY_TESTER, at);
  }

  /** The mark the account shows: the one it chose, if it still has it, else its lowest; 0 for none. */
  shownBy(discordId: string): number {
    const marks = this.marksOf(discordId);
    const chosen = this.options.store.chosen(discordId);
    if (chosen === 0) return 0;
    return chosen !== undefined && marks.includes(chosen) ? chosen : (marks[0] ?? 0);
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

/** EARLY_TESTER_UNTIL: a date (2027-01-31) or a time; undefined when unset, and an error when unreadable. */
export function parseCutoff(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const at = Date.parse(text);
  if (Number.isNaN(at)) throw new Error(`EARLY_TESTER_UNTIL isn't a date: ${text}`);
  return at;
}
