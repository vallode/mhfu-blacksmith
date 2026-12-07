/**
 * The quest boards' filters, chosen in the sort bar under a board's list:
 * rank, type, location and, with a hunter loaded, whether they have cleared
 * the quest. They combine, and carry over from board to board. Pure: the
 * session's choices are kept by quest-filter-store.ts.
 */
import { mapGround } from "./maps";
import {
  QUEST_RANKS,
  QUEST_TYPES,
  questRanksIn,
  questTypesIn,
  type Quest,
  type QuestRank,
  type QuestType,
} from "./quests";

/** A quest type, or the Urgent or key quests of any type. */
export const QUEST_TYPE_FILTERS = [...QUEST_TYPES, "urgent", "key"] as const;
export type QuestTypeFilter = QuestType | "urgent" | "key";

export const QUEST_HUNTER_FILTERS = ["uncleared", "cleared"] as const;
export type QuestHunterFilter = (typeof QUEST_HUNTER_FILTERS)[number];

export interface QuestFilters {
  rank: "all" | QuestRank;
  type: "all" | QuestTypeFilter;
  /** A map without its time of day (`mapGround`). */
  ground: string;
  hunter: "all" | QuestHunterFilter;
}

export const NO_QUEST_FILTERS: QuestFilters = {
  rank: "all",
  type: "all",
  ground: "all",
  hunter: "all",
};

type FilteredQuest = Pick<Quest, "id" | "rank" | "type" | "urgent" | "key" | "map">;
type Cleared = ReadonlySet<number> | null;

/** What each filter can be set to, besides "all". */
export interface QuestFilterOptions {
  rank: QuestRank[];
  type: QuestTypeFilter[];
  ground: string[];
  hunter: QuestHunterFilter[];
}

/** The values a list of quests covers; `cleared` is null without a hunter. */
export function questFilterOptions(quests: FilteredQuest[], cleared: Cleared): QuestFilterOptions {
  return {
    rank: questRanksIn(quests),
    type: [
      ...questTypesIn(quests),
      ...(quests.some((q) => q.urgent) ? ["urgent" as const] : []),
      ...(quests.some((q) => q.key) ? ["key" as const] : []),
    ],
    ground: [...new Set(quests.flatMap((q) => (q.map ? [mapGround(q.map)] : [])))].sort(),
    hunter: cleared ? [...QUEST_HUNTER_FILTERS] : [],
  };
}

/**
 * The filters that apply on a board. One set on another board to something
 * this one doesn't have, or has nothing else but, waits unused.
 */
export function activeQuestFilters(chosen: QuestFilters, board: QuestFilterOptions): QuestFilters {
  const pick = <T extends string>(value: "all" | T, options: T[]): "all" | T =>
    value !== "all" && options.length > 1 && options.includes(value) ? value : "all";
  return {
    rank: pick(chosen.rank, board.rank),
    type: pick(chosen.type, board.type),
    ground: pick(chosen.ground, board.ground),
    hunter: pick(chosen.hunter, board.hunter),
  };
}

/** Whether a quest passes each filter. */
function passes(quest: FilteredQuest, f: QuestFilters, cleared: Cleared) {
  return {
    rank: f.rank === "all" || quest.rank === f.rank,
    type:
      f.type === "all" ||
      (f.type === "urgent" ? quest.urgent : f.type === "key" ? quest.key : quest.type === f.type),
    ground: f.ground === "all" || (quest.map !== null && mapGround(quest.map) === f.ground),
    hunter: f.hunter === "all" || !cleared || cleared.has(quest.id) === (f.hunter === "cleared"),
  };
}

export function matchesQuestFilters(
  quest: FilteredQuest,
  filters: QuestFilters,
  cleared: Cleared,
): boolean {
  return Object.values(passes(quest, filters, cleared)).every(Boolean);
}

/**
 * The chosen filters without those that hide a quest (the one being opened)
 * on its board. One waiting unused there hides nothing, so it is kept.
 */
export function filtersShowing(
  quest: FilteredQuest,
  chosen: QuestFilters,
  board: QuestFilterOptions,
  cleared: Cleared,
): QuestFilters {
  const ok = passes(quest, activeQuestFilters(chosen, board), cleared);
  return {
    rank: ok.rank ? chosen.rank : "all",
    type: ok.type ? chosen.type : "all",
    ground: ok.ground ? chosen.ground : "all",
    hunter: ok.hunter ? chosen.hunter : "all",
  };
}

/** Filters read back from storage, with anything unknown as "all". */
export function parseQuestFilters(value: unknown): QuestFilters {
  const v = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const known = <T extends string>(options: readonly T[], x: unknown): "all" | T =>
    options.find((o) => o === x) ?? "all";
  return {
    rank: known(QUEST_RANKS, v.rank),
    type: known(QUEST_TYPE_FILTERS, v.type),
    ground: typeof v.ground === "string" ? v.ground : "all",
    hunter: known(QUEST_HUNTER_FILTERS, v.hunter),
  };
}
