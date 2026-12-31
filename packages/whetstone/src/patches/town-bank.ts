/**
 * The town bank: memory of the game's that's free whenever the town is
 * loaded, for blob code and data only the town uses (`docs/code-loader.md`, "The town
 * bank"). `linkBlob` places it, `addCodeLoader` puts its bytes in the blob's
 * file, and `blob/runtime.c` reads them in each time the town arrives.
 *
 * What the game does (EU; US, JP and FUC have the same code at their own
 * addresses):
 *
 * - `lobby_task.ovl` (the town) and `game_task.ovl` (a quest) load at the same
 *   address, overlay region 1's (EU 0x09A5F200). `game_task` fills the
 *   region up to `game_sub.ovl`'s (EU 0x09C19000); `lobby_task` ends at its
 *   base plus the header's words +0xC, +0x10 and +0x14 (its code, data and
 *   zeroed data: EU 0x09B23B40), and nothing in town touches the rest. Each
 *   overlay has its name at its base + 0x20.
 * - Every overlay load ends on the main thread in `finish(loader, file,
 *   region)` (EU 0x088901F8), whose `jal` at +0x50 calls `ready(base,
 *   size)` (EU 0x0890DD9C): it writes back the caches, zeroes the overlay's
 *   zeroed data and runs its constructors. The loader streams an overlay in
 *   from its start, so the name changes before anything past `lobby_task`'s
 *   end is written.
 * - Overlays load from the main thread, in its waits for the next frame,
 *   so the town has stopped drawing before one streams over the bank: the
 *   GE list a frame builds from it is drawn in the next. On EU and FUC in
 *   PPSSPP the village ghosts' last draw was two or three frames before the name
 *   changed, leaving for a quest.
 *
 * Hook 8 takes that call; the blob reads the bank once the game's `ready`
 * has run for `lobby_task`.
 */
import type { LoadedOverlay } from "../game/load.js";
import { findImports } from "./code-loader.js";
import type { HookCall } from "./game-hooks.js";
import {
  codeSegment,
  findUnique,
  jumpTarget,
  masked,
  maskImmediates,
  type Segment,
  segmentOffset,
} from "./mips.js";

/**
 * `finish(loader, file, region)` (EU 0x088901F8), immediates masked: the
 * region's base from the table, the loader's size of the file (its vtable's
 * `+0x18`), then `ready(base, size)` and the loader's bookkeeping.
 */
export const FINISH_SIGNATURE = [
  0x27bdffe0, 0xafbf001c, 0xafb30018, 0xafb20014, 0xafb10010, 0xafb0000c, 0x00c08021, 0x3c02089d,
  0x00101880, 0x2442ba70, 0x00431021, 0x8c530000, 0x00809021, 0x3c02089d, 0x8c44c434, 0x8c990000,
  0x8f390018, 0x0320f809, 0x00a08821, 0x02602021, 0x0e243767, 0x00402821, 0x00101040, 0x00521821,
  0x3c0200f8, 0x00621021, 0x0e243820, 0xa451a580, 0x8fbf001c, 0x8fb30018, 0x8fb20014, 0x8fb10010,
  0x8fb0000c, 0x03e00008,
];
/** Its `jal ready`. */
const READY_CALL = 20;
/**
 * Words `maskImmediates` would lose that the blob depends on: the region's
 * base read from the table (`lw $s3, 0($v0)`), and the vtable's size of the
 * file (`+0x18`), which is the size `ready` gets.
 */
const EXACT = [11, 16];
/** `ready`'s first words: it reads the zeroed data's size at header +0x14. */
export const READY_WORDS = [0x27bdfff0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0x8c900014];

/** `sceIoLseek`'s NID: the bank is read from the middle of the blob's file. */
export const SCE_IO_LSEEK = 0x27eb27b8;

/**
 * The features that go in the bank whole, code and all: those that do nothing
 * outside the town. Each hooks calls of `lobby_task`'s, or calls the quest
 * makes too that it leaves alone there, so the game's own runs while it's
 * away. A feature belongs here only if:
 *
 * - its callbacks are the menu and pad hooks' (`rf_on` drops others);
 * - nothing of it is needed in a quest: Status and Equipment Details open
 *   there, so `weapon-rite.o`, which names weapons on them, isn't here, nor
 *   `harvest.o`, whose restock the quest's end calls;
 * - it keeps nothing over a quest, but what's marked `RF_RESIDENT`;
 * - nothing outside refers to it, which `linkBlob` checks.
 */
export const TOWN_OBJECTS: ReadonlySet<string> = new Set([
  "chef-bubble.o",
  "chef-duel.o",
  "decoration-names.o",
  "face-gender.o",
  "favorites.o",
  "hall-entry.o",
  "hall-meals.o",
  "hall-moves.o",
  "hall-smithy.o",
  "improve-pips.o",
  "item-filters.o",
  "item-sets.o",
  "merchant-gear.o",
  "new-gear.o",
  "peddler-pack.o",
  "peddler-stock.o",
  "poogie-follow.o",
  "ppsspp-text.o",
  "put-all.o",
  "quick-equip.o",
  "requests-board.o",
  "smithy-fill.o",
  "stay-in-bed.o",
  "village-bird.o",
  "weapon-tree.o",
]);

/** What's outside the bank and calls into it, once `rf_town_ready()` says it's there. */
export const TOWN_GUARDED: Readonly<Record<string, readonly string[]>> = {
  "combine-list.o": ["rf_item_filters_open"],
  "hall-marks.o": ["rf_hall_join", "rf_hall_filled", "rf_hall_scan_on", "rf_hall_map_name"],
  "ppsspp-setup.o": ["rf_setup_says"],
  "runtime.o": ["rf_smithy_fill"],
  "wishlist.o": ["rf_weapon_tree_open"],
};

/** What the town bank needs from the EBOOT: the call it's read after, and the externs. */
export interface TownSites {
  call: HookCall;
  externs: { rf_overlay_ready: number; rf_town_lseek: number };
}

/** The overlay loader's `ready` call and the blob's externs for the bank, or why not. */
export function findTownSites(
  eboot: Buffer,
  segment: Segment | null = codeSegment(eboot),
): TownSites | string {
  if (!segment) return "the EBOOT isn't an ELF";
  const [finish] = findUnique(eboot, segment, [masked(FINISH_SIGNATURE)], maskImmediates);
  if (finish == null) return "this EBOOT's overlay loader doesn't match";
  const offsetOf = segmentOffset(segment);
  const at = (vaddr: number) => eboot.readUInt32LE(offsetOf(vaddr));
  if (EXACT.some((k) => at(finish + k * 4) !== FINISH_SIGNATURE[k])) {
    return "this EBOOT's overlay loader doesn't match";
  }
  const call = finish + READY_CALL * 4;
  const ready = jumpTarget(at(call), call);
  if (READY_WORDS.some((w, k) => at(ready + k * 4) !== w)) {
    return "this EBOOT's overlay loader doesn't call ready() as expected";
  }
  const lseek = findImports(eboot, segment).get(SCE_IO_LSEEK);
  if (lseek === undefined) return "this EBOOT doesn't import sceIoLseek";
  return {
    call: { call, target: ready },
    externs: { rf_overlay_ready: ready, rf_town_lseek: lseek },
  };
}

/** The bank starts on a cache line, as the blob writes it back whole. */
const TOWN_ALIGN = 64;

/**
 * Where the bank goes, and its room: from `lobby_task`'s end (its header's
 * sizes) to `game_sub`'s base. The blob checks for `lobby_task` at the region's
 * base (`rf_town_region`).
 */
export function townRoom(
  lobbyTask: LoadedOverlay,
  gameSub: LoadedOverlay,
): { at: number; room: number; region: number } {
  const { reader, loadBase } = lobbyTask.ovl;
  const header = (at: number) => reader.buf.readUInt32LE(at);
  const end = loadBase + header(0x0c) + header(0x10) + header(0x14);
  const at = Math.ceil(end / TOWN_ALIGN) * TOWN_ALIGN;
  return { at, room: Math.max(0, gameSub.ovl.loadBase - at), region: loadBase };
}
