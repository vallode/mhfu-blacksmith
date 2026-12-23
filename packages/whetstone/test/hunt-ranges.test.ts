import assert from "node:assert/strict";
import { test } from "node:test";
import { ranges } from "../scripts/hunt/checks/ranges.js";
import type { Check } from "../scripts/hunt/types.js";
import type { Unit, World } from "../scripts/hunt/world.js";

const HUNTER = 0x08800100;
const MONSTER = 0x08800200;

function unit(overrides: Partial<Unit> = {}): Unit {
  return {
    address: HUNTER,
    kind: 0,
    area: 1,
    health: 100,
    maxHealth: 100,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    group: 0,
    action: 0,
    step: 0,
    raw: Buffer.alloc(0),
    ...overrides,
  };
}

function world(overrides: Partial<World> = {}): World {
  return {
    time: 0,
    frames: 0,
    place: "quest",
    hunter: unit(),
    monsters: [],
    pouch: [],
    ...overrides,
  };
}

const hunter = (overrides: Partial<Unit> = {}) => world({ hunter: unit(overrides) });

/** Runs `w` until its fifth look and checks only then is it reported. */
function fifth(check: Check, w: World): string {
  for (let n = 1; n < 5; n++) assert.equal(check.look(w), null, `look ${n}`);
  const what = check.look(w);
  assert.ok(what, "reported on the fifth look");
  return what;
}

/** A good look must break a run of four bad ones. */
function torn(bad: World, good: World = world()): void {
  const check = ranges();
  for (let n = 0; n < 4; n++) assert.equal(check.look(bad), null);
  assert.equal(check.look(good), null);
  for (let n = 0; n < 4; n++) assert.equal(check.look(bad), null, "counted again from one");
  assert.ok(check.look(bad));
}

test("ranges looks only in quest and town, and loading resets a run", () => {
  assert.equal(ranges().name, "ranges");
  const loading = world({
    place: "loading",
    hunter: null,
    monsters: [unit({ address: MONSTER, health: 500, x: NaN })],
    pouch: [{ item: 5000, count: 0 }],
  });
  const check = ranges();
  for (let n = 0; n < 6; n++) assert.equal(check.look(loading), null);
  // A bad hunter during loading still goes unchecked.
  const hidden = world({ place: "loading", hunter: unit({ health: -5, maxHealth: 0 }) });
  for (let n = 0; n < 6; n++) assert.equal(check.look(hidden), null);
  // Loading in the middle of a run clears it.
  const bad = hunter({ health: -1 });
  const interrupted = ranges();
  for (let n = 0; n < 4; n++) assert.equal(interrupted.look(bad), null);
  assert.equal(interrupted.look(loading), null);
  for (let n = 0; n < 4; n++) assert.equal(interrupted.look(bad), null);
  assert.ok(interrupted.look(bad));
  // Town is checked too, without a pouch.
  fifth(ranges(), world({ place: "town", hunter: unit({ health: -1 }) }));
});

test("hunter health below 0 or above max health is reported", () => {
  const check = ranges();
  for (const w of [
    hunter({ health: 0, maxHealth: 100 }),
    hunter({ health: 100, maxHealth: 100 }),
    hunter({ health: 50, maxHealth: 100 }),
  ]) {
    for (let n = 0; n < 6; n++) assert.equal(check.look(w), null);
  }
  fifth(ranges(), hunter({ health: -1, maxHealth: 100 }));
  fifth(ranges(), hunter({ health: 101, maxHealth: 100 }));
  torn(hunter({ health: -1 }), hunter({ health: 100 }));
  torn(hunter({ health: 101 }), hunter({ health: 100 }));
});

test("hunter max health outside 1..300 is reported", () => {
  const check = ranges();
  for (const w of [hunter({ health: 1, maxHealth: 1 }), hunter({ health: 300, maxHealth: 300 })]) {
    for (let n = 0; n < 6; n++) assert.equal(check.look(w), null);
  }
  fifth(ranges(), hunter({ health: 0, maxHealth: 0 }));
  fifth(ranges(), hunter({ health: 0, maxHealth: 301 }));
  fifth(ranges(), hunter({ health: 0, maxHealth: -1 }));
  torn(hunter({ health: 0, maxHealth: 0 }), hunter({ health: 100, maxHealth: 100 }));
});

test("hunter position must be finite and within 100000 either way", () => {
  const axes = ["x", "y", "z"] as const;
  for (const axis of axes) {
    const check = ranges();
    for (const value of [0, 100000, -100000]) {
      const w = hunter({ [axis]: value });
      for (let n = 0; n < 6; n++) assert.equal(check.look(w), null, `${axis} ${value}`);
    }
    for (const value of [100001, -100001, NaN, Infinity, -Infinity]) {
      fifth(ranges(), hunter({ [axis]: value }));
    }
    torn(hunter({ [axis]: NaN }), hunter({ [axis]: 0 }));
  }
  // Each axis has its own run.
  const check = ranges();
  const badX = hunter({ x: 200000 });
  for (let n = 0; n < 4; n++) assert.equal(check.look(badX), null);
  const badY = hunter({ y: 200000 });
  for (let n = 0; n < 4; n++) assert.equal(check.look(badY), null);
  assert.ok(check.look(badY));
});

test("pouch count and item ID are checked only in a quest", () => {
  const bad = world({
    pouch: [
      { item: 2001, count: 1 },
      { item: 1, count: 0 },
      { item: 2, count: 100 },
      { item: 3, count: 1 },
      { item: 3, count: 1 },
      { item: 3, count: 1 },
      { item: 3, count: 1 },
    ],
  });
  const check = ranges();
  for (let n = 0; n < 6; n++) assert.equal(check.look({ ...bad, place: "town" }), null);

  const good = world({
    pouch: [
      { item: 1, count: 1 },
      { item: 2000, count: 99 },
    ],
  });
  for (let n = 0; n < 6; n++) assert.equal(check.look(good), null, "1 and 99, 2000 are valid");

  fifth(ranges(), world({ pouch: [{ item: 1, count: 0 }] }));
  fifth(ranges(), world({ pouch: [{ item: 1, count: 100 }] }));
  fifth(
    ranges(),
    world({
      pouch: [
        { item: 1, count: 1 },
        { item: 2, count: 0 },
      ],
    }),
  );
  fifth(ranges(), world({ pouch: [{ item: 2001, count: 1 }] }));
  fifth(
    ranges(),
    world({
      pouch: [
        { item: 1, count: 1 },
        { item: 2001, count: 1 },
      ],
    }),
  );
  torn(world({ pouch: [{ item: 1, count: 0 }] }), world());
  torn(world({ pouch: [{ item: 2001, count: 1 }] }), world());
  // A town look without the checks resets their runs.
  const left = ranges();
  const badCount = world({ pouch: [{ item: 1, count: 0 }] });
  for (let n = 0; n < 4; n++) assert.equal(left.look(badCount), null);
  assert.equal(left.look({ ...badCount, place: "town" }), null);
  for (let n = 0; n < 4; n++) assert.equal(left.look(badCount), null);
  assert.ok(left.look(badCount));
});

test("the same item in more than 3 pouch slots is reported", () => {
  const slots = (item: number, count: number) =>
    Array.from({ length: count }, () => ({ item, count: 1 }));
  const check = ranges();
  for (const w of [
    world({ pouch: slots(1, 3) }),
    world({ pouch: [...slots(1, 3), ...slots(2, 3)] }),
  ]) {
    for (let n = 0; n < 6; n++) assert.equal(check.look(w), null);
  }
  fifth(ranges(), world({ pouch: slots(1, 4) }));
  fifth(ranges(), world({ pouch: [...slots(1, 3), ...slots(2, 4)] }));
  torn(world({ pouch: slots(1, 4) }), world({ pouch: slots(1, 3) }));
});

test("monster health above max health is reported in the hunter's area", () => {
  const check = ranges();
  for (const w of [
    world({ monsters: [unit({ address: MONSTER, health: 100, maxHealth: 100 })] }),
    world({ monsters: [unit({ address: MONSTER, health: -50, maxHealth: 100 })] }),
    world({ monsters: [unit({ address: MONSTER, health: 100, maxHealth: 0 })] }),
    world({ monsters: [unit({ address: MONSTER, health: 100, maxHealth: -1 })] }),
    // em 18, which the game gives twice its most.
    world({ monsters: [unit({ address: MONSTER, kind: 18, health: 100, maxHealth: 50 })] }),
    world({ monsters: [unit({ address: MONSTER, health: 400, maxHealth: 299 })] }),
    // Another area is not the hunter's business.
    world({
      hunter: unit({ area: 1 }),
      monsters: [unit({ address: MONSTER, area: 2, health: 500, maxHealth: 100 })],
    }),
  ]) {
    for (let n = 0; n < 6; n++) assert.equal(check.look(w), null);
  }
  fifth(ranges(), world({ monsters: [unit({ address: MONSTER, health: 301, maxHealth: 300 })] }));
  torn(
    world({ monsters: [unit({ address: MONSTER, health: 301, maxHealth: 300 })] }),
    world({ monsters: [unit({ address: MONSTER, health: 300, maxHealth: 300 })] }),
  );
  // A look with the monster in another area resets it too.
  const away = ranges();
  const bad = world({ monsters: [unit({ address: MONSTER, health: 301, maxHealth: 300 })] });
  const other = world({ monsters: [unit({ address: MONSTER, area: 2, health: 101 })] });
  for (let n = 0; n < 4; n++) assert.equal(away.look(bad), null);
  assert.equal(away.look(other), null);
  for (let n = 0; n < 4; n++) assert.equal(away.look(bad), null);
  assert.ok(away.look(bad));
});

test("monster position must be finite and within 100000 either way", () => {
  const axes = ["x", "y", "z"] as const;
  for (const axis of axes) {
    const check = ranges();
    for (const value of [0, 100000, -100000]) {
      const w = world({ monsters: [unit({ address: MONSTER, [axis]: value })] });
      for (let n = 0; n < 6; n++) assert.equal(check.look(w), null, `${axis} ${value}`);
    }
    for (const value of [100001, -100001, NaN, Infinity, -Infinity]) {
      fifth(ranges(), world({ monsters: [unit({ address: MONSTER, [axis]: value })] }));
    }
    torn(
      world({ monsters: [unit({ address: MONSTER, [axis]: NaN })] }),
      world({ monsters: [unit({ address: MONSTER, [axis]: 0 })] }),
    );
  }
  // Another area's monster is ignored; a different monster has its own run.
  const check = ranges();
  const second = MONSTER + 0x700;
  const firstBad = world({ monsters: [unit({ address: MONSTER, x: NaN })] });
  for (let n = 0; n < 4; n++) assert.equal(check.look(firstBad), null);
  const secondBad = world({ monsters: [unit({ address: second, x: NaN })] });
  for (let n = 0; n < 4; n++) assert.equal(check.look(secondBad), null);
  assert.ok(check.look(secondBad));
});

test("each kind of problem has its own run of looks", () => {
  const check = ranges();
  const badHealth = hunter({ health: -1, maxHealth: 100 });
  for (let n = 0; n < 4; n++) assert.equal(check.look(badHealth), null);
  // Health is fixed, max health is now bad: the previous run doesn't carry over.
  const badMax = hunter({ health: 0, maxHealth: 0 });
  for (let n = 0; n < 4; n++) assert.equal(check.look(badMax), null);
  const what = check.look(badMax);
  assert.ok(what);
  assert.match(what, /max health/);
});
