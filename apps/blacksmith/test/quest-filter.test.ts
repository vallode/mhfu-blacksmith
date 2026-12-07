/** The quest boards' filters (lib/quest-filter.ts). */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  activeQuestFilters,
  filtersShowing,
  matchesQuestFilters,
  NO_QUEST_FILTERS,
  parseQuestFilters,
  questFilterOptions,
  type QuestFilters,
} from "../src/lib/quest-filter";
import type { Quest } from "../src/lib/quests";

type Row = Pick<Quest, "id" | "rank" | "type" | "urgent" | "key" | "map">;
const quest = (id: number, row: Partial<Row>): Row => ({
  id,
  rank: "low-rank",
  type: "hunting",
  urgent: false,
  key: false,
  map: "Jungle (Day)",
  ...row,
});

const quests = [
  quest(1, {}),
  quest(2, { map: "Jungle (Night)", type: "gathering" }),
  quest(3, { map: "Old Swamp", rank: "high-rank", urgent: true, key: true }),
  quest(4, { map: null, rank: "high-rank", type: "slaying" }),
];
const cleared = new Set([1, 3]);
const ids = (filters: Partial<QuestFilters>, hunter: ReadonlySet<number> | null = cleared) =>
  quests
    .filter((q) => matchesQuestFilters(q, { ...NO_QUEST_FILTERS, ...filters }, hunter))
    .map((q) => q.id);

describe("questFilterOptions", () => {
  test("lists the values present, with day and night as one location", () => {
    assert.deepEqual(questFilterOptions(quests, cleared), {
      rank: ["low-rank", "high-rank"],
      type: ["hunting", "slaying", "gathering", "urgent", "key"],
      ground: ["Jungle", "Old Swamp"],
      hunter: ["uncleared", "cleared"],
    });
  });

  test("has no hunter filter without a hunter", () => {
    assert.deepEqual(questFilterOptions(quests, null).hunter, []);
  });
});

describe("matchesQuestFilters", () => {
  test("filters by each kind, and by several at once", () => {
    assert.deepEqual(ids({}), [1, 2, 3, 4]);
    assert.deepEqual(ids({ rank: "high-rank" }), [3, 4]);
    assert.deepEqual(ids({ type: "gathering" }), [2]);
    assert.deepEqual(ids({ type: "urgent" }), [3]);
    assert.deepEqual(ids({ type: "key" }), [3]);
    assert.deepEqual(ids({ ground: "Jungle" }), [1, 2]);
    assert.deepEqual(ids({ hunter: "cleared" }), [1, 3]);
    assert.deepEqual(ids({ hunter: "uncleared" }), [2, 4]);
    assert.deepEqual(ids({ ground: "Jungle", hunter: "uncleared" }), [2]);
  });

  test("ignores the hunter filter without a hunter", () => {
    assert.deepEqual(ids({ hunter: "uncleared" }, null), [1, 2, 3, 4]);
  });
});

test("activeQuestFilters leaves out what a board doesn't offer a choice of", () => {
  const chosen: QuestFilters = {
    rank: "low-rank",
    type: "hunting",
    ground: "Volcano",
    hunter: "cleared",
  };
  // Only Low Rank quests, no Volcano, no hunter.
  const board = questFilterOptions(quests.slice(0, 2), null);
  assert.deepEqual(activeQuestFilters(chosen, board), { ...NO_QUEST_FILTERS, type: "hunting" });
});

test("filtersShowing drops only the filters that hide the quest", () => {
  const filters: QuestFilters = {
    rank: "low-rank",
    type: "hunting",
    ground: "Jungle",
    hunter: "uncleared",
  };
  const board = questFilterOptions(quests, cleared);
  assert.deepEqual(filtersShowing(quests[1]!, filters, board, cleared), {
    ...filters,
    type: "all",
  });
});

test("filtersShowing keeps the filters waiting unused on the quest's board", () => {
  const filters: QuestFilters = {
    rank: "high-rank",
    type: "gathering",
    ground: "Volcano",
    hunter: "cleared",
  };
  // Only Low Rank quests, no Volcano, no hunter: just the type applies.
  const board = questFilterOptions(quests.slice(0, 2), null);
  assert.deepEqual(filtersShowing(quests[0]!, filters, board, null), { ...filters, type: "all" });
});

test("parseQuestFilters keeps known values and resets the rest", () => {
  const filters: QuestFilters = { ...NO_QUEST_FILTERS, type: "urgent", ground: "Jungle" };
  assert.deepEqual(parseQuestFilters(JSON.parse(JSON.stringify(filters))), filters);
  assert.deepEqual(parseQuestFilters({ rank: "x", type: 3 }), NO_QUEST_FILTERS);
  assert.deepEqual(parseQuestFilters(null), NO_QUEST_FILTERS);
});
