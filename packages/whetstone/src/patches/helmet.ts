/**
 * Hide helmet (`hunter.hideHelmet`, and a setting in Whetstone's START menu
 * entry): the hunter is drawn with their hair instead of their head armor,
 * which stays equipped. The blob code is `blob/helmet.c`, on a call of hook
 * 8; this finds that call and the game's addresses per disc.
 *
 * What the game does (EBOOT and `lobby_task.ovl`, EU addresses; US the same,
 * JP and FUC the same code elsewhere):
 *
 * - `model(players, n, part)` (EU 0x0885187C, players `*0x089CC438`) gives
 *   hunter n's model ID for each of six parts: 0 the legs, 1 the face, 2 the
 *   head, 3 the chest, 4 the arms, 5 the waist, the order of the hunter's
 *   resource slots (docs/hunter.md, "Hide helmet", has each part's armor
 *   table and how it was matched). For armor it reads the equipped piece and the sex,
 *   and returns that armor row's male or female model; a head with no helmet
 *   has model 0.
 * - The part loader (EU 0x088DBBBC), a state machine a part a step, calls it
 *   once (EU 0x088DBC64) and turns the ID into a DATA.BIN file
 *   (EU 0x08866E10). For the head, 0 becomes the hunter's hairstyle in its
 *   colour (EU 0x088D6388), from the same files as the helmets: what the game
 *   shows with nothing on the head. model()'s other callers only keep the IDs
 *   in the hunter object (`+0x536` on; the head's at `+0x53A`).
 * - In town, `lobby_task` builds the hunter itself (EU 0x09A7D900 on), from
 *   the save: `saved_model(save, part)` (EU 0x08851A68) gives the same IDs
 *   from the save's character (`+0x4A0`). Its builder calls it four times
 *   with the part in a register (`move $a1, $s5`), once a build step, and
 *   once more for the head alone (`li $a1, 2`), whose ID it keeps at
 *   `+0x53A`.
 * - In town, `reload(queue)` (`lobby_task`, EU 0x09A7D290 on `*0x09B23690`)
 *   rebuilds the hunter's model from the save, as Change Clothing does after
 *   a pick (`face-gender.ts`). It takes the first free of the queue's 8
 *   requests (0x84 bytes, each 0 while free).
 *
 * Hook 8 takes the loader's call and the town builder's four, so the blob
 * can answer 0 for the head. The loader builds Load Game's hunters too, before
 * a save is loaded: then the game's model() answers. After a change in the
 * START menu's window in town, the blob asks for a rebuild; in a quest, the
 * next build is back in town.
 */
import { decodeObjects } from "../blob/link.js";
import { HELMET_OBJECTS } from "../blob/helmet-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { RELOAD_LIMITS, RELOAD_WORDS } from "./face-gender.js";
import type { HookCall } from "./game-hooks.js";
import { codeSegment, jumpTarget, luiLwAddress, maskImmediates } from "./mips.js";

/**
 * The part loader's call: `lui $v0; lw $a0, players($v0); move $a1, $s4; jal
 * model; move $a2, $s3; andi $s6, $v0, 0xffff`, then the next getter's
 * `lui $v0; lw $a0; jal; move $a1, $s4` (immediates masked).
 */
const LOADER_CALL = [
  0x3c020000, 0x8c440000, 0x02802821, 0x0c000000, 0x02603021, 0x30560000, 0x3c020000, 0x8c440000,
  0x0c000000, 0x02802821,
] as const;
const CALL_AT = 3;
/**
 * model()'s start: `sll $v1, $a1, 3; subu $a1, $v1, $a1; sll $v1, $a1, 2;
 * addu $v1, $a1, $v1; sll $v1, $v1, 2; addu $v1, $a0, $v1; sltiu $at, $a2, 6`
 * (hunter n's record, n × 0x6C, and its six parts).
 */
const MODEL_WORDS = [
  0x000518c0, 0x00652823, 0x00051880, 0x00a31821, 0x00031880, 0x00831821, 0x2cc10006,
] as const;

/** The town builder's saved_model() calls: four by part, one for the head (EU, US, JP and FUC). */
const TOWN_CALLS = 5;
/** saved_model()'s start: `sltiu $at, $a1, 6; addiu $v1, $a0, 0x4a0; beqz $at, out; li $v0, -1`. */
const SAVED_MODEL_WORDS = [0x2ca10006, 0x248304a0, null, 0x2402ffff] as const;
/** `beq $at, $zero, …`, any offset. */
const BEQZ_AT = 0x1020;
/**
 * A town builder call's delay slot: `move $a1, $sN` (`addu $a1, $sN, $zero`),
 * the part in a register, or `li $a1, 2`, the head.
 */
const TOWN_PART = (w: number) =>
  ((w & 0xfc1fffff) >>> 0 === 0x00002821 && rs(w) >= 16 && rs(w) <= 23) || w === 0x24050002;

const op = (w: number) => w >>> 26;
const rt = (w: number) => (w >>> 16) & 31;
const rs = (w: number) => (w >>> 21) & 31;

export interface Helmet {
  externs: Record<string, number>;
  /** Hook 8's calls: the part loader's model() call, then the town builder's saved_model() calls. */
  calls: LoaderCall[];
}

/** The part loader's call, town's reload() and its queue, or why they can't be found. */
export function prepareHelmet(
  vanillaEboot: Buffer,
  lobbyTask: LoadedOverlay,
  hidden: boolean,
): Helmet | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const ebootAt = (vaddr: number) =>
    vaddr >= segment.vaddr && vaddr + 4 <= segment.vaddr + segment.size
      ? vanillaEboot.readUInt32LE(segment.offset + (vaddr - segment.vaddr))
      : 0;
  const calls: number[] = [];
  for (let pc = segment.vaddr; pc + LOADER_CALL.length * 4 <= segment.vaddr + segment.size; pc += 4)
    if (LOADER_CALL.every((w, k) => maskImmediates(ebootAt(pc + k * 4)) === w)) calls.push(pc);
  if (calls.length !== 1) return "this EBOOT's hunter part loader doesn't match";
  const call = calls[0]! + CALL_AT * 4;
  const model = jumpTarget(ebootAt(call), call);
  if (MODEL_WORDS.some((w, k) => ebootAt(model + k * 4) !== w))
    return "this EBOOT's hunter model lookup doesn't match";
  const savedModels: number[] = [];
  for (let pc = segment.vaddr; pc + 16 <= segment.vaddr + segment.size; pc += 4)
    if (
      SAVED_MODEL_WORDS.every((w, k) =>
        w === null ? ebootAt(pc + k * 4) >>> 16 === BEQZ_AT : ebootAt(pc + k * 4) === w,
      )
    )
      savedModels.push(pc);
  if (savedModels.length !== 1) return "this EBOOT's saved hunter model lookup doesn't match";
  const savedModel = savedModels[0]!;

  // reload(queue) in lobby_task, and the queue its callers pass: `lui; jal reload; lw $a0, queue`.
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const at = (vaddr: number) =>
    vaddr >= base && vaddr + 4 <= base + code.length ? code.readUInt32LE(vaddr - base) : 0;
  const reloads: number[] = [];
  for (let pc = base; pc + RELOAD_WORDS.length * 4 <= base + code.length; pc += 4) {
    if (!RELOAD_WORDS.every((w, k) => at(pc + k * 4) === w)) continue;
    const near = (w: number) => {
      for (let k = pc; k < pc + 0x40; k += 4) if (at(k) === w) return true;
      return false;
    };
    if (RELOAD_LIMITS.every(near)) reloads.push(pc);
  }
  if (reloads.length !== 1) return "this game's hunter rebuild in town doesn't match";
  const reload = reloads[0]!;
  const queues = new Set<number>();
  for (let pc = base + 4; pc + 8 <= base + code.length; pc += 4) {
    const w = at(pc);
    if (op(w) !== 3 || jumpTarget(w, pc) !== reload) continue;
    const lw = at(pc + 4);
    const lui = at(pc - 4);
    if (op(lw) === 0x23 && rt(lw) === 4 && op(lui) === 0x0f && rt(lui) === rs(lw))
      queues.add(luiLwAddress(lui, lw));
  }
  if (queues.size !== 1) return "this game's hunter rebuild in town doesn't match";
  // The town builder's saved_model() calls.
  const townCalls: HookCall[] = [];
  for (let pc = base; pc + 8 <= base + code.length; pc += 4) {
    const w = at(pc);
    if (op(w) === 3 && jumpTarget(w, pc) === savedModel && TOWN_PART(at(pc + 4)))
      townCalls.push({ call: pc, target: savedModel, overlay: lobbyTask });
  }
  if (townCalls.length !== TOWN_CALLS) return "this game's hunter builder in town doesn't match";

  return {
    externs: {
      rf_helmet_reload: reload,
      rf_helmet_queue: [...queues][0]!,
      // Shown or hidden, + 1: an extern's address is never 0 (`blob/helmet.c`).
      rf_helmet_mode: hidden ? 2 : 1,
      rf_helmet_calls: 1 + townCalls.length,
    },
    calls: [{ call, target: model, site: "rf_helmet_site" }, ...townCalls],
  };
}

export const helmetObjects = () => decodeObjects(HELMET_OBJECTS);

export const hideHelmet: LoaderFeature = {
  title: "Hide helmet",
  on: (settings) => settings["hunter.hideHelmet"],
  inGame: true,
  prepare: ({ game, settings }) => {
    const hidden = settings["hunter.hideHelmet"];
    const found = prepareHelmet(game.eboot!, game.lobbyTask, hidden);
    if (typeof found === "string") return found;
    return {
      ...found,
      objects: helmetObjects(),
      report: {
        title: "Hide helmet",
        notes: [
          `The hunter's helmet starts ${hidden ? "hidden" : "shown"}; START → Whetstone → Helmet switches it. A hidden helmet is still worn: only the hair shows in its place.`,
        ],
        lines: [],
        summary: `Hide helmet: helmet ${hidden ? "hidden" : "shown"} (switch it in game)`,
      },
    };
  },
};
