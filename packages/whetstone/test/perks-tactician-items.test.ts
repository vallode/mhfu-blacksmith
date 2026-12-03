import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE, HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const RATE = 0x0890e000;
const HAS_SKILL = 0x0890e100;
const TACTICIAN_CALL = 0x08910000;
const BOMB_CALL = 0x09b00000;
const BOMB_FLAG_CALL = 0x09b00010;
const HUNTER = 0x09b30000;
const INPUT = 0x09b40000;
/** `struct rf_save_data`'s perks (`blob/rf.h`): a bit per perk owned. */
const PERKS = SAVE + 0x666e0 + 0x7c4;

/** The track's sites: they follow the calls the test assembles. */
const SITES = {
  rf_perks_tactician_items_site: FIRST_CALL_SITE,
  rf_perks_tactician_items_tactician_site: FIRST_CALL_SITE,
  rf_perks_tactician_items_bombs_site: FIRST_CALL_SITE + 1,
  rf_perks_tactician_items_bombs_flag_site: FIRST_CALL_SITE + 2,
};

const EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: FIRST_CALL_SITE + 50,
  rf_chat_talk: 0x09a95b70,
  rf_town_hud: 0x089cbbec,
  rf_show_message: 0x0883095c,
  rf_pad: 0x08a62c64,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_window: 0x0882fc50,
  rf_fill: 0x0882d8dc,
  rf_item_icon: 0x0882e2c0,
  rf_sound: 0x08883988,
  rf_sound_object: 0x08a62d8c,
  rf_reward_confirm: 0x4000,
  rf_perks_board: 1,
  rf_perks_tactician_items: 1,
  rf_perks_tactician_items_tactician: 1,
  rf_perks_tactician_items_bombs: 1,
  ...SITES,
};

const NAMES = [
  ...readFileSync(new URL("../blob/perks-chart.h", import.meta.url), "utf8").matchAll(
    /^ {4}\{"([^"]+)"/gm,
  ),
].map((m) => m[1]!);
const at = (name: string) => {
  const k = NAMES.indexOf(name);
  assert.ok(k > 0, name);
  return k;
};

/** The track's blob on a MIPS CPU, with the game's rate and has_skill counters. */
function track() {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()], BLOB, EXTERNS);
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [],
    undefined,
    undefined,
    [],
    [
      { call: TACTICIAN_CALL, target: RATE },
      { call: BOMB_CALL, target: HAS_SKILL },
      { call: BOMB_FLAG_CALL, target: HAS_SKILL },
    ],
  );
  cpu.load(HOOKS, hooks.code);

  let rateCalls = 0;
  const rateArgs: number[] = [];
  cpu.native.set(RATE, () => {
    rateCalls++;
    rateArgs.push(...[4, 5, 6].map((r) => cpu.reg[r]! >>> 0));
    return 75;
  });
  let skillCalls = 0;
  cpu.native.set(HAS_SKILL, () => {
    skillCalls++;
    assert.equal(cpu.reg[4]! >>> 0, HUNTER, "the hunter");
    assert.equal(cpu.reg[5]! >>> 0, 0x45, "Bombardier");
    return 0;
  });

  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  const own = (name: string) => {
    const k = at(name);
    cpu.setU32(PERKS + (k >> 5) * 4, cpu.u32(PERKS + (k >> 5) * 4) | (1 << (k & 31)));
  };
  const tactician = (item1: number, item2: number) =>
    cpu.call(hooks.calls[0]!, [INPUT, item1, item2, 0]) >>> 0;
  const bomb = (flag = false) => cpu.call(hooks.calls[flag ? 2 : 1]!, [HUNTER, 0x45]) >>> 0;
  return {
    own,
    tactician,
    bomb,
    rateCalls: () => rateCalls,
    rateArgs: () => rateArgs,
    skillCalls: () => skillCalls,
  };
}

test("Tactician: Flash and Sonic Bomb recipes always combine, other pairs don't", () => {
  const t = track();
  assert.equal(t.tactician(63, 252), 75, "unowned: the game's rate");
  assert.equal(t.rateCalls(), 1);
  assert.deepEqual(t.rateArgs(), [INPUT, 63, 252], "the game's call, with the recipe's items");

  t.own("Tactician");
  assert.equal(t.tactician(63, 252), 100, "Flash Bomb");
  assert.equal(t.tactician(252, 63), 100, "either way round");
  assert.equal(t.tactician(35, 266), 100, "Sonic Bomb");
  assert.equal(t.tactician(266, 35), 100, "either way round");
  assert.equal(t.rateCalls(), 1, "the game's rate call didn't run");

  assert.equal(t.tactician(63, 251), 75, "another pair: the game's rate");
  assert.equal(t.rateCalls(), 2);
});

test("Demolitionist: both Bombardier checks answer 1 when owned", () => {
  const t = track();
  assert.equal(t.bomb(), 0, "unowned: the game's answer");
  assert.equal(t.bomb(true), 0);
  assert.equal(t.skillCalls(), 2);

  t.own("Demolitionist");
  assert.equal(t.bomb(), 1, "the power check");
  assert.equal(t.bomb(true), 1, "the flag check");
  assert.equal(t.skillCalls(), 2, "the game's checks didn't run");

  // Neither perk answers for the other's call.
  assert.equal(t.tactician(63, 252), 75, "Demolitionist isn't Tactician");
  assert.equal(t.rateCalls(), 1);
});

test("the other perks don't answer the track's calls", () => {
  const t = track();
  t.own("Weighted Knives");
  t.own("Remote Detonation");
  t.own("Quick Trapper");
  assert.equal(t.tactician(63, 252), 75);
  assert.equal(t.bomb(), 0);
  assert.equal(t.rateCalls(), 1);
  assert.equal(t.skillCalls(), 1);
});
