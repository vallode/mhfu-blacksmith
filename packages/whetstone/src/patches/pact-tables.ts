/**
 * The tables the Hunter's Pact's blob code reads (`blob/pact.c`), as
 * `pact.ts` builds them per disc: the pool, the drops, the capturable monsters and the maps' areas.
 */
import { MAP_AREAS } from "mhfu-extract/src/quests/gathering.js";
import {
  BOSS_PIECE,
  CAPTURABLE_BITS,
  ITEM_BYTES,
  LAST,
  MOST_LIMIT,
  OWN,
  PIECE_BYTES,
  POOL_BANDS,
  POOL_KINDS,
  type PactPool,
  type PactPoolEntry,
  RANK_PIECES,
  SPAN_BYTES,
  TIED_ITEMS,
  type TiedItem,
  comparePieces,
  ownParts,
} from "./pact-pool.js";

/**
 * What each large monster drops at each rank (carves, captures, breaks), as
 * `blob/pact.c` reads them (`rf_pact_drops`): a span (first, count) per rank
 * and species, then the item IDs, u16 each, a monster's own parts (`ownParts`)
 * marked `OWN`. A quest's pact rewards lean to
 * its large monsters' drops at its rank.
 */
export function encodeDrops(drops: readonly TiedItem[]): Buffer {
  const parts = ownParts(drops);
  const lists = POOL_BANDS.map(() =>
    Array.from({ length: CAPTURABLE_BITS }, () => new Set<number>()),
  );
  for (const { band, emId, itemId } of drops) {
    const b = POOL_BANDS.indexOf(band);
    if (b < 0 || emId === undefined || emId <= 0 || emId >= CAPTURABLE_BITS) continue;
    if (itemId > 0 && itemId < TIED_ITEMS) lists[b]![emId]!.add(itemId);
  }
  const head = POOL_BANDS.length * CAPTURABLE_BITS * SPAN_BYTES;
  const items = lists.flatMap((species, b) =>
    species.map((set) =>
      [...set]
        .sort((x, y) => x - y)
        .map((id) => (parts.get(POOL_BANDS[b]!)?.has(id) ? id | OWN : id)),
    ),
  );
  const out = Buffer.alloc(head + items.flat().length * 2);
  let index = 0;
  items.forEach((list, k) => {
    out.writeUInt16LE(index, k * SPAN_BYTES);
    out.writeUInt16LE(list.length, k * SPAN_BYTES + 2);
    for (const id of list) out.writeUInt16LE(id, head + index++ * 2);
  });
  return out;
}

/**
 * The large monsters that can be captured, as `blob/pact.c` reads them
 * (`rf_pact_capturable`): bit n for emID n, then the same bits for a pitfall
 * trap working, then a shock trap. Capture or nothing is offered only where
 * every large monster of the quest is one.
 */
export function encodeCapturable(monsters: Iterable<number>): Buffer {
  const bytes = CAPTURABLE_BITS / 8;
  const out = Buffer.alloc(bytes * 3);
  for (const em of monsters) {
    if (em <= 0 || em >= CAPTURABLE_BITS) continue;
    out[em >> 3]! |= 1 << (em & 7);
    if (!SHOCK_ONLY.has(em)) out[bytes + (em >> 3)]! |= 1 << (em & 7);
    if (!PITFALL_ONLY.has(em)) out[bytes * 2 + (em >> 3)]! |= 1 << (em & 7);
  }
  return out;
}

/**
 * Large monsters only one of the two traps works on (`item_effects` in
 * `data/monsters`): a Capture or nothing quest's supply box gets the one
 * that works.
 */
const SHOCK_ONLY = new Set([8, 14, 26, 27, 28, 31, 43, 44, 48, 67, 68, 77, 86, 87]);
const PITFALL_ONLY = new Set([20, 39, 54, 60, 64, 65]);

/** Strings in the names' dictionary, at most: the bytes from 0x80. */
const DICTIONARY_STRINGS = 128;
/** The longest of them. */
const DICTIONARY_LENGTH = 10;

/**
 * `names` (ASCII) with what they share ("Rathalos ", "Helm") replaced by a
 * byte from 0x80 up, for a string of `dictionary`: each time the one that
 * saves the most. It takes a third off the names.
 */
export function packNames(names: readonly string[]): { packed: string[]; dictionary: string[] } {
  const packed = [...names];
  const dictionary: string[] = [];
  // How often each part comes in the names, kept as they change: only the
  // names holding the string just taken are counted again.
  const uses = new Map<string, number>();
  for (const name of packed) countParts(name, uses, 1);
  while (dictionary.length < DICTIONARY_STRINGS) {
    let most = 0;
    let tied: string[] = [];
    for (const [part, n] of uses) {
      const saves = (part.length - 1) * n - (part.length + 1);
      if (saves > most) [most, tied] = [saves, [part]];
      else if (saves === most && most > 0) tied.push(part);
    }
    if (!most) break;
    // Of those saving as much, the one met first in the names.
    const best = tied.length === 1 ? tied[0]! : firstPart(packed, new Set(tied));
    const byte = String.fromCharCode(0x80 + dictionary.length);
    for (let k = 0; k < packed.length; k++) {
      const name = packed[k]!;
      if (!name.includes(best)) continue;
      countParts(name, uses, -1);
      packed[k] = name.replaceAll(best, byte);
      countParts(packed[k]!, uses, 1);
    }
    dictionary.push(best);
  }
  return { packed, dictionary };
}

/** A character a dictionary string can hold: printable ASCII, not a dictionary byte. */
const printable = (c: number) => c >= 0x20 && c <= 0x7e;

/** Adds `delta` to `uses` for each part of `name`: 2 to `DICTIONARY_LENGTH` printable characters. */
function countParts(name: string, uses: Map<string, number>, delta: number): void {
  for (let start = 0; start < name.length;) {
    let end = start;
    while (end < name.length && printable(name.charCodeAt(end))) end++;
    for (let from = start; from < end - 1; from++) {
      const longest = Math.min(end, from + DICTIONARY_LENGTH);
      for (let to = from + 2; to <= longest; to++) {
        const part = name.slice(from, to);
        const n = (uses.get(part) ?? 0) + delta;
        if (n) uses.set(part, n);
        else uses.delete(part);
      }
    }
    start = end + 1;
  }
}

/** The first of `wanted` in `names`, in the order `countParts` goes through them. */
function firstPart(names: readonly string[], wanted: ReadonlySet<string>): string {
  for (const name of names) {
    for (let start = 0; start < name.length;) {
      let end = start;
      while (end < name.length && printable(name.charCodeAt(end))) end++;
      for (let from = start; from < end - 1; from++) {
        const longest = Math.min(end, from + DICTIONARY_LENGTH);
        for (let to = from + 2; to <= longest; to++) {
          const part = name.slice(from, to);
          if (wanted.has(part)) return part;
        }
      }
      start = end + 1;
    }
  }
  throw new Error("a part counted in no name");
}

/** The pool as `blob/pact.c` reads it (`rf_pact_pool`). */
export function encodePactPool(pool: PactPool): Buffer {
  for (const kinds of pool) {
    const count = kinds[POOL_KINDS - 1]!.length;
    if (count > RANK_PIECES) {
      throw new RangeError(`Hunter's Pact has ${count} pieces for a rank, past its ${RANK_PIECES}`);
    }
    if (kinds[POOL_KINDS - 1]!.some((e, k, all) => k > 0 && comparePieces(all[k - 1]!, e) >= 0)) {
      throw new RangeError("Hunter's Pact's pieces aren't in order, by type and ID");
    }
  }
  const lists = pool.flat(1);
  const isPieces = (k: number) => k % POOL_KINDS === POOL_KINDS - 1;
  const entries = lists.filter((_, k) => !isPieces(k)).flat();
  const pieces = lists.filter((_, k) => isPieces(k)).flat();
  // An item comes in several grades and ranks: its name and limit go in once.
  const items = new Map<string, { index: number; entry: PactPoolEntry }>();
  const itemKey = (e: PactPoolEntry) => `${e.id}:${e.most ?? 0}:${e.name}`;
  for (const entry of entries) {
    if (!items.has(itemKey(entry))) items.set(itemKey(entry), { index: items.size, entry });
  }
  const headAt = lists.length * SPAN_BYTES;
  const entriesAt = headAt + 8;
  const itemsAt = entriesAt + entries.length * 2;
  const piecesAt = itemsAt + items.size * ITEM_BYTES;
  const namesAt = piecesAt + pieces.length * PIECE_BYTES;
  const { packed, dictionary } = packNames([
    ...[...items.values()].map(({ entry }) => entry.name),
    ...pieces.map((e) => e.name),
  ]);
  const text = (parts: readonly string[]) =>
    Buffer.from(parts.map((part) => `${part}\0`).join(""), "latin1");
  const names = text(packed);
  const dictionaryAt = namesAt + names.length;
  if (dictionaryAt > 0xffff) {
    throw new RangeError(
      `Hunter's Pact pool is ${dictionaryAt} bytes, past its 64 KB of u16 offsets`,
    );
  }
  const head = Buffer.alloc(namesAt);
  let entry = 0;
  let piece = entries.length;
  lists.forEach((list, k) => {
    head.writeUInt16LE(isPieces(k) ? piece : entry, k * SPAN_BYTES);
    head.writeUInt16LE(list.length, k * SPAN_BYTES + 2);
    if (isPieces(k)) piece += list.length;
    else entry += list.length;
  });
  [entries.length, items.size, namesAt, dictionaryAt].forEach((n, k) =>
    head.writeUInt16LE(n, headAt + k * 2),
  );
  entries.forEach((e, k) => {
    const { index } = items.get(itemKey(e))!;
    const few = e.few ?? 0;
    // Of what seldom drops, the top bit, and its `few` over its amount: both 3 at most.
    if (index > 0x7ff || e.amount > (few ? 3 : 15) || few > 3) {
      throw new RangeError(`Hunter's Pact can't pack ${e.amount} of ${e.name}, its item ${index}`);
    }
    head.writeUInt16LE(
      (few ? 0x8000 : 0) | (index << 4) | (few << 2) | e.amount,
      entriesAt + k * 2,
    );
  });
  for (const { index, entry: e } of items.values()) {
    if (e.id >= TIED_ITEMS) throw new RangeError(`Hunter's Pact can't pack item ${e.id}`);
    const most = e.most && e.most <= MOST_LIMIT ? e.most : 0;
    head.writeUInt16LE((most << 11) | e.id, itemsAt + index * ITEM_BYTES);
  }
  pieces.forEach((e, k) => {
    const rarity = e.rarity ?? 0;
    if (e.id > 0xfff || rarity > 15) {
      throw new RangeError(`Hunter's Pact can't pack ${e.name}, piece ${e.id} of rarity ${rarity}`);
    }
    const at = piecesAt + k * PIECE_BYTES;
    head.writeUInt16LE((rarity << 12) | e.id, at);
    head.writeUInt8(e.type | (e.boss ? BOSS_PIECE : 0), at + 2);
  });
  return Buffer.concat([head, names, text(dictionary)]);
}

/**
 * What ties the pool's pieces to quests (`PactPoolEntry.materials`), as
 * `blob/pact.c` reads it (`rf_pact_materials`), all u16: each rank's first
 * piece, where each piece's list starts (counted in u16 from the table's
 * start), then the lists of item IDs, the last of each marked `LAST` (a lone 0
 * for none). Pieces with the same share one: an upgrade, a Blademaster's and a Gunner's.
 */
export function encodePieceMaterials(pool: PactPool): Buffer {
  const ranks = pool.map((kinds) => kinds[POOL_KINDS - 1]!);
  const pieces = ranks.flat();
  const listsAt = ranks.length + pieces.length;
  const firsts = ranks.map((_, b) => ranks.slice(0, b).flat().length);
  const lists: number[] = [];
  const starts = new Map<string, number>();
  const startOf = pieces.map(({ materials = [] }) => {
    const list = materials.length ? materials : [0];
    const known = starts.get(list.join());
    if (known !== undefined) return known;
    const start = listsAt + lists.length;
    starts.set(list.join(), start);
    lists.push(...list.slice(0, -1), list.at(-1)! | LAST);
    return start;
  });
  if (listsAt + lists.length > 0xffff) {
    throw new RangeError("Hunter's Pact's materials are past their u16 offsets");
  }
  const words = [...firsts, ...startOf, ...lists];
  const out = Buffer.alloc(words.length * 2);
  words.forEach((word, k) => out.writeUInt16LE(word, k * 2));
  return out;
}

/** How many areas each map has, as `blob/pact.c` reads it (`rf_pact_areas`): a byte a map. */
export function encodeMapAreas(): Buffer {
  const out = Buffer.alloc(32);
  for (const [map, areas] of Object.entries(MAP_AREAS)) out[Number(map)] = areas;
  return out;
}

/** `rf_pact_tokens`: bit n for item n, a token (`trainingTokens`). */
export function encodeTokens(tokens: Iterable<number>): Buffer {
  const out = Buffer.alloc(TIED_ITEMS / 8);
  for (const id of tokens) if (id > 0 && id < TIED_ITEMS) out[id >> 3]! |= 1 << (id & 7);
  return out;
}
