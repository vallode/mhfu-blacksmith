/**
 * Weapon boons, part of Weapon names (`weapon-history.ts`): what the blob
 * needs to offer them (`blob/weapon-rite.c`) and to put them on the hunter's
 * stats (`blob/weapon-boon.c`).
 */
import { readDualAttributeWeapons } from "mhfu-extract/src/tables/dual-attributes.js";
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import {
  EQUIP_CREATE_ENTRY_SIZE,
  EQUIP_UPGRADE_ENTRY_SIZE,
  ITEM_ENTRY_SIZE,
} from "mhfu-extract/src/tables/offsets.js";
import { equipmentCreateLayout, equipmentUpgradeLayout } from "mhfu-extract/src/tables/recipes.js";
import type { GameData } from "../game/load.js";
import { collectWeaponStats, type WeaponStats } from "../game/weapons.js";
import { findItemTable } from "../game/item-table.js";
import { codeSegment, jumpTarget, luiLwAddress } from "./mips.js";
import type { HookCall } from "./game-hooks.js";

export const BOON = { attack: 1, affinity: 2, element: 3 } as const;
/** In a weapon's byte, over the boons it can hold: it has an element or status. */
export const WEAPON_ELEMENT = 4;

/** Gems, plates and other rare drops, of which a boon takes fewer. */
const RARE_DROPS = new Set([523, 524, 546, 551, 552, 622, 628, 675, 696, 728, 740]);
/** Tickets, coins and Commendations: handed out for clears, not what a weapon is made of. */
const isToken = (id: number) => id === 381 || id === 492 || (id >= 884 && id <= 943);
/** In a weapon's material, over the item ID. */
export const RARE_DROP = 0x8000;

export interface Ingredient {
  itemId: number;
  quantity: number;
}

/**
 * The material a weapon's boons take, of what it's made from: a rare drop if
 * there is one, else the highest rarity, then the one its recipes ask least
 * of, a ticket, coin or Commendation only if there's nothing else. 0 for a
 * weapon with no recipe.
 */
export function boonMaterial(
  recipe: readonly Ingredient[],
  rarity: (itemId: number) => number,
): number {
  const rank = (m: Ingredient) =>
    [
      RARE_DROPS.has(m.itemId) ? 1 : 0,
      isToken(m.itemId) ? 0 : 1,
      rarity(m.itemId),
      -m.quantity,
      m.itemId,
    ] as const;
  const best = recipe
    .filter((m) => m.itemId !== 0 && m.quantity !== 0)
    .sort((a, b) => {
      const [x, y] = [rank(a), rank(b)];
      const at = x.findIndex((v, k) => v !== y[k]);
      return at < 0 ? 0 : y[at]! - x[at]!;
    })[0];
  if (!best) return 0;
  return best.itemId | (RARE_DROPS.has(best.itemId) ? RARE_DROP : 0);
}

/** What each weapon is made or improved with, the Blademasters' by ID and the Gunners'. */
export function readWeaponRecipes(eboot: Buffer, resolver: GameData["resolver"]) {
  const reader = new BinaryReader(eboot);
  const upgrade = equipmentUpgradeLayout(reader, resolver);
  const create = equipmentCreateLayout(reader, resolver);
  const materials = (at: number): Ingredient[] =>
    Array.from({ length: 4 }, (_, k) => ({
      itemId: reader.u16(at + k * 4),
      quantity: reader.u16(at + k * 4 + 2),
    })).filter((m) => m.itemId !== 0 && m.quantity !== 0);
  // The upgrade row of a weapon is what improving into it takes.
  const rows = ({ offset, count }: { offset: number; count: number }) =>
    Array.from({ length: count }, (_, id) =>
      id ? materials(offset + id * EQUIP_UPGRADE_ENTRY_SIZE) : [],
    );
  const recipes = { Blademaster: rows(upgrade.blademaster), Gunner: rows(upgrade.gunner) };
  for (const [family, sections] of Object.entries(CREATE_SECTIONS)) {
    for (const section of sections) {
      const { offset, count } = create[section];
      for (let i = 0; i < count; i++) {
        const at = offset + i * EQUIP_CREATE_ENTRY_SIZE;
        recipes[family as WeaponStats["family"]][reader.u16(at + 2)]?.push(...materials(at + 4));
      }
    }
  }
  return recipes;
}

const CREATE_SECTIONS = {
  Blademaster: [
    "greatSwordLongSword",
    "lanceGunlance",
    "swordAndShieldDualBlades",
    "hammerHuntingHorn",
    "ancientRustBlademaster",
  ],
  Gunner: ["lightBowgun", "heavyBowgun", "bow", "ancientRustGunner"],
} as const;

/** A u16 material per weapon, indexed as `encodeWeapons`' table. */
export function encodeMaterials(
  melee: number,
  weapons: number,
  recipes: Record<WeaponStats["family"], readonly (readonly Ingredient[])[]>,
  rarity: (itemId: number) => number,
): Buffer {
  const table = Buffer.alloc(weapons * 2);
  for (let k = 0; k < weapons; k++) {
    const recipe = k < melee ? recipes.Blademaster[k] : recipes.Gunner[k - melee];
    table.writeUInt16LE(boonMaterial(recipe ?? [], rarity), k * 2);
  }
  return table;
}

/** Boons a weapon of a raw rarity (shown as one more) can hold: Low, High and G Rank's. */
export const boonsFor = (rarity: number): number => (rarity < 3 ? 1 : rarity < 7 ? 2 : 3);

/**
 * A byte per weapon ID, the Blademasters' then the Gunners': the boons it can
 * hold, `WEAPON_ELEMENT`, and its raw rarity from bit 3.
 */
export function encodeWeapons(
  stats: readonly Pick<WeaponStats, "family" | "index" | "rarity" | "element">[],
  dual: ReadonlySet<number>,
): { table: Buffer; melee: number } {
  const count = (family: WeaponStats["family"]) =>
    1 + Math.max(0, ...stats.filter((w) => w.family === family).map((w) => w.index));
  const melee = count("Blademaster");
  const table = Buffer.alloc(melee + count("Gunner"));
  for (const w of stats) {
    const blade = w.family === "Blademaster";
    const element = w.element !== null || (blade && dual.has(w.index));
    table[(blade ? 0 : melee) + w.index] =
      boonsFor(w.rarity) | (element ? WEAPON_ELEMENT : 0) | (w.rarity << 3);
  }
  return { table, melee };
}

/** The attack method's first words, the `lui` and `lw` of the game object, then two more. */
const ATTACK = [
  0x27bdfff0,
  0xafbf000c,
  0xafb10008,
  0xafb00004,
  0x948501e6,
  0x00808821,
  null,
  null,
  0x90840028,
  0x24030001,
] as const;
/** The weapon getter's. */
const GETTER = [
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x908204e9, 0x00808021, 0x00003021, 0x24040005,
] as const;
const JR_RA = 0x03e00008;
/** `addiu $a1, $zero, 8`: the getter asked for affinity. */
const ASK_AFFINITY = 0x24050008;

/** The addresses and calls the boons' stats go through, or why not. */
export function findBoonSites(game: Pick<GameData, "eboot" | "gameTask">) {
  const { eboot, gameTask } = game;
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const end = segment.vaddr + segment.size;
  const at = (pc: number) =>
    pc >= segment.vaddr && pc + 4 <= end
      ? eboot.readUInt32LE(segment.offset + (pc - segment.vaddr))
      : 0;
  const only = (words: readonly (number | null)[]) => {
    const found: number[] = [];
    for (let pc = segment.vaddr; pc + words.length * 4 <= end; pc += 4) {
      if (words.every((w, k) => w === null || at(pc + k * 4) === w)) found.push(pc);
    }
    return found.length === 1 ? found[0]! : null;
  };
  const attack = only(ATTACK);
  const getter = only(GETTER);
  if (attack === null || getter === null) return "this EBOOT's weapon stats don't match";
  // The routine that raises an element follows the getter.
  let raise = getter;
  while (raise < getter + 0x800 && at(raise) !== JR_RA) raise += 4;
  raise += 8;
  if (at(raise) !== 0x27bdfff0) return "this EBOOT's element routine doesn't match";

  const vtables: number[] = [];
  for (let k = 0; k + 4 <= eboot.length; k += 4) {
    if (eboot.readUInt32LE(k) !== attack) continue;
    const address = segment.vaddr + (k - segment.offset);
    if (address >= segment.vaddr && address < end) vtables.push(address);
  }
  if (vtables.length === 0 || vtables.length > 8) return "this EBOOT's hunters don't match";

  const jal = (target: number) => (0x0c000000 | ((target >>> 2) & 0x3ffffff)) >>> 0;
  const calls: HookCall[] = [];
  const found = { affinity: 0, element: 0 };
  const take = (call: HookCall) => {
    calls.push(call);
    found[call.target === getter ? "affinity" : "element"] += 1;
  };
  for (let pc = segment.vaddr; pc + 8 <= end; pc += 4) {
    const word = at(pc);
    // Every call of the getter here is the menus', which ask it for affinity among the rest.
    if (word === jal(getter) || word === jal(raise)) {
      take({ call: pc, target: jumpTarget(word, pc) });
    }
  }
  const { buf } = gameTask.ovl.reader;
  const base = gameTask.ovl.loadBase;
  for (let o = 4; o + 8 <= buf.length; o += 4) {
    const word = buf.readUInt32LE(o);
    const asks =
      buf.readUInt32LE(o + 4) === ASK_AFFINITY || buf.readUInt32LE(o - 4) === ASK_AFFINITY;
    if ((word === jal(getter) && asks) || word === jal(raise)) {
      take({ call: base + o, target: jumpTarget(word, base + o), overlay: gameTask });
    }
  }
  if (found.affinity < 4 || found.element < 4) return "this disc's weapon stat calls don't match";

  const table = Buffer.alloc((vtables.length + 1) * 4);
  vtables.forEach((v, k) => table.writeUInt32LE(v, k * 4));
  return {
    externs: {
      rf_boon_attack: attack,
      rf_boon_getter: getter,
      rf_boon_raise: raise,
      rf_boon_game: luiLwAddress(at(attack + 24), at(attack + 28)),
    },
    vtables: table,
    calls,
  };
}

/** Everything the boons add to Weapon names' part, or why they can't be added. */
export function prepareBoons(game: GameData) {
  const sites = findBoonSites(game);
  if (typeof sites === "string") return sites;
  const dual = new Set(
    readDualAttributeWeapons(new BinaryReader(game.eboot), game.resolver)
      .filter((d) => d.attributes.some((a) => a.flag !== 0))
      .map((d) => d.weaponId),
  );
  const weapons = encodeWeapons(collectWeaponStats(game.eboot, game.resolver), dual);
  const items = findItemTable(game);
  if (!items) return "this EBOOT's item table can't be read";
  const rarity = (id: number) =>
    id < items.count ? game.eboot[items.base + id * ITEM_ENTRY_SIZE + 2]! : 0;
  const recipes = readWeaponRecipes(game.eboot, game.resolver);
  return {
    externs: { ...sites.externs, rf_boon_melee: weapons.melee },
    data: {
      rf_boon_vtables: sites.vtables,
      rf_boon_weapons: weapons.table,
      rf_boon_materials: encodeMaterials(weapons.melee, weapons.table.length, recipes, rarity),
    },
    calls: sites.calls,
  };
}
