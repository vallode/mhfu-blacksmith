/**
 * Area exit glow (`hud.areaExits`, and a setting in Whetstone's START menu
 * entry): in a quest, the ground glows faintly, in its own colours, along every
 * zone of the current area that takes the hunter to another one. The blob code is
 * `blob/area-exits.c`; this finds the game's addresses it reads, per disc.
 *
 * What the game does (EU addresses; the zones read from savestates and every
 * `stage*.ovl`):
 *
 * - Each stage overlay's object answers two virtual calls (`+0x2C`, `+0x30`
 *   of its vtable) with the area's exit zones and how many. The EBOOT's
 *   getters (EU 0x088C7280, 0x088C7298) take the object behind a global.
 * - A zone is 0x34 bytes: `+0` u16 the area it leads to, `+2` s16 its shape,
 *   `+4` f32 x, y, z, `+0x10` radius, `+0x14` height, `+0x18` a second point,
 *   `+0x24` where the hunter arrives, `+0x30` their facing.
 * - The hunter sets one off (EU 0x088C72B0) when their y is in
 *   `[y, y + height)` and, seen from above, they're within the radius of the
 *   point (shape 0, a circle) or of the line to the second one (shape 1, a
 *   corridor with square ends, EU `game_sub` 0x09C36758).
 * - The stage's collision is an object behind an EBOOT global's `lw` (EU
 *   `*0x09D1A060`). `+0x214` is the floor, a `HITS` grid past its first 8
 *   bytes, loaded with pointers in place of offsets: u32 cell width, depth,
 *   cells along x and z, `+0x18` the cells (by x × the count along z + z),
 *   each a list of triangles ended by -1. A triangle: u32 flags, three
 *   points, its normal and the plane's d, all f32.
 *
 * The glow is drawn in the 3D scene, as the silhouette is (`silhouette.ts`,
 * whose scene findings and hook 8 call this shares).
 */
import { decodeObjects } from "../blob/link.js";
import { AREA_EXITS_OBJECTS } from "../blob/area-exits-object.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { codeSegment, findUnique, hiLo, jalTo, maskImmediates, maskWord } from "./mips.js";
import { prepareSilhouette } from "./silhouette.js";

/**
 * The zone count's getter and the test of the zones after it (EU
 * 0x088C7298), masked. The list's getter is the six words before.
 */
export const ZONES_SIGNATURE = [
  0x8c850284, 0x8c840000, 0x8c990000, 0x8f390030, 0x03200008, 0x00000000, 0x27bdffc0,
] as const;
/** The list's getter. */
export const LIST_WORDS = [
  0x8c850284, 0x8c840000, 0x8c990000, 0x8f39002c, 0x03200008, 0x00000000,
] as const;
/** The test's caller (EU 0x09A63284, game_task): `lw $a0, stages; jal test; addiu $a1, $s0, 0x200`. */
const POSITION_ARGUMENT = 0x200;
/**
 * A ground query on the collision (EU 0x08886DDC): `lui; jal; lw $a0,
 * collision($v0); swc1 $f0, 0x30($s0); addiu $v1, -1; sb $v1, 0x34($s0);
 * sb $zero, 0x90($s0)`.
 */
export const COLLISION_SIGNATURE = [
  0x3c020000, 0x0c000000, 0x8c440000, 0xe6000030, 0x2403ffff, 0xa2030034, 0xa2000090,
] as const;

export interface AreaExitSites {
  externs: Record<string, number>;
  /** Hook 8's call: the main loop's of the scene's draw. */
  calls: LoaderCall[];
}

/** The blob's externs and its hook 8 call, or why they can't be found. */
export function prepareAreaExits(
  vanillaEboot: Buffer,
  gameTask: Buffer,
  on: boolean,
): AreaExitSites | string {
  const scene = prepareSilhouette(vanillaEboot, "off");
  if (typeof scene === "string") return scene;
  const segment = codeSegment(vanillaEboot)!;
  const [zones, collision] = findUnique(vanillaEboot, segment, [
    ZONES_SIGNATURE.map(maskWord),
    COLLISION_SIGNATURE.map(maskWord),
  ]);
  const at = (vaddr: number) => vanillaEboot.readUInt32LE(segment.offset + (vaddr - segment.vaddr));
  const list = zones == null ? 0 : zones - LIST_WORDS.length * 4;
  if (zones == null || LIST_WORDS.some((w, k) => at(list + k * 4) !== w)) {
    return "this EBOOT's area exit code doesn't match";
  }
  if (collision == null || maskImmediates(at(collision + 8)) !== 0x8c440000) {
    return "this EBOOT's ground query doesn't match";
  }
  // The test follows the count's getter; game_task calls it with the global in $a0.
  const call = jalTo(zones + 6 * 4);
  const stages = new Set<number>();
  for (let k = 8; k + 8 <= gameTask.length; k += 4) {
    if (gameTask.readUInt32LE(k) !== call) continue;
    const lui = gameTask.readUInt32LE(k - 8);
    const lw = gameTask.readUInt32LE(k - 4);
    const argument = gameTask.readUInt32LE(k + 4);
    if (lui >>> 26 !== 0x0f || lw >>> 26 !== 0x23 || ((lw >>> 16) & 31) !== 4) continue;
    if (argument >>> 26 !== 0x09 || (argument & 0xffff) !== POSITION_ARGUMENT) continue;
    stages.add(hiLo(lui, lw));
  }
  if (stages.size !== 1) return "game_task's area exit test doesn't match";
  return {
    externs: {
      rf_exits_list: scene.externs.rf_silhouette_list!,
      rf_exits_camera: scene.externs.rf_silhouette_camera!,
      rf_exits_draw: scene.externs.rf_silhouette_draw!,
      rf_exits_stages: [...stages][0]!,
      rf_exits_zones: list,
      rf_exits_count: zones,
      rf_exits_collision: hiLo(at(collision), at(collision + 8)),
      // Off or on, + 1: an extern's address is never 0 (`blob/area-exits.c`).
      rf_exits_mode: on ? 2 : 1,
    },
    calls: scene.calls,
  };
}

export const areaExitObjects = () => decodeObjects(AREA_EXITS_OBJECTS);

export const areaExits: LoaderFeature = {
  title: "Area exit glow",
  on: (settings) => settings["hud.areaExits"],
  inGame: true,
  prepare: ({ game, settings }) => {
    const on = settings["hud.areaExits"];
    const found = prepareAreaExits(game.eboot!, game.gameTask.ovl.reader.buf, on);
    if (typeof found === "string") return found;
    return {
      ...found,
      objects: areaExitObjects(),
      ...(on && {
        report: {
          title: "Area exit glow",
          notes: [
            "In a quest, the ground glows faintly where you pass into the next area; START → Whetstone → Area exit glow turns it off.",
          ],
          lines: [],
          summary: "Area exit glow: on (change it in game)",
        },
      }),
    };
  },
};
