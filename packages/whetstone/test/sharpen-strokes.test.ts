import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import {
  HALF_CHECK,
  MODE_CHECK,
  SHARPEN_ACTION_SIGNATURE,
  SHARPEN_CALL,
  SHARPEN_WORDS,
  SPEED_CHECK,
  USE_CALL,
  findSharpenCalls,
  sharpenStrokesObjects,
} from "../src/patches/sharpen-strokes.js";
import { GAME_TASK, SAVE, bootBlob, overlayOf } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

/** The EU whetstone action's calls (hook 8's) and the routines they call. */
const ACTION = 0x09aa39b0;
const HAS_SKILL = 0x088d6a1c;
const MODE = 0x0884fa5c;
const USE = 0x088d72a4;
const SHARPEN = 0x09a67e68;

const HUNTER = 0x09b30000;
const OTHER_HUNTER = 0x090b8000;
/** Fields (blob/game.h, blob/sharpen-strokes.c). */
const FIELD = {
  index: 0x1e6,
  tool: 0x694,
  motion: 0x324,
  frame: 0x90,
  sharpness: 0x10f2,
  sharpnessMax: 0x60c,
} as const;
/** The bar's length the hunters have, and what's left of it, unless a test says otherwise. */
const BAR = 400;
/** A signed 16-bit field. */
const s16 = (cpu: { u16(a: number): number }, address: number) => (cpu.u16(address) << 16) >> 16;
const SAVE_HUNTER = 0x28;
const SPEED_SHARPENING = 0x26;
const SHARPENING_HALF = 0x27;
const MOTION_SHARPEN = 413;
const WHETSTONE = 0x99;
const WHETSTONE_OTHER = 0xe5;
const MINI_WHETSTONE = 0x363;

const f32 = (x: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(x);
  return b.readUInt32LE();
};

/** The blob with the action's three calls as hook 8's, `before` other calls ahead of them. */
function world({ skills = [] as number[], mode = 0, before = 0 } = {}) {
  const site = FIRST_CALL_SITE + before;
  const g = bootBlob({
    objects: sharpenStrokesObjects(),
    externs: {
      rf_sharpen_check_site: site,
      rf_sharpen_use_site: site + 1,
      rf_sharpen_finish_site: site + 2,
      rf_sharpen_mode: MODE,
      rf_sharpen_use: USE,
      rf_sharpen_fn: SHARPEN,
    },
    hooks: {
      calls: [
        ...Array.from({ length: before }, (_, k) => ({
          call: 0x09b90000 + k * 4,
          target: HAS_SKILL,
        })),
        { call: ACTION + SPEED_CHECK, target: HAS_SKILL },
        { call: ACTION + USE_CALL, target: USE },
        { call: ACTION + SHARPEN_CALL, target: SHARPEN },
      ],
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  /** What the game's routines were called with. */
  const sharpened: { hunter: number; amount: number }[] = [];
  const used: { hunter: number; item: number; count: number }[] = [];
  const asked: number[] = [];
  cpu.native.set(HAS_SKILL, (c) => {
    asked.push(c.reg[5]! >>> 0);
    return skills.includes(c.reg[5]! >>> 0) ? 1 : 0;
  });
  cpu.native.set(MODE, () => mode);
  cpu.native.set(USE, (c) => {
    used.push({ hunter: c.reg[4]! >>> 0, item: c.reg[5]! & 0xffff, count: c.reg[6]! | 0 });
    return 0;
  });
  cpu.native.set(SHARPEN, (c) => {
    const h = c.reg[4]! >>> 0;
    const amount = c.reg[5]! | 0;
    sharpened.push({ hunter: h, amount });
    // As the game's: what's left, kept within the bar.
    const left = s16(cpu, h + FIELD.sharpness) + amount;
    cpu.setU16(h + FIELD.sharpness, Math.max(0, Math.min(s16(cpu, h + FIELD.sharpnessMax), left)));
    return 0;
  });
  g.init();
  cpu.setU8(SAVE + SAVE_HUNTER, 0);
  /** Hunter `h`, player `index`, sharpening with `item`. */
  const hunter = (h: number, index: number, item = WHETSTONE) => {
    cpu.setU16(h + FIELD.index, index);
    cpu.setU16(h + FIELD.tool, item);
    cpu.setU16(h + FIELD.motion, MOTION_SHARPEN);
    cpu.setU16(h + FIELD.sharpnessMax, BAR);
    cpu.setU16(h + FIELD.sharpness, 0);
  };
  /** Hunter `h`'s blade, `missing` short of its bar. */
  const missing = (n: number, h = HUNTER) => cpu.setU16(h + FIELD.sharpness, BAR - n);
  hunter(HUNTER, 0);
  hunter(OTHER_HUNTER, 1);
  /** A frame of hunter `h`'s sharpening, its motion at `frame`: the Speed Sharpening check. */
  const frame = (at: number, h = HUNTER) => {
    cpu.setU32(h + FIELD.frame, f32(at));
    return cpu.call(hooks.calls[before]!, [h, SPEED_SHARPENING, 0, 0]);
  };
  /** The motion run from `from` to `to`, `step` frames a step (2.0 is the game's rate). */
  const run = (from: number, to: number, h = HUNTER, step = 2) => {
    for (let at = from; at <= to; at += step) frame(at, h);
  };
  /** The finish: the use of the item, then sharpen by the game's amount. */
  const finish = (amount = 150, h = HUNTER) => {
    cpu.call(hooks.calls[before + 1]!, [h, cpu.u16(h + FIELD.tool), 0xffffffff, 0]);
    cpu.call(hooks.calls[before + 2]!, [h, amount, 0, 0]);
  };
  return { cpu, hooks, hunter, missing, frame, run, finish, sharpened, used, asked };
}

const amounts = (w: ReturnType<typeof world>) => w.sharpened.map((s) => s.amount);

test("the first three strokes give a fifth, a tenth and a tenth, and the finish the rest", () => {
  const w = world();
  w.run(0, 106);
  assert.deepEqual(amounts(w), [], "nothing before the first stroke");
  w.run(108, 150);
  assert.deepEqual(amounts(w), [30]);
  w.run(152, 202);
  assert.deepEqual(amounts(w), [30, 15]);
  w.run(204, 258);
  assert.deepEqual(amounts(w), [30, 15, 15]);
  w.finish();
  assert.deepEqual(amounts(w), [30, 15, 15, 90], "150 in all, as the game gives");
  assert.ok(w.sharpened.every((s) => s.hunter === HUNTER));
});

test("a blade missing less than the whetstone gives gets shares of what it misses", () => {
  const w = world();
  w.missing(40);
  w.run(0, 258);
  assert.deepEqual(amounts(w), [8, 4, 4], "a fifth, a tenth and a tenth of 40");
  w.finish();
  assert.deepEqual(amounts(w), [8, 4, 4, 134], "the finish: 150 less the strokes'");
  assert.equal(s16(w.cpu, HUNTER + FIELD.sharpness), BAR);
});

test("a blade cut short keeps only its share of what it missed", () => {
  const w = world();
  w.missing(60);
  w.run(0, 200);
  assert.deepEqual(amounts(w), [12, 6]);
  assert.equal(s16(w.cpu, HUNTER + FIELD.sharpness), BAR - 42);
});

test("what's missing is taken at the first stroke, not again at each", () => {
  const w = world();
  w.missing(100);
  w.run(0, 258);
  assert.deepEqual(amounts(w), [20, 10, 10], "not 20, 8 and 7.2 of what was left");
});

test("a full blade gets nothing from the strokes, and the finish is the game's", () => {
  const w = world();
  w.missing(0);
  w.run(0, 258);
  assert.deepEqual(amounts(w), [], "no sharpen(0), which would show the game's message");
  assert.equal(w.used.length, 1, "the whetstone is still used, as the game uses it");
  w.finish();
  assert.deepEqual(amounts(w), [150]);
  assert.equal(w.used.length, 1);
});

test("a blade missing a little gets a stroke's share only where it rounds to something", () => {
  const w = world();
  w.missing(5);
  w.run(0, 258);
  assert.deepEqual(amounts(w), [1]);
  w.finish();
  assert.deepEqual(amounts(w), [1, 149]);
});

test("with Sharpening Half, the shares are of what's missing, at most the halved amount", () => {
  const w = world({ skills: [SHARPENING_HALF] });
  w.missing(50);
  w.run(0, 258);
  w.finish(75); // the game's amount, halved
  assert.deepEqual(amounts(w), [10, 5, 5, 55], "of 50, less than 75; 75 in all");
});

test("the motion's frames after the finish give nothing more", () => {
  const w = world();
  w.run(0, 258);
  w.finish();
  w.run(260, 362);
  assert.deepEqual(amounts(w), [30, 15, 15, 90]);
  w.run(0, 110); // the next sharpening starts over
  assert.deepEqual(amounts(w), [30, 15, 15, 90, 30]);
});

test("a sharpening first seen past its first stroke is left to the game", () => {
  const w = world();
  w.run(120, 258);
  w.finish();
  assert.deepEqual(amounts(w), [150]);
  assert.equal(w.used.length, 1);
});

test("the first stroke uses the whetstone, and the finish doesn't use another", () => {
  const w = world();
  w.run(0, 110);
  assert.deepEqual(w.used, [{ hunter: HUNTER, item: WHETSTONE, count: -1 }]);
  w.run(112, 258);
  w.finish();
  assert.equal(w.used.length, 1);
});

test("the Speed Sharpening check still answers the game", () => {
  const w = world({ skills: [SPEED_SHARPENING] });
  assert.equal(w.frame(10), 1);
  const plain = world();
  assert.equal(plain.frame(10), 0);
});

test("with Speed Sharpening the strokes come at the same points of its shorter motion", () => {
  const w = world({ skills: [SPEED_SHARPENING] });
  w.run(0, 76);
  assert.deepEqual(amounts(w), [], "nothing before 77");
  w.run(78, 88);
  assert.deepEqual(amounts(w), [30], "a fifth at 77, where a slower one is at 108");
  w.run(90, 98);
  assert.deepEqual(amounts(w), [30, 15]);
  w.run(238, 242); // the motion jumps from 98
  assert.deepEqual(amounts(w), [30, 15]);
  w.run(244, 258);
  assert.deepEqual(amounts(w), [30, 15, 15]);
  w.finish();
  w.run(260, 362);
  assert.deepEqual(amounts(w), [30, 15, 15, 90], "150 in all, as the game gives");
  assert.equal(w.used.length, 1, "the first stroke used the whetstone");
});

test("with Speed Sharpening the shares are of what's missing too", () => {
  const w = world({ skills: [SPEED_SHARPENING] });
  w.missing(40);
  w.run(0, 96); // cut short before the jump
  assert.deepEqual(amounts(w), [8, 4]);
});

test("Field Sharpening's quicker motion (2.5 frames a step) gets every stroke once", () => {
  const w = world();
  w.run(0, 257.5, HUNTER, 2.5); // 107.5, 110: the first; 152.5; 205
  assert.deepEqual(amounts(w), [30, 15, 15]);
  w.finish();
  w.run(260, 362, HUNTER, 2.5);
  assert.deepEqual(amounts(w), [30, 15, 15, 90]);
});

test("Sharpening Half halves every share", () => {
  const w = world({ skills: [SHARPENING_HALF] });
  w.run(0, 258);
  w.finish(75);
  assert.deepEqual(amounts(w), [15, 7, 7, 46]);
});

test("a Mini Whetstone gives 20, 10, 10 and 60, and the other Whetstone 150's shares", () => {
  const mini = world();
  mini.hunter(HUNTER, 0, MINI_WHETSTONE);
  mini.run(0, 258);
  mini.finish(100);
  assert.deepEqual(amounts(mini), [20, 10, 10, 60]);
  const other = world();
  other.hunter(HUNTER, 0, WHETSTONE_OTHER);
  other.run(0, 258);
  assert.deepEqual(amounts(other), [30, 15, 15]);
});

test("a sharpening cut short keeps its strokes, and the next starts over", () => {
  const w = world();
  w.run(0, 160); // two strokes, then a roar
  assert.deepEqual(amounts(w), [30, 15]);
  assert.equal(w.used.length, 1);
  w.run(0, 106); // the next sharpening
  w.finish(); // seen as the motion never got there: nothing was given this time
  assert.deepEqual(amounts(w), [30, 15, 150]);
  assert.equal(w.used.length, 2, "the finish uses the second whetstone itself");
});

test("a cut-short sharpening followed by one with Speed Sharpening starts its strokes over", () => {
  const skills: number[] = [];
  const w = world({ skills });
  w.run(0, 110);
  skills.push(SPEED_SHARPENING);
  w.run(0, 98);
  w.run(238, 258);
  w.finish();
  assert.deepEqual(amounts(w), [30, 30, 15, 15, 90]);
  assert.equal(w.used.length, 2);
});

test("where the game's mode check says items do nothing, no stroke sharpens", () => {
  const w = world({ mode: 1 });
  w.run(0, 258);
  w.finish();
  assert.deepEqual(amounts(w), [150], "the finish is the game's, which checks for itself");
  assert.equal(w.used.length, 1);
});

test("an item the game gives no amount, or another motion, gets no strokes", () => {
  const item = world();
  item.hunter(HUNTER, 0, 1);
  item.run(0, 258);
  assert.deepEqual(amounts(item), []);
  assert.deepEqual(item.used, []);
  const motion = world();
  motion.cpu.setU16(HUNTER + FIELD.motion, 1);
  motion.run(0, 258);
  assert.deepEqual(amounts(motion), []);
});

test("another console's hunter is left to the game", () => {
  const w = world();
  w.run(0, 258, OTHER_HUNTER);
  w.finish(150, OTHER_HUNTER);
  assert.deepEqual(w.sharpened, [{ hunter: OTHER_HUNTER, amount: 150 }]);
  assert.equal(w.used.length, 1);
  assert.deepEqual(w.asked, Array(130).fill(SPEED_SHARPENING), "only the game's own checks");
});

test("a finish of another hunter than the one followed isn't changed", () => {
  const w = world();
  w.run(0, 258);
  w.cpu.setU8(SAVE + SAVE_HUNTER, 1); // now the other hunter is this console's
  w.finish(150, OTHER_HUNTER);
  assert.deepEqual(amounts(w), [30, 15, 15, 150]);
});

test("another call of hook 8 is left alone", () => {
  const w = world({ before: 1 });
  w.cpu.setU32(HUNTER + FIELD.frame, f32(120));
  w.cpu.call(w.hooks.calls[0]!, [HUNTER, SPEED_SHARPENING, 0, 0]);
  assert.deepEqual(amounts(w), []);
  w.frame(0);
  w.frame(120);
  assert.deepEqual(amounts(w), [30], "its own call, the second");
});

test("a call with no hunter in RAM does nothing more than the game's", () => {
  const w = world();
  w.cpu.call(w.hooks.calls[0]!, [0, SPEED_SHARPENING, 0, 0]);
  assert.deepEqual(amounts(w), []);
  assert.deepEqual(w.asked, [SPEED_SHARPENING]);
});

/** Where the stand-in `game_task` has the action. */
const AT = 0x400;
const jal = (target: number) => (0x0c000000 | ((target >>> 2) & 0x3ffffff)) >>> 0;

/** A `game_task` with the whetstone action at AT: its signature, the words checked and its calls. */
function gameTask(): Buffer {
  const file = Buffer.alloc(0x1000);
  SHARPEN_ACTION_SIGNATURE.forEach((word, k) => file.writeUInt32LE(word, AT + k * 4));
  for (const [at, word] of SHARPEN_WORDS) file.writeUInt32LE(word, AT + at);
  file.writeUInt32LE(jal(HAS_SKILL), AT + SPEED_CHECK);
  file.writeUInt32LE(jal(MODE), AT + MODE_CHECK);
  file.writeUInt32LE(jal(USE), AT + USE_CALL);
  file.writeUInt32LE(jal(HAS_SKILL), AT + HALF_CHECK);
  file.writeUInt32LE(jal(SHARPEN), AT + SHARPEN_CALL);
  return file;
}
const found = (file: Buffer) => findSharpenCalls(overlayOf(file, GAME_TASK));
const MISMATCH = "this game's whetstone code doesn't match";

test("the whetstone action's calls and routines are found", () => {
  const result = found(gameTask());
  assert.notEqual(typeof result, "string");
  if (typeof result === "string") return;
  const at = GAME_TASK + AT;
  assert.deepEqual(
    result.calls.map(({ call, target, site }) => ({ call, target, site })),
    [
      { call: at + SPEED_CHECK, target: HAS_SKILL, site: "rf_sharpen_check_site" },
      { call: at + USE_CALL, target: USE, site: "rf_sharpen_use_site" },
      { call: at + SHARPEN_CALL, target: SHARPEN, site: "rf_sharpen_finish_site" },
    ],
  );
  assert.deepEqual(result.externs, {
    rf_sharpen_mode: MODE,
    rf_sharpen_use: USE,
    rf_sharpen_fn: SHARPEN,
  });
});

test("no action, or one that differs where the blob depends on it, isn't found", () => {
  assert.equal(found(Buffer.alloc(0x1000)), MISMATCH);
  for (const at of [SPEED_CHECK, MODE_CHECK, USE_CALL, SHARPEN_CALL]) {
    const file = gameTask();
    file.writeUInt32LE(0, AT + at);
    assert.equal(found(file), MISMATCH, `no call at +0x${at.toString(16)}`);
  }
  const half = gameTask();
  half.writeUInt32LE(jal(MODE), AT + HALF_CHECK);
  assert.equal(found(half), MISMATCH, "Sharpening Half asked of another routine");
  for (const [at] of SHARPEN_WORDS) {
    const file = gameTask();
    file.writeUInt32LE(0, AT + at);
    assert.equal(found(file), MISMATCH, `+0x${at.toString(16)}`);
  }
  const twice = gameTask();
  twice.copy(twice, 0x800, AT, AT + 0x200);
  assert.equal(found(twice), MISMATCH, "two of it");
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the whetstone action's calls are found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const result = findSharpenCalls(game.gameTask);
    assert.notEqual(typeof result, "string", String(result));
    if (region === "EU" && typeof result !== "string") {
      assert.equal(result.calls[0]!.call, ACTION + SPEED_CHECK);
      assert.deepEqual(result.externs, {
        rf_sharpen_mode: MODE,
        rf_sharpen_use: USE,
        rf_sharpen_fn: SHARPEN,
      });
    }
  });
}
