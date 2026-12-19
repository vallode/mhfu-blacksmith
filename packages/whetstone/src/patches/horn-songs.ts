/**
 * Horn songs (`hud.hornSongs`): in a quest with a Hunting Horn, holding L
 * lists the songs the horn can play, each note drawn as the HUD's staff draws
 * it, or as its number on the horn (`blob/horn-songs.c`). docs/hud.md, "Horn
 * songs", has what it shows.
 *
 * What the game has (`game_task`, the same code on all four discs, only its
 * addresses moved; EU addresses):
 *
 * - Playing a note (EU 0x09BB0FC8, the note k in `$a1`) moves the notes at
 *   hunter `+0x1103` on one and puts `sets[hunter[+0x5F5] * 3 + k]` first:
 *   the EBOOT's note sets (EU 0x089B7E18), three colours a set, which it
 *   loads with `lui $t4` and `addiu $t4` before. Then it calls the song
 *   check (EU 0x09BB1088), whose first `lui $s0` and `addiu $s0` load the
 *   songs (EU 0x09C0BC38): four bytes each, then an all-zero entry, then a
 *   byte a song, its effect.
 *
 * - The HUD's staff (EBOOT, EU 0x088415D0) draws each note it shows with
 *   the tinted sprite routine (EU 0x0882C11C), sprite 0x177 tinted by the
 *   note's colour from a table of r, g, b, a by colour (EU 0x0893ACE0).
 *
 * This finds the note routine by its code, and the two tables by what it
 * loads, then checks that each has its shape; and the staff's note by its code.
 * The tinted sprite routine is `findTextExterns`' `rf_hud_sprite_rgba`, passed
 * as `rf_horn_note_draw`: the externs are shared, and the Guild perks drop
 * `rf_hud_sprite_rgba` where its sheet isn't their cue's (`perks.ts`).
 */
import { decodeObjects } from "../blob/link.js";
import { HORN_SONGS_OBJECTS } from "../blob/horn-songs-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import type { HookSites } from "./game-hooks.js";
import { findTextExterns } from "./hud-text.js";
import {
  codeSegment,
  findUnique,
  hiLo,
  jumpTarget,
  maskImmediates,
  masked,
  segmentOffset,
  segmentWords,
} from "./mips.js";

/**
 * The note routine from its `lui $t4, hi` to its call of the song check (EU
 * 0x09BB0FD8): addresses, a global's offset and the calls' targets masked.
 */
export const NOTE_ROUTINE = [
  0x3c0c089b, 0x30a300ff, 0x24420001, 0xa0821102, 0x90861109, 0x258c7e18, 0x00808021, 0xa086110a,
  0x90881108, 0x3c0208a6, 0x00002821, 0xa0881109, 0x908a1107, 0x24060022, 0x00003821, 0xa08a1108,
  0x908d1106, 0x00004021, 0x00004821, 0xa08d1107, 0x908d1105, 0x00005021, 0xa08d1106, 0x908d1104,
  0xa08d1105, 0x908d1103, 0xa08d1104, 0x908e05f5, 0x000e6840, 0x01ae6821, 0x018d6021, 0x006c1821,
  0x90630000, 0xa0831103, 0xafa00000, 0x8c442d8c, 0x0e220e62, 0x00005821, 0x0e6ec422, 0x02002021,
] as const;
/** Its words that load the note sets, and its call of the song check. */
const SETS_HI = 0;
const SETS_LO = 5;
const CHECK_CALL = 38;

/** The song check's words that load the songs: `lui $s0, hi` and `addiu $s0, $s0, lo`. */
const SONGS_HI = 0x14;
const SONGS_LO = 0x20;

/**
 * The HUD staff's note (EU 0x088416A8 to its sprite call): the colour
 * table's `lui`/`addiu`, the alpha, `addiu $v0, $zero, sprite` for the
 * stack, the colour's bytes into `$t1`–`$t3`, and `jal sprite` with w 12, h 16.
 */
export const NOTE_STAFF = [
  0x3c020894, 0x2442ace0, 0x00435821, 0x00c50018, 0x000527c2, 0x24020004, 0x00001810, 0x00651821,
  0x00031883, 0x00641821, 0x01031821, 0x1682000b, 0x7c032e20, 0x00071200, 0x00472023, 0x00c40018,
  0x00041fc2, 0x00001010, 0x00441021, 0x00021083, 0x00431021, 0x10000002, 0x304200ff, 0x240200ff,
  0xafa20000, 0x24020177, 0xafa20004, 0x91690000, 0x916a0001, 0x30a6ffff, 0x3245ffff, 0x916b0002,
  0x02002021, 0x2407000c, 0x0e20b047, 0x24080010,
] as const;
const STAFF_COLOURS_HI = 0;
const STAFF_COLOURS_LO = 1;
const STAFF_SPRITE = 25;
/** The HUD sheet has fewer sprites than this. */
const MAX_SPRITE = 0x1000;

export const NOTE_SETS = 20;
const SET_NOTES = 3;
const SONG_BYTES = 4;
/** The songs a table has: 47 on every disc; past these it isn't one. */
const MIN_SONGS = 30;
const MAX_SONGS = 64;
const COLOURS = 7;
const EXTRA_NOTE = 0x80;

/** The setting's values, in the blob's order. */
const MODES = ["off", "notes", "numbers"] as const;
export type HornSongsMode = (typeof MODES)[number];

export interface HornSongSites {
  /** The EBOOT's note sets. */
  noteSets: number;
  /** game_task's songs. */
  songs: number;
  /** How many songs. */
  count: number;
}

/** Whether the note sets at `at` (a file offset) are 20 of three different colours. */
function isNoteSets(buf: Buffer, at: number): boolean {
  if (at < 0 || at + NOTE_SETS * SET_NOTES > buf.length) return false;
  for (let s = 0; s < NOTE_SETS; s++) {
    const [a, b, c] = buf.subarray(at + s * SET_NOTES, at + s * SET_NOTES + SET_NOTES);
    if (!a || !b || !c || a > COLOURS || b > COLOURS || c > COLOURS) return false;
    if (a === b || b === c || a === c) return false;
  }
  return true;
}

/** How many songs the table at `at` (a file offset) has, or 0 if it isn't one. */
function songCount(buf: Buffer, at: number): number {
  let n = 0;
  for (; at + (n + 1) * SONG_BYTES <= buf.length && buf.readUInt32LE(at + n * SONG_BYTES); n++) {
    const song = buf.subarray(at + n * SONG_BYTES, at + (n + 1) * SONG_BYTES);
    if (!song[0] || n >= MAX_SONGS) return 0;
    for (const note of song) if ((note & ~EXTRA_NOTE) > COLOURS) return 0;
  }
  if (n < MIN_SONGS) return 0;
  const ids = at + (n + 1) * SONG_BYTES;
  if (ids + n > buf.length || buf[ids] !== 0) return 0;
  for (let k = 1; k < n; k++) {
    const step = buf[ids + k]! - buf[ids + k - 1]!;
    if (step !== 0 && step !== 1) return 0;
  }
  return n;
}

/** The note sets and songs, or why they can't be found. */
export function findHornSongs(eboot: Buffer, gameTask: LoadedOverlay): HornSongSites | string {
  const { reader, loadBase } = gameTask.ovl;
  const buf = reader.buf;
  const segment = { offset: 0, vaddr: loadBase, size: buf.length };
  const [routine] = findUnique(buf, segment, [masked(NOTE_ROUTINE)], maskImmediates);
  if (routine == null) return "this game's Hunting Horn notes code doesn't match";
  const at = segmentWords(buf, segment);
  const noteSets = hiLo(at(routine + SETS_HI * 4), at(routine + SETS_LO * 4));
  const call = routine + CHECK_CALL * 4;
  const check = jumpTarget(at(call), call);
  if (check < loadBase || check + SONGS_LO + 4 > loadBase + buf.length) {
    return "this game's song check doesn't match";
  }
  const hi = at(check + SONGS_HI);
  const lo = at(check + SONGS_LO);
  if (hi >>> 16 !== 0x3c10 || lo >>> 16 !== 0x2610) return "this game's song check doesn't match";
  const songs = hiLo(hi, lo);
  const count = songCount(buf, songs - loadBase);
  if (!count) return "this game's songs don't match";
  const code = codeSegment(eboot);
  if (!code || !isNoteSets(eboot, segmentOffset(code)(noteSets))) {
    return "this game's note sets don't match";
  }
  return { noteSets, songs, count };
}

export interface NoteSprite {
  /** The note colours: r, g, b, a by colour. */
  colours: number;
  /** The note's sprite. */
  sprite: number;
}

/** How the HUD's staff draws a note, or why it can't be found. */
export function findNoteSprite(eboot: Buffer): NoteSprite | string {
  const code = codeSegment(eboot);
  const why = "this game's Hunting Horn staff doesn't match";
  if (!code) return why;
  const [staff] = findUnique(eboot, code, [masked(NOTE_STAFF)], maskImmediates);
  if (staff == null) return why;
  const at = segmentWords(eboot, code);
  const colours = hiLo(at(staff + STAFF_COLOURS_HI * 4), at(staff + STAFF_COLOURS_LO * 4));
  const sprite = at(staff + STAFF_SPRITE * 4) & 0xffff;
  if (!sprite || sprite >= MAX_SPRITE) return why;
  const table = segmentOffset(code)(colours);
  const inCode = colours >= code.vaddr && colours + (COLOURS + 1) * 4 <= code.vaddr + code.size;
  for (let c = 1; c <= COLOURS; c++) {
    if (!inCode || !eboot[table + c * 4 + 3]) return "this game's note colours don't match";
  }
  return { colours, sprite };
}

/** The blob's externs, from the vanilla EBOOT and game_task, or why not. */
export function findHornSongsExterns(
  vanillaEboot: Buffer,
  gameTask: LoadedOverlay,
  sites: HookSites,
  mode: HornSongsMode,
): Record<string, number> | string {
  const songs = findHornSongs(vanillaEboot, gameTask);
  if (typeof songs === "string") return songs;
  const note = findNoteSprite(vanillaEboot);
  if (typeof note === "string") return note;
  const text = findTextExterns(vanillaEboot, sites);
  if (typeof text === "string") return text;
  if (text.rf_hud_sprite_rgba == null) return "this EBOOT's tinted sprite code doesn't match";
  return {
    rf_horn_songs: songs.songs,
    rf_horn_song_count: songs.count,
    rf_horn_note_sets: songs.noteSets,
    rf_horn_note_draw: text.rf_hud_sprite_rgba,
    rf_horn_note_colours: note.colours,
    rf_horn_note_sprite: note.sprite,
    rf_horn_songs_mode: MODES.indexOf(mode) + 1,
    rf_window: text.rf_window!,
    rf_printer: text.rf_printer!,
    rf_print: text.rf_print!,
  };
}

export const hornSongsObjects = () => decodeObjects(HORN_SONGS_OBJECTS);

export function hornSongsReport(mode: HornSongsMode): Report {
  return {
    title: "Horn songs",
    summary: `Horn songs: ${mode} (switch it in game)`,
    notes: [
      "In a quest with a Hunting Horn, holding L lists the songs it can play: each note as the HUD's staff draws it, or as its number on the horn (1 its white or purple note) in the note's colour.",
      `It starts as ${mode}; START → Whetstone → Horn songs switches it.`,
    ],
    lines: [],
  };
}

export const hornSongs: LoaderFeature = {
  title: "Horn songs",
  on: (settings) => settings["hud.hornSongs"] !== "off",
  inGame: true,
  prepare: ({ game, settings, sites }) => {
    if (typeof sites === "string") return sites;
    const mode = settings["hud.hornSongs"];
    const externs = findHornSongsExterns(game.eboot!, game.gameTask, sites, mode);
    if (typeof externs === "string") return externs;
    return { objects: hornSongsObjects(), externs, report: hornSongsReport(mode) };
  },
};
