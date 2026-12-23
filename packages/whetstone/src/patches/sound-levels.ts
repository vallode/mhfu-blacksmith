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
 */
import { decodeObjects } from "../blob/link.js";
import { SOUND_LEVELS_OBJECTS } from "../blob/sound-levels-object.js";
import type { LoaderFeature } from "../mods.js";
import {
  codeSegment,
  findAllInSegment,
  hiLo,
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
/** Loading a save: `lui $v0; lw $a0, sound; jal setter; lb $a1, level` with the save's top in `$v1`. */
const LEVEL_LOADS = { effects: 0x8065addb, music: 0x8065adda } as const;

export interface SoundLevels {
  /** The levels' code and objects. */
  externs: Record<string, number>;
  /** The jingles' test for silence. */
  jingleTest: number;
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
    },
    jingleTest: jingle + JINGLE_TEST,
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
