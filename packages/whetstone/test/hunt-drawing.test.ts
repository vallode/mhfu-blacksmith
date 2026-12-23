import assert from "node:assert/strict";
import { test } from "node:test";
import { drawing } from "../scripts/hunt/checks/drawing.js";
import { findBadDrawing } from "../scripts/hunt/psp.js";
import type { World } from "../scripts/hunt/world.js";

test("a bad address given to the graphics chip is found in the log", () => {
  const line = (what: string) => `52:01:123 user_main E[G3D]: GPU/GPUCommon.cpp:1190 ${what}\n`;
  assert.equal(
    findBadDrawing(line("Bad vertex address 5a5a5a5a!")),
    "Bad vertex address 0x5a5a5a5a",
  );
  for (const op of ["CALL", "JUMP", "BJUMP"]) {
    assert.equal(
      findBadDrawing(line(`${op} to illegal address 0b000000 - ignoring! data=000000`)),
      `${op} to illegal address 0x0b000000`,
    );
  }
  assert.equal(findBadDrawing(line("Unexpected: draw")), null);
});

test("the check fails only a look that saw one", () => {
  const check = drawing();
  const world: World = {
    time: 0,
    frames: 0,
    place: "quest",
    hunter: null,
    monsters: [],
    pouch: [],
  };
  assert.equal(check.look(world), null);
  assert.equal(check.look({ ...world, badDrawing: null }), null);
  assert.match(
    check.look({ ...world, badDrawing: "Bad vertex address 0x5a5a5a5a" })!,
    /bad address/,
  );
});
