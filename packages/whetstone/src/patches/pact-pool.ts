/**
 * The Hunter's Pact's reward pool (`pact.ts`): what each penalty's grade is
 * worth and pays, the items and equipment each rank offers, and the pieces
 * made from a quest's own materials. `pactPool` makes it; `pact-tables.ts`
 * writes it for the blob.
 */
import { displayRarity, rankFromRarity } from "mhfu-extract/src/emit/common.js";
import { HUNTER_TYPE_BITS } from "mhfu-extract/src/emit/armor.js";
import { type ArmorSlot } from "mhfu-extract/src/tables/armor.js";
import { ITEM_ENTRY_SIZE } from "mhfu-extract/src/tables/offsets.js";
import { isNeverDrawn } from "../game/quest-fields.js";
import { type Band, type Tier } from "../game/tiers.js";
import { itemName } from "../names.js";
import { ACCOUNT_ITEM_BIT, FLAGS_FIELD, STACK_FIELD, type ItemTable } from "../game/item-table.js";

/** Somewhere in the pool: items by grade (1 to 3), or equipment. */
export const POOL_KINDS = 4;
export const POOL_BANDS: readonly Band[] = ["low", "high", "g"];
export const SPAN_BYTES = 4;
export const ITEM_BYTES = 2;
export const PIECE_BYTES = 3;
/** An item's limit past this is none: no pact gives as many. */
export const MOST_LIMIT = 31;
/** An item reward's entry type; equipment has the equipment box's. */
const ITEM_TYPE = 0xff;
/** Marks a piece's material as a gathering quest's (`blob/pact.c`). */
export const GATHERED = 0x8000;
/** Marks the last of a piece's materials in `rf_pact_materials` (`blob/pact.c`). */
export const LAST = 0x4000;
/**
 * A material is distinctive when at most this share of its rank's quests
 * give it: Rathalos Plate, not the ores and bones half the board pays.
 */
const DISTINCTIVE_SHARE = 0.1;
/** Equipment pieces per rank, at most: `blob/pact.c`'s `had` bits. The discs have some 1,150. */
export const RANK_PIECES = 2048;
/**
 * At most this share of what every recipe needs of an item, in one reward
 * (jackpots too, `blob/pact.c`): a niche material never comes in a pile
 * that covers every craft it's for.
 */
export const DEMAND_SHARE = 3;
/** Each rank's equipment rarities, as shown (`displayRarity`). */
export const BAND_RARITIES: Record<Band, readonly [number, number]> = {
  low: [1, 5],
  high: [6, 8],
  g: [9, 10],
};
/**
 * What an item reward is worth, in item-table price (the general store's
 * buy price; for materials the same scale, Rathalos Plate 48500), by rank
 * and grade. Grade 1 pays for the lightest penalties, grade 3 the hardest.
 */
export const GRADE_VALUES: Record<Band, readonly [number, number, number]> = {
  low: [3000, 10000, 35000],
  high: [12000, 40000, 120000],
  g: [40000, 120000, 360000],
};
/**
 * How many of an item each grade gives, least and most: a handful of
 * something common for a light penalty, one or two rare things for a hard one.
 * What seldom drops comes in fewer for a middling one (`scarceCaps`).
 */
export const GRADE_AMOUNTS: readonly (readonly [number, number])[] = [
  [3, 10],
  [2, 5],
  [1, 3],
];
/**
 * How many of something gathered a hard penalty on a gathering quest gives,
 * where `GRADE_AMOUNTS` of it aren't worth enough: High and G Rank's points
 * give nothing as rare as a monster's plate. Always more than grade 3's own
 * amounts, which is how `blob/pact.c` tells them (`MOST_RARE`).
 */
export const PILE_AMOUNTS = [4, 10] as const;
/** The least of grade 3's value such a pile is worth. */
const PILE_WORTH = 1 / 3;
/**
 * How many percent of drop chance allow one of an item in a middling
 * penalty's reward (`scarceCaps`): a price says nothing of how seldom a thing
 * drops. A Bullfango Head costs 1300z and is a 10% drop at best, so 2.
 */
const CHANCE_EACH = 5;
/** The best chance, in percent, of what seldom drops: anything likelier has no such limit. */
const SCARCE_CHANCE = 15;
/** Marks a piece that takes a boss's parts (`PactPoolEntry.boss`) in its type (`blob/pact.c`). */
export const BOSS_PIECE = 0x80;
/** A monster's own parts: those at most this many species drop at a rank. */
const OWN_SPECIES = 2;
/** Marks them in `rf_pact_drops` (`blob/pact.c`). */
export const OWN = 0x8000;
/** How far a reward's worth may stray from its grade's value, either way. */
const VALUE_SPREAD = [0.6, 1.6] as const;
/** Longest name, in bytes (names are ASCII). */
const NAME_BYTES = 28;

/** The equipment box's type for an armor slot. */
export const ARMOR_BOX_TYPE: Record<ArmorSlot, number> = {
  leg: 0,
  head: 1,
  chest: 2,
  arm: 3,
  waist: 4,
};
export const MELEE_BOX_TYPE = 5;
export const RANGED_BOX_TYPE = 6;

export interface PoolEquipment {
  /** The equipment box's type (`ARMOR_BOX_TYPE`, `MELEE_BOX_TYPE`, `RANGED_BOX_TYPE`). */
  type: number;
  id: number;
  name: string;
  /** Raw rarity (shown as rarity + 1). */
  rarity: number;
  /** `HunterType` bits, for armor: pieces both sexes can wear go in the pool. */
  bits?: number;
  /** Every item its crafting and upgrade recipes take. */
  materials?: Iterable<number>;
}

/** A quest as the pact reads it: its tier, and the items it's tied to (`blob/pact.c`, `tie_quest`). */
export interface PactQuest extends Tier {
  items: ReadonlySet<number>;
  /** A gathering quest's: what its gathering points give (`tie_gathered`), in place of `items` for its equipment. */
  gathered?: ReadonlySet<number>;
  /** A hunt's: its monsters' own parts (`ownParts`), which its equipment is made from first. */
  own?: ReadonlySet<number>;
  /** A slaying of small monsters: it pays its rank's top rarity next to never (`TOP_ODDS`, `blob/pact.c`). */
  slaying?: boolean;
}

/** An item's price (`ItemTable.priceField`) and carry limit, from the item table. */
export interface ItemValue {
  price: number;
  carry: number;
  /** An Account Item (`ACCOUNT_ITEM_BIT`): the Guild's turn-in, never a pact's reward (`pactPool`). */
  account?: boolean;
  /** The most one reward gives (`demandCaps`); none when no recipe needs it. */
  most?: number;
}

/**
 * The most of each item one reward gives: a third of what every crafting
 * and upgrade recipe needs of it in all, rounded up. Items no recipe needs
 * (they only sell) have none.
 */
export function demandCaps(
  slots: Iterable<{ itemId: number; quantity: number }>,
): Map<number, number> {
  const total = new Map<number, number>();
  for (const { itemId, quantity } of slots) {
    total.set(itemId, (total.get(itemId) ?? 0) + quantity);
  }
  return new Map([...total].map(([id, n]) => [id, Math.max(1, Math.ceil(n / DEMAND_SHARE))]));
}

/** One way to get an item at a rank, and its chance in percent. */
export interface ItemChance {
  band: Band;
  itemId: number;
  chance: number;
}

/**
 * The most of each seldom dropped (`SCARCE_CHANCE`) monster part a middling penalty gives, by rank:
 * one for every `CHANCE_EACH` percent of its best chance, from `drops` or the
 * quests' `rewards`, at that rank or a lower one (High Rank can still hunt
 * Low Rank's). None for what no monster drops, or what gathering points give
 * (`gathered`) at one of those ranks: there's another way to those.
 */
export function scarceCaps(
  drops: readonly ItemChance[],
  rewards: readonly ItemChance[],
  gathered: ReadonlyMap<Band, ReadonlySet<number>>,
): Map<Band, Map<number, number>> {
  const parts = new Set(drops.map((d) => d.itemId));
  const best = new Map<number, number>();
  return new Map(
    POOL_BANDS.map((band) => {
      for (const { band: at, itemId, chance } of [...drops, ...rewards]) {
        if (at !== band || !parts.has(itemId)) continue;
        best.set(itemId, Math.max(best.get(itemId) ?? 0, chance));
      }
      for (const id of gathered.get(band) ?? []) parts.delete(id);
      const caps = [...best]
        .filter(([id, chance]) => parts.has(id) && chance <= SCARCE_CHANCE)
        .map(([id, chance]) => [id, Math.max(1, Math.floor(chance / CHANCE_EACH))] as const);
      return [band, new Map(caps)];
    }),
  );
}

/** Every item's price, carry limit and whether it's an Account Item, from the disc's item table. */
export function readItemValues(eboot: Buffer, table: ItemTable): Map<number, ItemValue> {
  const values = new Map<number, ItemValue>();
  for (let id = 1; id < table.count; id++) {
    const at = table.base + id * ITEM_ENTRY_SIZE;
    values.set(id, {
      price: eboot.readUInt32LE(at + table.priceField),
      carry: eboot.readUInt8(at + STACK_FIELD),
      account: (eboot.readUInt8(at + FLAGS_FIELD) & ACCOUNT_ITEM_BIT) !== 0,
    });
  }
  return values;
}

/**
 * How many of an item make a reward worth about `value`, within `grade`'s
 * amounts and the item's carry limit; null when none do. Items with no
 * price (supplies, Commendations) or that can't stack (eggs) never fit.
 */
export function rewardAmount(item: ItemValue, value: number, grade: number): number | null {
  const [least, most] = GRADE_AMOUNTS[grade]!;
  if (item.price <= 0 || item.carry < 2) return null;
  const top = Math.min(most, item.carry, item.most ?? Infinity);
  if (top < least) return null;
  const amount = Math.max(least, Math.min(top, Math.round(value / item.price)));
  const worth = amount * item.price;
  return worth >= value * VALUE_SPREAD[0] && worth <= value * VALUE_SPREAD[1] ? amount : null;
}

/** As `rewardAmount`, for a gathering quest's hard penalties: a pile of something gathered (`PILE_AMOUNTS`). */
export function pileAmount(item: ItemValue, value: number): number | null {
  const [least, most] = PILE_AMOUNTS;
  if (item.price <= 0) return null;
  const top = Math.min(most, item.carry, item.most ?? Infinity);
  const amount = Math.min(top, Math.round(value / item.price));
  return amount >= least && amount * item.price >= value * PILE_WORTH ? amount : null;
}

export interface PactPoolEntry {
  id: number;
  type: number;
  amount: number;
  name: string;
  /** An item's: the most one reward gives (`demandCaps`, or `scarceCaps` in the first two grades), 0 for no limit. */
  most?: number;
  /** The hardest grade's, of what seldom drops: what a middling penalty raised to it gives (`scarceCaps`, Master's Due). */
  few?: number;
  /** A piece's rarity, as shown (`displayRarity`). */
  rarity?: number;
  /** A piece's materials that tie it to quests: distinctive ones, and gathered ones marked `GATHERED`. */
  materials?: readonly number[];
  /** A piece that takes a boss's parts (`bossParts`), its `materials`: only a quest that gives one pays it. */
  boss?: boolean;
}

/** The order of a rank's pieces, which the blob searches by (`find_had`, `blob/pact-offers.c`). */
export const comparePieces = (
  a: Pick<PactPoolEntry, "type" | "id">,
  b: Pick<PactPoolEntry, "type" | "id">,
) => a.type - b.type || a.id - b.id;

/** The reward pool, by band and kind (items of grade 1 to 3, then equipment). */
export type PactPool = PactPoolEntry[][][];

const ascii = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .slice(0, NAME_BYTES);

/** The materials few of a rank's `quests` give (`DISTINCTIVE_SHARE`). */
function distinctiveMaterials(quests: readonly PactQuest[]): Set<number> {
  const given = new Map<number, number>();
  for (const { items } of quests) for (const id of items) given.set(id, (given.get(id) ?? 0) + 1);
  const most = Math.max(1, quests.length * DISTINCTIVE_SHARE);
  return new Set([...given].filter(([, n]) => n <= most).map(([id]) => id));
}

/**
 * The hunted monsters' own parts that say whose piece it is: of those in its
 * recipes, the monster's with the most. Kaiser Crown takes a Rathalos Plate,
 * but is Teostra's.
 */
export function mainParts(materials: ReadonlySet<number>, hunts: readonly ReadonlySet<number>[]) {
  const most = new Map<number, number>();
  for (const own of hunts) {
    const taken = [...own].filter((id) => materials.has(id));
    // A hunt of two monsters has both's parts: the hunt of one of them counts.
    for (const id of taken) most.set(id, Math.min(most.get(id) ?? Infinity, taken.length));
  }
  const top = Math.max(...most.values());
  return new Set([...most].filter(([, n]) => n === top).map(([id]) => id));
}

/**
 * What ties a piece to its rank's quests: any quest that gives one of these is
 * the piece's. For gathering quests, of a piece with nothing only monsters
 * drop (`dropped`, and not in `gathered`, any rank's): the materials the
 * rank's points give (`points`), marked `GATHERED`. For the other quests, of a
 * hunted monster's piece (or several's) their own parts (`mainParts`) alone, so
 * a hunt that gives a fang it takes too doesn't pay it; of nobody's, the
 * distinctive ones. One that's both is there twice. All of them: with some
 * left out, a quest that gives only those would never pay the piece.
 */
function tyingMaterials(
  materials: ReadonlySet<number>,
  distinctive: ReadonlySet<number>,
  points: ReadonlySet<number>,
  gathered: ReadonlySet<number>,
  dropped: ReadonlySet<number>,
  hunts: readonly ReadonlySet<number>[],
): number[] {
  const all = [...materials].sort((a, b) => a - b);
  const parts = mainParts(materials, hunts);
  // A monster's piece isn't tied by the rest it takes, even where that leaves a quest none: Lao-Shan
  // Lung's 4★ hunt gives the Commendation of a Teddybear, which is another monster's by its Black Pearl.
  const hunted = all.filter((id) => (parts.size ? parts : distinctive).has(id));
  const monsters = all.some((id) => dropped.has(id) && !gathered.has(id));
  const picked = monsters ? [] : all.filter((id) => points.has(id));
  return [...picked.map((id) => id | GATHERED), ...hunted];
}

/**
 * The pact's rewards for each rank: the items some quest at that rank can be
 * tied to (`tiedItems`), in three grades by what they're worth
 * (`GRADE_VALUES`, in the amounts `GRADE_AMOUNTS` allows, and no more than
 * `demand` lets one reward give), and every piece of equipment of that rank's
 * rarities, by type and ID (`comparePieces`), with what ties it to `quests`
 * (`tyingMaterials`): the blob offers those that fit the quest's stars
 * (`pactLevels`), mostly the related ones, each as likely. None is left out
 * for room: a quest would then never pay it, however often it's played.
 * A piece that takes any of `bosses` (`bossParts`) no gathering quest gives
 * is paid only by the quests that give one, and left out where none does.
 * Account Items (`ItemValue.account`) are never in it, so no reward or
 * jackpot pays one. `dropped` is every item monsters drop: a piece that
 * takes one no gathering quest gives isn't a gathering quest's. An item can be in more than one grade, in different
 * amounts. The blob offers only the current quest's own tied items
 * (`blob/pact.c`, `tie_quest`), never another quest's nor one no quest is
 * tied to. `tokens` (`trainingTokens`) are in Low Rank's hardest grade, one
 * at a time, for the training quests' jackpots. `scarce` (`scarceCaps`) holds
 * what seldom drops down to a few in the middle grade, worth it for how seldom
 * they drop, whatever they cost, and keeps it out of the lightest.
 */
export function pactPool(
  itemValues: ReadonlyMap<number, ItemValue>,
  equipment: readonly PoolEquipment[],
  demand: ReadonlyMap<number, number> = new Map(),
  tied: ReadonlyMap<Band, ReadonlySet<number>> = new Map(),
  quests: readonly PactQuest[] = [],
  dropped: ReadonlySet<number> = new Set(),
  tokens: ReadonlySet<number> = new Set(),
  bosses: ReadonlySet<number> = new Set(),
  scarce: ReadonlyMap<Band, ReadonlyMap<number, number>> = new Map(),
): PactPool {
  const gathered = new Set(quests.flatMap((q) => [...(q.gathered ?? [])]));
  const { male, female } = HUNTER_TYPE_BITS;
  const drawable = (id: number) =>
    id > 0 &&
    id < TIED_ITEMS &&
    !isNeverDrawn(id) &&
    !itemValues.get(id)?.account &&
    itemName(id) !== `Item ${id}`;
  return POOL_BANDS.map((band) => {
    const items = [...(tied.get(band) ?? [])].filter(drawable).sort((a, b) => a - b);
    const ranked = quests.filter((q) => q.band === band);
    const points = new Set(ranked.flatMap((q) => [...(q.gathered ?? [])]));
    const hunts = ranked.flatMap((q) => (q.own ? [q.own] : []));
    const amountOf = (id: number, item: ItemValue, value: number, g: number) =>
      rewardAmount(item, value, g) ?? (g === 2 && points.has(id) ? pileAmount(item, value) : null);
    const grades = GRADE_VALUES[band].map((value, g) =>
      items
        .flatMap((id): Pick<PactPoolEntry, "id" | "amount" | "most" | "few">[] => {
          const item = itemValues.get(id);
          const most = demand.get(id);
          const token = band === "low" && g === 2 && tokens.has(id);
          const amount = token ? 1 : item && amountOf(id, { ...item, most }, value, g);
          if (!amount) return [];
          // The hardest grade is for what's rare: only the others' amounts are held down. Not what
          // no recipe takes (armor spheres): nobody hunts for those, so their price says enough.
          const few = most !== undefined ? scarce.get(band)?.get(id) : undefined;
          if (few === undefined) return [{ id, amount, most: most ?? 0 }];
          if (g === 0) return [];
          // But for a middling penalty Master's Due raises to it, and for what the perk doubles (`item_amount`).
          if (g === 2) return [{ id, amount, most: most ?? 0, few }];
          // Its limit too, so a hard penalty short of its own grade's never pays this one's twice over (`items_of`).
          return [{ id, amount: Math.min(amount, few), most: Math.min(most ?? Infinity, few) }];
        })
        .sort((a, b) => a.id - b.id)
        .map(({ id, ...rest }) => ({
          id,
          type: ITEM_TYPE,
          name: ascii(itemName(id)),
          ...rest,
        })),
    );
    const distinctive = distinctiveMaterials(ranked);
    const pieces = equipment
      .filter(
        (e) =>
          rankFromRarity(displayRarity(e.rarity)) === `${band}-rank` &&
          (e.bits === undefined || ((e.bits & male) !== 0 && (e.bits & female) !== 0)) &&
          ascii(e.name).length > 0,
      )
      .map((e) => {
        const recipe = new Set(e.materials ?? []);
        const parts = new Set([...recipe].filter((id) => bosses.has(id) && !gathered.has(id)));
        return {
          id: e.id,
          type: e.type,
          amount: 1,
          name: ascii(e.name),
          rarity: displayRarity(e.rarity),
          materials: tyingMaterials(
            parts.size ? parts : recipe,
            distinctive,
            points,
            gathered,
            dropped,
            hunts,
          ),
          boss: parts.size > 0,
        };
      })
      .filter((e) => !e.boss || e.materials.length > 0)
      .sort(comparePieces);
    return [...grades, pieces];
  });
}

/** Star levels `pactLevels` covers; a quest's stars past it count as the last. */
export const LEVEL_STARS = 16;

/**
 * The rarities a piece of equipment may have, for each rank and star level,
 * as `blob/pact.c` reads them (`rf_pact_levels`: a byte per rank and stars,
 * the lowest rarity in its low half and the highest in its high half). A
 * quest's place among its rank's star levels (from the fewest stars any of
 * `tiers` has to the most) is its place among the rank's rarities: the
 * rarity there and the next one up. So a piece is never weaker than what its
 * star level gives, and no more than a step ahead: Low Rank's 1 star pays
 * rarity 1 or 2, its 5 stars (of 6) rarity 4 or 5.
 */
export function pactLevels(tiers: Iterable<Tier>): Buffer {
  const out = Buffer.alloc(POOL_BANDS.length * LEVEL_STARS);
  const list = [...tiers];
  POOL_BANDS.forEach((band, b) => {
    const stars = list.filter((t) => t.band === band).map((t) => t.stars);
    const [lo, hi] = BAND_RARITIES[band];
    const fewest = stars.length ? Math.min(...stars) : 1;
    const most = stars.length ? Math.max(...stars) : 1;
    for (let s = 0; s < LEVEL_STARS; s++) {
      const place =
        most > fewest ? (Math.min(Math.max(s, fewest), most) - fewest) / (most - fewest) : 0;
      const low = lo + Math.floor(place * (hi - lo));
      out[b * LEVEL_STARS + s] = low | (Math.min(hi, low + 1) << 4);
    }
  });
  return out;
}

/** A gathering quest's type, the low byte of the header's `questType`. */
export const DELIVERY = 2;
/** Species the capture bitmask and the drops table cover (emIDs below it). */
export const CAPTURABLE_BITS = 96;
/** Items a quest can be tied to (IDs below it): `blob/pact.c`'s `tied` bits. */
export const TIED_ITEMS = 2048;

/** An item a monster drops at a rank, or a quest of that rank gives (no `emId`). */
export interface TiedItem {
  band: Band;
  itemId: number;
  emId?: number;
}

/** Each rank's items some quest can be tied to: its monsters' drops and its own rewards. */
export function tiedItems(items: Iterable<TiedItem>): Map<Band, Set<number>> {
  const out = new Map<Band, Set<number>>();
  for (const { band, itemId } of items) {
    if (itemId <= 0 || itemId >= TIED_ITEMS) continue;
    const set = out.get(band) ?? new Set<number>();
    set.add(itemId);
    out.set(band, set);
  }
  return out;
}

/** Each rank's items that few species drop (`OWN_SPECIES`): Rathalos Scale, not Monster Bone+. */
export function ownParts(drops: Iterable<TiedItem>): Map<Band, Set<number>> {
  const species = new Map<string, TiedItem & { by: Set<number> }>();
  for (const drop of drops) {
    if (drop.emId === undefined) continue;
    const key = `${drop.band}:${drop.itemId}`;
    const seen = species.get(key) ?? { ...drop, by: new Set<number>() };
    seen.by.add(drop.emId);
    species.set(key, seen);
  }
  return tiedItems([...species.values()].filter(({ by }) => by.size <= OWN_SPECIES));
}

/** The monsters whose gear only they give: the three Fatalis, Akantor and Ukanlos, by emID. */
const BOSSES: ReadonlySet<number> = new Set([2, 36, 71, 76, 88]);

/** The items only `BOSSES` drop, at any rank: White Fatalis's horn. */
export function bossParts(drops: Iterable<TiedItem>): Set<number> {
  const parts = new Set<number>();
  const others = new Set<number>();
  for (const { itemId, emId } of drops) {
    if (emId === undefined || itemId <= 0) continue;
    (BOSSES.has(emId) ? parts : others).add(itemId);
  }
  return new Set([...parts].filter((id) => !others.has(id)));
}

/**
 * What the Training School gives with no price, so no grade of the pool can
 * hold it: its tickets, which its gear takes, and the Expand Pickaxe. The
 * training quests' jackpots pay these (`blob/pact.c`, `rf_pact_tokens`).
 */
export function trainingTokens(rewards: Iterable<number>, values: ReadonlyMap<number, ItemValue>) {
  const tokens = new Set<number>();
  for (const id of rewards) {
    const item = values.get(id);
    const drawable = id > 0 && id < TIED_ITEMS && !isNeverDrawn(id);
    if (drawable && item && item.price <= 0 && item.carry >= 2) tokens.add(id);
  }
  return tokens;
}
