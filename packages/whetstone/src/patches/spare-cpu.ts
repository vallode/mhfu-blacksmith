/**
 * Two places where the game burns the CPU for nothing, which on a phone is
 * battery. Always on; not a setting. Both are the EBOOT's, written over in
 * place (EU addresses; US, JP and FUC have the same code elsewhere):
 *
 * - The wait for the graphics chip (0x088597BC), once a frame: a loop on a
 *   byte its list's finish callback sets. An emulator runs every turn of it,
 *   where a thread that sleeps costs it nothing. Now it's `sceGeDrawSync(0)`, then the
 *   byte looked at every 100 microseconds: with two lists queued (60 FPS)
 *   the sync can return before the callback has run.
 * - A quest ID's place in the list of quests that can be cleared
 *   (0x0884FDC4), which its cleared bit goes by: a search from the first ID
 *   on, asked many times a frame in town.
 *   The IDs are in order, so now it's a binary search. It's two words longer
 *   than the game's, which go where the wait's new code leaves off.
 */
import type { Edits } from "../edits.js";
import { type Report, notApplied } from "../report.js";
import { findImports } from "./code-loader.js";
import { codeSegment, findUnique, hiLo, jalTo, maskWord } from "./mips.js";

const DRAW_SYNC_NID = 0xb287bd61; // sceGeDrawSync
const DELAY_NID = 0xceadeb47; // sceKernelDelayThread
/** Between looks at the byte, in microseconds. */
const POLL = 100;

/** The wait: `lbu` the byte, and while it's 0, again. */
export const WAIT_WORDS = [
  0x3c030000, 0x90632c45, 0x0003182b, 0x38630001, 0x10600009, 0x00000000, 0x3c030000, 0x00000000,
  0x00000000, 0x90642c45, 0x0004202b, 0x38840001, 0x1480fffa, 0x00000000, 0x03e00008, 0x00000000,
] as const;
/** The search: `$v0` = where `$a1` is in the IDs, which END ends, or 0xFFFF. */
export const SEARCH_WORDS = [
  0x3c030000, 0x9466c0a8, 0x3c070000, 0x3404ea60, 0x00001021, 0x10c4000a, 0x24e7c0a8, 0x30a3ffff,
  0x54c30003, 0x24e70002, 0x10000006, 0x00000000, 0x94e60000, 0x24420001, 0x14c4fff9, 0x3042ffff,
  0x3402ffff, 0x03e00008, 0x00000000,
] as const;
/** What ends the IDs. */
const END = 60000;
const MOST_IDS = 2048;

/** `maskWord`, and a load's or `addiu`'s offset from a register: the globals' low halves. */
const mask = (word: number): number => {
  const op = word >>> 26;
  const rs = (word >>> 21) & 31;
  const global = (op === 0x24 || op === 0x25 || op === 0x09) && (rs === 3 || rs === 7);
  return global && (word & 0xffff) >= 0x100 ? (word & 0xffff0000) >>> 0 : maskWord(word);
};

export interface Code {
  at: number;
  words: number[];
}

/** The wait's new code, the search's two words after it, or why not. */
export function findWait(eboot: Buffer): Code | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [wait] = findUnique(eboot, segment, [WAIT_WORDS.map(mask)], mask);
  if (wait == null) return "the wait for the graphics chip doesn't match";
  const imports = findImports(eboot, segment);
  const sync = imports.get(DRAW_SYNC_NID);
  const delay = imports.get(DELAY_NID);
  if (sync === undefined || delay === undefined) return "the EBOOT lacks an import the wait needs";
  const at = (k: number) => eboot.readUInt32LE(wait - segment.vaddr + segment.offset + k * 4);
  const [lui, lbu] = [at(0), at(1)];
  if (at(6) !== lui || (at(9) & 0xffff) !== (lbu & 0xffff)) {
    return "the wait for the graphics chip looks at two places";
  }
  return {
    at: wait,
    words: [
          0x27bdfff0, // addiu $sp, $sp, -16
          0xafbf000c, // sw $ra, 12($sp)
          jalTo(sync),
          0x00002021, // move $a0, $zero
          lui, // again: lui $v1, the byte
          lbu, // lbu $v1
          0x54600005, // bnel $v1, $zero, out
          0x8fbf000c, // lw $ra, 12($sp)
          jalTo(delay),
          0x24040000 | POLL, // li $a0, POLL
          0x1000fff9, // b again
          0x00000000,
          0x03e00008, // out: jr $ra
          0x27bd0010, // addiu $sp, $sp, 16
          0x03e00008, // the search's `found`: jr $ra
          0x00601021, // move $v0, $v1
    ],
  };
}

/** The search's new code, given where the wait is, or why not. */
export function findSearch(eboot: Buffer, wait: number): Code | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [search] = findUnique(eboot, segment, [SEARCH_WORDS.map(mask)], mask);
  if (search == null) return "the search for a quest's ID doesn't match";
  const offset = (vaddr: number) => vaddr - segment.vaddr + segment.offset;
  const at = (k: number) => eboot.readUInt32LE(offset(search) + k * 4);
  // The mask lets any end by.
  if (at(3) !== SEARCH_WORDS[3]) return "the quests' IDs end some other way";
  const [hi, lo] = [at(2), at(6)];
  const ids = hiLo(hi, lo);
  if (hiLo(at(0), at(1)) !== ids) return "the search for a quest's ID reads two lists";
  let count = 0;
  for (let last = -1; count <= MOST_IDS; count++) {
    const o = offset(ids + count * 2);
    if (o < segment.offset || o + 2 > segment.offset + segment.size) {
      return "the quests' IDs aren't in the EBOOT";
    }
    const id = eboot.readUInt16LE(o);
    if (id === END) break;
    if (id <= last) return "the quests' IDs aren't in order";
    last = id;
  }
  if (count === 0 || count > MOST_IDS) return "the quests' IDs have no end";

  const found = wait + 14 * 4;
  const branch = found - (search + 12 * 4);
  if (Math.abs(branch) >= 0x20000) return "the wait and the search are too far apart";
  return {
    at: search,
    words: [
          0x30a5ffff, // andi $a1, $a1, 0xffff
          hi, // lui $a3, the IDs
          lo, // addiu $a3, $a3
          0x00001021, // move $v0, $zero: the first it can be
          0x24040000 | count, // li $a0, count: one past the last
          0x1044000b, // again: beq $v0, $a0, none
          0x00441821, // addu $v1, $v0, $a0
          0x00031842, // srl $v1, $v1, 1
          0x00034040, // sll $t0, $v1, 1
          0x01074021, // addu $t0, $t0, $a3
          0x95080000, // lhu $t0, 0($t0)
          (0x11050000 | ((branch >> 2) & 0xffff)) >>> 0, // beq $t0, $a1, found
          0x0105402b, // sltu $t0, $t0, $a1
          0x0068200a, // movz $a0, $v1, $t0: it's before
          0x24630001, // addiu $v1, $v1, 1
          0x1000fff5, // b again
          0x0068100b, // movn $v0, $v1, $t0: it's after
          0x03e00008, // none: jr $ra
          0x3402ffff, // li $v0, 0xffff
    ],
  };
}

const TITLE = "Less CPU use";

export function patchSpareCpu(eboot: Buffer | null | undefined, edits: Edits): Report {
  const wait = eboot ? findWait(eboot) : "the EBOOT wasn't loaded";
  if (typeof wait === "string") return notApplied(TITLE, wait);
  const search = findSearch(eboot!, wait.at);
  const segment = codeSegment(eboot!)!;
  const out = edits.eboot();
  for (const { at, words } of typeof search === "string" ? [wait] : [wait, search]) {
    words.forEach((w, k) =>
      out.writeUInt32LE(w >>> 0, at - segment.vaddr + segment.offset + k * 4),
    );
  }
  return {
    title: TITLE,
    notes: [
      "The game sleeps while the graphics chip draws: on an emulator, less CPU use and battery.",
      typeof search === "string"
        ? `Finding quests' IDs is as slow as the game's: ${search}.`
        : "It finds quests' IDs faster, too.",
    ],
    lines: [],
    summary: TITLE,
  };
}
