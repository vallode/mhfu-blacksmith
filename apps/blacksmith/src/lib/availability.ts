/**
 * When gear can first be made and items first had, on each track (see
 * min-rank.ts): as the site's bundles carry it and as the pages read it.
 *
 * An answer is given on the Village's quests alone and on the Guild's alone,
 * and on both together only when neither alone will do (gear that needs a
 * Village material and a Guild one). Each keeps what decides it: for gear,
 * the material or the weapon upgraded from that comes last; for an item,
 * where it's first had.
 */
import { G_RANK_STAR_OFFSET } from "./quests";
import {
  compareTiers,
  GUILD_RANKS,
  type ItemSource,
  type Need,
  type Scope,
  type Sourced,
  type Tier,
} from "./min-rank";

/** A point on one track, and what decides it there (null: nothing does). */
export interface At<V> {
  tier: Tier;
  via: V | null;
  /** Gear: materials it also takes that nothing in the data gives (Pokke Ticket). */
  also?: string[];
}

export interface Availability<V> {
  village?: At<V>;
  guild?: At<V>;
  /**
   * Both tracks together, only when that's earlier than either alone (gear
   * that takes a Village material and a Guild one).
   */
  both?: At<V>;
  /**
   * With the downloaded Event Quests too, only when that's earlier than
   * every row above (gear made from Event Quest rewards).
   */
  dlc?: At<V>;
}

/** What decides when gear can be made. A weapon upgraded from is named by type and English name. */
export type GearVia =
  { kind: "material"; name: string } | { kind: "upgrade"; type: string; name: string };

export type AvailabilityTrack = keyof Availability<unknown>;
export const TRACKS: readonly AvailabilityTrack[] = ["village", "guild", "both", "dlc"];

/**
 * The answers on each scope, as `Availability`: both together only when it's
 * earlier than each track alone. Undefined when there's none at all.
 */
export function availabilityOf<T extends { tier: Tier; also?: string[] }, V>(
  at: (scope: Scope) => T | null | undefined,
  via: (t: T) => V | null,
): Availability<V> | undefined {
  const one = (t: T | null | undefined): At<V> | undefined =>
    t ? { tier: t.tier, via: via(t), ...(t.also?.length && { also: t.also }) } : undefined;
  const village = one(at("village"));
  const guild = one(at("guild"));
  const any = one(at("any"));
  const both =
    any && [village, guild].every((t) => !t || compareTiers(any.tier, t.tier) < 0)
      ? any
      : undefined;
  const base = [village, guild, both];
  const withDlc = one(at("dlc"));
  const dlc =
    withDlc && base.every((t) => !t || compareTiers(withDlc.tier, t.tier) < 0)
      ? withDlc
      : undefined;
  if (!village && !guild && !both && !dlc) return undefined;
  return {
    ...(village && { village }),
    ...(guild && { guild }),
    ...(both && { both }),
    ...(dlc && { dlc }),
  };
}

/**
 * The earliest point on any track: what the Quest progress filter compares.
 * The DLC row counts only for gear the game alone can't make, so downloads
 * don't make anything else look earlier.
 */
export function earliest<V>(a: Availability<V> | undefined): Tier | undefined {
  let best: Tier | undefined;
  for (const track of TRACKS) {
    if (track === "dlc") continue;
    const t = a?.[track]?.tier;
    if (t && (!best || compareTiers(t, best) < 0)) best = t;
  }
  return best ?? a?.dlc?.tier;
}

/**
 * The stars a track's tier shows as the game's boards do: the Village's ★1-★9
 * as they are, the Guild's G Rank as G★1-G★3, and both together and DLC on the Guild's.
 */
export function trackStars(track: AvailabilityTrack, tier: Tier): { g: boolean; stars: number } {
  const g = track !== "village" && tier.rank === "g-rank";
  return { g, stars: g ? tier.stars - G_RANK_STAR_OFFSET : tier.stars };
}

// ---------------------------------------------------------------------------
// Bundles
// ---------------------------------------------------------------------------

/** One track's answer: [rank index into GUILD_RANKS, stars, ...what decides it]. */
type TierHead = [number, number];
const encodeTier = (t: Tier): TierHead => [GUILD_RANKS.indexOf(t.rank), t.stars];
const decodeTier = ([rank, stars]: readonly unknown[]): Tier => ({
  rank: GUILD_RANKS[rank as number]!,
  stars: stars as number,
});

/** Per track: `v` the Village, `g` the Guild, `b` both together, `d` with the Event Quests. */
export type CompactAvailability<T> = Partial<Record<"v" | "g" | "b" | "d", T>>;
const KEYS = { village: "v", guild: "g", both: "b", dlc: "d" } as const;

function encode<V, T>(
  a: Availability<V> | undefined,
  one: (at: At<V>) => T,
): CompactAvailability<T> | undefined {
  if (!a) return undefined;
  const out: CompactAvailability<T> = {};
  for (const track of TRACKS) {
    const at = a[track];
    if (at) out[KEYS[track]] = one(at);
  }
  return out;
}

function decode<V, T>(
  c: CompactAvailability<T> | undefined,
  one: (t: T) => At<V>,
): Availability<V> | undefined {
  if (!c) return undefined;
  const out: Availability<V> = {};
  for (const track of TRACKS) {
    const t = c[KEYS[track]];
    if (t) out[track] = one(t);
  }
  return out;
}

/**
 * Gear: [rank, stars, what decides it, what it also takes], the last two left
 * off when empty. What decides it is a material's ID, the weapon upgraded from
 * (its name, or [type, name] in another type's tree), or null; what it also
 * takes, material IDs.
 */
export type GearAtTuple =
  TierHead | [number, number, GearViaTuple] | [number, number, GearViaTuple, number[]];
type GearViaTuple = number | string | [string, string] | null;

export function gearAvailability(
  need: (scope: Scope) => Need | null,
): Availability<GearVia> | undefined {
  return availabilityOf(need, (n) => n.via);
}

/** `type`: the gear's own weapon type, if it's a weapon. */
export function encodeGearAvailability(
  a: Availability<GearVia> | undefined,
  materialId: (name: string) => number,
  type?: string,
): CompactAvailability<GearAtTuple> | undefined {
  return encode(a, ({ tier, via, also }): GearAtTuple => {
    const head = encodeTier(tier);
    const v: GearViaTuple = !via
      ? null
      : via.kind === "material"
        ? materialId(via.name)
        : via.type === type
          ? via.name
          : [via.type, via.name];
    if (also?.length) return [...head, v, also.map(materialId)];
    return v === null ? head : [...head, v];
  });
}

export function decodeGearAvailability(
  c: CompactAvailability<GearAtTuple> | undefined,
  materialName: (id: number) => string,
  type?: string,
): Availability<GearVia> | undefined {
  return decode(c, (t) => {
    const v = t[2] ?? null;
    const also = t[3]?.map(materialName);
    return {
      tier: decodeTier(t),
      via:
        v === null
          ? null
          : typeof v === "number"
            ? { kind: "material", name: materialName(v) }
            : typeof v === "string"
              ? { kind: "upgrade", type: type!, name: v }
              : { kind: "upgrade", type: v[0], name: v[1] },
      ...(also && { also }),
    };
  });
}

/**
 * An item: [rank, stars, kind letter, ...], names as indices into the
 * bundle's `names`: "r" a quest's reward (quest ID), "m" a monster (name,
 * quest ID), "g" gathering (map, quest ID), "c" a combination (ingredients),
 * "t" a Veggie Elder trade (item given, map), "s" a shop (name).
 */
export type ItemAtTuple = [number, number, string, ...number[]];

export interface ItemAvailabilityBundle {
  kind: "item-availability";
  names: string[];
  /** item ID -> where it's first had */
  items: Record<string, CompactAvailability<ItemAtTuple>>;
}

export function itemAvailability(
  sourced: (scope: Scope) => Sourced | undefined,
): Availability<ItemSource> | undefined {
  return availabilityOf(sourced, (s) => s.via);
}

function encodeSource(s: ItemSource, name: (n: string) => number): [string, ...number[]] {
  switch (s.kind) {
    case "reward":
      return ["r", s.quest];
    case "monster":
      return ["m", name(s.monster), s.quest];
    case "gather":
      return ["g", name(s.map), s.quest];
    case "combine":
      return ["c", ...s.ingredients.map(name)];
    case "trade":
      return ["t", name(s.give), name(s.map)];
    case "shop":
      return ["s", name(s.shop)];
  }
}

function decodeSource([kind, ...rest]: [string, ...number[]], names: string[]): ItemSource {
  const name = (i: number | undefined) => names[i!] ?? "";
  const [a, b] = rest;
  switch (kind) {
    case "r":
      return { kind: "reward", quest: a! };
    case "m":
      return { kind: "monster", monster: name(a), quest: b! };
    case "g":
      return { kind: "gather", map: name(a), quest: b! };
    case "c":
      return { kind: "combine", ingredients: rest.map(name) };
    case "t":
      return { kind: "trade", give: name(a), map: name(b) };
    default:
      return { kind: "shop", shop: name(a) };
  }
}

export function encodeItemAvailability(
  items: Map<number, Availability<ItemSource>>,
): ItemAvailabilityBundle {
  const names: string[] = [];
  const index = new Map<string, number>();
  const name = (n: string) => {
    let i = index.get(n);
    if (i === undefined) index.set(n, (i = names.push(n) - 1));
    return i;
  };
  const out: ItemAvailabilityBundle["items"] = {};
  for (const [id, a] of [...items].sort((x, y) => x[0] - y[0])) {
    // Every item answer has a source: nothing is had for free.
    out[id] = encode(a, ({ tier, via }): ItemAtTuple => [
      ...encodeTier(tier),
      ...encodeSource(via!, name),
    ])!;
  }
  return { kind: "item-availability", names, items: out };
}

export function decodeItemAvailability(
  bundle: ItemAvailabilityBundle,
): Map<number, Availability<ItemSource>> {
  return new Map(
    Object.entries(bundle.items).map(([id, c]) => [
      Number(id),
      decode(c, (t) => ({
        tier: decodeTier(t),
        via: decodeSource(t.slice(2) as [string, ...number[]], bundle.names),
      }))!,
    ]),
  );
}
