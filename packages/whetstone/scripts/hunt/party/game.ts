/**
 * What one game of the party holds about every hunter, read from its memory:
 * the disc's addresses (layout.ts). `wrong` (judge.ts) compares them.
 */
import { AT } from "../layout.js";
import type { Psp } from "../psp.js";
import { isPointer } from "../world.js";

/** The save struct (the players table) and what's in it. */
export const SAVE = AT.save;
const HUD = AT.hud; // the global holding the HUD
export const OWN = SAVE + 0x28; // u8: which record is the local hunter's
const RECORDS = 0x30;
const RECORD = 0x8c;
const RECORD_SEX = 0x10;
const RECORD_GEAR = 0x30;
const RECORD_ID = 0x81;
export const CHARACTER = SAVE + 0x4a0; // the save file's hunter: name, sex, gear
export const CHARACTER_SEX = 0x13;
export const CHARACTER_GEAR = 0x20;
export const BOX = SAVE + 0x548; // the equipment box: SLOT bytes each
export const HUNTER_ID = SAVE + 0x679a0;
/** The item pouch a quest starts from: item and count, u16 each. */
export const POUCH = SAVE + 0x43c8;
/** An equipment slot: present, kind, id (u16), decorations. */
export const SLOT = 12;
/** The weapon, then the armor in the save's order. */
export const PIECES = ["weapon", "legs", "head", "chest", "arms", "waist"] as const;

/** rf_save_data (blob/rf.h): its first looks, the one worn and the looks' weapons. */
const LOOKS = SAVE + 0x672d8; // 5 u16 each: legs, head, chest, arms, waist
export const FIRST_LOOKS = 8; // the rest are in rf_save_more, which the party doesn't use
export const lookAt = (k: number) => LOOKS + k * 10;
export const LOOK_WORN = SAVE + 0x67468; // u8: 1 + the look, 0 for none
export const LOOK_WEAPONS = SAVE + 0x6756c; // u16 each: kind << 12 | id
/** Every look's dyes (rf_save_more's wardrobe_dyes): a byte a part, the body's | the trim's << 4. */
const LOOK_DYES = SAVE + 0x666e0 - 8432 + 2680;
export const dyesAt = (k: number) => LOOK_DYES + k * 5;
/** Every look's weapon's dye (rf_save_more's wardrobe_weapon_dyes). */
const LOOK_WEAPON_DYES = LOOK_DYES - 2680 + 2841;
export const weaponDyeAt = (k: number) => LOOK_WEAPON_DYES + k;

/** rf_save_data's `helmet`: shown 0 or hidden 1, + 1; 0 is the disc's default, shown. */
export const HIDE_HELMET = SAVE + 0x666e0 + 2065;

/** rf_save_data's `village_hunters`: see-through 0 or solid 1, + 1; 0 is the disc's default. */
export const VILLAGE_HUNTERS = SAVE + 0x666e0 + 3749;

/** rf_save_data's `languages`: a bit each its player has ticked (u16). */
export const LANGUAGES = SAVE + 0x666e0 + 3788;
/** ... and `language_tags_hidden`: 1 with Language tags off (u8). */
export const LANGUAGE_TAGS_HIDDEN = SAVE + 0x666e0 + 3790;

const { units: UNITS, town: TOWN, resources: RESOURCES } = AT;
/** The lobby's queue of hunters to draw: a type and whose, then its records. */
const QUEUE = AT.queue;
const QUEUE_SPAWN = 1;
const NET = AT.net;
/** The net manager's member lists: the hall's, a second and the quest's, 4 of MEMBER each. */
const LISTS = [0x57c, 0x89c, 0xbc0];
export const MEMBER = 0xc8;
const MEMBER_RECORD = 0x10;
/** How far a member of the hall's list is with a quest: every game has everyone's. */
const MEMBER_STATUS = 0xbf;
export const STATUS = { inHall: 2, onQuest: 3, ready: 4 } as const;
/** The quest under way: a quest object (blob/game.h, QUEST_TIME) in the HUD's. */
export const QUEST_TIME = AT.questTime;

export const HUNTERS = 6;
/** A hunter's files, by resource slot; the last two aren't armor. */
export const FILES = [
  "legs",
  "face",
  "head",
  "chest",
  "arms",
  "waist",
  "weapon",
  "motions",
] as const;
const NEVER_DYED: ReadonlySet<string> = new Set(["face", "motions"]);
const LOADED = 3;

/** One hunter as one game has them. */
export interface Sight {
  id: string;
  /** The local hunter of this game. */
  own: boolean;
  /** Each piece as `kind:id`, "-" for none: the record's, the drawn unit's, each member list's. */
  record: string[];
  unit: string[] | null;
  members: string[][];
  /** STATUS, from the hall's list; 0 for a hunter not in it. */
  status: number;
  /** The record's. */
  sex: number;
  /** The unit's weapon type, which its motions are, and its area. */
  weaponClass: number;
  area: number;
  /** Files loaded for them, by FILES; null for one not loaded. */
  files: (number | null)[];
  /** The dye each armor piece's texture and the weapon's has (blob/dyes.c's mark), by FILES. */
  dyes: number[];
}

export interface GameView {
  name: string;
  /** What this game's own save says its hunter wears: what everyone must have. */
  worn: string[];
  /** The sex its save says: 0 a man, 1 a woman. */
  sex: number;
  /** The look worn over it, armor IDs in PARTS' order; null for none. */
  look: number[] | null;
  /** Its dyes, in PARTS' order, then the weapon's. */
  dyes: number[];
  /** That look's weapon, `kind:id` or "-". */
  lookWeapon: string;
  /** Whether their helmet is hidden: in their own game only. */
  hidesHelmet: boolean;
  hunters: Sight[];
}

function gear(raw: Buffer, at: number): string[] {
  return PIECES.map((_, k) => {
    const slot = at + k * SLOT;
    return raw[slot] ? `${raw[slot + 1]}:${raw.readUInt16LE(slot + 2)}` : "-";
  });
}

export async function units(psp: Psp): Promise<number[]> {
  const manager = await psp.u32(UNITS);
  if (!isPointer(manager)) return [];
  const raw = await psp.read(manager + 0xc, HUNTERS * 4);
  return Array.from({ length: HUNTERS }, (_, k) => raw.readUInt32LE(k * 4));
}

/** Whether the hunter of unit `n` is on their way: files loading, no unit yet. */
export async function arriving(psp: Psp, n: number): Promise<boolean> {
  const queue = await psp.u32(QUEUE);
  if (!isPointer(queue) || (await units(psp))[n]) return false;
  const head = await psp.read(queue, 8);
  return head.readUInt32LE(0) === QUEUE_SPAWN && head.readUInt32LE(4) === n;
}

/** The address of the local hunter's unit, or 0 between places. */
export async function ownUnit(psp: Psp): Promise<number> {
  const own = (await psp.read(OWN, 1))[0]!;
  const at = (await units(psp))[own] ?? 0;
  return isPointer(at) ? at : 0;
}

/** The address of this game's unit for the hunter with this ID (8 bytes), or 0. */
export async function unitOf(psp: Psp, id: Buffer): Promise<number> {
  const save = await psp.read(SAVE, RECORDS + HUNTERS * RECORD);
  const all = await units(psp);
  for (let k = 0; k < HUNTERS; k++) {
    const at = RECORDS + k * RECORD + RECORD_ID;
    if (save.subarray(at, at + id.length).equals(id)) return isPointer(all[k] ?? 0) ? all[k]! : 0;
  }
  return 0;
}

/** The lines the HUD's notices last showed or have yet to: a ring of 20, 36 bytes each. */
export async function notices(psp: Psp): Promise<number[]> {
  const hud = await psp.u32(HUD);
  if (!isPointer(hud)) return [];
  const ring = await psp.read(hud + 0xe28, 20 * 36);
  return Array.from({ length: 20 }, (_, k) => k * 36)
    .filter((at) => ring[at + 0x1a] === 0) // plain lines: not an item's or a player's
    .map((at) => ring.readUInt16LE(at + 0x1c));
}

/** The town object: 0 while there's none. */
export async function townObject(psp: Psp): Promise<number> {
  const town = await psp.u32(TOWN);
  return isPointer(town) ? town : 0;
}

const PAC_ENTRIES = 8;
const TMH = 0x484d542e; // ".TMH"
const DYED = 0xd7e;

/** The dye a loaded piece's texture is marked with, 0 for none. */
async function dyeOf(psp: Psp, pac: number): Promise<number> {
  if (!isPointer(pac)) return 0;
  const head = await psp.read(pac, 4 + PAC_ENTRIES * 8);
  for (let k = 0; k < Math.min(head.readUInt32LE(0), PAC_ENTRIES); k++) {
    const at = head.readUInt32LE(4 + k * 8);
    if (at >= 0x100000) continue;
    const texture = await psp.read(pac + at, 0x10);
    if (texture.readUInt32LE(0) !== TMH) continue;
    const mark = texture.readUInt32LE(0xc);
    return mark >>> 20 === DYED ? mark & 0xff : 0;
  }
  return 0;
}

export async function viewOf(psp: Psp, name: string): Promise<GameView> {
  const save = await psp.read(SAVE, 0x540);
  const own = save[0x28]!;
  const look = (await psp.read(LOOK_WORN, 1))[0]!;
  const pieces = look && look <= FIRST_LOOKS ? await psp.read(lookAt(look - 1), 10) : null;
  const weapon = pieces ? (await psp.read(LOOK_WEAPONS + (look - 1) * 2, 2)).readUInt16LE(0) : 0;
  const view: GameView = {
    name,
    dyes: pieces
      ? [...(await psp.read(dyesAt(look - 1), 5)), ...(await psp.read(weaponDyeAt(look - 1), 1))]
      : [0, 0, 0, 0, 0, 0],
    lookWeapon: weapon ? `${weapon >> 12}:${weapon & 0xfff}` : "-",
    worn: gear(save, CHARACTER - SAVE + CHARACTER_GEAR),
    sex: save[CHARACTER - SAVE + CHARACTER_SEX]!,
    look: pieces && Array.from({ length: 5 }, (_, p) => pieces.readUInt16LE(p * 2)),
    hidesHelmet: (await psp.read(HIDE_HELMET, 1))[0] === 2,
    hunters: [],
  };
  const resources = await psp.u32(RESOURCES);
  const tables = isPointer(resources) ? await psp.read(resources + 0x80000 + 0x3d8, 0x100) : null;
  const pacs = isPointer(resources) ? await psp.read(resources + 0x80258, 0xc0) : null;
  const net = await psp.u32(NET);
  const lists = isPointer(net) ? await psp.read(net + LISTS[0]!, 0xbc0 - 0x57c + 4 * MEMBER) : null;
  const all = await units(psp);
  for (let k = 0; k < HUNTERS; k++) {
    const at = RECORDS + k * RECORD;
    if (!save[at]) continue;
    const id = save.toString("hex", at + RECORD_ID, at + RECORD_ID + 8);
    const unit = isPointer(all[k] ?? 0) ? await psp.read(all[k]!, 0x540) : null;
    const members: string[][] = [];
    let status = 0;
    for (const list of LISTS) {
      for (let m = 0; lists && m < 4; m++) {
        const member = list - LISTS[0]! + m * MEMBER;
        const record = member + MEMBER_RECORD;
        const there = lists.subarray(member, member + 6).some(Boolean);
        if (!there || lists.toString("hex", record + RECORD_ID, record + RECORD_ID + 8) !== id)
          continue;
        members.push(gear(lists, record + RECORD_GEAR));
        if (list === LISTS[0]) status = lists[member + MEMBER_STATUS]!;
      }
    }
    const files = FILES.map((_, part) => {
      const slot = k * FILES.length + part;
      if (!tables || tables[slot] !== LOADED) return null;
      return tables.readUInt16LE(0x30 + slot * 2);
    });
    const dyes: number[] = [];
    for (const [part, file] of files.entries()) {
      const dyeable = file !== null && pacs && !NEVER_DYED.has(FILES[part]!);
      dyes.push(dyeable ? await dyeOf(psp, pacs.readUInt32LE((k * FILES.length + part) * 4)) : 0);
    }
    view.hunters.push({
      id,
      own: k === own,
      record: gear(save, at + RECORD_GEAR),
      unit: unit && gear(unit, 0x4e8),
      members,
      status,
      sex: save[at + RECORD_SEX]!,
      weaponClass: unit?.[0x1e8] ?? 0xff,
      area: unit?.readUInt16LE(0x29a) ?? 0xffff,
      files,
      dyes,
    });
  }
  return view;
}

/** The net manager's requests under way, and the one that connects to a hall's group. */
const NET_BUSY = 0x12c0;
const SCANNING = 1;
const CONNECTING = 2;
/** Its last request's error, and what Whetstone keeps there while the hall loads as it connects (blob/hall-entry.c). */
const NET_ERROR = 0x1af8;
const NO_ANSWER = 0xffffffff;

/** Whether the game still waits for its scan of the halls. */
export async function scanningHalls(psp: Psp): Promise<boolean> {
  const net = await psp.u32(NET);
  return isPointer(net) && ((await psp.u32(net + NET_BUSY)) & SCANNING) !== 0;
}

/** Whether the game is connecting to a hall, from the press that picks it until it knows who's there. */
export async function connectingToHall(psp: Psp): Promise<boolean> {
  const net = await psp.u32(NET);
  if (!isPointer(net)) return false;
  const busy = ((await psp.u32(net + NET_BUSY)) & CONNECTING) !== 0;
  return busy || (await psp.u32(net + NET_ERROR)) === NO_ANSWER;
}
