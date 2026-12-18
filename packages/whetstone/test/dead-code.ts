/**
 * Whether anything that still runs can reach a range of EBOOT code: the proof
 * behind the room `data-install.ts` frees, run on the real discs.
 */
import { elfLoadSegments } from "mhfu-extract/src/container/elf.js";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import {
  branchTarget,
  imm,
  isBranch,
  jumpTarget,
  op,
  rs,
  rt,
  signed16,
  writesReg,
} from "../src/patches/mips.js";

/** A piece of code by its load address: the EBOOT's segments, or an overlay. */
export interface CodeImage {
  name: string;
  /** The vaddr of `buf[0]`. */
  base: number;
  buf: Buffer;
  /** Where its words start in `buf` (an overlay's header isn't code). */
  from: number;
  /** Past this vaddr its words are data only, not read as instructions: the EBOOT's `.text` end. */
  codeEnd?: number;
}

/** The end of an ELF's `.text`, by its section headers. */
function textEnd(elf: Buffer): number {
  const shoff = elf.readUInt32LE(0x20);
  const count = elf.readUInt16LE(0x30);
  const names = shoff + elf.readUInt16LE(0x32) * 40;
  const strings = elf.readUInt32LE(names + 16);
  for (let i = 0; i < count; i++) {
    const h = shoff + i * 40;
    const at = strings + elf.readUInt32LE(h);
    if (elf.toString("latin1", at, at + 6) === ".text\0")
      return elf.readUInt32LE(h + 12) + elf.readUInt32LE(h + 20);
  }
  throw new Error("the EBOOT has no .text");
}

/** The EBOOT's loaded segments, as images. */
export function ebootImages(elf: Buffer): CodeImage[] {
  const codeEnd = textEnd(elf);
  return elfLoadSegments(elf).map((s) => ({
    name: "EBOOT",
    base: s.vaddr,
    buf: elf.subarray(s.offset, s.offset + s.fileSize),
    from: 0,
    codeEnd,
  }));
}

/** An overlay file's words, loaded at the base its header names. */
export function overlayImage(name: string, file: Buffer): CodeImage {
  return { name, base: parseOvl(file).loadBase, buf: file, from: 0x80 };
}

const LOADS_STORES = new Set([0x20, 0x21, 0x23, 0x24, 0x25, 0x28, 0x29, 0x2b, 0x31, 0x39]);

/**
 * Every word in `images`, outside `[from, to)` itself, that could take the
 * game into the range: a jump or branch to it, a word holding an address in
 * it, or a `lui` whose register an `addiu`, `ori`, load or store within 64
 * words turns into one. Words are read as code wherever they are, so data
 * that happens to look like a jump is listed too: over-careful, never under.
 */
export function referencesInto(from: number, to: number, images: readonly CodeImage[]): string[] {
  const inside = (a: number) => a >= from && a < to;
  const his = new Set<number>();
  for (let hi = (from >>> 16) - 1; hi <= ((to - 1) >>> 16) + 1; hi++) his.add(hi);
  const found: string[] = [];
  for (const image of images) {
    const { buf, base } = image;
    const at = (k: number) => `${image.name} 0x${(base + k).toString(16)}`;
    for (let k = image.from; k + 4 <= buf.length; k += 4) {
      const v = base + k;
      if (image.name === "EBOOT" && inside(v)) continue;
      const w = buf.readUInt32LE(k);
      const o = op(w);
      if (inside(w) && (w & 3) === 0) found.push(`${at(k)}: holds 0x${w.toString(16)}`);
      if (image.codeEnd !== undefined && v >= image.codeEnd) continue;
      const jump = jumpTarget(w, v);
      if ((o === 2 || o === 3) && inside(jump))
        found.push(`${at(k)}: jumps to 0x${jump.toString(16)}`);
      const branch = branchTarget(w, v);
      if (isBranch(w) && inside(branch))
        found.push(`${at(k)}: branches to 0x${branch.toString(16)}`);
      if (o !== 0x0f || !his.has(imm(w))) continue;
      const reg = rt(w);
      for (let n = k + 4; n < Math.min(k + 4 + 64 * 4, buf.length); n += 4) {
        const u = buf.readUInt32LE(n);
        const uo = op(u);
        if (rs(u) === reg && (uo === 0x09 || uo === 0x0d || LOADS_STORES.has(uo))) {
          const low = uo === 0x0d ? imm(u) : signed16(u);
          const address = ((imm(w) << 16) + low) >>> 0;
          if (inside(uo === 0x0d ? ((imm(w) << 16) | imm(u)) >>> 0 : address))
            found.push(`${at(k)}: lui makes 0x${address.toString(16)} at ${at(n)}`);
        }
        if (writesReg(u, reg)) break;
      }
    }
  }
  return found;
}
