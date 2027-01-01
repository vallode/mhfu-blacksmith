import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { Edits } from "../src/edits.js";
import { loadGame } from "../src/game/load.js";
import { applyMods } from "../src/mods.js";
import { findHitSite } from "../src/patches/game-hooks.js";
import { primerObjects } from "../src/patches/primer.js";
import { woundObjects } from "../src/patches/wounds.js";
import { applyWhetstoneSettings, defaultWhetstoneSettings } from "../src/settings.js";
import { HUD, HUNTER, SAVE, bootBlob } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

const GAME_TASK = 0x09a5f200;
const RENDERER = 0x09998d30;
const SCENE = 0x09a10000;
const BUCKETS = 0x09a11000;
const MENU = 0x09a12000;
const HIT = 0x09a12100;
const MANAGER = 0x09c10f20;
const MONSTER = 0x090bdfd0;
const OTHER = 0x090c5940;
/** Whether this console runs the monster. */
const CONTROLLED = 0x6db;
const OTHER_HUNTER = 0x090b9000;
const COMRADE = 0x090ba000; // a Felyne Comrade's unit: its type 12
const TABLE = 0x09a13000; // the monster's object table
const MONSTER_DRAW = 0x09a13100; // its draw (native)
const JOINTS = 0x09400000;
const CHUNKS = 0x09bb89b0;
const HITBOXES = 0x09d327e0;
const LIST = 0x09100000;
const MESH = 0x04100000; // its called list, in VRAM
const OTHER_MESH = 0x04100200; // another, drawn with another texture
const HIDE = 0x09200000; // the texture the quad is drawn with
const OTHER_HIDE = 0x09210000;
const EM = 6;
const EXTERNS = {
  rf_wounds_blue: 2,
  rf_wounds_list: 0x089cc000,
  rf_wounds_camera: 0x089cbbe4,
  rf_wounds_draw: 0x0884bb58,
  rf_game_task: GAME_TASK,
  rf_monsters: 0x09c121b0,
  rf_em_chunks: CHUNKS,
};

/**
 * Part 0 sits about (0, 0, 0), part 1 about (1000, 0, 0): a hitbox each, on joints 1 and 2,
 * a capsule ±50 along x of radius 40. The monster's mesh is one quad over part 1, facing the
 * camera (+z) at z 40, x 900 to 1100 and y -100 to 100, its UVs 0 to 1 across it.
 */
const PARTS = [
  { part: 0, joint: 1, at: 0 },
  { part: 1, joint: 2, at: 1000 },
];
const ZONES = 0x09d33000;
const ROWS = 0x09d33100;
const THRESHOLD = 300;
const DEFENSE = 0.75;

const bits = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(v);
  return b.readUInt32LE();
};
/** A GE command's float: its 24 bits are a float's top ones. */
const geFloat = (w: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(((w & 0xffffff) << 8) >>> 0);
  return b.readFloatLE();
};
const ge = (command: number, v: number) => ((command << 24) | (bits(v) >>> 8)) >>> 0;

/** The camera at +z 5000 looking down -z: the view, and the GE's world matrix for the monster, is a move. */
const VIEW = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -5000, 1];
const WORLD = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, -5000];
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

/** The quad's vertex type: 8-bit weights (one), 16-bit UVs, 8-bit normals, float positions, 8-bit indices. */
const VTYPE = 0x2 | (1 << 5) | (3 << 7) | (1 << 9) | (1 << 11);
const QUAD = [
  [900, -100],
  [1100, -100],
  [900, 100],
  [1100, 100],
];

function writeMesh(cpu: ReturnType<typeof bootBlob>["cpu"], at: number) {
  // ORIGIN, BASE 0, IADDR origin + 0xc0, VADDR origin + 0x40, VTYPE, a strip of 4, RET.
  [
    0x14000000,
    0x10000000,
    0x020000c0,
    0x01000040,
    0x12000000 | VTYPE,
    0x04040004,
    0x0b000000,
  ].forEach((w, k) => cpu.setU32(at + k * 4, w >>> 0));
  QUAD.forEach(([x, y], k) => {
    const v = at + 0x40 + k * 24;
    cpu.setU8(v, 128); // weight 1
    cpu.setU16(v + 2, Math.round(((x! - 900) / 200) * 32768));
    cpu.setU16(v + 4, Math.round(((y! + 100) / 200) * 32768));
    cpu.setU8(v + 6, 0);
    cpu.setU8(v + 7, 0);
    cpu.setU8(v + 8, 127); // facing +z
    [x!, y!, 40].forEach((f, j) => cpu.setU32(v + 12 + j * 4, bits(f)));
  });
  [0, 1, 2, 3].forEach((i) => cpu.setU8(at + 0xc0 + i, i));
}

const [DIRE_FRAME, DIRE_SCARRED, DIRE_DRAWN] = [0x09a13200, 0x09a13210, 0x09a13220]; // dire.c's

function quest({ mesh = true, pad = 0, em = EM, blue = true, primer = false, dire = false } = {}) {
  const externs = {
    ...EXTERNS,
    rf_wounds_blue: blue ? 2 : 1,
    ...(dire && {
      rf_dire_frame: DIRE_FRAME,
      rf_dire_scarred: DIRE_SCARRED,
      rf_dire_drawn: DIRE_DRAWN,
    }),
    ...(primer && { rf_primer_scroll: 0, rf_primer_scroll_site: 1, rf_primer_start_site: 2 }),
  };
  const g = bootBlob({ objects: [...woundObjects(), ...(primer ? primerObjects() : [])], externs });
  const { cpu } = g;
  cpu.native.set(EXTERNS.rf_wounds_draw, () => 0);
  cpu.native.set(DIRE_FRAME, () => 0);
  cpu.native.set(DIRE_SCARRED, () => 1);
  // A scar's patch: the mesh once more, marked.
  cpu.native.set(DIRE_DRAWN, (c) => {
    const to = c.reg[6]! >>> 0;
    [0x00d12e01, 0x0a000000 | (MESH & 0xffffff), 0x00d12e02].forEach((w, k) =>
      c.setU32(to + k * 4, w),
    );
    return to + 12;
  });
  // game_task.ovl is loaded: its name at its load address + 0x20.
  cpu.write(GAME_TASK + 0x20, Buffer.from("game_task.ovl\0"));
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU32(EXTERNS.rf_monsters, MANAGER);
  cpu.setU32(EXTERNS.rf_wounds_camera, RENDERER);
  VIEW.forEach((v, k) => cpu.setU32(RENDERER + 0xb80 + k * 4, bits(v)));
  cpu.setU32(SCENE + 0x1bc + 5 * 4, BUCKETS);
  // The species' hitboxes: one a part, its capsule ±50 along x, radius 40; then the body's collision.
  cpu.setU32(CHUNKS + em * 0x1d0 + 0x50, HITBOXES);
  const boxes = [
    ...PARTS.map((p) => ({ ...p, flags: 0 })),
    { part: 0, joint: 3, at: 0, flags: 0x300 },
  ];
  boxes.forEach((p, k) => {
    const at = HITBOXES + k * 0x28;
    cpu.setU16(at, p.joint);
    cpu.setU16(at + 6, p.part);
    cpu.setU32(at + 8, p.flags);
    cpu.setU32(at + 0xc, bits(40));
    [-50, 0, 0, 50, 0, 0].forEach((v, j) => cpu.setU32(at + 0x10 + j * 4, bits(v)));
  });
  cpu.setU16(HITBOXES + boxes.length * 0x28, 0xffff);
  // Each joint's matrix places it at its part.
  for (const p of PARTS) {
    const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, p.at, 0, 0, 1];
    m.forEach((v, k) => cpu.setU32(JOINTS + p.joint * 0x250 + 0xd0 + k * 4, bits(v)));
  }
  // The hunter stands in front of part 1, toward the camera.
  [1000, -90, 5000].forEach((v, k) => cpu.setU32(HUNTER + 0x40 + k * 4, bits(v)));
  writeMesh(cpu, MESH);
  writeMesh(cpu, OTHER_MESH);

  // The monster's own draw: its commands, as the game's would be, at the GE list's end.
  const drawWords = (): number[] => [
    0x3a000000,
    ...WORLD.map((v) => ge(0x3b, v)),
    0xa0000000 | (HIDE & 0xffffff),
    (0xa8000000 | ((HIDE >>> 24) << 16) | 64) >>> 0,
    0x2a000000,
    ...IDENTITY.map((v) => ge(0x2b, v)),
    0x10040000,
    0x13000000,
    ...Array<number>(pad).fill(0),
    ...(mesh
      ? [
          0x0a000000 | (MESH & 0xffffff),
          0xa0000000 | (OTHER_HIDE & 0xffffff),
          0x0a000000 | (OTHER_MESH & 0xffffff),
        ]
      : []),
  ];
  cpu.native.set(MONSTER_DRAW, (c) => {
    let at = c.u32(EXTERNS.rf_wounds_list);
    for (const w of drawWords()) {
      c.setU32(at, w >>> 0);
      at += 4;
    }
    c.setU32(EXTERNS.rf_wounds_list, at);
    return 0;
  });
  cpu.setU32(TABLE + 0xc, MONSTER_DRAW);
  g.init();

  const monster = (m = MONSTER, mode = 8) => {
    cpu.setU32(m, TABLE);
    cpu.setU32(MANAGER + 0x1220, m);
    cpu.setU16(m + 0x4c2, mode);
    cpu.setU8(m + CONTROLLED, 1);
    cpu.setU16(m + 0x2e4, 1000);
    cpu.setU32(m + 0x1e8, em);
    cpu.setU32(m + 0x190, JOINTS);
    cpu.setU32(m + 0x220, bits(1));
    cpu.setU32(m + 0x384, bits(DEFENSE));
    for (let p = 0; p < 9; p++) {
      cpu.setU16(m + 0x580 + p * 8, THRESHOLD);
      cpu.setU8(m + 0x582 + p * 8, 0);
    }
  };
  monster();

  /** A quest frame, after the game has flinched `parts` (each once). */
  const frame = (...parts: number[]) => {
    for (const p of parts) cpu.setU8(MONSTER + 0x582 + p * 8, cpu.u8(MONSTER + 0x582 + p * 8) + 1);
    cpu.call(g.symbol("rf_hook0"), [HUD]);
  };
  /** `n` quest frames with no flinch. */
  const wait = (n: number) => {
    for (let k = 0; k < n; k++) frame();
  };
  /** `n` flinches of `part`, a frame each. */
  const flinch = (part: number, n: number) => {
    for (let k = 0; k < n; k++) frame(part);
  };
  /** A hit on `part` by `hunter`, of `damage` before defense. */
  const hit = (part: number, hunter = HUNTER, m = MONSTER, damage = 0) => {
    const box = HIT + 0x40;
    cpu.setU16(box + 6, part);
    [m, 0, hunter, box, 0, damage, 0].forEach((v, k) => cpu.setU32(HIT + k * 4, v));
    cpu.call(g.symbol("rf_hook7"), [HIT]);
  };
  /**
   * The scene's draw, as the game makes it: hook 8, then the monster's own draw through its
   * table, then our object last: the commands our object adds, none without one.
   */
  const draw = () => {
    cpu.fill(BUCKETS, 32 * 4, 0);
    cpu.setU32(MENU, SCENE);
    cpu.setU32(MENU + 28, EXTERNS.rf_wounds_draw);
    cpu.setU32(EXTERNS.rf_wounds_list, LIST);
    cpu.call(g.symbol("rf_hook8"), [MENU]);
    const table = cpu.u32(MONSTER);
    if (table !== TABLE) cpu.call(cpu.u32(table + 0xc), [MONSTER]);
    const node = cpu.u32(BUCKETS + 31 * 4);
    if (!node) return [];
    const ours = cpu.u32(EXTERNS.rf_wounds_list);
    cpu.call(cpu.u32(cpu.u32(node) + 0xc), [node]);
    const out: number[] = [];
    for (let at = ours; at < cpu.u32(EXTERNS.rf_wounds_list); at += 4) out.push(cpu.u32(at));
    return out;
  };
  const float = (at: number) => {
    const f = Buffer.alloc(4);
    f.writeUInt32LE(cpu.u32(at));
    return f.readFloatLE();
  };
  /** What a frame draws of the wound: null if nothing. */
  const drawn = () => {
    const c = draw();
    const set = c.indexOf(0xdd020000);
    if (set < 0) return null;
    // The box's far faces, marked first: where the wound is (its middle, to the nearest 1000).
    const address = (((c[set + 1]! & 0x0f0000) << 8) | (c[set + 2]! & 0xffffff)) >>> 0;
    const count = c[set + 3]! & 0xffff;
    let x = 0;
    for (let v = 0; v < count; v++) x += float(((address | 0x40000000) >>> 0) + v * 16 + 4);
    const at = Math.round(x / count / 1000) * 1000 || 0;
    // And how far in toward the far side it starts, from the part's middle.
    const deep = Math.min(
      ...Array.from({ length: count }, (_, v) =>
        float(((address | 0x40000000) >>> 0) + v * 16 + 12),
      ),
    );
    const format = c.indexOf(0xc3000004);
    const texture = ((c[format + 2]! & 0xffffff) | (((c[format + 3]! >>> 16) & 0xff) << 24)) >>> 0;
    const gen = c.indexOf(0x40000000);
    const texgen = c.slice(gen + 1, gen + 13).map(geFloat);
    const baked = c.includes(0xc0000101);
    const calls = c.filter((w) => w >>> 24 === 0x0a);
    const load = c.findIndex((w) => w >>> 24 === 0xb0);
    const clut = ((c[load]! & 0xffffff) | ((c[load + 1]! & 0x0f0000) << 8)) >>> 0;
    return { commands: c, at, x: x / count, deep, texture, texgen, baked, calls, clut };
  };
  const woundAt = () => drawn()?.at ?? null;
  /** The species' hitzone table: the monster's is `table`; each hitbox's row its part's, cut as given. */
  const hitzones = (cutByPart: number[], table = 0) => {
    cpu.setU32(CHUNKS + em * 0x1d0 + 0x10c, ZONES);
    cpu.setU32(ZONES, ROWS);
    cpu.setU8(MONSTER + 0x481, table & 0xff);
    cutByPart.forEach((cut, part) => cpu.setU8(ROWS + part * 10 + 1, cut));
    boxes.forEach((p, k) => cpu.setU16(HITBOXES + k * 0x28 + 4, p.part));
  };
  // The monster's first frame: its counts as they are.
  frame();
  const damage = (part: number) => (cpu.u16(MONSTER + 0x3b8 + part * 2) << 16) >> 16;
  const counter = (part: number) => (cpu.u16(MONSTER + 0x580 + part * 8) << 16) >> 16;
  /** The scene's draw hook 8 sees, for the game's `game`. */
  const scene = (game: number) => {
    cpu.fill(BUCKETS, 32 * 4, 0);
    cpu.setU32(MENU, SCENE);
    cpu.setU32(MENU + 28, game);
    cpu.call(g.symbol("rf_hook8"), [MENU]);
    return cpu.u32(BUCKETS + 31 * 4);
  };
  const rawHit = (words: number[]) => {
    words.forEach((v, k) => cpu.setU32(HIT + k * 4, v));
    cpu.call(g.symbol("rf_hook7"), [HIT]);
  };
  return {
    cpu,
    commands: () => drawWords().map((w) => w >>> 0),
    symbol: g.symbol,
    frame,
    wait,
    flinch,
    hit,
    rawHit,
    draw,
    drawn,
    scene,
    woundAt,
    hitzones,
    damage,
    counter,
    monster,
  };
}

/** Where the blood's drops are drawn: their vertices' words. */
const blood = (q: ReturnType<typeof quest>) => {
  const c = q.drawn()!.commands;
  const words: number[] = [];
  let base = 0;
  c.forEach((w, k) => {
    if (w >>> 24 === 0x10) base = (w & 0x0f0000) << 8;
    if (w >>> 24 === 0x04 && (w & 0xffff) === 24) {
      const at = (base | (c[k - 1]! & 0xffffff) | 0x40000000) >>> 0;
      for (let j = 0; j < 24 * 4; j++) words.push(q.cpu.u32(at + j * 4));
    }
  });
  return words;
};

test("a part's third flinch opens a wound there", () => {
  const q = quest();
  assert.deepEqual(q.draw(), [], "nothing before any flinch");
  q.flinch(1, 2);
  assert.equal(q.woundAt(), null, "two flinches aren't enough");
  q.flinch(1, 1);
  assert.equal(q.woundAt(), 1000, "on part 1");
});

test("flinches of two parts don't add up, and the body's collision isn't a part", () => {
  const q = quest();
  q.frame(0, 1);
  q.frame(0, 1);
  assert.equal(q.woundAt(), null);
  q.frame(0);
  assert.equal(q.woundAt(), 0, "part 0's place leaves out the body's collision hitbox");
});

test("a part whose every hitbox has the collision's flags, as Blangonga's, still shows its wound", () => {
  const q = quest();
  q.cpu.setU32(HITBOXES + 0x28 + 8, 0x101);
  q.flinch(1, 3);
  assert.equal(q.woundAt(), 1000);
});

test("a monster has one wound at a time", () => {
  const q = quest();
  q.flinch(1, 3);
  q.flinch(0, 3);
  assert.equal(q.woundAt(), 1000, "part 0 waits");
});

test("the wounded part's next flinch bursts it for its threshold, with no flinch closer", () => {
  const q = quest();
  q.flinch(1, 3);
  q.hit(1);
  q.frame(1);
  // 300 after defense: 300 / 0.75 before it.
  assert.equal(q.damage(1), 400);
  assert.equal(q.counter(1), THRESHOLD * 2, "paid back on the counter");
  assert.equal(q.damage(0), 0);
  // The flash, then nothing.
  assert.equal(q.woundAt(), 1000);
  q.wait(20);
  assert.equal(q.woundAt(), null);
  // The part starts over: three flinches more.
  q.flinch(1, 2);
  assert.equal(q.woundAt(), null);
  q.flinch(1, 1);
  assert.equal(q.woundAt(), 1000);
});

test("the payback stops at the game's cap of 4000", () => {
  const q = quest();
  q.flinch(1, 3);
  q.hit(1);
  q.cpu.setU16(MONSTER + 0x580 + 8, 3000);
  q.frame(1);
  assert.equal(q.counter(1), 4000);
  assert.equal(q.damage(1), 4000);
});

test("online, the console that runs the monster pays the burst for another hunter's hit", () => {
  const q = quest();
  q.flinch(1, 3);
  q.hit(1, OTHER_HUNTER);
  q.frame(1);
  assert.equal(q.damage(1), Math.round(THRESHOLD / DEFENSE));
  // Run by another console: its health is theirs to take, so the wound only closes.
  const away = quest();
  away.flinch(1, 3);
  away.hit(1);
  away.cpu.setU8(MONSTER + CONTROLLED, 0);
  away.frame(1);
  assert.equal(away.damage(1), 0);
  assert.equal(away.counter(1), THRESHOLD);
  away.wait(20);
  assert.equal(away.woundAt(), null);
});

test("a burst on a part no hunter has hit deals nothing: a Comrade's, a monster's or no one's hits", () => {
  for (const unit of [0, COMRADE, OTHER]) {
    for (const [before, dealt] of [
      [true, Math.round(THRESHOLD / DEFENSE)],
      [false, 0],
    ] as const) {
      const q = quest();
      q.cpu.setU8(COMRADE + 0x1e8, 12);
      q.cpu.setU8(OTHER + 0x1e9, 1); // a monster's kind
      q.flinch(1, 3);
      if (before) q.hit(1);
      q.hit(1, unit);
      q.frame(1);
      assert.equal(q.damage(1), dealt, `${unit.toString(16)}, a hunter's before: ${before}`);
    }
  }
});

test("a hit with no hitbox, on a part past 7, or on another monster changes nothing", () => {
  const q = quest();
  q.flinch(1, 3);
  q.hit(1);
  q.rawHit([MONSTER, 0, OTHER_HUNTER, 0, 0, 0, 0]); // no hitbox
  q.hit(8, OTHER_HUNTER); // part 8
  q.hit(1, OTHER_HUNTER, OTHER); // a monster in no slot
  q.frame(1);
  assert.equal(q.damage(1), 400);
});

test("on a hit another console takes, the open wound's extra is worked out and nothing written", () => {
  const q = quest();
  q.flinch(1, 3);
  const added = (part: number, hunter = HUNTER) => {
    q.cpu.setU16(HIT + 0x46, part);
    [MONSTER, 0, hunter, HIT + 0x40, 0, 100, 0].forEach((v, k) => q.cpu.setU32(HIT + k * 4, v));
    return q.cpu.call(q.symbol("rf_wound_added"), [HIT]);
  };
  const before = q.damage(1);
  assert.equal(added(1), 15);
  assert.equal(added(2), 0, "another part");
  assert.equal(added(1, 0), 0, "no hunter's");
  assert.equal(q.damage(1), before);
});

test("hunters' hits on the open wound do 15% more, with no flinch closer", () => {
  const q = quest();
  q.hit(1, HUNTER, MONSTER, 100);
  assert.equal(q.damage(1), 0, "no wound yet: nothing more");
  q.flinch(1, 3);
  q.hit(0, HUNTER, MONSTER, 100);
  assert.equal(q.damage(0), 0, "another part: nothing more");
  q.hit(1, HUNTER, MONSTER, 0);
  assert.equal(q.damage(1), 0, "a hit of no damage: nothing");
  q.hit(1, HUNTER, MONSTER, 100);
  // 15 more before defense: 11 after it (11.25), paid back on the counter.
  assert.equal(q.damage(1), 15);
  assert.equal(q.counter(1), THRESHOLD + 11);
  q.hit(1, OTHER_HUNTER, MONSTER, 100);
  assert.equal(q.damage(1), 30, "another hunter's too: only this console's hits reach its health");
});

test("a wound heals after a minute, fading, longer on a part slow to flinch", () => {
  /** Frames a wound on part 1 lasts, its threshold `threshold`. */
  const lasts = (threshold: number) => {
    const q = quest();
    q.cpu.setU16(MONSTER + 0x580 + 8, threshold);
    q.flinch(1, 3);
    let frames = 0;
    while (q.woundAt() !== null && frames < 20000) {
      q.frame();
      frames++;
    }
    q.hit(1);
    q.frame(1);
    assert.equal(q.damage(1), 0, "and the next flinch is no burst");
    return frames;
  };
  assert.equal(lasts(150), 1799, "a minute");
  assert.equal(lasts(200), 1799, "a minute up to 200");
  assert.equal(lasts(300), 1799 + 900, "30 s more for each 100 over");
});

test("a wound doesn't heal or drip while the game is paused or photo mode has it stopped", () => {
  const PAUSE = SAVE + 0x6af1a;
  for (const paused of [1, 2]) {
    const q = quest();
    q.flinch(1, 3);
    q.wait(1700);
    const drops = blood(q);
    assert.ok(drops.length > 0, "it drips");
    q.cpu.setU8(PAUSE, paused);
    q.wait(2000);
    assert.equal(q.woundAt(), 1000, `still open, paused with ${paused}`);
    blood(q);
    assert.deepEqual(blood(q), drops, "its blood still");
    q.cpu.setU8(PAUSE, 0);
    q.wait(990); // 1800 + 900 for a threshold of 300: 10 frames from healing
    assert.notEqual(q.woundAt(), null, "time runs again from where it stopped");
    q.wait(10);
    assert.equal(q.woundAt(), null, "and it heals");
  }
});

test("a carapaceon's wound bleeds blue and every other monster's red, or red for all with the option off", () => {
  const RED = 0x080664;
  const BLUE = 0x783200;
  const colour = (options: Parameters<typeof quest>[0]) => {
    const q = quest(options);
    q.flinch(1, 3);
    q.wait(30);
    const words = blood(q);
    assert.ok(words.length > 0, "it drips");
    // Each vertex's first word is its colour, the alpha in the top byte.
    return [...new Set(words.filter((_, k) => k % 4 === 0).map((w) => w & 0xffffff))];
  };
  for (const em of [48, 86, 67, 87, 66, 73, 55]) assert.deepEqual(colour({ em }), [BLUE], `${em}`);
  for (const em of [EM, 19, 34, 75]) assert.deepEqual(colour({ em }), [RED], `${em}`);
  assert.deepEqual(colour({ em: 48, blue: false }), [RED], "the option off");
});

test("a part of hide is scored, one of shell (its softest cut under 35) cracks", () => {
  const texture = (q: ReturnType<typeof quest>) => {
    q.flinch(1, 3);
    return q.drawn()!.texture;
  };
  const rakes = texture(quest());
  let q = quest();
  q.hitzones([25, 25]);
  const crack = texture(q);
  assert.notEqual(crack, rakes, "a crack");
  q = quest();
  q.hitzones([25, 35]);
  assert.equal(texture(q), rakes, "35 is hide");
  q = quest();
  q.hitzones([25, 25], -1);
  assert.equal(texture(q), rakes, "a monster on no table");
});

test("a part's softest hitbox decides, and a hitbox the code places isn't one of its", () => {
  /** A wound on part 1, with a second hitbox of it, on `joint` and a row of cut 50. */
  const opened = (joint: number) => {
    const q = quest();
    q.hitzones([25, 25]);
    const at = HITBOXES + 3 * 0x28;
    q.cpu.setU16(at, joint);
    q.cpu.setU16(at + 4, 2);
    q.cpu.setU16(at + 6, 1);
    q.cpu.setU16(at + 0x28, 0xffff);
    q.cpu.setU8(ROWS + 2 * 10 + 1, 50);
    q.flinch(1, 3);
    return q.drawn()!.texture;
  };
  assert.notEqual(
    opened(2),
    opened(0x7d),
    "hide where 50 is the softest; shell where it's placed by code",
  );
});

test("the wound is baked into the hide's own UVs, where the hit came from", () => {
  const q = quest();
  q.hit(1); // from in front of part 1, toward the camera
  q.flinch(1, 3);
  q.draw(); // finds it; the next looks for the texture repeating
  const d = q.drawn()!;
  assert.ok(d.baked, "the wound texture's coordinates come from the mesh's UVs");
  // s = m0 u + m3 v + m9, t = m1 u + m4 v + m10: the wound's middle (0.5, 0.5) is where the
  // ray met the quad, its middle, at UV (0.5, 0.5).
  const [a, b, , c, e, , , , , ks, kt] = d.texgen as number[];
  const det = a! * e! - c! * b!;
  const u = ((0.5 - ks!) * e! - c! * (0.5 - kt!)) / det;
  const v = (a! * (0.5 - kt!) - b! * (0.5 - ks!)) / det;
  assert.ok(Math.abs(u - 0.5) < 0.01 && Math.abs(v - 0.5) < 0.01, `uv ${u}, ${v}`);
  // The wound texture is 260 wide; the quad 200 over its UVs: 200 / 260 a UV, whichever way it's turned.
  assert.ok(Math.abs(Math.hypot(a!, b!) - 200 / 260) < 0.01, `scale ${Math.hypot(a!, b!)}`);
  // Drawn again: only what's drawn with the hide's texture.
  assert.deepEqual(d.calls, [0x0a000000 | (MESH & 0xffffff)]);
  assert.ok(d.commands.includes(0xde000002), "on the hide the monster left: depth equal");
  assert.ok(d.commands.includes(0xdf00000a), "which it multiplies");
  assert.equal(d.commands.at(-1), 0xe7000000, "depth writes back on, last");
  assert.equal(q.cpu.u32(MONSTER), TABLE, "the monster has its own table back");
  // Baked once: the same however the camera turns.
  VIEW.forEach((v, k) => q.cpu.setU32(RENDERER + 0xb80 + k * 4, bits(k === 12 ? 300 : v)));
  assert.deepEqual(q.drawn()!.texgen, d.texgen);
});

test("with no hide facing the hit, it projects from positions instead", () => {
  const q = quest({ mesh: false });
  q.hit(1);
  q.flinch(1, 3);
  const d = q.drawn()!;
  assert.ok(!d.baked);
  assert.ok(d.commands.includes(0xc0000001), "projected from the model's positions");
});

test("monsters with one counter for the whole body, or none, aren't wounded", () => {
  for (const mode of [1, 0]) {
    const q = quest();
    q.monster(MONSTER, mode);
    q.flinch(0, 3);
    assert.equal(q.woundAt(), null);
  }
  const q = quest();
  q.monster(MONSTER, 9);
  q.flinch(0, 3);
  assert.equal(q.woundAt(), 0, "mode 9 has a counter a part too");
});

test("a slain monster keeps its wound, healing no more, and its flinches no longer count", () => {
  const q = quest();
  q.flinch(1, 3);
  q.hit(1);
  q.cpu.setU16(MONSTER + 0x2e4, 0);
  q.frame();
  assert.equal(q.woundAt(), 1000);
  q.wait(5000);
  assert.equal(q.woundAt(), 1000, "past when it would have healed");
  q.flinch(1, 1);
  assert.equal(q.damage(1), 0, "no burst on a carcass");
  assert.equal(q.woundAt(), 1000);
  q.cpu.setU8(MONSTER + 0x582 + 8, 0);
  q.frame();
  assert.equal(q.woundAt(), 1000, "its flinch counts falling don't make it another monster");
});

test("a wound fading as the monster dies comes back to its fullest", () => {
  const q = quest();
  q.flinch(1, 3);
  q.wait(2690); // 10 frames from healing: 1800 + 900 for a threshold of 300
  /** Its palette's darkest shade's red: 255 is no mark, lower is deeper. */
  const red = () => {
    const d = q.drawn();
    assert.ok(d, "drawn");
    return q.cpu.u32((d.clut | 0x40000000) + 2 * 4) & 0xff;
  };
  const fading = red();
  assert.ok(fading > 200, `nearly healed: ${fading}`);
  q.cpu.setU16(MONSTER + 0x2e4, 0);
  q.wait(100);
  const kept = red();
  assert.equal(kept, 80, "at its fullest: 0x3c, 90% of the way from white");
});

test("a slain monster with no wound has none, and no flinch opens one", () => {
  const q = quest();
  q.flinch(1, 2);
  q.cpu.setU16(MONSTER + 0x2e4, 0);
  q.flinch(1, 3);
  assert.equal(q.woundAt(), null);
});

test("a burst that kills leaves the wound on the carcass", () => {
  const q = quest();
  q.flinch(1, 3);
  q.hit(1);
  q.frame(1); // the burst
  assert.equal(q.damage(1), 400);
  q.cpu.setU16(MONSTER + 0x2e4, 0); // its damage killed it
  q.frame();
  q.wait(40);
  assert.equal(q.woundAt(), 1000, "after the burst's bleed too");
});

test("a burst that doesn't kill closes the wound, though the monster dies later", () => {
  const q = quest();
  q.flinch(1, 3);
  q.frame(1);
  q.wait(20);
  q.cpu.setU16(MONSTER + 0x2e4, 0);
  q.frame();
  assert.equal(q.woundAt(), null);
});

test("a killing hit that flinches the wounded part bleeds it, and the wound stays", () => {
  const q = quest();
  q.flinch(1, 3);
  q.hit(1);
  q.cpu.setU16(MONSTER + 0x2e4, 0);
  q.frame(1); // dies and flinches the same frame
  assert.equal(q.damage(1), 0, "no burst damage on the dead");
  assert.equal(q.woundAt(), 1000);
  q.wait(40);
  assert.equal(q.woundAt(), 1000);
});

test("a slain monster's slot taken by one with health starts afresh", () => {
  const q = quest();
  q.flinch(1, 3);
  q.cpu.setU16(MONSTER + 0x2e4, 0);
  q.frame();
  q.cpu.setU16(MONSTER + 0x2e4, 1000);
  q.frame();
  assert.equal(q.woundAt(), null);
});

test("another monster in the slot starts afresh, its flinch counts taken as they are", () => {
  const q = quest();
  q.flinch(1, 3);
  q.monster(OTHER);
  q.cpu.setU8(OTHER + 0x582 + 8, 5);
  q.frame();
  assert.equal(q.woundAt(), null);
  q.monster(MONSTER);
  q.frame();
  assert.equal(q.woundAt(), null, "back again is afresh too");
});

test("a new monster at the same address (its flinch counts fell) starts afresh", () => {
  const q = quest();
  q.flinch(1, 3);
  assert.notEqual(q.woundAt(), null);
  q.cpu.setU8(MONSTER + 0x582 + 8, 0);
  q.frame();
  assert.equal(q.woundAt(), null);
  q.flinch(1, 2);
  assert.equal(q.woundAt(), null, "its flinches counted from there");
  q.flinch(1, 1);
  assert.notEqual(q.woundAt(), null);
});

test("leaving a quest forgets every wound, so the next quest's monster starts afresh", () => {
  const q = quest();
  q.flinch(1, 2);
  q.cpu.write(GAME_TASK + 0x20, Buffer.from("lobby_task.ovl\0"));
  q.frame();
  q.cpu.write(GAME_TASK + 0x20, Buffer.from("game_task.ovl\0"));
  q.frame();
  q.flinch(1, 1);
  assert.equal(q.woundAt(), null, "two flinches before don't count");
  q.flinch(1, 2);
  assert.notEqual(q.woundAt(), null);
});

test("no wound opens while a burst still bleeds; the next flinch after opens it", () => {
  const q = quest();
  q.flinch(1, 3);
  q.frame(1); // the burst
  q.flinch(0, 3);
  q.wait(20);
  assert.equal(q.woundAt(), null);
  q.flinch(0, 1);
  assert.equal(q.woundAt(), 0);
});

test("a monster with more commands than a pass copies has no wound drawn", () => {
  const q = quest({ pad: 0x2000 });
  q.flinch(1, 3);
  assert.equal(q.woundAt(), null);
});

test("the pass sets its own offset and keeps the framebuffer alpha's other bits", () => {
  const q = quest();
  q.flinch(1, 3);
  const c = q.drawn()!.commands;
  const offsets = c.flatMap((w, k) => (w === 0x13000000 ? [k] : []));
  assert.equal(offsets[0], 0, "first");
  const clear = c.lastIndexOf(0xdd010000);
  assert.ok(
    offsets.some((k) => k > c.lastIndexOf(0x0a000000 | (MESH & 0xffffff)) && k < clear),
    "again after the copy",
  );
  const mask = c.indexOf(0xe900007f);
  assert.ok(mask >= 0 && mask < c.indexOf(0xdd020000));
  assert.ok(c.lastIndexOf(0xe9000000) > clear);
});

test("the pass leaves the scene's filter and wrap, not the HUD's written before it", () => {
  const q = quest();
  q.flinch(1, 3);
  // The HUD's layers are earlier in the list's memory, but drawn after the scene: nearest, clamped.
  q.cpu.setU32(LIST - 4, 0xc6000000);
  q.cpu.setU32(LIST - 8, 0xc7000101);
  const c = q.drawn()!.commands;
  const last = (op: number) => c.filter((w) => w >>> 24 === op).at(-1);
  assert.equal(last(0xc6), 0xc6000107);
  assert.equal(last(0xc7), 0xc7000000);
  // The decal's own are set before them.
  assert.ok(c.includes(0xc7000101));
});

test("a jump in a flinch count past the game's 15 isn't a flinch", () => {
  const q = quest();
  q.cpu.setU8(MONSTER + 0x582 + 8, 20);
  q.frame();
  assert.equal(q.woundAt(), null);
});

/** A quest whose hunter has a Bow, and its hits with a coating (6 Paint, 2 Poison) on part 1. */
function painter(pad = 0) {
  const q = quest({ primer: true, pad });
  const [attack, table, coatingOf] = [0x09a14000, 0x09a14100, 0x09b66000];
  const { cpu } = q;
  cpu.setU32(attack, table);
  cpu.setU32(table + 0x18, coatingOf);
  cpu.setU16(attack + 0x28, 2);
  cpu.setU8(HUNTER + 0x1e8, 10);
  cpu.setU8(MONSTER + 0x1e9, 1);
  cpu.setU16(MONSTER + 0x450, 150);
  let coating = 0;
  cpu.native.set(coatingOf, () => coating);
  cpu.setU8(CHUNKS + EM * 0x1d0 + 0x14f, 3); // a large monster
  const shoot = (c: number, m = MONSTER) => {
    coating = c;
    cpu.setU8(m + 0x1e9, 1);
    if (c === 6) cpu.setU8(m + 0x3d0, 1);
    q.rawHit([m, attack, HUNTER, HIT + 0x40, 0, 0, 0]);
  };
  cpu.setU16(HIT + 0x40 + 6, 1);
  /** The palettes the last splat was drawn with, by thickness: its glaze's, then its tint's. */
  const palettes = () => {
    const c = q.drawn()!.commands;
    return c.flatMap((w, k) => {
      if (w >>> 24 !== 0xb0) return [];
      const at = ((w & 0xffffff) | ((c[k + 1]! & 0x0f0000) << 8) | 0x40000000) >>> 0;
      return [Array.from({ length: 16 }, (_, j) => cpu.u32(at + j * 4))];
    });
  };
  return { ...q, shoot, palettes };
}
const BLEND_MODES = (c: number[]) => c.filter((w) => w >>> 24 === 0xdf).map((w) => w & 0xff);

test("a wound's box starts short of the far side of a slim part", () => {
  const q = quest();
  q.flinch(1, 3);
  q.draw();
  const wound = q.drawn()!;
  assert.ok(wound.baked);
  assert.equal(Math.round(wound.deep), -16, "0.4 of its radius of 40 past its middle");
});

test("a mark baked toward the end of a long part has its box there", () => {
  const q = quest();
  // Part 1's capsule from x 850 to 1850: the hide is only under the ray toward its near end.
  [-150, 0, 0, 850, 0, 0].forEach((v, j) => q.cpu.setU32(HITBOXES + 0x28 + 0x10 + j * 4, bits(v)));
  q.flinch(1, 3);
  assert.ok(!q.drawn()!.baked, "over its middle, no hide");
  for (let k = 0; k < 3; k++) q.draw();
  const wound = q.drawn()!;
  assert.ok(wound.baked);
  assert.ok(Math.abs(wound.x - 1000) < 60, `about x 1000: ${wound.x}`);
});

test("on hide whose texture repeats close by a mark, mirrored or not, it is projected; far off it isn't", () => {
  /** A mark with the second quad `off` along x from the first, in the same texture, `mirrored` or not. */
  const mark = (off: number, { mirrored = false, paint = false, long = false } = {}) => {
    const p = paint ? painter() : null;
    const q = p ?? quest();
    // Part 1's capsule from x 850 to 1850: the hide is only under the ray toward its near end.
    if (long)
      [-150, 0, 0, 850, 0, 0].forEach((v, j) =>
        q.cpu.setU32(HITBOXES + 0x28 + 0x10 + j * 4, bits(v)),
      );
    q.cpu.native.set(MONSTER_DRAW, (c) => {
      let at = c.u32(EXTERNS.rf_wounds_list);
      const words = q.commands();
      // The second quad's list, in the first's texture.
      for (const w of words.filter((w) => w !== (0xa0000000 | (OTHER_HIDE & 0xffffff)) >>> 0)) {
        c.setU32(at, w);
        at += 4;
      }
      c.setU32(EXTERNS.rf_wounds_list, at);
      return 0;
    });
    QUAD.forEach(([x], k) => {
      const v = OTHER_MESH + 0x40 + k * 24;
      const u = (x! - 900) / 200;
      q.cpu.setU32(v + 12, bits(x! + off));
      q.cpu.setU16(v + 2, Math.round((mirrored ? 1 - u : u) * 32768));
    });
    if (p) {
      p.shoot(6);
      q.frame();
    } else q.flinch(1, 3);
    for (let k = 0; k < 4; k++) q.draw();
    return q.drawn()!;
  };
  assert.ok(!mark(100).baked, "the same hide again, 100 along");
  assert.ok(!mark(100, { mirrored: true }).baked, "its mirrored half");
  assert.ok(mark(400).baked, "out of its reach");
  // A splat here is 100 wide: its box reaches 90 each way, and half a copy's 50 more.
  assert.ok(!mark(80, { paint: true }).baked, "in a splat's box");
  assert.ok(!mark(125, { paint: true }).baked, "partly in it");
  assert.ok(mark(160, { paint: true }).baked, "out of it");
  const long = mark(100, { long: true });
  assert.ok(!long.baked);
  assert.ok(Math.abs(long.x - 1000) < 60, `over the hide it was found on: ${long.x}`);
});

test("paint is a splat in the part's hide, a glaze then a tint of it, with no wound's rules or blood", () => {
  const q = painter();
  q.shoot(6);
  q.frame();
  for (let k = 0; k < 8; k++) q.draw();
  const splat = q.drawn()!;
  assert.equal(splat.at, 1000, "on part 1");
  assert.ok(splat.baked, "in the hide's own UVs");
  assert.deepEqual(
    BLEND_MODES(splat.commands).slice(0, 2),
    [0x32, 0x00],
    "by alpha, then twice the product",
  );
  assert.deepEqual(blood(q), []);
  const [glaze, tint] = q.palettes();
  assert.equal(glaze![0]! >>> 24, 0, "no glaze where there's no paint");
  assert.equal(tint![0], 0x808080, "and no tint: twice half is as it was");
  assert.ok(glaze![15]! >>> 24 < 0xa0, "the hide shows through the thickest");
  assert.ok((tint![15]! & 0xff) > 0x80 && ((tint![15]! >>> 8) & 0xff) < 0x80, "pink");
  assert.equal(q.damage(1), 0);
  q.flinch(1, 3);
  const both = q.drawn()!.commands.filter((w) => w === 0xdd020000).length;
  assert.equal(both, 2, "a wound there is drawn too");
});

test("a monster painted elsewhere has its splat on the camera's side once it's here", () => {
  const seen = (later: boolean) => {
    const q = painter();
    q.cpu.setU32(HUNTER + 0x48, bits(-5000)); // behind it, where the test's hide has no back
    if (later) q.cpu.setU16(MONSTER + 0x29a, 7);
    q.shoot(6);
    q.frame();
    q.draw();
    q.wait(30);
    q.cpu.setU16(MONSTER + 0x29a, 0);
    for (let k = 0; k < 8; k++) q.draw();
    return q.drawn()!.baked;
  };
  assert.ok(!seen(false), "painted here: behind");
  assert.ok(seen(true));
});

test("a splat with no room for both coats has its glaze alone", () => {
  const modes = (pad: number) => {
    const q = painter(pad);
    q.shoot(6);
    q.frame();
    for (let k = 0; k < 8; k++) q.draw();
    return BLEND_MODES(q.drawn()!.commands).filter((m) => m === 0x32 || m === 0);
  };
  assert.deepEqual(modes(0x1000).slice(0, 2), [0x32, 0x00]);
  assert.ok(!modes(0x1fa0).includes(0));
});

test("a splat fades as its mark runs out, still there at the end, then goes", () => {
  const q = painter();
  q.shoot(6);
  q.frame();
  for (let k = 0; k < 8; k++) q.draw();
  const thickest = () => q.palettes()[0]![15]! >>> 24;
  const full = thickest();
  for (let k = 0; k < 1300; k++) q.frame();
  q.draw();
  assert.equal(thickest(), full, "whole until the last four volleys' time");
  for (let k = 0; k < 200; k++) q.frame();
  q.draw();
  const less = thickest();
  assert.ok(less < full * 0.8, "fading");
  for (let k = 0; k < 158; k++) q.frame();
  q.draw();
  assert.ok(thickest() < less && thickest() > full * 0.2, "faint, but seen");
  q.frame();
  for (let k = 0; k < 8; k++) q.draw();
  assert.equal(q.drawn(), null);
});

/** MONSTER in the third slot, after two more; `area`: theirs, where MONSTER's and the hunter's is 0. */
function crowd(area: number) {
  const q = painter();
  const others = [OTHER, 0x090d0000];
  [...others, MONSTER].forEach((m, k) => {
    q.monster(m);
    q.cpu.setU32(MANAGER + 0x1220 + 4 * k, m);
    if (m !== MONSTER) q.cpu.setU16(m + 0x29a, area);
  });
  q.cpu.setU32(MANAGER + 0x1220, others[0]!);
  return { ...q, others };
}

test("painted monsters don't take a wounded one's place, nor ones elsewhere a painted one's", () => {
  const near = crowd(0);
  for (const m of near.others) near.shoot(6, m);
  near.frame();
  near.draw();
  near.flinch(1, 3);
  assert.ok(near.drawn(), "the wound of the third is drawn");
  const far = crowd(7);
  far.cpu.setU16(HUNTER + 0x29a, 7);
  for (const m of far.others) far.shoot(6, m);
  far.frame();
  for (let k = 0; k < 8; k++) far.draw();
  far.cpu.setU16(HUNTER + 0x29a, 0); // they go on to MONSTER
  far.shoot(6);
  far.frame();
  for (let k = 0; k < 8; k++) far.draw();
  assert.ok(far.drawn(), "the third's splat");
});

test("a splat made while the game is stopped, its mark gone by the time it runs, isn't drawn", () => {
  const PAUSE = SAVE + 0x6af1a;
  const q = painter();
  q.shoot(6);
  q.cpu.setU8(PAUSE, 1);
  q.frame();
  q.draw();
  q.cpu.setU8(PAUSE, 0);
  q.cpu.setU16(MONSTER + 0x2e4, 0);
  q.frame();
  assert.equal(q.drawn(), null);
  q.draw();
  assert.equal(q.drawn(), null);
});

test("without the primer there's no splat", () => {
  const q = quest();
  q.cpu.setU8(MONSTER + 0x3d0, 1);
  q.frame();
  assert.deepEqual(q.draw(), []);
});

test("nothing outside a quest, or without the monster manager", () => {
  const q = quest();
  q.flinch(1, 3);
  q.cpu.write(GAME_TASK + 0x20, Buffer.from("lobby_task.ovl\0"));
  assert.deepEqual(q.draw(), [], "no object in the scene");
  assert.equal(q.cpu.u32(MONSTER), TABLE, "and the monster's table untouched");
  q.cpu.write(GAME_TASK + 0x20, Buffer.from("game_task.ovl\0"));
  q.cpu.setU32(EXTERNS.rf_monsters, 0);
  q.frame(1);
  assert.deepEqual(q.draw(), [], "nothing drawn");
});

test("a scene draw that isn't the game's own is left alone, and ours goes in once", () => {
  const q = quest();
  assert.equal(q.scene(0x08812345), 0);
  q.flinch(1, 3);
  const node = q.scene(EXTERNS.rf_wounds_draw);
  assert.ok(node);
  // Again in the same frame, with our object already last: not added again, no loop.
  q.cpu.call(q.symbol("rf_hook8"), [MENU]);
  assert.equal(q.cpu.u32(BUCKETS + 31 * 4), node);
  assert.equal(q.cpu.u32(node + 8), 0);
  assert.notEqual(q.cpu.u32(MONSTER), TABLE, "the wounded monster's draw is ours for the frame");
});

const eu = realDisc("EU");
test("EU: monster wounds go in, with the hits through hook 7", { skip: eu.skip }, async () => {
  const source = openDisc(eu.path);
  const game = await loadGame(source, new PatchableImage(source).iso);
  const sub = game.gameSub.ovl;
  const site = findHitSite(sub.reader.buf, sub.loadBase);
  assert.notEqual(typeof site, "string", String(site));
  const { call, target } = site as Exclude<typeof site, string>;
  const original = sub.reader.buf.readUInt32LE(call);
  const hitCall = (wounds: boolean) => {
    const settings = applyWhetstoneSettings(defaultWhetstoneSettings(), {
      "hud.damageNumbers": "off",
      "monsterAi.wounds": wounds,
    });
    const edits = new Edits(game);
    const result = applyMods(game, edits, settings, {});
    const applied = result.reports.some((r) => r.summary === "Monster wounds: on");
    return { word: edits.overlay(game.gameSub).readUInt32LE(call), applied };
  };
  assert.equal(original >>> 26, 3, "the site is a jal");
  assert.equal(((original & 0x3ffffff) << 2) | 0x08000000, target);
  const on = hitCall(true);
  assert.ok(on.applied, "Monster wounds went in");
  assert.notEqual(on.word, original, "the hit goes through hook 7");
  assert.equal(on.word >>> 26, 3, "a jal, to hook 7's stub");
});

test("a Dire monster's scars are drawn with no wound, and a wound isn't drawn over them again", () => {
  const q = quest({ dire: true });
  q.draw();
  assert.equal(q.cpu.calls.filter((c) => c.address === DIRE_DRAWN).length, 1);
  q.flinch(1, 3);
  const plain = quest();
  plain.flinch(1, 3);
  const [scarred, wound] = [q.drawn()!, plain.drawn()!];
  assert.ok(wound.calls.length > 0);
  assert.deepEqual(scarred.calls, wound.calls);
});
