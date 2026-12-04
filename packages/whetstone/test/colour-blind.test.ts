import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import {
  COLOUR_BLIND_MODES,
  type Colours,
  colourBlindObjects,
  colourBlindReport,
  findColourBlind,
  ITEMS,
  RARITY,
  SHARPNESS,
  TABLES,
  TEXT,
  TEXT_COLOUR_SIGNATURE,
  TEXT_GROUPS,
} from "../src/patches/colour-blind.js";
import type { HookSites } from "../src/patches/game-hooks.js";
import {
  EQUIPMENT_ICON_SIGNATURE,
  FILL_SIGNATURE,
  ITEM_ICON_SIGNATURE,
  ITEM_ICON_SIGNATURE_AT,
  TEXT_SETTERS,
  WINDOW_SIGNATURE,
} from "../src/patches/hud-text.js";
import { codeSegment, jalTo } from "../src/patches/mips.js";
import { COLOUR_BLIND_MARKERS } from "../src/patches/node-map.js";
import { Cpu } from "./mips-cpu.js";

// --- The colours, as a colour-blind player sees them ---

type Vec = readonly [number, number, number];
/** Machado, Oliveira and Fernandes 2009, severity 1, on linear RGB. */
const SIMULATIONS: Record<string, readonly [Vec, Vec, Vec]> = {
  normal: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};
/** Who each setting is for; everyone else has to manage with it too. */
const SEEN_BY = [[], ["normal", "protan", "deutan"], ["normal", "tritan"]] as const;

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const channels = (rgb: number): Vec => [rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff];

/** The colour in linear RGB, seen so. */
function simulate(rgb: Vec, vision: string): Vec {
  const linear = rgb.map((c) =>
    c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4,
  ) as unknown as Vec;
  return SIMULATIONS[vision]!.map((row) =>
    Math.min(1, Math.max(0, dot(row, linear))),
  ) as unknown as Vec;
}

/** Its contrast with black (WCAG's), seen so. */
const contrast = (rgb: Vec, vision: string) =>
  (dot([0.2126, 0.7152, 0.0722], simulate(rgb, vision)) + 0.05) / 0.05;

/** The colour in OKLab, seen so. */
function seen(rgb: Vec, vision: string): Vec {
  const c = simulate(rgb, vision);
  const lms = [
    Math.cbrt(dot([0.4122214708, 0.5363325363, 0.0514459929], c)),
    Math.cbrt(dot([0.2119034982, 0.6806995451, 0.1073969566], c)),
    Math.cbrt(dot([0.0883024619, 0.2817188376, 0.6299787005], c)),
  ] as const;
  return [
    dot([0.2104542553, 0.793617785, -0.0040720468], lms),
    dot([1.9779984951, -2.428592205, 0.4505937099], lms),
    dot([0.0259040371, 0.7827717662, -0.808675766], lms),
  ];
}

const apart = (a: Vec, b: Vec) => 100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The two colours most alike, over everyone in `visions`. */
function closest(colours: Record<string, Vec>, visions: readonly string[]) {
  let least = { distance: Infinity, pair: "" };
  const names = Object.keys(colours);
  for (const vision of visions) {
    for (const [k, a] of names.entries()) {
      for (const b of names.slice(k + 1)) {
        const distance = apart(seen(colours[a]!, vision), seen(colours[b]!, vision));
        if (distance < least.distance) least = { distance, pair: `${a}/${b} (${vision})` };
      }
    }
  }
  return least;
}

const text = (names: readonly string[]) =>
  Object.fromEntries(names.map((name) => [name, TEXT[name]!.colours]));
const GROUPS: Record<string, Record<string, Colours>> = {
  sharpness: SHARPNESS,
  items: ITEMS,
  rarity: RARITY,
  "damage numbers": text(TEXT_GROUPS.damage),
  "rarity text": text(TEXT_GROUPS.rarity),
};
/** The least contrast with black: the sharpness bar's background, and near the windows'. */
const CONTRAST: Record<string, number> = {
  sharpness: 3,
  items: 4,
  rarity: 4,
  "damage numbers": 4.5,
  "rarity text": 4.5,
};

for (const setting of [1, 2] as const) {
  for (const [name, group] of Object.entries(GROUPS)) {
    test(`${COLOUR_BLIND_MODES[setting]}: no two ${name} colours look alike`, () => {
      const of = (k: number) =>
        Object.fromEntries(Object.entries(group).map(([n, c]) => [n, channels(c[k]!)]));
      const { distance, pair } = closest(of(setting), SEEN_BY[setting]);
      assert.ok(distance >= 12, `${pair}: ${distance.toFixed(1)}`);
      assert.ok(distance > closest(of(0), SEEN_BY[setting]).distance, "better than the game's");
    });
  }

  for (const [name, least] of Object.entries(CONTRAST)) {
    test(`${COLOUR_BLIND_MODES[setting]}: every ${name} colour shows on a dark background`, () => {
      for (const [colour, sets] of Object.entries(GROUPS[name]!)) {
        for (const vision of SEEN_BY[setting]) {
          const ratio = contrast(channels(sets[setting]), vision);
          // The game's blue for water is too dark to reach it and stay blue: no darker than that.
          const needs = Math.min(
            least,
            colour === "blue" ? contrast(channels(sets[0]), vision) : least,
          );
          assert.ok(
            ratio >= needs,
            `${colour} (${vision}): ${ratio.toFixed(2)} of ${needs.toFixed(2)}`,
          );
        }
      }
    });
  }

  test(`${COLOUR_BLIND_MODES[setting]}: the area map's nodes can be told apart`, () => {
    const { distance, pair } = closest(
      COLOUR_BLIND_MARKERS[COLOUR_BLIND_MODES[setting]!],
      SEEN_BY[setting],
    );
    assert.ok(distance >= 12, `${pair}: ${distance.toFixed(1)}`);
  });
}

test("the reward categories' tints can be told apart over the game's black cells", () => {
  const source = readFileSync(new URL("../blob/reward-colors.c", import.meta.url), "utf8");
  const tints = /tints\[3\]\[6\]\[3\] = \{(.*?)\n\};/s.exec(source)![1]!;
  const alpha = Number(/TINT_ALPHA (0x\w+)/.exec(source)![1]) / 255;
  const bytes = [...tints.matchAll(/\{(\w+), (\w+), (\w+)\}/g)].map(
    (m) => [1, 2, 3].map((k) => Number(m[k]) * alpha) as unknown as Vec,
  );
  assert.equal(bytes.length, 18);
  for (const setting of [1, 2] as const) {
    const of = (k: number) => Object.fromEntries(bytes.slice(k * 6 + 1, k * 6 + 6).entries());
    const { distance, pair } = closest(of(setting), SEEN_BY[setting]);
    assert.ok(distance >= 8, `${pair}: ${distance.toFixed(1)}`);
  }
});

// --- Finding the game's tables ---

const VADDR = 0x08804000;
const CODE = 0x100;
const SIZE = 0x10000;
const PRINTER_GLOBAL = 0x08a631a8;
const AT = {
  setters: VADDR + 0x2000,
  fill: VADDR + 0x2400,
  window: VADDR + 0x2800,
  itemIcon: VADDR + 0x2c00,
  equipmentIcon: VADDR + 0x3000,
  print: VADDR + 0x3400,
  pad: VADDR + 0x3800,
  textColour: VADDR + 0x3c00,
  text: VADDR + 0x5000,
  sharpness: VADDR + 0x5100,
  glow: VADDR + 0x5200,
  items: VADDR + 0x5300,
  rarity: VADDR + 0x5400,
};

function eboot(change: (elf: Buffer) => void = () => {}): Buffer {
  const elf = Buffer.alloc(CODE + SIZE);
  elf.writeUInt32LE(0x464c457f, 0);
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt16LE(1, 0x2c);
  elf.writeUInt32LE(1, 0x34);
  elf.writeUInt32LE(CODE, 0x38);
  elf.writeUInt32LE(VADDR, 0x3c);
  elf.writeUInt32LE(SIZE, 0x44);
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
  put(AT.textColour, TEXT_COLOUR_SIGNATURE);
  for (const [name, table] of Object.entries(TABLES)) {
    Buffer.from(table.bytes, "hex").copy(elf, CODE + AT[name as keyof typeof TABLES] - VADDR);
  }
  change(elf);
  return elf;
}

const find = (elf: Buffer, setting = COLOUR_BLIND_MODES[0]!) =>
  findColourBlind(
    elf,
    { segment: codeSegment(elf)!, pad: AT.pad } as unknown as HookSites,
    setting,
  );

test("an EBOOT whose colours or text code aren't the game's is left out", () => {
  const items = eboot((elf) => elf.writeUInt8(1, CODE + AT.items - VADDR));
  assert.match(String(find(items)), /items colours don't match/);
  // Twice: which one the game reads isn't known.
  const twice = eboot((elf) =>
    Buffer.from(TABLES.glow.bytes, "hex").copy(elf, CODE + AT.glow + 0x40 - VADDR),
  );
  assert.match(String(find(twice)), /glow colours don't match/);
  const setter = eboot((elf) => elf.writeUInt32LE(0, CODE + AT.textColour - VADDR));
  assert.match(String(find(setter)), /text colours don't match/);
});

test("without the game's sharpness routine there's no letter, and the report says so", () => {
  const found = find(eboot(), "redGreen"); // which hasn't got it
  assert.ok(typeof found !== "string", String(found));
  assert.equal(found.letter, false);
  const notes = (letter: boolean) =>
    colourBlindReport("redGreen", { letter, inGame: true }).notes.join(" ");
  assert.match(notes(false), /no sharpness letter/);
  assert.match(notes(true), /a letter beside the blade gives its sharpness/);
});

// --- The blob ---

const BLOB = 0x09d65500;
const SAVE = 0x09200000;
const HUD = 0x09300000;
const HUNTER = 0x09310000;
const PRINTER = 0x09320000;
const LEVEL = 0x09330000;
const PRINTED = 0x09340000;
/** `colour_blind` in the save: `struct rf_save_data` (`blob/rf.h`). */
const CHOICE = SAVE + 0x666e0 + 2132;

function setup(setting = COLOUR_BLIND_MODES[0]!, chosen = 0) {
  const elf = eboot();
  const found = find(elf, setting);
  assert.ok(typeof found !== "string", String(found));
  const level = Buffer.alloc(4);
  level.writeUInt32LE(LEVEL);
  const blob = linkBlob(
    [...decodeObjects(RUNTIME_OBJECTS), ...colourBlindObjects()],
    BLOB,
    found.externs,
    undefined,
    { ...found.data, rf_colour_level_fn: level },
  );
  const cpu = new Cpu();
  cpu.write(VADDR, elf.subarray(CODE));
  cpu.write(BLOB, blob.image);
  cpu.fill(SAVE, 0x6af40, 0);
  cpu.fill(HUD, 0x2000, 0);
  cpu.fill(HUNTER, 0x2000, 0);
  cpu.fill(PRINTER, 0x400, 0);
  cpu.setU32(PRINTER_GLOBAL, PRINTER);
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU8(HUNTER + 0x4e9, 5);
  cpu.load(LEVEL, [0x03e00008, 0x00a01021]); // jr ra; move v0, a1: the sharpness is its level
  cpu.setU32(SAVE + 0x666e0 + 4, 0x31534652); // an older save's data
  cpu.setU8(CHOICE, chosen);
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  return { cpu, hook: (n: number) => cpu.call(blob.symbols.get(`rf_hook${n}`)!, [HUD]) };
}

const tableOf = (cpu: Cpu, name: keyof typeof TABLES) =>
  cpu.bytes(AT[name], TABLES[name].bytes.length / 2).toString("hex");

test("off, the game's tables are as they were", () => {
  const { cpu } = setup();
  for (const name of Object.keys(TABLES) as (keyof typeof TABLES)[]) {
    assert.equal(tableOf(cpu, name), TABLES[name].bytes, name);
  }
});

test("a setting's colours go in the tables and the printer, in each one's byte order", () => {
  const { cpu } = setup("redGreen");
  assert.equal(cpu.bytes(AT.sharpness, 4).toString("hex"), "633db8ff"); // blue first
  assert.equal(cpu.bytes(AT.glow + 16, 4).toString("hex"), "3855c2ff"); // red first
  assert.equal(cpu.bytes(AT.glow, 12).toString("hex"), TABLES.glow.bytes.slice(0, 24));
  assert.equal(cpu.bytes(AT.items + 40, 4).toString("hex"), "7c788501"); // grey, after the gap
  assert.equal(cpu.bytes(AT.rarity + 4, 4).toString("hex"), "b0cb9400");
  assert.equal(cpu.bytes(AT.text + 16, 4).toString("hex"), "e8de69ff"); // ~C04
  assert.equal(cpu.bytes(PRINTER + 0x168 + 16, 4).toString("hex"), "69dee800");
  // ~C05, the game's highlight, stays.
  assert.equal(cpu.bytes(AT.text + 20, 4).toString("hex"), "50ffffff");
});

test("the save's choice overrides the disc's, and off puts the game's colours back", () => {
  assert.equal(tableOf(setup("off", 3).cpu, "sharpness").slice(0, 8), "3c27abff");
  const { cpu } = setup("redGreen", 1);
  for (const name of Object.keys(TABLES) as (keyof typeof TABLES)[]) {
    assert.equal(tableOf(cpu, name), TABLES[name].bytes, name);
  }
});

/** The letter a HUD frame prints, "" for none. */
function letter({ cpu, hook }: ReturnType<typeof setup>): string {
  cpu.fill(PRINTED, 8, 0);
  cpu.load(AT.fill, [0x03e00008, 0]); // jr ra
  // Keeps the letter (t0) and its x (a1): lui v0; lbu v1, 0(t0); sb v1, 0(v0); jr ra; sw a1, 4(v0)
  cpu.load(AT.print, [0x3c020934, 0x91030000, 0xa0430000, 0x03e00008, 0xac450004]);
  hook(1);
  const printed = cpu.string(PRINTED);
  if (printed) assert.equal(cpu.u32(PRINTED + 4), 107);
  return printed;
}

test("in a quest the blade has its sharpness's letter, for a Blademaster with the setting on", () => {
  for (const [level, expected] of [..."ROYGBWP"].entries()) {
    const s = setup("blueYellow");
    s.cpu.setU16(HUNTER + 0x10f2, level);
    assert.equal(letter(s), expected);
  }
  assert.equal(letter(setup()), "");
  const gunner = setup("redGreen");
  gunner.cpu.setU8(HUNTER + 0x4e9, 1);
  assert.equal(letter(gunner), "");
  const hidden = setup("redGreen");
  hidden.cpu.setU32(HUD + 0x1194, 0x10);
  assert.equal(letter(hidden), "");
});
