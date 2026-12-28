/**
 * Last played (`boot.lastPlayed`): on the character select screen, the card
 * of the character last saved says "Last played" (`blob/last-played.c`).
 *
 * What the game does (EU addresses; the code is the same on every disc):
 *
 * - Load Game, a new character's first save and the save screens draw the
 *   three cards with one EBOOT routine, `cards(select, file)` (EU
 *   0x088C0940), every frame. `file` is the save file as read from the memory
 *   stick (select `+0x94C`): a slot is 0x6B100 bytes from `+0x1000`, its name
 *   first (UTF-16, 8 characters), with a used flag at its `+0x12`.
 * - The file's `+0x24` is the slot saved last, from 1 (0 for none). Only a
 *   save (EU 0x088BB3E0) and a new character's first (EU 0x088BC4BC) set it;
 *   Load Game puts its cursor there.
 * - A used slot's name goes through one call of the plain print, `print(printer,
 *   x, y, name)` (EU 0x088C0AEC), after its card's window.
 * - After the three cards, the routine draws the selection highlight over the
 *   chosen one (the call at EU 0x088C0B88).
 *
 * Hook 8 takes both calls.
 */
import { decodeObjects } from "../blob/link.js";
import { LAST_PLAYED_OBJECTS } from "../blob/last-played-object.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { findTitleGlobals } from "./boot.js";
import type { HookSites, LoaderCall } from "./game-hooks.js";
import { findTextExterns } from "./hud-text.js";
import { findUnique, hiLo, jumpTarget, maskWord, segmentWords } from "./mips.js";

/**
 * The cards' routine from its draw of a card's window (EU 0x088C0A94) to the
 * next slot's address: the slot in `$s4`, the row in `$s5`.
 */
export const CARD_NAME = [
  0x0e22e96f, // jal cardWindow
  0x86040000, // lh $a0, 0($s0)
  0x3c0208a6, // lui $v0, hi(printer)
  0x8605000c, // lh $a1, 12($s0)
  0x8606000e, // lh $a2, 14($s0)
  0x8c4431a8, // lw $a0, lo(printer)($v0)
  0x0e22451d, // jal, the slot's number
  0x27a70040, // addiu $a3, $sp, 0x40
  0x92821012, // lbu $v0, 0x1012($s4): used
  0x50400014, // beqzl $v0, past the name
  0x3c020006, // lui $v0, 6
  0x3c0208a6, // lui $v0, hi(printer)
  0x8c4431a8, // lw $a0, lo(printer)($v0)
  0x24050010, // li $a1, 16
  0x0e22437a, // jal glyph size
  0x2406000e, // li $a2, 14
  0x96430034, // lhu $v1, 0x34($s2): the card's text x
  0x3c0208a6, // lui $v0, hi(printer)
  0x86460036, // lh $a2, 0x36($s2): and y
  0x2463000e, // addiu $v1, $v1, 14: past the slot's number
  0x8c4431a8, // lw $a0, lo(printer)($v0)
  0x7c032e20, // seh $a1, $v1
  0x0e2244af, // jal print
  0x26871000, // addiu $a3, $s4, 0x1000: the name
  0x3c0208a6, // lui $v0, hi(printer)
  0x8c4431a8, // lw $a0, lo(printer)($v0)
  0x2405000e, // li $a1, 14
  0x0e22437a, // jal glyph size
  0x00a03021, // move $a2, $a1
  0x3c020006, // lui $v0, 6
  0x3442b100, // ori $v0, $v0, 0xB100: a slot's bytes
  0x0282a021, // addu $s4, $s4, $v0
];
const NAME_CALL = 22;
/** The highlight's call, past the cards' loop, in instructions from the pattern's start. */
const CURSOR_CALL = 61;
/** The words two before it and after it: `addiu $t2, $zero, 128` and `move $t3, $zero`. */
const CURSOR_BEFORE = 0x240a0080;
const CURSOR_DELAY = 0x00005821;
/** `cardWindow` (EU 0x088BA5BC) loads the HUD's global (`lui $v0; lw $s0`) this far into it. */
const WINDOW_HUD = 0x1c;

const LUI_V0 = 0x3c02;
const LW_S0_V0 = 0x8c50;

/** The name's print and the highlight's draw, as hook 8's calls, and the HUD the cards draw with, or why they can't be found. */
export function findCards(
  eboot: Buffer,
  { segment }: Pick<HookSites, "segment">,
): { calls: LoaderCall[]; hud: number } | string {
  const why = "this game's character select screen doesn't match";
  const [at] = findUnique(eboot, segment, [CARD_NAME.map(maskWord)], maskWord);
  if (at == null) return why;
  const word = segmentWords(eboot, segment);
  const call = at + NAME_CALL * 4;
  const hud = jumpTarget(word(at), at) + WINDOW_HUD;
  if (word(hud) >>> 16 !== LUI_V0 || word(hud + 4) >>> 16 !== LW_S0_V0) return why;
  const cursor = at + CURSOR_CALL * 4;
  if (
    word(cursor) >>> 26 !== 3 ||
    word(cursor - 8) !== CURSOR_BEFORE ||
    word(cursor + 4) !== CURSOR_DELAY
  ) {
    return why;
  }
  const hooked = (at: number, site: string) => ({
    call: at,
    target: jumpTarget(word(at), at),
    site,
  });
  return {
    calls: [hooked(call, "rf_last_played_site"), hooked(cursor, "rf_last_played_cursor_site")],
    hud: hiLo(word(hud), word(hud + 4)),
  };
}

export const lastPlayedObjects = () => decodeObjects(LAST_PLAYED_OBJECTS);

const report: Report = {
  title: "Last played",
  summary: "Last played: marked on the character select screen",
  notes: ['The character select screen marks the character last saved with "Last played".'],
  lines: [],
};

export const lastPlayed: LoaderFeature = {
  title: "Last played",
  on: (settings) => settings["boot.lastPlayed"],
  prepare: ({ game, sites }) => {
    if (typeof sites === "string") return sites;
    const cards = findCards(game.eboot, sites);
    if (typeof cards === "string") return cards;
    const title = findTitleGlobals(game.eboot);
    if (typeof title === "string") return title;
    const text = findTextExterns(game.eboot, sites);
    if (typeof text === "string") return text;
    return {
      objects: lastPlayedObjects(),
      externs: {
        rf_last_played_select: title.saveDialogs,
        rf_print: text.rf_print!,
        rf_fill: text.rf_fill!,
        rf_town_hud: cards.hud,
      },
      calls: cards.calls,
      report,
    };
  },
};
