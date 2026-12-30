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
 *   0x0893B16C (216, 200, 256 by 64), which the blob moves left and up while
 *   the list shows.
 * - Reference opens its own list beside its row, from a template too (EU
 *   0x0893AFB4: at 216, 92). In the village four more entries do, over the
 *   dimmed list, which each one's draw starts by drawing: Guild Card (EU
 *   0x08838E30) and Give Comrade (0x08838F58) from templates (0x0893B340 at
 *   240, 104 and 0x0893B354 at 240, 120), Player Info (0x08839F64) and
 *   Receive (0x0883AB4C) at a place in code, `li $a1, 240; li $a2, 40`.
 *
 * A page this long would end 8 above the screen's bottom, under a phone's
 * navigation bar. So the lists' templates, these windows and the hint all go a
 * row up (`UP`), which leaves as much below the village's list as above it.
 * All of it is needed: every disc has these places, FUComplete's from 1.2 on too.
 */
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { MENU, type HookSites, type MenuSites } from "./game-hooks.js";
import { LIST_DRAW_CODE } from "./bestiary.js";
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
/** How far up everything goes: a row. `MENU_UP` in `blob/menu.c`. */
export const UP = 16;
/** Below the longer list: 4 rows of 16, less the row up. */
const HINT_DOWN = (ROWS[MENU.quest] - 6) * 16 - UP;
/** The templates' first word, `x | y << 16`: the menus' lists' and Reference's. */
const PLACE = (x: number, y: number) => ((y << 16) | x) >>> 0;
const LIST_PLACE = PLACE(344, 40);
const REFERENCE_PLACE = PLACE(216, 92);
/** The village's windows beside their row: Guild Card's and Give Comrade's templates, then Player Info's and Receive's. */
const BESIDE_PLACES = [PLACE(240, 104), PLACE(240, 120)] as const;
const BESIDE_X = 0x240500f0;
const BESIDE_Y = 40;
const BESIDE_IN_CODE = 2;
/** How far a window's place is after the call that draws the list. */
const BESIDE_WITHIN = 0x20;
/** Reference's draw: `lui $a1` and `addiu $a1` of its template, by word. */
const REFERENCE_TEMPLATE = { lui: 13, addiu: 15 } as const;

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
  const [box, reference] = findUnique(
    vanillaEboot,
    segment,
    [BOX_SIGNATURE, LIST_DRAW_CODE.map(maskImmediates)],
    maskImmediates,
  );
  const helpRect = findHelpRect(vanillaEboot, segment);
  if (box == null || reference == null || helpRect == null) return why;
  externs.rf_help_rect = helpRect;
  /** The addresses from `from` to the function's `jr $ra` where `test` holds. */
  const within = (from: number, test: (word: number, pc: number) => boolean) => {
    const found: number[] = [];
    for (let pc = from; pc < from + LIST_WITHIN && at(pc) !== JR_RA; pc += 4) {
      if (test(at(pc), pc)) found.push(pc);
    }
    return found;
  };
  /** Moves the template a `lui $a1` and an `addiu $a1, $a1` point at up; false if it isn't at `place`. */
  const moveUp = (lui: number, addiu: number, place: number) => {
    if (at(lui) >>> 16 !== 0x3c05 || at(addiu) >>> 16 !== 0x24a5) return false;
    const template = hiLo(at(lui), at(addiu));
    if (at(template) !== place) return false;
    words.push({ vaddr: template, word: place - UP * 0x10000 });
    return true;
  };
  const template = (k: number) => reference + k * 4;
  if (
    !moveUp(template(REFERENCE_TEMPLATE.lui), template(REFERENCE_TEMPLATE.addiu), REFERENCE_PLACE)
  ) {
    return why;
  }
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
    // `lui $a1; addiu $a0, $sp, l; addiu $a1, $a1`: the list's template, for the call that makes it.
    const templates = within(
      list,
      (w, pc) =>
        w >>> 16 === 0x3c05 &&
        at(pc + 4) >>> 16 === 0x27a4 &&
        at(pc + 8) >>> 16 === 0x24a5 &&
        at(hiLo(w, at(pc + 8))) === LIST_PLACE,
    );
    if (templates.length !== 1 || !moveUp(templates[0]!, templates[0]! + 8, LIST_PLACE)) return why;
    if (menu === MENU.village) {
      // The windows beside the list, by the call of the list's draw each one's starts with.
      const found: number[] = [];
      let inCode = 0;
      for (let pc = segment.vaddr; pc < segment.vaddr + segment.size; pc += 4) {
        if (op(at(pc)) !== 3 || jumpTarget(at(pc), pc) !== list) continue;
        let lui = 0;
        for (let k = pc + 8; k < pc + BESIDE_WITHIN && at(k) !== JR_RA; k += 4) {
          if (at(k) >>> 16 === 0x3c05) lui = k;
          const place = lui && at(k) >>> 16 === 0x24a5 ? at(hiLo(at(lui), at(k))) : 0;
          if (BESIDE_PLACES.includes(place)) {
            if (!moveUp(lui, k, place)) return why;
            found.push(place);
          } else if (at(k) === BESIDE_X && at(k + 4) === LI_A2(BESIDE_Y)) {
            words.push({ vaddr: k + 4, word: LI_A2(BESIDE_Y - UP) });
            inCode++;
          }
        }
      }
      if (inCode !== BESIDE_IN_CODE || found.length !== BESIDE_PLACES.length) return why;
      if (!BESIDE_PLACES.every((place) => found.includes(place))) return why;
    }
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
