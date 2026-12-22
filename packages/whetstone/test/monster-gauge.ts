/**
 * A monster's health gauge (`blob/monster-gauge.h`) as the HUD's routines are
 * asked to draw it, for the two features that do: monster health and Vitals.
 */
import type { Cpu } from "./mips-cpu.js";

export interface Draw {
  what: "frame" | "fill" | "sprite";
  x: number;
  y: number;
  w: number;
  h: number;
  /** A fill's colour. */
  colour?: number[];
  /** A frame's index in the HUD's sprite table, or the record a sprite is read from. */
  sprite?: number | number[];
}

export const RED = [0xc0, 0x10, 0x10];
export const YELLOW = [0xf0, 0xf0, 0x00];
/** The HUD's gold crown (sprite 32) as the stretching routine reads it. */
export const GOLD = [232, 52, 16, 12, -0x7fff, 0];

/** Records what the HUD's frame, fill and stretched-sprite routines draw into `draws`. */
export function recordGauges(
  cpu: Cpu,
  at: { frame: number; fill: number; sprite: number; sprites: number },
  draws: Draw[],
) {
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  const box = () => ({ x: arg(1), y: arg(2), w: arg(3), h: arg(4) });
  cpu.native.set(at.frame, () => (draws.push({ what: "frame", ...box(), sprite: arg(5) }), 0));
  cpu.native.set(
    at.fill,
    () => (draws.push({ what: "fill", ...box(), colour: [arg(5), arg(6), arg(7)] }), 0),
  );
  // The stretching sprite routine reads its record as the game does: table + index × 12.
  cpu.native.set(at.sprite, () => {
    const record = (at.sprites + Math.imul(cpu.reg[9]!, 12)) >>> 0;
    const sprite = [0, 2, 4, 6, 8, 10].map((k) => (cpu.u16(record + k) << 16) >> 16);
    draws.push({ what: "sprite", ...box(), sprite });
    return 0;
  });
}

/** Every draw of a gauge at `y` with `w` pixels of health. */
export function gauge(y: number, w: number, { crown = false } = {}): Draw[] {
  const sprite = (
    x: number,
    dy: number,
    w: number,
    h: number,
    u: number,
    v: number,
    uw = w,
    vh = h,
  ): Draw => ({ what: "sprite", x, y: y + dy, w, h, sprite: [u, v, uw, vh, -0x7fff, 0] });
  const fill = (x: number, dy: number, w: number, h: number, colour: number[]): Draw => ({
    what: "fill",
    x,
    y: y + dy,
    w,
    h,
    colour,
  });
  const peg = (x: number) => [
    fill(x, 3, 4, 6, [0, 0, 0]),
    fill(x + 1, 2, 2, 8, [0x84, 0x54, 0x2d]),
    fill(x + 1, 5, 2, 3, [0xac, 0x6e, 0x38]),
  ];
  return [
    // The health bar's frame, teeth up, and the stamina bar's, teeth down.
    { what: "frame", x: 96, y, w: 288, h: 7, sprite: 3 },
    { what: "frame", x: 96, y: y + 4, w: 288, h: 8, sprite: 4 },
    // Left cap: the stamina bar's feathers and eye, mirrored (negative width).
    sprite(72, 3, 10, 7, 76, 44, -10, 7),
    sprite(82, 3, 14, 5, 66, 44, -14, 5),
    sprite(85, 8, 11, 1, 63, 49, -11, 1),
    fill(96, 5, w, 3, RED),
    ...peg(188),
    ...peg(284),
    ...(crown
      ? [sprite(399, 3, 10, 7, 66, 44), sprite(384, 0, 16, 12, 232, 52)]
      : [
          sprite(398, 3, 10, 7, 66, 44),
          sprite(384, 3, 14, 5, 52, 44),
          sprite(384, 8, 11, 1, 52, 49),
        ]),
  ];
}

/** The fills of health and its trail, without the pegs. */
export const fills = (draws: readonly Draw[]) =>
  draws.filter((d) => d.colour && [RED, YELLOW].some((c) => c.join() === d.colour!.join()));

/** Where each gauge is: its upper frame's y. */
export const rows = (draws: readonly Draw[]) =>
  draws.filter((d) => d.what === "frame" && d.sprite === 3).map((d) => d.y);

/** The y of each gold crown. */
export const crowns = (draws: readonly Draw[]) =>
  draws.filter((d) => String(d.sprite) === String(GOLD)).map((d) => d.y);
