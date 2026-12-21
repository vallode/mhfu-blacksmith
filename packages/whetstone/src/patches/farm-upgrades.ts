/**
 * Farm upgrades (`farm.upgrades`): the farm's Renovate list (Pokke Points,
 * at the farm's Felyne) gets two rows, the Seed Shed and the Fertilizer
 * Shed. With the Seed Shed built the farm's restock after a quest replants
 * the field's emptied rows (Harvest all, `blob/harvest.c`, leaves them bare:
 * a row replanted at once couldn't be dug up for another crop), and with the
 * Fertilizer Shed it refertilizes them. The Fertilizer Shed is listed locked until the Seed
 * Shed is built, and neither is listed when Harvest all isn't on the disc or
 * found no Item Box stock, as they'd do nothing. The blob code is `blob/farm-upgrades.c`, on calls of
 * hook 8; this finds them per disc.
 *
 * What the game does (`lobby_task`, EU addresses; US, JP and FUC have the
 * same code elsewhere):
 *
 * - The Renovate menu's object: `+3` (s8) a locked mode, which lists 8 rows
 *   of status 2 and buys nothing; `+0xA` (u16) its pages, `(count + 7) / 8`;
 *   `+0xC` the cursor's row, over all pages; `+0x10` the rows' count; the
 *   rows from `+0x1C`, 12 bytes each, `{ u32 price, u32 status, u16 kind }`,
 *   room for 27. Status 0 can be bought, 1 is short of Pokke Points, 2 is
 *   locked and 3 is done.
 * - The builder (EU 0x09A64840, `build(menu)`, called when the menu opens
 *   and again after each purchase) walks a list of kinds (u16s, EU 0x09B02E78,
 *   to 0xFFFF) and switches on each (27 kinds); a row is made by one of three
 *   helpers, `(menu, row, kind)`: one sets the kind's price and status 0, or
 *   1 when the points are short (EU 0x09A659E8), one status 2, one status 3
 *   (EU 0x09A65A78). The price comes from a table by kind (EU 0x09B02E08),
 *   4 bytes each `{ u8 icon, u8 colour, u16 price }`; the icon is the item
 *   icons' (255: drawn otherwise), as the list draws it.
 * - The kinds: 2, 3 Field Row+1, +2; 5, 6 Fishing Pier+1, +2; 7 Casting
 *   Machine; 9-12 Mining Point+1 to +4; 13 Mining Bomb; 15-18 Insect
 *   Thicket+1 to +4; 19 Bug Tree; 20-22 Mushroom Tree; 23-25 Bee Hive;
 *   26 Trenya's Boat. 0, 1, 4, 8 and 14 (a dash, then "Field Row", "Fishing
 *   Pier", "Mining Point" and "Insect Thicket": what a farm starts with) are
 *   never listed: the builder makes no row for them and the purchase does
 *   nothing for them.
 * - The purchase (EU 0x09A65578, `buy(menu)`, after the confirmation)
 *   takes the cursor's row's price from the points, then switches on its
 *   kind: a level up in the farm's bytes (`+0` to `+5`) or a bit in its `+6`
 *   (1 Casting Machine, 2 Mining Bomb, 4 Bug Tree, 8 Trenya's Boat; nothing
 *   else in the game reads the others).
 * - The list's text: `text(object, table, id)` (EU 0x09A7B720) through a
 *   wrapper a table, `move $a2, $a1; j text; li $a1, table`: table 1 the
 *   kinds' names (one call, EU 0x09A66DC4), 2 their descriptions (one call,
 *   EU 0x09A670BC), lines split by '\n'.
 *
 * - Only the Renovate menu reads the price table (its row helpers, the list
 *   and the description box): nothing in the EBOOT or `game_task` does, so
 *   the sheds' kinds keep their icons and prices there.
 *
 * Hook 8 takes the builder's two calls, the purchase's and the two text
 * calls, and the quest end's restock of the farm (`game_task`, the village
 * roll's third call: `findVillageRoll`).
 */
import { decodeObjects } from "../blob/link.js";
import { FARM_UPGRADES_OBJECTS } from "../blob/farm-upgrades-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { codeWordsOr0, hiLo, jumpTarget, op, rt } from "./mips.js";
import { findVillageRoll } from "./stay-in-bed.js";

/** The farm's offset in the save, as `ori $at, $at, 0xa238` (after `lui $at, 6`). */
const FARM_ORI = 0x3421a238;
const FARM = 0x6a238;
/** In the purchase, near the farm's address: `lb $v1, 3($a0)`, the menu's locked mode. */
const BUY_LOCKED = 0x80830003;
const BUY_WORDS = 12;
/** In the builder: `lhu $s2, order($v0)` after its `lui`, then `ori $v0, $zero, 0xffff`, the list's end. */
const ORDER_END = 0x3402ffff;
/** The row helpers' `sh $a2, 8($a1)`: the row's kind. */
const ROW_KIND = 0xa4a60008;
/** The open helper's first words: `addiu $sp, $sp, -16; andi $v0, $a2, 0xffff`. */
const OPEN_WORDS = [0x27bdfff0, 0x30c2ffff] as const;
/** The done helper's: `andi $v1, $a2, 0xffff`, then `li $v1, 3; sw $a0, 0($a1); jr $ra; sw $v1, 4($a1)`. */
const DONE_FIRST = 0x30c3ffff;
const DONE_TAIL = [0x24030003, 0xaca40000, 0x03e00008, 0xaca30004] as const;
/** A text wrapper: `move $a2, $a1; j text; li $a1, table`. */
const WRAPPER_FIRST = 0x00a03021;
const NAMES = 1;
const ABOUT = 2;

export interface FarmUpgrades {
  externs: Record<string, number>;
  calls: LoaderCall[];
}

/** The function `pc` is in: back to its `addiu $sp, $sp, -n`. */
function start(at: (pc: number) => number, base: number, pc: number): number {
  while (pc > base && (at(pc) >>> 16 !== 0x27bd || !(at(pc) & 0x8000))) pc -= 4;
  return pc;
}

/** The farm's Renovate menu in `lobby_task` and the quest end's restock; or why not. */
export function prepareFarmUpgrades(
  lobbyTask: LoadedOverlay,
  gameTask: LoadedOverlay,
): FarmUpgrades | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const end = base + (code.length & ~3);
  const at = codeWordsOr0(code, base);
  const calls = (target: number) => {
    const found: number[] = [];
    for (let pc = base; pc < end; pc += 4) {
      if (op(at(pc)) === 3 && jumpTarget(at(pc), pc) === target) found.push(pc);
    }
    return found;
  };

  const buys: number[] = [];
  const orders: number[] = [];
  const opens: number[] = [];
  const dones: number[] = [];
  const wrappers: number[] = [];
  for (let pc = base; pc < end; pc += 4) {
    const w = at(pc);
    if (w === BUY_LOCKED) {
      for (let k = 1; k <= BUY_WORDS; k++) {
        if (at(pc - k * 4) === FARM_ORI) {
          buys.push(start(at, base, pc));
          break;
        }
      }
    }
    if (
      w === ORDER_END &&
      op(at(pc - 4)) === 0x25 &&
      rt(at(pc - 4)) === 18 &&
      op(at(pc - 8)) === 0x0f
    ) {
      orders.push(pc);
    }
    if (w === OPEN_WORDS[0] && at(pc + 4) === OPEN_WORDS[1]) {
      if ([2, 3, 4, 5, 6, 7].some((k) => at(pc + k * 4) === ROW_KIND)) opens.push(pc);
    }
    if (
      w === DONE_FIRST &&
      at(pc + 16) === ROW_KIND &&
      DONE_TAIL.every((d, k) => at(pc + 28 + k * 4) === d)
    ) {
      dones.push(pc);
    }
    if (
      w === WRAPPER_FIRST &&
      op(at(pc + 4)) === 2 &&
      at(pc + 8) === (0x24050000 | NAMES) &&
      at(pc + 16) === WRAPPER_FIRST &&
      op(at(pc + 20)) === 2 &&
      jumpTarget(at(pc + 20), pc + 20) === jumpTarget(at(pc + 4), pc + 4) &&
      at(pc + 24) === (0x24050000 | ABOUT)
    ) {
      wrappers.push(pc);
    }
  }
  if (
    buys.length !== 1 ||
    orders.length !== 1 ||
    opens.length !== 1 ||
    dones.length !== 1 ||
    wrappers.length !== 1
  ) {
    return "this game's Renovate menu doesn't match";
  }
  const buy = buys[0]!;
  const build = start(at, base, orders[0]!);
  const open = opens[0]!;
  // The open helper's price table, `lui $v0, hi; addiu $v0, $v0, lo`, read at a kind's +2.
  let icons = 0;
  for (let pc = open; pc < open + 0x20 && !icons; pc += 4) {
    const hi = at(pc);
    const lo = at(pc + 4);
    if (op(hi) === 0x0f && op(lo) === 0x09 && rt(lo) === rt(hi)) icons = hiLo(hi, lo) - 2;
  }
  const name = wrappers[0]!;
  const about = name + 16;
  const builds = calls(build);
  const bought = calls(buy);
  const named = calls(name);
  const told = calls(about);
  if (
    !icons ||
    builds.length !== 2 ||
    bought.length !== 1 ||
    named.length !== 1 ||
    told.length !== 1
  ) {
    return "this game's Renovate menu doesn't match";
  }
  const village = findVillageRoll(gameTask);
  if (typeof village === "string") return village;

  const lobby = (call: number, target: number): LoaderCall => ({
    call,
    target,
    overlay: lobbyTask,
  });
  return {
    externs: {
      rf_farm: FARM,
      rf_renovate_build: build,
      rf_renovate_buy: buy,
      rf_renovate_name: name,
      rf_renovate_about: about,
      rf_renovate_open: open,
      rf_renovate_done: dones[0]!,
      rf_renovate_icons: icons,
      rf_farm_restock: village.farm,
    },
    calls: [
      ...builds.map((call) => lobby(call, build)),
      lobby(bought[0]!, buy),
      lobby(named[0]!, name),
      lobby(told[0]!, about),
      { call: village.farmCall, target: village.farm, overlay: gameTask },
    ],
  };
}

export const farmUpgradesObjects = () => decodeObjects(FARM_UPGRADES_OBJECTS);

export const farmUpgrades: LoaderFeature = {
  title: "Farm upgrades",
  on: (settings) => settings["farm.upgrades"] && settings["farm.harvestAll"],
  prepare: ({ game }) => {
    const found = prepareFarmUpgrades(game.lobbyTask, game.gameTask);
    if (typeof found === "string") return found;
    return {
      ...found,
      objects: farmUpgradesObjects(),
      report: {
        title: "Farm upgrades",
        notes: [
          "The farm's Renovate list gets a Seed Shed (1500 pts) and a Fertilizer Shed (2500 pts). With the Seed Shed, the farm's restock after each quest replants each emptied field row with its last seed from the Item Box; with the Fertilizer Shed, each replanted row gets its last fertilizer from the box too.",
        ],
        lines: [],
        summary: "Farm upgrades: Seed Shed and Fertilizer Shed",
      },
    };
  },
};
