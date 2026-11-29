/**
 * Loads the monster overlays from an `unpack`ed directory. `unpack` keeps
 * the vendored file names for both JP and EU (`filelist-eu.json` maps the EU
 * indexes), so they are always `data-bin/overlay/game_task.ovl` and
 * `game_sub.ovl`. Hitzones, tolerances and rewards are all in those two; the
 * per-monster `emXX.ovl` files hold species code (`loadEmOverlays`).
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseOvl, type OvlFile } from "../container/ovl.js";

export interface MonsterOverlays {
  gameTask: OvlFile;
  gameSub: OvlFile;
}

export const OVERLAY_DIR = path.join("data-bin", "overlay");

export async function loadMonsterOverlays(unpackedDir: string): Promise<MonsterOverlays> {
  const dir = path.join(unpackedDir, OVERLAY_DIR);
  const load = async (name: string) => parseOvl(await readFile(path.join(dir, name)));
  return { gameTask: await load("game_task.ovl"), gameSub: await load("game_sub.ovl") };
}

/**
 * Every `emNN.ovl`, by its number. A file that doesn't parse is left out,
 * and `onSkip` told why.
 */
export async function loadEmOverlays(
  unpackedDir: string,
  onSkip: (name: string, reason: string) => void = () => {},
): Promise<Map<number, OvlFile>> {
  const dir = path.join(unpackedDir, OVERLAY_DIR);
  const out = new Map<number, OvlFile>();
  for (const name of await readdir(dir)) {
    const match = /^em(\d+)\.ovl$/.exec(name);
    if (!match) continue;
    try {
      out.set(Number(match[1]), parseOvl(await readFile(path.join(dir, name))));
    } catch (err) {
      onSkip(name, err instanceof Error ? err.message : String(err));
    }
  }
  return out;
}
