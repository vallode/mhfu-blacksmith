/** The local disc images some tests check the finders against, skipped where they're missing. */
import { existsSync, readFileSync } from "node:fs";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { memorySource } from "./fixtures.js";

const PSP = "/Applications/Games/PSP/";

/** The EU disc: `MHFU_DISC`, or the one the extract cache was unpacked from, or the usual place. */
function euDisc(): string {
  if (process.env.MHFU_DISC) return process.env.MHFU_DISC;
  const manifest = new URL("../../mhfu-extract/.cache/mhfu/manifest.json", import.meta.url);
  if (existsSync(manifest)) {
    const { isoPath } = JSON.parse(readFileSync(manifest, "utf8")) as { isoPath?: string };
    if (isoPath && /Europe|ULES/i.test(isoPath)) return isoPath;
  }
  return PSP + "Monster Hunter Freedom Unite (Europe) (En,Fr,De,Es,It).iso";
}

export const DISCS = {
  EU: euDisc(),
  US: PSP + "Monster Hunter Freedom Unite (USA) (En,Fr,De,Es,It).iso",
  JP: PSP + "Monster Hunter Portable 2nd G (Japan, Asia).iso",
  FUC: PSP + "Monster Hunter Portable 2nd G_FUC.iso",
};
export type DiscName = keyof typeof DISCS;

export const loadDisc = async (path: string) => {
  const source = new OverlaySource(memorySource(readFileSync(path)));
  return loadGame(source, new PatchableImage(source).iso);
};
