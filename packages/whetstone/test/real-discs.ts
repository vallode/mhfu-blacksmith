import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { FileSource } from "mhfu-extract/src/container/source.js";
import { OverlaySource } from "../src/disc/image.js";

export type Region = "EU" | "US" | "JP" | "FUC";

/** How each region's disc image is told from the others, by file name. */
const NAMES: Record<Region, RegExp> = {
  FUC: /FUC/i,
  EU: /Europe|ULES/i,
  US: /USA|ULUS/i,
  JP: /Japan|Portable 2nd G|ULJM/i,
};

/** A disc Whetstone or randomfu made, by file name: the finders look for the game's own code. */
const PATCHED = /whetstone|randomfu/i;

/** The disc images on this machine, found as `scripts/check-discs.mjs` finds them. */
function candidates(): string[] {
  const found: string[] = [];
  if (process.env.MHFU_DISC) found.push(process.env.MHFU_DISC);
  let dir = process.env.MHFU_DISCS;
  if (!dir) {
    const cache =
      process.env.MHFU_CACHE ?? new URL("../../mhfu-extract/.cache", import.meta.url).pathname;
    const manifest = path.join(cache, "mhfu/manifest.json");
    if (existsSync(manifest)) {
      const { isoPath } = JSON.parse(readFileSync(manifest, "utf8")) as { isoPath?: string };
      if (isoPath) {
        found.push(isoPath);
        dir = path.dirname(isoPath);
      }
    }
  }
  if (dir && existsSync(dir)) {
    for (const name of readdirSync(dir).sort()) {
      if (/\.iso$/i.test(name) && !PATCHED.test(name)) found.push(path.join(dir, name));
    }
  }
  return found.filter((file) => existsSync(file));
}

/**
 * The user's own disc image for `region`: `{ path }`, or `{ skip }` with the
 * reason none was found, for node:test's `skip` option. Looks at `MHFU_DISC`,
 * then the folder named by `MHFU_DISCS` or the one the extract cache was
 * unpacked from (`MHFU_CACHE` moves the cache; `pnpm link:cache` makes it).
 */
export function realDisc(region: Region): { path: string; skip?: string } {
  const file = candidates().find((c) => {
    const name = path.basename(c);
    const hit = (Object.keys(NAMES) as Region[]).find((r) => NAMES[r].test(name));
    return hit === region;
  });
  if (file) return { path: file };
  return {
    path: "",
    skip: `no ${region} disc image: set MHFU_DISCS to the folder of your discs (or MHFU_DISC), or run pnpm link:cache`,
  };
}

/**
 * A disc image read from its file as the game is loaded, rather than the
 * whole ~1 GB read into memory first: a test needs only a few of its files.
 */
export function openDisc(file: string): OverlaySource {
  return new OverlaySource(new FileSource(file));
}
