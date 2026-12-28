/**
 * Faster Quest Board (`online.questBoard`): in an Online Gathering Hall,
 * "Processing..." shows for less time as the board opens and once a posted quest
 * is picked. See `docs/quest-board.md`; the blob is `blob/quest-board.c`.
 *
 * What the game does (EU):
 *
 * - The board is `lobby_task`'s 0x09A8E188, a state machine on an object at
 *   +0xA780 of the town's, run once a frame from 0x09A7ABD4. Its step is at
 *   +0; picking a quest (step 4) asks the host whether it's still open (step
 *   5), reads the quest from the disc (step 6) and shows it (step 7). Step 6
 *   lasts 16 frames at least (+6), as do steps 21 and 22, which an Event
 *   Quest (60000 and up) goes through before step 5.
 * - An Event Quest isn't on the disc, so its file comes from the host: a
 *   transfer at +0x1B00 of the net manager (0x0889E47C starts it), stepped
 *   once a frame (0x0889E508, from 0x08899378). It asks for part 0 (message
 *   4, its number), waits for it (message 5: its number, size and bytes, at
 *   0x0889B4F4), then for the next, 37 in all: 36 of 0x2E0 bytes and one of
 *   0x80. One that doesn't come is asked for again after 150 frames, five
 *   times. The host answers message 4 from the quest it holds (0x0889B490),
 *   whatever it was asked before.
 *
 * - Opening the board (step 1) starts the session's request 7 (0x08899BCC,
 *   0x088B40B8 once a frame): an ask to the whole hall (0x088B4184, message
 *   0xD), then 90 frames for the answers (0x088B41B4). Every hunter answers
 *   (0x088B4A6C, message 0xE), with an error if they've no quest, and
 *   0x088B4A14 takes one that comes.
 *
 * It isn't one of the town bank's objects (town-bank.ts), though only the town
 * uses it: with the word at PART_ASKED gone, a file only comes with the blob
 * there, so it can't be left to a read of the bank that may fail.
 */
import { decodeObjects } from "../blob/link.js";
import { QUEST_BOARD_OBJECTS } from "../blob/quest-board-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { LoaderCall } from "./game-hooks.js";
import { findHallGroup } from "./hall-group.js";
import { findNetManager } from "./hall-marks.js";
import { codeSegment, findUnique, jalsTo, jumpTarget, maskWord, segmentOffset } from "./mips.js";

/** The board's step (EU 0x09A8E188), masked: up to its jump by the step, 23 of them. */
export const BOARD_SIGNATURE = [
  0x27bdffe0, 0xafbf001c, 0xafb30018, 0xafb20014, 0xafb10010, 0xafb0000c, 0x3c0209b2, 0x8c432d70,
  0x00809821, 0x3c02089d, 0x8c44c438, 0x0e213edb, 0x2471002c, 0x3050ffff, 0x3c02089d, 0x8c43c438,
  0x3c0209a5, 0x90650028, 0x0e2373af, 0x8c44f0c4, 0x00409021, 0x82620000, 0x2c410017,
].map(maskWord);

/**
 * A part's arrival (EU 0x0889B4F4), masked: before it, the end of the answer to
 * an ask, sent to the asker's MAC at sp + 0xE8, where the blob reads a part's
 * sender (the packet is at sp + 0x108); then the transfer's bytes, `memcpy(to + part * 0x2E0, …)`, and what clears "asked".
 */
export const PART_SIGNATURE = [
  0x27a500e8, 0x24060005, 0x0e22762a, 0x27a700ac, 0x100001e9, 0x00000000, 0x92431b0c, 0x106001e6,
  0x00000000, 0x92431b00, 0x106001e3, 0x00000000, 0x8204000c, 0x8e421b04, 0x8e060010, 0x00041840,
  0x00641821, 0x000318c0, 0x00641823, 0x00031940, 0x2605001c, 0x0e203021, 0x00432021, 0x100001d6,
  0xa2401b0c,
];
const PART_COPY = 21 * 4;
const PART_ASKED = 24 * 4;
/** Its words `maskWord` would lose or that branch elsewhere on another disc. */
const PART_LOOSE = new Set([4, 7, 10, 23]);

/** The net's frame (EU 0x0889936C), masked: the transfer's step, if one is active. */
export const FILE_CALL_SIGNATURE = [
  0x92231b00, 0x50600004, 0x92231b28, 0x0e227942, 0x26241b00, 0x92231b28, 0x50600004, 0x92231b48,
].map(maskWord);
const FILE_CALL = 3 * 4;

/** The step's ask for the next part (EU 0x0889E5B4), masked: 37 parts, message 4, 150 frames, 5 times. */
export const ASK_SIGNATURE = [
  0x8e020014, 0x24420001, 0xae020014, 0x28420025, 0x54400005, 0x3c0209a1, 0x0e227910, 0x02002021,
  0x10000022, 0xae000020, 0x8c44b544, 0x26050018, 0x24060004, 0x0e22762a, 0x26070014, 0x24030096,
  0xae030010, 0x24030001, 0xa203000c, 0x24030005, 0x10000016, 0xa2030024,
];
const ASK_SEND = 13 * 4;
/** Its numbers the blob has too, which `maskWord` loses. */
const ASK_EXACT = [12, 15, 19];

/**
 * An answer's arrival (EU 0x088B4A14), masked: it's read only if it's no error. After it, the answer
 * this hunter's own game gives, which starts with the asker's MAC.
 */
export const ANSWER_SIGNATURE = [
  0x27bdff80, 0xafbf000c, 0x0e22bfa1, 0xafb00008, 0x00408021, 0x0e22bbf9, 0x00002021, 0x5440000b,
  0x8fbf000c, 0x27a4001c, 0x00002821, 0x0e203119, 0x24060064, 0x02002821, 0x0e22d916, 0x27a4001c,
  0x0e22d97f, 0x27a4001c, 0x8fbf000c, 0x8fb00008, 0x03e00008, 0x27bd0080, 0x27bdffd0, 0xafbf000c,
  0x0e22bbd9, 0x27a40028,
].map(maskWord);
const ANSWER_CALL = 2 * 4;
const ANSWER_SENDER = 24 * 4;

/** The ask to the hall (EU 0x088B4184), masked, and the wait after it: 90 frames, at the request's +0xC. */
export const HALL_ASK_SIGNATURE = [
  0x27bdffd0, 0xafbf000c, 0x90830022, 0x2402005a, 0x24630001, 0xa0830022, 0xac82000c, 0x0e22d254,
  0x27a4001c, 0x8fbf000c, 0x03e00008, 0x27bd0030, 0x8c83000c, 0x2463ffff, 0x04610006, 0xac83000c,
  0x90830021, 0x24630001, 0xa0830021, 0xa0800022, 0xa0800023, 0x03e00008,
];
const HALL_WAIT = 12 * 4;
/** Its words with the wait's place, which `maskWord` loses. */
const HALL_EXACT = [6, 12, 15];

export interface QuestBoardSites {
  calls: LoaderCall[];
  externs: Record<string, number>;
  /** EBOOT vaddr of the word that clears "asked" after a part. */
  asked: number;
}

/** The board's and its file transfer's calls on this disc, or why not. */
export function findQuestBoard(game: GameData): QuestBoardSites | string {
  const { eboot } = game;
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const loose = (words: readonly number[]) =>
    words.map((w, k) => (PART_LOOSE.has(k) ? (w & 0xffff0000) >>> 0 : maskWord(w)));
  const [fileCall, ask, answer, hallAsk] = findUnique(eboot, segment, [
    FILE_CALL_SIGNATURE,
    ASK_SIGNATURE.map(maskWord),
    ANSWER_SIGNATURE,
    HALL_ASK_SIGNATURE.map(maskWord),
  ]);
  const offsetOf = segmentOffset(segment);
  const word = (vaddr: number) => eboot.readUInt32LE(offsetOf(vaddr));
  if (
    fileCall == null ||
    ask == null ||
    ASK_EXACT.some((k) => word(ask + k * 4) !== ASK_SIGNATURE[k])
  )
    return "this EBOOT's quest transfer doesn't match";
  if (
    answer == null ||
    hallAsk == null ||
    HALL_EXACT.some((k) => word(hallAsk + k * 4) !== HALL_ASK_SIGNATURE[k])
  )
    return "this EBOOT's ask for the hall's quests doesn't match";
  const hallWait = hallAsk + HALL_WAIT;
  const [askCall, ...moreAsks] = jalsTo(eboot, segment, hallAsk);
  const [waitCall, ...moreWaits] = jalsTo(eboot, segment, hallWait);
  if (!askCall || !waitCall || moreAsks.length || moreWaits.length)
    return "this EBOOT's ask for the hall's quests doesn't match";
  const group = findHallGroup(eboot);
  if (typeof group === "string") return group;
  const wanted = loose(PART_SIGNATURE);
  const parts: number[] = [];
  for (
    let at = segment.vaddr;
    at + PART_SIGNATURE.length * 4 <= segment.vaddr + segment.size;
    at += 4
  ) {
    if (word(at) !== PART_SIGNATURE[0]) continue;
    const here = PART_SIGNATURE.map((_, k) => word(at + k * 4));
    if (loose(here).every((w, k) => w === wanted[k])) parts.push(at);
  }
  const part = parts[0];
  if (part === undefined || parts.length !== 1) return "this EBOOT's quest transfer doesn't match";
  const net = findNetManager(game);
  if (typeof net === "string") return net;

  const { reader, loadBase } = game.lobbyTask.ovl;
  const code = reader.buf;
  const lobby = { offset: 0, vaddr: loadBase, size: code.length };
  const [board] = findUnique(code, lobby, [BOARD_SIGNATURE]);
  if (board == null) return "the Quest Board's code doesn't match";
  const boardCalls: number[] = [];
  for (let at = 0; at + 4 <= code.length; at += 4) {
    const w = code.readUInt32LE(at);
    if (w >>> 26 === 3 && jumpTarget(w, loadBase + at) === board) boardCalls.push(loadBase + at);
  }
  if (boardCalls.length !== 1) return "the Quest Board's call doesn't match";

  const file = jumpTarget(word(fileCall + FILE_CALL), fileCall + FILE_CALL);
  const copy = part + PART_COPY;
  return {
    calls: [
      { call: boardCalls[0]!, target: board, overlay: game.lobbyTask },
      { call: fileCall + FILE_CALL, target: file },
      { call: copy, target: jumpTarget(word(copy), copy), site: "rf_board_part_site" },
      { call: askCall, target: hallAsk },
      { call: waitCall, target: hallWait },
      {
        call: answer + ANSWER_CALL,
        target: jumpTarget(word(answer + ANSWER_CALL), answer + ANSWER_CALL),
        site: "rf_board_answer_site",
      },
    ],
    externs: {
      rf_board_step: board,
      rf_board_file: file,
      rf_board_send: jumpTarget(word(ask + ASK_SEND), ask + ASK_SEND),
      rf_board_net: net,
      rf_board_ask: hallAsk,
      rf_board_wait: hallWait,
      rf_board_sender: jumpTarget(word(answer + ANSWER_SENDER), answer + ANSWER_SENDER),
      ...group,
    },
    asked: part + PART_ASKED,
  };
}

export const questBoardObjects = () => decodeObjects(QUEST_BOARD_OBJECTS);

export const questBoard: LoaderFeature = {
  title: "Faster Quest Board",
  on: (settings) => settings["online.questBoard"] && settings["online.play"],
  prepare: ({ game }) => {
    const found = findQuestBoard(game);
    if (typeof found === "string") return found;
    return {
      objects: questBoardObjects(),
      externs: found.externs,
      calls: found.calls,
      patch: (edits) => {
        const eboot = edits.eboot();
        eboot.writeUInt32LE(0, segmentOffset(codeSegment(eboot)!)(found.asked));
      },
      report: {
        title: "Faster Quest Board",
        summary: "Faster Quest Board: on",
        notes: [
          "In an Online Gathering Hall, the Quest Board opens sooner, and a posted quest picked on it shows sooner, most of all an Event Quest, whose file comes from the hunter who posted it.",
        ],
        lines: [],
      },
    };
  },
};
