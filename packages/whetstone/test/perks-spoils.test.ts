import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { FIRST_CALL_SITE, HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { PERKS_OFF } from "./perks-externs.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const PICKER = 0x08910100;
const REWARD_ROLL = 0x08910300;
const HUD_UPDATE = 0x08910400;
const CARVE_POINTERS = 0x09b80000;
const CARVE_LIST = 0x09bb0000;
const SPOTS_GLOBAL = 0x09a4f060;
const BLOCK = 0x09b00000;
const HUD = 0x09a04ba0;
const CLOCK = HUD + 0x1220 + 0x10;
/** `struct rf_save_data`'s victory_spoils (`blob/rf.h`). */
const OWNED = SAVE + 0x666e0 + 0xaae;
const BOX = SAVE + 0x390;

const RATHALOS = 11;
const VELOCIPREY = 4; // small
const FREE = 0xffff;

function harness({ owned = true, spots = SPOTS_GLOBAL } = {}) {
  const species = Buffer.alloc(1088);
  species[100] = RATHALOS;
  species[101] = VELOCIPREY;
  const blob = linkBlob(
    [...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()],
    BLOB,
    {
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
      rf_perks_fortune: 1,
      rf_perks_fortune_carve_pointers: CARVE_POINTERS,
      rf_perks_fortune_picker: PICKER,
      rf_perks_spoils_spots: spots,
    },
    Infinity,
    { rf_perks_fortune_carve_species: species, rf_perks_spoils_species: species },
  );
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(HOOKS, BLOB, [
    { hook: HOOK.rewards, target: REWARD_ROLL },
    { hook: HOOK.questFrame, target: HUD_UPDATE },
  ]);
  cpu.load(HOOKS, hooks.code);
  let rolls = 0;
  cpu.native.set(PICKER, () => (rolls++ % 2 ? 7 : 8));
  cpu.native.set(REWARD_ROLL, () => 0);
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.setU32(SPOTS_GLOBAL, BLOCK);
  cpu.setU32(CARVE_POINTERS + 100 * 4, CARVE_LIST);
  cpu.setU32(CARVE_POINTERS + 101 * 4, CARVE_LIST);
  cpu.setU16(CARVE_LIST, 100);
  cpu.setU16(CARVE_LIST + 2, 7);
  cpu.setU16(CARVE_LIST + 4, FREE);
  const spot = (k: number, pointer: number, count = 0, x = 1000 + k, kind = 2) => {
    const at = BLOCK + 4 + k * 0x20;
    cpu.setU32(at, x);
    cpu.setU16(at + 0x10, pointer);
    cpu.setU16(at + 0x12, count);
    cpu.setU16(at + 0x14, kind);
  };
  for (let k = 0; k < 20; k++) spot(k, FREE);
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  if (owned) cpu.setU8(OWNED, 1);
  let clock = 90000;
  const frame = () => {
    cpu.setU32(CLOCK, --clock);
    cpu.call(hooks.stubs[1]!, [HUD]);
  };
  const rewards = () => cpu.call(hooks.stubs[0]!, [HUD + 0x1220]);
  const box = () =>
    Array.from({ length: 32 }, (_, k) => [cpu.u16(BOX + k * 4), cpu.u16(BOX + k * 4 + 2)]).filter(
      ([item]) => item,
    );
  const total = () => box().reduce((n, [, amount]) => n + amount!, 0);
  return { spot, frame, rewards, box, total, rolls: () => rolls, cpu };
}

test("the carves left on a large monster's body are rolled into the rewards", () => {
  const h = harness();
  h.spot(0, 100, 4);
  h.frame();
  h.spot(0, 100, 3); // one carved
  h.frame();
  h.rewards();
  assert.equal(h.total(), 3);
  assert.deepEqual(
    h
      .box()
      .map(([item]) => item)
      .sort(),
    [7, 8],
  );
});

test("a body that's gone, or whose slot went to a bigger one, is remembered", () => {
  const h = harness();
  h.spot(0, 100, 3);
  h.spot(1, 100, 2);
  h.frame();
  h.spot(0, FREE, 3); // the body went
  h.frame();
  h.spot(0, 100, 4, 5000); // another takes the slot
  h.spot(1, 100, 1, 6000); // one carved, as far as the game's own counts show
  h.frame();
  h.rewards();
  assert.equal(h.total(), 3 + 4 + 1);
});

test("a spot that moves keeps its count, and a retaken slot with the same list is a new body", () => {
  const h = harness();
  h.spot(0, 100, 4);
  h.frame();
  h.spot(0, 100, 3, 7777); // moved, one carved
  h.frame();
  h.spot(0, 100, 5, 8888); // another body of the same list takes the slot unseen
  h.frame();
  h.rewards();
  assert.equal(h.total(), 3 + 5);
});

test("bodies gone are summed by list, so there's no cap on how many", () => {
  const h = harness();
  for (let n = 0; n < 50; n++) {
    h.spot(0, 100, 2, 1000 + n);
    h.frame();
    h.spot(0, FREE, 2, 1000 + n);
    h.frame();
  }
  h.rewards();
  assert.equal(h.total(), 100);
});

test("a body carved out as it goes leaves nothing", () => {
  const h = harness();
  h.spot(0, 100, 1);
  h.frame();
  h.spot(0, FREE, 0);
  h.frame();
  h.rewards();
  assert.equal(h.total(), 0);
});

test("small monsters, other spots, infinite counts and an unowned perk give nothing", () => {
  const h = harness();
  h.spot(0, 101, 3);
  h.spot(1, 100, 3, 1001, 0);
  h.spot(2, 100, 0xff);
  h.spot(3, 55, 3);
  h.frame();
  h.rewards();
  assert.equal(h.rolls(), 0);

  const off = harness({ owned: false });
  off.spot(0, 100, 3);
  off.frame();
  off.rewards();
  assert.equal(off.rolls(), 0);
});

test("the next quest starts with nothing noted", () => {
  const h = harness();
  h.spot(0, 100, 3);
  h.frame();
  h.rewards();
  h.spot(0, FREE);
  h.frame();
  h.rewards();
  assert.equal(h.total(), 3);
});

test("Victory Spoils acts on no spots when the spots global wasn't found", () => {
  const h = harness({ spots: 0 });
  // The broken object reads the spots' global from address 0.
  h.cpu.setU32(0, BLOCK);
  h.spot(0, 100, 4);
  h.frame();
  h.rewards();
  assert.equal(h.total(), 0, "nothing is added to the rewards");
  assert.equal(h.rolls(), 0, "no carve is rolled");
});
