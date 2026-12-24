/**
 * Buff timers (`hud.buffTimers`): by the hunter's name in a quest, the active
 * statuses and horn songs take turns, each icon draining as its time runs out
 * and flashing in its last seconds; holding L unfurls them all in a row
 * (`blob/buff-timers.c`). docs/buff-timers.md
 * has what it shows and the hunter's timers.
 *
 * What the game does (EBOOT, EU addresses; the other discs' code matches):
 *
 * - The quest name plate (EU 0x08841AB4) cycles through the unit's statuses,
 *   drawing one with `cap(hud, x, y, sprite)` (call EU 0x0884216C), the
 *   sprite from a u16 table by bit (EU 0x0893ABEC), 108 right of the plate
 *   (a u16 it loads, EU 0x0893B5A8; 100 on the Japanese disc and FUComplete).
 * - It ends with `songs(hud, unit, x, y)` (EU 0x088421C4, called only at
 *   0x08842198), which does the same for the horn songs from a table of its
 *   own (EU 0x0893AC08). Sprite 0x1E5, the element songs', is tinted: a
 *   colour (r, g, b and one more, EU 0x0893AA5C) by an s8 table (EU 0x0893B5AC).
 *
 * Hook 8 takes both calls. The tinted sprite routine is `findTextExterns`'
 * `rf_hud_sprite_rgba` under a name of this feature's, as in horn-songs.ts.
 */
import { decodeObjects } from "../blob/link.js";
import { BUFF_TIMERS_OBJECTS } from "../blob/buff-timers-object.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import type { HookSites } from "./game-hooks.js";
import { findTextExterns, RGBA_SPRITE_TABLE } from "./hud-text.js";
import {
  codeSegment,
  findUnique,
  functionStart,
  hiLo,
  jalsTo,
  jumpTarget,
  maskImmediates,
  masked,
  segmentOffset,
  segmentWords,
} from "./mips.js";

const TITLE = "Buff timers";

/** The plate's status icon, from its place's load to its call's delay slot (EU 0x0884212C). */
export const STATUS_ICON = [
  0x3c020894, 0x9443b5a8, 0x02231821, 0x3065ffff, 0x3c020894, 0x968301e6, 0x9442b5a6, 0x00751821,
  0x02021021, 0x90630544, 0x3046ffff, 0x3c020894, 0x2442abec, 0x00031840, 0x00431021, 0x94470000,
  0x0e20aa77, 0x02a02021,
] as const;
const ROW_X = [0, 1] as const;
const STATUS_TABLE = [11, 12] as const;
const STATUS_CALL = 16;

/** `songs`' icon, from its table's load to the tinted sprite's call (EU 0x08842310). */
export const SONG_ICON = [
  0x3c030894, 0x2463ac08, 0x00932021, 0x90850550, 0x240201e5, 0x00052040, 0x00641821, 0x946a0000,
  0x5142000a, 0x3222ffff, 0x3222ffff, 0x24420078, 0x3045ffff, 0x02602021, 0x02003021, 0x0e20aa77,
  0x01403821, 0x1000001c, 0x8fbf001c, 0x24a3fff2, 0x24420078, 0x3045ffff, 0x3c020894, 0x2442b5ac,
  0x00431021, 0x80430000, 0x02602021, 0x02003021, 0x3c020894, 0x2442aa5c, 0x00031880, 0x00431021,
  0xc4400000, 0xe7a0002c, 0x93a7002c, 0x93a8002d, 0x93a9002e, 0x0e20ad89, 0x00005821,
] as const;
const SONG_TABLE = [0, 1] as const;
const TINT_INDEX = [22, 23] as const;
const TINTS = [28, 29] as const;
/** `addiu $v1, $a1, -14`: the first tinted song's bit, as `blob/buff-timers.c` has it. */
const TINTED_FROM = [19, 0x24a3fff2] as const;

/** What the tables hold, by bit: how many, and each one's size on the HUD's sheet. */
export const STATUS_ICONS = 13;
export const SONG_ICONS = 19;
const ICON_W = 12;
const ICON_H = 16;
const SPRITE_BYTES = 12;
const MAX_SPRITE = 0x1000;

export interface BuffSites {
  statusCall: number;
  cap: number;
  songsCall: number;
  songs: number;
  /** Where the u16 is that says how far right of the plate its first icon goes. */
  rowX: number;
  statusSprites: number;
  songSprites: number;
  tintIndex: number;
  tints: number;
}

/** The plate's two calls and tables, or why they can't be found. */
export function findBuffIcons(eboot: Buffer): BuffSites | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [status, song] = findUnique(
    eboot,
    segment,
    [masked(STATUS_ICON), masked(SONG_ICON)],
    maskImmediates,
  );
  if (status == null) return "the quest name plates' status icons weren't found";
  if (song == null) return "the quest name plates' song icons weren't found";
  const at = segmentWords(eboot, segment);
  const address = (from: number, [hi, lo]: readonly [number, number]) =>
    hiLo(at(from + hi * 4), at(from + lo * 4));
  if (at(song + TINTED_FROM[0] * 4) !== TINTED_FROM[1]) {
    return "the quest name plates' song icons don't match";
  }
  const songs = functionStart(eboot, segment, song);
  const calls = songs === null ? [] : jalsTo(eboot, segment, songs);
  if (songs === null || calls.length !== 1) return "the quest name plates' songs call wasn't found";
  const statusCall = status + STATUS_CALL * 4;
  return {
    statusCall,
    cap: jumpTarget(at(statusCall), statusCall),
    songsCall: calls[0]!,
    songs,
    rowX: address(status, ROW_X),
    statusSprites: address(status, STATUS_TABLE),
    songSprites: address(song, SONG_TABLE),
    tintIndex: address(song, TINT_INDEX),
    tints: address(song, TINTS),
  };
}

/** The blob's externs and the plate's calls, from the vanilla EBOOT, or why not. */
export function findBuffTimers(eboot: Buffer, sites: HookSites, on: boolean) {
  const icons = findBuffIcons(eboot);
  if (typeof icons === "string") return icons;
  const text = findTextExterns(eboot, sites);
  if (typeof text === "string") return text;
  const sprite = text.rf_hud_sprite_rgba;
  if (sprite == null) return "this EBOOT's tinted sprite code doesn't match";
  const at = segmentWords(eboot, sites.segment);
  const [lui, addiu] = RGBA_SPRITE_TABLE;
  const sprites = hiLo(at(sprite + lui), at(sprite + addiu));
  // Every icon must be the size the blob cuts, or the tables aren't what they look like.
  const offset = segmentOffset(sites.segment);
  const isIcon = (table: number) => (_: unknown, bit: number) => {
    const n = eboot.readUInt16LE(offset(table) + bit * 2);
    if (!n || n >= MAX_SPRITE) return false;
    const record = offset(sprites) + n * SPRITE_BYTES;
    return eboot.readUInt16LE(record + 4) === ICON_W && eboot.readUInt16LE(record + 6) === ICON_H;
  };
  if (
    !Array.from({ length: STATUS_ICONS }).every(isIcon(icons.statusSprites)) ||
    !Array.from({ length: SONG_ICONS }).every(isIcon(icons.songSprites))
  ) {
    return "the quest name plates' icons don't match";
  }
  return {
    externs: {
      rf_buff_row_x: icons.rowX,
      rf_buff_status_sprites: icons.statusSprites,
      rf_buff_song_sprites: icons.songSprites,
      rf_buff_tint_index: icons.tintIndex,
      rf_buff_tints: icons.tints,
      rf_buff_sprite: sprite,
      rf_buff_sprites: sprites,
      rf_buff_mode: Number(on) + 1,
    },
    calls: [
      { call: icons.statusCall, target: icons.cap, site: "rf_buff_status_site" },
      { call: icons.songsCall, target: icons.songs, site: "rf_buff_songs_site" },
    ],
  };
}

export const buffTimersObjects = () => decodeObjects(BUFF_TIMERS_OBJECTS);

export function buffTimersReport(on: boolean): Report {
  return {
    title: TITLE,
    summary: `${TITLE}: ${on ? "on" : "off"} (switch it in game)`,
    notes: [
      "By the hunter's name in a quest, active statuses and horn songs take turns in one spot; each icon darkens from the top down as its time runs out, and flashes in its last 10 seconds. Holding L shows them all in a row.",
      `It starts ${on ? "on" : "off"}; START → Whetstone → Buff timers switches it.`,
    ],
    lines: [],
  };
}

export const buffTimers: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["hud.buffTimers"],
  inGame: true,
  prepare: ({ game, settings, sites }) => {
    if (typeof sites === "string") return sites;
    const on = settings["hud.buffTimers"];
    const found = findBuffTimers(game.eboot!, sites, on);
    if (typeof found === "string") return found;
    return { objects: buffTimersObjects(), ...found, report: buffTimersReport(on) };
  },
};
