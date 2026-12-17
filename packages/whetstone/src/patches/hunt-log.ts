/**
 * The hunts kept (`quests.huntStats`): what `blob/hunt-log.c` needs to add up
 * a hunter's hunts in the save and to write each in a file beside it.
 * `docs/hunt-stats.md`, "All hunts", has both layouts.
 *
 * What the game does (EU addresses):
 *
 * - A save is copied into the file about to be written at two places
 *   (`findSaveCopies`), both by the save dialogs' object, which the global
 *   0x09A44C60 holds. It's the title menu's select object, whose stub in the
 *   EBOOT has the global (`findTitleGlobals`).
 * - That object's `+0x18` is its `SceUtilitySavedataParam`: the result is at
 *   `+0x34`, the mode at `+0x48`. Its `+0x970` is 1 from
 *   `sceUtilitySavedataInitStart` (EU 0x088BF858 and four more) until the
 *   utility is done.
 * - The file calls are the EBOOT's own imports: it has `sceIoWrite`,
 *   `sceIoLseek` and `sceIoRename` on every disc, and the clock's.
 */
import type { GameData } from "../game/load.js";
import { findTitleGlobals } from "./boot.js";
import { findImports } from "./code-loader.js";
import { findSaveCopies } from "./contract-fee.js";
import { isFuComplete } from "./fucomplete.js";
import type { HookCall } from "./game-hooks.js";
import { codeSegment } from "./mips.js";
import { whetstoneSaveFolder } from "./save-folder.js";

const IMPORTS = {
  rf_hunts_write: 0x42ec03ac, // sceIoWrite
  rf_hunts_lseek: 0x27eb27b8, // sceIoLseek
  rf_hunts_rename: 0x779103a0, // sceIoRename
  rf_hunts_clock: 0xe7c27d1b, // sceRtcGetCurrentClockLocalTime
} as const;

/** What the blob's hunts need, and the calls that copy the save into its file. */
export function prepareHuntLog(
  game: Pick<GameData, "eboot" | "discId">,
): { externs: Record<string, number>; data: Record<string, Buffer>; calls: HookCall[] } | string {
  const copies = findSaveCopies(game.eboot);
  if (typeof copies === "string") return copies;
  const title = findTitleGlobals(game.eboot);
  if (typeof title === "string") return title;
  const imports = findImports(game.eboot, codeSegment(game.eboot)!);
  const externs: Record<string, number> = {
    rf_stats_save_copy: copies.copy,
    rf_hunts_task: title.saveDialogs,
  };
  for (const [name, nid] of Object.entries(IMPORTS)) {
    const stub = imports.get(nid);
    if (stub === undefined) return "this EBOOT doesn't import the calls to write a file";
    externs[name] = stub;
  }
  const folder = whetstoneSaveFolder(game.discId, isFuComplete(game.eboot)) ?? "";
  return {
    externs,
    data: { rf_hunts_folder: Buffer.from(`${folder}\0`, "latin1") },
    calls: copies.calls,
  };
}
