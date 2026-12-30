/**
 * The shape of each file in `data/`, and the conversion between it and the
 * named view the site and mhfu-extract work with.
 *
 * On disk, records carry their game `id` and refer to each other by ID:
 * a weapon's `improve_from: 3`, a material `{ "item": 84, "amount": 2 }`, a
 * quest's `{ "monster": 87 }`. Names are in `data/strings/<lang>.json`
 * (strings.ts).
 *
 * `hydrate` puts the English names back where the records had them before
 * names moved out: `improve_from: "Buster Blade"`, `{ "name": "Iron Ore",
 * "amount": 2 }`. That view is what every reader got before, so the site
 * renders, slugs and bundles exactly as it did. `dehydrate` is its inverse:
 * it takes the named view (what mhfu-extract's build-data computes) back to
 * IDs, and returns the strings the records name.
 *
 * Where the site spelled a skill tree or monster differently from its
 * English name ("Defence" on armor for the Defense tree), the reference
 * carries `alias: n`, the n-th English alias of that tree; `hydrate` writes
 * that spelling, so pages show what they showed before. Other languages
 * ignore `alias`.
 */
import {
  compareKeys,
  type AliasKind,
  type StringKind,
  type StringsDoc,
  StringTable,
} from "./strings.js";

export type Doc = Record<string, unknown>;
type Obj = Record<string, unknown>;

/** Weapon types whose weapons are in the game's ranged (gunner) table. */
export const RANGED_TYPES = ["bow", "light-bowgun", "heavy-bowgun"];
export const ARMOR_SLOTS = ["leggings", "helmet", "plate", "gauntlets", "waist"] as const;
export type ArmorSlot = (typeof ARMOR_SLOTS)[number];
export type WeaponTable = "melee" | "ranged";
/** Keys of the equipment ID view, in its order (see `equipmentIds`). */
export const EQUIPMENT_TABLES = [...ARMOR_SLOTS, "melee", "ranged"] as const;
export type EquipmentTable = (typeof EQUIPMENT_TABLES)[number];

export const weaponTable = (type: string): WeaponTable =>
  RANGED_TYPES.includes(type) ? "ranged" : "melee";

export type FileKind =
  | { kind: "items" }
  | { kind: "decorations" }
  | { kind: "skills" }
  | { kind: "weapons"; type: string; table: WeaponTable }
  | { kind: "armor"; slot: ArmorSlot }
  | { kind: "monsters" }
  | { kind: "quests" }
  | { kind: "gathering" }
  | { kind: "shops" }
  | { kind: "veggie-trades" }
  | { kind: "combinations" }
  | { kind: "farm" }
  | { kind: "awards" }
  | { kind: "motion-values" }
  | { kind: "kitchen" }
  | { kind: "gifts" }
  /** Not a file: built from the weapon and armor records (`equipmentIds`). */
  | { kind: "equipment-ids" };

/** What a path inside `data/` holds, or null for anything else (schemas, strings). */
export function fileKind(rel: string): FileKind | null {
  const p = rel.split(/[\\/]+/).join("/");
  let m;
  if ((m = /^weapons\/([a-z-]+)\.json$/.exec(p)))
    return { kind: "weapons", type: m[1]!, table: weaponTable(m[1]!) };
  if ((m = /^armor\/([a-z]+)\.json$/.exec(p)) && (ARMOR_SLOTS as readonly string[]).includes(m[1]!))
    return { kind: "armor", slot: m[1] as ArmorSlot };
  if (/^monsters\/[a-z-]+\.json$/.test(p)) return { kind: "monsters" };
  if (/^quests\/[a-z-]+\.json$/.test(p)) return { kind: "quests" };
  const top: Record<string, FileKind> = {
    "items.json": { kind: "items" },
    "decorations.json": { kind: "decorations" },
    "skills.json": { kind: "skills" },
    "gathering.json": { kind: "gathering" },
    "shops.json": { kind: "shops" },
    "veggie-trades.json": { kind: "veggie-trades" },
    "combinations.json": { kind: "combinations" },
    "farm.json": { kind: "farm" },
    "awards.json": { kind: "awards" },
    "motion-values.json": { kind: "motion-values" },
    "kitchen.json": { kind: "kitchen" },
    "gifts.json": { kind: "gifts" },
    "equipment-ids.json": { kind: "equipment-ids" },
  };
  return top[p] ?? null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Copy of `o` with `key` renamed to `to` (in place in the key order) and its value mapped. */
function renameKey<V = unknown, R = unknown>(
  o: Obj,
  key: string,
  to: string,
  map: (v: V) => R,
): Obj {
  const out: Obj = {};
  for (const [k, v] of Object.entries(o)) {
    if (k === key) out[to] = map(v as V);
    else out[k] = v;
  }
  return out;
}

/** Copy of `o` with `extra` inserted before the first of `before` (or at the end). */
function insertBefore(o: Obj, before: string[], extra: Obj): Obj {
  const keys = Object.keys(o);
  const at = keys.findIndex((k) => before.includes(k));
  const out: Obj = {};
  keys.forEach((k, i) => {
    if (i === at) Object.assign(out, extra);
    out[k] = o[k];
  });
  if (at < 0) Object.assign(out, extra);
  return out;
}

function omit(o: Obj, keys: string[]): Obj {
  return Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
}

const mapList = <T, R = unknown>(list: T[] | null | undefined, f: (x: T) => R) =>
  list === null || list === undefined ? list : list.map(f);

const DROP_AMOUNT = /^(.*?)\s+x(\d+)$/;

/** A decoration skill as the site writes it: "Attack +1". */
export const formatDecorationSkill = (spelling: string, points: number) =>
  `${spelling} ${points > 0 ? "+" : ""}${points}`;
const DECORATION_SKILL = /^(.*\S) ([+-]?\d+)$/;

// ---------------------------------------------------------------------------
// Hydrate: IDs -> names
// ---------------------------------------------------------------------------

export interface HydrateStrings {
  /** English: every name the named view shows. */
  en: StringTable;
  /** Japanese, for items' `name_jp`. */
  ja?: StringTable;
}

/** The named view of a raw data file. */
export function hydrate(kind: FileKind, raw: Doc, s: HydrateStrings): Doc {
  const en = s.en;
  const item = (id: number) => en.name("item", id);
  const mats = (list: Obj[] | null | undefined) =>
    mapList(list, (m) => renameKey(m, "item", "name", item));
  const monsterRef = (o: Obj) => {
    const named = renameKey(o, "monster", "monster", (id: number) =>
      en.spelling("monster", id, o.alias as number | undefined),
    );
    return omit(named, ["alias"]);
  };
  const skillName = (ref: Obj) =>
    en.spelling("skill", ref.skill as number, ref.alias as number | undefined);

  switch (kind.kind) {
    case "items":
      return {
        ...raw,
        items: (raw.items as Obj[]).map((i) => {
          const id = i.id as number;
          const names: Obj = { name: item(id) };
          const jp = s.ja?.find("item", id);
          if (jp !== undefined) names.name_jp = jp;
          const aliases = en.aliases("item", id);
          if (aliases) names.aliases = aliases;
          return insertBefore(
            i,
            Object.keys(i).filter((k) => k !== "id"),
            names,
          );
        }),
      };
    case "decorations":
      return {
        ...raw,
        decorations: (raw.decorations as Obj[]).map((d) => {
          let out = renameKey(
            d,
            "id",
            "name",
            (id: number) => en.find("decoration", id) ?? item(id),
          );
          out = renameKey(out, "skills", "skills", (list: Obj[]) =>
            list.map((ref) => formatDecorationSkill(skillName(ref), ref.points as number)),
          );
          out.create_mats = mats(out.create_mats as Obj[] | null | undefined);
          if ("alternative_create_mats" in out)
            out.alternative_create_mats = mats(
              out.alternative_create_mats as Obj[] | null | undefined,
            );
          return out;
        }),
      };
    case "skills":
      return {
        ...raw,
        skills: (raw.skills as Obj[]).map((t) => {
          const id = t.id as number;
          const tree: Obj = { tree: en.name("skill", id) };
          const aliases = en.aliases("skill", id);
          if (aliases) tree.aliases = aliases;
          const rest = omit(t, ["id"]);
          rest.skills = (t.skills as Obj[]).map((a) => ({
            name: en.name("skill_activation", `${id}:${a.points as number}`),
            ...a,
          }));
          return { ...tree, ...rest };
        }),
      };
    case "weapons": {
      const weapon = (id: number) => en.name(kind.table, id);
      return {
        ...raw,
        weapons: (raw.weapons as Obj[]).map((w) => {
          const out = renameKey(w, "id", "name", weapon);
          if ("improve_from" in out)
            out.improve_from =
              out.improve_from === null
                ? null
                : Array.isArray(out.improve_from)
                  ? (out.improve_from as number[]).map(weapon)
                  : weapon(out.improve_from as number);
          if ("improve_to" in out)
            out.improve_to = mapList(out.improve_to as number[] | null | undefined, weapon);
          for (const k of ["create_mats", "improve_mats", "alternative_create_mats"])
            if (k in out) out[k] = mats(out[k] as Obj[] | null | undefined);
          return out;
        }),
      };
    }
    case "armor":
      return {
        ...raw,
        armor: (raw.armor as Obj[]).map((a) => {
          const out = renameKey(a, "id", "name", (id: number) => en.name(kind.slot, id));
          if ("skills" in out)
            out.skills = mapList(out.skills as Obj[] | null | undefined, (ref) =>
              omit(
                renameKey(ref, "skill", "name", () => skillName(ref)),
                ["alias"],
              ),
            );
          for (const k of ["create_mats", "alternative_create_mats"])
            if (k in out) out[k] = mats(out[k] as Obj[] | null | undefined);
          return out;
        }),
      };
    case "monsters":
      return {
        ...raw,
        monsters: (raw.monsters as Obj[]).map((m) => {
          let out = renameKey(m, "id", "name", (id: number) => en.name("monster", id));
          const description = en.find("monster_description", m.id as number);
          if (description !== undefined) out = insertBefore(out, ["drops"], { description });
          if (out.drops)
            out.drops = Object.fromEntries(
              Object.entries(out.drops as Obj).map(([rank, groups]) => [
                rank,
                Object.fromEntries(
                  Object.entries(groups as Obj).map(([group, list]) => [
                    group,
                    (list as Obj[]).map((d) => {
                      const dItem = d.item as number;
                      const name =
                        d.amount === undefined
                          ? item(dItem)
                          : `${item(dItem)} x${d.amount as number}`;
                      return { name, ...omit(d, ["item", "amount"]) };
                    }),
                  ]),
                ),
              ]),
            );
          return out;
        }),
      };
    case "quests":
      return {
        ...raw,
        quests: (raw.quests as Obj[]).map((q) => {
          const out = renameKey(q, "map", "map", (id: number | null) =>
            id === null ? null : en.name("map", id),
          );
          out.target = out.target === null ? null : monsterRef(out.target as Obj);
          out.supplies = (out.supplies as Obj[]).map((x) => renameKey(x, "item", "item", item));
          out.reward_tables = (out.reward_tables as Obj[]).map((t) => ({
            ...t,
            items: (t.items as Obj[]).map((x) => renameKey(x, "item", "item", item)),
          }));
          out.large_monsters = (out.large_monsters as Obj[]).map(monsterRef);
          out.small_monsters = (out.small_monsters as Obj[]).map(monsterRef);
          if (out.arena_sets)
            out.arena_sets = (out.arena_sets as Obj[]).map((set) => ({
              ...set,
              equipment: (set.equipment as Obj[]).map(({ slot, id, ...rest }) => ({
                slot,
                id,
                name: en.find(slot as StringKind, id as number) ?? null,
                ...rest,
                decorations: (rest.decorations as number[]).map(item),
              })),
              items: (set.items as Obj[]).map((x) => renameKey(x, "item", "item", item)),
            }));
          const qId = q.id as number;
          const text = (k: StringKind) => en.find(k, qId) ?? null;
          return insertBefore(out, ["requires"], {
            title: text("quest"),
            goal: text("quest_goal"),
            details: text("quest_details"),
            fail: text("quest_fail"),
            client: text("quest_client"),
          });
        }),
      };
    case "gathering":
      return {
        ...raw,
        layouts: (raw.layouts as Obj[]).map((l) => ({
          ...renameKey(l, "map", "map", (id: number) => en.name("map", id)),
          areas: (l.areas as Obj[]).map((a) => ({
            ...a,
            nodes: (a.nodes as Obj[]).map((n) => ({
              ...n,
              items: (n.items as Obj[]).map((x) => renameKey(x, "item", "item", item)),
            })),
          })),
        })),
      };
    case "shops":
      return {
        ...raw,
        shops: (raw.shops as Obj[]).map((shop) => ({
          ...shop,
          items: (shop.items as Obj[]).map((x) => renameKey(x, "item", "item", item)),
        })),
      };
    case "veggie-trades":
      return {
        ...raw,
        elders: (raw.elders as Obj[]).map((e) => ({
          ...e,
          maps: (e.maps as number[]).map((id) => en.name("map", id)),
          trades: (e.trades as Obj[]).map((t) => ({
            give: item(t.give as number),
            common: item(t.common as number),
            rare: item(t.rare as number),
          })),
        })),
      };
    case "combinations": {
      const ref = (id: number) => ({ id, name: item(id) });
      return {
        ...raw,
        books: (raw.books as number[]).map(ref),
        combinations: (raw.combinations as Obj[]).map((c) => ({
          ...c,
          result: ref(c.result as number),
          ingredients: (c.ingredients as number[]).map(ref),
        })),
      };
    }
    case "farm":
      return {
        ...raw,
        points: (raw.points as Obj[]).map((p, i) => ({
          name: en.name("farm", i),
          ...p,
          items: (p.items as Obj[]).map((x) => renameKey(x, "item", "item", item)),
        })),
      };
    case "awards":
      return {
        ...raw,
        awards: (raw.awards as Obj[]).map((a) => ({
          ...a,
          name: en.name("award", a.id as number),
          description: en.name("award_description", a.id as number),
        })),
      };
    case "kitchen": {
      // Each list's records are an `id` (and numbers); the name goes right after it.
      const named = (k: StringKind, field: string) => (x: Obj) => ({
        id: x.id,
        [field]: en.name(k, x.id as number),
        ...omit(x, ["id"]),
      });
      return {
        ...raw,
        categories: (raw.categories as Obj[]).map(named("kitchen_category", "name")),
        ingredients: (raw.ingredients as Obj[]).map(named("kitchen_ingredient", "name")),
        tastes: (raw.tastes as Obj[]).map(named("kitchen_taste", "text")),
        skills: (raw.skills as Obj[]).map((x) => {
          const description = en.find("kitchen_skill_description", x.id as number);
          return {
            ...named("kitchen_skill", "name")(x),
            ...(description === undefined ? {} : { description }),
          };
        }),
        chef_names: (raw.chef_names as Obj[]).map(named("kitchen_chef_name", "name")),
      };
    }
    // Rows and numbers, and moves the site names itself: nothing to name.
    case "motion-values":
    // Items and quests stay IDs.
    case "gifts":
      return raw;
    case "equipment-ids":
      throw new Error("equipment-ids.json is built from the records; use equipmentIds()");
  }
}

/** Per weapon or armor table, the IDs of its records. */
export function equipmentRecordIds(
  weapons: { type: string; raw: Doc }[],
  armor: { slot: ArmorSlot; raw: Doc }[],
): Map<EquipmentTable, Set<number>> {
  const out = new Map<EquipmentTable, Set<number>>(EQUIPMENT_TABLES.map((t) => [t, new Set()]));
  for (const { slot, raw } of armor)
    for (const a of raw.armor as Obj[]) out.get(slot)!.add(a.id as number);
  for (const { type, raw } of weapons)
    for (const w of raw.weapons as Obj[]) out.get(weaponTable(type))!.add(w.id as number);
  return out;
}

/**
 * The equipment ID view (what `data/equipment-ids.json` held before IDs
 * moved onto the records): per table, an array indexed by game ID of the
 * site's piece (`{ name, sex }` for armor, `sex` only where two pieces of a
 * slot share a name; `{ name, type }` for weapons), `null` where the site
 * has none. Each array ends at the table's highest listed ID.
 */
export function equipmentIds(
  weapons: { type: string; raw: Doc }[],
  armor: { slot: ArmorSlot; raw: Doc }[],
  en: StringTable,
): Record<EquipmentTable, (Obj | null)[]> {
  const out = Object.fromEntries(EQUIPMENT_TABLES.map((t) => [t, [] as (Obj | null)[]])) as Record<
    EquipmentTable,
    (Obj | null)[]
  >;
  const put = (table: EquipmentTable, id: number, entry: Obj) => {
    const list = out[table];
    while (list.length <= id) list.push(null);
    if (list[id]) throw new Error(`equipment IDs: ${table} ${id} is used twice`);
    list[id] = entry;
  };
  for (const { slot, raw } of armor) {
    const counts = new Map<string, number>();
    for (const a of raw.armor as Obj[]) {
      const name = en.name(slot, a.id as number);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    for (const a of raw.armor as Obj[]) {
      const id = a.id as number;
      const name = en.name(slot, id);
      put(slot, id, (counts.get(name) ?? 0) > 1 ? { name, sex: a.sex } : { name });
    }
  }
  for (const { type, raw } of weapons) {
    const table = weaponTable(type);
    for (const w of raw.weapons as Obj[]) {
      const id = w.id as number;
      put(table, id, { name: en.name(table, id), type });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Dehydrate: names -> IDs
// ---------------------------------------------------------------------------

/** A reference resolved from a spelling: the ID, and which alias it used if not the name. */
export interface Ref {
  id: number;
  alias?: number;
}

/** Finds the IDs a named view refers to, and the IDs of its own records. */
export interface Resolver {
  /** A reference by spelling (name, or for alias kinds an alias). */
  ref(kind: "item" | "melee" | "ranged" | "skill" | "monster" | "map", spelling: string): Ref;
  /** The game ID of a record the file itself defines. */
  own(kind: FileKind, record: Obj): number;
  /** Whether a weapon or armor record has this ID (and so names it). */
  recorded(table: EquipmentTable, id: number): boolean;
}

/** Strings a file's records name, to merge into the string tables. */
export interface StringsOut {
  en: StringsDoc;
  ja: StringsDoc;
}

const emptyOut = (): StringsOut => ({ en: {}, ja: {} });

function setString(
  doc: StringsDoc,
  kind: StringKind,
  key: number | string,
  value: string | null | undefined,
) {
  if (value === null || value === undefined) return;
  (doc[kind] ??= {})[String(key)] = value;
}
function setAliases(doc: StringsDoc, kind: AliasKind, key: number, value: string[] | undefined) {
  if (!value) return;
  ((doc.aliases ??= {})[kind] ??= {})[String(key)] = value;
}

/** A reference written as `{ [field]: id }`, with `alias` right after it when there is one. */
function withRef(o: Obj, field: string, ref: Ref): Obj {
  const out: Obj = {};
  for (const [k, v] of Object.entries(o)) {
    if (k === "alias") continue;
    if (k === field) {
      out[field] = ref.id;
      if (ref.alias !== undefined) out.alias = ref.alias;
    } else out[k] = v;
  }
  return out;
}

/** The raw (ID) form of a named view, and the strings its records name. */
export function dehydrate(
  kind: FileKind,
  named: Doc,
  r: Resolver,
): { raw: Doc; strings: StringsOut } {
  const strings = emptyOut();
  const en = strings.en;
  const itemId = (name: string) => r.ref("item", name).id;
  const mats = (list: Obj[] | null | undefined) =>
    mapList(list, (m) => renameKey(m, "name", "item", itemId));
  const monsterRef = (o: Obj) => withRef(o, "monster", r.ref("monster", o.monster as string));

  switch (kind.kind) {
    case "items":
      return {
        raw: {
          ...named,
          items: (named.items as Obj[]).map((i) => {
            const id = i.id as number;
            setString(en, "item", id, i.name as string | null | undefined);
            setString(strings.ja, "item", id, i.name_jp as string | null | undefined);
            setAliases(en, "item", id, i.aliases as string[] | undefined);
            return omit(i, ["name", "name_jp", "aliases"]);
          }),
        },
        strings,
      };
    case "decorations":
      return {
        raw: {
          ...named,
          decorations: (named.decorations as Obj[]).map((d) => {
            const dName = d.name as string;
            const id = r.own(kind, d);
            // A decoration is an item; its name is only listed when it differs.
            let sameAsItem = false;
            try {
              const ref = r.ref("item", dName);
              sameAsItem = ref.id === id && ref.alias === undefined;
            } catch {
              // Not an item's name: listed below.
            }
            if (!sameAsItem) setString(en, "decoration", id, dName);
            let out = renameKey(d, "name", "id", () => id);
            out = renameKey(out, "skills", "skills", (list: string[]) =>
              list.map((text) => {
                const m = DECORATION_SKILL.exec(text);
                if (!m) throw new Error(`decorations: can't read skill "${text}" on ${dName}`);
                const ref = r.ref("skill", m[1]!);
                const points = Number(m[2]);
                if (formatDecorationSkill(m[1]!, points) !== text)
                  throw new Error(
                    `decorations: skill "${text}" on ${dName} isn't written "Tree +n"`,
                  );
                return {
                  skill: ref.id,
                  ...(ref.alias !== undefined && { alias: ref.alias }),
                  points,
                };
              }),
            );
            out.create_mats = mats(out.create_mats as Obj[] | null | undefined);
            if ("alternative_create_mats" in out)
              out.alternative_create_mats = mats(
                out.alternative_create_mats as Obj[] | null | undefined,
              );
            return out;
          }),
        },
        strings,
      };
    case "skills":
      return {
        raw: {
          ...named,
          skills: (named.skills as Obj[]).map((t) => {
            const id = r.own(kind, t);
            setString(en, "skill", id, t.tree as string | null | undefined);
            setAliases(en, "skill", id, t.aliases as string[] | undefined);
            const rest = omit(t, ["tree", "aliases"]);
            rest.skills = (t.skills as Obj[]).map((a) => {
              setString(
                en,
                "skill_activation",
                `${id}:${a.points as number}`,
                a.name as string | null | undefined,
              );
              return omit(a, ["name"]);
            });
            return { id, ...rest };
          }),
        },
        strings,
      };
    case "weapons": {
      const weapon = (name: string) => r.ref(kind.table, name).id;
      return {
        raw: {
          ...named,
          weapons: (named.weapons as Obj[]).map((w) => {
            const id = r.own(kind, w);
            setString(en, kind.table, id, w.name as string | null | undefined);
            const out = renameKey(w, "name", "id", () => id);
            if ("improve_from" in out)
              out.improve_from =
                out.improve_from === null
                  ? null
                  : Array.isArray(out.improve_from)
                    ? (out.improve_from as string[]).map(weapon)
                    : weapon(out.improve_from as string);
            if ("improve_to" in out)
              out.improve_to = mapList(out.improve_to as string[] | null | undefined, weapon);
            for (const k of ["create_mats", "improve_mats", "alternative_create_mats"])
              if (k in out) out[k] = mats(out[k] as Obj[] | null | undefined);
            return out;
          }),
        },
        strings,
      };
    }
    case "armor":
      return {
        raw: {
          ...named,
          armor: (named.armor as Obj[]).map((a) => {
            const id = r.own(kind, a);
            setString(en, kind.slot, id, a.name as string | null | undefined);
            const out = renameKey(a, "name", "id", () => id);
            if ("skills" in out)
              out.skills = mapList(out.skills as Obj[] | null | undefined, (s) =>
                withRef(
                  renameKey(s, "name", "skill", (n) => n),
                  "skill",
                  r.ref("skill", s.name as string),
                ),
              );
            for (const k of ["create_mats", "alternative_create_mats"])
              if (k in out) out[k] = mats(out[k] as Obj[] | null | undefined);
            return out;
          }),
        },
        strings,
      };
    case "monsters":
      return {
        raw: {
          ...named,
          monsters: (named.monsters as Obj[]).map((m) => {
            const id = r.own(kind, m);
            setString(en, "monster", id, m.name as string | null | undefined);
            setString(en, "monster_description", id, m.description as string | null | undefined);
            const out = omit(
              renameKey(m, "name", "id", () => id),
              ["description"],
            );
            if (out.drops)
              out.drops = Object.fromEntries(
                Object.entries(out.drops as Obj).map(([rank, groups]) => [
                  rank,
                  Object.fromEntries(
                    Object.entries(groups as Obj).map(([group, list]) => [
                      group,
                      (list as Obj[]).map((d) => {
                        const dName = d.name as string;
                        const rest = omit(d, ["name"]);
                        const amount = DROP_AMOUNT.exec(dName);
                        if (amount) {
                          let found: Ref | null = null;
                          try {
                            found = r.ref("item", amount[1]!);
                          } catch {
                            // An item whose own name ends in " xN" (none today).
                          }
                          if (found) return { item: found.id, amount: Number(amount[2]), ...rest };
                        }
                        return { item: itemId(dName), ...rest };
                      }),
                    ]),
                  ),
                ]),
              );
            return out;
          }),
        },
        strings,
      };
    case "quests":
      return {
        raw: {
          ...named,
          quests: (named.quests as Obj[]).map((q) => {
            const qId = q.id as number;
            setString(en, "quest", qId, q.title as string | null | undefined);
            setString(en, "quest_goal", qId, q.goal as string | null | undefined);
            setString(en, "quest_details", qId, q.details as string | null | undefined);
            setString(en, "quest_fail", qId, q.fail as string | null | undefined);
            setString(en, "quest_client", qId, q.client as string | null | undefined);
            const out = omit(q, ["title", "goal", "details", "fail", "client"]);
            out.map = q.map === null ? null : r.ref("map", q.map as string).id;
            out.target = q.target === null ? null : monsterRef(q.target as Obj);
            out.supplies = (q.supplies as Obj[]).map((x) => renameKey(x, "item", "item", itemId));
            out.reward_tables = (q.reward_tables as Obj[]).map((t) => ({
              ...t,
              items: (t.items as Obj[]).map((x) => renameKey(x, "item", "item", itemId)),
            }));
            out.large_monsters = (q.large_monsters as Obj[]).map(monsterRef);
            out.small_monsters = (q.small_monsters as Obj[]).map(monsterRef);
            if (q.arena_sets)
              out.arena_sets = (q.arena_sets as Obj[]).map((set) => ({
                ...set,
                equipment: (set.equipment as Obj[]).map((e) => {
                  const slot = e.slot as EquipmentTable;
                  const id = e.id as number;
                  // Gear with a record is named by it; training-only gear by the quest.
                  if (!r.recorded(slot, id))
                    setString(en, slot, id, e.name as string | null | undefined);
                  return {
                    ...omit(e, ["name"]),
                    decorations: (e.decorations as string[]).map(itemId),
                  };
                }),
                items: (set.items as Obj[]).map((x) => renameKey(x, "item", "item", itemId)),
              }));
            return out;
          }),
        },
        strings,
      };
    case "gathering":
      return {
        raw: {
          ...named,
          layouts: (named.layouts as Obj[]).map((l) => ({
            ...renameKey(l, "map", "map", (name: string) => r.ref("map", name).id),
            areas: (l.areas as Obj[]).map((a) => ({
              ...a,
              nodes: (a.nodes as Obj[]).map((n) => ({
                ...n,
                items: (n.items as Obj[]).map((x) => renameKey(x, "item", "item", itemId)),
              })),
            })),
          })),
        },
        strings,
      };
    case "shops":
      return {
        raw: {
          ...named,
          shops: (named.shops as Obj[]).map((shop) => ({
            ...shop,
            items: (shop.items as Obj[]).map((x) => renameKey(x, "item", "item", itemId)),
          })),
        },
        strings,
      };
    case "veggie-trades":
      return {
        raw: {
          ...named,
          elders: (named.elders as Obj[]).map((e) => ({
            ...e,
            maps: (e.maps as string[]).map((name) => r.ref("map", name).id),
            trades: (e.trades as Obj[]).map((t) => ({
              give: itemId(t.give as string),
              common: itemId(t.common as string),
              rare: itemId(t.rare as string),
            })),
          })),
        },
        strings,
      };
    case "combinations": {
      // Combinations already carry item IDs; the names beside them are dropped.
      const ref = (x: Obj) => {
        if (itemId(x.name as string) !== x.id)
          throw new Error(`combinations: item ${x.id as number} isn't named "${x.name as string}"`);
        return x.id;
      };
      return {
        raw: {
          ...named,
          books: (named.books as Obj[]).map(ref),
          combinations: (named.combinations as Obj[]).map((c) => ({
            ...c,
            result: ref(c.result as Obj),
            ingredients: (c.ingredients as Obj[]).map(ref),
          })),
        },
        strings,
      };
    }
    case "farm":
      return {
        raw: {
          ...named,
          points: (named.points as Obj[]).map((p, i) => {
            setString(en, "farm", i, p.name as string | null | undefined);
            const out = omit(p, ["name"]);
            out.items = (p.items as Obj[]).map((x) => renameKey(x, "item", "item", itemId));
            return out;
          }),
        },
        strings,
      };
    case "awards":
      return {
        raw: {
          ...named,
          awards: (named.awards as Obj[]).map((a) => {
            setString(en, "award", a.id as number, a.name as string | null | undefined);
            setString(
              en,
              "award_description",
              a.id as number,
              a.description as string | null | undefined,
            );
            return omit(a, ["name", "description"]);
          }),
        },
        strings,
      };
    case "kitchen": {
      const unnamed = (list: Obj[], k: StringKind, field: string) =>
        list.map((x) => {
          setString(en, k, x.id as number, x[field] as string | null | undefined);
          return omit(x, [field]);
        });
      return {
        raw: {
          ...named,
          categories: unnamed(named.categories as Obj[], "kitchen_category", "name"),
          ingredients: unnamed(named.ingredients as Obj[], "kitchen_ingredient", "name"),
          tastes: unnamed(named.tastes as Obj[], "kitchen_taste", "text"),
          skills: unnamed(named.skills as Obj[], "kitchen_skill", "name").map((x) => {
            if (x.description !== undefined)
              setString(
                en,
                "kitchen_skill_description",
                x.id as number,
                x.description as string | null | undefined,
              );
            return omit(x, ["description"]);
          }),
          chef_names: unnamed(named.chef_names as Obj[], "kitchen_chef_name", "name"),
        },
        strings,
      };
    }
    case "motion-values":
    case "gifts":
      return { raw: named, strings };
    case "equipment-ids":
      throw new Error("equipment-ids.json is built from the records; it can't be written");
  }
}

// ---------------------------------------------------------------------------
// Resolving names against the string table
// ---------------------------------------------------------------------------

/** Loose key for decoration names: "Constitutn Jewel" = "ConstitutnJewel". */
export const looseName = (name: string) => name.toLowerCase().replace(/[^a-z0-9+]/g, "");

/** name -> ref for one kind: names first, then aliases. */
function refIndex(strings: StringTable, kind: StringKind): Map<string, Ref[]> {
  const index = new Map<string, Ref[]>();
  const add = (name: string, ref: Ref) => index.set(name, [...(index.get(name) ?? []), ref]);
  const names = { ...strings.fallback?.[kind], ...strings.doc[kind] };
  for (const [key, name] of Object.entries(names)) add(name, { id: Number(key) });
  if (kind === "item" || kind === "skill" || kind === "monster") {
    const aliases = { ...strings.fallback?.aliases?.[kind], ...strings.doc.aliases?.[kind] };
    for (const [key, list] of Object.entries(aliases))
      list.forEach((name, alias) => {
        if (!index.has(name)) add(name, { id: Number(key), alias });
      });
  }
  return index;
}

/**
 * Resolves references against English strings, and a file's own records
 * against the IDs its records already have (`current`, the raw file being
 * rewritten): weapons and armor by name (and armor `sex` where two pieces
 * share a name), monsters, skills and decorations by name. `records` is the
 * IDs of every weapon and armor record (`equipmentRecordIds`); without it,
 * no ID counts as recorded.
 */
export function stringResolver(
  en: StringTable,
  current?: Doc,
  records?: Map<EquipmentTable, Set<number>>,
): Resolver {
  const indexes = new Map<StringKind, Map<string, Ref[]>>();
  const index = (kind: StringKind) => {
    let i = indexes.get(kind);
    if (!i) indexes.set(kind, (i = refIndex(en, kind)));
    return i;
  };
  const one = (kind: StringKind, spelling: string, refs: Ref[] | undefined): Ref => {
    if (!refs || refs.length === 0) throw new Error(`no ${kind} is named "${spelling}"`);
    if (refs.length > 1) throw new Error(`more than one ${kind} is named "${spelling}"`);
    return refs[0]!;
  };
  return {
    ref(kind, spelling) {
      return one(kind, spelling, index(kind).get(spelling));
    },
    recorded(table, id) {
      return records?.get(table)?.has(id) ?? false;
    },
    own(kind, record) {
      switch (kind.kind) {
        case "weapons": {
          const name = record.name as string;
          return one(kind.table, name, index(kind.table).get(name)).id;
        }
        case "armor": {
          const name = record.name as string;
          const refs = index(kind.slot).get(name) ?? [];
          if (refs.length <= 1) return one(kind.slot, name, refs).id;
          const sexOf = new Map<number, string>(
            ((current?.armor ?? []) as Obj[]).map((a) => [a.id as number, a.sex as string]),
          );
          return one(
            kind.slot,
            name,
            refs.filter((ref) => sexOf.get(ref.id) === record.sex),
          ).id;
        }
        case "monsters": {
          const name = record.name as string;
          return one(
            "monster",
            name,
            index("monster")
              .get(name)
              ?.filter((r) => r.alias === undefined),
          ).id;
        }
        case "skills": {
          const tree = record.tree as string;
          return one(
            "skill",
            tree,
            index("skill")
              .get(tree)
              ?.filter((r) => r.alias === undefined),
          ).id;
        }
        case "decorations": {
          const name = record.name as string;
          const own = index("decoration").get(name) ?? index("item").get(name);
          if (own)
            return one(
              "item",
              name,
              own.filter((r) => r.alias === undefined),
            ).id;
          const loose = [...index("item")]
            .filter(([n]) => looseName(n) === looseName(name))
            .flatMap(([, r]) => r);
          return one(
            "item",
            name,
            loose.filter((r) => r.alias === undefined),
          ).id;
        }
        default:
          throw new Error(`${kind.kind} records carry their own IDs`);
      }
    },
  };
}

/** Merges `add` into `into` (in place): `add`'s entries win. */
export function mergeStrings(into: StringsDoc, add: StringsDoc): void {
  for (const [kind, table] of Object.entries(add) as [string, Record<string, unknown>][]) {
    if (kind === "$comment") continue;
    if (kind === "aliases") {
      for (const [ak, at] of Object.entries(table as Record<string, Record<string, string[]>>))
        Object.assign(((into.aliases ??= {})[ak as AliasKind] ??= {}), at);
      continue;
    }
    Object.assign(((into as Obj)[kind] ??= {}) as Obj, table);
  }
}

export { compareKeys };
