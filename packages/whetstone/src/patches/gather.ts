/**
 * Easier gathering (`pouch.easyGathering`): ○ mines and nets without the tool
 * selected, best tool first, and holding the gather button keeps
 * gathering, or carving. The blob code is `blob/gather.c`; this finds what it needs per
 * disc.
 *
 * What the game does (EU; the JP (FUC) disc has the same code lower down;
 * every address here is found by signature):
 *
 * - `use_at_spot(hunter, mode)` (`game_task`, EU 0x09AA6D70) finds the point
 *   the hunter stands in (`jal` EU 0x09A6F390, which gives its kind: 0 hand,
 *   3 mine, 4 bug). Modes 0 and 1 are ○ (standing, and EU 0x09AA9530's) and
 *   only gather by hand; mode 2 is □, the item in hand, which mines or nets
 *   when that item is the right tool. It reads the item with
 *   `pouch_slot(save, hunter+0x648)` (EBOOT 0x08856884). Two tests at its
 *   start (EU 0x09AA6B88 and 0x09AA6C70) let only mode 2 go on.
 * - ○'s calls of it are `jal use_at_spot` with `move $a1, $zero` twice
 *   (EU 0x09AA5384, 0x09AA5BE8) or `li $a1, 1` once (EU 0x09AA9530) in the
 *   delay slot. Those are hook 8's sites.
 * - Fishing is the item in hand's use: `item_use(hunter, 0)` (EU 0x09AA7480),
 *   called after each mode 2 `use_at_spot` call (3 words on), casts with a
 *   bait in hand when `zone(hunter, …)` (EU 0x09AA6A18) gives kind 0x17.
 * - The area's points are `get_area_nodes(quest, hunter + 0x29A)`.
 * - After the point, every call but mode 2's carves when a carve is in reach
 *   (`src/patches/carve.ts`), so in the game ○ carves first. The blob leaves ○
 *   to the game then; without the carve test it still goes in, with a note.
 * - Holding ○ through a carve carves again while the spot in reach, from the
 *   EBOOT's `find_spot` (EU 0x0886CEA8), has carves left. Without it the rest
 *   goes in, with a note.
 */
import { decodeObjects } from "../blob/link.js";
import { GATHER_OBJECTS } from "../blob/gather-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { findCarveTest } from "./carve.js";
import { codeSegment, findUnique, hiLo, jumpTarget, maskImmediates } from "./mips.js";
import { FIND_SPOT_SIGNATURE } from "./perks-fortune.js";
import {
  HAND_GATHER_SIGNATURE,
  ZONE_TEST_SIGNATURE,
  NODES_CALL,
  QUEST_LUI,
  QUEST_LW,
} from "./perks-gathering.js";
import { USE_AT_SPOT_SIGNATURE } from "./perks-kits.js";

/** In `use_at_spot`: the save's `lui`/`lw`, the two tests, the finder and a `pouch_slot` call. */
const SAVE_LUI = 0x14;
const SAVE_LW = 0x18;
const BLOCKED_CALLS = [0x38, 0x4c] as const;
const FINDER_CALL = 0x78;
const POUCH_CALL = 0x148;
/** ○'s delay slots: `move $a1, $zero` (modes 0) and `li $a1, 1`. */
const MODE_0 = 0x00002821;
const MODE_1 = 0x24050001;
/** □'s `li $a1, 2` calls, and the `jal item_use` that follows them. */
const MODE_2 = 0x24050002;
const USE_AFTER = 0xc;

export interface Gather {
  externs: Record<string, number>;
  /** Hook 8's calls: ○'s calls of `use_at_spot`. */
  calls: LoaderCall[];
  /** What's left out while the rest is in. */
  notes: string[];
}

/** ○'s gather calls and the game's addresses, or why they can't be found. */
export function prepareGather(vanillaEboot: Buffer, gameTask: LoadedOverlay): Gather | string {
  const mismatch = "this game's gathering point code doesn't match";
  const { reader, loadBase } = gameTask.ovl;
  const game = reader.buf;
  const code = { offset: 0, vaddr: loadBase, size: game.length };
  const word = (vaddr: number) => game.readUInt32LE(vaddr - loadBase);
  const [spot] = findUnique(game, code, [USE_AT_SPOT_SIGNATURE], maskImmediates);
  const [hand] = findUnique(game, code, [HAND_GATHER_SIGNATURE], maskImmediates);
  const [zone] = findUnique(game, code, [ZONE_TEST_SIGNATURE], maskImmediates);
  if (spot == null || hand == null || zone == null) return mismatch;
  const jal = (vaddr: number) =>
    word(vaddr) >>> 26 === 0x03 ? jumpTarget(word(vaddr), vaddr) : null;
  const blocked = BLOCKED_CALLS.map((at) => jal(spot + at));
  const finder = jal(spot + FINDER_CALL);
  const pouch = jal(spot + POUCH_CALL);
  const nodes = jal(hand + NODES_CALL);
  if (blocked[0] == null || blocked[1] == null || finder == null || pouch == null || nodes == null)
    return mismatch;
  const global = (lui: number, lw: number) =>
    word(lui) >>> 26 === 0x0f && word(lw) >>> 26 === 0x23 ? hiLo(word(lui), word(lw)) : null;
  const save = global(spot + SAVE_LUI, spot + SAVE_LW);
  const quest = global(hand + QUEST_LUI, hand + QUEST_LW);
  if (save == null || quest == null) return mismatch;

  // The pouch's offset in the save, from pouch_slot's own `lui`/`ori`.
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  if (pouch < segment.vaddr || pouch + 0x20 > segment.vaddr + segment.size) return mismatch;
  const slotAt = segment.offset + (pouch - segment.vaddr);
  const hi = vanillaEboot.readUInt32LE(slotAt + 0x14);
  const lo = vanillaEboot.readUInt32LE(slotAt + 0x1c);
  if (hi >>> 26 !== 0x0f || lo >>> 26 !== 0x0d || ((lo >>> 21) & 31) !== 1) return mismatch;

  const found: { call: number; mode: number }[] = [];
  const uses = new Set<number | null>();
  for (let pc = loadBase; pc + 8 <= loadBase + game.length; pc += 4) {
    if (jal(pc) !== spot) continue;
    const slot = word(pc + 4);
    if (slot === MODE_2) uses.add(jal(pc + USE_AFTER));
    if (slot === MODE_0 || slot === MODE_1) found.push({ call: pc, mode: slot === MODE_1 ? 1 : 0 });
  }
  if (found.length !== 3 || found.filter((c) => c.mode === 0).length !== 2) return mismatch;

  const [use, other] = [...uses];
  if (use == null || other !== undefined) return mismatch;
  // Only the carve check needs it: without it, ○ gathers even where it would carve.
  const carves = findCarveTest(gameTask);
  // Only hold to carve needs this one.
  const [carveSpot] = findUnique(vanillaEboot, segment, [FIND_SPOT_SIGNATURE], maskImmediates);

  return {
    externs: {
      rf_gather_zone: zone,
      rf_gather_use: use,
      rf_gather_calls: found.length,
      rf_gather_finder: finder,
      rf_gather_blocked: blocked[0],
      rf_gather_blocked2: blocked[1],
      rf_gather_save: save,
      rf_gather_pouch: ((hi & 0xffff) << 16) | (lo & 0xffff),
      rf_gather_nodes: nodes,
      rf_gather_quest: quest,
      ...(typeof carves !== "string" && carves),
      ...(carveSpot != null && { rf_gather_spot: carveSpot }),
    },
    notes: [
      typeof carves === "string"
        ? `Carving first isn't in: ${carves}.`
        : "A carve in reach comes first, as in the game.",
      carveSpot == null
        ? "Holding ○ to keep carving isn't in: this EBOOT's carve spot lookup doesn't match."
        : "Holding ○ keeps carving until the body has no carves left.",
    ],
    calls: found.map(({ call }, k) => ({
      call,
      target: spot,
      overlay: gameTask,
      ...(k === 0 && { site: "rf_gather_site" }),
    })),
  };
}

export const gatherObjects = () => decodeObjects(GATHER_OBJECTS);

export const easyGathering: LoaderFeature = {
  title: "Easier gathering",
  on: (settings) => settings["pouch.easyGathering"],
  prepare: ({ game }) => {
    const found = prepareGather(game.eboot!, game.gameTask);
    if (typeof found === "string") return found;
    const { notes, ...part } = found;
    return {
      ...part,
      objects: gatherObjects(),
      report: {
        title: "Easier gathering",
        notes: [
          "○ mines, nets and fishes without the tool or bait selected, using the best one carried. Holding the gather button keeps gathering until the point runs out or the last tool breaks.",
          ...notes,
        ],
        lines: [],
        summary:
          "Easier gathering: ○ mines, nets and fishes, and holding it keeps gathering and carving",
      },
    };
  },
};
