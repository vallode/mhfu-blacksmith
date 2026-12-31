/**
 * Shadows (`hud.monsterShadows`, and a setting in Whetstone's START menu
 * entry): a monster's or hunter's shadow is its own shape, cast on the ground. The
 * blob code is `blob/monster-shadows.c`; this finds the game's addresses it
 * uses, per disc. docs/monster-shadows.md has the design.
 *
 * What the game does (EU addresses; from savestates' display lists and
 * `game_sub`):
 *
 * - A unit's shadow is an effect `game_sub` makes with it (0x09C57BA0): `+0xC`
 *   the unit, `+0x10` x, y, z on the ground under it, `+0x24` its kind (1 a
 *   hunter's, which lays a small square at each foot; 0 and 3 a monster's; 4 Kirin's, which only
 *   `em33.ovl` makes: a glow, with a mesh of its own).
 * - Its draw (0x09C57D08, the fifth entry of its table) lays a flat mesh of
 *   208 vertices on the ground, level whatever the ground is, scaled to a
 *   width and length the unit's table gives (`+0x34`) and faded by an alpha it
 *   gives too (`+0x30`): one soft disc for every monster.
 * - The scene's object for an effect holds it at `+0x24` and calls that draw
 *   from its own. Shadows go in layer 6, after the solid things and the
 *   stage's second model.
 */
import { decodeObjects } from "../blob/link.js";
import { MONSTER_SHADOWS_OBJECTS } from "../blob/monster-shadows-object.js";
import type { LoaderFeature } from "../mods.js";
import { findStageCollision } from "./area-exits.js";
import { findExtraHunter } from "./extra-hunter.js";
import { findSwapCall } from "./frames60.js";
import { codeSegment, findUnique, maskImmediates } from "./mips.js";
import { findMonsterExterns } from "./monster-hp.js";
import { prepareSilhouette } from "./silhouette.js";

/**
 * A shadow's draw, its first words: it saves registers, sets the alpha test
 * (`0xDBFF0006`) and no depth writes (`0xE7000001`), then asks the unit
 * (`+0xC`) for its alpha, `+0x30` of its table.
 */
export const SHADOW_DRAW_WORDS = [
  0x27bdfec0, 0xafbf001c, 0xafb30018, 0xafb20014, 0x3c02dbff, 0xafb10010, 0x34460006, 0xafb0000c,
  0x00a09021, 0x3c02089d, 0x8c45c000, 0x3c03089d, 0x00808021, 0xaca60000, 0x8c66c000, 0x3c02089d,
  0x3c03e700, 0x24c50004, 0xac45c000, 0x34630001, 0xacc30004, 0x3c02089d, 0x8c43c000, 0x3c02089d,
  0x24630004, 0xac43c000, 0x8c84000c, 0x8c990000, 0x8f390030, 0x0320f809,
] as const;
/** Those with no address of the disc's in them, which must match whole. */
const EXACT = [0, 4, 6, 16, 19, 26, 27, 28, 29];

/** Where a shadow's draw is in `game_sub`, or why it can't be found. */
export function findShadowDraw(gameSub: Buffer, loadBase: number): number | string {
  const segment = { offset: 0, vaddr: loadBase, size: gameSub.length & ~3 };
  const [draw] = findUnique(
    gameSub,
    segment,
    [SHADOW_DRAW_WORDS.map(maskImmediates)],
    maskImmediates,
  );
  if (
    draw == null ||
    EXACT.some((k) => gameSub.readUInt32LE(draw - loadBase + k * 4) !== SHADOW_DRAW_WORDS[k])
  ) {
    return "this game_sub's shadows don't match";
  }
  return draw;
}

export const monsterShadowObjects = () => decodeObjects(MONSTER_SHADOWS_OBJECTS);

export const monsterShadows: LoaderFeature = {
  title: "Shadows",
  on: (settings) => settings["hud.monsterShadows"] !== "off",
  inGame: true,
  prepare: ({ game, settings }) => {
    const mode = settings["hud.monsterShadows"];
    const eboot = game.eboot!;
    const scene = prepareSilhouette(eboot, "off");
    if (typeof scene === "string") return scene;
    const frame = findSwapCall(eboot, codeSegment(eboot)!);
    if (typeof frame === "string") return frame;
    const collision = findStageCollision(eboot);
    if (typeof collision === "string") return collision;
    const sub = game.gameSub.ovl;
    const draw = findShadowDraw(sub.reader.buf, sub.loadBase);
    if (typeof draw === "string") return draw;
    const { ovl } = game.gameTask;
    const monsters = findMonsterExterns(ovl.reader.buf, ovl);
    if (typeof monsters === "string") return monsters;
    const hunters = findExtraHunter(game);
    if (typeof hunters === "string") return hunters;
    return {
      objects: monsterShadowObjects(),
      externs: {
        rf_shadows_list: scene.externs.rf_silhouette_list!,
        rf_shadows_camera: scene.externs.rf_silhouette_camera!,
        rf_shadows_scene: scene.externs.rf_silhouette_draw!,
        rf_shadows_swap: frame.swap,
        rf_shadows_draw: draw,
        rf_shadows_collision: collision,
        rf_shadows_units: hunters.externs.rf_extra_units!,
        // Its place in the menu's choices, + 1: an extern's address is never 0 (`blob/monster-shadows.c`).
        rf_shadows_mode: ["off", "on", "soft"].indexOf(mode) + 1,
        rf_game_task: monsters.rf_game_task!,
        rf_monsters: monsters.rf_monsters!,
      },
      calls: [...scene.calls, { call: frame.call, target: frame.swap }],
      ...(mode !== "off" && {
        report: {
          title: "Shadows",
          notes: [
            "In a quest, monsters and hunters cast shadows of their own shape, not round ones; START → Whetstone → Shadows softens their edges or turns it off.",
          ],
          lines: [],
          summary: `Shadows: ${mode} (change it in game)`,
        },
      }),
    };
  },
};
