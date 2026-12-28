/**
 * FUComplete's code that rewrites the game's overlays as they load.
 *
 * A FUComplete disc is a JP disc whose EBOOT loads `disc0:/FUC/PRELOAD.BIN`
 * (1.4.0) or `disc0:/FUC/loader.bin` (1.3.0 to 1.3.1). That loader writes
 * over words of some DATA.BIN overlays each time one is read into memory, at
 * fixed addresses, expecting the game's own words around them (FUComplete/Patch,
 * `modloader/fileops.asm`: MLFP0046, MLFP0050, MLFP0051, MLFP0053, by DATA.BIN
 * index). Some are gated
 * by its settings, which a disc doesn't tell, so all of them count. The
 * addresses are 1.4.0's, which include every one 1.3's loader writes.
 *
 * Whetstone mustn't change those words: whatever it writes there is replaced
 * as the overlay loads, and the code around FUComplete's jumps no longer is
 * what they expect. Hall equipment's first version did, and the farm's and the
 * hall's Item Box crashed (`hall-equipment.ts`). `fucompleteClashes` finds
 * any word Whetstone changed that FUComplete writes, for the log, where
 * `pnpm check:discs` fails on it, unless the change is FUComplete's own
 * data bytes (`FUC_HORN_ROWS`) or the words it clears (`FUC_SIEGE_CAPS`),
 * which it writes again to the same effect.
 */
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import type { Edits } from "../edits.js";
import type { GameData } from "../game/load.js";
import type { Report } from "../report.js";

/** The loader FUComplete's EBOOT reads from the disc: 1.4.0's, and 1.3's. */
const FUC_14_LOADER = Buffer.from("disc0:/FUC/PRELOAD.BIN\0", "latin1");
const FUC_13_LOADER = Buffer.from("disc0:/FUC/loader.bin\0", "latin1");

/** Whether `vanillaEboot` is FUComplete's (1.3.0 or later): it loads FUComplete's loader. */
export const isFuComplete = (vanillaEboot: Buffer): boolean =>
  vanillaEboot.includes(FUC_14_LOADER) || isFuComplete13(vanillaEboot);

/** Whether it's FUComplete 1.3's, whose loader keeps its code elsewhere than 1.4.0's. */
export const isFuComplete13 = (vanillaEboot: Buffer): boolean =>
  vanillaEboot.includes(FUC_13_LOADER);

/** The words at `at` + each of `bytes` (byte offsets; a byte's word counts). */
const words = (at: number, ...bytes: number[]) => bytes.map((b) => (at + b) & ~3);
const run = (at: number, n: number) => Array.from({ length: n }, (_, k) => at + k * 4);

/**
 * The data bytes FUComplete writes into the Hunting Horn's rows of
 * `game_task` (51) as it loads ("Fix HH poke MV"): offsets from `at` and
 * their values, always the same. `horn.ts` writes these too.
 */
export const FUC_HORN_ROWS = {
  at: 0x09bf7900,
  bytes: [
    [0x02, 31], // the first swing's motion value, 27
    [0x14, 18], // its KO, 15
    [0x1a, 31], // the second swing's motion value
    [0x2c, 18], // its KO
    [0x39, 2], // the first poke's kind, 1: a tail cut's, not KO and exhaust
    [0x51, 2], // the second poke's
  ] as readonly (readonly [number, number])[],
};

/**
 * The words of `game_task` (51) FUComplete clears with its Lao/Shen cap
 * removal on. `siege-cap.ts` clears them too, on every disc.
 */
export const FUC_SIEGE_CAPS: readonly number[] = words(
  0x09ac3148,
  0,
  4,
  8,
  0xc,
  0x7c,
  0x80,
  0x84,
  0x88,
);

/** Each overlay's words FUComplete writes as it loads, by DATA.BIN index. */
export const FUCOMPLETE_LOAD_WRITES: ReadonlyMap<number, readonly number[]> = new Map([
  // option_task: nativePSPToggle.
  [46, words(0x09a5ae14, 0, 4)],
  // lobby_task: GatherFarm, QuestReallocCheck, EventQuestRead, EventQuestCap, GHChestCheck,
  // GHChestRotCheck, GHDrinkCheck.
  [
    50,
    [
      ...words(0x09aaa0f0, 0, 4, 0xc),
      ...words(0x09a834f8, 0, 4),
      ...words(0x09a822e8, 0, 4),
      ...words(0x09a835b0, 0, 4),
      ...words(0x09aa8de8, 0, 4, 0xc),
      ...words(0x09aa8df8, 0, 4),
      ...words(0x09aa734c, 0),
    ],
  ],
  // game_task: GatherCrouched, GatherStanding, the Lao/Shen caps, HHReworkAniChecks, the
  // Hunting Horn's poke motion values.
  [
    51,
    [
      ...words(0x09a9cba4, 0, 4),
      ...words(0x09a630c0, 0, 4),
      ...FUC_SIEGE_CAPS,
      ...run(0x09bac0b8, 10), // the notes routine, all ten words
      ...words(FUC_HORN_ROWS.at, ...FUC_HORN_ROWS.bytes.map(([at]) => at)),
    ],
  ],
  // ChallengeQuestsAddr1 and 2.
  [53, words(0x09a5ef1c, 0).concat(words(0x09a69514, 0))],
]);

/** The game's word `word` at `at` of `game_task` as FUComplete's own data and clearing leave it. */
function withFucBytes(word: number, at: number): number {
  if (FUC_SIEGE_CAPS.includes(at)) return 0;
  for (const [offset, value] of FUC_HORN_ROWS.bytes) {
    const k = FUC_HORN_ROWS.at + offset - at;
    if (k >= 0 && k < 4) word = (word & ~(0xff << (k * 8))) | (value << (k * 8));
  }
  return word >>> 0;
}

/** Each word Whetstone changed that FUComplete's loader writes, as `index:address`. */
export function fucompleteClashes(game: GameData, edits: Edits): string[] {
  const out: string[] = [];
  for (const [index, list] of FUCOMPLETE_LOAD_WRITES) {
    const edited = edits.files.get(index);
    if (!edited) continue;
    let before, after;
    try {
      before = parseOvl(Buffer.from(game.dataBin.read(index)));
      after = parseOvl(edited);
    } catch {
      continue; // not an overlay on this disc
    }
    const base = before.loadBase;
    const inside = (buf: Buffer, at: number) => at - base >= 0 && at - base + 4 <= buf.length;
    for (const at of new Set(list)) {
      const name = `${index}:0x${at.toString(16).toUpperCase().padStart(8, "0")}`;
      // Outside the file, the list is wrong for this disc and can't be checked: said as a clash.
      if (!inside(before.reader.buf, at) || !inside(after.reader.buf, at)) {
        out.push(`${name} (not in the file)`);
      } else {
        const was = before.reader.buf.readUInt32LE(at - base);
        const now = after.reader.buf.readUInt32LE(at - base);
        if (was !== now && (index !== 51 || now !== withFucBytes(was, at))) {
          out.push(name);
        }
      }
    }
  }
  return out;
}

/** The log's report of `clashes`, which `pnpm check:discs` fails on. */
export const fucompleteReport = (clashes: readonly string[]): Report => ({
  title: "FUComplete",
  notes: [
    `FUComplete rewrites words this disc changed when their code loads: ${clashes.join(", ")}.`,
  ],
  lines: [],
  summary: `FUComplete rewrites words this disc changed: ${clashes.length}`,
});
