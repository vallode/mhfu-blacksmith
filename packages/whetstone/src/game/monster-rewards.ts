/**
 * Monster carves, capture rewards and break rewards, from `game_sub.ovl`
 * (laid out in mhfu-extract's `monsters/rewards.ts`). Monsters point at
 * shared lists through index and pointer tables, and code picks a few more
 * (`CODE_CARVES`: the elder dragons' carves, live carves, Congalala's
 * tail-stagger drops); this collects each list once, with every monster and
 * rank slot that uses it.
 */
import type { OvlFile } from "mhfu-extract/src/container/ovl.js";
import {
  CAP_BREAK_ENTRY_SIZE,
  CAP_BREAK_POINTER_COUNT,
  CAPTURE_TYPE,
  CARVE_INDEX_COUNT,
  CARVE_INDEX_SIZE,
  CARVE_KINDS,
  CARVE_POINTER_COUNT,
  CODE_CARVES,
  REWARD_RANKS,
  locateRewardTables,
  readRewardList,
  type RewardEntry,
  type RewardRank,
  type TablePair,
} from "mhfu-extract/src/monsters/rewards.js";
import type { Edits } from "../edits.js";
import type { GameData } from "./load.js";
import { rewardRankBand, type Band } from "./tiers.js";

const NONE = 0xffff;

export interface RewardRef {
  emId: number;
  /** "body", "tail", "shiny", "capture", "break N", or a code-picked carve's (`CODE_CARVES`). */
  source: string;
  rank: RewardRank;
}

export interface RewardList {
  /** File offset of the list in the overlay. */
  offset: number;
  /** 4 for carves (chance, item), 6 for capture and break lists (chance, item, amount). */
  stride: 4 | 6;
  entries: RewardEntry[];
  refs: RewardRef[];
}

/**
 * Every reward list reachable from the carve and cap/break index tables,
 * and the carve lists code picks (`CODE_CARVES`), each with every rank slot
 * that reads it.
 */
export function collectRewardLists(ovl: OvlFile): RewardList[] {
  const location = locateRewardTables(ovl);
  if (!location) throw new Error("game_sub.ovl: carve and cap/break tables not found");
  const lists = new Map<string, RewardList>();
  const r = ovl.reader;

  const addPointer = (
    table: TablePair,
    pointerCount: number,
    pointer: number,
    withAmount: boolean,
    ref: RewardRef,
    skipEmpty = false,
  ): void => {
    if (pointer >= pointerCount) return;
    const vaddr = r.u32(table.pointers + pointer * 4);
    const entries = readRewardList(ovl, vaddr, withAmount);
    if (!entries || (skipEmpty && entries.length === 0)) return;
    const offset = ovl.vaddrToOffset(vaddr);
    const stride = withAmount ? 6 : 4;
    const key = `${stride}:${offset}`;
    const list = lists.get(key);
    if (list) list.refs.push(ref);
    else lists.set(key, { offset, stride, entries, refs: [ref] });
  };
  const add = (
    table: TablePair,
    pointerCount: number,
    indexOffset: number,
    withAmount: boolean,
    ref: RewardRef,
  ): void => {
    const index = r.u16(indexOffset);
    if (index !== NONE) addPointer(table, pointerCount, index, withAmount, ref);
  };

  for (let i = 0; i < CARVE_INDEX_COUNT; i++) {
    const base = location.carves.index + i * CARVE_INDEX_SIZE;
    CARVE_KINDS.forEach((kind, k) => {
      REWARD_RANKS.forEach((rank, ri) => {
        add(location.carves, CARVE_POINTER_COUNT, base + k * 14 + ri * 2, false, {
          emId: i + 1,
          source: kind,
          rank,
        });
      });
    });
  }

  for (let at = location.capBreak.index; at + CAP_BREAK_ENTRY_SIZE <= r.length;) {
    const emId = r.u8(at);
    if (emId === 0xff) break;
    const type = r.u8(at + 1);
    const source = type === CAPTURE_TYPE ? "capture" : `break ${type}`;
    for (let ri = 0; ri < 6; ri++) {
      add(location.capBreak, CAP_BREAK_POINTER_COUNT, at + 2 + ri * 2, true, {
        emId,
        source,
        rank: REWARD_RANKS[ri]!,
      });
    }
    at += CAP_BREAK_ENTRY_SIZE;
  }

  for (const { emId, source, pointers } of CODE_CARVES) {
    pointers.forEach((pointer, ri) => {
      // A disc without these lists (a test fixture) leaves them empty.
      addPointer(
        location.carves,
        CARVE_POINTER_COUNT,
        pointer,
        false,
        { emId, source, rank: REWARD_RANKS[ri]! },
        true,
      );
    });
  }

  return [...lists.values()].sort((a, b) => a.offset - b.offset);
}

/** A monster reward list's source as the guides name it: "carve", "tail", "capture" ... */
export function rewardKind(source: string): string {
  if (source === "body" || source.endsWith(" carve")) return "carve";
  if (source.startsWith("break")) return "break";
  return source;
}

export interface MonsterDrop {
  emId: number;
  /** "carve", "tail", "shiny", "capture" or "break". */
  how: string;
  band: Band;
  itemId: number;
  chance: number;
}

/** `items`, each with its chance over all of them (`inAll`): a list can have one twice. */
export function inAll<T extends { itemId: number; chance: number }>(items: readonly T[]) {
  const sums = new Map<number, number>();
  for (const { itemId, chance } of items) sums.set(itemId, (sums.get(itemId) ?? 0) + chance);
  return items.map((item) => ({ ...item, inAll: sums.get(item.itemId)! }));
}

/**
 * Every carve, tail, shiny, capture and break entry of the Low, High and G
 * Rank reward lists, with the item and chance `game_sub.ovl` now holds there.
 */
export function readMonsterDrops(
  game: GameData,
  edits: Edits,
): (MonsterDrop & { inAll: number })[] {
  const sub = edits.dataFileNow(game.gameSub.index);
  const out: (MonsterDrop & { inAll: number })[] = [];
  for (const list of collectRewardLists(game.gameSub.ovl)) {
    const entries = list.entries.map((_, i) => ({
      itemId: sub.readUInt16LE(list.offset + i * list.stride + 2),
      chance: sub.readUInt16LE(list.offset + i * list.stride),
    }));
    const items = inAll(entries);
    for (const ref of list.refs) {
      const band = rewardRankBand(ref.rank);
      if (!band) continue;
      for (const item of items) {
        if (item.itemId !== 0)
          out.push({ emId: ref.emId, how: rewardKind(ref.source), band, ...item });
      }
    }
  }
  return out;
}
