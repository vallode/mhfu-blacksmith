// A village ghost's name tag (blob/village-ghosts.c's rf_ghost_tag): the game's
// size near the camera, smaller with the distance past the local hunter's.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bootGhosts } from "./ghosts-boot.js";

const PLAYERS_AT = 0x0b000000;
const CAMERA_AT = 0x0b000010;
const TABLE = 0x0b010000;
const CAMERA = 0x0b020000;
const HUD = 0x0b030000;
const FEET = 0x0b040000;
const NAME = 0x0b040020;
const MAC = 0x0b040040;
const WIDTH = 0x0b040050;
const STACK = 0x09fff000;
const PRINT = 0x088912bc;
const PROJECT = 0x08814674;
const AWAY_NOW = 0x08a90000;
const AWAY_COLOUR = 0x08a90040;
const AWAY_MARK = 0x08a90080;
const MARK = 0x08a900c0;
const LANGUAGES = 0x08a90100;
const SELF_Z = 0x10; // the box's magic, then seq, four bytes, x, y, z
const [GLYPH_W, GLYPH_H, COLOUR] = [0x12c, 0x12d, 0x12e];
const PRINTER = Buffer.from([16, 14, 9]);

/** Tags a hunter `away` from the camera; its own is at `own`; `was` is the tag's last width. The camera looks along +z from 0. */
function tag(
  away: number,
  {
    own = 500,
    name = "Bertrand",
    x = 240,
    was = 0,
    idle = false,
    spoken = 0,
    spoke = [] as number[][],
  } = {},
) {
  const marks: number[][] = [];
  const { cpu, symbol, arg } = bootGhosts(
    {
      rf_away_now: AWAY_NOW,
      rf_away_colour: AWAY_COLOUR,
      rf_away_mark: AWAY_MARK,
      rf_marks_tag: MARK,
      rf_languages_tag: LANGUAGES,
      rf_net_online: 0x10,
      rf_ghost_players: PLAYERS_AT,
      rf_ghost_camera: CAMERA_AT,
      rf_ghost_print: PRINT,
      rf_ghost_project: PROJECT,
    },
    0x0b100000,
  );
  cpu.setU32(PLAYERS_AT, TABLE);
  cpu.setU32(CAMERA_AT, CAMERA);
  cpu.native.set(PROJECT, () => {
    assert.equal(arg(0), CAMERA);
    const at = cpu.bytes(arg(2), 16);
    assert.equal(at.readFloatLE(4), 190, "the head");
    const out = Buffer.alloc(16);
    out.writeFloatLE(at.readFloatLE(0), 0);
    out.writeFloatLE(100, 4);
    out.writeFloatLE(at.readFloatLE(8), 12);
    cpu.write(arg(1), out);
    return 0;
  });
  cpu.native.set(AWAY_COLOUR, () => arg(1) + 30);
  cpu.native.set(AWAY_MARK, () => (marks.push([arg(1) | 0, arg(2) | 0, arg(3)]), prints.length));
  cpu.native.set(MARK, () => {
    assert.equal(prints.length, 0, "the mark, then the name over it");
    return 0;
  });
  cpu.native.set(LANGUAGES, () => (spoke.push([arg(1), arg(2) | 0, arg(3) | 0]), 0));
  const prints: { x: number; y: number; w: number; h: number; colour: number }[] = [];
  cpu.native.set(PRINT, () => {
    assert.equal(arg(3), NAME);
    const [w, h, colour] = cpu.bytes(HUD + GLYPH_W, 3) as unknown as [number, number, number];
    prints.push({ x: arg(1) | 0, y: arg(2) | 0, w, h, colour });
    return 0;
  });
  const float = (at: number, v: number) => {
    const b = Buffer.alloc(4);
    b.writeFloatLE(v);
    cpu.write(at, b);
  };
  float(symbol("rf_ghost_box") + 4 + SELF_Z, own);
  float(FEET, x);
  float(FEET + 4, 0);
  float(FEET + 8, away);
  cpu.write(NAME, Buffer.from(`${name}\0`, "utf16le"));
  cpu.write(HUD + GLYPH_W, PRINTER);
  cpu.write(WIDTH, Buffer.from([was]));
  cpu.reg[29] = STACK;
  cpu.setU32(STACK + 16, WIDTH); // the fifth argument
  cpu.setU32(STACK + 20, idle ? 1 : 0);
  cpu.setU32(STACK + 24, spoken);
  cpu.call(symbol("rf_ghost_tag"), [HUD, FEET, NAME, MAC]);
  assert.deepEqual(cpu.bytes(HUD + GLYPH_W, 3), PRINTER, "the printer is left as it was");
  assert.ok(GLYPH_H === GLYPH_W + 1 && COLOUR === GLYPH_W + 2);
  assert.deepEqual(marks.length, idle && prints.length ? 1 : 0);
  if (idle && prints[1]) {
    const { x, y, w } = prints[1];
    assert.deepEqual(marks[0], [x + (name.length * w) / 2, y, w], "the z's, where the name ends");
  }
  return prints;
}
const size = (prints: ReturnType<typeof tag>) => prints.map((p) => [p.w, p.h]);

test("a tag near the camera is the game's: 16 by 14 glyphs, centred, over a shadow", () => {
  assert.deepEqual(tag(500), [
    { x: 240 - 32 + 1, y: 101, w: 16, h: 14, colour: 1 },
    { x: 240 - 32, y: 100, w: 16, h: 14, colour: 5 },
  ]);
  assert.deepEqual(size(tag(600)), size(tag(500)));
});

test("a tag further away is smaller, still centred, down to 10 by 9", () => {
  assert.deepEqual(size(tag(700))[1], [14, 12]);
  assert.deepEqual(size(tag(800))[1], [12, 11]);
  assert.deepEqual(size(tag(1000))[1], [10, 9]);
  const [, far] = tag(4500);
  assert.deepEqual(far, { x: 240 - 20, y: 100, w: 10, h: 9, colour: 5 });
});

test("a tag keeps its size until the distance is clearly past the step", () => {
  // 16 to 14 is at 640 for a tag not seen before.
  for (const was of [16, 14]) {
    assert.deepEqual(tag(630, { was })[1]!.w, was);
    assert.deepEqual(tag(650, { was })[1]!.w, was);
  }
  assert.equal(tag(670, { was: 16 })[1]!.w, 14);
  assert.equal(tag(610, { was: 14 })[1]!.w, 16);
  assert.equal(tag(500, { was: 10 })[1]!.w, 16);
  assert.equal(tag(4500, { was: 16 })[1]!.w, 10);
});

test("with the camera further back, a hunter beside the local one keeps a tag as big as its own", () => {
  assert.deepEqual(size(tag(750, { own: 750 }))[1], [16, 14]);
  assert.deepEqual(size(tag(900, { own: 750 }))[1], [16, 14]);
  assert.deepEqual(size(tag(1050, { own: 750 }))[1], [14, 12]);
  // Against a wall the camera comes close: the tags don't all shrink for it.
  assert.deepEqual(size(tag(600, { own: 150 }))[1], [16, 14]);
});

test("no tag behind the camera, off the screen's sides, or without a name", () => {
  assert.deepEqual(tag(-100), []);
  assert.deepEqual(tag(500, { x: -41 }), []);
  assert.deepEqual(tag(500, { x: 520 }), []);
  assert.deepEqual(tag(500, { name: "" }), []);
});

test("an away hunter's name is in the dimmed colour, its shadow as ever", () => {
  assert.deepEqual(
    tag(500, { idle: true }).map((p) => p.colour),
    [1, 35],
  );
  assert.equal(tag(4500, { idle: true })[1]!.w, 10);
  assert.deepEqual(tag(-100, { idle: true }), []);
});

test("a tag at its full size has its player's languages over the middle of the name; a smaller one hasn't", () => {
  const spoke: number[][] = [];
  tag(500, { spoken: 5, spoke });
  assert.deepEqual(spoke, [[5, 240, 100]]);
  tag(5000, { spoken: 5, spoke });
  assert.equal(spoke.length, 1);
});
