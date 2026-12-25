import assert from "node:assert/strict";
import { test } from "node:test";
import { codeSegment, jalTo } from "../src/patches/mips.js";
import {
  CUE_CALL_WORDS,
  CUE_RECORD_WORDS,
  CUE_REVERB_WORDS,
  findSoundLevels,
  JINGLE_WORDS,
  PLAYS_ABOVE_0,
  soundLevels,
  SETTERS_WORDS,
  soundLevelsObjects,
  VOLUME_WORDS,
} from "../src/patches/sound-levels.js";
import { SAVE, bootBlob, elfWith } from "./game.js";

const SETTERS = 0x08880864;
const VOLUME = 0x08882aec;
const SOUND_GLOBAL = 0x08a62d8c;
const CHANNELS_GLOBAL = 0x08a62d94;
const JINGLE = 0x08883ad8;
const LOAD = 0x088bd270;
const MENU_SOUND = 0x08883988;
const ADD_SETTING = 0x08890000;
const CUE_CALL = 0x088a616c;
const CUE = 0x088a6040;
const CUE_CALLBACK = 0x0887fa14;
const SOUND = 0x09300000;
const CHANNELS = 0x09310000;
const MUSIC = SAVE + 0x6adda;
const EFFECTS = SAVE + 0x6addb;

/** EU's words: both setters, volume() and the save's load that calls the setters. */
function eboot(
  o: {
    music?: number;
    sound?: number;
    twice?: boolean;
    jingles?: number;
    cueCalls?: number;
    record?: number;
    callbacks?: number;
  } = {},
): Buffer {
  const volume: number[] = [...VOLUME_WORDS];
  volume[13] = jalTo(0x08880884);
  volume[16] = 0x3c0208a6;
  volume[17] = 0x8c442d94;
  volume[18] = jalTo(0x08886850);
  const load = (setter: number, level: number, sound = 0x2d8c) => [
    0x3c0208a6,
    0x8c440000 | sound,
    jalTo(setter),
    level,
  ];
  const jingle: number[] = [...JINGLE_WORDS];
  jingle[3] = jalTo(0x08880884);
  const cueCall: number[] = [...CUE_CALL_WORDS];
  cueCall[2] = jalTo(CUE);
  const record: number[] = [...CUE_RECORD_WORDS];
  record[0] = o.record ?? record[0]!;
  const copies = (n = 1) => Array.from({ length: n }, (_, k) => 0x200 * k);
  return elfWith(
    [
      ...copies(o.cueCalls).map((k) => [CUE_CALL - 8 + k, cueCall] as const),
      [CUE + 0x2c, record],
      ...copies(o.callbacks).map((k) => [CUE_CALLBACK + k, CUE_REVERB_WORDS] as const),
      [SETTERS, SETTERS_WORDS],
      [VOLUME, volume],
      ...Array.from({ length: o.jingles ?? 1 }, (_, k) => [JINGLE + 0x200 * k, jingle] as const),
      [LOAD, load(SETTERS, 0x8065addb)],
      [LOAD + 0x20, load(SETTERS + 0x10, o.music ?? 0x8065adda, o.sound)],
      ...(o.twice ? [[SETTERS + 0x100, SETTERS_WORDS] as const] : []),
    ],
    { size: 0x100000 },
  );
}

test("the levels' code is found, or refused with a reason", () => {
  assert.deepEqual(findSoundLevels(eboot()), {
    externs: {
      rf_level_effects: SETTERS,
      rf_level_music: SETTERS + 0x10,
      rf_level_volume: VOLUME,
      rf_level_sound: SOUND_GLOBAL,
      rf_level_channels: CHANNELS_GLOBAL,
      rf_level_cue: CUE,
    },
    jingleTest: JINGLE + 0x14,
    cueCall: { call: CUE_CALL, target: CUE },
  });
  const why = "this EBOOT's sound levels don't match";
  assert.equal(findSoundLevels(elfWith([], { size: 0x1000 })), why);
  assert.equal(findSoundLevels(eboot({ twice: true })), why, "two of the setters");
  assert.equal(findSoundLevels(eboot({ music: 0x8065addc })), why, "another option's byte");
  assert.equal(findSoundLevels(eboot({ sound: 0x2d90 })), why, "two sound objects");
  assert.equal(findSoundLevels(eboot({ jingles: 0 })), why, "no jingles");
  assert.equal(findSoundLevels(eboot({ jingles: 2 })), why, "two of the jingles");
  assert.equal(findSoundLevels(eboot({ cueCalls: 0 })), why, "no call for a cue");
  assert.equal(findSoundLevels(eboot({ cueCalls: 2 })), why, "two calls for a cue");
  assert.equal(findSoundLevels(eboot({ record: 0x00051100 })), why, "cues of another size");
  assert.equal(findSoundLevels(eboot({ callbacks: 0 })), why, "a cue's reverb isn't added");
  assert.equal(findSoundLevels(eboot(), null), "the EBOOT isn't an ELF");
});

function game(o: { music?: number; effects?: number; volume?: number } = {}) {
  const found = findSoundLevels(eboot(), codeSegment(eboot()));
  assert.ok(typeof found !== "string", String(found));
  const g = bootBlob({
    objects: soundLevelsObjects(),
    externs: {
      ...found.externs,
      rf_menu_sound: MENU_SOUND,
      rf_menu_sound_object: SOUND_GLOBAL,
      rf_add_setting: ADD_SETTING,
    },
  });
  const { cpu, arg } = g;
  const levels = { music: o.music ?? 7, effects: o.effects ?? 7 };
  const sounds: number[] = [];
  const settings: number[] = [];
  cpu.native.set(ADD_SETTING, () => settings.push(arg(0)));
  cpu.setU32(SOUND + 0x5623d4, levels.music);
  cpu.setU32(SOUND + 0x5623d0, levels.effects);
  const scaled = (volume: number, level: number) => Math.trunc((volume * level) / 7);
  cpu.fill(SAVE, 0x6af40, 0);
  cpu.fill(CHANNELS, 0x40, 0);
  cpu.setU8(MUSIC, levels.music);
  cpu.setU8(EFFECTS, levels.effects);
  cpu.setU32(SOUND_GLOBAL, SOUND);
  cpu.setU32(CHANNELS_GLOBAL, CHANNELS);
  for (const [c, level] of [levels.music, levels.effects].entries()) {
    const ch = CHANNELS + c * 0x18;
    cpu.setU32(ch, 0x09320000);
    cpu.setU32(ch + 4, 9);
    cpu.setU32(ch + 8, 3);
    cpu.setU16(ch + 0xc, scaled(o.volume ?? 0x7f, level));
  }
  cpu.native.set(SETTERS, () => {
    assert.equal(arg(0), SOUND);
    levels.effects = arg(1);
    cpu.setU32(SOUND + 0x5623d0, arg(1));
    return 0;
  });
  cpu.native.set(SETTERS + 0x10, () => {
    assert.equal(arg(0), SOUND);
    levels.music = arg(1) | 0;
    cpu.setU32(SOUND + 0x5623d4, arg(1));
    return 0;
  });
  cpu.native.set(VOLUME, () => {
    assert.equal(arg(0), SOUND);
    cpu.setU16(
      CHANNELS + arg(1) * 0x18 + 0xc,
      scaled(arg(2), arg(1) ? levels.effects : cpu.u32(SOUND + 0x5623d4) | 0),
    );
    return 0;
  });
  cpu.native.set(MENU_SOUND, () => {
    sounds.push(arg(2));
    return 1;
  });
  g.init(0, SAVE);
  // struct rf_setting: name, help, choices, count, get, set, group.
  const setting = (at: number) => {
    return {
      help: cpu.string(cpu.u32(at + 4)),
      choices: Array.from({ length: cpu.u32(at + 12) }, (_, k) =>
        cpu.string(cpu.u32(cpu.u32(at + 8) + 4 * k)),
      ),
      group: cpu.u32(at + 24),
      get: () => cpu.call(cpu.u32(at + 16)),
      set: (level: number) => cpu.call(cpu.u32(at + 20), [level]),
    };
  };
  return {
    cpu,
    levels,
    sounds,
    music: setting(settings[0]!),
    effects: setting(settings[1]!),
    /** What the player is given: a negative volume is none. */
    volume: (c: number) => Math.max(0, (cpu.u16(CHANNELS + c * 0x18 + 0xc) << 16) >> 16),
    /** As the game does: a volume of the music's, now or a fade's end, at its level. */
    gives: (at: number, volume: number) =>
      cpu.setU16(CHANNELS + at, scaled(volume, cpu.u32(SOUND + 0x5623d4) | 0) & 0xffff),
    /** A frame of the pad's hook. */
    frame: () => g.hook(2, 0),
    menu: (at: number) => g.hook(8, at),
    arg,
    names: settings.map((at) => cpu.string(cpu.u32(at))),
  };
}

test("the Sound tab has both levels, with help that fits its frame", () => {
  const g = game({ music: 3, effects: 5 });
  assert.deepEqual(g.names, ["Music volume", "Effects volume"]);
  assert.equal(g.music.get(), 3);
  assert.equal(g.effects.get(), 5);
  for (const s of [g.music, g.effects]) {
    assert.equal(s.group, 4);
    assert.deepEqual(s.choices, ["OFF", "1", "2", "3", "4", "5", "6", "7"]);
    const lines = s.help.split("\n");
    assert.ok(lines.length <= 6 && lines.every((l) => l.length <= 28), s.help);
  }
});

test("the music's level goes to the save, the sound object and what plays", () => {
  const g = game();
  g.music.set(3);
  assert.equal(g.cpu.u8(MUSIC), 3);
  assert.equal(g.levels.music, 3);
  assert.equal(g.volume(0), 54);
  assert.equal(g.volume(1), 0x7f, "the effects' channel keeps its own");
  assert.deepEqual(g.sounds, []);
  assert.equal(g.cpu.u8(EFFECTS), 7);
});

test("the effects' level goes to its own channel, and a sound plays at it", () => {
  const g = game();
  g.effects.set(2);
  assert.equal(g.cpu.u8(EFFECTS), 2);
  assert.equal(g.levels.effects, 2);
  assert.equal(g.volume(1), 36);
  assert.equal(g.volume(0), 0x7f);
  assert.deepEqual(g.sounds, [0x17]);
});

test("music quieter than full comes back as it was, through OFF", () => {
  const g = game({ volume: 55 });
  for (const level of [6, 5, 4, 3, 2, 1, 0]) g.music.set(level);
  assert.equal(g.volume(0), 0);
  g.music.set(7);
  assert.equal(g.volume(0), 55);
});

test("a new track is judged by its own volume, not the last one's", () => {
  const g = game({ volume: 55 });
  g.music.set(1);
  g.cpu.setU32(CHANNELS + 4, 10);
  g.cpu.setU16(CHANNELS + 0xc, 18); // the new track at 0x7F
  g.music.set(7);
  assert.equal(g.volume(0), 126);
});

test("the music saved at OFF is muted, and what starts then comes up at its own volume", () => {
  const g = game({ music: 0 });
  g.frame();
  assert.equal(g.cpu.u32(SOUND + 0x5623d4) | 0, -7);
  assert.equal(g.cpu.u8(MUSIC), 0, "the save keeps the game's own");
  g.gives(0xc, 55);
  assert.equal(g.volume(0), 0);
  g.music.set(7);
  assert.equal(g.volume(0), 55);
  g.frame();
  assert.equal(g.cpu.u32(SOUND + 0x5623d4), 7);
});

test("the music's level is left alone unless it's OFF", () => {
  const g = game({ music: 3 });
  g.cpu.setU32(SOUND + 0x5623d4, 0);
  g.frame();
  assert.equal(g.cpu.u32(SOUND + 0x5623d4), 0);
});

test("the same track the game fades out or turns up at OFF comes back so", () => {
  const g = game();
  g.music.set(0);
  g.gives(0xc, 0);
  g.music.set(7);
  assert.equal(g.volume(0), 0, "faded out");

  const louder = game({ volume: 55 });
  louder.music.set(0);
  louder.gives(0xc, 0x7f);
  louder.music.set(7);
  assert.equal(louder.volume(0), 0x7f);
});

const ends = (g: ReturnType<typeof game>) =>
  [0x10, 0x12].map((at) => (g.cpu.u16(CHANNELS + at) << 16) >> 16);

test("a fade keeps going, between ends at the new level", () => {
  const g = game();
  g.gives(0x10, 0x7f);
  g.gives(0x12, 0);
  g.cpu.setU16(CHANNELS + 0x16, 20);
  g.gives(0xc, 70);
  g.music.set(3);
  assert.deepEqual(ends(g), [54, 0]);
  assert.equal(g.volume(0), 30);
});

test("a fade in stepped down through OFF and back ends where it should", () => {
  const g = game();
  g.gives(0xc, 10);
  g.gives(0x10, 0);
  g.gives(0x12, 55);
  g.cpu.setU16(CHANNELS + 0x16, 20);
  for (const level of [6, 5, 4, 3, 2, 1, 0]) g.music.set(level);
  assert.deepEqual(ends(g), [0, -55]);
  for (const level of [1, 2, 7]) g.music.set(level);
  assert.deepEqual(ends(g), [0, 55]);
  assert.equal(g.volume(0), 10);
});

test("a fade over at a low level comes back as loud as its end was", () => {
  const g = game();
  g.gives(0xc, 10);
  g.gives(0x12, 0x7f);
  g.cpu.setU16(CHANNELS + 0x16, 20);
  g.music.set(1);
  g.gives(0xc, 0x7f); // the game's last step of it
  g.cpu.setU16(CHANNELS + 0x16, 0);
  g.music.set(7);
  assert.equal(g.volume(0), 0x7f);
});

test("a fade the game starts at OFF is the one that goes on", () => {
  const g = game();
  g.music.set(0);
  g.gives(0xc, 0);
  g.gives(0x10, 0);
  g.gives(0x12, 0x7f);
  g.cpu.setU16(CHANNELS + 0x16, 20);
  g.music.set(1);
  assert.deepEqual(ends(g), [0, 18]);
});

test("the effects' channel comes back from OFF at full, or as its fade has it", () => {
  const g = game();
  g.effects.set(0);
  assert.equal(g.volume(1), 0);
  assert.equal(g.levels.effects, 0);
  g.effects.set(7);
  assert.equal(g.volume(1), 0x7f);

  const fading = game({ effects: 0 });
  fading.cpu.setU16(CHANNELS + 0x18 + 0x16, 20);
  fading.effects.set(7);
  assert.equal(fading.volume(1), 0);
});

test("the jingles' test for silence takes a volume below 0 as well", () => {
  const elf = eboot();
  const part = soundLevels.prepare({ game: { eboot: elf } } as never);
  assert.ok(typeof part !== "string", String(part));
  const out = Buffer.from(elf);
  part.patch!({ eboot: () => out } as never);
  const at = codeSegment(elf)!.offset + (JINGLE + 0x14 - codeSegment(elf)!.vaddr);
  assert.equal(elf.readUInt32LE(at), 0x54400003);
  assert.equal(out.readUInt32LE(at), PLAYS_ABOVE_0);
  out.writeUInt32LE(0x54400003, at);
  assert.ok(out.equals(elf), "nothing else changes");
});

test("a channel with no player, no channels or no sound object is left alone", () => {
  const idle = game();
  idle.cpu.setU32(CHANNELS, 0);
  idle.music.set(1);
  assert.equal(idle.volume(0), 0x7f);
  assert.equal(idle.levels.music, 1);

  const bare = game();
  bare.cpu.setU32(CHANNELS_GLOBAL, 0);
  bare.music.set(1);
  assert.equal(bare.levels.music, 1);

  const early = game();
  early.cpu.setU32(SOUND_GLOBAL, 0);
  early.music.set(1);
  assert.equal(early.levels.music, 7);
  assert.equal(early.cpu.u8(MUSIC), 7);
});

const MENU_CALL = 0x09400000;
const RECORD = 0x09410000;
/** A cue's record but its reverb. */
const others = (g: ReturnType<typeof game>, at: number) =>
  Array.from({ length: 0x1e }, (_, k) => g.cpu.u8(at + k));
/** The engine's call for a cue whose own reverb is `reverb`: the record it gets, or null for the game's own call. */
function cue(
  g: ReturnType<typeof game>,
  reverb: number,
  o: { target?: number; none?: boolean } = {},
) {
  const { cpu } = g;
  for (let k = 0; k < 0x20; k += 4) cpu.setU32(RECORD + k, 0x01010101 * (k + 1));
  cpu.setU16(RECORD + 0x1e, reverb & 0xffff);
  const asked: number[][] = [];
  cpu.native.set(CUE, () => {
    asked.push([g.arg(0), g.arg(1)]);
    return o.none ? 0 : RECORD;
  });
  cpu.fill(MENU_CALL, 0x38, 0);
  cpu.setU32(MENU_CALL, 7);
  cpu.setU32(MENU_CALL + 4, 0x5d);
  cpu.setU32(MENU_CALL + 28, o.target ?? CUE);
  g.menu(MENU_CALL);
  if (!cpu.u32(MENU_CALL + 32)) {
    assert.deepEqual(asked, []);
    return null;
  }
  assert.deepEqual(asked, [[7, 0x5d]]);
  const at = cpu.u32(MENU_CALL + 36);
  return {
    at,
    reverb: at ? (cpu.u16(at + 0x1e) << 16) >> 16 : 0,
    rest: at ? others(g, at) : null,
  };
}

test("a voice's own reverb goes down with the effects' level", () => {
  const g = game();
  assert.equal(cue(g, 40), null, "at full the game's own call runs");
  for (const [level, own, scaled] of [
    [6, 40, 34],
    [3, 40, 17],
    [3, -30, -12],
    [1, 35, 5],
    [0, 40, 0],
  ] as const) {
    g.effects.set(level);
    const got = cue(g, own)!;
    assert.equal(got.reverb, scaled, `${own} at ${level}`);
    assert.notEqual(got.at, RECORD, "a copy: the bank keeps its own");
    assert.equal(g.cpu.u16(RECORD + 0x1e), own & 0xffff);
    assert.deepEqual(got.rest, others(g, RECORD));
  }
  g.music.set(1);
  g.effects.set(7);
  assert.equal(cue(g, 40), null, "the music's level has no part in it");
});

test("a cue with no reverb of its own, or none, comes back as it is", () => {
  const g = game({ effects: 3 });
  assert.equal(cue(g, 0)!.at, RECORD);
  assert.equal(cue(g, 40, { none: true })!.at, 0);
  assert.equal(cue(g, 40, { target: CUE + 4 }), null, "another call");
  g.cpu.setU32(SOUND + 0x5623d0, -1);
  assert.equal(cue(g, 40), null, "a level out of range");
  g.cpu.setU32(SOUND_GLOBAL, 0);
  assert.equal(cue(g, 40), null, "no sound object");
});

test("a level out of range is neither shown nor set", () => {
  const g = game();
  g.music.set(8);
  assert.equal(g.cpu.u8(MUSIC), 7);
  g.cpu.setU8(MUSIC, 200);
  assert.equal(g.music.get(), 7);
});
