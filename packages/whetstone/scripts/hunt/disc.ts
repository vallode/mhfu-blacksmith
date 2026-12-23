/**
 * Builds the disc the hunts play: Whetstone's defaults on the EU image, but
 * straight into the village from power-on. Written as a copy-on-write clone
 * with the changed bytes over it where the disk can (APFS), so it takes
 * little room.
 *
 * Works on the checkout it's run in: an older Whetstone's disc is built by
 * running this from a worktree of it (`buildDisc` takes its folder).
 */
import { constants, copyFileSync, openSync, writeSync, closeSync, ftruncateSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const EU_DISC =
  process.env.HUNT_DISC ??
  "/Applications/Games/PSP/Monster Hunter Freedom Unite (Europe) (En,Fr,De,Es,It).iso";

export async function buildDisc(
  out: string,
  whetstone = path.resolve(import.meta.dirname, "../.."),
  log: (line: string) => void = () => {},
): Promise<void> {
  const from = (file: string) => import(pathToFileURL(path.join(whetstone, file)).href);
  const { FileSource } = (await from(
    "../mhfu-extract/src/container/source.js",
  )) as typeof import("mhfu-extract/src/container/source.js");
  const { runWhetstone } = (await from("src/run.js")) as typeof import("../../src/run.js");
  const { applyWhetstoneSettings, defaultWhetstoneSettings } = (await from(
    "src/settings.js",
  )) as typeof import("../../src/settings.js");
  const { readSegment, segmentLength } = (await from(
    "src/disc/image.js",
  )) as typeof import("../../src/disc/image.js");

  const source = new FileSource(EU_DISC);
  const settings = applyWhetstoneSettings(defaultWhetstoneSettings(), { "boot.skip": "village" });
  const { segments } = await runWhetstone(source, settings, {}, log);
  copyFileSync(EU_DISC, out, constants.COPYFILE_FICLONE);
  const file = openSync(out, "r+");
  const PIECE = 1 << 24;
  let at = 0;
  for (const segment of segments!) {
    const length = segmentLength(segment);
    if (segment.kind !== "original" || segment.start !== at) {
      for (let done = 0; done < length; done += PIECE) {
        const piece = readSegment(segment, source, done, Math.min(PIECE, length - done));
        writeSync(file, piece, 0, piece.length, at + done);
      }
    }
    at += length;
  }
  ftruncateSync(file, at);
  closeSync(file);
  source.close();
}
