/**
 * Night time in Pokke Village (`village.night`): after saving in bed or
 * finishing a quest and returning to town, Pokke Village has a 1-in-3 chance
 * to load as a moonlit night scene with a deep indigo sky, dark night fog,
 * cool moonlight on hunters and NPCs, warm campfire glow pools on the snow,
 * and a dynamic flickering GE hardware point light at the main campfire.
 *
 * How it works with zero `DATA.BIN` size growth (`blob/village-night.c`, same
 * layout across EU, US, JP and FUC):
 *
 * 1. The stage packs stay untouched (daytime) on disc. In `lobby_task.ovl`,
 *    hook 8 intercepts `initStagePac(stageManager, pacBuf, reloadFlag)`
 *    (EU 0x09A6D2D0 -> 0x088C6DF8) right after a pack finishes loading into
 *    RAM and before the stage parses it or uploads `.TMH` textures to VRAM.
 *    When `rf_save_data()->village_night` is set, the blob transforms
 *    `pacBuf` in place in RAM (`entry[3]` fog/moonlight, `entry[1]`
 *    `.TMH0.14` palettes, `entry[0]`/`entry[2]` baked vertex colours with
 *    warm campfire pools). It knows the pack by its mesh and texture counts:
 *    Pokke Village and the House (one pack, told apart by the save's stage),
 *    Pokke Farm, the Felyne Kitchen and the Gathering Hall, each with its
 *    own tables. Any other pack is left alone.
 * 2. Hook 8 on `draw(scene)` and the town HUD draw inserts nodes around Layer 5
 *    (solid moving entities) while in Pokke Village at night to enable PSP GE
 *    hardware Light 3 (`GU_POINTLIGHT` in camera/view space) at the main
 *    campfire `(10509, -610, 8533)` with gentle warm flicker, then disables it
 *    after Layer 5.
 * 3. `rf_village_night_roll()` rolls a 1-in-3 chance for night on quest finish
 *    (`RF_HOOK_REWARDS`) and when resting in bed (`stay-in-bed.c`'s `rested()`,
 *    or `rf_night_bed_poll` when `stay-in-bed` is off).
 * 4. `lobby_task`'s Village ↔ House door entries (`DOOR_KEEP_MAP_PACK`) are
 *    cleared via `findHouseDoors` / `applyHouseDoors` so sleeping in the House
 *    and walking back outside reloads `stage/st139.pac` fresh from `DATA.BIN`
 *    (letting Day ↔ Night switch immediately) while the House stays warm.
 * 5. The Training School isn't a stage: `arcade_task.ovl` loads five pictures
 *    into a buffer it allocates. `findSchoolPictures` hooks that allocation
 *    and the first call after the file is loaded, where the blob grades the
 *    pictures' palettes. A disc whose `arcade_task` doesn't match keeps the
 *    daytime pictures.
 */
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import { decodeObjects } from "../blob/link.js";
import { VILLAGE_NIGHT_OBJECTS } from "../blob/village-night-object.js";
import type { Edits } from "../edits.js";
import type { GameData, LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { prepareIntro } from "./intro.js";
import { jumpTarget, op } from "./mips.js";
import { prepareSilhouette } from "./silhouette.js";
import { prepareStayInBed } from "./stay-in-bed.js";
import {
  applyHouseDoors,
  findHouseDoors,
  STAGE066_OVL_PATH,
  STAGE139_OVL_PATH,
  type HouseDoors,
} from "./village-chest.js";

/**
 * `lobby_task`'s call to `initStagePac(stageManager, pacBuf, reloadFlag)` right
 * after `st139.pac` finishes loading (EU 0x09A6D2B0..0x09A6D2D4):
 *   lhu   v0, 0(v1)
 *   andi  v0, v0, 2
 *   beql  v0, zero, +4
 *   move  a1, zero
 *   b     +2
 *   lw    a1, 4(v1)
 *   move  a1, zero
 *   lui   v0, hi(stageManager)
 *   jal   initStagePac
 *   lw    a0, lo(stageManager)(v0)
 */
const INIT_STAGE_PAC_WORDS: readonly (number | null)[] = [
  0x94620000,
  0x30420002,
  0x50400004,
  0x00002821,
  0x10000002,
  0x8c650004,
  0x00002821,
  null,
  null,
  null,
];
const INIT_STAGE_PAC_JAL_INDEX = 8;

export interface InitStagePacSite {
  call: number;
  target: number;
}

/** Finds `lobby_task`'s `jal initStagePac` call site, or why it doesn't match. */
export function findInitStagePac(lobbyTask: LoadedOverlay): InitStagePacSite | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const hits: InitStagePacSite[] = [];
  for (let off = 0; off + INIT_STAGE_PAC_WORDS.length * 4 <= code.length; off += 4) {
    let ok = true;
    for (let k = 0; k < INIT_STAGE_PAC_WORDS.length; k++) {
      const expected = INIT_STAGE_PAC_WORDS[k];
      if (expected !== null && code.readUInt32LE(off + k * 4) !== expected) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const jalWord = code.readUInt32LE(off + INIT_STAGE_PAC_JAL_INDEX * 4);
    if (op(jalWord) !== 3) continue;
    const call = (base + off + INIT_STAGE_PAC_JAL_INDEX * 4) >>> 0;
    hits.push({ call, target: jumpTarget(jalWord, call) });
  }
  return hits.length === 1 ? hits[0]! : "lobby_task's stage pack init call doesn't match";
}

/**
 * `arcade_task` (the Training School) loading the pictures behind its menus,
 * one texture file, into a buffer it allocates, then waiting for the loader:
 *   lui   v0, hi(heap)            ; lw a0, lo(heap)(v0)
 *   addiu a1, zero, 0xf           ; lui v0, hi(size)
 *   jal   alloc                   ; ori a2, v0, lo(size)
 *   lui   v1, hi(loader)          ; lw a0, lo(loader)(v1)
 *   addiu a1, zero, <file>        ; move a2, v0
 *   lw    t9, 0(a0)               ; addiu a3, zero, -1
 *   move  t0, zero                ; lw t9, 0x34(t9)
 *   move  t1, zero                ; jalr t9 ; addiu t2, zero, 1
 *   (step + 1)
 *   lui/lw loader ; lw t9, 0(a0) ; lw t9, 0x38(t9) ; jalr t9 ; nop
 *   bnez  v0, out ; nop           ; still loading
 *   (step + 1)
 *   lui   v0, ...                 ; jal <first call with the file loaded>
 */
const SCHOOL_PICTURES_WORDS: readonly (number | null)[] = [
  null,
  null,
  0x2405000f,
  null,
  null, // jal alloc
  null,
  null,
  null,
  null,
  0x00403021,
  0x8c990000,
  0x2407ffff,
  0x00004021,
  0x8f390034,
  0x00004821,
  0x0320f809,
  0x240a0001,
  null,
  0x24630001,
  null,
  null,
  null,
  null,
  0x8c990000,
  0x8f390038,
  0x0320f809,
  0x00000000,
  null,
  0x00000000,
  null,
  0x24630001,
  null,
  null,
  null,
  null, // jal: the next step's first call
];
const SCHOOL_ALLOC_JAL_INDEX = 4;
const SCHOOL_READY_JAL_INDEX = 34;

export interface SchoolPicturesSite {
  alloc: { call: number; target: number };
  ready: { call: number; target: number };
}

/** Finds where `arcade_task` loads the Training School's pictures, or why it doesn't match. */
export function findSchoolPictures(arcadeTask: LoadedOverlay): SchoolPicturesSite | string {
  const { reader, loadBase: base } = arcadeTask.ovl;
  const code = reader.buf;
  const hits: SchoolPicturesSite[] = [];
  for (let off = 0; off + SCHOOL_PICTURES_WORDS.length * 4 <= code.length; off += 4) {
    if (
      !SCHOOL_PICTURES_WORDS.every((w, k) => w === null || code.readUInt32LE(off + k * 4) === w)
    ) {
      continue;
    }
    const site = (index: number) => {
      const word = code.readUInt32LE(off + index * 4);
      const call = (base + off + index * 4) >>> 0;
      return op(word) === 3 ? { call, target: jumpTarget(word, call) } : null;
    };
    const alloc = site(SCHOOL_ALLOC_JAL_INDEX);
    const ready = site(SCHOOL_READY_JAL_INDEX);
    if (alloc && ready && alloc.target !== ready.target) hits.push({ alloc, ready });
  }
  return hits.length === 1 ? hits[0]! : "arcade_task's picture load doesn't match";
}

/** Finds the Village ↔ House doors in `lobby_task` so walking out of the House reloads `st139.pac`. */
export function findVillageNightDoors(game: GameData): HouseDoors | string {
  let ovlIndex = -1;
  let houseOvlIndex = -1;
  for (const [idx, name] of loadFileList(game.region)) {
    if (name === STAGE139_OVL_PATH) ovlIndex = idx;
    else if (name === STAGE066_OVL_PATH) houseOvlIndex = idx;
  }
  if (houseOvlIndex < 0 || houseOvlIndex >= game.dataBin.fileCount) {
    return `${STAGE066_OVL_PATH} is missing from DATA.BIN`;
  }
  if (ovlIndex < 0 || ovlIndex >= game.dataBin.fileCount) {
    return `${STAGE139_OVL_PATH} is missing from DATA.BIN`;
  }
  return findHouseDoors(
    game.lobbyTask.ovl.reader.buf,
    game.dataBin.read(ovlIndex),
    game.dataBin.read(houseOvlIndex),
  );
}

/** Clears `DOOR_KEEP_MAP_PACK` on the Village ↔ House doors so Day ↔ Night updates on exit. */
export function patchVillageNightDoors(
  edits: Edits,
  doors: HouseDoors,
  lobbyTask: LoadedOverlay,
): void {
  applyHouseDoors(edits.overlay(lobbyTask), doors);
}

export const villageNightObjects = () => decodeObjects(VILLAGE_NIGHT_OBJECTS);

/** `school`: whether arcade_task's picture load was found and hooked. */
export function villageNightReport(school: boolean): Report {
  return {
    title: "Pokke Village at night",
    summary: "Pokke Village at night: random chance after resting in bed or finishing a quest",
    notes: [
      "After saving in bed or returning from a quest, Pokke Village has a 1-in-3 chance to appear at night under a midnight sky with dark fog, cool moonlight, warm snow glow pools, and a flickering campfire point light on hunters and villagers.",
      "The Village and House doors load each stage's own map pack so sleeping in bed can shift Pokke Village between day and night when you step outside, while the Hunter's House stays warm indoors.",
    ],
    lines: [
      {
        where: "overlay/lobby_task.ovl",
        text: "hooked stage pack load for runtime night grading and decoupled Village ↔ House map packs",
      },
      ...(school
        ? [
            {
              where: "overlay/arcade_task.ovl",
              text: "hooked the Training School's picture load for night grading",
            },
          ]
        : []),
    ],
  };
}

/** Runtime Pokke Village night mode + dynamic campfire point light (`blob/village-night.c`). */
export const villageNight: LoaderFeature = {
  title: "Pokke Village at night",
  on: (settings) => settings["village.night"],
  prepare: ({ game, settings, sites, menus, edits }) => {
    if (!game.eboot) return "no EBOOT on this disc";
    const initPac = findInitStagePac(game.lobbyTask);
    if (typeof initPac === "string") return initPac;
    const doors = findVillageNightDoors(game);
    if (typeof doors === "string") return doors;
    const found = prepareSilhouette(game.eboot, "off", false);
    if (typeof found === "string") return found;
    const town = typeof sites === "string" ? undefined : prepareIntro(game.eboot, sites, menus);
    const townCall = typeof town === "string" ? undefined : town?.calls[0];
    if (!townCall) return "this EBOOT's town HUD draw doesn't match";

    const calls: LoaderCall[] = [
      ...found.calls,
      townCall,
      { call: initPac.call, target: initPac.target, overlay: game.lobbyTask },
    ];
    let bedPollTarget = 1;
    // If stay-in-bed is off, hook the bed poll directly so saving in bed still rolls night/day.
    if (!settings["house.stayInBed"] && !settings["house.bedCycle"]) {
      const bed = prepareStayInBed(game.lobbyTask);
      if (typeof bed === "string") return bed;
      bedPollTarget = bed.externs.rf_bed_poll!;
      calls.push(...bed.calls);
    }

    // The Training School's pictures: left as by day on a disc whose arcade_task doesn't match.
    const school = game.arcadeTask ? findSchoolPictures(game.arcadeTask) : "no arcade_task";
    if (typeof school !== "string" && game.arcadeTask) {
      calls.push(
        { call: school.alloc.call, target: school.alloc.target, overlay: game.arcadeTask },
        { call: school.ready.call, target: school.ready.target, overlay: game.arcadeTask },
      );
    }

    patchVillageNightDoors(edits, doors, game.lobbyTask);
    return {
      externs: {
        rf_night_list: found.externs.rf_silhouette_list!,
        rf_night_camera: found.externs.rf_silhouette_camera!,
        rf_night_draw: found.externs.rf_silhouette_draw!,
        rf_night_town: townCall.target,
        rf_night_init_pac: initPac.target,
        rf_night_bed_poll: bedPollTarget,
        rf_night_school_alloc: typeof school === "string" ? 1 : school.alloc.target,
        rf_night_school_ready: typeof school === "string" ? 2 : school.ready.target,
      },
      calls,
      objects: villageNightObjects(),
      report: villageNightReport(typeof school !== "string"),
    };
  },
};
