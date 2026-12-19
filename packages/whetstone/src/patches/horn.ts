/**
 * The Hunting Horn rework (`weapons.huntingHorn`), FUComplete's "HH rework"
 * (FUComplete/Patch, `mods/hh_rework.asm` and `modloader/fileops.asm`
 * MLFP0051) brought to every disc: the notes a hunter has played are kept
 * through most hits, and the swings and pokes hit as FUComplete has them.
 * docs/hunter.md, "Hunting Horn rework", has the rules.
 *
 * What the game does (`game_task`, read statically on all four discs: EU
 * addresses, US 0x100 higher, JP and FUC 0x09BAC0B8 and 0x09BF7900):
 *
 * - The notes are the bytes at hunter `+0x1102` to `+0x110A`. One routine
 *   (EU 0x09BB0E08), ten words, clears them: `sb $zero, 0x1102($a0)` and
 *   on to `0x110A`, then `jr $ra`. Four calls make it (EU 0x09A659EC,
 *   0x09A65E34, 0x09A6718C, 0x09A6CF9C), each with the hunter in `$a0` (and
 *   `$s0`), as the hunter is knocked out of what it was doing: by a hit, a
 *   fall, a status or putting the weapon away. So any hit loses the notes.
 * - The Hunting Horn's attack rows are 24 bytes each (mhfu-extract
 *   `motion-values.ts`), the swings two rows of motion value 27 and KO 15,
 *   and the two pokes after them rows of motion value 12 whose byte 9 is 1:
 *   their impact hits count towards KO and exhaust. 2 counts them towards a
 *   tail cut instead.
 *
 * FUComplete, with its toggle on, writes over the routine as `game_task`
 * loads, with a jump to its own check, and writes the rows' bytes. Its check
 * reads the hunter's upper-body motion (`+0x326`), its high byte: 0 clears
 * the notes unless the action (`+0x298`, group and ID) is the short fall, 1
 * only for a KO, sleep, paralysis, snowman or cart, 4 only for putting the
 * weapon away, standing or moving; anything else keeps them.
 *
 * Here the routine's four calls are hook 8's (`blob/horn.c`), so nothing
 * FUComplete writes is changed: on its disc, with its toggle on, the call
 * that clears goes on to its check, which agrees. The rows get FUComplete's
 * bytes, the same ones it writes (`fucomplete.ts` allows that).
 */
import { decodeObjects } from "../blob/link.js";
import { HORN_OBJECTS } from "../blob/horn-object.js";
import type { Edits } from "../edits.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { LoaderCall } from "./game-hooks.js";
import { FUC_HORN_ROWS } from "./fucomplete.js";
import { JR_RA, findUnique, jalsTo } from "./mips.js";

/** The routine that clears the notes: `sb $zero, 0x1102($a0)` to `0x110A`, `jr $ra` before the last. */
export const CLEAR_NOTES = [
  0xa0801102,
  0xa0801103,
  0xa0801104,
  0xa0801105,
  0xa0801106,
  0xa0801107,
  0xa0801108,
  0xa0801109,
  JR_RA,
  0xa080110a,
] as const;

/** The calls of it the game makes: four on every disc. */
export const CLEAR_CALLS = 4;

/**
 * The Horn's swings and pokes in the game, exactly: four rows of 24
 * bytes, the same on every disc.
 */
export const HORN_ROWS = Buffer.from(
  [
    "1c0e1b0100001e1e2801100000000001030000000f040800",
    "280c1b0100001e1e2801100000000001030000000f020800",
    "10060c0100001e1e0a011100000000010300000000020200",
    "10060c0100001e1e0a011100000000010300000000020200",
  ].join(""),
  "hex",
);

/** FUComplete's bytes in the rows, offset from the first and value (`fucomplete.ts`). */
export const HORN_BYTES = FUC_HORN_ROWS.bytes;

export interface HornSites {
  /** The routine that clears the notes. */
  clear: number;
  /** Hook 8's calls: the game's calls of it. */
  calls: LoaderCall[];
  /** The rows' file offset in `game_task`. */
  rows: number;
}

/** The routine, its calls and the Horn's rows in `game_task`, or why they can't be found. */
export function findHornSites(gameTask: LoadedOverlay): HornSites | string {
  const { reader, loadBase } = gameTask.ovl;
  const buf = reader.buf;
  const segment = { offset: 0, vaddr: loadBase, size: buf.length };
  const words = Array.from({ length: HORN_ROWS.length / 4 }, (_, k) =>
    HORN_ROWS.readUInt32LE(k * 4),
  );
  const [clear, rows] = findUnique(buf, segment, [CLEAR_NOTES, words], (w) => w);
  if (clear == null) return "this game's notes code doesn't match";
  const calls = jalsTo(buf, segment, clear);
  if (calls.length !== CLEAR_CALLS) return "this game's notes code doesn't match";
  if (rows == null) return "this game's Hunting Horn attacks don't match";
  return {
    clear,
    calls: calls.map((call) => ({ call, target: clear, overlay: gameTask })),
    rows: rows - loadBase,
  };
}

/** Gives the Horn's rows FUComplete's bytes. */
export function patchHornRows(gameTask: LoadedOverlay, rows: number, edits: Edits): void {
  const file = edits.overlay(gameTask);
  for (const [at, value] of HORN_BYTES) file[rows + at] = value;
}

export const hornObjects = () => decodeObjects(HORN_OBJECTS);

export const huntingHorn: LoaderFeature = {
  title: "Hunting Horn rework",
  on: (settings) => settings["weapons.huntingHorn"],
  prepare: ({ game }) => {
    const sites = findHornSites(game.gameTask);
    if (typeof sites === "string") return sites;
    return {
      objects: hornObjects(),
      externs: { rf_horn_clear: sites.clear },
      calls: sites.calls,
      patch: (edits) => patchHornRows(game.gameTask, sites.rows, edits),
      report: {
        title: "Hunting Horn rework",
        notes: [
          "FUComplete's Hunting Horn rework: the notes played are kept through hits, and lost only to a fall, a KO, sleep, paralysis, a snowman, a cart or putting the Horn away. The swings hit harder (motion value 31 from 27, KO 18 from 15), and the pokes count towards a tail cut rather than KO and exhaust.",
        ],
        lines: [],
        summary: "Hunting Horn rework: on",
      },
    };
  },
};
