import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import {
  FRAME_SIGNATURE,
  DISPATCH_SIGNATURE,
  FLYING_WORDS,
  REACTION_SIGNATURE,
  SENT_FLYING,
  felyneFlingObjects,
  findFelyneFlingSites,
  maskBranches,
} from "../src/patches/felyne-fling.js";
import { findHookSites } from "../src/patches/game-hooks.js";
import { hi16, jalTo } from "../src/patches/mips.js";
import { SPAWN_SIGNATURE } from "../src/patches/two-comrades.js";
import { memorySource } from "./fixtures.js";
import { type Region, realDisc } from "./real-discs.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const ARG = 0x09900000;
const SAVE = 0x09a00000;
const UNITS = 0x09980000;
/** perks-felyne.c's, stood in for: whether Cat Overboard is owned. */
const OWNED = 0x09b28000;
const EXTERNS = {
  rf_felyne_units: 0x09a4f0c4,
  rf_felyne_step: 0x09a626b8,
  rf_felyne_fling_owned: OWNED,
};
const OTHER_CALL = 0x09ac9b08;
const HUNTER = 0x090b3440;
const COMRADE = 0x090bd530;
const SECOND = 0x090c0000;
const MONSTER = 0x090d0000;
/** The hit's reaction a hunter's attack gives (a stagger), and the one the blob makes it. */
const HUNTERS_HIT = 1;
const FLYING = SENT_FLYING;

/** A quest's units: the hunter in slot 0 and a Comrade in slot 1. */
function quest() {
  const blob = linkBlob(
    [...decodeObjects(RUNTIME_OBJECTS), ...felyneFlingObjects()],
    BLOB,
    EXTERNS,
    Infinity,
    {},
  );
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  cpu.setU32(EXTERNS.rf_felyne_units, UNITS);
  cpu.setU32(UNITS + 0xc, HUNTER);
  cpu.setU8(HUNTER + 0x1e8, 4); // a weapon class
  const comrade = (unit: number, slot: number) => {
    cpu.setU32(UNITS + 0xc + slot * 4, unit);
    cpu.setU8(unit + 0x1e8, 12);
    cpu.setU8(unit + 0x299, 0x11);
  };
  comrade(COMRADE, 1);
  const perk = { owned: true };
  cpu.native.set(OWNED, () => (perk.owned ? 1 : 0));
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);

  /** A hit on `unit` from `by`, waiting for its reaction. */
  const hit = (unit = COMRADE, by = HUNTER, reaction = HUNTERS_HIT) => {
    cpu.setU8(unit + 0x285, 2);
    cpu.setU32(unit + 0x2f4, by);
    cpu.setU16(unit + 0x3ca, reaction);
  };
  /** Hook 8 for the game's call of `target`: the step's by default. */
  const step = (target = EXTERNS.rf_felyne_step) => {
    cpu.setU32(ARG + 28, target);
    cpu.setU32(ARG + 32, 0);
    cpu.call(blob.symbols.get("rf_hook8")!, [ARG]);
    assert.equal(cpu.u32(ARG + 32), 0, "the game's own call still runs");
  };
  /** The hit's reaction, which picks the Comrade's. */
  const reaction = (unit = COMRADE) => cpu.u16(unit + 0x3ca);
  return { cpu, comrade, hit, step, reaction, perk };
}

test("a hunter's hit waiting on the Comrade sends it flying", () => {
  const q = quest();
  q.hit();
  q.step();
  assert.equal(q.reaction(), FLYING);
});

test("every reaction the game answers with a stagger is made one that sends it flying", () => {
  const staggers = [0, 1, 8, 9, 10, 12, 13, 17, 18];
  for (let reaction = 0; reaction < 40; reaction++) {
    const q = quest();
    q.hit(COMRADE, HUNTER, reaction);
    q.step();
    const want = staggers.includes(reaction) ? FLYING : reaction;
    assert.equal(q.reaction(), want, `reaction ${reaction}`);
  }
});

test("without Cat Overboard owned, a hunter's hit is left to the game", () => {
  const q = quest();
  q.perk.owned = false;
  q.hit();
  q.step();
  assert.equal(q.reaction(), HUNTERS_HIT);
  q.perk.owned = true;
  q.step();
  assert.equal(q.reaction(), FLYING, "bought, the next step sends it flying");
});

test("the second Comrade is sent flying too, by an online hunter in another slot", () => {
  const q = quest();
  q.comrade(SECOND, 2);
  const other = 0x090e0000;
  q.cpu.setU32(UNITS + 0xc + 3 * 4, other);
  q.hit(SECOND, other);
  q.step();
  assert.equal(q.reaction(SECOND), FLYING);
  assert.equal(q.reaction(COMRADE), 0, "the one that wasn't hit");
});

test("nothing changes without a hunter's hit waiting", () => {
  const q = quest();
  q.cpu.setU16(COMRADE + 0x3ca, HUNTERS_HIT);
  q.step();
  assert.equal(q.reaction(), HUNTERS_HIT, "no hit");
  q.hit();
  q.cpu.setU32(COMRADE + 0x2f4, 0);
  q.step();
  assert.equal(q.reaction(), HUNTERS_HIT, "nobody's hit");
  q.hit(COMRADE, MONSTER);
  q.step();
  assert.equal(
    q.reaction(),
    HUNTERS_HIT,
    "a monster's (not a unit): the game's own reaction stands",
  );
  q.comrade(SECOND, 2);
  q.hit(COMRADE, SECOND);
  q.step();
  assert.equal(q.reaction(), HUNTERS_HIT, "the other Comrade's");
  q.cpu.setU8(HUNTER + 0x1e9, 1);
  q.hit();
  q.step();
  assert.equal(q.reaction(), HUNTERS_HIT, "a unit that isn't a hunter or a Comrade");
});

test("nothing changes where the game ignores the hit", () => {
  const q = quest();
  q.hit();
  q.cpu.setU16(COMRADE + 0x35e, 30000);
  q.step();
  assert.equal(q.reaction(), HUNTERS_HIT, "while it can't be hit (resting in camp)");
  q.cpu.setU16(COMRADE + 0x35e, 0);
  q.cpu.setU8(COMRADE + 0x299, 0x1f);
  q.step();
  assert.equal(q.reaction(), HUNTERS_HIT, "already flying");
});

test("only the units that are Comrades, and only on the step's call", () => {
  const q = quest();
  q.hit();
  q.step(OTHER_CALL);
  assert.equal(q.reaction(), HUNTERS_HIT, "another call of hook 8");
  q.cpu.setU8(COMRADE + 0x1e8, 5);
  q.step();
  assert.equal(q.reaction(), HUNTERS_HIT, "a hunter in the slot");
  q.cpu.setU8(COMRADE + 0x1e8, 12);
  q.cpu.setU8(COMRADE + 0x1e9, 1);
  q.step();
  assert.equal(q.reaction(), HUNTERS_HIT, "not a hunter-like unit");
  q.cpu.setU8(COMRADE + 0x1e9, 0);
  q.cpu.setU32(EXTERNS.rf_felyne_units, 0);
  q.step();
  assert.equal(q.reaction(), HUNTERS_HIT, "no unit manager");
  q.cpu.setU32(EXTERNS.rf_felyne_units, UNITS);
  q.step();
  assert.equal(q.reaction(), FLYING);
});

const TASK = 0x09a00000;
const REACTION_AT = TASK + 0x100;
const DISPATCH_AT = REACTION_AT + 0x80;
const TABLE = TASK + 0x700;
const FLYING_AT = TASK + 0x600;
const SPAWN_AT = TASK + 0x300;
const FRAME_AT = TASK + 0x500;
const STEP = TASK + 0x800;
const UNIT_GLOBAL = 0x09a4f0c4;

/** A game_task with the reactions, the Comrade's spawn and a quest frame, as asked. */
function gameTask({
  reaction = true,
  dispatch = DISPATCH_AT,
  flying = true,
  spawn = true,
  frame = true,
  hud = STEP + 0x100,
} = {}) {
  const ovl = Buffer.alloc(0x1000);
  ovl.write("MWo3", 0, "latin1");
  ovl.writeUInt32LE(TASK, 0x08);
  ovl.writeUInt32LE(TASK + ovl.length, 0x1c);
  ovl.write("game_task.ovl", 0x20, "latin1");
  const put = (at: number, words: readonly number[]) =>
    words.forEach((w, k) => ovl.writeUInt32LE(w >>> 0, at - TASK + k * 4));
  if (reaction) put(REACTION_AT, REACTION_SIGNATURE);
  const words: number[] = [...DISPATCH_SIGNATURE];
  words[3] = (words[3]! | hi16(TABLE)) >>> 0;
  words[5] = (words[5]! | (TABLE & 0xffff)) >>> 0;
  put(dispatch, words);
  put(TABLE + SENT_FLYING * 4, [FLYING_AT]);
  if (flying) put(FLYING_AT, [FLYING_WORDS[0], jalTo(TASK + 0x40), FLYING_WORDS[2]]);
  if (spawn) {
    const words: number[] = [...SPAWN_SIGNATURE];
    words[13] = (words[13]! | hi16(UNIT_GLOBAL)) >>> 0;
    words[15] = (words[15]! | (UNIT_GLOBAL & 0xffff)) >>> 0;
    put(SPAWN_AT, words);
  }
  if (frame) {
    const words: number[] = [...FRAME_SIGNATURE];
    words[11] = jalTo(STEP);
    put(FRAME_AT, words);
  }
  return {
    gameTask: { index: 1, ovl: parseOvl(ovl) },
    sites: { questFrame: [hud - TASK, STEP + 0x2000 - TASK] },
  };
}

test("the step's call and the unit manager are found", () => {
  const { gameTask: task, sites } = gameTask();
  assert.deepEqual(findFelyneFlingSites(task, sites), {
    externs: { rf_felyne_units: UNIT_GLOBAL, rf_felyne_step: STEP },
    calls: [{ call: FRAME_AT + 11 * 4, target: STEP, overlay: task }],
  });
});

test("a disc whose code doesn't match says what", () => {
  const why = (options: Parameters<typeof gameTask>[0]) => {
    const { gameTask: task, sites } = gameTask(options);
    return findFelyneFlingSites(task, sites);
  };
  assert.equal(why({ reaction: false }), "this game's Comrade reactions don't match");
  const reactions = "this game's Comrade reactions don't match";
  assert.equal(why({ flying: false }), reactions, "reaction 2 doesn't send it flying");
  assert.equal(why({ dispatch: TASK + 0x900 }), reactions, "no jump on the reaction nearby");
  assert.equal(why({ spawn: false }), "this game's quest Comrade code doesn't match");
  assert.equal(why({ frame: false }), "this game's quest frame doesn't match");
  assert.equal(why({ hud: STEP - 4 }), "this game's quest frame doesn't match", "HUD before it");
  assert.equal(why({ hud: STEP + 0x400 }), "this game's quest frame doesn't match", "too far in");
});

test("branches and jumps are masked, field offsets and the action kept", () => {
  assert.equal(maskBranches(0x506001c0), 0x50600000, "beql");
  assert.equal(maskBranches(0x0e69ddd4), 0x0c000000, "jal");
  assert.equal(maskBranches(0x0a69ddd4), 0x08000000, "j");
  assert.equal(maskBranches(0x0461000c), 0x04610000, "bgez");
  assert.equal(maskBranches(0x86230458), 0x86230458, "lh +0x458");
  assert.equal(maskBranches(0x2405001f), 0x2405001f, "action 0x1F");
});

/** The step's call and the step, per disc. */
const STEPS = {
  EU: [0x09a6266c, 0x09a626b8],
  US: [0x09a6276c, 0x09a627b8],
  JP: [0x09a5d9dc, 0x09a5da28],
  FUC: [0x09a5d9dc, 0x09a5da28],
} as const;

for (const name of Object.keys(STEPS) as Region[]) {
  const disc = realDisc(name);
  test(`${name}: the step's call is found`, { skip: disc.skip }, async () => {
    const source = new OverlaySource(memorySource(readFileSync(disc.path)));
    const game = await loadGame(source, new PatchableImage(source).iso);
    const { ovl } = game.gameTask;
    const sites = findHookSites(game.eboot!, ovl.reader.buf, ovl.loadBase);
    assert.notEqual(typeof sites, "string");
    const found = findFelyneFlingSites(game.gameTask, sites as Exclude<typeof sites, string>);
    assert.notEqual(typeof found, "string", String(found));
    const { calls } = found as Exclude<typeof found, string>;
    assert.deepEqual([calls[0]!.call, calls[0]!.target], [...STEPS[name]]);
  });
}
