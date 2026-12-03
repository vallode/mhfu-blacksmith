/**
 * Remembers the quest boards' filters (see quest-filter.ts), and whether a
 * board lists every star level together, for the session. Each board's shell
 * mounts anew, so it reads these on mount and the choices carry over.
 */
import { NO_QUEST_FILTERS, parseQuestFilters, type QuestFilters } from "./quest-filter";

const KEY = "quest-filters";

export interface QuestListChoices {
  filters: QuestFilters;
  allStars: boolean;
}

export function readQuestChoices(): QuestListChoices {
  const none = { filters: NO_QUEST_FILTERS, allStars: false };
  if (typeof window === "undefined") return none;
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Partial<QuestListChoices>;
    return value
      ? { filters: parseQuestFilters(value.filters), allStars: value.allStars === true }
      : none;
  } catch {
    return none;
  }
}

export function writeQuestChoices(choices: QuestListChoices): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(choices));
  } catch {
    // Ignore storage errors (e.g. private browsing quota).
  }
}
