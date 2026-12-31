import assert from "node:assert/strict";
import { test } from "node:test";
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import { loadGame } from "../src/game/load.js";
import { LOCALES } from "../src/locale.js";
import { ALTERNATIVES, goalChanges } from "../src/patches/alternative-goals.js";
import { prepareBestiary, type Bestiary } from "../src/patches/bestiary.js";
import { largeMonsterNames } from "../src/patches/hunt-stats.js";
import { readQuestText } from "../src/game/quest-text.js";
import { openDisc, realDisc } from "./real-discs.js";

const [eu, us] = [realDisc("EU"), realDisc("US")];

test(
  "US discs have the text EU's do, in every language",
  { skip: eu.skip ?? us.skip },
  async () => {
    const load = (path: string) => {
      const source = openDisc(path);
      return loadGame(source, new Iso9660Reader(source));
    };
    const [a, b] = await Promise.all([load(eu.path), load(us.path)]);
    const seen = new Set<string>();
    for (const locale of LOCALES) {
      const names = largeMonsterNames(a, locale);
      assert.ok(Buffer.isBuffer(names));
      assert.deepEqual(largeMonsterNames(b, locale), names, locale);
      const { data, pages } = prepareBestiary(a, locale) as Bestiary;
      const other = prepareBestiary(b, locale) as Bestiary;
      assert.deepEqual([other.data, other.pages], [data, pages], locale);
      seen.add(pages.toString("base64"));
    }
    // Portuguese and Japanese aren't on the discs: they're as English.
    assert.equal(seen.size, 5);
    for (const alt of ALTERNATIVES) {
      const lines = [a, b].map((game) => {
        const quest = game.quests.find((q) => q.parsed.header.questId === alt.quest)!;
        const text = readQuestText(quest.file.payload, quest.parsed.header);
        return [...(goalChanges(text, game.region, alt) as Map<number, string>).values()];
      });
      assert.equal(new Set(lines[0]).size, 5);
      assert.deepEqual(lines[1], lines[0], alt.name);
    }
  },
);
