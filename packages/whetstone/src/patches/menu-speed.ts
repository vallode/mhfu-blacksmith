/**
 * Faster menus, four static code patches with no blob code:
 *
 * - Faster held D-pad (`mods.fastRepeat`): a held button repeats sooner and
 *   faster in every menu.
 * - Instant NPC text (`mods.instantText`): what townsfolk say shows a page
 *   at once, not a letter at a time.
 * - Quick item transfers (`box.quickItems`), two patches:
 *   - Quick Put In: putting an item in the Item Box doesn't stop on the
 *     "Item deposited." page.
 *   - Quick Supply Box: the next item can be taken from a quest's Supply Box
 *     at once, not a second after the last.
 *
 * What the game does (EU addresses; US, JP and FUC have the same code
 * elsewhere):
 *
 * - The pad read (EBOOT, EU 0x08868F50) keeps the buttons held, pressed,
 *   released and repeating (EU 0x08A62C68 to 0x08A62C74). While the held
 *   buttons don't change, a counter (the pad's `+0x14`) counts the frames, and
 *   at 13 (`slti $at, $v1, 13`, EU 0x088693A4) the held buttons repeat and the
 *   counter goes back to 10 (`li $v1, 10`, EU 0x088693B0). Menus run at 30
 *   frames a second, so the first repeat comes after 433 ms and then 10 a
 *   second. The menus' input (`menu_input()`, EU 0x0884FB6C, 93 calls) is the
 *   pressed buttons and the repeating D-pad; a few menus read the repeat
 *   themselves. The patch repeats at 8 and goes back to 6: 267 ms, then 15 a
 *   second.
 * - The town's talk window (EBOOT, EU 0x0883095C, called only from
 *   `lobby_task`) adds the frames since the last call and shows a letter
 *   for each 3 of them (`li $a1, 3`, EU 0x08830A58); after a full stop or a
 *   question mark, ASCII or full width, the next waits 15, after a Japanese
 *   comma 8. × shows the rest of the page, and the next × turns it. The
 *   patch makes every wait 0, so the page shows in the frame it opens and one
 *   × turns it.
 * - Put In Item's run (`lobby_task`, EU 0x09ADD070): × puts the pouch slot's
 *   stack (△ picks how many) in the box, with `+0x5C` 1 when it all went in
 *   and 2 when the box was full, then sets the page bit (`+0x30` bit 0) and
 *   moves to step 1 (`+0x39`), the box page with the item and "Item
 *   deposited." or "Item Box is full.". There × or ○ (`andi $v1, $s0,
 *   0x6000`) clears the message, the step and the page bit, plays the
 *   window's sound and goes back to the pouch list. The patch rewrites the six
 *   words that set the bit and the step (EU 0x09ADD72C) so that when it all
 *   went in, the run goes straight on to step 1's code for the button, as if
 *   it were pressed. A full box still stops on the page.
 * - The Supply Box's menu (EBOOT) reads the buttons with `menu_input()`
 *   and, while the hunter's `+0x55E` isn't 0, counts it down (EU 0x08847740)
 *   and ignores them. Taking an item (EU 0x08847B74, from both of the box's
 *   take calls) sets it to 30 (`li $v0, 30`, EU 0x08847B98): a second before
 *   the next can be taken. FUComplete sets it to 1 (its `boot.asm`,
 *   "SupplyChest"), and so does the patch.
 */
import type { Edits } from "../edits.js";
import type { LoadedOverlay } from "../game/load.js";
import type { Report } from "../report.js";
import { codeSegment, findUnique, maskImmediates, masked } from "./mips.js";

/**
 * The pad read's repeat: `lbu $v1, 0x14($s0); addiu $v1, $v1, 1; sb $v1,
 * 0x14($s0); lbu $v1, 0x14($s0); slti $at, $v1, 13; bnezl $at, held; lh $a0,
 * 8($s0); li $v1, 10; sb $v1, 0x14($s0)`.
 */
export const REPEAT_WORDS = [
  0x92030014, 0x24630001, 0xa2030014, 0x92030014, 0x2861000d, 0x5420000c, 0x86040008, 0x2403000a,
  0xa2030014,
] as const;
/** The first repeat's test and the counter's reset, in words from the start. */
const REPEAT_DELAY = 4;
const REPEAT_RESET = 7;
/** Frames, at 30 a second, before the first repeat and between repeats: the game's and the patch's. */
export const REPEAT = { game: { delay: 13, every: 3 }, fast: { delay: 8, every: 2 } } as const;
const slti = (n: number) => (0x28610000 | n) >>> 0;
const liV1 = (n: number) => (0x24030000 | n) >>> 0;

/**
 * The talk window's waits, from the start: `bne $a0, $v0, ascii; li $a1, 3;
 * sll $a0, $v1, 8; lbu $v1, 0x39($sp); ori $v0, $zero, 0x8142` ("。") ...
 * `li $a1, 15` after "。" and "？" (0x8148), `li $a1, 8` after "、" (0x8141),
 * and for ASCII, `li $a1, 15` after "." and "?": then `sltu $at, $s2, $a1`.
 */
export const TEXT_WORDS = [
  0x14820012, 0x24050003, 0x00032200, 0x93a30039, 0x34028142, 0x00831821, 0x3063ffff, 0x50620014,
  0x2405000f, 0x34028148, 0x54620004, 0x34028141, 0x2405000f, 0x1000000e, 0x00000000, 0x1462000c,
  0x00000000, 0x1000000a, 0x24050008, 0x14800008, 0x00000000, 0x2402002e, 0x50620005, 0x2405000f,
  0x2402003f, 0x14620002, 0x00000000, 0x2405000f, 0x0245082b,
] as const;
/** The waits, `li $a1, n`, in words from the start. */
export const TEXT_WAITS = [1, 8, 12, 18, 23, 27] as const;
const LI_A1 = 0x24050000;

/**
 * Put In Item's end of a deposit: `lb $a0, 0x5c($s5); lui $v0, hi; sh $a0,
 * 0x5fc($v1); sb $zero, 0x5d($s5); lw $v1, 0x30($s5); ori $v1, $v1, 1; sw
 * $v1, 0x30($s5); lbu $v1, 0x39($s5); addiu $v1, $v1, 1; sb $v1, 0x39($s5);
 * sh $zero, 0x40($s5)`.
 */
export const DEPOSIT_WORDS = [
  0x82a4005c, 0x3c020000, 0xa46405fc, 0xa2a0005d, 0x8ea30030, 0x34630001, 0xaea30030, 0x92a30039,
  0x24630001, 0xa2a30039, 0xa6a00040,
] as const;
/** The six words the patch rewrites, from the page bit's `lw`. */
const DEPOSIT_AT = 4;
/**
 * Step 1's button: `andi $v1, $s0, 0x6000; sh $a0, 0x5fc($v0); lbu $v0,
 * 0x5e($s5); addiu $v0, $v0, 1; beqz $v1, out; sb $v0, 0x5e($s5)`, then what
 * the button does: `lui $v0, hi; lw $a0, lo($v0); li $v1, 0xff; sh $zero,
 * 0x5fc($a0); sb $zero, 0x3a($s5); sb $zero, 0x39($s5)`.
 */
export const PAGE_WORDS = [
  0x32036000, 0xa44405fc, 0x92a2005e, 0x24420001, 0x10600000, 0xa2a2005e, 0x3c020000, 0x8c440000,
  0x240300ff, 0xa48005fc, 0xa2a0003a, 0xa2a00039,
] as const;
/** Where the button's code starts, in words from the start. */
const PAGE_BUTTON = 6;
/** How far past the deposit step 1 is, at most: EU's is 0xB4 bytes on. */
const PAGE_REACH = 0x200;

/**
 * The Supply Box's take: `addiu $sp, -0x20; sw $ra, 0xc($sp); sw $s2, 8($sp);
 * sw $s1, 4($sp); sw $s0, 0($sp); lui $v0, hi; lw $s0, lo($v0); move $s2,
 * $a0; move $s1, $a1; li $v0, 30; jal …; sb $v0, 0x55e($a1)`.
 */
export const SUPPLY_WORDS = [
  0x27bdffe0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0x3c020000, 0x8c500000, 0x00809021,
  0x00a08821, 0x2402001e, 0x0c000000, 0xa0a2055e,
] as const;
/** The wait's `li $v0, n` and its store, in words from the start. */
const SUPPLY_WAIT = 9;
const SUPPLY_STORE = 11;
/** Frames, at 30 a second, before the box takes the next button: the game's, and FUComplete's and the patch's. */
export const SUPPLY_DELAY = { game: 30, fast: 1 } as const;
const liV0 = (n: number) => (0x24020000 | n) >>> 0;

/** The words to write: where, and what. */
export interface CodeWords {
  at: number;
  words: number[];
}

/** The pad read's repeat, with the patch's timing, or why not. */
export function findRepeat(eboot: Buffer): CodeWords | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [at] = findUnique(eboot, segment, [masked(REPEAT_WORDS)], maskImmediates);
  if (at == null) return "this game's button repeat doesn't match";
  const word = (k: number) => eboot.readUInt32LE(segment.offset + at - segment.vaddr + k * 4);
  const { game, fast } = REPEAT;
  if (
    word(REPEAT_DELAY) !== slti(game.delay) ||
    word(REPEAT_RESET) !== liV1(game.delay - game.every)
  ) {
    return "this game's button repeat has other timing";
  }
  const words = REPEAT_WORDS.map((_, k) => word(k));
  words[REPEAT_DELAY] = slti(fast.delay);
  words[REPEAT_RESET] = liV1(fast.delay - fast.every);
  return { at, words };
}

/** The talk window's waits, each 0, or why not. */
export function findTextWaits(eboot: Buffer): CodeWords | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [at] = findUnique(eboot, segment, [masked(TEXT_WORDS)], maskImmediates);
  if (at == null) return "this game's talk window doesn't match";
  const word = (k: number) => eboot.readUInt32LE(segment.offset + at - segment.vaddr + k * 4);
  if (!TEXT_WORDS.every((w, k) => maskImmediates(w) !== maskImmediates(LI_A1) || word(k) === w)) {
    return "this game's talk window has other waits";
  }
  const words = TEXT_WORDS.map((_, k) => word(k));
  for (const k of TEXT_WAITS) words[k] = LI_A1;
  return { at, words };
}

/** The Supply Box's wait after a take, at 1 frame, or why not. A FUComplete disc already has 1. */
export function findSupplyWait(eboot: Buffer): CodeWords | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [at] = findUnique(eboot, segment, [masked(SUPPLY_WORDS)], maskImmediates);
  if (at == null) return "this game's Supply Box doesn't match";
  const word = (k: number) => eboot.readUInt32LE(segment.offset + at - segment.vaddr + k * 4);
  const wait = word(SUPPLY_WAIT);
  if (
    word(SUPPLY_STORE) !== SUPPLY_WORDS[SUPPLY_STORE] ||
    (wait !== liV0(SUPPLY_DELAY.game) && wait !== liV0(SUPPLY_DELAY.fast))
  ) {
    return "this game's Supply Box has another wait";
  }
  return { at: at + SUPPLY_WAIT * 4, words: [liV0(SUPPLY_DELAY.fast)] };
}

/** Put In Item's deposit, going on to step 1's button when it all went in, or why not. */
export function findQuickPutIn(lobbyTask: LoadedOverlay): CodeWords | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const word = (vaddr: number) => code.readUInt32LE(vaddr - base);
  const find = (words: readonly number[]) => {
    const hits: number[] = [];
    for (let pc = base; pc + words.length * 4 <= base + code.length; pc += 4) {
      if (words.every((w, k) => maskWord16(word(pc + k * 4), w))) hits.push(pc);
    }
    return hits;
  };
  const deposits = find(DEPOSIT_WORDS);
  if (deposits.length !== 1) return "this game's Put In Item doesn't match";
  const deposit = deposits[0]!;
  const pages = find(PAGE_WORDS).filter((at) => at > deposit && at < deposit + PAGE_REACH);
  if (pages.length !== 1) return "this game's Item deposited page doesn't match";
  const button = pages[0]! + PAGE_BUTTON * 4;
  const at = deposit + DEPOSIT_AT * 4;
  const branchAt = at + 4;
  return {
    at,
    words: [
      0x24030001, // li $v1, 1
      (0x10830000 | (((button - (branchAt + 4)) >> 2) & 0xffff)) >>> 0, // beq $a0, $v1, button: it all went in
      0xa2a30039, // sb $v1, 0x39($s5): step 1 (the button's code sets 0)
      0x8ea30030, // lw $v1, 0x30($s5)
      0x34630001, // ori $v1, $v1, 1: the page
      0xaea30030, // sw $v1, 0x30($s5)
    ],
  };
}

/** Whether `word` is `signature`, but for a `lui`'s or branch's immediate, which differ between discs. */
function maskWord16(word: number, signature: number): boolean {
  const op = signature >>> 26;
  if (op === 0x0f || op === 0x04 || op === 0x05 || op === 0x23) {
    return (word & 0xffff0000) >>> 0 === (signature & 0xffff0000) >>> 0;
  }
  return word >>> 0 === signature >>> 0;
}

function write(file: Buffer, base: number, found: CodeWords) {
  found.words.forEach((w, k) => file.writeUInt32LE(w >>> 0, found.at - base + k * 4));
}

/** Writes code found in the EBOOT. */
function writeEboot(edits: Edits, found: CodeWords) {
  const eboot = edits.eboot();
  const segment = codeSegment(eboot)!;
  write(eboot, segment.vaddr - segment.offset, found);
}

function report(title: string, problem: string | null, note: string, summary: string): Report {
  if (problem) {
    return {
      title,
      notes: [`${title} is left as the game has it on this image: ${problem}.`],
      lines: [],
      summary: `${title}: not applied (${problem})`,
    };
  }
  return { title, notes: [note], lines: [], summary };
}

export function patchFastRepeat(eboot: Buffer, edits: Edits): Report {
  const found = findRepeat(eboot);
  if (typeof found !== "string") writeEboot(edits, found);
  return report(
    "Faster held D-pad",
    typeof found === "string" ? found : null,
    "Holding a direction in a menu repeats after a quarter of a second, not nearly half, and then 15 times a second, not 10.",
    "Faster held D-pad: repeats after 267 ms, then 15 a second",
  );
}

export function patchInstantText(eboot: Buffer, edits: Edits): Report {
  const found = findTextWaits(eboot);
  if (typeof found !== "string") writeEboot(edits, found);
  return report(
    "Instant NPC text",
    typeof found === "string" ? found : null,
    "What people in town say shows a page at once, not a letter at a time: one × turns the page.",
    "Instant NPC text: a page at once",
  );
}

export function patchQuickPutIn(lobbyTask: LoadedOverlay, edits: Edits): Report {
  const found = findQuickPutIn(lobbyTask);
  if (typeof found !== "string") write(edits.overlay(lobbyTask), lobbyTask.ovl.loadBase, found);
  return report(
    "Quick Put In",
    typeof found === "string" ? found : null,
    'Putting an item in the Item Box goes straight back to the pouch list, without the "Item deposited." page. A full box still stops to say so.',
    "Quick Put In: no Item deposited. page",
  );
}

export function patchQuickSupply(eboot: Buffer, edits: Edits): Report {
  const found = findSupplyWait(eboot);
  if (typeof found !== "string") writeEboot(edits, found);
  return report(
    "Quick Supply Box",
    typeof found === "string" ? found : null,
    "Each item can be taken from a quest's Supply Box straight after the last, not a second later.",
    "Quick Supply Box: no wait between items",
  );
}
