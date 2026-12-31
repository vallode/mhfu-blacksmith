/**
 * The dyes on layered armor and weapons (blob/dyes.c): the C against its reference
 * (scripts/dyes/recolor.ts), and the hunters' loaded pieces dyed, dyed again
 * and put back. The armor's own textures are the game's, so these are made up.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import {
  DYES,
  HUE_NAMES,
  HUES,
  hueApart,
  hueOf,
  RAMP_STEPS,
  learnRamps,
  toRgb,
  type Hue,
  type Palette,
  type Ramps,
  type Rgb,
} from "../scripts/dyes/color.js";
import { recolor } from "../scripts/dyes/recolor.js";
import { DYE_DATA } from "../src/dye-data.js";
import { dyeData, dyeFiles, dyesObjects } from "../src/patches/dyes.js";
import { bootBlob } from "./game.js";
import { Cpu } from "./mips-cpu.js";

const PIECES_GLOBAL = 0x08a62c5c;
const PIECES = 0x09400000;
const FLUSH = 0x08800100;
const DYED_PIECE = 0x08800200; // rf_wardrobe_dyed
const TMH = 0x09600000;
const data = Buffer.from(DYE_DATA, "base64");

/** `struct dye_data`'s parts. */
const RANGES = HUE_NAMES.length * RAMP_STEPS * 8;
const SPLITS = RANGES + (2 * 5 + 1) * 4;
/** A look's weapon, after its five parts: the same for both sexes. */
const WEAPON = 5;
const rangeOf = (sex: number, part: number) => (part === WEAPON ? 10 : sex * 5 + part);
const range = (sex: number, part: number) => {
  const at = RANGES + rangeOf(sex, part) * 4;
  return { first: data.readUInt16LE(at), count: data.readUInt16LE(at + 2) };
};
const models = range(0, WEAPON).first + range(0, WEAPON).count;
const MASKS = SPLITS + ((models + 1) & ~1) * 2;
const splitOf = (sex: number, part: number, model: number) => {
  const split = data.readUInt16LE(SPLITS + (range(sex, part).first + model) * 2);
  return split === 0xffff ? null : data.subarray(MASKS + split * 32, MASKS + split * 32 + 32);
};
const ramps = Object.fromEntries(
  HUE_NAMES.map((hue, h) => [
    hue,
    Array.from({ length: RAMP_STEPS }, (_, k) => [
      data.readFloatLE((h * RAMP_STEPS + k) * 8),
      data.readFloatLE((h * RAMP_STEPS + k) * 8 + 4),
    ]),
  ]),
) as unknown as Ramps;

/** The same colors every run. */
function random(seed: number) {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x80000000;
}
/** A palette of a leather and a metal in every shade, some grays and some strays; and a picture of it. */
function armor(seed: number, gray = false): { rgb5: Rgb[]; pixels: Buffer } {
  const next = random(seed);
  const tint = [next(), next(), next()];
  const rgb5 = Array.from({ length: 256 }, (_, i): Rgb => {
    const light = next() ** 1.5;
    const pick = i % 3 === 0 && !gray ? tint : [0.9, 0.9, 0.95];
    return pick.map((t) => Math.round(31 * light * (0.35 + 0.65 * t))) as unknown as Rgb;
  });
  const pixels = Buffer.from(
    Uint8Array.from({ length: 4096 }, () => Math.floor(256 * next() ** 2)),
  );
  return { rgb5, pixels };
}
const usesOf = (pixels: Buffer) => {
  const uses = Array<number>(256).fill(0);
  for (const i of pixels) uses[i]!++;
  return uses;
};

const files = dyeFiles("eu");
const file = (sex: number, part: number, model: number) =>
  files.readUInt16LE(rangeOf(sex, part) * 2) + model;

function boot() {
  const g = bootBlob({
    objects: dyesObjects(),
    externs: {
      rf_dye_pieces: PIECES_GLOBAL,
      rf_wardrobe_dyed: DYED_PIECE,
      sceKernelDcacheWritebackAll: FLUSH,
    },
    data: dyeData("eu"),
  });
  const { cpu } = g;
  let flushes = 0;
  cpu.native.set(FLUSH, () => (flushes++, 0));
  /** rf_dye_palette; the fifth argument goes on the stack. */
  const paint = (f: number, pixels: number, palette: number, wide: number, dye: number) => {
    cpu.reg[29] = Cpu.STACK - 0x100;
    cpu.setU32(cpu.reg[29] + 16, dye);
    return cpu.call(g.symbol("rf_dye_palette"), [f, pixels, palette, wide]);
  };
  return { g, cpu, paint, flushes: () => flushes };
}

for (const [wide, weapon] of [
  [false, false],
  [true, false],
  [false, true],
  [true, true],
] as const)
  test(`${weapon ? "a weapon's" : "an armor's"} palette of ${wide ? "24-bit" : "15-bit"} colors is dyed as the reference dyes it`, () => {
    const { cpu, paint } = boot();
    const [pixelsAt, paletteAt] = [0x09500000, 0x09502000];
    // Weapons, or the chest, of models with a split of both sides.
    const part = weapon ? WEAPON : 2;
    const picked = [];
    for (let model = 1; picked.length < 4; model += 37) {
      const split = splitOf(1, part, model);
      const bits = split && [...split].reduce((s, b) => s + b.toString(2).split("1").length - 1, 0);
      if (split && bits! > 60 && bits! < 200) picked.push({ model, split });
    }
    let worst = 0;
    picked.forEach(({ model, split }, k) => {
      const { rgb5, pixels } = armor(k + 1, k === 3);
      const colors = wide ? rgb5.map((c) => c.map((v) => v * 8 + 3) as unknown as Rgb) : rgb5;
      const palette: Palette = {
        rgb: wide ? colors : colors.map((c) => c.map((v) => (v * 255) / 31) as unknown as Rgb),
        uses: usesOf(pixels),
      };
      const isBody = (i: number) => ((split[i >> 3]! >> (i & 7)) & 1) === 1;
      for (let dye = 1; dye < DYES.length; dye++) {
        const dyes = weapon
          ? { body: 0, trim: dye }
          : { body: dye, trim: k % 2 ? (dye % 10) + 1 : 0 };
        cpu.write(pixelsAt, pixels);
        colors.forEach(([r, gr, b], i) => {
          if (wide) cpu.setU32(paletteAt + i * 4, ((0x55 << 24) | (b << 16) | (gr << 8) | r) >>> 0);
          else cpu.setU16(paletteAt + i * 2, (i & 1 ? 0x8000 : 0) | (b << 10) | (gr << 5) | r);
        });
        assert.equal(
          paint(
            file(1, part, model),
            pixelsAt,
            paletteAt,
            wide ? 1 : 0,
            dyes.body | (dyes.trim << 4),
          ),
          1,
        );
        const want = recolor(palette, isBody, dyes, ramps, weapon);
        colors.forEach((was, i) => {
          const v = wide ? cpu.u32(paletteAt + i * 4) : cpu.u16(paletteAt + i * 2);
          assert.equal(wide ? v >>> 24 : v >> 15, wide ? 0x55 : i & 1, "alpha stays");
          const got = [0, 1, 2].map((c) => (wide ? (v >> (c * 8)) & 255 : (v >> (c * 5)) & 31));
          if (!palette.uses[i]) return assert.deepEqual(got, [...was], "unused: left alone");
          got.forEach((c, n) => {
            const off = Math.abs(c - (want[i]![n]! * (wide ? 255 : 31)) / 255);
            worst = Math.max(worst, off);
          });
        });
      }
    });
    // Half a shade is rounding; the rest is the C's shorter math.
    assert.ok(worst < (wide ? 1.2 : 0.6), `off by ${worst}`);
  });

test("a file that isn't armor or a weapon, or a model no armor uses, is left alone", () => {
  const { paint } = boot();
  const dye = (f: number) => paint(f, TMH, TMH + 4096, 0, 1);
  assert.equal(dye(1), 0);
  assert.equal(dye(4000), 0);
  assert.equal(dye(file(0, WEAPON, 553)), 0, "past the last weapon");
  let unused = -1;
  for (let m = 0; m < range(0, 0).count && unused < 0; m++) if (!splitOf(0, 0, m)) unused = m;
  assert.equal(dye(file(0, 0, unused)), 0);
});

/** A loaded piece in a hunter's slot, as the game's object has it. */
function pieces() {
  const b = boot();
  const { cpu, g } = b;
  cpu.setU32(PIECES_GLOBAL, PIECES);
  const slotOf = (n: number, p: number) => n * 8 + [0, 2, 3, 4, 5, 6][p]!;
  /** What the Wardrobe says of a hunter's part. */
  const dyed = new Map<string, { dye: number; sex: number; models: [number, number] }>();
  cpu.native.set(DYED_PIECE, () => {
    const is = dyed.get(`${cpu.reg[4]},${cpu.reg[5]}`);
    if (!is) return 0;
    const out = cpu.reg[6]! >>> 0;
    [is.dye, is.sex, ...is.models].forEach((v, k) => cpu.setU32(out + k * 4, v));
    return 1;
  });
  const load = (n: number, p: number, f: number, seed: number, wide = false) => {
    const slot = slotOf(n, p);
    const pac = TMH + slot * 0x4000;
    const { rgb5, pixels } = armor(seed);
    cpu.write(pac, Buffer.alloc(0x1500));
    [2, 0x18, 8, 0x40, wide ? 0x1440 : 0x1240].forEach((v, k) => cpu.setU32(pac + k * 4, v));
    cpu.write(pac + 0x40, Buffer.from(".TMH0.14"));
    cpu.setU32(pac + 0x40 + 0x1038, wide ? 3 : 1);
    cpu.write(pac + 0x40 + 0x30, pixels);
    rgb5.forEach(([r, gr, bl], i) => {
      const at = pac + 0x40 + 0x1040;
      if (wide) cpu.setU32(at + i * 4, ((0xff << 24) | (bl << 19) | (gr << 11) | (r << 3)) >>> 0);
      else cpu.setU16(at + i * 2, 0x8000 | (bl << 10) | (gr << 5) | r);
    });
    cpu.setU8(PIECES + 0x803d8 + slot, 3);
    cpu.setU32(PIECES + 0x80258 + slot * 4, pac);
    cpu.setU16(PIECES + 0x80408 + slot * 2, f);
  };
  const colors = (n: number, p: number, bytes = 512) =>
    cpu.bytes(TMH + slotOf(n, p) * 0x4000 + 0x40 + 0x1040, bytes).toString("hex");
  const frame = () => cpu.call(g.symbol("rf_dyes_frame"), []);
  return { ...b, dyed, load, colors, frame, slotOf };
}

test("a hunter's piece takes its dye once it's loaded, another from its own colors, and has them back at the end", () => {
  const b = pieces();
  const model = range(1, 2).count - 1;
  b.load(1, 2, file(1, 2, model), 5);
  const own = b.colors(1, 2);
  b.frame();
  assert.equal(b.colors(1, 2), own, "no dye");
  b.dyed.set("1,2", { dye: 0x06, sex: 1, models: [0xffff, model] });
  b.cpu.setU8(PIECES + 0x803d8 + b.slotOf(1, 2), 1);
  b.frame();
  assert.equal(b.colors(1, 2), own, "still being read");
  b.cpu.setU8(PIECES + 0x803d8 + b.slotOf(1, 2), 3);
  b.frame();
  const blue = b.colors(1, 2);
  assert.notEqual(blue, own);
  assert.equal(b.flushes(), 1);
  b.frame();
  assert.equal(b.colors(1, 2), blue);
  assert.equal(b.flushes(), 1, "done once");
  b.dyed.set("1,2", { dye: 0x01, sex: 1, models: [model, model] });
  b.frame();
  const red = b.colors(1, 2);
  b.dyed.set("1,2", { dye: 0x06, sex: 1, models: [model, model] });
  b.frame();
  assert.equal(b.colors(1, 2), blue, "from its own colors, not from red");
  assert.notEqual(red, blue);
  b.dyed.clear();
  b.frame();
  assert.equal(b.colors(1, 2), own);
});

test("a piece of 24-bit colors is dyed again from all of its own, and has them all back", () => {
  const b = pieces();
  const colors = () => b.colors(1, 2, 1024);
  const wear = (dye: number) => {
    b.dyed.set("1,2", { dye, sex: 1, models: [20, 20] });
    b.frame();
    return colors();
  };
  b.load(1, 2, file(1, 2, 20), 5, true);
  const own = colors();
  const blue = wear(0x66);
  assert.notEqual(blue.slice(0, 1024), own.slice(0, 1024));
  assert.notEqual(blue.slice(1024), own.slice(1024), "the second half too");
  assert.notEqual(wear(0x11), blue);
  assert.equal(wear(0x66), blue);
  b.dyed.clear();
  b.frame();
  assert.equal(colors(), own);
});

test("a model with no split is left alone, and holds nothing up", () => {
  const b = pieces();
  let bare = 1;
  while (splitOf(0, 0, bare)) bare++;
  for (const n of [0, 1]) {
    b.load(n, 0, file(0, 0, bare), 5);
    b.dyed.set(`${n},0`, { dye: 0x01, sex: 0, models: [bare, bare] });
  }
  const own = b.colors(0, 0);
  b.frame();
  assert.equal(b.colors(0, 0), own);
  assert.equal(b.flushes(), 0, "nothing written, so nothing tried again each frame");
  b.load(2, 0, file(0, 0, 20), 6);
  const other = b.colors(2, 0);
  b.dyed.set("2,0", { dye: 0x11, sex: 0, models: [20, 20] });
  b.frame();
  assert.notEqual(b.colors(2, 0), other);
});

test("a piece the site leaves out has a split too: the women's Pink Metal Boots", () => {
  assert.ok(splitOf(1, 0, 6));
});

test("a hunter's weapon takes its dye, the first model too, whichever the hunter's sex", () => {
  for (const [sex, model] of [
    [0, 0],
    [1, 552],
  ] as const) {
    const b = pieces();
    b.load(2, WEAPON, file(sex, WEAPON, model), 5);
    const own = b.colors(2, WEAPON);
    b.dyed.set(`2,${WEAPON}`, { dye: 0x30, sex, models: [model, model] });
    b.frame();
    assert.notEqual(b.colors(2, WEAPON), own);
    b.dyed.set(`2,${WEAPON}`, { dye: 0x30, sex, models: [7, 7] });
    b.frame();
    assert.equal(b.colors(2, WEAPON), own, "a shop's preview of another");
  }
});

test("a hue's missing shades fade from the nearest the game has, evenly", () => {
  // A red in one shade only.
  const rgb = Array.from({ length: 256 }, (): Rgb => [170, 70, 60]);
  const { Red } = learnRamps([{ rgb, uses: Array<number>(256).fill(16) }]);
  const chroma = Red.map(([x, y]) => Math.hypot(x, y));
  const at = chroma.indexOf(Math.max(...chroma));
  chroma.forEach((c, i) => {
    const want = chroma[at]! * 0.7 ** Math.abs(i - at);
    assert.ok(Math.abs(c - want) < 1e-9, `${i}: ${c}, not ${want}`);
  });
});

test("learning the ramps holds Red, Orange and Teal to their hue, and lifts a gray Teal", () => {
  // One color a palette, all as light: a red-orange, a gray blue-teal, and the other hues as they are.
  const flat = (hue: number, chroma: number): Palette => {
    const at = (hue * Math.PI) / 180;
    const c = toRgb([0.5, chroma * Math.cos(at), chroma * Math.sin(at)]);
    return { rgb: Array.from({ length: 256 }, () => c), uses: Array<number>(256).fill(16) };
  };
  const others = [HUES.Yellow, HUES.Green, HUES.Blue, HUES.Purple, HUES.Pink];
  const learned = learnRamps([
    flat(45, 0.08),
    flat(215, 0.032),
    ...others.map((h) => flat(h, 0.08)),
  ]);
  const near = (hue: Hue, angle: number, chroma: number) => {
    const [a, b] = learned[hue][5]!;
    assert.ok(hueApart(hueOf(a, b), angle) < 0.5, `${hue}: ${hueOf(a, b)}, not ${angle}`);
    assert.ok(Math.abs(Math.hypot(a, b) - chroma) < 1e-3, `${hue}: ${Math.hypot(a, b)}`);
  };
  near("Red", HUES.Red + 10, 0.08);
  near("Orange", HUES.Orange - 5, 0.08);
  near("Teal", HUES.Teal + 5, 0.08 * 0.55);
  near("Blue", HUES.Blue, 0.08);
});

test("Red, Orange and Teal keep to their own hue, and Teal isn't gray beside the others", () => {
  const chroma = (hue: Hue, i: number) => Math.hypot(...ramps[hue][i]!);
  for (let i = 0; i < RAMP_STEPS; i++) {
    for (const [hue, most] of [
      ["Red", 10],
      ["Orange", 5],
      ["Teal", 5],
    ] as const) {
      const [a, b] = ramps[hue][i]!;
      assert.ok(hueApart(hueOf(a, b), HUES[hue]) < most + 0.01, `${hue} at ${i}: ${hueOf(a, b)}`);
    }
    const others = HUE_NAMES.filter((h) => h !== "Teal").map((h) => chroma(h, i));
    const middle = others.sort((x, y) => x - y)[3]!;
    assert.ok(chroma("Teal", i) > middle * 0.549, `Teal at ${i}`);
  }
});

test("a piece the hunter isn't drawn in, as a shop's preview, isn't dyed", () => {
  const b = pieces();
  b.load(0, 0, file(1, 0, 20), 7);
  const own = b.colors(0, 0);
  b.dyed.set("0,0", { dye: 0x66, sex: 1, models: [21, 21] });
  b.frame();
  assert.equal(b.colors(0, 0), own);
});

test("all 24 pieces of 4 hunters are dyed and go back, also after a piece is read over a dyed one", () => {
  const b = pieces();
  const own: string[] = [];
  for (let k = 0; k < 24; k++) {
    const [hunter, p] = [Math.floor(k / 6), k % 6];
    b.load(hunter, p, file(0, p, 30), 100 + k);
    own.push(b.colors(hunter, p));
    b.dyed.set(`${hunter},${p}`, { dye: 0x90, sex: 0, models: [30, 30] });
  }
  const dyedNow = () =>
    own.filter((colors, k) => b.colors(Math.floor(k / 6), k % 6) !== colors).length;
  b.frame();
  assert.equal(dyedNow(), 2, "two a frame");
  for (let k = 0; k < 11; k++) b.frame();
  assert.equal(dyedNow(), 24);
  b.load(2, 3, file(0, 3, 31), 999); // another piece in its place
  const other = b.colors(2, 3);
  b.dyed.set("2,3", { dye: 0x06, sex: 0, models: [31, 31] });
  b.frame();
  assert.notEqual(b.colors(2, 3), other);
  b.dyed.clear();
  b.frame();
  own[2 * 6 + 3] = other;
  own.forEach((colors, k) => assert.equal(b.colors(Math.floor(k / 6), k % 6), colors, `${k}`));
});

test("every model with a split is its armor's or weapon's file, in the order the disc has them, on each region", () => {
  for (const region of ["eu", "us", "jp"] as const) {
    const names = loadFileList(region);
    const first = dyeFiles(region);
    ["m", "f"].forEach((sex, s) =>
      ["reg", "hair", "body", "arm", "wst"].forEach((folder, p) => {
        for (let model = 1; model < range(s, p).count; model++) {
          if (!splitOf(s, p, model)) continue;
          const name = `player/${sex}/${folder}/${sex}_${folder}${String(model).padStart(3, "0")}.pac`;
          assert.equal(names.get(first.readUInt16LE((s * 5 + p) * 2) + model), name);
        }
      }),
    );
    for (let model = 0; model < range(0, WEAPON).count; model++) {
      assert.ok(splitOf(0, WEAPON, model), `weapon ${model}`);
      const at = first.readUInt16LE(rangeOf(0, WEAPON) * 2) + model;
      assert.equal(names.get(at), `weapon/we${String(model).padStart(3, "0")}.pac`);
    }
  }
});
