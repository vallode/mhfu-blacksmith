// New gestures (blob/new-gestures.c, src/patches/new-gestures.ts): the second
// page's cursor, names and choice, and an action of ours run as Bow.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cachePaths } from "mhfu-extract/src/cli/paths.js";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { bake } from "../scripts/gestures/bake.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { DRAFTS } from "../src/gestures/drafts.js";
import { NEW_GESTURES, readHunter } from "../src/gestures/motions.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { codeSegment, segmentWords } from "../src/patches/mips.js";
import { findGestures, gestureMotions, newGesturesObjects } from "../src/patches/new-gestures.js";
import { bootBlob, HUD } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

/** EU's addresses. */
const EXTERNS = {
  rf_gestures_input: 0x0883ba38,
  rf_gestures_draw: 0x0883b870,
  rf_gestures_names: 0x089ad030,
  rf_gestures_rect: 0x0893b3e8,
  rf_gestures_actions: 0x089b64fc,
  rf_gestures_town: 0x09aafbf0,
  rf_gestures_quest: 0x09a8bbb0,
  rf_gestures_bank: 0x09a4f0c4,
};
const NAME_OF = 0x0885151c;
const CALLS = [
  { call: 0x0882a9c0, target: EXTERNS.rf_gestures_input },
  { call: 0x0883484c, target: EXTERNS.rf_gestures_draw },
  { call: 0x0883b9a4, target: NAME_OF },
  { call: 0x09aa9474, target: EXTERNS.rf_gestures_town },
  { call: 0x09a67518, target: EXTERNS.rf_gestures_quest },
];
const [INPUT, DRAW, NAME, TOWN, QUEST] = [0, 1, 2, 3, 4];
const TEXT = {
  rf_printer: 0x08a631a8,
  rf_print: 0x0882f2c4,
  rf_fill: 0x0882d8dc,
  rf_sound: 0x08883988,
  rf_sound_object: 0x08a62d8c,
};
const PRINTER = 0x099712c0;
const HUNTER = 0x09100000;
const HOLDER = 0x09200000;
const BANK = 0x09210000;
const RIGHT = 0x20;
const LEFT = 0x80;
const UP = 0x10;
const DOWN = 0x40;
const L = 0x100;
const R = 0x200;
const CROSS = 0x4000;
const BOW = 9;
const SHRUG = 634;
/** What the game's page gives for its names: the message's number. */
const nameId = (k: number) => 0x4f3 + k;

function game() {
  const motions = Buffer.alloc(20);
  [1, 12, 16, 0x80000002, 0x80000002].forEach((w, k) => motions.writeUInt32LE(w, k * 4));
  const g = bootBlob({
    objects: newGesturesObjects(),
    externs: { ...EXTERNS, ...TEXT, rf_gestures_name_site: FIRST_CALL_SITE + NAME },
    data: { rf_new_gesture_motions: motions },
    hooks: { calls: CALLS },
  });
  const { cpu, arg } = g;
  cpu.setU32(TEXT.rf_printer, PRINTER);
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU32(HUNTER, 0);
  cpu.setU32(EXTERNS.rf_gestures_bank, HOLDER);
  cpu.setU32(HOLDER + 0x40, BANK);
  // Tables 6 and 7, of 45 motions each.
  for (const [k, at] of [
    [6, 0x100],
    [7, 0x200],
  ] as const) {
    cpu.setU32(BANK + k * 8, 45);
    cpu.setU32(BANK + k * 8 + 4, at);
    for (let m = 0; m < 45; m++) cpu.setU32(BANK + at + m * 4, 0xffffffff);
  }
  for (let k = 0; k < 12; k++) cpu.setU16(EXTERNS.rf_gestures_names + k * 2, nameId(k));
  [88, 40, 304, 72].forEach((v, k) => cpu.setU16(EXTERNS.rf_gestures_rect + k * 2, v));
  [0, 2, 9, 15, 16, 11, 7, 14, 8, 5, 10, 13, 3, 0, 0, 0].forEach((v, k) =>
    cpu.setU8(EXTERNS.rf_gestures_actions + k, v),
  );
  const sounds: number[] = [];
  const texts: string[] = [];
  cpu.native.set(TEXT.rf_sound, () => (sounds.push(arg(2)), 0));
  cpu.native.set(TEXT.rf_fill, () => 0);
  cpu.native.set(TEXT.rf_print, () => (texts.push(cpu.string(arg(3))), 0));
  /** The game's own input: round at every edge, and × takes the choice. */
  let moves = 0;
  cpu.native.set(EXTERNS.rf_gestures_input, () => {
    const [hud, keys] = [arg(0), arg(1)];
    let [row, col] = [cpu.u8(hud + 0x57f) >> 2, cpu.u8(hud + 0x57f) & 3];
    if (keys & LEFT) col = (col + 3) % 4;
    else if (keys & RIGHT) col = (col + 1) % 4;
    else if (keys & UP) row = (row + 2) % 3;
    else if (keys & DOWN) row = (row + 1) % 3;
    if (row * 4 + col !== cpu.u8(hud + 0x57f)) moves++;
    cpu.setU8(hud + 0x57f, row * 4 + col);
    if (keys & CROSS) cpu.setU8(cpu.u32(hud + 0x530) + 0x565, row * 4 + col + 1);
    return keys;
  });
  cpu.native.set(EXTERNS.rf_gestures_draw, () => 5);
  cpu.native.set(NAME_OF, () => arg(1));
  g.init(0);
  const calls = g.hooks!.calls;
  return {
    cpu,
    sounds,
    texts,
    /** The cursor's moves the game has made, and sounded. */
    moves: () => moves,
    motionsAt: (motion: number) =>
      cpu.u32(BANK + (motion < 700 ? 0x100 : 0x200) + (motion % 100) * 4),
    at: (page: number, cursor: number) => {
      cpu.setU8(HUD + 0x57e, page);
      cpu.setU8(HUD + 0x57f, cursor);
    },
    press(keys: number) {
      assert.equal(cpu.call(calls[INPUT]!, [HUD, keys]), keys, "the game gets its buttons back");
      return [cpu.u8(HUD + 0x57e), cpu.u8(HUD + 0x57f)];
    },
    choice: () => cpu.u8(HUNTER + 0x565),
    draw() {
      texts.length = 0;
      assert.equal(cpu.call(calls[DRAW]!, [HUD]), 5);
      return Array.from({ length: 12 }, (_, k) => cpu.call(calls[NAME]!, [1, nameId(k)]));
    },
    /** A frame of the hunter's action, in the town or a quest, with the game's own part `run`. */
    act(where: number, run: () => void) {
      const own = [EXTERNS.rf_gestures_town, EXTERNS.rf_gestures_quest];
      for (const target of own) cpu.native.set(target, () => (run(), 3));
      assert.equal(cpu.call(calls[where]!, [HUNTER]), 3);
    },
  };
}

test("the cursor turns the page off either side, in the row it's in or the last there is", () => {
  const g = game();
  const moves: [from: [number, number], keys: number, to: [number, number]][] = [
    [[0, 0], RIGHT, [0, 1]],
    [[0, 3], RIGHT, [1, 0]],
    [[0, 11], RIGHT, [1, 0]],
    [[0, 0], LEFT, [1, 0]],
    [[0, 8], LEFT, [1, 0]],
    [[0, 6], LEFT, [0, 5]],
    [[1, 0], RIGHT, [0, 0]],
    [[1, 0], LEFT, [0, 3]],
    [[0, 0], UP, [0, 8]],
    [[0, 8], DOWN, [0, 0]],
    // Nothing above or below Shrug.
    [[1, 0], UP, [1, 0]],
    [[1, 0], DOWN, [1, 0]],
    [[0, 5], 0, [0, 5]],
    [[1, 0], 0, [1, 0]],
  ];
  for (const [from, keys, to] of moves) {
    g.at(...from);
    assert.deepEqual(g.press(keys), to, `${from} ${keys.toString(16)}`);
  }
  assert.deepEqual(g.sounds, [], "the game has made its cursor's sound");
});

test("with no hunter up the page is the game's alone", () => {
  const g = game();
  g.cpu.setU32(HUD + 0x530, 0);
  g.at(0, 0);
  assert.deepEqual(g.press(RIGHT), [0, 1]);
  assert.deepEqual(g.press(0), [0, 1]);
});

test("up and down on the second page are no move of the game's, which would sound", () => {
  const g = game();
  g.at(1, 0);
  g.press(UP);
  g.press(DOWN);
  assert.equal(g.moves(), 0);
  g.press(RIGHT);
  assert.equal(g.moves(), 1);
});

test("the blob names each motion the patch brings, in its order", () => {
  const g = game();
  g.at(1, 0);
  const named = g.draw().map((at) => g.cpu.string(at));
  assert.deepEqual(
    named.filter(Boolean).map((name) => name.toLowerCase()),
    [...NEW_GESTURES],
  );
});

test("a disc whose hunter's motions can't be read says why, and throws nothing", () => {
  const disc = (read: () => Buffer, fileCount = 1e6) =>
    ({ region: "EU", dataBin: { fileCount, read } }) as unknown as Parameters<
      typeof gestureMotions
    >[0];
  for (const broken of [
    disc(() => Buffer.alloc(64)),
    disc(() => assert.fail("read past its files"), 1),
    disc(() => {
      throw new Error("bad file");
    }),
  ])
    assert.match(String(gestureMotions(broken)), /motions can't be read|isn't where/);
});

test("L and R turn the page, with a sound", () => {
  const g = game();
  for (const button of [L, R]) {
    g.at(0, 6);
    assert.deepEqual(g.press(button), [1, 0]);
    assert.deepEqual(g.press(button), [0, 0]);
  }
  assert.deepEqual(g.sounds, [0x11, 0x11, 0x11, 0x11]);
});

test("a choice on the first page is the game's, on the second one past its last", () => {
  const g = game();
  g.at(0, 4);
  assert.deepEqual(g.press(CROSS), [0, 4]);
  assert.equal(g.choice(), 5);
  assert.equal(g.cpu.u8(EXTERNS.rf_gestures_actions + 13), 0, "the game's table is left alone");

  g.cpu.setU8(HUNTER + 0x565, 0);
  g.at(1, 0);
  assert.deepEqual(g.press(CROSS), [1, 0]);
  assert.equal(g.choice(), 13);
  assert.deepEqual(
    [12, 13, 14, 15].map((k) => g.cpu.u8(EXTERNS.rf_gestures_actions + k)),
    [3, 0x20, 0, 0],
  );

  // A choice the hunter has yet to take stays.
  g.at(1, 0);
  g.press(0);
  assert.equal(g.choice(), 13);
  // Never past what's there.
  g.cpu.setU8(HUNTER + 0x565, 0);
  g.at(1, 2);
  g.press(CROSS);
  assert.equal(g.choice(), 0);
});

test("the names are the game's on the first page and ours on the second, and a tab says which", () => {
  const g = game();
  g.at(0, 0);
  assert.deepEqual(
    g.draw(),
    Array.from({ length: 12 }, (_, k) => nameId(k)),
  );
  assert.deepEqual(g.texts, ["~B04~C051/2~C00~B05"]);
  g.at(1, 0);
  assert.deepEqual(
    g.draw().map((at) => g.cpu.string(at)),
    ["Shrug", ...Array.from({ length: 11 }, () => "")],
  );
  assert.deepEqual(g.texts, ["~B04~C052/2~C00~B05"]);
});

for (const [where, site] of [
  ["the town", TOWN],
  ["a quest", QUEST],
] as const) {
  test(`an action of ours in ${where} is Bow's to the game, with our motion`, () => {
    const g = game();
    const { cpu } = g;
    const unit = () => ({
      group: cpu.u8(HUNTER + 0x298),
      action: cpu.u8(HUNTER + 0x299),
      motion: [cpu.u16(HUNTER + 0x324), cpu.u16(HUNTER + 0x326)],
    });
    const seen: number[] = [];
    const bow = () => {
      seen.push(cpu.u8(HUNTER + 0x299));
      if (cpu.u8(HUNTER + 0x1d5)) return;
      cpu.setU8(HUNTER + 0x1d5, 1);
      cpu.setU16(HUNTER + 0x324, 621);
      cpu.setU16(HUNTER + 0x326, 721);
      cpu.setU32(HUNTER + 0x614, 0x185);
    };
    cpu.setU8(HUNTER + 0x298, 6);
    cpu.setU8(HUNTER + 0x299, 0x20);
    g.act(site, bow);
    assert.deepEqual(unit(), { group: 6, action: 0x20, motion: [SHRUG, SHRUG + 100] });
    assert.deepEqual(
      [0x32c, 0x32e, 0x334, 0x336].map((at) => cpu.u16(HUNTER + at)),
      [0, 0, 6, 6],
    );
    assert.equal(cpu.u32(HUNTER + 0x614), 5, "the animator loads it");
    for (const motion of [SHRUG, SHRUG + 100])
      assert.equal(cpu.u32(BANK + g.motionsAt(motion)), 0x80000002, "it's in the game's table");
    assert.equal(g.motionsAt(SHRUG + 1), 0xffffffff);

    // The next frames leave the motion be.
    cpu.setU32(HUNTER + 0x614, 0x185);
    g.act(site, bow);
    assert.deepEqual(unit(), { group: 6, action: 0x20, motion: [SHRUG, SHRUG + 100] });
    assert.equal(cpu.u32(HUNTER + 0x614), 0x185);

    // Bow's end, and a walk that cuts it short, are the game's.
    g.act(site, () => {
      bow();
      cpu.setU8(HUNTER + 0x298, 0);
      cpu.setU8(HUNTER + 0x299, 4);
    });
    assert.deepEqual(unit(), { group: 0, action: 4, motion: [SHRUG, SHRUG + 100] });
    assert.deepEqual(seen, [BOW, BOW, BOW]);
  });

  test(`the game's gestures in ${where} are as they were`, () => {
    const g = game();
    g.cpu.setU8(HUNTER + 0x298, 6);
    for (const action of [2, BOW, 0x11, 0x1f, 0x21]) {
      g.cpu.setU8(HUNTER + 0x299, action);
      let saw = 0;
      g.act(site, () => (saw = g.cpu.u8(HUNTER + 0x299)));
      assert.equal(saw, action);
      assert.equal(g.motionsAt(SHRUG), 0xffffffff);
    }
  });
}

test("with no table of motions up, or a short one, nothing is written", () => {
  const g = game();
  const ready = () => {
    g.cpu.setU8(HUNTER + 0x298, 6);
    g.cpu.setU8(HUNTER + 0x299, 0x20);
    g.cpu.setU8(HUNTER + 0x1d5, 0);
    g.act(TOWN, () => g.cpu.setU8(HUNTER + 0x1d5, 1));
  };
  g.cpu.setU32(EXTERNS.rf_gestures_bank, 0);
  ready();
  g.cpu.setU32(EXTERNS.rf_gestures_bank, HOLDER);
  g.cpu.setU32(HOLDER + 0x40, 0);
  ready();
  g.cpu.setU32(HOLDER + 0x40, BANK);
  g.cpu.setU32(BANK + 6 * 8, 34);
  ready();
  assert.equal(g.motionsAt(SHRUG), 0xffffffff);
});

test("the drafts are what the gestures' scripts make", (t) => {
  const files = path.join(cachePaths().unpacked, "data-bin");
  if (!existsSync(files)) return t.skip("no extract cache: run pnpm link:cache");
  const hunter = readHunter((name) => readFileSync(path.join(files, name)));
  assert.ok(typeof hunter !== "string");
  const made = bake(hunter);
  for (const name of NEW_GESTURES)
    for (const text of DRAFTS[name]) assert.ok(made.includes(text), `${name}: run bake.ts`);
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`the ${region} disc has the page, the gestures and room for a motion`, disc, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const segment = codeSegment(game.eboot)!;
    const found = findGestures(game, { segment });
    assert.ok(typeof found !== "string", String(found));
    assert.equal(found.calls.length, 8);
    if (region === "EU") assert.deepEqual(found.externs, EXTERNS);
    const at = segmentWords(game.eboot, segment);
    assert.equal(at(found.externs.rf_gestures_rect!), (40 << 16) | 88);
    const motions = gestureMotions(game);
    assert.ok(typeof motions !== "string", String(motions));
    assert.equal(motions.readUInt32LE(0), NEW_GESTURES.length);
    for (let k = 0; k < NEW_GESTURES.length * 2; k++)
      assert.equal(motions.readUInt32LE(motions.readUInt32LE(4 + k * 4)), 0x80000002);
  });
}
