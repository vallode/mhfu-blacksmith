/**
 * The downloadable quests on the disc (`quests.downloads`): the game's 38
 * Event Quests on the Gathering Hall's Event Quest board and its 14
 * Challenge Quests on the Training School's. FUComplete's discs list their
 * own already. See `blob/dlc-quests.c`.
 *
 * What the game does (EU addresses):
 *
 * - `lobby_task`'s slot_get (EU 0x09A88370) gives download slot n's quest.
 *   The hall's list (EU 0x09A87160) and its find by ID (EU 0x09A88424) call
 *   it for n < 6, the list into `menu + 0x800`, which has room for 99.
 * - `arcade_task` has its own (EU 0x09A6E1B8), for the Challenge Quests:
 *   the Training School's list (EU 0x09A63B8C) calls it for n < 6, and
 *   keeps each quest's ID (`menu + 0x178`, 20), its header
 *   (`menu + 0x1A4`, 14) and its file (`menu + 0x1DC`, 14), the last
 *   computed there from the slot's number (EU 0x09A63BD8).
 *
 * So the calls go to the blob, the three loops' counts are raised, and the
 * Training School's store of the file is dropped for the blob's own.
 */
import { decodeObjects } from "../blob/link.js";
import { DLC_QUESTS_OBJECTS } from "../blob/dlc-quests-object.js";
import { DLC_EVENT_QUESTS, DLC_QUESTS } from "../dlc-quests-data.js";
import type { GameData, LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { isFuComplete } from "./fucomplete.js";
import { findUnique, jalsTo, maskImmediates, type Segment } from "./mips.js";
import { findTownSites } from "./town-bank.js";

const TITLE = "Download quests";

/** `lobby_task`'s slot_get, immediates masked. */
const HALL_SLOT_GET = [
  0x3c0209a4, 0x8c434c60, 0x30a500ff, 0x00051080, 0x00451021, 0x000210c0, 0x00621021, 0x904209b0,
  0x54400003, 0x8c62094c, 0x10000016, 0x00001021, 0x3c010014, 0x34212300, 0x24036810, 0x00a30018,
  0x00001812, 0x00431021, 0x00412821, 0x8ca20000, 0x54400003, 0xac850078, 0x1000000a, 0x00001021,
  0x8ca20000, 0x3c030100, 0x00451021, 0x8c440000, 0x00831824, 0x10600003, 0x00000000, 0x10000001,
  0x00001021,
] as const;
/** `arcade_task`'s. */
const TRAIN_SLOT_GET = [
  0x3c0209a4, 0x8c444c60, 0x3c010014, 0x30a300ff, 0x24026810, 0x00620018, 0x34212300, 0x8c82094c,
  0x00001812, 0x00431021, 0x00411821, 0x8c620000, 0x54400003, 0x00431021, 0x10000008, 0x00001021,
  0x8c440000, 0x3c030100, 0x00831824, 0x50600003, 0x00001021, 0x10000001, 0x00000000,
] as const;

/** `slti $v0, $s3, 6` and `slti $v0, $s1, 6`: the loops' counts. */
const SLTI_S3 = 0x2a620006;
const SLTI_S1 = 0x2a220006;
/** `sw $a0, 0x1DC($v1)`: the Training School's list storing a quest's file. */
const STORE_FILE = 0xac6401dc;
/** The words after a call its count, or store, is within. */
const NEAR = 32;

/** The save's slots, which the hall still lists first (`SAVE_SLOTS`). */
const SAVE_SLOTS = 6;
const CHALLENGE_QUESTS = DLC_QUESTS.en.length - DLC_EVENT_QUESTS;

export interface QuestBoards {
  list: number;
  find: number;
  train: number;
  hallGet: number;
  trainGet: number;
  /** The words to change: each loop's count, and the store to drop. */
  lobbyWords: [number, number][];
  arcadeWords: [number, number][];
}

/** An overlay as a segment to search. */
const segmentOf = ({ ovl }: LoadedOverlay): Segment => ({
  offset: 0,
  vaddr: ovl.loadBase,
  size: ovl.reader.buf.length,
});

/** The first `word` in the `NEAR` words after `at`, or null. */
function near({ ovl }: LoadedOverlay, at: number, word: number): number | null {
  for (let k = 1; k <= NEAR; k++) {
    const offset = at + k * 4 - ovl.loadBase;
    if (offset + 4 > ovl.reader.buf.length) break;
    if (ovl.reader.buf.readUInt32LE(offset) === word) return at + k * 4;
  }
  return null;
}

/** The boards' calls, counts and store, or why not. */
export function findQuestBoards(game: GameData): QuestBoards | string {
  const { lobbyTask, arcadeTask } = game;
  if (!arcadeTask) return "arcade_task isn't on this disc";
  const slotGet = (overlay: LoadedOverlay, words: readonly number[]) => {
    const segment = segmentOf(overlay);
    const signature = words.map(maskImmediates);
    const [get] = findUnique(overlay.ovl.reader.buf, segment, [signature], maskImmediates);
    return get == null ? null : { get, calls: jalsTo(overlay.ovl.reader.buf, segment, get) };
  };
  const hall = slotGet(lobbyTask, HALL_SLOT_GET);
  if (!hall || hall.calls.length !== 2) return "the Event Quest board doesn't match";
  const train = slotGet(arcadeTask, TRAIN_SLOT_GET);
  if (!train || train.calls.length !== 1) return "the Challenge Quest board doesn't match";
  const [list, find] = hall.calls as [number, number];
  const listCount = near(lobbyTask, list, SLTI_S3);
  const findCount = near(lobbyTask, find, SLTI_S1);
  if (listCount == null || findCount == null) return "the Event Quest board's counts don't match";
  const call = train.calls[0]!;
  const trainCount = near(arcadeTask, call, SLTI_S1);
  const store = near(arcadeTask, call, STORE_FILE);
  if (trainCount == null || store == null) return "the Challenge Quest board's list doesn't match";
  const hallCount = SAVE_SLOTS + DLC_EVENT_QUESTS;
  return {
    list,
    find,
    train: call,
    hallGet: hall.get,
    trainGet: train.get,
    lobbyWords: [
      [listCount, (SLTI_S3 & ~0xffff) | hallCount],
      [findCount, (SLTI_S1 & ~0xffff) | hallCount],
    ],
    arcadeWords: [
      [trainCount, (SLTI_S1 & ~0xffff) | CHALLENGE_QUESTS],
      [store, 0],
    ],
  };
}

/**
 * The town table `blob/dlc-quests.c` reads: the Event Quests' count, all
 * quests' count, each one's offset, then the files.
 */
export function questTable(language: "en" | "jp"): Buffer {
  const files = DLC_QUESTS[language].map((quest) => Buffer.from(quest, "base64"));
  const head = Buffer.alloc(8 + files.length * 4);
  head.writeUInt32LE(DLC_EVENT_QUESTS, 0);
  head.writeUInt32LE(files.length, 4);
  let at = head.length;
  files.forEach((file, k) => {
    head.writeUInt32LE(at, 8 + k * 4);
    at += file.length;
  });
  return Buffer.concat([head, ...files]);
}

const report = (applied: boolean, why?: string): Report => ({
  title: TITLE,
  notes: [
    applied
      ? `The ${DLC_EVENT_QUESTS} Event Quests are on the Gathering Hall's Event Quest board, and the ${CHALLENGE_QUESTS} Challenge Quests at the Training School.`
      : `Not on this disc: ${why ?? "the code loader isn't on it"}.`,
  ],
  lines: [],
  summary: applied ? "Download quests" : "Download quests: not applied",
});

export const dlcQuests: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["quests.downloads"],
  prepare: ({ game }) => {
    if (isFuComplete(game.eboot)) {
      const note = "FUComplete's disc lists the Event and Challenge Quests already.";
      return { objects: [], externs: {}, report: { ...report(true), notes: [note] } };
    }
    const boards = findQuestBoards(game);
    if (typeof boards === "string") return boards;
    // The quests only fit in the town bank.
    const bank = findTownSites(game.eboot);
    if (typeof bank === "string") return bank;
    const overlay = (at: LoadedOverlay, words: [number, number][], buf: Buffer) => {
      for (const [address, word] of words) buf.writeUInt32LE(word >>> 0, address - at.ovl.loadBase);
    };
    return {
      objects: decodeObjects(DLC_QUESTS_OBJECTS),
      externs: {},
      town: { rf_dlc_quests: questTable(game.region === "jp" ? "jp" : "en") },
      calls: [
        {
          call: boards.list,
          target: boards.hallGet,
          site: "rf_dlc_list_site",
          overlay: game.lobbyTask,
        },
        {
          call: boards.find,
          target: boards.hallGet,
          site: "rf_dlc_find_site",
          overlay: game.lobbyTask,
        },
        {
          call: boards.train,
          target: boards.trainGet,
          site: "rf_dlc_train_site",
          overlay: game.arcadeTask!,
        },
      ],
      patch: (edits) => {
        overlay(game.lobbyTask, boards.lobbyWords, edits.overlay(game.lobbyTask));
        overlay(game.arcadeTask!, boards.arcadeWords, edits.overlay(game.arcadeTask!));
      },
      report: report(true),
    };
  },
};
