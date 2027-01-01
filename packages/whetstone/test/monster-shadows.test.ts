import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { DISC_PAGE_OBJECTS } from "../src/blob/disc-page-object.js";
import { decodeObjects } from "../src/blob/link.js";
import { PatchableImage } from "../src/disc/image.js";
import { Edits } from "../src/edits.js";
import { loadGame } from "../src/game/load.js";
import { fnv1a } from "../src/hash.js";
import { applyMods } from "../src/mods.js";
import {
  findShadowDraw,
  monsterShadowObjects,
  SHADOW_MESH_SPECIES,
} from "../src/patches/monster-shadows.js";
import { SHADOW_MESH_POOL } from "../src/patches/shadow-mesh.js";
import { SHADOW_MESHES } from "../src/shadow-mesh-data.js";
import { applyWhetstoneSettings, defaultWhetstoneSettings } from "../src/settings.js";
import { DISC_IO, HUD, HUNTER, bootBlob } from "./game.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";
import { saved } from "./save-data.js";

const GAME_TASK = 0x09a5f200;
const RENDERER = 0x09998d30;
const SCENE = 0x09a10000;
const BUCKETS = 0x09a11000;
const MENU = 0x09a12000;
const TABLE = 0x09a13000; // the monster's object table
const MONSTER_DRAW = 0x09a13100; // its draw (native)
const ALPHA = 0x09a13104; // its shadow's alpha (native)
const SHADOW_TABLE = 0x09a13200; // a shadow effect's table
const NODE_TABLE = 0x09a13300;
const NODE_DRAW = 0x09a13400; // the scene's draw of the disc (native)
const NODE = 0x09a14000;
const EFFECT = 0x09a14100;
const FEET = 0x09a14200; // a Comrade's shadow, the game's
const FEET_EFFECT = 0x09a14300;
const COMRADE = 0x09a14800;
const UNITS = 0x09a14700;
const COLLISION = 0x09a15000;
const FLOOR = 0x09a15400;
const GRID = 0x09a15500;
const CELL = 0x09a15600;
const TRIANGLES = 0x09a15700;
const MANAGER = 0x09c10f20;
const MONSTER = 0x090bdfd0;
const GFX = 0x090f0000;
const LIST = GFX + 0x198;
const SAVED = saved("monster_shadows");
const EXTERNS = {
  ...DISC_IO,
  rf_shadows_list: 0x089cc000,
  rf_shadows_camera: 0x089cbbe4,
  rf_shadows_scene: 0x0884bb58,
  rf_shadows_swap: 0x08859000,
  rf_shadows_draw: 0x09c57d08,
  rf_shadows_collision: 0x089cbc00,
  rf_shadows_mode: 2, // on (+ 1)
  rf_shadows_skin: 0x088641c0,
  rf_game_task: GAME_TASK,
  rf_monsters: 0x09c121b0,
  rf_who_units: 0x089cbd00,
  sceKernelDcacheWritebackAll: 0x0890e300,
};
const JOINTS = 0x09a16000;
const MATERIALS = 0x09a17000;
const DRESSES = 0x09a13600; // what its draw does before each mesh (native)
/** Over the ground, in the blob. */
const LIFT = 6;

const bits = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(v);
  return b.readUInt32LE();
};
const ge = (command: number, v: number) => ((command << 24) | (bits(v) >>> 8)) >>> 0;
const geFloat = (w: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE((w << 8) >>> 0);
  return b.readFloatLE();
};

/** A quest with one monster at (500, `y`, 500) over a floor, seen from (0, `camera`, 5000). */
function quest({
  y = 0,
  camera = 1000,
  floor = 0 as number | null,
  light = [0.5, 1, 0],
  pact = {},
  data = {} as Record<string, Buffer>,
  disc = undefined as Record<string, Buffer> | undefined,
} = {}) {
  const g = bootBlob({
    objects: [...monsterShadowObjects(), ...(disc ? decodeObjects(DISC_PAGE_OBJECTS) : [])],
    externs: { ...EXTERNS, ...pact },
    data,
    disc,
  });
  const { cpu } = g;
  let discs = 0;
  cpu.native.set(EXTERNS.sceKernelDcacheWritebackAll, () => 0);
  cpu.native.set(EXTERNS.rf_shadows_skin, () => 0);
  cpu.write(GAME_TASK + 0x20, Buffer.from("game_task.ovl\0"));
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU32(EXTERNS.rf_monsters, MANAGER);
  cpu.setU32(MANAGER + 0x1220, MONSTER);
  cpu.setU32(EXTERNS.rf_shadows_camera, RENDERER);
  [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -camera, -5000, 1].forEach((v, k) =>
    cpu.setU32(RENDERER + 0xb80 + k * 4, bits(v)),
  );
  cpu.setU32(RENDERER + 0xc38, bits(-60));
  cpu.setU32(SCENE + 0x1bc + 6 * 4, BUCKETS);
  cpu.setU32(GFX + 4, 0);

  const place = (height: number) =>
    [500, height, 500].forEach((v, k) => cpu.setU32(MONSTER + 0x200 + k * 4, bits(v)));
  place(y);
  cpu.setU32(MONSTER, TABLE);
  cpu.setU32(MONSTER + 0x220, bits(1));
  cpu.setU16(MONSTER + 0x2e4, 100);
  cpu.setU32(TABLE + 0xc, MONSTER_DRAW);
  cpu.setU32(TABLE + 0x30, ALPHA);
  cpu.native.set(ALPHA, () => 255);

  // The floor: two triangles over the grid's one cell.
  cpu.setU32(EXTERNS.rf_shadows_collision, COLLISION);
  cpu.setU32(COLLISION + 0x214, FLOOR);
  [20000, 20000, 1, 1].forEach((v, k) => cpu.setU32(FLOOR + k * 4, v));
  cpu.setU32(FLOOR + 0x18, GRID);
  cpu.setU32(GRID, CELL);
  /** The ground at `height`, rising `slope` for each unit of x; none for null. */
  const ground = (height: number | null, slope = 0) => {
    [TRIANGLES, TRIANGLES + 0x40, 0xffffffff].forEach((v, k) =>
      cpu.setU32(CELL + k * 4, height === null ? 0xffffffff : v),
    );
    if (height === null) return;
    const corners = [
      [0, 0, 20000, 0, 0, 20000],
      [20000, 0, 20000, 20000, 0, 20000],
    ];
    corners.forEach((c, t) => {
      const at = TRIANGLES + t * 0x40;
      for (let p = 0; p < 3; p++)
        [c[p * 2]!, height + c[p * 2]! * slope, c[p * 2 + 1]!].forEach((v, k) =>
          cpu.setU32(at + 4 + (p * 3 + k) * 4, bits(v)),
        );
      const n = Math.hypot(1, slope);
      [-slope / n, 1 / n, 0, -height / n].forEach((v, k) => cpu.setU32(at + 0x28 + k * 4, bits(v)));
    });
  };
  ground(floor);

  // The monster's draw: lights, a material, its matrix 300 over its place, a texture and a mesh.
  let parts: number[] = [];
  const drawWords = () => [
    ...light.map((v, k) => ge(0x63 + k, v)),
    0x17000001,
    0x1e000001,
    ...Array<number>(8).fill(0x55808080),
    0x3a000000,
    ...[1, 0, 0, 0, 1, 0, 0, 0, 1].map((v) => ge(0x3b, v)),
    ...[500, geY() + 300 - camera, 500 - 5000].map((v) => ge(0x3b, v)),
    0xa0123456,
    0x10040000,
    0x0a100000,
    ...parts,
  ];
  const geY = () => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(cpu.u32(MONSTER + 0x204));
    return b.readFloatLE();
  };
  cpu.native.set(MONSTER_DRAW, (c) => {
    let at = c.u32(EXTERNS.rf_shadows_list);
    for (const w of drawWords()) {
      c.setU32(at, w);
      at += 4;
    }
    c.setU32(EXTERNS.rf_shadows_list, at);
    return 0;
  });
  cpu.native.set(NODE_DRAW, () => {
    discs++;
    return 0;
  });
  cpu.setU32(NODE_TABLE + 0xc, NODE_DRAW);
  cpu.setU32(SHADOW_TABLE + 0x10, EXTERNS.rf_shadows_draw);
  for (const [node, effect, unit] of [
    [NODE, EFFECT, MONSTER],
    [FEET, FEET_EFFECT, COMRADE],
  ] as const) {
    cpu.setU32(node, NODE_TABLE);
    cpu.setU32(node + 0x24, effect);
    cpu.setU32(effect, SHADOW_TABLE);
    cpu.setU32(effect + 0xc, unit);
  }
  cpu.setU32(EXTERNS.rf_who_units, UNITS);
  cpu.setU32(UNITS + 0xc + 4, COMRADE);
  cpu.setU8(COMRADE + 0x1e8, 12);
  cpu.setU8(MONSTER + 0x1e9, 1);
  g.init();

  const hook8 = (game: number, arg: number) => {
    cpu.setU32(MENU, arg);
    cpu.setU32(MENU + 28, game);
    cpu.call(g.symbol("rf_hook8"), [MENU]);
  };
  /** A frame: what layer 6 draws, as the game goes through it, and the discs among it. */
  const draw = ({ quest = true, used = 0, then = () => {} } = {}) => {
    discs = 0;
    hook8(EXTERNS.rf_shadows_swap, GFX);
    if (quest) cpu.call(g.symbol("rf_hook0"), [HUD]);
    cpu.fill(BUCKETS, 8 * 4, 0);
    cpu.setU32(BUCKETS + 3 * 4, FEET);
    cpu.setU32(FEET + 8, NODE);
    cpu.setU32(NODE + 8, 0);
    then();
    hook8(EXTERNS.rf_shadows_scene, SCENE);
    const list = LIST + used;
    cpu.setU32(EXTERNS.rf_shadows_list, list);
    for (let b = 0; b < 8; b++) {
      for (let n = cpu.u32(BUCKETS + b * 4), next = 0; n; n = next) {
        next = cpu.u32(n + 8);
        cpu.call(cpu.u32(cpu.u32(n) + 0xc), [n]);
      }
    }
    const commands: number[] = [];
    for (let at = list; at < cpu.u32(EXTERNS.rf_shadows_list); at += 4) commands.push(cpu.u32(at));
    const world = commands.indexOf(0x3a000000);
    const matrix = world < 0 ? null : commands.slice(world + 1, world + 13).map(geFloat);
    return { commands, discs, matrix };
  };
  /** Its joints' heights over its place. */
  const joints = (...heights: number[]) => jointsAt(...heights.map((h) => [0, h] as const));
  const jointsAt = (...places: (readonly [number, number])[]) => {
    cpu.setU32(MONSTER + 0x190, JOINTS);
    cpu.setU32(MONSTER + 0x1a4, places.length);
    places.forEach(([x, h], k) =>
      [500 + x, y + h, 500].forEach((v, i) =>
        cpu.setU32(JOINTS + k * 0x250 + 0xd0 + (12 + i) * 4, bits(v)),
      ),
    );
  };
  /** A frame of a quest with no shadow in it. */
  const away = () => {
    cpu.call(g.symbol("rf_hook0"), [HUD]);
    cpu.fill(BUCKETS, 8 * 4, 0);
    hook8(EXTERNS.rf_shadows_scene, SCENE);
  };
  return {
    cpu,
    disc: g.disc,
    symbol: g.symbol,
    draw,
    ground,
    place,
    joints,
    jointsAt,
    away,
    more: (...w: number[]) => (parts = w),
  };
}

const near = (a: number, b: number, by = 0.5) =>
  assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);

test("a monster's mesh is laid flat on the ground, away from the light, for its disc", () => {
  const { discs, matrix, commands } = quest().draw();
  assert.equal(discs, 1, "only the Comrade's is the game's");
  assert.ok(matrix);
  for (const k of [1, 4, 7]) near(matrix[k]!, 0, 0.001);
  near(matrix[3]!, -0.5, 0.001); // a unit up falls half a unit from the light
  near(matrix[9]!, 500 - (300 - LIFT) * 0.5);
  near(matrix[10]!, LIFT - 1000);
  near(matrix[11]!, -4500);
  assert.ok(commands.includes(0x0a100000), "its mesh is drawn");
  for (const w of [0x17000001, 0x55808080, 0xa0123456])
    assert.ok(
      commands.lastIndexOf(w) < 0 || commands.lastIndexOf(w) > commands.indexOf(0x0a100000),
    );
  assert.equal(commands.filter((w) => w >>> 24 === 0xd3).length, 2, "the marks are cleared");
});

test("the setting, and a scene that isn't a quest's, leave the game's discs", () => {
  const q = quest();
  assert.equal(q.draw({ quest: false }).discs, 2);
  q.cpu.setU8(SAVED, 1);
  assert.deepEqual(q.draw(), { commands: [], discs: 2, matrix: null });
  q.cpu.setU8(SAVED, 2);
  assert.equal(q.draw().discs, 1);
});

test("the disc is drawn where a shadow can't be", () => {
  assert.equal(quest({ floor: null }).draw().discs, 2, "no floor");
  assert.equal(quest({ y: -200 }).draw().discs, 2, "a monster in the ground");
  assert.equal(quest({ camera: -100 }).draw().discs, 2, "the ground seen from under it");
  const full = quest().draw({ used: 0x30000 });
  assert.deepEqual(full, { commands: [], discs: 2, matrix: null }, "a list nearly full");
});

test("on a slope it lies along the ground", () => {
  const q = quest({ light: [0, 1, 0] });
  q.ground(-100, 0.2);
  const { matrix } = q.draw();
  near(matrix![1]!, 0.2, 0.01); // along x it rises with the ground
  near(matrix![10]!, LIFT - 1000, 1);
});

const strengths = (commands: number[]) =>
  commands.filter((w) => w >>> 24 === 0x58).map((w) => w & 0xff);

/** The projection's term a shadow is drawn with, over the scene's own. */
const nearer = (commands: number[]) => geFloat(commands[commands.indexOf(0x3e00000e) + 1]!) / -60;

test("it's drawn 40 nearer than it is, and its far parts little more", () => {
  const { commands } = quest().draw(); // some 4,500 away
  near(nearer(commands), 4500 / 4460, 0.001);
  const q = quest();
  for (const z of [-400, -100, 100]) {
    q.cpu.setU32(RENDERER + 0xb80 + 14 * 4, bits(z - 500));
    near(nearer(q.draw().commands), 1.1, 0.001);
  }
});

/** The stencil test a mark is drawn with: always. */
const MARKED = 0xdc80ff01;

test("a carcass is marked in the stencil before its shadow, which goes round it, and a living one isn't", () => {
  const MARKS = [0xe8ffffff, 0x24000001, 0xdc80ff01, 0xdd020000];
  const CLEAR = 0xd3000201;
  const q = quest();
  assert.ok(!q.draw().commands.includes(MARKS[2]!));
  q.cpu.setU16(MONSTER + 0x2e4, 0);
  const shadowless = (commands: number[]) => commands.slice(0, commands.indexOf(0xe8000000));
  const { commands } = q.draw();
  const at = commands.indexOf(MARKS[0]!);
  assert.deepEqual(commands.slice(at, at + 4), MARKS);
  const own = shadowless(commands);
  assert.ok(own.includes(0x0a100000), "its own draw, whole and where it is");
  near(geFloat(own[own.indexOf(0x3a000000) + 11]!), 300 - 1000, 0.1);
  // Then colours are kept again, and the shadow is only where there's no mark.
  const rest = commands.slice(own.length);
  assert.ok(rest.includes(0xdc80ff03) && rest.includes(0x0a100000));
  near(nearer(commands), 4500 / 4460, 0.001);

  // A soft one's marks are cleared with each pass, and made again.
  const soft = quest();
  soft.cpu.setU8(SAVED, 3);
  soft.cpu.setU16(MONSTER + 0x2e4, 0);
  soft.draw();
  const order = soft
    .draw()
    .commands.filter((w) => w === MARKS[2] || w === 0xdc80ff03 || w === CLEAR);
  assert.deepEqual(order, Array(3).fill([MARKS[2], 0xdc80ff03, CLEAR]).flat());
});

test("one captured, asleep or knocked out is marked too, but none that's seen through", () => {
  const RECORD = 0x09a18000;
  const marked = (q: ReturnType<typeof quest>) => q.draw().commands.includes(MARKED);
  const q = quest({ pact: { rf_quest: RECORD - 0x10, rf_spawn_record: RECORD - 0x20 } });
  q.cpu.setU32(RECORD - 0x10, RECORD);
  q.cpu.native.set(RECORD - 0x20, () => RECORD);
  assert.ok(!marked(q));
  q.cpu.setU16(RECORD + 0x2e, 8);
  assert.ok(marked(q), "captured");
  q.cpu.setU16(RECORD + 0x2e, 0);
  q.cpu.setU8(MONSTER + 0x521, 2);
  assert.ok(marked(q), "asleep");
  q.cpu.setU8(MONSTER + 0x521, 4);
  assert.ok(!marked(q), "paralysed, it stands");
  q.cpu.setU8(MONSTER + 0x521, 5);
  assert.ok(marked(q), "knocked out");
  q.cpu.native.set(ALPHA, () => 100);
  assert.ok(!marked(q), "the ground shows through it");
});

test("a soft shadow's every pass keeps off a carcass that has none of its own", () => {
  const q = quest();
  q.cpu.setU8(SAVED, 3);
  second(q, () => 255)();
  q.cpu.setU16(MONSTER + 0x2e4, 0);
  q.cpu.setU32(MONSTER + 0x204, bits(-400)); // in the ground: the disc
  const { commands, discs } = q.draw({ then: takeSecond(q) });
  assert.equal(discs, 2);
  assert.equal(commands.filter((w) => w === MARKED).length, 3);
});

test("the marks leave the shadows their room, and stay what they were near its end", () => {
  const q = quest();
  q.cpu.setU16(MONSTER + 0x2e4, 0);
  const at = (used: number) => {
    const { commands } = q.draw({ used });
    return [commands.includes(MARKED), nearer(commands)] as const;
  };
  const ROOM = 0x2c000;
  q.draw();
  const near40 = 4500 / 4460;
  let [marked, by] = at(ROOM - 0x2000);
  assert.ok(marked, "there last frame");
  near(by, near40, 0.0005);
  [marked, by] = at(ROOM - 0x80);
  assert.ok(!marked, "the shadow's room");
  near(by, 4500 / 4488, 0.0005);
  [marked] = at(ROOM - 0x2000);
  assert.ok(!marked, "not till there's room to spare");
  [marked] = at(0);
  assert.ok(marked);
  // Full, nothing of it is even drawn: it could go past the list's end.
  let draws = 0;
  q.cpu.native.set(MONSTER_DRAW, () => draws++ * 0);
  for (const used of [ROOM + 4, 0x30000, 0x3ff00]) at(used);
  assert.equal(draws, 0);
});

test("a monster in the ground needs none of the marks' room, and one refused its shadow for room does", () => {
  const q = quest();
  second(q, () => 255);
  const other = 0x090c0000;
  q.cpu.setU32(other + 0x204, bits(-400));
  q.cpu.setU16(MONSTER + 0x2e4, 0);
  const marked = (used: number) => q.draw({ used, then: takeSecond(q) }).commands.includes(MARKED);
  const spare = 0x2c000 - 0x4400;
  assert.ok(marked(0) && marked(spare));
  q.cpu.setU32(other + 0x204, bits(0));
  assert.ok(marked(0) && marked(0x2c000 - 0x200), "as the last frame's shadows went");
  q.draw({ used: 0x2c004, then: takeSecond(q) });
  assert.ok(!marked(spare), "one had no room");
});

test("60 FPS has the marks move by tags of their own, and leaves their poses", () => {
  const q = quest();
  q.cpu.setU8(SAVED, 3);
  const TAG = 0x00812345;
  q.cpu.native.set(MONSTER_DRAW, (c) => {
    const at = c.u32(EXTERNS.rf_shadows_list);
    const words = [
      ...[0.5, 1, 0].map((v, k) => ge(0x63 + k, v)),
      ...Array<number>(12).fill(0x55808080),
      TAG,
      0x3a000000,
      ...[1, 0, 0, 0, 1, 0, 0, 0, 1, 500, -700, -4500].map((v) => ge(0x3b, v)),
      0x0a100000,
    ];
    words.forEach((w, k) => c.setU32(at + k * 4, w));
    c.setU32(EXTERNS.rf_shadows_list, at + words.length * 4);
    return 0;
  });
  const draws = second(q, () => 255);
  q.cpu.setU16(MONSTER + 0x2e4, 0);
  draws();
  const { commands } = q.draw({ then: takeSecond(q) });
  const tags = commands.filter((w) => w >>> 24 === 0 && w & 0x800000);
  assert.equal(tags.length, 6);
  assert.equal(new Set([TAG, ...tags]).size, 7, "none twice, nor the body's");
  const marks = commands.flatMap((w, k) => (w === MARKED ? [commands[k - 6]!] : []));
  assert.deepEqual(marks, Array(3).fill(0x00534801));
});

test("a light on the horizon or under it leans the most, and no light not at all", () => {
  for (const rise of [0.1, 0.005, 0, -0.2])
    near(quest({ light: [1, rise, 0] }).draw().matrix![3]!, -0.55, 0.001);
  near(quest({ light: [0, 0, 0] }).draw().matrix![3]!, 0, 0.001);
});

test("a cloaked monster's shadow is as faint as it is", () => {
  const CLOAK = 0x09a13500;
  const q = quest({ pact: { rf_pact_cloak_shown: CLOAK } });
  let level = 255;
  q.cpu.native.set(CLOAK, () => level);
  const [whole] = strengths(q.draw().commands);
  level = 0x20;
  assert.equal(strengths(q.draw().commands)[0], Math.floor((whole! * 0x20) / 255));
});

test("a cloaked monster has no disc where its shadow can't be", () => {
  const CLOAK = 0x09a13500;
  const q = quest({ floor: null, pact: { rf_pact_cloak_shown: CLOAK } });
  let level = 255;
  q.cpu.native.set(CLOAK, () => level);
  assert.equal(q.draw().discs, 2);
  level = 0x20;
  assert.equal(q.draw().discs, 1, "only the Comrade's");
});

test("Kirin's glow stays the game's", () => {
  const q = quest();
  q.cpu.setU8(EFFECT + 0x24, 4);
  assert.deepEqual(q.draw(), { commands: [], discs: 2, matrix: null });
});

test("one coming up from under the ground gets its shadow little by little", () => {
  for (const under of [100, 1000]) {
    const q = quest();
    const [whole] = strengths(q.draw().commands);
    q.place(-under);
    assert.equal(q.draw().discs, 2);
    q.place(0);
    const [first] = strengths(q.draw().commands);
    assert.ok(first! < whole! / 6, `${first} of ${whole} at once, from ${under} under`);
    for (let k = 0; k < 15; k++) q.draw();
    assert.equal(strengths(q.draw().commands)[0], whole);
  }
});

test("a bump in the ground is eased into, and another floor is there at once", () => {
  const q = quest({ y: 600, light: [0, 1, 0] });
  near(q.draw().matrix![10]!, LIFT - 1000);
  q.ground(40);
  near(q.draw().matrix![10]!, 10 + LIFT - 1000);
  q.ground(400);
  near(q.draw().matrix![10]!, 400 + LIFT - 1000);
});

test("a soft one is drawn three times, each part as dark, with the light moved", () => {
  const q = quest();
  const [dark] = strengths(q.draw().commands);
  q.cpu.setU8(SAVED, 3);
  q.draw();
  const { commands, discs } = q.draw();
  assert.equal(discs, 1);
  const meshes = commands.flatMap((w, k) => (w === 0x3a000000 ? [k] : []));
  assert.equal(meshes.length, 3);
  assert.equal(new Set(meshes.map((k) => geFloat(commands[k + 10]!).toFixed(1))).size, 2);
  assert.equal(new Set(meshes.map((k) => geFloat(commands[k + 12]!).toFixed(1))).size, 3);
  const each = strengths(commands).filter((s) => s && s !== 0xff);
  assert.deepEqual(each, Array(3).fill(Math.floor(dark! / 3)));
  assert.equal(commands.filter((w) => w === 0xd3000201).length, 3, "the marks cleared each time");
});

test("a soft one is drawn fewer times as the list fills, and more only with room to spare", () => {
  const q = quest();
  q.cpu.setU8(SAVED, 3);
  const times = (left: number) =>
    q.draw({ used: 0x2c000 - left }).commands.filter((w) => w === 0x3a000000).length;
  const one = q.draw({ used: 0x2c000 - 0x8000 }).commands.length;
  const pass = (one / 3) * 4;
  assert.equal(times(0x8000), 3);
  assert.equal(times(pass * 2.5), 2);
  assert.equal(times(pass * 3.5), 2, "three would fit, but only just");
  assert.equal(times(pass * 1.5), 1);
  assert.equal(times(0x8000), 3);
});

test("a monster mostly in the ground has no shadow, and gets it back once all of it is out", () => {
  const q = quest();
  const [whole] = strengths(q.draw().commands);
  q.joints(0, -300, -300, -400);
  assert.deepEqual(q.draw(), { commands: [], discs: 1, matrix: null });
  q.joints(0, 300, 300, 400, 400, 400, -100);
  for (let k = 0; k < 15; k++) q.draw();
  const [first] = strengths(q.draw().commands);
  assert.ok(first! > 0 && first! < whole! / 6, `${first} with a wing still under`);
  q.joints(0, 300, 300, 400);
  for (let k = 0; k < 15; k++) q.draw();
  assert.equal(strengths(q.draw().commands)[0], whole);
  // Met again standing, after frames without it: at once.
  q.joints(0, -300, -300, -400);
  q.draw();
  for (let k = 0; k < 4; k++) q.away();
  q.joints(0, 300, 300, 400);
  assert.equal(strengths(q.draw().commands)[0], whole);
});

/**
 * A monster of two joints and two meshes with a shadow mesh, its draw's runs counted, on a disc of the
 * meshes of `sizes`, species 48 on. Each of `parts` is a draw, from a list of its own: the second mesh of its
 * model is drawn apart. Its materials, `alphas` of them, are as the game leaves them before each mesh, `second`
 * before the second when there are any.
 */
function meshed(
  sizes = [128],
  together = 1,
  parts = [
    { mesh: 0, materials: 1 },
    { mesh: 1, materials: 2 },
  ],
) {
  const lists = 20 + parts.length * 28;
  const mesh = Buffer.alloc(lists + parts.length * 8);
  [2, 2, parts.length, together, parts.length].forEach((v, k) => mesh.writeUInt32LE(v, k * 4));
  parts.forEach(({ mesh: of, materials }, k) => {
    const batch = 20 + k * 16;
    mesh.writeUInt32LE(lists + k * 8, batch);
    mesh.set([k ? 1 : 2, k, 0, 0, ...(k ? [1] : [0, 1])], batch + 4);
    mesh.writeUInt32LE(materials, 20 + parts.length * 16 + k * 12);
    mesh.set([of, k], 20 + parts.length * 16 + k * 12 + 8);
    mesh.writeUInt32LE(0x0b000000, lists + k * 8 + 4);
  });
  const table = Buffer.alloc(128 + sizes.length * 12);
  const files = sizes.map((bytes) => Buffer.concat([mesh, Buffer.alloc(bytes - mesh.length)]));
  let from = 0;
  files.forEach((file, k) => {
    table[48 + k] = k + 1;
    [from, file.length, fnv1a(file)].forEach((v, i) =>
      table.writeUInt32LE(v, 128 + k * 12 + i * 4),
    );
    from += file.length;
  });
  const q = quest({
    data: { rf_shadow_meshes: table },
    disc: { rf_shadow_mesh_file: Buffer.concat(files) },
  });
  const { cpu } = q;
  const SHOWS = 0x09a13500;
  cpu.write(MONSTER + 0x1e8, Buffer.from([48, 1]));
  cpu.setU32(TABLE + 0x70, SHOWS);
  cpu.native.set(SHOWS, () => 1);
  const alphas = [255, 255, 255, 255];
  const second: number[] = [];
  cpu.setU32(MONSTER + 0x58, MATERIALS);
  cpu.setU32(TABLE + 0x6c, DRESSES);
  cpu.native.set(DRESSES, (c) => {
    (c.reg[5] && second.length ? second : alphas).forEach((alpha, k) =>
      cpu.setU8(MATERIALS + k * 16 + 3, alpha),
    );
    // As some monsters' do, onto the list.
    const at = cpu.u32(EXTERNS.rf_shadows_list);
    cpu.setU32(at, 0x4a000000);
    cpu.setU32(EXTERNS.rf_shadows_list, at + 4);
    return 0;
  });
  cpu.write(MONSTER + 0x2ff, Buffer.from([1, 1]));
  [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 500, 300, 500, 1].forEach((v, k) =>
    cpu.setU32(MONSTER + 0x10 + k * 4, bits(v)),
  );
  q.joints(300, 300);
  for (const j of [0, 1])
    for (let k = 0; k < 16; k++) cpu.setU32(JOINTS + j * 0x250 + 0x50 + k * 4, bits(j * 100 + k));
  let runs = 0;
  const own = cpu.native.get(MONSTER_DRAW)!;
  cpu.native.set(MONSTER_DRAW, (c) => {
    runs++;
    return own(c);
  });
  return { ...q, runs: () => runs, alphas, second };
}

test("a monster with a shadow mesh has it drawn on its joints, where its own would lie", () => {
  const whole = quest();
  whole.joints(300, 300);
  const q = meshed();
  q.draw();
  const { commands, matrix, discs } = q.draw();
  assert.equal(discs, 1, "the Comrade's alone");
  whole.draw().matrix!.forEach((v, k) => near(matrix![k]!, v, 0.1));
  const bone = commands.indexOf(0x2a00000c);
  assert.deepEqual(
    commands.slice(bone + 1, bone + 13),
    [0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14].map((k) => ge(0x2b, 100 + k)),
  );
  const calls = commands.filter((w) => w >>> 24 === 0x0a);
  assert.equal(calls.length, 2);
  assert.ok(!calls.includes(0x0a100000), "the model's own list");
});

test("its joints are worked out every frame, as the game does only for one in view", () => {
  const q = meshed();
  q.cpu.setU8(SAVED, 3);
  // Both the game's routine and, in the draw's first step, its own call of it.
  let pose = 0;
  let skins = 0;
  const skin = () => {
    skins++;
    for (let k = 0; k < 16; k++) q.cpu.setU32(JOINTS + 0x250 + 0x50 + k * 4, bits(pose));
  };
  q.cpu.native.set(EXTERNS.rf_shadows_skin, (c) => {
    assert.equal(c.reg[4]! >>> 0, MONSTER + 0x80);
    skin();
    return 0;
  });
  const own = q.cpu.native.get(MONSTER_DRAW)!;
  q.cpu.native.set(MONSTER_DRAW, (c) => (skin(), own(c)));
  for (let k = 0; k < 2; k++) q.draw();
  skins = 0;
  for (pose = 1; pose <= 8; pose++) {
    const { commands } = q.draw();
    assert.equal(commands[commands.indexOf(0x2a00000c) + 1], ge(0x2b, pose));
  }
  assert.equal(skins, 8, "once for all of a soft one's passes");
});

test("its own draw is run for the light alone, every fourth frame", () => {
  const q = meshed();
  const first = q.draw().matrix; // the mesh is being read
  q.draw();
  const before = q.runs();
  for (let k = 0; k < 20; k++) assert.deepEqual(q.draw().matrix, first);
  assert.equal(q.runs() - before, 5);
  // In another place, maybe another area, with a light of its own.
  while (q.runs() === before + 5) q.draw();
  q.cpu.setU32(MONSTER + 0x200, bits(2000));
  q.draw();
  assert.equal(q.runs() - before, 7);
});

test("the light of one high up is taken as seldom, and once for all of a soft one's passes", () => {
  const q = meshed();
  q.cpu.setU8(SAVED, 3);
  for (let k = 0; k < 2; k++) q.draw();
  q.cpu.setU32(MONSTER + 0x204, bits(1000));
  q.draw();
  const before = q.runs();
  for (let k = 0; k < 20; k++) q.draw();
  assert.equal(q.runs() - before, 5);
});

test("however many there are, each has its light read anew", () => {
  const q = meshed();
  const more = [1, 2, 3, 4, 5, 6].map((k) => MONSTER + k * 0x2000);
  const runs = new Map<number, number>();
  const own = q.cpu.native.get(MONSTER_DRAW)!;
  q.cpu.native.set(MONSTER_DRAW, (c) => {
    const unit = c.reg[4]! >>> 0;
    runs.set(unit, (runs.get(unit) ?? 0) + 1);
    return own(c);
  });
  const nodeOf = (k: number) => 0x09a18000 + k * 0x100;
  more.forEach((unit, k) => {
    for (let at = 0; at < 0x400; at += 4) q.cpu.setU32(unit + at, q.cpu.u32(MONSTER + at));
    q.cpu.setU32(MANAGER + 0x1224 + k * 4, unit);
    const effect = nodeOf(k) + 0x80;
    for (let at = 0; at < 0x28; at += 4) {
      q.cpu.setU32(nodeOf(k) + at, q.cpu.u32(NODE + at));
      q.cpu.setU32(effect + at, q.cpu.u32(EFFECT + at));
    }
    q.cpu.setU32(nodeOf(k) + 0x24, effect);
    q.cpu.setU32(effect + 0xc, unit);
  });
  const frame = () =>
    q.draw({
      then: () => {
        q.cpu.setU32(BUCKETS + 4 * 4, nodeOf(0));
        more.forEach((_, k) =>
          q.cpu.setU32(nodeOf(k) + 8, k + 1 < more.length ? nodeOf(k + 1) : 0),
        );
      },
    });
  for (let k = 0; k < 3; k++) frame();
  runs.clear();
  for (let k = 0; k < 40; k++) frame();
  assert.deepEqual(
    [MONSTER, ...more].map((unit) => runs.get(unit)),
    Array(7).fill(10),
  );
});

test("a part drawn apart goes when the game hides it, and with any other gone its own draw casts its shadow", () => {
  const q = meshed();
  q.draw();
  q.cpu.write(MONSTER + 0x300, Buffer.from([0]));
  const { commands } = q.draw();
  assert.equal(calls(commands).length, 1);
  assert.ok(!commands.includes(0x0a100000));
  q.cpu.write(MONSTER + 0x2ff, Buffer.from([0, 1]));
  assert.deepEqual(calls(q.draw().commands), [0x0a100000]);
});

test("one whose meshes are all drawn apart, and all hidden, is its own draw's every frame", () => {
  const q = meshed([128], 0, [
    { mesh: 0, materials: 0 },
    { mesh: 1, materials: 2 },
  ]);
  for (let k = 0; k < 2; k++) q.draw();
  q.cpu.write(MONSTER + 0x2ff, Buffer.from([0, 0]));
  const before = q.runs();
  for (let k = 0; k < 8; k++) q.draw();
  assert.equal(q.runs() - before, 8);
});

const calls = (commands: number[]) => commands.filter((w) => w >>> 24 === 0x0a);

test("a material the game hides casts nothing, and one it shows again does", () => {
  const q = meshed([160], 1, [
    { mesh: 0, materials: 1 },
    { mesh: 1, materials: 2 },
    { mesh: 0, materials: 4 | 8 },
  ]);
  for (let k = 0; k < 2; k++) q.draw();
  const drawn = () => {
    const { commands } = q.draw();
    assert.ok(!commands.includes(0x4a000000), "what the step put on the list is gone");
    return commands.includes(0x0a100000) ? "whole" : calls(commands).length;
  };
  const with_ = (...own: number[]) => (q.alphas.splice(0, 4, ...own), drawn());
  assert.equal(with_(255, 255, 255, 255), 3);
  assert.equal(with_(255, 255, 0, 0), 2, "a broken horn's whole one");
  assert.equal(with_(255, 0, 1, 1), 2, "one of a mesh apart");
  assert.equal(with_(255, 255, 255, 0), "whole", "some of what goes together");
  assert.equal(with_(0, 255, 255, 255), "whole", "one that's always there");
  assert.equal(with_(255, 255, 255, 255), 3);
});

test("a material two meshes share is as it is when each is drawn", () => {
  const q = meshed([160], 3, [
    { mesh: 0, materials: 1 },
    { mesh: 0, materials: 2 },
    { mesh: 1, materials: 2 },
  ]);
  for (let k = 0; k < 2; k++) q.draw();
  const lists = () => {
    const { commands } = q.draw();
    assert.ok(!commands.includes(0x0a100000));
    return calls(commands);
  };
  const [all, first, other] = lists();
  q.second.push(255, 0, 255, 255);
  assert.deepEqual(lists(), [all, first], "shown in the first alone");
  q.alphas[1] = 0;
  q.second[1] = 255;
  assert.deepEqual(lists(), [all, other], "and in the second");
});

/** Whether a monster of `species` has its own mesh in a frame. */
const ownMesh = (q: ReturnType<typeof meshed>, species = 48) => {
  q.cpu.write(MONSTER + 0x1e8, Buffer.from([species]));
  return !q.draw().commands.includes(0x0a100000);
};

test("meshes are read a piece a frame, and one takes another's place once that's been out of view", () => {
  const q = meshed([60 * 1024, 30 * 1024, 20 * 1024 - 4]);
  const own = (species: number) => ownMesh(q, species);
  const { reads } = q.disc!;
  const frames = (species: number) => {
    let n = 0;
    while (!own(species)) assert.ok(++n < 300);
    return n;
  };
  assert.equal(frames(48), 8, "its own draw casts it until the mesh is whole");
  assert.deepEqual(
    reads.map((r) => r.bytes),
    [...Array<number>(7).fill(8192), 4096],
  );
  assert.ok(own(48));
  assert.equal(frames(50), 3, "there's room for both");
  assert.equal(reads.length, 11);
  assert.ok(!own(49), "in view a moment ago: they stay");
  for (let k = 0; k < 150; k++) assert.ok(own(50));
  assert.equal(reads.length, 11);
  assert.equal(frames(49), 4);
  assert.ok(own(50), "it had no need to go");
  assert.equal(reads.length, 15);
});

test("a mesh that can't be read is asked for again a little later, and another meanwhile isn't held up for long", () => {
  const q = meshed([128, 128]);
  q.disc!.opens = false;
  assert.ok(!ownMesh(q));
  q.disc!.opens = true;
  for (let k = 0; k < 29; k++) assert.ok(!ownMesh(q));
  for (let k = 0; k < 2; k++) ownMesh(q);
  assert.ok(ownMesh(q));
  ownMesh(q, 49);
  assert.ok(ownMesh(q, 49));
});

test("another build's file is read three times, and no more", () => {
  const q = meshed();
  q.disc!.file.fill(0xff);
  for (let k = 0; k < 1000; k++) assert.ok(!ownMesh(q));
  assert.equal(q.disc!.reads.length, 3);
});

test("so is one past the file's end", () => {
  const q = meshed();
  q.disc!.short = 1;
  for (let k = 0; k < 1000; k++) assert.ok(!ownMesh(q));
  assert.equal(q.disc!.reads.length, 3);
});

test("two meshes leave the pool's room in one piece", () => {
  const q = meshed([20 * 1024, 15 * 1024, 50 * 1024]);
  const until = (species: number) => {
    for (let k = 0; !ownMesh(q, species); k++) assert.ok(k < 300, `${species} never came`);
  };
  until(48);
  until(49);
  for (let k = 0; k < 151; k++) assert.ok(ownMesh(q, 49));
  for (let k = 0; k < 10; k++) ownMesh(q, 50);
  assert.ok(ownMesh(q, 50), "it goes where the first was");
  assert.ok(ownMesh(q, 49));
});

test("while the attack hitboxes are on the room is theirs, and the meshes are read anew after", () => {
  const q = meshed([20 * 1024]);
  const { cpu } = q;
  const tick = (on: number) => cpu.call(q.symbol("rf_quest_room_tick"), [on]);
  const take = (who: number) => cpu.call(q.symbol("rf_quest_room_take"), [who]);
  const frame = (on: number) => (tick(on), ownMesh(q));
  for (let k = 0; k < 4; k++) frame(0);
  assert.ok(frame(0));
  const held = q.disc!.reads.length;
  // The GE may be running last frame's list: theirs only from the third on.
  const given = [1, 1, 1, 1].map((on) => {
    assert.ok(!frame(on), "its own draw casts it");
    return take(1);
  });
  assert.deepEqual(given, [0, 0, 1, 1]);
  assert.equal(q.disc!.reads.length, held);
  const back = [0, 0, 0].map((on) => (tick(on), take(0)));
  assert.deepEqual(back, [0, 0, 1]);
  for (let k = 0; k < 5; k++) frame(0);
  assert.ok(frame(0));
  assert.ok(q.disc!.reads.length > held, "what they wrote over isn't taken for a mesh");
});

test("a mesh half read as the hitboxes go on is read from its start once they're off", () => {
  const q = meshed([20 * 1024]);
  const tick = (on: number) => q.cpu.call(q.symbol("rf_quest_room_tick"), [on]);
  for (let k = 0; k < 2; k++) assert.ok(!(tick(0), ownMesh(q)));
  assert.equal(q.disc!.reads.length, 1);
  for (let k = 0; k < 5; k++) assert.ok(!(tick(1), ownMesh(q)));
  assert.equal(q.disc!.reads.length, 1);
  for (let k = 0; k < 8; k++) (tick(0), ownMesh(q));
  assert.ok(ownMesh(q));
  assert.equal(q.disc!.reads[1]!.at, q.disc!.reads[0]!.at);
});

test("a mesh that failed now and then, but not in a row, is still asked for", () => {
  const q = meshed([60 * 1024, 60 * 1024]);
  const until = (species: number) => {
    for (let k = 0; !ownMesh(q, species); k++) assert.ok(k < 300, `${species} never came`);
  };
  for (let round = 0; round < 4; round++) {
    until(48);
    for (let k = 0; k < 151; k++) ownMesh(q, 20);
    q.disc!.opens = false;
    assert.ok(!ownMesh(q, 49));
    assert.ok(ownMesh(q, 48), "what it would go over stays until it's open");
    for (let k = 0; k < 151; k++) ownMesh(q, 20);
    q.disc!.opens = true;
    until(49);
    for (let k = 0; k < 151; k++) ownMesh(q, 20);
  }
});

test("one in the ground has its draw run only for the light", () => {
  const q = meshed();
  q.draw();
  q.ground(500);
  const before = q.runs();
  for (let k = 0; k < 60; k++) assert.equal(q.draw().discs, 2);
  assert.ok(q.runs() - before <= 15, `${q.runs() - before} runs`);
});

test("a soft one from its mesh is drawn three times, with the light moved", () => {
  const q = meshed();
  q.cpu.setU8(SAVED, 3);
  for (let k = 0; k < 2; k++) q.draw();
  const before = q.runs();
  const { commands } = q.draw();
  assert.equal(q.runs(), before);
  const worlds = commands.flatMap((w, k) => (w === 0x3a000000 ? [k] : []));
  assert.equal(worlds.length, 3);
  assert.equal(new Set(worlds.map((k) => geFloat(commands[k + 12]!).toFixed(1))).size, 3);
  const tags = worlds.map((k) => commands[k - 1]!);
  assert.deepEqual(tags, [tags[0]!, tags[0]! + 1, tags[0]! + 2]);
});

test("the header's pool and species are the patch's", () => {
  const c = readFileSync(new URL("../blob/monster-shadows.c", import.meta.url), "utf8");
  assert.equal(Number(/#define POOL \((\d+) \* 1024\)/.exec(c)![1]) * 1024, SHADOW_MESH_POOL);
  assert.equal(Number(/#define SPECIES (\d+)/.exec(c)![1]), SHADOW_MESH_SPECIES);
});

test("a glow, added to what's behind it, casts none", () => {
  const q = quest();
  // A wing by the game's blend, a glow, and a part with none after it.
  q.more(0x21000001, 0xdf000032, 0x0a200000, 0xdf0000a2, 0x0a300000, 0x21000000, 0x0a400000);
  const calls = q.draw().commands.filter((w) => w >>> 24 === 0x0a);
  assert.deepEqual(calls, [0x0a100000, 0x0a200000, 0x0a400000]);
  // Nor is one of a carcass's marks: the shadow shows through it.
  q.cpu.setU16(MONSTER + 0x2e4, 0);
  const both = q.draw().commands.filter((w) => w >>> 24 === 0x0a);
  assert.deepEqual(both, [...calls, ...calls]);
});

test("a jump or a list's end among a monster's commands leaves it the disc", () => {
  for (const command of [0x08, 0x09, 0x0b, 0x0c, 0x0f]) {
    const g = quest();
    const { discs } = g.draw();
    g.more((command << 24) >>> 0, 0x0a100000);
    const { commands, discs: now } = g.draw();
    assert.equal(now, discs + 1);
    assert.deepEqual(commands, []);
  }
});

test("they're drawn once, by the depth", () => {
  const q = quest();
  const far = 0x09a14400;
  const ground = 0x09a14480;
  for (let k = 0; k < 0x28; k += 4) q.cpu.setU32(far + k, q.cpu.u32(NODE + k));
  q.cpu.setU32(ground, NODE_TABLE);
  q.cpu.setU32(ground + 0x24, 0);
  const { commands } = q.draw({
    then: () => {
      q.cpu.setU32(BUCKETS, far); // the farthest bucket
      q.cpu.setU32(far + 8, 0);
      q.cpu.setU32(BUCKETS + 2 * 4, ground); // between them, some of the stage
      q.cpu.setU32(ground + 8, 0);
    },
  });
  assert.equal(meshes(commands), 1);
  assert.ok(commands.indexOf(0x23000001) < commands.indexOf(0x0a100000), "depth tested");
});

/** For a frame with the one of `second` in it, the first taken. */
const takeSecond =
  ({ cpu }: ReturnType<typeof quest>) =>
  () => {
    cpu.setU32(BUCKETS + 3 * 4, 0x09a14500);
    cpu.setU32(0x09a14508, FEET);
  };

/** A second monster whose shadow's alpha is `alpha()`: drawn by a mesh of its own. */
function second(q: ReturnType<typeof quest>, alpha: () => number) {
  const { cpu } = q;
  const [unit, table, node, effect] = [0x090c0000, 0x09a13600, 0x09a14500, 0x09a14580];
  for (let k = 0; k < 0x300; k += 4) cpu.setU32(unit + k, cpu.u32(MONSTER + k));
  cpu.setU32(unit, table);
  cpu.setU32(table + 0xc, table + 0x80);
  cpu.setU32(table + 0x30, table + 0x84);
  cpu.native.set(table + 0x80, () => {
    const at = cpu.u32(EXTERNS.rf_shadows_list);
    const words = [
      ...[0.5, 1, 0].map((v, k) => ge(0x63 + k, v)),
      ...Array<number>(12).fill(0x55808080),
      0x3a000000,
      ...[1, 0, 0, 0, 1, 0, 0, 0, 1, 500, -700, -4500].map((v) => ge(0x3b, v)),
      0x0a900000,
    ];
    words.forEach((w, k) => cpu.setU32(at + k * 4, w));
    cpu.setU32(EXTERNS.rf_shadows_list, at + words.length * 4);
    return 0;
  });
  cpu.native.set(table + 0x84, alpha);
  cpu.setU32(MANAGER + 0x1224, unit);
  cpu.setU32(node, NODE_TABLE);
  cpu.setU32(node + 0x24, effect);
  cpu.setU32(effect, SHADOW_TABLE);
  cpu.setU32(effect + 0xc, unit);
  /** The meshes drawn, in turn: true for the second's. */
  return () => {
    const { commands, discs } = q.draw({
      then: () => {
        cpu.setU32(BUCKETS + 3 * 4, node); // the first taken
        cpu.setU32(node + 8, FEET);
      },
    });
    assert.equal(discs, 1);
    return commands.filter((w) => w >>> 24 === 0x0a).map((w) => w === 0x0a900000);
  };
}

test("a faint shadow is drawn after a dark one, and one unseen not at all", () => {
  const q = quest();
  let alpha = 255;
  const draws = second(q, () => alpha);
  assert.deepEqual(draws(), [true, false], "as dark: as they come");
  alpha = 40;
  draws();
  assert.deepEqual(draws(), [false, true], "it would leave its shape pale in the other");
  alpha = 0;
  assert.deepEqual(draws(), [false]);
});

test("near a full list a shadow stays what it was: its own shape, or the disc", () => {
  const q = quest();
  const near = { used: 0x2c000 - 0x2000 };
  assert.equal(q.draw(near).discs, 2, "the disc");
  assert.equal(q.draw(near).discs, 2);
  assert.equal(q.draw().discs, 1, "its own, with room to spare");
  assert.equal(q.draw(near).discs, 1);
  assert.equal(q.draw({ used: 0x2c004 }).discs, 2);
});

test("up a slope, a monster's low parts aren't in the ground", () => {
  const q = quest({ light: [0, 1, 0] });
  q.ground(-200, 0.4);
  const [whole] = strengths(q.draw().commands);
  // A tail and feet level with it, where the ground is 160 higher.
  q.jointsAt([0, 5], [400, 5], [400, 10], [400, 20]);
  assert.equal(strengths(q.draw().commands)[0], whole);
  q.jointsAt([0, 5], [400, -300], [-400, -300], [-400, -200]);
  assert.equal(q.draw().commands.length, 0, "and it's in it all the same");
});

test("a soft one whose list grew too much for three is as dark in two", () => {
  const q = quest();
  const [dark] = strengths(q.draw().commands);
  q.cpu.setU8(SAVED, 3);
  q.draw();
  const pass = (q.draw().commands.length * 4) / 3;
  q.more(...Array<number>(600).fill(0x0a200000)); // each pass 2,400 bytes more
  const { commands } = q.draw({ used: 0x2c000 - Math.floor(pass + 2400) * 2.5 });
  assert.deepEqual(
    strengths(commands).filter((s) => s && s !== 0xff),
    [Math.floor((Math.floor(dark! / 3) * 3) / 2), Math.floor(dark! / 2)],
  );
});

/** A hunter where the monster is, drawn as it is, with the game's one shadow for both feet. */
function hunter(q: ReturnType<typeof quest>) {
  const { cpu } = q;
  for (let k = 0; k < 0x300; k += 4) cpu.setU32(HUNTER + k, cpu.u32(MONSTER + k));
  cpu.setU8(HUNTER + 0x1e8, 0);
  cpu.setU8(HUNTER + 0x1e9, 0);
  cpu.setU32(UNITS + 0xc, HUNTER);
  const feet = shadow(q, 0x09a14500, HUNTER, 1);
  /** A frame with them alone, or with the monster too. */
  return (monster = false, used = 0) =>
    q.draw({
      used,
      then: () => {
        cpu.setU32(BUCKETS + 3 * 4, monster ? NODE : 0); // no Comrade's
        feet(5);
      },
    });
}

/** Another of the game's shadows, for `unit`: call it with the bucket to put it in. */
function shadow({ cpu }: ReturnType<typeof quest>, node: number, unit: number, kind: number) {
  cpu.setU32(node, NODE_TABLE);
  cpu.setU32(node + 0x24, node + 0x80);
  cpu.setU32(node + 0x80, SHADOW_TABLE);
  cpu.setU32(node + 0x80 + 0xc, unit);
  cpu.setU8(node + 0x80 + 0x24, kind);
  return (bucket: number) => {
    cpu.setU32(node + 8, cpu.u32(BUCKETS + bucket * 4));
    cpu.setU32(BUCKETS + bucket * 4, node);
  };
}

const meshes = (commands: number[]) => commands.filter((w) => w >>> 24 === 0x0a).length;

test("a hunter casts a shadow of their own shape, nearer the ground than a monster's", () => {
  const draws = hunter(quest());
  const { commands, discs } = draws();
  assert.equal(discs, 0);
  assert.equal(meshes(commands), 1);
  near(nearer(commands), 4500 / 4488, 0.0005);
  const both = draws(true);
  assert.equal(both.discs, 0);
  assert.equal(meshes(both.commands), 2);
});

test("the game's are drawn where a hunter's own can't be, and with it off", () => {
  assert.equal(hunter(quest({ floor: null }))().discs, 1);
  assert.equal(hunter(quest())(false, 0x30000).discs, 1);
  const q = quest();
  q.cpu.setU8(SAVED, 1);
  assert.equal(hunter(q)().discs, 1);
});

test("a unit with two of the game's shadows casts one, or has both of them", () => {
  for (const [floor, discs, cast] of [
    [0, 1, 1],
    [null, 3, 0],
  ] as const) {
    const q = quest({ floor });
    const other = shadow(q, 0x09a14500, MONSTER, 0);
    const got = q.draw({ then: () => other(6) });
    assert.equal(got.discs, discs);
    assert.equal(meshes(got.commands), cast);
  }
});

/** Pieces of floor beside the ground's two: level, from x = `from` to `to`, `height` up. */
function levels(
  { cpu }: ReturnType<typeof quest>,
  ...pieces: { from: number; to: number; height: number }[]
) {
  let entry = CELL + 8;
  let at = TRIANGLES + 0x80;
  for (const { from, to, height } of pieces) {
    // Two triangles, as deep as the cell.
    for (const corners of [
      [from, height, 0, from, height, 20000, to, height, 0],
      [to, height, 0, to, height, 20000, from, height, 20000],
    ]) {
      corners.forEach((v, k) => cpu.setU32(at + 4 + k * 4, bits(v)));
      [0, 1, 0, -height].forEach((v, k) => cpu.setU32(at + 0x28 + k * 4, bits(v)));
      cpu.setU32(entry, at);
      entry += 4;
      at += 0x40;
    }
  }
  cpu.setU32(entry, 0xffffffff);
}
/** The height a shadow's plane has, seen from `camera`, with nothing up but its middle. */
const landed = (matrix: number[] | null, camera: number) => matrix![10]! - LIFT + camera;

test("one up a cliff the light leans into has its shadow at the foot of it", () => {
  const q = quest({ y: 1000, camera: 3000 });
  levels(q, { from: 0, to: 100, height: 1050 });
  q.joints(0, 50, 100, 150);
  near(landed(q.draw().matrix, 3000), 0);
});

test("a hunter thrown past the top of a steep bank has their shadow on the ground", () => {
  // 500 up, over level floor at 1,000 to an edge: from there it falls 1.5 a unit.
  for (const edge of [550, 600, 750]) {
    const q = quest({ y: 1500, camera: 3000, light: [-0.55, 1, 0] });
    levels(q, { from: 0, to: edge, height: 1000 }, { from: edge, to: 20000, height: 1000 });
    for (const at of [TRIANGLES + 0x80 + 0x80, TRIANGLES + 0x80 + 0xc0])
      [1.5, 1, 0, -1000 - 1.5 * edge].forEach((v, k) => q.cpu.setU32(at + 0x28 + k * 4, bits(v)));
    // Where their feet's falls, from the mesh's own place, 300 over them.
    const m = hunter(q)().matrix!;
    const x = m[9]! - 300 * m[3]!;
    const y = 3000 + m[10]! - 300 * m[4]!;
    const floor = x < edge ? 1000 : 1000 - 1.5 * (x - edge);
    assert.ok(Math.abs(y - floor) < 40, `${y} at ${x}, the floor's ${floor}`);
  }
});

test("a hunter where a steep hillside bends has their shadow along it", () => {
  for (const [below, over] of [
    [0.7, 1.3],
    [1.3, 0.7],
  ] as const) {
    const q = quest({ y: 1000, camera: 3000, light: [0, 1, 0] });
    levels(q, { from: 0, to: 501, height: 1000 }, { from: 501, to: 20000, height: 1000 });
    [below, below, over, over].forEach((slope, k) =>
      [-slope, 1, 0, slope * 501 - 1000 - below].forEach((v, i) =>
        q.cpu.setU32(TRIANGLES + 0x80 + k * 0x40 + 0x28 + i * 4, bits(v)),
      ),
    );
    near(hunter(q)().matrix![1]!, below, 0.01);
  }
});

test("a hunter's shadow goes up and down a step with them", () => {
  const q = quest({ y: 1000, camera: 3000, light: [0, 1, 0] });
  const draws = hunter(q);
  for (const height of [1000, 1050, 1000]) {
    q.ground(height);
    q.cpu.setU32(HUNTER + 0x204, bits(height));
    near(landed(draws().matrix, 3000), height);
  }
});

test("one in the air has its shadow straight under it, whichever way the light leans", () => {
  /** Where its place falls, from the mesh's own, 300 over it. */
  const under = (m: number[]) => [0, 1, 2].map((k) => m[9 + k]! - 300 * m[3 + k]!);
  for (const slope of [0, 0.2, -0.3])
    for (const light of [
      [0.5, 1, 0],
      [-1, 0.1, 0.4],
    ])
      for (const up of [0, 30, 400, 2000]) {
        const y = 500 * slope;
        const q = quest({ y: y + up, camera: 4000, light });
        q.ground(0, slope);
        const { matrix } = q.draw();
        const [x, height, z] = under(matrix!);
        // On the ground it's what's over LIFT that leans.
        near(x!, 500, 7);
        near(height! + 4000, y + LIFT, 3);
        near(z!, 500 - 5000, 7);
      }
  const mesh = meshed();
  for (let k = 0; k < 2; k++) mesh.draw();
  const low = mesh.draw().matrix!;
  mesh.cpu.setU32(MONSTER + 0x204, bits(1000));
  const high = mesh.draw().matrix!;
  assert.deepEqual(high.slice(0, 9), low.slice(0, 9), "its shape leans as it did");
});

test("a soft one's passes are as far apart as it's high", () => {
  const q = quest({ y: 1000, camera: 3000 });
  q.cpu.setU8(SAVED, 3);
  const { commands } = q.draw();
  const xs = commands.flatMap((w, k) =>
    w === 0x3a000000 ? [geFloat(commands[k + 10]!) - 300 * geFloat(commands[k + 4]!)] : [],
  );
  near(xs[0]! - xs[1]!, 1000 * 0.05 * 1.5, 1);
});

test("one a little over the ground has its shadow there, whatever's beside it", () => {
  // Hopping 20 up at 1,000, by a step up of 30, by a cliff's edge and with a path under it all.
  for (const beside of [[{ from: 0, to: 495, height: 1030 }], []]) {
    const q = quest({ y: 1020, camera: 3000 });
    levels(q, { from: 495, to: 20000, height: 1000 }, ...beside);
    near(landed(hunter(q)().matrix, 3000), 1000);
  }
});

test("a hunter's shadow lies along the piece of floor they're on, a hillside's or a stair's", () => {
  const hill = quest({ light: [0, 1, 0], y: 350, camera: 3000 });
  hill.ground(0, 0.7);
  near(hunter(hill)().matrix![1]!, 0.7, 0.01);
  const stair = quest({ light: [0, 1, 0], y: 1000, camera: 3000 });
  levels(
    stair,
    { from: 400, to: 450, height: 950 },
    { from: 450, to: 550, height: 1000 },
    { from: 550, to: 600, height: 1050 },
  );
  near(hunter(stair)().matrix![1]!, 0, 0.001);
});

test("a kerb under a hunter doesn't tip their shadow up", () => {
  const q = quest({ light: [0, 1, 0], y: 1015, camera: 3000 });
  levels(q, { from: 0, to: 495, height: 1000 }, { from: 505, to: 1000, height: 1030 });
  // The kerb between them, 10 wide: up at a slope of 3.
  const at = TRIANGLES + 0x80 + 4 * 0x40;
  [495, 1000, 0, 495, 1000, 20000, 505, 1030, 0].forEach((v, k) =>
    q.cpu.setU32(at + 4 + k * 4, bits(v)),
  );
  const n = Math.hypot(3, 1);
  [-3 / n, 1 / n, 0, (3 * 495 - 1000) / n].forEach((v, k) =>
    q.cpu.setU32(at + 0x28 + k * 4, bits(v)),
  );
  q.cpu.setU32(CELL + 8 + 4 * 4, at);
  q.cpu.setU32(CELL + 8 + 5 * 4, 0xffffffff);
  const { matrix, discs } = hunter(q)();
  assert.equal(discs, 0);
  assert.ok(Math.abs(matrix![1]!) <= 0.6, `a slope of ${matrix![1]}`);
});

test("a hunter up over a ledge has their whole shadow at once", () => {
  const q = quest({ y: -70 });
  const draws = hunter(q);
  const lift = (y: number) => q.cpu.setU32(HUNTER + 0x204, bits(y));
  assert.equal(draws().discs, 1, "under the floor, the game's");
  lift(0);
  const [first] = strengths(draws().commands);
  for (let k = 0; k < 20; k++) draws();
  assert.equal(first, strengths(draws().commands)[0]);
});

test("one over a cliff's edge keeps its shadow on the floor under it, however high it is", () => {
  const q = quest({ y: 1100, camera: 3000 });
  levels(q, { from: 480, to: 20000, height: 1000 });
  for (const y of [1400, 1078, 1082, 1020, 1085]) {
    q.place(y);
    near(landed(q.draw().matrix, 3000), 1000);
  }
});

test("on ground that turns from the light a shadow isn't drawn out", () => {
  // The light leans to -x, down the hill.
  for (const slope of [0.8, 1.2, 1.6, 2.5]) {
    const q = quest({ light: [1, 0.5, 0], y: 500 * slope, camera: 3000 });
    q.ground(0, slope);
    const { matrix, discs } = hunter(q)();
    assert.equal(discs, 0, "nor is it the game's");
    // A unit up is laid no more than twice as far down as one straight under would be.
    assert.ok(Math.abs(matrix![4]!) <= 2.001 && Math.abs(matrix![3]!) <= 1.001, `${matrix}`);
  }
});

test("shadows are drawn after the layer's ground and before its dust", () => {
  const q = quest();
  const { cpu } = q;
  const feet = shadow(q, 0x09a14500, HUNTER, 1);
  hunter(q);
  const [GROUND, DUST, GROUND_TABLE, EFFECT] = [0x09a14600, 0x09a14640, 0x09a14680, 0x09a146c0];
  cpu.setU32(GROUND, GROUND_TABLE);
  cpu.setU32(GROUND_TABLE + 0xc, cpu.u32(NODE_TABLE + 0xc));
  cpu.setU32(DUST, NODE_TABLE);
  cpu.setU32(DUST + 0x24, EFFECT);
  const put = (node: number, bucket: number) => {
    cpu.setU32(node + 8, cpu.u32(BUCKETS + bucket * 4));
    cpu.setU32(BUCKETS + bucket * 4, node);
  };
  /** The layer in the order it's drawn, with a monster far off and the hunter close. */
  const order = (dust: number, ground?: number) => {
    q.draw({
      then: () => {
        cpu.fill(BUCKETS, 8 * 4, 0);
        cpu.setU32(NODE + 8, 0);
        cpu.setU32(BUCKETS + 1 * 4, NODE);
        put(DUST, dust);
        if (ground != null) put(GROUND, ground);
        feet(6);
      },
    });
    const names: string[] = [];
    for (let b = 0; b < 8; b++)
      for (let n = cpu.u32(BUCKETS + b * 4); n; n = cpu.u32(n + 8))
        names.push(n === DUST ? "dust" : n === GROUND ? "ground" : "ours");
    return names.join(" ");
  };
  assert.equal(order(4), "ours dust");
  assert.equal(order(4, 2), "ground ours dust");
  assert.equal(order(6, 6), "ground ours dust", "in the hunter's own bucket");
  assert.equal(order(3, 6), "dust ground ours", "the ground would cover it");
  assert.equal(order(4, 7), "ours dust ground", "nearer than any shadow");
});

test("they're put in the layer before anything else of ours is", () => {
  const blob = new URL("../blob/", import.meta.url);
  const read = (name: string) => readFileSync(new URL(name, blob), "utf8");
  const inits = [...read("inits.h").matchAll(/^INIT\((\w+)\)/gm)].map((m) => m[1]!);
  const others = readdirSync(blob).filter(
    (name) => /\.c$/.test(name) && /^#define GROUND 6\b/m.test(read(name)),
  );
  assert.ok(others.includes("hitboxes.c") && others.includes("area-exits.c"));
  for (const name of others) {
    const init = name.slice(0, -2).replaceAll("-", "_");
    assert.ok(inits.indexOf("monster_shadows") < inits.indexOf(init), name);
  }
});

test("a hunter up the last of a ledge has their shadow on the floor under them", () => {
  const q = quest({ y: 1000, camera: 3000 });
  levels(q, { from: 0, to: 20000, height: 1090 });
  near(landed(hunter(q)().matrix, 3000), 0);
});

test("nor is their shadow tipped as the ledge's top is", () => {
  const q = quest({ y: 1000, camera: 3000, light: [0, 1, 0] });
  // Its top slopes, and is 90 over them; there's level floor at their feet.
  levels(q, { from: 0, to: 20000, height: 1000 }, { from: 0, to: 20000, height: 1090 });
  for (const at of [TRIANGLES + 0x80 + 0x80, TRIANGLES + 0x80 + 0xc0])
    [0.3, 1, 0, -1090 - 0.3 * 500].forEach((v, k) => q.cpu.setU32(at + 0x28 + k * 4, bits(v)));
  near(hunter(q)().matrix![1]!, 0, 0.001);
});

test("when there's room for one, the nearer has their own shadow", () => {
  const q = quest();
  const { cpu } = q;
  const feet = shadow(q, 0x09a14500, HUNTER, 1);
  hunter(q);
  const at = (monster: number, own: number, used = 0) =>
    q.draw({
      used,
      then: () => {
        cpu.fill(BUCKETS, 8 * 4, 0);
        cpu.setU32(NODE + 8, 0);
        cpu.setU32(BUCKETS + monster * 4, NODE);
        feet(own);
      },
    });
  // The list has room as the first begins, and none by its end.
  const used = 0x2c000 - q.draw().commands.length * 2;
  for (const [monster, own, back] of [
    [1, 6, 12],
    [6, 1, 40],
  ] as const) {
    assert.equal(meshes(at(monster, own).commands), 2);
    const { commands, discs } = at(monster, own, used);
    assert.deepEqual([meshes(commands), discs], [1, 1]);
    near(nearer(commands), 4500 / (4500 - back), 0.0005);
  }
});

test("a hunter who isn't drawn leaves no shadow", () => {
  const q = quest();
  const draws = hunter(q);
  q.cpu.setU32(HUNTER + 4, 1 | 4);
  assert.deepEqual(draws(), { commands: [], discs: 0, matrix: null });
  q.cpu.setU8(SAVED, 1); // with it off too
  assert.deepEqual(draws(), { commands: [], discs: 0, matrix: null });
  q.cpu.setU8(SAVED, 2);
  q.cpu.setU32(HUNTER + 4, 1);
  assert.equal(meshes(draws().commands), 1);
});

test("a hunter hidden in photo mode leaves no shadow", () => {
  const HIDES = 0x09a13500;
  const q = quest({ pact: { rf_photo_hides_hunter: HIDES } });
  let hides = 0;
  q.cpu.native.set(HIDES, () => hides);
  const draws = hunter(q);
  assert.equal(meshes(draws(true).commands), 2);
  hides = 1;
  const { commands, discs } = draws(true);
  assert.deepEqual([meshes(commands), discs], [1, 0], "the monster's alone");
  // With it off too: the game's own.
  q.cpu.setU8(SAVED, 1);
  assert.deepEqual(draws(true), { commands: [], discs: 1, matrix: null });
  hides = 0;
  assert.equal(draws(true).discs, 2);
});

test("each part has a 60 FPS tag of its own, a pass's apart", () => {
  const q = quest();
  const [body, blade] = [0x00812340, 0x00812350];
  q.cpu.setU8(SAVED, 3);
  const matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1, 500, -700, -4500].map((v) => ge(0x3b, v));
  q.more(body, 0x3a000000, ...matrix, 0x0a200000, blade, 0x3a000000, ...matrix, 0x0a200000);
  q.draw();
  const { commands } = q.draw();
  const tags = commands.filter((w, k) => commands[k + 1] === 0x3a000000 && w >>> 24 === 0);
  assert.deepEqual(
    tags,
    [1, 2, 3].flatMap((by) => [body + by, blade + by]),
  );
});

test("another game_sub is told apart", () => {
  assert.equal(typeof findShadowDraw(Buffer.alloc(0x400), 0x09c00000), "string");
});

for (const region of ["EU", "US", "JP", "FUC"] as Region[]) {
  const disc = realDisc(region);
  test(`${region}: shadows go in`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const settings = applyWhetstoneSettings(defaultWhetstoneSettings(), {
      "hud.monsterShadows": "on",
    });
    const { reports } = applyMods(game, new Edits(game), settings, {});
    const mine = reports.filter((r) => r.title === "Shadows");
    const species = SHADOW_MESHES.flatMap((m) => m.species).length;
    assert.equal(mine.length, 1);
    assert.match(
      mine[0]!.summary ?? "",
      new RegExp(
        `^Shadows: on \\(change it in game\\), ${species} of ${species} monsters' from meshes`,
      ),
    );
  });
}
