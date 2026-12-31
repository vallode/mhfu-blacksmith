/**
 * Hunter silhouette (`hud.silhouette`, and a setting in Whetstone's START
 * menu entry): in a quest, where a monster or anything else solid hides the
 * player's hunter, they show faintly over it in the colour chosen. The blob
 * code is `blob/silhouette.c`, on a call of hook 8; this finds that call and
 * the game's addresses per disc.
 *
 * What the game does (EBOOT, EU addresses; read from savestates' display
 * lists, and the same code on US, JP and FUC):
 *
 * - The main loop runs the current task, then draws the scene it filled:
 *   `draw(scene)` (EU 0x0884BB58, from EU 0x0888FDB0, scene `*0x089CBFFC`).
 *   The scene has 20 layers. A layer is a number of buckets (a byte each,
 *   EU 0x0893B7BC), and `scene + 0x1BC + layer × 4` points to its buckets,
 *   each the first object of a list: the vtable (its draw at `+0xC`), flags,
 *   the next object, how far it is from the camera. An object's bucket is by
 *   that distance, the farthest first.
 * - Layer 5 (32 buckets) has the solid things that move: monsters, hunters,
 *   Felynes. Terrain is in the layers before it, grass, water and effects in
 *   those after. An object fading out goes in layer 7 instead.
 * - Layer 6 (8 buckets) has the meshes of the stage's second model (its pack's
 *   entry 2, an object a mesh): water, and the wet sand around it, which is
 *   opaque and drawn over what layer 5 left.
 * - Every object's draw writes GE commands where an EBOOT global points
 *   (EU 0x089CC000): for a hunter about 2500 words, a run of matrices,
 *   materials and calls to the model's own lists of triangles in video
 *   memory, with nothing in it jumping elsewhere.
 * - The frame buffer is 16 bits a pixel (5551), so the stencil is one bit. The
 *   list that clears the screen sets it to 0, and nothing else uses it.
 *
 * Left-handed mirrors the player's hunter's bones instead (see `docs/hunter.md`):
 *
 * - Each frame, in town and in a quest, a loop over the six hunter slots
 *   (EU 0x088DB338) calls each hunter's skeleton update, `skeleton(hunter)`
 *   (EU 0x088D2894, from EU 0x088DB370; JP 0x088D51DC from 0x088DDCB8). It
 *   animates the bones, then works out their matrices from the root down
 *   (EU 0x088640F8, the model at hunter + 0x80, the hunter's world matrix at
 *   + 0x10), each bone's 0x250 bytes: model space at +0x90, world at +0xD0,
 *   the skinning matrix the draw sends the GE at +0x50.
 * - The weapon's bones hang from those (a hand's or the back's model matrix,
 *   EU 0x088D3F68), and its hits are where they are (EU 0x088D2B90), so
 *   mirroring the hunter's moves the weapon and its hits with them.
 */
import { decodeObjects } from "../blob/link.js";
import { SILHOUETTE_OBJECTS } from "../blob/silhouette-object.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import type { WhetstoneSettings } from "../settings.js";
import { PROJECTION_SIGNATURE, findRendererGlobal } from "./hitboxes.js";
import { prepareIntro } from "./intro.js";
import {
  codeSegment,
  findUnique,
  hiLo,
  jalsTo,
  jumpTarget,
  maskImmediates,
  maskWord,
} from "./mips.js";

export type Silhouette = WhetstoneSettings["hud.silhouette"];
/** In the blob's order, `off` first. */
export const SILHOUETTES: readonly Silhouette[] = ["off", "white", "blue", "green", "gold", "red"];

/**
 * The buckets of the layers the blob adds to: 5 for the silhouette
 * (`blob/silhouette.c`'s SOLID), 6 for the area exit glow
 * (`blob/area-exits.c`'s GROUND) and the monster shadows
 * (`blob/monster-shadows.c`'s LAYER).
 */
const LAYER_BUCKETS = [
  [5, 32],
  [6, 8],
] as const;

/**
 * The loop over the hunter slots that updates each one's skeleton, with the
 * call of it at SKELETON_CALL; the same on every disc but the call's target.
 */
export const SKELETON_LOOP_WORDS = [
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x00808021, 0x00008821, 0x8e04000c, 0x50800009,
  0x26310001, 0x8c830004, 0x30630001, 0x0003182b, 0x10600003, 0x00000000, 0x0c000000, 0x00000000,
  0x26310001, 0x2a230006, 0x1460fff3, 0x26100004,
] as const;
const SKELETON_CALL = 14 * 4;
/**
 * A hunter's skeleton update: the animation, the aim's turn of the upper body,
 * then the bones' matrices from the model at hunter + 0x80 and the world matrix
 * at hunter + 0x10 (`blob/silhouette.c`'s MODEL).
 */
export const SKELETON_WORDS = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x0c000000, 0x00808021, 0x0c000000, 0x02002021, 0x3c023f80,
  0x44826000, 0x26040080, 0x26050010, 0x46006346, 0x0c000000, 0x46006386, 0x8fbf000c, 0x8fb00008,
  0x03e00008, 0x27bd0010,
] as const;

/** The scene's draw, its first words: `addiu $sp, -0x70` and the registers it saves. */
export const DRAW_WORDS = [0x27bdff90, 0xafbf002c, 0xafb70028, 0xafb60024, 0xafb50020] as const;
/** How far from its start the projection is sent, at most. */
const DRAW_LENGTH = 0x400;
/**
 * A layer's objects: the address of the layers' counts, `lb $v0, 0($s1)`, the
 * layer's buckets at `scene + 0x1BC + layer * 4`, then each object's draw
 * (`lw $t9, 0xC(vtable); jalr`) and the next one (`lw $s3, 8($s3)`).
 */
export const LAYER_WORDS = [
  null,
  null,
  0x00558821,
  0x82220000,
  0x18400016,
  0x0000a021,
  0x00151080,
  0x02c21021,
  0x00009021,
  0x245001bc,
  0x8e020000,
  0x00521021,
  0x8c530000,
  0x52600009,
  0x82220000,
  0x8e790000,
  0x8f39000c,
  0x0320f809,
  0x02602021,
  0x8e730008,
] as const;

export interface SilhouetteSites {
  externs: Record<string, number>;
  /** Hook 8's call: the main loop's of the scene's draw. */
  calls: LoaderCall[];
}

/** The scene's draw, its call and the globals, or why they can't be found. */
export function prepareSilhouette(
  vanillaEboot: Buffer,
  setting: Silhouette,
  leftHanded = false,
): SilhouetteSites | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const end = segment.vaddr + segment.size;
  const at = (vaddr: number) =>
    vaddr >= segment.vaddr && vaddr + 4 <= end
      ? vanillaEboot.readUInt32LE(segment.offset + (vaddr - segment.vaddr))
      : 0;
  const renderer = findRendererGlobal(vanillaEboot, segment);
  if (typeof renderer === "string") return renderer;
  const [projection] = findUnique(vanillaEboot, segment, [PROJECTION_SIGNATURE]);
  const noMatch = "this EBOOT's scene drawing doesn't match";
  if (projection == null) return noMatch;

  let draw = projection;
  while (DRAW_WORDS.some((w, k) => at(draw + k * 4) !== w)) {
    draw -= 4;
    if (projection - draw > DRAW_LENGTH) return noMatch;
  }
  const layers: number[] = [];
  for (let pc = projection; pc < projection + DRAW_LENGTH; pc += 4)
    if (LAYER_WORDS.every((w, k) => w === null || at(pc + k * 4) === w)) layers.push(pc);
  if (layers.length !== 1) return noMatch;
  const [lui, addiu] = [at(layers[0]!), at(layers[0]! + 4)];
  // `lui $v0; addiu $v0, $v0`: the counts' address.
  if (maskImmediates(lui) !== 0x3c020000 || maskImmediates(addiu) !== 0x24420000) return noMatch;
  for (const [layer, buckets] of LAYER_BUCKETS) {
    const count = hiLo(lui, addiu) + layer;
    if (((at(count & ~3) >>> ((count & 3) * 8)) & 0xff) !== buckets) return noMatch;
  }

  const calls = jalsTo(vanillaEboot, segment, draw);
  if (calls.length !== 1) return noMatch;

  return {
    externs: {
      // `lui $v0; lw $a0, list($v0)`: where the next command goes.
      rf_silhouette_list: hiLo(at(projection), at(projection + 4)),
      rf_silhouette_camera: renderer,
      rf_silhouette_draw: draw,
      // The choice, + 1: an extern's address is never 0 (`blob/silhouette.c`).
      rf_silhouette_mode: SILHOUETTES.indexOf(setting) + 1,
      // The hand, right 0 or left 1, + 1.
      rf_silhouette_hand: leftHanded ? 2 : 1,
    },
    calls: [{ call: calls[0]!, target: draw }],
  };
}

/** The call of a hunter's skeleton update in the loop over the hunter slots, or why it can't be found. */
export function findSkeletonCall(vanillaEboot: Buffer): LoaderCall | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [loop, skeleton] = findUnique(vanillaEboot, segment, [
    SKELETON_LOOP_WORDS.map(maskWord),
    SKELETON_WORDS.map(maskWord),
  ]);
  const noMatch = "this EBOOT's hunter skeletons don't match";
  if (loop == null || skeleton == null) return noMatch;
  const call = loop + SKELETON_CALL;
  const word = vanillaEboot.readUInt32LE(segment.offset + (call - segment.vaddr));
  return jumpTarget(word, call) === skeleton ? { call, target: skeleton } : noMatch;
}

export const silhouetteObjects = () => decodeObjects(SILHOUETTE_OBJECTS);

export const silhouette: LoaderFeature = {
  title: "Hunter silhouette",
  on: (settings) => settings["hud.silhouette"] !== "off" || settings["hunter.leftHanded"],
  inGame: true,
  prepare: ({ game, settings, sites, menus }) => {
    const setting = settings["hud.silhouette"];
    const leftHanded = settings["hunter.leftHanded"];
    const found = prepareSilhouette(game.eboot!, setting, leftHanded);
    if (typeof found === "string") return found;
    // Left-handed's: the hunters' skeleton updates. Without them the silhouette still goes in,
    // and the in-game Left-handed row doesn't.
    const skeleton = findSkeletonCall(game.eboot!);
    const noHand = typeof skeleton === "string" ? skeleton : undefined;
    if (noHand && setting === "off") return noHand;
    // Left-handed in town: the town HUD's draw gives the hunter, as the welcome window finds it
    // (its call, with its site, so it works whichever of the two takes the call first). Without
    // it, Left-handed is for quests: the blob lets go of the hunter a few frames after one ends.
    const town = typeof sites === "string" ? undefined : prepareIntro(game.eboot!, sites, menus);
    const townCall = typeof town === "string" ? undefined : town?.calls[0];
    return {
      ...found,
      externs: {
        ...found.externs,
        rf_silhouette_town: townCall?.target ?? 1,
        rf_silhouette_skeleton: typeof skeleton === "string" ? 1 : skeleton.target,
      },
      calls: [
        ...found.calls,
        ...(typeof skeleton === "string" ? [] : [skeleton]),
        ...(townCall ? [townCall] : []),
      ],
      objects: silhouetteObjects(),
      report: {
        title: leftHanded && setting === "off" ? "Left-handed" : "Hunter silhouette",
        notes: [
          ...(setting === "off"
            ? []
            : [
                `Where something solid hides your hunter in a quest, they show faintly in ${setting}; START → Whetstone → Hunter silhouette changes the color or turns it off.`,
              ]),
          ...(noHand
            ? [`Left-handed isn't on this disc (${noHand}).`]
            : leftHanded
              ? [
                  "Your hunter is left-handed, mirrored left to right, and their weapon hits on that side; START → Whetstone → Left-handed changes it.",
                ]
              : []),
        ],
        lines: [],
        summary: [
          ...(setting === "off" ? [] : [`Hunter silhouette: ${setting} (change it in game)`]),
          ...(leftHanded && !noHand ? ["Left-handed hunter (change it in game)"] : []),
        ].join("; "),
      },
    };
  },
};
