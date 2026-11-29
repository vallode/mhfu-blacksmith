/**
 * Type guards for indexing the shared vocabulary in the `common` messages
 * with ids that arrive as plain strings (from data or URLs).
 */
import { ARMOR_RANKS } from "../constants";
import type { ArmorRank } from "../constants";

const has = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === "string" && (list as readonly string[]).includes(value);

export const isRank = (v: unknown): v is ArmorRank => has(ARMOR_RANKS, v);
