import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { compareTiers, type Tier } from "../src/lib/min-rank";
import {
  canMake,
  firstRoute,
  fromSingleTier,
  GUILD_STAGES,
  progressLimit,
  savedProgress,
  topRank,
  VILLAGE_STAGES,
  villageStars,
  type QuestProgress,
} from "../src/lib/quest-progress";
import { loadShippedSetData } from "./helpers/set-data";

const low = (stars: number): Tier => ({ rank: "low-rank", stars });
const high = (stars: number): Tier => ({ rank: "high-rank", stars });
const g = (stars: number): Tier => ({ rank: "g-rank", stars });
const village = (stars: number) => VILLAGE_STAGES[stars - 1];

describe("canMake", () => {
  test("no progress shows everything, even gear with no known route", () => {
    assert.equal(canMake(undefined, null), true);
    assert.equal(canMake({ guild: g(11) }, null), true);
  });

  test("gear with no known route is out of reach once a progress is set", () => {
    assert.equal(canMake(undefined, { village: null, guild: low(1) }), false);
    assert.equal(canMake({}, { village: null, guild: low(1) }), false);
  });

  test("each board is checked against its own progress", () => {
    // Made from Village ★7 quests, or from Guild G★1 ones.
    const reach = { village: high(7), guild: g(9) };
    assert.equal(canMake(reach, { village: village(7), guild: low(2) }), true);
    assert.equal(canMake(reach, { village: village(6), guild: high(9) }), false);
    assert.equal(canMake(reach, { village: village(1), guild: g(9) }), true);
  });

  test("no limit on one board makes anything that board gives", () => {
    assert.equal(canMake({ village: high(8) }, { village: null, guild: low(1) }), true);
    assert.equal(canMake({ guild: g(11) }, { village: null, guild: low(1) }), false);
  });

  test("both boards together keep to the less advanced one", () => {
    const reach = { both: high(7) };
    assert.equal(canMake(reach, { village: village(7), guild: high(7) }), true);
    assert.equal(canMake(reach, { village: village(5), guild: g(11) }), false);
    assert.equal(canMake(reach, { village: null, guild: high(7) }), true);
  });

  test("the Event Quests count only for gear nothing else makes", () => {
    const progress: QuestProgress = { village: village(9), guild: g(11) };
    assert.equal(canMake({ dlc: low(1) }, progress), true);
    assert.equal(canMake({ guild: g(11), dlc: low(1) }, { village: null, guild: low(1) }), false);
  });
});

test("progressLimit is null with no limit on either board", () => {
  assert.equal(progressLimit({ village: null, guild: null }), null);
  const p = { village: null, guild: low(3) };
  assert.equal(progressLimit(p), p);
});

test("the Village's stages are its board's ★1-★9, in order", () => {
  assert.equal(VILLAGE_STAGES.length, 9);
  VILLAGE_STAGES.forEach((s, i) => assert.equal(villageStars(s), i + 1));
  for (let i = 1; i < VILLAGE_STAGES.length; i++)
    assert.ok(compareTiers(VILLAGE_STAGES[i - 1], VILLAGE_STAGES[i]) < 0);
});

test("the old single progress keeps the Guild, and the Village at the same board stars", () => {
  assert.deepEqual(fromSingleTier(null), { village: null, guild: null });
  assert.deepEqual(fromSingleTier(low(3)), { village: village(3), guild: low(3) });
  assert.deepEqual(fromSingleTier(low(6)), { village: village(6), guild: low(6) });
  assert.deepEqual(fromSingleTier(high(7)), { village: village(7), guild: high(7) });
  assert.deepEqual(fromSingleTier(high(9)), { village: village(8), guild: high(9) });
  assert.deepEqual(fromSingleTier(g(10)), { village: village(9), guild: g(10) });
});

describe("savedProgress", () => {
  const guildStage = (t: Tier) =>
    GUILD_STAGES.find((s) => s.rank === t.rank && s.stars === t.stars);

  test("reads the stored rows as the selectors' own stages", () => {
    const p = savedProgress({ villageProgress: high(7), guildProgress: g(10) }, null);
    assert.equal(p.village, village(7));
    assert.equal(p.guild, guildStage(g(10)));
  });

  test("a row of no stage (All, or nonsense) is no limit", () => {
    assert.deepEqual(savedProgress({ villageProgress: null, guildProgress: "x" }, low(3)), {
      village: null,
      guild: null,
    });
    // The Guild's G-Rank isn't a Village stage.
    assert.equal(savedProgress({ villageProgress: g(9) }, null).village, null);
  });

  test("a form from before the rows starts from the Options page's progress", () => {
    const p = savedProgress({}, high(7));
    assert.equal(p.village, village(7));
    assert.equal(p.guild, guildStage(high(7)));
    assert.deepEqual(savedProgress({}, null), { village: null, guild: null });
  });

  test("unless it ignored that progress", () => {
    assert.deepEqual(savedProgress({ ignoreQuestProgress: true }, high(7)), {
      village: null,
      guild: null,
    });
  });
});

test("firstRoute is the earliest board, and the Event Quests only when nothing else", () => {
  assert.equal(firstRoute(undefined), undefined);
  assert.deepEqual(firstRoute({ village: high(7), guild: g(9) }), {
    track: "village",
    tier: high(7),
  });
  assert.deepEqual(firstRoute({ village: high(8), guild: high(7), both: high(6) }), {
    track: "both",
    tier: high(6),
  });
  assert.deepEqual(firstRoute({ guild: g(11), dlc: low(1) }), { track: "guild", tier: g(11) });
  assert.deepEqual(firstRoute({ dlc: low(1) }), { track: "dlc", tier: low(1) });
});

test("Village ★9 takes every piece and jewel the Village makes", () => {
  const { data } = loadShippedSetData();
  const last = VILLAGE_STAGES.at(-1)!;
  const tiers = [...data.pieces, ...data.decorations].flatMap((x) => x.reach?.village ?? []);
  assert.ok(tiers.length > 100);
  for (const t of tiers) assert.ok(compareTiers(t, last) <= 0, JSON.stringify(t));
});

test("topRank is the highest rank either board reaches", () => {
  assert.equal(topRank(null), "g-rank");
  assert.equal(topRank({ village: village(7), guild: low(3) }), "high-rank");
  assert.equal(topRank({ village: village(3), guild: low(3) }), "low-rank");
  assert.equal(topRank({ village: null, guild: low(3) }), "g-rank");
});
