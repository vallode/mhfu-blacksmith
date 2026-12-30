/**
 * Japan's event rewards on EU and US discs: eleven quests that pay a second
 * set of rewards on JP discs, the materials of the Japanese collaborations'
 * gear (`japan-names.ts`), which the localized discs' files leave out.
 *
 * A quest's rewards are a list of sets at its header's `rewardsPtr`, 8 bytes
 * each (`readRewards`, mhfu-extract's `quests/parser.ts`), ended by 0xFFFF.
 * The set is the kind that pays one item besides the main set's (0x8001), and
 * is JP's last. There's no room after the list, so the longer one goes after
 * the quest's end, within its sectors.
 */
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { readQuestHeader, readRewards } from "mhfu-extract/src/quests/parser.js";
import type { Edits } from "../edits.js";
import type { GameData } from "../game/load.js";
import { questLabel } from "../names.js";
import type { Report } from "../report.js";
import { fitsQuest } from "./alternative-goals.js";

const TITLE = "Japan's event rewards";

/** `[chance, item, amount]`, chances adding up to 100. */
export type JapanReward = readonly [chance: number, item: number, amount: number];

const AMEZARI_SHELL = 518;
const FAMITSU_TICKET = 929;
const FAMITSU_PO = 930;
const PT_FAMITSU_TICKET = 931;
const DENGEKI_TICKET = 933;
const DENGEKI_TICKET_PLUS = 934;
const DEMON_KING_TICKET = 936;

const oneOrTwo = (item: number, one = 80): JapanReward[] => [
  [one, item, 1],
  [100 - one, item, 2],
];

/** The set each quest pays on JP discs, by quest ID. */
export const JAPAN_REWARDS: ReadonlyMap<number, readonly JapanReward[]> = new Map([
  [1126, oneOrTwo(AMEZARI_SHELL)],
  [1219, oneOrTwo(DENGEKI_TICKET)],
  [1220, oneOrTwo(FAMITSU_TICKET)],
  [
    2230,
    [
      [60, FAMITSU_PO, 1],
      [20, FAMITSU_PO, 2],
      [20, PT_FAMITSU_TICKET, 1],
    ],
  ],
  [
    2231,
    [
      [70, DEMON_KING_TICKET, 1],
      [20, DEMON_KING_TICKET, 2],
      [10, DENGEKI_TICKET_PLUS, 1],
    ],
  ],
  [2232, oneOrTwo(DENGEKI_TICKET_PLUS)],
  [10319, oneOrTwo(AMEZARI_SHELL)],
  [10417, oneOrTwo(DENGEKI_TICKET, 90)],
  [10418, oneOrTwo(FAMITSU_TICKET)],
  [
    11002,
    [
      [60, PT_FAMITSU_TICKET, 1],
      [20, PT_FAMITSU_TICKET, 2],
      [20, FAMITSU_PO, 1],
    ],
  ],
  [
    11207,
    [
      [50, DEMON_KING_TICKET, 1],
      [20, DEMON_KING_TICKET, 2],
      [30, DENGEKI_TICKET_PLUS, 1],
    ],
  ],
]);

/** `Unkn1` of a set that pays one item besides the main set's. */
const EXTRA_SET = 0x8001;
const REWARDS_PTR = 12;
const SET_SIZE = 8;
const ITEM_SIZE = 6;
const END = 0xffff;

/**
 * The quest's sets and then one of `rewards`, to go at `at` in its file;
 * null where it has a set of that kind.
 */
export function extendedRewards(
  payload: Buffer,
  rewards: readonly JapanReward[],
  at: number,
): Buffer | null {
  const reader = new BinaryReader(payload);
  const header = readQuestHeader(reader);
  const sets = readRewards(reader, header);
  if (sets.some((s) => s.unkn1 === EXTRA_SET)) return null;
  const listSize = sets.length * SET_SIZE;
  // Two ends after the last set, as the discs have them.
  const itemsAt = listSize + SET_SIZE * 3;
  const out = Buffer.alloc(itemsAt + (rewards.length + 1) * ITEM_SIZE);
  payload.copy(out, 0, header.rewardsPtr, header.rewardsPtr + listSize);
  out.writeUInt16LE(EXTRA_SET, listSize);
  out.writeUInt32LE(at + itemsAt, listSize + 4);
  out.writeUInt16LE(END, listSize + SET_SIZE);
  out.writeUInt16LE(END, listSize + SET_SIZE * 2);
  rewards.flat().forEach((v, k) => out.writeUInt16LE(v, itemsAt + k * 2));
  out.writeUInt16LE(END, itemsAt + rewards.length * ITEM_SIZE);
  return out;
}

/** Gives the quests JP's sets; the ones it can't are named in the report. */
export function patchJapanRewards(game: GameData, edits: Edits): Report {
  const left: string[] = [];
  let given = 0;
  for (const [id, rewards] of JAPAN_REWARDS) {
    const quest = game.quests.find((q) => q.parsed.header.questId === id);
    if (!quest) {
      left.push(`${id} isn't on the disc`);
      continue;
    }
    const payload = edits.questNow(quest);
    const at = (payload.length + 3) & ~3;
    const data = extendedRewards(payload, rewards, at);
    if (!data) continue;
    if (!fitsQuest(at + data.length, quest.file.capacity)) {
      left.push(`${questLabel(quest)} has no room`);
      continue;
    }
    edits.quest(quest).writeUInt32LE(at, REWARDS_PTR);
    edits.appendToQuest(quest, data);
    given++;
  }
  return {
    title: TITLE,
    notes: [
      `${given} quests also pay the materials of Japan's event gear, as on Japanese discs.`,
      ...left.map((why) => `Left alone: ${why}.`),
    ],
    lines: [],
    summary: left.length > 0 ? `${TITLE}: ${left.length} not applied` : TITLE,
  };
}
