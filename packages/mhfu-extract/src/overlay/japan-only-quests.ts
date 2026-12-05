/**
 * The Event Quests only Japan got (MHP2G's `60001`-`60009` and `60036`,
 * mostly magazine tie-ins), with English text. Capcom never released them in
 * English, so the text is translated by hand from the Japanese quest files.
 */
import type { QuestStrings } from "../quests/parser.js";
import text from "./japan-only-quests.json" with { type: "json" };

export type JapanOnlyQuestText = Pick<
  QuestStrings,
  "title" | "goal" | "fail" | "details" | "client"
>;

// Imported, not read: this loads with the web builders' workers, which have no file system.
const TEXT: Record<string, JapanOnlyQuestText> = text;

/** Each Japan-only quest's English text, by quest ID. */
export const JAPAN_ONLY_QUESTS: ReadonlyMap<number, JapanOnlyQuestText> = new Map(
  Object.entries(TEXT).map(([id, text]) => [Number(id), text]),
);
