/**
 * The event quest editor's work, apart from its HTTP server (server.ts):
 * what the disc offers, building a quest from the page's spec, and the
 * folder of quests it saves into.
 *
 * A quest in the folder is two files of one name: `<name>.json`, the spec
 * `scripts/event-quest.ts` also builds from, and `<name>.mib`, the quest
 * the server hands out. Copy the `.mib` files to the server's
 * `EVENT_QUESTS_DIR`.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { checkQuest, type QuestDoc } from "mhfu-extract/src/quests/document.js";
import {
  primaryQuestStrings,
  readQuestHeader,
  readQuestStrings,
  readRewards,
  STRING_FIELDS,
  type StringField,
} from "mhfu-extract/src/quests/parser.js";
import { MAP_NAMES } from "mhfu-extract/src/tables/quest-maps.js";
import {
  buildEventQuest,
  FIRST_ID,
  LAST_ID,
  OFFICIAL_IDS,
  QUEST_HEADER,
  QUEST_ID,
  QUEST_MAGIC,
  QUEST_MAX,
  TEXT_LINES,
  type EventQuest,
  type EventQuestSpec,
} from "../../src/event-quest.js";
import type { LoadedQuest } from "../../src/game/load.js";
import { overlayOf } from "../../src/game/monster-families.js";
import { TICKS_PER_MINUTE } from "../../src/game/quest-fields.js";
import { readSpawns, SIZE_VARIATIONS } from "../../src/game/spawns.js";
import type { MonsterNames } from "../../src/names.js";
import {
  capturableMonsters,
  composeChoices,
  composeQuest,
  RANKS,
  type ComposeSpec,
  type Rank,
} from "../../src/quest-compose.js";

/** The disc's quests, read once. */
export interface Disc {
  path: string;
  quests: LoadedQuest[];
  docs: QuestDoc[];
  names: MonsterNames;
  /**
   * Each map's stage IDs by area number, as its map screen numbers them
   * (mhfu-extract `readMapGeometry`), where the disc's tables are known.
   * Spawn records carry stage IDs; a person knows the area.
   */
  stages?: ReadonlyMap<number, readonly number[]>;
}

export function readDisc(
  path: string,
  quests: LoadedQuest[],
  names: MonsterNames,
  stages?: Disc["stages"],
): Disc {
  const docs = quests
    .map((q) => checkQuest(q.file.payload))
    .flatMap((c): QuestDoc[] => (c.editable && c.doc ? [c.doc] : []));
  return { path, quests, docs, names, stages };
}

/** A spec as the page sends it: one of the two kinds, with no disc (the editor's is used). */
export type FormSpec = (EventQuestSpec & { base: { quest: number } }) | ComposeSpec;
/** As saved, with the disc for `scripts/event-quest.ts`. */
export type SavedSpec =
  (EventQuestSpec & { base: { disc: string; quest: number } }) | (ComposeSpec & { disc: string });

const RANK_OF = new Map<number, Rank>(Object.entries(RANKS).map(([k, v]) => [v, k as Rank]));
/** The game's rank byte as a name; ranks 3 and 4 are the Treasure and Training quests'. */
const rankName = (byte: number) => RANK_OF.get(byte) ?? `rank ${byte}`;

/** Area numbers by stage ID, for the stages a map's screen has (`stages`, by area number). */
export function areaNumbers(
  stageIds: readonly number[],
  stages: readonly number[] | undefined,
): Record<number, number> {
  const out: Record<number, number> = {};
  for (const stage of stageIds) {
    const area = stages?.indexOf(stage) ?? -1;
    if (area >= 0) out[stage] = area;
  }
  return out;
}

/** What the page needs from the disc to offer its choices. */
export function discChoices(disc: Disc) {
  const ems = new Set<number>();
  const quests = disc.quests.flatMap((q) => {
    const h = q.parsed.header;
    // A remix needs only a plain quest (buildEventQuest), not one checkQuest can rebuild.
    if (q.file.payload.readUInt32LE(4) !== QUEST_MAGIC) return [];
    const large = readSpawns(q.file.payload, h).large.map((s) => s.monsterId);
    for (const em of large) ems.add(em);
    return [
      {
        id: h.questId,
        title: q.parsed.strings?.title ?? "",
        map: MAP_NAMES[h.map] ?? `map ${h.map}`,
        rank: rankName(h.rank),
        stars: h.questStars,
        monsters: [...new Set(large)],
      },
    ];
  });
  const maps = composeChoices(disc.docs).map((m) => ({
    ...m,
    areaOf: areaNumbers(m.areas, disc.stages?.get(m.map)),
  }));
  for (const m of maps) for (const { em } of m.monsters) ems.add(em);
  return {
    disc: disc.path,
    quests,
    maps,
    monsters: [...ems]
      .sort((a, b) => a - b)
      .map((em) => ({ em, name: disc.names(em), overlay: overlayOf(em) })),
    capturable: capturableMonsters(disc.docs),
    ranks: Object.keys(RANKS),
    textLines: TEXT_LINES,
    textFields: STRING_FIELDS,
    sizeVariations: SIZE_VARIATIONS.length,
    ids: { first: FIRST_ID, last: LAST_ID, official: OFFICIAL_IDS },
    questMax: QUEST_MAX,
  };
}

/** A quest's values as its sheet shows them, and what a remix can change. */
export function questValues(payload: Buffer) {
  const header = readQuestHeader(new BinaryReader(payload));
  const main = readRewards(new BinaryReader(payload), header).find((r) => r.unkn1 === 0x8000);
  return {
    text: (primaryQuestStrings(readQuestStrings(new BinaryReader(payload), header)) ??
      {}) as Partial<Record<StringField, string>>,
    stars: header.questStars,
    rank: rankName(header.rank),
    map: MAP_NAMES[header.map] ?? `map ${header.map}`,
    fee: header.fee,
    reward: header.reward,
    penalty: header.penalty,
    minutes: header.timeLimit / TICKS_PER_MINUTE,
    size: header.monSizeModifier,
    sizeVariation: header.sizeVariation,
    statTable: header.statTable,
    large: readSpawns(payload, header).large.map((s) => ({ em: s.monsterId, power: s.power })),
    rewards: main?.items.map((r) => ({ item: r.itemId, amount: r.amount, chance: r.chance })) ?? [],
  };
}

/** A disc quest's values, which a remix starts from. */
export function baseValues(disc: Disc, id: number) {
  const quest = disc.quests.find((q) => q.parsed.header.questId === id);
  if (!quest) throw new Error(`no quest ${id} on the disc`);
  return questValues(quest.file.payload);
}

/** Builds `spec` with the disc's quests; throws why it can't. */
export function build(disc: Disc, spec: FormSpec): EventQuest {
  if ("base" in spec) {
    const { base, ...rest } = spec;
    if (typeof base?.quest !== "number") throw new Error("pick the quest it's made from");
    const quest = disc.quests.find((q) => q.parsed.header.questId === base.quest);
    if (!quest) throw new Error(`no quest ${base.quest} on the disc`);
    return buildEventQuest(quest.file.payload, rest);
  }
  if ("map" in spec) return composeQuest(disc.docs, spec, disc.names);
  throw new Error("the spec needs a base quest, or a map, rank and monsters");
}

export function savedSpec(disc: Disc, spec: FormSpec): SavedSpec {
  return "base" in spec
    ? { ...spec, base: { disc: disc.path, quest: spec.base.quest } }
    : { ...spec, disc: disc.path };
}

/** The form's spec from a saved one (the disc dropped). */
export function formSpec(saved: SavedSpec): FormSpec {
  if ("base" in saved) return { ...saved, base: { quest: saved.base.quest } };
  const { disc: _, ...rest } = saved;
  return rest;
}

// ---------------------------------------------------------------- the folder

/** A quest's name: its two files' name. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/;
export function checkName(name: unknown): string {
  if (typeof name !== "string" || !NAME.test(name) || name.endsWith(".")) {
    throw new Error(
      "a name is 1-64 letters, digits, spaces, dots, dashes and underscores, starting with a letter or digit",
    );
  }
  return name;
}

export interface FolderQuest {
  name: string;
  /** From the spec, or the `.mib` when there's no spec. */
  id: number | null;
  title: string;
  kind: "remix" | "new" | "file";
  /** The `.mib`'s size; null if there's none. */
  bytes: number | null;
  /** The spec changed after the `.mib` was written (or there is no `.mib`). */
  stale: boolean;
  /** The server would hand its `.mib` out. */
  served: boolean;
  problems: string[];
}

/** A plain quest file's ID and title, or null if it isn't one. */
function mibInfo(buf: Buffer): { id: number; title: string } | null {
  if (buf.length < 0x80 || buf.readUInt32LE(0) !== QUEST_HEADER) return null;
  if (buf.readUInt32LE(4) !== QUEST_MAGIC) return null;
  const header = readQuestHeader(new BinaryReader(buf));
  let title = "";
  try {
    title = primaryQuestStrings(readQuestStrings(new BinaryReader(buf), header))?.title ?? "";
  } catch {
    // A quest whose text can't be read still has its ID.
  }
  return { id: buf.readUInt16LE(QUEST_ID), title };
}

/**
 * The folder's quests by name, as the server orders them: it hands out the
 * first six `.mib` files by name (any case, dotfiles too), so a seventh is
 * flagged, as are two with one ID. The editor's own specs are `.json`, and
 * its half-written files `.<name>.tmp`, which neither reads.
 */
export function listFolder(dir: string): FolderQuest[] {
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).sort();
  /** Each quest's .mib file name, as it is in the folder. */
  const mibs = new Map<string, string>();
  const names = new Set<string>();
  for (const f of files) {
    const mib = /^(.+)\.mib$/i.exec(f)?.[1];
    if (mib !== undefined) {
      names.add(mib);
      if (!mibs.has(mib)) mibs.set(mib, f);
    }
    const json = /^([^.].*)\.json$/.exec(f)?.[1];
    if (json !== undefined) names.add(json);
  }
  const out: FolderQuest[] = [...names].sort().map((name) => {
    const json = path.join(dir, `${name}.json`);
    const mib = path.join(dir, mibs.get(name) ?? `${name}.mib`);
    const problems: string[] = [];
    let id: number | null = null;
    let title = "";
    let kind: FolderQuest["kind"] = "file";
    if (existsSync(json)) {
      try {
        const spec = JSON.parse(readFileSync(json, "utf8")) as SavedSpec;
        id = typeof spec.id === "number" ? spec.id : null;
        title = spec.text?.title ?? "";
        kind = "base" in spec ? "remix" : "new";
      } catch (e) {
        problems.push(`its spec can't be read: ${(e as Error).message}`);
      }
    }
    let bytes: number | null = null;
    let valid = false;
    if (existsSync(mib)) {
      const buf = readFileSync(mib);
      bytes = buf.length;
      const info = mibInfo(buf);
      if (!info) problems.push("its .mib isn't a plain quest file");
      else {
        if (id !== null && info.id !== id) problems.push(`its .mib has ID ${info.id}`);
        id ??= info.id;
        title ||= info.title;
        const event =
          info.id >= FIRST_ID &&
          info.id <= LAST_ID &&
          !(info.id >= OFFICIAL_IDS[0] && info.id <= OFFICIAL_IDS[1]);
        if (!event) problems.push(`its .mib's ID ${info.id} isn't an event quest's`);
        valid = event && buf.length <= QUEST_MAX;
      }
      if (buf.length > QUEST_MAX) problems.push(`${buf.length} bytes; a slot holds ${QUEST_MAX}`);
    } else problems.push("no .mib: save it to build one");
    const stale =
      bytes === null || (existsSync(json) && statSync(json).mtimeMs > statSync(mib).mtimeMs + 1000);
    if (bytes !== null && stale) problems.push("its spec is newer than its .mib");
    return { name, id, title, kind, bytes, stale, served: valid, problems };
  });
  // As the server takes them (apps/adhoc-server events.ts): by file name, a
  // quest whose ID an earlier one has left out, then six at most.
  const taken = new Map<number, string>();
  const file = (q: FolderQuest) => mibs.get(q.name) ?? "";
  for (const q of [...out].sort((a, b) => (file(a) < file(b) ? -1 : 1))) {
    if (!q.served) continue;
    const first = taken.get(q.id!);
    if (first !== undefined) {
      q.served = false;
      q.problems.push(`${first} has ID ${q.id} too: the server leaves this one out`);
    } else if (taken.size === 6) {
      q.served = false;
      q.problems.push("past the first six: the server leaves it out");
    } else taken.set(q.id!, q.name);
  }
  return out;
}

/** The lowest event ID no quest in `taken` has. */
export function nextFreeId(taken: Iterable<number | null>): number {
  const used = new Set(taken);
  for (let id = FIRST_ID; id <= LAST_ID; id++) {
    if (id >= OFFICIAL_IDS[0] && id <= OFFICIAL_IDS[1]) continue;
    if (!used.has(id)) return id;
  }
  throw new Error(`every ID from ${FIRST_ID} to ${LAST_ID} is taken`);
}

/** Writes through a temporary name, so the server never reads half a file. */
function writeWhole(file: string, data: string | Buffer) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.tmp`);
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

/**
 * Saves the spec and its quest as `name`; `was` is the name it had, renamed
 * away from, or undefined for a new one. Only the quest itself is saved
 * over: a new one or a rename onto a name in use is refused.
 */
export function saveQuest(
  dir: string,
  name: string,
  spec: SavedSpec,
  payload: Buffer,
  was?: string,
): void {
  checkName(name);
  mkdirSync(dir, { recursive: true });
  if (was !== undefined) checkName(was);
  if (
    was !== name &&
    (existsSync(path.join(dir, `${name}.json`)) || existsSync(path.join(dir, `${name}.mib`)))
  ) {
    throw new Error(`there's already a quest called ${name}`);
  }
  writeWhole(path.join(dir, `${name}.json`), `${JSON.stringify(spec, null, 2)}\n`);
  writeWhole(path.join(dir, `${name}.mib`), payload);
  if (was !== undefined && was !== name) removeQuest(dir, was);
}

export function removeQuest(dir: string, name: string): void {
  checkName(name);
  for (const ext of [".json", ".mib"]) rmSync(path.join(dir, name + ext), { force: true });
}

export function readSpec(dir: string, name: string): SavedSpec {
  checkName(name);
  return JSON.parse(readFileSync(path.join(dir, `${name}.json`), "utf8")) as SavedSpec;
}
