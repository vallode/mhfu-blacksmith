/**
 * Converts a `data/` directory in the layout used before IDs (records
 * naming each other in English, plus `equipment-ids.json`) to the current
 * one. It did the migration once, and builds test fixtures from named data.
 */
import {
  dehydrate,
  fileKind,
  looseName,
  mergeStrings,
  stringResolver,
  type Doc,
  type FileKind,
  type Resolver,
} from "./model.js";
import { StringTable, type StringsDoc } from "./strings.js";

/** The IDs the old layout didn't hold anywhere. */
export interface LegacyIdSources {
  /** A skill tree's game ID, from its name and aliases in `skills.json`. */
  skillId(tree: string, aliases: string[]): number;
  /** A monster's game ID (`emID`), from its site name or its game (enum) name. */
  monsterId(name: string): number | undefined;
  /** Map ID -> name, for every map quests, gathering and trades name. */
  maps: Record<number, string>;
}

export interface Imported {
  /** Path -> raw file content. */
  files: Map<string, Doc>;
  en: StringsDoc;
  ja: StringsDoc;
}

type Obj = Record<string, unknown>;

/**
 * Converts every file in `legacy` (path inside `data/` -> parsed JSON). It
 * must hold `items.json` and, if it has weapons or armor,
 * `equipment-ids.json` (dropped from the output: IDs are on the records).
 */
export function importLegacy(legacy: Map<string, Doc>, sources: LegacyIdSources): Imported {
  const en: StringsDoc = {};
  const ja: StringsDoc = {};
  const files = new Map<string, Doc>();
  const kinds = new Map<string, FileKind>();
  for (const rel of legacy.keys()) {
    const kind = fileKind(rel);
    if (!kind) throw new Error(`importLegacy: ${rel} isn't a data file`);
    kinds.set(rel, kind);
  }
  const ofKind = (k: FileKind["kind"]) => [...kinds].filter(([, kind]) => kind.kind === k);
  const add = (strings: { en: StringsDoc; ja: StringsDoc }) => {
    mergeStrings(en, strings.en);
    mergeStrings(ja, strings.ja);
  };

  // Records whose IDs come from `sources` or equipment-ids.json.
  const equipment = (legacy.get("equipment-ids.json") ?? {}) as Record<string, (Obj | null)[]>;
  const weaponIds = new Map<string, number>();
  const armorIds = new Map<string, number>();
  for (const [table, list] of Object.entries(equipment))
    list.forEach((entry, id) => {
      if (!entry) return;
      if (table === "melee" || table === "ranged")
        weaponIds.set(`${table}\0${entry.name as string}\0${entry.type as string}`, id);
      else
        armorIds.set(
          `${table}\0${entry.name as string}\0${(entry.sex as string | undefined) ?? ""}`,
          id,
        );
    });
  const legacyOwn = (kind: FileKind, record: Obj): number | undefined => {
    switch (kind.kind) {
      case "weapons":
        return weaponIds.get(`${kind.table}\0${record.name as string}\0${kind.type}`);
      case "armor":
        return (
          armorIds.get(`${kind.slot}\0${record.name as string}\0${record.sex as string}`) ??
          armorIds.get(`${kind.slot}\0${record.name as string}\0`)
        );
      case "monsters":
        return sources.monsterId(record.name as string);
      case "skills":
        return sources.skillId(
          record.tree as string,
          (record.aliases as string[] | undefined) ?? [],
        );
      default:
        return undefined;
    }
  };
  const ownOnly: Resolver = {
    ref() {
      throw new Error("importLegacy: references resolve after names are known");
    },
    own(kind, record) {
      const id = legacyOwn(kind, record);
      if (id === undefined)
        throw new Error(
          `importLegacy: no ID for ${kind.kind} "${(record.name ?? record.tree) as string}"`,
        );
      return id;
    },
    recorded() {
      throw new Error("importLegacy: references resolve after names are known");
    },
  };

  // 1. Names: items, maps, then the records that only name themselves.
  for (const [rel, kind] of ofKind("items")) {
    const { raw, strings } = dehydrate(kind, legacy.get(rel)!, ownOnly);
    files.set(rel, raw);
    add(strings);
  }
  en.map = Object.fromEntries(Object.entries(sources.maps).map(([id, name]) => [id, name]));
  for (const [table, list] of Object.entries(equipment))
    list.forEach((entry, id) => {
      if (entry)
        ((en as Record<string, Record<string, string>>)[table] ??= {})[String(id)] =
          entry.name as string;
    });
  for (const [rel, kind] of ofKind("skills")) {
    const { raw, strings } = dehydrate(kind, legacy.get(rel)!, ownOnly);
    files.set(rel, raw);
    add(strings);
  }
  for (const [rel] of ofKind("monsters"))
    for (const m of legacy.get(rel)!.monsters as Obj[]) {
      const name = m.name as string;
      const id = sources.monsterId(name);
      if (id === undefined) throw new Error(`importLegacy: no ID for monster "${name}"`);
      (en.monster ??= {})[String(id)] = name;
    }
  // Monsters quests name that have no record, or another spelling of one that has.
  for (const [rel] of ofKind("quests"))
    for (const q of legacy.get(rel)!.quests as Obj[])
      for (const ref of [
        q.target as { monster?: string } | null,
        ...(q.large_monsters as { monster?: string }[]),
        ...(q.small_monsters as { monster?: string }[]),
      ]) {
        if (!ref?.monster) continue;
        const names = (en.monster ??= {});
        if (Object.values(names).includes(ref.monster)) continue;
        const id = sources.monsterId(ref.monster);
        if (id === undefined)
          throw new Error(
            `importLegacy: no ID for monster "${ref.monster}" in quest ${q.id as number}`,
          );
        if (names[String(id)] === undefined) names[String(id)] = ref.monster;
        else {
          const list = (((en.aliases ??= {}).monster ??= {})[String(id)] ??= []);
          if (!list.includes(ref.monster)) list.push(ref.monster);
        }
      }

  // 2. Everything else, references resolved against those names.
  const table = new StringTable(en);
  const byName = stringResolver(table);
  const resolver: Resolver = {
    ref: (kind, spelling) => byName.ref(kind, spelling),
    recorded: (table, id) => byName.recorded(table, id),
    own(kind, record) {
      const id = legacyOwn(kind, record);
      if (id !== undefined) return id;
      if (kind.kind === "decorations") {
        const name = record.name as string;
        const exact = Object.entries(en.item ?? {}).filter(([, n]) => n === name);
        const loose = Object.entries(en.item ?? {}).filter(
          ([, n]) => looseName(n) === looseName(name),
        );
        const found = exact.length === 1 ? exact : loose;
        if (found.length === 1) return Number(found[0]![0]);
      }
      return ownOnly.own(kind, record);
    },
  };
  for (const [rel, kind] of kinds) {
    if (files.has(rel) || kind.kind === "equipment-ids") continue;
    const { raw, strings } = dehydrate(kind, legacy.get(rel)!, resolver);
    files.set(rel, raw);
    add(strings);
  }
  return { files, en, ja };
}
