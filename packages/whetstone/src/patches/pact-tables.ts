/**
 * The tables the Hunter's Pact's blob code reads (`blob/pact.c`), as
 * `pact.ts` builds them per disc: the pool, the drops, the capturable monsters and the maps' areas.
 */
import { MAP_AREAS } from "mhfu-extract/src/quests/gathering.js";
import {
  CAPTURABLE_BITS,
  ITEM_BYTES,
  MOST_LIMIT,
  OWN,
  PIECE_BYTES,
  PIECE_MATERIALS,
  POOL_BANDS,
  POOL_KINDS,
  type PactPool,
  type PactPoolEntry,
  RANK_PIECES,
  SPAN_BYTES,
  TIED_ITEMS,
  type TiedItem,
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
  let packed = [...names];
  const dictionary: string[] = [];
  while (dictionary.length < DICTIONARY_STRINGS) {
    const uses = new Map<string, number>();
    for (const run of packed.flatMap((name) => name.match(/[\x20-\x7e]{2,}/g) ?? [])) {
      for (let from = 0; from < run.length - 1; from++) {
        const longest = Math.min(run.length, from + DICTIONARY_LENGTH);
        for (let to = from + 2; to <= longest; to++) {
          const part = run.slice(from, to);
          uses.set(part, (uses.get(part) ?? 0) + 1);
        }
      }
    }
    let best = "";
    let most = 0;
    for (const [part, n] of uses) {
      const saves = (part.length - 1) * n - (part.length + 1);
      if (saves > most) [best, most] = [part, saves];
    }
    if (!best) break;
    const byte = String.fromCharCode(0x80 + dictionary.length);
    packed = packed.map((name) => name.replaceAll(best, byte));
    dictionary.push(best);
  }
  return { packed, dictionary };
}

/** The pool as `blob/pact.c` reads it (`rf_pact_pool`). */
export function encodePactPool(pool: PactPool): Buffer {
  for (const kinds of pool) {
    const count = kinds[POOL_KINDS - 1]!.length;
    if (count > RANK_PIECES) {
      throw new RangeError(`Hunter's Pact has ${count} pieces for a rank, past its ${RANK_PIECES}`);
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
    if (index > 0xfff || e.amount > 15) {
      throw new RangeError(`Hunter's Pact can't pack ${e.amount} of ${e.name}, its item ${index}`);
    }
    head.writeUInt16LE((index << 4) | e.amount, entriesAt + k * 2);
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
    head.writeUInt8(e.type, at + 2);
  });
  return Buffer.concat([head, names, text(dictionary)]);
}

/**
 * What the pool's pieces are made from, as `blob/pact.c` reads it
 * (`rf_pact_materials`): each rank's first piece, u16 each, then
 * `PIECE_MATERIALS` u16 item IDs a piece, 0 for none.
 */
export function encodePieceMaterials(pool: PactPool): Buffer {
  const ranks = pool.map((kinds) => kinds[POOL_KINDS - 1]!);
  const out = Buffer.alloc((ranks.length + ranks.flat().length * PIECE_MATERIALS) * 2);
  let piece = 0;
  ranks.forEach((pieces, b) => {
    out.writeUInt16LE(piece, b * 2);
    for (const { materials = [] } of pieces) {
      const at = (ranks.length + piece++ * PIECE_MATERIALS) * 2;
      materials.slice(0, PIECE_MATERIALS).forEach((id, k) => out.writeUInt16LE(id, at + k * 2));
    }
  });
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
