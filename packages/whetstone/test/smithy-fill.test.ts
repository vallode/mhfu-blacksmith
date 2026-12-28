import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import {
  BOX_COUNT_CODE,
  BOX_ROOM_CODE,
  findSmithyFill,
  smithyFillObjects,
} from "../src/patches/smithy-fill.js";
import { bootBlob, SAVE } from "./game.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";

/*
 * The box counted once a list (blob/smithy-fill.c), against the game's own count and room,
 * which run here as they are on the EU disc.
 */
const COUNT = 0x0885c33c;
const ROOM = 0x0885c3dc;
const SLOTS = 0x08850ec4;
const ITEMS = 0x0899d198;
const BOX = SAVE + 0x3428;
const SAVE_POINTER = 0x089cc438;
const FILLS = [0x09aa2558, 0x09aa29b8, 0x09aa72c8] as const;
const MENU = 0x09f02000; // a struct rf_menu
const OTHER = 0x09a00000;
const NO_LIMIT = 40; // an item with no limit

function boot(slots = 1000) {
  const g = bootBlob({
    objects: smithyFillObjects(),
    externs: {
      rf_fill_weapons: FILLS[0],
      rf_fill_armor: FILLS[1],
      rf_fill_decorations: FILLS[2],
      rf_fill_box_count: COUNT,
      rf_fill_box_room: ROOM,
      rf_fill_box_slots: SLOTS,
      rf_fill_items: ITEMS,
    },
    stubs: new Map([[SLOTS, slots]]),
  });
  const { cpu } = g;
  cpu.load(COUNT, BOX_COUNT_CODE);
  cpu.load(ROOM, BOX_ROOM_CODE);
  cpu.setU32(SAVE_POINTER, SAVE);
  cpu.setU8(ITEMS + NO_LIMIT * 24 + 3, 0xff);
  /** Hook 8 for a call of `game` with `item`: whether it was handled, and its result. */
  const ask = (game: number, item: number, at = MENU + 0x100) => {
    [SAVE, item, 0, 0, 0, 0, 20, game, 0, 0, 0, 0, 0, 0].forEach((w, k) =>
      cpu.setU32(at + k * 4, w),
    );
    g.hook(8, at);
    return { handled: cpu.u32(at + 32), result: cpu.u32(at + 36) | 0 };
  };
  const setSlot = (k: number, item: number, amount: number) => {
    cpu.setU16(BOX + k * 4, item);
    cpu.setU16(BOX + k * 4 + 2, amount);
  };
  /** A fill whose code does `inside`, in the middle of the blob's call of it. */
  const fill = (inside: () => void, which: number = FILLS[1]) => {
    cpu.native.set(which, () => {
      const kept = cpu.reg.slice();
      inside();
      kept.forEach((v, k) => (cpu.reg[k] = v));
      return 7;
    });
    return ask(which, 0, MENU);
  };
  g.init();
  return { ...g, ask, setSlot, fill, game: (fn: number, item: number) => cpu.call(fn, [0, item]) };
}

test("smithy lists: inside a list's fill the box's count and room are the game's, for every item", () => {
  for (const slots of [800, 1000]) {
    const g = boot(slots);
    let seed = 1;
    const random = (n: number) => (seed = (seed * 48271) % 0x7fffffff) % n;
    // Stacks of the same items, empty slots, an item with no limit; some past the box's 800 slots.
    for (let k = 0; k < 1000; k++) if (random(4)) g.setSlot(k, 1 + random(60), 1 + random(99));
    g.setSlot(slots - 1, 1279, 99);
    if (slots < 1000) g.setSlot(slots, 1278, 99);
    for (const which of FILLS) {
      let asked = 0;
      const { handled, result } = g.fill(() => {
        for (const item of [...Array(70).keys(), 1278, 1279].slice(1)) {
          for (const fn of [COUNT, ROOM]) {
            const mine = g.ask(fn, item);
            assert.deepEqual(mine, { handled: 1, result: g.game(fn, item) }, `item ${item}`);
            asked++;
          }
        }
      }, which);
      assert.deepEqual({ handled, result }, { handled: 1, result: 7 }, "the fill's own result");
      assert.equal(asked, 142);
    }
  }
});

test("smithy lists: with a full box, room is only in the item's own slots", () => {
  const g = boot();
  for (let k = 0; k < 1000; k++) g.setSlot(k, 1 + (k % 50), k % 50 === 4 ? 90 : 99);
  g.fill(() => {
    for (const item of [5, 6, 60]) assert.equal(g.ask(ROOM, item).result, g.game(ROOM, item));
    assert.equal(g.ask(ROOM, 6).result, 0);
    assert.equal(g.ask(ROOM, 5).result, 180);
  });
});

test("smithy lists: stacks past 99, as an edited save's, count as the game counts them", () => {
  const g = boot();
  for (let k = 0; k < 999; k++) g.setSlot(k, k < 700 ? 7 : 8, 99);
  g.setSlot(998, 5, 200); // one slot left
  g.fill(() => {
    for (const item of [5, 7, 8]) {
      assert.equal(g.ask(COUNT, item).result, g.game(COUNT, item));
      assert.equal(g.ask(ROOM, item).result, g.game(ROOM, item) | 0);
    }
    assert.equal(g.ask(COUNT, 7).result, 69300);
    assert.equal(g.ask(ROOM, 5).result, -2);
  });
});

test("smithy lists: outside a fill they're the game's, and each fill counts anew", () => {
  const g = boot();
  g.setSlot(3, 9, 5);
  assert.equal(g.ask(COUNT, 9).handled, 0, "before");
  g.fill(() => assert.equal(g.ask(COUNT, 9).result, 5));
  assert.equal(g.ask(COUNT, 9).handled, 0, "after");
  assert.equal(g.ask(ROOM, 9).handled, 0, "after");
  g.setSlot(3, 9, 2); // crafted with
  g.setSlot(4, 10, 1); // bought
  g.fill(() => {
    assert.equal(g.ask(COUNT, 9).result, 2);
    assert.equal(g.ask(COUNT, 10).result, 1);
  });
});

test("smithy lists: no item, one past the table and other calls are left to the game", () => {
  const g = boot();
  g.fill(() => {
    assert.equal(g.ask(COUNT, 0).handled, 0);
    assert.equal(g.ask(COUNT, 1280).handled, 0);
    assert.equal(g.ask(OTHER, 9).handled, 0);
  });
});

// The finder, on each disc: a miss would leave the lists slow without failing anything else.
for (const region of ["EU", "US", "JP", "FUC"] satisfies Region[]) {
  const disc = realDisc(region);
  test(`findSmithyFill finds ${region}'s lists`, { skip: disc.skip }, async () => {
    const overlay = openDisc(disc.path);
    const game = await loadGame(overlay, new PatchableImage(overlay).iso);
    const found = findSmithyFill(game);
    assert.ok(typeof found !== "string", String(found));
    // Four fills, creatable's two counts, holds' count, the decorations' room.
    assert.equal(found.calls.length, 8);
    if (region !== "EU") return;
    assert.deepEqual(found.externs, {
      rf_fill_weapons: FILLS[0],
      rf_fill_armor: FILLS[1],
      rf_fill_decorations: FILLS[2],
      rf_fill_box_count: COUNT,
      rf_fill_box_room: ROOM,
      rf_fill_box_slots: SLOTS,
      rf_fill_items: ITEMS,
    });
    assert.deepEqual(
      found.calls.map(({ call }) => call),
      [
        0x09aa2488, 0x09aa24d8, 0x09aa3348, 0x09aa7230, 0x0885e100, 0x0885e130, 0x09aa4938,
        0x09aa91dc,
      ],
    );
    // Another count of the box, or another lists' code.
    const eboot = Buffer.from(game.eboot);
    const at = eboot.indexOf(Buffer.from(Uint32Array.from(BOX_COUNT_CODE.slice(21, 27)).buffer));
    eboot.writeUInt32LE(0x240203e6, at + 32);
    assert.equal(
      findSmithyFill({ ...game, eboot }),
      "this game's count of the Item Box doesn't match",
    );
  });
}
