/**
 * Options in the game, without making a disc for each: one built disc is
 * cloned, the option's stage files are written over its own (they keep their
 * length), and the hunter walks in from a savestate of the area next door.
 */
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import { openDiscImage } from "mhfu-extract/src/container/image.js";
import { Edits } from "../../src/edits.js";
import { loadGame } from "../../src/game/load.js";
import { patchShortcuts, SHORTCUTS, type Shortcut } from "../../src/patches/shortcuts.js";
import { mouthAxes } from "../../src/patches/stage-mouth.js";
import type { Base } from "../hunt/hunt.js";
import { DISC, GAME } from "../hunt/layout.js";
import { Player } from "../hunt/player.js";
import { Psp } from "../hunt/psp.js";
import { buildOf, OWN, withPictures } from "../hunt/tour/builds.js";
import { shoot } from "../hunt/tour/shoot.js";
import { parseSteps, takeSteps } from "../hunt/tour/steps.js";
import { shortcutOf, type Option } from "./options.js";

/** From the village to the Swamp's camp: the Chief's gathering quest, by day or by night. */
const HUD = "save:13=03 save:14=03 save:15=02 save:3664=02 save:3665=02";
/**
 * The other games' saves are of a new hunter: this clears the Village's quests up to
 * 3★ and the Urgent after them (their bits in the save's cleared list, +0x4428),
 * and hears out what the Chief says about each. The list then opens on 4★, not EU's 6★.
 */
const UNLOCK =
  GAME === "eu"
    ? ""
    : `save:${0x4428 + 34 - 0x666e0}=80ffffffffff02 tp:10540,-781,8577 ` +
      "cross:1.5 cross*7:2 circle*3:1 cross*6:2 circle*3:1 cross*7:2 circle*3:1 ";
const quest = (night: boolean) =>
  `${UNLOCK}tp:10540,-781,8577 cross:1.5 cross:2 up*${GAME === "eu" ? 3 : 1} cross:2 cross:2 ${night ? "right*12 " : ""}cross:1.5 cross:2 cross:1.5 ` +
  `${HUD} tp:11088,-4,12121 wait:1 square:1 until:quest wait:4 cross:1 down cross:8`;
/** Each pair of stages: the way to the area before 8 and the one before 9. */
const WAYS = [
  ["area:158 area:157", "area:158 area:157 area:159"],
  ["area:72 area:71", "area:72 area:71 area:73"],
] as const;

export interface Shot {
  option: Option;
  end: 0 | 1;
  night: boolean;
}

/** The savestates next door, made once a build and for its steps. */
async function statesOf(dir: string, base: Base): Promise<(shot: Omit<Shot, "option">) => string> {
  const folder = path.join(dir, "shortcuts");
  mkdirSync(folder, { recursive: true });
  const steps = ({ end, night }: Omit<Shot, "option">) =>
    `${quest(night)} ${WAYS[night ? 1 : 0][end]} wait:1`;
  const file = (shot: Omit<Shot, "option">) => {
    const key = createHash("sha256").update(steps(shot)).digest("hex").slice(0, 8);
    return path.join(folder, `${shot.night ? "night" : "day"}-${shot.end}-${key}.ppst`);
  };
  await Promise.all(
    [false, true].flatMap((night) =>
      ([0, 1] as const).map(async (end) => {
        const save = file({ end, night });
        if (existsSync(save)) return;
        // Under its own name only once it's whole.
        const made = save.replace(".ppst", ".new.ppst");
        const png = save.replace(".ppst", ".png");
        await shoot({ base, steps: steps({ end, night }), png, save: made });
        renameSync(made, save);
      }),
    ),
  );
  return file;
}

async function editsOf(shortcut: Shortcut): Promise<Map<string, Buffer>> {
  const { source, iso } = openDiscImage(DISC);
  try {
    const game = await loadGame(source, iso);
    const edits = new Edits(game);
    const { lines } = patchShortcuts(game, edits, [shortcut]);
    if (lines[0]!.text !== "joined") throw new Error(lines[0]!.text);
    const names = new Map([...loadFileList(game.region)].map(([index, name]) => [name, index]));
    const files = shortcut.stages.flat().flatMap((stage) => {
      const n = String(stage).padStart(3, "0");
      return [`stage/st${n}.pac`, `overlay/stage${n}.ovl`];
    });
    return new Map(files.map((name) => [name, Buffer.from(edits.dataFileNow(names.get(name)!))]));
  } finally {
    source.close();
  }
}

/** Writes an option's files into a disc made from the same source as this. */
async function writeOption(iso: string, shortcut: Shortcut): Promise<void> {
  const made = openDiscImage(iso);
  const file = openSync(iso, "r+");
  try {
    const game = await loadGame(made.source, made.iso);
    const names = new Map([...loadFileList(game.region)].map(([index, name]) => [name, index]));
    const now = await editsOf(SHORTCUTS[0]!);
    for (const [name, data] of await editsOf(shortcut)) {
      const index = names.get(name)!;
      // No other mod changes these, or this would undo it.
      if (!game.dataBin.read(index).equals(now.get(name)!))
        throw new Error(
          `${name} has other changes; if SHORTCUTS was edited since this was started, start it again`,
        );
      const stored = game.dataBin.encode(index, data);
      writeSync(
        file,
        stored,
        0,
        stored.length,
        game.dataBinEntry.lba * 2048 + game.dataBin.offsetOf(index),
      );
    }
  } finally {
    closeSync(file);
    made.source.close();
  }
}

/**
 * Has the hunter come up to the mouth from next door, takes the picture, then
 * runs on in; what became of the hunter.
 */
async function visit(
  base: Base,
  state: string,
  png: string,
  shortcut: Shortcut,
  { end, night }: Omit<Shot, "option">,
): Promise<string> {
  const { mouth, ground } = shortcut.ends[end];
  const at = (s: number, d: number) => {
    const [x, , z] = mouthAxes(mouth).world([s, 0, d]);
    return { x, y: ground + 30, z };
  };
  const dir = png.replace(".png", ".run");
  const save = path.join(dir, "there.ppst");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const play = async <T>(
    from: string,
    graphics: boolean,
    act: (player: Player, psp: Psp) => Promise<T>,
  ) => {
    const psp = await Psp.launch({ iso: base.iso, state: from, dir, graphics, align: 0.5 });
    try {
      const player = await Player.start(psp, {
        seed: 0,
        seconds: 60,
        checks: [],
        record: () => {},
      });
      return await act(player, psp);
    } finally {
      await psp.close();
    }
  };
  await play(state, false, async (player, psp) => {
    await takeSteps(player, parseSteps(`area:${shortcut.stages[night ? 1 : 0]![end]} wait:1`));
    await player.teleport(at(-90, -1000));
    for (let k = 0; k < 14; k++) await player.toward(at(-90, 600));
    // L swings the camera round behind them.
    await takeSteps(player, parseSteps("wait:0.5 ltrigger:1.2"));
    await psp.saveState(save);
  });
  await play(save, true, async (_, psp) => writeFileSync(png, await psp.screenshot()));
  const walk = await play(save, false, async (player) => {
    const from = player.world.hunter!.area;
    for (let k = 1; k <= 60; k++) {
      await player.toward(at(0, 600));
      const area = player.world.hunter?.area ?? from;
      if (area !== from) return `${from} → ${area} in ${(k / 10).toFixed(1)} s`;
    }
    return `STUCK in ${from}`;
  });
  // Kept when something went wrong, for its log.
  rmSync(dir, { recursive: true, force: true });
  return walk;
}

/** Pictures of each, into `out` as `<option>-<area>-<day|night>.png`, and whether a hunter gets through. */
export async function shootOptions(
  shots: readonly Shot[],
  out: string,
): Promise<{ png: string; walk: string }[]> {
  mkdirSync(out, { recursive: true });
  const build = await buildOf(OWN);
  const { base } = build;
  const state = await withPictures(build, () => statesOf(build.dir, base));
  const discs = new Map<string, { iso: string; shortcut: Shortcut }>();
  const done: { png: string; walk: string }[] = [];
  const clear = () => {
    for (const { iso } of discs.values()) rmSync(iso, { force: true });
  };
  // A disc is close to 1 GB: gone too if this is stopped halfway.
  process.once("exit", clear);
  try {
    for (const { option } of shots) {
      if (discs.has(option.id)) continue;
      const [iso, shortcut] = [path.join(out, `${option.id}.iso`), shortcutOf(option)];
      discs.set(option.id, { iso, shortcut });
      copyFileSync(base.iso, iso, constants.COPYFILE_FICLONE);
      await writeOption(iso, shortcut);
    }
    const queue = shots.map((shot, k) => ({ shot, k }));
    const work = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { option, end, night } = next.shot;
        const { iso, shortcut } = discs.get(option.id)!;
        const png = path.join(out, `${option.id}-${8 + end}-${night ? "night" : "day"}.png`);
        const walk = await visit({ ...base, iso }, state({ end, night }), png, shortcut, {
          end,
          night,
        });
        done[next.k] = { png, walk };
      }
    };
    // The discs go once every hunter is off them, and after an error no more set out.
    const ends = await Promise.allSettled(
      Array.from({ length: 5 }, () => work().finally(() => (queue.length = 0))),
    );
    for (const end of ends) if (end.status === "rejected") throw end.reason;
  } finally {
    clear();
    process.removeListener("exit", clear);
  }
  return done;
}
