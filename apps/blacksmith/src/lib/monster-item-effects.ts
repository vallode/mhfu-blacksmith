/**
 * What hunting items do to a monster (`Monster.item_effects`, from the
 * disc): their compact form in the site's bundles, and the rows the Status
 * tab lists, meat included. Language-free: the page words them.
 */
import type { MonsterItemEffects, PitfallEscape, SonicBombOnly } from "./types";

/** The items in the order the Status tab lists them, with the game's name and icon for each. */
export const ITEM_EFFECT_ORDER = [
  { key: "pitfall_trap", name: "Pitfall Trap", icon: "item-21", color: "item-2" },
  { key: "shock_trap", name: "Shock Trap", icon: "item-21", color: "item-5" },
  { key: "flash_bomb", name: "Flash Bomb", icon: "item-1", color: "item-4" },
  { key: "sonic_bomb", name: "Sonic Bomb", icon: "item-1", color: "item-10" },
] as const;
export type ItemEffectKey = (typeof ITEM_EFFECT_ORDER)[number]["key"];

export interface ItemEffectRow {
  key: ItemEffectKey;
  /** It is immune. */
  immune?: true;
  /** Ticks it is held, blinded or stuck; left out where it reacts with no set time. */
  ticks?: number;
  /** The Flash Bomb doesn't reach it while it is under ground. */
  exceptBurrowed?: true;
  /** The Sonic Bomb only affects it in this state. */
  only?: SonicBombOnly;
  /** Pitfall Trap ticks if it hadn't noticed a hunter, and while enraged, where those differ. */
  unnoticedTicks?: number;
  enragedTicks?: number;
  /** It gets out of a Pitfall Trap at once in this state. */
  escapes?: PitfallEscape;
  /** It trips in a Pitfall Trap and flies straight out. */
  stumbles?: true;
}

export function itemEffectRows(e: MonsterItemEffects): ItemEffectRow[] {
  const timed = (ticks: number | undefined | null) =>
    ticks ? { ticks } : { immune: true as const };
  const pit = e.pitfall_trap;
  return [
    pit
      ? {
          key: "pitfall_trap",
          ...(pit.duration ? { ticks: pit.duration } : {}),
          ...(pit.unnoticed ? { unnoticedTicks: pit.unnoticed } : {}),
          ...(pit.enraged ? { enragedTicks: pit.enraged } : {}),
          ...(pit.escapes ? { escapes: pit.escapes } : {}),
          ...(pit.stumbles ? { stumbles: true as const } : {}),
        }
      : { key: "pitfall_trap", immune: true },
    { key: "shock_trap", ...timed(e.shock_trap) },
    {
      key: "flash_bomb",
      ...timed(e.flash_bomb?.duration),
      ...(e.flash_bomb?.except_burrowed ? { exceptBurrowed: true as const } : {}),
    },
    e.sonic_bomb
      ? {
          key: "sonic_bomb",
          ...(e.sonic_bomb.duration ? { ticks: e.sonic_bomb.duration } : {}),
          ...(e.sonic_bomb.only ? { only: e.sonic_bomb.only } : {}),
        }
      : { key: "sonic_bomb", immune: true },
  ];
}

/** The meats that inflict a status, in the order the Status tab lists them, with the status each builds up. */
export const MEAT_ORDER = [
  { name: "Poisoned Meat", status: "poison", icon: "item-3", color: "item-5" },
  { name: "Drugged Meat", status: "sleep", icon: "item-3", color: "item-6" },
  { name: "Tainted Meat", status: "paralysis", icon: "item-3", color: "item-4" },
] as const;

/** `SonicBombOnly` by its number in the bundles (1 up; 0 is none). */
const SONIC_ONLY: readonly SonicBombOnly[] = [
  "burrowed",
  "swimming",
  "invisible",
  "flying",
  "some_moves",
];

/**
 * The bundles' form: [Shock Trap ticks, Flash Bomb ticks, flags, meat
 * buildup, Sonic Bomb ticks, Sonic Bomb state, Pitfall Trap ticks, ticks
 * unnoticed, ticks enraged], 0 for immune, not eaten or none. Flags: 1 the
 * flash misses it under ground, 2 it eats meat in combat too, 4 the Sonic
 * Bomb affects it, 8 the Pitfall Trap affects it, 16 it escapes the pit
 * enraged, 32 calm, 64 it trips and flies out.
 */
export type CompactItemEffects = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

const ESCAPE_FLAGS: Record<PitfallEscape, number> = { enraged: 16, calm: 32 };

export function encodeItemEffects(e: MonsterItemEffects): CompactItemEffects {
  const pit = e.pitfall_trap;
  const flags =
    (e.flash_bomb?.except_burrowed ? 1 : 0) |
    (e.meat?.in_combat ? 2 : 0) |
    (e.sonic_bomb ? 4 : 0) |
    (pit ? 8 : 0) |
    (pit?.escapes ? ESCAPE_FLAGS[pit.escapes] : 0) |
    (pit?.stumbles ? 64 : 0);
  return [
    e.shock_trap ?? 0,
    e.flash_bomb?.duration ?? 0,
    flags,
    e.meat?.buildup ?? 0,
    e.sonic_bomb?.duration ?? 0,
    e.sonic_bomb?.only ? SONIC_ONLY.indexOf(e.sonic_bomb.only) + 1 : 0,
    pit?.duration ?? 0,
    pit?.unnoticed ?? 0,
    pit?.enraged ?? 0,
  ];
}

export function decodeItemEffects([
  shock,
  flash,
  flags,
  meat,
  sonic,
  sonicOnly,
  pit,
  pitUnnoticed,
  pitEnraged,
]: CompactItemEffects): MonsterItemEffects {
  return {
    pitfall_trap:
      flags & 8
        ? {
            ...(pit ? { duration: pit } : {}),
            ...(pitUnnoticed ? { unnoticed: pitUnnoticed } : {}),
            ...(pitEnraged ? { enraged: pitEnraged } : {}),
            ...(flags & 16 ? { escapes: "enraged" as const } : {}),
            ...(flags & 32 ? { escapes: "calm" as const } : {}),
            ...(flags & 64 ? { stumbles: true as const } : {}),
          }
        : null,
    shock_trap: shock || null,
    flash_bomb: flash ? { duration: flash, ...(flags & 1 ? { except_burrowed: true } : {}) } : null,
    sonic_bomb:
      flags & 4
        ? {
            ...(sonicOnly ? { only: SONIC_ONLY[sonicOnly - 1]! } : {}),
            ...(sonic ? { duration: sonic } : {}),
          }
        : null,
    meat: meat ? { buildup: meat, ...(flags & 2 ? { in_combat: true } : {}) } : null,
  };
}
