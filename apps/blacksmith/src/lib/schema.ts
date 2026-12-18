/**
 * Lean on-disk schema for the compact per-category data bundles served from
 * /data/*.json, plus a decode() that hydrates the compact shapes back into the
 * existing Weapon / ArmorPiece / Monster / Decoration / WeaponTreeNode types
 * used by the render components.
 *
 * Design goals (see .cursor/plans/instant_offline_data_rendering):
 *  - short keys, omit empty/default fields
 *  - shared dictionaries (materials, enums, interned strings)
 *  - numbers stored as numbers (no "120" / "0%" strings)
 *  - no duplicated tree edges (improve_from/improve_to are derived from map.json)
 */

import type {
  Weapon,
  ArmorPiece,
  Monster,
  Decoration,
  Material,
  WeaponTreeNode,
  Melody,
  MinRank,
  MonsterBreak,
  MonsterDrop,
} from "./types";
import {
  decodeGearAvailability,
  earliest,
  type Availability,
  type CompactAvailability,
  type GearAtTuple,
  type GearVia,
} from "./availability";
import type { Crowns } from "./crowns";
import { splitDropQuantity } from "./monster-drops";
import { decodeEffects, type CompactEffects } from "./monster-effects";
import { decodeItemEffects, type CompactItemEffects } from "./monster-item-effects";
import { decodeTolerances, type CompactTolerances } from "./monster-status";

// ---------------------------------------------------------------------------
// Dictionaries (shared across all bundles, emitted as dictionaries.json)
// ---------------------------------------------------------------------------

export interface Dictionaries {
  /** material name -> [typeIdx, colorIdx] */
  materials: Record<string, [number, number]>;
  /** material id -> name (id is the interning insertion order) */
  material_ids: string[];
  /** material type strings (icon types) */
  types: string[];
  /** material color strings */
  colors: string[];
  /** element names (weapon elements) */
  elements: string[];
  /** horn note letters */
  notes: string[];
  /** interned free-text pool (skill names, ammo/shot names, etc.) */
  strings: string[];
  /** weapon-class bloat multipliers, keyed by weapon type */
  multipliers: Record<string, number>;
  /** hunting-horn melodies keyed by notes.join("-") */
  melodies: Record<string, Melody[]>;
}

export const RANKS = ["low-rank", "high-rank", "g-rank"] as const;

// ---------------------------------------------------------------------------
// Compact tree node
// ---------------------------------------------------------------------------

export interface CompactTreeNode {
  s: string; // slug
  n: string; // name
  t?: string; // type (omitted when it equals the bundle's own type)
  r?: number | null; // rarity
  c?: string; // color
  e?: string; // element (the first, on a dual-element weapon)
  e2?: string; // a dual-element weapon's second element
  m?: MinRankTuple; // earliest quest progress needed to make it
  d?: number; // armor max defence
  a?: 1; // alias: listed again under another parent, its branch is under the first
  f?: number; // armor: version family, shared by the piece's versions at every rank (lib/armor-versions)
  k?: CompactTreeNode[]; // children
}

// ---------------------------------------------------------------------------
// Compact item shapes (sparse; absent = empty/default)
// ---------------------------------------------------------------------------

/** [materialId, amount] */
export type MatTuple = [number, number | string];
/** [rank index into RANKS, stars] */
export type MinRankTuple = [number, number];
/** [elementIdx, attack] */
export type ElemTuple = [number, number];

export interface CompactWeapon {
  n: string; // name
  s: string; // slug
  a?: number; // attack
  ma?: number; // max_attack
  af?: number; // affinity %
  sl?: number; // slots
  r?: number; // rarity
  b?: string; // bonus (defense)
  sh?: number[]; // sharpness
  shp?: number[]; // sharpness_plus
  el?: ElemTuple[]; // elements
  nt?: number[]; // horn note indices
  sg?: [number, number]; // shelling [typeStringIdx, level]
  rf?: [number, number][]; // rapid_fire [nameStringIdx, level (0: none)]
  re?: number; // recoil stringIdx
  rl?: number; // reload stringIdx
  cc?: number; // create_cost
  ic?: number; // improve_cost
  av?: CompactAvailability<GearAtTuple>; // earliest progress on each track (lib/availability)
  c?: string | null; // color (icon)
  cm?: MatTuple[]; // create_mats
  im?: MatTuple[]; // improve_mats
  am?: MatTuple[]; // alternative_create_mats
  // ammo tables: [nameStringIdx, capacity[]]
  amo?: [number, number[]][]; // ammo
  sa?: [number, number[]][]; // status_ammo
  ea?: [number, number[]][]; // element_ammo
  mia?: [number, number[]][]; // misc_ammo
  co?: number[]; // coatings stringIdx[]
  so?: [number, number][]; // shots [nameStringIdx, level]
}

export interface CompactArmor {
  n: string;
  s: string;
  d?: number; // defence
  md?: number; // max_defence
  mp?: number; // max_defence_pre_ukanlos
  re?: number[]; // [fire, water, thunder, ice, dragon]
  sl?: number;
  r?: number; // rarity
  rk: number; // rank idx
  av?: CompactAvailability<GearAtTuple>; // earliest progress on each track (lib/availability)
  cc?: number; // create_cost
  sx?: number; // sex stringIdx
  ht?: number; // hunter_type stringIdx
  sk?: [number, number][]; // skills [nameStringIdx, amount]
  cm?: MatTuple[];
  ky?: number[]; // indexes into cm of the key materials (smithy_keys); absent with cm: [0]
  am?: MatTuple[]; // alternative_create_mats
}

export interface CompactMonster {
  n: string;
  s: string;
  d?: number; // description stringIdx
  /** hitzones: [partStringIdx, [cut,bash,shot,fir,wtr,thn,ice,drg,ko]] */
  hz?: [number, (number | null)[]][];
  /** drops: [rankStringIdx, [sourceStringIdx, [materialId, chanceStringIdx][]][]][] */
  dr?: [number, [number, [number, number][]][]][];
  /** base_hp */
  hp?: number;
  /** base_size */
  bs?: number;
  /** base_scale */
  sc?: number;
  /** crowns: [mini, silver, gold] in percent */
  cr?: [number, number, number];
  /** size_range: [min, max] in percent, across the monster's quests */
  sz?: [number, number];
  /** breaks, as is */
  bk?: MonsterBreak[];
  /** hitzone_flinch: a flinch stringIdx (or null) per `hz` row, in its order */
  hf?: (number | null)[];
  /** 1 when `hf` is one counter for the whole body (`flinch_shared`) */
  hs?: 1;
  /** tolerances (lib/monster-status `CompactTolerances`) */
  tl?: CompactTolerances;
  /** roar, wind and tremor (lib/monster-effects `CompactEffects`) */
  ef?: CompactEffects;
  /** item_effects (lib/monster-item-effects `CompactItemEffects`) */
  ie?: CompactItemEffects;
  /** 1 when the monster can be captured (lib/monster-drops' canCapture), for the list's filter */
  ca?: 1;
}

export interface CompactDecoration {
  n: string;
  s: string;
  c?: string; // color
  r?: number; // rarity
  sl?: number; // slots
  cc?: number; // create_cost
  sk?: number[]; // skills stringIdx[]
  cm?: MatTuple[];
  am?: MatTuple[]; // alternative_create_mats: the jewel's second recipe
  av?: CompactAvailability<GearAtTuple>; // earliest progress on each track (lib/availability)
  i?: number; // in-game item ID (data/items.json)
}

// ---------------------------------------------------------------------------
// Bundle envelopes
// ---------------------------------------------------------------------------

export interface WeaponBundle {
  kind: "weapon";
  type: string;
  tree: CompactTreeNode[];
  items: CompactWeapon[];
}
export interface ArmorBundle {
  kind: "armor";
  slot: string;
  rank: string;
  tree: CompactTreeNode[];
  items: CompactArmor[];
}
export interface MonsterBundle {
  kind: "monster";
  category: string;
  items: CompactMonster[];
}
export interface DecorationBundle {
  kind: "decoration";
  tree: CompactTreeNode[];
  items: CompactDecoration[];
}
export type Bundle = WeaponBundle | ArmorBundle | MonsterBundle | DecorationBundle;

/**
 * One equipment ID's page: [group, name, rarity, extra?, sex?]. `group`
 * indexes WEAPON_TYPES for weapons (types 5 and 6) or ARMOR_RANKS for armor.
 * `extra` is a weapon's slots and defense bonus as one number (weaponFit),
 * left out when it has neither. For armor it is the slug, which like `sex` is
 * only present for pieces sold as separate Male and Female ones under one
 * name, whose slugs carry the sex.
 */
export type EquipRef = [
  group: number,
  name: string,
  rarity: number | null,
  extra?: string | number,
  sex?: string,
];

/** A weapon's slots (0-3) and defense bonus, packed to keep the table small. */
export const weaponFit = (slots: number, defence: number) => defence * 4 + slots;
export const fromWeaponFit = (fit: number) => ({ slots: fit % 4, defence: Math.floor(fit / 4) });

/**
 * equipment-ids.json: indexed by equip type code (0 leggings, 1 helmet,
 * 2 plate, 3 gauntlets, 4 waist, 5 melee, 6 ranged), then by equipment ID.
 * null = an ID with no page.
 */
export type EquipmentIds = (EquipRef | null)[][];

export const EQUIP_TYPE_SLOTS = [
  "leggings",
  "helmet",
  "plate",
  "gauntlets",
  "waist",
  "melee",
  "ranged",
] as const;

/** One in-game item. Icon type/colour come from the linked recipe material. */
export interface CompactItem {
  /** NA name */
  n: string;
  /** rarity */
  r?: number;
  /** carry limit (255 = unlimited) */
  l?: number;
  /** price in zenny (0 = none) */
  z?: number;
  /** icon type index into Dictionaries.types */
  t?: number;
  /** icon colour index into Dictionaries.colors */
  c?: number;
  /** 1 = not a real item (placeholder / padding) */
  p?: 1;
}

/** items.json: in-game item ID -> item, plus material name -> item ID links. */
export interface ItemsBundle {
  kind: "items";
  /** indexed by in-game item ID; unused IDs (incl. 0) are null */
  items: (CompactItem | null)[];
  /** recipe/drop material name (as used in Dictionaries.material_ids) -> item ID */
  materials: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Decoder
// ---------------------------------------------------------------------------

const str = (d: Dictionaries, i: number | undefined): string =>
  i === undefined ? "" : (d.strings[i] ?? "");

// material id -> name via the dict's material_ids array.
function decodeMaterialById(d: Dictionaries, id: number, amount: number | string): Material {
  const name = d.material_ids[id] ?? "";
  const [typeIdx, colorIdx] = d.materials[name] ?? [0, 0];
  return {
    name,
    amount,
    type: d.types[typeIdx] ?? "",
    color: d.colors[colorIdx] ?? "",
  };
}

function decodeMats(d: Dictionaries, tuples: MatTuple[] | undefined): Material[] | undefined {
  if (!tuples || tuples.length === 0) return undefined;
  return tuples.map(([id, amount]) => decodeMaterialById(d, id, amount));
}

export function decodeTreeNode(node: CompactTreeNode, bundleType: string): WeaponTreeNode {
  return {
    slug: node.s,
    name: node.n,
    type: node.t ?? bundleType,
    rarity: node.r ?? undefined,
    color: node.c,
    element: node.e,
    elements: node.e && node.e2 ? [node.e, node.e2] : undefined,
    min_rank: decodeMinRank(node.m),
    max_defence: node.d,
    alias: node.a === 1 || undefined,
    family: node.f,
    children: node.k?.map((c) => decodeTreeNode(c, bundleType)),
  };
}

export function decodeTree(nodes: CompactTreeNode[], bundleType: string): WeaponTreeNode[] {
  return nodes.map((n) => decodeTreeNode(n, bundleType));
}

export function decodeWeapon(d: Dictionaries, w: CompactWeapon, type: string): Weapon {
  const affinity = w.af === undefined ? undefined : `${w.af}%`;
  const multiplier = d.multipliers[type];
  const raw_attack = multiplier && w.a !== undefined ? Math.floor(w.a / multiplier) : undefined;

  return {
    name: w.n,
    slug: w.s,
    type,
    attack: w.a,
    raw_attack,
    max_attack: w.ma,
    affinity,
    slots: w.sl,
    rarity: w.r,
    bonus: w.b ?? null,
    sharpness: w.sh,
    sharpness_plus: w.shp,
    elements: w.el ? w.el.map(([ei, atk]) => ({ name: d.elements[ei], attack: atk })) : null,
    notes: w.nt ? w.nt.map((ni) => d.notes[ni]) : null,
    shelling: w.sg ? { type: str(d, w.sg[0]), level: w.sg[1] } : null,
    rapid_fire: w.rf
      ? w.rf.map(([ni, lv]) => ({ name: str(d, ni), ...(lv > 0 && { level: lv }) }))
      : null,
    recoil: w.re !== undefined ? str(d, w.re) : null,
    reload: w.rl !== undefined ? str(d, w.rl) : null,
    create_cost: w.cc ?? null,
    improve_cost: w.ic ?? null,
    improve_from: null,
    improve_to: null,
    create_mats: decodeMats(d, w.cm) ?? null,
    improve_mats: decodeMats(d, w.im) ?? null,
    alternative_create_mats: decodeMats(d, w.am) ?? null,
    ammo: w.amo ? w.amo.map(([ni, cap]) => ({ name: str(d, ni), capacity: cap })) : null,
    status_ammo: w.sa ? w.sa.map(([ni, cap]) => ({ name: str(d, ni), capacity: cap })) : null,
    element_ammo: w.ea ? w.ea.map(([ni, cap]) => ({ name: str(d, ni), capacity: cap })) : null,
    misc_ammo: w.mia ? w.mia.map(([ni, cap]) => ({ name: str(d, ni), capacity: cap })) : null,
    coatings: w.co ? w.co.map((ci) => str(d, ci)) : null,
    shots: w.so ? w.so.map(([ni, lv]) => ({ name: str(d, ni), level: lv })) : null,
    skills: null,
    color: w.c ?? null,
    ...decodeNeeds(d, w.av, type),
  };
}

function decodeMinRank(mr: MinRankTuple | undefined): MinRank | undefined {
  return mr ? { rank: RANKS[mr[0]], stars: mr[1] } : undefined;
}

/** Gear's earliest point on each track, and on any (what the Quest progress filter compares). */
function decodeNeeds(
  d: Dictionaries,
  av: CompactAvailability<GearAtTuple> | undefined,
  weaponType?: string,
): { availability?: Availability<GearVia>; min_rank?: MinRank } {
  const availability = decodeGearAvailability(av, (id) => d.material_ids[id] ?? "", weaponType);
  return availability ? { availability, min_rank: earliest(availability) } : {};
}

/** The key materials, by name: the first when the bundle names none, none for a piece without a recipe. */
function decodeSmithyKeys(d: Dictionaries, a: CompactArmor): Pick<ArmorPiece, "smithy_keys"> {
  const keys = (a.ky ?? (a.cm?.length ? [0] : [])).flatMap((i) => {
    const id = a.cm?.[i]?.[0];
    const name = id === undefined ? undefined : d.material_ids[id];
    return name ? [name] : [];
  });
  return keys.length ? { smithy_keys: keys } : {};
}

export function decodeArmor(d: Dictionaries, a: CompactArmor, slot: string): ArmorPiece {
  return {
    name: a.n,
    slug: a.s,
    type: slot,
    defence: a.d,
    max_defence: a.md,
    max_defence_pre_ukanlos: a.mp,
    fire_res: a.re?.[0],
    water_res: a.re?.[1],
    thunder_res: a.re?.[2],
    ice_res: a.re?.[3],
    dragon_res: a.re?.[4],
    slots: a.sl,
    rarity: a.r,
    create_cost: a.cc ?? null,
    sex: a.sx !== undefined ? str(d, a.sx) : undefined,
    hunter_type: a.ht !== undefined ? str(d, a.ht) : undefined,
    skills: a.sk ? a.sk.map(([ni, amt]) => ({ name: str(d, ni), amount: amt })) : undefined,
    create_mats: decodeMats(d, a.cm),
    ...decodeSmithyKeys(d, a),
    alternative_create_mats: decodeMats(d, a.am),
    rank: RANKS[a.rk],
    ...decodeNeeds(d, a.av),
  };
}

const HITZONE_COLS = ["cut", "bash", "shot", "fir", "wtr", "thn", "ice", "drg", "ko"] as const;

/** The compact `cr` tuple as crown thresholds. */
const decodeCrowns = (cr: [number, number, number]): Crowns => ({
  mini: cr[0],
  silver: cr[1],
  gold: cr[2],
});

/** A row of a monster type's list: no more of the monster than the list needs. */
export interface MonsterListItem {
  slug: string;
  name: string;
  /** Whether it can be captured (lib/monster-drops' canCapture, at build time). */
  capturable: boolean;
  /** Guild Card crown thresholds (src/lib/crowns.ts), for the list's crown filters. */
  crowns?: Crowns;
}

export const decodeMonsterListItem = (m: CompactMonster): MonsterListItem => ({
  slug: m.s,
  name: m.n,
  capturable: m.ca === 1,
  ...(m.cr && { crowns: decodeCrowns(m.cr) }),
});

export function decodeMonster(d: Dictionaries, m: CompactMonster, category: string): Monster {
  const hitzones: Monster["hitzones"] = {};
  if (m.hz) {
    for (const [partIdx, vals] of m.hz) {
      const rec: Record<string, string> = {};
      vals.forEach((v, i) => {
        if (v !== null) rec[HITZONE_COLS[i]] = String(v);
      });
      hitzones[str(d, partIdx)] = rec;
    }
  }

  let hitzoneFlinch: Monster["hitzone_flinch"];
  if (m.hz && m.hf) {
    hitzoneFlinch = {};
    for (const [i, [partIdx]] of m.hz.entries()) {
      const flinch = m.hf[i];
      if (flinch != null) hitzoneFlinch[str(d, partIdx)] = str(d, flinch);
    }
  }

  const drops: Monster["drops"] = {};
  if (m.dr) {
    for (const [rankIdx, sources] of m.dr) {
      const rankName = str(d, rankIdx);
      drops[rankName] = {};
      for (const [srcIdx, items] of sources) {
        drops[rankName][str(d, srcIdx)] = items.map(([matId, chanceIdx]) => {
          // Drop names carry their quantity ("Plesioth Scale x2"); the icon
          // comes from the plain material name used by recipes.
          const [name, quantity] = splitDropQuantity(d.material_ids[matId] ?? "");
          const [typeIdx, colorIdx] = d.materials[name] ?? [];
          const type = typeIdx !== undefined ? d.types[typeIdx] : undefined;
          const color = colorIdx !== undefined ? d.colors[colorIdx] : undefined;
          const drop: MonsterDrop = { name, chance: str(d, chanceIdx) };
          if (quantity !== undefined) drop.quantity = quantity;
          if (type) drop.type = type;
          if (color) drop.color = color;
          return drop;
        });
      }
    }
  }

  return {
    name: m.n,
    slug: m.s,
    type: category,
    description: m.d !== undefined ? str(d, m.d) : undefined,
    hitzones: m.hz ? hitzones : undefined,
    drops: m.dr ? drops : undefined,
    base_hp: m.hp,
    base_size: m.bs,
    base_scale: m.sc,
    crowns: m.cr ? decodeCrowns(m.cr) : undefined,
    size_range: m.sz ? { min: m.sz[0], max: m.sz[1] } : undefined,
    breaks: m.bk,
    hitzone_flinch: hitzoneFlinch,
    flinch_shared: hitzoneFlinch && m.hs === 1 ? true : undefined,
    tolerances: m.tl ? decodeTolerances(m.tl) : undefined,
    ...(m.ef ? decodeEffects(m.ef) : {}),
    item_effects: m.ie ? decodeItemEffects(m.ie) : undefined,
  };
}

export function decodeDecoration(d: Dictionaries, x: CompactDecoration): Decoration {
  return {
    name: x.n,
    slug: x.s,
    type: "decoration",
    color: x.c,
    rarity: x.r,
    slots: x.sl,
    create_cost: x.cc ?? null,
    skills: x.sk ? x.sk.map((si) => str(d, si)) : undefined,
    create_mats: decodeMats(d, x.cm),
    alternative_create_mats: decodeMats(d, x.am),
    item_id: x.i,
    ...decodeNeeds(d, x.av),
  };
}
