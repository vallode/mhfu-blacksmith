/**
 * Photo mode (`camera.photoMode`), and its setting in Whetstone's START menu
 * entry: blob code (`blob/photo.c`) on the pad and quest frame hooks and, in
 * town, calls of hook 8, and one EBOOT patch. This finds what the blob calls,
 * per disc, and patches the pause's dimming.
 *
 * What the game does (EU addresses; found statically, from savestates):
 *
 * - The save's byte `+0x6AF1A` is the pause: `isPaused(save)` (EU
 *   0x088567B4) is it not being 0. `pause(save)` (EU 0x088567C8), which the
 *   HUD's update calls, sets it to 1 and stops the sound, unless the game is
 *   online; `unpause(save)` (EU 0x0885683C) sets it to 4 and
 *   starts the sound, and game_task clears the 4 after a frame.
 *   `noPause(save, 0)` (EU 0x0884FA5C) is the HUD's other check before it
 *   pauses (the game mode, save `+0x2E`: 2 in a quest, 3 once it's cleared).
 *   In town that byte is left from the last quest's end (4 cleared, 7
 *   abandoned, 0 only once a save is loaded), which noPause refuses, so
 *   photo mode checks it in quests alone.
 * - game_task's frame (EU 0x09A62640) runs the play update (the hunters,
 *   monsters, the camera's update EU 0x08812BD0) only when not paused;
 *   paused, it runs the HUD's update and the dimming (EU 0x0885658C: the
 *   screen in black at alpha 0xA0), and the quest's frame (its clock) is
 *   skipped. The HUD's update draws its layer 9 (the gauges, and hook 1)
 *   and layer 11 (the map, the item bar) only when not paused.
 * - The camera's update copies its eye and target to the renderer's `+0x20`
 *   and `+0x30` and to `+0xB40` and `+0xB50`, then `look(renderer)` (EU
 *   0x08815384) rebuilds the projection if the field of view (`+0xC`)
 *   changed and the view (`+0xB80`) from the second pair.
 *
 * - The stage's ambient effects have a manager (EU `*0x09A4F060`) whose
 *   update (EU 0x088C33E8), in the play update, runs each effect's (a list at
 *   +0xA2E0, next at +0x14, the update at vtable +0x1C). The rain is one (type
 *   0xD): its update moves it to the camera and scrolls its texture. Paused,
 *   it stays where the camera was; photo mode runs its update and puts the
 *   scroll back.
 * - The attacks' effects (a Plesioth's beam) have a manager in game_task (EU
 *   `*0x09C18FD0`): its update (EU 0x09B62C90) in the play update, its draw
 *   (EU 0x09B62DA0) in the frame's draw, which runs paused too and is passed
 *   whether the game is. An effect's draw queues each of its models whose
 *   `+4` bit 2 is clear and, not paused, sets the bit after; its update
 *   clears it again on the models still to show. Paused, the bits the last
 *   frame's draw set stay, so the effects vanish (in the game's own pause
 *   too). Photo mode runs their update once as it starts, which shows them
 *   again a frame on; the paused draws don't set the bits, so they stay.
 * - Particles (a fire, smoke, sparks) are scene nodes of their own, in layers 5
 *   to 7: each is drawn through an emitter (node `+0x24`), which has what made
 *   it at `+0xC`. A hunter's are theirs, so hiding the hunter also takes the
 *   BBQ Spit's fire and smoke (their stand and meat are in the hunter's draw).
 * - In town, lobby_task's play update (EU 0x09A6C180, which every state of
 *   the village, House, Farm, kitchen and hall runs each frame) doesn't test
 *   the pause byte. It calls the spawn queue, the hunters', townsfolk's,
 *   camera's and effects' updates, the town's frame and the HUD, and between
 *   them what draws the stage (EU 0x088C3324 and the two beside it), the
 *   hunters (EU 0x088DB0A0), the townsfolk (EU 0x09ADB240) and their effects
 *   (EU 0x09C2D418). Hook 8 takes all but the drawing ones (`TOWN_SKIPPED`),
 *   and photo mode skips them.
 *
 * The patch: the dimming's first eight words test the byte for 1 instead of
 * calling `isPaused`, returning through the `jr $ra` just before it, so
 * photo mode's 2 pauses the game without it. The words are rearranged to
 * fit: the test comes before the frame is made, and `$ra` is stored in the
 * branch's delay slot where the frame will put it.
 */
import type { LoadedOverlay } from "../game/load.js";
import { decodeObjects } from "../blob/link.js";
import { PHOTO_OBJECTS } from "../blob/photo-object.js";
import type { LoaderFeature } from "../mods.js";
import { notApplied, type Report } from "../report.js";
import type { HookCall, HookSites } from "./game-hooks.js";
import { findCardBorders } from "./card-borders.js";
import { findRendererGlobal } from "./hitboxes.js";
import { findTextExterns } from "./hud-text.js";
import { ARROWS_SIGNATURE, BOX_SIGNATURE } from "./menu.js";
import { findCaptureExterns, findMonsterExterns } from "./monster-hp.js";
import {
  codeSegment,
  findUnique,
  functionStart,
  hiLo,
  jalsTo,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  maskWord,
  word,
  segmentWords,
  segmentWordsOr0,
  type Segment,
} from "./mips.js";
import { findSkeletonCall, prepareSilhouette } from "./silhouette.js";
import { findArmourNames } from "./wardrobe.js";
import { findTextNames } from "./weapon-tree.js";

/** `isPaused`, `pause` and `unpause`, one after another (EU 0x088567B4), masked. */
export const PAUSE_SIGNATURE = [
  0x3c020000, 0x00821021, 0x9042af1a, 0x03e00008, 0x0002102b, 0x27bdfff0, 0xafbf0000, 0x3c030000,
  0x8c660000, 0x24050000, 0x3c030000, 0x00c31821, 0x8c630000, 0x30630001, 0x0003182b, 0x54650005,
  0x3c020000, 0x3c030000, 0x00831821, 0x1000000b, 0xa060af1a, 0x00821021, 0xa045af1a, 0x3c020000,
  0x0c000000, 0x8c440000, 0x3c020000, 0x8c440000, 0x24050000, 0x0c000000, 0x00003021, 0x8fbf0000,
  0x03e00008, 0x27bd0010, 0x27bdfff0, 0x3c020000, 0xafbf0000, 0x24030000, 0x00821021, 0xa043af1a,
  0x3c020000, 0x8c440000, 0x0c000000, 0x00002821, 0x3c020000, 0x8c440000, 0x24050000, 0x0c000000,
  0x00003021, 0x8fbf0000, 0x03e00008, 0x27bd0010,
];
/** Where `pause` and `unpause` start in it. */
export const PAUSE_AT = 5 * 4;
export const UNPAUSE_AT = 34 * 4;
/**
 * The dimming (EU 0x0885658C), from the `jr $ra; nop` that ends the function
 * before it: its frame, `jal isPaused`, and `bnel` out when it isn't 1.
 */
export const DIM_SIGNATURE = [
  0x03e00008, 0x00000000, 0x27bdffb0, 0xafbf0000, 0x0c000000, 0xafb00000, 0x304400ff, 0x24030000,
  0x54830080, 0x8fbf0000,
];
/** The dimming's distance before `isPaused` (the code between is the same on EU and JP). */
const DIM_BEFORE_PAUSED = 0x228;
/** `noPause(save, mode)` (EU 0x0884FA5C): the save's game mode, `+0x2E`, through a table. */
export const NO_PAUSE_SIGNATURE = [0x9082002e, 0x2442fffd, 0x2c410006, 0x50200014, 0x00001021];
/** `look(renderer)` (EU 0x08815384): the projection if the field of view changed, then the view. */
export const LOOK_SIGNATURE = [
  0x27bdffb0, 0xafbf0000, 0xafb00000, 0xc4810010, 0xc480000c, 0x46000832, 0x00000000, 0x45010003,
  0x00808021, 0x0c000000, 0x00000000, 0xc60c0b34, 0x26040b60, 0x26050020, 0x0c000000, 0x26060030,
];
/**
 * The stage's ambient effects (rain): their manager's update (EU 0x088C33E8),
 * each effect's update through its vtable (+0x1C) and the finished ones freed.
 */
export const AMBIENT_UPDATE_SIGNATURE = [
  0x27bdfff0, 0xafbf0000, 0xafb20000, 0xafb10000, 0x3c030000, 0xafb00000, 0x00831821, 0x8c720000,
  0x1240000f, 0x00808021, 0x8e590000, 0x8f390000, 0x0320f809, 0x02402021, 0x8e430000, 0x30630001,
  0x0003182b, 0x14600004, 0x8e510000, 0x02402821, 0x0c000000, 0x02002021, 0x1620fff3, 0x02209021,
];
/**
 * The manager's set-up (EU 0x088C3138), which stores it in its global first
 * (`lui v0, hi; sw a0, lo(v0)`).
 */
export const AMBIENT_SET_SIGNATURE = [
  0x3c020000, 0xac440000, 0x3c020000, 0x00821021, 0xac400000, 0x3c020000, 0x00821021, 0xac400000,
  0x3c020000, 0x00821021, 0xac400000, 0x3c020000, 0x00821021, 0xac400000, 0x34020000, 0xa482028a,
  0x03e00008, 0x00801021,
];

/**
 * The attacks' effects' update (EU 0x09B62C90, in game_task): each effect's
 * update through its vtable (+0xC), then the finished ones taken out of the
 * list and freed. With `maskImmediates`.
 */
export const EFFECTS_UPDATE_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb20000, 0xafb10000, 0xafb00000, 0x8c830000, 0x10600000, 0x00809021,
  0x8e510000, 0x52200000, 0x8fbf0000, 0x8e390000, 0x8f390000, 0x0320f809, 0x02202021, 0x02208021,
  0x8e310000, 0x0c000000, 0x02002021, 0x30440000, 0x24030000, 0x14830000, 0x00000000, 0x8e040000,
];

/**
 * The global a call passes in a0, `lui r, hi; jal f; lw a0, lo(r)`, or null
 * if the call isn't made so.
 */
function a0Global(at: (vaddr: number) => number, call: number): number | null {
  const [lui, lw] = [at(call - 4), at(call + 4)];
  if (lui >>> 26 !== 0x0f || lw >>> 26 !== 0x23 || ((lw >>> 16) & 31) !== 4) return null;
  if (((lw >>> 21) & 31) !== ((lui >>> 16) & 31)) return null;
  return hiLo(lui, lw);
}

export interface EffectSites {
  /** Their update. */
  update: number;
  /** The global holding their manager. */
  manager: number;
}

/**
 * The attacks' effects' update, and their manager's global from the play
 * update's call of it (`lui v0, hi; jal update; lw a0, lo(v0)`), from the
 * disc's game_task, or why not.
 */
export function findEffectSites(gameTask: LoadedOverlay): EffectSites | string {
  const { reader, loadBase: base } = gameTask.ovl;
  const code = reader.buf;
  const segment = { offset: 0, vaddr: base, size: code.length };
  const [update] = findUnique(code, segment, [EFFECTS_UPDATE_SIGNATURE], maskImmediates);
  if (update == null) return "this game's attack effects code doesn't match";
  const at = segmentWordsOr0(code, segment);
  const globals = new Set<number>();
  for (const call of jalsTo(code, segment, update)) {
    const global = a0Global(at, call);
    if (global != null) globals.add(global);
  }
  if (globals.size !== 1) return "this game's attack effects manager isn't where it's expected";
  return { update, manager: [...globals][0]! };
}

/**
 * The scene's particle node's draw (EU 0x09C56DC0, in game_sub): a node in a
 * scene bucket whose `+0x24` is an emitter, drawn through the emitter's vtable
 * (+0x10). Each emitter keeps what made it at `+0xC`; a hunter's are theirs
 * (the BBQ Spit's fire and smoke). With `maskImmediates`.
 */
export const PARTICLE_DRAW_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0x00802821, 0x8c840024, 0x50800006, 0x8fbf000c, 0x8c990000, 0x8f390010,
  0x0320f809, 0x00000000, 0x8fbf000c, 0x03e00008, 0x27bd0010,
].map(maskImmediates);

/** The particle node's draw, from the disc's game_sub, or why not. */
export function findParticleDraw(gameSub: LoadedOverlay): number | string {
  const { reader, loadBase: base } = gameSub.ovl;
  const code = reader.buf;
  const [draw] = findUnique(
    code,
    { offset: 0, vaddr: base, size: code.length },
    [PARTICLE_DRAW_SIGNATURE],
    maskImmediates,
  );
  return draw ?? "this game's particle draw doesn't match";
}

/**
 * The main loop's frame start (EU 0x08859224, `swap(lists)`): the lists'
 * `+4`, the frame buffer drawn into, turned over, and that buffer's clear
 * list queued, from 0x30-byte lists one after another (EU 0x0899CD34, `lui
 * v0; addiu v0`) whose first two commands set the frame buffer. Masked.
 */
export const FRAME_SWAP_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x8c830004, 0x3c020000, 0x00808021, 0x38660001, 0x00061840,
  0x00661821, 0xac860004, 0x24420000, 0x00031900,
].map(maskImmediates);
const CLEAR_LIST_BYTES = 0x30;
/** VRAM's address for the CPU and the GE's textures; a frame buffer's is an offset into it. */
const VRAM = 0x04000000;

export interface FrameSites {
  /** The global holding the main loop's lists object. */
  lists: number;
  /** The two frame buffers, as texture addresses. */
  buffers: [number, number];
}

/**
 * The global holding the lists object (EU 0x08A62C40): the frame start's
 * callers are passed it, `lui v0; jal; lw a0, lo(v0)`, from the main loop
 * (the function that calls one of them). And the frame buffers from the
 * clear lists. Or why not.
 */
export function findFrameSites(vanillaEboot: Buffer, segment: Segment): FrameSites | string {
  const noMatch = "this EBOOT's frame start doesn't match";
  const [swap] = findUnique(vanillaEboot, segment, [FRAME_SWAP_SIGNATURE], maskImmediates);
  if (swap == null) return noMatch;
  const at = segmentWordsOr0(vanillaEboot, segment);
  const clear = hiLo(at(swap + 16), at(swap + 40));
  const buffers: number[] = [];
  for (let k = 0; k < 2; k++) {
    const [fbp, fbw] = [at(clear + k * CLEAR_LIST_BYTES), at(clear + k * CLEAR_LIST_BYTES + 4)];
    if (fbp >>> 24 !== 0x9c || fbw >>> 24 !== 0x9d || (fbw & 0xffff) !== 512) {
      return "this EBOOT's frame buffers don't match";
    }
    buffers.push((VRAM | (fbp & 0x1fffff)) >>> 0);
  }
  const globals = new Set<number>();
  for (const call of jalsTo(vanillaEboot, segment, swap)) {
    const start = functionStart(vanillaEboot, segment, call);
    if (start == null) continue;
    for (const outer of jalsTo(vanillaEboot, segment, start)) {
      const global = a0Global(at, outer);
      if (global != null) globals.add(global);
    }
  }
  if (globals.size !== 1) return noMatch;
  return { lists: [...globals][0]!, buffers: [buffers[0]!, buffers[1]!] };
}

/** The town's play update (EU 0x09A6C180), whole, with `maskImmediates`. */
export const TOWN_UPDATE_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb10000, 0xafb00000, 0x00808021, 0x3c020000, 0x0c000000, 0x8c440000,
  0x3c020000, 0x0c000000, 0x8c440000, 0x3c020000, 0x0c000000, 0x8c440000, 0x3c020000, 0x0c000000,
  0x8c440000, 0x3c020000, 0x0c000000, 0x8c440000, 0x3c020000, 0x0c000000, 0x8c440000, 0x3c020000,
  0x0c000000, 0x8c440000, 0x3c020000, 0x0c000000, 0x8c440000, 0x3c020000, 0x0c000000, 0x8c440000,
  0x3c020000, 0x0c000000, 0x8c440000, 0x3c020000, 0x0c000000, 0x8c440000, 0x3c020000, 0x0c000000,
  0x8c440000, 0x3c020000, 0x0c000000, 0x8c440000, 0x3c020000, 0x0c000000, 0x8c440000, 0x3c020000,
  0x0c000000, 0x8c440000, 0x3c020000, 0x0c000000, 0x8c440000, 0x3c020000, 0x0c000000, 0x8c440000,
  0x3c020000, 0x8c430000, 0x8c630000, 0x24020000, 0x50620000, 0x3c020000, 0x24020000, 0x10620000,
  0x00000000, 0x10000000, 0x3c020000, 0x0c000000, 0x8c440000, 0x00402821, 0x3c020000, 0x8c440000,
  0x0c000000, 0x24060000, 0x3c020000, 0x8c510000, 0x24030000, 0x3c020000, 0xa2230000, 0x8c440000,
  0x0c000000, 0x24050000, 0x0c000000, 0x02202021, 0x02002021, 0x0c000000, 0x24050000, 0x10000000,
  0x00000000, 0x0c000000, 0x8c440000, 0x02002021, 0x0c000000, 0x24050000, 0x3c020000, 0x0c000000,
  0x8c440000, 0x3c020000, 0x0c000000, 0x8c440000, 0x8fbf0000, 0x8fb10000, 0x8fb00000, 0x03e00008,
  0x27bd0000,
];
/**
 * Where in it the calls photo mode skips are, the town's frame (`tick(town)`)
 * first, then in the order they're made: the spawn queue, three hunter and one
 * townsfolk update, another's, the camera's, three more updates (the effects'
 * among them), and the HUD's.
 */
export const TOWN_SKIPPED = [
  0x78, 0x18, 0x24, 0x30, 0x3c, 0x48, 0x6c, 0x84, 0x90, 0x9c, 0xb4, 0x164, 0x17c, 0x188,
];

export interface TownSites {
  calls: HookCall[];
  /** `rf_photo_town`: what the calls call, in the calls' order. */
  targets: Buffer;
}

/** The town's calls, from the disc's lobby_task, or why not. */
export function findTownSites(lobbyTask: LoadedOverlay): TownSites | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const segment = { offset: 0, vaddr: base, size: code.length };
  const [update] = findUnique(code, segment, [TOWN_UPDATE_SIGNATURE], maskImmediates);
  if (update == null) return "this game's town update doesn't match";
  const targets = Buffer.alloc(TOWN_SKIPPED.length * 4);
  const calls = TOWN_SKIPPED.map((at, k) => {
    const call = update + at;
    const target = jumpTarget(word(code, call - base), call);
    targets.writeUInt32LE(target, k * 4);
    return { call, target, overlay: lobbyTask };
  });
  return { calls, targets };
}

/**
 * The dimming's new first eight words, built from the matched `dim` and
 * `isPaused` instructions: allocate the stack frame first (no below-$sp write),
 * return through the function's own epilogue unless the pause byte is 1, and
 * save `$ra` and `$s0` inside the frame.
 */
export function dimWords(words: {
  frame: number;
  swRa: number;
  swS0: number;
  bnel: number;
  luiPause: number;
  lbuPause: number;
}): number[] {
  return [
    words.frame >>> 0, // addiu sp, sp, -frame
    words.luiPause >>> 0, // lui v0, hi (from isPaused)
    0x00821021, // addu v0, a0, v0
    words.lbuPause >>> 0, // lbu v0, lo(v0): save + pause byte
    0x2442ffff, // addiu v0, v0, -1 (0 iff pause == 1)
    words.swRa >>> 0, // sw ra, raOff(sp)
    (0x14400000 | (words.bnel & 0xffff)) >>> 0, // bne v0, zero, epilogue (lw s0; jr ra; addiu sp)
    words.swS0 >>> 0, // sw s0, s0Off(sp)
  ];
}

/** The game's pause, which the Hunter's Pact's window uses too (`pact.ts`). */
export interface PauseSites {
  /** `isPaused` (vaddr). */
  paused: number;
  /** The dimming's first word (vaddr). */
  dim: number;
  noPause: number;
}

export interface PhotoSites extends PauseSites {
  look: number;
  /** The global holding the ambient effects' manager. */
  ambient: number;
  /** From their update: the list's head in the manager, an effect's next, its update's slot. */
  ambientList: number;
  ambientNext: number;
  ambientSlot: number;
}

/** The game's pause in a vanilla EBOOT, or why not. */
export function findPauseSites(vanillaEboot: Buffer): PauseSites | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [paused, noPause] = findUnique(vanillaEboot, segment, [
    PAUSE_SIGNATURE,
    NO_PAUSE_SIGNATURE,
  ]);
  if (paused == null) return "this EBOOT's pause code doesn't match";
  if (noPause == null) return "this EBOOT's pause check doesn't match";
  const at = segmentWords(vanillaEboot, segment);
  const dim = paused - DIM_BEFORE_PAUSED;
  const matches = DIM_SIGNATURE.every((w, k) => maskWord(at(dim - 8 + k * 4)) === w);
  if (!matches || jumpTarget(at(dim + 8), dim + 8) !== paused) {
    return "this EBOOT's pause dimming doesn't match";
  }
  return { paused, dim, noPause };
}

/**
 * How `pause` stops the sound, read from it (EU 0x08856810): with the sound's
 * object from a global, `mute(sound, muteArg)` then `stop(sound, stopArg, 0)`.
 * Online pause refuses before it gets there, so the pact makes the calls itself.
 */
export interface PauseSound {
  global: number;
  mute: number;
  muteArg: number;
  stop: number;
  stopArg: number;
}

/** `pause`'s sound calls, at fixed places in PAUSE_SIGNATURE (`paused` is its first word). */
export function findPauseSound(vanillaEboot: Buffer, paused: number): PauseSound | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const at = segmentWords(vanillaEboot, segment);
  const w = (k: number) => at(paused + k * 4);
  if (!PAUSE_SIGNATURE.every((x, k) => maskWord(w(k)) === x)) {
    return "this EBOOT's pause code doesn't match";
  }
  return {
    global: luiLwAddress(w(23), w(25)),
    mute: jumpTarget(w(24), paused + 24 * 4),
    muteArg: w(9) & 0xffff,
    stop: jumpTarget(w(29), paused + 29 * 4),
    stopArg: w(28) & 0xffff,
  };
}

/** Photo mode's sites: the game's pause (found already), camera and rain code, or why not. */
export function findPhotoSites(
  vanillaEboot: Buffer,
  pause: PauseSites | string = findPauseSites(vanillaEboot),
): PhotoSites | string {
  if (typeof pause === "string") return pause;
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [look, ambientUpdate, ambientSet] = findUnique(vanillaEboot, segment, [
    LOOK_SIGNATURE,
    AMBIENT_UPDATE_SIGNATURE,
    AMBIENT_SET_SIGNATURE,
  ]);
  if (look == null) return "this EBOOT's camera code doesn't match";
  if (ambientUpdate == null || ambientSet == null) {
    return "this EBOOT's ambient effects (rain) code doesn't match";
  }
  const at = segmentWords(vanillaEboot, segment);
  const ambient = hiLo(at(ambientSet), at(ambientSet + 4));
  // `lui v1, 1; …; lw s2, -0x5D20(v1)`, `lw t9, 0x1C(t9)`, `lw s1, 0x14(s2)`.
  const ambientList = hiLo(at(ambientUpdate + 4 * 4), at(ambientUpdate + 7 * 4));
  const ambientSlot = at(ambientUpdate + 11 * 4) & 0xffff;
  const ambientNext = at(ambientUpdate + 18 * 4) & 0xffff;
  return { ...pause, look, ambient, ambientList, ambientNext, ambientSlot };
}

/** The blob's externs for photo mode, from the vanilla EBOOT, or why not. */
export function findPhotoExterns(
  vanillaEboot: Buffer,
  sites: HookSites,
  photo: PhotoSites,
  on: boolean,
): Record<string, number> | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const renderer = findRendererGlobal(vanillaEboot, segment);
  if (typeof renderer === "string") return renderer;
  const at = segmentWords(vanillaEboot, segment);
  // `lui v0, hi; jal padRead; lw a0, lo(pad)(v0)`: the pad object's global.
  const pad = a0Global(at, sites.pad);
  if (pad == null) return "this EBOOT's pad read doesn't load the pad as expected";
  return {
    rf_camera: renderer,
    rf_pad: pad,
    rf_pause: photo.paused + PAUSE_AT,
    rf_unpause: photo.paused + UNPAUSE_AT,
    rf_no_pause: photo.noPause,
    rf_look: photo.look,
    rf_ambient: photo.ambient,
    rf_ambient_list: photo.ambientList,
    rf_ambient_next: photo.ambientNext,
    rf_ambient_slot: photo.ambientSlot,
    // Off or on, + 1: an extern's address is never 0 (`blob/photo.c`).
    rf_photo_mode: on ? 2 : 1,
  };
}

/**
 * Whether the pause's dimming has to be patched: for photo mode, and for the
 * Hunter's Pact and emergency quests, which stop the game the same way whether
 * photo mode is in or not.
 */
export function dimsPause(disc: {
  /** The code loader went in. */
  loader: boolean;
  /** Photo mode's code was found, so it went in, on or for the START menu to turn on. */
  photo: boolean;
  /** The Hunter's Pact went in. */
  pact: boolean;
  /** Emergency quests went in, whose offer stops it too. */
  emergency: boolean;
}): boolean {
  return disc.loader && (disc.pact || disc.photo || disc.emergency);
}

/** Patches the dimming in `eboot` (a copy to edit) to draw only for the game's own pause. */
export function patchDim(eboot: Buffer, photo: PauseSites): void {
  const segment = codeSegment(eboot)!;
  const at = segmentWords(eboot, segment);
  const offset = segment.offset + (photo.dim - segment.vaddr);
  const words = dimWords({
    frame: at(photo.dim),
    swRa: at(photo.dim + 4),
    swS0: at(photo.dim + 12),
    bnel: at(photo.dim + 24),
    luiPause: at(photo.paused),
    lbuPause: at(photo.paused + 8),
  });
  words.forEach((w, k) => eboot.writeUInt32LE(w, offset + k * 4));
}

export const photoObjects = () => decodeObjects(PHOTO_OBJECTS);

/** What the disc says about photo mode; `linked` when its code is on the disc. */
export function photoReport(linked: boolean, inMenu = true, town = inMenu): Report {
  const where = town ? "In a quest or in town (not online)" : "In a quest";
  const notes = linked
    ? [
        `${where}, hold L and R and press START: the game stops, the HUD goes and the camera is yours. The stick moves it along the ground, △ and × raise and lower it, □ and ○ bring it nearer and further. SELECT shows and hides the panel: its Camera page has the focal length, roll, camera speed, the hunter shown or hidden, a gesture for them to make over and over, a card of what they wear and a reset; Time runs the game slowed or a frame at a time; Effect has filters, exposure, contrast, highlights, a vignette, grain and letterbox bars. With the panel hidden the D-pad turns the camera round what it looks at and L and R zoom. START again ends it.`,
        inMenu
          ? "It can be turned off and on in game, from the START menu's Whetstone entry."
          : "It starts as this disc's setting, unless the save holds a choice from another disc's START menu: this disc has no START menu entry to change it.",
      ]
    : ["Photo mode isn't in this image: it's blob code, and the code loader isn't on this disc."];
  return {
    title: "Photo mode",
    notes,
    lines: [],
    summary: `Photo mode: ${linked ? `L+R+START in a quest${town ? " or town" : ""}` : "not applied"}`,
  };
}

/** The panel's text and list window, or why not. */
export function findPanelExterns(
  vanillaEboot: Buffer,
  sites: HookSites,
): Record<string, number> | string {
  const text = findTextExterns(vanillaEboot, sites);
  if (typeof text === "string") return text;
  const [box, arrows] = findUnique(
    vanillaEboot,
    sites.segment,
    [BOX_SIGNATURE, ARROWS_SIGNATURE],
    maskImmediates,
  );
  if (box == null || arrows == null) return "this EBOOT's list window code doesn't match";
  return {
    rf_printer: text.rf_printer!,
    rf_print: text.rf_print!,
    rf_window: text.rf_window!,
    rf_fill: text.rf_fill!,
    rf_box: box,
    rf_arrows: arrows,
  };
}

/** What the gear card draws with beside the panel's: the pieces' names and icons; or why not. */
export function findCardExterns(
  vanillaEboot: Buffer,
  sites: HookSites,
): Record<string, number> | string {
  const text = findTextExterns(vanillaEboot, sites);
  if (typeof text === "string") return text;
  const armour = findArmourNames(vanillaEboot);
  if (typeof armour === "string") return armour;
  const weapons = findTextNames(vanillaEboot);
  if (typeof weapons === "string") return weapons;
  return {
    ...armour,
    rf_wardrobe_melee_name: weapons.rf_tree_melee_name!,
    rf_wardrobe_ranged_name: weapons.rf_tree_ranged_name!,
    rf_equipment_icon: text.rf_equipment_icon!,
  };
}

/**
 * The animator's step for a hunter (EU 0x088D5C7C): the rates of the motion they're in, the motion
 * asked for loaded if it isn't, and a frame on. Its start, as far as the first motion it tells
 * apart (35, a climb). Masked.
 */
export const ANIMATE_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x9082033c, 0x00808821, 0x10400004, 0x26300080,
  0xae000054, 0x10000063, 0xae000014, 0x92220558, 0x58400008, 0xa2200558, 0x2442ffff, 0xa2220558,
  0x3c023e4c, 0x3442cccd, 0xae020054, 0x10000059, 0xae020014, 0x96230324, 0x24020023,
].map(maskWord);
/**
 * The loop over the hunters that moves the hanging parts of the armor of those drawn with any (EU
 * 0x088DB39C), and where it calls it for one.
 */
export const HANGING_LOOP_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x00808021, 0x00008821, 0x8e04000c, 0x50800012,
  0x26310001, 0x8c850004, 0x30a30001, 0x0003182b, 0x1060000c, 0x00000000, 0x30a30002, 0x0003182b,
  0x10600008, 0x00000000, 0x8c830410, 0x30630200, 0x0003182b, 0x10600003, 0x00000000, 0x0e234b81,
].map(maskWord);
const HANGING_CALL = 23 * 4;

/** What Gesture runs of a hunter's update, or why not. */
export function findGestureExterns(
  vanillaEboot: Buffer,
  segment: Segment,
): Record<string, number> | string {
  const skeleton = findSkeletonCall(vanillaEboot);
  if (typeof skeleton === "string") return skeleton;
  const [animate, hanging] = findUnique(vanillaEboot, segment, [
    ANIMATE_SIGNATURE,
    HANGING_LOOP_SIGNATURE,
  ]);
  if (animate == null || hanging == null) return "this EBOOT's hunter animation doesn't match";
  const call = hanging + HANGING_CALL;
  return {
    rf_photo_animate: animate,
    rf_photo_skeleton: skeleton.target,
    rf_photo_hanging: jumpTarget(segmentWords(vanillaEboot, segment)(call), call),
  };
}

/** What the looks draw with: the scene's draw and its call, its command list, the frame. */
export interface LookSites {
  draw: number;
  list: number;
  calls: HookCall[];
  frame: FrameSites;
}

export function findLookSites(vanillaEboot: Buffer, segment: Segment): LookSites | string {
  const scene = prepareSilhouette(vanillaEboot, "off");
  if (typeof scene === "string") return scene;
  const frame = findFrameSites(vanillaEboot, segment);
  if (typeof frame === "string") return frame;
  return {
    draw: scene.externs.rf_silhouette_draw!,
    list: scene.externs.rf_silhouette_list!,
    calls: scene.calls,
    frame,
  };
}

/** Its dimming is `applyMods`', as the Hunter's Pact needs it too (`dimsPause`). */
export const photoMode: LoaderFeature = {
  title: "Photo mode",
  on: (settings) => settings["camera.photoMode"],
  inGame: true,
  prepare: ({ game, settings, sites, pause, reports }) => {
    if (typeof sites === "string") return sites;
    const found = findPhotoSites(game.eboot!, pause);
    if (typeof found === "string") return found;
    const externs = findPhotoExterns(game.eboot!, sites, found, settings["camera.photoMode"]);
    if (typeof externs === "string") return externs;
    // Without the town's, photo mode is the quests' alone.
    const town = findTownSites(game.lobbyTask);
    if (typeof town === "string" && settings["camera.photoMode"]) {
      reports.push(notApplied("Photo mode in town", town));
    }
    const sitesInTown = typeof town === "string" ? null : town;
    // Without the list window and the HUD's text, photo mode has no panel: SELECT resets the camera.
    const panel = findPanelExterns(game.eboot!, sites);
    if (typeof panel === "string" && settings["camera.photoMode"]) {
      reports.push(notApplied("Photo mode's panel", panel));
    }
    const card = findCardExterns(game.eboot!, sites);
    if (typeof card === "string" && settings["camera.photoMode"]) {
      reports.push(notApplied("Photo mode's gear card", card));
    }
    // Without them, the card keeps the window's border, or has the HUD's alone.
    const borders =
      typeof card === "string" || typeof panel === "string"
        ? null
        : findCardBorders(game, sites.segment, panel.rf_window!);
    if (borders && settings["camera.photoMode"]) {
      if (typeof borders === "string") {
        reports.push(notApplied("Photo mode's card borders", borders));
      } else if (borders.missing) {
        reports.push(notApplied("Photo mode's Guild Card borders", borders.missing));
      }
    }
    const gesture = findGestureExterns(game.eboot!, sites.segment);
    if (typeof gesture === "string" && settings["camera.photoMode"]) {
      reports.push(notApplied("Photo mode's gestures", gesture));
    }
    const looks = findLookSites(game.eboot!, sites.segment);
    if (typeof looks === "string" && settings["camera.photoMode"]) {
      reports.push(notApplied("Photo mode's effects", looks));
    }
    const lookSites = typeof looks === "string" ? null : looks;
    // Without them, the attacks' effects vanish while photo mode is on, as in the game's pause.
    const effects = findEffectSites(game.gameTask);
    if (typeof effects === "string" && settings["camera.photoMode"]) {
      reports.push(notApplied("Photo mode's attack effects", effects));
    }
    // Without it, a hidden hunter's own effects (the BBQ Spit's fire) stay drawn.
    const particles = findParticleDraw(game.gameSub);
    if (typeof particles === "string" && settings["camera.photoMode"]) {
      reports.push(notApplied("Photo mode hiding the hunter's effects", particles));
    }
    // Without them, Anchor has the hunter alone.
    const { ovl } = game.gameTask;
    const monsters = findMonsterExterns(ovl.reader.buf, ovl);
    if (typeof monsters === "string" && settings["camera.photoMode"]) {
      reports.push(notApplied("Photo mode's anchor on monsters", monsters));
    }
    const buffers = Buffer.alloc(8);
    lookSites?.frame.buffers.forEach((b, k) => buffers.writeUInt32LE(b, k * 4));
    return {
      objects: photoObjects(),
      externs: {
        ...externs,
        ...(typeof panel === "string" ? {} : panel),
        ...(typeof card === "string" ? {} : card),
        ...(borders && typeof borders === "object" ? borders.externs : {}),
        ...(typeof gesture === "string" ? {} : gesture),
        ...(typeof monsters === "string"
          ? {}
          : {
              ...monsters,
              ...findCaptureExterns(game.eboot!, sites.segment, ovl.reader.buf, ovl),
            }),
        rf_photo_scene_draw: lookSites?.draw ?? 1,
        rf_photo_ge_list: lookSites?.list ?? 1,
        rf_photo_lists: lookSites?.frame.lists ?? 1,
        ...(typeof effects === "string"
          ? {}
          : { rf_photo_effects: effects.manager, rf_photo_effects_update: effects.update }),
        ...(typeof particles === "string" ? {} : { rf_photo_particle_draw: particles }),
      },
      data: {
        rf_photo_town: sitesInTown?.targets ?? Buffer.alloc(TOWN_SKIPPED.length * 4),
        rf_photo_buffers: buffers,
        ...(borders && typeof borders === "object" ? borders.data : {}),
      },
      calls: [...(sitesInTown?.calls ?? []), ...(lookSites?.calls ?? [])],
      // Hook 8's calls go in with the START menu entry.
      finish: (linked, inMenu) => photoReport(linked, inMenu, inMenu && sitesInTown !== null),
    };
  },
};
