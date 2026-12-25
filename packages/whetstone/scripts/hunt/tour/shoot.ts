/**
 * From a savestate, a line of steps to a savestate of where they led and a
 * picture of it. The steps are taken with nothing drawn, ten times as fast,
 * and only the last moment is drawn, from the savestate: the picture is the
 * same to the pixel. It's PPSSPP's software renderer, which draws as the PSP
 * does and the same on any machine.
 */
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { makeChecks } from "../checks/index.js";
import type { Base } from "../hunt.js";
import { Player } from "../player.js";
import { Psp } from "../psp.js";
import { parseSteps, takeSteps } from "./steps.js";

export interface Shoot {
  base: Base;
  /** The savestate to start from, if not the base's own. */
  state?: string;
  steps: string;
  /** The picture, and the savestate it's taken from. */
  png: string;
  save: string;
  /** Another picture after each step, beside `png`: slow, everything is drawn. */
  every?: boolean;
}

/** Longer than any scene takes. */
const SECONDS = 300;
/** Emulated seconds a savestate is played for, at most twice this, before it's stepped. */
const ALIGN = 0.5;

export async function shoot(options: Shoot): Promise<void> {
  const { base, png, save } = options;
  // Read first: a slip in a scene costs no emulator.
  const steps = parseSteps(options.steps);
  const dir = `${png.replace(/\.png$/, "")}.run`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(base.save, path.join(dir, "memstick/PSP/SAVEDATA", path.basename(base.save)), {
    recursive: true,
  });
  // PPSSPP as it comes, its networking off (headless turns it on): what Online offers to set up.
  const system = path.join(dir, "memstick/PSP/SYSTEM");
  mkdirSync(system, { recursive: true });
  writeFileSync(path.join(system, "ppsspp.ini"), "[Network]\nEnableWlan = False\n");
  const offline = path.join(dir, "offline.ini");
  writeFileSync(offline, "[Network]\nEnableWlan = False\n");
  const launch = (state: string, graphics: boolean) =>
    Psp.launch({
      iso: base.iso,
      state,
      dir,
      graphics,
      align: ALIGN,
      args: [`--appendconfig=${offline}`],
    });

  let psp = await launch(options.state ?? base.state, !!options.every);
  try {
    const checks = makeChecks();
    const player = await Player.start(psp, { seed: 0, seconds: SECONDS, checks, record: () => {} });
    for (const [k, step] of steps.entries()) {
      await takeSteps(player, [step]);
      if (!options.every) continue;
      const file = png.replace(/\.png$/, `.${String(k + 1).padStart(2, "0")}.png`);
      writeFileSync(file, await psp.screenshot());
    }
    await psp.saveState(save);
  } finally {
    await psp.close();
  }
  psp = await launch(save, true);
  try {
    writeFileSync(png, await psp.screenshot());
  } finally {
    await psp.close();
  }
  // Kept when something went wrong, for its log.
  rmSync(dir, { recursive: true, force: true });
}
