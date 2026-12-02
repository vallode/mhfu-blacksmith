/**
 * A save folder of its own: a Whetstone disc keeps its hunter in
 * `SAVEDATA/WHSTONE_<disc>`, not in the folder the unmodified game uses
 * (`ULES01213`, `ULUS10391`, `ULJM05500`), so a patched disc never reads or
 * overwrites a vanilla save, and each of the EU, US, JP and FUComplete
 * discs has its own. Always on; not a setting.
 *
 * What the game does (EU addresses): the save is `MHP2NDG.BIN` in a folder
 * named by the game's own copy of its disc ID, a string at 0x089B4DB8 that
 * `sceUtilitySavedata`'s parameter block takes a `strcpy` of (at +0x54, from
 * four places that save, load, check and delete), with the file name at
 * 0x089B4DC8 after it. The string has 12 bytes to itself before the next
 * (the empty one at 0x089B4DC4), so a name of up to 11 characters goes
 * where the ID was. The other copies of the ID (the data install's
 * `ULES01213DAT`, the game ID the network code sends, `ULES00851` for Freedom
 * Unite's predecessor) are left as they are.
 *
 * FUComplete is a JP disc, `ULJM05500` too: it's told apart by the
 * `disc0:/FUC/PRELOAD.BIN` its EBOOT loads. Its `PRELOAD.BIN` (installed in
 * `SAVEDATA/FUCDAT` on the memory stick, not on the disc) runs at boot and
 * copies `ULUS10391` or `ULES01213` over the game's three copies of the ID
 * (FUC 0x089AE784, +0x1180 and +0x17D4, the last the save's), so a name
 * written there is lost. FUC's save goes in a name stored elsewhere in the EBOOT
 * instead: three words of padding after a function's return (FUC 0x0880D7B4,
 * which nothing refers to), and the `lui`/`addiu` pairs that load the old
 * string's address, in the four places that use it, point there.
 *
 * The patch finds the string by its surroundings (the ID, then `MHP2NDG.BIN`
 * within 16 bytes), so it doesn't depend on the region's address.
 */
import type { Edits } from "../edits.js";
import type { Report } from "../report.js";
import { ADDIU, LUI, codeSegment, hi16, type Segment } from "./mips.js";

const SAVE_FILE = Buffer.from("MHP2NDG.BIN\0", "latin1");
const FUC_MARKER = Buffer.from("disc0:/FUC/PRELOAD.BIN\0", "latin1");
/** The longest folder name the string's slot holds (its NUL goes in the 12th byte). */
const MAX_NAME = 11;

export interface SaveFolderResult {
  from: string;
  to: string;
  /** Where the name went: in the ID's own string, or in padding the code was pointed at. */
  where: "in place" | "padding";
}

const JR_RA = 0x03e00008;
/** How far after a `lui` its low half can be (words). */
const PAIR_WINDOW = 10;

/** Every `lui`/`addiu` pair in the code that loads `target`: where both words are. */
function addressLoads(elf: Buffer, seg: Segment, target: number): { lui: number; low: number }[] {
  const end = seg.offset + seg.size;
  const found: { lui: number; low: number }[] = [];
  for (let at = seg.offset; at + 4 <= end; at += 4) {
    const w = elf.readUInt32LE(at);
    if (w >>> 26 !== LUI) continue;
    const reg = (w >>> 16) & 31;
    const users: number[] = [];
    for (let next = at + 4; next <= at + PAIR_WINDOW * 4 && next + 4 <= end; next += 4) {
      const x = elf.readUInt32LE(next);
      if (x >>> 26 >= 8 && x >>> 26 !== LUI && ((x >>> 21) & 31) === reg) users.push(next);
      // Once the register is loaded with something else, the `lui` isn't used any more.
      if (x >>> 26 >= 8 && x >>> 26 < 0x28 && ((x >>> 16) & 31) === reg) break;
    }
    const hits = users.filter((u) => {
      const x = elf.readUInt32LE(u);
      return (
        x >>> 26 === ADDIU && (((w & 0xffff) << 16) + (((x & 0xffff) << 16) >> 16)) >>> 0 === target
      );
    });
    if (hits.length === 0) continue;
    // The `lui` is rewritten with the pair, so nothing else may use it.
    if (users.length !== 1) throw new Error(`the address load at 0x${at.toString(16)} is shared`);
    found.push({ lui: at, low: hits[0]! });
  }
  return found;
}

/** Whether anything in the image refers to `[from, to)`: a jump, a branch, an address load or a pointer. */
function isReferenced(elf: Buffer, seg: Segment, from: number, to: number): boolean {
  const end = seg.offset + seg.size;
  for (let at = seg.offset; at + 4 <= end; at += 4) {
    const w = elf.readUInt32LE(at);
    const here = at - seg.offset + seg.vaddr;
    const op = w >>> 26;
    if (op === 2 || op === 3) {
      const target = (((w & 0x3ffffff) << 2) | 0x08000000) >>> 0;
      if (target >= from && target < to) return true;
    }
    if (op === 1 || (op >= 4 && op <= 7) || (op >= 0x14 && op <= 0x17)) {
      const target = here + 4 + (((w & 0xffff) << 16) >> 16) * 4;
      if (target >= from && target < to) return true;
    }
    if ((w & 0xdfffffff) >= from && (w & 0xdfffffff) < to) return true;
  }
  // Address loads (a `lui` then a low half) by any page the range touches.
  for (let at = seg.offset; at + 4 <= end; at += 4) {
    const w = elf.readUInt32LE(at);
    if (w >>> 26 !== LUI) continue;
    for (let next = at + 4; next <= at + PAIR_WINDOW * 4 && next + 4 <= end; next += 4) {
      const x = elf.readUInt32LE(next);
      if (x >>> 26 < 8 || x >>> 26 === LUI || ((x >>> 21) & 31) !== ((w >>> 16) & 31)) continue;
      const address = (((w & 0xffff) << 16) + (((x & 0xffff) << 16) >> 16)) >>> 0;
      if (address >= from && address < to) return true;
    }
  }
  return false;
}

/**
 * Three zero words right after a function's return and its delay slot (the
 * padding before the next function), which nothing refers to: where a
 * 12-byte name can go. Its offset into the file, or null.
 */
function findPadding(elf: Buffer, seg: Segment): number | null {
  const end = seg.offset + seg.size;
  for (let at = seg.offset + 8; at + 16 <= end; at += 4) {
    if (elf.readUInt32LE(at - 8) !== JR_RA) continue;
    if (elf.readUInt32LE(at) !== 0 || elf.readUInt32LE(at + 4) !== 0) continue;
    if (elf.readUInt32LE(at + 8) !== 0 || elf.readUInt32LE(at + 12) === 0) continue;
    const vaddr = at - seg.offset + seg.vaddr;
    if (!isReferenced(elf, seg, vaddr, vaddr + 12)) return at;
  }
  return null;
}

/** The folder a disc's Whetstone save goes in. */
export function whetstoneSaveFolder(discId: string, fuc: boolean): string | null {
  if (fuc) return "WHSTONE_FUC";
  switch (discId) {
    case "ULES01213":
      return "WHSTONE_EU";
    case "ULUS10391":
      return "WHSTONE_US";
    case "ULJM05500":
      return "WHSTONE_JP";
    default:
      return null;
  }
}

/** Points the game's save at its own folder (see above), or says why not. */
export function patchSaveFolder(
  vanillaEboot: Buffer,
  discId: string,
  edits: Edits,
): SaveFolderResult | string {
  const fuc = vanillaEboot.includes(FUC_MARKER);
  const folder = whetstoneSaveFolder(discId, fuc);
  if (folder === null) return `no folder is set for ${discId}`;
  if (folder.length > MAX_NAME) throw new Error(`${folder} is too long for the game's slot`);
  const id = Buffer.from(`${discId}\0`, "latin1");

  // The ID followed (after its padding) by the save's file name.
  const found: number[] = [];
  for (let at = vanillaEboot.indexOf(id); at !== -1; at = vanillaEboot.indexOf(id, at + 1)) {
    const next = vanillaEboot.indexOf(SAVE_FILE, at);
    if (next !== -1 && next - at <= 16) found.push(at);
  }
  if (found.length !== 1) {
    return `the save folder's name was found ${found.length} times in the EBOOT, not once`;
  }
  const eboot = edits.eboot();
  const name = Buffer.alloc(MAX_NAME + 1);
  name.write(folder, "latin1");
  if (!fuc) {
    name.copy(eboot, found[0]!);
    return { from: discId, to: folder, where: "in place" };
  }

  // FUComplete rewrites the ID's string at boot: the name goes in padding.
  const seg = codeSegment(vanillaEboot);
  if (!seg) return "the EBOOT isn't an ELF";
  const loads = addressLoads(vanillaEboot, seg, found[0]! - seg.offset + seg.vaddr);
  if (loads.length === 0) return "no code loads the save folder's string";
  const pad = findPadding(vanillaEboot, seg);
  if (pad === null) return "the EBOOT has no padding to hold the name";
  const address = pad - seg.offset + seg.vaddr;
  name.copy(eboot, pad);
  for (const { lui, low } of loads) {
    eboot.writeUInt16LE(hi16(address), lui);
    eboot.writeUInt16LE(address & 0xffff, low);
  }
  return { from: discId, to: folder, where: "padding" };
}

export function saveFolderReport(result: SaveFolderResult | string): Report {
  if (typeof result === "string") {
    return {
      title: "Save folder",
      notes: [`The save folder couldn't be separated on this image: ${result}.`],
      lines: [],
      summary: `Save folder: not separated (${result})`,
    };
  }
  return {
    title: "Save folder",
    notes: [
      `The hunter is saved in SAVEDATA/${result.to}, not ${result.from}, so a vanilla save is never read or overwritten. To carry one over, copy the folder's files into the new one.`,
    ],
    lines: [],
    summary: `Save folder: ${result.to}`,
  };
}
