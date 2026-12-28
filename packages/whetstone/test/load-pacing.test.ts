import assert from "node:assert/strict";
import { test } from "node:test";
import { FileSource } from "mhfu-extract/src/container/source.js";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import {
  DISPATCH_SIGNATURE,
  STEP_SIGNATURE,
  loadPacingObjects,
  findLoadPacingSites,
} from "../src/patches/load-pacing.js";
import { jalTo } from "../src/patches/mips.js";
import { VADDR, bootBlob, elfWith } from "./game.js";
import { realDisc, type Region } from "./real-discs.js";

const EXTERNS = {
  rf_load_step: 0x08881840,
  rf_loader: 0x089cc434,
  sceKernelDelayThread: 0x0890df48,
  sceKernelGetSystemTimeLow: 0x0890dfb8,
};
const LOADER = 0x09300000;
const VTABLE = 0x09301000;
const BUSY_FN = 0x09302000;
const KIND_FN = 0x09302010;
const OBJ = 0x08a8c500;
const STAGE = OBJ + 0x8b94;
const STEP = OBJ + 0x8b98;
const ARG = 0x09900000;
const OTHER_CALL = 0x08812345;

/** A step of a stage: how long the loader is busy with the file it queues (0: none). */
type Step = number;

/**
 * The blob with a stand-in loader and load step: `stages` are the steps of
 * each stage the game asks for, in turn. The dispatch takes a step as the
 * game's does: stage 1's or 6's while the loader isn't busy with their kind,
 * else stage 2's to 5's while it isn't busy at all.
 */
function world(stage: number, steps: Step[]) {
  const g = bootBlob({ objects: loadPacingObjects(), externs: EXTERNS });
  const { cpu, blob } = g;
  let clock = 1_000_000;
  let busyUntil = 0;
  const dispatched: number[] = [];
  const delays: number[] = [];
  cpu.setU32(EXTERNS.rf_loader, LOADER);
  cpu.setU32(LOADER, VTABLE);
  cpu.setU32(VTABLE + 0x38, BUSY_FN);
  cpu.setU32(VTABLE + 0x40, KIND_FN);
  const busy = () => (clock < busyUntil ? 1 : 0);
  const kinds: number[] = [];
  cpu.native.set(BUSY_FN, () => busy());
  cpu.native.set(KIND_FN, (c) => {
    kinds.push(c.reg[5]!);
    return busy();
  });
  cpu.native.set(EXTERNS.sceKernelGetSystemTimeLow, () => clock >>> 0);
  cpu.native.set(EXTERNS.sceKernelDelayThread, (c) => {
    delays.push(c.reg[4]!);
    clock += c.reg[4]!;
    return 0;
  });
  cpu.setU32(STAGE, stage);
  cpu.native.set(EXTERNS.rf_load_step, (c) => {
    assert.equal(c.reg[4], OBJ);
    dispatched.push(clock);
    const s = cpu.u32(STAGE);
    const free = s === 1 || s === 6 ? !busy() : s >= 2 && s <= 5 && !busy();
    if (!free) return 0;
    const at = cpu.u32(STEP);
    const io = steps[at]!;
    if (io > 0) busyUntil = clock + io;
    if (at + 1 >= steps.length) {
      cpu.setU32(STAGE, 0);
      cpu.setU32(STEP, 0);
    } else cpu.setU32(STEP, at + 1);
    return 0;
  });
  g.init();
  const pad = () => cpu.call(blob.symbols.get("rf_hook2")!, [0x08a62c00]);
  /** The main loop's call of the load step, through hook 8: whether the blob took it. */
  const frame = (game = EXTERNS.rf_load_step) => {
    cpu.setU32(ARG, OBJ);
    cpu.setU32(ARG + 28, game);
    cpu.setU32(ARG + 32, 0);
    cpu.call(blob.symbols.get("rf_hook8")!, [ARG]);
    return cpu.u32(ARG + 32) === 1;
  };
  const advance = (us: number) => (clock += us);
  return {
    cpu,
    frame,
    pad,
    advance,
    dispatched,
    delays,
    kinds,
    stage: () => cpu.u32(STAGE),
    step: () => cpu.u32(STEP),
    now: () => clock,
    loadNow: blob.symbols.get("rf_load_now")!,
  };
}

test("another call through hook 8 is left to the game", () => {
  const w = world(2, [0, 0, 0]);
  w.pad();
  assert.equal(w.frame(OTHER_CALL), false);
  assert.deepEqual(w.dispatched, []);
});

test("with nothing loading the step runs once, as the game's", () => {
  const w = world(0, [0]);
  w.pad();
  assert.equal(w.frame(), true);
  assert.equal(w.dispatched.length, 1);
  assert.deepEqual(w.delays, []);
});

test("steps that read nothing all run in one frame, up to the stage's end", () => {
  const w = world(3, [0, 0, 0, 0]);
  w.pad();
  w.frame();
  assert.equal(w.stage(), 0);
  assert.equal(w.dispatched.length, 4);
  assert.deepEqual(w.delays, [], "it never waits for an idle loader");
});

test("while the loader reads, it waits for it and goes on in the same frame", () => {
  const w = world(2, [3000, 2000, 0]);
  w.pad();
  w.frame();
  assert.equal(w.stage(), 0, "the stage ended in this frame");
  assert.equal(w.dispatched.length, 3);
  assert.ok(w.delays.length >= 2 && w.delays.every((d) => d === 500));
});

test("it stops waiting 16 ms after the frame's start, and the next frame goes on", () => {
  const w = world(2, [40000, 0]);
  w.pad();
  w.frame();
  assert.equal(w.stage(), 2, "the file's still being read");
  assert.equal(w.step(), 1);
  assert.ok(w.now() - 1_000_000 >= 16000 && w.now() - 1_000_000 < 16500);
  w.advance(40000);
  w.pad();
  w.frame();
  assert.equal(w.stage(), 0);
});

test("time the frame spent before the step counts against the 16 ms", () => {
  const w = world(2, [3000, 0]);
  w.pad();
  w.advance(15000);
  w.frame();
  assert.equal(w.stage(), 2, "1 ms left isn't enough for a 3 ms read");
  assert.ok(w.delays.length <= 2);
});

test("before the pad hook has given a frame's start it never waits", () => {
  const w = world(2, [3000, 0, 0]);
  w.frame();
  assert.deepEqual(w.delays, []);
  assert.equal(w.step(), 1);
});

test("a step that changes nothing ends the frame's steps", () => {
  const w = world(4, [0, 0]);
  // The game's step makes no progress (waiting on something of its own).
  w.cpu.native.set(EXTERNS.rf_load_step, () => {
    w.dispatched.push(w.now());
    return 0;
  });
  w.pad();
  w.frame();
  assert.equal(w.dispatched.length, 2, "the game's step, then one more that did nothing");
  assert.equal(w.stage(), 4);
});

test("stages 1 and 6 wait for the loader's kind 2, the others for it to be idle", () => {
  for (const stage of [1, 6]) {
    const w = world(stage, [2000, 0]);
    w.pad();
    w.frame();
    assert.equal(w.stage(), 0);
    assert.ok(w.kinds.length > 0 && w.kinds.every((k) => k === 2));
  }
  const w = world(5, [2000, 0]);
  w.pad();
  w.frame();
  assert.equal(w.stage(), 0);
  assert.deepEqual(w.kinds, []);
});

test("a step that never ends is cut off", () => {
  const w = world(2, [0, 0]);
  let n = 0;
  w.cpu.native.set(EXTERNS.rf_load_step, () => {
    w.cpu.setU32(STEP, ++n);
    return 0;
  });
  w.pad();
  w.frame();
  assert.ok(n > 1 && n <= 257);
});

const DISPATCH = VADDR + 0x1000;
const STEP_FN = VADDR + 0x2000;
const dispatchAt = DISPATCH + 7 * 4;
const stepWords = (target: number) => STEP_SIGNATURE.map((w, k) => (k === 8 ? jalTo(target) : w));

test("a task's own load runs at once, and says whether the frame has time for the next", () => {
  const w = world(0, [2000, 0]);
  const now = () => w.cpu.call(w.loadNow, []);
  const asks = () => w.cpu.setU32(STAGE, 2);
  asks();
  assert.equal(now(), 0, "the main loop hasn't stepped a load yet");
  assert.deepEqual(w.dispatched, []);
  w.cpu.setU32(STAGE, 0);
  w.pad();
  w.frame();
  w.pad();
  asks();
  assert.equal(now(), 1);
  assert.equal(w.stage(), 0);
  asks();
  w.advance(15_000);
  assert.equal(now(), 0, "out of time, its file still coming");
  assert.equal(w.stage(), 2);
  w.pad();
  assert.equal(now(), 0, "nor without the main loop's step in the last frame");
  w.frame();
  w.pad();
  assert.equal(now(), 1);
  w.advance(16_000);
  assert.equal(now(), 0, "done, but no time for another");
});

test("a task's own load waits for a file nobody placed", () => {
  const w = world(1, [30_000]);
  w.pad();
  w.frame();
  assert.equal(w.stage(), 0);
  w.pad();
  assert.equal(w.cpu.call(w.loadNow, []), 0, "the loader still reads it");
});

test("the finder says why on an EBOOT without the load step or its imports", () => {
  assert.match(String(findLoadPacingSites(elfWith([]))), /load step doesn't match/);
  const wrongStage = DISPATCH_SIGNATURE.map((w, k) => (k === 22 ? 0x8c438b90 : w));
  assert.match(
    String(
      findLoadPacingSites(
        elfWith([
          [DISPATCH, wrongStage],
          [STEP_FN, stepWords(dispatchAt)],
        ]),
      ),
    ),
    /load step doesn't match/,
  );
  assert.match(
    String(findLoadPacingSites(elfWith([[DISPATCH, DISPATCH_SIGNATURE]]))),
    /main loop doesn't call/,
  );
  assert.match(
    String(
      findLoadPacingSites(
        elfWith([
          [DISPATCH, DISPATCH_SIGNATURE],
          [STEP_FN, stepWords(dispatchAt + 4)],
        ]),
      ),
    ),
    /main loop doesn't call/,
  );
  assert.match(
    String(
      findLoadPacingSites(
        elfWith([
          [DISPATCH, DISPATCH_SIGNATURE],
          [STEP_FN, stepWords(dispatchAt)],
        ]),
      ),
    ),
    /doesn't import/,
  );
});

const SITES: Record<Region, { call: number; step: number; loader: number }> = {
  EU: { call: 0x08880728, step: 0x08881840, loader: 0x089cc434 },
  US: { call: 0x08880728, step: 0x08881840, loader: 0x089cc554 },
  JP: { call: 0x0888042c, step: 0x08881544, loader: 0x089c7504 },
  FUC: { call: 0x0888042c, step: 0x08881544, loader: 0x089c7504 },
};
for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(
    `${region}: the load step's call and the loader are found`,
    { skip: disc.skip },
    async () => {
      const source = new OverlaySource(new FileSource(disc.path));
      const game = await loadGame(source, new PatchableImage(source).iso);
      const found = findLoadPacingSites(game.eboot!);
      assert.ok(typeof found !== "string", String(found));
      const want = SITES[region];
      assert.deepEqual(found.call, { call: want.call, target: want.step });
      assert.equal(found.externs.rf_load_step, want.step);
      assert.equal(found.externs.rf_loader, want.loader);
      assert.ok(found.externs.sceKernelDelayThread! > 0x08804000);
      assert.ok(found.externs.sceKernelGetSystemTimeLow! > 0x08804000);
    },
  );
}
