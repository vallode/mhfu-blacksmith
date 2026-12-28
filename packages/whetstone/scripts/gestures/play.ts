/**
 * `pnpm --filter whetstone exec tsx scripts/gestures/play.ts <gesture>...
 * [--turn 180,90] [--body draft,plcom-1] [--out folder]`: compiles gestures and plays them in the EU game, headless,
 * from the tour's village, a picture 30 times a second, as the game draws. The motion goes in
 * spare memory and a free slot of the game's own table: no disc is changed.
 * Every gesture, body and way to face is played side by side, each in a folder
 * of its own in `--out`, or by default with the tour's pictures, outside the repo.
 *
 * A gesture breathes as the hunter's idle does (breathe.ts); `--body` gives it
 * another motion's body, or `draft` none, and `--find` lists those that move
 * most like it. `--wear worst,gravios --sex man,woman` plays each in each of
 * those (outfits.ts). `plcom-621` in a gesture's place plays the game's own.
 */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { isAhi, readAhi } from "mhfu-extract/src/models/ahi.js";
import { readMotionBank } from "mhfu-extract/src/models/motion.js";
import { writeMotion } from "mhfu-extract/src/models/motion-write.js";
import { readPac } from "mhfu-extract/src/models/pac.js";
import { cachePaths } from "mhfu-extract/src/cli/paths.js";
import { ownUnit } from "../hunt/party/game.js";
import { Psp } from "../hunt/psp.js";
import { FLAT_OUT, takeRoom, TOURS } from "../hunt/room.js";
import { buildOf, CHECKOUT, OWN, withPictures } from "../hunt/tour/builds.js";
import { chosen, stateOf, tour } from "../hunt/tour/tour.js";
import { borrowBody, idleUnder, type Source } from "../../src/gestures/breathe.js";
import { findBodies, judge } from "./borrow.js";
import { compileGesture, type Gesture } from "./compile.js";
import { clap } from "./clap.js";
import { flowing } from "./flow.js";
import { dress, OUTFITS, SEXES } from "./outfits.js";
import { salute } from "./salute.js";
import { stepped } from "./steps.js";
import { shrug } from "./shrug.js";

const GESTURES: Record<string, Gesture> = { salute, clap, shrug };

/** The slot it borrows: 620 to 640 are the gestures', and nothing is in 634. */
const SLOT = 634;
/** EU: the hunters' manager, whose +0x40 is the common motion bank. */
const MANAGER = 0x09a4f0c4;
/** Nothing is here in the village: checked before it's written to. */
const SPARE = 0x09f80000;
/** Its place on the Gestures page (+0x565): Bow, which plays once and ends by itself. */
const BOW = 2;
const BOW_MOTION = 621;
const UNIT = {
  group: 0x298,
  action: 0x299,
  motion: 0x324,
  start: 0x32c,
  blend: 0x334,
  frame: 0x90,
};
const UNIT_FLAGS = 0x614;
const LOADED = 0x180;
/** Which way it faces, and where it is turning to. */
const YAWS = [0x1f4, 0x320];

/** The hunter's standing idle: what a gesture breathes with. */
const IDLE = "plcom-1";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    turn: { type: "string", default: "0" },
    body: { type: "string" },
    find: { type: "boolean" },
    wear: { type: "string", default: "" },
    sex: { type: "string", default: "" },
  },
});
/** One of the game's own, by its number: `plcom-621`, to compare with. */
const NATIVE = /^plcom-\d+$/;
const natives = positionals.filter((name) => NATIVE.test(name));
const gestures = positionals.filter((name) => !NATIVE.test(name)).map((name) => GESTURES[name]);
if (!positionals.length || !gestures.every((g) => !!g))
  throw new Error(`Which gesture? ${Object.keys(GESTURES).join(", ")}`);
const out = path.resolve(
  process.env.INIT_CWD ?? ".",
  values.out ?? path.join(TOURS, "gestures", CHECKOUT),
);

const files = path.join(cachePaths().unpacked, "data-bin");
const skeleton = readPac(readFileSync(path.join(files, "player/m/reg/m_reg000.pac"))).find((e) =>
  isAhi(e.data),
)!;
const common = readMotionBank(readFileSync(path.join(files, "motion/plcom_tbl.bin")));
const bones = readAhi(skeleton.data);
const stand = [common[0]![1]!, common[1]![1]!] as const;

function library(): Source[] {
  const all: Source[] = [];
  for (const file of readdirSync(path.join(files, "motion"))) {
    const [, bank] = /^(plcom|w\d\d)_tbl/.exec(file) ?? [];
    if (!bank) continue;
    const tables = readMotionBank(readFileSync(path.join(files, "motion", file)));
    for (let g = 0; g + 1 < tables.length; g += 2)
      tables[g]!.forEach((l, k) => {
        const u = tables[g + 1]![k];
        if (l?.bones.length === 9 && u?.bones.length === 12)
          all.push({ name: `${bank}-${g * 100 + k}`, motion: [l, u] });
      });
  }
  return all;
}

const names = (values.body ?? IDLE).split(",");
const all = library();
interface Take {
  name: string;
  parts: Buffer[];
  turn: number;
  shots: number;
  outfit?: string;
  sex?: string;
}
const takes: Take[] = [];
const [outfits, sexes] = [values.wear.split(","), values.sex.split(",")];
for (const [names, known] of [
  [outfits, OUTFITS],
  [sexes, SEXES],
] as const)
  for (const name of names)
    if (name && !(name in known))
      throw new Error(`${name} is none of ${Object.keys(known).join(", ")}.`);
/** A take facing each way, in each outfit, as each sex. */
function plan(name: string, parts: Buffer[], shots: number): void {
  for (const turn of values.turn.split(",").map(Number))
    for (const outfit of outfits)
      for (const sex of sexes)
        takes.push({
          name: [name, turn, outfit, sex].filter((part) => part !== "").join("_"),
          parts,
          turn,
          shots,
          outfit: outfit || undefined,
          sex: sex || undefined,
        });
}
for (const gesture of gestures) {
  const { legs, upper, misses } = compileGesture(gesture, bones, stand);
  const draft = stepped(gesture, flowing([legs, upper], gesture.loose), bones, stand);
  // To its end, the blend into it and a moment of the idle after.
  const shots = Math.ceil(legs.frames / 2) + 16;
  console.log(
    `${gesture.name}: ${legs.frames} frames, hands and feet off by ${Math.max(0, ...misses).toFixed(1)} at most`,
  );
  if (values.find) {
    for (const { source, from, rate, cost } of findBodies(draft, bones, all).slice(0, 20))
      console.log(`${source.name} from ${from} at ${rate}: ${Math.sqrt(cost).toFixed(1)} off`);
    continue;
  }
  for (const body of names) {
    let motion = draft;
    if (body !== "draft") {
      const named = all.filter((l) => l.name === body);
      const [match] =
        body === IDLE
          ? named.map((l) => idleUnder(l, legs.frames))
          : findBodies(draft, bones, named);
      if (!match) throw new Error(`${body} is no motion as long as ${gesture.name}.`);
      motion = borrowBody(draft, match, bones);
    }
    const { head, hands, feet, sway, knees, pull, still } = judge(motion, draft, bones);
    const parts = motion.map(writeMotion);
    console.log(
      `  with ${body}: ${parts[0]!.length + parts[1]!.length} bytes, head turns ${head.toFixed(1)} degrees, ` +
        `hands drift ${hands.toFixed(1)}, feet slide ${feet.toFixed(1)}, hips sway ${sway.toFixed(1)}, ` +
        `knees bend ${knees.toFixed(0)} degrees more, ` +
        `the head is pulled ${pull.head.toFixed(1)} and a hand ${pull.hands.toFixed(1)}, still for ${still} frames`,
    );
    plan(`${gesture.name}_${body}`, parts, shots);
  }
}
for (const name of natives) {
  const motion = all.find((l) => l.name === name)?.motion;
  if (!motion) throw new Error(`The game has no ${name}.`);
  const shots = Math.ceil(motion[0].frames / 2) + 16;
  plan(`${name}_game`, motion.map(writeMotion), shots);
}
if (values.find) process.exit(0);

/** Emulators at once: each keeps a core or so busy drawing. */
const AT_ONCE = 4;
const { shares } = await takeRoom(FLAT_OUT, Math.min(AT_ONCE, takes.length) * FLAT_OUT);
const build = await buildOf(OWN);
const { base, dir } = build;
/** The village, as it was when this began: another checkout's tour may take it again. */
const village = path.join(mkdtempSync(path.join(tmpdir(), "gestures-")), "village.ppst");
process.once("exit", () => rmSync(path.dirname(village), { recursive: true, force: true }));
await withPictures(build, async () => {
  const failed = await tour({ base, dir, scenes: chosen(["village"]), jobs: 1 });
  for (const error of failed.values()) throw error;
  cpSync(stateOf(dir, "village"), village);
});

async function play({ name, parts, turn, shots, outfit, sex }: Take): Promise<void> {
  const folder = path.join(out, name); // emptied first, so never `out` itself
  rmSync(folder, { recursive: true, force: true });
  const run = path.join(folder, "run");
  mkdirSync(run, { recursive: true });
  cpSync(base.save, path.join(run, "memstick/PSP/SAVEDATA", path.basename(base.save)), {
    recursive: true,
  });
  const offline = path.join(run, "offline.ini");
  writeFileSync(offline, "[Network]\nEnableWlan = False\n");
  const psp = await Psp.launch({
    iso: base.iso,
    state: village,
    dir: run,
    graphics: true,
    align: 0.5,
    args: [`--appendconfig=${offline}`],
  });
  try {
    const u16 = (...v: number[]) => {
      const b = Buffer.alloc(v.length * 2);
      v.forEach((x, k) => b.writeUInt16LE(x, k * 2));
      return b;
    };
    const u32 = (v: number) => {
      const b = Buffer.alloc(4);
      b.writeUInt32LE(v >>> 0);
      return b;
    };
    if (outfit || sex) await dress(psp, outfit, sex);
    const size = parts[0]!.length + parts[1]!.length;
    if ((await psp.read(SPARE, size)).some(Boolean)) throw new Error("The spare memory is in use.");
    const bank = await psp.u32((await psp.u32(MANAGER)) + 0x40);
    let at = SPARE;
    for (const [p, data] of parts.entries()) {
      const slot = SLOT + p * 100;
      const table = bank + (await psp.u32(bank + Math.floor(slot / 100) * 8 + 4));
      const entry = table + (slot % 100) * 4;
      if ((await psp.u32(entry)) !== 0xffffffff) throw new Error(`Slot ${slot} has a motion.`);
      await psp.write(at, data);
      await psp.write(entry, u32(at - bank));
      at += data.length;
    }

    const unit = await ownUnit(psp);
    if (!unit) throw new Error("No hunter in the village.");
    if (turn) {
      const yaw = (await psp.read(unit + YAWS[0]!, 2)).readUInt16LE(0);
      const turned = u16((yaw + (turn / 360) * 0x10000) & 0xffff);
      for (const at of YAWS) await psp.write(unit + at, turned);
      await psp.run(0.1);
    }
    const state = async () => {
      const b = await psp.read(unit, 0x620);
      return {
        group: b[UNIT.group]!,
        action: b[UNIT.action]!,
        motion: b.readUInt16LE(UNIT.motion),
        frame: b.readFloatLE(UNIT.frame),
      };
    };
    await psp.write(unit + 0x565, Buffer.from([BOW]));
    // Its first frame sets its own motion, so ours goes in after that.
    for (let k = 0; (await state()).motion !== BOW_MOTION; k++) {
      if (k > 30) throw new Error("The hunter never started a gesture.");
      await psp.run(1 / 60);
      if ((await state()).group !== 6) await psp.write(unit + 0x565, Buffer.from([BOW]));
    }
    await psp.write(unit + UNIT.motion, u16(SLOT, SLOT + 100));
    await psp.write(unit + UNIT.start, u16(0, 0));
    await psp.write(unit + UNIT.blend, u16(6, 6));
    await psp.write(unit + UNIT_FLAGS, u32((await psp.u32(unit + UNIT_FLAGS)) & ~LOADED));

    let ended = false;
    for (let k = 0; k <= shots; k++) {
      const now = await state();
      writeFileSync(path.join(folder, `${String(k).padStart(3, "0")}.png`), await psp.screenshot());
      if (now.group !== 6) ended = true;
      await psp.run(1 / 30);
    }
    console.log(`${name}: ${size} bytes, ${ended ? "ended by itself" : "still going"}`);
  } finally {
    await psp.close();
  }
  rmSync(run, { recursive: true, force: true });
}

const waiting = [...takes];
let failures = 0;
await Promise.all(
  Array.from({ length: Math.floor(shares / FLAT_OUT) }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      try {
        await play(next);
      } catch (error) {
        // The others go on: leaving now would leave their emulators running.
        failures++;
        console.error(`${next.name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }),
);
console.log(out);
process.exit(failures ? 1 : 0);
