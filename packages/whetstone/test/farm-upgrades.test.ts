import assert from "node:assert/strict";
import { test } from "node:test";
import { DUNG, FARM, GAME_KINDS, TRIANGLE, farm } from "./farm-harness.js";

const SEED_SHED = 1;
const FERTILIZER_SHED = 4;
const SEED_BIT = 0x10;
const FERTILIZER_BIT = 0x20;
/** The sheds' rows, after Field Row+1 and +2 (kinds 2 and 3). */
const SHED_ROWS = [2, 3];

function upgrades(points = 20000) {
  const f = farm(Infinity, {}, { sheds: true });
  const menu = f.renovate!;
  menu.points(points);
  const facilities = (bits?: number) => {
    if (bits !== undefined) f.cpu.setU8(FARM + 6, bits);
    return f.cpu.u8(FARM + 6);
  };
  return { ...f, menu, facilities };
}

test("the sheds' rows go after the Field Rows, with their prices, icons and pages", () => {
  const f = upgrades();
  const rows = f.menu.open();
  assert.equal(rows.length, GAME_KINDS.length + 2);
  assert.deepEqual(
    rows.map((r) => r.kind),
    [2, 3, SEED_SHED, FERTILIZER_SHED, ...GAME_KINDS.slice(2)],
  );
  assert.deepEqual(rows[SHED_ROWS[0]!], { price: 1500, status: 0, kind: SEED_SHED });
  // Locked until the Seed Shed is built.
  assert.deepEqual(rows[SHED_ROWS[1]!], { price: 2500, status: 2, kind: FERTILIZER_SHED });
  assert.equal(f.menu.pages(), 3);
  // The seed icon in green, the Dung icon in its brown.
  assert.deepEqual(f.menu.icon(SEED_SHED), [18, 2]);
  assert.deepEqual(f.menu.icon(FERTILIZER_SHED), [8, 4]);
});

test("a shed the points can't pay for is listed short, as the game's rows are", () => {
  const f = upgrades(1000);
  assert.equal(f.menu.open()[SHED_ROWS[0]!]!.status, 1);
  f.menu.points(2000);
  f.facilities(SEED_BIT);
  const rows = f.menu.open();
  assert.equal(rows[SHED_ROWS[0]!]!.status, 3);
  assert.equal(rows[SHED_ROWS[1]!]!.status, 1);
});

test("the Fertilizer Shed is locked until the Seed Shed is built, short of points or not", () => {
  const f = upgrades(1000);
  assert.equal(f.menu.open()[SHED_ROWS[1]!]!.status, 2);
  f.menu.points(20000);
  f.facilities(1); // the Casting Machine's bit isn't the Seed Shed's
  assert.equal(f.menu.open()[SHED_ROWS[1]!]!.status, 2);
  f.facilities(1 | SEED_BIT);
  assert.equal(f.menu.open()[SHED_ROWS[1]!]!.status, 0);
});

test("a built shed is listed as done, the Fertilizer Shed even without the Seed Shed", () => {
  const f = upgrades();
  f.facilities(1 | FERTILIZER_BIT);
  let rows = f.menu.open();
  assert.equal(rows[SHED_ROWS[0]!]!.status, 0);
  assert.equal(rows[SHED_ROWS[1]!]!.status, 3);
  f.facilities(SEED_BIT | FERTILIZER_BIT);
  rows = f.menu.open();
  assert.equal(rows[SHED_ROWS[0]!]!.status, 3);
  assert.equal(rows[SHED_ROWS[1]!]!.status, 3);
});

for (const missing of ["rf_box_count", "rf_box_take"]) {
  test(`without Harvest all's ${missing} (no Item Box stock found), no shed is listed`, () => {
    const f = farm(Infinity, { [missing]: 0 }, { sheds: true });
    const rows = f.renovate!.open();
    assert.deepEqual(
      rows.map((r) => r.kind),
      GAME_KINDS,
    );
  });
}

test("the locked list is left as the game makes it", () => {
  const f = upgrades();
  f.menu.lock();
  const rows = f.menu.open();
  assert.equal(rows.length, 8);
  assert.ok(
    rows.every((r) => r.status === 2 && r.kind !== SEED_SHED && r.kind !== FERTILIZER_SHED),
  );
});

test("a list without room for both sheds is left as the game makes it", () => {
  const f = upgrades();
  f.menu.kinds.push(9, 10, 11, 12); // 26 rows: one short of the menu's 27
  assert.equal(f.menu.open().length, 26);
  f.menu.kinds.pop(); // 25: both fit
  assert.equal(f.menu.open().length, 27);
});

test("without the Field Rows in the list, the sheds come first", () => {
  const f = upgrades();
  f.menu.kinds.splice(0, 2);
  const rows = f.menu.open();
  assert.deepEqual(
    rows.slice(0, 3).map((r) => r.kind),
    [SEED_SHED, FERTILIZER_SHED, 5],
  );
});

test("buying a shed takes its price and builds it; the rebuilt list shows it done", () => {
  const f = upgrades(5000);
  f.facilities(1); // the Casting Machine stays
  f.menu.open();
  let rows = f.menu.buy(SHED_ROWS[0]!);
  assert.equal(f.menu.points(), 3500);
  assert.equal(f.facilities(), 1 | SEED_BIT);
  assert.equal(rows[SHED_ROWS[0]!]!.status, 3);
  rows = f.menu.buy(SHED_ROWS[1]!);
  assert.equal(f.menu.points(), 1000);
  assert.equal(f.facilities(), 1 | SEED_BIT | FERTILIZER_BIT);
  assert.equal(rows[SHED_ROWS[1]!]!.status, 3);
});

test("buying the game's own row builds no shed", () => {
  const f = upgrades();
  f.menu.open();
  f.menu.buy(0);
  assert.deepEqual(f.menu.bought, [2]);
  assert.equal(f.facilities(), 0);
});

test("the locked list buys no shed", () => {
  const f = upgrades();
  f.menu.open();
  f.menu.lock();
  f.cpu.setU16(0x09b18718 + 0x1c + 8, SEED_SHED); // the cursor's row, as if a shed
  f.cpu.setU32(0x09b18718 + 0xc, 0);
  f.menu.buy(0);
  assert.equal(f.facilities(), 0);
});

test("the sheds have their own names and descriptions; the game's rows keep theirs", () => {
  const f = upgrades();
  assert.equal(f.menu.name(SEED_SHED), "Seed Shed");
  assert.equal(f.menu.name(FERTILIZER_SHED), "Fertilizer Shed");
  assert.equal(f.menu.about(SEED_SHED), "Emptied field rows\nare resown with\nseed from the box.");
  assert.equal(
    f.menu.about(FERTILIZER_SHED),
    "Resown rows get\ntheir fertilizer\nagain from the box.",
  );
  assert.equal(f.menu.name(2), "Name 2");
  assert.equal(f.menu.about(26), "About 26");
  // Each line fits the description box: no longer than the game's own.
  for (const kind of [SEED_SHED, FERTILIZER_SHED]) {
    assert.ok(
      f.menu
        .about(kind)
        .split("\n")
        .every((line) => line.length <= 19),
    );
  }
});

/** A plot planted with seed 140 and Dung, then its crop grown. */
function grown(f: ReturnType<typeof upgrades>) {
  f.levels(0, 0, 0, 0, 0);
  f.seed(0, 140);
  f.apply(0, DUNG);
  f.pad();
  f.plot(0, [[141, 2]]);
}

test("without the Seed Shed, Harvest all doesn't replant", () => {
  const f = upgrades();
  f.box.set(140, 3);
  grown(f);
  f.prompt(TRIANGLE);
  assert.equal(f.seed(0), 0);
  assert.equal(f.box.get(140), 3);
});

test("with the Seed Shed, Harvest all leaves the row bare, to sow another crop, and the restock replants it", () => {
  const f = upgrades();
  f.facilities(SEED_BIT | FERTILIZER_BIT);
  f.box.set(140, 3);
  f.box.set(DUNG, 3);
  grown(f);
  f.prompt(TRIANGLE);
  assert.equal(f.seed(0), 0, "not replanted where it can't be dug up");
  assert.equal(f.fertiliser(0), 0);
  assert.equal(f.box.get(140), 3);
  assert.equal(f.box.get(DUNG), 3);
  // Left alone, the restock sows its last seed and fertilizer, and the row grows.
  f.menu.restock();
  assert.deepEqual(f.menu.restocked, [[140, 0, 0]], "the restock found the seed in");
  assert.equal(f.box.get(140), 2);
  assert.equal(f.fertiliser(0), 2);
  assert.equal(f.box.get(DUNG), 2);
});

test("a row Harvest all emptied can be sown with another crop, which the restock then keeps", () => {
  const f = upgrades();
  f.facilities(SEED_BIT);
  f.box.set(140, 3);
  f.box.set(145, 3);
  grown(f);
  f.prompt(TRIANGLE);
  assert.equal(f.seed(0), 0);
  // The field screen sows the row, as the game's plant call does.
  f.seed(0, 145);
  f.pad();
  f.menu.restock();
  assert.equal(f.seed(0), 145);
  assert.equal(f.box.get(140), 3, "the old seed stays in the box");
  assert.equal(f.box.get(145), 3, "a row already sown takes no seed");
});

test("with the Seed Shed alone, the restock replants but spends no fertilizer", () => {
  const f = upgrades();
  f.facilities(SEED_BIT);
  f.box.set(140, 3);
  f.box.set(DUNG, 3);
  grown(f);
  f.prompt(TRIANGLE);
  f.menu.restock();
  assert.equal(f.seed(0), 140);
  assert.equal(f.box.get(140), 2);
  assert.equal(f.fertiliser(0), 0);
  assert.equal(f.box.get(DUNG), 3);
  // Built later, the Fertilizer Shed still knows the row's Dung.
  f.facilities(SEED_BIT | FERTILIZER_BIT);
  f.pad();
  f.plot(0, [[141, 2]]);
  f.prompt(TRIANGLE);
  f.menu.restock();
  assert.equal(f.fertiliser(0), 2);
  assert.equal(f.box.get(DUNG), 2);
});

/** The plot gathered by hand: the game's harvest clears its seed, fertilizer and crop. */
function byHand(f: ReturnType<typeof upgrades>) {
  f.seed(0, 0);
  f.fertiliser(0, 0);
  f.plot(0, [[0, 0]]);
  f.pad();
}

test("with the Seed Shed, the restock replants a row gathered by hand before it grows", () => {
  const f = upgrades();
  f.facilities(SEED_BIT | FERTILIZER_BIT);
  f.box.set(140, 3);
  f.box.set(DUNG, 3);
  grown(f);
  byHand(f);
  f.menu.restock();
  assert.deepEqual(f.menu.restocked, [[140, 0, 0]], "the restock found the seed in");
  assert.equal(f.box.get(140), 2);
  assert.equal(f.fertiliser(0), 2);
  assert.deepEqual(f.read(FARM + 0xb4, 1), [141], "and grew it");
});

test("without the Seed Shed, the restock leaves a row gathered by hand bare", () => {
  const f = upgrades();
  f.box.set(140, 3);
  grown(f);
  byHand(f);
  f.menu.restock();
  assert.deepEqual(f.menu.restocked, [[0, 0, 0]]);
  assert.equal(f.box.get(140), 3);
});

test("the restock leaves a row bare when the box has no seed for it", () => {
  const f = upgrades();
  f.facilities(SEED_BIT);
  grown(f);
  byHand(f);
  f.menu.restock();
  assert.deepEqual(f.menu.restocked, [[0, 0, 0]]);
});

test("a row still growing isn't touched by the restock", () => {
  const f = upgrades();
  f.facilities(SEED_BIT);
  f.box.set(140, 3);
  grown(f);
  f.menu.restock();
  assert.deepEqual(f.menu.restocked, [[140, 0, 0]]);
  assert.equal(f.box.get(140), 3);
});
