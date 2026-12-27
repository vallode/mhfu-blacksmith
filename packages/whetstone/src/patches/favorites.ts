/**
 * Favorite equipment (`box.favorites`): △ in the Item Box's Change Equipment,
 * Arrange and Sell marks the highlighted piece as a favorite. Every grid of
 * the equipment box shows a star on the favorites and an "S" on the pieces in
 * an Equipment Set, the box's Sort puts the favorites first and Sell refuses
 * them; SELECT in Change Equipment and Sell filters the box. The blob code
 * is `blob/favorites.c`, on twelve calls of hook 8; this finds them and the
 * game's addresses per disc.
 *
 * What the game does (`lobby_task.ovl`, EU addresses; the other discs' code is
 * the same elsewhere):
 *
 * - The grid, `grid(menu, cursor, flags, layout)` (EU 0x09AEC6A0,
 *   `improve-pips.ts`), draws the equipment box from five of its eight calls:
 *   Change Equipment's (EU 0x09AE5028), with layout 2 and the cursor at the
 *   menu's `+0x42`; Arrange's and then Sell's (EU 0x09AE63C0, 0x09AE65D4),
 *   with layout 0 and the cursor at `+0x40` plus two for equipment; and the
 *   smithy's picker's, as it is (EU 0x09A807B0) and dimmed behind a list (EU
 *   0x09A8078C).
 * - Arrange swaps the two slots itself, then calls `swap(menu, a, b)` (EU
 *   0x09AEA800), which follows them in what's equipped and in the 20 Equipment
 *   Sets (the character's `+0x4334`). It's the only call.
 * - Sort calls `sorted(menu, kind)` (EU 0x09AE74B0) for its preview (EU
 *   0x09AEC67C) and to do it (EU 0x09AE7210). It copies the used slots to the
 *   menu's `+0xA2`, their used byte too, and sorts them there.
 * - After the swap Arrange plays a sound, `sound(object, 1, 0x8B, ...)`, which
 *   gives the blob the routine and its object.
 * - The grid numbers the page (`page/pages`, from the menu's `+0x42`) with the
 *   box's pages from an EBOOT function, `pages(save)` (EU 0x08850E58, 8 and one
 *   for each of two unlocks), and shows no number below 2: `jal pages; lw $a0,
 *   save; seh $t1, $v0; slti $at, $t1, 2`. The blob answers the call with the
 *   filter's pages while it draws one, and the 2 becomes 1, so a filter of one
 *   page says 1/1; the box has 8 at least. Sell's number is a function of its
 *   own (EU 0x09AEE0D0), whose second call of `pages` (EU 0x09AEE220) is the
 *   number's.
 * - The Item Box's update runs the open row from a jump table of six cases
 *   (`item-sets.ts`), each `run(menu, buttons)` with the buttons pressed this
 *   frame: Change Equipment's and Sell's are the fourth and sixth. Their
 *   cursors move by the d-pad (and the pages by L and R) from those buttons,
 *   and SELECT asks how to sort.
 */
import { FAVORITES_OBJECTS } from "../blob/favorites-object.js";
import { decodeObjects } from "../blob/link.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { GRID, GRID_SIGNATURE, GRID_WORDS } from "./improve-pips.js";
import {
  findUnique,
  hiLo,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  codeWordsOr0,
} from "./mips.js";

/**
 * `sorted`'s start (EU 0x09AE74B0), masked: its saves, the character and slot
 * count, then the items' half.
 */
export const SORTED_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb50000, 0xafb40000, 0xafb30000, 0xafb20000, 0xafb10000, 0xafb00000,
  0x00808021, 0x3c020000, 0x8c440000, 0x00a09021, 0x0c000000, 0x24910000, 0x7c02a620, 0x32420000,
  0x54400000,
];
/** In the equipment's half: `addiu $a3, $s1, 0xa8` (the box) and `addiu $a2, $s0, 0xa2` (the buffer). */
const SORTED_WORDS = [
  [0x44, 0x26270000 | 0xa8],
  [0xe0, 0x26060000 | 0xa2],
  [0xf0, 0x90e20000], // lbu $v0, 0($a3): the used byte
  [0x104, 0xa0c20000], // sb $v0, 0($a2)
] as const;

/** The sort's own call of it: `jal sorted; addiu $s4, $v0, 0x4a0`, the character. */
const SORT_SLOT = 0x245404a0;

/**
 * Arrange's call of `swap`: `lbu $v0, 0x37($s1); lhu $a1, 0x44($s1); sll $v0,
 * $v0, 1; addu $v0, $v0, $s1; lhu $a2, 0x40($v0); jal swap; move $a0, $s1; sb
 * $zero, 0x3a($s1)`.
 */
const SWAP_CALL = [
  0x92220037,
  0x96250044,
  0x00021040,
  0x00511021,
  0x94460040,
  null,
  0x02202021,
  0xa220003a,
] as const;
const SWAP_JAL = 5 * 4;
/** Then its sound: `sw $zero, 0($sp); lui $v0; lw $a0, object($v0)`, and the call. */
const SOUND = { lui: 0x10, lw: 0x14, jal: 0x30 } as const;
const SOUND_SLOT = 0x00005821; // move $t3, $zero
/** In the grid, after its call of `pages`: `seh $t1, $v0; slti $at, $t1, 2`. */
const PAGES_TEST = [0x7c024e20, 0x29210002] as const;
/** After the page number's own call of it, for the number: `lhu $a0, 0($s0); seh $t1, $v0`. */
const NUMBERED = [0x96040000, 0x7c024e20] as const;
const PAGES_SLTI_ONE = 0x29210001;
const GRID_BYTES = 0x1800;

/** A row's case in the Item Box's update: `move $a1, $s1; jal run; move $a0, $s2`, 0x14 apart. */
const RUN_CASE = [0x02202821, null, 0x02402021] as const;
const RUN_CASES = 6;
const RUN_CASE_BYTES = 0x14;
const CHANGE_CASE = 3;
const SELL_CASE = 5;

/**
 * The house's control help bar, in the EBOOT, `bar(hud, x, y, w, h, colour,
 * style)` (EU 0x08838B08): `lui $v0, 0x801d`, then `jal bar; ori $t1, $v0,
 * 0x3905` (its colour) a few words on.
 */
const BAR_LUI = 0x3c02801d;
const BAR_SLOT = 0x34493905;
/** The sets in `swap`: `lhu $a0, 0x4334($v1)`, and how many, `sltiu $a0, $t2, 20`. */
const SWAP_SETS = [0x94644334, 0x2d440014] as const;
const SWAP_BYTES = 0x148;

/** The words around each call of the grid for the equipment box, from its `jal`. */
const CALLS = {
  // lh $a1, 0x42($s1) ... jal grid; li $a3, 2
  change: [
    [-0xc, 0x86250042],
    [0x4, 0x24070002],
  ],
  // lh $a1, 0x40($v0); jal grid; move $a3, $zero; lbu $v1, 0x5d($s0)
  arrange: [
    [-0x4, 0x84450040],
    [0x4, 0x00003821],
    [0x8, 0x9203005d],
  ],
  // the same, then the end of Sell's draw: lw $ra, 0xc($sp)
  sell: [
    [-0x4, 0x84450040],
    [0x4, 0x00003821],
    [0x8, 0x8fbf000c],
  ],
  // ori $a2, $s2, 0x10 ... jal grid
  picker: [
    [-0xc, 0x36460010],
    [-0x4, 0x02203821],
  ],
  // ori $v1, $s2, 0x18 ... jal grid; ori $a2, $v0, 0x20
  pickerDimmed: [
    [-0x20, 0x36430018],
    [0x4, 0x34460020],
  ],
} as const;

export interface Favorites {
  externs: Record<string, number>;
  /** Hook 8's calls, in `lobby_task`, in the order `favorites.c` knows them by. */
  calls: LoaderCall[];
  /** Every call of the grid, the items' too, and Sell's (`item-filters.ts`). */
  grids: number[];
  sellGrid: number;
  /** The page number's call of `pages`, for Sell's equipment and the items. */
  numberCall: number;
  /** The Item Box's six rows' `run` calls, in order. */
  rows: number[];
  /** Its change to `lobby_task`: the grid numbers a page of one. */
  patch: (lobbyTask: Buffer) => void;
}

/** The favorites' externs and calls, from the vanilla `lobby_task`, or why not. */
export function prepareFavorites(lobbyTask: LoadedOverlay): Favorites | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const lobby = { offset: 0, vaddr: base, size: code.length };
  const at = codeWordsOr0(code, base);
  const [grid, sorted] = findUnique(
    code,
    lobby,
    [GRID_SIGNATURE, SORTED_SIGNATURE],
    maskImmediates,
  );
  if (grid == null || !GRID_WORDS.every(([offset, w]) => maskImmediates(at(grid + offset)) === w)) {
    return "this game's equipment grid doesn't match";
  }
  if (sorted == null || !SORTED_WORDS.every(([offset, w]) => at(sorted + offset) === w >>> 0)) {
    return "this game's equipment sort doesn't match";
  }
  const toGrid: number[] = [];
  const toSorted: number[] = [];
  const swaps: number[] = [];
  const cases: number[] = [];
  for (let pc = base; pc + SWAP_CALL.length * 4 <= base + code.length; pc += 4) {
    const word = at(pc);
    if (word === RUN_CASE[0] && at(pc + 4) >>> 26 === 3 && at(pc + 8) === RUN_CASE[2]) {
      cases.push(pc + 4);
    }
    if (word >>> 26 === 3) {
      const target = jumpTarget(word, pc);
      if (target === grid) toGrid.push(pc);
      if (target === sorted) toSorted.push(pc);
    } else if (
      word === SWAP_CALL[0] &&
      SWAP_CALL.every((w, k) => (w == null ? at(pc + k * 4) >>> 26 === 3 : at(pc + k * 4) === w))
    ) {
      swaps.push(pc + SWAP_JAL);
    }
  }
  const site = (words: readonly (readonly [number, number])[]) => {
    const found = toGrid.filter((pc) => words.every(([offset, w]) => at(pc + offset) === w));
    return found.length === 1 ? found[0]! : null;
  };
  const change = site(CALLS.change);
  const arrange = site(CALLS.arrange);
  const sell = site(CALLS.sell);
  const picker = site(CALLS.picker);
  const pickerDimmed = site(CALLS.pickerDimmed);
  if (change == null || arrange == null || sell == null || picker == null || pickerDimmed == null) {
    return "this game's equipment boxes don't match";
  }
  // Sort's own calls: the one that does it, then the preview's, after it.
  if (swaps.length !== 1 || toSorted.length !== 2) {
    return "this game's equipment sort and swap don't match";
  }
  const [swapJal] = swaps as [number];
  const swap = jumpTarget(at(swapJal), swapJal);
  const swapWords = Array.from({ length: SWAP_BYTES / 4 }, (_, k) => at(swap + k * 4));
  if (!SWAP_SETS.every((w) => swapWords.includes(w))) {
    return "this game's Equipment Sets aren't where Whetstone expects in the save";
  }
  // Both of lobby_task's calls of the bar draw the same one.
  const bars = new Set<number>();
  for (let pc = base; pc + 8 <= base + code.length; pc += 4) {
    if (at(pc + 4) !== BAR_SLOT || at(pc) >>> 26 !== 3) continue;
    for (let k = pc - 4; k >= pc - 0x20; k -= 4) {
      if (at(k) === BAR_LUI) bars.add(jumpTarget(at(pc), pc));
    }
  }
  if (bars.size !== 1) return "this game's control help bar doesn't match";
  // The update's six cases, in a row.
  const runs = cases.filter((pc) =>
    Array.from({ length: RUN_CASES }, (_, k) => pc + k * RUN_CASE_BYTES).every((c) =>
      cases.includes(c),
    ),
  );
  if (runs.length !== 1) return "this game's Item Box rows don't match";
  const changeCase = runs[0]! + CHANGE_CASE * RUN_CASE_BYTES;
  const sellCase = runs[0]! + SELL_CASE * RUN_CASE_BYTES;
  const changeRun = jumpTarget(at(changeCase), changeCase);
  const sellRun = jumpTarget(at(sellCase), sellCase);
  const pagesCalls: number[] = [];
  for (let pc = grid; pc < grid + GRID_BYTES; pc += 4) {
    if (at(pc) >>> 26 === 3 && at(pc + 8) === PAGES_TEST[0] && at(pc + 12) === PAGES_TEST[1]) {
      pagesCalls.push(pc);
    }
  }
  if (pagesCalls.length !== 1) return "this game's equipment grid doesn't match";
  const [pagesCall] = pagesCalls as [number];
  const pages = jumpTarget(at(pagesCall), pagesCall);
  const numbered: number[] = [];
  for (let pc = base; pc + 16 <= base + code.length; pc += 4) {
    if (at(pc + 8) !== NUMBERED[0] || at(pc + 12) !== NUMBERED[1] || at(pc) >>> 26 !== 3) continue;
    if (jumpTarget(at(pc), pc) === pages) numbered.push(pc);
  }
  if (numbered.length !== 1) return "this game's Item Box page number doesn't match";
  const numberCall = numbered[0]!;
  const [apply, preview] = toSorted as [number, number];
  if (at(apply + 4) !== SORT_SLOT) return "this game's equipment sort doesn't match";
  const soundJal = swapJal + SOUND.jal;
  if (
    maskImmediates(at(swapJal + SOUND.lui)) !== 0x3c020000 ||
    maskImmediates(at(swapJal + SOUND.lw)) !== 0x8c440000 ||
    at(soundJal) >>> 26 !== 3 ||
    at(soundJal + 4) !== SOUND_SLOT
  ) {
    return "this game's equipment swap doesn't match";
  }
  return {
    externs: {
      rf_grid: grid,
      rf_grid_layouts: hiLo(at(grid + GRID.layoutsLui), at(grid + GRID.layoutsAddiu)),
      rf_grid_hud: luiLwAddress(at(grid + GRID.hudLui), at(grid + GRID.hudLw)),
      rf_favorites_bar: [...bars][0]!,
      rf_favorites_sound: jumpTarget(at(soundJal), soundJal),
      rf_favorites_sound_object: luiLwAddress(at(swapJal + SOUND.lui), at(swapJal + SOUND.lw)),
      rf_favorites_change_run: changeRun,
      rf_favorites_sell_run: sellRun,
      rf_favorites_pages: pages,
    },
    calls: [
      { call: change, target: grid, overlay: lobbyTask, site: "rf_favorites_site" },
      { call: arrange, target: grid, overlay: lobbyTask },
      { call: sell, target: grid, overlay: lobbyTask },
      { call: swapJal, target: swap, overlay: lobbyTask },
      { call: apply, target: sorted, overlay: lobbyTask },
      { call: preview, target: sorted, overlay: lobbyTask },
      // Known by their targets: Sell's run is item sets' too, when they're on.
      { call: changeCase, target: changeRun, overlay: lobbyTask },
      { call: sellCase, target: sellRun, overlay: lobbyTask },
      { call: pagesCall, target: pages, overlay: lobbyTask },
      { call: numberCall, target: pages, overlay: lobbyTask },
      // Last: the picker's is the improve pips' too, when they're on.
      { call: pickerDimmed, target: grid, overlay: lobbyTask },
      { call: picker, target: grid, overlay: lobbyTask },
    ],
    grids: toGrid,
    sellGrid: sell,
    numberCall,
    rows: Array.from({ length: RUN_CASES }, (_, k) => runs[0]! + k * RUN_CASE_BYTES),
    patch(file) {
      file.writeUInt32LE(PAGES_SLTI_ONE, pagesCall + 12 - base);
    },
  };
}

export const favoritesObjects = () => decodeObjects(FAVORITES_OBJECTS);

export const favorites: LoaderFeature = {
  title: "Favorite equipment",
  on: (settings) => settings["box.favorites"],
  prepare: ({ game }) => {
    const found = prepareFavorites(game.lobbyTask);
    if (typeof found === "string") return found;
    return {
      externs: found.externs,
      calls: found.calls,
      objects: favoritesObjects(),
      patch: (edits) => found.patch(edits.overlay(game.lobbyTask)),
      report: {
        title: "Favorite equipment",
        notes: [
          "△ in the Item Box's Change Equipment, Arrange and Sell marks a weapon or armor piece as a favorite: it gets a gold star, Sort puts it first and Sell refuses it. SELECT in Change Equipment and Sell shows only weapons, armor or favorites. Pieces in an Equipment Set show an S.",
        ],
        lines: [],
        summary: "Favorite equipment: △ and SELECT at the Item Box",
      },
    };
  },
};
