/**
 * A save folder of its own: a Whetstone disc keeps its hunter in
 * `SAVEDATA/WHSTONE_<disc>`, not in the folder the unmodified game uses
 * (`ULES01213`, `ULUS10391`, `ULJM05500`), so a patched disc never reads or
 * overwrites a vanilla save, and each of the EU, US, JP and FUComplete
 * discs has its own. Always on; not a setting.
 *
 * What the game does (EU addresses): the save is `MHP2NDG.BIN` in a folder
 * `sceUtilitySavedata` names by joining two strings of its parameter block,
 * the game's name (13 bytes) and the save's (20). Four places that save,
 * load, check and delete `strcpy` both in: the game's is its own copy of its
 * disc ID, at 0x089B4DB8, and the save's the `<>` at 0x089B4DC4, which stands
 * for none. The file name is at 0x089B4DC8 after them. The other copies of
 * the ID (the data install's `ULES01213DAT`, the game ID the network code
 * sends, `ULES00851` for Freedom Unite's predecessor) are left as they are.
 *
 * The PSP's firmware takes only A to Z and 0 to 9 in the game's name, and
 * answers anything else, `WHSTONE_EU` with its underscore too, with
 * 0x80110308 (a load) or 0x80110388 (a save) before it looks for a file.
 * PPSSPP doesn't check. The save's name may have an underscore, so the
 * folder is `WHSTONE` and `_EU`: the same one on the memory stick. The ID's
 * string has 12 bytes to itself, which hold both names, and the
 * `lui`/`addiu` pair that loads the `<>` after each load of the ID points at
 * the second. Other places use the `<>` too, so it stays.
 *
 * FUComplete is a JP disc, `ULJM05500` too: it's told apart by the loader
 * its EBOOT reads (`isFuComplete`). That loader (1.4.0's `PRELOAD.BIN`,
 * installed in `SAVEDATA/FUCDAT` on the memory stick) runs at boot and
 * copies `ULUS10391` or `ULES01213` over the game's three copies of the ID
 * (FUC 0x089AE784, +0x1180 and +0x17D4, the last the save's), so a name
 * written there is lost: with `WHSTONE` and `_JP` there, the save's name
 * starts at the ID's last digit, and the folder is `ULUS103911`. FUC's names go elsewhere in the EBOOT instead: four
 * words of padding after a function's return (FUC 0x0880CE70, which nothing
 * refers to), and the pairs that load the ID point there too.
 *
 * FUComplete 1.2 and older have no loader: their EBOOT has `ULUS10391` or
 * `ULES01213` in the ID's place on a disc that says `ULJM05500`, which tells
 * them apart here. The rest of Whetstone takes them for JP, as this does
 * their Japanese build, which keeps the ID and saves in `WHSTONE_JP`.
 *
 * The patch finds the string by its surroundings (the ID, then `MHP2NDG.BIN`
 * within 16 bytes), so it doesn't depend on the region's address.
 */
import type { Edits } from "../edits.js";
import type { Report } from "../report.js";
import { isFuComplete, isFuComplete13 } from "./fucomplete.js";
import { ADDIU, LUI, codeSegment, hi16, type Segment, JR_RA } from "./mips.js";

const SAVE_FILE = Buffer.from("MHP2NDG.BIN\0", "latin1");
/** The save's name that stands for none, right before the file name. */
const NO_SAVE_NAME = Buffer.from("<>\0", "latin1");
/** The folder's first part, `sceUtilitySavedata`'s game name: A to Z and 0 to 9 only. */
export const GAME_NAME = "WHSTONE";
/** The bytes the ID's string has to itself. */
const ID_ROOM = 12;
/** The words of padding FUComplete's two names go in. */
const PAD_WORDS = 4;

export interface SaveFolderResult {
  from: string;
  to: string;
  /** Where the name went: in the ID's own string, or in padding the code was pointed at. */
  where: "in place" | "padding";
  /** Why the folder is one name, which a PSP refuses, when it couldn't be split in two. */
  whole?: string;
}

/** How far after a `lui` its low half can be (words). */
const PAIR_WINDOW = 10;

/** A `lui`/`addiu` pair: where both words are, and whether something else uses the `lui` too. */
interface AddressLoad {
  lui: number;
  low: number;
  shared: boolean;
}

/** Every `lui`/`addiu` pair in the code that loads `target`. */
function addressLoads(elf: Buffer, seg: Segment, target: number): AddressLoad[] {
  const end = seg.offset + seg.size;
  const found: AddressLoad[] = [];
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
    found.push({ lui: at, low: hits[0]!, shared: users.length !== 1 });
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
 * Zero words right after a function's return and its delay slot (the
 * padding before the next function), which nothing refers to: where
 * FUComplete's names can go. Their offset into the file, or null.
 */
function findPadding(elf: Buffer, seg: Segment): number | null {
  const end = seg.offset + seg.size;
  for (let at = seg.offset + 8; at + PAD_WORDS * 4 + 4 <= end; at += 4) {
    if (elf.readUInt32LE(at - 8) !== JR_RA) continue;
    if (elf.subarray(at, at + PAD_WORDS * 4).some((byte) => byte !== 0)) continue;
    // More zeros may be a table the game fills in, not padding.
    if (elf.readUInt32LE(at + PAD_WORDS * 4) === 0) continue;
    const vaddr = at - seg.offset + seg.vaddr;
    if (!isReferenced(elf, seg, vaddr, vaddr + PAD_WORDS * 4)) return at;
  }
  return null;
}

/** Where the EBOOT has `id` as the save's: followed (after its padding) by the save's file name. */
function findSaveId(eboot: Buffer, id: string): number[] {
  const name = Buffer.from(`${id}\0`, "latin1");
  const found: number[] = [];
  for (let at = eboot.indexOf(name); at !== -1; at = eboot.indexOf(name, at + 1)) {
    const next = eboot.indexOf(SAVE_FILE, at);
    if (next !== -1 && next - at <= 16) found.push(at);
  }
  return found;
}

/** The ID the unmodified disc saves under: its own, or the one FUComplete 1.2 and older put there. */
function savedId(eboot: Buffer, discId: string): string {
  if (discId !== "ULJM05500") return discId;
  return ["ULUS10391", "ULES01213"].find((id) => findSaveId(eboot, id).length > 0) ?? discId;
}

/** The folder a disc's Whetstone save goes in. */
export function whetstoneSaveFolder(discId: string, vanillaEboot: Buffer): string | null {
  if (isFuComplete(vanillaEboot) || savedId(vanillaEboot, discId) !== discId)
    return `${GAME_NAME}_FUC`;
  switch (discId) {
    case "ULES01213":
      return `${GAME_NAME}_EU`;
    case "ULUS10391":
      return `${GAME_NAME}_US`;
    case "ULJM05500":
      return `${GAME_NAME}_JP`;
    default:
      return null;
  }
}

/** Whether discs up to 2026.12.24.3 made from this one saved elsewhere (docs/boot.md). */
export const saveFolderMoved = (discId: string, vanillaEboot: Buffer): boolean =>
  isFuComplete13(vanillaEboot) || savedId(vanillaEboot, discId) !== discId;

/** Where the code loads the ID, and the `<>` after each: what the patch points elsewhere, or why it can't. */
function findNameLoads(elf: Buffer, seg: Segment, idAt: number) {
  const none = elf.indexOf(NO_SAVE_NAME, idAt);
  if (none === -1 || none > elf.indexOf(SAVE_FILE, idAt)) {
    return "the save's empty name isn't after the ID";
  }
  const ids = addressLoads(elf, seg, idAt - seg.offset + seg.vaddr);
  if (ids.length === 0) return "no code loads the save folder's string";
  const nones = addressLoads(elf, seg, none - seg.offset + seg.vaddr);
  const saves: AddressLoad[] = [];
  for (const { low } of ids) {
    const save = nones.find(({ lui }) => lui > low && lui - low <= PAIR_WINDOW * 4);
    if (!save) return "a load of the ID has no save name after it";
    saves.push(save);
  }
  return { ids, saves };
}

/** Points the game's save at its own folder (see above), or says why not. */
export function patchSaveFolder(
  vanillaEboot: Buffer,
  discId: string,
  edits: Edits,
): SaveFolderResult | string {
  const folder = whetstoneSaveFolder(discId, vanillaEboot);
  if (folder === null) return `no folder is set for ${discId}`;
  const fuc = folder === `${GAME_NAME}_FUC`;
  const from = savedId(vanillaEboot, discId);
  const names = Buffer.from(`${GAME_NAME}\0${folder.slice(GAME_NAME.length)}\0`, "latin1");
  if (names.length > (fuc ? PAD_WORDS * 4 : ID_ROOM)) {
    throw new Error(`${folder} is too long for its place`);
  }
  const found = findSaveId(vanillaEboot, from);
  if (found.length !== 1) {
    return `the save folder's name was found ${found.length} times in the EBOOT, not once`;
  }
  const idAt = found[0]!;
  const seg = codeSegment(vanillaEboot);
  const loads = seg ? findNameLoads(vanillaEboot, seg, idAt) : "the EBOOT isn't an ELF";
  // A pair's `lui` is rewritten with it, so nothing else may use one that is.
  const shared =
    typeof loads !== "string" && [...loads.saves, ...(fuc ? loads.ids : [])].some((l) => l.shared);
  const problem =
    typeof loads === "string" ? loads : shared ? "a load of the names is shared" : null;

  if (!seg || typeof loads === "string" || problem !== null) {
    if (fuc) return problem!;
    // The whole name over the ID: a PSP refuses it, but the save stays apart in PPSSPP.
    const eboot = edits.eboot();
    eboot.fill(0, idAt, idAt + ID_ROOM);
    eboot.write(folder, idAt, "latin1");
    return { from, to: folder, where: "in place", whole: problem! };
  }

  const at = fuc ? findPadding(vanillaEboot, seg) : idAt;
  if (at === null) return "the EBOOT has no padding to hold the name";
  const address = at - seg.offset + seg.vaddr;
  const eboot = edits.eboot();
  names.copy(eboot, at);
  const point = ({ lui, low }: AddressLoad, to: number) => {
    eboot.writeUInt16LE(hi16(to), lui);
    eboot.writeUInt16LE(to & 0xffff, low);
  };
  if (fuc) for (const load of loads.ids) point(load, address);
  for (const load of loads.saves) point(load, address + GAME_NAME.length + 1);
  return { from, to: folder, where: fuc ? "padding" : "in place" };
}

/** Its notes word a part left out as "isn't in this image", which `pnpm check:discs` looks for. */
export function saveFolderReport(result: SaveFolderResult | string): Report {
  if (typeof result === "string") {
    return {
      title: "Save folder",
      notes: [`A save folder of its own isn't in this image: ${result}.`],
      lines: [],
      summary: `Save folder: not separated (${result})`,
    };
  }
  // What FUComplete's loader makes of the ID at boot, by its save setting.
  const from =
    result.where === "padding" && result.from === "ULJM05500"
      ? "ULUS10391 or ULES01213"
      : result.from;
  return {
    title: "Save folder",
    notes: [
      `The hunter is saved in SAVEDATA/${result.to}, not ${from}, so a vanilla save is never read or overwritten. To carry one over, copy the folder's files into the new one.`,
      ...(result.whole
        ? [
            `Saving on a PSP or a PS Vita isn't in this image: ${result.whole}. PPSSPP saves as usual.`,
          ]
        : []),
    ],
    lines: [],
    summary: `Save folder: ${result.to}${result.whole ? ` (PPSSPP only: ${result.whole})` : ""}`,
  };
}
