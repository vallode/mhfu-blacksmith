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
 *   and returns that armor row's male or female model. A head with no model
 *   (no helmet) gives the hunter's hairstyle instead (the character's
 *   `+20`; `saved_model`'s `+23`).
 * - Whether a piece has a model of its own (1 or 0) is asked apart, of the
 *   equipped piece (EU 0x08851C3C) or the saved one (EU 0x08851CC8), both
 *   through `has_model(players, part, sex, id)` (EU 0x08851D3C, called only
 *   from those two).
 * - The part loader (EU 0x088DBBBC), a state machine a part a step, calls it
 *   once (EU 0x088DBC64) and turns the ID into a DATA.BIN file
 *   (EU 0x08866E10): a piece with a model from the armor's files (EU
 *   0x089B650C), a head without one from the hairstyles' (EU 0x089B6524), in
 *   the hair's colour (EU 0x088D6388). The hunter object keeps the IDs
 *   (`+0x536` on; the head's at `+0x53A`) from model()'s other callers (four
 *   in the EBOOT, one in arcade_task), and looks up its per-helmet tables by
 *   the head's for a head with a model (EU 0x088CE7A0, 0x088D2CF4), its
 *   per-hairstyle ones (which strands move, which meshes show) for one
 *   without.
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
 * Hook 8 takes model()'s six calls, the town builder's five and has_model()'s
 * two (the equipped piece's getter's first), so the blob can answer for the
 * local hunter's head as the game does with nothing on it: the hairstyle, and
 * no model. Other hunters' heads (the Gathering Hall, online quests) are left
 * to the game: `players` is the save, its `+0x28` the local hunter's index;
 * model() is asked for hunter n, and the equipped getter (EU 0x08851C3C) has
 * hunter n's record (`players + 0x30 + n × 0x8C`) in `$s0` when it calls
 * has_model(). With a look worn (`wardrobe.ts`) that `players` is a stand-in
 * that only reaches a copy of the record, so the index comes from the
 * global the loader's call reads. The saved getter's is always the save's own hunter.
 *
 * Answering the ID alone isn't enough: the game would still load it from
 * the armor's files, which shows another helmet. Nor is hooking only the call
 * that loads the file: the hunter would keep the helmet's ID and move the
 * hair by another hairstyle's strands. The loader builds Load Game's hunters
 * too, before a save is loaded: each one's head goes by the setting in their own
 * slot (`save-preview.ts`). After a change in the
 * START menu's window in town, the blob asks for a rebuild; in a quest, the
 * next build is back in town.
 */
import { decodeObjects } from "../blob/link.js";
import { HELMET_OBJECTS } from "../blob/helmet-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { RELOAD_LIMITS, RELOAD_WORDS } from "./face-gender.js";
import type { HookCall } from "./game-hooks.js";
import { savePreviewPart, savePreviewObjects } from "./save-preview.js";
import {
  codeSegment,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  op,
  rs,
  rt,
  segmentWordsOr0,
  codeWordsOr0,
  JR_RA,
} from "./mips.js";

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

/** has_model()'s callers: for the equipped piece, and for the saved one. */
const HAS_MODEL_CALLS = 2;
/**
 * The equipped piece's getter keeps hunter n's record in `$s0` as it asks
 * has_model(): `addiu $s0, $vN, 0x30` (the players table's first record),
 * any source register. The blob tells the local hunter's question by it.
 */
const ADDIU_S0_RECORD = 0x24100030;
/**
 * The part loader's has_model() question, `jal` this many words after its
 * model() call.
 */
const HAS_MODEL_AFTER = 15;
/** The town builder's saved_model() calls: four by part, one for the head (EU, US, JP and FUC). */
const TOWN_CALLS = 5;
/** saved_model()'s start: `sltiu $at, $a1, 6; addiu $v1, $a0, 0x4a0; beqz $at, out; li $v0, -1`. */
const SAVED_MODEL_WORDS = [0x2ca10006, 0x248304a0, null, 0x2402ffff] as const;
/** `beq $at, $zero, …`, any offset. */
const BEQZ_AT = 0x1020;
/**
 * model()'s calls that can ask for the head, by their delay slot: `move $a2,
 * $sN`, the part in a register, or `li $a2, 2`. The EBOOT has five (the part
 * loader's among them), arcade_task one.
 */
const MODEL_PART = (w: number) =>
  ((w & 0xfc1fffff) >>> 0 === 0x00003021 && rs(w) >= 16 && rs(w) <= 23) || w === 0x24060002;
const EBOOT_CALLS = 5;
const ARCADE_CALLS = 1;
/**
 * A town builder call's delay slot: `move $a1, $sN` (`addu $a1, $sN, $zero`),
 * the part in a register, or `li $a1, 2`, the head.
 */
const TOWN_PART = (w: number) =>
  ((w & 0xfc1fffff) >>> 0 === 0x00002821 && rs(w) >= 16 && rs(w) <= 23) || w === 0x24050002;

export interface Helmet {
  externs: Record<string, number>;
  /**
   * Hook 8's calls: the model() calls (the part loader's first), the town
   * builder's saved_model() calls, then has_model()'s.
   */
  calls: LoaderCall[];
}

/** The model() calls, town's reload() and its queue, or why they can't be found. */
/**
 * reload(queue) in `lobby_task`, which rebuilds the hunter from the save, and
 * the global holding the queue its callers pass (the lobby's spawn queue): `lui;
 * jal reload; lw $a0, queue`. Or why not.
 */
export function findTownReload(
  lobbyTask: LoadedOverlay,
): { reload: number; queue: number } | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const at = codeWordsOr0(code, base);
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
  return { reload, queue: [...queues][0]! };
}

export function prepareHelmet(
  vanillaEboot: Buffer,
  lobbyTask: LoadedOverlay,
  arcadeTask: LoadedOverlay | null,
  hidden: boolean,
): Helmet | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const ebootAt = segmentWordsOr0(vanillaEboot, segment);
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

  // model()'s other callers, which keep the head's ID in the hunter.
  const others: HookCall[] = [];
  for (let pc = segment.vaddr; pc + 8 <= segment.vaddr + segment.size; pc += 4) {
    const w = ebootAt(pc);
    if (pc !== call && op(w) === 3 && jumpTarget(w, pc) === model && MODEL_PART(ebootAt(pc + 4)))
      others.push({ call: pc, target: model });
  }
  if (others.length !== EBOOT_CALLS - 1) return "this EBOOT's hunter model callers don't match";
  const arcadeCalls: LoaderCall[] = [];
  if (arcadeTask) {
    const { reader, loadBase } = arcadeTask.ovl;
    for (let at = 0; at + 8 <= reader.buf.length; at += 4) {
      const w = reader.buf.readUInt32LE(at);
      const pc = loadBase + at;
      if (op(w) !== 3 || jumpTarget(w, pc) !== model) continue;
      if (MODEL_PART(reader.buf.readUInt32LE(at + 4)))
        arcadeCalls.push({ call: pc, target: model, overlay: arcadeTask });
    }
  }
  if (arcadeCalls.length !== ARCADE_CALLS) return "this game's arena hunter doesn't match";
  const modelCalls: LoaderCall[] = [
    { call, target: model, site: "rf_helmet_site" },
    ...others,
    ...arcadeCalls,
  ];

  // has_model(): the last call the part loader's question of the equipped piece makes.
  const asks = call + HAS_MODEL_AFTER * 4;
  if (op(ebootAt(asks)) !== 3) return "this EBOOT's hunter part loader doesn't match";
  const equipped = jumpTarget(ebootAt(asks), asks);
  let hasModel = 0;
  let equippedCall = 0;
  let record = false;
  for (let pc = equipped; pc < equipped + 0x100 && ebootAt(pc) !== JR_RA; pc += 4) {
    const w = ebootAt(pc);
    if (op(w) === 3) [hasModel, equippedCall] = [jumpTarget(w, pc), pc];
    else if ((w & 0xfc1fffff) >>> 0 === ADDIU_S0_RECORD) record = true;
  }
  const hasModelCalls: HookCall[] = [{ call: equippedCall, target: hasModel }];
  for (let pc = segment.vaddr; pc + 4 <= segment.vaddr + segment.size; pc += 4) {
    const w = ebootAt(pc);
    if (pc !== equippedCall && op(w) === 3 && jumpTarget(w, pc) === hasModel)
      hasModelCalls.push({ call: pc, target: hasModel });
  }
  if (!record || hasModelCalls.length !== HAS_MODEL_CALLS)
    return "this EBOOT's hunter model check doesn't match";

  const town = findTownReload(lobbyTask);
  if (typeof town === "string") return town;
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const at = codeWordsOr0(code, base);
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
      rf_helmet_players: luiLwAddress(ebootAt(calls[0]!), ebootAt(calls[0]! + 4)),
      rf_helmet_reload: town.reload,
      rf_helmet_queue: town.queue,
      // Shown or hidden, + 1: an extern's address is never 0 (`blob/helmet.c`).
      rf_helmet_mode: hidden ? 2 : 1,
      rf_helmet_models: modelCalls.length,
      rf_helmet_calls: modelCalls.length + townCalls.length,
    },
    calls: [...modelCalls, ...townCalls, ...hasModelCalls],
  };
}

export const helmetObjects = () => [...decodeObjects(HELMET_OBJECTS), ...savePreviewObjects()];

export const hideHelmet: LoaderFeature = {
  title: "Hide helmet",
  on: (settings) => settings["hunter.hideHelmet"],
  inGame: true,
  prepare: ({ game, settings }) => {
    const hidden = settings["hunter.hideHelmet"];
    const found = prepareHelmet(game.eboot!, game.lobbyTask, game.arcadeTask ?? null, hidden);
    if (typeof found === "string") return found;
    const preview = savePreviewPart(game.eboot!);
    return {
      externs: { ...found.externs, ...preview.externs },
      // helmet.c knows its own by their site, from the first.
      calls: [...found.calls, ...preview.calls],
      objects: helmetObjects(),
      report: {
        title: "Hide helmet",
        notes: [
          `The hunter's helmet starts ${hidden ? "hidden" : "shown"}; START → Whetstone → Hide helmet switches it. A hidden helmet is still worn: only the hair shows in its place.`,
          ...preview.notes,
        ],
        lines: [],
        summary: `Hide helmet: helmet ${hidden ? "hidden" : "shown"} (switch it in game)`,
      },
    };
  },
};
