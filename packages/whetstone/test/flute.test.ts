import assert from "node:assert/strict";
import { test } from "node:test";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { findFluteNote, fluteObjects } from "../src/patches/flute.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { HUD, SAVE, bootBlob, overlayWith } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

const HUD_UPDATE = 0x0890e120;
const SOUND = 0x088d5c74;
const NOTE_CALL = 0x09aa36a0;
const HUNTER = 0x09b30000;
const OTHER_HUNTER = 0x09b38000;
const MANAGER = 0x09b60000;
const MANAGER_GLOBAL = 0x08a62c80;
const EM_CHUNKS = 0x09b80000;
const GAME_TASK = 0x09a5f200;
/** The game's pause: 1 its own, 2 stopped. */
const PAUSE = SAVE + 0x6af1a;
const HOLD = 300;

/** A monster's fields (blob/game.h, blob/flute.c). */
const TARGET = 0x511;
const ENGAGED = 0x503;
const ENGAGE_TIMER = 0x514;
const AGGRO = 0x554;
const AWARE = 0x4b9;
const AWARE_TIMER = 0x4be;
const RESUME_FLAGS = 0x4c1;
const CONTROLLED = 0x6db;

/** Species 1 is large, with an aware time of 600 and an engagement time of 1800; 7 is a siege's. */
const LARGE = 1;
const SIEGE = 7;
const SMALL = 2;

/** With `before` other calls of hook 8 ahead of the Flute's. */
function world(before = 0) {
  const g = bootBlob({
    objects: fluteObjects(),
    externs: {
      rf_flute_site: FIRST_CALL_SITE + before,
      rf_game_task: GAME_TASK,
      rf_monsters: MANAGER_GLOBAL,
      rf_em_chunks: EM_CHUNKS,
    },
    hooks: {
      originals: [{ hook: HOOK.questFrame, target: HUD_UPDATE }],
      calls: [
        ...Array.from({ length: before }, (_, k) => ({ call: 0x09b90000 + k * 4, target: SOUND })),
        { call: NOTE_CALL, target: SOUND },
      ],
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  cpu.native.set(HUD_UPDATE, () => 0);
  const sounds: number[][] = [];
  cpu.native.set(SOUND, (c) => {
    sounds.push([0, 1, 2, 3].map((k) => c.reg[4 + k]! >>> 0));
    return 0x77;
  });
  // game_task is loaded: its name at its load address + 0x20.
  cpu.setU32(GAME_TASK + 0x20, 0x656d6167);
  cpu.setU32(GAME_TASK + 0x24, 0x7361745f);
  cpu.setU32(MANAGER_GLOBAL, MANAGER);
  for (const em of [LARGE, SIEGE]) {
    cpu.setU8(EM_CHUNKS + em * 0x1d0 + 0x14f, 1);
    cpu.setU16(EM_CHUNKS + em * 0x1d0 + 0x146, 1800);
    cpu.setU16(EM_CHUNKS + em * 0x1d0 + 0x148, 600);
  }
  const hunter = (h: number, index: number, { area = 7, flags = 1, group = 0 } = {}) => {
    cpu.setU8(h + 0x4, flags);
    cpu.setU16(h + 0x1e6, index);
    cpu.setU16(h + 0x29a, area);
    cpu.setU8(h + 0x298, group);
  };
  hunter(HUNTER, 2);
  hunter(OTHER_HUNTER, 1);
  g.init(0, SAVE);
  /** A monster in `slot`: active, large, alive, in area 7, going for nobody, unaware. */
  const monster = (
    slot: number,
    m: number,
    { area = 7, hp = 100, flags = 1, species = LARGE } = {},
  ) => {
    cpu.setU32(MANAGER + 0x1220 + slot * 4, m);
    cpu.setU8(m + 0x1e8, species);
    cpu.setU8(m + 0x4, flags);
    cpu.setU16(m + 0x29a, area);
    cpu.setU16(m + 0x2e4, hp);
    cpu.setU8(m + TARGET, 0xff);
    cpu.setU8(m + CONTROLLED, 1);
    cpu.setU8(m + RESUME_FLAGS, 0xff);
    return m;
  };
  /** Hunter `h` plays the Flute: its second note's call, through hook 8. */
  const play = (h = HUNTER, call = before) => cpu.call(hooks.calls[call]!, [h, 0x1a5, 2, 0]) >>> 0;
  const frame = () => cpu.call(hooks.stubs[0]!, [HUD]);
  const frames = (n: number) => {
    for (let k = 0; k < n; k++) frame();
  };
  const goesFor = (m: number, index: number) =>
    cpu.u8(m + TARGET) === index &&
    (cpu.u8(m + ENGAGED) & (1 << index)) !== 0 &&
    cpu.u32(m + AGGRO + index * 4) === 9000;
  return { cpu, hooks, sounds, monster, hunter, play, frame, frames, goesFor };
}

test("the Flute's note still plays, with the game's arguments and result", () => {
  const w = world();
  assert.equal(w.play(), 0x77);
  assert.deepEqual(w.sounds, [[HUNTER, 0x1a5, 2, 0]]);
});

test("playing the Flute calls every large monster in the hunter's area to them", () => {
  const w = world();
  const near = w.monster(0, 0x09b40000);
  const also = w.monster(5, 0x09b41000);
  w.play();
  for (const m of [near, also]) {
    assert.ok(w.goesFor(m, 2));
    assert.equal(w.cpu.u16(m + ENGAGE_TIMER + 2 * 2), 1800);
  }
});

test("a monster that hadn't noticed anyone notices the hunter", () => {
  const w = world();
  const m = w.monster(0, 0x09b40000);
  w.play();
  assert.equal(w.cpu.u8(m + AWARE), 1);
  assert.equal(w.cpu.u16(m + AWARE_TIMER), 600);
  assert.equal(w.cpu.u8(m + RESUME_FLAGS), 0xc0);
});

test("one already aware keeps its aware time", () => {
  const w = world();
  const m = w.monster(0, 0x09b40000);
  w.cpu.setU8(m + AWARE, 1);
  w.cpu.setU16(m + AWARE_TIMER, 123);
  w.play();
  assert.equal(w.cpu.u16(m + AWARE_TIMER), 123);
  assert.equal(w.cpu.u8(m + RESUME_FLAGS), 0xff);
});

test("aggro already above the keeping level isn't lowered", () => {
  const w = world();
  const m = w.monster(0, 0x09b40000);
  w.cpu.setU32(m + AGGRO + 2 * 4, 20000);
  w.play();
  assert.equal(w.cpu.u32(m + AGGRO + 2 * 4), 20000);
  assert.equal(w.cpu.u8(m + TARGET), 2);
});

test("monsters it doesn't call are left alone", () => {
  const w = world();
  const cases = [
    w.monster(0, 0x09b40000, { area: 8 }), // another area
    w.monster(1, 0x09b41000, { hp: 0 }), // dead
    w.monster(2, 0x09b42000, { flags: 0 }), // not active
    w.monster(3, 0x09b43000, { species: SMALL }), // small
    w.monster(4, 0x09b44000, { species: SIEGE }), // a siege's
  ];
  w.play();
  for (const m of cases) {
    assert.equal(w.cpu.u8(m + TARGET), 0xff);
    assert.equal(w.cpu.u8(m + ENGAGED), 0);
    assert.equal(w.cpu.u8(m + AWARE), 0);
  }
});

test("an empty slot or a pointer outside RAM is skipped", () => {
  const w = world();
  w.cpu.setU32(MANAGER + 0x1220, 0);
  w.cpu.setU32(MANAGER + 0x1224, 0x1234);
  const m = w.monster(2, 0x09b40000);
  w.play();
  assert.ok(w.goesFor(m, 2));
});

test("a hunter who is down, inactive, or out of a quest calls nobody", () => {
  for (const setup of [
    (w: ReturnType<typeof world>) => w.hunter(HUNTER, 2, { group: 3 }),
    (w: ReturnType<typeof world>) => w.hunter(HUNTER, 2, { flags: 0 }),
    (w: ReturnType<typeof world>) => w.cpu.setU32(GAME_TASK + 0x20, 0),
    (w: ReturnType<typeof world>) => w.cpu.setU32(MANAGER_GLOBAL, 0),
  ]) {
    const w = world();
    const m = w.monster(0, 0x09b40000);
    setup(w);
    w.play();
    assert.equal(w.cpu.u8(m + TARGET), 0xff);
    assert.equal(w.sounds.length, 1, "the note still plays");
  }
});

test("another call through hook 8 isn't the Flute's", () => {
  const w = world(1);
  const m = w.monster(0, 0x09b40000);
  assert.equal(w.play(HUNTER, 0), 0x77);
  assert.equal(w.cpu.u8(m + TARGET), 0xff);
  w.play(HUNTER, 1);
  assert.ok(w.goesFor(m, 2));
});

test("a called monster stays on the hunter for 10 seconds, whoever it turns to", () => {
  const w = world();
  const m = w.monster(0, 0x09b40000);
  w.play();
  for (let k = 0; k < HOLD; k++) {
    // The game turns it to another hunter each frame.
    w.cpu.setU8(m + TARGET, 1);
    w.cpu.setU8(m + ENGAGED, 0);
    w.cpu.setU32(m + AGGRO + 2 * 4, 0);
    w.frame();
    assert.ok(w.goesFor(m, 2), `frame ${k}`);
  }
  w.cpu.setU8(m + TARGET, 1);
  w.frame();
  assert.equal(w.cpu.u8(m + TARGET), 1, "let go after the hold");
});

test("online, a monster another console runs is left alone, until this one takes it over", () => {
  const w = world();
  const m = w.monster(0, 0x09b40000);
  w.cpu.setU8(m + CONTROLLED, 0);
  w.play();
  w.frame();
  assert.equal(w.cpu.u8(m + TARGET), 0xff);
  assert.equal(w.cpu.u8(m + ENGAGED), 0);
  assert.equal(w.cpu.u8(m + AWARE), 0);
  w.cpu.setU8(m + CONTROLLED, 1);
  w.frame();
  assert.ok(w.goesFor(m, 2));
});

test("the hold doesn't count down while the game is paused", () => {
  const w = world();
  const m = w.monster(0, 0x09b40000);
  w.play();
  w.cpu.setU8(PAUSE, 1);
  w.frames(HOLD * 2);
  w.cpu.setU8(PAUSE, 0);
  w.frames(HOLD - 1);
  w.cpu.setU8(m + TARGET, 1);
  w.frame();
  assert.equal(w.cpu.u8(m + TARGET), 2, "still held on the last frame");
});

test("playing again starts the hold anew", () => {
  const w = world();
  const m = w.monster(0, 0x09b40000);
  w.play();
  w.frames(HOLD - 10);
  w.play();
  w.frames(HOLD - 1);
  w.cpu.setU8(m + TARGET, 1);
  w.frame();
  assert.equal(w.cpu.u8(m + TARGET), 2);
});

test("another hunter's Flute takes a called monster over", () => {
  const w = world();
  const m = w.monster(0, 0x09b40000);
  w.play();
  w.play(OTHER_HUNTER);
  w.frame();
  assert.ok(w.goesFor(m, 1));
});

test("a hold ends when the hunter goes down or leaves, or the monster leaves, dies or is replaced", () => {
  const cases: ((w: ReturnType<typeof world>, m: number) => void)[] = [
    (w) => w.hunter(HUNTER, 2, { group: 3 }),
    (w) => w.hunter(HUNTER, 2, { area: 9 }),
    (w, m) => w.cpu.setU16(m + 0x29a, 9),
    (w, m) => w.cpu.setU16(m + 0x2e4, 0),
    (w) => w.monster(0, 0x09b45000),
    (w) => w.cpu.setU32(GAME_TASK + 0x20, 0),
  ];
  for (const change of cases) {
    const w = world();
    const m = w.monster(0, 0x09b40000);
    w.play();
    change(w, m);
    w.frame();
    // Back as it was: the hold is over for good.
    w.hunter(HUNTER, 2);
    w.cpu.setU32(GAME_TASK + 0x20, 0x656d6167);
    w.monster(0, m);
    w.frame();
    assert.equal(w.cpu.u8(m + TARGET), 0xff);
  }
});

/** The plain Flute's second note on EU, from `move $a0, $s2` to the `b` to the break roll. */
const NOTE = [0x02402021, 0x240501a5, 0x24060002, 0x00003821, 0, 0x24110005, 0x1000001d];
const noteAt = 0x09aa3690;
const jalSound = (0x03 << 26) | ((SOUND >>> 2) & 0x3ffffff);
const words = (...changes: [number, number][]) => {
  const w = [...NOTE];
  w[4] = jalSound;
  for (const [k, v] of changes) w[k] = v;
  return w;
};

test("the finder takes the note's jal and its target", () => {
  const found = findFluteNote(overlayWith(0x09a5f200, [[noteAt, words()]], { size: 0x50000 }));
  assert.ok(typeof found !== "string");
  assert.equal(found.call, NOTE_CALL);
  assert.equal(found.target, SOUND);
  assert.equal(found.site, "rf_flute_site");
});

test("the finder refuses code that isn't the note, or that matches twice", () => {
  const refused = (parts: [number, number[]][]) =>
    findFluteNote(overlayWith(0x09a5f200, parts, { size: 0x50000 }));
  assert.equal(refused([]), "this game's Flute code doesn't match");
  for (const [k, v] of [
    [0, 0x02202021], // another register for the hunter
    [1, 0x240501a9], // the effect flutes' note
    [4, 0x00000000], // no call
    [5, 0x24110008], // other break odds
    [6, 0x00000000], // no branch to the roll
  ] as [number, number][]) {
    assert.equal(
      refused([[noteAt, words([k, v])]]),
      "this game's Flute code doesn't match",
      `word ${k}`,
    );
  }
  assert.equal(
    refused([
      [noteAt, words()],
      [noteAt + 0x100, words()],
    ]),
    "this game's Flute code doesn't match",
  );
});

/** Where each disc has the note's call, and the sound it calls. */
const ON_DISC = {
  EU: [0x09aa36a0, 0x088d5c74],
  US: [0x09aa37a0, 0x088d5c74],
  JP: [0x09a9e970, 0x088d85bc],
  FUC: [0x09a9e970, 0x088d85bc],
} as const;
for (const [region, [call, target]] of Object.entries(ON_DISC)) {
  const disc = realDisc(region as keyof typeof ON_DISC);
  test(`${region}: the Flute's note is found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = findFluteNote(game.gameTask);
    assert.ok(typeof found !== "string", String(found));
    assert.equal(found.call, call);
    assert.equal(found.target, target);
  });
}
