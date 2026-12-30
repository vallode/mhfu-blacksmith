/**
 * Opening a disc to patch, apart from run.ts so that the web app's check has it
 * without the mods.
 */
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import type { RandomAccessSource } from "mhfu-extract/src/container/source.js";
import { openForPatching, UndoError, type OpenedDisc } from "../disc/undo.js";
import { checkDisc, type DiscCheck } from "./load.js";

/**
 * Opens a disc to patch: an original as it is, a disc Whetstone made as the
 * original it came from (`openForPatching`), which must read as a supported,
 * unpatched disc. Throws `UndoError` for a Whetstone disc that can't be
 * updated; the web app's check calls this too, so it and the run agree.
 */
export function openDisc(source: RandomAccessSource): OpenedDisc {
  const opened = openForPatching(source, new Iso9660Reader(source));
  if (!opened.previous) return opened;
  let check: DiscCheck;
  try {
    check = checkDisc(new Iso9660Reader(opened.source));
  } catch (error) {
    throw new UndoError(
      `its undo record gives back a disc that can't be read: ${(error as Error).message}`,
    );
  }
  if (!check.supported || check.patched) {
    throw new UndoError("its undo record doesn't give back an unpatched disc");
  }
  return opened;
}
