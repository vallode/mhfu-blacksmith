import assert from "node:assert/strict";
import test from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { Edits } from "../src/edits.js";
import { loadGame, type LoadedOverlay } from "../src/game/load.js";
import { findStageCollision, prepareAreaExits } from "../src/patches/area-exits.js";
import { HOOK } from "../src/patches/game-hooks.js";
import { jalTo } from "../src/patches/mips.js";
import { CHEST_PROP_MESH } from "../src/patches/village-chest.js";
import {
  findInitStagePac,
  findLightWriters,
  findSchoolPictures,
  findStageMusic,
  findVillageTrack,
  LIGHT_WRITER_SIGNATURES,
  villageNightObjects,
} from "../src/patches/village-night.js";
import { openDisc, realDisc } from "./real-discs.js";
import { saved } from "./save-data.js";
import { GAME_TASK, HUD, HUNTER, SAVE, bootBlob, overlayOf } from "./game.js";
import type { Cpu } from "./mips-cpu.js";

const RF_SAVE_DATA = 0x67000;
const SAVE_STAGE = 0x6af0e;
const RENDERER = 0x09998d30;
const SCENE = 0x09a10000;
const SKY_BUCKETS = 0x09a10f00;
const BUCKETS = 0x09a11000;
const LIST = 0x09100000;
const PAC_ADDR = 0x09200000;
/** The night fog colour's red byte: how a test tells the pack was transformed. */
const NIGHT_FOG_RED = 0x04;
/** Where a minimal image's palette starts: 16 header + 32 pixels + 16 palette header. */
const PALETTE_AT = 64;
const IMAGE_BYTES = 128;

const ADD_SETTING = 0x08900010;
const LIST_GLOBAL = 0x089cc000;
const CAMERA_GLOBAL = 0x089cbbe4;
const DRAW_TARGET = 0x0884bb58;
const TOWN_TARGET = 0x088346c0;
const PHOTO_ON = 0x08871000;
const PHOTO_HELD = 0x08871100;
const INIT_PAC_TARGET = 0x088c6df8;
const QUEST_FRAME_TARGET = 0x0883f270;
const CALL_DRAW = 0x0888fdb0;
const CALL_TOWN = 0x08834000;
const CALL_INIT_PAC = 0x09a6d2d0;
// arcade_task's two calls around loading the Training School's pictures.
const SCHOOL_ALLOC_TARGET = 0x08898694;
const SCHOOL_READY_TARGET = 0x08881970;
const CALL_SCHOOL_ALLOC = 0x09a5f828;
const CALL_SCHOOL_READY = 0x09a5f8a0;
const SCHOOL_BUF = 0x092bebc0;
// The game's two writers of a character's lights 0-2, and a call of each.
const LIGHTS_A_TARGET = 0x08860ec0;
const LIGHTS_B_TARGET = 0x08861184;
const CALL_LIGHTS_A = 0x088cecac;
const CALL_LIGHTS_B = 0x09ab8750;
// The town's music: its global, play(music, channel, track, volume) and a stage's call of it, and its volume.
const MUSIC_GLOBAL = 0x08a62d8c;
const MUSIC = 0x09300000;
const PLAY_TARGET = 0x08882e24;
const STOP_TARGET = 0x08882f58;
const VOLUME_TARGET = 0x08882c24;
const CALL_VOLUME = 0x09a78140;
const CALL_PLAY = 0x09a74920;
// The music's tracks: the global holding them, and the village's in its slot (EU's 9th).
const TRACKS_GLOBAL = 0x08a62d94;
const TRACKS = 0x09310000;
const VILLAGE_TRACK = 0x18ee;
const VILLAGE_SLOT = 9;
const SLOT_ENTRY = TRACKS + 0x30 + VILLAGE_SLOT * 16;
const SLOT_DATA = 0x09400000;
const SLOT_ROOM = 0x1000;
const IO = { sceIoOpen: 0x08900040, sceIoRead: 0x08900048, sceIoClose: 0x08900050 };
/** A stand-in track: a RIFF header with its size, then bytes to fill it. */
const riffOf = (size: number, fill: number) => {
  const b = Buffer.alloc(size + 8, fill);
  b.write("RIFF", 0, "latin1");
  b.writeUInt32LE(size, 4);
  return b;
};
const NIGHT_FILE = riffOf(0x600, 0x4e);
const DAY_FILE = riffOf(0x900, 0x44);
/** What the stand-in writers put in the list, so a test can tell where theirs ends. */
const GAME_LIGHTS = 0x5f000000;
// lobby_task's Village -> House and House -> Village door entries (EU's +0x2C and +0x40 into the table).
const DOOR_TABLE = 0x09b03f78;
const DOOR_A = DOOR_TABLE + 2 * 20 + 2;
const DOOR_B = DOOR_TABLE + 3 * 20 + 2;

const fbits = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(v);
  return b.readUInt32LE();
};

function makeFakeLobbyTask(loadBase: number, words: number[], atOffset = 0x100): LoadedOverlay {
  const buf = Buffer.alloc(atOffset + words.length * 4 + 0x40);
  words.forEach((w, i) => buf.writeUInt32LE(w >>> 0, atOffset + i * 4));
  return overlayOf(buf, loadBase);
}

/** Builds a minimal synthetic PMO with `meshCount` meshes (only populated meshes have vertices). */
function makeMinimalPmo(
  meshCount: number,
  populated: Map<
    number,
    { blend: number; vertices: { color: number; pos: [number, number, number] }[] }
  >,
): Buffer {
  const headerSize = 0x40;
  const meshTable = headerSize;
  const vgTable = meshTable + meshCount * 0x18;
  const matMap = vgTable + meshCount * 0x10;
  const matTable = (matMap + Math.max(meshCount, 4) + 3) & ~3;
  const dlBase = matTable + 0x10;

  const dlChunks: Buffer[] = [];
  const dlOffsets = new Map<number, number>();
  let cursor = 0;
  for (const [m, spec] of populated) {
    dlOffsets.set(m, cursor);
    const dlLen = 24;
    const vbLen = spec.vertices.length * 12;
    const chunk = Buffer.alloc(dlLen + vbLen);
    chunk.writeUInt32LE(0x14000000, 0);
    chunk.writeUInt32LE(0x1200011a, 4); // s16 uv, 4444 col, s16 pos, non-indexed
    chunk.writeUInt32LE(0x01000000 | dlLen, 8);
    chunk.writeUInt32LE(0x04030000 | spec.vertices.length, 12);
    chunk.writeUInt32LE(0x0b000000, 16);
    for (let i = 0; i < spec.vertices.length; i++) {
      const v = spec.vertices[i]!;
      chunk.writeUInt16LE(v.color, dlLen + i * 12 + 4);
      chunk.writeInt16LE(v.pos[0], dlLen + i * 12 + 6);
      chunk.writeInt16LE(v.pos[1], dlLen + i * 12 + 8);
      chunk.writeInt16LE(v.pos[2], dlLen + i * 12 + 10);
    }
    dlChunks.push(chunk);
    cursor += chunk.length;
  }

  const total = dlBase + cursor;
  const buf = Buffer.alloc(total);
  buf.write("pmo\x001.0\x00", 0, "latin1");
  buf.writeUInt32LE(total, 0x08);
  buf.writeFloatLE(32768, 0x10);
  buf.writeFloatLE(32768, 0x14);
  buf.writeFloatLE(32768, 0x18);
  buf.writeUInt16LE(meshCount, 0x1c);
  buf.writeUInt16LE(1, 0x1e);
  buf.writeUInt32LE(meshTable, 0x20);
  buf.writeUInt32LE(vgTable, 0x24);
  buf.writeUInt32LE(matMap, 0x28);
  buf.writeUInt32LE(matTable, 0x30);
  buf.writeUInt32LE(dlBase, 0x34);

  let chunkIdx = 0;
  for (const [m, spec] of populated) {
    const mo = meshTable + m * 0x18;
    buf.writeUInt32LE(spec.blend, mo + 12);
    buf.writeUInt16LE(1, mo + 20);
    buf.writeUInt16LE(m, mo + 22);
    const go = vgTable + m * 0x10;
    const dlOff = dlOffsets.get(m)!;
    buf.writeUInt32LE(dlOff, go + 4);
    dlChunks[chunkIdx++]!.copy(buf, dlBase + dlOff);
  }
  return buf;
}

function makeMinimalTmh(count: number): Buffer {
  const imgs: Buffer[] = [];
  for (let i = 0; i < count; i++) {
    const pixSize = 32;
    const palSize = 16 + 16 * 4;
    const total = 16 + pixSize + palSize;
    const img = Buffer.alloc(total);
    img.writeUInt32LE(total, 0);
    img.writeUInt32LE(1, 12);
    img.writeUInt32LE(pixSize, 16);
    img.writeUInt32LE(4, 24);
    img.writeUInt16LE(4, 28);
    img.writeUInt16LE(4, 30);
    const po = 16 + pixSize;
    img.writeUInt32LE(palSize, po);
    img.writeUInt32LE(3, po + 8);
    img.writeUInt32LE(16, po + 12);
    for (let c = 0; c < 16; c++) {
      const o = po + 16 + c * 4;
      img[o] = i === 6 ? 255 : 120 + c * 8;
      img[o + 1] = i === 6 ? 160 : 140 + c * 7;
      img[o + 2] = i === 6 ? 40 : 200 + c * 3;
      img[o + 3] = 255;
    }
    imgs.push(img);
  }
  const hdr = Buffer.alloc(16);
  hdr.write(".TMH0.14", 0, "latin1");
  hdr.writeUInt32LE(count, 8);
  return Buffer.concat([hdr, ...imgs]);
}

function makeSyntheticSt139Pac(
  shape = { staticMeshes: 22, dynamicMeshes: 20, textures: 42 },
  /** Static mesh `roomMesh`'s vertices, in place of the Item Shop's two. */
  roomVertices?: { color: number; pos: [number, number, number] }[],
  roomMesh = 4,
): {
  pac: Buffer;
  shopVertOff: number;
  roofVertOff: number;
  lgtOff: number;
  tmhOff: number;
} {
  const staticPmo = makeMinimalPmo(
    shape.staticMeshes,
    new Map([
      [0, { blend: 0xdf000032, vertices: [{ color: 0xffff, pos: [0, 1000, 0] }] }],
      [
        roomMesh,
        {
          blend: 0xdf000032,
          vertices: roomVertices ?? [
            { color: 0xfccc, pos: [10960, -600, 9208] }, // Item Shop interior (below max_y -200)
            { color: 0xfccc, pos: [10960, -150, 9208] }, // Shop roof (above max_y -200)
          ],
        },
      ],
    ]),
  );
  const dynamicMeshes: Parameters<typeof makeMinimalPmo>[1] = new Map([
    [0, { blend: 0xdf000032, vertices: [{ color: 0xffff, pos: [0, 0, 0] }] }],
  ]);
  if (shape.dynamicMeshes > 32) {
    // The Farm's clouds and the haze over its sky.
    dynamicMeshes.set(31, { blend: 0xdf000032, vertices: [{ color: 0x8355, pos: [0, 9000, 0] }] });
    dynamicMeshes.set(32, { blend: 0xdf0000a2, vertices: [{ color: 0x5999, pos: [0, 9000, 0] }] });
  }
  const dynamicPmo = makeMinimalPmo(shape.dynamicMeshes, dynamicMeshes);
  const tmh = makeMinimalTmh(shape.textures);
  const lgt = Buffer.alloc(0xaa);
  lgt.writeUInt16LE(2, 0);
  lgt[2] = 0xdd;
  lgt[3] = 0xee;
  lgt[4] = 0xff;
  lgt[5] = 0xff;
  lgt.writeFloatLE(100000, 0x0a);
  lgt.writeUInt32LE(0x20ffffff, 0x92);
  lgt.writeUInt32LE(0x20ffffff, 0x96);

  const entries = [staticPmo, tmh, dynamicPmo, lgt];
  const hdrLen = 0x30;
  let off = hdrLen;
  const offs: number[] = [];
  for (const e of entries) {
    offs.push(off);
    off = (off + e.length + 0xf) & ~0xf;
  }
  const pac = Buffer.alloc(off);
  pac.writeUInt32LE(entries.length, 0);
  entries.forEach((e, i) => {
    pac.writeUInt32LE(offs[i]!, 4 + i * 8);
    pac.writeUInt32LE(e.length, 8 + i * 8);
    e.copy(pac, offs[i]!);
  });
  const dlBase = staticPmo.readUInt32LE(0x34);
  const vgTbl = staticPmo.readUInt32LE(0x24);
  const m4Dl = offs[0]! + dlBase + staticPmo.readUInt32LE(vgTbl + roomMesh * 16 + 4);
  return {
    pac,
    shopVertOff: m4Dl + 24 + 4,
    roofVertOff: m4Dl + 24 + 12 + 4,
    lgtOff: offs[3]!,
    tmhOff: offs[1]!,
  };
}

/** The global holding the stage's collision, and where the collision and its floor lie. */
const COLLISION_GLOBAL = 0x089cbc10;
const COLLISION = 0x09d19780;
const FLOOR = 0x09463b18;
const FLOOR_GRID = 0x09464000;
const FLOOR_CELL = 0x09468000;
const FLOOR_TRIANGLES = 0x09469000;

function setupRuntime(mode = 1, collision = 1) {
  const g = bootBlob({
    objects: villageNightObjects(),
    externs: {
      rf_night_list: LIST_GLOBAL,
      rf_night_camera: CAMERA_GLOBAL,
      rf_night_draw: DRAW_TARGET,
      rf_night_collision: collision,
      rf_night_town: TOWN_TARGET,
      rf_photo_on: PHOTO_ON,
      rf_photo_held: PHOTO_HELD,
      rf_night_init_pac: INIT_PAC_TARGET,
      rf_night_bed_poll: 1,
      rf_night_school_alloc: SCHOOL_ALLOC_TARGET,
      rf_night_school_ready: SCHOOL_READY_TARGET,
      rf_night_lights_a: LIGHTS_A_TARGET,
      rf_night_lights_b: LIGHTS_B_TARGET,
      rf_night_music: MUSIC_GLOBAL,
      rf_night_play: PLAY_TARGET,
      rf_night_stop: STOP_TARGET,
      rf_night_volume: VOLUME_TARGET,
      rf_night_tracks: TRACKS_GLOBAL,
      rf_night_track: VILLAGE_TRACK,
      rf_night_riff: NIGHT_FILE.readUInt32LE(4),
      rf_day_riff: DAY_FILE.readUInt32LE(4),
      ...IO,
      rf_add_setting: ADD_SETTING,
      rf_night_mode: mode,
      rf_night_door_a: DOOR_A,
      rf_night_door_b: DOOR_B,
    },
    hooks: {
      originals: [{ hook: HOOK.questFrame, target: QUEST_FRAME_TARGET }],
      calls: [
        { call: CALL_DRAW, target: DRAW_TARGET },
        { call: CALL_TOWN, target: TOWN_TARGET },
        { call: CALL_INIT_PAC, target: INIT_PAC_TARGET },
        { call: CALL_SCHOOL_ALLOC, target: SCHOOL_ALLOC_TARGET },
        { call: CALL_SCHOOL_READY, target: SCHOOL_READY_TARGET },
        { call: CALL_LIGHTS_A, target: LIGHTS_A_TARGET },
        { call: CALL_LIGHTS_B, target: LIGHTS_B_TARGET },
        { call: CALL_PLAY, target: PLAY_TARGET },
        { call: CALL_VOLUME, target: VOLUME_TARGET },
      ],
    },
    stubs: [DRAW_TARGET, TOWN_TARGET, INIT_PAC_TARGET, QUEST_FRAME_TARGET, SCHOOL_READY_TARGET],
  });
  const { cpu, blob } = g;
  const hooks = g.hooks!;
  cpu.native.set(SCHOOL_ALLOC_TARGET, () => SCHOOL_BUF);
  cpu.native.set(PHOTO_ON, () => 0);
  cpu.native.set(PHOTO_HELD, () => 0);
  let nighttime = 0;
  cpu.native.set(ADD_SETTING, (c) => {
    nighttime = c.reg[4]! >>> 0;
    return 0;
  });
  for (const t of [LIGHTS_A_TARGET, LIGHTS_B_TARGET]) {
    cpu.native.set(t, (c) => {
      const at = c.u32(LIST_GLOBAL);
      c.setU32(at, GAME_LIGHTS);
      c.setU32(LIST_GLOBAL, at + 4);
      return 0;
    });
  }
  // The music's calls, as [target, $a0-$a3].
  const music: number[][] = [];
  for (const t of [PLAY_TARGET, STOP_TARGET, VOLUME_TARGET]) {
    cpu.native.set(t, (c) => {
      music.push([t, ...[4, 5, 6, 7].map((r) => c.reg[r]! >>> 0)]);
      return 0;
    });
  }
  cpu.setU32(MUSIC_GLOBAL, MUSIC);
  // The disc's files, and each read of one.
  const disc = new Map<string, Buffer>([
    ["disc0:/WSNIGHT.AT3", NIGHT_FILE],
    ["disc0:/WSDAY.AT3", DAY_FILE],
  ]);
  const reads: string[] = [];
  const open: string[] = [];
  cpu.native.set(IO.sceIoOpen, (c) => {
    const path = c.string(c.reg[4]! >>> 0);
    if (!disc.has(path)) return 0x80010002 | 0;
    return open.push(path) - 1;
  });
  cpu.native.set(IO.sceIoRead, (c) => {
    const path = open[c.reg[4]!]!;
    reads.push(path.slice("disc0:/".length));
    const data = disc.get(path)!.subarray(0, c.reg[6]! >>> 0);
    c.write(c.reg[5]! >>> 0, data);
    return data.length;
  });
  cpu.native.set(IO.sceIoClose, () => 0);
  // The town's tracks, the village's in its slot as the town loads it: the day's.
  cpu.setU32(TRACKS_GLOBAL, TRACKS);
  for (let i = 0; i < 21; i++)
    cpu.setU16(TRACKS + 0x30 + i * 16 + 0xc, i < 10 ? 0x18e0 + i : 0xffff);
  cpu.setU32(SLOT_ENTRY, SLOT_DATA);
  cpu.setU32(SLOT_ENTRY + 4, SLOT_ROOM);
  cpu.setU32(SLOT_ENTRY + 8, SLOT_ROOM);
  cpu.setU16(SLOT_ENTRY + 0xc, VILLAGE_TRACK);
  cpu.write(SLOT_DATA, DAY_FILE);
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.setU32(CAMERA_GLOBAL, RENDERER);
  // Identity 4x4 view matrix at RENDERER + 0xB80.
  for (let i = 0; i < 16; i++) cpu.setU32(RENDERER + 0xb80 + i * 4, fbits(i % 5 === 0 ? 1 : 0));
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU32(SCENE + 0x1bc + 2 * 4, SKY_BUCKETS);
  cpu.setU32(SCENE + 0x1bc + 5 * 4, BUCKETS);

  // Initialize blob runtime with a fresh save (reason 0 = load save).
  g.init();
  const setting = () => nighttime;
  const nightFlagOffset = blob.symbols.get("rf_village_night_roll") ? RF_SAVE_DATA : 0;
  assert.ok(nightFlagOffset > 0);
  return { cpu, blob, hooks, music, disc, reads, setting };
}

test("findInitStagePac finds lobby_task's stage pack init call across load bases", () => {
  const loadBase = GAME_TASK;
  const target = 0x088c6df8;
  const words = [
    0x94620000,
    0x30420002,
    0x50400004,
    0x00002821,
    0x10000002,
    0x8c650004,
    0x00002821,
    0x3c0209a5,
    jalTo(target),
    0x8c44f060,
  ];
  const found = findInitStagePac(makeFakeLobbyTask(loadBase, words, 0x200));
  assert.notEqual(typeof found, "string");
  if (typeof found === "string") return;
  assert.equal(found.call, loadBase + 0x200 + 8 * 4);
  assert.equal(found.target, target);
});

test("findInitStagePac refuses an overlay whose stage pack init doesn't match", () => {
  const found = findInitStagePac(makeFakeLobbyTask(GAME_TASK, [0, 0, 0, 0]));
  assert.equal(typeof found, "string");
});

test("village-night.c transforms st139.pac in RAM at night with ceiling-clipped shop glow and clears House sunbeams", () => {
  const { cpu, blob, hooks } = setupRuntime();
  const initPacStub = hooks.calls[2]!;
  const rollFn = blob.symbols.get("rf_village_night_roll")!;

  // Roll until night is active (verifying 1-in-3 produces both night and day).
  let sawNight = false;
  let sawDay = false;
  for (let i = 0; i < 40; i++) {
    cpu.setU32(SAVE, i * 137);
    cpu.call(rollFn, []);
    // Check by running initStagePac on a fresh pac for Pokke Village (0x8b).
    const { pac, lgtOff } = makeSyntheticSt139Pac();
    cpu.write(PAC_ADDR, pac);
    cpu.setU16(SAVE + SAVE_STAGE, 0x8b);
    cpu.call(initPacStub, [0, PAC_ADDR, 1]);
    if (cpu.u8(PAC_ADDR + lgtOff + 2) === NIGHT_FOG_RED) sawNight = true;
    else sawDay = true;
    if (sawNight && sawDay) break;
  }
  assert.ok(sawNight && sawDay, "expected both night and day outcomes from 1-in-3 roll");

  // Force night active by rolling until it hits night, then inspect Pokke Village (0x8b) transform.
  let sample = makeSyntheticSt139Pac();
  for (let i = 0; i < 40; i++) {
    cpu.setU32(SAVE, 9000 + i * 53);
    cpu.call(rollFn, []);
    sample = makeSyntheticSt139Pac();
    // The foliage texture holds the campfire's orange embers and the yellow flowers.
    const foliage = sample.tmhOff + 16 + 14 * IMAGE_BYTES + PALETTE_AT;
    sample.pac.set([0xe5, 0x89, 0x3b, 0xff, 0xff, 0xfe, 0x4e, 0xff], foliage);
    cpu.write(PAC_ADDR, sample.pac);
    cpu.setU16(SAVE + SAVE_STAGE, 0x8b);
    cpu.call(initPacStub, [0, PAC_ADDR, 1]);
    if (cpu.u8(PAC_ADDR + sample.lgtOff + 2) === NIGHT_FOG_RED) break;
  }
  assert.equal(cpu.u8(PAC_ADDR + sample.lgtOff + 2), NIGHT_FOG_RED);
  // Item Shop interior vertex (y = -600 < -200) warms (R > B).
  const shopCol = cpu.u16(PAC_ADDR + sample.shopVertOff);
  const roofCol = cpu.u16(PAC_ADDR + sample.roofVertOff);
  assert.ok((shopCol & 0xf) > ((shopCol >> 8) & 0xf), "shop interior should glow warm");
  // The roof above the light's ceiling gets none of it: no warmer, and dimmer than by day (0xc).
  assert.ok((roofCol & 0xf) <= ((roofCol >> 8) & 0xf), "shop roof must not glow warm");
  assert.ok((roofCol & 0xf) < 0xc && ((roofCol >> 8) & 0xf) < 0xc, "shop roof dims by night");

  // The fog starts past the hunter, and the moon's key light comes down out of the sky.
  const lgt = PAC_ADDR + sample.lgtOff;
  const f32 = (at: number) => cpu.bytes(at, 4).readFloatLE(0);
  assert.equal(f32(lgt + 0x06), 500);
  assert.equal(f32(lgt + 0x0a), 9000);
  assert.ok(f32(lgt + 0x12) < 0, "the moon's light travels downwards");
  // The shadows' light stands high over the square, so they gather under the feet.
  assert.ok(f32(lgt + 0x7e) > 100000);
  assert.ok(f32(lgt + 0x3a) > 0.5, "the moon is the key light: pale, and blue most of all");
  assert.ok(f32(lgt + 0x3e) < f32(lgt + 0x32) / 2, "the fill stays well under the key");
  // Palettes go through a curve: a dark colour keeps less of itself than a light one, and
  // both lose saturation. The day palette's entries are (120, 140, 200) and (240, 245, 245).
  const pal = (image: number, entry: number) => [
    ...cpu.bytes(PAC_ADDR + sample.tmhOff + 16 + image * IMAGE_BYTES + PALETTE_AT + entry * 4, 3),
  ];
  const dark = pal(3, 0);
  const light = pal(3, 15);
  assert.ok(dark[1]! / 140 < (light[1]! / 245) * 0.75, "dark colours are crushed harder");
  assert.ok(dark[2]! - dark[0]! < (200 - 120) / 2, "the night palette is desaturated");
  assert.ok(light[2]! > light[0]!, "what is bright by night is cool");
  // A wall the fires light keeps a bright palette: its dark is in its vertices.
  assert.ok(pal(0, 0)[1]! > dark[1]! * 2 && pal(0, 15)[1]! > light[1]!, "walls stay bright");
  // Embers stay lit; the flowers beside them in the same texture don't.
  assert.deepEqual(pal(14, 0), [0xe5, 0x89, 0x3b]);
  const flower = pal(14, 1);
  assert.ok(flower[0]! < 0x90 && flower[1]! < 0x90, "yellow flowers are graded with the rest");
  // The buildings' baked sun shadows keep under a third of their strength (alpha 255 by day here).
  const shadowAlpha = cpu.u8(PAC_ADDR + sample.tmhOff + 16 + 30 * IMAGE_BYTES + PALETTE_AT + 3);
  assert.ok(shadowAlpha > 0 && shadowAlpha < 85, "building shadows fade by night");
  // The campfire's own textures are untouched.
  assert.deepEqual(pal(6, 0), [255, 160, 40]);

  // Now enter Hunter's House (0x42) while night is still active: indoor lighting untouched, tex[37] sunbeams zeroed.
  const houseSample = makeSyntheticSt139Pac(
    undefined,
    [
      { color: 0xfccc, pos: [1926, 50, 781] }, // at the hearth
      { color: 0xf000, pos: [3400, 50, 1000] }, // across the room, black by day's bake
    ],
    19,
  );
  cpu.write(PAC_ADDR, houseSample.pac);
  cpu.setU16(SAVE + SAVE_STAGE, 0x42);
  cpu.call(initPacStub, [0, PAC_ADDR, 1]);
  assert.equal(
    cpu.u8(PAC_ADDR + houseSample.lgtOff + 2),
    0xdd,
    "House indoor fog/lighting stays warm",
  );
  for (const at of [0x8a, 0x8e, 0x92, 0x96])
    assert.equal(cpu.u8(PAC_ADDR + houseSample.lgtOff + at + 3), 0, "no daylight glare indoors");
  // Out of the fires' reach a corner keeps a little light, with no tint; the hearth is far brighter.
  assert.equal(cpu.u16(PAC_ADDR + houseSample.roofVertOff), 0xf222, "a dark corner of the House");
  assert.ok((cpu.u16(PAC_ADDR + houseSample.shopVertOff) & 0xf) > 12, "the hearth's light");
  // tex[37] palette entry 0 (each minimal image is 128 bytes: 16 + 32 + 80, palette data at +64).
  const tex37Pal0 = PAC_ADDR + houseSample.tmhOff + 16 + 37 * 128 + 64;
  assert.equal(cpu.u8(tex37Pal0), 0);
  assert.equal(cpu.u8(tex37Pal0 + 1), 0);
  assert.equal(cpu.u8(tex37Pal0 + 2), 0);
});

test("village-night.c puts a wall's dark and its firelight in its vertices, and lights none past the fires' reach", () => {
  const { cpu, blob, hooks } = setupRuntime(2);
  nightVillage(cpu, blob, hooks.calls[2]!);
  /** An evenly lit vertex by night, at each of two places, on a mesh with this texture. */
  const shade = (texture: number) => {
    const { pac, shopVertOff, roofVertOff } = makeSyntheticSt139Pac(undefined, [
      { color: 0xfccc, pos: [10800, -560, 9400] }, // in the Item Shop
      { color: 0xfccc, pos: [9700, -560, 10300] }, // out in the square
    ]);
    const pmo = pac.readUInt32LE(4);
    const materials = pac.readUInt32LE(pmo + 0x30);
    pac.writeUInt32LE(materials, pmo + 0x2c);
    pac.writeUInt32LE(texture, pmo + materials + 8);
    cpu.write(PAC_ADDR, pac);
    cpu.setU16(SAVE + SAVE_STAGE, 0x8b);
    cpu.call(hooks.calls[2]!, [0, PAC_ADDR, 1]);
    return [shopVertOff, roofVertOff].map((at) => {
      const c = cpu.u16(PAC_ADDR + at);
      return [c & 0xf, (c >> 4) & 0xf, (c >> 8) & 0xf] as const;
    });
  };
  const [near, far] = shade(0); // plaster and timber
  assert.ok(near![0] >= 10 && near![0] > near![1] && near![1] > near![2], "gold by the fire");
  assert.ok(
    far![0] <= 4 && far![0] === far![1] && far![1] === far![2],
    "dark and grey away from it",
  );
  const [, cliff] = shade(3); // its dark is in its palette
  assert.ok(cliff![0] > far![0], "another texture's vertex keeps more");
});

test("village-night.c moves the first pixel of each graded texture to its nearest colour, so an HD pack's daytime art doesn't cover it", () => {
  const { cpu, hooks } = setupRuntime(2);
  const at = (image: number) => 16 + image * IMAGE_BYTES;
  const FORMAT = 24;
  const PIXELS = 32;
  const load = (change: (tmh: Buffer) => void = () => {}) => {
    const { pac, tmhOff } = makeSyntheticSt139Pac();
    change(pac.subarray(tmhOff));
    cpu.write(PAC_ADDR, pac);
    cpu.setU16(SAVE + SAVE_STAGE, 0x8b);
    cpu.call(hooks.calls[2]!, [0, PAC_ADDR, 1]);
    const day = pac.subarray(tmhOff);
    const night = Buffer.from(cpu.bytes(PAC_ADDR + tmhOff, day.length));
    return (image: number) => {
      const pixels = (b: Buffer) => [
        ...b.subarray(at(image) + PIXELS, at(image) + PALETTE_AT - 16),
      ];
      return { day: pixels(day), night: pixels(night) };
    };
  };
  const fill = (tmh: Buffer, image: number, format: number, first: number) => {
    tmh.writeUInt32LE(format, at(image) + FORMAT);
    tmh[at(image) + PIXELS] = first;
  };
  const texture = load((tmh) => {
    fill(tmh, 0, 4, 0xa0); // 4 bits a pixel: the first is the low half, and its neighbour stays
    fill(tmh, 1, 5, 0x0f); // 8 bits a pixel, the last of 16 colours
    fill(tmh, 2, 5, 0x40); // past the palette
    fill(tmh, 3, 3, 0x05); // not through a palette
    // Entry 9 is the first's twin, though others are nearer in the list.
    tmh.copyWithin(at(4) + PALETTE_AT + 36, at(4) + PALETTE_AT, at(4) + PALETTE_AT + 4);
    fill(tmh, 4, 5, 0);
  });
  assert.equal(texture(0).night[0], 0xa1);
  assert.deepEqual(texture(0).night.slice(1), texture(0).day.slice(1));
  assert.equal(texture(1).night[0], 0x0e);
  assert.equal(texture(4).night[0], 9);
  for (const image of [2, 3]) assert.deepEqual(texture(image).night, texture(image).day);
  // What the night keeps as by day (the campfire's flames) keeps its pack's art too.
  assert.deepEqual(texture(6).night, texture(6).day);
  // The same change every time, so a pack can name the night's texture.
  assert.deepEqual(load()(0).night, load()(0).night);
});

for (const [mode, name, expected] of [
  [2, "night", NIGHT_FOG_RED],
  [3, "day", undefined],
] as const) {
  test(`village-night.c keeps Pokke Village at ${name} whatever the roll or the save says`, () => {
    const { cpu, blob, hooks } = setupRuntime(mode);
    const initPacStub = hooks.calls[2]!;
    const rollFn = blob.symbols.get("rf_village_night_roll")!;
    // Before any roll, with the save's flag clear, and after many rolls: always the same.
    for (let i = 0; i < 20; i++) {
      if (i > 0) {
        cpu.setU32(SAVE, i * 137);
        cpu.call(rollFn, []);
      }
      const { pac, lgtOff } = makeSyntheticSt139Pac();
      cpu.write(PAC_ADDR, pac);
      cpu.setU16(SAVE + SAVE_STAGE, 0x8b);
      cpu.call(initPacStub, [0, PAC_ADDR, 1]);
      if (expected === undefined) {
        assert.notEqual(
          cpu.u8(PAC_ADDR + lgtOff + 2),
          NIGHT_FOG_RED,
          `roll ${i}: the pack stays day`,
        );
      } else {
        assert.equal(cpu.u8(PAC_ADDR + lgtOff + 2), expected, `roll ${i}: the pack is night`);
      }
    }
  });
}

test("village-night.c's Nighttime setting switches it in game, over the disc's, and the village follows", () => {
  const { cpu, hooks, setting } = setupRuntime(1);
  const initPacStub = hooks.calls[2]!;
  const at = setting();
  assert.ok(at, "it adds its setting");
  const [get, set, count] = [cpu.u32(at + 16), cpu.u32(at + 20), cpu.u32(at + 12)];
  assert.equal(count, 3);
  assert.equal(cpu.call(get, []), 0, "the disc's choice to start");
  const night = () => {
    const { pac, lgtOff } = makeSyntheticSt139Pac();
    cpu.write(PAC_ADDR, pac);
    cpu.setU16(SAVE + SAVE_STAGE, 0x8b);
    cpu.call(initPacStub, [0, PAC_ADDR, 1]);
    return cpu.u8(PAC_ADDR + lgtOff + 2) === NIGHT_FOG_RED;
  };
  cpu.call(set, [1]);
  assert.equal(cpu.u8(saved("night_when", SAVE)), 2);
  assert.equal(cpu.call(get, []), 1);
  assert.ok(night(), "always night");
  cpu.call(set, [2]);
  assert.equal(cpu.u8(saved("night_when", SAVE)), 3);
  assert.ok(!night(), "always day");
  cpu.call(set, [0]);
  assert.equal(cpu.call(get, []), 0);
});

test("village-night.c draws the night by the pack that's loaded, whatever Nighttime says since", () => {
  const { cpu, hooks, setting } = setupRuntime(1);
  const set = cpu.u32(setting()! + 20);
  const load = (stage: number, shape?: Parameters<typeof makeSyntheticSt139Pac>[0]) => {
    cpu.write(PAC_ADDR, makeSyntheticSt139Pac(shape).pac);
    cpu.setU16(SAVE + SAVE_STAGE, stage);
    cpu.call(hooks.calls[2]!, [0, PAC_ADDR, 1]);
  };
  const sky = (stage: number) => {
    frame(cpu, hooks, stage, [10509, -700, 8600]);
    return cpu.u32(SKY_BUCKETS) !== 0;
  };
  const NIGHT = 1;
  const DAY = 2;
  for (const [stage, shape] of [
    [0x8b, undefined],
    [0x42, undefined],
    [0x2e, { staticMeshes: 9, dynamicMeshes: 73, textures: 44 }],
  ] as const) {
    cpu.call(set, [NIGHT]);
    load(stage, shape);
    assert.ok(sky(stage), "night");
    cpu.call(set, [DAY]);
    assert.ok(sky(stage), "its own sky is gone from the pack, so ours stays");
    load(stage, shape);
    assert.ok(!sky(stage), "day, once it loads");
    cpu.call(set, [NIGHT]);
    assert.ok(!sky(stage), "no night over a day's pack");
  }
  // Nor over a pack it doesn't know, which it leaves as by day.
  load(0x2e, { staticMeshes: 10, dynamicMeshes: 73, textures: 44 });
  assert.ok(!sky(0x2e), "a stage pack of another shape");
});

test("village-night.c keeps the night while photo mode skips the town's HUD, and only then", () => {
  const { cpu, hooks } = setupRuntime(2);
  /** A scene drawn with no town HUD before it: whether it has the sky. */
  const drawnAlone = () => {
    cpu.setU32(SKY_BUCKETS, 0);
    for (let b = 0; b < 32; b++) cpu.setU32(BUCKETS + b * 4, 0);
    cpu.call(hooks.calls[0]!, [SCENE]);
    return cpu.u32(SKY_BUCKETS) !== 0;
  };
  for (const [stage, shape] of [
    [0x8b, undefined],
    [0x2e, { staticMeshes: 9, dynamicMeshes: 73, textures: 44 }],
  ] as const) {
    cpu.write(PAC_ADDR, makeSyntheticSt139Pac(shape).pac);
    cpu.setU16(SAVE + SAVE_STAGE, stage);
    cpu.call(hooks.calls[2]!, [0, PAC_ADDR, 1]);
    frame(cpu, hooks, stage, [10509, -700, 8600]);
    assert.ok(!drawnAlone(), "no sky where the town's HUD doesn't draw: a quest");
    cpu.native.set(PHOTO_ON, () => 1);
    assert.ok(!drawnAlone(), "nor in photo mode there");
    cpu.native.set(PHOTO_ON, () => 0);
    frame(cpu, hooks, stage, [10509, -700, 8600]);
    cpu.native.set(PHOTO_ON, () => 1);
    for (let f = 0; f < 3; f++) assert.ok(drawnAlone(), `photo mode's frame ${f}`);
    cpu.native.set(PHOTO_ON, () => 0);
    assert.ok(!drawnAlone(), "over with photo mode");
  }
});

test("village-night.c gives the Farm the village's sky, mirrored, in place of its dome and haze", () => {
  const { cpu, hooks } = setupRuntime(2);
  const shape = { staticMeshes: 9, dynamicMeshes: 73, textures: 44 };
  const load = (stage: number, pac: Buffer) => {
    cpu.write(PAC_ADDR, pac);
    cpu.setU16(SAVE + SAVE_STAGE, stage);
    cpu.call(hooks.calls[2]!, [0, PAC_ADDR, 1]);
  };
  /** The sky's world matrix, as the Layer 2 node writes it. */
  const world = (stage: number) => {
    frame(cpu, hooks, stage, [10509, -700, 8600]);
    const node = cpu.u32(SKY_BUCKETS);
    cpu.setU32(LIST_GLOBAL, LIST);
    cpu.call(cpu.u32(cpu.u32(node) + 12), [node]);
    const words = listWords(cpu);
    const at = words.indexOf(0x3a000000);
    return words.slice(at + 1, at + 10).map((w) => f24(w));
  };
  load(0x8b, makeSyntheticSt139Pac().pac);
  const village = world(0x8b);
  assert.ok(village.slice(6).some((v) => v !== 0));

  const { pac } = makeSyntheticSt139Pac(shape);
  const [stat, dyn] = [pac.readUInt32LE(4), pac.readUInt32LE(20)];
  /** A mesh's table entry, and its display list's PRIM. */
  const mesh = (pmo: number, m: number) => pmo + pac.readUInt32LE(pmo + 0x20) + m * 0x18;
  const prim = (pmo: number, m: number) => {
    const group = pmo + pac.readUInt32LE(pmo + 0x24) + pac.readUInt16LE(mesh(pmo, m) + 22) * 16;
    return pmo + pac.readUInt32LE(pmo + 0x34) + pac.readUInt32LE(group + 4) + 12;
  };
  const colour = (pmo: number, m: number) => prim(pmo, m) - 12 + 24 + 4;
  pac.writeUInt32LE(0x80000006, mesh(stat, 1) + 8);
  pac.writeUInt32LE(0x80000006, mesh(stat, 2) + 8);
  load(0x2e, pac);
  const farm = world(0x2e);
  assert.deepEqual(farm.slice(0, 6), village.slice(0, 6));
  farm
    .slice(6)
    .forEach((v, k) => assert.ok(v === -village[6 + k]! || (v === 0 && village[6 + k] === 0)));

  assert.equal(pac.readUInt32LE(prim(stat, 0)) >>> 24, 0x04);
  assert.equal(cpu.u32(PAC_ADDR + prim(stat, 0)), 0, "the dome is not drawn");
  assert.equal(pac.readUInt32LE(prim(dyn, 32)) >>> 24, 0x04);
  assert.equal(cpu.u32(PAC_ADDR + prim(dyn, 32)), 0, "nor the haze");
  assert.notEqual(cpu.u32(PAC_ADDR + prim(dyn, 31)), 0, "the clouds are");
  assert.equal(cpu.u16(PAC_ADDR + colour(dyn, 31)), 0x8fff, "in one shade, as solid as by day");
  assert.equal(cpu.u32(PAC_ADDR + mesh(stat, 1) + 8), 0x80000004, "the peaks stand out of the fog");
  assert.equal(cpu.u32(PAC_ADDR + mesh(stat, 2) + 8), 0x80000006, "the shore doesn't");
});

test("village-night.c emits the third-nearest fire on GE Light 3 and 3D starfield+moon in Pokke Village, and stars-only in House", () => {
  const { cpu, blob, hooks } = setupRuntime();
  const drawStub = hooks.calls[0]!;
  const townStub = hooks.calls[1]!;
  const initPacStub = hooks.calls[2]!;
  const rollFn = blob.symbols.get("rf_village_night_roll")!;

  // Roll until night is active.
  for (let i = 0; i < 40; i++) {
    cpu.setU32(SAVE, 1234 + i * 71);
    cpu.call(rollFn, []);
    const s = makeSyntheticSt139Pac();
    cpu.write(PAC_ADDR, s.pac);
    cpu.setU16(SAVE + SAVE_STAGE, 0x8b);
    cpu.call(initPacStub, [0, PAC_ADDR, 1]);
    if (cpu.u8(PAC_ADDR + s.lgtOff + 2) === NIGHT_FOG_RED) break;
  }

  // Place hunter in Pokke Village right at the Item Shop (10806, -610, 9418).
  cpu.setU16(HUNTER + 0x29a, 0x8b);
  cpu.setU32(HUNTER + 0x200, fbits(10806));
  cpu.setU32(HUNTER + 0x204, fbits(-610));
  cpu.setU32(HUNTER + 0x208, fbits(9418));
  cpu.setU32(SKY_BUCKETS, 0);
  for (let b = 0; b < 32; b++) cpu.setU32(BUCKETS + b * 4, 0);
  cpu.call(townStub, [HUD]);
  cpu.call(drawStub, [SCENE]);

  // Execute Layer 2 (stars+moon) and Layer 5 head (fire_on) + tail (fire_off_and_halos).
  const skyNode = cpu.u32(SKY_BUCKETS);
  const head = cpu.u32(BUCKETS);
  const tail = cpu.u32(BUCKETS + 31 * 4);
  assert.ok(skyNode !== 0 && head !== 0 && tail !== 0);
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(cpu.u32(cpu.u32(skyNode) + 12), [skyNode]);
  cpu.call(cpu.u32(cpu.u32(head) + 12), [head]);
  cpu.call(cpu.u32(cpu.u32(tail) + 12), [tail]);
  const end = cpu.u32(LIST_GLOBAL);
  const cmds: number[] = [];
  for (let p = LIST; p < end; p += 4) cmds.push(cpu.u32(p));
  assert.ok(cmds.includes(0x1b000001), "should enable GE Light 3");
  assert.ok(cmds.includes(0x1b000000), "should disable GE Light 3 after Layer 5");
  assert.ok(cmds.includes(0x040303c0), "should emit GU_TRIANGLES for 960 star+moon vertices");
  assert.ok(cmds.includes(0x040300b4), "should emit GU_TRIANGLES for the 6 halos' 180 vertices");
  // The 5 ground pools: 50 triangles each, as indices into 31 points each.
  assert.ok(cmds.includes(0x040302ee), "should emit GU_TRIANGLES for the 5 pools' 750 indices");

  // The ground mist: one sheet of 12 x 12 cells (864 indices).
  assert.equal(cmds.filter((c) => c === 0x04030360).length, 1, "one sheet of ground mist");
  assert.ok(cmds.includes(0x1200091c), "the mist is drawn with u8 indices");

  // Light 3 is a point light at the third-nearest source: past the shop and the Smithy, the Armory.
  const lt3 = cmds.indexOf(0x62000100);
  assert.ok(lt3 >= 0, "light 3 is a point light");
  const float = (w: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE((w & 0xffffff) << 8);
    return b.readFloatLE(0);
  };
  assert.ok(Math.abs(float(cmds[lt3 + 1]!) - 11400) < 2, "at the Armory's x");

  // Now check Hunter's House (0x42): stars drawn in Layer 2, and no Light 3: its two sources take 0 and 1.
  cpu.setU16(HUNTER + 0x29a, 0x42);
  cpu.setU32(HUNTER + 0x200, fbits(1926));
  cpu.setU32(HUNTER + 0x204, fbits(50));
  cpu.setU32(HUNTER + 0x208, fbits(781));
  cpu.setU32(SKY_BUCKETS, 0);
  for (let b = 0; b < 32; b++) cpu.setU32(BUCKETS + b * 4, 0);
  cpu.call(townStub, [HUD]);
  cpu.call(drawStub, [SCENE]);
  const houseSky = cpu.u32(SKY_BUCKETS);
  assert.ok(houseSky !== 0);
  assert.equal(cpu.u32(BUCKETS), 0, "nothing in the House's Layer 5");
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(cpu.u32(cpu.u32(houseSky) + 12), [houseSky]);
  const houseEnd = cpu.u32(LIST_GLOBAL);
  const houseCmds: number[] = [];
  for (let p = LIST; p < houseEnd; p += 4) houseCmds.push(cpu.u32(p));
  assert.ok(!houseCmds.includes(0x1b000001), "the House leaves Light 3 off");
  assert.ok(houseCmds.includes(0x040303c0), "House should draw 3D starfield+moon through window");
  assert.ok(!houseCmds.includes(0x04030360), "House should not draw the village's mist");
  assert.ok(!houseCmds.includes(0x040300b4), "House should not draw outdoor village halos");
  assert.ok(!houseCmds.includes(0x040302ee), "House should not draw the village's pools");
});

test("village-night.c takes the village and the House into the night with or without the village's Item Box in their pack", () => {
  const { cpu, hooks } = setupRuntime(2); // always night
  const load = (stage: number, dynamicMeshes: number) => {
    const sample = makeSyntheticSt139Pac({ staticMeshes: 22, dynamicMeshes, textures: 42 });
    cpu.write(PAC_ADDR, sample.pac);
    cpu.setU16(SAVE + SAVE_STAGE, stage);
    cpu.call(hooks.calls[2]!, [0, PAC_ADDR, 1]);
    return !cpu.bytes(PAC_ADDR, sample.pac.length).equals(sample.pac);
  };
  for (const stage of [0x8b, 0x42]) {
    assert.ok(load(stage, CHEST_PROP_MESH), "the disc's own pack");
    assert.ok(load(stage, CHEST_PROP_MESH + 1), "with the Item Box as one more prop");
    assert.ok(!load(stage, CHEST_PROP_MESH + 2), "a pack of another shape is left alone");
  }
});

test("village-night.c takes the Farm, the Felyne Kitchen and the Gathering Hall into the night, and leaves other packs alone", () => {
  const { cpu, blob, hooks } = setupRuntime();
  const initPacStub = hooks.calls[2]!;
  const rollFn = blob.symbols.get("rf_village_night_roll")!;
  const load = (stage: number, ...args: Parameters<typeof makeSyntheticSt139Pac>) => {
    const sample = makeSyntheticSt139Pac(...args);
    cpu.write(PAC_ADDR, sample.pac);
    cpu.setU16(SAVE + SAVE_STAGE, stage);
    cpu.call(initPacStub, [0, PAC_ADDR, 1]);
    return sample;
  };
  // Roll until it is night.
  for (let i = 0; i < 40; i++) {
    cpu.setU32(SAVE, 4321 + i * 97);
    cpu.call(rollFn, []);
    const s = load(0x8b);
    if (cpu.u8(PAC_ADDR + s.lgtOff + 2) === NIGHT_FOG_RED) break;
  }
  const pal = (s: { tmhOff: number }, image: number, entry: number) => [
    ...cpu.bytes(PAC_ADDR + s.tmhOff + 16 + image * IMAGE_BYTES + PALETTE_AT + entry * 4, 3),
  ];
  const f32 = (at: number) => cpu.bytes(at, 4).readFloatLE(0);
  const day = [240, 245, 245];

  // The Farm (0x2e): outdoors, so fog, moonlight, and every texture graded; the fog ends further off.
  const farm = load(0x2e, { staticMeshes: 9, dynamicMeshes: 73, textures: 44 });
  assert.equal(cpu.u8(PAC_ADDR + farm.lgtOff + 2), NIGHT_FOG_RED);
  assert.equal(f32(PAC_ADDR + farm.lgtOff + 0x0a), 26000);
  assert.ok(pal(farm, 3, 15)[0]! < 120, "the Farm's ground textures are graded");
  assert.ok(pal(farm, 1, 15)[2]! < 40, "the Farm's sky is near black");
  assert.ok(pal(farm, 19, 15)[1]! < 100, "the Farm's far peaks are dim");
  // The day's glare over the screen, a colour a corner, is clear in all four.
  for (const at of [0x8a, 0x8e, 0x92, 0x96])
    assert.equal(cpu.u8(PAC_ADDR + farm.lgtOff + at + 3), 0, `glare at 0x${at.toString(16)}`);
  // The moon hangs over the lake, at +z, and its light comes from there.
  assert.ok(f32(PAC_ADDR + farm.lgtOff + 0x16) < 0, "the moon's light comes off the lake");
  assert.deepEqual(pal(farm, 36, 15), [0, 0, 0], "the rainbow is gone");
  assert.equal(
    cpu.u8(PAC_ADDR + farm.tmhOff + 16 + 36 * IMAGE_BYTES + PALETTE_AT + 15 * 4 + 3),
    0,
    "and its alpha, which would draw it black",
  );

  // The Kitchen (0x0d): indoors, so only the view through the windows is graded.
  const kitchen = load(0x0d, { staticMeshes: 7, dynamicMeshes: 47, textures: 49 }, [
    { color: 0xffdd, pos: [4300, 100, 5800] }, // by the far wall, in the snow light falling in by day
    { color: 0xf666, pos: [4300, 100, 5900] }, // by the far wall, in shade
    { color: 0xfcdf, pos: [5324, 58, 5250] }, // by the oven, warm by day
    { color: 0xfdcc, pos: [4300, 100, 5700] }, // a step bluer than red, in the snow light
    { color: 0xfccc, pos: [4300, 100, 5600] }, // as bright, but neutral
    { color: 0xf633, pos: [4300, 100, 5500] }, // bluer than red, but dim
    { color: 0xf333, pos: [4300, 100, 5400] }, // as dim, but neutral
  ]);
  const nibbles = (n: number) => {
    const c = cpu.u16(PAC_ADDR + kitchen.shopVertOff + n * 12);
    return [c & 0xf, (c >> 4) & 0xf, (c >> 8) & 0xf];
  };
  const [daylit, shade, oven] = [nibbles(0), nibbles(1), nibbles(2)];
  assert.ok(daylit[2]! <= daylit[0]!, "the snow light's blue is gone");
  assert.ok(daylit[0]! <= 6, "and its brightness");
  assert.ok(daylit[0]! / shade[0]! < 0xd / 0x6, "the daylit side sinks towards the shade");
  assert.deepEqual(
    [shade, oven],
    [
      [4, 3, 3],
      [10, 8, 6],
    ],
    "the rest of the room only dims, as before",
  );
  const [step, neutral, dimStep, dimNeutral] = [nibbles(3), nibbles(4), nibbles(5), nibbles(6)];
  assert.ok(
    step[2]! < step[0]! && step[0]! < neutral[0]!,
    "a step of blue is most of the snow light: it sinks",
  );
  assert.ok(step[2]! > 0, "but not to black");
  assert.deepEqual(dimStep, dimNeutral, "a dim vertex loses its blue too, but no brightness");
  assert.equal(cpu.u8(PAC_ADDR + kitchen.lgtOff + 2), NIGHT_FOG_RED);
  assert.equal(f32(PAC_ADDR + kitchen.lgtOff + 0x0a), 100000, "the Kitchen's fog range stays");
  assert.ok(
    f32(PAC_ADDR + kitchen.lgtOff + 0x32) > f32(PAC_ADDR + kitchen.lgtOff + 0x3a),
    "the Kitchen is lit by its fire: more red than blue",
  );
  assert.deepEqual(pal(kitchen, 5, 15), day, "food and furniture keep their colours");
  assert.ok(pal(kitchen, 13, 15)[1]! < 60, "the mountains outside are dark");
  assert.ok(pal(kitchen, 24, 15)[0]! < 120, "the trees outside are graded");

  // 16-bit palettes: the greenery outside the Kitchen's windows (tex[22]) is RGBA5551. Each format
  // is graded as its colours would be in 8888 (tex[23], also graded), to the nearest step.
  const tex = (s: { tmhOff: number }, image: number) =>
    s.tmhOff + 16 + image * IMAGE_BYTES + PALETTE_AT;
  const kitchenShape = { staticMeshes: 7, dynamicMeshes: 47, textures: 49 };
  const formats = [
    { fmt: 0, bits: [5, 6, 5, 0], words: [0xffff, 0x07e0, 0x201f, 0x0841] },
    { fmt: 1, bits: [5, 5, 5, 1], words: [0xffff, 0x83e0, 0xfc1f, 0x8421, 0x7fff] },
    { fmt: 2, bits: [4, 4, 4, 4], words: [0xffff, 0xf0f0, 0x8f0f, 0xf111] },
  ];
  const decode = (word: number, bits: number[]) => {
    let shift = 0;
    return bits.map((n, k) => {
      if (n === 0) return 255;
      const v = (word >> shift) & ((1 << n) - 1);
      shift += n;
      return k === 3 && n === 1 ? v * 255 : Math.floor((v * 255) / ((1 << n) - 1));
    });
  };
  for (const { fmt, bits, words } of formats) {
    const sample = makeSyntheticSt139Pac(kitchenShape);
    sample.pac.writeUInt32LE(fmt, tex(sample, 22) - 8);
    words.forEach((w, c) => {
      sample.pac.writeUInt16LE(w, tex(sample, 22) + c * 2);
      sample.pac.set(decode(w, bits), tex(sample, 23) + c * 4);
    });
    cpu.write(PAC_ADDR, sample.pac);
    cpu.setU16(SAVE + SAVE_STAGE, 0x0d);
    cpu.call(initPacStub, [0, PAC_ADDR, 1]);
    words.forEach((w, c) => {
      const got = decode(cpu.u16(PAC_ADDR + tex(sample, 22) + c * 2), bits);
      const want = cpu.bytes(PAC_ADDR + tex(sample, 23) + c * 4, 4);
      bits.forEach((n, k) => {
        if (n === 0) return;
        const half = n === 1 ? 0 : Math.ceil(255 / ((1 << n) - 1) / 2) + 1;
        const expect = n === 1 ? (w >> 15) * 255 : want[k]!;
        assert.ok(
          Math.abs(got[k]! - expect) <= half,
          `format ${fmt}, entry ${c}, channel ${k}: ${got[k]} is ${expect} to the nearest step`,
        );
      });
    });
    assert.ok(
      decode(cpu.u16(PAC_ADDR + tex(sample, 22)), bits)[0]! < 128,
      `format ${fmt}: the snow is dark by night`,
    );
  }
  // Left as they are: a 16-bit palette whose role needs more than 16 bits (the sunbeams, tex[42],
  // go black by their alpha), a format past the GE's four, and palettes whose entries run past their
  // image, also by so many that counting their bytes overflows.
  for (const [image, fmt, entries] of [
    [42, 1, 16],
    [22, 4, 16],
    [22, 1, 1000],
    [22, 1, 0x80000001],
    [22, 3, 0x40000001],
  ] as const) {
    const sample = makeSyntheticSt139Pac(kitchenShape);
    sample.pac.writeUInt32LE(fmt, tex(sample, image) - 8);
    sample.pac.writeUInt32LE(entries, tex(sample, image) - 4);
    const before = Buffer.from(sample.pac.subarray(tex(sample, image), tex(sample, image) + 64));
    cpu.write(PAC_ADDR, sample.pac);
    cpu.setU16(SAVE + SAVE_STAGE, 0x0d);
    cpu.call(initPacStub, [0, PAC_ADDR, 1]);
    assert.deepEqual(
      [...cpu.bytes(PAC_ADDR + tex(sample, image), 64)],
      [...before],
      `tex[${image}], format ${fmt}, ${entries} entries: left as it was`,
    );
  }

  // The Gathering Hall (0x55): its fog and torchlight stay; the mountains past the doorway and the
  // daylight go dark.
  const hallPack = load(0x55, { staticMeshes: 4, dynamicMeshes: 9, textures: 29 });
  assert.equal(cpu.u8(PAC_ADDR + hallPack.lgtOff + 2), 0xdd, "the Hall's fog stays");
  for (const at of [0x8a, 0x8e, 0x92, 0x96])
    assert.equal(cpu.u8(PAC_ADDR + hallPack.lgtOff + at + 3), 0, "no haze over the Hall");
  assert.ok(f32(PAC_ADDR + hallPack.lgtOff + 0x7e) > 100000);
  assert.ok(pal(hallPack, 1, 15)[1]! < 60, "the mountains past the Hall's doorway are dark");
  assert.ok(pal(hallPack, 20, 15)[0]! < 120, "the snow outside is graded");
  assert.deepEqual(pal(hallPack, 27, 15), [0, 0, 0], "the daylight shafts are gone");
  assert.deepEqual(pal(hallPack, 5, 15), day, "the Hall's own textures stay");

  // A pack that isn't the stage's shape, and a stage that has no night, are left as they were.
  const odd = load(0x2e);
  assert.equal(cpu.u8(PAC_ADDR + odd.lgtOff + 2), 0xdd);
  const hall = load(0x55);
  assert.equal(cpu.u8(PAC_ADDR + hall.lgtOff + 2), 0xdd);
  assert.deepEqual(pal(hall, 3, 15), day);
});

// arcade_task's block on the EU disc, from its heap's address to the call after the load.
const SCHOOL_WORDS = [
  0x3c0209a1, 0x8c44b540, 0x2405000f, 0x3c020005, 0x0e2261a5, 0x34461500, 0x3c03089d, 0x8c64c434,
  0x24050023, 0x00403021, 0x8c990000, 0x2407ffff, 0x00004021, 0x8f390034, 0x00004821, 0x0320f809,
  0x240a0001, 0x8203008c, 0x24630001, 0x10000176, 0xa203008c, 0x3c02089d, 0x8c44c434, 0x8c990000,
  0x8f390038, 0x0320f809, 0x00000000, 0x1440016e, 0x00000000, 0x8203008c, 0x24630001, 0x1000016a,
  0xa203008c, 0x3c0208a6, 0x0e22065c, 0x8c442d8c,
];

test("village-night.c rolls the night owed after a training quest before grading the School's pictures", () => {
  const { cpu, hooks } = setupRuntime();
  const [, , initPacStub, allocStub, readyStub] = hooks.calls;
  const pictures = makeMinimalTmh(5);
  const seen = { night: false, day: false };
  for (let i = 0; i < 60 && !(seen.night && seen.day); i++) {
    cpu.setU32(SAVE, 9876 + i * 131);
    cpu.call(hooks.stubs[0]!, [0]); // a quest frame: a roll is owed
    cpu.call(allocStub!, [0, 0xf, 0x51500]);
    cpu.write(SCHOOL_BUF, pictures);
    cpu.call(readyStub!, [0]);
    const graded = cpu.u8(SCHOOL_BUF + 16 + PALETTE_AT + 15 * 4) !== 240;
    // The village outside is in the state the pictures were graded for: no second roll.
    const village = makeSyntheticSt139Pac();
    cpu.write(PAC_ADDR, village.pac);
    cpu.setU16(SAVE + SAVE_STAGE, 0x8b);
    cpu.call(initPacStub!, [0, PAC_ADDR, 1]);
    assert.equal(cpu.u8(PAC_ADDR + village.lgtOff + 2) === NIGHT_FOG_RED, graded);
    seen[graded ? "night" : "day"] = true;
  }
  assert.ok(seen.night && seen.day);
});

test("findSchoolPictures finds arcade_task's buffer and its first call with the pictures loaded", () => {
  const found = findSchoolPictures(makeFakeLobbyTask(GAME_TASK, SCHOOL_WORDS, 0x618));
  assert.notEqual(typeof found, "string");
  if (typeof found === "string") return;
  assert.deepEqual(found.alloc, { call: CALL_SCHOOL_ALLOC, target: SCHOOL_ALLOC_TARGET });
  assert.deepEqual(found.ready, { call: CALL_SCHOOL_READY, target: SCHOOL_READY_TARGET });
});

test("findSchoolPictures refuses a block that isn't the load, or one whose calls aren't calls", () => {
  assert.equal(typeof findSchoolPictures(makeFakeLobbyTask(GAME_TASK, [0, 0, 0, 0])), "string");
  const noAlloc = SCHOOL_WORDS.map((w, i) => (i === 4 ? 0 : w));
  assert.equal(typeof findSchoolPictures(makeFakeLobbyTask(GAME_TASK, noAlloc)), "string");
  const noReady = SCHOOL_WORDS.map((w, i) => (i === 34 ? 0 : w));
  assert.equal(typeof findSchoolPictures(makeFakeLobbyTask(GAME_TASK, noReady)), "string");
  const twice = [...SCHOOL_WORDS, ...SCHOOL_WORDS];
  assert.equal(typeof findSchoolPictures(makeFakeLobbyTask(GAME_TASK, twice)), "string");
});

test("village-night.c grades the Training School's pictures at night, once, and only those", () => {
  const { cpu, blob, hooks } = setupRuntime();
  const [, , initPacStub, allocStub, readyStub] = hooks.calls;
  const rollFn = blob.symbols.get("rf_village_night_roll")!;
  const pictures = makeMinimalTmh(5);
  const colour = (image: number) => [
    ...cpu.bytes(SCHOOL_BUF + 16 + image * IMAGE_BYTES + PALETTE_AT + 15 * 4, 3),
  ];
  const day = [240, 245, 245];
  const seen = { night: false, day: false };
  for (let i = 0; i < 60 && !(seen.night && seen.day); i++) {
    cpu.setU32(SAVE, 4321 + i * 97);
    cpu.call(rollFn, []);
    const village = makeSyntheticSt139Pac();
    cpu.write(PAC_ADDR, village.pac);
    cpu.setU16(SAVE + SAVE_STAGE, 0x8b);
    cpu.call(initPacStub!, [0, PAC_ADDR, 1]);
    const night = cpu.u8(PAC_ADDR + village.lgtOff + 2) === NIGHT_FOG_RED;

    // The game's own allocation is what arcade_task gets back.
    assert.equal(cpu.call(allocStub!, [0, 0xf, 0x51500]), SCHOOL_BUF);
    cpu.write(SCHOOL_BUF, pictures);
    cpu.call(readyStub!, [0]);
    if (!night) {
      seen.day = true;
      for (let image = 0; image < 5; image++) assert.deepEqual(colour(image), day);
      continue;
    }
    seen.night = true;
    const room = colour(0);
    const front = colour(2);
    assert.ok(room[0]! < 200 && front[0]! < room[0]!, "the front is darker than the rooms");
    assert.deepEqual(colour(4), front, "the path is outdoors too");
    for (let image = 0; image < 5; image++) {
      assert.equal(cpu.u8(SCHOOL_BUF + 16 + image * IMAGE_BYTES + 32), 1, "not the day's pixels");
    }
    // The call runs every frame of its step: the pictures aren't graded again.
    cpu.call(readyStub!, [0]);
    assert.deepEqual(colour(2), front);
    // A buffer that doesn't hold the five pictures is left alone.
    cpu.call(allocStub!, [0, 0xf, 0x51500]);
    cpu.write(SCHOOL_BUF, makeMinimalTmh(4));
    cpu.call(readyStub!, [0]);
    assert.deepEqual(colour(2), day);
  }
  assert.ok(seen.night && seen.day);
});

/** Words from the list's start to the write pointer. */
function listWords(cpu: Cpu): number[] {
  const out: number[] = [];
  for (let p = LIST; p < cpu.u32(LIST_GLOBAL); p += 4) out.push(cpu.u32(p));
  return out;
}

const f24 = (w: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(((w & 0xffffff) << 8) >>> 0);
  return b.readFloatLE(0);
};

/** Rolls until the village loads by night. */
function nightVillage(
  cpu: Cpu,
  blob: ReturnType<typeof setupRuntime>["blob"],
  initPacStub: number,
) {
  const rollFn = blob.symbols.get("rf_village_night_roll")!;
  for (let i = 0; i < 40; i++) {
    cpu.setU32(SAVE, 4321 + i * 97);
    cpu.call(rollFn, []);
    const s = makeSyntheticSt139Pac();
    cpu.write(PAC_ADDR, s.pac);
    cpu.setU16(SAVE + SAVE_STAGE, 0x8b);
    cpu.call(initPacStub, [0, PAC_ADDR, 1]);
    if (cpu.u8(PAC_ADDR + s.lgtOff + 2) === NIGHT_FOG_RED) return s;
  }
  throw new Error("never night");
}

/** One frame with the hunter at (x, y, z) on `stage`: the town HUD's call, then the scene's draw. */
function frame(
  cpu: Cpu,
  hooks: ReturnType<typeof setupRuntime>["hooks"],
  stage: number,
  at: number[],
) {
  cpu.setU16(HUNTER + 0x29a, stage);
  at.forEach((v, k) => cpu.setU32(HUNTER + 0x200 + k * 4, fbits(v)));
  cpu.setU32(SKY_BUCKETS, 0);
  for (let b = 0; b < 32; b++) cpu.setU32(BUCKETS + b * 4, 0);
  cpu.call(hooks.calls[1]!, [HUD]);
  cpu.call(hooks.calls[0]!, [SCENE]);
}

test("village-night.c turns the game's lights 0 and 1 into the two nearest fires after it writes a character's", () => {
  const { cpu, blob, hooks } = setupRuntime();
  const sample = nightVillage(cpu, blob, hooks.calls[2]!);
  // The moon has moved to light 2: its direction comes down out of the sky.
  const f32 = (at: number) => cpu.bytes(at, 4).readFloatLE(0);
  const lgt = PAC_ADDR + sample.lgtOff;
  assert.ok(f32(lgt + 0x2a) < 0, "light 2's direction is the moon's");
  assert.ok(f32(lgt + 0x52) > f32(lgt + 0x4a), "the moon on light 2 is cool: more blue than red");

  // At the campfire: it is the nearest, then the Smithy's forge or a shop.
  frame(cpu, hooks, 0x8b, [10509, -700, 8600]);
  for (const call of [hooks.calls[5]!, hooks.calls[6]!]) {
    cpu.setU32(LIST_GLOBAL, LIST);
    cpu.call(call, [0, 0]);
    const words = listWords(cpu);
    assert.equal(words[0], GAME_LIGHTS, "the game's own lights come first");
    assert.ok(
      words.includes(0x5f000100) && words.includes(0x60000100),
      "lights 0 and 1 are point lights",
    );
    const x0 = words[words.indexOf(0x5f000100) + 1]!;
    assert.ok(Math.abs(f24(x0) - 10509) < 2, "light 0 is at the campfire");
    const diffuse = words.find((w) => w >>> 24 === 0x90)!;
    const [r, g, b] = [diffuse & 0xff, (diffuse >> 8) & 0xff, (diffuse >> 16) & 0xff];
    assert.ok(r > g && g > b && r > 100, `the campfire's light is warm (${r}, ${g}, ${b})`);
  }

  // The fire's light moves from frame to frame.
  const seen = new Set<number>();
  for (let n = 0; n < 40; n++) {
    frame(cpu, hooks, 0x8b, [10509, -700, 8600]);
    cpu.setU32(LIST_GLOBAL, LIST);
    cpu.call(hooks.calls[5]!, [0, 0]);
    seen.add(listWords(cpu).find((w) => w >>> 24 === 0x90)!);
  }
  assert.ok(seen.size > 5, "the campfire flickers");

  // In the House, its hearth and candles.
  frame(cpu, hooks, 0x42, [1926, 50, 900]);
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(hooks.calls[5]!, [0, 0]);
  const house = listWords(cpu);
  assert.ok(
    Math.abs(f24(house[house.indexOf(0x5f000100) + 3]!) - 781) < 2,
    "light 0 is the hearth",
  );
  assert.ok(Math.abs(f24(house[house.indexOf(0x60000100) + 3]!) - 1176) < 2, "light 1 the candles");
});

/** A world matrix, as a character's draw writes it after its lights: identity, at `at`. */
function worldMatrix(cpu: Cpu, at: number[]) {
  let p = cpu.u32(LIST_GLOBAL);
  const m = [1, 0, 0, 0, 1, 0, 0, 0, 1, ...at];
  cpu.setU32(p, 0x3a000000);
  p += 4;
  for (const v of m) {
    cpu.setU32(p, 0x3b000000 | (fbits(v) >>> 8));
    p += 4;
  }
  cpu.setU32(LIST_GLOBAL, p);
}

/** Light n's x and its diffuse colour's red, from the words at `at`. */
function lightAt(cpu: Cpu, at: number, n: number) {
  const words: number[] = [];
  for (let p = at; p < cpu.u32(LIST_GLOBAL); p += 4) words.push(cpu.u32(p));
  const k = words.indexOf((0x5f + n) * 0x1000000 + 0x100);
  return { x: f24(words[k + 1]!), red: words[k + 9]! & 0xff };
}

test("village-night.c lights each character by the fires nearest it, once its world matrix is in the list", () => {
  const { cpu, blob, hooks } = setupRuntime();
  nightVillage(cpu, blob, hooks.calls[2]!);
  const [lightsA, lightsB] = [hooks.calls[5]!, hooks.calls[6]!];
  // The hunter at the campfire; a villager at the Gathering Hall's door, across the square.
  frame(cpu, hooks, 0x8b, [10509, -700, 8600]);
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(lightsA, [0, 0]);
  assert.ok(Math.abs(lightAt(cpu, LIST, 0).x - 10509) < 2, "the hunter's until the matrix comes");
  cpu.setU32(cpu.u32(LIST_GLOBAL), 0x21000001); // what the game writes between them
  cpu.setU32(LIST_GLOBAL, cpu.u32(LIST_GLOBAL) + 4);
  worldMatrix(cpu, [8900, -650, 9100]);
  cpu.call(lightsB, [0, 1]);
  assert.ok(Math.abs(lightAt(cpu, LIST, 0).x - 8950) < 2, "light 0 is the Gathering Hall's");
  assert.ok(Math.abs(lightAt(cpu, LIST, 1).x - 10509) < 2, "light 1 the campfire");

  // Found as well when the next character's lights come first, or at Layer 5's tail.
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(lightsA, [0, 0]);
  worldMatrix(cpu, [10140, -150, 11400]);
  cpu.call(lightsA, [0, 0]);
  assert.ok(Math.abs(lightAt(cpu, LIST, 0).x - 10120) < 2, "the House door's, before the next");
  frame(cpu, hooks, 0x8b, [10509, -700, 8600]);
  const tail = cpu.u32(BUCKETS + 31 * 4);
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(lightsA, [0, 0]);
  worldMatrix(cpu, [11600, -650, 9300]);
  cpu.call(cpu.u32(cpu.u32(tail) + 12), [tail]);
  assert.ok(Math.abs(lightAt(cpu, LIST, 0).x - 11490) < 2, "the Smithy's, at the tail");

  // A matrix that isn't whole, or comes too late, leaves the hunter's.
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(lightsA, [0, 0]);
  worldMatrix(cpu, [8900, -650, 9100]);
  cpu.setU32(cpu.u32(LIST_GLOBAL) - 4, 0x21000000); // its last word isn't the matrix's
  cpu.call(lightsB, [0, 1]);
  assert.ok(Math.abs(lightAt(cpu, LIST, 0).x - 10509) < 2, "not a whole matrix");
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(lightsA, [0, 0]);
  for (let k = 0; k < 16; k++) {
    cpu.setU32(cpu.u32(LIST_GLOBAL), 0x21000001);
    cpu.setU32(LIST_GLOBAL, cpu.u32(LIST_GLOBAL) + 4);
  }
  worldMatrix(cpu, [8900, -650, 9100]);
  cpu.call(lightsB, [0, 1]);
  assert.ok(Math.abs(lightAt(cpu, LIST, 0).x - 10509) < 2, "a matrix too far on");
  // Nor one left in the frame's other list, 0x40000 bytes back, even with a matrix after it.
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(lightsA, [0, 0]);
  worldMatrix(cpu, [8900, -650, 9100]);
  const endOfMatrix = cpu.u32(LIST_GLOBAL);
  cpu.setU32(LIST_GLOBAL, LIST + 0x40000);
  cpu.call(lightsB, [0, 1]);
  cpu.setU32(LIST_GLOBAL, endOfMatrix);
  assert.ok(Math.abs(lightAt(cpu, LIST, 0).x - 10509) < 2, "not one in the other list");
  // Nor is one from the frame before carried into the next.
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(lightsA, [0, 0]);
  frame(cpu, hooks, 0x8b, [10509, -700, 8600]);
  worldMatrix(cpu, [8900, -650, 9100]);
  cpu.call(lightsB, [0, 1]);
  assert.ok(Math.abs(lightAt(cpu, LIST, 0).x - 10509) < 2, "a new frame drops it");
});

test("village-night.c leaves the game's lights alone by day and in quests", () => {
  const { cpu, blob, hooks } = setupRuntime();
  const lights = hooks.calls[5]!;
  // By day: never rolled night, in the village or on the Farm.
  for (const stage of [0x8b, 0x2e]) {
    frame(cpu, hooks, stage, [10509, -700, 8600]);
    cpu.setU32(LIST_GLOBAL, LIST);
    cpu.call(lights, [0, 0]);
    assert.deepEqual(listWords(cpu), [GAME_LIGHTS]);
  }

  nightVillage(cpu, blob, hooks.calls[2]!);

  // In the village, then off on a quest: its frames, and a scene drawn outside town, end it.
  frame(cpu, hooks, 0x8b, [10509, -700, 8600]);
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(lights, [0, 0]);
  assert.ok(listWords(cpu).length > 1, "lit in the village");
  cpu.call(hooks.stubs[0]!, [0]);
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(lights, [0, 0]);
  assert.deepEqual(listWords(cpu), [GAME_LIGHTS], "not in a quest");
  frame(cpu, hooks, 0x8b, [10509, -700, 8600]);
  cpu.call(hooks.calls[0]!, [SCENE]); // a scene drawn with no town HUD
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(lights, [0, 0]);
  assert.deepEqual(listWords(cpu), [GAME_LIGHTS], "not outside town");
});

test("village-night.c sprinkles blinking fireflies over the Farm at night, and none by day", () => {
  const { cpu, blob, hooks } = setupRuntime();
  // By day the Farm's Layer 5 is left alone.
  frame(cpu, hooks, 0x2e, [3000, -200, 4000]);
  assert.equal(cpu.u32(BUCKETS + 31 * 4), 0, "no fireflies by day");

  nightVillage(cpu, blob, hooks.calls[2]!);
  let verts = 0;
  const centres = (): { x: number; y: number; z: number; r: number; g: number; b: number }[] => {
    const out = [];
    for (let i = 0; i < 48; i++) {
      const at = verts + i * 13 * 12;
      const c = cpu.u32(at);
      const s16 = (o: number) => (cpu.u16(at + o) << 16) >> 16;
      out.push({
        x: s16(4),
        y: s16(6),
        z: s16(8),
        r: c & 0xff,
        g: (c >>> 8) & 0xff,
        b: (c >>> 16) & 0xff,
      });
    }
    return out;
  };
  const levels: number[][] = [];
  for (let f = 0; f < 200; f++) {
    frame(cpu, hooks, 0x2e, [3000, -200, 4000]);
    assert.ok(cpu.u32(SKY_BUCKETS) !== 0, "the night's sky behind the Farm");
    const node = cpu.u32(BUCKETS + 31 * 4);
    assert.ok(node !== 0, "fireflies at Layer 5's tail");
    cpu.setU32(LIST_GLOBAL, LIST);
    cpu.call(cpu.u32(cpu.u32(node) + 12), [node]);
    const cmds = listWords(cpu);
    assert.ok(cmds.includes(0x1200111c), "drawn with u16 indices");
    assert.ok(cmds.includes(0x04030a20), "48 flies of 18 triangles");
    assert.ok(!cmds.includes(0x1b000001), "no fire light on the Farm");
    // The world matrix is moved to the hunter.
    const vaddr = cmds.findIndex((c) => c >>> 24 === 0x01);
    // Written through the uncached mirror, as the GE reads them.
    verts = (0x40000000 | ((cmds[vaddr - 1]! & 0x0f0000) << 8) | (cmds[vaddr]! & 0xffffff)) >>> 0;
    const wn = cmds.indexOf(0x3a000000);
    assert.ok(Math.abs(f24(cmds[wn + 10]!) - 3000) < 1);
    assert.ok(Math.abs(f24(cmds[wn + 12]!) - 4000) < 1);
    const cs = centres();
    for (const c of cs) {
      assert.ok(
        Math.abs(c.x) <= 1600 && Math.abs(c.z) <= 1600,
        "within the square around the hunter",
      );
      assert.ok(c.g >= c.r && c.r >= c.b, "pale yellow-green");
    }
    levels.push(cs.map((c) => c.g));
    // The hunter is 176 tall. Of each 16 flies, 9 hang about the head, 5
    // (FLY_BANDS 0x1249) float above it and the last 2 keep low, each
    // drifting up to 30 either way.
    cs.forEach((c, i) => {
      const band = i & 15;
      const [lo, hi, what] =
        band >= 14
          ? [25, 88, "low over the grass"]
          : (0x1249 >> band) & 1
            ? [220, 347, "above the head"]
            : [140, 203, "about the head"];
      assert.ok(c.y >= lo - 30 && c.y <= hi + 30, `fly ${i} ${what} (${c.y})`);
    });
  }
  // Each fly flashes and goes dark again, a tenth as bright or less between flashes.
  const flashed = levels[0]!.filter((_, i) => {
    const g = levels.map((l) => l[i]!);
    return Math.max(...g) >= 40 && Math.min(...g) * 10 <= Math.max(...g);
  });
  assert.ok(flashed.length >= 24, `most flies flash within 200 frames (${flashed.length})`);

  // Back in the village, the Farm's fireflies are gone.
  frame(cpu, hooks, 0x8b, [10509, -700, 8600]);
  const tail = cpu.u32(BUCKETS + 31 * 4);
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(cpu.u32(cpu.u32(tail) + 12), [tail]);
  assert.ok(!listWords(cpu).includes(0x04030a20), "no fireflies in the village");
});

test("village-night.c lights each character on the Farm by the firefly that lights it most, on light 3 alone", () => {
  const { cpu, blob, hooks } = setupRuntime();
  nightVillage(cpu, blob, hooks.calls[2]!);
  const [lightsA, lightsB] = [hooks.calls[5]!, hooks.calls[6]!];
  const hunter = [3000, -200, 4000];
  // Some frames in, so the flies are flashing.
  for (let f = 0; f < 30; f++) frame(cpu, hooks, 0x2e, hunter);
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(lightsA, [0, 0]);
  const words = listWords(cpu);
  assert.equal(words.length, 11, "the game's lights, then one of ours");
  assert.equal(words[1], 0x62000100, "light 3 is a point light");
  const light = (at: number[]) => ({
    x: f24(at[1]!),
    y: f24(at[2]!),
    z: f24(at[3]!),
    diffuse: at[8]! & 0xffffff,
  });
  const own = light(words.slice(1));
  const [r, g, b] = [own.diffuse & 0xff, (own.diffuse >> 8) & 0xff, own.diffuse >> 16];
  assert.ok(g > 0 && g >= r && r >= b, "green, as the flies are");
  assert.ok(Math.hypot(own.x - hunter[0]!, own.z - hunter[2]!) < 1600, "a fly around the hunter");

  // A Felyne right by that fly keeps it; one far across the Farm gets a fly nearer it.
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(lightsA, [0, 0]);
  worldMatrix(cpu, [own.x, own.y - 20, own.z]);
  cpu.call(lightsB, [0, 1]);
  const near = light(listWords(cpu).slice(1));
  assert.ok(Math.abs(near.x - own.x) < 1 && Math.abs(near.z - own.z) < 1, "the same fly");
  const far = [own.x + 900, own.y, own.z - 700];
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(lightsA, [0, 0]);
  worldMatrix(cpu, far);
  cpu.call(lightsB, [0, 1]);
  const other = light(listWords(cpu).slice(1));
  assert.ok(
    Math.hypot(other.x - far[0]!, other.z - far[2]!) < Math.hypot(own.x - far[0]!, own.z - far[2]!),
    "a fly nearer the far Felyne",
  );

  // Light 3 is on through Layer 5, and off again at its tail, where the flies are drawn.
  frame(cpu, hooks, 0x2e, hunter);
  const head = cpu.u32(BUCKETS);
  const tail = cpu.u32(BUCKETS + 31 * 4);
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(cpu.u32(cpu.u32(head) + 12), [head]);
  cpu.call(cpu.u32(cpu.u32(tail) + 12), [tail]);
  const layer = listWords(cpu);
  assert.ok(
    layer.indexOf(0x1b000001) >= 0 && layer.indexOf(0x1b000001) < layer.indexOf(0x1b000000),
  );
  assert.ok(layer.indexOf(0x62000100) < layer.indexOf(0x1b000001), "the hunter's fly before it");
  assert.ok(layer.indexOf(0x1b000000) < layer.indexOf(0x04030a20), "off before the flies");
  // Lights 0 and 1 stay the game's moon and fill.
  assert.ok(!layer.includes(0x5f000100) && !layer.includes(0x60000100));
});

test("village-night.c keeps the characters' lights in place as photo mode's camera moves, with time stopped", () => {
  const { cpu, blob, hooks } = setupRuntime();
  nightVillage(cpu, blob, hooks.calls[2]!);
  for (const [stage, light, at] of [
    [0x8b, 0x5f000100, [10509, -700, 8600]],
    [0x2e, 0x62000100, [3000, -200, 4000]],
  ] as const) {
    for (let f = 0; f < 30; f++) frame(cpu, hooks, stage, [...at]);
    const place = () => {
      cpu.setU32(LIST_GLOBAL, LIST);
      cpu.call(hooks.calls[5]!, [0, 0]);
      const words = listWords(cpu);
      const k = words.indexOf(light);
      return [1, 2, 3].map((n) => f24(words[k + n]!));
    };
    // A last drop in height, which the fireflies would still be following.
    frame(cpu, hooks, stage, [at[0], at[1] - 300, at[2]]);
    cpu.native.set(PHOTO_ON, () => 1);
    cpu.native.set(PHOTO_HELD, () => 1);
    const scene = () => {
      cpu.setU32(SKY_BUCKETS, 0);
      for (let b = 0; b < 32; b++) cpu.setU32(BUCKETS + b * 4, 0);
      cpu.call(hooks.calls[0]!, [SCENE]);
    };
    scene();
    const [x, y, z] = place();
    for (let f = 0; f < 20; f++) scene();
    assert.deepEqual(place(), [x, y, z], "still while time is");
    // The view's translation moves everything 500 along x.
    const shift = cpu.u32(CAMERA_GLOBAL) + 0xb80 + 12 * 4;
    const was = cpu.u32(shift);
    cpu.setU32(shift, fbits(500));
    scene();
    const moved = place();
    assert.ok(Math.abs(moved[0]! - x! - 500) < 2, `moved with the view: ${x} to ${moved[0]}`);
    cpu.setU32(shift, was);
    cpu.native.set(PHOTO_ON, () => 0);
    cpu.native.set(PHOTO_HELD, () => 0);
  }
});

test("village-night.c fades a fire's light out before it gives its place to the next", () => {
  const { cpu, blob, hooks } = setupRuntime();
  nightVillage(cpu, blob, hooks.calls[2]!);
  // The village's sources, as village-night.c has them.
  const sources = [
    [10509, -720, 8533],
    [10800, -530, 9440],
    [11400, -530, 9860],
    [11490, -590, 9430],
    [8950, -610, 9130],
    [10120, -130, 11460],
  ];
  const y = -650;
  /** How much nearer the third source is than the fourth, from (x, z). */
  const lead = (x: number, z: number) => {
    const d = sources
      .map(([sx, sy, sz]) => Math.hypot(x - sx!, y - sy!, z - sz!))
      .sort((a, b) => a - b);
    return d[3]! - d[2]!;
  };
  let tie: number[] | undefined;
  let clear: number[] | undefined;
  for (let x = 9000; x <= 11500 && !(tie && clear); x += 25) {
    for (let z = 8400; z <= 11000; z += 25) {
      const l = lead(x, z);
      if (!tie && l < 3) tie = [x, y, z];
      if (!clear && l > 500) clear = [x, y, z];
    }
  }
  assert.ok(tie && clear);
  /** Light 3's diffuse colour's brightest channel, written by the Layer 5 head. */
  const light3 = (at: number[]) => {
    frame(cpu, hooks, 0x8b, at);
    const head = cpu.u32(BUCKETS);
    cpu.setU32(LIST_GLOBAL, LIST);
    cpu.call(cpu.u32(cpu.u32(head) + 12), [head]);
    const w = listWords(cpu).find((v) => v >>> 24 === 0x99) ?? 0;
    return Math.max(w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff);
  };
  assert.ok(light3(tie) < 0x08, "a light about to give its place is dark");
  assert.ok(light3(clear) > 0x40, "one well ahead of the next is lit");
});

test("findLightWriters finds both writers and their calls in the EBOOT and lobby_task", () => {
  const BASE = 0x08804000;
  const size = 0x80000;
  const build = (withB = true) => {
    const elf = Buffer.alloc(0x100 + size);
    elf.writeUInt32LE(0x464c457f, 0);
    elf.writeUInt32LE(0x34, 0x1c);
    elf.writeUInt16LE(1, 0x2c);
    [1, 0x100, BASE, BASE, size].forEach((v, k) => elf.writeUInt32LE(v, 0x34 + k * 4));
    const put = (vaddr: number, w: number) => elf.writeUInt32LE(w >>> 0, 0x100 + vaddr - BASE);
    LIGHT_WRITER_SIGNATURES[0].forEach((w, k) => put(0x08860ec0 + k * 4, w));
    if (withB) LIGHT_WRITER_SIGNATURES[1].forEach((w, k) => put(0x08861184 + k * 4, w));
    put(0x08870000, jalTo(0x08860ec0));
    put(0x08870100, jalTo(0x08861184));
    put(0x08870200, jalTo(0x08861184));
    return elf;
  };
  const lobby = makeFakeLobbyTask(0x09a5f200, [jalTo(0x08860ec0), 0, jalTo(0x08861184)]);
  const found = findLightWriters(build(), lobby);
  assert.ok(typeof found !== "string", String(found));
  assert.equal(found.a, 0x08860ec0);
  assert.equal(found.b, 0x08861184);
  assert.deepEqual(
    found.calls.map((c) => [c.call, c.target, c.overlay ? "lobby" : "eboot"]),
    [
      [0x08870000, 0x08860ec0, "eboot"],
      [0x09a5f300, 0x08860ec0, "lobby"],
      [0x08870100, 0x08861184, "eboot"],
      [0x08870200, 0x08861184, "eboot"],
      [0x09a5f308, 0x08861184, "lobby"],
    ],
  );
  // One writer missing, or lobby_task never calling them: not found.
  assert.equal(typeof findLightWriters(build(false), lobby), "string");
  assert.equal(typeof findLightWriters(build(), makeFakeLobbyTask(0x09a5f200, [0])), "string");
  assert.equal(typeof findLightWriters(Buffer.alloc(16), lobby), "string");
});

test("findStageMusic finds each stage's start of its track and the music's volume", () => {
  const play = 0x08882e24;
  const volume = 0x08882c24;
  const start = [0x00403821, 0x3c0208a6, 0x8c442d8c, 0x02203021, jalTo(play), 0x00002821];
  const back = [0x3c0308a6, 0x8c642d8c, 0x00002821, 0x24060010, jalTo(volume), 0x00403821];
  const begin = [0x00403821, 0x3c0208a6, 0x8c442d8c, 0x00002821, jalTo(volume), 0x24060010];
  const lobby = makeFakeLobbyTask(GAME_TASK, [...start, 0, ...back, 0, ...start, 0, ...begin]);
  const found = findStageMusic(lobby);
  assert.notEqual(typeof found, "string");
  if (typeof found === "string") return;
  assert.equal(found.music, 0x08a62d8c);
  assert.equal(found.volume, volume);
  assert.deepEqual(
    found.calls.map((c) => [c.call, c.target, c.overlay]),
    [
      [GAME_TASK + 0x100 + 16, play, lobby],
      [GAME_TASK + 0x100 + 14 * 4 + 16, play, lobby],
    ],
  );

  assert.deepEqual(
    found.volumeCalls.map((c) => [c.call, c.target]),
    [
      [GAME_TASK + 0x100 + 21 * 4 + 16, volume],
      [GAME_TASK + 0x100 + 7 * 4 + 16, volume],
    ],
  );

  const refusesAlone = (words: number[]) =>
    assert.equal(typeof findStageMusic(makeFakeLobbyTask(GAME_TASK, words)), "string");
  refusesAlone([...start, 0, ...back]); // no volume at a stage's start
  refusesAlone([...start, 0, ...back, 0, ...begin.slice(0, 4), jalTo(volume + 8), begin[5]!]);
  const refuses = (words: number[]) => refusesAlone([...words, 0, ...begin]);
  refuses([...back]); // no start
  refuses([...start]); // no volume
  refuses([...start, 0, ...back.slice(0, 4), 0, back[5]!]); // the volume's call isn't a call
  refuses([...start.slice(0, 4), 0, start[5]!, 0, ...back]); // the start's call isn't a call
  // Two starts of different music, or of different calls; a volume of other music, or another call.
  refuses([...start, 0, ...back, 0, ...start.slice(0, 2), 0x8c442d90, ...start.slice(3)]);
  refuses([...start, 0, ...back, 0, ...start.slice(0, 4), jalTo(play + 8), start[5]!]);
  refuses([...start, 0, ...back, 0, back[0]!, 0x8c642d90, ...back.slice(2)]);
  refuses([...start, 0, ...back, 0, ...back.slice(0, 4), jalTo(volume + 8), back[5]!]);
});

/**
 * Rolls until the night is `night`, as sleeping in bed does, and forgets the
 * music's calls of the rolls that missed it.
 */
function rollTo(
  { cpu, blob, music }: Pick<ReturnType<typeof setupRuntime>, "cpu" | "blob" | "music">,
  night: boolean,
) {
  const roll = blob.symbols.get("rf_village_night_roll")!;
  for (let i = 0; i < 60; i++) {
    const before = music.length;
    cpu.setU32(SAVE, 777 + i * 131);
    cpu.call(roll, []);
    if ((cpu.u8(saved("village_night")) !== 0) === night) return;
    music.length = before;
  }
  throw new Error(`never ${night ? "night" : "day"}`);
}

/** Whether the village's slot holds `file`, and its entry says so. */
const slotHolds = (cpu: Cpu, file: Buffer) =>
  cpu.bytes(SLOT_DATA, file.length).equals(file) && cpu.u32(SLOT_ENTRY + 8) === file.length;

test("village-night.c plays the night's track in Pokke Village and the House at night, and the day's by day", () => {
  const { cpu, hooks, music, reads } = setupRuntime();
  const play = hooks.calls[7]!;
  // By day the village's own track starts as the town loaded it: nothing read.
  cpu.setU8(saved("village_night"), 0);
  cpu.setU16(SAVE + SAVE_STAGE, 0x8b);
  cpu.call(play, [MUSIC, 0, VILLAGE_TRACK, 100]);
  assert.deepEqual(music.splice(0), [[PLAY_TARGET, MUSIC, 0, VILLAGE_TRACK, 100]]);
  assert.deepEqual(reads.splice(0), []);

  // At night the night's is read over it first, once, for the village and the House.
  cpu.setU8(saved("village_night"), 1);
  for (const stage of [0x8b, 0x42]) {
    cpu.setU16(SAVE + SAVE_STAGE, stage);
    cpu.call(play, [MUSIC, 0, VILLAGE_TRACK, 55]);
    assert.deepEqual(music.splice(0), [[PLAY_TARGET, MUSIC, 0, VILLAGE_TRACK, 55]]);
    assert.ok(slotHolds(cpu, NIGHT_FILE));
  }
  assert.deepEqual(reads.splice(0), ["WSNIGHT.AT3"]);

  // Another track, and the Farm, are left alone.
  cpu.call(play, [MUSIC, 0, 0x18f7, 100]);
  cpu.setU16(SAVE + SAVE_STAGE, 0x2e);
  cpu.call(play, [MUSIC, 0, 0x18f7, 100]);
  assert.equal(music.splice(0).length, 2);
  assert.deepEqual(reads.splice(0), []);

  // By day again the day's is read back.
  cpu.setU8(saved("village_night"), 0);
  cpu.setU16(SAVE + SAVE_STAGE, 0x8b);
  cpu.call(play, [MUSIC, 0, VILLAGE_TRACK, 100]);
  assert.deepEqual(reads.splice(0), ["WSDAY.AT3"]);
  assert.ok(slotHolds(cpu, DAY_FILE));
  assert.equal(music.splice(0).length, 1);

  // The village's track not among the tracks, or no tracks: it starts, nothing read.
  cpu.setU8(saved("village_night"), 1);
  cpu.setU16(SLOT_ENTRY + 0xc, 0xffff);
  cpu.call(play, [MUSIC, 0, VILLAGE_TRACK, 100]);
  cpu.setU16(SLOT_ENTRY + 0xc, VILLAGE_TRACK);
  cpu.setU32(SLOT_ENTRY, 0);
  cpu.call(play, [MUSIC, 0, VILLAGE_TRACK, 100]);
  cpu.setU32(SLOT_ENTRY, SLOT_DATA);
  cpu.setU32(TRACKS_GLOBAL, 0);
  cpu.call(play, [MUSIC, 0, VILLAGE_TRACK, 100]);
  assert.equal(music.splice(0).length, 3);
  assert.deepEqual(reads.splice(0), []);
});

test("village-night.c keeps the day's track at night when the night's can't be read, and tries no more", () => {
  const { cpu, hooks, music, disc, reads } = setupRuntime();
  const play = hooks.calls[7]!;
  cpu.setU8(saved("village_night"), 1);
  cpu.setU16(SAVE + SAVE_STAGE, 0x8b);
  // Larger than the slot: what was read is neither track, so the day's goes back.
  disc.set("disc0:/WSNIGHT.AT3", riffOf(SLOT_ROOM + 0x100, 0x4e));
  cpu.call(play, [MUSIC, 0, VILLAGE_TRACK, 100]);
  assert.deepEqual(reads.splice(0), ["WSNIGHT.AT3", "WSDAY.AT3"]);
  assert.ok(slotHolds(cpu, DAY_FILE));
  assert.equal(music.splice(0).length, 1);
  cpu.call(play, [MUSIC, 0, VILLAGE_TRACK, 100]);
  assert.deepEqual(reads.splice(0), []);
  assert.equal(music.splice(0).length, 1);
});

test("village-night.c doesn't start the village's track while neither track is whole", () => {
  const { cpu, hooks, music, disc } = setupRuntime();
  const play = hooks.calls[7]!;
  cpu.setU8(saved("village_night"), 1);
  cpu.setU16(SAVE + SAVE_STAGE, 0x8b);
  disc.delete("disc0:/WSNIGHT.AT3");
  disc.delete("disc0:/WSDAY.AT3");
  cpu.setU32(SLOT_DATA + 4, 0); // what a failed read leaves
  cpu.call(play, [MUSIC, 0, VILLAGE_TRACK, 100]);
  assert.deepEqual(music.splice(0), []);
  // The game takes it as started and only sets the volume from then on: it starts once one reads.
  disc.set("disc0:/WSDAY.AT3", DAY_FILE);
  cpu.call(hooks.calls[8]!, [MUSIC, 0, 16, 55]);
  assert.deepEqual(music.splice(0), [[PLAY_TARGET, MUSIC, 0, VILLAGE_TRACK, 55]]);
});

test("village-night.c stops the village's track when sleeping turns the hour it plays for", () => {
  const g = setupRuntime();
  const { cpu, hooks, music } = g;
  const play = hooks.calls[7]!;
  cpu.setU16(SAVE + SAVE_STAGE, 0x42);
  cpu.setU32(TRACKS + 4, VILLAGE_SLOT); // channel 0 plays the village's track
  // Day to day: it plays on.
  rollTo(g, false);
  rollTo(g, false);
  assert.deepEqual(music.splice(0), []);
  // Day to night: stopped, and its next start is the night's.
  rollTo(g, true);
  assert.deepEqual(music.splice(0), [[STOP_TARGET, MUSIC, 0, 0, 0]]);
  cpu.call(play, [MUSIC, 0, VILLAGE_TRACK, 55]);
  assert.ok(slotHolds(cpu, NIGHT_FILE));
  music.splice(0);
  // Night to night: plays on; night to day: stopped again.
  rollTo(g, true);
  assert.deepEqual(music.splice(0), []);
  rollTo(g, false);
  assert.deepEqual(music.splice(0), [[STOP_TARGET, MUSIC, 0, 0, 0]]);
  cpu.call(play, [MUSIC, 0, VILLAGE_TRACK, 55]);
  music.splice(0);
  // Channel 0 on another track, or away from the village and the House: left playing.
  cpu.setU32(TRACKS + 4, 3);
  rollTo(g, true);
  rollTo(g, false);
  cpu.setU32(TRACKS + 4, VILLAGE_SLOT);
  cpu.setU16(SAVE + SAVE_STAGE, 0x2e);
  rollTo(g, true);
  assert.deepEqual(music.splice(0), []);
});

test("village-night.c keeps the music's hour when Nighttime is switched, until a stage loads or the hunter sleeps", () => {
  const g = setupRuntime(1);
  const { cpu, hooks, music, setting } = g;
  const play = hooks.calls[7]!;
  const set = cpu.u32(setting()! + 20);
  const [SOMETIMES, NIGHT, DAY] = [0, 1, 2];
  const stopped = [[STOP_TARGET, MUSIC, 0, 0, 0]];
  const load = (stage: number) => {
    cpu.write(PAC_ADDR, makeSyntheticSt139Pac().pac);
    cpu.setU16(SAVE + SAVE_STAGE, stage);
    cpu.call(hooks.calls[2]!, [0, PAC_ADDR, 1]);
  };
  const start = () => {
    cpu.call(play, [MUSIC, 0, VILLAGE_TRACK, 55]);
    music.splice(0);
  };
  cpu.setU32(TRACKS + 4, VILLAGE_SLOT); // channel 0 plays the village's track
  cpu.setU8(saved("village_night"), 0);
  load(0x8b);
  // Day to night: it plays on, and starts again as the day's, until the House loads.
  cpu.call(set, [NIGHT]);
  assert.deepEqual(music.splice(0), []);
  start();
  assert.deepEqual(g.reads.splice(0), [], "still the day's, as it was loaded");
  load(0x42);
  assert.deepEqual(music.splice(0), stopped);
  // The House has the village's track, so it only sets the volume: the track starts there, once.
  const volume = () => {
    cpu.call(hooks.calls[8]!, [MUSIC, 0, 16, 55]);
    return music.splice(0);
  };
  assert.deepEqual(volume(), [[PLAY_TARGET, MUSIC, 0, VILLAGE_TRACK, 55]]);
  assert.ok(slotHolds(cpu, NIGHT_FILE), "the night's, with the night");
  assert.deepEqual(volume(), [[VOLUME_TARGET, MUSIC, 0, 16, 55]], "left alone after");
  // Switched there and back before a load: nothing to change.
  cpu.call(set, [DAY]);
  cpu.call(set, [NIGHT]);
  load(0x8b);
  assert.deepEqual(music.splice(0), []);
  // Sometimes, with a day in the save: the same wait.
  cpu.call(set, [SOMETIMES]);
  cpu.setU8(saved("village_night"), 0);
  start();
  assert.ok(slotHolds(cpu, NIGHT_FILE));
  // Sleeping doesn't wait.
  rollTo(g, false);
  assert.deepEqual(music.splice(0), stopped);
  start();
  assert.ok(slotHolds(cpu, DAY_FILE));
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(
    `${region}: findVillageTrack finds the music's tracks, their stop and Pokke Village's track`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const music = findStageMusic(game.lobbyTask);
      if (typeof music === "string") throw new Error(music);
      assert.equal(music.volumeCalls.length, 3, "a stage's start, and two more");
      const found = findVillageTrack(game, new Edits(game), music.calls[0]!.target);
      if (typeof found === "string") throw new Error(found);
      assert.equal(found.id, region === "JP" || region === "FUC" ? 6330 : 6382);
      if (region === "EU") {
        assert.equal(found.tracks, TRACKS_GLOBAL);
        assert.equal(found.stop, STOP_TARGET);
      }
      assert.equal(found.day.length, 0x253000);
      assert.ok(found.night.length < found.day.length);
    },
  );
}

test("findVillageTrack refuses an EBOOT whose play doesn't match", () => {
  const game = { eboot: Buffer.alloc(64), region: "eu" } as unknown as Parameters<
    typeof findVillageTrack
  >[0];
  assert.equal(typeof findVillageTrack(game, {} as Edits, PLAY_TARGET), "string");
});

test("village-night.c keeps the Village <-> House map pack by day and loads each stage's own by night", () => {
  const { cpu, blob, hooks } = setupRuntime();
  const initPacStub = hooks.calls[2]!;
  const rollFn = blob.symbols.get("rf_village_night_roll")!;
  const night = saved("village_night");
  const doors = () => [cpu.u8(DOOR_A), cpu.u8(DOOR_B)];
  const load = (stage: number, reload = 1) => {
    cpu.write(PAC_ADDR, makeSyntheticSt139Pac().pac);
    cpu.setU16(SAVE + SAVE_STAGE, stage);
    cpu.call(initPacStub, [0, PAC_ADDR, reload]);
  };
  // lobby_task loaded: each entry leads to its stage, both keeping the pack (0x0c), as on the disc.
  cpu.setU16(DOOR_A - 2, 0x42);
  cpu.setU16(DOOR_B - 2, 0x8b);
  cpu.setU8(DOOR_A, 0x0c);
  cpu.setU8(DOOR_B, 0x0c);

  // By day the doors keep the pack.
  cpu.setU8(night, 0);
  load(0x8b);
  assert.deepEqual(doors(), [0x0c, 0x0c]);

  // A night pack: each stage loads its own, and only that bit changes.
  cpu.setU8(night, 1);
  load(0x8b);
  assert.deepEqual(doors(), [0x04, 0x04]);

  // A load that keeps the pack (no reload) leaves it graded for night: the doors stay clear by day too.
  cpu.setU8(night, 0);
  load(0x42, 0);
  assert.deepEqual(doors(), [0x04, 0x04]);

  // A day pack loaded afresh keeps it again.
  load(0x8b);
  assert.deepEqual(doors(), [0x0c, 0x0c]);

  // Rolling a night clears the bit at once, so stepping out loads the night pack; rolling day keeps a day pack's.
  let sawNight = false;
  let sawDay = false;
  for (let i = 0; i < 40 && !(sawNight && sawDay); i++) {
    cpu.setU32(SAVE, i * 137);
    cpu.call(rollFn, []);
    const isNight = cpu.u8(night) !== 0;
    assert.deepEqual(doors(), isNight ? [0x04, 0x04] : [0x0c, 0x0c]);
    if (isNight) sawNight = true;
    else sawDay = true;
  }
  assert.ok(sawNight && sawDay);

  // With lobby_task gone (another overlay where the table was), the bytes are left alone.
  cpu.setU16(DOOR_A - 2, 0x1234);
  cpu.setU16(DOOR_B - 2, 0x1234);
  cpu.setU8(DOOR_A, 0x5a);
  cpu.setU8(DOOR_B, 0xa5);
  cpu.setU8(night, 1);
  load(0x8b);
  assert.deepEqual(doors(), [0x5a, 0xa5]);
  // One entry matching changes only that one.
  cpu.setU16(DOOR_B - 2, 0x8b);
  cpu.setU8(night, 0);
  load(0x8b);
  assert.deepEqual(doors(), [0x5a, 0xad]);
});

const FLOOR_BASE = -690; // the floor's height at x = 10509, the campfire's
const FLOOR_SLOPE = 0.1; // and how much it climbs along x

/** A floor on a slope across x in [8000, `east`], z in [7000, 12000], as the stage's collision holds it. */
function layFloor(cpu: Cpu, east: number) {
  const bits = (v: number) => {
    const b = Buffer.alloc(4);
    b.writeFloatLE(v);
    return b.readUInt32LE();
  };
  cpu.setU32(COLLISION_GLOBAL, COLLISION);
  cpu.setU32(COLLISION + 0x214, FLOOR);
  cpu.load(FLOOR, [16384, 16384, 1, 1]);
  cpu.setU32(FLOOR + 0x18, FLOOR_GRID);
  cpu.setU32(FLOOR_GRID, FLOOR_CELL);
  const height = (x: number) => FLOOR_BASE + FLOOR_SLOPE * (x - 10509);
  const quad = [
    [
      [8000, 7000],
      [east, 7000],
      [east, 12000],
    ],
    [
      [8000, 7000],
      [east, 12000],
      [8000, 12000],
    ],
  ];
  quad.forEach((triangle, k) => {
    const at = FLOOR_TRIANGLES + k * 0x38;
    // The plane y = height(x): -0.1 x + y = height(0), so d = -height(0).
    const floats = [
      ...triangle.flatMap(([x, z]) => [x!, height(x!), z!]),
      -FLOOR_SLOPE,
      1,
      0,
      -height(0),
    ];
    floats.forEach((v, j) => cpu.setU32(at + 4 + j * 4, bits(v)));
    cpu.setU32(FLOOR_CELL + k * 4, at);
  });
  cpu.setU32(FLOOR_CELL + quad.length * 4, 0xffffffff);
  return height;
}

/** A vertex of the glow drawn by the `n`th prim of `count` indices or vertices, read as the GE would. */
function glowVertex(cpu: Cpu, cmds: number[], count: number, n: number, index: number) {
  let seen = -1;
  let at = -1;
  cmds.forEach((c, k) => {
    if (c === 0x04030000 + count && ++seen === n) at = k;
  });
  assert.ok(at >= 0, `prim ${n} of ${count}`);
  // The vertex buffer's address from the BASE and VADDR commands before it (the first pair).
  let vaddr = -1;
  for (let k = at - 1; k >= 0 && vaddr < 0; k--) {
    if (cmds[k]! >>> 24 === 0x01)
      vaddr = (((cmds[k - 1]! & 0x0f0000) << 8) | (cmds[k]! & 0xffffff)) >>> 0;
  }
  assert.ok(vaddr >= 0, "a vertex address");
  const v = (0x40000000 | (vaddr + index * 12)) >>> 0; // written through the uncached alias
  const s16 = (a: number) => (cpu.u16(a) << 16) >> 16;
  return { colour: cpu.u32(v), x: s16(v + 4), y: s16(v + 6), z: s16(v + 8) };
}

/** One night frame in Pokke Village with the hunter by the campfire: the commands the GE would run. */
function villageGlows(
  cpu: Cpu,
  blob: ReturnType<typeof setupRuntime>["blob"],
  hooks: ReturnType<typeof setupRuntime>["hooks"],
) {
  nightVillage(cpu, blob, hooks.calls[2]!);
  frame(cpu, hooks, 0x8b, [10509, -690, 8400]);
  const tail = cpu.u32(BUCKETS + 31 * 4);
  assert.ok(tail !== 0, "Layer 5's tail has the glows");
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.call(cpu.u32(cpu.u32(tail) + 12), [tail]);
  return listWords(cpu);
}

test("village-night.c lays its firelight pools and mist on the floor and leaves the dark past its edge dark", () => {
  const { cpu, blob, hooks } = setupRuntime(1, COLLISION_GLOBAL);
  const height = layFloor(cpu, 10600);
  const cmds = villageGlows(cpu, blob, hooks);
  const POOL_PRIM = 750;
  const mid = glowVertex(cpu, cmds, POOL_PRIM, 0, 0);
  assert.ok(
    Math.abs(mid.y - (height(10509) + 14)) <= 1,
    `the campfire pool's middle is on the floor: ${mid.y}`,
  );
  assert.notEqual(mid.colour, 0xff000000, "and it glows");
  // The first ring's point at 180 degrees, on the floor's slope.
  const west = glowVertex(cpu, cmds, POOL_PRIM, 0, 1 + 5);
  assert.ok(Math.abs(west.x - (10509 - 160)) <= 1);
  assert.ok(Math.abs(west.y - (height(west.x) + 14)) <= 1, `a ring follows the slope: ${west.y}`);
  assert.notEqual(west.colour, 0xff000000);
  // East of the floor's edge (x = 10600) a point has no floor, and no light.
  const east = glowVertex(cpu, cmds, POOL_PRIM, 0, 1 + 0);
  assert.ok(east.x > 10600);
  assert.equal(east.colour, 0xff000000, "no glow in the air past the floor");

  // The mist's grid point (5, 6) is on the floor, (9, 6) is past its edge.
  const MIST_PRIM = 864;
  const cell = (i: number, j: number) => glowVertex(cpu, cmds, MIST_PRIM, 0, j * 13 + i);
  const on = cell(5, 6);
  assert.ok(
    Math.abs(on.y - (height(8200 + 5 * 340) + 24)) <= 1,
    `the mist follows the floor: ${on.y}`,
  );
  assert.equal(cell(9, 6).colour, 0xff000000, "no mist past the floor's edge");
});

test("village-night.c hangs its pools and mist level when the stage has no floor under the square", () => {
  for (const collision of [1, COLLISION_GLOBAL]) {
    const { cpu, blob, hooks } = setupRuntime(1, collision);
    // Without a collision at all, or with one far from the village.
    if (collision !== 1) layFloor(cpu, 8100);
    const cmds = villageGlows(cpu, blob, hooks);
    const mid = glowVertex(cpu, cmds, 750, 0, 0);
    assert.equal(mid.y, -700, "the campfire pool at its own height");
    const rim = glowVertex(cpu, cmds, 750, 0, 1 + 0);
    assert.equal(rim.y, -700);
    assert.equal(glowVertex(cpu, cmds, 864, 0, 6 * 13 + 5).y, -684, "the mist's sheet at its own");
  }
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(
    `${region}: findStageCollision finds the global the area exit glow reads`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const found = findStageCollision(game.eboot!);
      assert.equal(typeof found, "number", String(found));
      assert.ok(
        (found as number) >= 0x08800000 && (found as number) < 0x0a000000,
        "an address in RAM",
      );
      const exits = prepareAreaExits(game.eboot!, game.gameTask.ovl.reader.buf, true);
      if (typeof exits === "string") throw new Error(exits);
      assert.equal(found, exits.externs.rf_exits_collision, "the area exit glow's own");
    },
  );
}

test("findStageCollision refuses an EBOOT whose ground query doesn't match", () => {
  assert.equal(typeof findStageCollision(Buffer.alloc(64)), "string");
});
