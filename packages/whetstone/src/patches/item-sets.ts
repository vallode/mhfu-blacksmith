/**
 * Item sets (`pouch.itemSets`): an "Item Sets" row in the Item Box's menu,
 * after Sell Item, with 16 sets of the item pouch kept in Whetstone's save
 * data. The confirm button loads the highlighted set (the pouch goes to the
 * box, and the set's items come back out into their slots), △ registers the
 * pouch as the set, □ deletes it and SELECT names it. The blob code is `blob/item-sets.c`, on
 * three calls of hook 8; this finds them and the game's addresses per disc,
 * and lengthens the menu.
 *
 * What the game does (`lobby_task.ovl`, EU addresses; the JP disc's code is
 * the same elsewhere):
 *
 * - The Item Box's menu object (EU 0x09B0AC78's kind) has its row at `+0x36`
 *   and its state at `+0x38` (0 the list, 1 a row open, whose step at
 *   `+0x39` the game clears on opening it); `+0x34` is set at the farm's box,
 *   which greys Change Equipment.
 * - Its update (EU 0x09ADCBD0) reads the buttons (`buttons(save)`), moves the
 *   row with `nav(hud, &row, buttons, 6)` (the cursor words `CURSOR_WORDS`),
 *   opens a row on the confirm button and, while one is open, runs it from a
 *   jump table of six (`sltiu $at, $v0, 6`): Put In, Take Out, Combine,
 *   Change Equipment, Arrange and Sell, each `run(menu, buttons)`, whose
 *   result with the exit bit (0x2000) goes back to the list. Its last call
 *   is the menu's draw (EU 0x09AE37F8), which draws the open row's windows
 *   from a jump table of six the same way, `draw(menu)`.
 * - The list (EU 0x09AE65F0) is box() (`rf_box`) from a template (EU
 *   0x09B0AFA8: rows at `+0xA`, 6, the row IDs at `+0xC`), with the farm's
 *   IDs swapped in at the farm. Each list is six u16 message IDs in eight;
 *   box() looks each up with lobby_task's text getter (its names 1, a call in
 *   the EBOOT, which hook 8 takes for the new row's label).
 * - The box is at the save's `+0x3428` (1000 slots of u16 item, s16 amount)
 *   and the pouch at `+0x43C8` (24): Take Out and Put In write both slots
 *   themselves, and Put In sends an item with `add_to_box` (`send-all.ts`),
 *   then refreshes the item bar with `bar(hunter(object, save[0x28]))`.
 * - Item names are the game's text group 1 by item ID (`name(save, id)`, EU
 *   0x08851528), and each item's stack limit is byte 3 of its 24-byte row in
 *   the item table (0xFF for none), as the pouch's room reads it, and
 *   `icon(hud, item, x, y, w, h, 0)` (EU 0x0882E0D0) draws its icon, in
 *   quests only (`ICON_WORDS`).
 * - The town edits names with the system keyboard through an EBOOT function
 *   (EU 0x08868C04), `keyboard(object, kind, title, text, out, out_chars,
 *   lines)` with UCS-2 strings and kind 2 for Latin letters, on the object at
 *   EU `*0x08A62C60`. Its busy byte (`+0x74`) stays set until the game's
 *   frame has shut the keyboard down, and the object starts with the
 *   keyboard's SceUtilityOskParams, whose data says whether the text changed.
 *
 * The changes, in lobby_task: the template's rows and `nav`'s become 7 (and
 * the list moves up 16 px, to the top with the Wardrobe's row too, to stay clear of the
 * control help; that's only 8 px for the Wardrobe's, so the control help moves
 * down the other 8), each
 * list's seventh ID is Sell's (the blob names the row), and both jump
 * tables' out-of-range branches go to Sell's case, whose run and draw calls
 * hook 8 takes. Without the blob the new row is a second Sell Item.
 */
import { decodeObjects } from "../blob/link.js";
import { ITEM_SETS_OBJECTS } from "../blob/item-sets-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import {
  codeSegment,
  findUnique,
  hiLo,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  op,
  rs,
  rt,
  segmentWordsOr0,
  codeWordsOr0,
} from "./mips.js";
import { findBoxCalls } from "./send-all.js";
import { CURSOR_WORDS, TEXT_GROUPS } from "./game-sites.js";

const ROWS = 6;
/** Around the cursor move: the hud for nav (`lui $v0; lw $a0`), back and confirm tests. */
const NAV = { hudLui: -0xc, hudLw: -0x8, back: -0x1c, confirm: 0xc } as const;
/** `lbu $v0, 0x36($s2); sltiu $at, $v0, 6`: the update's row switch. */
const UPDATE_SWITCH = [0x92420036, 0x2c410006] as const;
/** `sltiu $at, $v1, 6; beqz $at`: the draw's. */
const DRAW_SWITCH = 0x2c610006;
/** A row's case in the update: `move $a1, $s1; jal run; move $a0, $s2`. */
const RUN_CASE = [0x02202821, null, 0x02402021] as const;
/** A row's case in the draw: `jal draw; move $a0, $s0`. */
const DRAW_CASE = [null, 0x02002021] as const;
const SELL = 5;
/** The list: `lbu $a3, 0x36($s0)` then box(hud, list, 0, row, 0xff, 1). */
const LIST_ROW = 0x92070036;
const NAMES_MESSAGES = 0x24090001; // li $t1, 1, in box()'s delay slot
/** The template's top, rows and row IDs. */
const TEMPLATE = { y: 0x2, rows: 0xa, names: 0xc } as const;
/**
 * The list's top, and where each new row's 16 px move it to so that its
 * bottom stays above the house's control help (the blob's windows read it
 * from the template).
 */
const LIST_TOP = 0x18;
const LIST_MOVED_TOP = [0x08, 0x00] as const;
/**
 * The control help under the menu (Rotate, Menu OFF): the box's draw calls
 * `help(menu, 0)` (`jal help; move $a1, $zero`) before its list, which draws
 * the bar at rect 0 of a table of `x, y, w, h` halves, 10 bytes each (`lui
 * $v0; addiu $v0`, then `addu $s0, $v0, $v1`). Only the box draws rect 0.
 * Its top for each count of new rows: whatever of a row's 16 px the list
 * can't move up (it stops at 0) moves the help down instead.
 */
const HELP_CALL_SLOT = 0x00002821; // move $a1, $zero
const HELP_RECT = { x: 0, y: 140, w: 161, h: 32 } as const;
const HELP_MOVED_Y = [140, 148] as const;
/** Each list is six IDs, then two zeros. */
const LIST_IDS = 8;
/** box()'s names switch: `sltiu $at, $s6, 7`, then its table (`lui $v1; addiu $v1`). */
const NAMES_SWITCH = 0x2ec10007;
const NAMES_LOOKUP = 1;
/** The save's box and pouch, as the box's code reads them: char (`+0x4A0`) `+0x2F88` and `+0x3F28`. */
const BOX_LOAD = 0x96220000 | 0x2f88; // lhu $v0, 0x2f88(...) (any base)
const POUCH_LOAD = 0x3f28;
/** The item bar: `lbu $a1, 0x28($v1); jal hunter; lw $a0, lo($v0); jal bar; move $a0, $v0`. */
const BAR_WORDS = [0x90650028, null, 0x8c440000, null, 0x00402021] as const;
/** `move $t3, $zero`: sound()'s last register argument, in its call's delay slot. */
const SOUND_SLOT = 0x00005821;
/**
 * A town name's edit (EU 0x09A89218): `lw $a0, lo($v0)` (the keyboard's
 * object, its `lui` three words before), `move $t0, $s1; move $a2, $zero;
 * addiu $a3, $s0, 4; jal keyboard; li $t1, 9`. Its next step waits for the
 * object's busy byte: `lw $v0, lo($v0); lbu $v0, busy($v0)`.
 */
const KEYBOARD_WORDS = [0x8c440000, 0x02204021, 0x00003021, 0x26070004, null, 0x24090009] as const;
const KEYBOARD_BUSY = 0x90420000; // lbu $v0, busy($v0)
/**
 * The item icon's start (EU 0x0882E0D0), `icon(hud, item, x, y, w, h,
 * flags)`: its saves, then the item's row (×24) and `lui; addiu` on the
 * table's icon byte (+5, two after the stack limit). Under 21 px wide it
 * draws the 16×16 icon, tinted with the item's colour. It greys an item
 * that can't be used with a check that calls quest code, so in town it
 * jumps into the middle of lobby_task: the blob draws the icon from its
 * parts. In it, `jal sprite; move $a0, $s5` (the icon's sprite), `lui
 * $a0; sll $a1, $fp, 2; addiu $a0` (the colour palette) and `jal draw;
 * move $t0, $s1` (the sprite drawn, tinted).
 */
const ICON_WORDS = [
  0x27bdffb0, 0xafbf003c, 0xafbe0038, 0xafb70034, 0xafb60030, 0xafb5002c, 0xafb40028, 0x00c0a021,
  0x30a6ffff, 0x00061840, 0x00661821, 0xafb30024, 0xafb20020, 0xafb1001c, 0x0003b0c0,
] as const;
const ICON_BYTE = 2; // from the stack limit
const ICON_SPRITE_SLOT = 0x02a02021; // move $a0, $s5
const ICON_DRAW_SLOT = 0x02204021; // move $t0, $s1
const ICON_CODE = 0x140;

export interface ItemSets {
  externs: Record<string, number>;
  /** Hook 8's calls: the list's label lookup, Sell's run and Sell's draw, in that order. */
  calls: LoaderCall[];
  /**
   * The lobby_task changes, once the loader is in, for one more row past
   * Sell Item than `lobbyTask` has: Item Sets' (row 6), then the Wardrobe's
   * (`wardrobe.ts`), each from its own patch, so the rows are the features
   * that went in. Item Sets' goes first (`MENU_FEATURES`' order). The blob
   * reads the rows and the list's top from the template (`rf_box_template`).
   */
  patch: (lobbyTask: Buffer) => void;
}

/** The game's keyboard (`blob/keyboard.h`'s externs), as a town name's edit uses it, or why not. */
export function findKeyboard(
  lobbyTask: LoadedOverlay,
  vanillaEboot: Buffer,
): Record<string, number> | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const at = codeWordsOr0(code, base);
  // null is a jal.
  let edit = 0;
  for (let pc = base; pc + 0x20 <= base + code.length && !edit; pc += 4) {
    if (
      KEYBOARD_WORDS.every((w, k) =>
        w == null ? op(at(pc + k * 4)) === 3 : (k ? at(pc + k * 4) : maskImmediates(at(pc))) === w,
      ) &&
      op(at(pc - 12)) === 0x0f &&
      rt(at(pc - 12)) === 2
    ) {
      edit = pc;
    }
  }
  if (!edit) return "this game's keyboard call wasn't found";
  const keyboard = jumpTarget(at(edit + 16), edit + 16);
  let busy = -1;
  for (let pc = edit + 24; pc < edit + 0x60 && busy < 0; pc += 4) {
    if (maskImmediates(at(pc)) === KEYBOARD_BUSY && at(pc - 4) === at(edit) - 0x00020000) {
      busy = at(pc) & 0xffff;
    }
  }
  const inEboot = keyboard >= segment.vaddr && keyboard < segment.vaddr + segment.size;
  if (busy < 0 || !inEboot) return "this game's keyboard call doesn't match";
  return {
    rf_keyboard: keyboard,
    rf_keyboard_object: luiLwAddress(at(edit - 12), at(edit)),
    rf_keyboard_busy: busy,
  };
}

/** The Item Box menu's sites, the blob's externs and the changes, or why they can't be found. */
export function prepareItemSets(
  vanillaEboot: Buffer,
  lobbyTask: LoadedOverlay,
  box: number,
): ItemSets | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const boxCalls = findBoxCalls(vanillaEboot, segment);
  if (typeof boxCalls === "string") return boxCalls;
  const ebootAt = segmentWordsOr0(vanillaEboot, segment);
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const inOverlay = (vaddr: number) => vaddr >= base && vaddr + 4 <= base + code.length;
  const at = (vaddr: number) => (inOverlay(vaddr) ? code.readUInt32LE(vaddr - base) : 0);
  const half = (vaddr: number) => (inOverlay(vaddr) ? code.readUInt16LE(vaddr - base) : 0xffff);
  // null is a jal; an I-type word with a zero immediate matches any immediate.
  const matches = (pc: number, words: readonly (number | null)[]) =>
    words.every((w, k) => {
      const word = at(pc + k * 4);
      if (w == null) return op(word) === 3;
      return op(w) > 3 && !(w & 0xffff) ? maskImmediates(word) === w : word === w;
    });
  const find = (words: readonly (number | null)[], from = base, to = base + code.length) => {
    const found: number[] = [];
    for (let pc = from; pc + words.length * 4 <= to; pc += 4)
      if (matches(pc, words)) found.push(pc);
    return found;
  };
  const mismatch = "this game's Item Box menu doesn't match";

  // The update: its cursor move, the buttons around it and its row switch.
  const cursors = find(CURSOR_WORDS);
  if (cursors.length !== 1) return mismatch;
  const cursor = cursors[0]!;
  let update = cursor;
  while (update > cursor - 0x400 && (at(update) >>> 16 !== 0x27bd || !(at(update) & 0x8000))) {
    update -= 4;
  }
  const andi = (w: number) => (op(w) === 0x0c ? w & 0xffff : 0);
  const back = andi(at(cursor + NAV.back));
  const confirm = andi(at(cursor + NAV.confirm));
  if (
    !back ||
    !confirm ||
    back === confirm ||
    op(at(cursor + NAV.hudLui)) !== 0x0f ||
    op(at(cursor + NAV.hudLw)) !== 0x23
  ) {
    return mismatch;
  }
  const townHud = luiLwAddress(at(cursor + NAV.hudLui), at(cursor + NAV.hudLw));
  const [updateSwitch] = find(UPDATE_SWITCH, cursor, cursor + 0x400);
  if (updateSwitch == null) return mismatch;
  const sw = updateSwitch + 4;
  // beqzl $at, out; delay; lui $v1, hi; sll; addiu $v1, $v1, lo; addu; lw; jr.
  const updateOut = at(sw + 4);
  const updateLui = at(sw + 0xc);
  const updateLo = at(sw + 0x14);
  if (updateOut >>> 16 !== 0x5020 || op(updateLui) !== 0x0f || op(updateLo) !== 0x09) {
    return mismatch;
  }
  const updateTable = hiLo(updateLui, updateLo);
  const runCases = Array.from({ length: ROWS }, (_, k) => at(updateTable + k * 4));
  const sellRun = runCases[SELL]!;
  if (!matches(sellRun, RUN_CASE)) return mismatch;
  // After the cases, the exit bit the result is tested for: `andi $v0, $v0, exit`.
  const exitWord = at(sellRun + 0x14);
  if (op(exitWord) !== 0x0c || rs(exitWord) !== 2 || rt(exitWord) !== 2) return mismatch;
  const exit = exitWord & 0xffff;
  // The draw: the update's last call, with its own row switch.
  let draw = 0;
  for (let pc = sellRun; pc < sellRun + 0x200 && !draw; pc += 4) {
    if (at(pc) === 0x03e00008) {
      for (let k = pc - 4; k > sellRun; k -= 4) {
        if (op(at(k)) === 3) {
          draw = jumpTarget(at(k), k);
          break;
        }
      }
    }
  }
  if (!inOverlay(draw)) return mismatch;
  const [drawSwitch] = find([DRAW_SWITCH], draw, draw + 0x300);
  if (drawSwitch == null) return mismatch;
  const drawOut = at(drawSwitch + 4);
  const drawLui = at(drawSwitch + 0xc);
  const drawLo = at(drawSwitch + 0x14);
  if (drawOut >>> 16 !== 0x1020 || op(drawLui) !== 0x0f || op(drawLo) !== 0x09) return mismatch;
  const drawTable = hiLo(drawLui, drawLo);
  const sellDraw = at(drawTable + SELL * 4);
  if (!matches(sellDraw, DRAW_CASE)) return mismatch;

  // Every row's run reads the save's box or pouch where the blob does.
  const reads = (from: number, imm: number, to = from + 0x1000) => {
    for (let pc = from; pc < to; pc += 4) {
      const w = at(pc);
      if ((op(w) === 0x25 || op(w) === 0x29) && (w & 0xffff) === imm) return true;
    }
    return false;
  };
  const [putIn, takeOut] = runCases.map((c) => jumpTarget(at(c + 4), c + 4));
  if (!reads(putIn!, POUCH_LOAD) || !reads(takeOut!, BOX_LOAD & 0xffff)) {
    return "this game's Item Box isn't where Whetstone expects in the save";
  }

  // The list: its template and the farm's IDs.
  const lists = find([LIST_ROW]).filter((pc) => {
    for (let k = pc; k < pc + 0x20; k += 4) {
      if (op(at(k)) === 3 && jumpTarget(at(k), k) === box && at(k + 4) === NAMES_MESSAGES) {
        return true;
      }
    }
    return false;
  });
  if (lists.length !== 1) return mismatch;
  const listRow = lists[0]!;
  let template = 0;
  let farmNames = 0;
  for (let pc = listRow - 0x60; pc < listRow; pc += 4) {
    const w = at(pc);
    if (op(w) !== 0x0f) continue;
    for (let k = pc + 4; k <= pc + 12; k += 4) {
      const lo = at(k);
      if (op(lo) !== 0x09 || rs(lo) !== rt(w) || rt(lo) !== rt(w)) continue;
      const address = hiLo(w, lo);
      if (rt(w) === 5 && !template) template = address; // $a1: the template
      if (rt(w) === 2 && at(k + 4) >>> 16 === 0xafa2) farmNames = address; // sw $v0, names(sp)
    }
  }
  if (!inOverlay(template) || !inOverlay(farmNames)) return mismatch;
  const names = at(template + TEMPLATE.names);
  if (
    !inOverlay(names) ||
    half(template + TEMPLATE.rows) !== ROWS ||
    half(template + TEMPLATE.y) !== LIST_TOP
  ) {
    return mismatch;
  }
  // The control help: the call before the list, and its rect table.
  let helpRect = 0;
  for (let pc = listRow - 0x60; pc < listRow && !helpRect; pc += 4) {
    if (op(at(pc)) !== 3 || at(pc + 4) !== HELP_CALL_SLOT) continue;
    const help = jumpTarget(at(pc), pc);
    for (let k = help; k < help + 0x40; k += 4) {
      const lui = at(k);
      const lo = at(k + 8);
      if (op(lui) !== 0x0f || rt(lui) !== 2 || op(lo) !== 0x09 || rs(lo) !== 2 || rt(lo) !== 2)
        continue;
      if (at(k + 12) === 0x00438021) helpRect = hiLo(lui, lo); // addu $s0, $v0, $v1
    }
  }
  const rect = (k: number) => (inOverlay(helpRect) ? code.readInt16LE(helpRect + k - base) : -1);
  if (
    rect(0) !== HELP_RECT.x ||
    rect(2) !== HELP_RECT.y ||
    rect(4) !== HELP_RECT.w ||
    rect(6) !== HELP_RECT.h
  ) {
    return "this game's Item Box control help doesn't match";
  }
  for (const list of [names, farmNames]) {
    if (half(list + ROWS * 2) !== 0 || half(list + (LIST_IDS - 1) * 2) !== 0) {
      return "this game's Item Box menu has no room for another row";
    }
  }

  // box()'s message lookup: its names switch, entry 1: `lui $v0; jal get; lw $a0`.
  let label = 0;
  for (let pc = box + 0x200; pc < box + 0x400 && !label; pc += 4) {
    if (ebootAt(pc) !== NAMES_SWITCH) continue;
    for (let k = pc + 4; k < pc + 0x20; k += 4) {
      const hi = ebootAt(k);
      const lo = ebootAt(k + 4);
      if (op(hi) === 0x0f && rt(hi) === 3 && op(lo) === 0x09 && rt(lo) === 3) {
        const entry = ebootAt(hiLo(hi, lo) + NAMES_LOOKUP * 4);
        if (
          maskImmediates(ebootAt(entry)) === 0x3c020000 &&
          op(ebootAt(entry + 4)) === 3 &&
          maskImmediates(ebootAt(entry + 8)) === 0x8c440000
        ) {
          label = entry + 4;
        }
        break;
      }
    }
  }
  if (!label) return "this EBOOT's list window code doesn't match";

  // The item bar's refresh, after Put In.
  const bars = find(BAR_WORDS, putIn!, putIn! + 0x1000);
  if (!bars.length) return mismatch;
  const bar = bars[0]!;
  const barHunter = jumpTarget(at(bar + 4), bar + 4);
  const barObject = luiLwAddress(
    at(bar - 4) >>> 26 === 0x0f ? at(bar - 4) : at(bar - 8),
    at(bar + 8),
  );
  const barCall = jumpTarget(at(bar + 12), bar + 12);
  // sound(object, 0, id, ...): the update's first call with `move $t3, $zero` after it.
  let sound = 0;
  let soundObject = 0;
  for (let pc = update; pc < cursor && !sound; pc += 4) {
    if (op(at(pc)) !== 3 || at(pc + 4) !== SOUND_SLOT) continue;
    for (let k = pc - 4; k > pc - 0x30; k -= 4) {
      const lw = at(k);
      if (op(lw) === 0x23 && rt(lw) === 4) {
        for (let j = k - 4; j > k - 0x20; j -= 4) {
          if (op(at(j)) === 0x0f && rt(at(j)) === rs(lw)) {
            sound = jumpTarget(at(pc), pc);
            soundObject = luiLwAddress(at(j), lw);
            break;
          }
        }
        break;
      }
    }
  }
  if (!sound) return mismatch;

  // The text getter's group 1 (item names) and the item table's stack limits.
  const [groups] = findUnique(
    vanillaEboot,
    segment,
    [TEXT_GROUPS.map((w) => w ?? 0x08000000)],
    (w) => (op(w) === 2 ? 0x08000000 : w),
  );
  if (
    groups == null ||
    jumpTarget(ebootAt(groups + 4), groups + 4) !== jumpTarget(ebootAt(groups + 16), groups + 16)
  ) {
    return "this EBOOT's text lookups don't match";
  }
  const itemName = groups + 12;
  // can_store reads the limit: `lui $v0, hi; addiu $v0, $v0, lo` on the item's row.
  const canStore = boxCalls.rf_can_store!;
  let limits = 0;
  for (let pc = canStore; pc < canStore + 0x100 && !limits; pc += 4) {
    const hi = ebootAt(pc);
    const lo = ebootAt(pc + 4);
    if (op(hi) === 0x0f && op(lo) === 0x09 && rs(lo) === rt(hi) && rt(lo) === rt(hi)) {
      limits = hiLo(hi, lo);
    }
  }
  if (!limits) return "this EBOOT's item table wasn't found";
  let itemIcon = 0;
  for (let pc = segment.vaddr; pc + 0x48 <= segment.vaddr + segment.size; pc += 4) {
    if (!ICON_WORDS.every((w, k) => ebootAt(pc + k * 4) === w)) continue;
    const hi = ebootAt(pc + ICON_WORDS.length * 4);
    const lo = ebootAt(pc + ICON_WORDS.length * 4 + 4);
    if (op(hi) === 0x0f && op(lo) === 0x09 && hiLo(hi, lo) === limits + ICON_BYTE) itemIcon = pc;
  }
  if (!itemIcon) return "this EBOOT's item icon code wasn't found";
  let itemSprite = 0;
  let itemColours = 0;
  let spriteDraw = 0;
  for (let pc = itemIcon; pc < itemIcon + ICON_CODE && !spriteDraw; pc += 4) {
    const w = ebootAt(pc);
    if (!itemSprite) {
      if (op(w) === 3 && ebootAt(pc + 4) === ICON_SPRITE_SLOT) itemSprite = jumpTarget(w, pc);
    } else if (!itemColours) {
      const lo = ebootAt(pc + 8);
      if (op(w) === 0x0f && rt(w) === 4 && op(lo) === 0x09 && rs(lo) === 4 && rt(lo) === 4) {
        itemColours = hiLo(w, lo);
      }
    } else if (op(w) === 3 && ebootAt(pc + 4) === ICON_DRAW_SLOT) {
      spriteDraw = jumpTarget(w, pc);
    }
  }
  if (!ebootAt(itemSprite) || !ebootAt(itemColours) || !ebootAt(spriteDraw)) {
    return "this EBOOT's item icon code doesn't match";
  }

  const keyboard = findKeyboard(lobbyTask, vanillaEboot);
  if (typeof keyboard === "string") return keyboard;

  const branchTo = (from: number, to: number, w: number) =>
    ((w & 0xffff0000) | (((to - (from + 4)) >> 2) & 0xffff)) >>> 0;
  return {
    externs: {
      rf_add_to_box: boxCalls.rf_add_to_box!,
      rf_can_store: canStore,
      rf_can_store_object: boxCalls.rf_can_store_object!,
      rf_item_sets_names: names,
      rf_item_sets_farm_names: farmNames,
      rf_box_template: template,
      rf_box_confirm: confirm,
      rf_box_back: back,
      rf_box_exit: exit,
      rf_town_hud: townHud,
      rf_item_name: itemName,
      rf_item_limits: limits,
      rf_item_sprite: itemSprite,
      rf_item_colours: itemColours,
      rf_sprite_draw: spriteDraw,
      rf_item_bar_hunter: barHunter,
      rf_item_bar_object: barObject,
      rf_item_bar: barCall,
      rf_sound: sound,
      rf_sound_object: soundObject,
      ...keyboard,
    },
    calls: [
      { call: label, target: jumpTarget(ebootAt(label), label), site: "rf_item_sets_label_site" },
      {
        call: sellRun + 4,
        target: jumpTarget(at(sellRun + 4), sellRun + 4),
        overlay: lobbyTask,
        site: "rf_item_sets_run_site",
      },
      {
        call: sellDraw,
        target: jumpTarget(at(sellDraw), sellDraw),
        overlay: lobbyTask,
        site: "rf_item_sets_draw_site",
      },
    ],
    patch(file) {
      const rows = file.readUInt16LE(template + TEMPLATE.rows - base) - ROWS + 1;
      if (rows < 1 || rows > LIST_MOVED_TOP.length) throw new Error(`no room for ${rows} rows`);
      const write16 = (vaddr: number, v: number) => file.writeUInt16LE(v, vaddr - base);
      const write32 = (vaddr: number, v: number) => file.writeUInt32LE(v >>> 0, vaddr - base);
      write16(template + TEMPLATE.rows, ROWS + rows);
      write16(template + TEMPLATE.y, LIST_MOVED_TOP[rows - 1]!);
      write16(helpRect + 2, HELP_MOVED_Y[rows - 1]!);
      for (const list of [names, farmNames])
        for (let k = 0; k < rows; k++) write16(list + (ROWS + k) * 2, half(list + SELL * 2));
      write32(cursor + 8, CURSOR_WORDS[2] + rows);
      write32(sw + 4, branchTo(sw + 4, sellRun, updateOut));
      write32(drawSwitch + 4, branchTo(drawSwitch + 4, sellDraw, drawOut));
    },
  };
}

export const itemSetsObjects = () => decodeObjects(ITEM_SETS_OBJECTS);

export const itemSets: LoaderFeature = {
  title: "Item sets",
  on: (settings) => settings["pouch.itemSets"],
  prepare: ({ game, box }) => {
    const found = prepareItemSets(game.eboot!, game.lobbyTask, box);
    if (typeof found === "string") return found;
    return {
      ...found,
      objects: itemSetsObjects(),
      patch: (edits) => found.patch(edits.overlay(game.lobbyTask)),
      report: {
        title: "Item sets",
        notes: [
          "The Item Box's menu has an Item Sets row after Sell Item: 16 sets of the item pouch. The confirm button loads a set (what it doesn't hold goes to the box, and its items come out of the box into their slots), △ registers the pouch as the set, □ deletes it and SELECT names it with the game's keyboard.",
        ],
        lines: [],
        summary: "Item sets: 16 pouch loadouts at the Item Box",
      },
    };
  },
};
