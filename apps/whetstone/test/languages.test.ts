import assert from "node:assert/strict";
import { test } from "node:test";
import { localeCoverage } from "whetstone/src/locale-fs.js";
import { offeredLanguages } from "../languages.js";

test("a language with nothing translated isn't offered", () => {
  const english = [{ code: "en", label: "English" }];
  assert.deepEqual(offeredLanguages({}), english);
  assert.deepEqual(offeredLanguages({ es: 0, fr: 0, ja: 0 }), english);
});

test("a language says how much of it is translated until it's as good as done", () => {
  const label = (share: number) => offeredLanguages({ pt: share })[1]?.label;
  assert.equal(label(0.0005), "Português (Brasil) (1% translated)");
  assert.equal(label(0.129), "Português (Brasil) (12% translated)");
  assert.equal(label(0.949), "Português (Brasil) (94% translated)");
  assert.equal(label(0.95), "Português (Brasil)");
});

test("Spanish stays on the list: players have had it since it was the only one", () => {
  const { translated, total } = localeCoverage("es");
  assert.ok(offeredLanguages({ es: translated / total }).some(({ code }) => code === "es"));
});
