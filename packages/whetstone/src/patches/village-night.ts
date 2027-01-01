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
 * 2. The fires light the characters. Hook 8 takes every call of the game's two
 *    writers of GE lights 0-2 before a character's draw (`findLightWriters`,
 *    EU 0x08860EC0 and 0x08861184; in the EBOOT and in `lobby_task`), and in
 *    Pokke Village and the House at night follows each with lights 0, 1 and
 *    3 as point lights at the three warm sources nearest the character,
 *    found from the world matrix its draw writes next. The moon moves to
 *    light 2. Hook 8 on `draw(scene)` and the town HUD draw inserts nodes
 *    around Layer 5 (solid moving entities) that turn light 3, which the game
 *    never uses, on and off after.
 * 3. `rf_village_night_roll()` rolls a 1-in-3 chance for night on quest finish
 *    (`RF_HOOK_REWARDS`) and when resting in bed (`stay-in-bed.c`'s `rested()`,
 *    or `rf_night_bed_poll` when `stay-in-bed` is off).
 * 4. `lobby_task`'s Village ↔ House door entries keep the shared map pack
 *    (`DOOR_KEEP_MAP_PACK`) by day, as on a plain disc. The blob clears that
 *    bit in memory while the loaded pack is graded for night or a night is
 *    rolled (`night_doors`), so each stage loads its own pack and is graded
 *    as itself, and walking out after sleeping switches Day ↔ Night at once.
 *    `lobby_task` loads again with the bit set, and the next pack's load
 *    decides again.
 * 5. The Training School isn't a stage: `arcade_task.ovl` loads five pictures
 *    into a buffer it allocates. `findSchoolPictures` hooks that allocation
 *    and the first call after the file is loaded, where the blob grades the
 *    pictures' palettes. A disc whose `arcade_task` doesn't match keeps the
 *    daytime pictures.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import { decodeObjects } from "../blob/link.js";
import { VILLAGE_NIGHT_OBJECTS } from "../blob/village-night-object.js";
import type { Edits } from "../edits.js";
import type { GameData, LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { prepareIntro } from "./intro.js";
import {
  codeSegment,
  findAll,
  findUnique,
  hiLo,
  jalsTo,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  masked,
  op,
  segmentWordsOr0,
} from "./mips.js";
import { findStageCollision } from "./area-exits.js";
import { prepareSilhouette } from "./silhouette.js";
import { prepareStayInBed } from "./stay-in-bed.js";
import {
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

/**
 * The game's two writers of GE lights 0-2 (type, direction, diffuse and
 * ambient of each), called before a character's draw: the first ends by
 * turning lighting on (EU 0x08860EC0), the second writes direction before
 * type and ends with the ambient colour and lighting off (EU 0x08861184).
 * Their first words: the prologue, the 255 (`0x437f`) and 0xFFFFFF masks.
 */
const LIGHT_WRITER_A = masked([
  0x27bdffb0, 0xafbf002c, 0xafb50028, 0xafb40024, 0xafb30020, 0xafb2001c, 0xafb10018, 0x3c0200ff,
  0xafb00014, 0x3451ffff, 0x0080a821, 0xe7b4000c, 0x3c02437f, 0x00a0a021, 0x26b200b0, 0x00009821,
  0x4482a000, 0x00131040, 0x00531021, 0x00021100, 0x02421021, 0x24500010, 0x27a40048, 0x02a02821,
]);
const LIGHT_WRITER_B = masked([
  0x27bdffa0, 0x7c052c20, 0x00051880, 0xafbe002c, 0x00651821, 0xafb70028, 0x00031940, 0xafb60024,
  0x00831821, 0xafb50020, 0x24630010, 0xafb4001c, 0xafa3003c, 0xafb30018, 0x3c03437f, 0xafb20014,
  0x44831000, 0xafb10010, 0x3c0300ff, 0xafb0000c, 0x00005821, 0x346affff, 0x3c044f00, 0x24038000,
]);

/** Both signatures, as `findUnique` takes them (for tests). */
export const LIGHT_WRITER_SIGNATURES = [LIGHT_WRITER_A, LIGHT_WRITER_B] as const;

export interface LightWriters {
  a: number;
  b: number;
  /** Every call of either, in the EBOOT and in `lobby_task`. */
  calls: LoaderCall[];
}

/** Finds the game's light writers and their calls in town, or why they don't match. */
export function findLightWriters(eboot: Buffer, lobbyTask: LoadedOverlay): LightWriters | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [a, b] = findUnique(eboot, segment, LIGHT_WRITER_SIGNATURES, maskImmediates);
  if (a == null || b == null) return "this EBOOT's character lights don't match";
  const { reader, loadBase } = lobbyTask.ovl;
  const lobby = { offset: 0, vaddr: loadBase, size: reader.buf.length };
  const calls: LoaderCall[] = [];
  for (const target of [a, b]) {
    for (const call of jalsTo(eboot, segment, target)) calls.push({ call, target });
    const town = jalsTo(reader.buf, lobby, target);
    if (town.length === 0) return "lobby_task doesn't write character lights";
    for (const call of town) calls.push({ call, target, overlay: lobbyTask });
  }
  return { a, b, calls };
}

/**
 * The town's music (`lobby_task`, EU addresses): an object (`*0x08A62D8C`)
 * with two channels, 0 the stage's own track. A stage starts its track on
 * channel 0 when it isn't already playing, at the stage's volume:
 *   move  a3, v0                     ; the stage's volume
 *   lui   v0, hi(music)
 *   lw    a0, lo(music)(v0)
 *   move  a2, s1                     ; the stage's track
 *   jal   play                       ; play(music, 0, track, volume), EU 0x08882E24
 *   move  a1, zero
 * and brings channel 0 back to that volume over 16 frames when it already is:
 *   lui   v1, hi(music)
 *   lw    a0, lo(music)(v1)
 *   move  a1, zero
 *   addiu a2, zero, 0x10
 *   jal   volume                     ; volume(music, channel, frames, volume), EU 0x08882C24
 *   move  a3, v0
 */
const STAGE_MUSIC_PLAY: readonly (number | null)[] = [
  0x00403821,
  0x3c020000,
  0x8c440000,
  0x02203021,
  null,
  0x00002821,
];
const STAGE_MUSIC_VOLUME: readonly (number | null)[] = [
  0x3c030000,
  0x8c640000,
  0x00002821,
  0x24060010,
  null,
  0x00403821,
];
/** The same at a stage's start (EU 0x09A6DC08), compiled in another order. */
const STAGE_START_VOLUME: readonly (number | null)[] = [
  0x00403821,
  0x3c020000,
  0x8c440000,
  0x00002821,
  null,
  0x24060010,
];
const LUI_LW_MASK = (w: number, k: number) => (k === 1 || k === 2 ? (w & 0xffff0000) >>> 0 : w);

export interface StageMusic {
  /** The global holding the music object. */
  music: number;
  /** `volume(music, channel, frames, volume)`. */
  volume: number;
  /** Every stage's start of its own track on channel 0. */
  calls: LoaderCall[];
  /** Where a stage whose track plays already, as the village's from the House, sets its volume alone. */
  volumeCalls: LoaderCall[];
}

/** Finds where the town starts each stage's music, and the music's volume, or why they don't match. */
export function findStageMusic(lobbyTask: LoadedOverlay): StageMusic | string {
  const why = "lobby_task's stage music doesn't match";
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const at = (off: number) => code.readUInt32LE(off);
  const plays = findAll(code, STAGE_MUSIC_PLAY, 0, code.length, LUI_LW_MASK);
  const volumeMask = (w: number, k: number) => (k === 0 || k === 1 ? (w & 0xffff0000) >>> 0 : w);
  const volumes = findAll(code, STAGE_MUSIC_VOLUME, 0, code.length, volumeMask);
  const starts = findAll(code, STAGE_START_VOLUME, 0, code.length, LUI_LW_MASK);
  if (plays.length === 0 || volumes.length === 0 || starts.length === 0) return why;
  const music = luiLwAddress(at(plays[0]! + 4), at(plays[0]! + 8));
  const jal = (off: number) => {
    const w = at(off);
    return op(w) === 3 ? jumpTarget(w, (base + off) >>> 0) : null;
  };
  const play = jal(plays[0]! + 16);
  const volume = jal(volumes[0]! + 16);
  if (play === null || volume === null) return why;
  for (const off of plays) {
    if (luiLwAddress(at(off + 4), at(off + 8)) !== music || jal(off + 16) !== play) return why;
  }
  for (const off of volumes) {
    if (luiLwAddress(at(off), at(off + 4)) !== music || jal(off + 16) !== volume) return why;
  }
  for (const off of starts) {
    if (luiLwAddress(at(off + 4), at(off + 8)) !== music || jal(off + 16) !== volume) return why;
  }
  const callsAt = (offs: number[], target: number) =>
    offs.map((off) => ({ call: (base + off + 16) >>> 0, target, overlay: lobbyTask }));
  return {
    music,
    volume,
    calls: callsAt(plays, play),
    volumeCalls: callsAt([...starts, ...volumes], volume),
  };
}

/** The night's track (`scripts/night-track.ts`), which the blob reads from the disc at night. */
const NIGHT_TRACK = fileURLToPath(new URL("../../assets/pokke-night.at3", import.meta.url));
/** The disc files the blob reads the village's tracks from (`blob/village-night.c`). */
export const NIGHT_TRACK_ISO_PATH = "/WSNIGHT.AT3";
export const DAY_TRACK_ISO_PATH = "/WSDAY.AT3";
/**
 * Pokke Village's own track, whose ID is its DATA.BIN file: EU and US 6382,
 * JP and FUC 6330, where the file list says 6327. So it's looked for near
 * where the list puts it, by its RIFF size, the same on every disc.
 */
const VILLAGE_TRACK_PATH = "sound/stream/resides/EF_Gouse.at3";
const VILLAGE_TRACK_RIFF = 0x252e08;
const VILLAGE_TRACK_NEAR = 64;
/** In the EBOOT, from `play(music, channel, track, volume)` (EU 0x08882E24): its call of the inner play, and `stop(music, channel)`. */
const PLAY_INNER_CALL = 0x5c;
const STOP = 0x134;
/** In the inner play (EU 0x08882D9C): `lui $v0` and `lw $a0` of the tracks' global. */
const INNER_TRACKS_LUI = 0x14;
const INNER_TRACKS_LW = 0x1c;

export interface VillageTrack {
  /** The global holding the music's tracks in memory. */
  tracks: number;
  /** `stop(music, channel)`. */
  stop: number;
  /** The village's track: its ID, its DATA.BIN file. */
  id: number;
  /** The day's track, the disc's own, and the night's. */
  day: Buffer;
  night: Buffer;
}

/**
 * Finds the town's music tracks and how to stop one, from `play`
 * (`findStageMusic`'s target), and the village's track and the night's, or why
 * they can't be used. `stop` (EU 0x08882F58) is `lui $v0; j stopChannel; lw $a0,
 * tracks`, `stopChannel` with a stack frame of its own (`pause`, before it, has none).
 */
export function findVillageTrack(
  game: GameData,
  edits: Edits,
  play: number,
): VillageTrack | string {
  const why = "this game's music tracks don't match";
  if (!game.eboot) return why;
  const segment = codeSegment(game.eboot);
  if (!segment) return why;
  const at = segmentWordsOr0(game.eboot, segment);
  const call = at(play + PLAY_INNER_CALL);
  if (op(call) !== 3) return why;
  const inner = jumpTarget(call, play + PLAY_INNER_CALL);
  const lui = at(inner + INNER_TRACKS_LUI);
  const lw = at(inner + INNER_TRACKS_LW);
  if (lui >>> 16 !== 0x3c02 || lw >>> 16 !== 0x8c44) return why;
  const tracks = hiLo(lui, lw);
  const stop = play + STOP;
  const [stopLui, stopJ, stopLw] = [at(stop), at(stop + 4), at(stop + 8)];
  if (stopLui >>> 16 !== 0x3c02 || op(stopJ) !== 2 || stopLw >>> 16 !== 0x8c44) return why;
  if (hiLo(stopLui, stopLw) !== tracks) return why;
  if (at(jumpTarget(stopJ, stop + 4)) !== 0x27bdfff0) return why;

  const listed = [...loadFileList(game.region)].find(
    ([, name]) => name === VILLAGE_TRACK_PATH,
  )?.[0];
  if (listed === undefined) return "no village track on this disc";
  let id = -1;
  for (let d = 0; d <= VILLAGE_TRACK_NEAR && id < 0; d++) {
    for (const i of d ? [listed - d, listed + d] : [listed]) {
      if (i < 0 || i >= game.dataBin.fileCount) continue;
      if (game.dataBin.lengthOf(i) < VILLAGE_TRACK_RIFF) continue;
      const head = game.dataBin.read(i).subarray(0, 8);
      if (head.toString("latin1", 0, 4) === "RIFF" && head.readUInt32LE(4) === VILLAGE_TRACK_RIFF) {
        id = i;
        break;
      }
    }
  }
  if (id < 0) return "no village track on this disc";
  const day = edits.dataFileNow(id);
  const night = readFileSync(NIGHT_TRACK);
  const riff = (b: Buffer) => b.length >= 12 && b.toString("latin1", 0, 4) === "RIFF";
  if (!riff(day) || !riff(night)) return "the village's track isn't a RIFF file";
  // The town's slot holds the day's track whole, so the night's must be no larger.
  if (night.length > day.length) return "the night's track doesn't fit the village's";
  if (day.readUInt32LE(4) === night.readUInt32LE(4)) return "the two tracks can't be told apart";
  return { tracks, stop, id, day, night };
}

/** Finds the Village ↔ House doors in `lobby_task`, whose "keep the map pack" bit the blob sets by day only. */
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

export const villageNightObjects = () => decodeObjects(VILLAGE_NIGHT_OBJECTS);

/** Nighttime's choices, in the order of the extern (+ 1) and the save's byte. */
const NIGHT_WHENS = ["random", "night", "day"] as const;

/**
 * `school`: whether arcade_task's picture load was found and hooked; `music`:
 * whether the stage music's calls were.
 * `off`: the option is off, so the night starts as day and only the window turns it on.
 */
export function villageNightReport(
  school: boolean,
  music: boolean,
  when: (typeof NIGHT_WHENS)[number] = "random",
  off = false,
): Report {
  const look =
    "under a midnight sky with dark fog, cool moonlight and warm pools of firelight on the snow; hunters and villagers are lit by the three nearest fires and lanterns, each flickering on its own.";
  const first =
    when === "night"
      ? `Pokke Village is always at night, ${look}`
      : when === "day"
        ? off
          ? "Pokke Village starts at day, as in the game."
          : "Pokke Village is always at day, whatever the save says about the night."
        : `After saving in bed or returning from a quest, Pokke Village has a 1-in-3 chance to appear at night ${look}`;
  return {
    title: "Pokke Village at night",
    summary:
      when === "random"
        ? "Pokke Village at night: random chance after resting in bed or finishing a quest"
        : `Pokke Village at night: always ${when}`,
    notes: [
      first,
      "START → Whetstone → Nighttime switches it in game: sometimes, always night or always day. It takes hold when the village loads next.",
      ...(music ? ["Pokke Village and the Hunter's House have their own music at night."] : []),
      when === "random"
        ? "By night the Village and House doors load each stage's own map pack, so the Hunter's House stays warm indoors and sleeping in bed can shift Pokke Village between day and night when you step outside. By day they share one, as they do without Whetstone."
        : when === "night"
          ? "By night the Village and House doors load each stage's own map pack, so the Hunter's House stays warm indoors."
          : "By day the Village and House doors share one map pack, as they do without Whetstone.",
    ],
    lines: [
      {
        where: "overlay/lobby_task.ovl",
        text: "hooked stage pack load for runtime night grading; the Village ↔ House doors share the map pack by day only",
      },
      {
        where: "EBOOT.BIN and overlay/lobby_task.ovl",
        text: "hooked the character light writers: each character's three nearest fires on GE lights 0, 1 and 3 at night",
      },
      ...(music
        ? [
            {
              where: "overlay/lobby_task.ovl",
              text: "hooked the stage music's start: Pokke Village's track is the night's at night",
            },
            {
              where: "WSNIGHT.AT3 and WSDAY.AT3",
              text: "added the night's track, and a copy of the village's own to read back by day",
            },
          ]
        : []),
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
  inGame: true,
  prepare: ({ game, edits, settings, sites, menus }) => {
    if (!game.eboot) return "no EBOOT on this disc";
    const initPac = findInitStagePac(game.lobbyTask);
    if (typeof initPac === "string") return initPac;
    const doors = findVillageNightDoors(game);
    if (typeof doors === "string") return doors;
    const found = prepareSilhouette(game.eboot, "off", false);
    if (typeof found === "string") return found;
    const collision = findStageCollision(game.eboot);
    const town = typeof sites === "string" ? undefined : prepareIntro(game.eboot, sites, menus);
    const townCall = typeof town === "string" ? undefined : town?.calls[0];
    if (!townCall) return "this EBOOT's town HUD draw doesn't match";
    // Without the light writers, the night still comes; only the characters keep the moon's light.
    const lights = findLightWriters(game.eboot, game.lobbyTask);
    // Without the stage music's calls or the tracks, the night keeps the village's music.
    const stageMusic = findStageMusic(game.lobbyTask);
    const track =
      typeof stageMusic === "string"
        ? stageMusic
        : findVillageTrack(game, edits, stageMusic.calls[0]!.target);
    const music = typeof track === "string" ? track : stageMusic;
    if (typeof track !== "string") {
      edits.discFile(NIGHT_TRACK_ISO_PATH, track.night);
      edits.discFile(DAY_TRACK_ISO_PATH, track.day);
    }

    const calls: LoaderCall[] = [
      ...found.calls,
      townCall,
      { call: initPac.call, target: initPac.target, overlay: game.lobbyTask },
      ...(typeof lights === "string" ? [] : lights.calls),
      ...(typeof music === "string" ? [] : [...music.calls, ...music.volumeCalls]),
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

    // Nighttime starts as Sometimes, or as day with the night off; the window changes it.
    const when = settings["village.night"] ? "random" : "day";
    const doorAt = (i: number) => (game.lobbyTask.ovl.loadBase + doors.flagOffsets[i]!) >>> 0;
    return {
      externs: {
        rf_night_list: found.externs.rf_silhouette_list!,
        rf_night_camera: found.externs.rf_silhouette_camera!,
        rf_night_draw: found.externs.rf_silhouette_draw!,
        // Where the ground is, for the glows laid on it; they hang level without it (1).
        rf_night_collision: typeof collision === "string" ? 1 : collision,
        rf_night_town: townCall.target,
        rf_night_init_pac: initPac.target,
        rf_night_bed_poll: bedPollTarget,
        rf_night_school_alloc: typeof school === "string" ? 1 : school.alloc.target,
        rf_night_school_ready: typeof school === "string" ? 2 : school.ready.target,
        rf_night_lights_a: typeof lights === "string" ? 3 : lights.a,
        rf_night_lights_b: typeof lights === "string" ? 4 : lights.b,
        rf_night_music: typeof music === "string" ? 0 : music.music,
        rf_night_play: typeof music === "string" ? 5 : music.calls[0]!.target,
        rf_night_volume: typeof music === "string" ? 6 : music.volume,
        rf_night_stop: typeof track === "string" ? 7 : track.stop,
        rf_night_tracks: typeof track === "string" ? 0 : track.tracks,
        rf_night_track: typeof track === "string" ? 0 : track.id,
        rf_night_riff: typeof track === "string" ? 0 : track.night.readUInt32LE(4),
        rf_day_riff: typeof track === "string" ? 0 : track.day.readUInt32LE(4),
        // Where Nighttime starts, + 1: an extern's address is never 0 (`blob/village-night.c`).
        rf_night_mode: NIGHT_WHENS.indexOf(when) + 1,
        rf_night_door_a: doorAt(0),
        rf_night_door_b: doorAt(1),
      },
      calls,
      objects: villageNightObjects(),
      report: villageNightReport(
        typeof school !== "string",
        typeof music !== "string",
        when,
        !settings["village.night"],
      ),
    };
  },
};
