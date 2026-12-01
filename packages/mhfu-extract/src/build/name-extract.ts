/**
 * `extract` writes an ID beside every name it writes. This renames its output
 * as `data/` names things, by those IDs, and drops them, so `compare`,
 * `diff` and `build-data` read the disc and `data/` in one vocabulary and
 * never turn a disc name back into an ID. A record or reference `data/` has
 * no name for keeps the extract's.
 */
import type { SiteIndex, EquipmentSlot } from "./ids.js";

type Doc = Record<string, unknown>;

/** The `data/` name of an ID in each ID space, or undefined. */
export interface Names {
  item(id: number): string | undefined;
  monster(id: number): string | undefined;
  skill(id: number): string | undefined;
  equipment(slot: EquipmentSlot, id: number): string | undefined;
}

export function siteNames(site: SiteIndex): Names {
  return {
    item: (id) => site.items.get(id)?.name,
    monster: (id) => site.monsterNames.get(id),
    skill: (id) => site.skillNames.get(id),
    equipment: (slot, id) => site.equipment[slot][id]?.name,
  };
}

const isDoc = (value: unknown): value is Doc =>
  !!value && typeof value === "object" && !Array.isArray(value);

/**
 * Each `{ <idKey>: n, <nameKey>: "…" }` pair: the keys that name a reference
 * in an extract's objects, and the ID space.
 */
const REFERENCES: [idKey: string, nameKey: string, space: "item" | "monster" | "skill"][] = [
  ["itemId", "name", "item"],
  ["itemId", "item", "item"],
  ["monsterId", "monster", "monster"],
  ["skillId", "name", "skill"],
  ["giveId", "give", "item"],
  ["commonId", "common", "item"],
  ["rareId", "rare", "item"],
];

/** A decoration's "Attack +1" under its tree's `data/` name. */
function decorationSkill(text: string, id: number, names: Names): string {
  const tree = names.skill(id);
  const points = / [+-]\d+$/.exec(text)?.[0];
  return tree && points ? `${tree}${points}` : text;
}

/** Renames every ID-tagged reference anywhere in `value`, dropping the IDs unless `keepIds`. */
function renameReferences(value: unknown, names: Names, keepIds = false): unknown {
  if (Array.isArray(value)) return value.map((v) => renameReferences(v, names, keepIds));
  if (!isDoc(value)) return value;
  const out: Doc = {};
  for (const [key, v] of Object.entries(value)) out[key] = renameReferences(v, names, keepIds);

  for (const [idKey, nameKey, space] of REFERENCES) {
    const id = out[idKey];
    if (typeof id !== "number" || typeof out[nameKey] !== "string") continue;
    out[nameKey] = names[space](id) ?? out[nameKey];
    if (!keepIds) delete out[idKey];
  }
  // Training School loadouts list a piece's jewels beside their IDs.
  const { decorations, decorationIds } = out;
  if (Array.isArray(decorationIds) && Array.isArray(decorations)) {
    out.decorations = decorations.map((name, i) => names.item(decorationIds[i] as number) ?? name);
    delete out.decorationIds;
  }
  return out;
}

/** An extracted file's content, renamed. Combination references keep their `id`. */
export function nameExtract<T = unknown>(content: T, names: Names): T {
  return renameReferences(content, names) as T;
}

/** `books`, results and ingredients of `combinations.json`: `{ id, name }` items. */
export function nameCombinations<T>(content: T, names: Names): T {
  const ref = (r: { id: number; name: string }) => ({ ...r, name: names.item(r.id) ?? r.name });
  const doc = content as {
    books?: { id: number; name: string }[];
    combinations?: {
      result: { id: number; name: string };
      ingredients: { id: number; name: string }[];
    }[];
  };
  if (!Array.isArray(doc?.combinations)) return content;
  return {
    ...doc,
    books: (doc.books ?? []).map(ref),
    combinations: doc.combinations.map((c) => ({
      ...c,
      result: ref(c.result),
      ingredients: c.ingredients.map(ref),
    })),
  } as T;
}

/**
 * One record of a category file, renamed: its own name, its references and
 * its upgrade tree. Returns it apart from its ID, which `data/`'s named view
 * doesn't carry (null where the record has none). A monster keeps its ID and
 * its drops' item IDs, which monsters are compared by.
 */
export function nameRecord(
  record: Doc,
  space: EquipmentSlot | "item" | "monster",
  names: Names,
): { id: number | null; item: Doc } {
  const {
    id: rawId,
    skillIds,
    improveFromIds,
    improveToIds,
    ...rest
  } = renameReferences(record, names, space === "monster") as Doc;
  const id = typeof rawId === "number" ? rawId : null;
  const own = (n: number) =>
    space === "item" || space === "monster" ? names[space](n) : names.equipment(space, n);
  const item: Doc = space === "monster" && id !== null ? { id, ...rest } : rest;
  if (id !== null) item.name = own(id) ?? item.name;
  if (Array.isArray(skillIds) && Array.isArray(item.skills))
    item.skills = item.skills.map((s, i) =>
      decorationSkill(String(s), skillIds[i] as number, names),
    );
  for (const [field, ids] of [
    ["improve_from", improveFromIds],
    ["improve_to", improveToIds],
  ] as const) {
    const value = item[field];
    if (!Array.isArray(ids) || value === null || value === undefined) continue;
    const named = (name: unknown, i: number) => own(ids[i] as number) ?? name;
    item[field] = Array.isArray(value) ? value.map(named) : named(value, 0);
  }
  return { id, item };
}
