import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { areaExitObjects, exitWays, type ExitZone } from "../src/patches/area-exits.js";
import { HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const HUD_UPDATE = 0x0883f270;
const HUD = 0x09a04ba0;
const HUNTER = 0x090b3440;
const RENDERER = 0x09998d30;
const SCENE = 0x09a10000;
const BUCKETS = 0x09a11000;
const STAGES = 0x09a44c70;
const COLLISION = 0x09d19780;
const FLOOR = 0x09463b18;
const GRID = 0x09464000;
const CELL = 0x09468000;
const TRIANGLES = 0x09469000;
const ZONES = 0x09d63318;
const LIST = 0x09100000;
const CALL = 0x0888fdb0;
const EXTERNS = {
  rf_exits_list: 0x089cc000,
  rf_exits_camera: 0x089cbbe4,
  rf_exits_draw: 0x0884bb58,
  rf_exits_stages: 0x09a4f060,
  rf_exits_zones: 0x088c7280,
  rf_exits_count: 0x088c7298,
  rf_exits_collision: 0x09d1a060,
  rf_exits_mode: 2, // on (+ 1)
};

const bits = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(v);
  return b.readUInt32LE();
};

interface Zone {
  shape: number;
  from: [number, number, number];
  to?: [number, number, number];
  /** Where the way back arrives, in this area; without it, there's no way back. */
  arrival?: [number, number];
  radius: number;
  height: number;
}

/** A quest on a flat floor at y = 100, from the origin to (4000, `depth`), in one cell. */
function quest(zones: Zone[], { depth = 4000, on = true } = {}) {
  // Area 1's zones, and a way back from area 10 + k for each with an arrival.
  const areas = new Map<number, ExitZone[]>([
    [
      1,
      zones.map(({ from: [x, , z] }, k) => ({
        dest: 10 + k,
        x,
        z,
        arrival: [0, 0] as [number, number],
      })),
    ],
    ...zones.flatMap(({ arrival }, k) =>
      arrival ? [[10 + k, [{ dest: 1, x: 0, z: 0, arrival }]] as [number, ExitZone[]]] : [],
    ),
  ]);
  const blob = linkBlob(
    [...decodeObjects(RUNTIME_OBJECTS), ...areaExitObjects()],
    BLOB,
    { ...EXTERNS, rf_exits_mode: on ? 2 : 1 },
    Infinity,
    { rf_exits_ways: exitWays(areas) },
  );
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [{ hook: HOOK.questFrame, target: HUD_UPDATE }],
    undefined,
    undefined,
    [],
    [{ call: CALL, target: EXTERNS.rf_exits_draw }],
  );
  cpu.load(HOOKS, hooks.code);
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.native.set(EXTERNS.rf_exits_draw, () => 0);
  cpu.native.set(EXTERNS.rf_exits_zones, () => ZONES);
  cpu.native.set(EXTERNS.rf_exits_count, () => zones.length);
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU32(EXTERNS.rf_exits_stages, STAGES);
  cpu.setU32(EXTERNS.rf_exits_collision, COLLISION);
  cpu.setU32(EXTERNS.rf_exits_camera, RENDERER);
  [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1].forEach((v, k) =>
    cpu.setU32(RENDERER + 0xb80 + k * 4, bits(v)),
  );
  cpu.setU32(SCENE + 0x1bc + 5 * 4, BUCKETS);
  cpu.setU32(COLLISION + 0x214, FLOOR);
  cpu.load(FLOOR, [5000, 5000, 1, 1]);
  cpu.setU32(FLOOR + 0x18, GRID);
  cpu.setU32(GRID, CELL);
  const corners = [
    [
      [0, 0],
      [4000, 0],
      [4000, depth],
    ],
    [
      [0, 0],
      [4000, depth],
      [0, depth],
    ],
  ];
  corners.forEach((triangle, k) => {
    const at = TRIANGLES + k * 0x38;
    const floats = [...triangle.flatMap(([x, z]) => [x!, 100, z!]), 0, 1, 0, -100];
    floats.forEach((v, j) => cpu.setU32(at + 4 + j * 4, bits(v)));
    cpu.setU32(CELL + k * 4, at);
  });
  cpu.setU32(CELL + corners.length * 4, 0xffffffff);
  zones.forEach((zone, k) => {
    const at = ZONES + k * 0x34;
    cpu.setU16(at, 10 + k);
    cpu.setU16(at + 2, zone.shape);
    [...zone.from, zone.radius, zone.height, ...(zone.to ?? [0, 0, 0])].forEach((v, j) =>
      cpu.setU32(at + 4 + j * 4, bits(v)),
    );
  });
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);

  /** A frame of the quest: what the glow's object has the GE run, empty without one. */
  const frame = () => {
    cpu.fill(BUCKETS, 32 * 4, 0);
    cpu.call(hooks.stubs[0]!, [HUD]);
    cpu.call(hooks.calls[0]!, [SCENE]);
    const node = cpu.u32(BUCKETS + 31 * 4);
    if (!node) return [];
    cpu.setU32(EXTERNS.rf_exits_list, LIST);
    cpu.call(cpu.u32(cpu.u32(node) + 0xc), [node]);
    const out: number[] = [];
    for (let at = LIST; at < cpu.u32(EXTERNS.rf_exits_list); at += 4) out.push(cpu.u32(at));
    return out;
  };
  /** Each strip drawn: its vertices' positions and greys, read back as the GE would. */
  const strips = (commands: number[]) =>
    commands.flatMap((c, k) => {
      if (c >>> 24 !== 0x04) return [];
      assert.equal((c >>> 16) & 7, 4, "triangle strips");
      const at = (((commands[k - 2]! & 0x0f0000) << 8) | (commands[k - 1]! & 0xffffff)) >>> 0;
      return [
        Array.from({ length: c & 0xffff }, (_, j) => {
          // Written past the cache.
          const u16 = (d: number) => cpu.u16((((at + j * 8 + d) | 0x40000000) >>> 0) as number);
          const [x, y, z] = [2, 4, 6].map((d) => (u16(d) << 16) >> 16) as [number, number, number];
          const colour = u16(0);
          assert.equal(colour & 31, colour >> 11, "a grey");
          return { x, y, z, grey: colour & 31 };
        }),
      ];
    });
  return { cpu, frame, strips };
}

const CIRCLE: Zone = {
  shape: 0,
  from: [2000, 0, 2000],
  radius: 500,
  height: 1000,
  arrival: [2900, 2000], // the area is towards +x
};

const radius = (v: { x: number; z: number }) => Math.hypot(v.x - 2000, v.z - 2000);

test("a circle's glow lies on the floor along its edge, dark at both its sides", () => {
  const q = quest([CIRCLE]);
  const strips = q.strips(q.frame());
  // Four strips each side of where the outline starts, in the middle of the lit side.
  // Drawn twice: brightened, then tinted.
  assert.equal(strips.length, 16);
  assert.deepEqual(strips.slice(8), strips.slice(0, 8));
  const vertices = strips.slice(0, 8).flat();
  // Only what shows is laid: the lit half.
  assert.ok(vertices.length < 4 * 56 * 2 && vertices.every((v) => v.x > 1950));
  assert.ok(vertices.every((v) => v.y === 110 && radius(v) > 288 && radius(v) < 562));
  assert.ok(vertices.filter((v) => radius(v) < 300 || radius(v) > 548).every((v) => v.grey === 0));
  const edge = vertices.filter((v) => Math.abs(radius(v) - 495) < 18);
  // Only the side facing the area, where the way back arrives.
  assert.ok(edge.filter((v) => v.x > 2150).every((v) => v.grey > 0));
  assert.ok(vertices.filter((v) => v.x < 2000).every((v) => v.grey === 0));
});

test("a zone with no way back faces the middle of the floor", () => {
  // The floor's one cell is 5000 square: its middle is towards +x, +z.
  const q = quest([{ ...CIRCLE, arrival: undefined }]);
  const lit = q
    .strips(q.frame())
    .flat()
    .filter((v) => v.grey > 0);
  assert.ok(lit.length > 40 && lit.every((v) => v.x - 2000 + (v.z - 2000) > 0));
});

test("a zone's way is the arrival of the way back nearest it", () => {
  const zone = (dest: number, x: number, arrival: [number, number]) => ({ dest, x, z: 0, arrival });
  const ways = exitWays(
    new Map([
      [1, [zone(2, 100, [0, 0]), zone(3, 200, [0, 0])]],
      [2, [zone(1, 0, [9000, 5]), zone(1, 0, [150.7, -5.7])]],
    ]),
  );
  const words = Array.from({ length: ways.length / 2 }, (_, k) => ways.readInt16LE(k * 2));
  // Area 1's way to 2; both of 2's ways to 1; none to 3, which has no zones; the end.
  assert.deepEqual(words.slice(0, 5), [2, 100, 0, 150, -5]);
  assert.deepEqual(words.slice(-5), [0, 0, 0, 0, 0]);
  assert.equal(words.length, 15);
});

test("the glow only brightens the ground's own colours, more as the hunter nears", () => {
  const q = quest([CIRCLE]);
  const brightest = () =>
    Math.max(
      ...q
        .strips(q.frame())
        .flat()
        .map((v) => v.grey),
    );
  const at = (x: number) =>
    [x, 100, 2000].forEach((v, k) => q.cpu.setU32(HUNTER + 0x200 + k * 4, bits(v)));
  at(2500);
  const near = brightest();
  at(30000);
  assert.ok(brightest() < near);
  // The new colour times the scene's, added to the scene as it is.
  const commands = q.frame();
  assert.ok(commands.includes(0xdf0000a0) && commands.includes(0xe1ffffff));
  // Then a little of it added besides, for ground too dark to brighten.
  assert.ok(commands.includes(0xdf0000aa) && commands.includes(0xe0202020));
});

test("a corridor's glow is along its rectangle", () => {
  const q = quest([
    {
      shape: 1,
      from: [1000, 0, 2000],
      to: [3000, 0, 2000],
      radius: 300,
      height: 500,
      arrival: [1500, 2600],
    },
  ]);
  const vertices = q.strips(q.frame()).flat();
  for (const { x, z } of vertices) assert.ok(x > 930 && x < 3070 && z > 1630 && z < 2370);
  assert.ok(vertices.some((v) => v.grey > 0 && Math.abs(v.z - 2310) < 10));
  assert.ok(vertices.filter((v) => v.z <= 2000).every((v) => v.grey === 0));
});

test("no glow where there's no floor, or the floor is outside the zone's heights", () => {
  const edge = quest([{ ...CIRCLE, from: [2000, 0, 1000], arrival: [2000, 100] }], { depth: 1000 });
  const vertices = edge.strips(edge.frame()).flat();
  assert.ok(vertices.some((v) => v.grey > 0));
  assert.ok(vertices.filter((v) => v.z > 1000).every((v) => v.grey === 0));
  assert.deepEqual(quest([{ ...CIRCLE, from: [2000, 200, 2000] }]).frame(), []);
  assert.deepEqual(quest([{ ...CIRCLE, height: 50 }]).frame(), []);
  assert.deepEqual(quest([]).frame(), []);
});

test("the GE is left as the game has it, and the START menu turns it off", () => {
  const q = quest([CIRCLE]);
  const commands = q.frame();
  const last = new Map(commands.map((c) => [c >>> 24, c & 0xffffff]));
  for (const [command, value] of [
    [0x17, 1],
    [0x1d, 0], // culling is off where we draw, and stays so
    [0x1e, 1],
    [0x1f, 1],
    [0x21, 0],
    [0x22, 1],
    [0xdf, 0x32],
    [0xe0, 0xffffff],
    [0xe1, 0xffffff],
    [0xe7, 0],
  ])
    assert.equal(last.get(command!), value, command!.toString(16));
  // `struct rf_save_data`'s area_exits (`blob/rf.h`).
  q.cpu.setU8(SAVE + 0x666e0 + 0xaa9, 1);
  assert.deepEqual(q.frame(), []);
  assert.deepEqual(quest([CIRCLE], { on: false }).frame(), []);
});
