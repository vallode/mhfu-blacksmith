/**
 * Hall meals (`hall.meals`): sitting down at the Gathering Hall's big table
 * opens the Felyne Kitchen's meal menu, the kitchen's own. After a meal is
 * chosen and paid for, the hunter takes the table's drink (as ○ does there)
 * and the meal takes hold as it plays: the kitchen's messages (the stats, a
 * kitchen skill, the chefs' XP) show while the hunter drinks, and the drink
 * goes on until the last one is closed. Then the hunter's seated, with the
 * table's actions as usual. The name plates are hidden from the menu until
 * then. The blob code is `blob/hall-meals.c`, on calls of hook 8; this finds
 * them and the game's addresses per disc.
 *
 * What the game does (EU addresses; the JP disc's code is the same
 * elsewhere):
 *
 * - The Felyne Kitchen is an object in `game_sub.ovl` (EU `*0x09CFB898`),
 *   loaded in every town area, the hall included; its routines read the
 *   chefs from the save. lobby_task's kitchen states call them:
 *   `open(k)` (EU 0x09C1CAF0) starts the meal menu, with the ingredients'
 *   tier at `k+0x80` (the chefs hired, less one) and, inside the menu, as
 *   many ingredients as the first chef's level allows; `run(k)` (EU
 *   0x09C1CB38), every frame, reads the buttons and draws the menu and the
 *   zenny, and gives 1 once a meal is chosen (and paid), -1 when the menu is
 *   left, 0 meanwhile. Before opening it the kitchen checks there is a chef
 *   (`chefs(k)`, EU 0x09C1BFA0) and the price of a meal for that many
 *   (`price(k, chefs)`, EU 0x09C1BFE8) against the zenny.
 * - Once chosen: `server(k)` (EU 0x09C1E2F0) picks the chef who serves,
 *   `rolls(k)` (EU 0x09C1DBA0) rolls every working chef's kitchen skill and
 *   `mark(k)` (EU 0x09C1DDD0) marks the chefs whose skill took; `meal(k,
 *   player)` (EU 0x09C1D620) finds the meal the two ingredients make (its
 *   index at `k+0xD0`) and gives the sign of its first effect;
 *   `finish(k)` (EU 0x09C1E758) makes five calls: the meal's message,
 *   `effects(k)` (the meal's stats into the save at `+0x69938`: stamina, then
 *   attack, defense, health and the five resistances a byte each, which the
 *   next quest takes), `skills(k)` (the kitchen skills, a byte a chef at
 *   `+0x69942`), the skills' messages, and the chefs' part: ten XP for each
 *   chef who cooked (`xp(k, chef, 10)`, 1 on a level up), their mood and the
 *   meal counts, and the level-ups' messages. The messages are lines from
 *   the area's text pack, and the Gathering Hall's isn't the village's: its
 *   ids read strings that aren't there, and the message box jumps to
 *   garbage once it shows them (a crash after the drink, found on the FUC
 *   disc). So the blob does finish's parts but the messages itself, and
 *   says its own lines through the message box's call (`show(hud, text)`).
 *   `eaten(k)` (EU 0x09C1B8A0) sets the save's eaten flag (`+0x69936`) that
 *   the kitchen reads and a quest clears, and
 *   `unmark(k)` (EU 0x09C1C1C0) clears the marks, as the kitchen does when
 *   the hunter leaves.
 * - The messages are the town's message box, on the HUD object (EU
 *   `*0x089CBBEC`), whose byte `+0x10F8` is set while one is up; the kitchen
 *   waits for it before letting the hunter go.
 * - At the table, the hunter's town action (its category `+0x298`, 0, and
 *   sub-action `+0x299`) is 15 while sitting down and 16 seated; its step
 *   is `+0x1D5`. The actions' switch (lobby_task) calls `seated(hunter,
 *   sub)` (EU 0x09AABFA8) for both, which at step 2 reads the buttons: ○
 *   drinks (`set(hunter, 0, 18)`, EU 0x09AAEEA8), the others are gestures
 *   and standing up. Only the local hunter (`+0x1E6` the save's `+0x28`)
 *   reads them.
 * - The drink, `drink(hunter)` (EU 0x09AAC358, the switch's case two after
 *   seated's), plays motion 611 (`play(hunter, 611, 6, 0)`, EU 0x088D5C74)
 *   at step 0 and goes to step 1; there, once the hunter's motion flags
 *   (`+0xBC`) have bit 0 clear, the motion's over: it plays the seated one
 *   and sets 16.
 * - The town HUD (EU 0x088351F0) draws every hunter's name plate with
 *   `names(hud, 0)` (EU 0x08835470), from four calls (one for each of the
 *   town's HUD modes).
 *
 * Hook 8 takes the switch's calls to `seated` and to the drink, and the
 * HUD's calls of the name plates. The blob opens the menu at the first
 * seated frame after sitting down, when there's a chef, the hunter hasn't
 * eaten since the last quest and has the zenny, and runs it in place of the
 * seated buttons; then it starts the drink, finishes the meal (finish's
 * parts, without the kitchen's text) at the drink's first frame of step 1 and, while a message is up, plays the drink's motion
 * again each time it ends instead of the game's return to the seat. The
 * name plates are skipped from the menu's opening until the table's buttons
 * are back. START, SELECT, △ and □ are held back while the menu is up.
 */
import { decodeObjects } from "../blob/link.js";
import { HALL_MEALS_OBJECTS } from "../blob/hall-meals-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import { prepareChefBubbles } from "./chef-bubble.js";
import type { HookCall } from "./game-hooks.js";
import {
  codeSegment,
  hiLo,
  imm,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  op,
  rs,
  rt,
  signed16,
  segmentWordsOr0,
  JR_RA,
  move,
  li,
  R,
} from "./mips.js";

/** The actions' switch: `move $a0, $s3; jal seated; li $a1, 15` and the same with 16. */
const SIT_DOWN = 15;
const SEATED = 16;
const SWITCH_ARG = 0x02602021; // move $a0, $s3
/** seated()'s first read, after its four-word prologue: `lbu $a2, step($a0)`. */
const STEP_READ = 0x90860000;
/** In seated(): ○'s case, `move $a0, $s1; move $a1, $zero; jal set; li $a2, 18`. */
const DRINK = 18;
const DRINK_WORDS = [0x02202021, 0x00002821, null, 0x24060000 | DRINK] as const;
/** In seated(): the local hunter's test, `lhu $a1, player($s1)` then the save's `lbu $a0, 0x28($a0)`. */
const PLAYER_READ = 0x96250000;
const SAVE_PLAYER = 0x90840028;
/** In set(): `sb $a1, category($a0)` and `sb $a2, sub($a0)`, the category's the byte before. */
const SET_CATEGORY = 0xa0850000;
const SET_SUB = 0xa0860000;

/** A call on the kitchen: `lui $v0, hi; jal f; lw $a0, lo($v0)`. */
const KITCHEN_LUI = 0x3c020000;
const KITCHEN_LW = 0x8c440000;
/** eaten(): `lui $v1; lw $a0, save($v1); li $a1, 1; lui $v1, 7; addu $v1, $a0, $v1; jr $ra; sb $a1, flag($v1)`. */
const EATEN_WORDS = [
  0x3c030000, 0x8c640000, 0x24050001, 0x3c030007, 0x00831821, 0x03e00008, 0xa0650000,
];
/** unmark(): `sb $zero, 12($a0)` … `60($a0)`, five chefs' marks. */
const UNMARK_WORDS = [0xa080000c, 0xa0800018, 0xa0800024, 0xa0800030, 0x03e00008, 0xa080003c];
/** finish(): five calls on the kitchen, `jal; move $s0, $a0` then `jal; move $a0, $s0` four times. */
const FINISH_SLOTS = [0x00808021, 0x02002021, 0x02002021, 0x02002021, 0x02002021];
/** In finish()'s first call (the meal's message): `lui $v1, hi; lw $a0, hud($v1); jal message; move $a1, $v0`. */
const MESSAGE_SLOT = 0x00402821;
/** The message box's call in finish()'s first part: `addiu $a1, $sp, 24`, its text on the stack. */
const ADDIU_A1_SP = 0x27a50018;
/** The XP's call: `li $a2, 10`, ten for each chef who cooked. */
const LI_A2_XP = li(R.a2, 0xa);
/** In lobby_task, the kitchen's wait for the box: `lw $v0, hud($v0); lb $v0, open($v0); bnez $v0`. */
const OPEN_READ = 0x80420000;
const BNEZ_V0 = 0x14400000;
/** Between the reset and meal(): `sw $zero, 0x1c($s0)`, the state's step. */
const RESET_STEP = 0xae000000;
/** The switch's case for the drink, two after seated's: `jal drink; move $a0, $s3`. */
const DRINK_CASE = 0x20;
/** In the drink: `li $a1, motion; li $a2, blend; jal play; move $a3, $zero`. */
const LI_A2 = li(R.a2, 0);
const MOVE_A3 = move(R.a3, R.zero);
/** And its test of the motion: `lhu $v1, playing($s0); andi $v1, $v1, 1`. */
const PLAYING_READ = 0x96030000;
const ANDI_1 = 0x30630001;
/** The town HUD's name plates (EBOOT): `sltiu $at, $a1, 6` (their layer) early on, then `li $v0, 14; sb $v0, layer($s4)`. */
const NAMES_LAYERS = 0x2ca10006;
const NAMES_LAST = [0x2402000e, 0xa2820000] as const;
/**
 * run()'s start, after chefs() and price(): the ingredients on offer, `lui $v1, hi;
 * addiu $v1, $v1, lo` (the table by the first chef's level, 1-based), `lui $v0, 7;
 * addu $v0, $a1, $v0; lb $v0, level($v0)` (that level in the save), `addu $v0, $v1, $v0;
 * lb $s1, 0($v0)`; at run+0x28.
 */
const COUNT_AT = 0x28;
const COUNT_WORDS = [
  0x3c030000, 0x24630000, 0x3c020007, 0x00a21021, 0x80420000, 0x00621021, 0x80510000,
] as const;
/** meal()'s start: `lw $a1, 0x80($a0); lui $v1, hi; lw $v0, 0x74($a0); addiu $v1, $v1, lo`, the categories. */
const MEAL_WORDS = [0x8c850080, 0x3c030000, 0x8c820074, 0x24630000] as const;
/** The list's box: `lui $a1, hi` … `addiu $a1, $a1, lo` … `li $t0, 0xff; jal box; li $t1, 1`. */
const LUI_A1 = 0x3c050000;
const ADDIU_A1 = 0x24a50000;
const LI_T0_FF = li(R.t0, 0xff);
const LI_T1_1 = li(R.t1, 1);
/** The two picks' windows: `lui $a1, hi; addiu $a1, $a1, lo; jal window; li $a3, 0xff`. */
const LI_A3_FF = li(R.a3, 0xff);
/** The meals table sits 0x60 bytes after the categories table (5 tiers × 28 pairs × 6 bytes). */
const MEALS_OFFSET = 0x60;
const MEALS_BYTES = 5 * 28 * 6;
/** In rolls(): a chef's row of tastes, `lui $a0, hi; addiu $a0, $a0, lo; sll $a1, $a1, 3` (32 types x 8). */
const TASTES_WORDS = [0x3c040000, 0x24840000, 0x000528c0] as const;
const TASTES_BYTES = 32 * 8;
/** A list's or window's rows' text x (s16), in its rect. */
const RECT_TEXT_X = 0xc;

export interface HallMeals {
  externs: Record<string, number>;
  /**
   * Hook 8's calls: the actions' switch calling seated() while sitting down,
   * then seated, then the drink; and the town HUD's calls of its name plates.
   * hall-meals.c knows them by their target.
   */
  calls: HookCall[];
}

/** The Gathering Hall table's and the kitchen's sites, and the blob's externs; or why not. */
export function prepareHallMeals(
  vanillaEboot: Buffer,
  lobbyTask: LoadedOverlay,
  gameSub: LoadedOverlay,
): HallMeals | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const ovl = (o: LoadedOverlay) => {
    const { reader, loadBase: base } = o.ovl;
    const code = reader.buf;
    const inside = (vaddr: number) => vaddr >= base && vaddr + 4 <= base + code.length;
    return {
      base,
      code,
      inside,
      at: (vaddr: number) => (inside(vaddr) ? code.readUInt32LE(vaddr - base) : 0),
    };
  };
  const lobby = ovl(lobbyTask);
  const sub = ovl(gameSub);
  const table = "this game's Gathering Hall table doesn't match";
  const kitchen = "this game's Felyne Kitchen doesn't match";

  // The actions' switch: its two calls of seated().
  const switchCalls = (n: number) => {
    const found: number[] = [];
    for (let pc = lobby.base; pc + 8 < lobby.base + lobby.code.length; pc += 4) {
      if (
        lobby.at(pc) === SWITCH_ARG &&
        op(lobby.at(pc + 4)) === 3 &&
        lobby.at(pc + 8) === li(R.a1, n)
      ) {
        found.push(pc + 4);
      }
    }
    return found;
  };
  const sitDowns = switchCalls(SIT_DOWN);
  const seateds = switchCalls(SEATED);
  const seatedOf = (call: number) => jumpTarget(lobby.at(call), call);
  const pairs = sitDowns.flatMap((a) =>
    seateds
      .filter((b) => b > a && b - a <= 0x20 && seatedOf(a) === seatedOf(b))
      .map((b) => [a, b] as const),
  );
  if (pairs.length !== 1) return table;
  const [sitDownCall, seatedCall] = pairs[0]!;
  const seated = seatedOf(seatedCall);
  const stepWord = lobby.at(seated + 0x10);
  if (maskImmediates(stepWord) !== STEP_READ) return table;
  let set = 0;
  let player = 0;
  for (let pc = seated; pc < seated + 0x400 && lobby.at(pc) !== 0x03e00008; pc += 4) {
    if (
      DRINK_WORDS.every((w, k) =>
        w == null ? op(lobby.at(pc + 4 * k)) === 3 : lobby.at(pc + 4 * k) === w,
      )
    ) {
      set = jumpTarget(lobby.at(pc + 8), pc + 8);
    }
    if (
      !player &&
      maskImmediates(lobby.at(pc)) === PLAYER_READ &&
      lobby.at(pc + 4) === SAVE_PLAYER
    ) {
      player = imm(lobby.at(pc));
    }
  }
  if (!lobby.inside(set) || !player) return table;
  let category = -1;
  let action = -1;
  for (let pc = set; pc < set + 0x40; pc += 4) {
    const w = lobby.at(pc);
    if (maskImmediates(w) === SET_CATEGORY) category = imm(w);
    if (maskImmediates(w) === SET_SUB) action = imm(w);
  }
  if (category < 0 || action !== category + 1) return table;
  // The drink: the switch's case two after seated's; its motion and its test of it.
  const drinkCall = seatedCall + DRINK_CASE;
  if (op(lobby.at(drinkCall)) !== 3 || lobby.at(drinkCall + 4) !== SWITCH_ARG) return table;
  const drink = jumpTarget(lobby.at(drinkCall), drinkCall);
  let play = 0;
  let motion = -1;
  let blend = -1;
  let playing = -1;
  let backToSeat = false;
  for (let pc = drink; pc < drink + 0x100 && lobby.at(pc) !== JR_RA; pc += 4) {
    const w = lobby.at(pc);
    if (
      !play &&
      maskImmediates(w) === li(R.a1, 0) &&
      maskImmediates(lobby.at(pc + 4)) === LI_A2 &&
      op(lobby.at(pc + 8)) === 3 &&
      lobby.at(pc + 12) === MOVE_A3
    ) {
      motion = imm(w);
      blend = imm(lobby.at(pc + 4));
      play = jumpTarget(lobby.at(pc + 8), pc + 8);
    }
    if (playing < 0 && maskImmediates(w) === PLAYING_READ && lobby.at(pc + 4) === ANDI_1)
      playing = imm(w);
    if (op(w) === 3 && jumpTarget(w, pc) === set && lobby.at(pc + 4) === (LI_A2 | SEATED))
      backToSeat = true;
  }
  if (!play || playing < 0 || !backToSeat) return table;

  // The town HUD's name plates, and its calls of them.
  const ebootAt = segmentWordsOr0(vanillaEboot, segment);
  const nameFns = new Set<number>();
  for (let pc = segment.vaddr; pc + 4 <= segment.vaddr + segment.size; pc += 4) {
    if (ebootAt(pc) !== NAMES_LAYERS) continue;
    let last = false;
    for (let q = pc; q < pc + 0x80 && !last; q += 4)
      last = ebootAt(q) === NAMES_LAST[0] && maskImmediates(ebootAt(q + 4)) === NAMES_LAST[1];
    if (!last) continue;
    for (let q = pc; q > pc - 0x60; q -= 4) {
      const w = ebootAt(q);
      if (w >>> 16 === 0x27bd && w & 0x8000) {
        nameFns.add(q);
        break;
      }
    }
  }
  if (nameFns.size !== 1) return "this game's name plates don't match";
  const [names] = nameFns;
  const nameCalls: number[] = [];
  for (let pc = segment.vaddr; pc + 8 <= segment.vaddr + segment.size; pc += 4) {
    const w = ebootAt(pc);
    if (op(w) === 3 && jumpTarget(w, pc) === names && ebootAt(pc + 4) === move(R.a1, R.zero))
      nameCalls.push(pc);
  }
  if (nameCalls.length === 0) return "this game's name plates don't match";

  // The kitchen's calls in lobby_task: `lui $v0; jal f; lw $a0, lo($v0)` on one global.
  const anchored: { pc: number; target: number; global: number }[] = [];
  for (let pc = lobby.base + 4; pc + 8 < lobby.base + lobby.code.length; pc += 4) {
    const lui = lobby.at(pc - 4);
    const lw = lobby.at(pc + 4);
    if (
      op(lobby.at(pc)) !== 3 ||
      maskImmediates(lui) !== KITCHEN_LUI ||
      maskImmediates(lw) !== KITCHEN_LW
    )
      continue;
    const target = jumpTarget(lobby.at(pc), pc);
    if (sub.inside(target)) anchored.push({ pc, target, global: luiLwAddress(lui, lw) });
  }
  // After the menu: server, then the timer's reset, then the rolls, one after the other.
  const triples = anchored.filter(
    (c, i) =>
      anchored[i + 2] != null &&
      anchored[i + 1]!.pc === c.pc + 12 &&
      anchored[i + 2]!.pc === c.pc + 24 &&
      anchored[i + 1]!.global === c.global &&
      anchored[i + 2]!.global === c.global,
  );
  if (triples.length !== 1) return kitchen;
  const global = triples[0]!.global;
  if (global < gameSub.ovl.loadBase || global >= gameSub.ovl.loadBase + 0x200000) return kitchen;
  // Every call on it: its `lui` can be further back (a branch's delay slot).
  const calls: { pc: number; target: number }[] = [];
  for (let pc = lobby.base; pc + 8 < lobby.base + lobby.code.length; pc += 4) {
    if (op(lobby.at(pc)) !== 3 || lobby.at(pc + 4) !== (KITCHEN_LW | (global & 0xffff)) >>> 0)
      continue;
    const target = jumpTarget(lobby.at(pc), pc);
    if (sub.inside(target)) calls.push({ pc, target });
  }
  const chosen = calls.findIndex((c) => c.pc === triples[0]!.pc);
  if (chosen < 2) return kitchen;
  const open = calls[chosen - 2]!.target;
  const run = calls[chosen - 1]!.target;
  const server = calls[chosen]!.target;
  const reset = calls[chosen + 1]!.target;
  const rolls = calls[chosen + 2]!.target;
  if (new Set([open, run, server, reset, rolls]).size !== 5) return kitchen;
  // The meal: mark, the reset, `sw $zero, 0x1c($s0)` and meal(), in the eating state.
  const mealAt = calls.findIndex(
    (c, i) =>
      i >= 1 &&
      c.target === reset &&
      calls[i + 1]?.pc === c.pc + 16 &&
      maskImmediates(lobby.at(c.pc + 8)) === RESET_STEP,
  );
  if (mealAt < 0) return kitchen;
  const mark = calls[mealAt - 1]!.target;
  const meal = calls[mealAt + 1]!.target;
  // finish(): a kitchen call whose body makes five calls on the kitchen.
  const isFinish = (f: number) =>
    FINISH_SLOTS.every(
      (slot, k) => op(sub.at(f + 0xc + k * 8)) === 3 && sub.at(f + 0x10 + k * 8) === slot,
    );
  const finishes = [...new Set(calls.filter((c) => isFinish(c.target)).map((c) => c.target))];
  if (finishes.length !== 1) return kitchen;
  const finish = finishes[0]!;
  // finish()'s five calls: the meal's text, the stats into the save, the kitchen skills, their
  // text, and the chefs' XP and mood (with the level-ups' text).
  const part = (k: number) => jumpTarget(sub.at(finish + 0xc + k * 8), finish + 0xc + k * 8);
  const [effects, skills, , xpPart] = [1, 2, 3, 4].map(part) as [number, number, number, number];
  const isEaten = (f: number) =>
    EATEN_WORDS.every((w, k) =>
      k === 0 || k === 1 || k === 6
        ? maskImmediates(sub.at(f + k * 4)) === w
        : sub.at(f + k * 4) === w,
    );
  const eatens = [...new Set(calls.filter((c) => isEaten(c.target)).map((c) => c.target))];
  if (eatens.length !== 1) return kitchen;
  const eaten = eatens[0]!;
  const saveObject = luiLwAddress(sub.at(eaten), sub.at(eaten + 4));
  const eatenFlag = 0x70000 + signed16(imm(sub.at(eaten + 24)));
  // unmark(): its five stores, in game_sub.
  let unmark = 0;
  for (let pc = sub.base; pc + 24 <= sub.base + sub.code.length && !unmark; pc += 4) {
    if (UNMARK_WORDS.every((w, k) => sub.at(pc + k * 4) === w)) unmark = pc;
  }
  if (!unmark) return kitchen;
  // run()'s first two calls: chefs(k), then price(k, chefs).
  const runCalls: number[] = [];
  for (let pc = run; pc < run + 0x80 && runCalls.length < 2; pc += 4) {
    if (op(sub.at(pc)) === 3) runCalls.push(jumpTarget(sub.at(pc), pc));
  }
  const [chefs, price] = runCalls;
  if (!sub.inside(chefs ?? 0) || !sub.inside(price ?? 0)) return kitchen;
  // finish()'s first call, the meal's message: the HUD it shows the message on.
  const message = jumpTarget(sub.at(finish + 0xc), finish + 0xc);
  let hud = 0;
  for (let pc = message; pc < message + 0x80; pc += 4) {
    const w = sub.at(pc);
    if (!hud && op(w) === 3 && sub.at(pc + 4) === MESSAGE_SLOT) {
      const lw = sub.at(pc - 4);
      const lui = sub.at(pc - 8);
      if (op(lw) === 0x23 && rt(lw) === 4 && op(lui) === 0x0f && rt(lui) === rs(lw))
        hud = luiLwAddress(lui, lw);
    }
  }
  if (!hud) return kitchen;
  // The message box's own call: the text's last, `jal show; addiu $a1, $sp, 24` (a stack buffer).
  let show = 0;
  for (let pc = message; pc < message + 0x300 && !show; pc += 4) {
    if (op(sub.at(pc)) === 3 && sub.at(pc + 4) === ADDIU_A1_SP) {
      const target = jumpTarget(sub.at(pc), pc);
      if (!sub.inside(target)) show = target;
    }
  }
  // The XP: the first call in the chefs' part, `jal xp; li $a2, 10`, in game_sub.
  let xp = 0;
  for (let pc = xpPart; pc < xpPart + 0x80 && !xp; pc += 4) {
    if (op(sub.at(pc)) === 3 && sub.at(pc + 4) === LI_A2_XP) {
      const target = jumpTarget(sub.at(pc), pc);
      if (sub.inside(target)) xp = target;
    }
  }
  if (!show || !xp || ![effects, skills].every((f) => sub.inside(f))) return kitchen;
  // The box's open byte, as the kitchen waits for it: `lw $v0, hud($v0); lb $v0, open($v0); bnez`.
  const opens = new Set<number>();
  for (let pc = lobby.base; pc + 8 < lobby.base + lobby.code.length; pc += 4) {
    const lw = lobby.at(pc);
    const lb = lobby.at(pc + 4);
    if (lw !== (0x8c420000 | (hud & 0xffff)) >>> 0 || maskImmediates(lb) !== OPEN_READ) continue;
    if (lobby.at(pc + 8) >>> 16 !== BNEZ_V0 >>> 16) continue;
    opens.add(imm(lb));
  }
  if (opens.size !== 1) return kitchen;
  const [boxOpen] = opens;

  // The menu's icons: how many ingredients are on offer and their categories, and run()'s draw
  // of the list and of the two picks' windows.
  const menu = "this game's Felyne Kitchen menu doesn't match";
  const counted = COUNT_WORDS.every((w, k) => {
    const got = sub.at(run + COUNT_AT + k * 4);
    return k === 0 || k === 1 || k === 4 ? maskImmediates(got) === w : got === w;
  });
  if (!counted) return menu;
  const counts = hiLo(sub.at(run + COUNT_AT), sub.at(run + COUNT_AT + 4));
  const level = 0x70000 + signed16(imm(sub.at(run + COUNT_AT + 16)));
  const mealWord = (w: number, k: number) => (k % 2 ? maskImmediates(w) : w);
  if (!MEAL_WORDS.every((w, k) => mealWord(sub.at(meal + k * 4), k) === w)) return menu;
  const categories = hiLo(sub.at(meal + 4), sub.at(meal + 12));
  const mealTable = categories + MEALS_OFFSET;
  if (
    !sub.inside(counts + 1) ||
    !sub.inside(categories) ||
    !sub.inside(mealTable + MEALS_BYTES - 4)
  )
    return menu;
  // `lui $a1, hi` and `addiu $a1, $a1, lo` before a call: the rect it passes.
  const rectBefore = (call: number, back: number) => {
    let lo = 0;
    for (let pc = call - 4; pc >= call - back; pc -= 4) {
      const w = sub.at(pc);
      if (!lo && maskImmediates(w) === ADDIU_A1) lo = w;
      else if (lo && maskImmediates(w) === LUI_A1) return hiLo(w, lo);
    }
    return 0;
  };
  let listCall = 0;
  const pickCalls: number[] = [];
  for (let pc = run; pc < run + 0x1000 && sub.at(pc) !== JR_RA; pc += 4) {
    if (op(sub.at(pc)) !== 3) continue;
    if (!listCall && sub.at(pc - 4) === LI_T0_FF && sub.at(pc + 4) === LI_T1_1) listCall = pc;
    else if (
      listCall &&
      pickCalls.length < 2 &&
      sub.at(pc + 4) === LI_A3_FF &&
      maskImmediates(sub.at(pc - 4)) === ADDIU_A1 &&
      maskImmediates(sub.at(pc - 8)) === LUI_A1
    )
      pickCalls.push(pc);
  }
  if (!listCall || pickCalls.length !== 2) return menu;
  const list = rectBefore(listCall, 0x40);
  const [first, second] = pickCalls.map((pc) => rectBefore(pc, 8));
  const box = jumpTarget(sub.at(listCall), listCall);
  const window = jumpTarget(sub.at(pickCalls[0]!), pickCalls[0]!);
  if (jumpTarget(sub.at(pickCalls[1]!), pickCalls[1]!) !== window) return menu;
  if (![list, first!, second!].every((r) => sub.inside(r) && sub.inside(r + RECT_TEXT_X)))
    return menu;
  const textX = (rect: number) => signed16(sub.code.readUInt16LE(rect + RECT_TEXT_X - sub.base));
  if (textX(first!) !== textX(second!)) return menu;
  // What each type of chef likes, as rolls() reads it, and the chefs' check, which names them.
  // All or nothing, as the rest of the menu: every disc has them, and `check:discs` fails if one doesn't.
  let tastes = 0;
  for (let pc = rolls; pc < rolls + 0x120 && !tastes; pc += 4) {
    if (
      TASTES_WORDS.every(
        (w, k) => (k < 2 ? maskImmediates : (x: number) => x)(sub.at(pc + k * 4)) === w,
      )
    )
      tastes = hiLo(sub.at(pc), sub.at(pc + 4));
  }
  if (!sub.inside(tastes) || !sub.inside(tastes + TASTES_BYTES - 4)) return menu;
  const chefCheck = prepareChefBubbles(lobbyTask);
  if (typeof chefCheck === "string") return chefCheck;

  return {
    externs: {
      rf_hall_seated: seated,
      rf_hall_set: set,
      rf_hall_step: imm(stepWord),
      rf_hall_category: category,
      rf_hall_action: action,
      rf_hall_drink: drink,
      rf_hall_play: play,
      rf_hall_playing: playing,
      rf_hall_drink_motion: motion,
      rf_hall_blend: blend,
      rf_hall_names: names!,
      rf_hall_player: player,
      rf_hall_kitchen: global,
      rf_hall_open: open,
      rf_hall_run: run,
      rf_hall_chefs: chefs!,
      rf_hall_price: price!,
      rf_hall_server: server,
      rf_hall_rolls: rolls,
      rf_hall_mark: mark,
      rf_hall_unmark: unmark,
      rf_hall_meal: meal,
      rf_hall_effects: effects,
      rf_hall_skills: skills,
      rf_hall_xp: xp,
      rf_hall_show: show,
      rf_hall_eaten: eaten,
      rf_hall_eaten_flag: eatenFlag,
      rf_hall_save: saveObject,
      rf_hall_hud: hud,
      rf_hall_box_open: boxOpen!,
      rf_kitchen_counts: counts,
      rf_kitchen_level: level,
      rf_kitchen_categories: categories,
      rf_kitchen_meal_table: mealTable,
      rf_kitchen_box: box,
      rf_kitchen_list: list,
      rf_kitchen_list_x: textX(list),
      rf_kitchen_window: window,
      rf_kitchen_first: first!,
      rf_kitchen_second: second!,
      rf_kitchen_tastes: tastes,
      rf_kitchen_check: chefCheck.externs.rf_chef_check!,
    },
    calls: [
      { call: sitDownCall, target: seated, overlay: lobbyTask },
      { call: seatedCall, target: seated, overlay: lobbyTask },
      { call: drinkCall, target: drink, overlay: lobbyTask },
      ...nameCalls.map((call) => ({ call, target: names! })),
      // The kitchen's menu is only ever open in town, with a save loaded.
      { call: listCall, target: box, overlay: gameSub },
      ...pickCalls.map((call) => ({ call, target: window, overlay: gameSub })),
      // A chef's check, by which hall-meals.c knows the chefs: Chef present bubbles' call too.
      ...chefCheck.calls,
    ],
  };
}

export const hallMealsObjects = () => decodeObjects(HALL_MEALS_OBJECTS);

export const hallMeals: LoaderFeature = {
  title: "Hall meals",
  on: (settings) => settings["hall.meals"],
  prepare: ({ game }) => {
    const found = prepareHallMeals(game.eboot!, game.lobbyTask, game.gameSub);
    if (typeof found === "string") return found;
    return {
      ...found,
      objects: hallMealsObjects(),
      report: {
        title: "Hall meals",
        notes: [
          "Sitting down at the Gathering Hall's big table opens the Felyne Kitchen's meal menu, with the same ingredients and price as the kitchen's (by the chefs hired and the first chef's level). After a meal the hunter drinks, and keeps drinking while the kitchen's messages show; then the hunter's seated, with the table's actions as usual. The name plates are hidden meanwhile. Once a meal's eaten, the table is a table again until the next quest, as the kitchen is. The menu, at the table and in the kitchen, shows each ingredient's category as an item's icon left of its name (Raw Meat for meat, Herb for vegetables, a fish, seeds for bran and fruit, drinks for milk and drinks) and previews the meal's stat effects once the first ingredient is picked. With a pair to go by, each chef's bubble shows a kind of kitchen skill it dreams of, or that it's lost for words or asleep: a hint, not a promise.",
        ],
        lines: [],
        summary: "Hall meals: the kitchen's menu at the Gathering Hall's table",
      },
    };
  },
};
