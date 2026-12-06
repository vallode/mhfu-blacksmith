/**
 * The Online Gathering Hall, with the Online setting (`online.play`): it
 * opens only on Whetstone's ad hoc server, and its list of halls marks each
 * hall that has hunters in it with a "●" after its name, with a line under
 * the list saying what it means. The blob code is `blob/hall-marks.c`, on
 * calls of hook 8.
 *
 * What the game does (EU addresses):
 *
 * - Choosing Online Gathering Hall runs a state machine (`lobby_task`, EU
 *   0x09A70730, its state at `+0x1C`): the net's bring-up, then a scan
 *   (`sceNetAdhocctlScan`, as an op of the net manager EU 0x09997048 started
 *   by EU 0x08899874), and only once that's done the list (state 5).
 * - The scan's end (EU 0x088B0724) builds the table of the 24 halls (EU
 *   0x09A28950, 16 bytes each): each one's group name, "MHP2Q0" and its
 *   number from 00 ("MHP2Q000"), then sets `+0xC` of each hall whose group
 *   `sceNetAdhocctlGetScanInfo` lists. A group exists while anyone is in it.
 *   The scan's entries hold a group's name and a BSSID, but no count of its
 *   players, on PPSSPP's ad hoc server as on a PSP.
 * - The list's draw (EU 0x09A78F30, every frame of state 5) puts a window up
 *   (EU 0x0882DCA8, x 0x4D, width 0x146), then for each row gets its name
 *   with `name(hud, row, text)` (EU 0x08832884: "%s %s" of the label and the
 *   row's number + 1, "%02d") into a 32-byte buffer on its stack, and prints
 *   it with `print(printer, x, y, "%s", text)` (EU 0x08891474, the printer at
 *   `*0x08A631A8`). Rows 0-11 are the left column, 12-23 the right; the
 *   cursor's arrow and both columns' x are halfwords at EU 0x09B03E74 (text,
 *   left), 0x09B03E7A (arrow, left), 0x09B03E7C (text, right) and 0x09B03E7E
 *   (arrow, right), which only this draw reads.
 *
 * - Each frame `lobby_task` checks the net manager's failure byte (`+0x1AFC`,
 *   the manager at `*0x09A0B544`): set, it shows the communication error,
 *   `message(texts, id)` (EU 0x09A7B790, the id at EU 0x09B052F2), and walks
 *   the hunter out of the hall (or back to the Training School's menu). The
 *   net's teardown clears the byte, so the next try scans again.
 *
 * The blob takes the scan's `sceNetAdhocctlGetScanInfo`: a scan that doesn't
 * list Whetstone's beacon group (`docs/online-play.md`) lists no halls and
 * sets the failure byte, and the error's text says to pick Whetstone's server.
 * It takes the name call and adds the mark to the name of a hall whose
 * group was found. The list is too tight for it (the left column's names end
 * just short of the right column's arrow), so the window grows to 64-416 and
 * the columns move 8 apart each way.
 *
 * EU only: the addresses are checked by their words.
 */
import { decodeObjects } from "../blob/link.js";
import { HALL_MARKS_OBJECTS } from "../blob/hall-marks-object.js";
import type { GameData } from "../game/load.js";
import type { Edits } from "../edits.js";
import type { LoaderFeature } from "../mods.js";
import type { HookCall } from "./game-hooks.js";
import { findImports } from "./code-loader.js";
import { codeSegment, jalTo } from "./mips.js";
import { onlinePartReport } from "./village-ghosts.js";

/** `name(hud, row, text)`, by its first words. */
const NAME = 0x08832884;
const NAME_WORDS = [0x27bdffe0, 0xafbf000c, 0xafb10008, 0xafb00004] as const;
/** The list draw's call of it, in `lobby_task`. */
const NAME_CALL = 0x09a79054;
/** `print(printer, x, y, format, ...)`, by its first words. */
const PRINT = 0x08891474;
const PRINT_WORDS = [0x27bdfca0, 0xafbf000c, 0xafb20008] as const;
/** The printer's global, as the list's draw loads it: `lui $v0, 0x8A6; lw $a0, 0x31A8($v0)`. */
const PRINTER = 0x08a631a8;
const PRINTER_LOAD = [
  [0x09a790b8, 0x3c0208a6],
  [0x09a790bc, 0x8c4431a8],
] as const;
/** The halls' table, as the scan's end clears it (`lui $a0, 0x9A3; addiu $a0, -0x76B0`). */
const TABLE = 0x09a28950;
const TABLE_WORDS = [
  [0x088b0748, 0x3c0409a3],
  [0x088b074c, 0x24848950],
  // A found hall: `addiu $v0, -0x7AE4` (the table's 0xC − 0x440), then `sb $a0, 0x440($v0)`.
  [0x088b0850, 0x2442851c],
  [0x088b0860, 0xa0440440],
] as const;
/** The window's x and width: `addiu $a1, $zero, 0x4D` and `addiu $a3, $zero, 0x146`. */
const WINDOW = [
  [0x09a78f80, 0x2405004d, 0x24050040],
  [0x09a78f88, 0x24070146, 0x24070160],
] as const;
/** The columns' x: [address, the game's, ours]. */
const COLUMNS = [
  [0x09b03e74, 0x6b, 0x63], // left text
  [0x09b03e7a, 0x5b, 0x53], // left arrow
  [0x09b03e7c, 0xfe, 0x106], // right text
  [0x09b03e7e, 0xee, 0xf6], // right arrow
] as const;

/** The scan's end's `jal sceNetAdhocctlGetScanInfo`. */
const SCAN_INFO_CALL = 0x088b07f8;
const SCAN_INFO_NID = 0x81aee1be;
/** The net manager's global, as `lobby_task` reads its failure byte: `lui $v0, 0x9A1; lw $a0, -0x4ABC($v0); lbu $v0, 0x1AFC($a0)`. */
const NET = 0x09a0b544;
const NET_FAILED = [
  [0x09a707cc, 0x3c0209a1],
  [0x09a707d0, 0x8c44b544],
  [0x09a707d4, 0x90821afc],
] as const;
/**
 * `message(texts, id)`, and `lobby_task`'s calls of it for the communication
 * error, each with `lhu $a1, 0x52F2($v0)` in its slot: the Online Gathering
 * Hall's (EU 0x09A70814, 0x09A70A30) and two others of `lobby_task`'s. The
 * Training School's Group Training shows its error another way, so it keeps
 * the game's own text (`docs/multiplayer.md`).
 */
const MESSAGE = 0x09a7b790;
const MESSAGE_CALLS = [0x09a6def0, 0x09a6febc, 0x09a70814, 0x09a70a30] as const;
const MESSAGE_ID = 0x944552f2;

export function findHallMarks(
  game: GameData,
): { externs: Record<string, number>; calls: HookCall[] } | string {
  if (game.region !== "eu") return "only the EU disc's addresses are known";
  const { reader, loadBase } = game.lobbyTask.ovl;
  const lobby = (at: number) => reader.buf.readUInt32LE(at - loadBase);
  const elf = game.eboot;
  const segment = codeSegment(elf);
  if (!segment) return "the EBOOT isn't an ELF";
  const word = (at: number) => elf.readUInt32LE(segment.offset + (at - segment.vaddr));
  if (!NAME_WORDS.every((w, k) => word(NAME + k * 4) === w)) return "the hall's name doesn't match";
  if (!PRINT_WORDS.every((w, k) => word(PRINT + k * 4) === w))
    return "the text print doesn't match";
  if (!TABLE_WORDS.every(([at, w]) => word(at) === w)) return "the halls' table doesn't match";
  if (lobby(NAME_CALL) !== jalTo(NAME)) return "the list's name call doesn't match";
  if (!PRINTER_LOAD.every(([at, w]) => lobby(at) === w)) return "the list's printer doesn't match";
  if (!WINDOW.every(([at, w]) => lobby(at) === w)) return "the list's window doesn't match";
  if (!COLUMNS.every(([at, x]) => reader.buf.readInt16LE(at - loadBase) === x))
    return "the list's columns don't match";
  const scanInfo = findImports(elf, segment).get(SCAN_INFO_NID);
  if (scanInfo === undefined || word(SCAN_INFO_CALL) !== jalTo(scanInfo))
    return "the scan's list call doesn't match";
  if (!NET_FAILED.every(([at, w]) => lobby(at) === w)) return "the hall's net check doesn't match";
  if (!MESSAGE_CALLS.every((at) => lobby(at) === jalTo(MESSAGE) && lobby(at + 4) === MESSAGE_ID))
    return "the hall's error message doesn't match";
  return {
    externs: {
      rf_hall_name: NAME,
      rf_hall_table: TABLE,
      rf_hall_print: PRINT,
      rf_hall_printer: PRINTER,
      rf_hall_scan_info: scanInfo,
      rf_hall_message: MESSAGE,
      rf_hall_net: NET,
    },
    calls: [
      { call: NAME_CALL, target: NAME, overlay: game.lobbyTask },
      { call: SCAN_INFO_CALL, target: scanInfo },
      ...MESSAGE_CALLS.map((call) => ({ call, target: MESSAGE, overlay: game.lobbyTask })),
    ],
  };
}

/** Widens the list's window and moves its columns apart, for the marks. */
function widen(game: GameData, edits: Edits): void {
  const lobby = edits.overlay(game.lobbyTask);
  const base = game.lobbyTask.ovl.loadBase;
  for (const [at, , w] of WINDOW) lobby.writeUInt32LE(w, at - base);
  for (const [at, , x] of COLUMNS) lobby.writeInt16LE(x, at - base);
}

const TITLE = "Online Gathering Hall";

export const hallMarks: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["online.play"],
  prepare: ({ game, edits }) => {
    const found = findHallMarks(game);
    if (typeof found === "string") return found;
    return {
      objects: decodeObjects(HALL_MARKS_OBJECTS),
      externs: found.externs,
      // Appended to the loader's other calls, so none of their sites move: the blob knows it by its target.
      calls: found.calls,
      finish: (applied, inMenu) => {
        if (applied && inMenu) widen(game, edits);
        return onlinePartReport(
          TITLE,
          "The Online Gathering Hall opens only on Whetstone's ad hoc server, and its list marks each hall with hunters in it with a ●.",
          applied,
          inMenu,
        );
      },
    };
  },
};
