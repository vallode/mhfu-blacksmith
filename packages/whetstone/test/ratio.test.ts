import assert from "node:assert/strict";
import { test } from "node:test";
import { SCREEN_RATIOS, aspectFactor, type Ratio } from "../src/patches/camera.js";
import {
  CHECKS,
  CODE,
  COMMANDS,
  HIDDEN_CALL,
  ITEMS,
  ITEMS_CALL,
  LAYER,
  LINK,
  LISTS,
  MAP,
  MAP_CALLS,
  NAMES,
  NAMES_CALL,
  PANEL,
  PANEL_CALL,
  PRINTER_GLOBAL,
  PROJECT_END,
  SCOPE,
  SCOPE_CALL,
  SELECTION,
  SELECTION_CALL,
  CLOCK,
  CLOCK_CALL,
  PLATES,
  PLATES_CALL,
  SHOTS,
  SHOTS_CALL,
  SOUND,
  SQUARE,
  TAIL,
  VADDR,
  VERTICES,
  block,
  eboot,
  find,
  game,
  linked,
  pair,
  unpair,
} from "./ratio-game.js";

/** Where another caller of the projection returns to. */
const CALLER = 0x08884000;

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
    { call: SELECTION_CALL, target: SELECTION },
    { call: CLOCK_CALL, target: CLOCK },
    { call: PLATES_CALL, target: PLATES },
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

test("before a save is loaded, and on the game's own ratio, drawing is as it was", () => {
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
