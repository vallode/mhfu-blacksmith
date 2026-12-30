import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SettingsError,
  applyWhetstoneSettings,
  defaultWhetstoneSettings,
  encodeWhetstoneSettings,
  whetstoneSettingsToJson,
  type WhetstoneSettings,
} from "whetstone/src/settings.js";
import {
  MAX_SETTINGS_FILE,
  STORE,
  importSettings,
  isStale,
  restoreSettings,
  storedSettings,
} from "../page-settings.js";
import { EVERYTHING_ON, PAGE_OPTIONS, PRESETS, pageSettings, presetSettings } from "../steps.js";

const LANGUAGES = [{ code: "en" }, { code: "fr" }] as const;
const holding = (text: string | null) => () => ({
  getItem: (key: string) => (key === STORE ? text : null),
});
const restore = (text: string | null, showOptions = true) =>
  restoreSettings(holding(text), showOptions, LANGUAGES);

const FIRST = presetSettings(PRESETS[0]!);
/** An on/off option the page offers, to tell settings apart by. */
const TOGGLE = PAGE_OPTIONS.find((o) => o.type.kind === "boolean")!.key;
const toggled = (settings: WhetstoneSettings) =>
  pageSettings(applyWhetstoneSettings(settings, { [TOGGLE]: !settings[TOGGLE] }));

test("settings come back as they were left", () => {
  for (const settings of [FIRST, toggled(FIRST), ...PRESETS.map(presetSettings)]) {
    assert.deepEqual(restore(storedSettings(settings)), settings);
  }
});

test("a first visit, damaged settings and storage that's off all start afresh", () => {
  const off = () => {
    throw new Error("SecurityError");
  };
  for (const [showOptions, fresh] of [
    [true, FIRST],
    [false, EVERYTHING_ON],
  ] as const) {
    for (const text of [null, "{}", "null", "[]", "{not json", '{"settings":null}']) {
      assert.deepEqual(restore(text, showOptions), fresh, String(text));
    }
    assert.deepEqual(restoreSettings(off, showOptions, LANGUAGES), fresh);
  }
  assert.deepEqual(
    restore(JSON.stringify({ settings: { [TOGGLE]: "neither" } })),
    FIRST,
    "a value the option can't have",
  );
});

test("an option since removed is dropped, and a new one has its default", () => {
  const defaults = pageSettings(defaultWhetstoneSettings());
  const flipped = !defaults[TOGGLE];
  const stored = { "gone.option": 3, [TOGGLE]: flipped };
  assert.deepEqual(
    restore(JSON.stringify({ settings: stored })),
    pageSettings(applyWhetstoneSettings(defaultWhetstoneSettings(), { [TOGGLE]: flipped })),
  );
});

test("without the options shown, only an offered language is kept", () => {
  const stored = (language: unknown) =>
    JSON.stringify({ settings: { ...toggled(EVERYTHING_ON), "mods.language": language } });
  assert.deepEqual(
    restore(stored("fr"), false),
    applyWhetstoneSettings(EVERYTHING_ON, { "mods.language": "fr" }),
  );
  for (const language of ["de", "klingon", 7, undefined]) {
    assert.deepEqual(restore(stored(language), false), EVERYTHING_ON, String(language));
  }
});

test("a settings file loads up to 256 KB, and a larger one is never read", async () => {
  const settings = toggled(FIRST);
  const json = whetstoneSettingsToJson(settings);
  assert.deepEqual(await importSettings(new File([json], "settings.json")), settings);

  assert.equal(MAX_SETTINGS_FILE, 262_144);
  const full = new File([json.padEnd(MAX_SETTINGS_FILE)], "full.json");
  assert.equal(full.size, MAX_SETTINGS_FILE);
  assert.deepEqual(await importSettings(full), settings);

  await assert.rejects(
    importSettings({ size: MAX_SETTINGS_FILE + 1, text: () => assert.fail("it was read") }),
    (error) => error instanceof SettingsError && /too large/.test(error.message),
  );
  await assert.rejects(importSettings(new File(["{not json"], "bad.json")), SettingsError);
});

test("results are stale once the settings or the disc differ, and not when they're put back", () => {
  const iso = new File(["disc"], "game.iso");
  const ranWith = { settings: encodeWhetstoneSettings(FIRST), iso };
  assert.equal(isStale(null, FIRST, iso), false, "nothing has run");
  assert.equal(isStale(ranWith, FIRST, iso), false);
  assert.equal(isStale(ranWith, { ...FIRST }, iso), false, "equal settings, another object");
  assert.equal(isStale(ranWith, toggled(FIRST), iso), true);
  assert.equal(isStale(ranWith, toggled(toggled(FIRST)), iso), false);
  assert.equal(isStale(ranWith, FIRST, new File(["disc"], "game.iso")), true, "chosen again");
  assert.equal(isStale(ranWith, FIRST, null), true);
});
