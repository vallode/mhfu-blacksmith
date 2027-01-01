/**
 * What the log says of each hunter's online quest: every faint as it comes, a
 * lost jackpot and why, and once the quest is over (for them) how it ended,
 * what they did on it and what their pacts paid. It's there to look into what
 * players report ("my pact paid nothing"), so it only writes lines: nothing
 * here counts for a leaderboard, and what a disc says is taken at its word.
 *
 * It reads two packets a disc sends once a second on a quest and its reward
 * screen. Both are totals, so a lost one costs nothing:
 *
 *   HST2, HST1   the hunt statistics the discs tell each other
 *                (packages/whetstone/blob/hunt-stats.c, `struct packet`),
 *                which reach the beacon as any broadcast in a hall does: the
 *                magic, quest u16, hunter's ID [8], slot u16, name UTF-16 [8],
 *                then the counters, u32 each: damage, element, damage to
 *                small monsters, bombs and shells, then hunts.ts's COUNTERS.
 *                HST1 is the same with fewer, for older discs; since HST2 a
 *                disc sends both
 *   REPORT       to the beacon alone, from a disc since 2026.12.27, and at
 *                once when its pacts or how the quest ended change (below)
 *
 * REPORT, little endian after link.ts's 8-byte header (`struct report`):
 *
 *    0  quest u16, version u8, result u8 (hunts.ts's CLEARED, FAILED and
 *       ABANDONED: what it is if the quest is over)
 *    4  clock left s32 (1/30 s), zenny reward s32
 *   12  weapon u16, its class u8, the quest's rank u8 (1 low, 2 high, 3 G)
 *   16  large monsters slain u8, captured u8, parts broken u8, hunters u8
 *   20  the game's quest state u8 (0 under way or failed, 1 completed, 2 to the rewards),
 *       why it failed u8 (the game's: 5 time, 6 faints, 0 if it hasn't), gear lent u8, 0 u8
 *   24  Whetstone's version u32 (YYYYMMDD), disc [4] ("EU", 0 after)
 *   32  pact cards, a bit each: taken u8, holding u8, item or piece put in
 *       the rewards u8; then flags u8: bits 0-1 what lost the jackpot or all pay (LOST),
 *       SECOND_WIND, VOTE_LOST, PACT_FAILED
 *   36  the pact's Guild perks owned u32 (rf.h, RF_PACT_*)
 *   40  what this hunter's cards pay, 12 bytes each (pacts.ts's CARDS)
 */

import { CLEARED, COUNTERS, FAILED, type Counter } from "./hunts.js";
import { cardLabel, cardsIn, isJackpot, questLabel, rewardParts, weaponLabel } from "./labels.js";
import { HEADER, LINK_MAGIC } from "./link.js";
import { CARDS_SIZE } from "./pacts.js";

export const REPORT = 25;
export const REPORT_VERSION = 1;
export const REPORT_SIZE = HEADER + 40 + CARDS_SIZE;
export const HST1 = 0x31545348;
export const HST2 = 0x32545348;
const COUNTS_AT = 32;
const FIRST = ["damage", "element", "small", "fixed"] as const;
const STATS = [...FIRST, ...COUNTERS];
/** HST1's: every counter before the elites. */
const OLD_STATS = STATS.indexOf("elites");
type Stat = (typeof FIRST)[number] | Counter;

export const SECOND_WIND = 0x80;
export const VOTE_LOST = 0x40;
/** It ran the clock down (pact-hunted.c), so the game says time was up. */
export const PACT_FAILED = 0x20;
const LOST = [
  "",
  "lost the jackpot to a faint",
  "lost the jackpot to a bounce",
  "gets no pay: a pact wasn't met", // with a jackpot taken or not
];

/**
 * How long a disc says nothing before its quest is taken for over. It says something every second,
 * but one paused in the background may still come back. Longer than the hub keeps its login
 * (hub/constants.ts's CTL_QUEST_IDLE_MS), which then says it's lost.
 */
export const SILENT_MS = 100_000;
/** Lines a player's packets may log a minute, and as many more that end a quest: a disc has a few a quest, however often it faints. */
export const LINES_PER_MINUTE = 20;
const TICKS = 30;
/** World units, as hunt-stats.c's. */
const METRE = 100;

export type Stats = Record<Stat, number>;

export interface Report {
  quest: number;
  result: number;
  left: number;
  zenny: number;
  weapon: number;
  weaponClass: number;
  rank: number;
  slain: number;
  captured: number;
  parts: number;
  hunters: number;
  state: number;
  failed: number;
  lent: boolean;
  version: number;
  disc: string;
  taken: number;
  holding: number;
  paid: number;
  flags: number;
  perks: number;
  cards: Uint8Array;
}

/** What a hunter hunts with: the weapon's class as the game numbers it, and its name. */
export interface HeldWeapon {
  kind: number;
  name: string;
}

/** A hunter's quest, as far as it's known. */
interface Hunt {
  /** The hall's group and the hunter, as the lines name them. */
  hall: string;
  who: string;
  quest: number;
  stats?: Stats;
  report?: Report;
  /** It sends HST2, so its HST1 says nothing more. */
  newer?: boolean;
  /** When it last said something. */
  at: number;
  /** Its connection was lost then, and it may be back (hub/groups.ts's Away). */
  lostAt?: number;
  /** ... and it's the hub that ends it, until the hunter is back in the hall. */
  away?: boolean;
}

/** What QuestLog.handOver gives. */
export interface QuestLogState {
  hunts: Map<string, Hunt>;
}

/** Whether a packet to the beacon is one of these (a cheap look, before reading it). */
export function isQuestPacket(payload: Uint8Array): boolean {
  if (payload.length < HEADER) return false;
  const magic = new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0, true);
  return magic === HST1 || magic === HST2 || (magic === LINK_MAGIC && payload[4] === REPORT);
}

/** A hunt statistics packet's quest and counters; those of a newer release past ours are left. */
export function readStats(payload: Uint8Array): { quest: number; stats: Stats } | undefined {
  if (payload.length < COUNTS_AT + OLD_STATS * 4) return undefined;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.length);
  const at = (k: number) => COUNTS_AT + k * 4;
  return {
    quest: view.getUint16(4, true),
    stats: Object.fromEntries(
      STATS.map((name, k) => [name, at(k + 1) <= payload.length ? view.getUint32(at(k), true) : 0]),
    ) as Stats,
  };
}

/** A REPORT, or undefined if it isn't one this release reads. Longer ones are: it only grows at its end. */
export function readReport(payload: Uint8Array): Report | undefined {
  if (payload.length < REPORT_SIZE || payload[HEADER + 2] !== REPORT_VERSION) return undefined;
  const view = new DataView(payload.buffer, payload.byteOffset + HEADER, REPORT_SIZE - HEADER);
  const u8 = (at: number) => view.getUint8(at);
  return {
    quest: view.getUint16(0, true),
    result: u8(3),
    left: view.getInt32(4, true),
    zenny: view.getInt32(8, true),
    weapon: view.getUint16(12, true),
    weaponClass: u8(14),
    rank: u8(15),
    slain: u8(16),
    captured: u8(17),
    parts: u8(18),
    hunters: u8(19),
    state: u8(20),
    failed: u8(21),
    lent: u8(22) !== 0,
    version: view.getUint32(24, true),
    disc: Buffer.from(payload.subarray(HEADER + 28, HEADER + 32))
      .toString("latin1")
      .replace(/[^A-Z]/g, ""),
    taken: u8(32) & 7,
    holding: u8(33) & 7,
    paid: u8(34) & 7,
    flags: u8(35),
    perks: view.getUint32(36, true),
    cards: payload.slice(HEADER + 40, HEADER + 40 + CARDS_SIZE),
  };
}

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** Why the game says a quest failed. */
const REASONS: Record<number, string> = { 5: "out of time", 6: "on faints" };

/** What a packet says its hunter hunts with; undefined for any but a REPORT. */
export function heldWeapon(payload: Uint8Array): HeldWeapon | undefined {
  if (payload[4] !== REPORT || magicOf(payload) !== LINK_MAGIC) return undefined;
  const r = readReport(payload);
  return r && { kind: r.weaponClass, name: weaponLabel(r.weaponClass, r.weapon) };
}

/** Whether a hunter's last REPORT is of a quest that's over. */
const isOver = (r: Report) =>
  r.result === CLEARED || r.result === FAILED || !!(r.failed || r.state || r.flags & PACT_FAILED);

/** How a quest ended, from a hunter's last REPORT. */
function ending(r: Report): string {
  if (r.result === CLEARED) return "cleared";
  // Before its state: a quest that fails stays under way in it (whetstone's quest-end.ts).
  if (r.flags & PACT_FAILED) return "failed by a pact";
  if (r.failed || r.result === FAILED)
    return `failed ${REASONS[r.failed || 5] ?? `(the game's reason ${r.failed})`}`;
  if (r.state === 0) return "left while it was under way (abandoned, or cut off)";
  // Only a completed quest gets here, its rewards not rolled yet: online it waits for every hunter.
  return "completed, gone before the rewards";
}

function statsText(s: Stats): string {
  return [
    `faints ${s.faints}`,
    `damage ${s.damage} (element ${s.element}, bombs and shells ${s.fixed}, small monsters ${s.small})`,
    `hits ${s.hits}, best ${s.best}, critical ${s.crits}, negative ${s.negative}, on weak points ${s.weak} (of ${s.rolled})`,
    `poison ${s.poison}, paralysis ${s.paralysis}, sleep ${s.sleep}, KO ${s.ko}`,
    `finished ${s.largeSlain} large and ${s.smallSlain} small`,
    `lost ${s.taken} health in ${s.struck} blows, hardest ${s.hardest}, lowest ${s.lowest}, longest without ${clock(s.unhurt / TICKS)}`,
    `healed ${s.healed}`,
    `evades ${s.evades}, carves ${s.carves}, gathers ${s.gathers}`,
    `drinks ${s.drinks}, meals ${s.meals}, sharpens ${s.sharpens}`,
    `areas ${s.areas}, distance ${Math.round(s.distance / METRE)} m`,
    `elites ${s.elites}`,
    `in combat ${clock(s.combat / TICKS)}`,
  ].join("; ");
}

/**
 * What a hunter's pacts paid on a cleared quest; "" with none taken. An item
 * or a piece is paid if the disc put it in the rewards, the rest if it held.
 */
function pactsText(r: Report): string {
  if (!r.taken || r.result !== CLEARED) return "";
  const paid: string[] = [];
  const not: string[] = [];
  for (const k of cardsIn(r.taken)) {
    const holds = (r.holding & (1 << k)) !== 0 && !(isJackpot(r.cards, k) && r.flags & 3);
    // A jackpot can pay its zenny and find no room for its item.
    for (const { label, item } of rewardParts(r.cards, k))
      ((item ? (r.paid & (1 << k)) !== 0 : holds) ? paid : not).push(label);
  }
  return `; pacts paid ${paid.join(", ") || "nothing"}${not.length ? `, not ${not.join(", ")}` : ""}`;
}

export interface QuestLogOptions {
  log?: (line: string) => void;
  now?: () => number;
}

export class QuestLog {
  /** By MAC. */
  private hunts = new Map<string, Hunt>();
  private readonly said = new Map<string, { minute: number; lines: number }>();
  private readonly now: () => number;

  constructor(private readonly options: QuestLogOptions = {}) {
    this.now = options.now ?? Date.now;
  }

  /** The hunts under way, for the process that takes over (handover.ts). */
  handOver(): QuestLogState {
    return { hunts: this.hunts };
  }

  /** A release from before it hands none over. */
  takeOver(state: QuestLogState | undefined): void {
    for (const [mac, hunt] of state?.hunts ?? []) this.hunts.set(mac, hunt);
  }

  get size(): number {
    return this.hunts.size;
  }

  /** A packet (isQuestPacket) from a player in a hall: `who` and `hall` as the log names them. */
  packet(mac: string, who: string, hall: string, payload: Uint8Array): void {
    if (payload[4] === REPORT && magicOf(payload) === LINK_MAGIC) {
      const report = readReport(payload);
      if (report) this.report(mac, who, hall, report);
      return;
    }
    const read = readStats(payload);
    // 0: the disc hasn't read the quest's file yet.
    if (!read || !read.quest) return;
    const newer = magicOf(payload) === HST2;
    const before = this.hunts.get(mac);
    if (!newer && before?.newer && before.quest === read.quest) return;
    // Its time only goes up: less is the same quest taken again. The disc sends this before that one's first REPORT.
    if (before?.stats && read.stats.time < before.stats.time) this.end(mac);
    const hunt = this.hunt(mac, who, hall, read.quest);
    // One first heard of part way (the server came back) may have fainted long ago.
    if (hunt.stats && read.stats.faints > hunt.stats.faints)
      this.say(
        mac,
        hunt,
        `fainted ${clock(read.stats.time / TICKS)} in (${read.stats.faints} so far)`,
      );
    hunt.stats = read.stats;
    hunt.newer = newer;
  }

  private report(mac: string, who: string, hall: string, r: Report): void {
    if (!r.quest) return;
    const hunt = this.hunt(mac, who, hall, r.quest);
    const was = hunt.report;
    hunt.report = r;
    if (!was) {
      const gear = `${weaponLabel(r.weaponClass, r.weapon)}${r.lent ? " (lent)" : ""}`;
      this.say(mac, hunt, `out with ${gear}, Whetstone ${r.version} ${r.disc}`);
    }
    if (r.taken && !was?.taken) {
      const cards = cardsIn(r.taken).map((k) => cardLabel(r.cards, k));
      this.say(mac, hunt, `sealed ${cards.join("; ")}; pact perks 0x${r.perks.toString(16)}`);
    }
    // On its first REPORT, one first heard of part way: they may be from long ago.
    const say = (text: string) => this.say(mac, hunt, was ? text : `earlier: ${text}`);
    const flags = r.flags & ~(was?.flags ?? 0);
    if (flags & VOTE_LOST) say("lost the pact vote: no pacts");
    if (flags & SECOND_WIND) say("kept the jackpot with Second Wind");
    if (flags & PACT_FAILED) say("a pact failed the quest");
    const lost = LOST[r.flags & 3];
    // No pay can follow a jackpot already lost.
    if (lost && lost !== LOST[(was?.flags ?? 0) & 3]) say(lost);
  }

  /**
   * The hunter's quest under way; another than the one it had ends that one, and so does another
   * player on the MAC of one who's lost.
   */
  private hunt(mac: string, who: string, hall: string, quest: number): Hunt {
    const now = this.now();
    let hunt = this.hunts.get(mac);
    if (hunt && (hunt.quest !== quest || hunt.hall !== hall || (hunt.away && hunt.who !== who))) {
      this.end(mac);
      hunt = undefined;
    }
    if (!hunt) this.hunts.set(mac, (hunt = { hall, who, quest, at: now }));
    hunt.at = now;
    if (hunt.lostAt !== undefined) {
      this.say(mac, hunt, `back after ${clock((now - hunt.lostAt) / 1000)}`);
      hunt.lostAt = undefined;
      hunt.away = undefined;
    }
    return hunt;
  }

  /**
   * The hunter is gone from the hall in the middle of their quest: it's over only if they don't come
   * back (`end`). `how` they went: their disc may have left the group itself, as it does going home from a quest, or to join again.
   */
  lost(mac: string, who: string, how: string): void {
    const hunt = this.hunts.get(mac);
    if (hunt?.who !== who || hunt.away) return;
    // Gone at the rewards, say: there's nothing to come back to.
    if (hunt.report && isOver(hunt.report)) return this.end(mac);
    hunt.away = true;
    if (hunt.lostAt !== undefined) return; // again, before its disc said anything
    hunt.lostAt = this.now();
    this.say(mac, hunt, how);
  }

  /** One lost didn't come back: not the quest of another player on their MAC. */
  gone(mac: string, who: string): void {
    const hunt = this.hunts.get(mac);
    if (hunt?.away && hunt.who === who) this.end(mac);
  }

  /** They're back in the hall: on their quest only if their disc says so before SILENT_MS. */
  back(mac: string, who: string): void {
    const hunt = this.hunts.get(mac);
    if (!hunt?.away || hunt.who !== who) return;
    hunt.away = undefined;
    hunt.at = this.now();
  }

  /** The hunter's quest is over, or they left it: what it came to. Nothing if they weren't on one, or on another than `quest`. */
  end(mac: string, quest?: number): void {
    const hunt = this.hunts.get(mac);
    if (!hunt || (quest !== undefined && hunt.quest !== quest)) return;
    this.hunts.delete(mac);
    const { stats, report: r } = hunt;
    const took = stats ? ` after ${clock(stats.time / TICKS)}` : "";
    // An older disc doesn't say how it ended.
    const how = r
      ? `${ending(r)}, ${clock(Math.max(0, r.left) / TICKS)} left${r.result === CLEARED ? `; ${r.zenny}z` : ""}; ` +
        `the party of ${r.hunters} slew ${r.slain}, captured ${r.captured}, broke ${r.parts} parts` +
        pactsText(r)
      : "";
    const text = [how, stats && statsText(stats)].filter(Boolean).join("; ");
    this.say(mac, hunt, `done${took}: ${text}`, 2 * LINES_PER_MINUTE);
  }

  /** The server stops: every quest under way is said as it stands, those lost too, as nothing of them is kept. */
  close(): void {
    for (const mac of [...this.hunts.keys()]) this.end(mac);
  }

  /** Ends the quests of discs gone silent (server.ts, every second); those lost are the hub's to end. */
  sweep(): void {
    const now = this.now();
    for (const [mac, hunt] of this.hunts)
      if (!hunt.away && now - hunt.at >= SILENT_MS) this.end(mac);
    const minute = Math.floor(now / 60_000);
    for (const [mac, said] of this.said) if (said.minute !== minute) this.said.delete(mac);
  }

  /** `limit`: a quest's last line has room of its own, as it says how it all went. */
  private say(mac: string, hunt: Hunt, text: string, limit = LINES_PER_MINUTE): void {
    const minute = Math.floor(this.now() / 60_000);
    let said = this.said.get(mac);
    if (said?.minute !== minute) this.said.set(mac, (said = { minute, lines: 0 }));
    if (said.lines >= limit) return;
    said.lines++;
    this.options.log?.(`quest ${hunt.hall} ${questLabel(hunt.quest)}: ${hunt.who} ${text}`);
  }
}

const magicOf = (payload: Uint8Array) =>
  new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0, true);
