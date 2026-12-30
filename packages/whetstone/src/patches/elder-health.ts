/**
 * Where the save keeps the elder dragons' health between quests: a table of
 * `{ s16 health left; u8 broken; u8 }` by row of ranks, eight to a row. The
 * game's loader (EU 0x088727CC) reads a dragon's as it comes, and puts its
 * full health there where it has none.
 */
import { findUnique, maskImmediates, masked, type Segment } from "./mips.js";

/** EU and US, from the loader: `entry = save + row + slot * 4 + TABLE; if (!entry->health) entry->health = full[row][slot]`. */
const LOADER = [
  0x3c010006, // lui at,6
  0x00c52821, // addu a1,a2,a1
  0x3421a54a, // ori at,at,0xa54a
  0x00a12821, // addu a1,a1,at
  0x84a60000, // lh a2,0(a1)
  0x54c0000b, // bnel a2,zero,…
  0x306300ff, // andi v1,v1,0xff
  0x3c06089b, // lui a2,…
  0x00043900, // sll a3,a0,4
  0x24c6818c, // addiu a2,a2,…
  0x00c73821, // addu a3,a2,a3
  0x306600ff, // andi a2,v1,0xff
  0x00063040, // sll a2,a2,1
  0x00c73021, // addu a2,a2,a3
  0x84c60000, // lh a2,0(a2)
  0xa4a60000, // sh a2,0(a1)
];

/** JP and FUComplete: the same in other registers. */
const LOADER_JP = [
  0x3c010006, // lui at,6
  0x00c31821, // addu v1,a2,v1
  0x3421a54a, // ori at,at,0xa54a
  0x00611821, // addu v1,v1,at
  0x84660000, // lh a2,0(v1)
  0x54c0000b, // bnel a2,zero,…
  0x308400ff, // andi a0,a0,0xff
  0x3c06089a, // lui a2,…
  0x00053900, // sll a3,a1,4
  0x24c6522c, // addiu a2,a2,…
  0x00c73821, // addu a3,a2,a3
  0x308600ff, // andi a2,a0,0xff
  0x00063040, // sll a2,a2,1
  0x00c73021, // addu a2,a2,a3
  0x84c60000, // lh a2,0(a2)
  0xa4660000, // sh a2,0(v1)
];

/** The table's offset in the save, or why not. */
export function findElderHealth(eboot: Buffer, segment: Segment): number | string {
  const [west, japan] = findUnique(
    eboot,
    segment,
    [masked(LOADER), masked(LOADER_JP)],
    maskImmediates,
  );
  const at = west ?? japan;
  if (at == null) return "this EBOOT's elder dragons' health wasn't found in the save";
  const word = (k: number) => eboot.readUInt32LE(segment.offset + at - segment.vaddr + k * 4);
  return (((word(0) & 0xffff) << 16) | (word(2) & 0xffff)) >>> 0;
}
