/**
 * What the disc says a monster's drops and breaks must cover, so the
 * hand-written overlays (`overlay/monsters.json`, `overlay/breaks.json`)
 * can't leave anything out unnoticed:
 *
 * - **Reward slots hunted** (`huntedSlots`): a quest's header rank is the
 *   reward slot its monsters' carves, captures and breaks come from (0 the
 *   Guild's ★1-2 and the Village's two Tigrex quests, 1 Low Rank, 2 High
 *   Rank, 5 G Rank; `REWARD_RANKS`). A monster in no quest of a rank never
 *   gives that rank's rewards, however full the disc's list.
 * - **Drop groups** (`missingDropGroups`): every list with real items in a
 *   slot the monster is hunted in needs a group. Lists of nothing, or of one
 *   Dung, are the disc's fillers.
 * - **Break parts** (`unplacedBreaks`): every break reward given in a
 *   hunted slot needs the body part behind it, from the break table or a
 *   code-set break.
 * - **Break code** (`findBreakCalls`, `uncitedBreakCalls`): every call that
 *   sets a break (`setBroken`, or `queueBreak`, which `setBroken` drains)
 *   is a code-set break's `source` or a reviewed call in `breaks.json`.
 */
import type { OvlFile } from "../container/ovl.js";
import { isPlaceholderQuest } from "../emit/quests.js";
import { breakCitations, codeBreaks } from "../overlay/breaks.js";
import { parseDropSlot, type MonsterOverlayEntry } from "../overlay/monsters.js";
import type { ParsedQuest } from "../quests/parser.js";
import type { BreakRecord } from "./breaks.js";
import {
  CAPTURE_TYPE,
  REWARD_RANKS,
  type CapBreakTable,
  type CarveTables,
  type RewardEntry,
  type RewardRank,
} from "./rewards.js";

/** The reward slots the site shows; Treasure Hunting, Training School and misc are left out. */
export const SITE_RANKS = ["unranked", "low", "high", "g"] as const satisfies readonly RewardRank[];
export type SiteRank = (typeof SITE_RANKS)[number];

/** Dung (ItemID 67): the disc's filler for a list a monster never gives. */
const DUNG = 67;

/** Each emID's reward slots, from the quests it is in (target, large or small monster). */
export function huntedSlots(quests: readonly ParsedQuest[]): Map<number, Set<RewardRank>> {
  const out = new Map<number, Set<RewardRank>>();
  for (const quest of quests) {
    if (isPlaceholderQuest(quest)) continue;
    const slot = REWARD_RANKS[quest.header.rank];
    if (!slot) continue;
    const ids = new Set([
      quest.header.targetId,
      ...quest.largeMonsters.map((m) => m.monsterId),
      ...quest.smallMonsters.flatMap((table) => table.monsters.map((m) => m.monsterId)),
    ]);
    for (const id of ids) {
      if (id === 0) continue;
      const slots = out.get(id) ?? new Set();
      slots.add(slot);
      out.set(id, slots);
    }
  }
  return out;
}

/** A list of nothing, or of Dung alone: the disc's filler, not a reward. */
export function isFillerList(list: readonly RewardEntry[] | undefined): boolean {
  if (!list?.length) return true;
  if (list.every((e) => e.itemId === 0)) return true;
  return list.length === 1 && list[0]!.itemId === DUNG;
}

/** A drop kind: a carve list or a cap/break type, as drop slots spell it (`parseDropSlot`). */
export type DropKind = "body" | "tail" | "shiny" | "capture" | `break:${number}`;

export interface DropGap {
  kind: DropKind;
  rank: SiteRank;
}

export interface CoverageTables {
  carves: CarveTables[];
  capBreak: CapBreakTable[];
  /** Reward slots each emID is hunted in (`huntedSlots`). */
  hunted?: Map<number, Set<RewardRank>>;
}

/** The kind/rank slots a monster's drop groups point at. */
export function droppedSlots(drops: MonsterOverlayEntry["drops"]): Set<string> {
  const out = new Set<string>();
  for (const groups of Object.values(drops ?? {}))
    for (const slot of Object.values(groups)) {
      const p = parseDropSlot(slot);
      out.add(p.kind === "break" ? `break:${p.breakType}/${p.rank}` : `${p.kind}/${p.rank}`);
    }
  return out;
}

/**
 * The lists a monster gives in the slots it is hunted in that no drop group
 * shows. A monster whose body carves code picks (`carve:` groups) is left
 * its body lists. Empty without `hunted`.
 */
export function missingDropGroups(
  tables: CoverageTables,
  emId: number,
  drops: MonsterOverlayEntry["drops"],
): DropGap[] {
  const hunted = tables.hunted?.get(emId);
  if (!hunted) return [];
  const have = droppedSlots(drops);
  const codeCarves = [...have].some((s) => s.startsWith("carve/"));
  const carves = tables.carves.find((c) => c.emId === emId);
  const capBreak = tables.capBreak
    .filter((c) => c.emId === emId)
    .sort((a, b) => (a.type === CAPTURE_TYPE ? -1 : b.type === CAPTURE_TYPE ? 1 : a.type - b.type));
  const out: DropGap[] = [];
  for (const rank of SITE_RANKS) {
    if (!hunted.has(rank)) continue;
    const add = (kind: DropKind, list: readonly RewardEntry[] | undefined) => {
      if (!isFillerList(list) && !have.has(`${kind}/${rank}`)) out.push({ kind, rank });
    };
    for (const kind of ["body", "tail", "shiny"] as const)
      if (!(kind === "body" && codeCarves)) add(kind, carves?.[kind][rank]);
    for (const c of capBreak)
      add(c.type === CAPTURE_TYPE ? "capture" : `break:${c.type}`, c.ranks[rank]);
  }
  return out;
}

/**
 * The break types a monster gives a reward for, in a slot it is hunted in,
 * that neither the break table nor a code-set break places on a body part.
 */
export function unplacedBreaks(
  tables: CoverageTables & { breaks?: BreakRecord[]; species?: number[] | null },
  emId: number,
): number[] {
  const hunted = tables.hunted?.get(emId);
  if (!hunted) return [];
  const species = tables.species?.[emId] ?? emId;
  const placed = new Set<number | null>([
    ...(tables.breaks ?? []).filter((r) => r.emId === species).map((r) => r.breakType),
    ...codeBreaks(species, emId).map((c) => c.break),
  ]);
  return tables.capBreak
    .filter(
      (c) =>
        c.emId === emId &&
        c.type !== CAPTURE_TYPE &&
        SITE_RANKS.some((rank) => hunted.has(rank) && !isFillerList(c.ranks[rank])),
    )
    .map((c) => c.type)
    .filter((type) => !placed.has(type))
    .sort((a, b) => a - b);
}

/** `game_task` `setBroken(monster, type)` and `queueBreak(monster, type)` (EU). */
export const BREAK_FUNCTIONS = { setBroken: 0x09ad7f48, queueBreak: 0x09ad76e8 } as const;

const JAL = 3;

/** A call to one of `BREAK_FUNCTIONS`: the overlay's file name and the call's vaddr. */
export interface BreakCall {
  file: string;
  vaddr: number;
}

/** Every `jal` to a `BREAK_FUNCTIONS` entry in the given overlays. */
export function findBreakCalls(overlays: readonly { file: string; ovl: OvlFile }[]): BreakCall[] {
  const targets = new Set<number>(Object.values(BREAK_FUNCTIONS));
  const out: BreakCall[] = [];
  for (const { file, ovl } of overlays) {
    const r = ovl.reader;
    // The image starts at the header's end; words are aligned to the load base.
    for (let at = 0x80; at + 4 <= r.length; at += 4) {
      const word = r.u32(at);
      if (word >>> 26 !== JAL) continue;
      const target = (((word & 0x03ffffff) << 2) | 0x08000000) >>> 0;
      if (targets.has(target)) out.push({ file, vaddr: (ovl.loadBase + at) >>> 0 });
    }
  }
  return out;
}

/** "em20.ovl 0x09D1B148", as `breaks.json` cites calls. */
export const citeCall = (call: BreakCall): string =>
  `${call.file} 0x${call.vaddr.toString(16).toUpperCase().padStart(8, "0")}`;

/** The calls neither a code-set break's `source` nor a reviewed call in `breaks.json` cites. */
export function uncitedBreakCalls(calls: readonly BreakCall[]): string[] {
  const cited = breakCitations();
  return calls.map(citeCall).filter((call) => !cited.has(call));
}
