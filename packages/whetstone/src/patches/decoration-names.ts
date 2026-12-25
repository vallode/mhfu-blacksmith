/**
 * Decoration names (`smithy.decorationNames`): SELECT in the smithy's
 * decoration lists (Create, Attach and Remove Decoration) shows each
 * decoration by the skill it gives, "Attack +1" for an Attack Jewel, and
 * SELECT again by its name, as P3rd's smithy does. The choice is kept in the
 * save. The blob code is `blob/decoration-names.c`, on the weapon tree's calls
 * of hook 8 (the smithy's task and its frame's two draws); this finds the
 * rest per disc.
 *
 * What the game does (EU addresses; US, JP and FUC have the same code
 * elsewhere):
 *
 * - The smithy's object (EU 0x09B10000) has the Decorations screen when its
 *   `+0x23` is 3, and draws a list when its `+0x29` is 3 (4 is the
 *   equipment box Attach and Remove pick a piece from first). Each of the
 *   screen's three list builders (in `lobby_task`, EU 0x09AA72C8, 0x09AA7630,
 *   0x09AA77F0) writes 16-byte rows at `*(object + 0x10)`, `+0x48` of them:
 *   the name's pointer at `+4`, from the item's name (`name(save, item)`, EU
 *   0x08851528), and the item at `+0xC`. The list's draw reads the pointer
 *   each frame.
 * - `skills(_, item)` (EU 0x0885E834) is a decoration's skills record: the
 *   item record's u16 at `+22` indexes 16-byte records (EU 0x089779D4), 0 for
 *   an item that isn't a decoration. A record's skills are (u8 tree, s8
 *   points) pairs from `+8`, the one the decoration is named for first.
 * - A skill tree's name is text group 0's (`text(save, id)`, EU 0x0885151C),
 *   by a table of u16 text IDs indexed by tree (EU 0x089ACC70), as the
 *   equipment card's skill lines read it (EU 0x08823060).
 */
import { decodeObjects } from "../blob/link.js";
import { DECORATION_NAMES_OBJECTS } from "../blob/decoration-names-object.js";
import type { GameData } from "../game/load.js";
import type { HookCall } from "./game-hooks.js";
import type { LoaderFeature } from "../mods.js";
import {
  codeSegment,
  codeWordsOr0,
  jalTo,
  findUnique,
  jumpTarget,
  masked,
  maskImmediates,
  segmentWords,
  signed16,
} from "./mips.js";
import { prepareWeaponTree } from "./weapon-tree.js";

/** `skills(_, item)`, whole (EU 0x0885E834), masked: the item record's index, then the record. */
export const SKILLS_CODE = [
  0x30a3ffff, 0x00031040, 0x00431021, 0x000218c0, 0x3c02089a, 0x2442d1ae, 0x00431021, 0x94420000,
  0x54400003, 0x00021900, 0x10000004, 0x00001021, 0x3c020897, 0x244279d4, 0x00431021, 0x03e00008,
];
/** Its records' `lui`/`addiu`. */
const SKILLS_LUI = 12;
/**
 * A skill line's tree name on the equipment card (EU 0x08823050), masked:
 * the skill's pair from the record, then `lui $v0; sll $v1, $v1, 1;
 * addiu $v0, names; addu; lhu $a1, 0($v0); lui $v0; jal text; lw $a0,
 * save($v0)`. Other cards' lines read other tables the same way.
 */
export const TREE_NAME_CODE = [
  0x00121043, 0x00021100, 0x02021021, 0x7c029e20, 0x3c02089b, 0x00031840, 0x2442cc70, 0x00431021,
  0x94450000, 0x3c02089d, 0x0e214547, 0x8c44c438,
];
const TREE_NAME_LUI = 4;
const TREE_NAME_JAL = 10;
/** Text group 0's stub: `move $a2, $a1; j text; move $a1, $zero`, the one before items'. */
const GROUP_0 = [0x00a03021, null, 0x00002821] as const;
const STUB_BYTES = 12;

/** The routines and tables the blob reads, by extern, or why not. */
export function findDecorationNames(
  eboot: Buffer,
  itemName: number,
): Record<string, number> | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const at = segmentWords(eboot, segment);
  const [skills, line] = findUnique(
    eboot,
    segment,
    [masked(SKILLS_CODE), masked(TREE_NAME_CODE)],
    maskImmediates,
  );
  if (skills == null) return "this game's decoration skills don't match";
  const address = (lui: number, low: number) =>
    ((at(lui) & 0xffff) * 0x10000 + signed16(at(low) & 0xffff)) >>> 0;
  const text = itemName - STUB_BYTES;
  const jal = line == null ? 0 : line + TREE_NAME_JAL * 4;
  if (
    line == null ||
    at(text) !== GROUP_0[0] ||
    at(text + 8) !== GROUP_0[2] ||
    jumpTarget(at(text + 4), text + 4) !== jumpTarget(at(itemName + 4), itemName + 4) ||
    jumpTarget(at(jal), jal) !== text
  ) {
    return "this game's skill names don't match";
  }
  const names = address(line + TREE_NAME_LUI * 4, line + (TREE_NAME_LUI + 2) * 4);
  return {
    rf_deco_skill: skills,
    rf_deco_records: address(skills + SKILLS_LUI * 4, skills + (SKILLS_LUI + 1) * 4),
    rf_deco_tree_names: names,
    rf_deco_text: text,
  };
}

/** The smithy's run, from the Decorations screen's check: `lb $v1, 0x23($a0); li $v0, 3; bne; move $s0, $a0; jal update`. */
export const SCREEN_CODE = [0x80830023, 0x24020003, 0x14620000, 0x00808021, 0x0c000000];
const SCREEN_JAL = 4;
/** How far into the update its own two draws are looked for. */
const UPDATE_BYTES = 0x1000;

/**
 * The smithy's run where it checks for the Decorations screen (`SCREEN_CODE`),
 * and that screen's update (EU 0x09AA6B40), or null.
 */
export function findDecorationUpdate(
  lobbyTask: GameData["lobbyTask"],
): { check: number; update: number } | null {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const at = codeWordsOr0(code, base);
  const signature = masked(SCREEN_CODE);
  const hits: number[] = [];
  for (let pc = base; pc + signature.length * 4 <= base + code.length; pc += 4) {
    if (signature.every((w, k) => maskImmediates(at(pc + k * 4)) === w)) hits.push(pc);
  }
  if (hits.length !== 1) return null;
  const jal = hits[0]! + SCREEN_JAL * 4;
  return { check: hits[0]!, update: jumpTarget(at(jal), jal) };
}

/**
 * The Decorations screen's update (EU 0x09AA6B40), which the smithy's run
 * calls in place of its own steps, ends with the two draws the run ends with
 * (EU 0x09AA71CC and 0x09AA71D8, `draw(object, 1)` and `drawOver(object,
 * 2)`): hook 8's calls of those, or why not.
 */
export function findDecorationDraws(
  lobbyTask: GameData["lobbyTask"],
  draw: number,
  drawOver: number,
): HookCall[] | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const at = codeWordsOr0(reader.buf, base);
  const update = findDecorationUpdate(lobbyTask)?.update;
  if (update === undefined) return "this game's Decorations screen doesn't match";
  const pairs: number[] = [];
  for (let pc = update; pc < update + UPDATE_BYTES; pc += 4) {
    const words = [0x02002021, jalTo(draw), 0x24050001, 0x02002021, jalTo(drawOver), 0x24050002];
    if (words.every((w, k) => at(pc + k * 4) === w >>> 0)) pairs.push(pc);
  }
  if (pairs.length !== 1) return "this game's Decorations screen doesn't draw as expected";
  const pair = pairs[0]!;
  return [
    { call: pair + 4, target: draw, overlay: lobbyTask },
    { call: pair + 16, target: drawOver, overlay: lobbyTask },
  ];
}

export const decorationNamesObjects = () => decodeObjects(DECORATION_NAMES_OBJECTS);

export const decorationNames: LoaderFeature = {
  title: "Decoration names",
  on: (settings) => settings["smithy.decorationNames"],
  prepare: ({ game }: { game: GameData }) => {
    const tree = prepareWeaponTree(game);
    if (typeof tree === "string") return tree;
    const found = findDecorationNames(game.eboot, tree.externs.rf_tree_item_name!);
    if (typeof found === "string") return found;
    const draws = findDecorationDraws(
      game.lobbyTask,
      tree.externs.rf_tree_draw!,
      tree.externs.rf_tree_draw_over!,
    );
    if (typeof draws === "string") return draws;
    return {
      externs: { ...tree.externs, ...found },
      calls: [...tree.calls, ...draws],
      objects: decorationNamesObjects(),
      report: {
        title: "Decoration names",
        notes: [
          "SELECT in the smithy's decoration lists (Create, Attach and Remove Decoration) shows each decoration by the skill it gives, such as Attack +1, rather than its name, and SELECT again goes back to the names. The choice is kept in the save.",
        ],
        lines: [],
        summary: "Decoration names: SELECT shows skills in the smithy's decoration lists",
      },
    };
  },
};
