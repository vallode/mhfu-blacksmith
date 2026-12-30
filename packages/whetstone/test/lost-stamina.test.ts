import assert from "node:assert/strict";
import { test } from "node:test";
import type { HookSites } from "../src/patches/game-hooks.js";
import {
  EQUIPMENT_ICON_SIGNATURE,
  FILL_SIGNATURE,
  ITEM_ICON_SIGNATURE,
  ITEM_ICON_SIGNATURE_AT,
  TEXT_SETTERS,
  WINDOW_SIGNATURE,
} from "../src/patches/hud-text.js";
import {
  findGaugeLayout,
  findLostStamina,
  lostStaminaObjects,
} from "../src/patches/lost-stamina.js";
import { codeSegment, jalTo } from "../src/patches/mips.js";
import { VADDR, bootBlob, elfWith } from "./game.js";
import { saved } from "./save-data.js";

const SAVE = 0x09200000;
const HUD = 0x09300000;
const HUNTER = 0x09310000;
const CAP = 0x09320100;
const FILL = 0x09320200;
const CAP_FN = 0x09320300;
const LAYOUT = 0x09330000;
const LOAD = 0x09340000;
/** EU's layout table (0x0893B57C): health's x, y, scale, height, end, cap y; then stamina's. */
const EU_LAYOUT = [56, 12, 264, 8, 452, 9, 56, 21, 264, 8, 452, 21];

interface Draw {
  caps: number[][];
  /** x, y, w, h, r, g, b. */
  fills: number[][];
}

function hud(options: { mode?: number; pactCap?: number; chosen?: number } = {}) {
  const { mode = 2, pactCap } = options;
  const g = bootBlob({
    objects: lostStaminaObjects(),
    externs: {
      rf_lost_cap: CAP,
      rf_lost_fill: FILL,
      rf_lost_layout: LAYOUT,
      rf_lost_mode: mode,
      ...(pactCap === undefined ? {} : { rf_pact_health_cap: CAP_FN }),
    },
  });
  const { cpu } = g;
  cpu.fill(SAVE, 0x6af40, 0);
  cpu.fill(HUD, 0x2000, 0);
  cpu.fill(HUNTER, 0x2000, 0);
  EU_LAYOUT.forEach((v, k) => cpu.setU16(LAYOUT + k * 2, v));
  cpu.setU32(HUD + 0x530, HUNTER);
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  let draw: Draw = { caps: [], fills: [] };
  cpu.native.set(CAP, () => (draw.caps.push([5, 6, 7].map(reg)), 0));
  cpu.native.set(FILL, () => (draw.fills.push([5, 6, 7, 8, 9, 10, 11].map(reg)), 0));
  cpu.native.set(CAP_FN, () => pactCap ?? 0);
  g.init(0, SAVE);
  if (options.chosen !== undefined) cpu.setU8(saved("lost_stamina", SAVE), options.chosen);
  /** One HUD frame with this health and stamina maximum: what it drew. */
  const frame = (health: number, stamina: number, flags = 0) => {
    cpu.setU16(HUNTER + 0x41e, health);
    cpu.setU16(HUNTER + 0x62e, stamina);
    cpu.setU32(HUD + 0x1194, flags);
    draw = { caps: [], fills: [] };
    g.hook(1, HUD);
    return draw;
  };
  /** The quest loader's call: phase 1 departs. */
  const load = (phase: number) => {
    cpu.fill(LOAD, 0x20, 0);
    cpu.setU32(LOAD + 16, phase);
    g.hook(3, LOAD);
  };
  return { frame, load, anew: () => cpu.call(g.symbol("rf_lost_health_anew")) };
}

const HEALTH = { fill: 17, teeth: 15, cap: 5 };
const STAMINA = { fill: 22, teeth: 25, cap: 6 };
type Bar = typeof HEALTH;
const grey = (f: number[], v: number) => f[4] === v && f[5] === v && f[6] === v;

/** A frame's draws for one bar: the track's inside [x, w], the stop's x, the teeth's x, the notches' x and the caps. */
const bar = (d: Draw, b: Bar) => ({
  inside: d.fills
    .filter((f) => f[1] === b.fill && f[3] === 2 && grey(f, 0x30))
    .map((f) => [f[0], f[2]]),
  stops: d.fills
    .filter((f) => f[2] === 2 && f[3] === 5 && grey(f, 0x70) && Math.abs(f[1]! - b.fill) < 4)
    .map((f) => f[0]),
  teeth: d.fills.filter((f) => f[1] === b.teeth && f[2] === 2 && grey(f, 0x70)).map((f) => f[0]),
  notches: d.fills
    .filter((f) => f[1] === b.fill && f[2] === 1 && f[3] === 2 && grey(f, 0))
    .map((f) => f[0]),
  caps: d.caps.filter((c) => c[2] === b.cap),
});

test("stamina's track runs from the bar's end to 150, notched a Ration on, and the cap goes back on", () => {
  // 100 stamina (300): the bar ends at 56 + 264, 150 (450) at 56 + 396.
  const s = bar(hud().frame(100, 300), STAMINA);
  assert.deepEqual(s.inside, [[320, 132]]);
  assert.deepEqual(s.stops, [452]);
  // A notch at 125 (375: 264 × 375 / 300 = 330).
  assert.deepEqual(s.notches, [386]);
  assert.deepEqual(s.caps, [[320, 21, 6]]);
});

test("the track's teeth are the game's frame's: every 8 from the bar's x + 5, under stamina and over health", () => {
  const d = hud().frame(100, 300);
  const expected = [];
  for (let x = 325; x + 2 <= 452; x += 8) expected.push(x);
  assert.deepEqual(bar(d, STAMINA).teeth, expected);
  // Health is full: no track, so no teeth over it.
  assert.deepEqual(bar(d, HEALTH).teeth, []);
  for (const x of expected) assert.equal((x - 56) % 8, 5);
});

test("a lower stamina has a notch for each Ration that fits", () => {
  // 75 (225), 100 (300) and 125 (375), short of 150.
  assert.deepEqual(bar(hud().frame(100, 150), STAMINA).notches, [56 + 198, 56 + 264, 56 + 330]);
});

test("full stamina, or a hidden HUD or the setting off, draws nothing", () => {
  const drawn = (d: Draw) => d.caps.length + d.fills.length;
  assert.equal(drawn(hud().frame(100, 450)), 0);
  assert.equal(drawn(hud().frame(100, 300, 2)), 0);
  assert.equal(drawn(hud({ mode: 1 }).frame(100, 300)), 0);
  // The choice in game wins over the disc's: on over off, off over on.
  assert.ok(drawn(hud({ mode: 1, chosen: 2 }).frame(100, 300)) > 0);
  assert.equal(drawn(hud({ chosen: 1 }).frame(100, 300)), 0);
});

test("health's track runs back to the most it had this quest", () => {
  const h = hud();
  // At its most there's no track.
  assert.deepEqual(bar(h.frame(150, 450), HEALTH).inside, []);
  // Lower, it runs from 100 (264) to 150 (396), unnotched, and the cap goes back on.
  const lower = bar(h.frame(100, 450), HEALTH);
  assert.deepEqual(lower.inside, [[320, 132]]);
  assert.deepEqual(lower.stops, [452]);
  assert.deepEqual(lower.notches, []);
  assert.equal(lower.teeth[0], 325);
  assert.deepEqual(lower.caps, [[320, 9, 5]]);
  // A new quest starts again from what it has.
  h.load(0);
  assert.equal(bar(h.frame(100, 450), HEALTH).inside.length, 1);
  h.load(1);
  assert.deepEqual(bar(h.frame(100, 450), HEALTH).inside, []);
});

test("health's track stops at a sealed pact's cap", () => {
  const frail = hud({ pactCap: 50 });
  frail.frame(150, 450);
  // Held to 50 (Frail): nothing past it.
  assert.deepEqual(bar(frail.frame(50, 450), HEALTH).inside, []);
  // Below the cap, the track runs only up to it: 40 (105) to 50 (132).
  assert.deepEqual(bar(frail.frame(40, 450), HEALTH).inside, [[56 + 105, 27]]);
  // No pact sealed: the most this quest.
  const none = hud({ pactCap: 0 });
  none.frame(150, 450);
  assert.deepEqual(bar(none.frame(40, 450), HEALTH).inside, [[56 + 105, 291]]);
});

// --- Finding the game's code ---

const CODE = 0x100;
const SIZE = 0x8000;
const AT = {
  setters: VADDR + 0x1000,
  fill: VADDR + 0x1400,
  window: VADDR + 0x1800,
  itemIcon: VADDR + 0x1c00,
  equipmentIcon: VADDR + 0x2000,
  print: VADDR + 0x2400,
  pad: VADDR + 0x2800,
  gauges: VADDR + 0x3000,
  frame: VADDR + 0x4000,
  cap: VADDR + 0x4100,
  gaugeFill: VADDR + 0x4200,
};
/** The table EU's gauges read: health's scale at 0x0893B580 (`lui v0, 0x894; lhu v0, -0x4a80(v0)`). */
const TABLE = 0x0893b57c;
/** EU's gauge function's words that pin its fields and calls, by offset. */
const GAUGE_WORDS: [number, number][] = [
  [0xd8, 0x3c020894],
  [0xdc, 0x9442b580],
  [0xe4, 0x8464041e],
  [0x150, jalTo(AT.frame)],
  [0x174, jalTo(AT.cap)],
  [0x180, 0x846202e4],
  [0x220, jalTo(AT.gaugeFill)],
  [0x2bc, 0x9442b58c],
  [0x2c4, 0x8464062e],
];

function eboot(
  change: (put: (vaddr: number, words: readonly number[]) => void) => void = () => {},
) {
  const elf = elfWith([], { offset: CODE, size: SIZE });
  const put = (vaddr: number, words: readonly number[]) =>
    words.forEach((w, k) => elf.writeUInt32LE(w >>> 0, CODE + vaddr - VADDR + k * 4));
  put(AT.setters, TEXT_SETTERS);
  put(AT.fill, FILL_SIGNATURE);
  put(AT.window, WINDOW_SIGNATURE);
  put(AT.window + 0xfc, [jalTo(AT.print)]);
  put(AT.itemIcon, [0x27bdffb0]);
  put(AT.itemIcon + ITEM_ICON_SIGNATURE_AT, ITEM_ICON_SIGNATURE);
  put(AT.equipmentIcon, EQUIPMENT_ICON_SIGNATURE);
  put(AT.pad - 4, [0x3c0208a6, jalTo(AT.print), 0x8c442c64]);
  put(AT.pad + 8, [0x3c0208a6, jalTo(AT.print), 0x8c4431a8]);
  for (const [o, w] of GAUGE_WORDS) put(AT.gauges + o, [w]);
  change(put);
  return elf;
}

const sitesOf = (elf: Buffer) =>
  ({ segment: codeSegment(elf)!, pad: AT.pad, gauges: AT.gauges }) as unknown as HookSites;

test("the gauges' routines, layout table and the text code's fill are found", () => {
  const elf = eboot();
  assert.equal(findGaugeLayout(elf, sitesOf(elf)), TABLE);
  const found = findLostStamina(elf, sitesOf(elf), true);
  assert.ok(typeof found !== "string", String(found));
  assert.equal(found.rf_lost_cap, AT.cap);
  assert.equal(found.rf_lost_fill, AT.fill);
  assert.equal(found.rf_lost_layout, TABLE);
  assert.equal(found.rf_lost_mode, 2);
  assert.equal(
    (findLostStamina(elf, sitesOf(elf), false) as Record<string, number>).rf_lost_mode,
    1,
  );
});

test("a gauge function whose layout reads don't match is left alone", () => {
  const changes: Parameters<typeof eboot>[0][] = [
    (put) => put(AT.gauges + 0xd8, [0x3c030894]), // lui v1, not v0
    (put) => put(AT.gauges + 0xdc, [0x8c42b580]), // lw, not lhu
    (put) => put(AT.gauges + 0x2bc, [0x8c42b58c]), // stamina's scale: lw
    (put) => put(AT.gauges + 0x2bc, [0x9442b590]), // stamina's scale: another field
    (put) => put(AT.gauges + 0x2c4, [0x8464062c]), // another stamina field
  ];
  for (const change of changes) {
    const elf = eboot(change);
    assert.equal(findGaugeLayout(elf, sitesOf(elf)), null);
    assert.match(String(findLostStamina(elf, sitesOf(elf), true)), /gauge layout/);
  }
});

test("without the gauge routines or the text code, it says why", () => {
  const noFrame = eboot((put) => put(AT.gauges + 0x150, [0]));
  assert.match(String(findLostStamina(noFrame, sitesOf(noFrame), true)), /gauge code/);
  const noText = eboot((put) => put(AT.window, [0]));
  assert.match(String(findLostStamina(noText, sitesOf(noText), true)), /window code/);
});

test("health's track starts over once the pact takes a meal's health", () => {
  const { frame, anew } = hud();
  frame(130, 450);
  assert.ok(frame(100, 450).fills.length > 0, "a track back to 130");
  anew();
  assert.equal(frame(100, 450).fills.length, 0);
  assert.equal(frame(120, 450).fills.length, 0);
  assert.ok(frame(100, 450).fills.length > 0, "and from there, to the most since");
});
