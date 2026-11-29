/**
 * The game's own names and quest text in other languages
 * (`data/mhfu/locales/<code>.json`, copied to `public/data/locale-<code>.json` by
 * scripts/generate-data.ts). Names are keyed by their English name, which the
 * site already uses as the identity of materials, skills and gear; quest
 * text is keyed by quest ID, award text by the award's index, and the Felyne
 * Kitchen's text by its records' ids in data/mhfu/kitchen.json. Anything missing
 * falls back to English.
 */

/** The kinds of named thing a locale file translates. */
export const GAME_TEXT_KINDS = [
  "weapon",
  "armor",
  "item",
  "monster",
  "skill",
  "decoration",
  "map",
] as const;

export type GameTextKind = (typeof GAME_TEXT_KINDS)[number];

/** A quest's board text, as `data/mhfu/quests/*.json` has it in English. */
export interface QuestText {
  title: string;
  goal: string;
  fail: string;
  details: string;
  client: string;
}

export const QUEST_TEXT_FIELDS = ["title", "goal", "fail", "details", "client"] as const;

/** A Guild Card award's text, as `data/mhfu/awards.json` has it in English. */
export interface AwardText {
  name: string;
  description: string;
}

/** The Felyne Kitchen's kinds of text, each keyed by its record's id in data/mhfu/kitchen.json. */
export const KITCHEN_TEXT_KINDS = [
  "skill",
  "skill_description",
  "ingredient",
  "category",
  "taste",
  "chef_name",
] as const;

export type KitchenTextKind = (typeof KITCHEN_TEXT_KINDS)[number];

/** One language's game text. Every section is optional. */
export type GameLocale = Partial<Record<GameTextKind, Record<string, string>>> & {
  /** Where the text came from, e.g. "EU disc ULES01213, extracted 2026-11-09". */
  source?: string;
  quest?: Record<string, Partial<QuestText>>;
  award?: Record<string, Partial<AwardText>>;
  kitchen?: Partial<Record<KitchenTextKind, Record<string, string>>>;
};

export interface GameText {
  /** `english` in this language, or `english` itself when there's no translation. */
  name(kind: GameTextKind, english: string): string;
  /** `english`'s field of quest `id` in this language, or `english`. */
  quest(id: number | string, field: keyof QuestText, english: string): string;
  /** `english`'s field of award `id` (its index) in this language, or `english`. */
  award(id: number, field: keyof AwardText, english: string): string;
  /** The kitchen's `kind` text for record `id` in this language, or `english`. */
  kitchen(kind: KitchenTextKind, id: number, english: string): string;
}

export function gameText(locale: GameLocale | null): GameText {
  if (!locale) return ENGLISH;
  return {
    name: (kind, english) => locale[kind]?.[english] || english,
    quest: (id, field, english) => locale.quest?.[String(id)]?.[field] || english,
    award: (id, field, english) => locale.award?.[String(id)]?.[field] || english,
    kitchen: (kind, id, english) => locale.kitchen?.[kind]?.[String(id)] || english,
  };
}

/** No translations: every lookup gives back the English text. */
export const ENGLISH: GameText = {
  name: (_kind, english) => english,
  quest: (_id, _field, english) => english,
  award: (_id, _field, english) => english,
  kitchen: (_kind, _id, english) => english,
};
