import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ATTACK_PREF_ENTRY,
  COMRADE_SKILL_ENTRY,
  ComradeTextError,
  readComradeText,
  SKILL_DESCRIPTION_ENTRY,
  TEMPERAMENT_ENTRY,
  TRAINING_DESCRIPTION_ENTRY,
  TRAINING_ENTRY,
} from "../src/strings/comrades.js";
import type { MessageTable } from "../src/strings/messages.js";

/** Two message files' table 0, holding `entries` and filler elsewhere. */
function files(entries: Record<number, string[]>, size: number): MessageTable[] {
  const texts = Array.from({ length: size }, (_, i) => `filler ${i}`);
  for (const [at, list] of Object.entries(entries))
    list.forEach((t, i) => (texts[Number(at) + i] = t));
  return [{ offset: 0, strings: texts.map((t) => ({ offset: 0, bytes: Buffer.from(t) })) }];
}

const TEMPERAMENTS = [
  ...["Average", "Bomb-lover", "PreferBomb", "PreferWeapon", "Weapon-lover", "Foolhardy"],
  ...["Brave", "Cautious", "Cowardly", "Aims Large", "Aims Large", "Aims Small", "Aims Small"],
  ...["Double KO", "Scrapper", "Peace-loving"],
];

function language(word: string, temperaments = TEMPERAMENTS.map((t) => `${word} ${t}`)) {
  const skills = files(
    {
      [COMRADE_SKILL_ENTRY]: Array.from({ length: 36 }, (_, i) => `${word} Flute ${i}`),
      [TEMPERAMENT_ENTRY]: temperaments,
      [ATTACK_PREF_ENTRY]: Array.from({ length: 6 }, (_, i) => `${word} pref ${i}`),
    },
    1442,
  );
  const text = files(
    {
      [SKILL_DESCRIPTION_ENTRY]: Array.from({ length: 36 }, (_, i) => `${word} Comrade line ${i}`),
      [TRAINING_ENTRY]: Array.from({ length: 6 }, (_, i) => `${word} regimen ${i}`),
      [TRAINING_DESCRIPTION_ENTRY]: Array.from(
        { length: 6 },
        (_, i) => `${word} regimen line ${i}`,
      ),
    },
    1963,
  );
  return { skills, text };
}

test("readComradeText puts Rest, the board's last regimen, first", () => {
  const en = language("en");
  const text = readComradeText(en.skills, en.text);
  assert.equal(text.trainings[0], "en regimen 5");
  assert.equal(text.trainings[1], "en regimen 0");
  assert.equal(text.temperaments[9], text.temperaments[10]);
});

test("another language must repeat where English does", () => {
  const en = language("en");
  const english = readComradeText(en.skills, en.text);
  const es = language("es");
  assert.equal(readComradeText(es.skills, es.text, "es", english).skills[0], "es Flute 0");
  // Every temperament different: not laid out as English's.
  const shifted = language(
    "es",
    TEMPERAMENTS.map((_, i) => `es temperament ${i}`),
  );
  assert.throws(
    () => readComradeText(shifted.skills, shifted.text, "es", english),
    ComradeTextError,
  );
});
