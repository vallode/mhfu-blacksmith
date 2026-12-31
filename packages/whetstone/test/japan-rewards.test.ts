import assert from "node:assert/strict";
import { test } from "node:test";
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import { parseQuest, type RewardTable } from "mhfu-extract/src/quests/parser.js";
import { Edits } from "../src/edits.js";
import { loadGame } from "../src/game/load.js";
import { JAPAN_REWARDS, extendedRewards, patchJapanRewards } from "../src/patches/japan-rewards.js";
import { openDisc, realDisc } from "./real-discs.js";

const plain = (tables: RewardTable[]) =>
  tables.map(({ unkn1, unkn2, items }) => ({ unkn1, unkn2, items }));

test("each quest's chances add up to 100", () => {
  for (const [id, rewards] of JAPAN_REWARDS)
    assert.equal(
      rewards.reduce((sum, [chance]) => sum + chance, 0),
      100,
      String(id),
    );
});

/** A quest file with a main set of one item. */
function questFile(kind = 0x8000): Buffer {
  const file = Buffer.alloc(0xc0);
  file.writeUInt32LE(0x80, 12);
  file.writeUInt16LE(kind, 0x80);
  file.writeUInt16LE(0x400, 0x82);
  file.writeUInt32LE(0xa0, 0x84);
  file.writeUInt16LE(0xffff, 0x88);
  [100, 7, 2, 0xffff].forEach((v, k) => file.writeUInt16LE(v, 0xa0 + k * 2));
  return file;
}

test("the new list keeps the quest's sets and ends with the new one", () => {
  const file = questFile();
  const data = extendedRewards(file, [[80, 518, 1], [20, 518, 2]], file.length)!; // prettier-ignore
  const grown = Buffer.concat([file, data]);
  assert.equal(grown.readUInt32LE(file.length + 4), 0xa0);
  const at = grown.readUInt32LE(file.length + 12);
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map((k) => grown.readUInt16LE(at + k * 2)),
    [80, 518, 1, 20, 518, 2, 0xffff],
  );
});

test("a quest that has such a set is left alone", () => {
  assert.equal(extendedRewards(questFile(0x8001), [[100, 518, 1]], 0xc0), null);
});

const jp = realDisc("JP");
for (const region of ["EU", "US"] as const) {
  const disc = realDisc(region);
  const skip = disc.skip ?? jp.skip;
  test(`${region}: every quest pays what it does on the JP disc`, { skip }, async () => {
    const load = (path: string) => {
      const source = openDisc(path);
      return loadGame(source, new Iso9660Reader(source));
    };
    const [game, japan] = await Promise.all([load(disc.path), load(jp.path)]);
    const edits = new Edits(game);
    assert.doesNotMatch(patchJapanRewards(game, edits).summary ?? "", /not applied/);
    assert.equal(edits.quests.size, JAPAN_REWARDS.size);
    const wanted = new Map(japan.quests.map((q) => [q.parsed.header.questId, q.parsed.rewards]));
    for (const quest of game.quests) {
      const id = quest.parsed.header.questId;
      const now = parseQuest(edits.questNow(quest));
      assert.deepEqual(plain(now.rewards), plain(wanted.get(id)!), String(id));
      assert.deepEqual(
        { ...now, header: { ...now.header, rewardsPtr: 0 }, rewards: [] },
        {
          ...quest.parsed,
          header: { ...quest.parsed.header, rewardsPtr: 0 },
          rewards: [],
        },
        String(id),
      );
    }
  });
}
