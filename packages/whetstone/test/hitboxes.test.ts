import assert from "node:assert/strict";
import { test } from "node:test";
import { HOOK } from "../src/patches/game-hooks.js";
import { hitboxObjects } from "../src/patches/hitboxes.js";
import { GAME_TASK, HUD, HUNTER, SAVE, bootBlob } from "./game.js";
import { saved } from "./save-data.js";

const HUD_UPDATE = 0x0883f270;
const MANAGER = 0x09c10f20;
const POOL = 0x09c12730;
const RENDERER = 0x09998d30;
const MONSTER = 0x090bdc90;
const JOINTS = 0x090be620;
const ATTACK = 0x09c128a0;
const SHAPES = 0x09bff7a0;
const SCENE = 0x09a10000;
const BUCKETS = 0x09a11000;
const COLLISION = 0x09d19780;
const FLOOR = 0x09463b18;
const GRID = 0x09464000;
const CELL = 0x09468000;
const TRIANGLES = 0x09469000;
const LIST = 0x09100000;
const CALL = 0x0888fdb0;
const PAUSE = SAVE + 0x6af1a;
const EXTERNS = {
  rf_game_task: GAME_TASK,
  rf_monsters: 0x09c121b0,
  rf_attacks: 0x09c18fd0,
  rf_camera: 0x089cbbe4,
  rf_hitboxes_list: 0x089cc000,
  rf_hitboxes_draw: 0x0884bb58,
  rf_hitboxes_collision: 0x09d1a060,
  rf_hitboxes_mode: 2, // on (+ 1)
};
const AREA = 3;
const SLOT = 2;
/** The floor's height, and the joint's place over it. */
const GROUND = 100;
const JOINT = [2000, 150, 2000] as const;
/** From `blob/hitboxes.c`: how far over the floor a ring is laid, the frames a trail lasts, the rings' red. */
const LIFT = 4;
const TRAIL = 12;
const RED = 0x283cff;
/** A floor ring's rings: 0 its middle line, EDGE at its radius, the last a feather out to nothing. */
const EDGE = 4;
/** A bubble's: clear in the middle, RIM at its radius less 4, EDGE at its radius. */
const RIM = 3;

const bits = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(v);
  return b.readUInt32LE();
};

interface Vertex {
  x: number;
  y: number;
  z: number;
  alpha: number;
  colour: number;
}
/** A footprint: its rings from the middle out, each its outline's vertices, read through the strips' indices. */
type Print = Vertex[][];
interface Drawn {
  commands: number[];
  /** The floor's rings, the first pass that shades. */
  floor: Print[];
  /** The bubbles and stems, the second. */
  air: Print[];
}

/** The renderer's view: the identity turn, and the camera at `camera` (the view's translation is its negative). */
const view = (camera: readonly number[]) => [
  1,
  0,
  0,
  0,
  0,
  1,
  0,
  0,
  0,
  0,
  1,
  0,
  -camera[0]!,
  -camera[1]!,
  -camera[2]!,
  1,
];

/**
 * The blob in a CPU with a quest on a flat floor at y = 100, from the origin
 * to (4000, 4000) in one cell: one monster in the hunter's area, with a
 * joint at (2000, 150, 2000), one live attack object it owns, and the camera
 * far off at (-5, -6, -7) looking down -z.
 */
function quest({ floor = true } = {}) {
  const g = bootBlob({
    objects: hitboxObjects(),
    externs: EXTERNS,
    hooks: {
      originals: [{ hook: HOOK.questFrame, target: HUD_UPDATE }],
      calls: [{ call: CALL, target: EXTERNS.rf_hitboxes_draw }],
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.native.set(EXTERNS.rf_hitboxes_draw, () => 0);
  const floats = (at: number, values: number[]) =>
    values.forEach((v, k) => cpu.setU32(at + k * 4, bits(v)));
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU16(HUNTER + 0x29a, AREA);
  cpu.setU32(EXTERNS.rf_monsters, MANAGER);
  cpu.setU32(EXTERNS.rf_attacks, POOL);
  cpu.setU32(EXTERNS.rf_camera, RENDERER);
  const camera = (at: readonly number[]) => floats(RENDERER + 0xb80, view(at));
  camera([-5, -6, -7]);
  cpu.setU32(MANAGER + 0x1220 + SLOT * 4, MONSTER);
  cpu.setU32(MONSTER + 0x190, JOINTS);
  floats(MONSTER + 0x200, [1900, 60, 1900]); // its feet, under the floor's height
  floats(MONSTER + 0x220, [1.5]);
  floats(JOINTS + 3 * 0x250 + 0xd0, [...identity.slice(0, 12), ...JOINT, 1]);
  /** Moves the joint. */
  const joint = (at: readonly number[]) => floats(JOINTS + 3 * 0x250 + 0xd0 + 12 * 4, [...at]);

  cpu.setU32(SCENE + 0x1bc + 6 * 4, BUCKETS);
  if (floor) {
    cpu.setU32(EXTERNS.rf_hitboxes_collision, COLLISION);
    cpu.setU32(COLLISION + 0x214, FLOOR);
    cpu.load(FLOOR, [5000, 5000, 1, 1]);
    cpu.setU32(FLOOR + 0x18, GRID);
    cpu.setU32(GRID, CELL);
    const corners = [
      [
        [0, 0],
        [4000, 0],
        [4000, 4000],
      ],
      [
        [0, 0],
        [4000, 4000],
        [0, 4000],
      ],
    ];
    corners.forEach((triangle, k) => {
      const at = TRIANGLES + k * 0x38;
      floats(at + 4, [...triangle.flatMap(([x, z]) => [x!, GROUND, z!]), 0, 1, 0, -GROUND]);
      cpu.setU32(CELL + k * 4, at);
    });
    cpu.setU32(CELL + corners.length * 4, 0xffffffff);
  }

  cpu.setU32(POOL + 0x502c, ATTACK);
  cpu.setU32(ATTACK + 4, 0);
  cpu.setU8(ATTACK + 0xe, 0);
  cpu.setU8(ATTACK + 0xf, 1);
  cpu.setU8(ATTACK + 0x14, 2);
  cpu.setU8(ATTACK + 0x15, SLOT);
  cpu.setU16(ATTACK + 0x18, AREA);
  cpu.setU32(ATTACK + 0x34, SHAPES);
  const shapes = (
    list: { joint: number; type: number; radius: number; start: number[]; end?: number[] }[],
  ) => {
    list.forEach((s, k) => {
      const at = SHAPES + k * 0x28;
      cpu.setU16(at, s.joint);
      cpu.setU16(at + 2, s.type);
      floats(at + 0xc, [s.radius, ...s.start, ...(s.end ?? s.start)]);
    });
    cpu.setU16(SHAPES + list.length * 0x28, 0xffff);
  };
  g.init();

  // Written uncached, as the GE reads them.
  const vertex = (at: number): Vertex => {
    const v = (at | 0x40000000) >>> 0;
    const colour = cpu.u32(v);
    const s16 = (o: number) => (cpu.u16(v + o) << 16) >> 16;
    return { colour: colour & 0xffffff, alpha: colour >>> 24, x: s16(4), y: s16(6), z: s16(8) };
  };
  /** The footprints drawn by `commands[from, to)`: each a VADDR, then a strip between each two rings. */
  const prints = (commands: number[], from: number, to: number) => {
    const out: Print[] = [];
    let base = 0;
    let vertices = 0;
    let indices = 0;
    for (let k = from; k < to; k++) {
      const c = commands[k]!;
      const address = (((base & 0x0f0000) << 8) | (c & 0xffffff)) >>> 0;
      if (c >>> 24 === 0x10) base = c;
      if (c >>> 24 === 0x01) {
        vertices = address;
        out.push([]);
      }
      if (c >>> 24 === 0x02) indices = address;
      if (c >>> 24 !== 0x04) continue;
      assert.equal((c >>> 16) & 7, 4, "triangle strips");
      const strip = Array.from({ length: c & 0xffff }, (_, j) =>
        vertex(vertices + cpu.u8((indices | 0x40000000) + j) * 12),
      );
      const rings = out.at(-1)!;
      if (!rings.length) rings.push(strip.filter((_, j) => j % 2 === 0));
      else
        assert.deepEqual(
          strip.filter((_, j) => j % 2 === 0),
          rings.at(-1),
          "strips share rings",
        );
      rings.push(strip.filter((_, j) => j % 2 === 1));
    }
    return out;
  };

  /** A frame of the quest: what our object has the GE run, or null when there's none. */
  const frame = (): Drawn | null => {
    cpu.fill(BUCKETS, 8 * 4, 0);
    cpu.call(hooks.stubs[0]!, [HUD]);
    cpu.call(hooks.calls[0]!, [SCENE]);
    const node = cpu.u32(BUCKETS + 7 * 4);
    if (!node) return null;
    cpu.setU32(EXTERNS.rf_hitboxes_list, LIST);
    cpu.call(cpu.u32(cpu.u32(node) + 0xc), [node]);
    const commands: number[] = [];
    for (let at = LIST; at < cpu.u32(EXTERNS.rf_hitboxes_list); at += 4) commands.push(cpu.u32(at));
    // Colour off begins each clearing pass; colour on again, the next that shades.
    const off = commands.indexOf(0xe8ffffff);
    const on = commands.indexOf(0xe8000000, off);
    const offAgain = commands.indexOf(0xe8ffffff, on);
    return {
      commands,
      floor: prints(commands, 0, off),
      air: offAgain < 0 ? [] : prints(commands, on, offAgain),
    };
  };
  return { cpu, frame, shapes, floats, joint, camera, symbol: g.symbol };
}

/** A ring's reach in x, y and z, and its heights. */
function extent(ring: Vertex[]) {
  const xs = ring.map((v) => v.x);
  const ys = ring.map((v) => v.y);
  const zs = ring.map((v) => v.z);
  return {
    left: Math.min(...xs),
    right: Math.max(...xs),
    bottom: Math.min(...ys),
    top: Math.max(...ys),
    back: Math.min(...zs),
    front: Math.max(...zs),
    heights: new Set(ys),
    depths: new Set(zs),
  };
}

const near = (a: number, b: number, what: string, within = 1.5) =>
  assert.ok(Math.abs(a - b) <= within, `${what}: ${a}, not ${b}`);
/** How strong a footprint is: its edge's alpha. */
const strength = (p: Print | undefined) => p?.[EDGE - 1]?.[0]?.alpha ?? 0;
/** A sphere of radius 40 (60 at the model's scale 1.5) on joint 3. */
const SPHERE = { joint: 3, type: 0, radius: 40, start: [0, 0, 0] };
/** The joint's height for a sphere's lowest point `over` above the floor. */
const over = (height: number) => GROUND + 60 + height;

test("a sphere on a joint lies on the floor under it, its radius times the model's scale", () => {
  const q = quest();
  q.shapes([SPHERE]);
  const d = q.frame()!;
  assert.equal(d.floor.length, 1);
  assert.equal(d.air.length, 0, "no bubble: it's on the ground");
  const rings = d.floor[0]!;
  assert.equal(rings.length, 6);
  const middle = extent(rings[0]!);
  near(middle.left, JOINT[0], "middle x");
  near(middle.back, JOINT[2], "middle z");
  const e = extent(rings[EDGE]!);
  near(e.left, JOINT[0] - 60, "left");
  near(e.right, JOINT[0] + 60, "right");
  near(e.back, JOINT[2] - 60, "back");
  near(e.front, JOINT[2] + 60, "front");
  assert.deepEqual(
    [...new Set(rings.flatMap((r) => [...extent(r).heights]))],
    [GROUND + LIFT],
    "flat on the floor",
  );
  for (const ring of rings) assert.deepEqual(ring.at(-1), ring[0], "each ring closes");
  assert.ok(
    rings.flat().every((v) => v.colour === RED),
    "red",
  );
  assert.ok(
    rings[0]![0]!.alpha < rings[EDGE - 1]![0]!.alpha,
    "fainter in the middle than at the edge",
  );
  assert.equal(rings.at(-1)![0]!.alpha, 0, "feathered out to nothing");
});

test("a capsule's ring covers both ends and the band between them", () => {
  const q = quest();
  q.shapes([{ joint: 3, type: 1, radius: 40, start: [-200, 0, 0], end: [200, 0, 0] }]);
  const e = extent(q.frame()!.floor[0]![EDGE]!);
  near(e.left, JOINT[0] - 200 - 60, "left");
  near(e.right, JOINT[0] + 200 + 60, "right");
  near(e.back, JOINT[2] - 60, "back");
  near(e.front, JOINT[2] + 60, "front");
});

test("a projectile's ring runs between the object's own two points, unscaled", () => {
  const q = quest();
  q.floats(ATTACK + 0x40, [1000, 120, 1000]);
  q.floats(ATTACK + 0x50, [1000, 120, 1300]);
  q.shapes([{ joint: 0x7e, type: 1, radius: 50, start: [0, 0, 0], end: [0, 0, 0] }]);
  const e = extent(q.frame()!.floor[0]![EDGE]!);
  near(e.left, 950, "left");
  near(e.right, 1050, "right");
  near(e.back, 950, "back");
  near(e.front, 1350, "front");
});

test("a shape placed by the object adds its offsets to the object's point", () => {
  const q = quest();
  q.floats(ATTACK + 0x40, [1000, 120, 1000]);
  q.shapes([{ joint: 0x7f, type: 0, radius: 50, start: [0, 0, 500] }]);
  const middle = extent(q.frame()!.floor[0]![0]!);
  near(middle.left, 1000, "x");
  near(middle.back, 1500, "z");
});

test("a shape in the air gets a bubble facing the camera, at its front, on a stem down to the floor", () => {
  const q = quest();
  q.shapes([SPHERE]);
  q.joint([JOINT[0], over(240), JOINT[2]]);
  const { air } = q.frame()!;
  assert.equal(air.length, 2, "a bubble and its stem");
  const [bubble, stem] = air as [Print, Print];
  // The camera is far off: the bubble lies flat to its view, moved its radius towards it.
  const middle = [JOINT[0], over(240), JOINT[2]];
  const to = [-5 - middle[0]!, -6 - middle[1]!, -7 - middle[2]!];
  const forward = to.map((v) => (v * 60) / Math.hypot(...to));
  const e = extent(bubble[EDGE]!);
  assert.equal(e.depths.size, 1, "facing the camera");
  near(e.back, middle[2]! + forward[2]!, "brought to its front, z");
  near((e.left + e.right) / 2, middle[0]! + forward[0]!, "and x");
  near((e.bottom + e.top) / 2, middle[1]! + forward[1]!, "and y");
  near(e.right - e.left, 120, "its radius");
  near(e.top - e.bottom, 120, "and round");
  assert.equal(bubble[0]![0]!.alpha, 0, "clear in the middle");
  assert.ok(bubble[RIM]![0]!.alpha > 200, "a strong rim");
  assert.ok(
    [...bubble, ...stem].flat().every((v) => v.colour === RED),
    "red",
  );
  // Its stem, from the floor up to the bubble's bottom.
  const s = extent(stem[1]!);
  near(s.bottom, GROUND + LIFT, "from the floor", 4);
  near(s.top, over(240) - 60, "to the bubble's bottom", 4);
  assert.ok(s.right - s.left <= 6, "thin");
});

test("a bubble's rim is as wide however big the shape", () => {
  const rim = (radius: number) => {
    const q = quest();
    q.shapes([{ ...SPHERE, radius }]);
    q.joint([JOINT[0], over(400), JOINT[2]]);
    const bubble = q.frame()!.air[0]!;
    const width = (k: number) => extent(bubble[k]!).right - extent(bubble[k]!).left;
    return (width(EDGE) - width(RIM - 1)) / 2;
  };
  near(rim(20), 12, "a small one's");
  near(rim(80), 12, "a big one's");
});

test("under a bubble the floor's ring is fainter, and fades with height; the bubble doesn't", () => {
  const drawn = (height: number) => {
    const q = quest();
    q.shapes([SPHERE]);
    q.joint([JOINT[0], over(height), JOINT[2]]);
    return q.frame()!;
  };
  const whole = strength(drawn(0).floor[0]);
  assert.ok(whole > 0);
  assert.equal(drawn(0).air.length, 0, "on the ground: no bubble");
  assert.equal(strength(drawn(30).floor[0]), whole, "30 over is still on the ground");
  const air = drawn(180);
  near(strength(air.floor[0]), whole * 0.8, "in the air, 0.8 of a whole one", 1);
  const half = strength(drawn(270).floor[0]);
  near(half, whole * 0.4, "half of that at one and a half hunters", 1);
  const high = drawn(360);
  assert.equal(high.floor.length, 0, "none on the floor at two");
  assert.equal(strength(high.air[0]), strength(air.air[0]), "the bubble as strong");
});

test("a bubble fades as its nearest point nears the camera, and the floor's ring takes over", () => {
  const drawn = (camera: number[], shape = SPHERE) => {
    const q = quest();
    q.shapes([shape]);
    q.joint([JOINT[0], over(60), JOINT[2]]);
    q.camera(camera);
    return q.frame()!;
  };
  const far = drawn([JOINT[0], over(60), JOINT[2] - 1000]);
  const full = strength(far.air[0]);
  const ring = strength(far.floor[0]);
  // A radius of 60: whole up to 60 / 0.18 away, gone from 60 / 0.3.
  const halfway = drawn([JOINT[0], over(60), JOINT[2] - 60 / 0.24]);
  near(strength(halfway.air[0]), full / 2, "half way", 2);
  near(strength(halfway.floor[0]), (ring / 0.8) * 0.9, "the floor's ring stronger", 2);
  const close = drawn([JOINT[0], over(60), JOINT[2] - 150]);
  assert.equal(close.air.length, 0, "close: none");
  near(strength(close.floor[0]), ring / 0.8, "and the floor's ring whole", 1);
  // A capsule whose middle is far but whose end is close is close.
  const capsule = { joint: 3, type: 1, radius: 40, start: [0, 0, 0], end: [0, 0, -1000] };
  assert.equal(
    drawn([JOINT[0], over(60), JOINT[2] - 1150], capsule).air.length,
    0,
    "a capsule by its nearest point",
  );
});

test("with no floor under it, it lies at its monster's feet", () => {
  const q = quest({ floor: false });
  q.shapes([SPHERE]);
  assert.deepEqual([...extent(q.frame()!.floor[0]![EDGE]!).heights], [60 + LIFT]);
});

test("a ring fades out behind it for the trail's length, the newest drawn first; a bubble leaves none", () => {
  const q = quest();
  q.shapes([SPHERE]);
  const live = strength(q.frame()!.floor[0]);
  // The attack moves on: the old ring stays behind the new one.
  q.joint([JOINT[0] + 300, JOINT[1], JOINT[2]]);
  const two = q.frame()!.floor;
  assert.equal(two.length, 2);
  near(extent(two[0]![0]!).left, JOINT[0] + 300, "the newest first");
  near(extent(two[1]![0]!).left, JOINT[0], "then the one before");
  assert.ok(strength(two[1]) < live, "fainter");
  // It stops hitting: the trail fades frame by frame, then nothing is drawn.
  q.cpu.setU8(ATTACK + 0x14, 1);
  let last = 256;
  for (let k = 2; k < TRAIL; k++) {
    const alpha = strength(q.frame()!.floor[0]);
    assert.ok(alpha < last, `frame ${k}: ${alpha}, under ${last}`);
    last = alpha;
  }
  q.frame(); // the newest's last frame
  assert.equal(q.frame(), null, "gone");
  // In the air: the bubble is there only while it can hit.
  q.cpu.setU8(ATTACK + 0x14, 2);
  q.joint([JOINT[0], over(240), JOINT[2]]);
  assert.equal(q.frame()!.air.length, 2);
  q.cpu.setU8(ATTACK + 0x14, 1);
  const after = q.frame()!;
  assert.equal(after.air.length, 0, "no bubble trail");
  assert.equal(after.floor.length, 1, "the floor's ring trails");
});

test("the trail holds still while the game is paused", () => {
  const q = quest();
  q.shapes([SPHERE]);
  q.frame();
  q.cpu.setU8(ATTACK + 0x14, 1);
  const before = q.frame()!.floor;
  q.cpu.setU8(PAUSE, 1);
  for (let k = 0; k < TRAIL * 2; k++) assert.deepEqual(q.frame()!.floor, before);
  q.cpu.setU8(PAUSE, 0);
  assert.ok(strength(q.frame()!.floor[0]) < strength(before[0]));
});

test("each pixel is shaded once by the floor and once by the air: each pass sets the stencil bit, then again with colour off takes it away", () => {
  const q = quest();
  q.shapes([
    { ...SPHERE, start: [0, 200, 0] },
    { ...SPHERE, start: [30, 200, 0] },
  ]);
  const { commands, floor, air } = q.frame()!;
  assert.equal(floor.length, 2);
  assert.equal(air.length, 4, "two bubbles, two stems");
  const at = (c: number, from = 0) => commands.indexOf(c, from);
  const strips = commands.flatMap((c, k) => (c >>> 24 === 0x04 ? [k] : []));
  const floorStrips = 2 * 5;
  const airStrips = 2 * 5 + 2 * 2;
  assert.equal(strips.length, 2 * (floorStrips + airStrips), "every strip, twice");
  const passes = [
    strips.slice(0, floorStrips),
    strips.slice(floorStrips, 2 * floorStrips),
    strips.slice(2 * floorStrips, 2 * floorStrips + airStrips),
    strips.slice(2 * floorStrips + airStrips),
  ] as const;
  const first = (p: number[]) => p[0]!;
  const lastOf = (p: number[]) => p.at(-1)!;
  for (const [shade, clear] of [
    [passes[0], passes[1]],
    [passes[2], passes[3]],
  ] as const) {
    const before = (c: number, what: string, from = 0) => {
      const k = commands.lastIndexOf(c, first(shade));
      assert.ok(k >= from && k >= 0, what);
    };
    before(0xdc80ff03, "the stencil test passes where the bit isn't set");
    before(0xdd020000, "and sets it");
    const off = at(0xe8ffffff, lastOf(shade));
    assert.ok(off > lastOf(shade) && off < first(clear), "colour off between the passes");
    const clears = at(0xdd010000, lastOf(shade));
    assert.ok(clears < first(clear), "the second clears it");
  }
  assert.ok(at(0xe97f) < first(passes[0]), "only the top bit");
  assert.ok(at(0xde000005) < first(passes[0]), "tested against the scene's depth");
  // What the game usually has, after.
  for (const c of [
    0xe8000000, 0xe9000000, 0x24000000, 0x21000000, 0xe7000000, 0x17000001, 0x1e000001,
  ])
    assert.ok(commands.lastIndexOf(c) > lastOf(passes[3]), `${c.toString(16)} put back`);
});

test("nothing for attacks that can't hit, a hunter's, another area's, or placed by their owner's code", () => {
  const q = quest();
  q.shapes([SPHERE]);
  /** Past the trail of the last that was drawn, whether this frame draws. */
  const after = () => {
    for (let k = 0; k < TRAIL; k++) q.frame();
    return q.frame();
  };
  for (const [at, value, restore] of [
    [ATTACK + 0x14, 1, 2],
    [ATTACK + 0xf, 0, 1],
    [ATTACK + 0xe, 0xff, 0],
    [ATTACK + 0x15, 20, SLOT],
  ] as const) {
    q.cpu.setU8(at, value);
    assert.equal(after(), null, `+${(at - ATTACK).toString(16)} = ${value}`);
    q.cpu.setU8(at, restore);
    assert.ok(q.frame(), "and again with it back");
  }
  q.cpu.setU16(ATTACK + 0x18, AREA + 1);
  assert.equal(after(), null, "another area's");
  q.cpu.setU16(ATTACK + 0x18, AREA);
  q.shapes([{ ...SPHERE, joint: 0x7d }]);
  assert.equal(after(), null, "joint 0x7D");
  q.shapes([{ ...SPHERE, type: 2 }]);
  assert.equal(after(), null, "neither sphere nor capsule");
  q.shapes([{ ...SPHERE, radius: 0 }]);
  assert.equal(after(), null, "no radius");
});

test("nothing drawn without the camera", () => {
  const q = quest();
  q.shapes([SPHERE]);
  q.cpu.setU32(EXTERNS.rf_camera, 0);
  assert.deepEqual(q.frame()?.commands ?? [], []);
});

test("nothing outside a quest, and the trail is gone when one starts again", () => {
  const q = quest();
  q.shapes([SPHERE]);
  assert.ok(q.frame());
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task\0"));
  assert.equal(q.frame(), null);
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  q.cpu.setU8(ATTACK + 0x14, 1);
  assert.equal(q.frame(), null, "no trail left over");
});

test("off in the START menu's setting draws nothing, and on again draws", () => {
  const q = quest();
  q.shapes([SPHERE]);
  // `struct rf_save_data`'s hitboxes (`blob/rf.h`): the menu's choice + 1.
  const setting = saved("hitboxes");
  q.cpu.setU8(setting, 1);
  assert.equal(q.frame(), null);
  q.cpu.setU8(setting, 2);
  assert.ok(q.frame());
});

test("their rings wait for the shadows' meshes to be let go: the GE may be a frame behind", () => {
  const q = quest();
  q.shapes([SPHERE]);
  q.cpu.call(q.symbol("rf_quest_room_tick"), [0]);
  assert.equal(q.cpu.call(q.symbol("rf_quest_room_take"), [0]), 1);
  assert.deepEqual(
    [0, 1, 2].map(() => q.frame() !== null),
    [false, false, true],
  );
});
