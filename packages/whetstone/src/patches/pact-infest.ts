/**
 * The Hunter's Pact's Infested (`blob/pact-infest.c`): what the blob needs
 * to fill a quest's empty areas with small monsters, from the disc's own
 * quests, and the game's spawn it lets them out again with.
 *
 * - A quest's small monsters are its spawn sets (file header +0x18): three
 *   lists of areas, each area a preload list (four `{ u16 emID, u16 0 }`,
 *   unused ones -1) and its records (60 bytes, until an emID of 0xFFFF; a
 *   0xFFFE record starts a later group, out once the first is slain). The
 *   game loads an area's species as the hunter goes in, into the model
 *   slots the quest's two tracks of large monsters leave (four in all:
 *   EU 0x088DE0B8), so an area can have two species and still fit beside
 *   both tracks.
 * - Each map's donors: for each area some quest on the map fills, the group
 *   its quests use most, of at most two species and `INFEST_RECORDS`
 *   records, `INFEST_DONORS` a map at most. One for every rank: a small
 *   monster's toughness is the quest's, not its record's. Areas no quest
 *   fills get none, and the blob leaves out the Base Camp, where a few
 *   quests put Melynxes.
 * - Each map's hunter: the aggressive small monster its quests have most
 *   (`pickTargets`), which the blob puts in place of the herbivores
 *   (`CALM`). A record is the same for every species but its emID (and the
 *   halfword after it, 0 on most aggressive ones), so a swap is the emID,
 *   in its records and preload lists.
 *
 * The table (`rf_pact_infest`), little-endian:
 *
 *   +0  u32 magic "PIN2", u32 maps
 *   +8  u32[4]: bit em set for each herbivore (`CALM`)
 *   +24 maps of { u32 entries, u16 count, u16 the map's hunter (0 none) }
 *   entries, one after another: u16 stage, u8 0, u8 records, the preload
 *       list (16), the records (60 each); `INFEST_HEAD` + 60 × records bytes
 */
import { parseQuest } from "mhfu-extract/src/quests/parser.js";
import type { Edits } from "../edits.js";
import type { GameData } from "../game/load.js";
import { questTier } from "../game/tiers.js";
import { RECORD, SPECIES } from "./pact-added.js";
import { findSpawn } from "./overrun.js";

export const INFEST_MAGIC = 0x324e4950; // "PIN2"
export const INFEST_MAPS = 64;
/** The most records a donor area brings (`INFEST_RECORDS` in pact-infest.c). */
export const INFEST_RECORDS = 4;
/** A donor's bytes before its records. */
export const INFEST_HEAD = 4 + 16;
/** The most donors a map keeps (`INFEST_DONORS` in pact-infest.c): the most used. */
export const INFEST_DONORS = 24;
/** The most species an area's preload list may name to fit beside two tracks. */
const MAX_SPECIES = 2;
/** The herbivores Infested swaps: Kelbi, Mosswine, Aptonoth, Apceros, Anteka and Popo. */
export const CALM = [3, 4, 12, 25, 69, 70];
/**
 * The small monsters that take their place, by preference: the raptors and
 * pelagus first, which walk where the herbivores do; then the rest that
 * attack (Hornetaur, Hermitaur, Ceanataur, Vespoid, Remobra). Not
 * Cephalos, which needs sand, the Great Thunderbug, Felynes and Melynxes.
 */
const HUNTERS = [
  [16, 13, 30, 35, 5, 61, 62],
  [24, 66, 73, 19, 63],
];
const CALM_WORDS = 4;
const DIR_AT = 8 + CALM_WORDS * 4;
const END = 0xffff;
const NEXT_GROUP = 0xfffe;

export interface InfestDonor {
  stage: number;
  /** The preload list's emIDs, in order (one or two). */
  species: number[];
  records: Buffer[];
}

/** A quest's small monster areas, every set's: stage, preload emIDs and first group of records. */
export function smallAreas(
  payload: Buffer,
): { stage: number; species: number[]; records: Buffer[] }[] {
  const ok = (at: number, n: number) => at >= 0x80 && at + n <= payload.length;
  const out: { stage: number; species: number[]; records: Buffer[] }[] = [];
  const start = payload.length >= 0x1c ? payload.readUInt32LE(0x18) : 0;
  if (!ok(start, 4)) return out;
  for (
    let s = 0, setAt = start;
    s < 8 && ok(setAt, 4) && payload.readUInt32LE(setAt);
    s++, setAt += 4
  ) {
    let at = payload.readUInt32LE(setAt);
    for (let a = 0; a < 64 && ok(at, 16) && payload.readUInt32LE(at); a++, at += 16) {
      const stage = payload.readUInt16LE(at);
      const preload = payload.readUInt32LE(at + 8);
      if (!ok(preload, 16)) continue;
      const species: number[] = [];
      for (let k = 0; k < 4; k++) {
        const word = payload.readUInt32LE(preload + k * 4);
        if (word !== 0xffffffff) species.push(word & 0xffff);
      }
      const records: Buffer[] = [];
      let rec = payload.readUInt32LE(at + 12);
      for (let k = 0; k < 32 && ok(rec, RECORD); k++, rec += RECORD) {
        const em = payload.readUInt16LE(rec);
        if (em === END || em === NEXT_GROUP) break;
        records.push(payload.subarray(rec, rec + RECORD));
      }
      out.push({ stage, species, records });
    }
  }
  return out;
}

/** The disc's tiered quests as `edits` has them: each one's map and file. */
function tieredQuests(
  game: Pick<GameData, "quests">,
  edits: Pick<Edits, "questNow">,
): { map: number; payload: Buffer }[] {
  const out: { map: number; payload: Buffer }[] = [];
  for (const quest of game.quests) {
    if (!questTier(quest.parsed)) continue;
    const payload = edits.questNow(quest);
    const { header } = parseQuest(payload);
    if (header.map >= INFEST_MAPS || header.smallMonPtr === 0) continue;
    out.push({ map: header.map, payload });
  }
  return out;
}

/** Each map's donor areas and hunter, from the disc's quests as `edits` has them. */
export function infestTables(
  game: Pick<GameData, "quests">,
  edits: Pick<Edits, "questNow">,
): { donors: Map<number, InfestDonor[]>; targets: Map<number, number> } {
  return scanInfest(tieredQuests(game, edits));
}

/**
 * The donors (for each area some quest fills, the group its quests use most)
 * and each map's hunter (`pickTargets`), in one walk of the quests. A quest
 * counts once for each group and each record however many of its sets list
 * them.
 */
export function scanInfest(quests: Iterable<{ map: number; payload: Buffer }>): {
  donors: Map<number, InfestDonor[]>;
  targets: Map<number, number>;
} {
  type Seen = { count: number; species: number[]; records: Buffer[] };
  // map → stage → signature → { count, the first one seen }
  const seen = new Map<number, Map<number, Map<string, Seen>>>();
  // map → emID → records
  const ems = new Map<number, Map<number, number>>();
  for (const { map, payload } of quests) {
    const groups = new Set<string>();
    const records = new Set<number>();
    const counts = ems.get(map) ?? ems.set(map, new Map()).get(map)!;
    for (const area of smallAreas(payload)) {
      for (const r of area.records) {
        if (records.has(r.byteOffset)) continue;
        records.add(r.byteOffset);
        const em = r.readUInt16LE(0);
        counts.set(em, (counts.get(em) ?? 0) + 1);
      }
      const { species } = area;
      if (species.length === 0 || species.length > MAX_SPECIES || area.records.length === 0)
        continue;
      if (species.some((em) => em <= 0 || em >= SPECIES)) continue;
      if (area.records.some((r) => !species.includes(r.readUInt16LE(0)))) continue;
      const kept = area.records.slice(0, INFEST_RECORDS);
      const key = `${species.join(",")}/${kept.map((r) => r.readUInt16LE(0)).join(",")}`;
      if (groups.has(`${area.stage}/${key}`)) continue;
      groups.add(`${area.stage}/${key}`);
      const byStage = seen.get(map) ?? seen.set(map, new Map()).get(map)!;
      const bySig = byStage.get(area.stage) ?? byStage.set(area.stage, new Map()).get(area.stage)!;
      const known = bySig.get(key);
      if (known) known.count++;
      else bySig.set(key, { count: 1, species, records: kept.map((r) => Buffer.from(r)) });
    }
  }
  const donors = new Map<number, InfestDonor[]>();
  for (const [map, byStage] of [...seen].sort(([a], [b]) => a - b)) {
    const picked: (InfestDonor & { used: number })[] = [];
    for (const [stage, bySig] of [...byStage].sort(([a], [b]) => a - b)) {
      // The most used; the first seen of those.
      let pick: Seen | undefined;
      let used = 0;
      for (const s of bySig.values()) {
        used += s.count;
        if (!pick || s.count > pick.count) pick = s;
      }
      picked.push({ stage, species: pick!.species, records: pick!.records, used });
    }
    donors.set(map, keepDonors(picked));
  }
  return { donors, targets: pickTargets(ems) };
}

/**
 * A map's donors, `INFEST_DONORS` at most: past that, the areas its quests
 * fill most (`used`, how often they do); in stage order.
 */
export function keepDonors(picked: (InfestDonor & { used: number })[]): InfestDonor[] {
  return [...picked]
    .sort((a, b) => b.used - a.used || a.stage - b.stage)
    .slice(0, INFEST_DONORS)
    .sort((a, b) => a.stage - b.stage)
    .map(({ stage, species, records }) => ({ stage, species, records }));
}

/** Each map's hunter, from its quests' record counts by emID: of the first `HUNTERS` tier it has, the most common. */
export function pickTargets(seen: Map<number, Map<number, number>>): Map<number, number> {
  const out = new Map<number, number>();
  for (const [map, counts] of seen) {
    for (const tier of HUNTERS) {
      let best = 0;
      for (const em of tier) {
        if ((counts.get(em) ?? 0) > (counts.get(best) ?? 0)) best = em;
      }
      if (best) {
        out.set(map, best);
        break;
      }
    }
  }
  return out;
}

/** `rf_pact_infest`: the donors and each map's hunter as the blob reads them. */
export function encodeInfest(
  maps: Map<number, InfestDonor[]>,
  targets: Map<number, number> = new Map(),
): Buffer {
  const dirAt = DIR_AT;
  let at = dirAt + INFEST_MAPS * 8;
  const bytes = [...maps.values()]
    .flat()
    .reduce((n, d) => n + INFEST_HEAD + d.records.length * RECORD, 0);
  const out = Buffer.alloc(at + bytes);
  out.writeUInt32LE(INFEST_MAGIC, 0);
  out.writeUInt32LE(INFEST_MAPS, 4);
  for (const em of CALM) {
    const word = 8 + (em >> 5) * 4;
    out.writeUInt32LE((out.readUInt32LE(word) | (1 << (em & 31))) >>> 0, word);
  }
  for (const [map, em] of targets) {
    if (map < INFEST_MAPS) out.writeUInt16LE(em, dirAt + map * 8 + 6);
  }
  for (const [map, donors] of maps) {
    if (map >= INFEST_MAPS || donors.length === 0) continue;
    if (donors.length > INFEST_DONORS)
      throw new Error(`map ${map}: more than ${INFEST_DONORS} donors`);
    out.writeUInt32LE(at, dirAt + map * 8);
    out.writeUInt16LE(donors.length, dirAt + map * 8 + 4);
    for (const d of donors) {
      out.writeUInt16LE(d.stage, at);
      out[at + 3] = d.records.length;
      for (let k = 0; k < 4; k++) {
        out.writeUInt32LE(k < d.species.length ? d.species[k]! : 0xffffffff, at + 4 + k * 4);
      }
      d.records.forEach((r, k) => r.copy(out, at + INFEST_HEAD + k * RECORD));
      at += INFEST_HEAD + d.records.length * RECORD;
    }
  }
  return out;
}

/** Everything Infested takes on this disc: its table and the game's spawn; or why not. */
export function prepareInfest(
  game: GameData,
  edits: Pick<Edits, "questNow">,
): { data: Record<string, Buffer> } | string {
  const spawn = findSpawn(game);
  if (typeof spawn === "string") return spawn;
  const fn = Buffer.alloc(4);
  fn.writeUInt32LE(spawn);
  const { donors, targets } = infestTables(game, edits);
  return { data: { rf_pact_infest: encodeInfest(donors, targets), rf_pact_spawn_fn: fn } };
}
