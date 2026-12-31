/**
 * System calls for the blob that the game doesn't import, added to a library
 * it does. A library's NIDs, and its stubs, are each in a row, and other
 * libraries' follow its own, so both lists are made again with the new ones
 * in the Guild Card cave and the library's entry pointed at them. The game
 * still calls its old stubs, which now jump to the new ones.
 */
import { codeSegment, jTo, type Segment, segmentOffset } from "./mips.js";

const JR_RA = 0x03e00008;

/** Calls to add to the library that has the call `beside`: their NIDs, by the extern the blob has each as. */
export interface MoreImports {
  library: string;
  beside: number;
  add: Record<string, number>;
}

/**
 * Each once, as features may share one, or it throws: each makes its library's
 * lists again from the game's, so a second one for a library would leave the
 * first's calls out.
 */
export function onePerLibrary(list: readonly MoreImports[]): readonly MoreImports[] {
  const each = [...new Set(list)];
  const seen = new Set<string>();
  for (const { library } of each) {
    if (seen.has(library))
      throw new Error(`two features add calls to ${library}: put them in one MoreImports`);
    seen.add(library);
  }
  return each;
}

export interface LibraryImport {
  /** The library's entry in the import table, its NIDs and its first stub. */
  entry: number;
  nids: number[];
  stubs: number;
}

/** The library the game imports `beside` from, or why it can't take more calls. */
export function findLibrary(
  elf: Buffer,
  { library, beside, add }: MoreImports,
  segment: Segment | null = codeSegment(elf),
): LibraryImport | string {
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
    const nids = Array.from({ length: counts >>> 16 }, (_, k) => at(at(entry + 12) + k * 4));
    if (nids.includes(beside)) {
      const stubs = at(entry + 16);
      if (!within(stubs) || !within(stubs + nids.length * 8 - 4)) break;
      if (Object.values(add).some((nid) => nids.includes(nid))) break;
      return { entry, nids, stubs };
    }
    entry += words * 4;
  }
  return `this EBOOT doesn't import ${library} as expected`;
}

/** The cave words the lists take: a NID and a stub of two words for each call. */
export const moreImportsWords = (found: LibraryImport, { add }: MoreImports): number =>
  (found.nids.length + Object.keys(add).length) * 3;

/** Where each new call's stub is, for lists at `cave`. */
export function moreStubs(
  found: LibraryImport,
  { add }: MoreImports,
  cave: number,
): Record<string, number> {
  const first = cave + (found.nids.length + Object.keys(add).length) * 4;
  return Object.fromEntries(
    Object.keys(add).map((name, k) => [name, first + (found.nids.length + k) * 8]),
  );
}

/** The cave's words: the NIDs, then their stubs as an EBOOT has them, which the loader fills in. */
export function moreImportsCode(found: LibraryImport, { add }: MoreImports): number[] {
  const nids = [...found.nids, ...Object.values(add)];
  return [...nids, ...nids.flatMap(() => [JR_RA, 0])];
}

/** Points the library's entry at the lists at `cave`, and the game's stubs at its new ones. */
export function writeMoreImports(
  out: Buffer,
  segment: Segment,
  found: LibraryImport,
  { add }: MoreImports,
  cave: number,
): void {
  const offsetOf = segmentOffset(segment);
  const count = found.nids.length + Object.keys(add).length;
  const stubs = cave + count * 4;
  out.writeUInt16LE(count, offsetOf(found.entry + 10));
  out.writeUInt32LE(cave, offsetOf(found.entry + 12));
  out.writeUInt32LE(stubs, offsetOf(found.entry + 16));
  found.nids.forEach((_, k) => {
    out.writeUInt32LE(jTo(stubs + k * 8), offsetOf(found.stubs + k * 8));
    out.writeUInt32LE(0, offsetOf(found.stubs + k * 8 + 4));
  });
}

/** The PDP sockets open now (hunt-rejoin.c). */
export const ADHOC_STAT: MoreImports = {
  library: "sceNetAdhoc",
  beside: 0xe1d621d7, // sceNetAdhocInit
  add: { sceNetAdhocGetPdpStat: 0xc7c1fc57 },
};

/** What joins a group from the scan's list, and says when that's through: the game has the system's dialog do both. */
export const ADHOC_JOIN: MoreImports = {
  library: "sceNetAdhocctl",
  beside: 0xe26f226e, // sceNetAdhocctlInit
  add: { sceNetAdhocctlJoin: 0x5e7f79c9, sceNetAdhocctlGetState: 0x75ecd386 },
};
