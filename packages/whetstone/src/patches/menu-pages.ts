/**
 * Longer pages in the START menus, the quest's and the village's, with the
 * entries features add (`rf_add_entry`, `blob/menu.c`) under the game's, and
 * the help bar in the bottom left corner. The blob code is in `blob/menu.c`,
 * on hook 8; this finds the game's code it takes over, per disc.
 *
 * What the game does (EBOOT, EU addresses; the same code on JP):
 *
 * - Both menus are two pages of the same size, the quest's 12 entries in
 *   pages of 6 and the village's 14 in pages of 7, and the list's draw reads
 *   its page from the cursor (`cursor / size`). The cursor moves in
 *   `nav(list, &cursor, buttons, count)` (EU 0x0881BF80), called from the
 *   menu's input (quest 0x08848E3C, village 0x08834B64) with the entry count
 *   in `$a3`: up and down wrap within the page (`0x0881C2E4`), left and right
 *   change pages, half the count apart. Its page-change sound is
 *   `sound(object, 0, 0x11, ...)` (EU 0x08883988, the object in the global at
 *   EU 0x08A62D8C).
 * - The list's draw (quest 0x08818C94, village 0x0883488C) makes its list
 *   from a template (EU 0x0893AF8C, 0x0893AFA0: at 344, 40, with 6 and 7
 *   rows), draws it with `box()` (quest 0x08818D8C, village 0x08834954), then
 *   labels its rows, each a call of hook 8's label site, in a loop of the
 *   page's rows (`slti $v1, row, 6` and `7`, EU 0x08818F40, 0x08834AE0). Each
 *   row's grey is a byte on its stack, worked out for its page before the
 *   loop. Past the page's rows the bytes are the title's and the list's
 *   place, both already drawn, so a longer loop may write them.
 * - Under the quest's list is a hint ("□ Map Zoom In", with a second for △
 *   online), the function after the list's draw (EU 0x08818F74): its box is
 *   at y 0xA8 and its texts at 0xB1.
 * - The help bar's text is the message at the HUD's `+0x5FC`, which the
 *   cursor's move sets to the cursor, and its window the rect at EU
 *   0x0893B16C (216, 200, 256 by 64), which the blob moves left while the
 *   list shows.
 */
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { MENU, type HookSites, type MenuSites } from "./game-hooks.js";
import { BOX_SIGNATURE } from "./menu.js";
import {
  findUnique,
  functionStart,
  hiLo,
  jumpTarget,
  maskImmediates,
  op,
  segmentWordsOr0,
} from "./mips.js";
import { findHelpRect } from "./send-all.js";

/** `li $a3, n`. */
const LI_A3 = (n: number) => 0x24070000 | n;
/** `li $a2, 0x11`: the page change's sound. */
const LI_SOUND = 0x24060011;
/** How far from the menu's run call its input's `nav` call is. */
const INPUT_WITHIN = 0x300;
/** How far the list's draw reaches from its start. */
const LIST_WITHIN = 0x400;
const JR_RA = 0x03e00008;
/** A page's rows, by menu (`menus` in `blob/menu.c`): down to the help bar's foot, with the hint under the quest's. */
export const ROWS = [10, 12] as const;
/** `li $a2, y`: the hint's texts (two of them, one for △) and its box. */
const LI_A2 = (n: number) => 0x24060000 | n;
const HINT_TEXT_Y = 0xb1;
const HINT_BOX_Y = 0xa8;
/** Below the longer list: 4 rows of 16. */
const HINT_DOWN = (ROWS[MENU.quest] - 6) * 16;

export interface MenuPages {
  externs: Record<string, number>;
  calls: LoaderCall[];
  /** The EBOOT's words to change, by vaddr. */
  words: { vaddr: number; word: number }[];
}

export function prepareMenuPages(
  vanillaEboot: Buffer,
  sites: HookSites,
  menus: readonly MenuSites[],
): MenuPages | string {
  const { segment } = sites;
  const why = "this EBOOT's START menu paging doesn't match";
  const at = segmentWordsOr0(vanillaEboot, segment);
  const calls: LoaderCall[] = [];
  const boxes: LoaderCall[] = [];
  const words: MenuPages["words"] = [];
  const externs: Record<string, number> = {};
  const [box] = findUnique(vanillaEboot, segment, [BOX_SIGNATURE], maskImmediates);
  const helpRect = findHelpRect(vanillaEboot, segment);
  if (box == null || helpRect == null) return why;
  externs.rf_help_rect = helpRect;
  /** The addresses from `from` to the function's `jr $ra` where `test` holds. */
  const within = (from: number, test: (word: number, pc: number) => boolean) => {
    const found: number[] = [];
    for (let pc = from; pc < from + LIST_WITHIN && at(pc) !== JR_RA; pc += 4) {
      if (test(at(pc), pc)) found.push(pc);
    }
    return found;
  };
  let nav = 0;
  for (const menu of [MENU.quest, MENU.village]) {
    const sitesOf = menus.find((m) => m.menu === menu);
    if (!sitesOf) return why;
    const count = sitesOf.entry + 1;
    const input = functionStart(vanillaEboot, segment, sitesOf.run.call, INPUT_WITHIN);
    if (input == null) return why;
    // `jal nav; li $a3, entries` in the menu's input.
    const navCalls: number[] = [];
    for (let pc = input; pc < input + INPUT_WITHIN; pc += 4) {
      if (op(at(pc)) === 3 && at(pc + 4) === LI_A3(count)) navCalls.push(pc);
    }
    if (navCalls.length !== 1) return why;
    const target = jumpTarget(at(navCalls[0]!), navCalls[0]!);
    if (nav && target !== nav) return why;
    nav = target;
    calls.push({
      call: navCalls[0]!,
      target,
      site: menu === MENU.quest ? "rf_nav_quest_site" : "rf_nav_village_site",
    });
    const list = functionStart(vanillaEboot, segment, sitesOf.label.call, LIST_WITHIN);
    if (list == null) return why;
    const drawn = within(list, (w, pc) => op(w) === 3 && jumpTarget(w, pc) === box);
    if (drawn.length !== 1) return why;
    boxes.push({
      call: drawn[0]!,
      target: box,
      site: menu === MENU.quest ? "rf_list_quest_site" : "rf_list_village_site",
    });
    // `slti $v1, row, size`, after the label's call.
    const loop = within(
      sitesOf.label.call,
      (w) => op(w) === 0x0a && ((w >>> 16) & 31) === 3 && (w & 0xffff) === count / 2,
    );
    if (loop.length !== 1) return why;
    words.push({ vaddr: loop[0]!, word: ((at(loop[0]!) & 0xffff0000) | ROWS[menu]) >>> 0 });
    if (menu === MENU.quest) {
      // The hint, the function after the list's draw (its `jr $ra` and the delay slot).
      let hint = list;
      while (hint < list + LIST_WITHIN && at(hint) !== JR_RA) hint += 4;
      hint += 8;
      const texts = within(hint, (w) => w === LI_A2(HINT_TEXT_Y));
      const window = within(hint, (w) => w === LI_A2(HINT_BOX_Y));
      if (texts.length !== 2 || window.length !== 1) return why;
      for (const vaddr of [...texts, ...window]) {
        words.push({ vaddr, word: at(vaddr) + HINT_DOWN });
      }
    }
  }
  // The page change's sound, in nav: `lui; lw $a0, obj; move $a1, $zero; li $a2, 0x11; ...; jal`.
  let sound = 0;
  let object = 0;
  for (let pc = nav; pc < nav + 0x118; pc += 4) {
    if (at(pc) !== LI_SOUND) continue;
    if (sound) return why;
    if (at(pc - 4) !== 0x00002821 || op(at(pc + 0x14)) !== 3) return why;
    sound = jumpTarget(at(pc + 0x14), pc + 0x14);
    object = hiLo(at(pc - 12), at(pc - 8));
  }
  if (!sound) return why;
  externs.rf_menu_sound = sound;
  externs.rf_menu_sound_object = object;
  return { externs, calls: [...calls, ...boxes], words };
}

export const menuPages: LoaderFeature = {
  title: "START menu pages",
  prepare: ({ game, sites, menus }) => {
    if (typeof sites === "string") return sites;
    const found = prepareMenuPages(game.eboot!, sites, menus);
    if (typeof found === "string") return found;
    return {
      externs: found.externs,
      calls: found.calls,
      objects: [],
      patch: (edits) => {
        const eboot = edits.eboot();
        const { segment } = sites;
        for (const { vaddr, word } of found.words) {
          eboot.writeUInt32LE(word, segment.offset + (vaddr - segment.vaddr));
        }
      },
      report: {
        title: "START menu pages",
        notes: [
          "The START menus show 12 entries at once in the village and 10 in a quest, with their help in the bottom left corner.",
        ],
        lines: [],
        summary: "START menu: longer pages",
      },
    };
  },
};
