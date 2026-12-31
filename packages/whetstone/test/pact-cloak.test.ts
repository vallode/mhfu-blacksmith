/** The Hunter's Pact's Cloaked (blob/pact-cloak.c): the fade, the map and who asks. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { EXTERNS, HEADER, next, offers, quest, take, QUEST, type Quest } from "./pact-harness.js";
import { amount, penalty, questOffering } from "./pact-helpers.js";

const CLOAKED = /^Cloaked/;
const ON = { ...EXTERNS, rf_pact_cloak: 2 };

/** Where the GE list's global points: a list of our own. */
const LIST = 0x09200000;
/** The scene: its solid layer's buckets at +0x1BC + 5 × 4. */
const SCENE = 0x09300000;
const BUCKETS = 0x09300400;
/** The monster's vtable and its draw (`+0xC`), which writes `DRAWN`. */
const VTABLE = 0x09310000;
const DRAW = 0x09310100;

/** The monster's action group: 4 for flinches, traps and ailments. */
const ACTION_GROUP = 0x298;

const BLEND = 0x21;
const MODE = 0xdf;
const ALPHA = 0x58;
const TEST = 0xdb;
const DEPTH = 0xe7;
const NOTHING = 0;
const cmd = (c: number, v: number) => ((c << 24) | v) >>> 0;
/** A monster's draw as the game makes it: an opaque mesh, then a glow, then an alpha-tested one. */
const DRAWN = [
  cmd(TEST, 0xff0007),
  cmd(BLEND, 0),
  cmd(ALPHA, 0xff),
  0x0a000000, // its call to the mesh's own list
  cmd(BLEND, 1),
  cmd(MODE, 0xa2),
  cmd(ALPHA, 0xff),
  0x0a000100,
  cmd(BLEND, 0),
  cmd(ALPHA, 0x80),
  0x0a000200,
  cmd(BLEND, 1), // a mesh that keeps the glow's mode
  cmd(TEST, 0xff8007),
  cmd(ALPHA, 0xff),
  0x0a000300,
];
/** What the monster's draw writes: `DRAWN` unless a test says otherwise. */
let commands: readonly number[] = DRAWN;
/** Draws `words` in place of `DRAWN`, for `body`. */
function drawing<T>(words: readonly number[], body: () => T): T {
  commands = words;
  try {
    return body();
  } finally {
    commands = DRAWN;
  }
}

/** A quest with Cloaked sealed, and its large monster in slot 0, drawn by `DRAW`. */
function cloakedQuest(): { q: Quest; m: number } {
  const { q } = questOffering(penalty(CLOAKED), 1, "hunt", quest(...defaults()));
  const m = q.monster(0, 3000, 1.5);
  q.cpu.setU32(m, VTABLE);
  q.cpu.setU32(VTABLE + 0xc, DRAW);
  q.cpu.native.set(DRAW, () => {
    let at = q.cpu.u32(ON.rf_pact_ge_list);
    for (const w of commands) {
      q.cpu.setU32(at, w);
      at += 4;
    }
    q.cpu.setU32(ON.rf_pact_ge_list, at);
    return 0;
  });
  take(q, penalty(CLOAKED));
  return { q, m };
}
/** `quest()`'s arguments, with Cloaked's code found. */
function defaults(): Parameters<typeof quest> {
  return [undefined, undefined, undefined, undefined, undefined, undefined, undefined, ON];
}

/** The scene's draw, with the monster alone in the solid layer: the object it put in its place. */
function scene(q: Quest, m: number) {
  q.cpu.setU32(SCENE + 0x1bc + 5 * 4, BUCKETS);
  for (let k = 0; k < 32; k++) q.cpu.setU32(BUCKETS + k * 4, k === 7 ? m : 0);
  q.cpu.setU32(m + 8, 0);
  q.call(ON.rf_pact_scene_draw, SCENE);
  return q.cpu.u32(BUCKETS + 7 * 4);
}

/** Draws the object in the monster's place: the commands it left in the list. */
function draw(q: Quest, node: number) {
  q.cpu.setU32(ON.rf_pact_ge_list, LIST);
  q.cpu.call(q.cpu.u32(q.cpu.u32(node) + 0xc), [node]);
  const words: number[] = [];
  for (let at = LIST; at < q.cpu.u32(ON.rf_pact_ge_list); at += 4) words.push(q.cpu.u32(at));
  return words;
}

/** Whether the map's test shows `m`: unhandled, the game's own answer stands. */
const onMap = (q: Quest, m: number) => !q.call(ON.rf_pact_map_test, 0, m) || q.called() !== 0;
/** How much of `m`'s shadow is drawn, of 255 (monster-shadows.c). */
const shown = (q: Quest, m: number) => q.cpu.call(q.symbol("rf_pact_cloak_shown"), [m]);
const cloaked = (q: Quest, m: number) => q.cpu.call(q.symbol("rf_pact_cloaked"), [m]) !== 0;

test("Cloaked is offered on a hunt where its code was found, and not where it wasn't", () => {
  const without = quest();
  for (let n = 1; n < 300; n++) assert.ok(!next(without, n).some(penalty(CLOAKED)), "not found");
  const { q } = questOffering(penalty(CLOAKED), 1, "hunt", quest(...defaults()));
  assert.ok(q);
});

test("Cloaked's weight is its quest's hardest large monster's, and its zenny with it", () => {
  const q = quest(...defaults());
  // Its offers on a Low Rank hunt of these monsters: a zenny card pays the rank's floor for its weight.
  let n = 0; // each quest a new clock, or it's the last one again
  const zenny = (...ems: number[]) => {
    const paid = new Set<number>();
    for (const end = n + 3000; n < end && paid.size === 0;) {
      q.setUpQuest(90000 + ++n, 1, "hunt");
      ems.forEach((em, k) => q.cpu.setU16(HEADER + 0x640 + k * 60, em));
      q.cpu.setU16(HEADER + 0x640 + ems.length * 60, 0xffff);
      q.settle();
      for (const o of offers(q.frame())) {
        if (CLOAKED.test(o.penalty) && /^Zenny/.test(o.reward)) paid.add(amount(o));
      }
    }
    return [...paid];
  };
  assert.deepEqual(zenny(6), [400], "Yian Kut-Ku: easy");
  assert.deepEqual(zenny(1), [800], "Rathian");
  assert.deepEqual(zenny(53), [1600], "Rajang: hard");
  assert.deepEqual(zenny(6, 1), [800], "the harder of two");
  assert.deepEqual(zenny(6, 75), [1600], "Tigrex with a Kut-Ku");
  assert.deepEqual(zenny(200), [800], "one it doesn't know: 2");
});

test("Cloaked isn't offered on a quest without a large monster", () => {
  const q = quest(...defaults());
  for (let n = 1; n < 300; n++) {
    assert.ok(!next(q, n, 1, "delivery").some(penalty(CLOAKED)), "a delivery with none about");
  }
});

test("Cloaked fades a large monster's alpha out over a second and keeps it off the map", () => {
  const { q, m } = cloakedQuest();
  q.frame();
  assert.ok(cloaked(q, m), "cloaked once sealed, while it still fades");
  assert.ok(!onMap(q, m), "off the map");
  assert.ok(shown(q, m) < 0xff, "its shadow fades with it");
  for (let k = 0; k < 40; k++) q.frame();
  assert.equal(shown(q, m), 0x20);
  assert.equal(shown(q, m + 4), 0xff, "another's is whole");
  const node = scene(q, m);
  assert.notEqual(node, m, "an object of the pact's took its place");
  assert.equal(q.cpu.u32(node + 8), 0, "the next object kept");
  const words = draw(q, node);
  // Blending on, by alpha, and no depth written, before it draws.
  assert.deepEqual(words.slice(0, 3), [cmd(BLEND, 1), cmd(MODE, 0x32), cmd(DEPTH, 1)]);
  const body = words.slice(3, 3 + DRAWN.length);
  const alpha = body[2]! & 0xff;
  assert.ok(alpha >= 0x20 && alpha <= 0x30, `faint, with its shimmer: ${alpha}`);
  assert.deepEqual(body, [
    cmd(TEST, 0xff0007), // a reference of 0 stays 0
    cmd(MODE, 0x32), // blending off became the game's blend
    cmd(ALPHA, alpha),
    0x0a000000,
    cmd(MODE, 0x32), // "on" after a forced one: the game's mode, already on (it sets its own next)
    cmd(MODE, 0xa2),
    cmd(ALPHA, alpha),
    0x0a000100,
    cmd(MODE, 0x32),
    cmd(ALPHA, Math.floor((0x80 * alpha) / 255)),
    0x0a000200,
    cmd(MODE, 0xa2), // "on" brings back the glow's mode, which it would have kept
    cmd(TEST, 0xff0007 | (Math.floor((0x80 * alpha) / 255) << 8)),
    cmd(ALPHA, alpha),
    0x0a000300,
  ]);
  // Then the alpha test, the blend, its mode and depth writes as its own commands left them.
  assert.deepEqual(words.slice(3 + DRAWN.length), [
    cmd(TEST, 0xff8007),
    cmd(MODE, 0xa2),
    cmd(BLEND, 1),
    cmd(DEPTH, 0),
  ]);
});

test("Cloaked puts the game's usual blend and depth writes back where the monster set none", () => {
  const { q, m } = cloakedQuest();
  for (let k = 0; k < 40; k++) q.frame();
  const node = scene(q, m);
  const words = drawing([cmd(ALPHA, 0xff), 0x0a000000], () => draw(q, node));
  assert.deepEqual(words.slice(2 + 3), [cmd(MODE, 0x32), cmd(BLEND, 0), cmd(DEPTH, 0)]);
});

test("Cloaked keeps a mesh's own depth writes off, and puts its last back after", () => {
  const { q, m } = cloakedQuest();
  for (let k = 0; k < 40; k++) q.frame();
  const node = scene(q, m);
  const words = drawing([cmd(DEPTH, 0), 0x0a000000, cmd(DEPTH, 1), 0x0a000100, cmd(DEPTH, 0)], () =>
    draw(q, node),
  );
  assert.deepEqual(words.slice(3, 8), [
    cmd(DEPTH, 1),
    0x0a000000,
    cmd(DEPTH, 1),
    0x0a000100,
    cmd(DEPTH, 1),
  ]);
  assert.deepEqual(words.slice(8), [cmd(MODE, 0x32), cmd(BLEND, 0), cmd(DEPTH, 0)]);
});

test("Cloaked gives a mesh blending on after a forced one the game's mode when the monster set none", () => {
  const { q, m } = cloakedQuest();
  for (let k = 0; k < 40; k++) q.frame();
  const node = scene(q, m);
  const words = drawing([cmd(BLEND, 0), 0x0a000000, cmd(BLEND, 1), 0x0a000100], () =>
    draw(q, node),
  );
  assert.deepEqual(words.slice(3, 7), [cmd(MODE, 0x32), 0x0a000000, cmd(MODE, 0x32), 0x0a000100]);
  assert.deepEqual(words.slice(7), [cmd(MODE, 0x32), cmd(BLEND, 1), cmd(DEPTH, 0)]);
});

test("Cloaked takes its objects back out of buckets the game didn't make anew", () => {
  const { q, m } = cloakedQuest();
  for (let k = 0; k < 40; k++) q.frame();
  const first = scene(q, m);
  assert.notEqual(first, m);
  q.call(ON.rf_pact_scene_draw, SCENE); // drawn again, the buckets as we left them
  const again = q.cpu.u32(BUCKETS + 7 * 4);
  assert.notEqual(again, m, "still faded");
  assert.equal(q.cpu.u32(again + 8), 0, "one object, not ours in ours");
  const words = draw(q, again);
  assert.equal(words.length, 3 + DRAWN.length + 4, "the monster drawn");
});

test("Cloaked shows a monster that's down, and fades it back out once it's up", () => {
  const { q, m } = cloakedQuest();
  for (let k = 0; k < 40; k++) q.frame();
  for (const [field, size, value, group] of [
    [0x521, 1, 2, 0], // asleep
    [0x521, 1, 4, 4], // paralysed
    [0x521, 1, 5, 4], // knocked out
    [0x5f0, 1, 5, 4], // held: a pitfall
    [0x5f2, 1, 5, 4], // a shock trap
    [0x77a, 2, 208, 4], // a Diablos stuck in the ground
  ] as const) {
    q.cpu.setU8(m + ACTION_GROUP, group);
    if (size === 1) q.cpu.setU8(m + field, value);
    else q.cpu.setU16(m + field, value);
    q.frame();
    assert.ok(!cloaked(q, m), `down (${field.toString(16)})`);
    assert.ok(onMap(q, m), "back on the map");
    for (let k = 0; k < 40; k++) q.frame();
    assert.equal(scene(q, m), m, "drawn by the game, fully shown");
    if (size === 1) q.cpu.setU8(m + field, 0);
    else q.cpu.setU16(m + field, 0);
    q.frame();
    assert.ok(cloaked(q, m), "up again");
  }
  q.cpu.setU16(m + 0x2e4, 0);
  q.frame();
  assert.ok(!cloaked(q, m), "dead");
});

test("Cloaked stays through a stagger, whatever the move it cut short left on its timers", () => {
  const { q, m } = cloakedQuest();
  for (let k = 0; k < 40; k++) q.frame();
  // A Yian Kut-Ku's, traced on EU: a timed move (1, 2) set 38 frames and was cut short; they stayed.
  q.cpu.setU32(m + 0x414, 38);
  for (const group of [1, 4, 0, 3]) {
    q.cpu.setU8(m + ACTION_GROUP, group); // moving, staggered, idle, attacking
    for (let k = 0; k < 40; k++) q.frame();
    assert.ok(cloaked(q, m), `cloaked in group ${group}`);
    assert.notEqual(scene(q, m), m, "still faded");
  }
  // A stuck Diablos's frames left over outside a reaction, and a trap's marks run out.
  q.cpu.setU8(m + ACTION_GROUP, 3);
  q.cpu.setU16(m + 0x77a, 120);
  q.cpu.setU8(m + 0x5f0, 0);
  q.cpu.setU8(m + 0x5f2, 0);
  q.frame();
  assert.ok(cloaked(q, m), "not stuck any more");
  q.cpu.setU8(m + ACTION_GROUP, 4);
  q.cpu.setU16(m + 0x77a, 0xffff); // a pitfall's count ends below 0
  q.frame();
  assert.ok(cloaked(q, m), "a hold that ran out");
});

test("Cloaked lets go once the quest is over, and leaves a monster gone from the area", () => {
  const { q, m } = cloakedQuest();
  q.frame();
  assert.ok(cloaked(q, m));
  q.cpu.setU32(m + 4, 2); // no longer active in the hunter's area
  assert.ok(!cloaked(q, m), "not in the area");
  q.cpu.setU32(m + 4, 3);
  q.frame();
  q.cpu.setU8(QUEST, 1);
  q.frame();
  assert.ok(!cloaked(q, m), "the quest over");
});

test("without Cloaked, the scene and the map are the game's", () => {
  const { q } = questOffering(penalty(/^Monsters'/), 1, "hunt", quest(...defaults()));
  const m = q.monster(0, 3000, 1.5);
  take(q, penalty(/^Monsters'/));
  for (let k = 0; k < 40; k++) q.frame();
  assert.equal(scene(q, m), m);
  assert.ok(onMap(q, m));
  assert.ok(!cloaked(q, m));
});

test("Cloaked leaves commands it can't rewrite as they are, and its own before them nothing", () => {
  const { q, m } = cloakedQuest();
  for (let k = 0; k < 40; k++) q.frame();
  const node = scene(q, m);
  const tooMany = Array.from({ length: 0x4001 }, () => cmd(ALPHA, 0xff));
  for (const [why, words] of [
    ["a jump", [...DRAWN, 0x08000000]],
    ["a branch", [...DRAWN, 0x09000000]],
    ["the list's end", [...DRAWN, 0x0c000000]],
    ["too many", tooMany],
  ] as const) {
    const out = drawing(words, () => draw(q, node));
    assert.deepEqual(out.slice(0, 3), [NOTHING, NOTHING, NOTHING], why);
    assert.deepEqual(out.slice(3), words, `${why}: drawn as the game made it`);
  }
});
