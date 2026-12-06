/**
 * A third page in the START menus, the quest's and the village's, for
 * entries features add (`rf_add_entry`, `blob/menu.c`): Save game in the
 * village, Photo mode in a quest. The blob code is in `blob/menu.c`, on hook 8;
 * this finds the game's code it takes over, per disc.
 *
 * What the game does (EBOOT, EU addresses; the same code on JP):
 *
 * - Both menus are two pages of the same size, the quest's 12 entries in
 *   pages of 6 and the village's 14 in pages of 7, and the list's draw reads
 *   its page from the cursor (`cursor / size`). The cursor moves in
 *   `nav(list, &cursor, buttons, count)` (EU 0x0881BF80), called from the
 *   menu's input (quest 0x08848E3C, village 0x08834B64) with the entry count
 *   in `$a3`: up and down wrap within the page (`0x0881C2E4`), left and right
 *   change pages, half the count apart, so it can't have three. Its
 *   page-change sound is `sound(object, 0, 0x11, ...)` (EU 0x08883988, the
 *   object in the global at EU 0x08A62D8C).
 * - The list's draw (quest 0x08818C94, village 0x0883488C) gives the page
 *   count to the page counter (`li $a3, 2` before its call, EU 0x08818DA4 and
 *   0x0883496C), and each row's label is a call of hook 8's label site, from
 *   a table by row. The help bar's text is the message at the HUD's `+0x5FC`,
 *   which the cursor's move sets to the cursor.
 */
import type { LoaderCall, LoaderFeature } from "../mods.js";
import type { HookSites, MenuSites } from "./game-hooks.js";
import { MENU } from "./game-hooks.js";
import { functionStart, hiLo, jumpTarget, op } from "./mips.js";

/** `li $a3, n`. */
const LI_A3 = (n: number) => 0x24070000 | n;
/** `li $a2, 0x11`: the page change's sound. */
const LI_SOUND = 0x24060011;
/** How far from the menu's run call its input's `nav` call is. */
const INPUT_WITHIN = 0x300;
/** How far the list's draw reaches from its label call. */
const LIST_WITHIN = 0x400;

export interface MenuPages {
  externs: Record<string, number>;
  calls: LoaderCall[];
  /** The page counters' `li $a3, 2`, as vaddrs: written 3 when a menu has a third page. */
  counters: { menu: number; vaddr: number }[];
}

export function prepareMenuPages(
  vanillaEboot: Buffer,
  sites: HookSites,
  menus: readonly MenuSites[],
): MenuPages | string {
  const { segment } = sites;
  const why = "this EBOOT's START menu paging doesn't match";
  const at = (vaddr: number) =>
    vaddr >= segment.vaddr && vaddr + 4 <= segment.vaddr + segment.size
      ? vanillaEboot.readUInt32LE(segment.offset + (vaddr - segment.vaddr))
      : 0;
  const calls: LoaderCall[] = [];
  const counters: MenuPages["counters"] = [];
  const externs: Record<string, number> = {};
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
    // `li $a3, 2; jal counter` in the list's draw.
    const list = functionStart(vanillaEboot, segment, sitesOf.label.call, LIST_WITHIN);
    if (list == null) return why;
    const found: number[] = [];
    for (let pc = list; pc < list + LIST_WITHIN; pc += 4) {
      if (at(pc) === LI_A3(2) && op(at(pc + 4)) === 3) found.push(pc);
    }
    if (found.length !== 1) return why;
    counters.push({ menu, vaddr: found[0]! });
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
  return { externs, calls, counters };
}

export const menuPages: LoaderFeature = {
  title: "START menu pages",
  prepare: ({ game, sites, menus, settings }) => {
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
        for (const { menu, vaddr } of found.counters) {
          // The village's third page is Save game's; the quest's Photo mode's, always.
          if (menu === MENU.village && !settings["village.saveAnywhere"]) continue;
          eboot.writeUInt32LE(LI_A3(3), segment.offset + (vaddr - segment.vaddr));
        }
      },
      report: {
        title: "START menu pages",
        notes: [
          "The START menus have a third page: Save game in the village, Photo mode in a quest.",
        ],
        lines: [],
        summary: "START menu: a third page",
      },
    };
  },
};
