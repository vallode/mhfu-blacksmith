/**
 * Bulk combine (`pouch.bulkCombine`): in the item pouch's Combine (the START
 * menus' second entry) and the Item Box's, "Combine?" gets a count, which
 * left and right pick, up to what the ingredients and the pouch (or the box)
 * allow; × with Yes combines that many at once. The blob code is
 * `blob/combine.c`, on the menu hook's run and draw calls, one call of hook 8
 * in the EBOOT and three in `lobby_task`; this finds them and the game's
 * addresses per disc.
 *
 * What the game does in the pouch (EU, the JP disc's the same code elsewhere):
 *
 * - Both menus' run (`run(hud, cursor, buttons)`, a jump table on the
 *   cursor) run entry 1 with `combine_run(hud, buttons)` (EU 0x0881DB5C), a
 *   state machine at the HUD's `+0x5B8`: 0 and 1 pick the two ingredients
 *   (their pouch slots at `+0x5B0`/`+0x5B1`, items at `+0x5AC`/`+0x5AE`, the
 *   recipe at `+0x5A8`), 2 asks "Combine?" (Yes/No at `+0x5B9`, up and down;
 *   left and right move the pouch's cursor; what's wrong in `+0x5BA`: the
 *   pouch full, an ingredient gone), 3 and 4 show and give the result.
 * - × on Yes calls `combine(object, &amount, hunter, item1, item2, 0)` (EU
 *   0x0885B82C): the recipe's chance, then the result and how many (up to
 *   the recipe's quantity class's most, `+5` into a table), or -1 for a
 *   failure; it takes one of each ingredient either way. State 3 turns a
 *   failure into one Garbage and state 4 gives `amount` of the result.
 *
 * The blob picks the count in state 2 (taking left and right from the
 * buttons) and draws it beside Yes/No; the combine call makes the game's
 * call that many times and answers with the sum, so the game's own result
 * message shows the lot. Failures past the first give their Garbage too,
 * and the message log says how many failed.
 *
 * At the Item Box (`lobby_task`, EU addresses), Combine is the menu's third
 * row, `run(menu, buttons)` (0x09ADEB30) and `draw(menu)` (0x09AE3D30), each
 * called from one place (`item-sets.ts` has the menu):
 *
 * - The step at `+0x39`: 1 and 2 pick the ingredients (box slots at
 *   `+0x88`/`+0x8C`, items at `+0x8A`/`+0x8E`, the recipe at `+0x90`), 3 asks
 *   "Combine?" (Yes/No at `+0x47`, up and down; left and right do nothing;
 *   what's wrong in `+0x9F`), 4 to 6 show and give the result. With `+0x94`
 *   set the ingredients came from the recipes, with no slots.
 * - × on Yes calls the same `combine()`, with its amount at `+0x9E` and a
 *   last argument of 1: it takes no ingredients. The row then takes one of
 *   each with `take(object, item, amount, slot)` (0x0885BB00: from the slot,
 *   then from any), and later gives the result, or one Garbage, with
 *   `add_to_box()`, 99 at most.
 * - A failed combine's amount is set to 1 as it gives the Garbage, and the
 *   result's window shows a 1 of its own for Garbage (0x09AE46C4). That's made
 *   to show `+0x9E` as for any other result, so the blob can show the lot.
 * - `count(object, item)` (0x0885C33C) is how many the box holds, and
 *   `room(object, item)` (0x0885C498) how many more fit, 99 at most.
 *
 * The blob takes the rest of the ingredients itself.
 */
import { decodeObjects } from "../blob/link.js";
import { COMBINE_OBJECTS } from "../blob/combine-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { type MenuSites, NO_SITE } from "./game-hooks.js";
import { findFarmLog } from "./harvest.js";
import { codeSegment, hiLo, jumpTarget, luiLwAddress, op, rs, rt } from "./mips.js";
import { findBoxCalls } from "./send-all.js";

/** The pouch's Combine, in both menus' run jump tables. */
const COMBINE_ENTRY = 1;
/** `move $a1, $zero`: the pouch's first slot, `slot(save, 0)`. */
const SLOT_ZERO = 0x00002821;
/** `move $t1, $zero`: combine()'s last argument (0, the pouch's), in its call's delay slot. */
const COMBINE_SLOT = 0x00004821;
/** `lhu $a1, 0x5b4($r)`: the result, for `room(save, item)`. */
const isRoomArg = (w: number) =>
  w >>> 26 === 0x25 && ((w >>> 16) & 31) === 5 && (w & 0xffff) === 0x5b4;
/** `lh $t0, 0($r)`: the second ingredient, before the call. */
const isItem2 = (w: number) => w >>> 26 === 0x21 && ((w >>> 16) & 31) === 8 && (w & 0xffff) === 0;
/** In combine(): `add_pouch(hunter, item, -1, 0)`, `li $a2, -1; jal; move $a3, $zero`. */
const TAKE_WORDS = [0x2406ffff, 0x00003821] as const;
/** The Item Box's combine: `addiu $a1, $s3, 0x9e; jal combine; li $t1, 1` (its last argument). */
const BOX_AMOUNT = 0x2665009e;
const BOX_COMBINE_SLOT = 0x24090001;
/** Its take of an ingredient, any slot: `jal take; ori $a3, $zero, 0xffff`. */
const BOX_TAKE_SLOT = 0x3407ffff;
/** Its room for the result: `lhu $a1, 2($v1); jal room`. */
const BOX_ROOM_ARG = 0x94650002;
/** Its draw's count of the result held: `jal count; lhu $a1, 0x96($s0)`. */
const BOX_COUNT_SLOT = 0x96050096;
/**
 * Its draw's amount of the result: `lbu $s2, 0x9e($s0)` (then a branch and the
 * text), or for Garbage `li $s2, 1`, which is made the first word too.
 */
const BOX_DRAWN_AMOUNT = 0x9212009e;
const BOX_DRAWN_TEXT = 0x24110007;
const BOX_DRAWN_ONE = 0x24120001;
const BOX_TAKE_WORDS = 0x20;
const BOX_RUN_WORDS = 0x200;
const RUN_WORDS = 0x400;
const COMBINE_WORDS = 0x80;

export interface Combine {
  externs: Record<string, number>;
  /** Its call of hook 8: the combine in `combine_run`. */
  calls: LoaderCall[];
  /** The Item Box's part. */
  box: BoxCombine;
}

export interface BoxCombine {
  externs: Record<string, number>;
  /** Its combine, its Combine row's run and its draw, in that order; none when it's out. */
  calls: LoaderCall[];
  /** Why it's out, the Item Box's Combine staying the game's; null when it's in. */
  why: string | null;
  /** The change to `lobby_task` that goes with its calls. */
  patch: (lobbyTask: Buffer) => void;
}

/** The pouch's combine and the game's addresses, or why not. */
export function prepareCombine(
  vanillaEboot: Buffer,
  menus: readonly MenuSites[],
  lobbyTask: LoadedOverlay,
): Combine | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const at = (vaddr: number) =>
    vaddr >= segment.vaddr && vaddr + 4 <= segment.vaddr + segment.size
      ? vanillaEboot.readUInt32LE(segment.offset + (vaddr - segment.vaddr))
      : 0;
  const mismatch = "this game's pouch combine doesn't match";

  // Each menu's run: its jump table's entry 1, and that case's call.
  const runs = menus.map(({ run }) => {
    const fn = run.target;
    for (let pc = fn; pc < fn + 0x40; pc += 4) {
      const w = at(pc);
      if (op(w) !== 0x0f) continue;
      // `lui $t, hi`, then (a word or two on) `addiu $t, $t, low`: the table.
      const low = [4, 8, 12].map((k) => at(pc + k)).find((l) => op(l) === 0x09 && rs(l) === rt(w));
      if (low == null || rt(low) !== rt(w)) continue;
      const entry = at(hiLo(w, low) + COMBINE_ENTRY * 4);
      for (let c = entry; c < entry + 0x10; c += 4) {
        if (op(at(c)) === 3) return jumpTarget(at(c), c);
      }
    }
    return 0;
  });
  const run = runs[0];
  if (!run || runs.some((r) => r !== run)) return mismatch;

  let slot = 0;
  let save = 0;
  let room = 0;
  let call = 0;
  for (let pc = run; pc < run + RUN_WORDS * 4; pc += 4) {
    const w = at(pc);
    if (op(w) !== 3) continue;
    const slotWord = at(pc + 4);
    if (!slot && slotWord === SLOT_ZERO && op(at(pc - 4)) === 0x23 && op(at(pc - 8)) === 0x0f) {
      slot = jumpTarget(w, pc);
      save = luiLwAddress(at(pc - 8), at(pc - 4));
    }
    if (!room && isRoomArg(slotWord)) room = jumpTarget(w, pc);
    if (!call && slotWord === COMBINE_SLOT && isItem2(at(pc - 4))) call = pc;
  }
  if (!slot || !room || !call) return mismatch;
  const combine = jumpTarget(at(call), call);

  let take = 0;
  let amounts = 0;
  for (let pc = combine; pc < combine + COMBINE_WORDS * 4; pc += 4) {
    const w = at(pc);
    if (!take && op(w) === 3 && at(pc - 4) === TAKE_WORDS[0] && at(pc + 4) === TAKE_WORDS[1]) {
      take = jumpTarget(w, pc);
    }
    // `lbu $r, 5(recipe)`, then the class table: `lui $t; addiu $t, $t, low`.
    if (!amounts && op(w) === 0x24 && (w & 0xffff) === 5) {
      for (let k = 4; k <= 12 && !amounts; k += 4) {
        const hi = at(pc + k);
        if (op(hi) !== 0x0f) continue;
        const low = [4, 8]
          .map((j) => at(pc + k + j))
          .find((l) => op(l) === 0x09 && rs(l) === rt(hi));
        if (low != null) amounts = hiLo(hi, low);
      }
    }
  }
  if (!take || !amounts) return mismatch;

  // The message log's text line, as the farm's gathering has it.
  const log = findFarmLog(lobbyTask);
  if (typeof log === "string") return log;

  const box = prepareBoxCombine(lobbyTask, combine, findBoxCalls(vanillaEboot, segment));
  return {
    externs: {
      ...box.externs,
      rf_combine: combine,
      rf_combine_amounts: amounts,
      rf_pouch_slot: slot,
      rf_pouch_room: room,
      rf_pouch_add: take,
      rf_save_object: save,
      rf_log_text: log.logText,
      rf_log_object: log.logObject,
    },
    calls: [{ call, target: combine, site: "rf_combine_site" }],
    box,
  };
}

const only = (found: number[]) => (found.length === 1 ? found[0]! : 0);

function overlayScanner(lobbyTask: LoadedOverlay) {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const end = base + (code.length & ~3);
  const at = (vaddr: number) =>
    vaddr >= base && vaddr + 4 <= end ? code.readUInt32LE(vaddr - base) : 0;
  const calls = (match: (pc: number) => boolean) => {
    const found: number[] = [];
    for (let pc = base; pc < end; pc += 4) if (op(at(pc)) === 3 && match(pc)) found.push(pc);
    return found;
  };
  return { base, end, at, calls };
}

/**
 * The Item Box's stock helpers (`take(0, item, amount, slot)` and
 * `count(0, item)`), and the Combine calls that reference them in `lobby_task`.
 */
export function findBoxStock(
  lobbyTask: LoadedOverlay,
  combine?: number,
): { site: number; counted: number; take: number; count: number } | null {
  const { at, calls } = overlayScanner(lobbyTask);

  const site = only(
    calls(
      (pc) =>
        (combine == null || jumpTarget(at(pc), pc) === combine) &&
        at(pc - 4) === BOX_AMOUNT &&
        at(pc + 4) === BOX_COMBINE_SLOT,
    ),
  );
  const counted = only(calls((pc) => at(pc + 4) === BOX_COUNT_SLOT));
  if (!site || !counted) return null;

  let take = 0;
  for (let pc = site + 8; pc < site + BOX_TAKE_WORDS * 4 && !take; pc += 4) {
    if (op(at(pc)) === 3 && at(pc + 4) === BOX_TAKE_SLOT) take = jumpTarget(at(pc), pc);
  }
  if (!take) return null;
  return { site, counted, take, count: jumpTarget(at(counted), counted) };
}

/**
 * The Item Box's Combine in `lobby_task`: its calls and the box's functions.
 * Where it doesn't match it has no calls, and the pouch's goes in without it.
 * `boxCalls` is the reward screen's, for its add_to_box() (`findBoxCalls`), or why not.
 */
export function prepareBoxCombine(
  lobbyTask: LoadedOverlay,
  combine: number,
  boxCalls: Record<string, number> | string,
): BoxCombine {
  const out: BoxCombine = {
    externs: {
      rf_add_to_box: 0,
      rf_box_take: 0,
      rf_box_room: 0,
      rf_box_count: 0,
      rf_box_combine_site: NO_SITE,
    },
    calls: [],
    why: "this game's Item Box combine doesn't match",
    patch: () => {},
  };
  if (typeof boxCalls === "string") return { ...out, why: boxCalls };
  const stock = findBoxStock(lobbyTask, combine);
  if (!stock) return out;
  const { site, take, count } = stock;
  const { base, end, at, calls } = overlayScanner(lobbyTask);
  /** The one call of the function `pc` is in. */
  const callOf = (pc: number) => {
    let start = pc;
    while (start > base && (at(start) >>> 16 !== 0x27bd || !(at(start) & 0x8000))) start -= 4;
    return { start, call: only(calls((c) => jumpTarget(at(c), c) === start)) };
  };

  const run = callOf(site);
  const draw = callOf(stock.counted);
  if (!run.call || !draw.call || run.start === draw.start) return out;

  let room = 0;
  for (let pc = run.start; pc < run.start + BOX_RUN_WORDS * 4 && !room; pc += 4) {
    if (at(pc) === BOX_ROOM_ARG && op(at(pc + 4)) === 3) room = jumpTarget(at(pc + 4), pc + 4);
  }
  const drawnOnes: number[] = [];
  for (let pc = draw.start; pc < end; pc += 4) {
    if (
      at(pc) === BOX_DRAWN_ONE &&
      at(pc - 4) === BOX_DRAWN_TEXT &&
      at(pc - 12) === BOX_DRAWN_AMOUNT
    ) {
      drawnOnes.push(pc);
    }
  }
  const drawnOne = only(drawnOnes);
  if (!room || !drawnOne) return out;
  return {
    externs: {
      rf_add_to_box: boxCalls.rf_add_to_box!,
      rf_box_take: take,
      rf_box_room: room,
      rf_box_count: count,
    },
    calls: [
      {
        call: site,
        target: combine,
        overlay: lobbyTask,
        site: "rf_box_combine_site",
      },
      { call: run.call, target: run.start, overlay: lobbyTask },
      { call: draw.call, target: draw.start, overlay: lobbyTask },
    ],
    why: null,
    patch: (file) => void file.writeUInt32LE(BOX_DRAWN_AMOUNT, drawnOne - base),
  };
}

export const combineObjects = () => decodeObjects(COMBINE_OBJECTS);

export const combineReport = ({ box }: Combine, confirm = "×"): Report => ({
  title: "Bulk combine",
  notes: box.why
    ? [
        `In the item pouch's Combine, left and right pick how many to make at "Combine?", up to what the ingredients and the pouch allow; ${confirm} on Yes combines them all at once.`,
        `The Item Box's Combine makes one at a time: ${box.why}.`,
      ]
    : [
        `In the item pouch's Combine and the Item Box's, left and right pick how many to make at "Combine?", up to what the ingredients and the pouch or box allow; ${confirm} on Yes combines them all at once.`,
      ],
  lines: [],
  summary: `Bulk combine: pick how many to combine at once${box.why ? ` (not at the Item Box: ${box.why})` : ""}`,
});

export const bulkCombine: LoaderFeature = {
  title: "Bulk combine",
  on: (settings) => settings["pouch.bulkCombine"],
  prepare: ({ game, menus }) => {
    const found = prepareCombine(game.eboot!, menus, game.lobbyTask);
    if (typeof found === "string") return found;
    const { externs, calls, box } = found;
    const confirm = game.region === "jp" ? "○" : "×";
    return {
      externs,
      objects: combineObjects(),
      calls: [...calls, ...box.calls],
      patch: (edits) => {
        if (!box.why) box.patch(edits.overlay(game.lobbyTask));
      },
      report: combineReport(found, confirm),
    };
  },
};
