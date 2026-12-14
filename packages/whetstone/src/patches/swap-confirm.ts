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
 *   `game_task` against its 67 tests the two discs share (the hunter's), and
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
import { SWAP_SITE_FILES, SWAP_SITES, type SwapSiteFile } from "./swap-confirm-sites.js";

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
  })[file];

/** A table entry's most words from the site before: one more is a step with no site. */
export const SWAP_STEP_MAX = 0x7ffe;
const SWAP_SKIP = 0x7fff;

/**
 * `rf_swap_sites`, or why the disc's code isn't what the table has. Read from
 * the vanilla files; an overlay the disc doesn't have is left out. A group a
 * file: u32 its first site's address, u32 how many entries, then an entry a
 * u16 (padded to a word): the words from the site before, shifted left once,
 * and 1 where the disc's word has × (0x4000) rather than ○. An entry of
 * `SWAP_SKIP` words is a step with no site, for a gap the entry can't hold
 * and to pad the entries to a word.
 * Then a u32 0.
 *
 * On a FUComplete disc a site its loader rewrites as the overlay loads
 * (`loadWrites`, by DATA.BIN index) is left out: the blob would undo it.
 * None is today.
 */
export function swapSites(
  game: GameData,
  loadWrites: ReadonlyMap<number, readonly number[]> = FUCOMPLETE_LOAD_WRITES,
): Buffer | string {
  const table = SWAP_SITES[game.region === "jp" ? "jp" : "eu"];
  const fuc = isFuComplete(game.eboot);
  const words: number[] = [];
  for (const file of SWAP_SITE_FILES) {
    let read: (offset: number) => [address: number, word: number] | null;
    let rewritten: ReadonlySet<number> = new Set();
    if (file === "EBOOT.BIN") {
      const segment = codeSegment(game.eboot);
      if (!segment) return "the EBOOT isn't an ELF";
      const end = segment.offset + segment.size;
      read = (offset) =>
        offset >= segment.offset && offset + 4 <= end
          ? [segment.vaddr + (offset - segment.offset), game.eboot.readUInt32LE(offset)]
          : null;
    } else {
      const overlay = overlayOf(game, file);
      if (!overlay) continue;
      const buf = overlay.ovl.reader.buf;
      if (fuc) rewritten = new Set(loadWrites.get(overlay.index));
      read = (offset) =>
        offset + 4 <= buf.length ? [overlay.ovl.loadBase + offset, buf.readUInt32LE(offset)] : null;
    }
    const entries: number[] = [];
    let first = 0;
    let last = 0;
    for (const offset of swapSiteOffsets(table[file])) {
      const site = read(offset);
      if (!site || !isSwapSite(site[1])) return `this disc's ${file} doesn't match`;
      const [address, word] = site;
      if (rewritten.has(address)) continue;
      if (!entries.length) first = last = address;
      let step = (address - last) / 4;
      for (; step > SWAP_STEP_MAX; step -= SWAP_SKIP) entries.push(SWAP_SKIP << 1);
      entries.push((step << 1) | (word & CROSS ? 1 : 0));
      last = address;
    }
    if (!entries.length) continue;
    // A step with no site pads the entries to a word.
    if (entries.length % 2) entries.push((SWAP_SKIP << 1) | 1);
    words.push(first, entries.length);
    for (let k = 0; k < entries.length; k += 2) words.push(entries[k]! | (entries[k + 1]! << 16));
  }
  words.push(0);
  const out = Buffer.alloc(words.length * 4);
  words.forEach((value, k) => out.writeUInt32LE(value >>> 0, k * 4));
  return out;
}

/** `rf_swap_sites` back as {address, the disc's word has ×} a site, for tests. */
export function readSwapSites(table: Buffer): { address: number; cross: boolean }[] {
  const out: { address: number; cross: boolean }[] = [];
  for (let at = 0; table.readUInt32LE(at);) {
    let address = table.readUInt32LE(at);
    const n = table.readUInt32LE(at + 4);
    for (let k = 0; k < n; k++) {
      const entry = table.readUInt16LE(at + 8 + k * 2);
      if (entry >> 1 === SWAP_SKIP) {
        address += SWAP_SKIP * 4;
        continue;
      }
      address += (entry >> 1) * 4;
      out.push({ address, cross: (entry & 1) === 1 });
    }
    at += 8 + n * 2;
  }
  return out;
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
      "The buttons swap once the save loads: the boot notice and the title screen still have the disc's own.",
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
