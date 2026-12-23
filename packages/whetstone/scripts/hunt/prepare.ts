/** Gets a build ready to hunt on: its disc, and a savestate in the village. */
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { buildDisc } from "./disc.js";
import type { Base } from "./hunt.js";
import { Player } from "./player.js";
import { Psp, PspHung } from "./psp.js";
import { symbolsFor } from "./symbols.js";

/** The save hunts are played with: only ever copied. */
const SAVE =
  process.env.HUNT_SAVE ?? path.join(homedir(), ".config/ppsspp/PSP/SAVEDATA/WHSTONE_EU");

/** Builds into `dir` (about 0.9 GB); a folder already prepared is used as it is. */
export async function prepare(dir: string, whetstone?: string): Promise<Base> {
  const base: Base = {
    iso: path.join(dir, "whetstone.iso"),
    state: path.join(dir, "village.ppst"),
    save: path.join(dir, path.basename(SAVE)),
  };
  if (existsSync(base.state)) return base;
  mkdirSync(dir, { recursive: true });
  await buildDisc(base.iso, whetstone);
  cpSync(SAVE, base.save, { recursive: true });
  try {
    await toVillage(base, path.join(dir, "boot"));
  } catch (error) {
    // PPSSPP now and then stops answering as a disc boots, then boots it the next time.
    if (!(error instanceof PspHung)) throw error;
    await toVillage(base, path.join(dir, "boot"));
  }
  await symbolsFor(dir, base.iso, whetstone ?? path.resolve(import.meta.dirname, "../.."));
  return base;
}

/** Boots the disc into the village and saves the base's state there. */
async function toVillage(base: Base, boot: string): Promise<void> {
  rmSync(boot, { recursive: true, force: true });
  cpSync(base.save, path.join(boot, "memstick/PSP/SAVEDATA", path.basename(SAVE)), {
    recursive: true,
  });
  const psp = await Psp.launch({ iso: base.iso, dir: boot });
  try {
    const player = await Player.start(psp, {
      seed: 0,
      seconds: 120,
      checks: [],
      record: () => {},
    });
    while (player.world.place !== "town") await player.wait(0.5);
    // The village fades in, then a new build's welcome window opens.
    await player.wait(12);
    await player.press("cross", 3);
    await psp.saveState(base.state);
  } finally {
    await psp.close();
  }
  rmSync(boot, { recursive: true });
}
