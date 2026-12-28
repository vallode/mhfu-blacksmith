/**
 * The Hunter's Pact's Added monster (`blob/pact-added.c`): what the blob
 * needs to put another large monster on a quest's second track as it loads,
 * from the disc's own quests.
 *
 * - Which monsters: those the disc's quests put on each map, at each rank,
 *   with a start of their own there (a record whose start isn't drawn from
 *   the quest's list, `+0xB` 0). Each comes with that record, which the blob
 *   copies whole and gives the quest's own level. Monsters with a stat set
 *   of their own (Fatalis and the siege monsters) are left out. One that
 *   waits for its small monsters' kills there is out at once (`outAtOnce`).
 * - What fits at once: two monsters out together need the same `emNN.ovl`
 *   or one of them none (`OVERLAY_GROUPS`), and the game sets aside each
 *   track's room for its largest model (DATA.BIN `emmodel/emNN.pac`) and
 *   second sound file as the quest loads. A map takes no more than the most
 *   its own quests with both tracks in use take; a map with no such quest
 *   takes no Added monster.
 * - The per-frame call that loads and spawns each track's next monster
 *   (EU 0x0886A648, from 0x0886B2F4), which the blob holds the monster back
 *   at through hook 8.
 * - The quest start's spawn of the first wave (EU 0x08871BC4, from
 *   `game_task`), which spawns every record of its list at once, both
 *   tracks' first monsters: the blob takes the Added monster's record off
 *   the list while it runs, through hook 8 too.
 *
 * The table (`rf_pact_added`), little-endian:
 *
 *   +0  u32 magic "PAD2", u32 maps, then offsets of: sizes, overlays, names, map_dir
 *   sizes   SPECIES of { u16 model, u16 sound }, in KB rounded up (0xFFFF where unknown)
 *   overlay SPECIES of u8: its group in OVERLAY_GROUPS, 0xFF for none
 *   names   SPECIES of u16: offset of its English name (NUL-ended), 0 for none
 *   map_dir maps of { u16 model room, u16 sound room (KB, rounded down), u16 entries, u8 count, u8 stages }
 *   entries 64 bytes each: u8 emID, u8 rank bits (1 Low, 2 High, 4 G), u16 0, the record (60);
 *           then the map's stages, { u16 stage, u16 room (KB, rounded down) } each
 *
 * - How much fits in each area: the models and sounds of both tracks, the
 *   stage and the area's small monsters share the game's load arena, with
 *   little to spare, and the Added monster's track loads from the quest's
 *   start. A stage's room is the most the disc's own quests load while the
 *   hunter is in it: both tracks' largest model and sound, and the models of
 *   the area's largest group of small monsters (`stageRooms`). The blob
 *   adds a monster only where every area of the quest stays within its
 *   stage's room (`tracks_room` in the blob).
 */
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import {
  locateMonsterChunks,
  MONSTER_CHUNK_SIZE,
  MULTIPLIER_SET_OFFSET,
} from "mhfu-extract/src/monsters/hitzones.js";
import { parseQuest } from "mhfu-extract/src/quests/parser.js";
import type { Edits } from "../edits.js";
import type { GameData, LoadedOverlay } from "../game/load.js";
import { overlayOf } from "../game/monster-families.js";
import { isLargeSpecies, KING_SHAKALAKA, VESPOID_QUEEN } from "../game/species.js";
import { START_POSITION_OFFSET, START_STAGE_OFFSET } from "../game/spawns.js";
import { questTier } from "../game/tiers.js";
import type { LoaderCall } from "../mods.js";
import { builtInMonsterNames } from "../names.js";
import { findSoundTable } from "./endless.js";
import { findQuestLoadSites, type QuestLoadSites } from "./game-hooks.js";
import { findUnique, jalsTo, type Segment } from "./mips.js";

export const ADDED_MAGIC = 0x32444150;
/** emIDs the blob knows (`SPECIES` in `blob/pact.c`). */
export const SPECIES = 96;
/** Map IDs the table covers. */
export const ADDED_MAPS = 64;
export const ADDED_ENTRY = 64;
export const RECORD = 60;
/** A map's entry in map_dir: { u16 model room, u16 sound room, u16 entries, u8 count, u8 stages }. */
const MAP_DIR = 8;
/** Sizes go in the table in KB, rounded up (0xFFFF where unknown); rooms rounded down, so nothing fits that didn't. */
const KB = 1024;
const sizeKb = (bytes: number) =>
  bytes === UNKNOWN ? 0xffff : Math.min(0xfffe, Math.ceil(bytes / KB));
const roomKb = (bytes: number) => Math.min(0xfffe, Math.floor(bytes / KB));
const NO_OVERLAY = 0xff;
const UNKNOWN = 0xffffffff;
/** A record's start is drawn from the quest's own list (`+0xB` 1): no start of its own. */
const RECORD_MODE = 0xb;
/**
 * A record's `+6` (s8), the unit's `+0x492`: for these two, how many of their
 * small monsters must be killed before they come out (Vespoids, EU game_task
 * 0x09B0F2DC and 0x09B11AFC; Shakalakas, 0x09B52014 and 0x09B528BC). 0, as
 * in quests 3002 and 3001, has them out from the start. No map that takes an
 * Added monster has only waiting Kings on the discs; randomfu could make one.
 */
const RECORD_KILLS = 6;
const WAITS_FOR_KILLS = new Set([VESPOID_QUEEN, KING_SHAKALAKA]);
/** The stat set of large monsters (`emChunk +0x14F`); Fatalis and the siege monsters have others. */
const LARGE_SET = 1;
/** The siege monsters, whose quests are their own: Lao-Shan Lung, Ashen, Shen Gaoren, Yama Tsukami. */
const SIEGE = new Set([7, 50, 55, 58]);
/** The sound files' table entries (`findSoundTable`, endless.ts): 6 bytes, the second file at +2. */
const SOUND_BYTES = 6;
const SOUND_FILE = 2;

/** The rank bit of a header's rank byte, as `rank_band` in `blob/pact-quest.c` has it. */
export function rankBit(rank: number): number {
  return rank === 2 ? 2 : rank === 5 ? 4 : 1;
}

export interface AddedMonster {
  em: number;
  ranks: number;
  record: Buffer;
}

export interface AddedMap {
  /** The most model and sound room its quests with both tracks in use take. */
  model: number;
  sound: number;
  monsters: AddedMonster[];
  /** Each stage's room: the most the disc's own quests load while the hunter is in it (`stageRooms`). */
  stages: Map<number, number>;
}

export interface AddedTables {
  sizes: { model: number; sound: number }[];
  maps: Map<number, AddedMap>;
}

/** A quest's large monster records by track: each table's first record is track 0's, its second track 1's. */
export function tracksOf(payload: Buffer, largeMonPtr: number): Buffer[][] {
  const tracks: Buffer[][] = [[], []];
  const ok = (at: number, n: number) => at >= 0x80 && at + n <= payload.length;
  for (let t = 0, at = largeMonPtr; t < 8 && ok(at, 16); t++, at += 16) {
    if (payload.readUInt16LE(at) === 0) break;
    let rec = payload.readUInt32LE(at + 12);
    for (let k = 0; k < 8 && ok(rec, 2) && payload.readUInt16LE(rec) !== 0xffff; k++) {
      if (!ok(rec, RECORD)) break;
      if (k < 2) tracks[k]!.push(payload.subarray(rec, rec + RECORD));
      rec += RECORD;
    }
  }
  return tracks;
}

/** The file's header: its small monsters' spawn sets. */
const H_SMALL_SETS = 0x18;
const SMALL_SETS = 3;
const SMALL_AREAS = 32;
const SMALL_RECORDS = 64;
const LIST_ENTRIES = 4;
const SMALL_END = 0xffff;
const SMALL_NEXT = 0xfffe;

/**
 * The species the game loads in these stages whatever the area's preload list
 * says, into the small monsters' model slots and before the list's own (EU
 * 0x08870F40); `stage_extras` in pact-added.c.
 */
const STAGE_EXTRA_EM = 10;
const STAGE_EXTRAS = new Set([
  0x01, 0x10, 0x29, 0x36, 0x5c, 0x65, 0x6e, 0x94, 0x97, 0xc2, 0xcd, 0xe3,
]);

/** Every species going into `stage` loads for a preload list naming `species`. */
export function speciesLoaded(stage: number, species: number[]): number[] {
  return [...new Set(STAGE_EXTRAS.has(stage) ? [STAGE_EXTRA_EM, ...species] : species)];
}

/**
 * A quest's areas, as the blob reads them (`tracks_room`): each area of each
 * spawn set, its stage and each of its groups' preload list, the species it
 * names (each once). Null where the file can't be read.
 */
export function smallAreas(payload: Buffer): { stage: number; groups: number[][] }[] | null {
  const span = (off: number, bytes: number, align: number) =>
    off >= 0x80 && off + bytes <= payload.length && !(off & align);
  const u32 = (off: number) => payload.readUInt32LE(off);
  const setsAt = u32(H_SMALL_SETS);
  if (!span(setsAt, 4, 3)) return null;
  const areas: { stage: number; groups: number[][] }[] = [];
  for (let s = 0; s < SMALL_SETS; s++) {
    if (!span(setsAt + s * 4, 4, 3)) return null;
    const set = u32(setsAt + s * 4);
    if (!set) break;
    for (let a = 0, e = set; ; a++, e += 16) {
      if (a === SMALL_AREAS || !span(e, 16, 3)) return null;
      const stage = u32(e);
      if (!stage) break;
      const preload = u32(e + 8);
      const records = u32(e + 12);
      const groups: number[][] = [];
      if ((records + 1) >>> 0 >= 2 && (preload + 1) >>> 0 >= 2) {
        let count = 1;
        let k = 0;
        for (let rec = records; k < SMALL_RECORDS; k++, rec += RECORD) {
          if (!span(rec, 2, 1)) return null;
          const em = payload.readUInt16LE(rec);
          if (em === SMALL_END) break;
          if (em === SMALL_NEXT) count++;
        }
        if (k === SMALL_RECORDS) return null;
        for (let g = 0; g < count; g++) {
          if (!span(preload + g * 16, 16, 3)) return null;
          const species = new Set<number>();
          for (let j = 0; j < LIST_ENTRIES; j++) {
            const v = u32(preload + g * 16 + j * 4);
            if (v !== 0xffffffff) species.add(v & 0xffff);
          }
          groups.push([...species]);
        }
      }
      areas.push({ stage, groups });
    }
  }
  return areas;
}

/**
 * Each map's stages' rooms: of the disc's own quests on the map, the most
 * loaded while the hunter is in the stage, both tracks' largest model and
 * sound and the models of the area's largest group of small monsters. A
 * quest with a monster whose sizes aren't known gives none; a small
 * monster whose model isn't known counts nothing, so the room is no more
 * than what's known to fit.
 */
export function stageRooms(
  quests: { payload: Buffer; map: number; largeMonPtr: number }[],
  sizes: { model: number; sound: number }[],
): Map<number, Map<number, number>> {
  const rooms = new Map<number, Map<number, number>>();
  const small = (em: number) => {
    const model = sizes[em]?.model ?? UNKNOWN;
    return model === UNKNOWN ? 0 : model;
  };
  for (const { payload, map: mapId, largeMonPtr } of quests) {
    if (mapId >= ADDED_MAPS) continue;
    const tracks = largeMonPtr === 0 ? [[], []] : tracksOf(payload, largeMonPtr);
    let loads = 0;
    let known = true;
    for (const track of tracks) {
      for (const key of ["model", "sound"] as const) {
        const most = Math.max(0, ...track.map((r) => sizes[r.readUInt16LE(0)]?.[key] ?? UNKNOWN));
        if (most === UNKNOWN) known = false;
        loads += most;
      }
    }
    const areas = smallAreas(payload);
    if (!known || !areas) continue;
    const map = rooms.get(mapId) ?? rooms.set(mapId, new Map()).get(mapId)!;
    for (const { stage, groups } of areas) {
      const most = Math.max(
        0,
        ...groups.map((g) => speciesLoaded(stage, g).reduce((n, em) => n + small(em), 0)),
      );
      map.set(stage, Math.max(map.get(stage) ?? 0, loads + most));
    }
  }
  return rooms;
}

/**
 * A monster's record as the Added monster's: one that waits for kills in its
 * own quest is out from the start. The Queen waits high in the air, over a
 * place other monsters start at on the ground: she starts at their height.
 * `starts` are the disc's own records on the map (randomfu may have put her
 * waiting height in others'). Null where she waits and none starts there.
 * The quest's own monster may start at the same point, as the game's own do
 * (quest 4004 starts two at one point at once).
 */
export function outAtOnce(record: Buffer, starts: readonly Buffer[]): Buffer | null {
  const out = Buffer.from(record);
  const em = record.readUInt16LE(0);
  if (!WAITS_FOR_KILLS.has(em)) return out;
  out[RECORD_KILLS] = 0;
  if (em !== VESPOID_QUEEN) return out;
  const [x, y, z] = [0, 4, 8].map((k) => START_POSITION_OFFSET + k) as [number, number, number];
  const ground = starts.find(
    (o) =>
      o.readUInt16LE(0) !== VESPOID_QUEEN &&
      o[RECORD_MODE] === 0 &&
      o.readUInt16LE(START_STAGE_OFFSET) === record.readUInt16LE(START_STAGE_OFFSET) &&
      o.readFloatLE(x) === record.readFloatLE(x) &&
      o.readFloatLE(z) === record.readFloatLE(z),
  );
  if (ground) ground.copy(out, y, y, y + 4);
  else if (record[RECORD_KILLS] !== 0) return null;
  return out;
}

/** What the blob reads, from the quests as `edits` has them. */
export function addedTables(
  game: Pick<GameData, "quests" | "gameTask" | "dataBin" | "region">,
  edits: Pick<Edits, "questNow">,
  soundTable: number,
): AddedTables | string {
  const ovl = game.gameTask.ovl;
  const chunks = locateMonsterChunks(ovl);
  if (!chunks) return "game_task's monster table wasn't found";
  const setOf = (em: number) =>
    ovl.reader.s8(chunks.offset + em * MONSTER_CHUNK_SIZE + MULTIPLIER_SET_OFFSET);
  const files = new Map([...loadFileList(game.region)].map(([index, name]) => [name, index]));
  const sizeOf = (index: number | undefined) =>
    index !== undefined && index < game.dataBin.fileCount ? game.dataBin.lengthOf(index) : -1;
  const soundAt = soundTable - ovl.loadBase;
  const sizes = Array.from({ length: SPECIES }, (_, em) => {
    const model = sizeOf(files.get(`emmodel/em${String(em).padStart(2, "0")}.pac`));
    const sound =
      soundAt >= 0 && soundAt + (em + 1) * SOUND_BYTES <= ovl.reader.buf.length
        ? sizeOf(ovl.reader.buf.readUInt16LE(soundAt + em * SOUND_BYTES + SOUND_FILE))
        : -1;
    return { model: model < 0 ? UNKNOWN : model, sound: sound < 0 ? UNKNOWN : sound };
  });
  const largest = (records: Buffer[], key: "model" | "sound") =>
    Math.max(0, ...records.map((r) => sizes[r.readUInt16LE(0)]?.[key] ?? UNKNOWN));
  const usable = (em: number) =>
    em > 0 &&
    em < SPECIES &&
    !SIEGE.has(em) &&
    isLargeSpecies(em, setOf(em)) &&
    setOf(em) === LARGE_SET &&
    sizes[em]!.model !== UNKNOWN &&
    sizes[em]!.sound !== UNKNOWN;

  // The disc's own quests, as they come: what the game itself loads.
  const rooms = stageRooms(
    game.quests.map((q) => ({
      payload: q.file.payload,
      map: q.parsed.header.map,
      largeMonPtr: q.parsed.header.largeMonPtr,
    })),
    sizes,
  );
  const maps = new Map<number, AddedMap>();
  /** The disc's own large monster records on each map, for `outAtOnce`. */
  const starts = new Map<number, Buffer[]>();
  for (const { file, parsed } of game.quests) {
    const { map, largeMonPtr } = parsed.header;
    if (largeMonPtr === 0) continue;
    const onMap = starts.get(map) ?? starts.set(map, []).get(map)!;
    onMap.push(...tracksOf(file.payload, largeMonPtr).flat());
  }
  const mapOf = (map: number) =>
    maps.get(map) ??
    maps
      .set(map, { model: 0, sound: 0, monsters: [], stages: rooms.get(map) ?? new Map() })
      .get(map)!;
  for (const quest of game.quests) {
    if (!questTier(quest.parsed)) continue;
    const payload = edits.questNow(quest);
    const { header } = parseQuest(payload);
    if (header.map >= ADDED_MAPS || header.largeMonPtr === 0) continue;
    const [first, second] = tracksOf(payload, header.largeMonPtr);
    const entry = mapOf(header.map);
    if (second!.length > 0) {
      const all = [...first!, ...second!];
      if (all.every((r) => usable(r.readUInt16LE(0)))) {
        entry.model = Math.max(entry.model, largest(first!, "model") + largest(second!, "model"));
        entry.sound = Math.max(entry.sound, largest(first!, "sound") + largest(second!, "sound"));
      }
    }
    for (const record of [...first!, ...second!]) {
      const em = record.readUInt16LE(0);
      if (!usable(em) || record[RECORD_MODE] !== 0) continue;
      const out = outAtOnce(record, starts.get(header.map) ?? []);
      if (!out) continue;
      const known = entry.monsters.find((m) => m.em === em);
      if (known) known.ranks |= rankBit(header.rank);
      else entry.monsters.push({ em, ranks: rankBit(header.rank), record: out });
    }
  }
  for (const entry of maps.values()) entry.monsters.sort((a, b) => a.em - b.em);
  return { sizes, maps };
}

/** `rf_pact_added`: the tables as the blob reads them. */
export function encodeAdded(tables: AddedTables): Buffer {
  const HEAD = 24;
  const sizesAt = HEAD;
  const overlayAt = sizesAt + SPECIES * 4;
  const namesAt = overlayAt + SPECIES;
  const dirAt = Math.ceil((namesAt + SPECIES * 2) / 4) * 4;
  let entriesAt = dirAt + ADDED_MAPS * MAP_DIR;
  const entries = [...tables.maps.entries()]
    .filter(([, m]) => m.model > 0 && m.monsters.length > 0)
    .sort(([a], [b]) => a - b);
  const named = new Set(entries.flatMap(([, m]) => m.monsters.map((x) => x.em)));
  const bytes = entries.reduce(
    (n, [, m]) => n + m.monsters.length * ADDED_ENTRY + m.stages.size * 4,
    0,
  );
  let textAt = entriesAt + bytes;
  const text = [...named].map((em) => Buffer.from(`${builtInMonsterNames(em)}\0`, "latin1"));
  const out = Buffer.alloc(textAt + text.reduce((n, t) => n + t.length, 0));
  out.writeUInt32LE(ADDED_MAGIC, 0);
  out.writeUInt32LE(ADDED_MAPS, 4);
  out.writeUInt32LE(sizesAt, 8);
  out.writeUInt32LE(overlayAt, 12);
  out.writeUInt32LE(namesAt, 16);
  out.writeUInt32LE(dirAt, 20);
  tables.sizes.forEach((s, em) => {
    out.writeUInt16LE(sizeKb(s.model), sizesAt + em * 4);
    out.writeUInt16LE(sizeKb(s.sound), sizesAt + em * 4 + 2);
  });
  for (let em = 0; em < SPECIES; em++) out[overlayAt + em] = overlayOf(em) ?? NO_OVERLAY;
  [...named].forEach((em, k) => {
    if (textAt > 0xffff) throw new Error("rf_pact_added: names past 64 KB");
    out.writeUInt16LE(textAt, namesAt + em * 2);
    text[k]!.copy(out, textAt);
    textAt += text[k]!.length;
  });
  for (const [map, m] of entries) {
    if (m.monsters.length > 0xff || m.stages.size > 0xff)
      throw new Error(`rf_pact_added: map ${map} too large`);
    const dir = dirAt + map * MAP_DIR;
    out.writeUInt16LE(roomKb(m.model), dir);
    out.writeUInt16LE(roomKb(m.sound), dir + 2);
    out.writeUInt16LE(entriesAt, dir + 4);
    out[dir + 6] = m.monsters.length;
    out[dir + 7] = m.stages.size;
    for (const x of m.monsters) {
      out[entriesAt] = x.em;
      out[entriesAt + 1] = x.ranks;
      x.record.copy(out, entriesAt + 4);
      entriesAt += ADDED_ENTRY;
    }
    for (const [stage, room] of [...m.stages].sort(([a], [b]) => a - b)) {
      if (stage > 0xffff) throw new Error(`rf_pact_added: stage ${stage} past 16 bits`);
      out.writeUInt16LE(stage, entriesAt);
      out.writeUInt16LE(roomKb(room), entriesAt + 2);
      entriesAt += 4;
    }
  }
  return out;
}

/**
 * The per-frame track call (EU 0x0886A648): for each of the two tracks, with
 * its unit slot empty, its current wave not loaded yet ("load requested", +0x25
 * + current, 0) and waves left, it loads the wave's species and marks it.
 */
const TRACKS_SIGNATURE = [
  0x27bdffe0, 0xafbf001c, 0xafb40018, 0xafb30014, 0xafb20010, 0xafb1000c, 0xafb00008, 0x00808021,
  0x00009821, 0x00008821, 0x3c0309c1, 0x06600004, 0x8c6421b0, 0x2a630014, 0x54600003, 0x00911821,
  0x10000002, 0x00001821, 0x8c631220, 0x5460001d, 0x26730001, 0x82050786, 0x18a00019, 0x00000000,
  0x82030787, 0x0065082a, 0x10200015, 0x00000000,
].map((w) => maskTracks(w));

/** Addresses and branch offsets masked; the quest object's offsets (lb's) kept. */
function maskTracks(word: number): number {
  const op = word >>> 26;
  if (op === 0x02 || op === 0x03) return (word & 0xfc000000) >>> 0;
  if (op === 0x0f || op === 0x23 || op === 0x2b) return (word & 0xffff0000) >>> 0;
  if (op === 0x01 || (op >= 0x04 && op <= 0x07) || (op >= 0x14 && op <= 0x17)) {
    return (word & 0xffff0000) >>> 0;
  }
  return word >>> 0;
}

/** The EBOOT's one call of the per-frame track function, for hook 8; or why it can't be had. */
export function findTrackCall(eboot: Buffer, segment: Segment): LoaderCall | string {
  const [target] = findUnique(eboot, segment, [TRACKS_SIGNATURE], maskTracks);
  if (target == null) return "this EBOOT's monster track code doesn't match";
  const calls = jalsTo(eboot, segment, target);
  if (calls.length !== 1) return `this EBOOT calls its monster track code ${calls.length} times`;
  return { call: calls[0]!, target };
}

/**
 * The quest start's spawn of the first wave (EU 0x08871BC4, called once from
 * `game_task`, EU 0x09A5FDE4): `spawn(quest)` takes the first wave's record
 * list (the table at the quest object's `+0x71C`, its `+0xC`) and spawns
 * every record on it, up to the one whose species is negative. That's how
 * both tracks' first monsters come out; the per-frame call only spawns the
 * waves after them.
 */
export const START_SPAWN_SIGNATURE = [
  0x27bdffe0, 0xafbf001c, 0xafb50018, 0xafb40014, 0xafb30010, 0xafb2000c, 0xafb10008, 0x0080a821,
  0x24050001, 0x0e21a5dd, 0xafb00004, 0x0040a021, 0x00008021, 0x00008821, 0x00009021, 0x12800066,
  0x00009821, 0x86820000, 0x04400063, 0x00000000, 0x3c0209c1, 0x8c4421b0, 0x0e6aca56, 0x02802821,
].map((w) => maskTracks(w));

/** `game_task`'s one call of the quest start's spawn, for hook 8; or why it can't be had. */
export function findStartSpawnCall(
  eboot: Buffer,
  segment: Segment,
  gameTask: LoadedOverlay,
): LoaderCall | string {
  const [target] = findUnique(eboot, segment, [START_SPAWN_SIGNATURE], maskTracks);
  if (target == null) return "this EBOOT's quest start spawn doesn't match";
  const { reader, loadBase } = gameTask.ovl;
  const code = reader.buf;
  const calls = jalsTo(code, { offset: 0, vaddr: loadBase, size: code.length }, target);
  if (calls.length !== 1) return `this game calls its quest start spawn ${calls.length} times`;
  return { call: calls[0]!, target, overlay: gameTask };
}

/** Everything the Added monster takes on this disc: its data, the quest loader's sites and the two calls it holds the monster at; or why not. */
export function prepareAdded(
  game: GameData,
  edits: Pick<Edits, "questNow">,
  segment: Segment,
): { data: Record<string, Buffer>; questLoad: QuestLoadSites; calls: LoaderCall[] } | string {
  const eboot = game.eboot;
  if (!eboot) return "the disc has no EBOOT";
  const questLoad = findQuestLoadSites(
    eboot,
    segment,
    game.lobbyTask.ovl.reader.buf,
    game.lobbyTask.ovl.loadBase,
    game.gameTask.ovl.reader.buf,
    game.gameTask.ovl.loadBase,
  );
  if (typeof questLoad === "string") return questLoad;
  const call = findTrackCall(eboot, segment);
  if (typeof call === "string") return call;
  const start = findStartSpawnCall(eboot, segment, game.gameTask);
  if (typeof start === "string") return start;
  const sound = findSoundTable(eboot, segment);
  if (typeof sound === "string") return sound;
  const tables = addedTables(game, edits, sound);
  if (typeof tables === "string") return tables;
  const fn = (target: number) => {
    const out = Buffer.alloc(4);
    out.writeUInt32LE(target);
    return out;
  };
  return {
    data: {
      rf_pact_added: encodeAdded(tables),
      rf_pact_tracks_fn: fn(call.target),
      rf_pact_start_fn: fn(start.target),
    },
    questLoad,
    calls: [call, start],
  };
}
