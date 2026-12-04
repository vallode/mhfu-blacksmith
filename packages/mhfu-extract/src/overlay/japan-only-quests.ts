/**
 * The Event Quests only Japan got (MHP2G's `60001`-`60009` and `60036`,
 * mostly magazine tie-ins), with English text. Capcom never released them in
 * English, so the text is translated by hand from the Japanese quest files.
 */
import { readFileSync } from "node:fs";
import type { QuestStrings } from "../quests/parser.js";

export type JapanOnlyQuestText = Pick<
  QuestStrings,
  "title" | "goal" | "fail" | "details" | "client"
>;

const TEXT: Record<string, JapanOnlyQuestText> = JSON.parse(
  readFileSync(new URL("./japan-only-quests.json", import.meta.url), "utf-8"),
);

/** Each Japan-only quest's English text, by quest ID. */
export const JAPAN_ONLY_QUESTS: ReadonlyMap<number, JapanOnlyQuestText> = new Map(
  Object.entries(TEXT).map(([id, text]) => [Number(id), text]),
);
