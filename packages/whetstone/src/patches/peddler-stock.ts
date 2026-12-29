/**
 * The Peddling Granny sells her five stocks at once (`village.peddlerStock`):
 * today's first, half price on her sale days as on the disc, with SELECT to
 * show one kind of item. The blob code is `blob/peddler-stock.c`, on five
 * calls of hook 8; `docs/peddler.md` has what each stock sells.
 *
 * What the game does (`lobby_task.ovl`, EU addresses; US, JP and FUC have the
 * same code elsewhere):
 *
 * - The item shops and hers are one screen, `shop`, whose person is at `+4`.
 *   As it opens it asks for the person's list of item IDs, up to 0xFFFF: hers
 *   from `list()` (0x09A802C0, one call, 0x09A7FCA0), which picks one of the
 *   five at 0x09B06FD0 by the save's byte (`peddler-pack.ts`).
 * - `rows(shop)` (0x09A7EF38) makes the list's rows, room for 1,261, with each
 *   item's price: when Buy opens, and again after each thing bought.
 * - `half(shop)` (0x09A7FCD8) says whether she sells at half price: with the
 *   byte 3 or 4, her stocks 4 and 5. `rows` asks for each row (0x09A7F054) and
 *   `afford(shop, item, amount)` for each amount (0x09A8001C), both with
 *   the item in `$s2`, which hook 8 keeps, so the blob can answer by item.
 * - `pick(shop)` (0x09A7EB70, one call) is a frame of the list: it reads the
 *   buttons itself, by `input(save)`, and uses SELECT only to sort in Sell.
 *   `draw(shop)` (0x09A81120, one call) draws it.
 */
import { PEDDLER_STOCK_OBJECTS } from "../blob/peddler-stock-object.js";
import { decodeObjects } from "../blob/link.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import {
  codeWordsOr0,
  findUnique,
  functionStart,
  hiLo,
  jalsTo,
  jumpTarget,
  luiLwAddress,
  op,
} from "./mips.js";
import { isFuComplete } from "./fucomplete.js";
import { findPeddler } from "./peddler-pack.js";
import { findSoundExterns } from "./send-all.js";

/** `list()`: the byte's offset in the save, then its table of lists. */
const LIST = [
  0x3c02089d, 0x8c42c438, 0x904244bd, 0x28410005, 0x54200003, 0x304200ff, 0x24020001, 0x304200ff,
  0x00021880, 0x3c0209b0, 0x24426fd0, 0x00431021, 0x03e00008, 0x8c420000,
];
const LIST_TABLE = 9;
/** `half(shop)`: the person's role (4 is hers), then the byte less 3, below 2. */
const HALF = [
  0x8c830004, 0x24020004, 0x90630480, 0x54620006, 0x00001021, 0x3c02089d, 0x8c42c438, 0x904244bd,
  0x2442fffd, 0x2c420002, 0x03e00008,
];
/** `pick(shop)`, up to its call of `input(save)`. */
const PICK = [
  0x27bdffd0, 0xafbf002c, 0xafb30028, 0xafb20024, 0xafb10020, 0xafb0001c, 0x8c850040, 0x8c830010,
  0x00809821, 0x3c02089d, 0x00052100, 0x00648821, 0x0e213edb,
];
const PICK_INPUT = 12;
/** `draw(shop)`, up to where it reads the HUD. */
const DRAW = [
  0x27bdffe0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0x00809021, 0x3c0208a6, 0x8c4431a8,
  0x0e22438e, 0x00002821, 0x3c0208a6, 0x8c4431a8, 0x2405000e, 0x0e22437a, 0x00a03021, 0x3c02089d,
  0x8647003c, 0x3c0509b0, 0x8c44bbec,
];
const DRAW_HUD = [15, 18] as const;

/** Keeps the constants that say which code it is, and masks what moves between discs. */
const mask = (word: number): number => {
  const code = op(word);
  if (code === 2 || code === 3) return (word & 0xfc000000) >>> 0;
  // lui, and lw off anything but the function's own objects ($a0) and the stack.
  if (code === 0x0f) return (word & 0xffff0000) >>> 0;
  if (code === 0x23 && ((word >>> 21) & 31) === 2) return (word & 0xffff0000) >>> 0;
  // addiu $v0, $v0, a table's low half: not `half`'s -3.
  if (word >>> 16 === 0x2442 && word !== 0x2442fffd) return 0x24420000;
  return word >>> 0;
};

/** Round `half`'s calls: the row's item stored from `$s2`, and `afford` keeping its item there. */
const ROW_ITEM = 0xa672000c; // sh $s2, 0xc($s3)
const AFFORD_ITEM = 0x00a09021; // move $s2, $a1

const MISMATCH = "this game's Peddling Granny doesn't match";

export interface PeddlerStock {
  externs: Record<string, number>;
  /** Hook 8's calls, in `lobby_task`, which `peddler-stock.c` knows by their targets. */
  calls: LoaderCall[];
}

/** Her shop's externs and calls, from the vanilla `lobby_task`, or why not. */
export function preparePeddlerStock(lobbyTask: LoadedOverlay): PeddlerStock | string {
  const { reader, loadBase } = lobbyTask.ovl;
  const { buf } = reader;
  const segment = { offset: 0, vaddr: loadBase, size: buf.length };
  const at = codeWordsOr0(buf, loadBase);
  const peddler = findPeddler(buf, loadBase);
  const [list, half, pick, draw] = findUnique(
    buf,
    segment,
    [LIST, HALF, PICK, DRAW].map((s) => s.map(mask)),
    mask,
  );
  if (!peddler || list == null || half == null || pick == null || draw == null) return MISMATCH;
  const callsTo = (target: number) => jalsTo(buf, segment, target);
  const once = [list, pick, draw].map((target) => ({ target, found: callsTo(target) }));
  const asks = callsTo(half);
  if (once.some(({ found }) => found.length !== 1) || asks.length !== 2) return MISMATCH;
  const [row, afford] = asks as [number, number];
  if (at(row + 4) !== ROW_ITEM || at(afford - 8) !== AFFORD_ITEM) return MISMATCH;
  const rows = functionStart(buf, segment, row);
  if (rows == null || !callsTo(rows).length) return MISMATCH;
  const table = list + LIST_TABLE * 4;
  const input = pick + PICK_INPUT * 4;
  const [hudHigh, hudLow] = DRAW_HUD.map((k) => at(draw + k * 4)) as [number, number];
  return {
    externs: {
      rf_peddler_list: list,
      rf_peddler_half: half,
      rf_peddler_pick: pick,
      rf_peddler_draw: draw,
      rf_peddler_rows: rows,
      rf_peddler_input: jumpTarget(at(input), input),
      rf_peddler_lists: hiLo(at(table), at(table + 4)),
      rf_peddler_hud: luiLwAddress(hudHigh, hudLow),
      rf_peddler_stock_at: peddler.stock,
    },
    calls: [
      ...once.map(({ target, found }) => ({ call: found[0]!, target })),
      ...asks.map((call) => ({ call, target: half })),
    ].map((call) => ({ ...call, overlay: lobbyTask })),
  };
}

export const peddlerStockObjects = () => decodeObjects(PEDDLER_STOCK_OBJECTS);

export const peddlerStock: LoaderFeature = {
  title: "Peddler sells everything",
  on: (settings) => settings["village.peddlerStock"],
  prepare: ({ game, settings, sites }) => {
    const found = preparePeddlerStock(game.lobbyTask);
    if (typeof found === "string") return found;
    if (typeof sites === "string") return sites;
    const sound = findSoundExterns(game.eboot, sites.segment);
    if (typeof sound === "string") return sound;
    // Whether she sells stock 1 to everyone. FUComplete unlocks it in its own code, not in the save's
    // word. It's the setting that counts, even where the bonuses' own patch doesn't match the game:
    // selling a stock needs none of that patch.
    const bonus = settings["village.downloadBonuses"] || isFuComplete(game.eboot);
    return {
      ...found,
      externs: { ...found.externs, ...sound, rf_peddler_bonus: bonus ? 1 : 0 },
      objects: peddlerStockObjects(),
      report: {
        title: "Peddler sells everything",
        notes: [
          "The Peddling Granny sells the items of all five of her stocks at once, today's first. With yellow or black straps today's are half price. SELECT in her Buy lists shows one kind of item.",
        ],
        lines: [],
        summary: "Peddling Granny: every stock at once, with SELECT to filter it",
      },
    };
  },
};
