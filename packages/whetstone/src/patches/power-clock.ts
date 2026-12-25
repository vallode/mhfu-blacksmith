/**
 * `scePowerSetClockFrequency` for the blob, which the game doesn't import: it
 * never sets the PSP's clock, so it runs at the 222 MHz a PSP starts at. 60 FPS
 * raises it while it's on (`blob/frames60.c`; `docs/frame-rate.md`).
 *
 * The game imports one call of `scePower`, `scePowerRegisterCallback` (EU:
 * its entry in the import table at 0x0890E8F0, NID at 0x0890F01C, stub at
 * 0x0890E580). A library's NIDs, and its stubs, are each in a row, and other
 * libraries' follow its own, so both lists are made again with one more in
 * the Guild Card cave and the entry pointed at them. The game still calls the
 * old stub, which now jumps to the new one.
 */
import { codeSegment, jTo, type Segment, segmentOffset } from "./mips.js";

export const SET_CLOCK_NID = 0x737486f2;
const REGISTER_CALLBACK_NID = 0x04b7766e;
const JR_RA = 0x03e00008;

/** The cave words it takes: two NIDs and two stubs of two words. */
export const POWER_CLOCK_WORDS = 6;

export interface PowerImport {
  /** The library's entry in the import table, and its one stub. */
  entry: number;
  stub: number;
}

/** The game's `scePower` entry, or why it can't take another call. */
export function findPowerImport(
  elf: Buffer,
  segment: Segment | null = codeSegment(elf),
): PowerImport | string {
  if (!segment) return "the EBOOT isn't an ELF";
  const offsetOf = segmentOffset(segment);
  const within = (vaddr: number) =>
    vaddr >= segment.vaddr && vaddr + 4 <= segment.vaddr + segment.size;
  const at = (vaddr: number) => (within(vaddr) ? elf.readUInt32LE(offsetOf(vaddr)) : 0);
  const info = elf.readUInt32LE(elf.readUInt32LE(0x1c) + 12);
  if (info + 0x34 > elf.length) return "this EBOOT's import table wasn't found";
  const bottom = elf.readUInt32LE(info + 0x30);
  for (let entry = elf.readUInt32LE(info + 0x2c); entry < bottom && within(entry);) {
    const counts = at(entry + 8);
    const words = counts & 0xff;
    if (words === 0) break;
    if (at(at(entry + 12)) === REGISTER_CALLBACK_NID) {
      if (counts >>> 16 !== 1 || !within(at(entry + 16) + 4)) break;
      return { entry, stub: at(entry + 16) };
    }
    entry += words * 4;
  }
  return "this EBOOT doesn't import scePower as expected";
}

/** Where the clock call's stub is, for `POWER_CLOCK_WORDS` of cave at `cave`. */
export const clockStub = (cave: number): number => cave + 16;

/** The cave's words: the two NIDs, then their stubs as an EBOOT has them, which the loader fills in. */
export const powerClockWords = (): number[] => [
  REGISTER_CALLBACK_NID,
  SET_CLOCK_NID,
  JR_RA,
  0,
  JR_RA,
  0,
];

/** Points the library's entry at the lists at `cave`, and the game's stub at its new one. */
export function writePowerImport(
  out: Buffer,
  segment: Segment,
  found: PowerImport,
  cave: number,
): void {
  const offsetOf = segmentOffset(segment);
  out.writeUInt16LE(2, offsetOf(found.entry + 10));
  out.writeUInt32LE(cave, offsetOf(found.entry + 12));
  out.writeUInt32LE(cave + 8, offsetOf(found.entry + 16));
  out.writeUInt32LE(jTo(cave + 8), offsetOf(found.stub));
  out.writeUInt32LE(0, offsetOf(found.stub + 4));
}
