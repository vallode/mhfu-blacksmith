import assert from "node:assert/strict";
import { test } from "node:test";
import {
  WHETSTONE_OPTIONS,
  applyWhetstoneSettings,
  defaultWhetstoneSettings,
  encodeWhetstoneSettings,
} from "whetstone/src/settings.js";
import {
  IN_GAME_SECTIONS,
  OPTION_STEPS,
  PAGE_OPTIONS,
  PRESETS,
  SECTION_ICONS,
  pageSettings,
  presetSettings,
} from "../steps.js";

test("every option section is in exactly one step, and named steps have their sprite", () => {
  const sections = new Set(PAGE_OPTIONS.map((o) => o.section));
  const listed = OPTION_STEPS.flatMap((s) => s.sections ?? []);
  assert.deepEqual(new Set(listed), sections, "no step lists a section that isn't there");
  assert.equal(listed.length, new Set(listed).size, "no section is in two steps");
  assert.ok(
    OPTION_STEPS.every((s) => s.id !== "more"),
    "every section has a step of its own choosing",
  );
  assert.deepEqual(
    OPTION_STEPS.map((s) => s.title),
    ["Quests", "Village & hall", "Guild perks", "Monsters", "Boot & buttons"],
  );
  for (const step of OPTION_STEPS.filter((s) => (s.sections?.length ?? 0) > 1)) {
    for (const section of step.sections!) assert.ok(SECTION_ICONS[section], section);
  }
});

test("the camera and HUD are left to the game: the page shows none, and settings it loads keep the defaults", () => {
  for (const o of PAGE_OPTIONS) assert.ok(!IN_GAME_SECTIONS.includes(o.section), o.key);
  const inGame = WHETSTONE_OPTIONS.filter((o) => IN_GAME_SECTIONS.includes(o.section));
  assert.ok(inGame.length > 0 && inGame.every((o) => o.inGame), "each is switched in game");
  const loaded = applyWhetstoneSettings(defaultWhetstoneSettings(), {
    "hud.monsterHp": "always",
    "camera.fov": "wide",
    "elites.enabled": true,
  });
  assert.deepEqual(
    pageSettings(loaded),
    applyWhetstoneSettings(defaultWhetstoneSettings(), { "elites.enabled": true }),
  );
  // A new disc's camera and HUD: the target camera on tap, the HUD as the game has it.
  const defaults = defaultWhetstoneSettings();
  assert.equal(defaults["camera.target"], "tap");
  assert.equal(defaults["hud.monsterHp"], "off");
  assert.equal(defaults["hud.damageNumbers"], "off");
  assert.equal(defaults["guild.perks"], true);
});

test("Recommended turns on the quality-of-life mods, and Defaults is the library's defaults", () => {
  const recommended = presetSettings(PRESETS.find((p) => p.name === "Recommended")!);
  for (const key of [
    "guild.perks",
    "quests.keyLabel",
    "rewards.sendAll",
    "smithy.improvePips",
    "farm.harvestAll",
    "pouch.bulkCombine",
    "pouch.itemSets",
    "house.look",
    "house.onQuest",
    "village.chest",
    "hall.meals",
    "hall.equipment",
    "monsterList.bestiary",
  ] as const) {
    assert.equal(recommended[key], true, key);
  }
  const defaults = presetSettings(PRESETS.find((p) => p.name === "Defaults")!);
  assert.deepEqual(defaults, defaultWhetstoneSettings());
  // The Defaults preset's points name the mods that are on by default.
  // `camera.hudEdges` is one too, and changes nothing on the default 16:9.
  assert.deepEqual(
    WHETSTONE_OPTIONS.filter((o) => o.default === true && o.key !== "camera.hudEdges").map(
      (o) => o.key,
    ),
    [
      "rewards.sendAll",
      "farm.harvestAll",
      "pouch.bulkCombine",
      "pouch.itemSets",
      "house.look",
      "house.onQuest",
      "village.chest",
      "guild.perks",
      "hall.meals",
      "hall.equipment",
      "smithy.improvePips",
      "monsterList.bestiary",
    ],
  );
});

test("the presets are all different, so the page can tell which one the settings match", () => {
  const strings = PRESETS.map((p) => encodeWhetstoneSettings(presetSettings(p)));
  assert.equal(new Set(strings).size, PRESETS.length);
  for (const s of strings) assert.match(s, /^WS/);
});
