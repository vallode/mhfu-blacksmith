/**
 * Shared helpers for patching the EBOOT and overlays' MIPS (Allegrex) code:
 * masked code signatures, the ELF code segment, and a tiny assembler.
 */

export const R = {
  zero: 0,
  at: 1,
  v0: 2,
  v1: 3,
  a0: 4,
  a1: 5,
  a2: 6,
  a3: 7,
  t0: 8,
  t1: 9,
  t2: 10,
  t3: 11,
  t4: 12,
  t5: 13,
  t6: 14,
  t7: 15,
  t8: 24,
  t9: 25,
} as const;
export const S = [16, 17, 18, 19, 20, 21] as const;
export const SP = 29;
export const RA = 31;

/** Opcodes whose immediate is a constant when `rs` is `$zero`: addiu, ori, and loads and stores. */
const CONSTANT_OPS = new Set([0x09, 0x0d, 0x20, 0x21, 0x24, 0x25, 0x28, 0x29]);

export function maskWord(word: number): number {
  const op = word >>> 26;
  const rs = (word >>> 21) & 31;
  if (op === 0x02 || op === 0x03) return (word & 0xfc000000) >>> 0;
  if (op === 0x0f || op === 0x23 || op === 0x2b) return (word & 0xffff0000) >>> 0;
  if (rs === 0 && CONSTANT_OPS.has(op)) return (word & 0xffff0000) >>> 0;
  return word >>> 0;
}

/**
 * Every I-type immediate and J-type target masked, R-type and Allegrex
 * (SPECIAL2, SPECIAL3) words as they are: for code that differs between
 * discs only in addresses and offsets, which `maskWord` keeps.
 */
export function maskImmediates(word: number): number {
  const op = word >>> 26;
  if (op === 0x02 || op === 0x03) return (word & 0xfc000000) >>> 0;
  if (op === 0 || op === 0x1c || op === 0x1f) return word >>> 0;
  return (word & 0xffff0000) >>> 0;
}

/** A word without a call's target, which moves between discs. */
export const maskCall = (word: number): number => (op(word) === 3 ? 0x0c000000 : word >>> 0);

export interface Segment {
  offset: number;
  vaddr: number;
  size: number;
}

/** An ELF's segment, with where its program header is in the file. */
export interface CodeSegment extends Segment {
  header: number;
}
/** In a program header: the segment's size in memory, the zeroed part the file doesn't hold included. */
export const P_MEMSZ = 20;

/** The EBOOT ELF's first loadable segment, which holds all its code; null if it isn't an ELF. */
export function codeSegment(elf: Buffer): CodeSegment | null {
  if (elf.length < 0x34 || elf.readUInt32LE(0) !== 0x464c457f) return null;
  const phoff = elf.readUInt32LE(0x1c);
  const phnum = elf.readUInt16LE(0x2c);
  for (let i = 0; i < phnum && phoff + i * 32 + 32 <= elf.length; i++) {
    const at = phoff + i * 32;
    if (elf.readUInt32LE(at) !== 1) continue;
    const segment = {
      header: at,
      offset: elf.readUInt32LE(at + 4),
      vaddr: elf.readUInt32LE(at + 8),
      size: elf.readUInt32LE(at + 16),
    };
    return segment.offset + segment.size <= elf.length ? segment : null;
  }
  return null;
}

/** For each signature, the vaddr of the only place it matches, or null; in one pass over the code.
 * A mask must keep a word's opcode (its top 6 bits).
 */
export function findUnique(
  elf: Buffer,
  segment: Segment,
  signatures: readonly (readonly number[])[],
  mask: (word: number) => number = maskWord,
): (number | null)[] {
  const found: (number | null)[] = signatures.map(() => null);
  const ambiguous = signatures.map(() => false);
  const end = segment.offset + segment.size;
  // A run makes about a hundred of these scans over the whole EBOOT, which the browser's Buffer
  // is slow at: read through a DataView, and mask only words that could start a signature.
  const words = new DataView(elf.buffer, elf.byteOffset, elf.length);
  const starts = new Uint8Array(64);
  for (const signature of signatures) starts[signature[0]! >>> 26] = 1;
  for (let at = segment.offset; at + 4 <= end; at += 4) {
    const word = words.getUint32(at, true);
    if (!starts[word >>> 26]) continue;
    const first = mask(word);
    for (let s = 0; s < signatures.length; s++) {
      const signature = signatures[s]!;
      if (first !== signature[0] || at + signature.length * 4 > end) continue;
      let k = 1;
      while (k < signature.length && mask(words.getUint32(at + k * 4, true)) === signature[k]) k++;
      if (k < signature.length) continue;
      if (found[s] !== null) ambiguous[s] = true;
      found[s] = segment.vaddr + (at - segment.offset);
    }
  }
  return found.map((vaddr, s) => (ambiguous[s] ? null : vaddr));
}

/**
 * A signature's words with `maskImmediates` applied, for `findUnique(…, maskImmediates)`.
 */
export const masked = (words: readonly number[]): number[] => words.map(maskImmediates);

/** The vaddrs of the `jal`s to `target` in the segment's code. */
export function jalsTo(buf: Buffer, segment: Segment, target: number): number[] {
  const found: number[] = [];
  const jal = jalTo(target);
  const end = segment.offset + segment.size;
  for (let at = segment.offset; at + 4 <= end; at += 4) {
    if (buf.readUInt32LE(at) !== jal) continue;
    const pc = segment.vaddr + (at - segment.offset);
    if (jumpTarget(jal, pc) === target) found.push(pc);
  }
  return found;
}

/**
 * The start of the function holding `vaddr`: the nearest `addiu $sp, $sp, -n`
 * at or before it, at most `limit` bytes back, or null.
 */
export function functionStart(
  buf: Buffer,
  segment: Segment,
  vaddr: number,
  limit = 0x800,
): number | null {
  for (let at = vaddr; at >= vaddr - limit && at >= segment.vaddr; at -= 4) {
    const w = word(buf, segment.offset + (at - segment.vaddr));
    if (w >>> 16 === 0x27bd && w & 0x8000) return at;
  }
  return null;
}

/** The word at an offset into `buf`. */
export const word = (buf: Buffer, at: number): number => buf.readUInt32LE(at);

/** An instruction's fields: its opcode, its two registers and its immediate, unsigned. */
export const op = (w: number): number => w >>> 26;
export const rs = (w: number): number => (w >>> 21) & 31;
export const rt = (w: number): number => (w >>> 16) & 31;
export const imm = (w: number): number => w & 0xffff;

export const signed16 = (value: number): number => (value << 16) >> 16;

/** Opcodes whose I-type word writes its `rt`: arithmetic and logic with an
 * immediate, and loads. */
const WRITES_RT = new Set([
  0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x20, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26,
]);

/**
 * Whether the word writes register `reg`: the register its kind writes — an
 * R-type's `rd`, a load's or immediate op's `rt`, `mfc1`'s `rt`, `jal`'s
 * `$ra`. Branches and stores write nothing; what a call makes a callee write
 * isn't modelled.
 */
export function writesReg(w: number, reg: number): boolean {
  if (reg === 0) return false;
  const kind = w >>> 26;
  if (kind === 0x00 || kind === 0x1c) return ((w >>> 11) & 31) === reg; // SPECIAL, SPECIAL2: rd
  if (kind === 0x1f) return ((w >>> 16) & 31) === reg; // SPECIAL3 (ext, ins, seb, seh): rt
  if (kind === 0x11) return ((w >>> 21) & 31) === 0x00 && ((w >>> 16) & 31) === reg; // mfc1: rt
  if (kind === 0x03) return reg === RA;
  return WRITES_RT.has(kind) && ((w >>> 16) & 31) === reg;
}

/** The address a `lui reg, hi` + `lw reg2, lo(reg)` pair loads from. */
export function luiLwAddress(lui: number, lw: number): number {
  return ((lui & 0xffff) * 0x10000 + signed16(lw & 0xffff)) >>> 0;
}

/** A tiny MIPS assembler: instructions, labels and branches resolved on `link`. */
export class Assembler {
  private readonly items: (number | ((pc: number, base: number) => number))[] = [];
  private readonly labels = new Map<string, number>();

  label(name: string): void {
    if (this.labels.has(name)) throw new Error(`Duplicate label ${name}`);
    this.labels.set(name, this.items.length);
  }
  emit(word: number): void {
    this.items.push(word >>> 0);
  }
  r(rs: number, rt: number, rd: number, sa: number, funct: number): void {
    this.emit((rs << 21) | (rt << 16) | (rd << 11) | (sa << 6) | funct);
  }
  i(op: number, rs: number, rt: number, imm: number): void {
    this.emit((op << 26) | (rs << 21) | (rt << 16) | (imm & 0xffff));
  }
  branch(op: number, rs: number, rt: number, label: string): void {
    this.items.push((pc) => {
      const target = this.labels.get(label);
      if (target === undefined) throw new Error(`No label ${label}`);
      const offset = target - (pc + 1);
      if (offset < -0x8000 || offset > 0x7fff) {
        throw new Error(`Branch to ${label} out of range (${offset})`);
      }
      return ((op << 26) | (rs << 21) | (rt << 16) | (offset & 0xffff)) >>> 0;
    });
  }
  jal(target: number): void {
    this.emit((0x03 << 26) | ((target >>> 2) & 0x03ffffff));
  }
  j(target: number): void {
    this.emit((0x02 << 26) | ((target >>> 2) & 0x03ffffff));
  }
  /** `jal` to a label in this code; needs `link(base)`. */
  jalLabel(label: string): void {
    this.items.push((_pc, base) => {
      const target = this.labels.get(label);
      if (target === undefined) throw new Error(`No label ${label}`);
      return ((0x03 << 26) | (((base + target * 4) >>> 2) & 0x03ffffff)) >>> 0;
    });
  }
  /** `lui reg, hi` + `addiu reg, reg, lo`: a label's address; needs `link(base)`. */
  addressOf(reg: number, label: string): void {
    const address = (base: number) => {
      const target = this.labels.get(label);
      if (target === undefined) throw new Error(`No label ${label}`);
      return base + target * 4;
    };
    this.items.push((_pc, base) => ((0x0f << 26) | (reg << 16) | hi16(address(base))) >>> 0);
    this.items.push(
      (_pc, base) => ((0x09 << 26) | (reg << 21) | (reg << 16) | (address(base) & 0xffff)) >>> 0,
    );
  }
  /** A label's address as a data word; needs `link(base)`. */
  wordOf(label: string): void {
    this.items.push((_pc, base) => {
      const target = this.labels.get(label);
      if (target === undefined) throw new Error(`No label ${label}`);
      return (base + target * 4) >>> 0;
    });
  }
  /** How many words so far. */
  get length(): number {
    return this.items.length;
  }
  /** Where a label lands, in words from the start. */
  offsetOf(label: string): number {
    const target = this.labels.get(label);
    if (target === undefined) throw new Error(`No label ${label}`);
    return target;
  }
  /** `lui reg, hi(address)` + `lw reg, lo(address)(reg)`. */
  loadWord(reg: number, address: number): void {
    this.i(0x0f, 0, reg, (address + 0x8000) >>> 16);
    this.i(0x23, reg, reg, address & 0xffff);
  }

  /** The words, with branches resolved; `base` is the vaddr of the first, for `jalLabel`. */
  link(base = 0): number[] {
    return this.items.map((item, pc) => (typeof item === "number" ? item : item(pc, base)));
  }
}

export const ADDU = 0x21;
export const SUBU = 0x23;
export const SLT = 0x2a;
export const SLTU = 0x2b;
export const JR = 0x08;
export const ADDIU = 0x09;
export const SLTIU = 0x0b;
export const ANDI = 0x0c;
export const ORI = 0x0d;
export const LUI = 0x0f;
export const LW = 0x23;
export const SW = 0x2b;
export const LH = 0x21;
export const LHU = 0x25;
export const SH = 0x29;
export const BEQ = 0x04;
export const BNE = 0x05;
export const BEQL = 0x14;
export const BNEL = 0x15;
/** `bgez` is opcode REGIMM with rt = BGEZ. */
export const REGIMM = 0x01;
export const BGEZ = 0x01;
export const JALR = 0x09;
export const SLL = 0x00;
export const SRL = 0x02;
export const LB = 0x20;
export const LBU = 0x24;
export const SB = 0x28;
/** `bltz` is opcode REGIMM with rt = BLTZ. */
export const BLTZ = 0x00;

/** `jal target`, as a word. */
export const jalTo = (target: number): number =>
  ((0x03 << 26) | ((target >>> 2) & 0x03ffffff)) >>> 0;

/** `j target`, as a word. */
export const jTo = (target: number): number => ((0x02 << 26) | ((target >>> 2) & 0x03ffffff)) >>> 0;

/** The target of a `jal` or `j` at `pc`. */
export const jumpTarget = (word: number, pc: number): number =>
  (((pc + 4) & 0xf0000000) | ((word & 0x03ffffff) << 2)) >>> 0;

/** Whether a word is a branch: REGIMM, `beq`, `bne`, `blez`, `bgtz` and their likely forms. */
export const isBranch = (word: number): boolean => {
  const op = word >>> 26;
  return op === 0x01 || (op >= 0x04 && op <= 0x07) || (op >= 0x14 && op <= 0x17);
};

/** The target of a branch at `pc`. */
export const branchTarget = (word: number, pc: number): number =>
  (pc + 4 + signed16(word & 0xffff) * 4) >>> 0;

/** The high half for a `lui` that a sign-extended low half completes. */
export const hi16 = (value: number): number => ((value + 0x8000) >>> 16) & 0xffff;

/** A `lui` + sign-extended 16-bit low half pair's value. */
export const hiLo = (lui: number, low: number): number =>
  ((lui & 0xffff) * 0x10000 + signed16(low & 0xffff)) >>> 0;

/** `nop`. */
export const NOP = 0;
/** `jr $ra`. */
export const JR_RA = 0x03e00008;
/** `move rd, rs`, as the game's compiler writes it: `addu rd, rs, $zero`. */
export const move = (rd: number, rs: number): number => ((rs << 21) | (rd << 11) | ADDU) >>> 0;
/** `li rt, value` for a 16-bit `value`: `addiu rt, $zero, value`. */
export const li = (rt: number, value: number): number =>
  ((ADDIU << 26) | (rt << 16) | (value & 0xffff)) >>> 0;

/** A float's single-precision bits, as a word. */
export const floatBits = (value: number): number => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(value);
  return b.readUInt32LE(0);
};

/**
 * Every offset in `buf`, from `from` up to `to`, where `words` match: each word
 * read is passed through `mask` (with its index) first, and a null matches any.
 */
export function findAll(
  buf: Buffer,
  words: readonly (number | null)[],
  from = 0,
  to = buf.length,
  mask: (word: number, k: number) => number = (w) => w,
): number[] {
  const found: number[] = [];
  for (let at = from; at + words.length * 4 <= to; at += 4) {
    let k = 0;
    while (k < words.length) {
      const w = words[k];
      if (w !== null && mask(buf.readUInt32LE(at + k * 4), k) !== w) break;
      k++;
    }
    if (k === words.length) found.push(at);
  }
  return found;
}

/** `findAll` over a segment's code, as vaddrs. */
export const findAllInSegment = (
  buf: Buffer,
  segment: Segment,
  words: readonly (number | null)[],
  mask?: (word: number, k: number) => number,
): number[] =>
  findAll(buf, words, segment.offset, segment.offset + segment.size, mask).map(
    (at) => segment.vaddr + (at - segment.offset),
  );

/** A segment's file offset of `vaddr`. */
export const segmentOffset =
  (segment: Pick<Segment, "offset" | "vaddr">) =>
  (vaddr: number): number =>
    segment.offset + (vaddr - segment.vaddr);

/** The word at `vaddr` in a segment of `buf`, unchecked. */
export const segmentWords =
  (buf: Buffer, segment: Pick<Segment, "offset" | "vaddr">) =>
  (vaddr: number): number =>
    buf.readUInt32LE(segment.offset + (vaddr - segment.vaddr));

/** The word at `vaddr` in a segment of `buf`, or 0 outside the segment. */
export const segmentWordsOr0 =
  (buf: Buffer, segment: Segment) =>
  (vaddr: number): number =>
    vaddr >= segment.vaddr && vaddr + 4 <= segment.vaddr + segment.size
      ? buf.readUInt32LE(segment.offset + (vaddr - segment.vaddr))
      : 0;

/** The word at `vaddr` in code loaded at `base` (an overlay's), or 0 outside `base` to `end`. */
export const codeWordsOr0 =
  (code: Buffer, base: number, end = base + code.length) =>
  (vaddr: number): number =>
    vaddr >= base && vaddr + 4 <= end ? code.readUInt32LE(vaddr - base) : 0;
