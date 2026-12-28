/**
 * What the game's memory says is going on, read between steps. The
 * addresses are the disc's (layout.ts).
 */
import { AT } from "./layout.js";
import type { Psp } from "./psp.js";
import { isNpc } from "../../src/game/species.js";

const { frames: FRAMES, save: SAVE, units: UNITS, monsters: MONSTERS } = AT;
/**
 * The load arena's heap, which areas' files are loaded into: its bytes, then
 * its first block, whose next is at +0 and 16-byte units at +0x10. The village
 * ghosts' armor cache (blob/ghost-gear.c) is what lies past the last block and
 * the units free after it. The free list's head is at +0x10; a free block's next is at +8 and the 16-byte units free
 * after it at +0x14. `alloc` keeps 0x200 records (tag, address, size) at
 * RECORDS.
 */
const ARENA = AT.arena;
const RECORDS = 0x83c030;
/** Nothing seen asks for more than this at once, so a failure means less was free. */
const FAILURE_POSSIBLE = 0x180000;
/** Two words: the first is 1 in town, the second, 0x18 on, is 1 in a quest. */
const SCENE = AT.scene;
const UNIT_SIZE = 0x700;
const POUCH_SLOTS = 24;

export interface Position {
  x: number;
  y: number;
  z: number;
}

export interface Unit extends Position {
  address: number;
  /** A monster's em ID; the hunter's weapon class. */
  kind: number;
  area: number;
  health: number;
  maxHealth: number;
  /** Facing, in radians; 0 is +z. */
  yaw: number;
  /** The action group and action the unit is in, and its step. */
  group: number;
  action: number;
  step: number;
  /** The whole object, for anything not named here. */
  raw: Buffer;
}

export interface World {
  /** Emulated seconds since the run began. */
  time: number;
  /** The game's own frame count, 30 a second in every scene and menu. */
  frames: number;
  /** Where the hunter is. `loading` is anything with no hunter to read. */
  place: "loading" | "town" | "quest";
  hunter: Unit | null;
  /** In a quest, the large and small monsters, in any area. */
  monsters: Unit[];
  /** The hunter's pouch in a quest: empty slots left out. */
  pouch: { item: number; count: number }[];
  /** The first bad address the graphics chip was given since the last look. */
  badDrawing?: string | null;
  /**
   * Bytes in the load arena's largest free block, the village ghosts' armor cache with it, as
   * the game gets that back when it needs it; -1 once the arena has refused a block.
   */
  arenaFree?: number;
}

/** Rocks to break, a unit like any monster with 4,000 health: they never move (RF_EM_ROCKS in blob/rf.h). */
const ROCKS = 29;
/** Whether a unit is a monster, not rocks or an NPC, whose health pools can be a large monster's. */
export const isMonster = ({ kind }: Unit) => kind !== ROCKS && !isNpc(kind);
/** Whether it's a large monster: its health pool is at least this. */
const LARGE_HEALTH = 300;
export const isLarge = (m: Unit) => isMonster(m) && m.maxHealth >= LARGE_HEALTH;

export const isPointer = (address: number) =>
  address >= 0x08800000 && address < 0x0a000000 && address % 4 === 0;

export function readUnit(raw: Buffer, address: number): Unit {
  return {
    address,
    kind: raw[0x1e8]!,
    area: raw.readUInt16LE(0x29a),
    health: raw.readInt16LE(0x2e4),
    maxHealth: raw.readInt16LE(0x41e),
    x: raw.readFloatLE(0x200),
    y: raw.readFloatLE(0x204),
    z: raw.readFloatLE(0x208),
    yaw: (raw.readUInt16LE(0x1f4) / 0x8000) * Math.PI,
    group: raw[0x298]!,
    action: raw[0x299]!,
    step: raw[0x1d5]!,
    raw,
  };
}

/**
 * `alloc` writes the address it got into the first unused record, so a
 * refusal leaves an unused one with address 0 and the size of its last use.
 */
export function refusedAlloc(records: Buffer): boolean {
  for (let at = 0; at + 12 <= records.length; at += 12) {
    const unused = records.readInt32LE(at) === -1;
    if (unused && records.readUInt32LE(at + 4) === 0 && records.readUInt32LE(at + 8)) return true;
  }
  return false;
}

async function arenaFree(psp: Psp, heap: number): Promise<number | undefined> {
  if (!isPointer(heap)) return undefined;
  const top = await psp.read(heap, 0x14);
  const end = top.readUInt32LE(4) + top.readUInt32LE(0);
  let block = top.readUInt32LE(0x10);
  let largest = 0;
  let ended = false;
  // From the last block, what's free after it and the cache's after that.
  const toEnd = (at: number, header: Buffer) => end - at - header.readUInt32LE(0x10) * 16;
  let after = top.readUInt32LE(4);
  for (let k = 0; k < 64 && isPointer(block); k++) {
    const header = await psp.read(block, 0x18);
    after = header.readUInt32LE(0);
    ended = after === 0;
    const room = ended ? toEnd(block, header) : header.readUInt32LE(0x14) * 16;
    largest = Math.max(largest, room);
    block = header.readUInt32LE(8);
  }
  if (largest >= FAILURE_POSSIBLE) return largest;
  // The last block with nothing free after it isn't in the free list: found by going on to it.
  for (let k = 0; k < 0x400 && !ended && isPointer(after); k++) {
    const header = await psp.read(after, 0x18);
    ended = header.readUInt32LE(0) === 0;
    if (ended) largest = Math.max(largest, toEnd(after, header));
    after = header.readUInt32LE(0);
  }
  return refusedAlloc(await psp.read(heap + RECORDS, 0x200 * 12)) ? -1 : largest;
}

/** Everything that shows life in a quest: two looks with the same one saw no unit move or act. */
export function pose({ hunter, monsters }: World): string {
  return [hunter, ...monsters]
    .map((u) => u && [u.address, u.x, u.y, u.z, u.yaw, u.group, u.action, u.step].join())
    .join(" ");
}

export function readPouch(raw: Buffer): World["pouch"] {
  const pouch = [];
  for (let slot = 0; slot < POUCH_SLOTS; slot++) {
    const item = raw.readUInt16LE(0x568 + 4 * slot);
    if (item) pouch.push({ item, count: raw.readUInt16LE(0x56a + 4 * slot) });
  }
  return pouch;
}

/**
 * Reads the world. A debugger call takes 2.5 ms whatever its size, so the
 * units, which lie close together, come in one read.
 */
export async function look(psp: Psp, began: number): Promise<World> {
  const scene = await psp.read(SCENE, 0x1c);
  const globals = await psp.read(FRAMES, UNITS + 4 - FRAMES);
  const world: World = {
    time: (psp.us - began) / 1e6,
    frames: globals.readUInt32LE(0),
    place: "loading",
    hunter: null,
    monsters: [],
    pouch: [],
    badDrawing: psp.badDrawing(),
  };
  // Every look, loading or not: a refused block shows only until the next one,
  // and the game is soon dead. Two calls more, about an eighth of a hunt's time.
  world.arenaFree = await arenaFree(psp, globals.readUInt32LE(ARENA - FRAMES));
  const units = globals.readUInt32LE(UNITS - FRAMES);
  const town = scene.readUInt32LE(0) === 1;
  const quest = scene.readUInt32LE(0x18) === 1;
  if (town === quest || !isPointer(units)) return world;

  const index = (await psp.read(SAVE + 0x28, 1))[0]!;
  if (index > 3) return world;
  const own = await psp.u32(units + 0xc + 4 * index);
  if (!isPointer(own)) return world;
  const others: number[] = [];
  if (quest) {
    const manager = await psp.u32(MONSTERS);
    if (isPointer(manager)) {
      const slots = await psp.read(manager + 0x1220, 80);
      for (let at = 0; at < 80; at += 4) {
        const unit = slots.readUInt32LE(at);
        if (isPointer(unit)) others.push(unit);
      }
    }
  }
  const from = Math.min(own, ...others);
  const span = await psp.read(from, Math.max(own, ...others) + UNIT_SIZE - from);
  const unit = (at: number) => readUnit(span.subarray(at - from, at - from + UNIT_SIZE), at);
  const hunter = unit(own);
  if (hunter.maxHealth <= 0 || hunter.area === 0xff) return world;
  world.hunter = hunter;
  world.place = quest ? "quest" : "town";
  if (quest) {
    world.monsters = others.map(unit);
    world.pouch = readPouch(hunter.raw);
  }
  return world;
}
