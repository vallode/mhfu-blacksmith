import assert from "node:assert/strict";
import { test } from "node:test";
import { frozen } from "../scripts/hunt/checks/frozen.js";
import type { Unit, World } from "../scripts/hunt/world.js";

function unit(area: number): Unit {
  return {
    address: 0x08800000,
    kind: 0,
    area,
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
  };
}

function worldAt(
  time: number,
  frames: number,
  place: World["place"] = "town",
  area: number | null = null,
): World {
  return {
    time,
    frames,
    place,
    hunter: area === null ? null : unit(area),
    monsters: [],
    pouch: [],
  };
}

test("town frames stuck for 5 seconds report the place and hunter area", () => {
  const check = frozen();
  assert.equal(check.name, "frozen");
  assert.equal(check.look(worldAt(0, 100, "town", 3)), null);
  assert.equal(check.look(worldAt(4.9, 100, "town", 3)), null);
  const said = check.look(worldAt(5, 100, "town", 3));
  assert.ok(said);
  assert.match(said, /5\.0 seconds/);
  assert.match(said, /town/);
  assert.match(said, /area 3/);
});

test("quest frames stuck for 5 seconds report quest and the hunter's area", () => {
  const check = frozen();
  assert.equal(check.look(worldAt(0, 100, "quest", 7)), null);
  assert.equal(check.look(worldAt(4.9, 100, "quest", 7)), null);
  const said = check.look(worldAt(5, 100, "quest", 7));
  assert.ok(said);
  assert.match(said, /5\.0 seconds/);
  assert.match(said, /quest/);
  assert.match(said, /area 7/);
});

test("loading frames stuck for 20 seconds report loading", () => {
  const check = frozen();
  assert.equal(check.look(worldAt(0, 100, "loading")), null);
  assert.equal(check.look(worldAt(19.9, 100, "loading")), null);
  const said = check.look(worldAt(20, 100, "loading"));
  assert.ok(said);
  assert.match(said, /20\.0 seconds/);
  assert.match(said, /loading/);
  assert.doesNotMatch(said, /hunter area/);
});

test("loading frames stuck with a hunter reports its area too", () => {
  const check = frozen();
  assert.equal(check.look(worldAt(0, 100, "loading", 4)), null);
  assert.equal(check.look(worldAt(19.9, 100, "loading", 4)), null);
  const said = check.look(worldAt(20, 100, "loading", 4));
  assert.ok(said);
  assert.match(said, /loading/);
  assert.match(said, /hunter area 4/);
});

test("a frames change restarts the first timer, and a rise is a change", () => {
  const check = frozen();
  assert.equal(check.look(worldAt(0, 30, "town", 1)), null);
  assert.equal(check.look(worldAt(4.9, 30, "town", 1)), null);
  assert.equal(check.look(worldAt(5, 31, "town", 1)), null);
  assert.equal(check.look(worldAt(9.9, 31, "town", 1)), null);
  const said = check.look(worldAt(10, 31, "town", 1));
  assert.ok(said);
  assert.match(said, /5\.0 seconds/);
});

test("a frames value going down counts as a change", () => {
  const check = frozen();
  assert.equal(check.look(worldAt(0, 100, "town", 1)), null);
  assert.equal(check.look(worldAt(4.9, 100, "town", 1)), null);
  assert.equal(check.look(worldAt(5, 99, "town", 1)), null);
  assert.equal(check.look(worldAt(9.9, 99, "town", 1)), null);
  assert.ok(check.look(worldAt(10, 99, "town", 1)));
});

test("frames rising every step never report the first timer", () => {
  const check = frozen();
  let frames = 0;
  for (let step = 0; step <= 60; step++) {
    const time = step / 10;
    const result = check.look(worldAt(time, frames, "town", 2));
    assert.equal(result, null, `at ${time}s`);
    frames += 3;
  }
});

test("going from loading to quest restarts the first timer", () => {
  const check = frozen();
  assert.equal(check.look(worldAt(0, 7, "loading")), null);
  assert.equal(check.look(worldAt(19, 7, "loading")), null);
  assert.equal(check.look(worldAt(19.1, 7, "quest", 5)), null);
  assert.equal(check.look(worldAt(24, 7, "quest", 5)), null);
  const said = check.look(worldAt(24.1, 7, "quest", 5));
  assert.ok(said);
  assert.match(said, /5\.0 seconds/);
  assert.match(said, /quest/);
  assert.match(said, /area 5/);
});

test("entering loading restarts the first timer with the loading limit", () => {
  const check = frozen();
  assert.equal(check.look(worldAt(0, 7, "town", 1)), null);
  assert.equal(check.look(worldAt(4.9, 7, "town", 1)), null);
  assert.equal(check.look(worldAt(5, 7, "loading")), null);
  assert.equal(check.look(worldAt(24.9, 7, "loading")), null);
  const said = check.look(worldAt(25, 7, "loading"));
  assert.ok(said);
  assert.match(said, /20\.0 seconds/);
  assert.match(said, /loading/);
});

test("loading for 90 seconds is reported even while frames rise", () => {
  const check = frozen();
  let said: string | null = null;
  for (let step = 0; step <= 901; step++) {
    const time = step / 10;
    said = check.look(worldAt(time, step * 3, "loading"));
    if (time < 90) assert.equal(said, null, `at ${time.toFixed(1)}s`);
    else {
      assert.ok(said, `at ${time.toFixed(1)}s`);
      break;
    }
  }
  assert.ok(said);
  assert.match(said, /90\.0 seconds/);
  assert.match(said, /loading/);
  assert.doesNotMatch(said, /frames have not changed/);
});

test("leaving and re-entering loading restarts the second timer", () => {
  const check = frozen();
  assert.equal(check.look(worldAt(0, 0, "loading")), null);
  assert.equal(check.look(worldAt(60, 1800, "loading")), null);
  assert.equal(check.look(worldAt(60.1, 1801, "town")), null);
  assert.equal(check.look(worldAt(60.2, 1802, "loading")), null);
  assert.equal(check.look(worldAt(150.1, 4497, "loading")), null);
  const said = check.look(worldAt(150.2, 4498, "loading"));
  assert.ok(said);
  assert.match(said, /90\.0 seconds/);
  assert.match(said, /loading/);
});

test("the first look only sets the baseline", () => {
  const check = frozen();
  assert.equal(check.look(worldAt(1000, 500, "town", 6)), null);
  assert.equal(check.look(worldAt(1004.9, 500, "town", 6)), null);
  assert.ok(check.look(worldAt(1005, 500, "town", 6)));
});

test("time not advancing does not accumulate", () => {
  const check = frozen();
  assert.equal(check.look(worldAt(12, 5, "loading")), null);
  for (let i = 0; i < 100; i++) {
    assert.equal(check.look(worldAt(12, 5, "loading")), null);
    assert.equal(check.look(worldAt(11, 5, "loading")), null);
  }
});

test("a quest where nothing moves for 90 seconds is frozen, though frames go on", () => {
  const check = frozen();
  for (let t = 0; t < 90; t++) assert.equal(check.look(worldAt(t, t * 30, "quest", 7)), null);
  assert.match(
    check.look(worldAt(90, 2700, "quest", 7))!,
    /nothing in the quest has moved.*area 7/,
  );
});

test("a unit moving, or not being in a quest, starts the 90 seconds again", () => {
  const check = frozen();
  for (let t = 0; t < 89; t++) assert.equal(check.look(worldAt(t, t * 30, "quest", 7)), null);
  const moved = worldAt(89, 89 * 30, "quest", 7);
  moved.hunter!.x = 5;
  assert.equal(check.look(moved), null);
  for (let t = 90; t < 179; t++) assert.equal(check.look(worldAt(t, t * 30, "quest", 7)), null);
  const town = frozen();
  for (let t = 0; t < 200; t++) assert.equal(town.look(worldAt(t, t * 30, "town", 7)), null);
});
