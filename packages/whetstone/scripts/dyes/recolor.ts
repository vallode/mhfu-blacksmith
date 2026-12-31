/**
 * A palette dyed: what `blob/dyes.c` does in the game, for the tuning page and
 * the test that holds the two together. Change both.
 */
import {
  clamp,
  DYES,
  HUES,
  hueOf,
  RAMP_STEPS,
  smoothstep,
  toLab,
  toRgb,
  type Dye,
  type Hue,
  type Lab,
  type Palette,
  type Ramps,
  type Rgb,
} from "./color.js";

/**
 * What a palette says of the piece, before any dye: all of an armor's, and a
 * weapon's trim alone, which is all that's dyed of it. Against the body's hue
 * a trim of another strayed so far that red came out yellow or purple.
 */
function measure({ rgb, uses }: Palette, isBody: (i: number) => boolean, weapon: boolean) {
  const labs = rgb.map(toLab);
  let [n, a, b, chroma] = [0, 0, 0, 0];
  labs.forEach((l, i) => {
    if (weapon && isBody(i)) return;
    const c = Math.hypot(l[1], l[2]);
    n += uses[i]!;
    chroma += uses[i]! * c;
    a += uses[i]! * c * l[1];
    b += uses[i]! * c * l[2];
  });
  chroma /= n || 1;
  // The middle lightness of a side; deep shadow says little of it.
  const middle = (side: boolean) => {
    const lit = labs
      .map((l, i) => {
        const weight = isBody(i) === side ? uses[i]! : 0;
        return [l[0], weight * (0.2 + 0.8 * smoothstep(l[0], 0.13, 0.3))] as const;
      })
      .sort((p, q) => p[0] - q[0]);
    const half = lit.reduce((s, x) => s + x[1], 0) / 2;
    let sum = 0;
    for (const [L, w] of lit) {
      sum += w;
      if (half > 0 && sum >= half) return clamp(L, 0.12, 0.95);
    }
    return 0.4;
  };
  return {
    labs,
    chroma,
    main: hueOf(a, b),
    middle: [middle(false), middle(true)] as const,
    stray: weapon ? WEAPON_STRAY : STRAY,
  };
}

/** White and black: the same piece in more or less light, every shade in its place. */
const pale = (L: number, middle: number) => {
  const x = Math.max(middle, 0.64) * Math.sqrt(L / middle);
  return x < 0.8 ? x : 0.8 + 0.17 * (1 - Math.exp(-(x - 0.8) / 0.17));
};
const deep = (L: number, middle: number) =>
  Math.min(L, Math.min(middle, 0.25) * (L / middle) ** 0.85);

/** How far a stray hue keeps from the dye's: the piece's own differences, toned down. */
const STRAY = 0.4;
/** A weapon's trim is often several colors far apart, and all of it is to be the one picked. */
const WEAPON_STRAY = 0.15;

function dyed(
  [L, a, b]: Lab,
  dye: Dye,
  middle: number,
  piece: { chroma: number; main: number; stray: number },
  ramps: Ramps,
): Lab {
  if (dye === "White") return [pale(L, middle), a * 0.18 + 0.002, b * 0.18 + 0.004];
  if (dye === "Black") return [deep(L, middle), a * 0.15, b * 0.15 - 0.006];
  const chroma = Math.hypot(a, b);
  // The hue's color at this lightness, learned from the game's armor, stronger where the piece's own is.
  const at = clamp(L, 0, 0.999) * (RAMP_STEPS - 1);
  const [low, part] = [Math.floor(at), at % 1];
  const ramp = ramps[dye as Hue];
  const strength = 0.9 * clamp(0.55 + (0.45 * chroma) / Math.max(0.02, piece.chroma), 0.5, 1.15);
  const own = [0, 1].map(
    (k) => (ramp[low]![k]! * (1 - part) + ramp[low + 1]![k]! * part) * strength,
  );
  // The piece's own color, turned to the dye's hue.
  const stray = ((((hueOf(a, b) - piece.main + 540) % 360) + 360) % 360) - 180;
  const turned = ((HUES[dye as Hue] + stray * piece.stray) * Math.PI) / 180;
  // Turning does for a piece that has color; a gray one takes the game's.
  const w = smoothstep(piece.chroma, 0.022, 0.05);
  return [
    L,
    chroma * Math.cos(turned) * w + own[0]! * (1 - w),
    chroma * Math.sin(turned) * w + own[1]! * (1 - w),
  ];
}

/** `palette` with a dye on its body and one on its trim (`DYES`' numbers, 0 for none). A `weapon` has only the trim's. */
export function recolor(
  palette: Palette,
  isBody: (i: number) => boolean,
  dyes: { body: number; trim: number },
  ramps: Ramps,
  weapon = false,
): Rgb[] {
  const piece = measure(palette, isBody, weapon);
  return palette.rgb.map((rgb, i) => {
    const side = isBody(i);
    const dye = DYES[side ? dyes.body : dyes.trim]!;
    if (dye === "Original") return rgb;
    return toRgb(dyed(piece.labs[i]!, dye, piece.middle[side ? 1 : 0], piece, ramps));
  });
}
