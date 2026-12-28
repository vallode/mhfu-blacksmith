import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { codeSegment } from "../src/patches/mips.js";
import { cameraObjects } from "../src/patches/camera.js";
import {
  findSweepStage,
  seeThrough,
  seeThroughObjects,
  wallTransparencyStep,
} from "../src/patches/see-through.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { bootBlob, SAVE } from "./game.js";
import { saved } from "./save-data.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";

const SWAP = 0x08859224;
const SWEEP = 0x09c3aaa8;
const RENDERER_GLOBAL = 0x089cbbe4;
const RENDERER = 0x09998d30;
const FLUSH = 0x0890e070;
const GFX = 0x08a8c500;
const ARG = 0x09900000;
const TRANSPARENCY = saved("wall_transparency");
const EYE = RENDERER + 0x150;
const HUNTER = RENDERER + 0x1a0;
/** Photo mode's camera, and what it looks at. */
const VIEW = RENDERER + 0xb40;
const STAGE_GLOBAL = 0x09d1a060;
const STAGE_OBJECT = 0x09d19780;
const PHOTO_ON = 0x08871000;
const PHOTO_HIDES = 0x08871100;
/** The buffer being built, and where its list and the stage's commands are. */
const BUFFER = 1;
const LISTS = GFX + 0x198 + BUFFER * 0x40000;
const HEADS = GFX + 8 + BUFFER * 0xa0;
const head = (layer: number) => HEADS + layer * 8;
const STAGE = LISTS + 0x1000;
const END = LISTS + 0x8000;

const SKY_CALL = 0x0a14e000;
const WALL_CALL = 0x0a151cd0;
const BLEND = [0x21000001, 0xdf000032, 0xe0ffffff, 0xe1ffffff, 0xe7000000];
const jumpTo = (to: number) => [0x10000000 | ((to >>> 8) & 0xff0000), 0x08000000 | (to & 0xffffff)];
const floatBits = (v: number) => Buffer.from(Float32Array.of(v).buffer).readUInt32LE(0);

function world(transparency = 70, extra: Record<string, number> = {}) {
  const g = bootBlob({
    objects: seeThroughObjects(),
    externs: {
      rf_see_swap: SWAP,
      rf_see_renderer: RENDERER_GLOBAL,
      rf_see_stage_sweep: SWEEP,
      rf_see_transparency: wallTransparencyStep(transparency) + 1,
      sceKernelDcacheWritebackAll: FLUSH,
      ...extra,
    },
  });
  const { cpu, blob } = g;
  cpu.native.set(FLUSH, () => 0);
  // The sweep past its two first words: what it hits.
  let hit = 1;
  const asked: number[][] = [];
  cpu.native.set(SWEEP + 8, (c) => {
    asked.push([4, 5, 6, 8].map((r) => c.reg[r]! >>> 0));
    c.reg[29] = (c.reg[29]! + 0x80) | 0;
    c.reg[31] = cpu.u32(c.reg[29]! - 0x80 + 0x3c) | 0;
    return hit;
  });
  g.init(0, SAVE);
  // The sweep as camera.c writes it with Through walls on.
  const SWEEP_JUMP = blob.symbols.get("rf_see_sweep")!;
  const through = (on: boolean) =>
    cpu.setU32(SWEEP, on ? (0x08000000 | ((SWEEP_JUMP & 0x0fffffff) >>> 2)) >>> 0 : 0x27bdff80);
  through(true);

  const vector = (at: number, v: number[]) =>
    v.forEach((x, k) => cpu.setU32(at + k * 4, floatBits(x)));
  cpu.fill(RENDERER, 0xd00, 0);
  cpu.setU32(RENDERER_GLOBAL, RENDERER);
  // The eye 500 behind the hunter, looking past them.
  vector(EYE, [0, 0, 0]);
  vector(EYE + 0x10, [0, 0, 600]);
  vector(HUNTER, [0, 0, 500]);
  cpu.setU32(RENDERER + 0xc38, floatBits(-60));

  cpu.fill(GFX, 0x20, 0);
  /** Where the list ends. */
  const LIST = GFX + 0x80198;
  cpu.setU32(GFX + 4, BUFFER);
  /** The frame's list: the stage's layer as `commands` (a jump in it), and the heads after. */
  const list = (commands?: number[]) => {
    const stage = commands ?? [
      0xde000001,
      SKY_CALL,
      0xde000005,
      ...BLEND,
      ...jumpTo(STAGE + 0x100),
    ];
    stage.forEach((w, k) => cpu.setU32(STAGE + k * 4, w));
    [WALL_CALL, ...jumpTo(head(4))].forEach((w, k) => cpu.setU32(STAGE + 0x100 + k * 4, w));
    const set = (layer: number, to: number) =>
      jumpTo(to).forEach((w, k) => cpu.setU32(head(layer) + k * 4, w));
    set(3, STAGE);
    set(4, LISTS + 0x2000);
    set(8, LISTS + 0x3000);
    cpu.setU32(LIST, END);
  };
  list();

  const sweep = (from: number) => cpu.call(SWEEP_JUMP, [0x09d00000, from, EYE, ARG]);
  const swap = (game = SWAP) => {
    cpu.setU32(ARG, GFX);
    cpu.setU32(ARG + 28, game);
    cpu.setU32(ARG + 32, 0);
    cpu.call(blob.symbols.get("rf_hook8")!, [ARG]);
  };
  const heads = () => [3, 4, 8].map((k) => [cpu.u32(head(k)), cpu.u32(head(k) + 4)]);
  /** The commands from a head's jump, to the jump that ends them. */
  const follow = (layer: number) => {
    let at =
      (((cpu.u32(head(layer)) << 8) & 0x0f000000) | (cpu.u32(head(layer) + 4) & 0xffffff)) >>> 0;
    const words: number[] = [];
    for (let k = 0; k < 200; k++, at += 4) {
      const w = cpu.u32(at);
      if (w >>> 24 === 0x08) {
        const base = words.at(-1)!;
        const to = (((base << 8) & 0x0f000000) | (w & 0xffffff)) >>> 0;
        // The clear's vertices are jumped over.
        if (to > at && to < at + 0x20) {
          at = to - 4;
          continue;
        }
        return { words, to };
      }
      words.push(w);
    }
    throw new Error("no jump");
  };
  return {
    cpu,
    symbol: g.symbol,
    list,
    LIST,
    sweep,
    swap,
    heads,
    follow,
    through,
    vector,
    asked,
    setHit: (v: number) => (hit = v),
  };
}

test("the camera is told the sweep hit nothing", () => {
  const g = world();
  assert.equal(g.sweep(HUNTER), 0);
});

test("with a wall in the way, the stage is drawn again behind it and faintly in front", () => {
  const g = world();
  const before = g.heads();
  g.sweep(HUNTER);
  g.swap();
  // 455 units from the eye: 65535 + 32767.5 × -60 / 455.
  const split = Math.floor(65535 - (32767.5 * 60) / 455);
  const behind = g.follow(4);
  assert.ok(behind.words.includes(0xd3000401), "the depth is cleared");
  assert.ok(behind.words.includes(0xd6000000 + split));
  assert.ok(behind.words.includes(WALL_CALL), "past the layer's own jump");
  assert.ok(!behind.words.includes(SKY_CALL), "the sky would cover everything");
  assert.ok(BLEND.every((w) => behind.words.includes(w)));
  assert.equal(behind.words.at(-2), 0xd6000000);
  assert.equal(behind.to, LISTS + 0x2000, "on to the layer after");

  const front = g.follow(8);
  assert.equal(front.words[0], 0xd7000000 + split);
  assert.ok(front.words.includes(WALL_CALL));
  assert.ok(!front.words.includes(SKY_CALL));
  // Only once, where the game's state is put back past the stage.
  const restored = front.words.indexOf(0xd700ffff);
  assert.ok(!front.words.slice(0, restored).includes(0xe0ffffff), "the game's blend is left out");
  assert.ok(front.words.includes(0xe7000001), "without writing depth");
  assert.ok(front.words.includes(0xd700ffff));
  assert.equal(front.to, LISTS + 0x3000);
  assert.deepEqual(g.heads()[0], before[0], "the stage's own draw stays");
});

/** Nothing written: the heads as they were, and the list no longer. */
function untouched(g: ReturnType<typeof world>, swap = () => g.swap()) {
  const before = g.heads();
  const end = g.cpu.u32(g.LIST);
  swap();
  assert.deepEqual(g.heads(), before);
  assert.equal(g.cpu.u32(g.LIST), end);
}

/** The front pass's blend, of the wall and of what's behind it. */
const blend = (g: ReturnType<typeof world>) => {
  g.list();
  g.sweep(HUNTER);
  g.swap();
  return g.follow(8).words.filter((w) => w >>> 24 === 0xe0 || w >>> 24 === 0xe1);
};

test("wall transparency is the disc's, then the save's", () => {
  assert.deepEqual([0, 10, 70, 100, -5, 140].map(wallTransparencyStep), [0, 1, 7, 10, 0, 10]);
  const g = world();
  assert.deepEqual(blend(g).slice(0, 2), [0xe04c4c4c, 0xe1b3b3b3]);
  g.cpu.setU8(TRANSPARENCY, 2); // 10%
  assert.deepEqual(blend(g).slice(0, 2), [0xe0e5e5e5, 0xe11a1a1a]);
  g.cpu.setU8(TRANSPARENCY, 12); // past the last: the disc's
  assert.deepEqual(blend(g).slice(0, 2), [0xe04c4c4c, 0xe1b3b3b3]);
});

test("at 0% the wall is left solid", () => {
  const g = world(0);
  g.sweep(HUNTER);
  untouched(g);
  g.cpu.setU8(TRANSPARENCY, 8);
  assert.equal(blend(g)[0], 0xe04c4c4c, "chosen in game");
});

test("at 100% what's behind is drawn, and the wall isn't blended over it", () => {
  const g = world(100);
  const before = g.heads();
  g.sweep(HUNTER);
  g.swap();
  const behind = g.follow(4);
  assert.ok(behind.words.includes(WALL_CALL));
  assert.equal(behind.words.at(-2), 0xd6000000, "the minimum depth is put back");
  assert.equal(behind.to, LISTS + 0x2000, "on to the layer after");
  assert.deepEqual(g.heads()[2], before[2]);
});

test("the setting steps through 0% to 100% and is kept in the save", () => {
  const g = world();
  const s = g.symbol("rf_see_transparency_setting");
  const [count, get, set] = [12, 16, 20].map((k) => g.cpu.u32(s + k));
  assert.equal(count, 11);
  assert.equal(g.cpu.call(get!, []), 7);
  g.cpu.call(set!, [10]);
  assert.equal(g.cpu.u8(TRANSPARENCY), 11);
  assert.equal(g.cpu.call(get!, []), 10);
  g.cpu.call(set!, [11]);
  assert.equal(g.cpu.u8(TRANSPARENCY), 11, "past the last");
});

test("nothing is added with nothing in the way", () => {
  const g = world();
  untouched(g);
  g.setHit(0);
  g.sweep(HUNTER);
  untouched(g);
  // Another sweep of the camera's says nothing of the hunter.
  g.setHit(1);
  g.sweep(EYE);
  untouched(g);
  // Another call of hook 8.
  g.sweep(HUNTER);
  untouched(g, () => g.swap(0x08812345));
});

test("turned off, nothing is added, though the last answer was a wall", () => {
  const g = world();
  g.sweep(HUNTER);
  g.through(false);
  untouched(g);
  // On again: the old answer is gone until the camera sweeps.
  g.through(true);
  untouched(g);
});

test("with no new sweep, the wall is kept while the camera stays, and dropped once it moves", () => {
  const g = world();
  g.sweep(HUNTER);
  g.swap();
  // A pause: the same camera, no sweep.
  g.list();
  const before = g.heads();
  g.swap();
  assert.notDeepEqual(g.heads(), before);
  // Another scene's camera.
  g.list();
  g.vector(EYE, [0, 10, 0]);
  untouched(g);
  g.vector(EYE, [0, 0, 0]);
  untouched(g);
});

/** Photo mode on or off, its camera 1000 from the hunter on the other side. */
function photo(stage = true) {
  let on = 1;
  let hides = 0;
  const g = world(70, {
    rf_photo_on: PHOTO_ON,
    rf_photo_hides_hunter: PHOTO_HIDES,
    ...(stage ? { rf_see_stage: STAGE_GLOBAL } : {}),
  });
  g.cpu.native.set(PHOTO_ON, () => on);
  g.cpu.native.set(PHOTO_HIDES, () => hides);
  g.cpu.setU32(STAGE_GLOBAL, STAGE_OBJECT);
  g.vector(VIEW, [0, 0, 1500]);
  g.vector(VIEW + 0x10, [0, 0, 400]);
  return { ...g, setPhoto: (v: number) => (on = v), setHides: (v: number) => (hides = v) };
}

test("in photo mode the walls clear for the photo's camera", () => {
  const g = photo();
  // The follow camera had nothing in the way.
  g.setHit(0);
  g.sweep(HUNTER);
  g.asked.length = 0;
  g.setHit(1);
  g.swap();
  assert.deepEqual(g.asked, [[STAGE_OBJECT, HUNTER, VIEW, 0x8009]], "hunter to the photo's eye");
  // 955 units from the photo's eye.
  const split = Math.floor(65535 - (32767.5 * 60) / 955);
  assert.ok(g.follow(4).words.includes(0xd6000000 + split));
  assert.ok(g.follow(8).words.includes(0xd7000000 + split));
});

test("in photo mode a wall only the follow camera is behind stays solid, until it's over", () => {
  const g = photo();
  g.sweep(HUNTER);
  g.setPhoto(0);
  g.swap();
  g.setPhoto(1);
  g.setHit(0);
  g.list();
  untouched(g);
  // Looking away from the hunter there's no depth to split at.
  g.setHit(1);
  g.vector(VIEW + 0x10, [0, 0, 2000]);
  untouched(g);
  // The photo's over: the follow camera hasn't moved, and nor has its wall.
  g.setPhoto(0);
  const before = g.heads();
  g.swap();
  assert.notDeepEqual(g.heads(), before);
});

test("in photo mode the walls stay solid while the hunter is hidden", () => {
  const g = photo();
  g.setHides(1);
  untouched(g);
  g.setHides(0);
  const before = g.heads();
  g.swap();
  assert.notDeepEqual(g.heads(), before);
});

test("in photo mode nothing is asked with Through walls off, or with no stage", () => {
  const g = photo();
  g.through(false);
  g.asked.length = 0;
  untouched(g);
  g.through(true);
  g.cpu.setU32(STAGE_GLOBAL, 0);
  untouched(g);
  const unknown = photo(false);
  untouched(unknown);
  assert.deepEqual([...g.asked, ...unknown.asked], []);
});

test("the blend state is left as the scene had it", () => {
  const g = world();
  // The last the scene sets, in an effect's layer.
  const effects = LISTS + 0x2000;
  [0x21000000, 0xdf000002, 0xe0123456, ...jumpTo(head(8))].forEach((w, k) =>
    g.cpu.setU32(effects + k * 4, w),
  );
  g.sweep(HUNTER);
  g.swap();
  // Its last word is the BASE of the head's jump.
  assert.deepEqual(
    g.follow(8).words.slice(-7, -1),
    [0xd700ffff, 0x21000000, 0xdf000002, 0xe0123456, 0xe1ffffff, 0xe7000000],
  );
});

test("nothing is added with no depth to split at", () => {
  const g = world();
  g.sweep(HUNTER);
  g.cpu.setU32(RENDERER_GLOBAL, 0);
  untouched(g);
  g.cpu.setU32(RENDERER_GLOBAL, RENDERER);
  // Looking nowhere.
  [0, 0, 0].forEach((_, k) => g.cpu.setU32(EYE + 0x10 + k * 4, 0));
  untouched(g);
  // The hunter at the eye.
  g.cpu.setU32(EYE + 0x18, floatBits(600));
  g.cpu.setU32(HUNTER + 8, floatBits(10));
  untouched(g);
});

test("nothing is added where the list has no room, or the stage doesn't end", () => {
  const g = world();
  g.sweep(HUNTER);
  g.cpu.setU32(g.LIST, LISTS + 0x40000 - 32);
  untouched(g);
  g.cpu.setU32(g.LIST, LISTS - 4);
  untouched(g);
  g.list([...jumpTo(STAGE)]);
  untouched(g);
  // No stage at all: its head goes on to the next.
  g.list();
  jumpTo(head(4)).forEach((w, k) => g.cpu.setU32(head(3) + k * 4, w));
  untouched(g);
});

test("the camera's sweep jumps here when this is in the blob", () => {
  const g = bootBlob({
    objects: [...cameraObjects(), ...seeThroughObjects()],
    externs: {
      rf_see_swap: SWAP,
      rf_see_renderer: RENDERER_GLOBAL,
      rf_see_stage_sweep: SWEEP,
      rf_see_transparency: 8,
      rf_camera: RENDERER_GLOBAL,
      rf_camera_sweep: SWEEP,
      rf_camera_push: 0x09c36aa8,
      rf_camera_ground: 0x0888e5b8,
      rf_camera_through: 2,
      rf_camera_start: 1,
      rf_camera_start_tilt: 4,
      rf_camera_level: 1,
      rf_camera_aspect: 1,
      rf_camera_fov: 1,
      rf_camera_distance: 1,
      rf_camera_tilt: 1,
      rf_fov_scale: 0x09300000,
      rf_aspect_factor: 0x09300004,
      rf_pad: 0x09300008,
      sceKernelGetSystemTimeLow: 0x08870000,
      sceKernelDcacheWritebackAll: FLUSH,
      sceKernelIcacheInvalidateAll: FLUSH,
    },
  });
  const { cpu } = g;
  cpu.native.set(FLUSH, () => 0);
  cpu.native.set(0x08870000, () => 0);
  [0x27bdff80, 0xafbf003c, 0xafbe0038].forEach((w, k) => cpu.setU32(SWEEP + k * 4, w));
  g.init(0, SAVE);
  const jump = (0x08000000 | ((g.symbol("rf_see_sweep") & 0x0fffffff) >>> 2)) >>> 0;
  assert.deepEqual(
    [0, 1, 2].map((k) => cpu.u32(SWEEP + k * 4)),
    [jump, 0, 0xafbe0038],
  );
});

for (const region of ["EU", "US", "JP", "FUC"] as Region[]) {
  const disc = realDisc(region);
  test(`${region}: the swap, the list and the sweep are found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = seeThrough.prepare({ game, settings: defaultWhetstoneSettings() } as Parameters<
      typeof seeThrough.prepare
    >[0]);
    assert.ok(typeof found !== "string", String(found));
    assert.equal(found.calls!.length, 1);
    assert.equal(found.externs!.rf_see_transparency, 8, "70%");
    const stage = found.externs!.rf_see_stage;
    assert.ok(stage, "the sweep's stage");
    if (region === "EU") assert.equal(stage, STAGE_GLOBAL);
    const segment = codeSegment(game.eboot!)!;
    assert.equal(findSweepStage(game.eboot!, segment, 0x08804000), null, "not a sweep");
    // Off the option's step: the report says what the disc has.
    const settings = { ...defaultWhetstoneSettings(), "camera.wallTransparency": 75 };
    const off = seeThrough.prepare({ game, settings } as Parameters<typeof seeThrough.prepare>[0]);
    assert.ok(typeof off !== "string", String(off));
    assert.equal(off.externs!.rf_see_transparency, 9);
    assert.match(JSON.stringify(off.finish!(true, true, new Set())), /80% transparent/);
  });
}
