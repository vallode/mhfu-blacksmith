import assert from "node:assert/strict";
import { test } from "node:test";
import { monsters } from "../scripts/hunt/checks/monsters.js";
import type { Unit, World } from "../scripts/hunt/world.js";

function unit(overrides: Partial<Unit> = {}): Unit {
  return {
    address: 0x09000000,
    kind: 15,
    area: 3,
    health: 1000,
    maxHealth: 1000,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    group: 0,
    action: 0,
    step: 0,
    raw: Buffer.alloc(0x700),
    ...overrides,
  };
}

function hunterAt(area: number, x = 0, z = 0): Unit {
  return unit({
    address: 0x09001000,
    kind: 0,
    area,
    health: 150,
    maxHealth: 150,
    x,
    y: 0,
    z,
  });
}

function world(time: number, units: Unit[], extra: Partial<World> = {}): World {
  const made: World = {
    time,
    frames: Math.round(time * 30),
    place: "quest",
    hunter: hunterAt(3),
    monsters: units,
    pouch: [],
    ...extra,
  };
  // Turning all the while, unless told its yaw: one standing still is at a results screen.
  if (made.hunter?.yaw === 0) made.hunter = { ...made.hunter, yaw: time };
  return made;
}

test("a hunter standing still for over 10 seconds pauses the stuck timer", () => {
  const check = monsters();
  const still = { hunter: { ...hunterAt(3), yaw: 1 } };
  for (let i = 0; i <= 200; i++) assert.equal(check.look(world(i, [unit()], still)), null);
  // Moving again, the time starts over.
  for (let i = 201; i < 321; i++) assert.equal(check.look(world(i, [unit()])), null, `at ${i}`);
  assert.match(check.look(world(321, [unit()]))!, /stuck/);
});

test("the check is called monsters", () => {
  assert.equal(monsters().name, "monsters");
});

test("a motionless large monster is named and reported stuck at 120 seconds, not before", () => {
  const check = monsters();
  const m = unit({ kind: 15, area: 3, action: 2, x: 10, y: 20, z: 30 });
  for (let i = 0; i <= 1200; i++) {
    const failure = check.look(world(i / 10, [m]));
    if (i < 1200) assert.equal(failure, null, `at ${i / 10}s`);
    else {
      assert.match(failure!, /em 15/);
      assert.match(failure!, /area 3/);
      assert.match(failure!, /action 2/);
      assert.match(failure!, /\(10\.0, 20\.0, 30\.0\)/);
      assert.match(failure!, /stuck/);
    }
  }
});

test("staying within 1 unit of the starting pose still counts as stuck at 120 seconds", () => {
  const check = monsters();
  for (let i = 0; i <= 1200; i++) {
    const time = i / 10;
    const m = unit({ x: time >= 60 ? 1 : 0 });
    const failure = check.look(world(time, [m]));
    if (i < 1200) assert.equal(failure, null, `at ${time}s`);
    else assert.match(failure!, /stuck/);
  }
});

test("moving more than 1 unit or changing yaw, group, action or step resets the stuck timer", () => {
  const changes: Partial<Unit>[] = [
    { x: 1.01 },
    { y: 1.01 },
    { z: 1.01 },
    { yaw: 0.5 },
    { group: 1 },
    { action: 1 },
    { step: 1 },
  ];
  for (const change of changes) {
    const check = monsters();
    const base = unit();
    const changed = unit({ ...base, ...change });
    assert.equal(check.look(world(0, [base])), null);
    assert.equal(check.look(world(100, [base])), null);
    assert.equal(check.look(world(101, [changed])), null);
    assert.equal(check.look(world(220, [changed])), null);
    assert.match(check.look(world(221, [changed]))!, /stuck/);
  }
});

test("a monster gone from the list is followed anew when it returns", () => {
  const check = monsters();
  const m = unit();
  assert.equal(check.look(world(0, [m])), null);
  assert.equal(check.look(world(100, [m])), null);
  assert.equal(check.look(world(100.5, [])), null);
  assert.equal(check.look(world(101, [m])), null);
  assert.equal(check.look(world(220, [m])), null);
  assert.match(check.look(world(221, [m]))!, /stuck/);
});

test("a monster changing kind is followed anew", () => {
  const check = monsters();
  const a = unit({ kind: 15 });
  const b = unit({ kind: 16 });
  assert.equal(check.look(world(0, [a])), null);
  assert.equal(check.look(world(100, [a])), null);
  assert.equal(check.look(world(101, [b])), null);
  assert.equal(check.look(world(220, [b])), null);
  assert.match(check.look(world(221, [b]))!, /em 16.*stuck/);
});

test("a monster changing area is followed anew", () => {
  const check = monsters();
  const inThree = unit({ area: 3 });
  const inFour = unit({ area: 4 });
  const h4 = hunterAt(4);
  assert.equal(check.look(world(0, [inThree])), null);
  assert.equal(check.look(world(100, [inThree])), null);
  assert.equal(check.look(world(101, [inFour], { hunter: h4 })), null);
  assert.equal(check.look(world(220, [inFour], { hunter: h4 })), null);
  assert.match(check.look(world(221, [inFour], { hunter: h4 }))!, /area 4.*stuck/);
});

test("a monster in another area than the hunter is not watched", () => {
  const check = monsters();
  const other = unit({ area: 4, x: 70000 });
  assert.equal(check.look(world(0, [other])), null);
  assert.equal(check.look(world(130, [other])), null);
});

test("a monster with no health left is forgotten, and followed anew when it revives", () => {
  for (const health of [0, -5]) {
    const check = monsters();
    const alive = unit({ health: 1000 });
    const dead = unit({ health });
    assert.equal(check.look(world(0, [alive])), null);
    assert.equal(check.look(world(100, [alive])), null);
    assert.equal(check.look(world(101, [dead])), null);
    assert.equal(check.look(world(300, [dead])), null);
    assert.equal(check.look(world(301, [alive])), null);
    assert.equal(check.look(world(420, [alive])), null);
    assert.match(check.look(world(421, [alive]))!, /stuck/);
  }
});

test("a loading or town world looks at nothing and forgets every monster", () => {
  for (const place of ["loading", "town"] as const) {
    const check = monsters();
    const m = unit();
    assert.equal(check.look(world(0, [m])), null);
    assert.equal(check.look(world(100, [m])), null);
    assert.equal(check.look(world(150, [m], { place })), null);
    assert.equal(check.look(world(151, [m])), null);
    assert.equal(check.look(world(270, [m])), null);
    assert.match(check.look(world(271, [m]))!, /stuck/);
  }
});

test("only monsters with maxHealth at least 300 are watched", () => {
  for (const [maxHealth, watched] of [
    [299, false],
    [300, true],
  ] as const) {
    const check = monsters();
    const m = unit({ maxHealth, health: 200 });
    assert.equal(check.look(world(0, [m])), null);
    const failure = check.look(world(121, [m]));
    if (watched) assert.match(failure!, /stuck/);
    else assert.equal(failure, null);
  }
});

test("a watched monster whose maxHealth drops below 300 is forgotten", () => {
  const check = monsters();
  const large = unit({ maxHealth: 300 });
  const small = unit({ maxHealth: 299 });
  assert.equal(check.look(world(0, [large])), null);
  assert.equal(check.look(world(100, [large])), null);
  assert.equal(check.look(world(101, [small])), null);
  assert.equal(check.look(world(250, [small])), null);
  assert.equal(check.look(world(251, [large])), null);
  assert.equal(check.look(world(370, [large])), null);
  assert.match(check.look(world(371, [large]))!, /stuck/);
});

test("leaving the area pauses a monster's stuck timer until the hunter returns", () => {
  const check = monsters();
  const m = unit();
  const away = hunterAt(4);
  const home = hunterAt(3);
  assert.equal(check.look(world(0, [m])), null);
  assert.equal(check.look(world(100, [m])), null);
  assert.equal(check.look(world(101, [m], { hunter: away })), null);
  assert.equal(check.look(world(200, [m], { hunter: away })), null);
  assert.equal(check.look(world(201, [m], { hunter: home })), null);
  assert.equal(check.look(world(320, [m], { hunter: home })), null);
  assert.match(check.look(world(321, [m], { hunter: home }))!, /stuck/);
});

test("leaving the area resets the off-map timer too", () => {
  const check = monsters();
  const far = unit({ x: 70000 });
  const away = hunterAt(4);
  const home = hunterAt(3);
  assert.equal(check.look(world(0, [far])), null);
  assert.equal(check.look(world(2.5, [far])), null);
  assert.equal(check.look(world(3, [far], { hunter: away })), null);
  assert.equal(check.look(world(4, [far], { hunter: home })), null);
  assert.equal(check.look(world(6.9, [far], { hunter: home })), null);
  assert.match(check.look(world(7, [far], { hunter: home }))!, /off the map/);
});

test("a monster exactly 6000 below its first height is not fallen; more is after 3 seconds", () => {
  const edgeCheck = monsters();
  const base = unit({ y: 0 });
  const edge = unit({ y: -6000 });
  assert.equal(edgeCheck.look(world(0, [base])), null);
  assert.equal(edgeCheck.look(world(1, [edge])), null);
  assert.equal(edgeCheck.look(world(10, [edge])), null);

  const overCheck = monsters();
  const fallen = unit({ y: -6000.1 });
  assert.equal(overCheck.look(world(0, [base])), null);
  assert.equal(overCheck.look(world(0.5, [fallen])), null);
  assert.equal(overCheck.look(world(3.4, [fallen])), null);
  assert.match(overCheck.look(world(3.5, [fallen]))!, /fell/);
});

test("a monster that comes back up needs 3 fresh seconds of falling", () => {
  const check = monsters();
  const base = unit({ y: 0 });
  const fallen = unit({ y: -6000.1 });
  const up = unit({ y: 0 });
  assert.equal(check.look(world(0, [base])), null);
  assert.equal(check.look(world(0.5, [fallen])), null);
  assert.equal(check.look(world(2, [up])), null);
  assert.equal(check.look(world(2.5, [fallen])), null);
  assert.equal(check.look(world(5.4, [fallen])), null);
  assert.match(check.look(world(5.5, [fallen]))!, /fell/);
});

test("a fall is measured from where the monster was first seen in its area", () => {
  const check = monsters();
  const base = unit({ area: 3, y: 100 });
  const moved = unit({ area: 4, y: -7000 });
  const h4 = hunterAt(4);
  assert.equal(check.look(world(0, [base])), null);
  assert.equal(check.look(world(0.5, [moved], { hunter: h4 })), null);
  assert.equal(check.look(world(4, [moved], { hunter: h4 })), null);
  const deeper = unit({ area: 4, y: -13000.1 });
  assert.equal(check.look(world(4.5, [deeper], { hunter: h4 })), null);
  assert.equal(check.look(world(7.4, [deeper], { hunter: h4 })), null);
  assert.match(check.look(world(7.5, [deeper], { hunter: h4 }))!, /fell/);
});

test("a monster exactly 60000 from the hunter on the ground is not off the map; more is after 3 seconds", () => {
  const edgeCheck = monsters();
  const base = unit();
  const edge = unit({ x: 60000 });
  assert.equal(edgeCheck.look(world(0, [edge])), null);
  assert.equal(edgeCheck.look(world(10, [edge])), null);

  const overCheck = monsters();
  const far = unit({ z: 60000.01 });
  const hunter = hunterAt(3, 30000, 0);
  assert.equal(overCheck.look(world(0, [base], { hunter })), null);
  assert.equal(overCheck.look(world(0.5, [far], { hunter })), null);
  assert.equal(overCheck.look(world(3.4, [far], { hunter })), null);
  assert.match(overCheck.look(world(3.5, [far], { hunter }))!, /off the map/);
});

test("off-map distance is measured on the ground, ignoring height", () => {
  const check = monsters();
  const high = unit({ x: 0, y: 100000, z: 0 });
  assert.equal(check.look(world(0, [high])), null);
  assert.equal(check.look(world(10, [high])), null);
});

test("a monster that comes back within range needs 3 fresh seconds off the map", () => {
  const check = monsters();
  const near = unit();
  const far = unit({ x: 60000.01 });
  assert.equal(check.look(world(0, [near])), null);
  assert.equal(check.look(world(0.5, [far])), null);
  assert.equal(check.look(world(2, [near])), null);
  assert.equal(check.look(world(2.5, [far])), null);
  assert.equal(check.look(world(5.4, [far])), null);
  assert.match(check.look(world(5.5, [far]))!, /off the map/);
});

test("monsters are followed separately by address", () => {
  const check = monsters();
  const a = unit({ address: 0x09000000, x: 0 });
  const b = unit({ address: 0x09000100, x: 50 });
  assert.equal(check.look(world(0, [a, b])), null);
  assert.equal(check.look(world(60, [a, unit({ ...b, x: 60 })])), null);
  const failure = check.look(world(121, [a, unit({ ...b, x: 70 })]));
  assert.match(failure!, /\(0\.0, 0\.0, 0\.0\)/);
  assert.match(failure!, /stuck/);
});

test("a missing hunter looks at nothing and pauses the clocks", () => {
  const check = monsters();
  const m = unit();
  assert.equal(check.look(world(0, [m])), null);
  assert.equal(check.look(world(100, [m])), null);
  assert.equal(check.look(world(150, [m], { hunter: null })), null);
  assert.equal(check.look(world(151, [m])), null);
  assert.equal(check.look(world(270, [m])), null);
  assert.match(check.look(world(271, [m]))!, /stuck/);
});

test("a garbled hunter position looks at nothing", () => {
  for (const hunter of [
    unit({ address: 0x09001000, kind: 0, area: 3, x: Number.NaN }),
    unit({ address: 0x09001000, kind: 0, area: 3, z: Number.POSITIVE_INFINITY }),
  ]) {
    const check = monsters();
    const m = unit();
    assert.equal(check.look(world(0, [m])), null);
    assert.equal(check.look(world(150, [m], { hunter })), null);
  }
});

test("a garbled time looks at nothing", () => {
  const check = monsters();
  const m = unit();
  assert.equal(check.look(world(0, [m])), null);
  assert.equal(check.look(world(Number.NaN, [m])), null);
  assert.equal(check.look(world(121, [m])), null);
  assert.equal(check.look(world(240, [m])), null);
  assert.match(check.look(world(241, [m]))!, /stuck/);
});

test("a garbled large monster in the hunter's area looks at nothing", () => {
  for (const bad of [
    { x: Number.NaN },
    { y: Number.POSITIVE_INFINITY },
    { z: Number.NaN },
    { yaw: Number.NaN },
  ]) {
    const check = monsters();
    const good = unit();
    const weird = unit({ ...good, ...bad });
    assert.equal(check.look(world(0, [good])), null);
    assert.equal(check.look(world(150, [weird])), null);
  }
});

test("garbled small, dead or other-area monsters don't block watching large ones", () => {
  const others = [
    unit({ address: 0x09000200, kind: 1, area: 3, health: 100, maxHealth: 100, x: Number.NaN }),
    unit({ address: 0x09000300, kind: 15, area: 3, health: 0, maxHealth: 1000, x: Number.NaN }),
    unit({ address: 0x09000400, kind: 15, area: 4, health: 1000, maxHealth: 1000, x: Number.NaN }),
  ];
  const check = monsters();
  const m = unit();
  assert.equal(check.look(world(0, [m, ...others])), null);
  assert.match(check.look(world(121, [m, ...others]))!, /stuck/);
});

test("a monster that flies in from high up and lands by the hunter has not fallen", () => {
  const check = monsters();
  assert.equal(check.look(world(0, [unit({ y: 6000.1 })])), null);
  assert.equal(check.look(world(1, [unit({ y: 0 })])), null);
  assert.equal(check.look(world(10, [unit({ y: 0 })])), null);
});

test("rocks to break (em 29) never move and are left alone, a monster beside them isn't", () => {
  const check = monsters();
  const rocks = unit({ kind: 29, maxHealth: 4000, health: 3988 });
  // Unreadable ones don't stop the rest being watched either.
  const garbled = unit({ kind: 29, address: 0x09002000, x: NaN });
  for (let i = 0; i <= 300; i++) assert.equal(check.look(world(i, [rocks, garbled])), null);
  const stuck = unit({ address: 0x09003000 });
  for (let i = 301; i < 421; i++) {
    assert.equal(check.look(world(i, [rocks, garbled, stuck])), null, `at ${i}`);
  }
  assert.match(check.look(world(421, [rocks, garbled, stuck]))!, /em 15 .*stuck/);
});

test("the Veggie Elder and the miner Wyverian stand still and are left alone", () => {
  const check = monsters();
  const elder = unit({ kind: 10, maxHealth: 10000, health: 10000 });
  const miner = unit({ kind: 74, maxHealth: 3000, health: 3000, address: 0x09002000 });
  for (let i = 0; i <= 300; i++)
    assert.equal(check.look(world(i, [elder, miner])), null, `at ${i}`);
});

test("a Basarios disguised as a rock isn't stuck, and its time starts once it wakes", () => {
  const check = monsters();
  const hidden = unit({ kind: 22, action: 22, step: 1 });
  for (let i = 0; i <= 300; i++) assert.equal(check.look(world(i, [hidden])), null, `at ${i}`);
  const awake = { ...hidden, action: 12 };
  for (let i = 301; i < 421; i++) assert.equal(check.look(world(i, [awake])), null, `at ${i}`);
  assert.match(check.look(world(421, [awake]))!, /em 22 .*stuck/);
});

test("only Basarios's own disguise is let off being still", () => {
  for (const other of [
    { kind: 17, group: 0, action: 22 },
    { kind: 22, group: 1, action: 22 },
    { kind: 22, group: 0, action: 21 },
  ]) {
    const check = monsters();
    assert.equal(check.look(world(0, [unit(other)])), null);
    assert.match(check.look(world(120, [unit(other)]))!, /stuck/, JSON.stringify(other));
  }
});

test("a disguised Basarios that falls out of the map is still reported", () => {
  const check = monsters();
  const hidden = { kind: 22, action: 22 };
  assert.equal(check.look(world(0, [unit(hidden)])), null);
  assert.equal(check.look(world(1, [unit({ ...hidden, y: -7000 })])), null);
  assert.match(check.look(world(4, [unit({ ...hidden, y: -7000 })]))!, /fell/);
});
