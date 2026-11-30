import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE, HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x099a1820;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const HUD = 0x09a04ba0;
const HUNTER = 0x090b3440;
const STAGE = 0x09a4f060;
const MANAGER = 0x09c10f20;
const GAUGES = 0x088405e4;
const CLIMATE_CLASS = 0x55c;
const CLIMATE_CURRENT = 0x67c;
const CLIMATE_TARGET = 0x67d;

/** The climate perks' externs, and every other the blob's perks code needs. */
const EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: FIRST_CALL_SITE,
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
  rf_stage: STAGE,
  rf_perks_climate: 1,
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

/** A quest on `map`, the HUD's hunter, and the climate fields the area set. */
function quest({ map = 3, climate = 1 } = {}) {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()], BLOB, {
    ...EXTERNS,
    rf_perks_climate: climate,
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(HOOKS, BLOB, [{ hook: HOOK.hud, target: GAUGES }]);
  cpu.load(HOOKS, hooks.code);
  cpu.native.set(GAUGES, () => 0);
  cpu.setU32(STAGE, MANAGER);
  cpu.setU32(MANAGER + 0x284, map);
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);

  const own = (...names: string[]) => {
    for (const name of names) {
      const k = at(name);
      const word = SAVE + 0x666e0 + 0x7c4 + (k >> 5) * 4;
      cpu.setU32(word, cpu.u32(word) | (1 << (k & 31)));
    }
  };
  /** What the area's climate handlers left: class, current strength, target. */
  const climateNow = () => [
    cpu.u8(HUNTER + CLIMATE_CLASS),
    cpu.u8(HUNTER + CLIMATE_CURRENT),
    cpu.u8(HUNTER + CLIMATE_TARGET),
  ];
  /** A frame with the area's climate as the game set it, then the HUD hook. */
  const frame = (class_ = 2, current = 3, target = 2) => {
    cpu.setU8(HUNTER + CLIMATE_CLASS, class_);
    cpu.setU8(HUNTER + CLIMATE_CURRENT, current);
    cpu.setU8(HUNTER + CLIMATE_TARGET, target);
    cpu.call(hooks.stubs[0]!, [HUD]);
    return climateNow();
  };
  return { cpu, own, frame };
}

test("an owned Desert Native leaves Desert day and night neutral", () => {
  const day = quest({ map: 3 });
  day.own("Desert Native");
  assert.deepEqual(day.frame(), [0, 0, 0], "day");
  const night = quest({ map: 17 });
  night.own("Desert Native");
  assert.deepEqual(night.frame(), [0, 0, 0], "night");
});

test("Volcano Native covers day and night", () => {
  const day = quest({ map: 5 });
  day.own("Volcano Native");
  assert.deepEqual(day.frame(), [0, 0, 0], "day");
  const night = quest({ map: 19 });
  night.own("Volcano Native");
  assert.deepEqual(night.frame(), [0, 0, 0], "night");
});

test("Snowy Mountains Native covers day, night and the peak", () => {
  for (const map of [11, 21, 23]) {
    const q = quest({ map });
    q.own("Snowy Mountains Native");
    assert.deepEqual(q.frame(), [0, 0, 0], `map ${map}`);
  }
});

test("another map's Native, and a Native not owned, leave the climate alone", () => {
  const desert = quest({ map: 3 });
  desert.own("Volcano Native", "Snowy Mountains Native");
  assert.deepEqual(desert.frame(), [2, 3, 2], "no Desert Native owned");
  const unowned = quest({ map: 5 });
  assert.deepEqual(unowned.frame(), [2, 3, 2], "Volcano Native not owned");
});

test("an Acclimation perk is not built, and a town map has no climate", () => {
  const q = quest({ map: 3 });
  q.own("Desert Acclimation");
  assert.deepEqual(q.frame(2, 3, 2), [2, 3, 2], "Acclimation alone leaves it alone");
  const town = quest({ map: 0 });
  town.own("Desert Native");
  assert.deepEqual(town.frame(), [2, 3, 2], "town has no map");
});

test("when the stage manager wasn't found, no Native is built or acts", () => {
  const q = quest({ map: 3, climate: 0 });
  q.own("Desert Native");
  assert.deepEqual(q.frame(), [2, 3, 2]);
});
