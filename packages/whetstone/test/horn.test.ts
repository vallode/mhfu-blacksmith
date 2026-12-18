import assert from "node:assert/strict";
import { test } from "node:test";
import type { Edits } from "../src/edits.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import {
  CLEAR_NOTES,
  HORN_BYTES,
  HORN_ROWS,
  findHornSites,
  hornObjects,
  patchHornRows,
} from "../src/patches/horn.js";
import { HOOK } from "../src/patches/game-hooks.js";
import { jalTo } from "../src/patches/mips.js";
import { GAME_TASK, HUD, HUNTER, SAVE, bootBlob, overlayWith } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

const CLEAR = GAME_TASK + 0x1000;
const CALLS = [0x400, 0x600, 0x800, 0xa00].map((o) => GAME_TASK + o);
const ROWS = GAME_TASK + 0x2000;
const HUD_UPDATE = 0x0890e120;
const BANK = 0x327;
const ACTION = 0x298;

/** A `game_task` with the routine, `calls` jals of it, and the Horn's rows `rows` times. */
function gameTask({ calls = CALLS, rows = 1 } = {}) {
  return overlayWith(GAME_TASK, [
    [CLEAR, [...CLEAR_NOTES]],
    ...calls.map((at) => [at, jalTo(CLEAR)] as const),
    ...Array.from({ length: rows }, (_, k) => [ROWS + k * 0x100, HORN_ROWS] as const),
  ]);
}

test("horn: finds the notes routine, its four calls and the Horn's rows", () => {
  const sites = findHornSites(gameTask());
  assert.ok(typeof sites !== "string", String(sites));
  assert.equal(sites.clear, CLEAR);
  assert.deepEqual(
    sites.calls.map((c) => [c.call, c.target]),
    CALLS.map((at) => [at, CLEAR]),
  );
  assert.equal(sites.rows, ROWS - GAME_TASK);
});

test("horn: refuses a game whose routine, calls or rows aren't as found", () => {
  const notes = "this game's notes code doesn't match";
  assert.equal(findHornSites(overlayWith(GAME_TASK, [[ROWS, HORN_ROWS]])), notes);
  assert.equal(findHornSites(gameTask({ calls: CALLS.slice(0, 3) })), notes);
  assert.equal(findHornSites(gameTask({ calls: [...CALLS, GAME_TASK + 0xc00] })), notes);
  const rows = "this game's Hunting Horn attacks don't match";
  assert.equal(findHornSites(gameTask({ rows: 0 })), rows);
  assert.equal(findHornSites(gameTask({ rows: 2 })), rows);
});

test("horn: the rows get FUComplete's swing and poke bytes, and nothing else", () => {
  const task = gameTask();
  const out = Buffer.from(task.ovl.reader.buf);
  const edits = { overlay: () => out } as unknown as Edits;
  patchHornRows(task, ROWS - GAME_TASK, edits);
  const rows = out.subarray(ROWS - GAME_TASK, ROWS - GAME_TASK + HORN_ROWS.length);
  // Swings: motion value 31, KO 18; pokes: kind 2.
  assert.deepEqual([rows[2], rows[0x14], rows[0x1a], rows[0x2c]], [31, 18, 31, 18]);
  assert.deepEqual([rows[0x39], rows[0x51]], [2, 2]);
  // Every other byte as it was.
  const changed = new Set(HORN_BYTES.map(([at]) => at));
  rows.forEach((b, k) => changed.has(k) || assert.equal(b, HORN_ROWS[k], `byte ${k}`));
});

/** The blob on the routine's calls; `clears` counts the game's routine run. */
function world() {
  const g = bootBlob({
    objects: hornObjects(),
    externs: { rf_horn_clear: CLEAR },
    hooks: {
      originals: [{ hook: HOOK.questFrame, target: HUD_UPDATE }],
      calls: CALLS.map((call) => ({ call, target: CLEAR })),
    },
  });
  const { cpu } = g;
  let clears = 0;
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.native.set(CLEAR, () => {
    assert.equal(cpu.reg[4]! >>> 0, HUNTER);
    clears++;
    return 0;
  });
  g.init(0, SAVE);
  cpu.call(g.hooks!.stubs[0]!, [HUD]);
  /** Whether the game's routine ran for the hunter in `bank` doing `action` (group | id << 8). */
  const cleared = (bank: number, action: number, call = 0) => {
    cpu.setU8(HUNTER + BANK, bank);
    cpu.setU16(HUNTER + ACTION, action);
    const before = clears;
    cpu.call(g.hooks!.calls[call]!, [HUNTER]);
    return clears > before;
  };
  return { cleared };
}

test("horn: bank 0 clears the notes for anything but the short fall", () => {
  const w = world();
  assert.equal(w.cleared(0, 0x0900), false);
  assert.equal(w.cleared(0, 0x0800), true);
  assert.equal(w.cleared(0, 0x0901), true);
});

test("horn: bank 1 clears them only for a KO, sleep, paralysis, a snowman or a cart", () => {
  const w = world();
  for (const action of [0x1302, 0x1502, 0x1602, 0x1b02, 0x0003]) {
    assert.equal(w.cleared(1, action), true, action.toString(16));
  }
  for (const action of [0x0900, 0x1402, 0x1303, 0x0002]) {
    assert.equal(w.cleared(1, action), false, action.toString(16));
  }
});

test("horn: bank 4 clears them only for putting the weapon away", () => {
  const w = world();
  assert.equal(w.cleared(4, 0x0500), true);
  assert.equal(w.cleared(4, 0x0a00), true);
  assert.equal(w.cleared(4, 0x0900), false);
  assert.equal(w.cleared(4, 0x0501), false);
});

test("horn: any other bank keeps them, on every call", () => {
  const w = world();
  for (const bank of [2, 3, 5, 0x80, 0xff]) assert.equal(w.cleared(bank, 0x1302), false);
  for (let call = 0; call < CALLS.length; call++) {
    assert.equal(w.cleared(0, 0x0800, call), true);
    assert.equal(w.cleared(2, 0x0800, call), false);
  }
});

const JP = {
  clear: 0x09bac0b8,
  calls: [0x09a60cec, 0x09a61134, 0x09a6248c, 0x09a6829c],
  rows: 0x09bf7900,
};
const EXPECTED = {
  EU: {
    clear: 0x09bb0e08,
    calls: [0x09a659ec, 0x09a65e34, 0x09a6718c, 0x09a6cf9c],
    rows: 0x09bfc690,
  },
  US: {
    clear: 0x09bb0f08,
    calls: [0x09a65aec, 0x09a65f34, 0x09a6728c, 0x09a6d09c],
    rows: 0x09bfc790,
  },
  JP,
  FUC: JP,
};

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`horn: ${region}: the routine, its calls and the rows`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const sites = findHornSites(game.gameTask);
    assert.ok(typeof sites !== "string", String(sites));
    assert.equal(sites.clear, EXPECTED[region].clear);
    assert.deepEqual(
      sites.calls.map((c) => c.call),
      EXPECTED[region].calls,
    );
    assert.equal(game.gameTask.ovl.loadBase + sites.rows, EXPECTED[region].rows);
  });
}
