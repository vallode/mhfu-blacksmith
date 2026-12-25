/**
 * Guild perks' Surveys (`guild.perks`, `blob/perks-surveys.c`): the seven
 * area Surveys mark their map's gathering, mining and bug points on the
 * quest's minimap. `prepareSurveys` finds, by signature on the EU and JP
 * (FUC) discs:
 *
 * - The minimap's dispatch (EU 0x08842EE8), which calls the normal view
 *   (EU 0x08842F70) with the map and its screen corner, and the zoomed view
 *   (EU 0x08843A7C) when HUD +0x576 is set (□ toggles it). The blob hooks
 *   both calls: the call's `jal` replaces the view, so the blob makes it
 *   itself (with its 1.0 float scale, which the hook stub's integer-only
 *   save would otherwise lose) and draws the marks after it.
 * - The normal view's prologue, whose `lui`/`lw` gives the save global and
 *   whose `lui`/`addiu` gives the per-map f32 zoom table (`map-layout.ts`'s
 *   table, EU 0x08938A7C).
 * - In the normal view, the stage origins (game_sub EU 0x09CDEF40, 32 bytes
 *   a stage ID), read as `lhu $a0, 0x29A(unit)`, `lui $v1`, `lui`,
 *   `addiu $v1, $v1`, `sll $a0, $a0, 5` for a unit with no place of its
 *   own. A gathering point's coordinates are its area's own, so the marks
 *   add its area's origin to put it where the minimap has the monsters.
 * - The hand gather (EU 0x09AAAA40) gives `get_area_nodes` (EU 0x08869570)
 *   and the quest global (EU 0x08A62C7C); it is the gathering track's
 *   signature, reused here so the Surveys work with or without it.
 *
 * The zoomed view shows a 30.4-pixel window of the 150-pixel map frame round
 * the hunter, 5 times as large; `blob/perks-surveys.c` has its formulas,
 * which put the hunter's arrow where two savestates (one in each view)
 * show it.
 */
import type { LoadedOverlay } from "../game/load.js";
import { type HookCall, NO_SITE } from "./game-hooks.js";
import { HAND_GATHER_SIGNATURE, NODES_CALL, QUEST_LUI, QUEST_LW } from "./perks-gathering.js";
import {
  findUnique,
  hiLo,
  jumpTarget,
  maskImmediates,
  type Segment,
  word,
  segmentOffset,
} from "./mips.js";

/**
 * The minimap's dispatch (EU 0x08842EE8), every immediate masked: the HUD
 * hide flags, `hud +0x576` picking the view, and the two `jal`s. The
 * normal view's call is at +0x50, the zoomed one's at +0x70.
 */
export const SURVEYS_MINIMAP_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x8c831194, 0x30630004, 0x14600018, 0x00808021, 0x920305dd,
  0x54600016, 0x8fbf000c, 0x920305db, 0x14600012, 0x00000000, 0x92020576, 0x5440000b, 0x3c020000,
  0x3c020000, 0x44826000, 0x2405013c, 0x24060020, 0x0e10bcdc, 0x00003821, 0x0e2110c1, 0x02002021,
  0x10000005, 0x00000000, 0x44826000, 0x2405013c, 0x0e10be9f, 0x24060020, 0x8fbf000c, 0x8fb00008,
  0x03e00008, 0x27bd0010,
].map(maskImmediates);
/**
 * Where the `lui` of the zoomed view's scale is (EU 0x08842F24), a delay slot.
 * The normal view's, the word after it, starts a JIT block, so it can't be
 * read back in a PPSSPP that writes its own words there.
 */
const SCALE = 0x3c;
/** Where the normal view's `jal` is, in bytes from the dispatch's start. */
const VIEW_CALL = 0x50;
/** Where the zoomed view's `jal` is (HUD `+0x576` set). */
const ZOOMED_CALL = 0x70;

/** The normal view's prologue (EU 0x08842F70): the save global and the zoom table. */
const SAVE_LUI = 0x44;
const SAVE_LW = 0x48;
const ZOOM_LUI = 0x4c;
const ZOOM_ADD = 0x50;
/** How far into the normal view to look for the stage origins' read (EU: at +0x1F8). */
const ORIGINS_SEARCH = 0x400;
/** `lhu $a0, 0x29A(…)`, the unit's stage ID, any base register. */
const LHU_STAGE = 0x94040000 | 0x29a;
/** `sll $a0, $a0, 5`: 32 bytes a stage. */
const SLL_STAGE = 0x00042140;

/** The Surveys' externs on a disc where their code wasn't found. */
export const SURVEYS_OFF: Record<string, number> = {
  rf_perks_surveys: 0,
  rf_perks_surveys_site: NO_SITE,
  rf_perks_surveys_save: 0,
  rf_perks_surveys_zooms: 0,
  rf_perks_surveys_has_map: 0,
  rf_perks_surveys_nodes: 0,
  rf_perks_surveys_quest: 0,
  rf_perks_surveys_origins: 0,
  rf_perks_surveys_scale: 0,
};

export interface Surveys {
  calls: HookCall[];
  externs: Record<string, number>;
}

/** The Surveys' calls and externs, or why this disc's map code doesn't match. */
export function prepareSurveys(
  vanillaEboot: Buffer,
  gameTask: LoadedOverlay,
  segment: Segment,
  hasMap: number,
): Surveys | string {
  const mismatch = "this game's minimap code doesn't match";

  const [dispatch] = findUnique(vanillaEboot, segment, [SURVEYS_MINIMAP_SIGNATURE], maskImmediates);
  if (dispatch == null) return mismatch;
  const at = segmentOffset(segment);
  const wordAt = (vaddr: number) => word(vanillaEboot, at(vaddr));
  const call = dispatch + VIEW_CALL;
  if (wordAt(call) >>> 26 !== 0x03) return mismatch;
  const view = jumpTarget(wordAt(call), call);
  const zoomedCall = dispatch + ZOOMED_CALL;
  if (wordAt(zoomedCall) >>> 26 !== 0x03) return mismatch;
  const zoomed = jumpTarget(wordAt(zoomedCall), zoomedCall);

  // The view's save global and zoom table, with their registers kept exact.
  const saveLui = wordAt(view + SAVE_LUI);
  const saveLw = wordAt(view + SAVE_LW);
  const zoomLui = wordAt(view + ZOOM_LUI);
  const zoomAdd = wordAt(view + ZOOM_ADD);
  if (
    saveLui >>> 26 !== 0x0f ||
    ((saveLui >>> 16) & 31) !== 2 ||
    saveLw >>> 26 !== 0x23 ||
    ((saveLw >>> 21) & 31) !== 2 ||
    ((saveLw >>> 16) & 31) !== 5 ||
    zoomLui >>> 26 !== 0x0f ||
    ((zoomLui >>> 16) & 31) !== 3 ||
    zoomAdd >>> 26 !== 0x09 ||
    ((zoomAdd >>> 21) & 31) !== 3 ||
    ((zoomAdd >>> 16) & 31) !== 3
  ) {
    return mismatch;
  }
  const save = hiLo(saveLui, saveLw);
  const zooms = hiLo(zoomLui, zoomAdd);
  const origins = findOrigins(wordAt, view);
  if (origins == null) return mismatch;

  const { reader, loadBase } = gameTask.ovl;
  const game = reader.buf;
  const [hand] = findUnique(
    game,
    { offset: 0, vaddr: loadBase, size: game.length },
    [HAND_GATHER_SIGNATURE],
    maskImmediates,
  );
  if (hand == null) return "this game's gathering code doesn't match";
  const handAt = hand - loadBase;
  const questLui = word(game, handAt + QUEST_LUI);
  const questLw = word(game, handAt + QUEST_LW);
  const nodesCall = word(game, handAt + NODES_CALL);
  if (questLui >>> 26 !== 0x0f || questLw >>> 26 !== 0x23 || nodesCall >>> 26 !== 0x03) {
    return "this game's gathering code doesn't match";
  }
  const quest = hiLo(questLui, questLw);
  const nodes = jumpTarget(nodesCall, hand + NODES_CALL);

  return {
    calls: [
      { call, target: view },
      { call: zoomedCall, target: zoomed },
    ],
    externs: {
      rf_perks_surveys: 1,
      rf_perks_surveys_save: save,
      rf_perks_surveys_zooms: zooms,
      rf_perks_surveys_has_map: hasMap,
      rf_perks_surveys_nodes: nodes,
      rf_perks_surveys_quest: quest,
      rf_perks_surveys_origins: origins,
      rf_perks_surveys_scale: dispatch + SCALE,
    },
  };
}

/** The stage origins' address, from the one place the normal view reads them, or null. */
function findOrigins(wordAt: (vaddr: number) => number, view: number): number | null {
  let found: number | null = null;
  for (let at = view; at < view + ORIGINS_SEARCH; at += 4) {
    if ((wordAt(at) & 0xfc1fffff) !== LHU_STAGE) continue;
    const lui = wordAt(at + 4);
    const add = wordAt(at + 12);
    if (
      lui >>> 26 !== 0x0f ||
      ((lui >>> 16) & 31) !== 3 ||
      add >>> 26 !== 0x09 ||
      ((add >>> 21) & 31) !== 3 ||
      ((add >>> 16) & 31) !== 3 ||
      wordAt(at + 16) !== SLL_STAGE
    ) {
      continue;
    }
    if (found != null) return null;
    found = hiLo(lui, add);
  }
  return found;
}
