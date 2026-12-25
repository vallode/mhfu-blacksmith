/**
 * Guild perks: the carves and rewards track (`blob/perks-carves-rewards.c`).
 * This finds the disc's carve spot creation and the species of every carve
 * list, for the Trophy perks.
 *
 * What the game does (EU, from static code; the JP (FUC) disc's code matches
 * the signatures below):
 *
 * - A carve spot is built as a 0x20-byte record and registered with
 *   `register_spot(quest, spot, position/herbs)` (EU 0x0886CC24). That is the
 *   one place a spot is copied into the 20-spot global array, and the one
 *   place Carving Celebrity and Felyne Dismantle add to its count. Records
 *   start with the reward list's pointer number (u16 at +0x10), the carves
 *   left (u16 at +0x12) and the kind (u16 at +0x14; 2 is a monster body or
 *   tail carve).
 * - The body carves are registered by `game_task`'s death handler (EU
 *   0x09AC93D8) from two calls (EU 0x09AC951C and 0x09AC9534), the tail by
 *   `game_sub` (EU 0x09C68FE8) from one (EU 0x09C69094). The other calls in
 *   `game_task` register shiny drops; their kind isn't 2.
 * - A pointer number belongs to exactly one species: the 89 rows of
 *   `bodytailshiny` (52 bytes, row `i` is emID `i + 1`) reach 21 indexes
 *   each, and the elders' code-picked carves use the rest (`CODE_CARVES`).
 *   So a 1088-byte table made from `game_sub`'s tables names the monster of
 *   any spot's pointer number.
 *
 * The Trophy hook is a call of hook 8's, so the blob gets the spot before the
 * game registers it: for a kind-2 spot whose species has an owned Trophy
 * perk, it adds one to the carves left, then makes the game's call.
 */
import {
  CARVE_INDEX_COUNT,
  CARVE_INDEX_SIZE,
  CARVE_KINDS,
  CARVE_POINTER_COUNT,
  CODE_CARVES,
  REWARD_RANKS,
  locateRewardTables,
} from "mhfu-extract/src/monsters/rewards.js";
import type { OvlFile } from "mhfu-extract/src/container/ovl.js";
import { ACCOUNT_ITEMS } from "../game/item-table.js";
import type { LoadedOverlay } from "../game/load.js";
import type { HookCall } from "./game-hooks.js";
import { findUnique, hiLo, jalsTo, masked, maskImmediates, type Segment, word } from "./mips.js";

/** `register_spot(quest, spot, position)` (EU 0x0886CC24), immediates masked. */
export const REGISTER_SPOT_SIGNATURE = masked([
  0x27bdffe0, 0xafbf001c, 0xafb40018, 0xafb30014, 0xafb20010, 0xafb1000c, 0xafb00008, 0x3c020000,
  0x8c420000, 0x00a09021, 0x00c08821, 0x00808021,
]);

/** The pointer number and the kind in a spot record (`blob/perks-carves-rewards.c`). */
export const SPOT_POINTER = 0x10;
export const SPOT_TYPE = 0x14;
export const SPOT_KIND_CARVE = 2;

export interface CarvesRewards {
  /** The `jal register_spot` calls in `game_task` and `game_sub`, in that order. */
  calls: HookCall[];
  externs: Record<string, number>;
  /** The pointer-number to species table (`blob/perks-carves-rewards.c`). */
  data: Record<string, Buffer>;
}

/**
 * The 1088-byte pointer-number to species table: every `bodytailshiny` index
 * names its row's emID, and the elders' code-picked pointers name theirs.
 * A pointer two rows share is left 0, so no perk claims the wrong monster.
 */
export function speciesTable(ovl: OvlFile): Buffer | string {
  const tables = locateRewardTables(ovl);
  if (!tables) return "this game's carve reward tables don't match";
  const table = Buffer.alloc(CARVE_POINTER_COUNT);
  const set = (pointer: number, emId: number) => {
    if (pointer >= CARVE_POINTER_COUNT) return;
    if (table[pointer] && table[pointer] !== emId) table[pointer] = 0;
    else table[pointer] = emId;
  };
  const ranks = CARVE_KINDS.length * REWARD_RANKS.length;
  for (let i = 0; i < CARVE_INDEX_COUNT; i++) {
    for (let k = 0; k < ranks; k++) {
      const pointer = ovl.reader.u16(tables.carves.index + i * CARVE_INDEX_SIZE + k * 2);
      if (pointer !== 0xffff) set(pointer, i + 1);
    }
  }
  for (const carve of CODE_CARVES) {
    for (const pointer of carve.pointers) set(pointer, carve.emId);
  }
  return table;
}

/** Rank slots whose carves aren't kept: Treasure Hunting's and the training school's. */
const UNKEPT_RANKS: readonly string[] = ["treasure", "training"];

/**
 * Victory Spoils' table (`blob/perks-spoils.c`): the emID of every list a
 * dead monster's body or severed tail is carved from. Shiny drops and the
 * carves of a living monster aren't in it, nor is Shen Gaoren's second carve,
 * which the game registers as it does a living monster's.
 */
function spoilsTable(ovl: OvlFile): Buffer | string {
  const tables = locateRewardTables(ovl);
  if (!tables) return "this game's carve reward tables don't match";
  const table = Buffer.alloc(CARVE_POINTER_COUNT);
  const shared = new Set<number>();
  const set = (pointer: number, emId: number) => {
    if (pointer >= CARVE_POINTER_COUNT) return;
    if (table[pointer] && table[pointer] !== emId) shared.add(pointer);
    table[pointer] = emId;
  };
  const kept = REWARD_RANKS.flatMap((rank, r) => (UNKEPT_RANKS.includes(rank) ? [] : [r]));
  for (let i = 0; i < CARVE_INDEX_COUNT; i++) {
    for (const kind of [CARVE_KINDS.indexOf("body"), CARVE_KINDS.indexOf("tail")]) {
      for (const r of kept) {
        const at =
          tables.carves.index + i * CARVE_INDEX_SIZE + (kind * REWARD_RANKS.length + r) * 2;
        set(ovl.reader.u16(at), i + 1);
      }
    }
  }
  for (const carve of CODE_CARVES) {
    if (carve.source === "body") for (const r of kept) set(carve.pointers[r]!, carve.emId);
  }
  for (const carve of CODE_CARVES) {
    if (carve.source !== "body") for (const pointer of carve.pointers) shared.add(pointer);
  }
  for (const pointer of shared) table[pointer] = 0;
  return table;
}

/** The Account Items' IDs, u16 each, then 0: what `blob/perks-spoils.c` never pays. */
export const accountItems = (): Buffer =>
  Buffer.from(new Uint16Array([...ACCOUNT_ITEMS, 0]).buffer);

/** The `jal register_spot` calls in one loaded overlay, as absolute addresses. */
function spotCalls(overlay: LoadedOverlay, registerSpot: number): number[] {
  const buf = overlay.ovl.reader.buf;
  return jalsTo(buf, { offset: 0, vaddr: overlay.ovl.loadBase, size: buf.length }, registerSpot);
}

/** The Trophy hook's calls and data, or why they can't be found. */
export function prepareCarvesRewards(
  vanillaEboot: Buffer,
  segment: Segment,
  gameTask: LoadedOverlay,
  gameSub: LoadedOverlay,
): CarvesRewards | string {
  const [registerSpot] = findUnique(
    vanillaEboot,
    segment,
    [REGISTER_SPOT_SIGNATURE],
    maskImmediates,
  );
  if (registerSpot == null) return "this game's carve spot code doesn't match";
  // The spot global `register_spot` fills: `lui $2; lw $2, -0xFA0($2)` near its start.
  const at = segment.offset + (registerSpot - segment.vaddr);
  if (
    word(vanillaEboot, at + 0x20) >>> 16 !== 0x8c42 ||
    word(vanillaEboot, at + 0x24) !== 0x00a09021
  ) {
    return "this game's carve spot code doesn't match";
  }

  const task = spotCalls(gameTask, registerSpot);
  const sub = spotCalls(gameSub, registerSpot);
  if (task.length === 0 || sub.length === 0) return "this game's carve spot calls don't match";
  const calls: HookCall[] = [
    ...task.map((call) => ({ call, target: registerSpot, overlay: gameTask })),
    ...sub.map((call) => ({ call, target: registerSpot, overlay: gameSub })),
  ];

  const table = speciesTable(gameSub.ovl);
  if (typeof table === "string") return table;
  const spoils = spoilsTable(gameSub.ovl);
  if (typeof spoils === "string") return spoils;
  const spots = hiLo(word(vanillaEboot, at + 0x1c), word(vanillaEboot, at + 0x20));

  return {
    calls,
    externs: { rf_perks_spoils_spots: spots },
    data: {
      rf_perks_carves_species: table,
      rf_perks_spoils_species: spoils,
      rf_perks_spoils_account: accountItems(),
    },
  };
}
