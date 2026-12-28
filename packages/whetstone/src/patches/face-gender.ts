/**
 * Face, gender, voice and name (`house.look`): the house's Hair & Clothes menu
 * (Change Hairstyle, Change Clothing) gets four more rows, Change Face,
 * Change Gender, Change Voice and Change Name. The first three pick from a list,
 * as Change Clothing does, and the game reloads the hunter with the new look;
 * Change Name opens the game's keyboard. The blob code is
 * `blob/face-gender.c`, on four calls of hook 8; this finds them and the
 * game's addresses per disc, and lengthens the menu.
 *
 * What the game does (`lobby_task.ovl`, EU addresses; the JP disc's code is
 * the same elsewhere):
 *
 * - The hunter's look is in the save's character (`save + 0x4A0`): `+0x13`
 *   sex (0 male, 1 female), `+0x14` voice, `+0x15` clothing, `+0x16` face,
 *   `+0x17` hairstyle and `+0x1C` the hair colour (character creation,
 *   `edit_task`, copies them in that order). Creation offers both sexes the
 *   same ranges (32 faces, 27 hairstyles, 8 clothings, 17 voices) and only
 *   flips the sex byte, so changing it leaves the rest valid.
 * - The house menu object: `+0x1` 1 while a page is open, `+0x10` the page
 *   (1 Hair & Clothes), `+0x2` its state (1 the list, 3 a hairstyle open, 4
 *   clothing open, 5 back from one), `+0x9` the row, `+0xA` the row count,
 *   `+0x6` the caption's flags (bit 0 shown), `+0x12` the caption (an index
 *   into a table of message IDs, EU 0x09B01B30), `+0x3C`/`+0x3D` an open
 *   row's step and cursor.
 * - Opening Hair & Clothes (EU 0x09A5FBC0) sets the row count to 2 and takes
 *   the armor off to show the clothing: the equipped pieces' box indexes
 *   (the save's `+0x44C2`... `+0x44CA`, u16 each) go to the object's
 *   `+0x20`... `+0x28` (in the order `ARMOR_STASH`), the save's become
 *   0xFFFF and `+0x3E` is 1. Leaving it (back in the list) puts them back
 *   and applies them (EU 0x08850910), and that drops any piece the hunter
 *   can't wear (EU 0x08850D04: the piece's HunterType byte, its 40-byte armor
 *   row's first, needs the hunter's sex bit, 1 male or 2 female): it stays
 *   in the box.
 * - The menu's update (EU 0x09A5FE38) runs the list with `nav(hud, &row,
 *   buttons, rows)` and, on the confirm button, opens row 0 (hairstyle) or
 *   row 1 (clothing): `init(menu)`, then state 3 or 4, whose case calls
 *   `run(menu)` each frame until it returns 3. Other rows do nothing.
 * - Change Clothing's run (EU 0x09A61008) writes the save's clothing and the
 *   hunter's copy, then `reload(queue)` (EU 0x09A7D290 on `*0x09B23690`)
 *   asks for the hunter to be rebuilt from the save (its look, EBOOT EU
 *   0x088D66F4, then every model) and `busy(queue)` (EU 0x09A7C9A8) is
 *   nonzero until that's done. Writing the face or the sex byte and asking
 *   the same way changes the face or the body (played on EU). The rebuild
 *   (EU 0x09A7D900, a step a frame) gets the hunter with `hunter(*players,
 *   0)` (EU 0x088DCEBC on `*0x09A4F0C4`) and picks the body's models by the
 *   hunter's copy of the sex (`+0x4E0`), which the look's copy only updates
 *   after them: the blob writes that copy too, or the first rebuild after a
 *   change of gender keeps the old body.
 * - The draw (EU 0x09A61F40) draws the list with box() from a template (EU
 *   0x09B02C68: rows at `+0xA`, the row IDs at `+0xC`, message IDs of
 *   `lobby_task`'s text group 3, box()'s names 5), and an open row's windows
 *   with `draw(menu)` in state 3 or 4. Clothing's (EU 0x09A629F0) makes its
 *   list from a template (EU 0x09B02CE8) with `list(out, template, title, 0,
 *   0)` (EU 0x0882FA24). The page's draw (EU 0x09A61890) shows the caption
 *   with lobby_task's text getter 3, then window().
 * - The hunter's name is first in the character: 8 UTF-16 characters and a 0.
 *   Name plates, the save's title and the network read it there. The save has
 *   copies: the hunter's Guild Card's (`+0x67758`, written once, as they're
 *   made, EU 0x08853C88), and one in each Felyne made for them, `+0x4E` of its
 *   record with the hunter's ID at `+0x60` (EU 0x088584B0): the Comrades', the
 *   chefs' and the six waiting to be hired (`+0x69948`). Three places compare a
 *   Comrade's with the card's, to tell one the hunter hired (an award among
 *   them). The card also has its Comrades (13 of 0x40 bytes at `+0x682F0`: the
 *   name at `+0x10`, the ID at `+0x22`), which opening it fills in again, and
 *   the best trained Felynes (5 of 0x1C bytes at `+0x68740`: name ID, level,
 *   date, the trainer's name at `+0x8`), whose rows the game finds by the
 *   trainer's name (EU 0x09C267D0). The blob writes them all.
 * - Creation asks for the name with the town's keyboard, 8 characters, and
 *   refuses one of only spaces, or with a word of the game's own lists
 *   (`banned(save, name, 0)`, EU 0x088530C4).
 *
 * The changes, in lobby_task: the open function's row count and the
 * template's rows become 6, the list's third and fourth IDs are the first
 * two (the blob names them; the fifth and sixth are the next list's first
 * two, which it names too), and the update's confirm sends rows past 1 to Change
 * Clothing's case. Hook 8 takes box()'s names-5 label call (EBOOT),
 * the caption's lookup, Change Clothing's run call and its draw call; the
 * blob runs and draws the new rows there, and passes the rest on. Without
 * the blob the new rows are a second Change Hairstyle and Change Clothing.
 */
import { decodeObjects } from "../blob/link.js";
import { FACE_GENDER_OBJECTS } from "../blob/face-gender-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { findKeyboard } from "./item-sets.js";
import {
  codeSegment,
  findUnique,
  hiLo,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  masked,
  op,
  rs,
  rt,
  segmentWordsOr0,
} from "./mips.js";

/** The open function: `sb $zero, 9($a0); li $v0, 2; sb $v0, 0xa($a0); sb $zero, 0x3f($a0)`. */
const OPEN_WORDS = [0xa0800009, 0x24020002, 0xa082000a, 0xa080003f] as const;
const ROWS = 2;
const NEW_ROWS = 6;
/**
 * Where it takes the armor off: `lhu $v1, save($a1)` then `sh $v1,
 * stash($a0)` for each piece, the save's u16 box indexes (from the save's
 * start) and the object's stash, in the stash's order.
 */
const ARMOR_STASH = [
  { save: 0x44c4, stash: 0x20 },
  { save: 0x44c2, stash: 0x22 },
  { save: 0x44c6, stash: 0x24 },
  { save: 0x44c8, stash: 0x26 },
  { save: 0x44ca, stash: 0x28 },
] as const;
/** The character, from the save's start. */
const CHARACTER = 0x4a0;
/**
 * The update's confirm: `lbu $v1, 9($s1); li $v0, 1; beql $v1, $v0,
 * clothing; move $a0, $s1; beqzl $v1, hairstyle; move $a0, $s1; b out; nop`.
 */
const CONFIRM_WORDS = [
  0x92230009,
  0x24020001,
  null,
  0x02202021,
  null,
  0x02202021,
  null,
  0,
] as const;
const MOVE_A0_S1 = 0x02202021;
/** The cursor before it: `lbu $a3, 0xa($s1); jal nav; move $a2, $s0` (rows, buttons). */
const NAV_WORDS = [0x9227000a, null, 0x02003021] as const;
/** A run's case: `lh $v0, 4($s1); move $a0, $s1; ori $v0, $v0, 1; jal run; sh $v0, 4($s1)`. */
const RUN_CASE = [0x86220004, 0x02202021, 0x34420001, null, 0xa6220004] as const;
/** The draw's case for state 4: `li $v0, 4; beq $v1, $v0, case`, the case `jal draw; nop`. */
const DRAW_STATE = 0x24020004;
/** The caption: `lbu $a0, 0x12($s0); lui $v1; addiu $v1; sll $a0, $a0, 1; addu $v1, $v1, $a0; lui $v0; lhu $a1, 0($v1); jal get; lw $a0`. */
const CAPTION_WORDS = [
  0x92040012,
  0x3c030000,
  0x24630000,
  0x00042040,
  0x00641821,
  0x3c020000,
  0x94650000,
  null,
  0x8c440000,
] as const;
/** box()'s names switch (`sltiu $at, $s6, 7`) and its names 5, `lui $v0; jal get; lw $a0`. */
const NAMES_SWITCH = 0x2ec10007;
const NAMES_LOOKUP = 5;
/** The template: its rows and row IDs. */
const TEMPLATE = { rows: 0xa, names: 0xc } as const;
/** reload(queue): `move $a2, $zero; move $a1, $a0; lw $v1, 0($a1)`, the first free of its requests. */
export const RELOAD_WORDS = [0x00003021, 0x00802821, 0x8ca30000] as const;
/** In its loop: `slti $v1, $a2, 8` and `addiu $a1, $a1, 0x84`. */
export const RELOAD_LIMITS = [0x28c30008, 0x24a50084] as const;
/**
 * The rebuild's start: `lui $v0; lw $v1, save($v0); move $s0, $a0; move $a1,
 * $zero; lui $v0; lw $a0, players($v0); jal hunter; addiu $s1, $v1, 0x4a0`.
 */
const REBUILD_WORDS = [
  0x3c020000,
  0x8c430000,
  0x00808021,
  0x00002821,
  0x3c020000,
  0x8c440000,
  null,
  0x247104a0,
] as const;
/** The look's copy (EBOOT): `lbu $v0, 0x4b3($v1); addiu $s0, $v1, 0x4a0; move $s1, $a0; sb $v0, sex($a0)`. */
const LOOK_COPY = [0x906204b3, 0x247004a0, 0x00808821, 0xa0820000] as const;
/** The armor check (EBOOT, EU 0x08850D04): `lbu $v1, 0x4b3($a0); addiu $a1, $a0, 0x4a0; bnez $v1; move $a2, $zero`. */
const ARMOR_CHECK = [0x908304b3, 0x248504a0, null, 0x00003021] as const;
/** In it, each piece: `lui $a0, hi; addiu $a0, $a0, lo` (its rows' HunterType bytes), then later `ori $r, $zero, 0xffff; sh $r, index($a1)`. */
const UNEQUIP = 0x3400ffff; // ori $r, $zero, 0xffff, any $r
const ARMOR_PIECES = 5;
/** The start of `banned(save, name, 0)` (EBOOT, EU 0x088530C4), immediates masked. */
export const BANNED_SIGNATURE = masked([
  0x27bdfd60, 0xafbf001c, 0xafb40018, 0xafb30014, 0xafb20010, 0xafb1000c, 0xafb00008, 0x00809821,
  0x3c02089d, 0x8c44bbe8, 0x00c08821, 0x00a09021, 0x0e2059fd, 0x00008021, 0x00403821, 0x02602021,
  0x27a500a0, 0x0e214e2d, 0x02403021, 0x02602021, 0x00002821, 0x0e2145a3, 0x0000a021, 0x50400017,
]);
/** `move $t3, $zero`: sound()'s last register argument, in its call's delay slot. */
const SOUND_SLOT = 0x00005821;

export interface FaceGender {
  externs: Record<string, number>;
  /** Hook 8's calls: the list's label lookup, the caption's, Change Clothing's run and its draw, in that order. */
  calls: LoaderCall[];
  /** The lobby_task changes, once the loader is in. */
  patch: (lobbyTask: Buffer) => void;
}

/** The Hair & Clothes menu's sites, the blob's externs and the changes, or why they can't be found. */
export function prepareFaceGender(
  vanillaEboot: Buffer,
  lobbyTask: LoadedOverlay,
  box: number,
): FaceGender | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const ebootAt = segmentWordsOr0(vanillaEboot, segment);
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const inOverlay = (vaddr: number) => vaddr >= base && vaddr + 4 <= base + code.length;
  const at = (vaddr: number) => (inOverlay(vaddr) ? code.readUInt32LE(vaddr - base) : 0);
  const half = (vaddr: number) => (inOverlay(vaddr) ? code.readUInt16LE(vaddr - base) : 0xffff);
  // null is any branch or jump; a word with a zero immediate matches any immediate.
  const matches = (pc: number, words: readonly (number | null)[], ebootCode = false) =>
    words.every((w, k) => {
      const word = (ebootCode ? ebootAt : at)(pc + k * 4);
      if (w == null)
        return (
          word !== 0 &&
          (op(word) === 3 ||
            op(word) === 2 ||
            (op(word) >= 4 && op(word) <= 7) ||
            (op(word) >= 0x14 && op(word) <= 0x17))
        );
      return op(w) > 3 && !(w & 0xffff) ? maskImmediates(word) === w : word === w;
    });
  const find = (words: readonly (number | null)[], from = base, to = base + code.length) => {
    const found: number[] = [];
    for (let pc = from; pc + words.length * 4 <= to; pc += 4)
      if (matches(pc, words)) found.push(pc);
    return found;
  };
  const target = (pc: number) => {
    const w = at(pc);
    return op(w) === 2 || op(w) === 3 ? jumpTarget(w, pc) : pc + 4 + ((w << 16) >> 14);
  };
  const mismatch = "this game's Hair & Clothes menu doesn't match";

  // The open function: its row count, and the armor it takes off.
  const opens = find(OPEN_WORDS);
  if (opens.length !== 1) return mismatch;
  const open = opens[0]!;
  const has = (w: number) => find([w], open, open + 0x60).length > 0;
  for (const piece of ARMOR_STASH) {
    // `lhu $v1, save($a1)` and `sh $v1, stash($a0)`.
    if (!has((0x94a30000 | piece.save) >>> 0) || !has((0xa4830000 | piece.stash) >>> 0))
      return mismatch;
  }

  // The update: the cursor (whose button bits it reads), then the confirm.
  const confirms = find(CONFIRM_WORDS);
  if (confirms.length !== 1) return mismatch;
  const confirm = confirms[0]!;
  const beqlClothing = at(confirm + 8);
  const beqzlHair = at(confirm + 16);
  const bOut = at(confirm + 24);
  if (op(beqlClothing) !== 0x14 || op(beqzlHair) !== 0x14 || bOut >>> 16 !== 0x1000) {
    return mismatch;
  }
  const clothingCase = target(confirm + 8);
  // The cursor and the buttons: `andi $v0, $v1, confirm` after it, then `andi $v0, $v1, back`.
  const navs = find(NAV_WORDS, confirm - 0x400, confirm);
  if (navs.length !== 1) return mismatch;
  const nav = navs[0]!;
  const andis: number[] = [];
  for (let pc = nav + 12; pc < confirm && andis.length < 2; pc += 4) {
    const w = at(pc);
    if (op(w) === 0x0c && rs(w) === 3 && rt(w) === 2) andis.push(w & 0xffff);
  }
  if (andis.length !== 2 || andis[0] === andis[1]) return mismatch;
  const [confirmButton, backButton] = andis as [number, number];
  // The open row's case: `jal init; nop`, then the state it sets (4).
  if (op(at(clothingCase)) !== 3) return mismatch;
  // Change Clothing's run, the update's second run case.
  const runs = find(RUN_CASE, confirm, confirm + 0x200);
  if (runs.length !== 2) return mismatch;
  const runCall = runs[1]! + 12;
  const clothingRun = jumpTarget(at(runCall), runCall);
  if (!inOverlay(clothingRun)) return mismatch;

  // In the run: the clothing's write, then `lui $v0; jal reload; lw $a0, queue($v0)`.
  let reload = 0;
  let queue = 0;
  let busy = 0;
  for (let pc = clothingRun; pc < clothingRun + 0x400 && !busy; pc += 4) {
    const w = at(pc);
    if (op(w) !== 3) continue;
    const lw = at(pc + 4);
    const lui = at(pc - 4);
    if (op(lw) !== 0x23 || rt(lw) !== 4 || op(lui) !== 0x0f || rt(lui) !== rs(lw)) continue;
    const address = luiLwAddress(lui, lw);
    if (!reload) {
      // The first is reload's: just after `sb $a0, 0x15($s0)` (the clothing).
      let wrote = false;
      for (let k = pc - 0x18; k < pc; k += 4)
        if (maskImmediates(at(k)) === 0xa2040000 && (at(k) & 0xffff) === 0x15) wrote = true;
      if (!wrote) continue;
      reload = jumpTarget(w, pc);
      queue = address;
    } else if (address === queue) {
      busy = jumpTarget(w, pc);
    }
  }
  if (!inOverlay(reload) || !inOverlay(busy) || !queue) return mismatch;
  // The blob looks for a free request as reload() does: 8 of 0x84 bytes.
  if (
    !matches(reload, RELOAD_WORDS) ||
    !RELOAD_LIMITS.every((w) => find([w], reload, reload + 0x40).length)
  )
    return mismatch;
  // Its first call reads the buttons: `jal buttons; lw $a0, save`.
  const buttons =
    op(at(clothingRun + 0x18)) === 3 ? jumpTarget(at(clothingRun + 0x18), clothingRun + 0x18) : 0;
  if (!ebootAt(buttons) || op(at(clothingRun + 0x1c)) !== 0x23) return mismatch;
  // Its sounds: sound(object, 0, id, ...), the first call with `move $t3, $zero` after it.
  let sound = 0;
  let soundObject = 0;
  for (let pc = clothingRun; pc < clothingRun + 0x200 && !sound; pc += 4) {
    if (op(at(pc)) !== 3 || at(pc + 4) !== SOUND_SLOT) continue;
    for (let k = pc - 4; k > pc - 0x30 && !sound; k -= 4) {
      const lw = at(k);
      if (op(lw) !== 0x23 || rt(lw) !== 4) continue;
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
  if (!sound) return mismatch;

  // The list: the template whose rows are 2 and whose IDs are Change Hairstyle and Change Clothing's.
  const listSites: { pc: number; template: number }[] = [];
  for (let pc = base; pc + 8 <= base + code.length; pc += 4) {
    const lui = at(pc);
    if (op(lui) !== 0x0f || rt(lui) !== 5) continue;
    for (let k = pc + 4; k <= pc + 12; k += 4) {
      const lo = at(k);
      if (op(lo) !== 0x09 || rs(lo) !== 5 || rt(lo) !== 5) continue;
      const template = hiLo(lui, lo);
      if (!inOverlay(template) || half(template + TEMPLATE.rows) !== ROWS) continue;
      const names = at(template + TEMPLATE.names);
      if (inOverlay(names) && half(names) === 7 && half(names + 2) === 8)
        listSites.push({ pc: k, template });
    }
  }
  if (listSites.length !== 1) return mismatch;
  const { pc: listPc, template } = listSites[0]!;
  const names = at(template + TEMPLATE.names);
  // box() stops at an ID of 0xFFFF: the fifth and sixth rows', past the room, are the next list's.
  if (
    half(names + 4) !== 0 ||
    half(names + 6) !== 0 ||
    half(names + 8) === 0xffff ||
    half(names + 10) === 0xffff
  ) {
    return "this game's Hair & Clothes menu has no room for more rows";
  }
  // The draw: the function around the list, and its case for state 4.
  let draw = listPc;
  while (draw > listPc - 0x200 && (at(draw) >>> 16 !== 0x27bd || !(at(draw) & 0x8000))) draw -= 4;
  let clothingDraw = 0;
  for (let pc = draw; pc < listPc && !clothingDraw; pc += 4) {
    if (at(pc) !== DRAW_STATE || op(at(pc + 4)) !== 4) continue;
    const drawCase = target(pc + 4);
    if (op(at(drawCase)) === 3) clothingDraw = drawCase;
  }
  if (!clothingDraw) return mismatch;
  // Clothing's draw makes its list from its template: `addiu $a0, $sp, out; lui $a1; addiu $a1, $a1, lo; ...; jal list`.
  const drawFn = jumpTarget(at(clothingDraw), clothingDraw);
  let listFrom = 0;
  let clothingTemplate = 0;
  for (let pc = drawFn; pc < drawFn + 0x100 && !listFrom; pc += 4) {
    const lui = at(pc);
    if (op(lui) !== 0x0f || rt(lui) !== 5) continue;
    let lo = 0;
    for (let k = pc + 4; k <= pc + 12 && !lo; k += 4) {
      const w = at(k);
      if (op(w) === 0x09 && rt(w) === 5 && rs(w) === 5) lo = w;
    }
    if (!lo) continue;
    for (let k = pc + 8; k < pc + 0x20; k += 4) {
      if (op(at(k)) === 3) {
        listFrom = jumpTarget(at(k), k);
        clothingTemplate = hiLo(lui, lo);
        break;
      }
    }
  }
  if (!ebootAt(listFrom) || !inOverlay(clothingTemplate)) return mismatch;

  // The caption's lookup.
  const captions = find(CAPTION_WORDS);
  if (captions.length !== 1) return mismatch;
  const caption = captions[0]!;
  const captionCall = caption + 28;
  const getter = jumpTarget(at(captionCall), captionCall);
  const townHud = (() => {
    // window(hud, rect, text, 0xff) after it: `lui $v1; lw $a0, hud($v1)`.
    for (let pc = captionCall + 8; pc < captionCall + 0x20; pc += 4) {
      const lui = at(pc);
      const lw = at(pc + 4);
      if (op(lui) === 0x0f && op(lw) === 0x23 && rt(lw) === 4 && rs(lw) === rt(lui))
        return luiLwAddress(lui, lw);
    }
    return 0;
  })();
  if (!townHud) return mismatch;

  // box()'s names 5, the label call: `lui $v0; jal get; lw $a0`, which must be the caption's getter.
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
          jumpTarget(ebootAt(entry + 4), entry + 4) === getter &&
          maskImmediates(ebootAt(entry + 8)) === 0x8c440000
        ) {
          label = entry + 4;
        }
        break;
      }
    }
  }
  if (!label) return "this EBOOT's list window code doesn't match";

  // The hunter, as the rebuild gets it, and its copy of the sex.
  const rebuilds = find(REBUILD_WORDS);
  if (rebuilds.length !== 1) return mismatch;
  const rebuild = rebuilds[0]!;
  const hunter = jumpTarget(at(rebuild + 24), rebuild + 24);
  const players = luiLwAddress(at(rebuild + 16), at(rebuild + 20));
  const copies: number[] = [];
  for (let pc = segment.vaddr; pc + 16 <= segment.vaddr + segment.size; pc += 4) {
    if (matches(pc, LOOK_COPY, true)) copies.push(pc);
  }
  if (copies.length !== 1 || !ebootAt(hunter)) return "this EBOOT's hunter look copy wasn't found";
  const hunterSex = ebootAt(copies[0]! + 12) & 0xffff;

  // The armor check: each piece's HunterType bytes, by the save's index it clears.
  const checks: number[] = [];
  for (let pc = segment.vaddr; pc + 16 <= segment.vaddr + segment.size; pc += 4) {
    if (matches(pc, ARMOR_CHECK, true)) checks.push(pc);
  }
  if (checks.length !== 1) return "this EBOOT's armor check wasn't found";
  const bits: Record<number, number> = {};
  let table = 0;
  for (
    let pc = checks[0]!;
    pc < checks[0]! + 0x200 && Object.keys(bits).length < ARMOR_PIECES;
    pc += 4
  ) {
    const w = ebootAt(pc);
    if (op(w) === 0x0f && rt(w) === 4) {
      for (let k = pc + 4; k <= pc + 16; k += 4) {
        const lo = ebootAt(k);
        if (op(lo) === 0x09 && rs(lo) === 4 && rt(lo) === 4) {
          table = hiLo(w, lo);
          break;
        }
      }
    } else if ((w & 0xffe0ffff) >>> 0 === UNEQUIP && table) {
      const sh = ebootAt(pc + 4);
      if (op(sh) !== 0x29 || rt(sh) !== rt(w) || rs(sh) !== 5) {
        return "this EBOOT's armor check doesn't match";
      }
      bits[CHARACTER + (sh & 0xffff)] = table;
      table = 0;
    }
  }
  const tables = ARMOR_STASH.map((piece) => bits[piece.save]);
  if (tables.some((t) => !t)) return "this EBOOT's armor check doesn't match";

  // Change Name: the keyboard, and creation's check of a name.
  const keyboard = findKeyboard(lobbyTask, vanillaEboot);
  if (typeof keyboard === "string") return keyboard;
  const [banned] = findUnique(vanillaEboot, segment, [BANNED_SIGNATURE], maskImmediates);
  if (banned == null) return "this EBOOT's check of a hunter's name wasn't found";

  const branchTo = (from: number, to: number, w: number) =>
    ((w & 0xffff0000) | (((to - (from + 4)) >> 2) & 0xffff)) >>> 0;
  const externs: Record<string, number> = {
    ...keyboard,
    rf_look_banned: banned,
    rf_look_names: names,
    rf_look_confirm: confirmButton,
    rf_look_back: backButton,
    rf_look_buttons: buttons,
    rf_look_reload: reload,
    rf_look_busy: busy,
    rf_look_queue: queue,
    rf_look_list: listFrom,
    rf_look_template: clothingTemplate,
    rf_look_hunter: hunter,
    rf_look_players: players,
    rf_look_hunter_sex: hunterSex,
    rf_town_hud: townHud,
    rf_sound: sound,
    rf_sound_object: soundObject,
  };
  tables.forEach((t, k) => (externs[`rf_look_armor${k}`] = t!));
  return {
    externs,
    calls: [
      { call: label, target: jumpTarget(ebootAt(label), label), site: "rf_look_label_site" },
      { call: captionCall, target: getter, overlay: lobbyTask, site: "rf_look_caption_site" },
      { call: runCall, target: clothingRun, overlay: lobbyTask, site: "rf_look_run_site" },
      { call: clothingDraw, target: drawFn, overlay: lobbyTask, site: "rf_look_draw_site" },
    ],
    patch(file) {
      const write16 = (vaddr: number, v: number) => file.writeUInt16LE(v, vaddr - base);
      const write32 = (vaddr: number, v: number) => file.writeUInt32LE(v >>> 0, vaddr - base);
      write32(open + 4, OPEN_WORDS[1] - ROWS + NEW_ROWS);
      write16(template + TEMPLATE.rows, NEW_ROWS);
      write16(names + 4, half(names));
      write16(names + 6, half(names + 2));
      // Rows past 1 take Change Clothing's case: `b clothing; move $a0, $s1`.
      write32(confirm + 24, branchTo(confirm + 24, clothingCase, bOut));
      write32(confirm + 28, MOVE_A0_S1);
    },
  };
}

export const faceGenderObjects = () => decodeObjects(FACE_GENDER_OBJECTS);

export const faceGender: LoaderFeature = {
  title: "Face, gender, voice and name",
  on: (settings) => settings["house.look"],
  prepare: ({ game, box }) => {
    const found = prepareFaceGender(game.eboot!, game.lobbyTask, box);
    if (typeof found === "string") return found;
    return {
      ...found,
      objects: faceGenderObjects(),
      patch: (edits) => found.patch(edits.overlay(game.lobbyTask)),
      report: {
        title: "Face, gender, voice and name",
        notes: [
          "The house's Hair & Clothes menu has Change Face, Change Gender, Change Voice and Change Name rows after Change Clothing. The first three pick from a list, and the hunter is rebuilt with the new look; Change Name opens the keyboard. After a change of gender, armor only the other gender can wear stays in the Item Box when the menu puts the armor back on.",
        ],
        lines: [],
        summary:
          "Face, gender, voice and name: Change Face, Change Gender, Change Voice and Change Name in the house's Hair & Clothes",
      },
    };
  },
};
