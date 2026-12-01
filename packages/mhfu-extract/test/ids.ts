/**
 * `extract` writes an ID beside every name it writes (`build/name-extract.ts`).
 * `checked` asserts each of those IDs is its name's in the built-in table, and
 * returns the value without them, to compare with names alone.
 */
import assert from "node:assert/strict";
import { getNameResolver, type NameTable } from "../src/strings/names.js";

const PAIRS = [
  ["itemId", "name", "ItemID"],
  ["itemId", "item", "ItemID"],
  ["monsterId", "monster", "emID"],
  ["skillId", "name", "SkillID"],
  ["giveId", "give", "ItemID"],
  ["commonId", "common", "ItemID"],
  ["rareId", "rare", "ItemID"],
] as const;

export function checked<T>(value: T): T {
  if (Array.isArray(value)) return value.map(checked) as T;
  if (!value || typeof value !== "object") return value;
  const names = getNameResolver();
  const lookup = (table: NameTable, id: number) => names.resolve(table, id);
  const out = Object.fromEntries(
    Object.entries(value).map(([key, v]) => [key, checked(v)]),
  ) as Record<string, unknown>;
  for (const [idKey, nameKey, table] of PAIRS) {
    if (!(idKey in out) || !(nameKey in out)) continue;
    assert.equal(lookup(table, out[idKey] as number), out[nameKey], idKey);
    delete out[idKey];
  }
  if (Array.isArray(out.decorationIds)) {
    assert.deepEqual(
      (out.decorationIds as number[]).map((id) => lookup("ItemID", id)),
      out.decorations,
    );
    delete out.decorationIds;
  }
  return out as T;
}
