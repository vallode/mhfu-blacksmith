import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { HOOK, findHookSites } from "../src/patches/game-hooks.js";
import { codeSegment, jalTo } from "../src/patches/mips.js";
import {
  AMBIENT_SET_SIGNATURE,
  LOOK_SIGNATURE,
  NO_PAUSE_SIGNATURE,
  PAUSE_SIGNATURE,
  UNPAUSE_AT,
  PAUSE_AT,
  dimWords,
  dimsPause,
  findPauseSites,
  findPauseSound,
  findPhotoSites,
  findLookSites,
  findPanelExterns,
  findCardExterns,
  findGestureExterns,
  findTownSites,
  findEffectSites,
  findParticleDraw,
  PARTICLE_DRAW_SIGNATURE,
  EFFECTS_UPDATE_SIGNATURE,
  TOWN_SKIPPED,
  TOWN_UPDATE_SIGNATURE,
  patchDim,
  photoObjects,
} from "../src/patches/photo.js";
import { findCardBorders } from "../src/patches/card-borders.js";
import { findWardrobeLook } from "../src/patches/wardrobe.js";
import { Cpu } from "./mips-cpu.js";
import { GAME_TASK, HUD, SAVE, VADDR, bootBlob, elfWith as elf, overlayOf } from "./game.js";
import { saved } from "./save-data.js";
import { openDisc, realDisc } from "./real-discs.js";

const CODE = 0x100;
/** EU's addresses. */
const PAUSED = 0x088567b4;
const DIM = 0x0885658c;
const NO_PAUSE = 0x0884fa5c;
const LOOK = 0x08815384;
const AMBIENT_UPDATE = 0x088c33e8;
const AMBIENT_SET = 0x088c3138;
const AMBIENT = 0x09a4f060;
/** EU's effects update, as it is (the signature masks the offsets photo mode reads from it). */
const AMBIENT_UPDATE_WORDS = [
  0x27bdfff0, 0xafbf000c, 0xafb20008, 0xafb10004, 0x3c030001, 0xafb00000, 0x00831821, 0x8c72a2e0,
  0x1240000f, 0x00808021, 0x8e590000, 0x8f39001c, 0x0320f809, 0x02402021, 0x8e430004, 0x30630001,
  0x0003182b, 0x14600004, 0x8e510014, 0x02402821, 0x0e231c61, 0x02002021, 0x1620fff3, 0x02209021,
];

const elfWith = (parts: [number, readonly number[]][]): Buffer =>
  elf(parts, { offset: CODE, size: 0x100000 });
const codeAt = (elf: Buffer, at: number, n: number) =>
  Array.from({ length: n }, (_, k) => elf.readUInt32LE(CODE + at - VADDR + k * 4));

/** An EBOOT with the game's pause, dimming, check and look code where EU has them. */
function eboot(dimCall = PAUSED) {
  const dim = [
    0x03e00008,
    0x00000000,
    0x27bdffb0,
    0xafbf000c,
    jalTo(dimCall),
    0xafb00008,
    0x304400ff,
    0x24030001,
    0x54830080,
    0x8fbf000c,
  ];
  const pause = [...PAUSE_SIGNATURE];
  pause[0] = 0x3c020007; // lui v0, 7
  pause[2] = 0x9042af1a; // lbu v0, -0x50e6(v0)
  // pause's sound calls: mute(*0x08A62D8C, 1), stop(*0x08A62D8C, 4, 0).
  pause[9] = 0x24050001; // addiu a1, zero, 1
  pause[23] = 0x3c0208a6; // lui v0, 0x08A6
  pause[24] = jalTo(0x08882f10);
  pause[25] = 0x8c442d8c; // lw a0, 0x2D8C(v0)
  pause[28] = 0x24050004; // addiu a1, zero, 4
  pause[29] = jalTo(0x08885798);
  return elfWith([
    [PAUSED, pause],
    [DIM - 8, dim],
    [NO_PAUSE, NO_PAUSE_SIGNATURE],
    [LOOK, LOOK_SIGNATURE],
    [AMBIENT_UPDATE, AMBIENT_UPDATE_WORDS],
    // `lui v0, 0x09A5; sw a0, -0xFA0(v0)`: the global, 0x09A4F060.
    [AMBIENT_SET, [0x3c0209a5, 0xac44f060, ...AMBIENT_SET_SIGNATURE.slice(2)]],
  ]);
}

test("photo mode finds the game's pause and camera code", () => {
  const sites = findPhotoSites(eboot());
  assert.deepEqual(sites, {
    paused: PAUSED,
    dim: DIM,
    noPause: NO_PAUSE,
    look: LOOK,
    ambient: AMBIENT,
    ambientList: 0xa2e0,
    ambientNext: 0x14,
    ambientSlot: 0x1c,
  });
  assert.equal(PAUSED + PAUSE_AT, 0x088567c8);
  assert.equal(PAUSED + UNPAUSE_AT, 0x0885683c);
  // The dimming has to call isPaused, as EU's does.
  assert.match(String(findPhotoSites(eboot(0x08850000))), /dimming doesn't match/);
  assert.match(String(findPhotoSites(elfWith([]))), /pause code doesn't match/);
});

test("pause's sound calls are read from it, for the pact's pause online", () => {
  assert.deepEqual(findPauseSound(eboot(), PAUSED), {
    global: 0x08a62d8c,
    mute: 0x08882f10,
    muteArg: 1,
    stop: 0x08885798,
    stopArg: 4,
  });
  assert.match(String(findPauseSound(eboot(), PAUSED + 4)), /pause code doesn't match/);
});

test("the pause is found where photo mode's own code isn't", () => {
  const elf = eboot();
  elf.writeUInt32LE(0, CODE + LOOK - VADDR);
  assert.deepEqual(findPauseSites(elf), { paused: PAUSED, dim: DIM, noPause: NO_PAUSE });
  assert.equal(typeof findPhotoSites(elf), "string");
});

test("the dimming is patched for photo mode's code and for the Hunter's Pact and emergency quests", () => {
  const off = { loader: true, photo: true, pact: false, emergency: false };
  // On or off, the START menu entry can turn photo mode on, so its code is in.
  assert.equal(dimsPause(off), true);
  // The pact stops the game without photo mode's code.
  assert.equal(dimsPause({ ...off, photo: false, pact: true }), true);
  // So does the emergency quest's offer, alone.
  assert.equal(dimsPause({ ...off, photo: false, emergency: true }), true);
  assert.equal(dimsPause({ ...off, photo: false }), false);
  // No code loader, no blob to stop the game.
  assert.equal(dimsPause({ ...off, pact: true, loader: false }), false);
  assert.equal(dimsPause({ ...off, emergency: true, loader: false }), false);
});

test("the patched dimming draws for the game's pause only, and keeps the frame", () => {
  const elf = eboot();
  const sites = findPhotoSites(elf);
  assert.ok(typeof sites !== "string");
  patchDim(elf, sites);
  assert.deepEqual(
    codeAt(elf, DIM, 8),
    dimWords({
      frame: 0x27bdffb0,
      swRa: 0xafbf000c,
      swS0: 0xafb00008,
      bnel: 0x54830080,
      luiPause: 0x3c020007,
      lbuPause: 0x9042af1a,
    }),
  );
  const DREW = 0x08860000;
  const S0 = 0x12345678;
  // Epilogue sits at DIM + 0x18 + 4 + 0x80 * 4 = 0x088567a8 (matching bnel 0x54830080).
  const EPILOGUE = DIM + 0x1c + 0x80 * 4;
  for (const [byte, draws] of [
    [0, false],
    [1, true],
    [2, false],
    [4, false],
  ] as const) {
    const cpu = new Cpu();
    cpu.load(DIM, codeAt(elf, DIM, 8));
    cpu.load(DIM + 0x20, [
      jalTo(DREW),
      0,
      0x8fbf000c, // lw ra, 0xc(sp)
      0x8fb00008, // lw s0, 8(sp)
      0x03e00008, // jr ra
      0x27bd0050, // addiu sp, sp, 0x50
    ]);
    cpu.load(EPILOGUE, [
      0x8fb00008, // lw s0, 8(sp)
      0x03e00008, // jr ra
      0x27bd0050, // addiu sp, sp, 0x50
    ]);
    let drew = false;
    cpu.native.set(DREW, (c) => {
      drew = true;
      c.reg[16] = 0x0bad; // the body uses s0
      return 0;
    });
    cpu.setU8(SAVE + 0x6af1a, byte);
    cpu.reg[16] = S0;
    cpu.reg[29] = 0x09ff0000;
    cpu.call(DIM, [SAVE]);
    assert.equal(drew, draws, `byte ${byte}`);
    assert.equal(cpu.reg[29]! >>> 0, 0x09ff0000, "the stack as it was");
    assert.equal(cpu.reg[16]! >>> 0, S0, "s0 as it was");
  }
});

// --- The blob ---

const HUD_UPDATE = 0x0883f270;
const PAD_READ = 0x08868f50;
const PAUSE = SAVE + 0x6af1a;
/** `struct rf_save_data`'s photo_mode (`blob/rf.h`): the menu's choice + 1. */
const SAVED_PHOTO = saved("photo_mode");
const MANAGER = 0x09a44c70;
const RAIN = 0x09a45550;
const OTHER = 0x09a456c0;
const RAIN_VTABLE = 0x089be370;
const OTHER_VTABLE = 0x089be430;
const RAIN_UPDATE = 0x09cbab70;
const RAIN_ANGLES = 0x20001000;
const OTHER_UPDATE = 0x09cbab90;
const RENDERER = 0x09998d30;
/** The attacks' effects: their manager's global, the manager, their update. */
const EFFECTS = 0x09c18fd0;
const EFFECTS_MANAGER = 0x09c12730;
const EFFECTS_UPDATE = 0x09b62c90;
const CTRL = 0x09fff000;
/** `rf_add_entry`, which the blob calls with each START menu's Photo mode. */
const ADD_ENTRY = 0x09a71000;
const CUT = 0x09a71100;
const PAD_GLOBAL = 0x08a62c64;
const PAD = 0x09a00000;
const START = 0x8;
const SELECT = 0x1;
const L = 0x100;
const R = 0x200;
const UP = 0x10;
const RIGHT = 0x20;
const DOWN = 0x40;
const LEFT = 0x80;
const CIRCLE = 0x2000;
const FOV = 0.87266463;
const EYE = [100, 300, 590];
const TARGET = [100, 200, 100];

const bits = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(v);
  return b.readUInt32LE(0);
};
const float = (word: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(word);
  return b.readFloatLE(0);
};

const TOWN = 0x09b0ffc0;
/** What the town's update calls that's skipped: its frame, then the rest. */
const TOWN_CALLED = TOWN_SKIPPED.map((_, k) => 0x09a70000 + k * 0x20);

const PRINTER_GLOBAL = 0x089cc100;
const PRINTER = 0x09a10000;
const PRINT = 0x08890000;
const WINDOW = 0x08890100;
const BOX = 0x0882f580;
const FILL = 0x08890300;
const ARROWS = 0x0882e6f0;
const SCENE_DRAW = 0x0884bb58;
const GE_LIST = 0x089cc000;
const LISTS_GLOBAL = 0x08a62c40;
const LISTS = 0x09a20000;
const SCENE = 0x09a30000;
const COMMANDS = 0x09a40000;
/** village-ghosts.c's rf_ghost_crowd_at. */
const CROWD_AT = 0x09a31300;
/** The scene's particle nodes' draw, and what the tests' nodes and emitters are made of. */
const PARTICLE_DRAW = 0x09a33000;
const ANIMATE = 0x09a50000;
const SKELETON = 0x09a50100;
const HANGING = 0x09a50200;
const OTHER_DRAW = 0x09a33040;
const PARTICLE_VTABLE = 0x09a33100;
const NOT_PARTICLE_VTABLE = 0x09a33140;
const NODES = 0x09a34000;
const EMITTERS = 0x09a35000;
/** The buckets of scene layers 5, 6 and 7, and how many each has. */
const LAYER_BUCKETS: Record<number, [number, number]> = {
  5: [SCENE + 0x800, 32],
  6: [SCENE + 0x980, 8],
  7: [SCENE + 0xa00, 64],
};

/** What the gear card draws with, and Wardrobe's and Hide helmet's answers for it. */
const CARD_EXTERNS = {
  rf_wardrobe_legs_name: 0x08890200,
  rf_wardrobe_head_name: 0x08890220,
  rf_wardrobe_chest_name: 0x08890240,
  rf_wardrobe_arms_name: 0x08890260,
  rf_wardrobe_waist_name: 0x08890280,
  rf_wardrobe_melee_name: 0x088902a0,
  rf_wardrobe_ranged_name: 0x088902c0,
  rf_equipment_icon: 0x088902e0,
  rf_photo_frame: 0x08890320,
  rf_photo_sprites: 0x08891000,
  rf_photo_sets: 0x08890340,
  rf_photo_card_art: 0x08892004,
  rf_wardrobe_shown: 0x09a71200,
  rf_helmet_hidden: 0x09a71220,
  rf_weapon_given_name: 0x09a71240,
  rf_ratio_middle: 0x09a71260,
  rf_ratio_middle_done: 0x09a71280,
  rf_ratio_out: 0x09a712a0,
};

/** game_task as Anchor sees it: its name, its monster manager's global and its species. */
const TASK = 0x09b80000;
const MONSTERS = 0x09b80100;
const MONSTER_MANAGER = 0x09b81000;
const CHUNKS = 0x09b90000;
const QUEST = 0x09b80200;
const SPAWN_RECORD = 0x0886a000;
/** What the quest's record of any monster is, as the capture code leaves it: +0x2E's 8. */
const RECORD = 0x09b80300;
const KUT_KU = 6;
const SMALL = 12;
const AREA = 36;

/** The blob linked, in a quest or town: the game's pause, unpause and look are JavaScript. */
function game({
  on = true,
  online = false,
  panel = true,
  hudText = true,
  noPause = false,
  effects = true,
  particles = true,
  sceneLists = true,
  card = false,
  gestures = false,
  monsters = false,
} = {}) {
  const externs = {
    ...(monsters && {
      rf_game_task: TASK,
      rf_monsters: MONSTERS,
      rf_em_chunks: CHUNKS,
      rf_quest: QUEST,
      rf_spawn_record: SPAWN_RECORD,
    }),
    ...(gestures && {
      rf_photo_animate: ANIMATE,
      rf_photo_skeleton: SKELETON,
      rf_photo_hanging: HANGING,
    }),
    ...(particles && { rf_photo_particle_draw: PARTICLE_DRAW }),
    ...(effects && { rf_photo_effects: EFFECTS, rf_photo_effects_update: EFFECTS_UPDATE }),
    ...(hudText && { rf_printer: PRINTER_GLOBAL, rf_print: PRINT, rf_window: WINDOW }),
    ...(panel && { rf_box: BOX, rf_arrows: ARROWS, rf_fill: FILL }),
    ...(card && CARD_EXTERNS),
    rf_ghost_crowd_at: CROWD_AT,
    rf_photo_scene_draw: SCENE_DRAW,
    rf_photo_ge_list: GE_LIST,
    rf_photo_lists: sceneLists ? LISTS_GLOBAL : 1,
    rf_camera: 0x089cbbe4,
    rf_pad: PAD_GLOBAL,
    rf_pause: 0x088567c8,
    rf_unpause: 0x0885683c,
    rf_no_pause: NO_PAUSE,
    rf_look: LOOK,
    rf_ambient: AMBIENT,
    rf_ambient_list: 0xa2e0,
    rf_ambient_next: 0x14,
    rf_ambient_slot: 0x1c,
    rf_add_entry: ADD_ENTRY,
    rf_frames60_cut: CUT,
    rf_photo_mode: on ? 2 : 1,
  };
  const targets = Buffer.alloc(TOWN_CALLED.length * 4);
  TOWN_CALLED.forEach((target, k) => targets.writeUInt32LE(target, k * 4));
  const buffers = Buffer.alloc(8);
  buffers.writeUInt32LE(0x04000000, 0);
  buffers.writeUInt32LE(0x04044000, 4);
  const g = bootBlob({
    objects: photoObjects(),
    externs,
    data: { rf_photo_town: targets, rf_photo_buffers: buffers },
    hooks: {
      originals: [
        { hook: HOOK.questFrame, target: HUD_UPDATE },
        { hook: HOOK.pad, target: PAD_READ },
      ],
      calls: [
        ...TOWN_CALLED.map((target, k) => ({ call: 0x09a6c000 + k * 12, target })),
        { call: 0x0888fdb0, target: SCENE_DRAW },
      ],
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const townStubs = hooks.calls.slice(0, TOWN_CALLED.length);
  const sceneStub = hooks.calls[TOWN_CALLED.length]!;
  /** What the panel printed and drew. */
  const drawn = { printed: [] as string[], boxes: [] as string[], windows: 0, arrows: 0 };
  const text = (at: number) => {
    let out = "";
    for (let a = at; cpu.u8(a); a++) out += String.fromCharCode(cpu.u8(a));
    return out;
  };
  cpu.native.set(PRINT, (c) => {
    const format = text(c.reg[7]! >>> 0);
    drawn.printed.push(format.includes("%s") ? text(c.reg[8]! >>> 0) : format);
    return 0;
  });
  cpu.native.set(WINDOW, () => {
    drawn.windows++;
    return 0;
  });
  cpu.native.set(BOX, (c) => {
    drawn.boxes.push(text(c.reg[6]! >>> 0));
    return 0;
  });
  cpu.native.set(FILL, () => 0);
  cpu.native.set(ARROWS, () => {
    drawn.arrows++;
    return 0;
  });
  /** The START menus' entries, by menu (0 the quest's, 1 the village's), as the blob added them. */
  const entries: number[] = [];
  cpu.native.set(ADD_ENTRY, (c) => {
    entries[c.reg[4]!] = c.reg[5]!;
    return 0;
  });
  cpu.native.set(CARD_EXTERNS.rf_ratio_middle, () => 0);
  cpu.native.set(CARD_EXTERNS.rf_ratio_middle_done, () => 0);
  cpu.setU32(PRINTER_GLOBAL, PRINTER);
  cpu.setU32(LISTS_GLOBAL, LISTS);
  cpu.setU32(GE_LIST, COMMANDS);
  /**
   * What the scene drew: the objects in its layers 5 and 9 have their draws called. The hunter
   * writes a state command, a call and a primitive, then the village ghosts' crowd (`crowd`) its
   * own primitive, noting where it starts.
   */
  const scene = {
    looks: 0,
    hunter: 0,
    crowd: false,
    commands: [] as number[],
    hunterCommands: [] as number[],
    /** The nodes in layers 5 to 7 when the scene was drawn. */
    seen: [] as number[],
  };
  const HUNTER_NODE = 0x09a31000;
  const HUNTER_VTABLE = 0x09a31100;
  const HUNTER_DRAW = 0x09a31200;
  cpu.native.set(HUNTER_DRAW, (c) => {
    scene.hunter++;
    let at = c.u32(GE_LIST);
    const put = (word: number) => {
      c.setU32(at, word >>> 0);
      at += 4;
    };
    put(0x12 << 24);
    put((0x0a << 24) | 0x100);
    put((0x04 << 24) | 0x30003);
    if (scene.crowd) {
      c.setU32(CROWD_AT, at);
      put((0x04 << 24) | 0x60002);
    }
    c.setU32(GE_LIST, at);
    return 0;
  });
  cpu.native.set(PARTICLE_DRAW, () => 0);
  cpu.native.set(OTHER_DRAW, () => 0);
  cpu.native.set(SCENE_DRAW, (c) => {
    scene.seen = [];
    for (const [layer, [, count]] of Object.entries(LAYER_BUCKETS)) {
      const buckets = c.u32(SCENE + 0x1bc + Number(layer) * 4);
      if (!buckets) continue;
      for (let k = 0; k < count; k++) {
        let n = 0;
        for (let node = c.u32(buckets + k * 4); node && n++ < 1000; node = c.u32(node + 8)) {
          scene.seen.push(node);
        }
      }
    }
    for (const layer of [5, 9]) {
      const buckets = c.u32(SCENE + 0x1bc + layer * 4);
      for (let node = c.u32(buckets); node; node = c.u32(node + 8)) {
        const before = c.u32(GE_LIST);
        c.call(c.u32(c.u32(node) + 12), [node]);
        if (c.u32(GE_LIST) !== before) {
          if (layer === 9) scene.looks++;
          const into = layer === 9 ? scene.commands : scene.hunterCommands;
          for (let a = before; a < c.u32(GE_LIST); a += 4) into.push(c.u32(a));
          c.setU32(GE_LIST, COMMANDS);
        }
      }
    }
    return 0;
  });
  /** The scene's layers 5 and 9, each a bucket; the hunter in layer 5. */
  const fillScene = () => {
    cpu.setU32(SCENE + 0x1bc + 5 * 4, SCENE + 0x800);
    cpu.setU32(SCENE + 0x800, HUNTER_NODE);
    cpu.setU32(HUNTER_NODE, HUNTER_VTABLE);
    cpu.setU32(HUNTER_NODE + 8, 0);
    cpu.setU32(HUNTER_VTABLE + 12, HUNTER_DRAW);
    cpu.setU32(SCENE + 0x1bc + 9 * 4, SCENE + 0x900);
    cpu.setU32(SCENE + 0x900, 0);
    for (const [layer, [at, count]] of Object.entries(LAYER_BUCKETS)) {
      cpu.setU32(SCENE + 0x1bc + Number(layer) * 4, at);
      for (let k = Number(layer) === 5 ? 1 : 0; k < count; k++) cpu.setU32(at + k * 4, 0);
    }
    made = 0;
  };
  /** Nodes made so far by `particle`. */
  let made = 0;
  /**
   * A node first in a bucket of a layer, drawn through an emitter made by `owner`; the draw and
   * its vtable, and the emitter, can be left out. Its address is returned.
   */
  const particle = (
    layer: number,
    bucket: number,
    { owner = HUNTER_NODE, draw = true, vtable = true, emitter = true } = {},
  ) => {
    const node = NODES + made * 0x40;
    const emitterAt = EMITTERS + made * 0x40;
    made++;
    const head = LAYER_BUCKETS[layer]![0] + bucket * 4;
    cpu.setU32(node, vtable ? (draw ? PARTICLE_VTABLE : NOT_PARTICLE_VTABLE) : 0);
    cpu.setU32(node + 8, cpu.u32(head));
    cpu.setU32(node + 0x24, emitter ? emitterAt : 0);
    cpu.setU32(emitterAt + 0xc, owner);
    cpu.setU32(head, node);
    return node;
  };
  cpu.setU32(PARTICLE_VTABLE + 12, PARTICLE_DRAW);
  cpu.setU32(NOT_PARTICLE_VTABLE + 12, OTHER_DRAW);
  fillScene();
  cpu.setU32(HUD + 0x530, HUNTER_NODE);
  /** The town's calls that reached the game. */
  const ran: number[] = [];
  TOWN_CALLED.forEach((target, k) =>
    cpu.native.set(target, () => {
      ran.push(k);
      return 0;
    }),
  );
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.native.set(PAD_READ, () => 0);
  const calls: string[] = [];
  /** Times photo mode asked the game's noPause. */
  const asked = { noPause: 0 };
  /** Frames the rain (an ambient effect at the camera) and another effect were updated. */
  const ambient = { frames: 0, other: 0 };
  const looks: { eye: number[]; target: number[]; fov: number }[] = [];
  const vec = (at: number) => [0, 1, 2].map((k) => float(cpu.u32(at + k * 4)));
  cpu.native.set(externs.rf_pause, (c) => {
    assert.equal(c.reg[4]! >>> 0, SAVE);
    calls.push("pause");
    if (!online) c.setU8(PAUSE, 1);
    return 0;
  });
  cpu.native.set(externs.rf_unpause, (c) => {
    assert.equal(c.reg[4]! >>> 0, SAVE);
    calls.push("unpause");
    c.setU8(PAUSE, 4);
    return 0;
  });
  // The HUD's other check: the game mode (save +0x2E), which refuses once a quest is cleared, and
  // in town after any quest (the last one's end is left there).
  cpu.native.set(NO_PAUSE, (c) => {
    assert.equal(c.reg[4]! >>> 0, SAVE);
    asked.noPause++;
    return noPause ? 1 : 0;
  });
  // The manager's list: the rain (type 0xD), then an animated texture (type 0x13).
  cpu.setU32(AMBIENT, MANAGER);
  cpu.setU32(MANAGER + 0xa2e0, RAIN);
  cpu.setU32(RAIN, RAIN_VTABLE);
  cpu.setU32(RAIN + 0x14, OTHER);
  cpu.setU32(RAIN + 0x18, 0x0d);
  cpu.setU32(RAIN + 0x60, RAIN_ANGLES);
  cpu.setU32(OTHER, OTHER_VTABLE);
  cpu.setU32(OTHER + 0x14, 0);
  cpu.setU32(OTHER + 0x18, 0x13);
  cpu.setU32(RAIN_VTABLE + 0x1c, RAIN_UPDATE);
  cpu.setU32(OTHER_VTABLE + 0x1c, OTHER_UPDATE);
  cpu.native.set(RAIN_UPDATE, (c) => {
    assert.equal(c.reg[4]! >>> 0, RAIN);
    ambient.frames++;
    // To the camera, and the texture scrolls (the rain falls).
    [0, 1, 2].forEach((k) => c.setU32(RAIN + 0x50 + k * 4, c.u32(RENDERER + 0x20 + k * 4)));
    c.setU32(RAIN + 0x8c, bits(float(c.u32(RAIN + 0x8c)) + 0.03));
    c.setU32(RAIN + 0x60, 0x40008000 + ambient.frames); // the camera's angles, as it saw them
    return 0;
  });
  cpu.native.set(OTHER_UPDATE, () => {
    ambient.other++;
    return 0;
  });
  /** Times the attacks' effects were updated. */
  const attacks = { updates: 0 };
  cpu.setU32(EFFECTS, EFFECTS_MANAGER);
  cpu.native.set(EFFECTS_UPDATE, (c) => {
    assert.equal(c.reg[4]! >>> 0, EFFECTS_MANAGER);
    attacks.updates++;
    return 0;
  });
  cpu.native.set(LOOK, (c) => {
    assert.equal(c.reg[4]! >>> 0, RENDERER);
    // The view is built from the second pair, which agrees with the first.
    assert.deepEqual(vec(RENDERER + 0xb40), vec(RENDERER + 0x20));
    assert.deepEqual(vec(RENDERER + 0xb50), vec(RENDERER + 0x30));
    looks.push({
      eye: vec(RENDERER + 0x20),
      target: vec(RENDERER + 0x30),
      fov: float(c.u32(RENDERER + 0xc)),
    });
    return 0;
  });
  /** The cuts 60 FPS was told of. */
  const cuts = { n: 0 };
  cpu.native.set(CUT, () => (cuts.n++, 0));
  cpu.setU32(externs.rf_camera, RENDERER);
  cpu.setU32(PAD_GLOBAL, PAD);
  const put = (at: number, v: number[]) => v.forEach((x, k) => cpu.setU32(at + k * 4, bits(x)));
  put(RENDERER + 0x20, [...EYE, 0, ...TARGET, 0]);
  put(RENDERER + 0xb40, [...EYE, 0, ...TARGET, 0]);
  cpu.setU32(RENDERER + 0xc, bits(FOV));
  g.init(0, SAVE);
  /** A frame: the pad read with these buttons and stick, then game_task's (a quest's) frame. */
  const frame = (buttons = 0, x = 128, y = 128, quest = true) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.setU8(CTRL + 8, x);
    cpu.setU8(CTRL + 9, y);
    cpu.call(hooks.stubs[1]!, [CTRL]);
    const seen = { buttons: cpu.u32(CTRL + 4), x: cpu.u8(CTRL + 8), lock: cpu.u8(PAD + 0x17) };
    if (quest) cpu.call(hooks.stubs[0]!, [HUD]);
    cpu.call(sceneStub, [SCENE]);
    return seen;
  };
  /** A frame in town: the pad read, then the town's update's calls. */
  const town = (buttons = 0, x = 128) => {
    const seen = frame(buttons, x, 128, false);
    ran.length = 0;
    townStubs.forEach((stub, k) => cpu.call(stub, [k === 11 ? HUD : TOWN]));
    return { ...seen, ran: ran.length };
  };
  const hud = () => cpu.call(hooks.stubs[0]!, [HUD]);
  /** Choosing a START menu's Photo mode: the entry's run. */
  const choose = (menu: number) => cpu.call(cpu.u32(entries[menu]! + 8));
  /** rf_photo_held: whether photo mode holds the game this frame (Time lets some run). */
  const photoHeld = () => cpu.call(g.symbol("rf_photo_held"), []);
  return {
    cpu,
    frame,
    hud,
    town,
    choose,
    calls,
    asked,
    looks,
    vec,
    ambient,
    attacks,
    drawn,
    scene,
    fillScene,
    particle,
    photoHeld,
    cuts,
  };
}

const near = (got: number[], want: number[], message?: string) =>
  got.forEach((g, k) => assert.ok(Math.abs(g - want[k]!) < 0.05, `${message}: ${got} vs ${want}`));
const distance = (a: number[], b: number[]) => Math.hypot(...a.map((x, k) => x - b[k]!));

test("L+R+START pauses the quest and hands over the camera; START puts it back", () => {
  const g = game();
  g.frame();
  g.frame(L | R);
  assert.equal(g.cpu.u8(PAUSE), 0);
  // START's press: the game sees none of it.
  const first = g.frame(L | R | START);
  assert.deepEqual(g.calls, ["pause"]);
  assert.equal(g.cpu.u8(PAUSE), 2, "paused, as photo mode's 2");
  assert.deepEqual(first, { buttons: 0, x: 128, lock: 1 });
  near(g.looks.at(-1)!.eye, EYE, "it starts where the camera was");
  near(g.looks.at(-1)!.target, TARGET, "looking where it looked");
  assert.equal(g.ambient.other, 0, "the other ambient effects stay still");

  // Held from the start, L, R and START do nothing until let go.
  g.frame(L | R | START);
  near(g.looks.at(-1)!.eye, EYE, "held buttons");
  assert.ok(Math.abs(g.looks.at(-1)!.fov - FOV) < 1e-6);
  // The panel opens with it, on its Camera page; SELECT hides it, for the D-pad and L and R.
  assert.ok(g.drawn.printed.includes("Camera"));
  g.frame(SELECT);
  const boxes = g.drawn.boxes.length;
  g.frame();
  assert.equal(g.drawn.boxes.length, boxes, "hidden");

  // The D-pad turns it round what it looks at, at the same distance.
  for (let k = 0; k < 10; k++) g.frame(RIGHT);
  let { eye, target } = g.looks.at(-1)!;
  near(target, TARGET, "turning keeps what it looks at");
  assert.ok(g.ambient.frames >= 10, "the rain goes to the camera each frame");
  near(g.vec(RAIN + 0x50), eye, "the rain follows the camera");
  assert.equal(g.cpu.u32(RAIN + 0x8c), 0, "the rain doesn't fall");
  assert.ok(Math.abs(distance(eye, target) - distance(EYE, TARGET)) < 0.5);
  assert.ok(eye[0]! < EYE[0]!, "right turns it to the left of the target");
  assert.ok(Math.abs(eye[1]! - EYE[1]!) < 0.01, "at the same height");
  // Up on the D-pad looks up: the camera goes lower.
  for (let k = 0; k < 5; k++) g.frame(UP);
  ({ eye, target } = g.looks.at(-1)!);
  assert.ok(eye[1]! < EYE[1]!);
  assert.ok(Math.abs(distance(eye, target) - distance(EYE, TARGET)) < 0.5);

  // The stick moves both forwards, along the ground; ○ takes it further; L narrows the view.
  const before = g.looks.at(-1)!;
  g.frame(0, 128, 0);
  const moved = g.looks.at(-1)!;
  const ahead = [before.target[0]! - before.eye[0]!, before.target[2]! - before.eye[2]!];
  const step = [moved.target[0]! - before.target[0]!, moved.target[2]! - before.target[2]!];
  assert.ok(ahead[0]! * step[0]! + ahead[1]! * step[1]! > 0, "forwards");
  assert.ok(Math.abs(moved.target[1]! - before.target[1]!) < 1e-3, "along the ground");
  g.frame(CIRCLE);
  assert.ok(distance(g.looks.at(-1)!.eye, g.looks.at(-1)!.target) > distance(EYE, TARGET));
  g.frame(L);
  assert.ok(g.looks.at(-1)!.fov < FOV);

  // The panel's Reset camera (its fifth row) goes back to the start.
  g.frame(SELECT);
  for (let k = 0; k < 4; k++) {
    g.frame(DOWN);
    g.frame();
  }
  assert.equal(g.cuts.n, 0, "moved about, not cut");
  g.frame(RIGHT);
  assert.equal(g.cuts.n, 1);
  near(g.looks.at(-1)!.eye, EYE, "reset");
  near(g.looks.at(-1)!.target, TARGET, "reset");
  assert.ok(Math.abs(g.looks.at(-1)!.fov - FOV) < 1e-6);
  g.frame(L);
  g.frame(UP);

  // START ends it: the camera as it was, to the bit, and the game's unpause.
  const ended = g.frame(START);
  assert.equal(g.cuts.n, 2);
  assert.deepEqual(g.calls, ["pause", "unpause"]);
  assert.equal(g.cpu.u8(PAUSE), 4);
  assert.deepEqual(g.vec(0x09998d30 + 0x20), EYE);
  assert.deepEqual(g.vec(0x09998d30 + 0x30), TARGET);
  assert.deepEqual(g.vec(0x09998d30 + 0xb40), EYE);
  assert.equal(g.cpu.u32(RENDERER + 0xc), bits(FOV));
  assert.deepEqual(g.looks.at(-1)!.eye, EYE, "the view built again from it");
  assert.equal(g.cpu.u32(RAIN + 0x60), RAIN_ANGLES, "the rain's angles as the game had them");
  // The lock goes at once; the buttons stay cleared until every one is up, so START doesn't
  // reach the game, and a lock the game takes meanwhile (a dialogue) is left alone.
  assert.deepEqual(ended, { buttons: 0, x: 128, lock: 0 });
  g.cpu.setU8(PAD + 0x17, 1);
  assert.deepEqual(g.frame(START), { buttons: 0, x: 128, lock: 1 });
  const ambientFrames = g.ambient.frames;
  g.cpu.setU8(PAUSE, 0); // game_task clears the 4
  assert.equal(g.frame().lock, 1, "the game's lock");
  g.cpu.setU8(PAD + 0x17, 0);
  assert.equal(g.frame(UP).buttons, UP, "the game has the buttons again");
  const looked = g.looks.length;
  g.frame(0, 255, 128);
  assert.equal(g.looks.length, looked, "and the camera");
  assert.equal(g.ambient.frames, ambientFrames, "the game updates the rain itself again");
  assert.equal(g.ambient.other, 0);
});

test("photo mode starts only in a quest frame, with the game free to pause", () => {
  // Not in a quest (the village: no quest frame).
  let g = game();
  g.frame(0, 128, 128, false);
  g.frame(L | R, 128, 128, false);
  assert.equal(g.frame(L | R | START, 128, 128, false).buttons, L | R, "START is still kept");
  assert.deepEqual(g.calls, []);

  // The START menu open, the game paused already, or the buttons locked by a dialogue.
  for (const [at, value] of [
    [HUD + 0x52d, 1],
    [PAUSE, 1],
    [PAD + 0x17, 1],
  ] as const) {
    g = game();
    g.frame();
    g.cpu.setU8(at, value);
    g.frame(L | R | START);
    assert.deepEqual(g.calls, [], `${at.toString(16)}`);
    assert.equal(g.cpu.u8(PAUSE), at === PAUSE ? 1 : 0);
  }

  // Online the game doesn't pause: nothing changes.
  g = game({ online: true });
  g.frame();
  g.frame(L | R | START);
  assert.deepEqual(g.calls, ["pause"]);
  assert.equal(g.cpu.u8(PAUSE), 0);
  assert.equal(g.frame(L | R).lock, 0);
  assert.equal(g.looks.length, 0);
  assert.equal(g.ambient.frames, 0, "nor the rain");

  // A START already held when L and R come down doesn't start it.
  g = game();
  g.frame(START);
  g.frame(L | R | START);
  assert.deepEqual(g.calls, []);
});

test("the setting turns photo mode off and on, and the save keeps it", () => {
  const g = game({ on: false });
  g.frame();
  assert.equal(g.frame(L | R | START).buttons, L | R | START, "off: START reaches the game");
  assert.deepEqual(g.calls, []);
  g.frame();
  g.cpu.setU8(SAVED_PHOTO, 2); // the menu's On
  g.frame(L | R | START);
  assert.deepEqual(g.calls, ["pause"]);
  assert.equal(g.cpu.u8(PAUSE), 2);

  const h = game();
  h.cpu.setU8(SAVED_PHOTO, 1); // Off, though the disc's is on
  h.frame();
  h.frame(L | R | START);
  assert.deepEqual(h.calls, []);
});

test("photo mode lets go if the game unpauses by itself", () => {
  const g = game();
  g.frame();
  g.frame(L | R | START);
  g.frame(0, 255, 128);
  g.cpu.setU8(PAUSE, 0);
  g.frame();
  assert.deepEqual(g.calls, ["pause"], "no unpause of its own");
  assert.deepEqual(g.vec(RENDERER + 0x20), EYE, "the camera back");
  assert.equal(g.frame().lock, 0);
});

test("with no ambient effects (no stage loaded), photo mode updates none", () => {
  const g = game();
  g.cpu.setU32(AMBIENT, 0);
  g.frame();
  g.frame(L | R | START);
  g.frame();
  assert.equal(g.cpu.u8(PAUSE), 2);
  assert.equal(g.ambient.frames, 0);
});

test("starting in a quest, the attacks' effects are updated once, so the paused draws show them", () => {
  const g = game();
  g.frame();
  assert.equal(g.attacks.updates, 0);
  g.frame(L | R | START);
  assert.equal(g.cpu.u8(PAUSE), 2);
  assert.equal(g.attacks.updates, 1);
  for (let k = 0; k < 5; k++) g.frame();
  assert.equal(g.attacks.updates, 1, "once, not each frame: they stay still");
  g.frame(START);
  g.frame();
  assert.equal(g.attacks.updates, 1, "not as it ends");
});

test("the attacks' effects aren't updated in town, with no manager, or where they weren't found", () => {
  const t = game();
  t.town();
  t.town(L | R | START);
  assert.equal(t.cpu.u8(PAUSE), 2);
  assert.equal(t.attacks.updates, 0, "town");

  const none = game();
  none.cpu.setU32(EFFECTS, 0);
  none.frame();
  none.frame(L | R | START);
  assert.equal(none.cpu.u8(PAUSE), 2);
  assert.equal(none.attacks.updates, 0, "no manager");

  const missing = game({ effects: false });
  missing.frame();
  missing.frame(L | R | START);
  assert.equal(missing.cpu.u8(PAUSE), 2);
  assert.equal(missing.attacks.updates, 0, "not found");
});

test("photo mode ends, the game going on, if the renderer goes", () => {
  const g = game();
  g.frame();
  g.frame(L | R | START);
  assert.equal(g.cpu.u8(PAUSE), 2);
  g.cpu.setU32(0x089cbbe4, 0);
  const seen = g.frame();
  assert.deepEqual(g.calls, ["pause", "unpause"]);
  assert.equal(g.cpu.u8(PAUSE), 4);
  assert.equal(seen.lock, 0);
  g.cpu.setU8(PAUSE, 0);
  assert.equal(g.frame(UP).buttons, UP, "the buttons are the game's again");
});

test("in town it stops the town's update, and leaves the pause byte 0", () => {
  const g = game();
  assert.equal(g.town().ran, TOWN_CALLED.length);
  const first = g.town(L | R | START);
  assert.deepEqual(g.calls, ["pause"]);
  assert.equal(g.cpu.u8(PAUSE), 2);
  assert.equal(first.lock, 1);
  assert.equal(first.ran, 0, "nothing moves, no HUD");
  assert.equal(g.town(0, 255).ran, 0);
  near(g.looks.at(-1)!.target, g.vec(RENDERER + 0x30), "the camera flies");
  assert.notDeepEqual(g.vec(RENDERER + 0x30), TARGET);

  const ended = g.town(START);
  assert.deepEqual(g.calls, ["pause", "unpause"]);
  assert.equal(g.cpu.u8(PAUSE), 0, "nothing in town clears unpause's 4");
  assert.deepEqual(g.vec(RENDERER + 0x20), EYE);
  assert.equal(ended.ran, TOWN_CALLED.length, "the town goes on");
});

test("in town it starts only with the hunter free, and not online", () => {
  // The town's state isn't 0 (its START menu, a talk), paused already, or the buttons locked.
  for (const [at, value] of [
    [TOWN, 12],
    [PAUSE, 1],
    [PAD + 0x17, 1],
  ] as const) {
    const g = game();
    g.town();
    g.cpu.setU8(at, value);
    assert.equal(g.town(L | R | START).ran, TOWN_CALLED.length);
    assert.deepEqual(g.calls, [], `${at.toString(16)}`);
  }

  const g = game({ online: true });
  g.town();
  assert.equal(g.town(L | R | START).ran, TOWN_CALLED.length);
  assert.deepEqual(g.calls, ["pause"]);
  assert.equal(g.cpu.u8(PAUSE), 0);
});

test("a quest's game mode that can't pause stops it; in town, where it's the last quest's end, it's not asked", () => {
  // In a quest (cleared, say): the game's own refusal.
  const q = game({ noPause: true });
  q.frame();
  q.frame(L | R | START);
  assert.equal(q.asked.noPause, 1);
  assert.deepEqual(q.calls, []);
  assert.equal(q.cpu.u8(PAUSE), 0);
  assert.equal(q.frame(L | R).lock, 0);

  // A quest that can pause.
  const free = game();
  free.frame();
  free.frame(L | R | START);
  assert.equal(free.asked.noPause, 1);
  assert.equal(free.cpu.u8(PAUSE), 2);

  // In town after a quest: noPause would refuse, but it isn't asked, and photo mode starts.
  const t = game({ noPause: true });
  t.town();
  const first = t.town(L | R | START);
  assert.equal(t.asked.noPause, 0);
  assert.deepEqual(t.calls, ["pause"]);
  assert.equal(t.cpu.u8(PAUSE), 2);
  assert.equal(first.ran, 0);
  t.town();
  t.town(START);
  assert.deepEqual(t.calls, ["pause", "unpause"]);
  assert.equal(t.cpu.u8(PAUSE), 0);

  // Its START menu entry too.
  const m = game({ noPause: true });
  m.town();
  m.choose(1);
  m.town();
  assert.equal(m.asked.noPause, 0);
  assert.equal(m.cpu.u8(PAUSE), 2);
});

test("in town it starts after the START menu, which leaves unpause's 4 in the byte", () => {
  const g = game();
  g.town();
  g.cpu.setU8(PAUSE, 4); // the menu closed: nothing in town clears it
  g.town();
  assert.equal(g.cpu.u8(PAUSE), 0, "cleared as game_task would");
  assert.equal(g.town(L | R | START).ran, 0, "the town stops");
  assert.deepEqual(g.calls, ["pause"]);
  assert.equal(g.cpu.u8(PAUSE), 2);
});

test("a 4 is left to game_task in a quest, and where the town isn't running", () => {
  const q = game();
  q.frame();
  q.cpu.setU8(PAUSE, 4);
  q.frame(L | R | START);
  assert.equal(q.cpu.u8(PAUSE), 4);
  assert.deepEqual(q.calls, []);

  // The town's frame not seen for a while (a load, the hall's own task): the byte isn't ours.
  const t = game();
  t.town();
  for (let k = 0; k < 3; k++) t.frame(0, 128, 128, false);
  t.cpu.setU8(PAUSE, 4);
  t.frame(L | R | START, 128, 128, false);
  assert.equal(t.cpu.u8(PAUSE), 4);
  assert.deepEqual(t.calls, []);
});

test("the village START menu's Photo mode starts once the menu has closed", () => {
  const g = game();
  g.town();
  // The menu open: the byte 1, the town's state 12.
  g.cpu.setU8(PAUSE, 1);
  g.cpu.setU8(TOWN, 12);
  g.town();
  // Choosing the entry: it runs, and the game closes the menu, unpausing (4).
  g.choose(1);
  g.cpu.setU8(PAUSE, 4);
  for (let k = 0; k < 5; k++) g.town();
  assert.deepEqual(g.calls, [], "the state is still the menu's");
  g.cpu.setU8(TOWN, 0);
  assert.equal(g.town().ran, 0, "photo mode started");
  assert.deepEqual(g.calls, ["pause"]);
  assert.equal(g.cpu.u8(PAUSE), 2);
});

test("photo mode ends if the town's update stops, and a quest's skips nothing there", () => {
  const g = game();
  g.town();
  g.town(L | R | START);
  for (let k = 0; k < 4; k++) g.frame(0, 128, 128, false);
  assert.deepEqual(g.calls, ["pause", "unpause"]);
  assert.equal(g.cpu.u8(PAUSE), 0);

  // The game unpausing by itself there: its 4 goes too, or photo mode couldn't start again.
  const u = game();
  u.town();
  u.town(L | R | START);
  u.cpu.setU8(PAUSE, 4);
  u.town();
  assert.deepEqual(u.calls, ["pause"]);
  assert.equal(u.cpu.u8(PAUSE), 0);

  // Started in a quest, the same calls run (they're only the town's to skip).
  const h = game();
  h.frame();
  h.frame(L | R | START);
  assert.deepEqual(h.calls, ["pause"]);
  assert.equal(h.town().ran, TOWN_CALLED.length);
});

test("the town's calls are found in its update, the town's frame first", () => {
  const base = GAME_TASK;
  const code = Buffer.alloc(0x1000);
  // The signature with a call of its own at each `jal`.
  TOWN_UPDATE_SIGNATURE.forEach((w, k) => {
    code.writeUInt32LE(w >>> 26 === 3 ? jalTo(0x08800000 + k * 4) : w, 0x100 + k * 4);
  });
  const lobby = overlayOf(code, base);
  const found = findTownSites(lobby);
  assert.ok(typeof found !== "string");
  assert.equal(found.calls.length, TOWN_SKIPPED.length);
  assert.equal(found.calls[0]!.call, base + 0x100 + 0x78);
  found.calls.forEach((call, k) => {
    assert.equal(call.call, base + 0x100 + TOWN_SKIPPED[k]!);
    assert.equal(call.target, 0x08800000 + TOWN_SKIPPED[k]!);
    assert.equal(found.targets.readUInt32LE(k * 4), call.target);
  });

  code.writeUInt32LE(0, 0x100);
  assert.match(String(findTownSites(lobby)), /doesn't match/);
});

test("the attacks' effects' update and manager are found in game_task", () => {
  const base = GAME_TASK;
  const update = base + 0x400;
  const code = Buffer.alloc(0x1000);
  EFFECTS_UPDATE_SIGNATURE.forEach((w, k) => code.writeUInt32LE(w, 0x400 + k * 4));
  // The play update's call: `lui v0, 0x09C2; jal update; lw a0, -0x7030(v0)`.
  const call = (at: number, lui = 0x3c0209c2, lw = 0x8c448fd0) => {
    code.writeUInt32LE(lui, at - 4);
    code.writeUInt32LE(jalTo(update), at);
    code.writeUInt32LE(lw, at + 4);
  };
  call(0x104);
  const task = overlayOf(code, base);
  assert.deepEqual(findEffectSites(task), { update, manager: EFFECTS });

  // Calls that don't pass the manager from a global are passed over: one with something else
  // in its delay slot, a load into another register, one from a register the lui didn't set,
  // and one after something other than a lui.
  call(0x204, 0x3c0209c2, 0x00000000);
  call(0x224, 0x3c0209c2, 0x8c458fd0);
  call(0x244, 0x3c0209c2, 0x8c648fd0);
  call(0x264, 0x00000000);
  assert.deepEqual(findEffectSites(overlayOf(code, base)), { update, manager: EFFECTS });

  // Two globals: which is the manager isn't known.
  call(0x284, 0x3c0209c3);
  assert.match(String(findEffectSites(overlayOf(code, base))), /manager isn't where/);
  // No call at all.
  const alone = Buffer.alloc(0x1000);
  EFFECTS_UPDATE_SIGNATURE.forEach((w, k) => alone.writeUInt32LE(w, 0x400 + k * 4));
  assert.match(String(findEffectSites(overlayOf(alone, base))), /manager isn't where/);
  // No update.
  assert.match(String(findEffectSites(overlayOf(Buffer.alloc(0x1000), base))), /doesn't match/);
});

/** Photo mode started in a quest, its panel open. */
function started(options?: Parameters<typeof game>[0]) {
  const g = game(options);
  g.frame();
  g.frame(L | R | START);
  g.frame();
  return g;
}
/** A button pressed for a frame and let go. */
const press = (g: ReturnType<typeof game>, buttons: number) => {
  g.frame(buttons);
  g.frame();
};

/** Photo mode started, the Hunter row on HIDDEN. */
function hidden(options?: Parameters<typeof game>[0]) {
  const g = started(options);
  press(g, R); // Scene
  for (let k = 0; k < 2; k++) press(g, DOWN);
  press(g, RIGHT);
  assert.ok(g.drawn.printed.includes("HIDDEN"));
  g.fillScene();
  return g;
}

test("Hunter: HIDDEN also takes out the particles the hunter made, such as the BBQ Spit's fire", () => {
  const g = hidden();
  const own = [
    g.particle(7, 63),
    g.particle(7, 0),
    g.particle(6, 7),
    g.particle(5, 31),
    // Two in a row in a bucket: the second isn't skipped after the first is taken out.
    g.particle(7, 5),
    g.particle(7, 5),
  ];
  const kept = [
    g.particle(7, 63, { owner: 0x09a37000 }), // another's: a monster's
    g.particle(7, 1, { draw: false }), // not a particle node, whoever made it
    g.particle(7, 2, { emitter: false }), // no emitter yet
    g.particle(7, 3, { vtable: false }), // no vtable: not read through
  ];
  g.frame();
  // The hunter's own node is the blob's stand-in for them; the others are all there is.
  assert.equal(g.scene.seen.length, kept.length + 1, "the stand-in, and the others");
  assert.ok(
    kept.every((n) => g.scene.seen.includes(n)),
    "the others stay",
  );
  assert.equal(
    own.some((n) => g.scene.seen.includes(n)),
    false,
    "the hunter's own are out",
  );

  // Shown again, the game's own lists have them all.
  press(g, LEFT);
  g.fillScene();
  const again = [g.particle(7, 63), g.particle(6, 7), g.particle(5, 31)];
  g.frame();
  assert.deepEqual([...g.scene.seen].sort(), [0x09a31000, ...again].sort());
});

test("a particle is the hunter's only while the hunter is hidden, and where its draw was found", () => {
  // Not hidden: the Camera page's Hunter row is Shown.
  const shown = started();
  shown.fillScene();
  const fire = shown.particle(7, 63);
  shown.frame();
  assert.ok(shown.scene.seen.includes(fire));

  // A layer with no buckets, and a bucket whose list loops, don't stop the frame.
  const odd = hidden();
  odd.cpu.setU32(SCENE + 0x1bc + 6 * 4, 0);
  const fireToo = odd.particle(7, 0);
  const loop = odd.particle(7, 63, { draw: false });
  odd.cpu.setU32(loop + 8, loop);
  odd.frame();
  assert.equal(odd.scene.seen.includes(fireToo), false);
  assert.ok(odd.scene.seen.includes(loop));

  // The particle draw not found: the hunter is hidden, their particles stay.
  const without = hidden({ particles: false });
  const stays = without.particle(7, 63);
  without.frame();
  assert.ok(without.scene.seen.includes(stays));
});

test("the scene's particle draw is found in game_sub", () => {
  const base = 0x09c40000;
  const code = Buffer.alloc(0x1000);
  PARTICLE_DRAW_SIGNATURE.forEach((w, k) => code.writeUInt32LE(w, 0x400 + k * 4));
  assert.equal(findParticleDraw(overlayOf(code, base)), base + 0x400);
  // Another with other offsets (the immediates are masked) is found just the same.
  const other = Buffer.from(code);
  other.writeUInt32LE((PARTICLE_DRAW_SIGNATURE[3]! | 0x24) >>> 0, 0x400 + 12);
  assert.equal(findParticleDraw(overlayOf(other, base)), base + 0x400);
  // Two of them: which isn't known.
  PARTICLE_DRAW_SIGNATURE.forEach((w, k) => code.writeUInt32LE(w, 0x800 + k * 4));
  assert.match(String(findParticleDraw(overlayOf(code, base))), /doesn't match/);
  // None.
  assert.match(String(findParticleDraw(overlayOf(Buffer.alloc(0x1000), base))), /doesn't match/);
});

test("the Camera page: focal length in a lens's stops, and the roll turns the projection", () => {
  const g = started();
  // The game's 50° is a 22 mm lens; right is the next stop longer.
  assert.ok(g.drawn.printed.includes("22 mm"), g.drawn.printed.join("|"));
  press(g, RIGHT);
  assert.ok(Math.abs(g.looks.at(-1)!.fov - 0.803741) < 1e-5, "24 mm");
  press(g, LEFT);
  assert.ok(Math.abs(g.looks.at(-1)!.fov - 1.031098) < 1e-5, "18 mm");
  assert.ok(g.drawn.printed.includes("18 mm"));

  // Roll: the projection's x and y turned about the screen's middle, once look() has built it.
  const P = RENDERER + 0xc00;
  g.cpu.setU32(P, bits(1.5));
  g.cpu.setU32(P + 4, 0);
  g.cpu.setU32(P + 16, 0);
  g.cpu.setU32(P + 20, bits(2.6));
  press(g, DOWN);
  g.cpu.setU32(P, bits(1.5));
  g.cpu.setU32(P + 4, 0);
  g.frame(RIGHT); // +1°
  const s = Math.sin(Math.PI / 180);
  assert.ok(Math.abs(float(g.cpu.u32(P)) - 1.5 * Math.cos(Math.PI / 180)) < 1e-4);
  assert.ok(Math.abs(float(g.cpu.u32(P + 4)) - 1.5 * s * (480 / 272)) < 1e-4);
  assert.ok(g.drawn.printed.includes("+1"));
  assert.equal(g.cpu.u32(RENDERER + 0x10), 0, "the projection is built again each frame");
  // Held, it keeps turning.
  for (let k = 0; k < 20; k++) g.frame(RIGHT);
  assert.ok(g.drawn.printed.includes("+4"), g.drawn.printed.slice(-8).join("|"));

  // L and R turn the pages, round the ends; Scene's first row, Time, is Stopped.
  const turn = (button: number) => {
    g.drawn.printed.length = 0;
    press(g, button);
    return ["Camera", "Scene", "Effect", "Layout"]
      .filter((title) => g.drawn.printed.includes(title))
      .at(-1);
  };
  assert.equal(turn(R), "Scene");
  assert.ok(g.drawn.printed.includes("STOPPED"));
  assert.equal(turn(R), "Effect");
  assert.equal(turn(R), "Layout");
  assert.equal(turn(R), "Camera");
  assert.equal(turn(L), "Layout");
  assert.ok(g.drawn.windows > 0, "the controls' help");
});

/** Photo mode started in a quest (or town) with monsters, the Anchor row chosen. */
function anchoring(inTown = false, gestures = false) {
  const all = game({ monsters: true, gestures });
  const g = inTown ? { ...all, frame: all.town } : all;
  const { cpu } = g;
  const HUNTER = 0x09a31000;
  cpu.setU32(TASK + 0x20, 0x656d6167);
  cpu.setU32(TASK + 0x24, 0x7361745f);
  cpu.setU32(MONSTERS, MONSTER_MANAGER);
  cpu.setU32(QUEST, 0x09b80280);
  cpu.native.set(SPAWN_RECORD, () => RECORD);
  cpu.setU8(CHUNKS + KUT_KU * 0x1d0 + 0x14f, 1);
  const place = (unit: number, at: number[]) => {
    at.forEach((x, k) => cpu.setU32(unit + 0x200 + k * 4, bits(x)));
  };
  /** A unit with two joints, `reach` either side of `high` over where it stands. */
  const pose = (unit: number, at: number[], high: number, reach: number) => {
    place(unit, at);
    const joints = unit + 0x1000;
    cpu.setU32(unit + 0x190, joints);
    cpu.setU32(unit + 0x1a4, 2);
    [-reach, reach].forEach((x, j) =>
      [at[0]! + x, at[1]! + high, at[2]!].forEach((v, k) =>
        cpu.setU32(joints + j * 0x250 + 0xd0 + 48 + k * 4, bits(v)),
      ),
    );
  };
  cpu.setU16(HUNTER + 0x29a, AREA);
  pose(HUNTER, [0, 0, 0], 90, 80);
  const unit = (slot: number) => 0x09ba0000 + slot * 0x2000;
  /** A monster in a slot of the manager's. */
  const monster = (slot: number, type: number, at: number[], { area = AREA, hp = 500 } = {}) => {
    const m = unit(slot);
    cpu.setU32(MONSTER_MANAGER + 0x1220 + slot * 4, m);
    cpu.setU32(m + 4, 3);
    cpu.setU8(m + 0x1e8, type);
    cpu.setU8(m + 0x1e9, 1);
    cpu.setU16(m + 0x29a, area);
    cpu.setU16(m + 0x2e4, hp);
    pose(m, at, 200, 400);
    return m;
  };
  const open = () => {
    g.frame();
    g.frame(L | R | START);
    g.frame();
    for (let k = 0; k < 3; k++) press(g, DOWN);
  };
  /** The row's value as last drawn. */
  const value = () => {
    g.drawn.printed.length = 0;
    g.frame();
    return g.drawn.printed.find((t) => /^(OFF|HUNTER|TARGET \d+)$/.test(t));
  };
  /** A frame of the game's, `move` being what it does, with photo mode's Next frame row chosen. */
  const run = (move: () => void) => {
    all.frame(RIGHT, 128, 128, false);
    assert.equal(cpu.u8(PAUSE), 0);
    move();
    all.hud();
    all.frame();
  };
  const last = () => g.looks.at(-1)!;
  const away = () => last().eye.map((x, k) => x - last().target[k]!);
  return { ...g, HUNTER, pose, monster, unit, open, value, run, last, away };
}

test("Anchor is on the hunter or a large monster there, framed by how far it reaches", () => {
  const g = anchoring();
  g.monster(0, SMALL, [50, 0, 50]);
  g.monster(1, KUT_KU, [1000, 0, 0]);
  g.monster(2, KUT_KU, [3000, 0, 0], { area: AREA + 1 });
  g.monster(5, KUT_KU, [0, 0, 2000], { hp: 0 }); // slain, and still there
  g.open();
  assert.equal(g.value(), "OFF");
  press(g, RIGHT);
  assert.equal(g.value(), "HUNTER");
  near(g.last().target, [0, 90, 0], "the middle of their joints");
  const close = distance(g.last().eye, g.last().target);
  press(g, RIGHT);
  assert.equal(g.value(), "TARGET 1");
  near(g.last().target, [1000, 200, 0]);
  const far = distance(g.last().eye, g.last().target);
  assert.ok(close > 150 && far > close * 2, `${close}, ${far}`);
  assert.ok(g.away()[2]! > 0 && g.away()[1]! > 0, "from the side it was on");
  press(g, RIGHT);
  assert.equal(g.value(), "TARGET 2");
  near(g.last().target, [0, 200, 2000]);
  press(g, RIGHT);
  assert.equal(g.value(), "TARGET 2", "neither a small one nor one elsewhere");

  // Off leaves the camera where it is, the stick moving it along the ground again.
  for (let k = 0; k < 3; k++) press(g, LEFT);
  assert.equal(g.value(), "OFF");
  const { target } = g.last();
  near(target, [0, 90, 0]);
  g.frame(0, 255, 128);
  assert.ok(distance(g.last().target, target) > 1);
});

test("anchored, the stick turns the camera round its target with the panel shown, and the help says so", () => {
  const g = anchoring();
  const help: string[] = [];
  g.cpu.native.set(WINDOW, (c) => {
    let text = "";
    for (let a = c.reg[6]! >>> 0; c.u8(a); a++) text += String.fromCharCode(c.u8(a));
    help.push(text);
    return 0;
  });
  g.open();
  assert.match(help.at(-1)!, /Move/);
  press(g, RIGHT);
  assert.match(help.at(-1)!, /Rotate/);
  const d = distance(g.last().eye, g.last().target);
  const before = g.away();
  for (let k = 0; k < 10; k++) g.frame(0, 255, 128);
  near(g.last().target, [0, 90, 0], "it looks at the same place");
  assert.ok(Math.abs(distance(g.last().eye, g.last().target) - d) < 0.5, "as far off");
  assert.ok(g.away()[0]! < before[0]! - 50, "turned, the way the D-pad's right does");
  const up = g.away()[1]!;
  for (let k = 0; k < 5; k++) g.frame(0, 128, 0);
  assert.ok(g.away()[1]! < up, "up looks up");
  // △ and × shift what it looks at, which stays shifted as the target moves.
  for (let k = 0; k < 3; k++) g.frame(0x1000);
  const high = g.last().target[1]!;
  assert.ok(high > 95);
  press(g, R);
  press(g, DOWN); // Next frame
  g.run(() => g.pose(g.HUNTER, [30, 0, 0], 90, 80));
  near(g.last().target, [30, high, 0]);

  // Reset camera lets go, and the camera is back where it began.
  press(g, L);
  press(g, DOWN);
  press(g, RIGHT);
  assert.match(help.at(-1)!, /Move/);
  near(g.last().eye, EYE);
  near(g.last().target, TARGET);
});

test("the camera stays with its target as Time runs, and lets go where it is once that's gone", () => {
  const begin = () => {
    const g = anchoring();
    const m = g.monster(1, KUT_KU, [1000, 0, 0]);
    g.monster(2, KUT_KU, [3000, 0, 0]);
    g.open();
    press(g, RIGHT);
    press(g, RIGHT);
    press(g, R);
    press(g, DOWN); // Next frame
    return { ...g, m };
  };
  const g = begin();
  const away = g.away();
  g.run(() => g.pose(g.m, [1040, 0, -20], 200, 400));
  near(g.last().target, [1040, 200, -20]);
  near(g.away(), away, "the same angle and distance");
  // A bow of its body moves the picture slowly.
  g.run(() => g.pose(g.m, [1040, 0, -20], 100, 400));
  assert.ok(g.last().target[1]! > 185 && g.last().target[1]! < 199);

  const gone: [string, (g: ReturnType<typeof begin>) => void][] = [
    ["another area", (b) => b.cpu.setU16(b.m + 0x29a, AREA + 1)],
    ["taken away", (b) => b.cpu.setU8(b.m + 0x1d4, 3)],
    ["its slot empty", (b) => b.cpu.setU32(MONSTER_MANAGER + 0x1224, 0)],
    ["not active", (b) => b.cpu.setU32(b.m + 4, 2)],
    ["elsewhere at once", (b) => b.pose(b.m, [5000, 0, 0], 200, 400)],
    ["the manager gone", (b) => b.cpu.setU32(MONSTERS, 0)],
  ];
  for (const [why, go] of gone) {
    const b = begin();
    const { eye, target } = b.last();
    b.run(() => go(b));
    near(b.last().eye, eye, why);
    near(b.last().target, target, why);
    // Free: it doesn't come back to it, and the row says so.
    b.run(() => b.monster(1, KUT_KU, [1200, 0, 0]));
    near(b.last().target, target, why);
    press(b, L);
    assert.equal(b.value(), "OFF", why);
  }

  // The next monster of a repeat hunt is in the same body: slain, then alive.
  const r = begin();
  r.run(() => r.cpu.setU16(r.m + 0x2e4, 0));
  r.run(() => r.pose(r.m, [1010, 0, 0], 200, 400));
  near([r.last().target[0]!], [1010], "slain, it's still the target");
  const { target } = r.last();
  r.run(() => r.monster(1, KUT_KU, [1100, 0, 0]));
  near(r.last().target, target);
  // Captured, it has its health left.
  const c = begin();
  c.run(() => c.cpu.setU16(RECORD + 0x2e, 8));
  c.run(() => c.pose(c.m, [1010, 0, 0], 200, 400));
  near([c.last().target[0]!], [1010], "captured, it's still the target");
  const at = c.last().target;
  c.run(() => {
    c.cpu.setU16(RECORD + 0x2e, 1);
    c.pose(c.m, [1100, 0, 0], 200, 400);
  });
  near(c.last().target, at);
});

test("a target under the ground keeps the camera over it", () => {
  const g = anchoring();
  const DIABLOS = 14;
  g.cpu.setU8(CHUNKS + DIABLOS * 0x1d0 + 0x14f, 1);
  const m = g.monster(1, DIABLOS, [1000, 0, 0]);
  g.open();
  press(g, RIGHT);
  press(g, RIGHT);
  press(g, R);
  press(g, DOWN);
  g.run(() => {
    g.cpu.setU8(m + 0x280, 4);
    g.pose(m, [1000, -900, 0], 0, 400);
  });
  for (let k = 0; k < 60; k++) g.run(() => {});
  assert.ok(g.last().target[1]! >= 0 && g.last().target[1]! < 5, `${g.last().target}`);
});

test("a diving target keeps the camera over the surface, in the air by its posture or not", () => {
  const g = anchoring();
  const CEPHADROME = 8;
  g.cpu.setU8(CHUNKS + CEPHADROME * 0x1d0 + 0x14f, 1);
  // Caught as it goes in, it's framed on the sand.
  const m = g.monster(1, CEPHADROME, [1000, -300, 0]);
  g.cpu.setU8(m + 0x280, 2);
  g.cpu.setU32(m + 0x2a0, bits(50));
  g.open();
  press(g, RIGHT);
  press(g, RIGHT);
  near(g.last().target, [1000, 250, 0]);
  press(g, R);
  press(g, DOWN); // Next frame
  // As traced: a Cephadrome goes in in posture 2, a Diablos is 1000 under with posture 4 at once.
  for (const [posture, y] of [
    [4, -950],
    [2, 50],
    [2, -300],
    [4, -400],
    [0, 50],
  ] as const) {
    g.cpu.setU8(m + 0x280, posture);
    g.run(() => g.pose(m, [1030, y, 0], 200, 400));
    near(g.last().target, [1030, 250, 0], `posture ${posture}`);
  }
  // Landing from high up, it goes down with it.
  g.cpu.setU8(m + 0x280, 2);
  for (let k = 0; k < 20; k++) g.run(() => g.pose(m, [1030, 950, 0], 200, 400));
  near(g.last().target, [1030, 1150, 0]);
  g.cpu.setU8(m + 0x280, 0);
  for (let k = 0; k < 20; k++) g.run(() => g.pose(m, [1030, 50, 0], 200, 400));
  near(g.last().target, [1030, 250, 0]);
});

test("a target far down whose surface the game doesn't keep is where it is", () => {
  const g = anchoring();
  g.monster(1, KUT_KU, [1000, -4870, 0]);
  g.open();
  press(g, RIGHT);
  press(g, RIGHT);
  near(g.last().target, [1000, -4670, 0]);
});

test("an anchored hunter carted to another area is let go", () => {
  const g = anchoring();
  g.open();
  press(g, RIGHT);
  press(g, R);
  press(g, DOWN); // Next frame
  const { target } = g.last();
  g.run(() => {
    g.cpu.setU16(g.HUNTER + 0x29a, AREA + 1);
    g.pose(g.HUNTER, [300, 0, 0], 90, 80);
  });
  near(g.last().target, target);
});

test("a wide lens doesn't frame a target from inside it", () => {
  const g = anchoring();
  g.monster(1, KUT_KU, [1000, 0, 0]); // its joints reach 400
  g.open();
  for (let k = 0; k < 3; k++) press(g, UP); // Focal length
  for (let k = 0; k < 4; k++) press(g, LEFT); // the widest, 10 mm
  for (let k = 0; k < 3; k++) press(g, DOWN);
  press(g, RIGHT);
  press(g, RIGHT);
  const d = distance(g.last().eye, g.last().target);
  assert.ok(d > 519, `${d} at ${g.last().fov}`);
});

test("a tall target is framed by its height", () => {
  const g = anchoring();
  const m = g.monster(1, KUT_KU, [1000, 0, 0]);
  const joints = m + 0x1000;
  // One joint 600 over the middle, one as far under.
  [0, 1200].forEach((y, j) =>
    [1000, y, 0].forEach((v, k) => g.cpu.setU32(joints + j * 0x250 + 0xd0 + 48 + k * 4, bits(v))),
  );
  g.open();
  press(g, RIGHT);
  press(g, RIGHT);
  const d = distance(g.last().eye, g.last().target);
  assert.ok(Math.abs(600 / (d * Math.tan(FOV / 2)) - 0.8) < 0.01, `${d}`);
});

test("anchored on a hunter making a Gesture, the framing doesn't go to the game's own pose", () => {
  const g = anchoring(false, true);
  g.open();
  press(g, RIGHT);
  press(g, R);
  for (let k = 0; k < 3; k++) press(g, DOWN);
  press(g, RIGHT); // Gesture: Wave
  for (let k = 0; k < 2; k++) press(g, UP); // Next frame
  g.run(() => g.pose(g.HUNTER, [30, 0, 0], 300, 80));
  near(g.last().target, [30, 90, 0], "with them, as they were framed");
  for (let k = 0; k < 2; k++) press(g, DOWN);
  press(g, LEFT); // Gesture: Off
  for (let k = 0; k < 2; k++) press(g, UP);
  g.run(() => {});
  assert.ok(g.last().target[1]! > 100, "then to their own");
});

test("in town Anchor is the hunter's alone, and follows them in the camera's place of the frame", () => {
  const g = anchoring(true);
  g.monster(1, KUT_KU, [1000, 0, 0]);
  g.open();
  press(g, RIGHT);
  press(g, RIGHT);
  assert.equal(g.value(), "HUNTER");
  press(g, R);
  press(g, DOWN);
  g.cpu.native.set(TOWN_CALLED[1]!, () => (g.pose(g.HUNTER, [25, 0, 0], 90, 80), 0));
  g.frame(RIGHT);
  near(g.vec(RENDERER + 0x30), [25, 90, 0]);
  g.frame(START);
  assert.deepEqual(g.calls, ["pause", "unpause"]);
});

test("where the monsters weren't found, Anchor has the hunter", () => {
  const g = started();
  for (let k = 0; k < 3; k++) press(g, DOWN);
  press(g, RIGHT);
  press(g, RIGHT);
  g.drawn.printed.length = 0;
  g.frame();
  assert.ok(g.drawn.printed.includes("HUNTER"));
  // Ended with the game stopped throughout, the camera is the game's to the bit.
  g.frame(START);
  assert.deepEqual(g.vec(RENDERER + 0x20), EYE);
  assert.deepEqual(g.vec(RENDERER + 0xb50), TARGET);
});

test("Time and Next frame: a frame on, or the game slowed, with the camera kept", () => {
  const g = started();
  press(g, R); // Scene
  press(g, DOWN); // Next frame
  const eye = g.looks.at(-1)!.eye;
  assert.equal(g.photoHeld(), 1, "held");
  // Right: the pad read lets the quest's frame run (the byte 0), hook 0 stops it again.
  g.frame(RIGHT, 128, 128, false);
  assert.equal(g.cpu.u8(PAUSE), 0, "the game's frame runs");
  // The game's own camera update moves it meanwhile.
  g.cpu.setU32(RENDERER + 0x20, bits(9999));
  assert.equal(g.photoHeld(), 0, "let run, from the pad read on: hooks before photo mode's see it");
  g.hud();
  assert.equal(g.cpu.u8(PAUSE), 2);
  assert.equal(g.photoHeld(), 0, "and after, with the byte back at 2");
  near(g.vec(RENDERER + 0x20), eye, "the camera back where the player has it");
  // One frame for one press.
  g.frame();
  g.hud();
  assert.equal(g.cpu.u8(PAUSE), 2);
  assert.equal(g.photoHeld(), 1, "held again");

  // 1/2: every other frame runs.
  press(g, UP);
  press(g, RIGHT);
  press(g, RIGHT);
  press(g, RIGHT);
  assert.ok(g.drawn.printed.includes("1/2"));
  let ran = 0;
  for (let k = 0; k < 8; k++) {
    g.frame(0, 128, 128, false);
    if (g.cpu.u8(PAUSE) === 0) ran++;
    g.hud();
  }
  assert.equal(ran, 4);

  // A frame let run that was the quest's last (no quest frame after it): photo mode ends, with the
  // game's unpause, and its 4 cleared, as game_task isn't there to.
  const q = started();
  press(q, R);
  press(q, DOWN);
  q.frame(RIGHT, 128, 128, false);
  for (let k = 0; k < 4; k++) q.frame(0, 128, 128, false);
  assert.deepEqual(q.calls, ["pause", "unpause"]);
  assert.equal(q.cpu.u8(PAUSE), 0);

  // START ends it mid-frame: the game's unpause, the field of view back, and the camera left to the
  // game's own update, as the frames it ran may have moved the hunter.
  for (let k = 0; k < 3; k++) g.frame(0, 255);
  const flown = g.looks.at(-1)!.eye;
  assert.ok(distance(flown, EYE) > 1);
  g.frame(START);
  assert.deepEqual(g.calls, ["pause", "unpause"]);
  assert.equal(g.photoHeld(), 0, "photo mode over");
  near(g.vec(RENDERER + 0x20), flown, "not put back where it was");
  assert.equal(g.looks.at(-1)!.fov, float(bits(FOV)));
});

test("a frame Time lets run that pauses or unpauses the game itself ends photo mode, the byte the game's", () => {
  for (const own of [1, 4]) {
    const g = started();
    press(g, R); // Scene
    press(g, DOWN); // Next frame
    g.frame(RIGHT, 128, 128, false);
    assert.equal(g.cpu.u8(PAUSE), 0);
    g.cpu.setU8(PAUSE, own); // the game's own pause, or its unpause, in that frame
    g.hud();
    assert.equal(g.cpu.u8(PAUSE), own, "not overwritten");
    g.frame();
    assert.deepEqual(g.calls, ["pause"], "ended without photo mode's unpause");
    assert.equal(g.cpu.u8(PAUSE), own, "the game's to clear");
  }
});

test("a D-pad held while the panel was hidden doesn't repeat when it's shown again", () => {
  const g = started();
  press(g, DOWN); // Roll
  for (let k = 0; k < 20; k++) g.frame(RIGHT); // repeating
  g.frame(SELECT | RIGHT); // hidden: the D-pad turns the camera
  for (let k = 0; k < 20; k++) g.frame(RIGHT);
  const roll = () => g.drawn.printed.filter((t) => /^[+-]\d+$/.test(t)).at(-1);
  g.frame(SELECT | RIGHT); // shown, RIGHT still held
  const shown = roll();
  assert.ok(shown);
  for (let k = 0; k < 6; k++) g.frame(RIGHT);
  assert.equal(roll(), shown, "the hold counts afresh: no repeat yet");
});

/** The hunter with an animator: what each of its steps was given, and the game's own state to compare. */
function gesturing(inTown = false) {
  const all = game({ gestures: true });
  const g = inTown ? { ...all, frame: all.town } : all;
  const { cpu } = g;
  const HUNTER = 0x09a31000;
  const BONES = 0x09a60000;
  cpu.setU32(HUNTER + 0x190, BONES);
  cpu.setU32(HUNTER + 0x1a4, 21);
  cpu.setU32(HUNTER + 0x324, 63 | (163 << 16));
  cpu.setU32(HUNTER + 0x614, 0x584);
  cpu.setU32(HUNTER + 0x68c, 0x1234);
  cpu.setU32(HUNTER + 0x200, bits(100));
  for (let k = 0; k < 21 * 0x250; k += 4) cpu.setU32(BONES + k, k);
  const state = () => {
    const words = [0x90, 0x9c, 0xbc, 0x200, 0x324, 0x32c, 0x334, 0x614, 0x68c, 0x69c, 0x700];
    return [
      ...words.map((at) => cpu.u32(HUNTER + at)),
      ...Array.from({ length: (21 * 0x250) / 4 }, (_, k) => cpu.u32(BONES + k * 4)),
      ...Array.from({ length: (7 * 0x250) / 4 }, (_, k) => cpu.u32(0x09a70000 + k * 4)),
    ];
  };
  /** Each step: the motion it ran, and whether it loaded it. */
  const steps: { motion: number; loaded: boolean; speed: number }[] = [];
  const places: number[] = [];
  // As the game's: a motion of 3 steps, which only Wave (620) loops, moving the hunter 5 a step.
  cpu.native.set(ANIMATE, (c) => {
    const motion = c.u32(HUNTER + 0x324) & 0xffff;
    const loaded = (c.u32(HUNTER + 0x614) & 0x180) === 0;
    c.setU32(HUNTER + 0x614, c.u32(HUNTER + 0x614) | 0x180);
    const frame = loaded ? 0 : float(c.u32(HUNTER + 0x90)) + 2;
    c.setU32(HUNTER + 0x9c, bits(6));
    c.setU32(HUNTER + 0xbc, motion === 620 ? 3 : 1);
    c.setU32(HUNTER + 0x90, bits(motion === 620 ? frame % 6 : Math.min(frame, 6)));
    c.setU32(HUNTER + 0x200, bits(float(c.u32(HUNTER + 0x200)) + 5));
    steps.push({ motion, loaded, speed: float(c.u32(HUNTER + 0x69c)) });
    return 0;
  });
  cpu.native.set(SKELETON, (c) => {
    places.push(float(c.u32(HUNTER + 0x200)));
    for (let k = 0; k < 21; k++) c.setU32(BONES + k * 0x250 + 0xd0, 0xdead);
    return 0;
  });
  // The hanging parts: their swing, in the hunter, and their skeleton, each moved on from where it is.
  const ARMOR = 0x09a70000;
  cpu.setU32(HUNTER + 0xb20, ARMOR);
  cpu.setU32(HUNTER + 0xb34, 7);
  for (let k = 0; k < 7 * 0x250; k += 4) cpu.setU32(ARMOR + k, k);
  cpu.setU32(HUNTER + 4, 3);
  cpu.setU32(HUNTER + 0x410, 0x200);
  cpu.setU32(HUNTER + 0x700, 1000);
  const swings: number[] = [];
  const last = ARMOR + 6 * 0x250 + 0x100;
  cpu.native.set(HANGING, (c) => {
    for (const at of [HUNTER + 0x700, last]) c.setU32(at, c.u32(at) + 1);
    swings.push(c.u32(HUNTER + 0x700));
    assert.equal(c.u32(last) - 6 * 0x250 - 0x100, swings.at(-1)! - 1000, "both the gesture's");
    return 0;
  });
  const before = state();
  g.frame();
  g.frame(L | R | START);
  g.frame();
  press(g, R); // Scene
  for (let k = 0; k < 3; k++) press(g, DOWN);
  /** A pad read with no frame of the quest's or the town's after it. */
  const padOnly = () => all.frame(0, 128, 128, false);
  return { ...g, padOnly, state, before, steps, places, swings };
}

test("Gesture has the hunter make one over and over with the game stopped, and leaves nothing behind", () => {
  const g = gesturing();
  assert.ok(g.drawn.printed.includes("OFF"));
  assert.equal(g.steps.length, 0);
  press(g, RIGHT);
  assert.ok(g.drawn.printed.includes("Wave"));
  for (let k = 0; k < 9; k++) g.frame();
  assert.ok(g.steps.every((s) => s.motion === 620));
  assert.equal(g.steps.filter((s) => s.loaded).length, 1, "it loops by itself");
  assert.equal(float(g.state()[3]!), 100, "the hunter hasn't moved");
  assert.ok(g.places.at(-1)! > g.places[0]!, "but for the pose");
  // Between its steps only the bones are the gesture's: what looks at the hunter's motion (the
  // village's ghosts, which send it) or sets its speed (Quick Sheathe) has the game's.
  assert.deepEqual(g.state().slice(0, 11), g.before.slice(0, 11));
  assert.notDeepEqual(g.state().slice(11), g.before.slice(11));
  g.cpu.setU32(0x09a31000 + 0x69c, bits(1.3));
  g.frame();
  assert.equal(g.steps.at(-1)!.speed, 1, "nor does theirs reach the gesture");
  g.cpu.setU32(0x09a31000 + 0x69c, g.before[9]!);

  // Bow plays once: started again each time it's over.
  g.steps.length = 0;
  press(g, RIGHT);
  for (let k = 0; k < 11; k++) g.frame();
  assert.ok(g.steps.every((s) => s.motion === 621));
  assert.ok(g.steps.filter((s) => s.loaded).length >= 3);

  // The hanging parts swing for the gesture from where they were, apart from the game's.
  assert.equal(g.swings.at(-1), 1000 + g.swings.length);
  press(g, LEFT);
  press(g, LEFT);
  assert.deepEqual(g.state(), g.before, "Off");
  g.steps.length = 0;
  g.frame();
  assert.equal(g.steps.length, 0);

  press(g, RIGHT);
  assert.notDeepEqual(g.state(), g.before);
  g.frame(START);
  assert.deepEqual(g.state(), g.before, "and as photo mode ends");
});

test("a frame Time lets run has the hunter as the game left them, the gesture after it", () => {
  const g = gesturing();
  press(g, RIGHT);
  for (let k = 0; k < 2; k++) press(g, UP); // Next frame
  g.frame(RIGHT, 128, 128, false);
  assert.equal(g.cpu.u8(PAUSE), 0);
  assert.deepEqual(g.state(), g.before);
  g.steps.length = 0;
  // The quest's frame a pad read late: the hunter stays the game's until it has run.
  g.frame(0, 128, 128, false);
  assert.equal(g.cpu.u8(PAUSE), 0);
  assert.deepEqual(g.state(), g.before);
  assert.equal(g.steps.length, 0);
  g.hud();
  assert.deepEqual(
    g.steps,
    [{ motion: 620, loaded: false, speed: 1 }],
    "it goes on from where it was",
  );
  assert.notDeepEqual(g.state(), g.before);
});

test("a new armor skeleton is taken afresh, the old one's memory left alone", () => {
  const g = gesturing();
  const HUNTER = 0x09a31000;
  const [OLD, NEW] = [0x09a70000, 0x09a80000];
  const words = (at: number) => Array.from({ length: 0x250 / 4 }, (_, k) => g.cpu.u32(at + k * 4));
  press(g, RIGHT);
  for (let k = 0; k < 2; k++) press(g, UP); // Next frame
  // The frame let run loads other armor, and what was the old one's is another's.
  g.frame(RIGHT, 128, 128, false);
  g.cpu.setU32(HUNTER + 0xb20, NEW);
  for (let k = 0; k < 7 * 0x250; k += 4) {
    g.cpu.setU32(NEW + k, k);
    g.cpu.setU32(OLD + k, 0x5a5a);
  }
  g.cpu.native.set(HANGING, (c) => (c.setU32(NEW, 0xbeef), 0));
  g.hud();
  g.frame();
  assert.equal(g.cpu.u32(NEW), 0xbeef);
  g.frame(START);
  assert.equal(g.cpu.u32(NEW), 0, "the new one is put back");
  assert.ok(words(OLD).every((w) => w === 0x5a5a));
});

test("hanging parts wait while the hunter isn't drawn, and swing once they are", () => {
  const g = gesturing();
  g.cpu.setU32(0x09a31004, 1);
  press(g, RIGHT);
  assert.equal(g.swings.length, 0);
  g.cpu.setU32(0x09a31004, 3);
  g.frame();
  assert.equal(g.swings.length, 1);
  g.frame(START);
  assert.deepEqual(g.state(), g.before);
});

test("another hunter in the first one's place: the first gets their pose back", () => {
  const g = gesturing();
  press(g, RIGHT);
  assert.notDeepEqual(g.state(), g.before);
  g.cpu.setU32(HUD + 0x530, 0x09a90000);
  g.cpu.setU32(0x09a90000 + 0x190, 0x09aa0000);
  g.cpu.setU32(0x09a90000 + 0x1a4, 21);
  g.cpu.native.set(ANIMATE, () => 0);
  g.cpu.native.set(SKELETON, () => 0);
  g.frame();
  assert.deepEqual(g.state(), g.before);
});

test("in town the gesture is a step a frame of the town's, and none once it has gone", () => {
  const g = gesturing(true);
  press(g, RIGHT);
  g.steps.length = 0;
  g.frame();
  g.frame();
  assert.deepEqual(
    g.steps.map((s) => s.motion),
    [620, 620],
  );
  const loaded = g.state();
  g.padOnly();
  assert.equal(g.steps.length, 2);
  assert.deepEqual(g.state(), loaded);
  press(g, LEFT);
  assert.deepEqual(g.state(), g.before, "Off");
  press(g, RIGHT);
  assert.notDeepEqual(g.state(), g.before);
  g.frame(START);
  assert.deepEqual(g.state(), g.before, "and as photo mode ends");
});

test("once the quest's frames stop, the hunter's memory, which may be another's, is left alone", () => {
  const g = gesturing();
  press(g, RIGHT);
  g.steps.length = 0;
  const loaded = g.state(); // what's there now
  for (let k = 0; k < 3; k++) g.frame(0, 128, 128, false);
  assert.equal(g.steps.length, 0);
  g.frame(START, 128, 128, false);
  assert.deepEqual(g.state(), loaded);
});

test("without the hunter's animator Gesture isn't on the page", () => {
  const g = started();
  press(g, R); // Scene
  for (let k = 0; k < 3; k++) press(g, DOWN); // past Hunter, round to Time
  press(g, RIGHT);
  assert.ok(g.drawn.printed.includes("1/8"));
});

test("in town a frame let run runs all but the camera's and the HUD's calls", () => {
  const g = game();
  g.town();
  g.town(L | R | START);
  g.town();
  g.town(R);
  g.town();
  g.town(DOWN);
  g.town();
  assert.equal(g.town(RIGHT).ran, TOWN_CALLED.length - 4);
  assert.equal(g.town().ran, 0);
  assert.equal(g.cpu.u8(PAUSE), 2, "the town doesn't need the byte");
});

test("the filters go round, and each colours the picture from black to white its own way", () => {
  const g = started();
  for (let k = 0; k < 2; k++) press(g, R); // Effect
  /** The palettes a frame's tone passes load, a list of 0xAABBGGRR each. */
  const palettes = () => {
    g.scene.commands.length = 0;
    g.frame();
    const out: number[][] = [];
    let at = 0;
    for (const c of g.scene.commands) {
      if (c >>> 24 === 0xb0) at = c & 0xffffff;
      if (c >>> 24 === 0xb1) at |= (c & 0xf0000) << 8;
      if (c >>> 24 === 0xc4)
        out.push(
          Array.from({ length: (c & 0xff) * 8 }, (_, k) =>
            g.cpu.u32(((at | 0x40000000) >>> 0) + k * 4),
          ),
        );
    }
    return out;
  };
  /** The colours black and white come out as, 0xRRGGBB. */
  const ends = () => {
    const p = palettes();
    return [0, -1].map((k) => {
      const v = p.reduce((sum, one) => sum | (one.at(k)! & 0xffffff), 0);
      return (((v & 0xff) << 16) | (v & 0xff00) | (v >>> 16)).toString(16).padStart(6, "0");
    });
  };
  const BLOOD_WHITE = "fee3c9";
  const seen: Record<string, string[]> = {};
  const NAMES = [
    ...["WARM", "GOLDEN", "COOL", "MOONLIT", "CINEMA", "FADED", "VINTAGE"],
    ...["MONO", "SEPIA", "NOIR", "INK", "CYAN", "BLOOD"],
  ];
  for (const name of NAMES) {
    press(g, RIGHT);
    g.drawn.printed.length = 0;
    g.frame();
    assert.ok(g.drawn.printed.includes(name), name);
    seen[name] = ends();
  }
  assert.deepEqual(seen.WARM, ["050000", "ffffdb"]);
  assert.deepEqual(seen.GOLDEN, ["0a0308", "ffeda8"]);
  assert.deepEqual(seen.MOONLIT, ["000312", "a8ccf5"]);
  // By red's top 3 bits, white is a hair under the last colour (0xf2f6ee and 0xffe9cf).
  assert.equal(seen.CYAN![1], "eef4ed");
  assert.equal(seen.BLOOD![1], BLOOD_WHITE);
  assert.equal(new Set(Object.values(seen).map(String)).size >= NAMES.length - 1, true);
  press(g, RIGHT); // round to Normal
  assert.equal(palettes().length, 0);
  press(g, LEFT); // and back to Blood
  assert.equal(ends()[1], BLOOD_WHITE);
});

test("the Effect page draws its looks into the scene, and Hunter hides the hunter", () => {
  const g = started();
  assert.equal(g.scene.looks, 0, "nothing while every look is off");
  assert.ok(g.scene.hunter > 0);
  for (let k = 0; k < 2; k++) press(g, R); // Effect
  press(g, RIGHT); // Filter: Warm
  g.cpu.setU32(LISTS + 4, 0); // the swap cleared buffer 0: this frame's list draws into 1
  g.scene.commands.length = 0;
  g.frame();
  assert.ok(g.scene.looks > 0, "drawn last in layer 9");
  const cmds = g.scene.commands;
  const has = (op: number, v?: number) =>
    cmds.some((c) => c >>> 24 === op && (v === undefined || (c & 0xffffff) === v));
  assert.ok(has(0xc3, 6), "the frame buffer as a 16-bit indexed texture");
  assert.ok(has(0xa0, 0x044000) && has(0xa8, 0x040000 | 512), "the one the list will draw into");
  assert.equal(cmds.filter((c) => c >>> 24 === 0x04).length, 3, "a pass a channel");
  assert.ok(has(0xe8, 0xffff00) && has(0xe9, 0xff), "one channel at a time, the stencil kept");
  assert.ok(has(0xc5, 3 | (0 << 2) | (0x1f << 8)));

  // Mono: one pass, of red's top bits and green's.
  for (let k = 0; k < 7; k++) press(g, RIGHT);
  g.scene.commands.length = 0;
  g.frame();
  assert.equal(g.scene.commands.filter((c) => c >>> 24 === 0x04).length, 1);
  assert.ok(g.scene.commands.some((c) => c === ((0xc5 << 24) | 3 | (2 << 2) | (0xff << 8)) >>> 0));

  // Vignette, grain and bars add their sprites; the state is put back at the end.
  press(g, DOWN);
  for (const _ of [0, 1, 2]) press(g, DOWN);
  press(g, RIGHT); // vignette 1
  press(g, DOWN);
  press(g, RIGHT); // grain 1
  press(g, R); // Layout
  press(g, RIGHT); // Frame: 2.39:1
  assert.ok(g.drawn.printed.includes("2.39:1"));
  g.scene.commands.length = 0;
  g.frame();
  assert.equal(g.scene.commands.filter((c) => c >>> 24 === 0x04).length, 1 + 1 + 2 + 1);
  assert.equal(g.scene.commands.at(-1), ((0xe1 << 24) | 0xffffff) >>> 0);
  assert.equal(g.cpu.u32(GE_LIST) >= COMMANDS, true);

  // Scene page, Hunter: Hidden; the hunter's draw runs, its call and primitive made NOPs, its
  // state kept, the ghosts' crowd after it kept; shown again, nothing is taken back.
  for (let k = 0; k < 2; k++) press(g, R);
  for (let k = 0; k < 2; k++) press(g, DOWN);
  press(g, RIGHT);
  assert.ok(g.drawn.printed.includes("HIDDEN"));
  g.fillScene();
  g.scene.crowd = true;
  g.scene.hunterCommands.length = 0;
  g.frame();
  assert.deepEqual(
    g.scene.hunterCommands.map((w) => w >>> 24),
    [0x12, 0, 0, 0x04],
    "hidden, even with the scene kept from frame to frame",
  );
  g.scene.crowd = false;
  g.scene.hunterCommands.length = 0;
  g.frame();
  assert.deepEqual(
    g.scene.hunterCommands.map((w) => w >>> 24),
    [0x12, 0, 0],
    "no crowd: all of it",
  );
  press(g, LEFT);
  g.scene.hunterCommands.length = 0;
  g.frame();
  assert.deepEqual(
    g.scene.hunterCommands.map((w) => w >>> 24),
    [0x12, 0x0a, 0x04],
    "shown again",
  );

  // Ended, nothing of ours is drawn.
  g.frame(START);
  g.scene.commands.length = 0;
  const looks = g.scene.looks;
  g.frame();
  assert.equal(g.scene.looks, looks);
});

test("the gear card lists what the hunter is drawn in, in a corner inside the bars", () => {
  const g = started({ card: true });
  const { cpu } = g;
  const NAMES = 0x09a72000;
  const put = (at: number, text: string) => {
    [...Buffer.from(`${text}\0`)].forEach((b, k) => cpu.setU8(at + k, b));
  };
  /** The pieces' names say which getter was asked for which ID. */
  const getters = ["legs", "head", "chest", "arms", "waist", "melee", "ranged"] as const;
  getters.forEach((part, k) =>
    cpu.native.set(CARD_EXTERNS[`rf_wardrobe_${part}_name`], (c) => {
      put(NAMES + k * 0x80, `${part} ${c.reg[5]}`);
      return NAMES + k * 0x80;
    }),
  );
  const icons: [number, number][] = [];
  cpu.native.set(CARD_EXTERNS.rf_equipment_icon, (c) => {
    icons.push([c.reg[5]!, c.reg[6]!]);
    return 0;
  });
  let fills = 0;
  const PANEL_X = 232; // the panel fills its rows' marks from there on
  cpu.native.set(FILL, (c) => ((fills += Number(c.reg[5]! < PANEL_X)), 0));
  let hidden = 0;
  cpu.native.set(CARD_EXTERNS.rf_helmet_hidden, () => hidden);
  // Wardrobe: a look with another chest, dyed; the rest as worn.
  cpu.native.set(CARD_EXTERNS.rf_wardrobe_shown, (c) => {
    const [p, real, , out] = [4, 5, 6, 7].map((k) => c.reg[k]! >>> 0) as [
      number,
      number,
      number,
      number,
    ];
    c.setU32(out, p === 2 ? 77 : real);
    c.setU32(out + 4, p === 2 ? 0xb3392f : 0);
    c.setU32(out + 8, p === 2 ? 0x3d6cb4 : 0);
    return 0;
  });
  // The smithy's: the name given to a weapon held.
  let given = 0;
  cpu.native.set(CARD_EXTERNS.rf_weapon_given_name, (c) => {
    assert.deepEqual([c.reg[4], c.reg[5]], [5, 300]);
    return given;
  });
  // The screen ratio's: a point moved out from the screen's middle, so the squash puts it back.
  let out = [1, 1];
  cpu.native.set(CARD_EXTERNS.rf_ratio_out, (c) => {
    [240, 136].forEach((middle, k) => {
      const at = c.reg[4 + k]! >>> 0;
      c.setU32(at, (middle + ((c.u32(at) | 0) - middle) * out[k]!) >>> 0);
    });
    return 0;
  });
  const cards: { x: number; y: number; w: number; h: number }[] = [];
  cpu.native.set(WINDOW, (c) => {
    const at = c.reg[5]! >>> 0;
    const [x, y, w, h] = [0, 2, 4, 6].map((k) => cpu.u16(at + k)) as [
      number,
      number,
      number,
      number,
    ];
    if (!c.reg[6]) cards.push({ x, y, w, h }); // the panel's help has its text
    assert.deepEqual(c.reg[6] ? [0, 0] : [w % 16, h % 8], [0, 0], "whole pieces of the border");
    return 0;
  });
  // The hunter: a melee weapon, a helmet and legs, no arms or waist; the second record.
  cpu.setU8(SAVE + 0x28, 1);
  const slot = (k: number, type: number, id: number) => {
    const at = SAVE + 0x30 + 0x8c + 0x30 + k * 12;
    cpu.setU8(at, 1);
    cpu.setU8(at + 1, type);
    cpu.setU16(at + 2, id);
  };
  slot(0, 5, 300);
  slot(1, 3, 11);
  slot(2, 4, 22);
  [..."Ellé"].forEach((c, k) => cpu.setU16(SAVE + 0x4a0 + k * 2, c.charCodeAt(0)));

  g.frame();
  assert.equal(cards.length, 0, "off until it's picked");
  press(g, L); // Layout
  press(g, DOWN);
  g.drawn.printed.length = icons.length = 0;
  g.frame(RIGHT); // Left
  const lines = () => g.drawn.printed.filter((t) => /^(Ell|\w+ \d+$)/.test(t));
  const name = Buffer.from("Ellé").toString("latin1");
  assert.deepEqual(lines(), [name, "melee 300", "head 22", "chest 77", "legs 11"]);
  assert.deepEqual(icons, [
    [5, 300],
    [4, 22],
    [0, 77],
    [3, 11],
  ]);
  assert.equal(fills, 1 + 4, "the line under the name, and the chest's two dyes");
  const left = cards.at(-1)!;
  assert.deepEqual([left.x, left.y + left.h], [8, 272 - 8]);

  // A hidden helmet isn't listed.
  hidden = 1;
  g.drawn.printed.length = 0;
  g.frame();
  assert.deepEqual(lines(), [name, "melee 300", "chest 77", "legs 11"]);

  // Right: beside the panel while it shows, then in its corner; inside the 1:1 frame's bars.
  press(g, RIGHT);
  assert.ok(cards.at(-1)!.x + cards.at(-1)!.w <= 232);
  press(g, SELECT);
  assert.equal(cards.at(-1)!.x + cards.at(-1)!.w, 480 - 8);
  press(g, SELECT);
  press(g, UP); // Frame
  for (let k = 0; k < 4; k++) press(g, RIGHT);
  press(g, SELECT);
  assert.equal(cards.at(-1)!.x + cards.at(-1)!.w, 480 - 104 - 8);

  // On a wider and a narrower screen, in the picture's corner still: past the PSP's own.
  out = [1.5, 1];
  g.frame();
  assert.equal(cards.at(-1)!.x + cards.at(-1)!.w, 240 + 136 * 1.5 - 8);
  out = [1, 1.25];
  g.frame();
  assert.equal(cards.at(-1)!.y + cards.at(-1)!.h, 136 * 2.25 - 8);

  // A weapon the hunter named.
  given = 0x09a73000;
  put(given, "Mercy");
  g.drawn.printed.length = 0;
  g.frame();
  assert.ok(g.drawn.printed.includes("Mercy") && !g.drawn.printed.includes("melee 300"));
  // Not on a weapon of the same kind a Training School quest lends.
  cpu.setU32(SAVE + 0x6af14, 4);
  g.drawn.printed.length = 0;
  g.frame();
  assert.ok(g.drawn.printed.includes("melee 300") && !g.drawn.printed.includes("Mercy"));
});

test("the gear card's borders are the window's, the HUD's and the Guild Card's", () => {
  const g = started({ card: true });
  const { cpu } = g;
  const SETS = 0x09200000;
  const LAST = SETS + 0x83c030 + 511 * 12;
  cpu.setU32(CARD_EXTERNS.rf_photo_sets, SETS);
  cpu.setU32(LAST, 21);
  cpu.setU32(LAST + 4, 0x1234);
  for (const name of ["legs", "head", "chest", "arms", "waist", "melee", "ranged"] as const)
    cpu.native.set(CARD_EXTERNS[`rf_wardrobe_${name}_name`], () => 0);
  cpu.native.set(CARD_EXTERNS.rf_equipment_icon, () => 0);
  cpu.native.set(FILL, () => 0);
  cpu.native.set(CARD_EXTERNS.rf_helmet_hidden, () => 1);
  cpu.native.set(CARD_EXTERNS.rf_wardrobe_shown, () => 0);
  cpu.native.set(CARD_EXTERNS.rf_weapon_given_name, () => 0);
  cpu.native.set(CARD_EXTERNS.rf_ratio_out, () => 0);
  let style = -1;
  cpu.native.set(WINDOW, (c) => {
    if (!c.reg[6]) style = cpu.u8((c.reg[5]! >>> 0) + 11);
    return 0;
  });
  let drawn: string | number | null = null;
  cpu.native.set(CARD_EXTERNS.rf_photo_frame, (c) => {
    const sprite = c.reg[10]! >>> 0;
    if (sprite < 1000) return ((drawn = sprite), 0);
    // The blob's own: what the game's lookup finds them by, and its corner's and its middle's places.
    const at = (CARD_EXTERNS.rf_photo_sprites + Math.imul(sprite, 12)) >>> 0;
    const place = (k: number) => `${cpu.u16(at + k * 12)},${cpu.u16(at + k * 12 + 2)}`;
    assert.equal(cpu.u16(at + 8), 0x8000);
    assert.equal(cpu.u16(at + 10), cpu.u32(LAST), "its set is in the table");
    assert.equal(cpu.u32(LAST + 4), 0x08892010, "the copy, from a multiple of 16");
    drawn = `${place(0)} ${place(8)}`;
    return 0;
  });
  press(g, L); // Layout
  for (let k = 0; k < 2; k++) press(g, DOWN);
  g.frame();
  assert.equal(style, -1, "off until it's picked");
  press(g, RIGHT); // the card shows, in the border it has
  const seen: [string, number, string | number | null][] = [];
  const NAMES = "ORANGE STRIPED BLUE GREEN BRONZE NAVY STEEL GOLD SCALES GLASS".split(" ");
  for (let k = 0; k < NAMES.length + 1; k++) {
    drawn = null;
    g.drawn.printed.length = 0;
    g.frame();
    seen.push([NAMES.find((name) => g.drawn.printed.includes(name))!, style, drawn]);
    assert.deepEqual([cpu.u32(LAST), cpu.u32(LAST + 4)], [21, 0x1234], "the table is as it was");
    press(g, RIGHT);
  }
  assert.deepEqual(seen, [
    ["ORANGE", 0, null],
    ["STRIPED", 5, 158],
    ["BLUE", 5, 469],
    ["GREEN", 4, null],
    ["BRONZE", 5, "0,0 16,8"],
    ["NAVY", 5, "64,0 80,8"],
    ["STEEL", 5, "0,32 16,40"],
    ["GOLD", 5, "64,32 80,40"],
    ["SCALES", 5, "0,64 16,72"],
    ["GLASS", 5, "64,64 80,72"],
    ["GLASS", 5, "64,64 80,72"],
  ]);
});

test("without what the gear card draws with, its row isn't there", () => {
  const g = started();
  press(g, L); // Layout
  press(g, DOWN); // round to Frame
  press(g, RIGHT);
  assert.ok(!g.drawn.printed.includes("LEFT"));
  assert.ok(g.drawn.printed.includes("2.39:1"));
});

test("a page with no row on this disc isn't there, and L and R go past it", () => {
  for (const card of [false, true]) {
    const g = started({ sceneLists: false, card });
    const title = (button: number) => {
      press(g, button);
      g.drawn.printed.length = 0;
      g.frame();
      return ["Camera", "Scene", "Effect", "Layout"].filter((t) => g.drawn.printed.includes(t));
    };
    assert.deepEqual(title(R), ["Scene"]);
    if (card) assert.deepEqual(title(R), ["Layout"], "the gear card, without Frame");
    assert.deepEqual(title(R), ["Camera"]);
    assert.deepEqual(title(L), [card ? "Layout" : "Scene"]);
  }
});

test("without the game's list window or the HUD's text SELECT puts the camera back, as before the panel", () => {
  for (const options of [{ panel: false }, { hudText: false }]) {
    const g = started(options);
    assert.equal(g.drawn.boxes.length, 0);
    for (let k = 0; k < 5; k++) g.frame(RIGHT);
    assert.ok(distance(g.looks.at(-1)!.eye, EYE) > 1, "the D-pad turns it");
    press(g, SELECT);
    near(g.looks.at(-1)!.eye, EYE, "reset");
    assert.equal(g.cuts.n, 1);
  }
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(
    `${region}: photo mode's panel, looks and attack effects are found`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const eboot = game.eboot!;
      const segment = codeSegment(eboot)!;
      const looks = findLookSites(eboot, segment);
      assert.ok(typeof looks !== "string", String(looks));
      assert.deepEqual(looks.frame.buffers, [0x04000000, 0x04044000]);
      assert.equal(looks.calls.length, 1);
      const ovl = game.gameTask.ovl;
      const sites = findHookSites(eboot, ovl.reader.buf, ovl.loadBase);
      assert.ok(typeof sites !== "string", String(sites));
      const panel = findPanelExterns(eboot, sites);
      assert.ok(typeof panel !== "string", String(panel));
      const card = findCardExterns(eboot, sites);
      assert.ok(typeof card !== "string", String(card));
      const borders = findCardBorders(game, segment, panel.rf_window!);
      assert.ok(typeof borders !== "string", String(borders));
      assert.equal(borders.missing, null);
      if (region === "EU")
        assert.deepEqual(borders.externs, {
          rf_photo_frame: 0x0882dcb0,
          rf_photo_sprites: 0x089391a8,
          rf_photo_sets: 0x09a0b540,
        });
      const art = borders.data.rf_photo_card_art;
      assert.ok(typeof art === "function");
      for (const at of [0x1000, 0x1004, 0x100c]) {
        const start = ((at + 15) & ~15) - at;
        assert.equal(art(at).toString("latin1", start, start + 8), ".TMH0.14");
      }
      const gesture = findGestureExterns(eboot, segment);
      assert.ok(typeof gesture !== "string", String(gesture));
      if (region === "EU") {
        assert.deepEqual(gesture, {
          rf_photo_animate: 0x088d5c7c,
          rf_photo_skeleton: 0x088d2894,
          rf_photo_hanging: 0x088d2e04,
        });
      }
      const wardrobe = findWardrobeLook(game);
      assert.ok(typeof wardrobe !== "string", String(wardrobe));
      for (const [name, at] of Object.entries(card))
        if (name.startsWith("rf_wardrobe_")) assert.equal(at, wardrobe.externs[name], name);
      const effects = findEffectSites(game.gameTask);
      assert.ok(typeof effects !== "string", String(effects));
      if (region === "EU") assert.deepEqual(effects, { update: 0x09b62c90, manager: 0x09c18fd0 });
      const pause = findPauseSites(eboot);
      assert.ok(typeof pause !== "string", String(pause));
      const sound = findPauseSound(eboot, pause.paused);
      assert.ok(typeof sound !== "string", String(sound));
      assert.deepEqual([sound.muteArg, sound.stopArg], [1, 4]);
      if (region === "EU") {
        assert.deepEqual(sound, {
          global: 0x08a62d8c,
          mute: 0x08882f10,
          muteArg: 1,
          stop: 0x08885798,
          stopArg: 4,
        });
      }
    },
  );
}
