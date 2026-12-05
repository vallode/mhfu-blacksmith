/**
 * The quest boards' lists of quest IDs. Each board star has a
 * 0-terminated u16 list, reached from one EBOOT pointer table (EU
 * 0x089B1E64, JP 0x089AEF28): entries 0-10 a list per board file, 11-21 the
 * Guild boards per star (G★1-3 are 9-11), 22-32 the Village boards, then
 * subsets. A count function walks them (EU 0x088552E0). The town copies at
 * most 80 IDs a star, so a list can take one more by pointing its entry at
 * a longer copy: the lists are packed, with no room to grow.
 */
import { findUnique, hiLo, maskWord, type Segment } from "./mips.js";

/** The list pointer table's groups: per board file, Guild per star, Village per star. */
export const LIST_GROUP = { guild: 11, village: 22 } as const;
/** The pointer table's entry for a board's star (1-11; Guild 9-11 are G★1-3). */
export const listIndex = (slot: { board: "guild" | "village"; star: number }) =>
  LIST_GROUP[slot.board] + slot.star - 1;

/**
 * The board lists' count function (EU 0x088552E0), masked, up to the `lui`
 * of the pointer table; the `addiu` follows, then `LIST_COUNT_TAIL`.
 */
export const LIST_COUNT_SIGNATURE = [
  0x27bdffe0, 0xafbf0000, 0xafb30000, 0xafb20000, 0xafb10000, 0xafb00000, 0x00809821, 0x00008021,
  0x00009021, 0x324200ff, 0x00021880, 0x3c020000,
];
const LIST_COUNT_TAIL = [
  0x00431021, 0x8c510000, 0x96250000, 0x50a00022, 0x26420001, 0x24020000, 0x50a2001b, 0x26310002,
  0x24020000, 0x10a20017,
];
export const LIST_TABLE_ENTRIES = 33;
/** The town copies at most 80 quests of a star's list. */
export const BOARD_MAX = 80;

/** The board's list pointer table, or why it can't be found. */
export function findListTable(vanillaEboot: Buffer, segment: Segment): number | string {
  const [count] = findUnique(vanillaEboot, segment, [LIST_COUNT_SIGNATURE]);
  if (count == null) return "this EBOOT's quest board lists don't match";
  const at = segment.offset + (count - segment.vaddr);
  const words = (from: number, n: number) =>
    Array.from({ length: n }, (_, k) => vanillaEboot.readUInt32LE(at + (from + k) * 4));
  const [lui, addiu] = words(LIST_COUNT_SIGNATURE.length - 1, 2);
  const tail = words(LIST_COUNT_SIGNATURE.length + 1, LIST_COUNT_TAIL.length).map(maskWord);
  if (addiu! >>> 16 !== 0x2442 || tail.some((w, k) => w !== LIST_COUNT_TAIL[k])) {
    return "this EBOOT's quest board lists don't match";
  }
  return hiLo(lui!, addiu!);
}

/** A u16 list at `vaddr` in the EBOOT, up to its 0. */
export function readList(eboot: Buffer, segment: Segment, vaddr: number): number[] | null {
  if (vaddr < segment.vaddr || vaddr >= segment.vaddr + segment.size) return null;
  const ids: number[] = [];
  for (let at = segment.offset + (vaddr - segment.vaddr); ; at += 2) {
    const id = eboot.readUInt16LE(at);
    if (id === 0) return ids;
    ids.push(id);
    if (ids.length > 1000) return null;
  }
}

/**
 * The board list for `slot`'s star as the vanilla EBOOT has it, and the
 * table, or why a quest `id` can't be added to it.
 */
export function boardList(
  vanillaEboot: Buffer,
  segment: Segment,
  slot: { board: "guild" | "village"; star: number; id: number },
): { table: number; list: number } | string {
  const table = findListTable(vanillaEboot, segment);
  if (typeof table === "string") return table;
  const index = listIndex(slot);
  if (index >= LIST_TABLE_ENTRIES) return "this EBOOT's quest board lists don't match";
  const list = vanillaEboot.readUInt32LE(segment.offset + (table - segment.vaddr) + index * 4);
  const ids = readList(vanillaEboot, segment, list);
  if (!ids) return "this EBOOT's quest board lists don't match";
  if (ids.includes(slot.id)) return `quest ${slot.id} is already on its board`;
  // The town shows the first 80 quests of a star; the blob adds one.
  if (ids.length >= BOARD_MAX) return `the board list for quest ${slot.id} is full`;
  return { table, list };
}
