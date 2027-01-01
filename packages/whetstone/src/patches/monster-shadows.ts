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
import { QUEST_ROOM_OBJECTS } from "../blob/quest-room-object.js";
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import { fnv1a } from "../hash.js";
import type { FeatureContext, LoaderFeature } from "../mods.js";
import { SHADOW_MESHES } from "../shadow-mesh-data.js";
import { findStageCollision } from "./area-exits.js";
import { findUnits } from "./extra-hunter.js";
import { findSwapCall } from "./frames60.js";
import { codeSegment, findUnique, maskImmediates } from "./mips.js";
import { findCaptureExterns, findMonsterExterns } from "./monster-hp.js";
import { discPageReader } from "./disc-page.js";
import {
  modelHash,
  packageModel,
  SHADOW_MESH_POOL,
  shadowMesh,
  shadowModel,
  type ShadowModel,
} from "./shadow-mesh.js";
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

/**
 * `skin(model)`, whole but for its call: for each of the joints at `+0x110` nothing hangs over (u16 `+0x120`
 * of them), those matrices of it and all under it that the GE is given. EU 0x088641C0.
 */
const SKIN_WORDS = [
  0x27bdfff0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0x94830120, 0x00809021, 0x18600009,
  0x00008821, 0x02408021, 0x0c000000, 0x8e040110, 0x96430120, 0x26310001, 0x0223182a, 0x1460fffa,
  0x26100004,
] as const;
const keepAllButCalls = (word: number) => (word >>> 26 === 3 ? 0x0c000000 : word);

/** Where `skin` is in the EBOOT, or why it can't be found. */
export function findSkin(eboot: Buffer): number | string {
  const [skin] = findUnique(eboot, codeSegment(eboot)!, [SKIN_WORDS], keepAllButCalls);
  return skin ?? "this EBOOT's joints don't match";
}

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

/** The table of the blob's `rf_shadow_meshes`: a byte a species, its `SPECIES`, before the places. */
export const SHADOW_MESH_SPECIES = 128;

/** A package's model; null for one that can't be read, or has what a mesh can't: another's than the game's. */
function modelOf(pac: Buffer): ShadowModel | null {
  try {
    const pmo = packageModel(pac);
    return pmo && shadowModel(pmo);
  } catch {
    return null;
  }
}

/**
 * The blob's `rf_shadow_meshes` and the file they're places in, from the
 * disc's own models; less any whose model isn't the one its triangles were picked on
 * (`src/shadow-mesh-data.ts`): that monster's whole model casts its shadow.
 */
export function shadowMeshes({ game, edits }: Pick<FeatureContext, "game" | "edits">) {
  const files = new Map([...loadFileList(game.region)].map(([index, name]) => [name, index]));
  const of = Buffer.alloc(SHADOW_MESH_SPECIES);
  const places: number[] = [];
  const meshes: Buffer[] = [];
  let from = 0;
  for (const picked of SHADOW_MESHES) {
    let model: ShadowModel | undefined;
    const same = picked.species.filter((id) => {
      const file = files.get(`emmodel/em${String(id).padStart(2, "0")}.pac`);
      if (file === undefined || file >= game.dataBin.fileCount) return false;
      const own = modelOf(edits.dataFileOnce(file));
      if (!own || modelHash(own) !== picked.hash) return false;
      model = own;
      return true;
    });
    if (!model) continue;
    const mesh = shadowMesh(model, picked);
    if (mesh.length > SHADOW_MESH_POOL) continue;
    places.push(from, mesh.length, fnv1a(mesh));
    for (const id of same) of[id] = places.length / 3;
    meshes.push(mesh);
    from += mesh.length;
  }
  const at = Buffer.alloc(places.length * 4);
  places.forEach((v, k) => at.writeUInt32LE(v, k * 4));
  return {
    table: Buffer.concat([of, at]),
    file: Buffer.concat(meshes),
    species: of.filter(Boolean).length,
  };
}

export const monsterShadowObjects = () => [
  ...decodeObjects(MONSTER_SHADOWS_OBJECTS),
  ...decodeObjects(QUEST_ROOM_OBJECTS),
];

export const monsterShadows: LoaderFeature = {
  title: "Shadows",
  on: (settings) => settings["hud.monsterShadows"] !== "off",
  inGame: true,
  prepare: ({ game, settings, edits }) => {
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
    const units = findUnits(game);
    if (typeof units === "string") return units;
    // Without either every monster's whole model casts its shadow.
    const reader = discPageReader(eboot);
    const skin = findSkin(eboot);
    const read = typeof reader !== "string" && typeof skin !== "string";
    const meshes = read ? shadowMeshes({ game, edits }) : null;
    return {
      objects: [...monsterShadowObjects(), ...(read ? reader.objects : [])],
      ...(meshes && {
        data: { rf_shadow_meshes: meshes.table },
        disc: { rf_shadow_mesh_file: meshes.file },
      }),
      externs: {
        ...(read && { ...reader.externs, rf_shadows_skin: skin }),
        ...findCaptureExterns(eboot, codeSegment(eboot)!, ovl.reader.buf, ovl),
        rf_shadows_list: scene.externs.rf_silhouette_list!,
        rf_shadows_camera: scene.externs.rf_silhouette_camera!,
        rf_shadows_scene: scene.externs.rf_silhouette_draw!,
        rf_shadows_swap: frame.swap,
        rf_shadows_draw: draw,
        rf_shadows_collision: collision,
        rf_who_units: units,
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
          summary: `Shadows: ${mode} (change it in game), ${meshes ? `${meshes.species} of ${SHADOW_MESHES.flatMap((m) => m.species).length} monsters' from meshes of their own (${meshes.file.length} bytes on the disc)` : `none from meshes of their own (${typeof reader === "string" ? reader : skin})`}`,
        },
      }),
    };
  },
};
