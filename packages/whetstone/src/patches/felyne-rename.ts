/**
 * Rename Felyne Comrades (`house.renameComrades`): in the Comrade list, SELECT
 * on a Comrade whose Fondness is full opens the game's keyboard. The blob code
 * is `blob/felyne-rename.c`, on three calls of hook 8 (the quest name
 * plate's is shared with Second Comrade, whose callback runs first) and the
 * pad hook; this finds the calls and the game's addresses per disc.
 *
 * What the game does (EU addresses; `two-comrades.ts` has the list and the
 * records):
 *
 * - A record's name byte (+1) is one of 192 names. Every screen in town finds
 *   its message in a `u16` table in `lobby_task` (EU 0x09B05300) and reads
 *   the town's text file (loaded file 4), whose group 0 starts with an offset
 *   per message. The blob points a renamed Comrade's offset at its own name.
 * - Fondness is the `s16` at record +0x2A, up to 7000 (training, EU
 *   0x09C26210 on).
 * - The list's update (`game_sub`, EU 0x09C20940) is called from one place,
 *   and answers 2 while the list stays open.
 * - The box over the list with its buttons ("Select", "Cancel"; EU
 *   0x09C25DA0) takes its place from instructions and its text from one
 *   lookup, which is hooked: for a Comrade that can be named, the blob widens
 *   the box and adds SELECT to the text.
 * - A quest's name plate prints the save's copy of the name, with room for 11
 *   letters (14 of the Japanese build's) before its icon: the blob cuts it.
 * - Hiring rolls a name byte again while a Comrade or candidate has it (EU
 *   0x09C1E9F8), so a name is one Comrade's.
 */
import { decodeObjects } from "../blob/link.js";
import { FELYNE_RENAME_OBJECTS } from "../blob/felyne-rename-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { findKeyboard } from "./item-sets.js";
import {
  codeSegment,
  findUnique,
  hiLo,
  jalsTo,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  op,
  segmentWordsOr0,
} from "./mips.js";
import { LIST_HELP_SIGNATURE, LIST_SIGNATURE, findComradePlate } from "./two-comrades.js";

/** Name bytes: the table's length, its messages in a row. */
const NAMES = 192;
/** In the list's update, in bytes: what it reads, and what pins it. */
const PRESSED = 0x1c;
const STATE = 0x24;
const TABLE_LUI = 0x190;
const TABLE_ADDIU = 0x1a4;
const MESSAGE = 0x1b4;
/** `lbu $a0, 0x152($s0)`: the list's state. */
const STATE_WORD = 0x92040152;
/** `addiu $a1, $zero, 4`: the town's text file. */
const TEXT_FILE_WORD = 0x24050004;
/**
 * In the draw of the box with the list's buttons (EU 0x09C25DA0), in bytes:
 * its window's x and width, its text's lookup and the text's x, each with the
 * word the game has there.
 */
const ROW_X = [0x50, 0x24050138] as const;
const ROW_W = [0x58, 0x240700a0] as const;
const ROW_MESSAGE = 0x88;
const ROW_TEXT = [0xa8, 0x24050142] as const;

export interface FelyneRename {
  externs: Record<string, number>;
  calls: LoaderCall[];
}

/** The game's calls and addresses on this disc, or why not. */
export function prepareFelyneRename(
  game: Pick<GameData, "eboot" | "gameSub" | "lobbyTask">,
): FelyneRename | string {
  const mismatch = "this game's Comrade list doesn't match";
  const segment = game.eboot && codeSegment(game.eboot);
  if (!game.eboot || !segment) return "the EBOOT wasn't loaded";
  const keyboard = findKeyboard(game.lobbyTask, game.eboot);
  if (typeof keyboard === "string") return keyboard;

  const overlay = (loaded: GameData["lobbyTask"]) => {
    const { reader, loadBase } = loaded.ovl;
    const buf = reader.buf;
    const holds = (vaddr: number) => vaddr >= loadBase && vaddr + 4 <= loadBase + buf.length;
    return {
      buf,
      segment: { offset: 0, vaddr: loadBase, size: buf.length },
      at: (vaddr: number) => (holds(vaddr) ? buf.readUInt32LE(vaddr - loadBase) : 0),
      half: (vaddr: number) => (holds(vaddr) ? buf.readUInt16LE(vaddr - loadBase) : 0),
    };
  };
  const sub = overlay(game.gameSub);
  const lobby = overlay(game.lobbyTask);
  const find = (signature: readonly number[]) =>
    findUnique(sub.buf, sub.segment, [signature], maskImmediates)[0] ?? null;

  const list = find(LIST_SIGNATURE);
  if (list === null || sub.at(list + STATE) !== STATE_WORD) return mismatch;
  const listCalls = jalsTo(sub.buf, sub.segment, list);
  const isJal = (pc: number) => op(sub.at(pc)) === 3;
  if (listCalls.length !== 1 || !isJal(list + PRESSED) || !isJal(list + MESSAGE)) return mismatch;
  const target = (pc: number) => jumpTarget(sub.at(pc), pc);

  const messages = hiLo(sub.at(list + TABLE_LUI), sub.at(list + TABLE_ADDIU));
  const first = lobby.half(messages);
  if (!first || lobby.half(messages + 2 * (NAMES - 1)) !== first + NAMES - 1) {
    return "this game's Comrade names don't match";
  }

  // The getter jumps to the lookup, which asks for the file's group first.
  const getter = target(list + MESSAGE);
  const lookup = jumpTarget(lobby.at(getter + 4), getter + 4);
  const group = jumpTarget(lobby.at(lookup + 0x10), lookup + 0x10);
  if (
    op(lobby.at(getter + 4)) !== 2 ||
    op(lobby.at(lookup + 0x10)) !== 3 ||
    op(lobby.at(group + 0x18)) !== 3 ||
    lobby.at(group + 0x1c) !== TEXT_FILE_WORD
  ) {
    return "this game's town text doesn't match";
  }

  const box = find(LIST_HELP_SIGNATURE);
  if (
    box === null ||
    [ROW_X, ROW_W, ROW_TEXT].some(([offset, word]) => sub.at(box + offset) !== word) ||
    !isJal(box + ROW_MESSAGE) ||
    target(box + ROW_MESSAGE) !== getter
  ) {
    return "this game's Comrade list windows don't match";
  }

  const plate = findComradePlate(game.eboot);
  if (typeof plate === "string") return plate;

  return {
    externs: {
      ...keyboard,
      rf_rename_plate_columns: plate.columns,
      rf_rename_pressed: target(list + PRESSED),
      rf_rename_messages: messages,
      rf_rename_first: first,
      rf_rename_row_x: box + ROW_X[0],
      rf_rename_row_w: box + ROW_W[0],
      rf_rename_row_text: box + ROW_TEXT[0],
      rf_rename_files: luiLwAddress(lobby.at(group + 0xc), lobby.at(group + 0x14)),
      rf_rename_file: jumpTarget(lobby.at(group + 0x18), group + 0x18),
    },
    calls: [
      {
        call: listCalls[0]!,
        target: list,
        overlay: game.gameSub,
        site: "rf_rename_list_site",
      },
      {
        call: box + ROW_MESSAGE,
        target: getter,
        overlay: game.gameSub,
        site: "rf_rename_row_site",
      },
      // Second Comrade's too, which puts the second one's name there.
      {
        call: plate.text,
        target: jumpTarget(segmentWordsOr0(game.eboot, segment)(plate.text), plate.text),
        site: "rf_rename_plate_site",
        siteWhenShared: true,
      },
    ],
  };
}

export const felyneRenameObjects = () => decodeObjects(FELYNE_RENAME_OBJECTS);

export const felyneRename: LoaderFeature = {
  title: "Rename Felyne Comrades",
  on: (settings) => settings["house.renameComrades"],
  prepare: ({ game }) => {
    const found = prepareFelyneRename(game);
    if (typeof found === "string") return found;
    return {
      ...found,
      objects: felyneRenameObjects(),
      report: {
        title: "Rename Felyne Comrades",
        notes: [
          "In the Comrade list, SELECT on a Comrade whose Fondness is full names it. Clearing the name gives its own back.",
        ],
        lines: [],
        summary: "Rename Felyne Comrades: SELECT in the Comrade list, at full Fondness",
      },
    };
  },
};
