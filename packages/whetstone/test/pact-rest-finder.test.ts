/** Winded and Exhausted's calls in the game (src/patches/pact-rest.ts): the hunter's stamina recovery. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame, type LoadedOverlay } from "../src/game/load.js";
import { jalTo } from "../src/patches/mips.js";
import { findRecovery } from "../src/patches/pact-rest.js";
import { memorySource } from "./fixtures.js";
import { realDisc } from "./real-discs.js";

const BASE = 0x09a5f200;
const START = 0x09a694e0;
const ADD = 0x09a6a1d0;
const USE = 0x09a6a270;
const NOP = 0;
const DRAIN = 0x2405ffff;

/**
 * A game_task with the recovery block at `start`: `calls` jals to ADD (the
 * last to `last`, or every one to `all`), then the run's drain; and
 * stamina_add's loads and store at ADD.
 */
function overlay(
  opts: {
    calls?: number;
    last?: number;
    all?: number;
    gain?: number;
    state?: number;
    body?: boolean;
    drain?: boolean;
    start?: number;
  } = {},
): LoadedOverlay {
  const {
    calls = 7,
    gain = 0x24050002,
    state = 0x92030298,
    body = true,
    drain = true,
    start = START,
  } = opts;
  const buf = Buffer.alloc(0x10000);
  const put = (vaddr: number, w: number) => buf.writeUInt32LE(w >>> 0, vaddr - BASE);
  [state, 0x24060003, 0x10660087, NOP, gain].forEach((w, k) => put(start + k * 4, w));
  let at = start + 20;
  for (let k = 0; k < calls; k++) {
    put(at, jalTo(opts.all ?? (k === calls - 1 && opts.last !== undefined ? opts.last : ADD)));
    at += 16;
  }
  if (drain) {
    put(at, jalTo(USE));
    put(at + 4, DRAIN);
  }
  if (body) [0x8623055a, 0xa623055a, 0x8624062e].forEach((w, k) => put(ADD + 0x3c + k * 4, w));
  return { index: 0, ovl: { reader: { buf }, loadBase: BASE } } as unknown as LoadedOverlay;
}

test("finds the seven recovery calls and stamina_add", () => {
  const found = findRecovery(overlay());
  assert.ok(typeof found !== "string", String(found));
  assert.equal(found.target, ADD);
  assert.deepEqual(
    found.calls.map((c) => c.call),
    Array.from({ length: 7 }, (_, k) => START + 20 + k * 16),
  );
  assert.ok(found.calls.every((c) => c.target === ADD));
});

test("each guard refuses a block that isn't the game's", () => {
  const cases: [string, Parameters<typeof overlay>[0]][] = [
    ["no block", { state: 0x92030299 }],
    ["another gain", { gain: 0x24050003 }],
    ["a call to another function", { last: 0x09a6a300 }],
    ["fewer calls", { calls: 6 }],
    ["more calls", { calls: 8 }],
    ["no drain within reach", { drain: false }],
    ["the block runs off the overlay", { drain: false, start: BASE + 0x10000 - 0x80 }],
    ["stamina_add out of the overlay", { all: BASE + 0x10000 - 8 }],
    ["no stamina in its target", { body: false }],
  ];
  for (const [why, opts] of cases) assert.equal(typeof findRecovery(overlay(opts)), "string", why);
});

const EXPECTED = { EU: 0x09a6a1d0, US: 0x09a6a2d0, JP: 0x09a654d0, FUC: 0x09a654d0 };
for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the stamina recovery is found`, { skip: disc.skip }, async () => {
    const source = new OverlaySource(memorySource(readFileSync(disc.path)));
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = findRecovery(game.gameTask);
    assert.ok(typeof found !== "string", String(found));
    assert.equal(found.target, EXPECTED[region]);
    assert.equal(found.calls.length, 7);
  });
}
