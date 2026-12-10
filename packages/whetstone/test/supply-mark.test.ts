import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { findSupplyMark, supplyMarkObjects } from "../src/patches/supply-mark.js";
import { loadGame } from "../src/game/load.js";
import { findItemTable } from "../src/game/item-table.js";
import { memorySource } from "./fixtures.js";
import { bootBlob } from "./game.js";
import { realDisc } from "./real-discs.js";

/** EU's addresses: the row's colour call, the colour routine and the item table. */
const CALL = 0x08819b38;
const COLOUR = 0x08890e38;
const ITEMS = 0x0899d198;
const PRINTER = 0x08b10000;
const SLOT = 0x09b00000;
const FIRST_AID_MED = 864;
const RATION = 865;
const POTION = 7;
const [WHITE, YELLOW, GREY] = [0, 5, 10];

/** The colour a pouch row of `item` is given, where the game asks for `colour`. */
function rowColour(item: number, colour: number): number {
  const g = bootBlob({
    objects: supplyMarkObjects(),
    externs: { rf_supply_mark_site: FIRST_CALL_SITE, rf_supply_mark_items: ITEMS },
    hooks: { calls: [{ call: CALL, target: COLOUR }] },
  });
  const { cpu } = g;
  g.init();
  const seen: number[] = [];
  cpu.native.set(COLOUR, (c) => {
    seen.push(c.reg[5]!);
    return 0;
  });
  cpu.setU8(ITEMS + FIRST_AID_MED * 24 + 4, 0x04);
  cpu.setU8(ITEMS + RATION * 24 + 4, 0x05);
  cpu.setU16(SLOT, item);
  cpu.reg[16] = SLOT;
  cpu.call(g.hooks!.calls[0]!, [PRINTER, colour]);
  assert.equal(seen.length, 1);
  return seen[0]!;
}

test("a supply item's white name is yellow", () => {
  assert.equal(rowColour(FIRST_AID_MED, WHITE), YELLOW);
  assert.equal(rowColour(RATION, WHITE), YELLOW);
});

test("other items, empty slots and greyed rows keep the game's colour", () => {
  assert.equal(rowColour(POTION, WHITE), WHITE);
  assert.equal(rowColour(0, WHITE), WHITE);
  assert.equal(rowColour(FIRST_AID_MED, GREY), GREY);
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the pouch list and item table are found`, { skip: disc.skip }, async () => {
    const source = new OverlaySource(memorySource(readFileSync(disc.path)));
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = findSupplyMark(game.eboot!);
    assert.equal(typeof found, "object", String(found));
    // The game's flag: supply items have it, a Potion hasn't.
    const table = findItemTable(game)!;
    const supply = (id: number) => (game.eboot![table.base + id * 24 + 4]! & 0x04) !== 0;
    assert.deepEqual([FIRST_AID_MED, RATION, POTION].map(supply), [true, true, false]);
  });
}
