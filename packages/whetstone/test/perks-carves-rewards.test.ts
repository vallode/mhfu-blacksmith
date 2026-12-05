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
const PAD_READ = 0x0890e120;
const CTRL = 0x09fff000;
const HUD = 0x09a04ba0;
const PRINTER = 0x09b00000;
const PAD = 0x09b01000;
const SOUNDS = 0x09b02000;
const TALK = 0x09b0ffc0;
const HUNTER = 0x09b30000;
const REGISTER_SPOT = 0x0886cc24;
const QUEST = 0x09b50000;
const POSITION = 0x09b51000;
const SPOT = 0x09b52000;
/** Five carves-rewards calls, as `prepareCarvesRewards` finds: four in game_task, one in game_sub. */
const CALLS = [0x09ac951c, 0x09ac9534, 0x09ad79b4, 0x09ad7c28, 0x09c69094];
const EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: FIRST_CALL_SITE + 100,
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
  rf_perks_carves_rewards: 1,
  rf_perks_carves_rewards_site: FIRST_CALL_SITE,
};
/** The tree's perks by name, in their order (`blob/perks-chart.h`). */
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
/** `struct rf_save_data`'s perks (`blob/rf.h`): a bit per perk owned. */
const PERKS = SAVE + 0x666e0 + 0x7c4;

/** A pointer number to species table: four carves the test knows, and the rest none. */
function speciesTable() {
  const table = Buffer.alloc(1088);
  table[100] = 11; // Rathalos
  table[101] = 41; // Azure Rathalos
  table[102] = 49; // Silver Rathalos
  table[200] = 1; // Rathian
  table[300] = 4; // Velociprey, a small monster
  return table;
}

/** The blob on the carves-rewards calls, with a game that registers the spot it is given. */
function carves({ rewards = 1 } = {}) {
  const blob = linkBlob(
    [...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()],
    BLOB,
    { ...EXTERNS, rf_perks_carves_rewards: rewards },
    Infinity,
    { rf_perks_carves_species: speciesTable() },
  );
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [{ hook: HOOK.pad, target: PAD_READ }],
    undefined,
    undefined,
    [],
    CALLS.map((call) => ({ call, target: REGISTER_SPOT })),
  );
  cpu.load(HOOKS, hooks.code);
  const arg = (k: number) => cpu.reg[k]! >>> 0;
  cpu.native.set(PAD_READ, () => 1);

  let gameCalls = 0;
  let seenCount = -1;
  cpu.native.set(REGISTER_SPOT, () => {
    gameCalls++;
    assert.equal(arg(4), QUEST);
    assert.equal(arg(5), SPOT);
    assert.equal(arg(6), POSITION);
    seenCount = cpu.u16(SPOT + 0x12);
    return 0;
  });
  cpu.setU32(EXTERNS.rf_town_hud, HUD);
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU32(EXTERNS.rf_pad, PAD);
  cpu.setU32(EXTERNS.rf_sound_object, SOUNDS);
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);

  const own = (name: string) => {
    const k = at(name);
    cpu.setU32(PERKS + (k >> 5) * 4, cpu.u32(PERKS + (k >> 5) * 4) | (1 << (k & 31)));
  };
  /** Registers a spot: its pointer number, kind and carves left; what the count became. */
  const register = (pointer: number, kind = 2, count = 4, call = 0) => {
    cpu.setU16(SPOT + 0x10, pointer);
    cpu.setU16(SPOT + 0x12, count);
    cpu.setU16(SPOT + 0x14, kind);
    gameCalls = 0;
    seenCount = -1;
    cpu.call(hooks.calls[call]!, [QUEST, SPOT, POSITION]);
    return { count: cpu.u16(SPOT + 0x12), gameCalls, seenCount };
  };
  return { cpu, own, register, hooks };
}

test("a Trophy perk adds one carve to its monster, and the game registers the higher count", () => {
  const c = carves();
  c.own("Rathalos Trophy");
  assert.deepEqual(c.register(100, 2, 4, 0), { count: 5, gameCalls: 1, seenCount: 5 }, "body");
  assert.deepEqual(c.register(100, 2, 4, 4), { count: 5, gameCalls: 1, seenCount: 5 }, "tail");
  // Its subspecies and rare species are covered too.
  assert.equal(c.register(101).count, 5, "Azure Rathalos");
  assert.equal(c.register(102).count, 5, "Silver Rathalos");
  // Another monster, and a shiny drop (not a carve), are left alone.
  assert.deepEqual(c.register(200, 2, 4), { count: 4, gameCalls: 1, seenCount: 4 }, "Rathian");
  assert.equal(c.register(100, 3).count, 4, "a shiny drop");
  assert.equal(c.register(0xffff).count, 4, "an unknown pointer");
});

test("without the perk, or without the track, the spot is the game's own", () => {
  const c = carves();
  assert.deepEqual(c.register(100, 2, 3), { count: 3, gameCalls: 1, seenCount: 3 }, "not owned");
  c.own("Rathian Trophy");
  assert.equal(c.register(100).count, 4, "Rathalos not owned");
  assert.equal(c.register(200).count, 5, "Rathian owned");

  const off = carves({ rewards: 0 });
  off.own("Rathalos Trophy");
  assert.deepEqual(off.register(100, 2, 4), { count: 4, gameCalls: 1, seenCount: 4 }, "track off");
});

/** `struct rf_save_data`'s starter_perks (`blob/rf.h`); Efficient Carving is bit 3 (`blob/perks.c`). */
const STARTER_PERKS = SAVE + 0x666e0 + 0x8d6;

test("Efficient Carving: one more carve from a small monster, on top of a Trophy's", () => {
  const c = carves();
  assert.equal(c.register(300).count, 4, "not owned");
  c.cpu.setU16(STARTER_PERKS, 1 << 3);
  assert.deepEqual(c.register(300, 2, 1), { count: 2, gameCalls: 1, seenCount: 2 }, "Velociprey");
  assert.equal(c.register(100).count, 4, "Rathalos isn't small");
  assert.equal(c.register(300, 3).count, 4, "a shiny drop");
  const off = carves({ rewards: 0 });
  off.cpu.setU16(STARTER_PERKS, 1 << 3);
  assert.equal(off.register(300).count, 4, "track off");
});
