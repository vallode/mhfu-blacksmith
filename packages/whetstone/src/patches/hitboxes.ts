/**
 * Attack hitboxes (`hud.attackHitboxes`): every monster attack that can hit
 * right now leaves a red footprint on the ground under it, fading behind it
 * as a trail, drawn by blob code (`blob/hitboxes.c`) from the code loader's
 * quest frame hook (`game-hooks.ts`) and the scene's draw. This finds the
 * game's addresses the blob reads and calls, per disc.
 *
 * What the game does (EU addresses; found statically and checked on
 * savestates of a Yian Kut-Ku fight):
 *
 * - A monster's attacks are attack objects (`docs/monster-ai.md`), kept in a
 *   list behind a `game_task` global (EU 0x09C18FD0): the first at `+0x502C`,
 *   the next at `+4`. Each frame `game_sub` tests every object whose `+0x14`
 *   is 2 against the hunters (EU 0x09C41E58 → 0x09C425E0 → 0x09C42650). An
 *   object's owner is `+0x15`, a monster manager slot when `+0xF` isn't 0
 *   (else a hunter, and none when `+0xE` is 0xFF); its area is `+0x18`, as
 *   an entity's `+0x29A`; its shapes are at `+0x34`.
 * - Shapes are the hurtboxes' 0x28-byte records (`mhfu-extract`'s
 *   `monsters/collision.ts`). `game_sub` places one in the world (EU
 *   0x09C37798) with the owner's joint matrix, `*(m + 0x190) + joint × 0x250
 *   + 0xD0` (4×4, row vectors), the radius times the model's scale
 *   `+0x220`. Joint 0x7E is a capsule between the object's own `+0x40` and
 *   `+0x50` (projectiles), 0x7F offsets from `+0x40`; 0x7D is placed by its
 *   owner's code and isn't drawn.
 * - The renderer behind an EBOOT global (EU 0x089CBBE4) keeps the camera's
 *   view matrix at `+0xB80` (the camera's look-at writes it, EU 0x08814340)
 *   and the 3D projection at `+0xC00` (which the draw loop, EU 0x0884BB58,
 *   sends to the GE). The GE's own view matrix is the identity: the game
 *   folds the view into every model's world matrix.
 * - The footprints lie on the stage's floor collision, as the area exit
 *   glow's do (`area-exits.ts`, `blob/floor.h`), and are drawn in the 3D
 *   scene by an object of the blob's after all the ground, on the scene's
 *   draw (hook 8's call, `silhouette.ts`). Before them the overlay filled
 *   each shape's outline on screen with the HUD's translucent fill (EU
 *   0x0882D8DC) in 2-pixel strips: overlapping shapes stacked up nearly
 *   opaque, and the strips' steps were blocky at an emulator's higher
 *   resolutions.
 *
 * Every address is found by code signature, which match the EU and JP
 * (FUC) discs. The blob only reads game state.
 */
import { OVL_HEADER_SIZE, type OvlFile } from "mhfu-extract/src/container/ovl.js";
import { decodeObjects } from "../blob/link.js";
import { HITBOXES_OBJECTS } from "../blob/hitboxes-object.js";
import { QUEST_ROOM_OBJECTS } from "../blob/quest-room-object.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { findMonsterExterns } from "./monster-hp.js";
import { COLLISION_SIGNATURE } from "./area-exits.js";
import { prepareSilhouette } from "./silhouette.js";
import {
  findUnique,
  hiLo,
  maskImmediates,
  maskWord,
  type Segment,
  word,
  segmentWords,
} from "./mips.js";

/** The attack list's offset in the pool. */
const ATTACK_LIST = 0x502c;

/**
 * The draw loop sending the projection: `lui; lw a0,dl; lui; lui; lw t9,
 * renderer; …; lui v0,0x3E00 (the GE's projection command); …; lw a0,
 * 0xC00(t9)`, masked.
 */
export const PROJECTION_SIGNATURE = [
  0x3c020000, 0x8c440000, 0x3c030000, 0x3c020000, 0x8c590000, 0x24820004, 0xac620000, 0x3c020000,
  0xac820000, 0x3c020000, 0x8c450000, 0x3c020000, 0x24a30004, 0xac430000, 0x8f240000, 0x3c030000,
];
const PROJECTION_WORDS: readonly [number, number][] = [
  [0x1c, 0x3c023e00], // lui v0, 0x3E00: the projection command
  [0x38, 0x8f240c00], // lw a0, 0xC00(t9): its first float
];
/**
 * `game_sub` placing a shape on its owner's joint (EU 0x09C37798), masked:
 * joint × 0x250 by shifts, `+0xD0`, the scale at `+0x220`. The blob places
 * shapes the same way.
 */
export const PLACE_SIGNATURE = [
  0x27bdffc0, 0x84a70000, 0x24030000, 0x10e30068, 0x00000000, 0x000718c0, 0x00671821, 0x00031880,
  0x00671821, 0x00034100, 0x8c830000, 0x84a70002, 0x240c0000, 0x00681821, 0x10ec0024, 0x246300d0,
  0x50e00003, 0xc4800220, 0x10000058, 0x24030000,
];
const PLACE_WORDS: readonly [number, number][] = [
  [0x08, 0x2403007f], // li v1, 0x7F: the joint placed by the object
  [0x28, 0x8c830190], // lw v1, 0x190(a0): the joints
];

/** Every offset in an overlay where the masked signature starts. */
function findInOverlay(buf: Buffer, signature: readonly number[]): number[] {
  const found: number[] = [];
  for (let at = OVL_HEADER_SIZE; at + signature.length * 4 <= buf.length; at += 4) {
    let k = 0;
    while (k < signature.length && maskWord(word(buf, at + k * 4)) === signature[k]) k++;
    if (k === signature.length) found.push(at);
  }
  return found;
}

/** The globals `lui r, hi; lw r2, lo(r)` load when a `lw x, field(r2)` follows within four words. */
export function globalsReadAt(buf: Buffer, field: number): Set<number> {
  const found = new Set<number>();
  for (let at = OVL_HEADER_SIZE; at + 24 <= buf.length; at += 4) {
    const lui = word(buf, at);
    if (lui >>> 26 !== 0x0f) continue;
    const r = (lui >>> 16) & 31;
    const lw = word(buf, at + 4);
    if (lw >>> 26 !== 0x23 || ((lw >>> 21) & 31) !== r) continue;
    const r2 = (lw >>> 16) & 31;
    for (let k = 2; k < 6; k++) {
      const w = word(buf, at + k * 4);
      if (w >>> 26 === 0x23 && ((w >>> 21) & 31) === r2 && (w & 0xffff) === field) {
        found.add(hiLo(lui, lw));
        break;
      }
    }
  }
  return found;
}

/** The global holding the renderer (EU 0x089CBBE4), from the draw loop sending its projection; or why not. */
export function findRendererGlobal(vanillaEboot: Buffer, segment: Segment): number | string {
  const [projection] = findUnique(vanillaEboot, segment, [PROJECTION_SIGNATURE]);
  const at32 = segmentWords(vanillaEboot, segment);
  if (projection == null || PROJECTION_WORDS.some(([k, w]) => at32(projection + k) !== w)) {
    return "this EBOOT's projection code doesn't match";
  }
  return hiLo(at32(projection + 0x0c), at32(projection + 0x10));
}

/** The blob's externs and its hook 8 call for attack hitboxes, or why they can't be found. */
export function findHitboxExterns(
  vanillaEboot: Buffer,
  segment: Segment,
  gameTask: Buffer,
  ovl: OvlFile,
  gameSub: Buffer,
  on: boolean,
): { externs: Record<string, number>; calls: LoaderCall[] } | string {
  const [projection, collision] = findUnique(vanillaEboot, segment, [
    PROJECTION_SIGNATURE,
    COLLISION_SIGNATURE.map(maskWord),
  ]);
  const at32 = segmentWords(vanillaEboot, segment);
  if (projection == null || PROJECTION_WORDS.some(([k, w]) => at32(projection + k) !== w)) {
    return "this EBOOT's projection code doesn't match";
  }
  if (collision == null || maskImmediates(at32(collision + 8)) !== 0x8c440000) {
    return "this EBOOT's ground query doesn't match";
  }
  const scene = prepareSilhouette(vanillaEboot, "off");
  if (typeof scene === "string") return scene;

  const places = findInOverlay(gameSub, PLACE_SIGNATURE);
  if (places.length !== 1 || PLACE_WORDS.some(([k, w]) => word(gameSub, places[0]! + k) !== w)) {
    return "game_sub's attack shape code doesn't match";
  }
  const pools = globalsReadAt(gameTask, ATTACK_LIST);
  if (pools.size !== 1) return "game_task's attack list code doesn't match";

  const monsters = findMonsterExterns(gameTask, ovl);
  if (typeof monsters === "string") return monsters;
  return {
    externs: {
      rf_game_task: monsters.rf_game_task!,
      rf_monsters: monsters.rf_monsters!,
      rf_attacks: [...pools][0]!,
      rf_camera: hiLo(at32(projection + 0x0c), at32(projection + 0x10)),
      rf_hitboxes_list: scene.externs.rf_silhouette_list!,
      rf_hitboxes_draw: scene.externs.rf_silhouette_draw!,
      rf_hitboxes_collision: hiLo(at32(collision), at32(collision + 8)),
      // Off or on, + 1: an extern's address is never 0 (`blob/hitboxes.c`).
      rf_hitboxes_mode: on ? 2 : 1,
    },
    calls: scene.calls,
  };
}

export const hitboxObjects = () => [
  ...decodeObjects(HITBOXES_OBJECTS),
  ...decodeObjects(QUEST_ROOM_OBJECTS),
];

export const attackHitboxes: LoaderFeature = {
  title: "Attack hitboxes",
  on: (settings) => settings["hud.attackHitboxes"],
  inGame: true,
  prepare: ({ game, settings, sites }) => {
    if (typeof sites === "string") return sites;
    const { ovl } = game.gameTask;
    const found = findHitboxExterns(
      game.eboot!,
      sites.segment,
      ovl.reader.buf,
      ovl,
      game.gameSub.ovl.reader.buf,
      settings["hud.attackHitboxes"],
    );
    return typeof found === "string" ? found : { objects: hitboxObjects(), ...found };
  },
};
