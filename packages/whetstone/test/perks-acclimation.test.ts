import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE, assembleHooks } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x099a1820;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const STAGE = 0x09a4f060;
const MANAGER = 0x09c10f20;
const HUNTER = 0x090b3440;
const DURATION = 0x09aaccf8;
const HOT_CALL = 0x09aab8dc;
const COOL_CALL = 0x09aab960;
/** Our first call: the Hot Drink's. The Cool Drink's is the next site. */
const SITE = FIRST_CALL_SITE;
const HOT = 0;
const COOL = 1;
/** The helper's frame count for either drink: 18000 frames, 10 minutes. */
const FRAMES = 0x4650;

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

/** The acclimation perks' externs, and every other the blob's perks code needs. */
const EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: 0xffff,
  rf_perks_acclimation: 1,
  rf_perks_acclimation_site: SITE,
  rf_perks_acclimation_stage: STAGE,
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
};

/** The blob, its two drink calls, a quest on `map`, and its hunter. */
function world({ map = 3, frames = FRAMES, flag = 1 } = {}) {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()], BLOB, {
    ...EXTERNS,
    rf_perks_acclimation: flag,
  });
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
      { call: HOT_CALL, target: DURATION },
      { call: COOL_CALL, target: DURATION },
    ],
  );
  cpu.load(HOOKS, hooks.code);
  let durationCalls = 0;
  cpu.native.set(DURATION, () => {
    durationCalls++;
    return frames;
  });
  cpu.setU32(STAGE, MANAGER);
  cpu.setU32(MANAGER + 0x284, map);
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);

  const own = (...names: string[]) => {
    for (const name of names) {
      const k = at(name);
      const word = SAVE + 0x666e0 + 0x7c4 + (k >> 5) * 4;
      cpu.setU32(word, cpu.u32(word) | (1 << (k & 31)));
    }
  };
  /** Use a drink: the game's own helper, then the hook's answer. */
  const drink = (site: number) => cpu.call(hooks.calls[site]!, [HUNTER, FRAMES]) >>> 0;
  return { cpu, own, drink, durationCalls: () => durationCalls };
}

test("Desert Acclimation doubles Hot and Cool Drinks in the Desert", () => {
  for (const map of [3, 17]) {
    const w = world({ map });
    w.own("Desert Acclimation");
    assert.equal(w.drink(HOT), FRAMES * 2, `Hot, map ${map}`);
    assert.equal(w.drink(COOL), FRAMES * 2, `Cool, map ${map}`);
  }
});

test("Volcano Acclimation doubles only Cool Drinks", () => {
  for (const map of [5, 19]) {
    const w = world({ map });
    w.own("Volcano Acclimation");
    assert.equal(w.drink(COOL), FRAMES * 2, `Cool, map ${map}`);
    assert.equal(w.drink(HOT), FRAMES, `Hot, map ${map}`);
  }
});

test("Snowy Mountains Acclimation doubles only Hot Drinks, peak too", () => {
  for (const map of [11, 21, 23]) {
    const w = world({ map });
    w.own("Snowy Mountains Acclimation");
    assert.equal(w.drink(HOT), FRAMES * 2, `Hot, map ${map}`);
    assert.equal(w.drink(COOL), FRAMES, `Cool, map ${map}`);
  }
});

test("unowned, another map and another area's perk leave the game's duration", () => {
  const unowned = world({ map: 3 });
  assert.equal(unowned.drink(HOT), FRAMES);
  assert.equal(unowned.drink(COOL), FRAMES);

  const elsewhere = world({ map: 2 });
  elsewhere.own("Desert Acclimation", "Volcano Acclimation", "Snowy Mountains Acclimation");
  assert.equal(elsewhere.drink(HOT), FRAMES);
  assert.equal(elsewhere.drink(COOL), FRAMES);

  const desert = world({ map: 3 });
  desert.own("Volcano Acclimation", "Snowy Mountains Acclimation");
  assert.equal(desert.drink(HOT), FRAMES);
  assert.equal(desert.drink(COOL), FRAMES);
});

test("the game's own duration skills still apply before the doubling", () => {
  const w = world({ map: 3, frames: 27000 });
  w.own("Desert Acclimation");
  assert.equal(w.drink(HOT), 54000);
  assert.equal(w.drink(COOL), 54000);
  assert.equal(w.durationCalls(), 2, "the game's helper ran for each drink");
});

test("when the item-use calls weren't found, no Acclimation perk acts", () => {
  const w = world({ map: 3, flag: 0 });
  w.own("Desert Acclimation");
  assert.equal(w.drink(HOT), FRAMES);
  assert.equal(w.drink(COOL), FRAMES);
});
