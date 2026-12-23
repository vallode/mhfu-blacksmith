/**
 * The game's music and sound effect levels in the START menu's Whetstone
 * window (`blob/sound-levels.c`), its Sound tab. Not an option: it goes in
 * with the window and changes nothing until it's used.
 *
 * What the game does (EU addresses; US the same, JP and FUC the same code):
 *
 * - The title screen's Options (`option_task`) keeps a byte a row in the save
 *   from `+0x6ADD8`: LANGUAGE, SOUND, BGM LEVEL (`+0x6ADDA`), FX LEVEL
 *   (`+0x6ADDB`) and on, the levels 0 to 7 and 7 to start with. The village's
 *   and the quest's Options have SOUND (stereo) alone. The save file keeps
 *   them in its head, once for the three characters, and any save writes them.
 * - Two setters put the levels in the sound object (`*0x08A62D8C`): the
 *   effects' 0x08880864 (`+0x5623D0`) and, next to it, the music's 0x08880874
 *   (`+0x5623D4`). Loading a save calls both.
 * - A volume is multiplied by its level and divided by 7 as it's set
 *   (0x08880884). A sound effect's is set as it starts. The music has two
 *   channels (`*0x08A62D94`, 0x18 bytes each: player, track, status, then
 *   s16s from `+0xC`: volume, a spare, a fade's from, to, frames, frames left),
 *   0 at the music's level and 1 at the effects'. `volume(sound, channel,
 *   volume)` (0x08882AEC) sets a playing channel's at its level; only the
 *   title's Options calls it, for channel 0 at 0x7F.
 * - The player takes a negative volume for 0 (0x088A2378), and a fade works
 *   as well between negative ends. So at OFF the blob makes the music's level
 *   -7, which keeps each volume where 0 would lose it.
 * - One other sound is at the music's level, the jingles' (0x08883A80), which
 *   doesn't play at a volume of 0: `bnezl $v0` becomes `bgtzl $v0`, so it
 *   doesn't below 0 either. No volume was below 0 before.
 * - A sound's reverb is its caller's, at the sound's volume, plus its cue's
 *   own (`+0x1E` of its 0x20-byte record, an s16), which a callback
 *   (0x0887F934) adds whatever the level. In the village only the people's
 *   voices have one (35 to 40 of 255), so at a low FX LEVEL they were mostly
 *   echo, from the title's Options too. The blob takes the engine's one call
 *   of `cue(bank, id)` (0x088A616C to 0x088A6040) and gives back a copy with
 *   that reverb times level / 7. The jingles' cue has none.
 */
import { decodeObjects } from "../blob/link.js";
import { SOUND_LEVELS_OBJECTS } from "../blob/sound-levels-object.js";
import type { LoaderFeature } from "../mods.js";
import type { HookCall } from "./game-hooks.js";
import {
  codeSegment,
  findAllInSegment,
  hiLo,
  jumpTarget,
  jalsTo,
  type Segment,
  segmentOffset,
  segmentWordsOr0,
} from "./mips.js";

/** Both setters, the effects' then the music's: `lui $v1, 0x56; addu $v1, $a0; jr $ra; sw $a1`. */
export const SETTERS_WORDS = [
  0x3c030056, 0x00831821, 0x03e00008, 0xac6523d0, 0x3c030056, 0x00831821, 0x03e00008, 0xac6523d4,
] as const;
const MUSIC_SETTER = 0x10;
/** The jingles' volume, at the music's level (a jal's word 0), and its test for silence. */
export const JINGLE_WORDS = [
  0x3c020056, 0x02a21021, 0x8c4623d4, 0, 0x2405007f, 0x54400003, 0x26e32000,
] as const;
const JINGLE_TEST = 0x14;
/** `bgtzl $v0` for its `bnezl $v0`, to the same place. */
export const PLAYS_ABOVE_0 = 0x5c400003;
/**
 * `volume(sound, channel, volume)`: channel 0 at the music's level, any other
 * at the effects', the level's sum called, then the channels' object loaded
 * (0 here: a word with an address in it).
 */
export const VOLUME_WORDS = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x00a08021, 0x56000005, 0x3c020056, 0x3c020056, 0x00821021,
  0x10000003, 0x8c4223d4, 0x00821021, 0x8c4223d0, 0x00c02821, 0, 0x00403021, 0x00403021, 0, 0, 0,
  0x02002821,
] as const;
const CHANNELS_LUI = 0x40;
const CHANNELS_LW = 0x44;
/** The engine's call of `cue(bank, id)` (its word 0) as it starts a sound, and its test for none. */
export const CUE_CALL_WORDS = [
  0x97a20040, 0x8fa40038, 0, 0x00402821, 0x00408021, 0x56000003, 0x96020004,
] as const;
const CUE_CALL = 8;
/** `cue()`'s end: the bank's records are 0x20 bytes each, from `+0x10`. */
export const CUE_RECORD_WORDS = [
  0x00051140, 0x10000003, 0x00001021, 0x00621021, 0x24420010,
] as const;
const CUE_RECORD = 0x2c;
/** The callback adding a cue's own reverb to its caller's: `lh $v1, 0x1E; lbu $a0, 0x11; addu`. */
export const CUE_REVERB_WORDS = [0x8603001e, 0x92240011, 0x00831821] as const;
/** Loading a save: `lui $v0; lw $a0, sound; jal setter; lb $a1, level` with the save's top in `$v1`. */
const LEVEL_LOADS = { effects: 0x8065addb, music: 0x8065adda } as const;

export interface SoundLevels {
  /** The levels' code and objects. */
  externs: Record<string, number>;
  /** The jingles' test for silence. */
  jingleTest: number;
  /** The engine's call for a sound's cue. */
  cueCall: HookCall;
}

/** The levels' code in `eboot`, or why it can't be found. */
export function findSoundLevels(
  eboot: Buffer,
  segment: Segment | null = codeSegment(eboot),
): SoundLevels | string {
  const why = "this EBOOT's sound levels don't match";
  if (!segment) return "the EBOOT isn't an ELF";
  const at = segmentWordsOr0(eboot, segment);
  const find = (words: readonly number[]) =>
    findAllInSegment(eboot, segment, words, (w, k) => (words[k] === 0 ? 0 : w));
  const [setters, ...otherSetters] = find(SETTERS_WORDS);
  const [volume, ...otherVolumes] = find(VOLUME_WORDS);
  if (setters === undefined || volume === undefined) return why;
  const [jingle, ...otherJingles] = find(JINGLE_WORDS);
  if (jingle === undefined || otherJingles.length > 0) return why;
  if (otherSetters.length > 0 || otherVolumes.length > 0) return why;
  const [cueAt, ...otherCues] = find(CUE_CALL_WORDS);
  if (cueAt === undefined || otherCues.length > 0) return why;
  const call = cueAt + CUE_CALL;
  const cue = jumpTarget(at(call), call);
  if (CUE_RECORD_WORDS.some((w, k) => at(cue + CUE_RECORD + 4 * k) !== w)) return why;
  if (find(CUE_REVERB_WORDS).length !== 1) return why;
  // The save's load gives each setter its option byte, and both the same sound object.
  const sounds = new Set<number>();
  for (const [setter, load] of [
    [setters, LEVEL_LOADS.effects],
    [setters + MUSIC_SETTER, LEVEL_LOADS.music],
  ] as const) {
    const calls = jalsTo(eboot, segment, setter).filter((call) => at(call + 4) === load);
    if (calls.length === 0) return why;
    for (const call of calls) sounds.add(hiLo(at(call - 8), at(call - 4)));
  }
  if (sounds.size !== 1) return why;
  return {
    externs: {
      rf_level_effects: setters,
      rf_level_music: setters + MUSIC_SETTER,
      rf_level_volume: volume,
      rf_level_sound: [...sounds][0]!,
      rf_level_channels: hiLo(at(volume + CHANNELS_LUI), at(volume + CHANNELS_LW)),
      rf_level_cue: cue,
    },
    jingleTest: jingle + JINGLE_TEST,
    cueCall: { call, target: cue },
  };
}

export const soundLevelsObjects = () => decodeObjects(SOUND_LEVELS_OBJECTS);

export const soundLevels: LoaderFeature = {
  title: "Sound volume",
  prepare: ({ game }) => {
    const segment = codeSegment(game.eboot);
    const found = findSoundLevels(game.eboot, segment);
    if (typeof found === "string" || !segment)
      return typeof found === "string" ? found : "the EBOOT isn't an ELF";
    return {
      objects: soundLevelsObjects(),
      externs: found.externs,
      calls: [found.cueCall],
      patch: (edits) => {
        edits.eboot().writeUInt32LE(PLAYS_ABOVE_0, segmentOffset(segment)(found.jingleTest));
      },
      report: {
        title: "Sound volume",
        notes: [
          "The music's and the sound effects' volumes, which the game has only on the title screen, can be changed in game from the START menu's Whetstone entry.",
        ],
        lines: [],
        summary: "Sound volume: in the START menu",
      },
    };
  },
};
