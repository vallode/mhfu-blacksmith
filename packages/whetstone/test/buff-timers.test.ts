/**
 * Buff timers (blob/buff-timers.c) on the CPU: the quest name plate's two
 * icon calls, with the hunter's status and song bits and timers set, and the
 * finder on the local discs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import {
  buffTimersObjects,
  findBuffIcons,
  findBuffTimers,
  SONG_ICONS,
  STATUS_ICONS,
} from "../src/patches/buff-timers.js";
import { FIRST_CALL_SITE, findHookSites } from "../src/patches/game-hooks.js";
import { codeSegment, segmentOffset } from "../src/patches/mips.js";
import { BUTTON, HUD, HUNTER, SAVE, bootBlob, elfWith } from "./game.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";
import { saved } from "./save-data.js";

const CAP = 0x0882a9dc;
const SONGS = 0x088421c4;
const STATUS_CALL = 0x0884216c;
const SONGS_CALL = 0x08842198;
const TINTED = 0x0882c11c;
const SPRITES = 0x08a00000;
const STATUS_TABLE = 0x08a10000;
const SONG_TABLE = 0x08a10100;
const TINT_INDEX = 0x08a10200;
const TINTS = 0x08a10300;
const ROW_AT = 0x08a10400;
const CTRL = 0x09320000;
const X = 8;
const OWN_Y = 56;
const ROW_X = X + 108;
const STEP = 14;
/** A status's sprite is 100 + its bit here, a song's 200 + its bit. */
const status = (bit: number) => 100 + bit;
const song = (bit: number) => 200 + bit;
const ATTACK = 4;
const DEFENSE = 5;
const ATTACK_TIMER = 0x3d6;
const FULL = 5400;

interface Part {
  x: number;
  y: number;
  w: number;
  h: number;
  rgb: number[];
  sprite: number;
  /** Its first row in the sprite. */
  from: number;
}

/** The plate, with L held and the buffs unfurled unless `folded`. */
function plates({ mode = 2, chosen = 0, rowX = 108, folded = false } = {}) {
  const g = bootBlob({
    objects: buffTimersObjects(),
    externs: {
      rf_buff_status_site: FIRST_CALL_SITE,
      rf_buff_songs_site: FIRST_CALL_SITE + 1,
      rf_buff_row_x: ROW_AT,
      rf_buff_status_sprites: STATUS_TABLE,
      rf_buff_song_sprites: SONG_TABLE,
      rf_buff_tint_index: TINT_INDEX,
      rf_buff_tints: TINTS,
      rf_buff_sprite: TINTED,
      rf_buff_sprites: SPRITES,
      rf_buff_mode: mode,
      rf_add_setting: 0x08a80020,
    },
    hooks: {
      calls: [
        { call: STATUS_CALL, target: CAP },
        { call: SONGS_CALL, target: SONGS },
      ],
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  cpu.fill(SAVE, 0x6af40, 0);
  cpu.fill(HUNTER, 0x2000, 0);
  cpu.fill(SPRITES, 0x1000, 0);
  // Each sprite's u is its number, its v 40.
  for (let n = 100; n < 220; n++)
    [n, 40, 12, 16, 0x8001, 0].forEach((v, k) => cpu.setU16(SPRITES + n * 12 + k * 2, v));
  for (let b = 0; b < STATUS_ICONS; b++) cpu.setU16(STATUS_TABLE + b * 2, status(b));
  for (let b = 0; b < SONG_ICONS; b++) cpu.setU16(SONG_TABLE + b * 2, song(b));
  for (let k = 0; k < 5; k++) cpu.setU8(TINT_INDEX + k, k);
  for (let k = 0; k < 5; k++)
    [255, 100 + k, 0, 1].forEach((v, c) => cpu.setU8(TINTS + k * 4 + c, v));
  cpu.setU16(ROW_AT, rowX);
  const game: string[] = [];
  cpu.native.set(CAP, () => (game.push("cap"), 0));
  cpu.native.set(SONGS, () => (game.push("songs"), 0));
  cpu.native.set(0x08a80020, () => 0);
  let parts: Part[] = [];
  cpu.native.set(TINTED, (c) => {
    const r = (k: number) => c.reg[k]! >>> 0;
    assert.equal(r(4), HUD);
    const record = (SPRITES + Math.imul(c.u32(r(29) + 4), 12)) >>> 0;
    assert.equal(c.u32(r(29)), 255);
    assert.equal(c.u16(record + 4), 12);
    assert.equal(c.u16(record + 6), r(8), "a part is drawn at its own size");
    assert.equal(c.u16(record + 8), 0x8001);
    parts.push({
      x: r(5),
      y: r(6),
      w: r(7),
      h: r(8),
      rgb: [r(9), r(10), r(11)],
      sprite: c.u16(record),
      from: c.u16(record + 2) - 40,
    });
    return 0;
  });
  g.init(0, SAVE);
  cpu.setU8(saved("buff_timers", SAVE), chosen);
  /** A plate's two calls; what the game drew itself, and the row. */
  const plate = (y = OWN_Y) => {
    parts = [];
    game.length = 0;
    cpu.call(hooks.calls[0]!, [HUD, X + 108, y, 18]);
    cpu.call(hooks.calls[1]!, [HUD, HUNTER, X, y]);
    // The one in the spot is drawn over the others: here they go by place.
    return { parts: [...parts].sort((a, b) => a.x - b.x), game: [...game] };
  };
  const hold = (buttons: number, frames: number) => {
    cpu.setU32(CTRL + 4, buttons);
    for (let k = 0; k < frames; k++) g.hook(2, CTRL);
  };
  if (!folded) {
    hold(BUTTON.l, 10);
    for (let k = 0; k < 6; k++) plate();
  }
  const statuses = (...bits: number[]) =>
    cpu.setU16(
      HUNTER + 0x424,
      bits.reduce((m, b) => m | (1 << b), 0),
    );
  const songs = (...bits: number[]) =>
    cpu.setU32(
      HUNTER + 0x6cc,
      bits.reduce((m, b) => m | (1 << b), 0),
    );
  const timer = (at: number, frames: number) => cpu.setU16(HUNTER + at, frames);
  return { cpu, plate, hold, statuses, songs, timer };
}

const WHITE = [255, 255, 255];
const DIM = [82, 82, 82];
const whole = (sprite: number, place: number, rgb = WHITE): Part => ({
  x: ROW_X + place * STEP,
  y: OWN_Y,
  w: 12,
  h: 16,
  rgb,
  sprite,
  from: 0,
});
/** A drained icon: all of it dim, then its rows from `top` down lit. */
const drained = (sprite: number, place: number, top: number): Part[] => [
  whole(sprite, place, DIM),
  { ...whole(sprite, place), y: OWN_Y + top, h: 16 - top, from: top },
];

test("buffs take turns in one spot, 21 frames each, those that run out losing theirs", () => {
  const p = plates({ folded: true });
  p.statuses(0, ATTACK);
  p.songs(1);
  p.timer(0x6a2, 3600);
  const spot = (sprite: number) => ({ parts: [whole(sprite, 0)], game: [] });
  for (const sprite of [status(0), status(ATTACK), song(1), status(0)])
    for (let k = 0; k < 21; k++) assert.deepEqual(p.plate(), spot(sprite));
  assert.deepEqual(p.plate(), spot(status(ATTACK)));
  p.statuses(0);
  assert.deepEqual(p.plate(), spot(song(1)));
  // A lone one stays, and it drains there too.
  p.statuses();
  for (let k = 0; k < 50; k++) assert.deepEqual(p.plate(), spot(song(1)));
  p.timer(0x6a2, 1800);
  assert.deepEqual(p.plate().parts, drained(song(1), 0, 8));
  p.songs();
  assert.deepEqual(p.plate(), { parts: [], game: [] });
});

test("holding L for a third of a second unfurls them from the spot, and letting go folds them back", () => {
  const p = plates({ folded: true });
  p.statuses(0, ATTACK, DEFENSE);
  const xs = () => p.plate().parts.map(({ x }) => x - ROW_X);
  assert.deepEqual(xs(), [0]);
  p.hold(BUTTON.l, 9);
  assert.deepEqual(xs(), [0], "a tap turns the camera");
  p.hold(BUTTON.l, 1);
  const out = Array.from({ length: 6 }, xs);
  assert.deepEqual(out.at(-1), [0, STEP, 2 * STEP]);
  for (let k = 1; k < 6; k++) assert.ok(out[k]![2]! > out[k - 1]![2]!, "further out each frame");
  assert.deepEqual(xs(), out.at(-1));
  p.hold(0, 1);
  assert.deepEqual(Array.from({ length: 5 }, xs), out.slice(0, 5).reverse());
  assert.deepEqual(xs(), [0]);
});

test("with L held the hunter's statuses and songs show side by side, in place of the game's turns", () => {
  const p = plates();
  p.statuses(0, ATTACK);
  p.songs(1);
  p.timer(0x6a2, 3600);
  const { parts, game } = p.plate();
  assert.deepEqual(game, []);
  assert.deepEqual(parts, [whole(status(0), 0), whole(status(ATTACK), 1), whole(song(1), 2)]);
  // Nothing on: no row.
  p.statuses();
  p.songs();
  assert.deepEqual(p.plate(), { parts: [], game: [] });
});

test("another hunter's plate, and every plate with it off, is the game's", () => {
  const p = plates();
  p.statuses(ATTACK);
  assert.deepEqual(p.plate(OWN_Y + 20), { parts: [], game: ["cap", "songs"] });
  const off = plates({ chosen: 1 });
  off.statuses(ATTACK);
  assert.deepEqual(off.plate(), { parts: [], game: ["cap", "songs"] });
  assert.deepEqual(plates({ mode: 1 }).plate().game, ["cap", "songs"]);
  assert.deepEqual(plates({ mode: 1, chosen: 2 }).plate().game, []);
});

test("an icon drains from the top with its timer, from the most the timer has been", () => {
  const p = plates();
  p.statuses(ATTACK);
  p.timer(ATTACK_TIMER, FULL);
  assert.deepEqual(p.plate().parts, [whole(status(ATTACK), 0)]);
  p.timer(ATTACK_TIMER, FULL / 2);
  assert.deepEqual(p.plate().parts, drained(status(ATTACK), 0, 8));
  // Used again: full.
  p.timer(ATTACK_TIMER, FULL);
  assert.deepEqual(p.plate().parts, [whole(status(ATTACK), 0)]);
  // Run out over a Demondrug: lit, and the next, shorter one starts full.
  p.timer(ATTACK_TIMER, 0);
  assert.deepEqual(p.plate().parts, [whole(status(ATTACK), 0)]);
  p.timer(ATTACK_TIMER, 1000);
  assert.deepEqual(p.plate().parts, [whole(status(ATTACK), 0)]);
});

test("one used again before it runs out is full at its new time, longer or shorter", () => {
  const p = plates();
  p.statuses(ATTACK);
  p.songs(1);
  for (const at of [ATTACK_TIMER, 0x6a2]) p.timer(at, FULL);
  p.plate();
  for (const at of [ATTACK_TIMER, 0x6a2]) p.timer(at, 400);
  p.plate();
  for (const at of [ATTACK_TIMER, 0x6a2]) p.timer(at, 1800);
  assert.deepEqual(p.plate().parts, [whole(status(ATTACK), 0), whole(song(1), 1)]);
  for (const at of [ATTACK_TIMER, 0x6a2]) p.timer(at, 900);
  assert.deepEqual(p.plate().parts, [...drained(status(ATTACK), 0, 8), ...drained(song(1), 1, 8)]);
});

test("the timers the game reads unsigned drain from past 32767, the others are out below 0", () => {
  for (const [bit, at, wide] of [
    [4, 0x3d6, true],
    [5, 0x3da, true],
    [7, 0x624, true],
    [8, 0x626, true],
    [10, 0x628, true],
    [9, 0x10fa, false],
    [11, 0x110e, false],
    [12, 0x1112, false],
  ] as const) {
    const p = plates();
    p.statuses(bit);
    p.timer(at, 0xfff0);
    p.plate();
    p.timer(at, 0xfff0 / 2);
    const expected = wide ? drained(status(bit), 0, 8) : [whole(status(bit), 0)];
    assert.deepEqual(p.plate().parts, expected, String(bit));
  }
});

test("the row starts where the disc's plate has its icon", () => {
  const p = plates({ rowX: 100 });
  p.statuses(ATTACK);
  assert.equal(p.plate().parts[0]!.x, X + 100);
});

test("in its last 10 seconds an icon flashes between full and drained, a quarter second each", () => {
  const p = plates();
  p.statuses(DEFENSE);
  p.timer(0x3da, FULL);
  p.plate();
  const lit: boolean[] = [];
  for (let t = 320; t > 0; t--) {
    p.timer(0x3da, t);
    const { parts } = p.plate();
    assert.deepEqual(
      parts,
      parts.length === 1 ? [whole(status(DEFENSE), 0)] : drained(status(DEFENSE), 0, 15),
    );
    lit.push(parts.length === 1);
  }
  assert.ok(
    lit.slice(0, 20).every((on) => !on),
    "no flash before 300 frames",
  );
  const last = lit.slice(20);
  const turns = last.flatMap((on, k) => (k && on !== last[k - 1] ? [k] : []));
  assert.ok(turns.length > 30);
  for (let k = 1; k < turns.length; k++) assert.equal(turns[k]! - turns[k - 1]!, 8);
});

test("each status has its own timer, and only a Long Sword its glow", () => {
  const timers = { 5: 0x3da, 7: 0x624, 8: 0x626, 9: 0x10fa, 10: 0x628, 11: 0x110e, 12: 0x1112 };
  for (const [bit, at] of Object.entries(timers)) {
    const p = plates();
    p.statuses(Number(bit));
    p.timer(at, FULL);
    p.plate();
    p.timer(at, FULL / 2);
    assert.deepEqual(p.plate().parts, drained(status(Number(bit)), 0, 8), bit);
  }
  const p = plates();
  p.statuses(ATTACK);
  p.timer(0x610, 1000);
  p.plate();
  p.timer(0x610, 500);
  assert.deepEqual(p.plate().parts, [whole(status(ATTACK), 0)]);
  p.cpu.setU8(HUNTER + 0x1e8, 7);
  p.timer(0x610, 1000);
  p.plate();
  p.timer(0x610, 500);
  assert.deepEqual(p.plate().parts, drained(status(ATTACK), 0, 8));
  // A seed that ends later is the one it shows.
  p.timer(ATTACK_TIMER, FULL);
  assert.deepEqual(p.plate().parts, [whole(status(ATTACK), 0)]);
});

test("a song drains by its own effect's timer, the element ones in their colours", () => {
  for (const [bit, effect] of [
    [0, 0],
    [4, 4],
    [5, 7],
    [13, 15],
  ] as const) {
    const p = plates();
    p.songs(bit);
    p.timer(0x6a0 + effect * 2, 7200);
    p.plate();
    p.timer(0x6a0 + effect * 2, 1800);
    assert.deepEqual(p.plate().parts, drained(song(bit), 0, 12), String(bit));
  }
  const p = plates();
  p.songs(14, 18);
  p.timer(0x6a0 + 16 * 2, 7200);
  p.timer(0x6a0 + 20 * 2, 7200);
  assert.deepEqual(p.plate().parts, [
    whole(song(14), 0, [255, 100, 0]),
    whole(song(18), 1, [255, 104, 0]),
  ]);
});

test("more than twelve icons take turns, a row of them for two seconds each", () => {
  const p = plates();
  const all = [
    ...Array.from({ length: STATUS_ICONS }, (_, b) => status(b)),
    ...Array.from({ length: SONG_ICONS }, (_, b) => song(b)),
  ];
  const shown = () => p.plate().parts.map(({ x, sprite }) => [x, sprite]);
  const rowOf = (icons: number[]) => icons.map((s, k) => [ROW_X + k * STEP, s]);
  p.statuses(...Array(STATUS_ICONS).keys());
  p.songs(...Array(SONG_ICONS).keys());
  for (const from of [0, 12, 24, 0])
    for (let k = 0; k < 60; k++) assert.deepEqual(shown(), rowOf(all.slice(from, from + 12)));
  // Twelve is one row, which stays.
  p.statuses(...Array(12).keys());
  p.songs();
  for (let k = 0; k < 130; k++) assert.deepEqual(shown(), rowOf(all.slice(0, 12)));
});

test("an EBOOT without the plate's icons says so", () => {
  assert.match(String(findBuffIcons(Buffer.alloc(64))), /ELF/);
  assert.match(String(findBuffIcons(elfWith([]))), /status icons weren't found/);
});

for (const region of ["EU", "US", "JP", "FUC"] satisfies Region[]) {
  const disc = realDisc(region);
  test(
    `on the ${region} disc the plate's calls and icons are found`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const { reader, loadBase } = game.gameTask.ovl;
      const sites = findHookSites(game.eboot, reader.buf, loadBase);
      assert.ok(typeof sites !== "string", String(sites));
      const found = findBuffTimers(game.eboot, sites, true);
      assert.ok(typeof found !== "string", String(found));
      const segment = codeSegment(game.eboot)!;
      const rowX = game.eboot.readUInt16LE(segmentOffset(segment)(found.externs.rf_buff_row_x));
      assert.equal(rowX, region === "EU" || region === "US" ? 108 : 100);
      if (region !== "EU") return;
      assert.deepEqual(
        found.calls.map((c) => [c.call, c.target]),
        [
          [STATUS_CALL, CAP],
          [SONGS_CALL, SONGS],
        ],
      );
    },
  );
}
