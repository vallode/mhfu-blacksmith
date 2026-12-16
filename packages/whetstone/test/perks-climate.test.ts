import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { HUD, HUNTER, bootBlob } from "./game.js";
import { saved } from "./save-data.js";

const STAGE = 0x09a4f060;
const MANAGER = 0x09c10f20;
const GAUGES = 0x088405e4;
const SHOT = 0x55c;
const LOADED = 0x67c;
const CLIP = 0x67d;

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

/** A quest on `map`, the HUD's hunter, and the gunner's shot fields. */
function quest({ map = 3, climate = 1 } = {}) {
  const g = bootBlob({
    objects: perksObjects(),
    externs: { ...EXTERNS, rf_perks_climate: climate },
    hooks: { originals: [{ hook: HOOK.hud, target: GAUGES }] },
    stubs: [GAUGES],
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  cpu.setU32(STAGE, MANAGER);
  cpu.setU32(MANAGER + 0x284, map);
  cpu.setU32(HUD + 0x530, HUNTER);
  g.init();

  const own = (...names: string[]) => {
    for (const name of names) {
      const k = at(name);
      const word = saved("perks") + (k >> 5) * 4;
      cpu.setU32(word, cpu.u32(word) | (1 << (k & 31)));
    }
  };
  /** The gunner's loaded shot type, rounds in the clip and clip capacity. */
  const shotNow = () => [cpu.u8(HUNTER + SHOT), cpu.u8(HUNTER + LOADED), cpu.u8(HUNTER + CLIP)];
  /** A frame with a loaded bowgun, then the HUD hook. */
  const frame = (shot = 2, loaded = 3, clip = 5) => {
    cpu.setU8(HUNTER + SHOT, shot);
    cpu.setU8(HUNTER + LOADED, loaded);
    cpu.setU8(HUNTER + CLIP, clip);
    cpu.call(hooks.stubs[0]!, [HUD]);
    return shotNow();
  };
  return { cpu, own, frame };
}

test("an owned Desert Native leaves the gunner's shot fields alone in the Desert", () => {
  for (const map of [3, 17, 27]) {
    const q = quest({ map });
    q.own("Desert Native");
    assert.deepEqual(q.frame(), [2, 3, 5], `map ${map}`);
  }
});

test("an owned Volcano Native leaves the gunner's shot fields alone in the Volcano", () => {
  for (const map of [5, 19, 29]) {
    const q = quest({ map });
    q.own("Volcano Native");
    assert.deepEqual(q.frame(), [2, 3, 5], `map ${map}`);
  }
});

test("an owned Snowy Mountains Native leaves the gunner's shot fields alone", () => {
  for (const map of [11, 21, 23]) {
    const q = quest({ map });
    q.own("Snowy Mountains Native");
    assert.deepEqual(q.frame(), [2, 3, 5], `map ${map}`);
  }
});

test("owning other Natives or an Acclimation perk leaves the shot fields alone", () => {
  const desert = quest({ map: 3 });
  desert.own("Volcano Native", "Snowy Mountains Native", "Desert Acclimation");
  assert.deepEqual(desert.frame(), [2, 3, 5], "other perks");
  const town = quest({ map: 0 });
  town.own("Desert Native");
  assert.deepEqual(town.frame(), [2, 3, 5], "town");
});

test("when the stage manager wasn't found, an owned Native still leaves the shot fields alone", () => {
  const q = quest({ map: 3, climate: 0 });
  q.own("Desert Native");
  assert.deepEqual(q.frame(), [2, 3, 5]);
});
