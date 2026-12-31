/**
 * Swap × and ○ (`mods.swapConfirm`): confirm and back trade buttons in the
 * game's menus and prompts and in talking to people, for a player who has
 * them the other way round from the disc (a European disc confirms on ×, a
 * Japanese one on ○). The hunter's actions keep the disc's buttons. Blob
 * code (`blob/swap-confirm.c`) on the pad hook and, through
 * `blob/button-icons.c`, on the HUD sheet texture.
 *
 * What the game does (EU addresses; the same code on every disc):
 *
 * - There's no setting to read: each menu and prompt tests the pad's bits
 *   with an immediate, `andi v0, v1, 0x4000` for × on EU and US and `0x2000`
 *   for ○ on JP, in the EBOOT and every overlay. The hunter's actions test
 *   the same bits (○ gathers, carves and opens the Supply Box, × rolls), and
 *   those the EU release left as JP has them: it traded only confirm and back,
 *   test by test. Trading the bits in the pad read (as this first did) traded
 *   the actions too.
 * - So this trades what the EU release traded: `SWAP_SITES`
 *   (`swap-confirm-sites.ts`), the tests whose bits differ between the EU and
 *   JP code, found by lining the two up. They're some 680 a disc: 261 in the
 *   EBOOT, 262 in `lobby_task` (the town, talking to people included), 8 in
 *   `game_task` against its 67 tests the two discs share (the hunter's; EU and
 *   US trade one of those too, the Veggie Elder's, added by hand), and
 *   the rest in `game_sub`, `edit_task` and `arcade_task`. The blob gets
 *   each site's address and the button the disc has in it (`rf_swap_sites`)
 *   and, every frame before the game reads the pad, writes the word with its
 *   bits traded while this is on, and the disc's while it's off. An overlay
 *   loads with the disc's words again, and gets them on the next frame.
 *   Overlays share their addresses, so a file whose sites aren't mostly
 *   tests belongs to another overlay, and is left.
 * - Whetstone's own menus test the masks the patches found on the disc; they
 *   trade them through `rf_swap_mask` (`blob/runtime.c`), and choose their icons
 *   by the disc's (the texture trades those). Its own controls that aren't
 *   menus (photo mode, Easy gathering) keep the buttons, and their icons
 *   follow (`rf_face_glyph`).
 * - The icons the game draws in its text (`~B00` ○, `~B01` ×) and HUD are
 *   cells of the HUD sheet, one texture (`button-icons.ts`): ○ at (0, 0) and ×
 *   at (16, 0), 16 by 16. The HUD sprite table's rows 50 and 51 (○ and ×) name
 *   those cells, but the text doesn't read them, so swapping the rows does
 *   nothing to a prompt (seen in game). `blob/button-icons.c`, which writes
 *   the chosen icon set's pixels into the texture as it's drawn, writes a
 *   variant of each set with the two cells traded while this is on, and
 *   follows the setting as it changes. Those are in the blob with the START
 *   menu, so a disc without it swaps the buttons and not their icons.
 *   The title screen's copy of the faces (`system/demo.tmh`) isn't in that
 *   texture and stays as it is.
 */
import { decodeObjects } from "../blob/link.js";
import { SWAP_CONFIRM_OBJECTS } from "../blob/swap-confirm-object.js";
import type { GameData, LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import { buttonIconsFeature } from "./button-icons.js";
import { FUCOMPLETE_LOAD_WRITES, isFuComplete } from "./fucomplete.js";
import { codeSegment } from "./mips.js";
import { notApplied, type Report } from "../report.js";
import {
  SWAP_SITE_FILES,
  SWAP_SITES,
  SWAP_SITES_US,
  type SwapSiteFile,
} from "./swap-confirm-sites.js";

/** The two bits, ○ and ×. */
const CIRCLE = 0x2000;
const CROSS = 0x4000;

/** Whether `word` can be a site: `andi`, `ori`, `xori`, or `addiu` from `$zero`, with one of the two bits. */
export function isSwapSite(word: number): boolean {
  const op = word >>> 26;
  if (op !== 0x0c && op !== 0x0d && op !== 0x0e && !(op === 0x09 && ((word >>> 21) & 31) === 0)) {
    return false;
  }
  return !(word & CIRCLE) !== !(word & CROSS);
}

/** Whether `word` is a branch or jump, so the word after it is its delay slot. */
export function hasDelaySlot(word: number): boolean {
  const op = word >>> 26;
  const rs = (word >>> 21) & 31;
  const rt = (word >>> 16) & 31;
  if (op === 0) return (word & 0x3f) === 0x08 || (word & 0x3f) === 0x09; // jr, jalr
  if (op === 1) return (rt & 0x0c) === 0; // bltz, bgez, their likely and linking ones
  if (op === 0x11 || op === 0x12) return rs === 8; // the FPU's and VFPU's
  return (op >= 2 && op <= 7) || (op >= 0x14 && op <= 0x17); // j, jal, beq to bgtz, their likely ones
}

/** A table's offsets, in bytes. */
export function swapSiteOffsets(table: string): number[] {
  let at = 0;
  return table
    .split(" ")
    .filter(Boolean)
    .map((step) => (at += parseInt(step, 36)) * 4);
}

const overlayOf = (game: GameData, file: SwapSiteFile): LoadedOverlay | null | undefined =>
  ({
    "EBOOT.BIN": undefined,
    "game_sub.ovl": game.gameSub,
    "game_task.ovl": game.gameTask,
    "lobby_task.ovl": game.lobbyTask,
    "edit_task.ovl": game.editTask,
    "arcade_task.ovl": game.arcadeTask,
    "demo_task.ovl": game.demoTask,
    "option_task.ovl": game.optionTask,
    "download_task.ovl": game.downloadTask,
    "install_task.ovl": game.installTask,
  })[file];

/** A table entry's most words from the site before: one more is a step with no site. */
export const SWAP_STEP_MAX = 0x7ffe;
const SWAP_SKIP = 0x7fff;
/** On an entry's place: the site is in a branch's delay slot. */
const SWAP_SLOT = 0x80;

/**
 * `rf_swap_sites`, or why the disc's code isn't what the table has. Read from
 * the vanilla files; an overlay the disc doesn't have is left out. A group a
 * file: u32 its first site's address, u32 how many entries (always even),
 * u32 how many of its sites are in a branch's delay slot, then an entry a
 * u16: the words from the site before, shifted left once, and 1 where the
 * disc's word has × (0x4000) rather than ○. An entry of
 * `SWAP_SKIP` words is a step with no site, for a gap the entry can't hold
 * and to pad the entries to a word. Then a u8 an entry, padded to a word:
 * the disc's word, as its place in the list of words after the groups, and
 * `SWAP_SLOT` for a site in a delay slot. Then a u32 for each of those, the
 * disc's branch before it. Then a u32 0, and that list, a u32 a word.
 *
 * The blob needs the whole word where PPSSPP before 2.0 has put its own over
 * it (an emuhack, at the start of each block of code it has compiled): it
 * can't read the site then, and writes the word it wants over PPSSPP's, which
 * makes PPSSPP compile the block again from it. A step with no site has 0.
 * It needs the branches because that PPSSPP doesn't notice a changed delay
 * slot at a block's end: the blob changes the branch too for a moment, which
 * may itself be under an emuhack (`blob/swap-confirm.c`).
 *
 * On a FUComplete disc a site its loader rewrites as the overlay loads
 * (`loadWrites`, by DATA.BIN index), or the branch before one in a delay
 * slot, is left out: the blob would undo it.
 * None is today.
 */
export function swapSites(
  game: GameData,
  loadWrites: ReadonlyMap<number, readonly number[]> = FUCOMPLETE_LOAD_WRITES,
): Buffer | string {
  const family = SWAP_SITES[game.region === "jp" ? "jp" : "eu"];
  const us = game.region === "us";
  const table = (file: SwapSiteFile) => (us && SWAP_SITES_US[file]) || family[file];
  const fuc = isFuComplete(game.eboot);
  const words: number[] = [];
  /** The disc's words the sites have, each once: an entry's u8 is a word's place here. */
  const dictionary: number[] = [];
  const place = (word: number): number => {
    let k = dictionary.indexOf(word);
    if (k < 0) k = dictionary.push(word) - 1;
    return k;
  };
  for (const file of SWAP_SITE_FILES) {
    let read: (offset: number) => [address: number, word: number, before: number] | null;
    let rewritten: ReadonlySet<number> = new Set();
    if (file === "EBOOT.BIN") {
      const segment = codeSegment(game.eboot);
      if (!segment) return "the EBOOT isn't an ELF";
      const end = segment.offset + segment.size;
      read = (offset) =>
        offset >= segment.offset && offset + 4 <= end
          ? [
              segment.vaddr + (offset - segment.offset),
              game.eboot.readUInt32LE(offset),
              game.eboot.readUInt32LE(offset - 4),
            ]
          : null;
    } else {
      const overlay = overlayOf(game, file);
      if (!overlay) continue;
      const buf = overlay.ovl.reader.buf;
      if (fuc) rewritten = new Set(loadWrites.get(overlay.index));
      read = (offset) =>
        offset >= 4 && offset + 4 <= buf.length
          ? [overlay.ovl.loadBase + offset, buf.readUInt32LE(offset), buf.readUInt32LE(offset - 4)]
          : null;
    }
    const entries: number[] = [];
    const places: number[] = [];
    const branches: number[] = [];
    let first = 0;
    let last = 0;
    for (const offset of swapSiteOffsets(table(file))) {
      const site = read(offset);
      if (!site || !isSwapSite(site[1])) return `this disc's ${file} doesn't match`;
      const [address, word, before] = site;
      const slot = hasDelaySlot(before);
      if (rewritten.has(address) || (slot && rewritten.has(address - 4))) continue;
      if (!entries.length) first = last = address;
      let step = (address - last) / 4;
      for (; step > SWAP_STEP_MAX; step -= SWAP_SKIP) {
        entries.push(SWAP_SKIP << 1);
        places.push(0);
      }
      entries.push((step << 1) | (word & CROSS ? 1 : 0));
      if (slot) branches.push(before);
      places.push(place(word) | (slot ? SWAP_SLOT : 0));
      last = address;
    }
    if (!entries.length) continue;
    // A step with no site pads the entries to a word.
    if (entries.length % 2) {
      entries.push((SWAP_SKIP << 1) | 1);
      places.push(0);
    }
    words.push(first, entries.length, branches.length);
    for (let k = 0; k < entries.length; k += 2) words.push(entries[k]! | (entries[k + 1]! << 16));
    for (let k = 0; k < places.length; k += 4) {
      words.push(places.slice(k, k + 4).reduce((w, p, j) => w | (p << (8 * j)), 0));
    }
    words.push(...branches);
  }
  if (dictionary.length > SWAP_SLOT)
    return "its tests have more words than the table can tell apart";
  words.push(0, ...dictionary);
  const out = Buffer.alloc(words.length * 4);
  words.forEach((value, k) => out.writeUInt32LE(value >>> 0, k * 4));
  return out;
}

/**
 * `rf_swap_sites` back as {address, the disc's word has ×, the disc's word, the disc's branch
 * before a site in a delay slot} a site, for tests.
 */
export function readSwapSites(
  table: Buffer,
): { address: number; cross: boolean; word: number; branch?: number }[] {
  const groups: { address: number; cross: boolean; place: number; branch?: number }[] = [];
  let at = 0;
  for (; table.readUInt32LE(at);) {
    let address = table.readUInt32LE(at);
    const n = table.readUInt32LE(at + 4);
    const places = at + 12 + n * 2;
    let branch = places + Math.ceil(n / 4) * 4;
    for (let k = 0; k < n; k++) {
      const entry = table.readUInt16LE(at + 12 + k * 2);
      if (entry >> 1 === SWAP_SKIP) {
        address += SWAP_SKIP * 4;
        continue;
      }
      address += (entry >> 1) * 4;
      const place = table[places + k]!;
      const site = { address, cross: (entry & 1) === 1, place: place & (SWAP_SLOT - 1) };
      if (place & SWAP_SLOT) {
        groups.push({ ...site, branch: table.readUInt32LE(branch) });
        branch += 4;
      } else groups.push(site);
    }
    at = branch;
  }
  const words = at + 4;
  return groups.map(({ place, ...site }) => ({
    ...site,
    word: table.readUInt32LE(words + place * 4),
  }));
}

export const swapConfirmObjects = () => decodeObjects(SWAP_CONFIRM_OBJECTS);

/** `icons`: Button icons went in too, so the icons follow and the START menu switches it. */
export function swapConfirmReport(icons: boolean): Report {
  return {
    title: "Swap × and ○",
    summary: "Swap × and ○: confirm and back trade buttons",
    notes: [
      "Confirm and back trade buttons in the game's menus and prompts, and so does talking to people: the hunter's actions (attacks, rolls, gathering, carving, the Supply Box) keep theirs.",
      icons
        ? "The button icons in the game's text and HUD follow, and it can be switched in game from the START menu's Whetstone entry."
        : "The button icons in the game's text and HUD stay as they are: Button icons isn't on this disc.",
      "The buttons swap from boot, the title menu, Options, Download and Install included, as the build has them until the save loads and as the save has them after.",
    ],
    lines: [],
  };
}

export const swapConfirm: LoaderFeature = {
  title: "Swap × and ○",
  on: (settings) => settings["mods.swapConfirm"],
  inGame: true,
  prepare: ({ game, settings, sites: hooks }) => {
    if (typeof hooks === "string") return hooks;
    const sites = swapSites(game);
    if (typeof sites === "string") return sites;
    return {
      objects: swapConfirmObjects(),
      data: { rf_swap_sites: sites },
      // Off or on, + 1: an extern's address is never 0.
      externs: { rf_swap_confirm: settings["mods.swapConfirm"] ? 2 : 1 },
      finish: (applied, inMenu, prepared) =>
        applied
          ? swapConfirmReport(inMenu && prepared.has(buttonIconsFeature))
          : notApplied("Swap × and ○", "the code loader isn't on this disc"),
    };
  },
};
