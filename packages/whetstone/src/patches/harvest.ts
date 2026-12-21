/**
 * Harvest all (`farm.harvestAll`): standing at the farm's Item Box, its
 * prompt ("□ :Open Item Box") gets a second line, "△ :Harvest All to Item
 * Box", while the farm holds anything; △ sends everything every spot holds
 * to the Item Box. The blob code is `blob/harvest.c`, on one call of hook 8;
 * this finds it and the game's addresses per disc.
 *
 * What the game does (EU, the JP disc's the same code elsewhere):
 *
 * - The farm is in the save at `+0x6A238` (`lui 6; ori 0xa238`): level bytes,
 *   then each spot's stock, which the farm restock (EBOOT, after a quest)
 *   rolls for every table, owned or not:
 *   - `+0` the field's plots, `+2` the Mining Points, `+3` the Insect
 *     Thickets: the highest one there, from 0 (plot or point k is there
 *     when k <= the byte);
 *   - `+4` the Mushroom Tree and `+5` the Bee Hive: 0 none, else 1-3;
 *   - `+0x08` 5 Mining Points and `+0x30` 5 Insect Thickets of 4 u16 items;
 *     `+0x58` 3 Mushroom Trees of 8 and `+0x88` 3 Bee Hives of 6, one per
 *     level; `+0xAC` the farm's Dung, one u16 item (Dung on `rand() & 1`,
 *     else 0), gathered as a point's, with no level; `+0xB0` 3 field plots
 *     of 40 bytes: the seed, then 12 u16 items at `+4` and their u8 amounts
 *     at `+0x1C`. An empty slot is item 0.
 * - Gathering is one of the hunter's actions in `lobby_task`, one per kind
 *   of spot; the Mining Point's gives its item with the message log's
 *   "obtained" line and logs "nothing" when it's empty, which is where the
 *   log's calls are found.
 * - The hunter's interaction point is its `+0x554` (a record, `+2` its
 *   type): 6 the house's Item Box, 7 an Item Box without Change Equipment,
 *   the farm's and the Gathering Hall's. The village's interaction code
 *   (`lobby_task`) takes □ for every type, and a second button only for NPCs.
 * - The hunter's stage is its u16 `+0x29A`: 0x2E Pokke Farm, 0x55 the
 *   Gathering Hall (EU, seen in PPSSPP at each box). The prompt gets the
 *   hunter itself before its switch, `hunter(*players, save[0x28])` (EU
 *   0x08835FB4: `lui $v0; lbu $a1, 0x28($v1); jal hunter; lw $a0,
 *   players($v0)`).
 * - The prompt (EBOOT, EU 0x08836124) switches on the type; the farm box's
 *   case prints "%s%s" (the message " :" after the button's sprite, then
 *   "Open Item Box") at (0x24, 0x12) and looks the text up again (EU
 *   0x08836BF8) for the banner's width, then the shared tail draws the
 *   banner and the □ sprite (53). An NPC's second choice is the same a line
 *   (16) lower with its own sprite.
 * - The buttons the Item Box's own menu reads, `buttons(save)` (EU
 *   0x0884FB6C, its update's first call), are this frame's presses, 0 while
 *   input is locked.
 *
 * - The field screen's use of a fertiliser (`lobby_task`, EU 0x09A92118, two
 *   callers: Wyvern Droppings', and the one after a plot is picked) takes the screen: its plot `+2`, its row `+3`, each row's item a
 *   u16 at `+0x50 + row * 6`. Dung (67) and Wyvern Droppings (68, every plot)
 *   add 2 to a plot's level, a Worm (137) 1, to 2 at most. A Dung or Worm's
 *   plot must be built and below 2, planted or not.
 *
 * Hook 8 also takes those calls, to note each plot's fertiliser.
 *
 * - The Fishing Pier's two spots share the farm's `+7`, the pier's own bait
 *   (3, 6 or 9 a quest by the pier's level `+1`); harvest.c has the level's fish.
 * - The Fishing Pier's Casting Machine (`findCastingMachine`): built when the
 *   farm's `+6` has bit 0; save flag 0x41 says it was used since the last
 *   quest. Its own Net count and take do the Net, pouch first.
 *
 * Hook 8 takes the type 7 case's last lookup: the blob makes it, then, on
 * the farm's stage, draws its line under the game's (with △, sprite 52) and
 * harvests on △, then draws a card (a game window, item icons, names and
 * counts) until × or the hunter leaves the box.
 */
import { decodeObjects } from "../blob/link.js";
import { HARVEST_OBJECTS } from "../blob/harvest-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import {
  codeSegment,
  findUnique,
  hiLo,
  jumpTarget,
  luiLwAddress,
  op,
  rs,
  rt,
  signed16,
  JR_RA,
} from "./mips.js";
import { findBoxStock } from "./combine.js";
import { findBoxCalls } from "./send-all.js";
import { CURSOR_WORDS, TEXT_GROUPS } from "./game-sites.js";

/** The farm's offset in the save, as `lui $at, 6; ori $at, $at, 0xa238`. */
const FARM_LUI = 0x3c010006;
const FARM_ORI = 0x3421a238;
const FARM = 0x6a238;
/** Each kind's stock, as the action reads it (`lhu $r, offset($r)`), in hook order. */
export const HARVEST_KINDS = [
  { name: "mining", stock: 0x08 },
  { name: "insects", stock: 0x30 },
  { name: "mushrooms", stock: 0x58 },
  { name: "honey", stock: 0x88 },
  { name: "field", stock: 0xb4 },
] as const;
/** The kinds that open a screen, unless the hunter's `+0x1D7` is set (`sb $r, 0x1d7($r)`). */
const SCREEN_FLAG = 0x1d7;
/** `move $a1, $zero`: frame()'s second argument, in its call's delay slot. */
const FRAME_SLOT = 0x00002821;
/** `addiu $a0, $r, 0x80`: its first, before the call. */
const isFrameArg = (w: number) =>
  w >>> 26 === 0x09 && ((w >>> 16) & 31) === 4 && (w & 0xffff) === 0x80;
/** How far after the farm's address an action's code goes. */
const ACTION_WORDS = 0x100;
/** `move $a1, $v0`: the log's text, from the message lookup, in its call's delay slot. */
const LOG_TEXT_SLOT = 0x00402821;
/** `li $t1, 1`: give()'s last argument, in its call's delay slot (the Mining Point's). */
const GIVE_SLOT = 0x24090001;
/** In give(): the item's sound `sound(object, item)`, `lw $a0; jal; move $a1, $s0`. */
const ITEM_SOUND_SLOT = 0x02002821;
const GIVE_WORDS = 0x80;

/** The prompt's switch: `lw $s0, 0x554($s3); lhu $v1, 2($s0)`, the point and its type. */
const PROMPT_WORDS = [0x8e700554, 0x96030002] as const;
/** The farm's Item Box's type (the house's is 6), which the Gathering Hall's shares. */
const FARM_BOX = 7;
/** Before the switch, the hunter's lookup: `lbu $a1, 0x28($v1); jal hunter; lw $a0, players($v0)`. */
const HUNTER_INDEX = 0x90650028;
const HUNTER_WORDS = 0x100;

export interface Harvest {
  externs: Record<string, number>;
  /** Its calls of hook 8: the farm box prompt's text, and the field's use of a fertiliser. */
  calls: LoaderCall[];
}

/** `vaddr`'s word in the EBOOT's code, or 0 outside it. */
const ebootReader =
  (eboot: Buffer, segment: { vaddr: number; offset: number; size: number }) => (vaddr: number) =>
    vaddr >= segment.vaddr && vaddr + 4 <= segment.vaddr + segment.size
      ? eboot.readUInt32LE(segment.offset + (vaddr - segment.vaddr))
      : 0;

/** `vaddr`'s word in the overlay, or 0 outside it. */
const overlayReader = (lobbyTask: LoadedOverlay) => {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  return (vaddr: number) =>
    vaddr >= base && vaddr + 4 <= base + code.length ? code.readUInt32LE(vaddr - base) : 0;
};

/**
 * The farm's gathering in `lobby_task`: its give(), and the message log's
 * text line `log_text(hud, text)` with the HUD it takes (Bulk combine's too);
 * or why not.
 */
export function findFarmLog(
  lobbyTask: LoadedOverlay,
): { give: number; logText: number; logObject: number } | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const words = code.length >>> 2;
  const at = overlayReader(lobbyTask);

  // Each use of the farm's address, to the function's end: the actions are
  // those that ask frame() and then read one kind's stock.
  const found = new Map<number, { call: number; frame: number; start: number; end: number }[]>();
  for (let k = 1; k < words; k++) {
    if (code.readUInt32LE(k * 4) !== FARM_ORI) continue;
    const start = base + k * 4;
    if (![4, 8, 12, 16].some((back) => at(start - back) === FARM_LUI)) continue;
    let call = 0;
    for (let pc = start; pc < start + ACTION_WORDS * 4; pc += 4) {
      const w = at(pc);
      if (w === JR_RA) break;
      if (!call && op(w) === 3 && at(pc + 4) === FRAME_SLOT && isFrameArg(at(pc - 4))) {
        call = pc;
        continue;
      }
      if (call && op(w) === 0x25) {
        // The first read of a kind's stock (the anim's `+0xBC` comes first).
        const kind = HARVEST_KINDS.findIndex(({ stock }) => stock === (w & 0xffff));
        if (kind >= 0) {
          let end = pc;
          while (end < start + ACTION_WORDS * 8 && at(end) !== JR_RA) end += 4;
          const list = found.get(kind) ?? [];
          list.push({ call, frame: jumpTarget(at(call), call), start, end });
          found.set(kind, list);
          break;
        }
      }
    }
  }
  const actions = HARVEST_KINDS.map((_, kind) => found.get(kind));
  if (actions.some((list) => list?.length !== 1)) return "this game's farm gathering doesn't match";
  const [mining, ...rest] = actions.map((list) => list![0]!);
  const frame = mining!.frame;
  if (rest.some((a) => a.frame !== frame)) return "this game's farm gathering doesn't match";
  // The spots with a screen set the hunter's flag that keeps it shut.
  const setsFlag = ({ start, end }: { start: number; end: number }) => {
    for (let pc = start; pc < end; pc += 4) {
      const w = at(pc);
      if (op(w) === 0x28 && (w & 0xffff) === SCREEN_FLAG) return true;
    }
    return false;
  };
  if (!rest.slice(1).every(setsFlag)) return "this game's farm gathering doesn't match";

  // In the Mining Point's: give() and, on the empty path, the log's text.
  let give = 0;
  let logText = 0;
  let logObject = 0;
  for (let pc = mining!.call; pc < mining!.end; pc += 4) {
    const w = at(pc);
    if (op(w) !== 3) continue;
    if (!give && at(pc + 4) === GIVE_SLOT) give = jumpTarget(w, pc);
    if (
      !logText &&
      at(pc + 4) === LOG_TEXT_SLOT &&
      op(at(pc - 4)) === 0x23 &&
      op(at(pc - 8)) === 0x0f
    ) {
      logText = jumpTarget(w, pc);
      logObject = luiLwAddress(at(pc - 8), at(pc - 4));
    }
  }
  if (!give || !logText) return "this game's farm gathering doesn't match";
  return { give, logText, logObject };
}

/** In the field's fertiliser use: `lhu $s0, 0x50($a0)`, the row's item, then its compares. */
const FERTILISER_ITEM = 0x94900050;
/** `li $v1, item` for Worm, Wyvern Droppings and Dung, as it compares them. */
const FERTILISER_COMPARES = [0x24030089, 0x24030044, 0x24030043] as const;

/** Each caller's site, in the overlay's order. */
const FERTILISE_SITES = ["rf_fertilise_site", "rf_fertilise_picked_site"] as const;

/** The two calls of the field's fertiliser use, or null. */
function findFertiliserCalls(lobbyTask: LoadedOverlay): LoaderCall[] | null {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const end = base + (reader.buf.length & ~3);
  const at = overlayReader(lobbyTask);
  const uses: number[] = [];
  for (let pc = base; pc < end; pc += 4) {
    if (at(pc) !== FERTILISER_ITEM) continue;
    const near = Array.from({ length: 16 }, (_, k) => at(pc + (k - 8) * 4));
    if (FERTILISER_COMPARES.every((w) => near.includes(w))) uses.push(pc);
  }
  if (uses.length !== 1) return null;
  let start = uses[0]!;
  while (start > base && (at(start) >>> 16 !== 0x27bd || !(at(start) & 0x8000))) start -= 4;
  const calls: number[] = [];
  for (let pc = base; pc < end; pc += 4) {
    if (op(at(pc)) === 3 && jumpTarget(at(pc), pc) === start) calls.push(pc);
  }
  if (calls.length !== FERTILISE_SITES.length) return null;
  return FERTILISE_SITES.map((site, k) => ({
    call: calls[k]!,
    target: start,
    overlay: lobbyTask,
    site,
  }));
}

/** The Casting Machine's Net count: `li $a2, 1; jal count; addiu $a3, $s1, 0xc`. */
const CAST_COUNT_ARGS = [0x24060001, 0x2627000c] as const;
/** Its use of the Net: `lhu $v0, 0xe($s1); blez; lhu $a1, 0xc($s1)`, the pouch's count, then the Net. */
const CAST_TAKE_WORDS = [0x9622000e, 0x9625000c] as const;
/** `li $a1, flag`: a save flag's number, in its call's delay slot. */
const isFlagSlot = (w: number) => w >>> 16 === 0x2405;
const CAST_FLAG_WORDS = 12;

/**
 * The Fishing Pier's Casting Machine in `lobby_task`: its count of the Nets
 * (`count(items, list, n, out)`, each item's pouch and box counts as `{ item,
 * pouch, box }`), its use of one (`take(machine)`, from the pouch if it has
 * one, else the box), and its save flag: tested before it offers a cast (set:
 * "undergoing maintenance") and set after one; the farm's restock clears it.
 * Null where it doesn't match.
 */
export function findCastingMachine(
  lobbyTask: LoadedOverlay,
): { count: number; take: number; test: number; set: number; flag: number } | null {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const end = base + (reader.buf.length & ~3);
  const at = overlayReader(lobbyTask);
  const counts: number[] = [];
  const takes: number[] = [];
  for (let pc = base; pc < end; pc += 4) {
    const w = at(pc);
    if (op(w) === 3 && at(pc - 4) === CAST_COUNT_ARGS[0] && at(pc + 4) === CAST_COUNT_ARGS[1]) {
      counts.push(pc);
    }
    if (w === CAST_TAKE_WORDS[0] && op(at(pc + 4)) === 0x06 && at(pc + 8) === CAST_TAKE_WORDS[1]) {
      takes.push(pc);
    }
  }
  if (counts.length !== 1 || takes.length !== 1) return null;
  const counted = counts[0]!;
  let test = 0;
  let flag = -1;
  for (let pc = counted + 8; pc < counted + CAST_FLAG_WORDS * 4 && !test; pc += 4) {
    if (op(at(pc)) === 3 && isFlagSlot(at(pc + 4))) {
      test = jumpTarget(at(pc), pc);
      flag = at(pc + 4) & 0xffff;
    }
  }
  if (!test) return null;
  // The one other EBOOT call with the same flag: the cast's, which sets it.
  const sets = new Set<number>();
  for (let pc = base; pc < end; pc += 4) {
    if (op(at(pc)) !== 3 || at(pc + 4) !== (0x24050000 | flag)) continue;
    const target = jumpTarget(at(pc), pc);
    if (target !== test && target < base) sets.add(target);
  }
  if (sets.size !== 1) return null;
  let take = takes[0]!;
  while (take > base && (at(take) >>> 16 !== 0x27bd || !(at(take) & 0x8000))) take -= 4;
  return { count: jumpTarget(at(counted), counted), take, test, set: [...sets][0]!, flag };
}

/**
 * The interaction prompt's switch in the EBOOT and the hunter it prompts,
 * `hunter(*players, save[0x28])`: the local hunter, whose stage tells the
 * farm from the Gathering Hall. Null where it doesn't match.
 */
export function findPromptHunter(
  vanillaEboot: Buffer,
): { prompt: number; hunter: number; players: number } | null {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return null;
  const ebootAt = ebootReader(vanillaEboot, segment);
  let prompt = 0;
  for (let pc = segment.vaddr; pc + 8 < segment.vaddr + segment.size && !prompt; pc += 4) {
    if (ebootAt(pc) === PROMPT_WORDS[0] && ebootAt(pc + 4) === PROMPT_WORDS[1]) prompt = pc;
  }
  if (!prompt) return null;
  for (let pc = prompt - 4; pc > prompt - HUNTER_WORDS * 4; pc -= 4) {
    const slot = ebootAt(pc + 4);
    if (op(ebootAt(pc)) !== 3 || ebootAt(pc - 4) !== HUNTER_INDEX) continue;
    if (op(slot) !== 0x23 || rt(slot) !== 4) continue;
    const hi = ebootAt(pc - 8);
    if (op(hi) !== 0x0f || rt(hi) !== rs(slot)) continue;
    return { prompt, hunter: jumpTarget(ebootAt(pc), pc), players: luiLwAddress(hi, slot) };
  }
  return null;
}

/** `buttons(save)`, this frame's presses, as the Item Box menu's update reads them; 0 if not found. */
export function findBoxButtons(lobbyTask: LoadedOverlay): number {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const words = reader.buf.length >>> 2;
  const at = overlayReader(lobbyTask);
  let cursor = 0;
  for (let k = 0; k + 2 < words && !cursor; k++) {
    const pc = base + k * 4;
    if (at(pc) === CURSOR_WORDS[0] && op(at(pc + 4)) === 3 && at(pc + 8) === CURSOR_WORDS[2]) {
      cursor = pc;
    }
  }
  if (!cursor) return 0;
  let update = cursor;
  while (update > cursor - 0x400 && (at(update) >>> 16 !== 0x27bd || !(at(update) & 0x8000))) {
    update -= 4;
  }
  let buttons = 0;
  for (let pc = update; pc < cursor; pc += 4) {
    const slot = at(pc + 4);
    if (op(at(pc)) === 3 && op(slot) === 0x23 && rt(slot) === 4) {
      buttons = pc;
      break;
    }
  }
  if (!buttons) return 0;

  return jumpTarget(at(buttons), buttons);
}

/**
 * An Item Box's interaction prompt (`type` 6 the house's, 7 the farm's and
 * the Gathering Hall's): the call that looks its text up again for the
 * banner's width (hook 8's, which draws a second line under it), the
 * hunter lookup before the switch, and the externs a blob draws that line
 * with (`rf_prompt_*`); or why not.
 */
export function findBoxPrompt(
  vanillaEboot: Buffer,
  type: number,
):
  | {
      externs: Record<string, number>;
      labelCall: number;
      getter: number;
      hunter: number;
      players: number;
    }
  | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const ebootAt = ebootReader(vanillaEboot, segment);
  // Its switch on the point's type, the box's case and the banner after it.
  const found = findPromptHunter(vanillaEboot);
  if (!found) return "this game's interaction prompt doesn't match";
  const { prompt, hunter, players } = found;
  let boxCase = 0;
  for (let pc = prompt + 8; pc < prompt + 0x20 && !boxCase; pc += 4) {
    const hi = ebootAt(pc);
    const lo = ebootAt(pc + 8);
    if (op(hi) === 0x0f && op(lo) === 0x09 && rs(lo) === rt(hi)) {
      boxCase = ebootAt(hiLo(hi, lo) + type * 4);
    }
  }
  // getter(prefix), getter(text), print(printer, x, y, format, prefix, text), getter(text), then b tail.
  const jals: number[] = [];
  let tail = 0;
  for (let pc = boxCase; pc < boxCase + 0x80 && !tail; pc += 4) {
    const w = ebootAt(pc);
    if (op(w) === 3) jals.push(pc);
    if (w >>> 16 === 0x1000) tail = pc + 4 + signed16(w & 0xffff) * 4;
  }
  if (jals.length !== 4 || !tail) return "this game's interaction prompt doesn't match";
  const [prefixCall, textCall, printCall, labelCall] = jals as [number, number, number, number];
  const getter = jumpTarget(ebootAt(prefixCall), prefixCall);
  if (
    [textCall, labelCall].some((c) => jumpTarget(ebootAt(c), c) !== getter) ||
    op(ebootAt(prefixCall - 4)) !== 0x0f ||
    op(ebootAt(prefixCall + 4)) !== 0x25
  ) {
    return "this game's interaction prompt doesn't match";
  }
  const prefixId = hiLo(ebootAt(prefixCall - 4), ebootAt(prefixCall + 4));
  // The format: `lui $a3, hi`, then `addiu $a3, $a3, low` (the print's delay slot, on EU).
  let format = 0;
  for (let pc = printCall + 4; pc > printCall - 0x20 && !format; pc -= 4) {
    const lo = ebootAt(pc);
    if (op(lo) !== 0x09 || rt(lo) !== 7 || rs(lo) !== 7) continue;
    for (let k = pc - 4; k > pc - 0x20; k -= 4) {
      const hi = ebootAt(k);
      if (op(hi) === 0x0f && rt(hi) === 7) {
        format = hiLo(hi, lo);
        break;
      }
    }
  }
  // The tail: width(printer, text), banner(hud, 0, y, w, h, colour, 0), icon(hud, x, y, sprite, blink, 0x14).
  const tailJals: number[] = [];
  for (let pc = tail; pc < tail + 0x80 && tailJals.length < 3; pc += 4) {
    if (op(ebootAt(pc)) === 3) tailJals.push(jumpTarget(ebootAt(pc), pc));
  }
  if (!format || tailJals.length !== 3) return "this game's interaction prompt doesn't match";
  const [width, banner, icon] = tailJals as [number, number, number];

  return {
    externs: {
      rf_prompt_prefix: prefixId,
      rf_prompt_print: jumpTarget(ebootAt(printCall), printCall),
      rf_prompt_format: format,
      rf_prompt_width: width,
      rf_prompt_banner: banner,
      rf_prompt_icon: icon,
    },
    labelCall,
    getter,
    hunter,
    players,
  };
}

/** The farm's actions in `lobby_task`, the game's addresses and the hook's calls; or why not. */
export function prepareHarvest(vanillaEboot: Buffer, lobbyTask: LoadedOverlay): Harvest | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const box = findBoxCalls(vanillaEboot, segment);
  if (typeof box === "string") return box;
  const ebootAt = ebootReader(vanillaEboot, segment);
  const log = findFarmLog(lobbyTask);
  if (typeof log === "string") return log;
  const { give, logObject } = log;
  let itemSound = 0;
  let soundObject = 0;
  for (let pc = give; pc < give + GIVE_WORDS * 4; pc += 4) {
    const w = ebootAt(pc);
    if (op(w) !== 3) continue;
    if (
      !itemSound &&
      ebootAt(pc + 4) === ITEM_SOUND_SLOT &&
      op(ebootAt(pc - 4)) === 0x23 &&
      op(ebootAt(pc - 8)) === 0x0f
    ) {
      itemSound = jumpTarget(w, pc);
      soundObject = luiLwAddress(ebootAt(pc - 8), ebootAt(pc - 4));
    }
  }
  if (!itemSound) return "this game's item messages don't match";
  // The item's name, as the card prints it: the text getter's third group.
  const [groups] = findUnique(
    vanillaEboot,
    segment,
    [TEXT_GROUPS.map((w) => w ?? 0x08000000)],
    (w) => (op(w) === 2 ? 0x08000000 : w),
  );
  if (
    groups == null ||
    jumpTarget(ebootAt(groups + 4), groups + 4) !== jumpTarget(ebootAt(groups + 16), groups + 16)
  ) {
    return "this game's text lookups don't match";
  }

  const buttons = findBoxButtons(lobbyTask);
  if (!buttons) return "this game's Item Box menu doesn't match";
  const found = findBoxPrompt(vanillaEboot, FARM_BOX);
  if (typeof found === "string") return found;
  const { hunter, players, labelCall, getter } = found;
  const fertiliser = findFertiliserCalls(lobbyTask);
  if (!fertiliser) return "this game's field fertilising doesn't match";
  const stock = findBoxStock(lobbyTask);
  const machine = findCastingMachine(lobbyTask);
  return {
    externs: {
      ...box,
      rf_farm: FARM,
      rf_buttons: buttons,
      ...found.externs,
      rf_harvest_hunter: hunter,
      rf_harvest_players: players,
      rf_item_name: groups + 12,
      rf_log_object: logObject,
      rf_item_sound: itemSound,
      rf_item_sound_object: soundObject,
      rf_box_count: stock?.count ?? 0,
      rf_box_take: stock?.take ?? 0,
      rf_held_count: machine?.count ?? 0,
      rf_held_take: machine?.take ?? 0,
      rf_flag_test: machine?.test ?? 0,
      rf_flag_set: machine?.set ?? 0,
      rf_cast_flag: machine?.flag ?? 0,
    },
    calls: [{ call: labelCall, target: getter, site: "rf_harvest_site" }, ...fertiliser],
  };
}

export const harvestObjects = () => decodeObjects(HARVEST_OBJECTS);

export const harvestAll: LoaderFeature = {
  title: "Harvest all",
  on: (settings) => settings["farm.harvestAll"],
  prepare: ({ game }) => {
    const found = prepareHarvest(game.eboot!, game.lobbyTask);
    if (typeof found === "string") return found;
    return {
      ...found,
      objects: harvestObjects(),
      report: {
        title: "Harvest all",
        notes: [
          "At the farm's Item Box, its prompt has a second line, \"△ :Harvest All to Item Box\": △ sends everything the farm holds (the field, Mining Points, Insect Thickets, Mushroom Tree and Bee Hive) to the Item Box (an emptied field plot stays bare to sow again; without Farm upgrades it's replanted with its last planted seed from the Item Box if one is there and fertilized with what was last put on it), fishes the pier with its own bait, casts the Casting Machine once a quest with a Net from the pouch or box, and shows a card of what went; × closes it. What doesn't fit stays on the farm.",
          ...(found.externs.rf_held_take
            ? []
            : ["The Casting Machine isn't cast: this game's Casting Machine doesn't match."]),
        ],
        lines: [],
        summary: "Harvest all: △ at the farm's Item Box",
      },
    };
  },
};
