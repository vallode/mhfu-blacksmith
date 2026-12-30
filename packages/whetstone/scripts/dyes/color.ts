/** Color for the armor dyes: OKLab, a texture's palette, and the colors the game's own armor uses. */

/** Lightness 0 to 1, then green to red and blue to yellow. */
export type Lab = readonly [number, number, number];
export type Rgb = readonly [number, number, number];

const linear = (v: number) => {
  const x = v / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};
const gamma = (v: number) => {
  const x = Math.max(0, Math.min(1, v));
  return 255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
};

export function toLab([red, green, blue]: Rgb): Lab {
  const [r, g, b] = [linear(red), linear(green), linear(blue)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function unlab(L: number, a: number, b: number): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** Out of the screen's range, a color gives up saturation, never brightness. */
export function toRgb([L, a, b]: Lab): Rgb {
  for (let i = 0, keep = 1; i < 20; i++, keep *= 0.9) {
    const c = unlab(L, a * keep, b * keep);
    if (c.every((v) => v >= -0.002 && v <= 1.002)) return c.map(gamma) as unknown as Rgb;
  }
  return unlab(L, 0, 0).map(gamma) as unknown as Rgb;
}

/** A hue, in degrees. */
export const hueOf = (a: number, b: number) => (Math.atan2(b, a) * 180) / Math.PI;
/** How far apart two hues are, 0 to 180. */
export const hueApart = (x: number, y: number) =>
  Math.abs(((((x - y + 540) % 360) + 360) % 360) - 180);

export const clamp = (x: number, low = 0, high = 1) => Math.max(low, Math.min(high, x));
export const smoothstep = (x: number, from: number, to: number) => {
  const t = clamp((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};

/** 256 colors, and how many of the texture's 64 x 64 texels use each. */
export interface Palette {
  rgb: readonly Rgb[];
  uses: readonly number[];
}

/** An armor texture: its palette, and its texels in reading order. */
export interface Texture {
  palette: Palette;
  texels: Uint8Array;
}

export const SIDE = 64;
export const TEXELS = SIDE * SIDE;
export const COLORS = 256;
const PIXELS_AT = 0x30;
const PALETTE_AT = PIXELS_AT + TEXELS + 0x10;
const FORMAT_8888 = 3;

/** An armor model's `.TMH`: they all hold one 64 x 64 picture of 256 colors, 5551 or 8888. */
export function readTexture(tmh: Buffer): Texture {
  const stored = tmh.subarray(PIXELS_AT, PIXELS_AT + TEXELS);
  let texels: Uint8Array = stored;
  if (tmh.readUInt32LE(0x24) === 1) {
    // Swizzled: blocks of 16 x 8, one after the other.
    texels = new Uint8Array(TEXELS);
    let from = 0;
    for (let y = 0; y < SIDE; y += 8)
      for (let x = 0; x < SIDE; x += 16)
        for (let row = 0; row < 8; row++, from += 16)
          texels.set(stored.subarray(from, from + 16), (y + row) * SIDE + x);
  }
  const wide = tmh.readUInt32LE(PIXELS_AT + TEXELS + 8) === FORMAT_8888;
  const rgb = Array.from({ length: COLORS }, (_, i): Rgb => {
    if (wide) {
      const at = PALETTE_AT + i * 4;
      return [tmh[at]!, tmh[at + 1]!, tmh[at + 2]!];
    }
    const c = tmh.readUInt16LE(PALETTE_AT + i * 2);
    return [0, 5, 10].map((s) => (((c >> s) & 31) * 255) / 31) as unknown as Rgb;
  });
  const uses = Array<number>(COLORS).fill(0);
  for (const i of stored) uses[i]!++;
  return { palette: { rgb, uses }, texels };
}

/** The dyes' hues in OKLab, in the order the game lists them; white and black come after. */
export const HUES = {
  Red: 27,
  Orange: 55,
  Yellow: 88,
  Green: 140,
  Teal: 195,
  Blue: 258,
  Purple: 305,
  Pink: 350,
} as const;
export type Hue = keyof typeof HUES;
export const HUE_NAMES = Object.keys(HUES) as Hue[];
/**
 * A dye's number is its place here; 0 leaves the piece as it was. Saves and
 * other hunters' discs hold the numbers: add at the end, never between.
 */
export const DYES = [
  "Original",
  "Red",
  "Orange",
  "Yellow",
  "Green",
  "Teal",
  "Blue",
  "Purple",
  "Pink",
  "White",
  "Black",
] as const;
export type Dye = (typeof DYES)[number];

/** Each hue's a and b at lightness 0, 0.1 … 1. */
export type Ramps = Record<Hue, readonly (readonly [number, number])[]>;
export const RAMP_STEPS = 11;

/**
 * The most degrees these hues' ramps may stray from the dye's own hue. The
 * game's orange armor is mostly red-brown leather and its red goes orange in
 * the light, which made the two dyes one on gray armor; its teal is half blue.
 * Red keeps some of that: without it, its light shades are pink.
 */
const MOST_DRIFT: Partial<Record<Hue, number>> = { Red: 10, Orange: 5, Teal: 5 };
/** The game has little teal armor, nearly gray: it gets this much of what the other hues have, at least. */
const FAINT: Hue = "Teal";
const FAINT_LEAST = 0.55;

/** The learned ramps, with the hues above kept to their own. */
function tuneRamps(ramps: Ramps): Ramps {
  const usual = Array.from({ length: RAMP_STEPS }, (_, i) => {
    const others = HUE_NAMES.filter((h) => h !== FAINT).map((h) => Math.hypot(...ramps[h][i]!));
    return others.sort((x, y) => x - y)[others.length >> 1]!;
  });
  const out = { ...ramps };
  for (const [h, most] of Object.entries(MOST_DRIFT) as [Hue, number][])
    out[h] = ramps[h].map(([a, b], i) => {
      const own = Math.hypot(a, b);
      const chroma = h === FAINT ? Math.max(own, FAINT_LEAST * usual[i]!) : own;
      const drift = own ? ((hueOf(a, b) - HUES[h] + 540) % 360) - 180 : 0;
      const hue = ((HUES[h] + clamp(drift, -most, most)) * Math.PI) / 180;
      return [chroma * Math.cos(hue), chroma * Math.sin(hue)];
    });
  return out;
}

/**
 * The colors the game's own armor of each hue has, dark to light, which keep
 * a dye from looking brighter than the rest of the game; Red, Orange and Teal
 * are then tuned (`tuneRamps`).
 */
export function learnRamps(palettes: Iterable<Palette>): Ramps {
  const sums = Object.fromEntries(
    HUE_NAMES.map((h) => [h, Array.from({ length: RAMP_STEPS }, () => [0, 0, 0])]),
  ) as Record<Hue, number[][]>;
  for (const { rgb, uses } of palettes) {
    const labs = rgb.map(toLab);
    let [n, x, y] = [0, 0, 0];
    labs.forEach((l, i) => {
      n += uses[i]!;
      x += uses[i]! * l[1];
      y += uses[i]! * l[2];
    });
    const main = hueOf(x, y);
    if (Math.hypot(x / n, y / n) < 0.03) continue;
    for (const h of HUE_NAMES) {
      if (hueApart(main, HUES[h]) > 25) continue;
      labs.forEach((l, i) => {
        if (Math.hypot(l[1], l[2]) < 0.025 || hueApart(hueOf(l[1], l[2]), HUES[h]) > 40) return;
        const step = sums[h][Math.round(l[0] * 10)]!;
        step[0]! += uses[i]!;
        step[1]! += uses[i]! * l[1];
        step[2]! += uses[i]! * l[2];
      });
    }
  }
  const out = {} as Record<Hue, [number, number][]>;
  for (const h of HUE_NAMES) {
    const seen = sums[h].map((s) =>
      s[0]! > 300 ? ([s[1]! / s[0]!, s[2]! / s[0]!] as [number, number]) : null,
    );
    // A shade the game has too little of fades out from the nearest it has.
    out[h] = seen.map((step, i) => {
      if (step) return step;
      let away = 1;
      while (away < RAMP_STEPS && !seen[i - away] && !seen[i + away]) away++;
      const near = seen[i - away] ?? seen[i + away] ?? [0, 0];
      return [near[0] * 0.7 ** away, near[1] * 0.7 ** away];
    });
  }
  return tuneRamps(out);
}
