/**
 * The smithy at the Gathering Hall's front crate (`hall.smithy`): the crate
 * towards the camera, by the big table, opens the village smithy's own menu,
 * Weaponcraft, Armorcraft and Decorations, so a hunter can craft, improve and
 * attach decorations without going to the village. The hall's Item Box (at
 * the back, `hall.equipment`) is as it was. The blob code is
 * `blob/hall-smithy.c`, on calls of hook 8; this finds the game's addresses
 * per disc.
 *
 * What the game does (`lobby_task.ovl`, EU addresses; US, JP and FUC have the
 * same code elsewhere):
 *
 * - Every frame the local hunter looks for an interaction point,
 *   `sel(hunter)` (EU 0x09AAF190, one call, from the hunter's update): it
 *   clears the hunter's point (`+0x554`), then takes the stage's first point
 *   (24 bytes each, `+4` x, `+8` y, `+12` z, `+16` radius) whose circle holds
 *   the hunter (position `+0x200`, `+0x204`, `+0x208`) and sets `+0x554` to
 *   it. The hall's points (`stage085.ovl`) are its door, the big table's four
 *   seats (type 8), one of type 9, an NPC (2) and the Item Box (7), at the
 *   back; the front crate has none, and the stage has no room for one.
 * - The town's frame is `tick(town)` (EU 0x09A7A578), called once from
 *   lobby_task's main update (`lui $v0; jal tick; lw $a0, town($v0)`). It
 *   reads the town's state (`+0`) and runs the task for it from a chain of
 *   compares, each setting `$a0` for the task in its delay slot; a state it
 *   doesn't know does nothing.
 * - State 11 is the smithy (EU `jal 0x09AA1A18` with `$a0` = town + 0x40, the
 *   smithy's object): a task whose state (`+0x20`) goes 0 (start: the
 *   NPC-talk begin, the viewer object, the greeting), 1 (the greeting's
 *   message, which waits for the village's text and a button), 2 (running,
 *   with its screen's step at `+0x21`: 0 builds the first menu, 1 runs it,
 *   2 the second menu), 3 (a farewell message when the first menu is left)
 *   and 4 (the exit).
 * - The task's start then begins the NPC's talk, `talk(town, npc)` (EU
 *   0x09A95C08), which sets up the actor by its kind (`+0x480`), counts the
 *   talk in its `+0x483`, starts the greeting and plays sound event 12. The
 *   blob skips that call in the hall.
 * - The task's start reads the hunter's talk target (`+0x2F4`, an actor the
 *   village's NPC sets) and uses its `+0x480` and `+0x483`; with none it
 *   reads page zero and the game crashes, and the hunter's walk back from
 *   the smithy reads it too, so it stays set. The hunter does (kind 0).
 * - The task's exit gives the camera back from the NPC's (EU: a call with
 *   `$a1` 0 on the camera object). With no NPC camera taken, as in the hall,
 *   the camera's stack is empty and the next frame's camera reads before it:
 *   the game crashes.
 * - The town's NPC sounds are `sfx(town, event)` (EU 0x09A7BA50), a switch
 *   of events playing sounds: 12 at the talk's begin (EU 0x09A95C08, called
 *   from the smithy's start) and 1 as the menus' cursor moves (EU 0x09A7BE60,
 *   two calls), which in the smithy is a sound of its own where the Item Box
 *   menu's is the item box's (sound id 9).
 * - A box point (type 7) runs the box's case (`hall-equipment.ts`): `init(menu,
 *   farm)` on the town's `+0xA888`, the town's state 0x17 (the house's) or
 *   0x19 and its byte `+8`.
 *
 * The blob gives the hunter a point of its own after the search finds none,
 * when it's in the hall within reach of the crate: a box. The game shows the
 * box's prompt and runs the box's case, and the blob, ahead of the town's
 * tick, starts the smithy in place of the box's menu.
 */
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { decodeObjects } from "../blob/link.js";
import { HALL_SMITHY_OBJECTS } from "../blob/hall-smithy-object.js";
import type { HookCall } from "./game-hooks.js";
import { findTownReload } from "./helmet.js";
import { jumpTarget, luiLwAddress, maskImmediates, signed16, move, li, R } from "./mips.js";

/** The hunter's talk target. */
const TARGET = 0x2f4;

const op = (w: number) => w >>> 26;
const rt = (w: number) => (w >>> 16) & 31;
const rs = (w: number) => (w >>> 21) & 31;
const imm = (w: number) => w & 0xffff;

/**
 * The town's frame (EU 0x09A7A578), its first 18 words: the prologue, the
 * two reads of the pad's buttons and the hunter, and the state's first test.
 */
const TICK_SIGNATURE = [
  0x27bdffe0, 0xafbf001c, 0xafb20018, 0xafb10014, 0xafb00010, 0x00808021, 0x3c02089d, 0x0e213edb,
  0x8c44c438, 0x3052ffff, 0x3c02089d, 0x8c43c438, 0x3c0209a5, 0x90650028, 0x0e2373af, 0x8c44f0c4,
  0x00408821, 0x0e69f110,
].map(maskImmediates);
/** `lw $a0, 0($s0)`, `li $v1, 62` then the chain's first compare, after the signature. */
const TICK_STATE_READ = [0x02002021, 0x8e040000, 0x2403003e] as const;

/** The smithy task's start, in its state 0: the begin, the screen, the step, the viewer and the screens'. */
const SMITHY_START = [
  0x0c000000, 0x00000000, 0xa2000027, 0x24020002, 0xa2020023, 0x24020001, 0xae020044, 0x0c000000,
  0x02002021, 0x0c000000, 0x02002021,
] as const;
const SMITHY_START_AT = 0x60;
/**
 * The hunter's interaction point search (EU 0x09AAF190), its first 11 words:
 * the prologue, the local-hunter test (`lhu $a0, 0x1E6($a0)` against the
 * save's `+0x28`), then `sw $zero, 0x554($s2)`.
 */
const SEL_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0x3c030000, 0x8c630000, 0x00809021,
  0x94840000, 0x90630028, 0x54830000,
].map(maskImmediates);
const SEL_CLEAR = 0xae400554;
const SEL_PLAYER = 0x1e6;
/**
 * The smithy task's state 4: `jal; lw $a0, 0($s0)`, `jal; move $a0, $s0`, then
 * the exit, `jal exit; move $a0, $s0`. In the exit, `jal camera; move $a1,
 * $zero` takes the camera back from the NPC's.
 */
const EXIT_STATE = [null, 0x8e040000, null, 0x02002021, null, 0x02002021] as const;
/**
 * The menus' cursor function (EU 0x09A7BE60), `(town, cursor, rows)`: its
 * start, which reads the pad, and its two calls of the sound event, `jal sfx;
 * li $a1, 1`.
 */
const CURSOR_FN = [
  0x27bdfff0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0x00809021, 0x3c020000, 0x8c440000,
  0x00a08821, 0x0c000000, 0x00c08021, 0x3043ffff, 0x30620010,
].map(maskImmediates);
const SFX_CURSOR = 1;
const SFX_START = 12;
/** The Item Box menu's update: its sound calls, `jal sound; move $t3, $zero`. */
const SOUND_SLOT = 0x00005821;
/** The chain's compare for the smithy's state: `li $a1, 11; beql $a0, $a1, task; addiu $a0, $s0, 0x40`. */
const COMPARE = [0x2405000b, 0x50850000, 0x26040040] as const;

export interface HallSmithy {
  externs: Record<string, number>;
  /** Hook 8's calls: the town's frame, the hunter's point search and the town's sounds. */
  calls: HookCall[];
}

/** The town's frame, the hunter's point search and the town's sounds, with the blob's externs; or why not. */
export function prepareHallSmithy(lobbyTask: LoadedOverlay): HallSmithy | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const inOverlay = (vaddr: number) => vaddr >= base && vaddr + 4 <= base + code.length;
  const at = (vaddr: number) => (inOverlay(vaddr) ? code.readUInt32LE(vaddr - base) : 0);
  const mismatch = "this game's town code doesn't match";

  // The town's frame, and its one call.
  const ticks: number[] = [];
  for (let pc = base; pc + TICK_SIGNATURE.length * 4 <= base + code.length; pc += 4) {
    if (TICK_SIGNATURE.every((w, k) => maskImmediates(at(pc + k * 4)) === w)) ticks.push(pc);
  }
  if (ticks.length !== 1) return mismatch;
  const tick = ticks[0]!;
  const stateRead = TICK_STATE_READ.map((w, k) => at(tick + (TICK_SIGNATURE.length + k) * 4) === w);
  if (stateRead.some((ok) => !ok)) return mismatch;
  const calls: number[] = [];
  for (let pc = base + 4; pc + 8 <= base + code.length; pc += 4) {
    if (op(at(pc)) === 3 && jumpTarget(at(pc), pc) === tick) calls.push(pc);
  }
  if (calls.length !== 1) return mismatch;
  const call = calls[0]!;
  const lui = at(call - 4);
  const lw = at(call + 4);
  if (op(lui) !== 0x0f || op(lw) !== 0x23 || rt(lw) !== 4 || rs(lw) !== rt(lui)) return mismatch;
  // What the tick reads first: the save (`lui; lw`), then `hunter(object, save[0x28])`.
  const saveGlobal = luiLwAddress(at(tick + 10 * 4), at(tick + 11 * 4));
  const hunterObject = luiLwAddress(at(tick + 12 * 4), at(tick + 15 * 4));
  const hunterFn = jumpTarget(at(tick + 14 * 4), tick + 14 * 4);

  // The smithy: state 11's compare in the chain, its task and the task's start and begin.
  let smithy = 0;
  for (let pc = tick; pc < tick + 0x700 && !smithy; pc += 4) {
    if (
      at(pc) === COMPARE[0] &&
      maskImmediates(at(pc + 4)) === (COMPARE[1] & 0xffff0000) >>> 0 &&
      at(pc + 8) === COMPARE[2]
    ) {
      const target = pc + 8 + signed16(imm(at(pc + 4))) * 4;
      if (op(at(target)) === 3) smithy = jumpTarget(at(target), target);
    }
  }
  if (!smithy) return "this game's smithy doesn't match";
  const start = SMITHY_START.map(maskImmediates);
  let begin = 0;
  let talkSite = 0;
  for (let pc = smithy; pc < smithy + SMITHY_START_AT + 0x40 && !begin; pc += 4) {
    if (start.every((w, k) => maskImmediates(at(pc + k * 4)) === w)) {
      begin = jumpTarget(at(pc), pc);
      // Then the talk's begin: `lui $v0; lw $a1, 4($s0); jal talk; lw $a0, town($v0)`.
      const after = pc + start.length * 4;
      if (op(at(after)) === 0x0f && at(after + 4) === 0x8e050004 && op(at(after + 8)) === 3) {
        talkSite = after + 8;
      }
    }
  }
  if (!begin || !talkSite) return "this game's smithy doesn't match";
  const talk = jumpTarget(at(talkSite), talkSite);
  // The begin reads the hunter's talk target (`lw $v1, 0x2F4($v0)`).
  let reads = false;
  for (let pc = begin; pc < begin + 0x80; pc += 4) {
    if (op(at(pc)) === 0x23 && imm(at(pc)) === TARGET) reads = true;
  }
  if (!reads) return "this game's smithy doesn't match";

  // The exit, from the task's state 4, and its camera call.
  let exit = 0;
  for (let pc = smithy; pc < smithy + 0x180 && !exit; pc += 4) {
    if (EXIT_STATE.every((w, k) => (w == null ? op(at(pc + k * 4)) === 3 : at(pc + k * 4) === w))) {
      exit = jumpTarget(at(pc + 16), pc + 16);
    }
  }
  const cameraSites: number[] = [];
  for (let pc = exit; exit && pc < exit + 0x60; pc += 4) {
    if (op(at(pc)) === 3 && at(pc + 4) === move(R.a1, R.zero)) cameraSites.push(pc);
  }
  if (cameraSites.length !== 1) return "this game's smithy exit doesn't match";
  const camera = jumpTarget(at(cameraSites[0]!), cameraSites[0]!);

  // The NPC sounds: the talk's begin calls sfx(town, 12), the menus' cursor sfx(town, 1) twice.
  let sfx = 0;
  for (let pc = talk; pc < talk + 0x80 && !sfx; pc += 4) {
    if (op(at(pc)) === 3 && at(pc + 4) === li(R.a1, SFX_START)) sfx = jumpTarget(at(pc), pc);
  }
  const cursorFns: number[] = [];
  const cursorFn = CURSOR_FN;
  for (let pc = base; pc + cursorFn.length * 4 <= base + code.length; pc += 4) {
    if (cursorFn.every((w, k) => maskImmediates(at(pc + k * 4)) === w)) cursorFns.push(pc);
  }
  if (!sfx || cursorFns.length !== 1) return "this game's town sounds don't match";
  const cursorSites: number[] = [];
  for (let pc = cursorFns[0]!; pc < cursorFns[0]! + 0xc0; pc += 4) {
    if (op(at(pc)) === 3 && jumpTarget(at(pc), pc) === sfx && at(pc + 4) === li(R.a1, SFX_CURSOR)) {
      cursorSites.push(pc);
    }
  }
  if (cursorSites.length !== 2) return "this game's town sounds don't match";

  // The lobby's queue of hunters to draw: one on their way holds the previews.
  const town = findTownReload(lobbyTask);
  if (typeof town === "string") return town;

  // The Item Box menu's sound, `sound(object, 0, id, ...)`, and the object it plays on.
  const sound = findSound(at, base, code.length);
  if (!sound) return "this game's Item Box menu doesn't match";

  // The point search, and its one call.
  const sels: number[] = [];
  for (let pc = base; pc + SEL_SIGNATURE.length * 4 <= base + code.length; pc += 4) {
    if (SEL_SIGNATURE.every((w, k) => maskImmediates(at(pc + k * 4)) === w)) sels.push(pc);
  }
  if (sels.length !== 1) return "this game's interaction points don't match";
  const sel = sels[0]!;
  if (imm(at(sel + 8 * 4)) !== SEL_PLAYER || at(sel + 12 * 4) !== SEL_CLEAR) {
    return "this game's interaction points don't match";
  }
  // It reads the hunter's position, `lwc1 $f, 0x200($s2)` and `0x208`.
  let positions = 0;
  for (let pc = sel; pc < sel + 0x180; pc += 4) {
    if (op(at(pc)) === 0x31 && (imm(at(pc)) === 0x200 || imm(at(pc)) === 0x208)) positions++;
  }
  if (positions < 2) return "this game's interaction points don't match";
  const selCalls: number[] = [];
  for (let pc = base; pc + 8 <= base + code.length; pc += 4) {
    if (op(at(pc)) === 3 && jumpTarget(at(pc), pc) === sel) selCalls.push(pc);
  }
  if (selCalls.length !== 1) return "this game's interaction points don't match";

  return {
    externs: {
      rf_smithy_tick: tick,
      rf_smithy_sel: sel,
      rf_smithy_talk: talk,
      rf_smithy_sfx: sfx,
      rf_smithy_camera: camera,
      rf_smithy_hunter: hunterFn,
      rf_smithy_hunter_object: hunterObject,
      rf_smithy_save: saveGlobal,
      rf_smithy_queue: town.queue,
      rf_smithy_sound: sound.fn,
      rf_smithy_sound_object: sound.object,
    },
    calls: [
      { call, target: tick, overlay: lobbyTask },
      { call: selCalls[0]!, target: sel, overlay: lobbyTask },
      { call: talkSite, target: talk, overlay: lobbyTask },
      ...cursorSites.map((site) => ({
        call: site,
        target: sfx,
        overlay: lobbyTask,
      })),
      { call: cameraSites[0]!, target: camera, overlay: lobbyTask },
    ],
  };
}

/** The Item Box menu's cursor move: `addiu $a1, $s2, 0x36; jal nav; li $a3, 6`. */
const CURSOR_WORDS = [0x26450036, 0x0c000000, 0x24070006] as const;

/** The Item Box menu's `sound(object, ...)` and its object's global, from the menu's update. */
function findSound(
  at: (vaddr: number) => number,
  base: number,
  size: number,
): { fn: number; object: number } | null {
  const cursors: number[] = [];
  for (let pc = base; pc + 12 <= base + size; pc += 4) {
    if (at(pc) === CURSOR_WORDS[0] && op(at(pc + 4)) === 3 && at(pc + 8) === CURSOR_WORDS[2]) {
      cursors.push(pc);
    }
  }
  if (cursors.length !== 1) return null;
  const cursor = cursors[0]!;
  let update = cursor;
  while (update > cursor - 0x400 && (at(update) >>> 16 !== 0x27bd || !(at(update) & 0x8000))) {
    update -= 4;
  }
  for (let pc = update; pc < cursor; pc += 4) {
    if (op(at(pc)) !== 3 || at(pc + 4) !== SOUND_SLOT) continue;
    for (let k = pc - 4; k > pc - 0x30; k -= 4) {
      const lw = at(k);
      if (op(lw) !== 0x23 || rt(lw) !== 4) continue;
      for (let j = k - 4; j > k - 0x20; j -= 4) {
        if (op(at(j)) === 0x0f && rt(at(j)) === rs(lw)) {
          return { fn: jumpTarget(at(pc), pc), object: luiLwAddress(at(j), lw) };
        }
      }
      return null;
    }
  }
  return null;
}

export const hallSmithyObjects = () => decodeObjects(HALL_SMITHY_OBJECTS);

export const hallSmithyReport = (): Report => ({
  title: "Hall smithy",
  notes: [
    "The crate at the front of the Gathering Hall, by the big table, opens the village smithy's own menu: Weaponcraft, Armorcraft and Decorations, with create and improve for weapons and armor and attach and remove for decorations. Its button prompt reads as the Item Box's. The village smithy's talk (greeting, farewell, start sound) is left out, and the cursor makes the Item Box menu's sound. × goes back to the hall. The hall's Item Box, at the back, is as it was.",
  ],
  lines: [],
  summary: "Hall smithy: the smithy's menu at the Gathering Hall's front crate",
});

export const hallSmithy: LoaderFeature = {
  title: "Hall smithy",
  on: (settings) => settings["hall.smithy"],
  prepare: ({ game }) => {
    const found = prepareHallSmithy(game.lobbyTask);
    if (typeof found === "string") return found;
    return { ...found, objects: hallSmithyObjects(), report: hallSmithyReport() };
  },
};
