import assert from "node:assert/strict";
import { test } from "node:test";
import {
  WHETSTONE_OPTIONS,
  applyWhetstoneSettings,
  defaultWhetstoneSettings,
  encodeWhetstoneSettings,
} from "whetstone/src/settings.js";
import {
  EVERYTHING_ON,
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

test("Recommended turns on every mod the page offers, and the harder monsters", () => {
  const recommended = presetSettings(PRESETS.find((p) => p.name === "Recommended")!);
  // How the hunter looks, what the player needs to see and when they're online
  // are their own calls, not mods to recommend.
  const preferences = new Set<string>([
    "hunter.hideHelmet",
    "hunter.leftHanded",
    "hunter.trueValues",
    "mods.lightSensitivity",
    "mods.swapConfirm",
    "online.autoConnect",
  ]);
  for (const o of PAGE_OPTIONS.filter((o) => o.type.kind === "boolean")) {
    assert.equal(recommended[o.key], !preferences.has(o.key), o.key);
  }
  assert.equal(recommended["monsterAi.aggression"], "more");
  assert.equal(recommended["monsterAi.reach"], "less");
  assert.equal(recommended["boot.skip"], "title");
  assert.equal(recommended["mods.buttonIcons"], "psp");
  assert.equal(recommended["mods.colourBlind"], "off");
  assert.equal(
    recommended["weapons.elementMotionFrom"],
    defaultWhetstoneSettings()["weapons.elementMotionFrom"],
  );
});

test("a settings string that turned on retired options still loads", () => {
  const settings = applyWhetstoneSettings(defaultWhetstoneSettings(), {
    "monsterList.slainCaptured": true,
    "quest.endWait": "instant",
    "hunter.sprint": true,
  });
  assert.deepEqual(settings, defaultWhetstoneSettings());
});

test("the presets are all different, so the page can tell which one the settings match", () => {
  const strings = PRESETS.map((p) => encodeWhetstoneSettings(presetSettings(p)));
  assert.equal(new Set(strings).size, PRESETS.length);
  for (const s of strings) assert.match(s, /^WS/);
});

test("with no toggles on the page, every mod is on and the in-game options keep their defaults", () => {
  const defaults = defaultWhetstoneSettings();
  for (const o of WHETSTONE_OPTIONS.filter((o) => o.type.kind === "boolean")) {
    assert.equal(EVERYTHING_ON[o.key], o.inGame ? defaults[o.key] : true, o.key);
  }
  for (const o of WHETSTONE_OPTIONS.filter((o) => o.inGame)) {
    assert.equal(EVERYTHING_ON[o.key], defaults[o.key], o.key);
  }
  assert.equal(EVERYTHING_ON["monsterAi.aggression"], "more");
});
