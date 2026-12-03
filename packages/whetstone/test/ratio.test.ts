import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { linkBlob } from "../src/blob/link.js";
import { PROJECT_SIGNATURE } from "../src/patches/damage.js";
import { assembleHookGate, assembleHooks, writeEntryHook } from "../src/patches/game-hooks.js";
import { codeSegment } from "../src/patches/mips.js";
import {
  BOUNDS_CHECKS,
  LINK_SIGNATURE,
  MAP_SIGNATURE,
  MINIMAP_SIZES,
  PANEL_PROLOGUE,
  SOUND_SIGNATURE,
  findRatioSites,
  ratioObjects,
} from "../src/patches/ratio.js";
import { SCREEN_RATIOS, aspectFactor, type Ratio } from "../src/patches/camera.js";
import { Cpu } from "./mips-cpu.js";

const VADDR = 0x08804000;
const CODE = 0x100;
/** EU's linking routine and projection. */
const LINK = 0x088596c8;
const PROJECT = 0x08814674;
const PROJECT_END = PROJECT + 0x14c;
const BLOB = 0x09d65500;
const GATE = 0x08901d38;
const STUBS = 0x09b00000;
/** Where the checks and the sound's call are, in the fake. */
const CHECKS = [0x08835560, 0x08842678, 0x088394cc];
const SOUND = 0x08884f74;
/** Where another caller of the projection returns to. */
const CALLER = 0x08884000;
/** EU's HUD: the call to the gauges, and the calls and routines around it. */
const GAUGES_CALL = 0x0883fa68;
const PANEL = GAUGES_CALL - 0x70;
const PANEL_CALL = 0x0883f84c;
const NAMES_CALL = GAUGES_CALL + 0x18;
const NAMES = 0x08842628;
const MAP_CALLS = [0x0883fbb4, 0x0883fd18];
const MAP = 0x08842ee8;
const ITEMS_CALL = 0x0883fd20;
const ITEMS = 0x08845a34;
const SCOPE_CALL = PANEL + 0x4c;
const SCOPE = 0x0883fdf4;
const HIDDEN_CALL = PANEL + 0xc4;
const SHARPNESS_CALL = GAUGES_CALL + 8;
const SHARPNESS = 0x08841100;
const SHOTS_CALL = SHARPNESS + 0x90;
const SHOTS = 0x088428ec;
/** The main loop's `jal padRead`, and the text printer its global holds. */
const PAD = 0x08850000;
const PRINTER_GLOBAL = 0x09200000;
const PRINTER = 0x09210000;
const TEXTS = 0x09240000;
/** The first pinned call's site on a disc with no other calls. */
const PIN_SITE = 8;
const jal = (target: number) => (0x0c000000 | ((target >>> 2) & 0x03ffffff)) >>> 0;
/** `minimap_size` in the save's `struct rf_save_data` (`blob/rf.h`). */
const SAVE_MINIMAP_SIZE = 0x09999c60 + 0x666e0 + 2066;
/** The lists object, the buffer being filled, and a block in it. */
const LISTS = 0x09000000;
const BUFFER = LISTS + 0x198 + 0x40000;
const VERTICES = BUFFER + 0x100;
const COMMANDS = BUFFER + 0x400;
const LAYER = 10;
/** The layer's last link: two words the routine moves to the new block's end. */
const TAIL = 0x09100000;

function eboot(): Buffer {
  const size = 0x100000;
  const elf = Buffer.alloc(CODE + size);
  elf.writeUInt32LE(0x464c457f, 0);
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt16LE(1, 0x2c);
  elf.writeUInt32LE(1, 0x34);
  elf.writeUInt32LE(CODE, 0x38);
  elf.writeUInt32LE(VADDR, 0x3c);
  elf.writeUInt32LE(size, 0x44);
  const put = (at: number, words: number[]) =>
    words.forEach((w, k) => elf.writeUInt32LE(w >>> 0, CODE + at - VADDR + k * 4));
  put(LINK, LINK_SIGNATURE);
  // The signature's masked words have their immediates zeroed, which matches.
  put(PROJECT, PROJECT_SIGNATURE);
  put(PROJECT_END, [0x03e00008, 0x27bd0020]);
  BOUNDS_CHECKS.forEach((check, k) => put(CHECKS[k]!, [...check.signature]));
  put(SOUND, SOUND_SIGNATURE);
  put(PANEL, PANEL_PROLOGUE);
  put(PANEL_CALL, [jal(PANEL)]);
  put(NAMES_CALL, [jal(NAMES), 0x02002021]);
  put(SCOPE_CALL, [jal(SCOPE), 0x02002021]);
  put(HIDDEN_CALL, [jal(SHOTS)]);
  put(SHARPNESS_CALL, [jal(SHARPNESS)]);
  put(SHOTS_CALL - 4, [0x02202021, jal(SHOTS)]);
  const map = [...MAP_SIGNATURE];
  map[3] = jal(MAP);
  map[5] = jal(ITEMS);
  put(ITEMS_CALL - 20, map);
  put(MAP_CALLS[0]!, [jal(MAP)]);
  // lui v0, hi; jal reset; lw a0, lo(printer)(v0).
  put(PAD + 8, [0x3c020000 | (PRINTER_GLOBAL >>> 16), jal(PAD), 0x8c440000]);
  return elf;
}

const find = (elf: Buffer) => findRatioSites(elf, { hud: CODE + GAUGES_CALL - VADDR, pad: PAD });

/** A CPU with the patched routines, the gate and stubs, and the blob (or none). */
function game(edges = true, map = 0) {
  const elf = eboot();
  const sites = find(elf);
  assert.ok(typeof sites !== "string", String(sites));
  const { hooks, externs } = sites;
  const runtime = RUNTIME_OBJECTS.map((o) => ({
    name: o.name,
    data: Buffer.from(o.base64, "base64"),
  }));
  const blob = linkBlob([...runtime, ...ratioObjects()], BLOB, {
    ...externs,
    rf_ratio_pins: PIN_SITE,
    rf_ratio_edges: edges ? 2 : 1,
    rf_minimap_size: map + 1,
  });
  const stubs = assembleHooks(STUBS, BLOB, [], undefined, undefined, [], [], undefined, hooks);
  const table = STUBS + stubs.code.length * 4;
  const gate = assembleHookGate(
    GATE,
    BLOB,
    table,
    [],
    undefined,
    undefined,
    [],
    [],
    undefined,
    hooks,
  );
  const segment = codeSegment(elf)!;
  hooks.forEach((h, k) => writeEntryHook(elf, segment, h, gate.entryHooks[k]!));
  const cpu = new Cpu();
  const code = (at: number, n: number) =>
    Array.from({ length: n }, (_, k) => elf.readUInt32LE(CODE + at - VADDR + k * 4));
  cpu.load(LINK, code(LINK, LINK_SIGNATURE.length));
  cpu.load(PROJECT_END, code(PROJECT_END, 2));
  cpu.load(GATE, gate.code);
  cpu.load(STUBS, [...stubs.code, ...stubs.sites]);
  const load = () => {
    cpu.write(BLOB, blob.image);
    cpu.call(blob.symbols.get("rf_init")!, [0, 0x09999c60, BLOB]);
  };
  const blobCall = (name: string, args: number[] = []) => cpu.call(blob.symbols.get(name)!, args);
  const set = (factor: number) => {
    cpu.f[12] = factor;
    blobCall("rf_ratio_set");
  };
  return { cpu, load, set, blobCall };
}

const pair = (x: number, y: number) => ((x & 0xffff) | ((y & 0xffff) << 16)) >>> 0;
const unpair = (w: number) => [(w << 16) >> 16, w >> 16];

/** A block of `sprites` as the HUD's fill writes one: colour and s16 positions. */
function block(cpu: Cpu, corners: [number, number][], extra: number[] = [], at = VERTICES) {
  corners.forEach(([x, y], k) => {
    cpu.setU32(at + k * 12, 0xffffffff);
    cpu.setU32(at + k * 12 + 4, pair(x, y));
    cpu.setU32(at + k * 12 + 8, 0);
  });
  const commands = [
    ...extra,
    0x1280011c, // through, colour 8888, s16 positions
    0x10000000 | ((at >>> 8) & 0x0f0000),
    0x01000000 | (at & 0xffffff),
    (0x04060000 | corners.length) >>> 0,
    0x10000000,
    0x08000000,
  ];
  cpu.load(COMMANDS, commands);
  cpu.setU32(LISTS + 4, 1);
  cpu.setU32(LISTS + 0x148 + LAYER * 4, TAIL);
  cpu.setU32(TAIL, 0x10090000);
  cpu.setU32(TAIL + 4, 0x08123456);
  const link = () => cpu.call(LINK, [LISTS, COMMANDS, commands.length, LAYER]);
  const read = () => corners.map((_, k) => unpair(cpu.u32(at + k * 12 + 4)));
  return { commands, link, read };
}

/** What the game's routine does: the block takes the tail's link, and the tail points to it. */
function linked(cpu: Cpu, words: number) {
  const end = COMMANDS + (words - 2) * 4;
  assert.deepEqual([cpu.u32(end), cpu.u32(end + 4)], [0x10090000, 0x08123456]);
  assert.equal(cpu.u32(TAIL + 4) >>> 0, (0x08000000 | (COMMANDS & 0xffffff)) >>> 0);
  assert.equal(cpu.u32(LISTS + 0x148 + LAYER * 4), end);
}

const SQUARE: [number, number][] = [
  [10, 20],
  [110, 236],
];

test("the hooks are found by the routines' code, and what they replace goes on", () => {
  const sites = find(eboot());
  assert.ok(typeof sites !== "string", String(sites));
  assert.deepEqual(sites.externs, { rf_ratio_sound: SOUND, rf_printer: PRINTER_GLOBAL });
  assert.deepEqual(sites.calls, [
    { call: PANEL_CALL, target: PANEL },
    { call: MAP_CALLS[0], target: MAP },
    { call: MAP_CALLS[1], target: MAP },
    { call: ITEMS_CALL, target: ITEMS },
    { call: NAMES_CALL, target: NAMES },
    { call: SCOPE_CALL, target: SCOPE },
    { call: HIDDEN_CALL, target: SHOTS },
    { call: SHOTS_CALL, target: SHOTS },
  ]);
  assert.deepEqual(
    sites.hooks.map((h) => [h.site, h.words]),
    [
      [LINK, 2],
      [PROJECT_END, 1],
    ],
  );
  assert.match(String(find(Buffer.alloc(0x200))), /ELF|match/);
});

test("without the blob, and on the game's own ratio, drawing is as it was", () => {
  const g = game();
  const b = block(g.cpu, SQUARE);
  assert.equal(b.link(), 1);
  assert.deepEqual(b.read(), SQUARE);
  linked(g.cpu, b.commands.length);
  g.load();
  for (const set of [() => {}, () => g.set(1)]) {
    set();
    const again = block(g.cpu, SQUARE);
    assert.equal(again.link(), 1);
    assert.deepEqual(again.read(), SQUARE);
    linked(g.cpu, again.commands.length);
  }
});

test("a narrower screen squashes down towards the middle, a wider one across", () => {
  const g = game();
  g.load();
  g.set(0.906667); // 16:10
  const narrow = block(g.cpu, SQUARE);
  assert.equal(narrow.link(), 1);
  const y = (v: number) => Math.round(136 + (v - 136) * 0.906667);
  assert.deepEqual(narrow.read(), [
    [10, y(20)],
    [110, y(236)],
  ]);
  linked(g.cpu, narrow.commands.length);
  g.set(2); // twice as wide
  const wide = block(g.cpu, SQUARE);
  wide.link();
  assert.deepEqual(wide.read(), [
    [125, 20],
    [175, 236],
  ]);
});

test("what covers the screen, goes to another frame buffer or sits outside the lists' buffer stays", () => {
  const g = game();
  g.load();
  g.set(0.5);
  const full = block(g.cpu, [
    [0, 0],
    [480, 272],
  ]);
  full.link();
  assert.deepEqual(full.read()[1], [480, 272]);
  // Strips that cover it together, as a screen effect's do.
  const strips = block(g.cpu, [
    [0, 0],
    [240, 272],
    [240, 0],
    [480, 272],
  ]);
  strips.link();
  assert.deepEqual(strips.read()[1], [240, 272]);
  const offscreen = block(g.cpu, SQUARE, [0x9c044000]);
  offscreen.link();
  assert.deepEqual(offscreen.read(), SQUARE);
  const elsewhere = block(g.cpu, SQUARE, [], 0x09200000);
  elsewhere.link();
  assert.deepEqual(elsewhere.read(), SQUARE);
});

test("the scissor moves with what it clips, and a whole screen's stays", () => {
  const g = game();
  g.load();
  g.set(0.5);
  const scissor = (x: number, y: number) => x | (y << 10);
  const b = block(g.cpu, SQUARE, [
    0xd4000000 | scissor(10, 36),
    0xd5000000 | scissor(99, 235),
    0xd4000000 | scissor(0, 0),
    0xd5000000 | scissor(479, 271),
  ]);
  b.link();
  assert.deepEqual(
    [0, 1, 2, 3].map((k) => g.cpu.u32(COMMANDS + k * 4)),
    [
      (0xd4000000 | scissor(10, 86)) >>> 0,
      (0xd5000000 | scissor(99, 185)) >>> 0,
      (0xd4000000 | scissor(0, 0)) >>> 0,
      (0xd5000000 | scissor(479, 271)) >>> 0,
    ],
  );
});

test("an overlay keeps its shape about its own point, or holds to the scene", () => {
  const g = game();
  g.load();
  g.set(0.5);
  g.blobCall("rf_ratio_about", [100, 200]);
  const about = block(g.cpu, [
    [90, 190],
    [110, 210],
  ]);
  about.link();
  assert.deepEqual(about.read(), [
    [90, 195],
    [110, 205],
  ]);
  g.blobCall("rf_ratio_hold");
  const held = block(g.cpu, SQUARE);
  held.link();
  assert.deepEqual(held.read(), SQUARE);
  g.blobCall("rf_ratio_done");
  const after = block(g.cpu, SQUARE);
  after.link();
  assert.deepEqual(after.read()[0], [10, 78]);
});

test("the projection's point moves away from the middle by as much as the squash brings it back", () => {
  const g = game();
  const out = 0x09300000;
  const bits = new DataView(new ArrayBuffer(4));
  const write = (x: number, y: number) =>
    [x, y].forEach((v, k) => {
      bits.setFloat32(0, v, true);
      g.cpu.setU32(out + k * 4, bits.getUint32(0, true));
    });
  const read = () =>
    [0, 1].map((k) => {
      bits.setUint32(0, g.cpu.u32(out + k * 4), true);
      return bits.getFloat32(0, true);
    });
  // The projection's end: its `jr $ra`, with the stack's pop in the delay slot.
  const end = () => g.cpu.call(PROJECT_END, [0x09998d30, out]);
  write(300, 68);
  end();
  assert.deepEqual(read(), [300, 68], "no blob");
  g.load();
  g.set(0.5);
  write(300, 68);
  end();
  assert.deepEqual(read(), [300, 0]);
  g.set(2);
  write(300, 68);
  end();
  assert.deepEqual(read(), [360, 68]);
});

test("the sound's panning gets the point as the projection made it, and so does what holds", () => {
  const g = game();
  g.load();
  g.set(2);
  const out = 0x09300000;
  const x = () => {
    const bits = new DataView(new ArrayBuffer(4));
    bits.setUint32(0, g.cpu.u32(out), true);
    return bits.getFloat32(0, true);
  };
  const project = (caller: number) => {
    g.cpu.setU32(out, 0x43960000); // 300
    g.cpu.setU32(out + 4, 0x43080000); // 136
    // jal the projection's end, from just before where it returns to.
    const jal = (0x0c000000 | ((PROJECT_END >>> 2) & 0x03ffffff)) >>> 0;
    // Back from there to where `call` ends: lui $t8, 0x0bad; jr $t8.
    g.cpu.load(caller - 8, [jal, 0, 0x3c180bad, 0x03000008, 0]);
    g.cpu.call(caller - 8, [0x09998d30, out]);
    return x();
  };
  assert.equal(project(SOUND), 300);
  assert.equal(project(CALLER), 360);
  g.blobCall("rf_ratio_hold");
  assert.equal(project(CALLER), 300);
});

test("the widened checks take every ratio's point for what was on screen", () => {
  const elf = eboot();
  const sites = find(elf);
  assert.ok(typeof sites !== "string", String(sites));
  const word = (at: number) => elf.readUInt32LE(CODE + at - VADDR);
  const bound = (at: number) => {
    const bits = new DataView(new ArrayBuffer(4));
    bits.setUint32(0, (word(at) & 0xffff) * 0x10000);
    return bits.getFloat32(0);
  };
  /** Each check's words for its bounds: x's below and above, y's below and above. */
  const BOUNDS = [
    [6, 4, 10, 8],
    [7, 4, 11, 9],
  ];
  const before = BOUNDS.map((words, k) => words.map((n) => bound(CHECKS[k]! + n * 4)));
  sites.patch(elf);
  for (const [k, words] of BOUNDS.entries()) {
    const [left, right, top, bottom] = words.map((n) => bound(CHECKS[k]! + n * 4));
    const [l, r, t, b] = before[k]!;
    for (const ratio of Object.keys(SCREEN_RATIOS) as Ratio[]) {
      const f = aspectFactor(ratio);
      const x = (v: number) => 240 + (v - 240) * Math.max(f, 1);
      const y = (v: number) => 136 + (v - 136) * Math.max(1 / f, 1);
      assert.ok(left! <= x(l!) && right! >= x(r!), `${ratio} across, check ${k}`);
      assert.ok(top! <= y(t!) && bottom! >= y(b!), `${ratio} down, check ${k}`);
    }
  }
  assert.equal(word(CHECKS[2]! + 16), 0x02c3082a);
});

test("vertices at lower addresses are squashed too, and shared ones once", () => {
  const g = game();
  g.load();
  g.set(0.5);
  const high = VERTICES + 0x80;
  const low = VERTICES;
  const put = (at: number) =>
    SQUARE.forEach(([x, y], k) => g.cpu.setU32(at + k * 12 + 4, pair(x, y)));
  put(high);
  put(low);
  const draw = (at: number) => [0x01000000 | (at & 0xffffff), 0x04060002];
  const commands = [
    0x1280011c,
    0x10000000 | ((high >>> 8) & 0x0f0000),
    ...draw(high),
    ...draw(low),
    ...draw(high),
    0x10000000,
    0x08000000,
  ];
  g.cpu.load(COMMANDS, commands);
  g.cpu.setU32(LISTS + 4, 1);
  g.cpu.setU32(LISTS + 0x148 + LAYER * 4, TAIL);
  g.cpu.call(LINK, [LISTS, COMMANDS, commands.length, LAYER]);
  for (const at of [high, low]) {
    assert.deepEqual(
      SQUARE.map((_, k) => unpair(g.cpu.u32(at + k * 12 + 4))),
      [
        [10, 78],
        [110, 186],
      ],
    );
  }
});

/*
 * Hook 8 for one of the HUD's calls: `struct rf_menu` with the game's
 * function. `queue` stands in for one that prints: a string and an icon.
 */
const QUEUE = 0x09300000;
const MENU = 0x09310000;
function pinned(g: ReturnType<typeof game>, k: number, target: number, args: number[] = []) {
  for (let n = 0; n < 4; n++) g.cpu.setU32(MENU + n * 4, args[n] ?? 0);
  g.cpu.setU32(MENU + 24, PIN_SITE + k);
  g.cpu.setU32(MENU + 28, target);
  g.cpu.setU32(MENU + 32, 0);
  g.blobCall("rf_hook8", [MENU]);
  assert.equal(g.cpu.u32(MENU + 32), 1);
}

/** A printer with one string queued on layer 1 already, and room for one more. */
function printer(cpu: Cpu) {
  cpu.setU32(PRINTER_GLOBAL, PRINTER);
  cpu.setU32(PRINTER + 0x134, 0x0100); // layer 1's count
  cpu.setU32(PRINTER + 0x138, 0);
  cpu.setU32(PRINTER + 0x13c, 0);
  cpu.setU32(PRINTER + 0x144, TEXTS);
  for (const k of [0, 1]) cpu.setU32(TEXTS + k * 12, pair(30, 100));
  cpu.setU32(PRINTER + 0x22b18 + 0x50, pair(30, 100));
  // lui t0; lbu/sb: one more string and one more icon on layer 1; jr ra.
  cpu.load(QUEUE, [
    0x3c080000 | (PRINTER >>> 16),
    0x24090002,
    0xa1090135,
    0x24090001,
    0xa109013b,
    0x03e00008,
    0,
  ]);
  const y = (at: number) => unpair(cpu.u32(at))[1];
  return () => [y(TEXTS), y(TEXTS + 12), y(PRINTER + 0x22b18 + 0x50)];
}

test("on a narrower screen the text a HUD call queues moves to its edge", () => {
  // 16:10: the squash towards the middle takes 14 pixels back at an edge.
  for (const [k, y] of [
    [0, 86],
    [1, 86],
    [2, 86],
    [3, 114],
    [4, 100],
    [5, 100],
  ] as const) {
    const g = game();
    g.load();
    g.set(aspectFactor("16:10"));
    const read = printer(g.cpu);
    pinned(g, k, QUEUE);
    // What was queued before the call stays.
    assert.deepEqual(read(), [100, y, y], `call ${k}`);
  }
  for (const [edges, ratio] of [
    [false, "16:10"],
    [true, "32:9"],
    [true, "16:9"],
  ] as const) {
    const g = game(edges);
    g.load();
    g.set(aspectFactor(ratio));
    const read = printer(g.cpu);
    pinned(g, 0, QUEUE);
    assert.deepEqual(read(), [100, 100, 100], `${edges} ${ratio}`);
  }
});

test("what a HUD call draws at once is squashed towards its edge, and the middle after", () => {
  const factor = 0.9;
  for (const [k, top] of [
    [0, 18],
    [3, 45],
  ] as const) {
    const g = game();
    g.load();
    g.set(factor);
    printer(g.cpu);
    const b = block(g.cpu, SQUARE);
    // The routine itself stands in for a HUD call that draws.
    pinned(g, k, LINK, [LISTS, COMMANDS, b.commands.length, LAYER]);
    assert.equal(b.read()[0]![1], top, `call ${k}`);
    const after = block(g.cpu, SQUARE);
    after.link();
    assert.equal(after.read()[0]![1], 32);
  }
});

/** The first of the minimap's two calls, and its frame as the game draws it. */
const MAP_CALL = 1;
const FRAME: [number, number][] = [
  [316, 32],
  [468, 184],
];
/** The minimap's frame drawn by the HUD's call `k`. */
function drawFrame(g: ReturnType<typeof game>, k: number) {
  const b = block(g.cpu, FRAME);
  pinned(g, k, LINK, [LISTS, COMMANDS, b.commands.length, LAYER]);
  return b.read();
}

test("the minimap shrinks towards its top right corner, and only the minimap", () => {
  for (const [size, left, bottom] of [
    [0, 316, 184],
    [1, 354, 146],
    [2, 392, 108],
  ] as const) {
    const g = game(true, size);
    g.load();
    printer(g.cpu);
    for (const k of [MAP_CALL, MAP_CALL + 1]) {
      assert.deepEqual(drawFrame(g, k), [
        [left, 32],
        [468, bottom],
      ]);
    }
    for (const k of [0, 3, 4, 5]) assert.deepEqual(drawFrame(g, k), FRAME, `call ${k}`);
    const after = block(g.cpu, FRAME);
    after.link();
    assert.deepEqual(after.read(), FRAME);
  }
});

test("a smaller minimap is squashed for the screen ratio too", () => {
  const g = game(true, 2);
  g.load();
  g.set(0.5);
  printer(g.cpu);
  // Towards the top: the HUD sits at the edges.
  assert.deepEqual(drawFrame(g, MAP_CALL), [
    [392, 16],
    [468, 54],
  ]);
});

test("the minimap's size is the save's once one is chosen in game", () => {
  const g = game(true, 2);
  g.load();
  printer(g.cpu);
  const left = () => drawFrame(g, MAP_CALL)[0]![0];
  assert.equal(left(), 392);
  for (const [k, x] of [316, 354, 392].entries()) {
    g.cpu.setU8(SAVE_MINIMAP_SIZE, k + 1);
    assert.equal(left(), x, `${MINIMAP_SIZES[k]}%`);
  }
  g.cpu.setU8(SAVE_MINIMAP_SIZE, 9);
  assert.equal(left(), 392, "a choice it doesn't know: the disc's");
});

test("a point for queued text is moved out to where the squash brings it back", () => {
  const g = game();
  g.load();
  g.set(0.9);
  const point = 0x09320000;
  g.cpu.setU32(point, 100);
  g.cpu.setU32(point + 4, 20);
  g.blobCall("rf_ratio_out", [point, point + 4]);
  assert.deepEqual([g.cpu.u32(point), g.cpu.u32(point + 4)], [100, 7]);
});

test("the gunner's shots go to the top, and stay in the middle in the scope", () => {
  const hud = 0x09330000;
  for (const [scoped, y] of [
    [0xff, 86],
    [0, 100],
  ] as const) {
    const g = game();
    g.load();
    g.set(aspectFactor("16:10"));
    const read = printer(g.cpu);
    g.cpu.setU32(hud + 0x578, (scoped << 24) >>> 0);
    pinned(g, 7, QUEUE, [hud]);
    assert.deepEqual(read(), [100, y, y], `${scoped}`);
  }
});

test("a window of ours inside a HUD call stays in the middle", () => {
  const g = game();
  g.load();
  g.set(0.9);
  printer(g.cpu);
  // The HUD's routine stands in: rf_ratio_middle, a draw, and back.
  g.blobCall("rf_ratio_middle");
  const b = block(g.cpu, SQUARE);
  b.link();
  assert.equal(b.read()[0]![1], 32);
  g.blobCall("rf_ratio_middle_done");
});
