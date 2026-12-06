/**
 * More gear at the weapon merchant (`smithy.merchantGear`): armor and weapons
 * made from monsters well behind the hunter, for four times their list price
 * (eight times the smithy's fee), as the story goes on. Which pieces, and what
 * each waits for, is `game/merchant-stock.ts`; the blob code is
 * `blob/merchant-gear.c`, on hook 8.
 *
 * What the game does (EU addresses; US, JP and FUC have the same code
 * elsewhere):
 *
 * - The merchant's screen builds its rows (`lobby_task` 0x09AA03E0) from a
 *   list of (category, ID) pairs ending in 0xFFFF (`mhfu-extract`
 *   `shops/equipment.ts`), which one of two getters picks by how far the story
 *   is: `weapons(shop)` (0x09AA17F0) or `armor(shop)` (0x09AA1880, by sex too),
 *   each by `story(town, step)` (`game_sub` 0x09C19080) for steps 6, 4 and 2.
 * - A row is 16 bytes in a buffer of 1,261, as many entries as the builder
 *   reads. It keeps the row's price, `price(save, category, id)` (EBOOT
 *   0x0885CB98: the piece's record's, twice the smithy's fee), and buying takes
 *   that off the zenny (0x09AA13BC), so this one call sets both. Selling reads
 *   the price elsewhere and is left alone. The blob tells this call by its site.
 * - The story's steps 2 to 6 pass once the Village's urgent of that star is
 *   cleared (10104, 10203, 10302, 10401, 10501), or by Hunter Rank.
 *   `cleared(save, quest)` (EBOOT 0x0884FE80) is what High Rank's gates ask.
 */
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { displayRarity } from "mhfu-extract/src/emit/common.js";
import {
  ARMOR_CATEGORY,
  EQUIPMENT_CATEGORY,
  findEquipmentStore,
  storeEntries,
} from "mhfu-extract/src/shops/equipment.js";
import { readGatheringItems } from "mhfu-extract/src/quests/gathering.js";
import { parseQuest } from "mhfu-extract/src/quests/parser.js";
import { ARMOR_SLOTS } from "mhfu-extract/src/tables/armor.js";
import {
  invertUpgradeTree,
  readEquipmentCreate,
  readEquipmentUpgrade,
  type CraftMaterial,
  type EquipUpgradeEntry,
} from "mhfu-extract/src/tables/recipes.js";
import type { TableAddressResolver } from "mhfu-extract/src/tables/resolver.js";
import { decodeObjects } from "../blob/link.js";
import { MERCHANT_GEAR_OBJECTS } from "../blob/merchant-gear-object.js";
import type { Edits } from "../edits.js";
import { readArmorPieces } from "../game/armor.js";
import { findItemTable } from "../game/item-table.js";
import type { GameData, LoadedOverlay } from "../game/load.js";
import {
  merchantStock,
  type Gathered,
  type Gear,
  type StockEntry,
} from "../game/merchant-stock.js";
import { readMonsterDrops } from "../game/monster-rewards.js";
import { questTier } from "../game/tiers.js";
import { collectWeaponStats } from "../game/weapons.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { tableName } from "../names.js";
import type { Report } from "../report.js";
import { jalTo, jumpTarget, op } from "./mips.js";
import { readItemValues } from "./pact-pool.js";

const MELEE = [
  "greatSwordLongSword",
  "lanceGunlance",
  "swordAndShieldDualBlades",
  "hammerHuntingHorn",
] as const;
const RANGED = ["lightBowgun", "heavyBowgun", "bow"] as const;

const items = (craft: readonly CraftMaterial[]) =>
  craft.filter((c) => c.itemId && c.quantity).map((c) => c.itemId);

/** Every way to a weapon: made from scratch, or from a weapon it improves from. */
export function weaponRoutes(
  create: ReadonlyMap<number, number[][]>,
  upgrade: readonly EquipUpgradeEntry[],
): (id: number) => number[][] {
  const sources = invertUpgradeTree([...upgrade]);
  const done = new Map<number, number[][]>();
  const routes = (id: number, seen: Set<number>): number[][] => {
    const known = done.get(id);
    if (known) return known;
    if (seen.has(id)) return [];
    seen.add(id);
    const out = [...(create.get(id) ?? [])];
    const own = items(upgrade[id]?.craft ?? []);
    for (const from of sources.get(id) ?? []) {
      for (const route of routes(from, seen)) out.push([...new Set([...route, ...own])]);
    }
    seen.delete(id);
    done.set(id, out);
    return out;
  };
  return (id) => routes(id, new Set());
}

/** Every piece of equipment with how it's made. */
export function readGear(eboot: Buffer, resolver: TableAddressResolver | undefined): Gear[] {
  const reader = new BinaryReader(eboot);
  const create = readEquipmentCreate(reader, resolver);
  const upgrade = readEquipmentUpgrade(reader, resolver);
  const made = (sections: readonly (keyof typeof create)[]) => {
    const out = new Map<number, number[][]>();
    for (const s of sections)
      for (const e of create[s]) {
        const route = items(e.craft);
        if (route.length) out.set(e.equipId, [...(out.get(e.equipId) ?? []), route]);
      }
    return out;
  };
  const melee = weaponRoutes(made(MELEE), upgrade.blademaster);
  const ranged = weaponRoutes(made(RANGED), upgrade.gunner);
  const weapons = collectWeaponStats(eboot, resolver).map((w) => {
    const blade = w.family === "Blademaster";
    return {
      category: blade ? EQUIPMENT_CATEGORY.blademaster : EQUIPMENT_CATEGORY.gunner,
      id: w.index,
      rarity: displayRarity(w.rarity),
      routes: (blade ? melee : ranged)(w.index),
    };
  });
  const armor = new Map(ARMOR_SLOTS.map((s) => [s, made([s])]));
  const pieces = readArmorPieces(eboot, resolver).map((p) => ({
    category: ARMOR_CATEGORY[p.slot],
    id: p.index,
    rarity: displayRarity(p.rarity),
    routes: armor.get(p.slot)!.get(p.index) ?? [],
  }));
  return [...pieces, ...weapons];
}

/** Materials that are tickets or coins: gear taking one stays off sale. */
const SPECIAL_NAME = /Coin|Ticket|Tckt|Tkt/;
/** The rows the merchant's screen has room for, the list's end among them. */
const ROWS = 1261;

/** What each rank's Village and Guild quests give at their gathering points. */
function readGathered(game: GameData, edits: Edits): Gathered {
  const out = { low: new Set<number>(), high: new Set<number>() };
  for (const quest of game.quests) {
    const band = questTier(quest.parsed)?.band;
    if (band !== "low" && band !== "high") continue;
    const payload = edits.questNow(quest);
    for (const id of readGatheringItems(payload, parseQuest(payload)).items) {
      if (id) out[band].add(id);
    }
  }
  return out;
}

/** The stock the disc's recipes and drops give, without what the merchant already sells. */
export function readMerchantStock(game: GameData, edits: Edits): StockEntry[] | string {
  const lobby = parseOvl(edits.dataFileNow(game.lobbyTask.index));
  const store = findEquipmentStore(lobby);
  if (!store) return "this game's weapon merchant wasn't found";
  const table = findItemTable(game);
  if (!table) return "this disc's item table couldn't be read";
  const sold = new Set(storeEntries(store).map((e) => `${e.category}:${e.id}`));
  const eboot = edits.eboot();
  const values = readItemValues(eboot, table);
  const special = (id: number) =>
    !values.get(id)?.price || SPECIAL_NAME.test(tableName("ItemID", id) ?? "");
  const gear = readGear(eboot, game.resolver).filter((g) => !sold.has(`${g.category}:${g.id}`));
  const drops = readMonsterDrops(game, edits);
  const stock = merchantStock(gear, drops, readGathered(game, edits), special);
  // The most the longest list the merchant has leaves room for.
  const longest = Math.max(...store.lists.map((l) => l.entries.length));
  return stock.length + longest < ROWS ? stock : "there's more gear than the merchant's list holds";
}

/** `rf_merchant_stock` (`blob/merchant-gear.c`): u16 count, u16 0, then u16 ID, u8 category, u8 gate. */
export function encodeStock(stock: readonly StockEntry[]): Buffer {
  const out = Buffer.alloc(4 + stock.length * 4);
  out.writeUInt16LE(stock.length, 0);
  stock.forEach(({ category, id, gate }, k) => {
    out.writeUInt16LE(id, 4 + k * 4);
    out.writeUInt8(category, 6 + k * 4);
    out.writeUInt8(gate, 7 + k * 4);
  });
  return out;
}

/** `addiu $sp, -0x10; sw $ra; lui; lw; jal story; addiu $a1, 6; andi $v1; addiu $v0, 1`. */
const WEAPONS_WORDS = [
  0x27bdfff0,
  0xafbf000c,
  null,
  null,
  null,
  0x24050006,
  0x304300ff,
  0x24020001,
] as const;
/** The same, keeping the shop in `$s0`. */
const ARMOR_WORDS = [
  0x27bdfff0,
  0xafbf000c,
  0xafb00008,
  0x00808021,
  null,
  null,
  null,
  0x24050006,
] as const;
/** `lbu $a1, 0x25($sp); lhu $a2, 0x26($sp); jal price; lw $a0; sw $v0, 0($s4)`. */
const PRICE_WORDS = [0x93a50025, 0x97a60026, null, null, 0xae820000] as const;
/** `slti $v1, $s2, 1261`: the entries the builder reads. */
const ROWS_WORD = 0x2a430000 | ROWS;
/** `addiu $a1, $zero, 10104`: `game_sub`'s asking whether the 2★ urgent is cleared. */
const URGENT_WORD = 0x24050000 | 10104;

export function prepareMerchantGear(
  lobbyTask: LoadedOverlay,
  gameSub: LoadedOverlay,
): { externs: Record<string, number>; calls: LoaderCall[] } | string {
  const mismatch = "this game's weapon merchant doesn't match";
  const read = ({ ovl }: LoadedOverlay) => {
    const base = ovl.loadBase;
    const code = ovl.reader.buf;
    const end = base + code.length;
    const at = (vaddr: number) =>
      vaddr >= base && vaddr + 4 <= end ? code.readUInt32LE(vaddr - base) : 0;
    const find = (words: readonly (number | null)[]) => {
      const out: number[] = [];
      for (let pc = base; pc + words.length * 4 <= end; pc += 4) {
        if (words.every((w, k) => w == null || at(pc + k * 4) === w)) out.push(pc);
      }
      return out;
    };
    /** The address a `lui` and the `lw` after it read. */
    const global = (lui: number, lw: number) => ((at(lui) << 16) + ((at(lw) << 16) >> 16)) >>> 0;
    return { base, end, at, find, global };
  };
  const lobby = read(lobbyTask);
  const weapons = lobby.find(WEAPONS_WORDS);
  const armor = lobby.find(ARMOR_WORDS);
  const prices = lobby.find(PRICE_WORDS);
  if (weapons.length !== 1 || armor.length !== 1 || prices.length !== 1) return mismatch;
  if (lobby.find([ROWS_WORD]).length === 0) return mismatch;
  const priceCall = prices[0]! + 8;
  if (op(lobby.at(priceCall)) !== 3) return mismatch;
  const price = jumpTarget(lobby.at(priceCall), priceCall);

  const calls: LoaderCall[] = [];
  for (const getter of [weapons[0]!, armor[0]!]) {
    const callers = lobby.find([jalTo(getter)]);
    if (callers.length !== 1) return mismatch;
    calls.push({ call: callers[0]!, target: getter, overlay: lobbyTask });
  }
  // Told by its site: other calls of the routine aren't the merchant's rows.
  calls.push({
    call: priceCall,
    target: price,
    overlay: lobbyTask,
    site: "rf_merchant_price_site",
  });

  const story = jumpTarget(lobby.at(weapons[0]! + 16), weapons[0]! + 16);
  const town = lobby.global(weapons[0]! + 8, weapons[0]! + 12);

  const sub = read(gameSub);
  const asks = new Set(
    sub.find([null, null, null, URGENT_WORD]).flatMap((pc) => {
      if (op(sub.at(pc + 8)) !== 3 || sub.at(pc) >>> 16 !== 0x3c02) return [];
      return [`${jumpTarget(sub.at(pc + 8), pc + 8)}:${sub.global(pc, pc + 4)}`];
    }),
  );
  if (asks.size !== 1) return mismatch;
  const [cleared, save] = [...asks][0]!.split(":").map(Number) as [number, number];

  return {
    externs: {
      rf_merchant_weapons: weapons[0]!,
      rf_merchant_armor: armor[0]!,
      rf_merchant_price: price,
      rf_merchant_story: story,
      rf_merchant_town: town,
      rf_merchant_cleared: cleared,
      rf_merchant_save: save,
    },
    calls,
  };
}

export const merchantGearObjects = () => decodeObjects(MERCHANT_GEAR_OBJECTS);

export const merchantGearReport = (stock: readonly StockEntry[]): Report => ({
  title: "Merchant sells more gear",
  notes: [
    "The weapon merchant also sells Low and High Rank gear from monsters well behind you, " +
      "for four times its list price. More arrives as you clear urgent quests.",
    "Nothing made from the toughest monsters, tickets or coins is sold, and nothing of G Rank.",
  ],
  lines: [],
  summary: `Merchant sells more gear: ${stock.length} more weapons and pieces, as you progress`,
});

export const merchantGear: LoaderFeature = {
  title: "Merchant sells more gear",
  on: (settings) => settings["smithy.merchantGear"],
  prepare: ({ game, edits }) => {
    const found = prepareMerchantGear(game.lobbyTask, game.gameSub);
    if (typeof found === "string") return found;
    const stock = readMerchantStock(game, edits);
    if (typeof stock === "string") return stock;
    return {
      ...found,
      objects: merchantGearObjects(),
      data: { rf_merchant_stock: encodeStock(stock) },
      report: merchantGearReport(stock),
    };
  },
};
