/**
 * The Guild perks chart as the tests walk it: each perk's name and place
 * (`blob/perks-chart.h`), and the D-pad presses that reach one, worked out as
 * `move()` in `blob/perks.c` goes, so a test names the perk it wants rather
 * than a path that a new layout would break.
 */
import { readFileSync } from "node:fs";
import { saved } from "./save-data.js";

/** The D-pad's buttons, as the pad reads them. */
export const PAD = { UP: 0x10, RIGHT: 0x20, DOWN: 0x40, LEFT: 0x80 } as const;

const source = readFileSync(new URL("../blob/perks-chart.h", import.meta.url), "utf8");
const define = (name: string) => Number(new RegExp(`#define ${name} (\\d+)`).exec(source)![1]);

/** Each perk's name, place and the one it links from, in order. */
export const CHART = [
  ...source.matchAll(/^ {4}\{"([^"]+)", "(?:[^"\\]|\\.)*", \d+, (-?\d+), (-?\d+), (-?\d+),/gm),
].map((m) => ({ name: m[1]!, x: Number(m[2]), y: Number(m[3]), from: Number(m[4]) }));

/** Each perk's save bit (`perk_bit`), by its place: its own, kept when perks come and go. */
export const BIT_OF = /static const u16 perk_bit\[PERKS\] = \{([^}]*)\}/
  .exec(source)![1]!
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)
  .map(Number);

/**
 * Where perk `k` (its place in the chart) is owned in the save: the word and
 * the bit of its `perk_bit`, in `perks` below 256 and `perks_more` from there.
 */
export function perkSaveBit(k: number, save?: number): { at: number; mask: number } {
  const b = BIT_OF[k]!;
  const at =
    b < 256
      ? saved("perks", save) + (b >> 5) * 4
      : saved("perks_more", save) + ((b - 256) >> 5) * 4;
  return { at, mask: (1 << (b & 31)) >>> 0 };
}

/** Each perk's region (`perk_region`): the D-pad keeps to one while it has a perk that way. */
export const REGION_OF = /static const u8 perk_region\[PERKS\] = \{([^}]*)\}/
  .exec(source)![1]!
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)
  .map(Number);

const PACT_FIRST = define("PACT_FIRST");
const PACT_PERKS = define("PACT_PERKS");
/** A perk of the Hunter's Pact's island: shown only with the pact. */
export const pactPerk = (q: number) => q >= PACT_FIRST && q < PACT_FIRST + PACT_PERKS;
const UNCHARTED_FIRST = define("UNCHARTED_FIRST");
const UNCHARTED_PERKS = define("UNCHARTED_PERKS");
/** An uncharted perk: out at sea, not drawn until the stick's cursor finds it (taken as unfound). */
export const unchartedPerk = (q: number) =>
  q >= UNCHARTED_FIRST && q < UNCHARTED_FIRST + UNCHARTED_PERKS;
const RETIRED_FIRST = define("RETIRED_FIRST");
const RETIRED_PERKS = define("RETIRED_PERKS");
/** A retired place: an old save's bit, never drawn, owned or sold. */
export const retiredPerk = (q: number) => q >= RETIRED_FIRST && q < RETIRED_FIRST + RETIRED_PERKS;

/** A perk's place in the chart, by name. */
export function perkIndex(name: string) {
  const i = CHART.findIndex((p) => p.name === name);
  if (i < 0) throw new Error(`no perk ${name}`);
  return i;
}

/**
 * The perk `move()` jumps to from `from` with the D-pad held (dx, dy), or -1: its region's first,
 * then, off its coast, another region's.
 */
export function step(from: number, dx: number, dy: number, pact = false) {
  let best = -1;
  let bestCost = 0;
  for (let pass = 0; pass < 2 && best < 0; pass++) {
    CHART.forEach((p, q) => {
      if (q === from || (!pact && pactPerk(q)) || unchartedPerk(q) || retiredPerk(q)) return;
      if ((REGION_OF[q] === REGION_OF[from]) === (pass === 1)) return;
      const ax = p.x - CHART[from]!.x;
      const ay = p.y - CHART[from]!.y;
      const along = ax * dx + ay * dy;
      if (along <= 0) return;
      const across = dx ? Math.abs(ay) : Math.abs(ax);
      if (across > along * 2) return;
      let c = along + across * 2;
      if (p.from === from || CHART[from]!.from === q) c = Math.trunc(c / 2);
      if (best < 0 || c < bestCost) [best, bestCost] = [q, c];
    });
  }
  return best;
}

/**
 * The fewest D-pad presses from `from` (the Guild Hall) to the perk `to` (a
 * name or a place), or null if the D-pad can't reach it.
 */
export function route(to: string | number, { pact = false, from = 0 } = {}): number[] | null {
  const target = typeof to === "number" ? to : perkIndex(to);
  const ways = [
    [PAD.UP, 0, -1],
    [PAD.DOWN, 0, 1],
    [PAD.LEFT, -1, 0],
    [PAD.RIGHT, 1, 0],
  ] as const;
  const back = new Map<number, [number, number]>([[from, [-1, 0]]]);
  const queue = [from];
  while (queue.length) {
    const at = queue.shift()!;
    if (at === target) break;
    for (const [button, dx, dy] of ways) {
      const q = step(at, dx, dy, pact);
      if (q >= 0 && !back.has(q)) (back.set(q, [at, button]), queue.push(q));
    }
  }
  if (!back.has(target)) return null;
  const path: number[] = [];
  for (let k = target; k !== from; k = back.get(k)![0]) path.unshift(back.get(k)![1]);
  return path;
}

/** As `route`, but a perk the D-pad can't reach fails the test. */
export function pathTo(to: string | number, options?: { pact?: boolean; from?: number }) {
  const path = route(to, options);
  if (!path) throw new Error(`the D-pad doesn't reach ${to}`);
  return path;
}
