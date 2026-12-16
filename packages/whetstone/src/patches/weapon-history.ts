/**
 * Weapon names (`smithy.weaponNames`): each quest cleared with a large monster
 * hunted is a notch on the weapon carried, with which monsters and how many,
 * kept through the Item Box's Arrange and Sort and the smithy's Improve
 * (`blob/weapon-history.c`). In the smithy's Improve Weapon, × on one with ten
 * notches asks Improve or Temper, which names it, which its card then shows, and gives it boons
 * (`blob/weapon-rite.c`). The calls it follows slots by are favorite
 * equipment's (`favorites.ts`), the smithy's the weapon tree's
 * (`weapon-tree.ts`) and the keyboard item sets' (`item-sets.ts`).
 */
import { WEAPON_HISTORY_OBJECTS } from "../blob/weapon-history-object.js";
import { decodeObjects } from "../blob/link.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import { prepareFavorites } from "./favorites.js";
import { prepareChefBubbles } from "./chef-bubble.js";
import type { HookCall } from "./game-hooks.js";
import { findKeyboard } from "./item-sets.js";
import { prepareBoons } from "./weapon-boon.js";
import { codeSegment, jumpTarget, luiLwAddress } from "./mips.js";
import { prepareWeaponTree } from "./weapon-tree.js";

/** emIDs the blob keeps counts of, as three words of bits. */
export function largeMonsterBits(
  quests: readonly { largeMonsters: readonly { monsterId: number }[] }[],
): [number, number, number] {
  const bits: [number, number, number] = [0, 0, 0];
  for (const quest of quests) {
    for (const { monsterId } of quest.largeMonsters) {
      if (monsterId <= 0 || monsterId >= 90) continue;
      const word = (monsterId >>> 5) as 0 | 1 | 2;
      bits[word] = (bits[word] | (1 << (monsterId & 31))) >>> 0;
    }
  }
  return bits;
}

/** The weapon card's call with its piece: `move $a0, $s0; move $a1, $s3; jal; move $a2, $v0`. */
const CARD_PIECE = [0x02002021, 0x02602821, null, 0x00403021] as const;
/** Then its name's: `lbu $a1, 1($s3); lhu $a2, 2($s3); jal name; lw $a0, object($v0)`. */
const CARD_NAME = [0x92650001, 0x96660002] as const;
const CARD_APART = 16;

/** The card's two calls in the EBOOT, and the name lookup's object; or why not. */
export function findWeaponCard(eboot: Buffer) {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const end = segment.vaddr + segment.size;
  const at = (pc: number) =>
    pc >= segment.vaddr && pc + 4 <= end
      ? eboot.readUInt32LE(segment.offset + (pc - segment.vaddr))
      : 0;
  const jal = (w: number) => w >>> 26 === 3;
  const found: { piece: number; name: number }[] = [];
  for (let pc = segment.vaddr; pc + 16 <= end; pc += 4) {
    if (!CARD_PIECE.every((w, k) => (w == null ? jal(at(pc + k * 4)) : at(pc + k * 4) === w))) {
      continue;
    }
    for (let k = 4; k < CARD_APART; k++) {
      const name = pc + k * 4;
      if (at(name) !== CARD_NAME[0] || at(name + 4) !== CARD_NAME[1] || !jal(at(name + 8))) {
        continue;
      }
      // lui $v0 before the two loads, lw $a0 in the call's delay slot.
      if (at(name - 4) >>> 16 === 0x3c02 && at(name + 12) >>> 16 === 0x8c44) {
        found.push({ piece: pc + 8, name: name + 8 });
      }
    }
  }
  if (found.length !== 1) return "this EBOOT's weapon card doesn't match";
  const [{ piece, name }] = found as [{ piece: number; name: number }];
  return {
    externs: {
      rf_card_piece: jumpTarget(at(piece), piece),
      rf_card_name: jumpTarget(at(name), name),
      rf_card_name_object: luiLwAddress(at(name - 12), at(name + 4)),
    },
    calls: [
      { call: piece, target: jumpTarget(at(piece), piece) },
      { call: name, target: jumpTarget(at(name), name) },
    ],
  };
}

/** Equipment Details' call of the card: `li $a2, 8; li $a3, 0x28; move $t1; jal; li $t2, 1`. */
const DETAIL_CARD = [0x24060008, 0x24070028, 0x00004821, null, 0x240a0001] as const;
/** And its list's name lookup: `lbu $a1, 0x4e9($s7); lhu $a2, 0x4ea($s7); jal`. */
const DETAIL_LIST = [0x92e504e9, 0x96e604ea, null] as const;

/** Equipment Details' two calls in the EBOOT, or why not. */
export function findEquipmentDetails(eboot: Buffer) {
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
      const same = words.every((w, k) =>
        w === null ? at(pc + k * 4) >>> 26 === 3 : at(pc + k * 4) === w,
      );
      if (same) found.push(pc + words.indexOf(null) * 4);
    }
    return found.length === 1 ? found[0]! : null;
  };
  const card = only(DETAIL_CARD);
  const list = only(DETAIL_LIST);
  if (card === null || list === null) return "this EBOOT's Equipment Details doesn't match";
  return {
    card: { call: card, target: jumpTarget(at(card), card) },
    list: { call: list, target: jumpTarget(at(list), list) },
  };
}

/**
 * The smith's part of `lobby_task`: their check by person (3), which the town
 * asks for a speech bubble, and the talk whose message the smithy shows.
 */
export function findSmith(lobbyTask: LoadedOverlay, smithy: number) {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const end = base + code.length;
  const at = (pc: number) => (pc >= base && pc + 4 <= end ? code.readUInt32LE(pc - base) : 0);
  const mismatch = "this game's smith doesn't match";
  const jal = (pc: number) => at(pc) >>> 26 === 3;

  // `addiu $sp; sw $ra; lbu $v1, 0x480($a1); li $v0, 0x20`: the checks by person.
  const heads = [0x27bdfff0, 0xafbf000c, 0x90a30480, 0x24020020];
  let check: HookCall | null = null;
  for (let pc = base; pc < end && !check; pc += 4) {
    if (!heads.every((w, k) => at(pc + k * 4) === w)) continue;
    for (let k = pc; k < pc + 0x140; k += 4) {
      // `li $v0, 3; beq $v1, $v0, case`, the case a `jal` of the check.
      if (at(k) !== 0x24020003 || at(k + 4) >>> 16 !== 0x1062) continue;
      const to = k + 8 + ((at(k + 4) << 16) >> 14);
      if (jal(to)) check = { call: to, target: jumpTarget(at(to), to), overlay: lobbyTask };
    }
  }
  // In the smithy's task: `lui $v0; lw $a1, 4($s0); jal begin; lw $a0, talk($v0)`.
  let talk = 0;
  for (let pc = smithy; pc < smithy + 0x100 && !talk; pc += 4) {
    if (at(pc) === 0x8e050004 && jal(pc + 4) && at(pc + 8) >>> 16 === 0x8c44) {
      talk = luiLwAddress(at(pc - 4), at(pc + 8));
    }
  }
  const chefs = prepareChefBubbles(lobbyTask);
  if (!check || !talk || typeof chefs === "string") return mismatch;
  return {
    externs: {
      rf_talk: talk,
      rf_smith_check: check.target,
      rf_smith_mark: chefs.externs.rf_chef_mark!,
    },
    calls: [check],
  };
}

export const weaponHistory: LoaderFeature = {
  title: "Weapon names",
  on: (settings) => settings["smithy.weaponNames"],
  prepare: ({ game }) => {
    const eboot = game.eboot;
    if (!eboot) return "the EBOOT wasn't loaded";
    const boxes = prepareFavorites(game.lobbyTask);
    if (typeof boxes === "string") return boxes;
    const smithy = prepareWeaponTree(game);
    if (typeof smithy === "string") return smithy;
    const keyboard = findKeyboard(game.lobbyTask, eboot);
    if (typeof keyboard === "string") return keyboard;
    const card = findWeaponCard(eboot);
    if (typeof card === "string") return card;
    const details = findEquipmentDetails(eboot);
    if (typeof details === "string") return details;
    const smith = findSmith(game.lobbyTask, smithy.externs.rf_tree_smithy!);
    if (typeof smith === "string") return smith;
    const boons = prepareBoons(game);
    if (typeof boons === "string") return boons;
    // Favorites' calls, in its order: the fourth swaps, the fifth and sixth sort.
    const [swap, apply, preview] = [boxes.calls[3]!, boxes.calls[4]!, boxes.calls[5]!];
    // The tree's: the task's, then its draw and the draw over it.
    const [task, draw, drawOver] = smithy.calls;
    const [large0, large1, large2] = largeMonsterBits(game.quests.map((q) => q.parsed));
    const { rf_tree_smithy, rf_tree_draw, rf_tree_draw_over } = smithy.externs;
    // The tree's, which the windows are drawn with too.
    const shared = Object.fromEntries(
      [
        "title_bar",
        "trigger",
        "pad",
        "sfx",
        "hud",
        "frame",
        "zenny",
        "pages",
        "rarity_colour",
        "material",
      ].map((name) => [`rf_tree_${name}`, smithy.externs[`rf_tree_${name}`]!]),
    );
    return {
      objects: decodeObjects(WEAPON_HISTORY_OBJECTS),
      externs: {
        rf_history_swap: swap.target,
        rf_history_sorted: apply.target,
        rf_history_large0: large0,
        rf_history_large1: large1,
        rf_history_large2: large2,
        rf_tree_smithy: rf_tree_smithy!,
        rf_tree_draw: rf_tree_draw!,
        rf_tree_draw_over: rf_tree_draw_over!,
        ...shared,
        rf_equipment_icon: smithy.externs.rf_equipment_icon!,
        ...keyboard,
        ...card.externs,
        ...boons.externs,
        ...smith.externs,
        rf_card_window: details.card.target,
      },
      data: boons.data,
      // Those another feature already has are left out.
      calls: [
        { ...apply, site: "rf_history_site" },
        preview,
        swap,
        task!,
        draw!,
        drawOver!,
        ...card.calls,
        details.card,
        { ...details.list, site: "rf_card_list_site" },
        ...smith.calls,
        ...boons.calls,
      ],
      report: {
        title: "Weapon names",
        notes: [
          "A weapon with ten hunts of its rank or higher can be named at the smithy (Temper, when it's picked in Improve Weapon), and its info card shows the name. It can also take boons: a material it's made from and zenny for a little attack, affinity or element.",
        ],
        lines: [],
        summary: "Weapon names: naming and boons at the smithy's Improve Weapon",
      },
    };
  },
};
