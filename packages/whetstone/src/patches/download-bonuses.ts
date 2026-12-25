/**
 * The download bonuses without downloading them (`village.downloadBonuses`):
 * all eight kinds the game's Bonus menu lists. docs/download-bonuses.md has
 * what each one gives.
 *
 * What the game does (EU addresses):
 *
 * - The bonuses are the bits of one word, the save's `+0x6ADF8`: beside the
 *   character, not in it. Loading a save ORs in the save file's own copy
 *   (0x088BB2D4, 0x088BDEC8), as `download_task` does a new download.
 * - Each bonus is a test where it matters: `lw` of the word, then `and` or
 *   `andi` with its bit. The word's only other readers are those two ORs,
 *   `download_task` and a copy with the options (0x08857490).
 *
 * So each test's `lw` becomes `li reg, -1`, every bit set. The word itself is
 * left alone, so nothing of this is written to the save but what the game
 * gives for a bonus (the Pokke Points, once, by a save flag).
 *
 * FUComplete did the same to most of them (FUComplete/Patch, "BonusDLC"),
 * loading 0x07FFFBFF. The few it left are found as on the other discs, and
 * the two it got wrong are put right (`FUC_MENDS`).
 */
import type { Edits } from "../edits.js";
import type { GameData, LoadedOverlay } from "../game/load.js";
import { notApplied, type Report } from "../report.js";
import { isFuComplete } from "./fucomplete.js";
import { ADDU, ANDI, codeSegment, findAll, imm, li, LUI, LW, op, rs, rt } from "./mips.js";

const TITLE = "Download bonuses";

/** The save's word of bonuses, +0x6ADF8, as a `lui` of 7 and a signed low half. */
const HI = 7;
const LO = 0xadf8;
const AND = 0x24;
/** The words from the `lui` to the `lw`, at most, and from the `lw` to its test. */
const BEFORE = 4;
const AFTER = 2;

const A1 = 5;
const S6 = 22;

/**
 * The two tests FUComplete got wrong: each loads its constant into one
 * register and tests another, which holds something else. `at` is the word
 * that becomes `li reg, -1`, for the register tested.
 */
export const FUC_MENDS = {
  /**
   * The Peddling Granny's stock as a hunter is loaded, in the EBOOT (JP
   * 0x08856B6C): `$v1` for `$a1`, whatever the last call left there. `$v1` is
   * set again two words on, so the `addiu` can go.
   */
  stock: {
    words: [
      0x3c030800, // lui v1, 0x800
      0x2463fbff, // addiu v1, v1, -0x401
      0x30a51000, // andi a1, a1, 0x1000
    ],
    at: 1,
    reg: A1,
  },
  /**
   * The Felyne Dragon Element skill in `game_sub` (JP 0x09C2229C): `$t8` for
   * `$s6`, still the save's address. The `nop` is where the `lw $s6` was.
   */
  dragon: {
    words: [
      0x3c180080, // lui t8, 0x80
      0x2718fbff, // addiu t8, t8, -0x401
      0x00000000,
      0x02cdb024, // and s6, s6, t5
    ],
    at: 2,
    reg: S6,
  },
} as const;

/** The offsets in `buf`, from `from` up to `to`, of each `lw` of the word that a test follows. */
export function bonusTests(buf: Buffer, from = 0, to = buf.length): number[] {
  const found: number[] = [];
  const word = (at: number) => (at >= from && at + 4 <= to ? buf.readUInt32LE(at) : 0);
  for (let at = from; at + 4 <= to; at += 4) {
    const load = buf.readUInt32LE(at);
    if (op(load) !== LW || imm(load) !== LO) continue;
    const base = rs(load);
    const value = rt(load);
    let high = false;
    let added = false;
    for (let k = 1; k <= BEFORE; k++) {
      const w = word(at - k * 4);
      if (w === ((LUI << 26) | (base << 16) | HI) >>> 0) high = true;
      if ((w & 0xfc00ffff) >>> 0 === ((base << 11) | ADDU) >>> 0) added = true;
    }
    if (!high || !added) continue;
    for (let k = 1; k <= AFTER; k++) {
      const w = word(at + k * 4);
      const and = op(w) === 0 && (w & 0x7ff) === AND && (rs(w) === value || rt(w) === value);
      if (and || (op(w) === ANDI && rs(w) === value)) {
        found.push(at);
        break;
      }
    }
  }
  return found;
}

/**
 * How many tests each file has. JP's town has one more, the Famitsu outfit
 * only it got; FUComplete has left what a new hunter gets.
 */
const EVERY = { eboot: 19, gameSub: 5, lobbyTask: 4, editTask: 1, contTask: 1 };
export const TESTS = {
  eu: EVERY,
  us: EVERY,
  jp: { ...EVERY, lobbyTask: 5 },
  fuc: { eboot: 2, gameSub: 0, lobbyTask: 0, editTask: 1, contTask: 0 },
} as const;

type BonusGame = Pick<
  GameData,
  "region" | "eboot" | "gameSub" | "lobbyTask" | "editTask" | "contTask"
>;

/** Gives every disc's hunter the bonuses: how many tests were changed, or why not. */
export function patchDownloadBonuses(game: BonusGame, edits: Edits): number | string {
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const fuc = isFuComplete(game.eboot);
  const expected = TESTS[fuc ? "fuc" : game.region];
  const from = segment.offset;
  const to = from + segment.size;
  const writes: { out: () => Buffer; at: number; word: number }[] = [];

  const take = (name: string, count: number, buf: Buffer, ats: number[], out: () => Buffer) => {
    if (ats.length !== count) return `${name} has ${ats.length} tests for them, not ${count}`;
    for (const at of ats) writes.push({ out, at, word: li(rt(buf.readUInt32LE(at)), -1) });
    return null;
  };
  const inOverlay = (name: string, count: number, overlay: LoadedOverlay | null | undefined) => {
    if (!overlay) return `${name} couldn't be read`;
    const { buf } = overlay.ovl.reader;
    return take(name, count, buf, bonusTests(buf), () => edits.overlay(overlay));
  };
  const mend = (
    { at, reg }: (typeof FUC_MENDS)[keyof typeof FUC_MENDS],
    why: string,
    ats: number[],
    out: () => Buffer,
  ) => {
    if (ats.length !== 1) return why;
    writes.push({ out, at: ats[0]! + at * 4, word: li(reg, -1) });
    return null;
  };

  const { eboot, gameSub } = game;
  const outEboot = () => edits.eboot();
  let why =
    take("the EBOOT", expected.eboot, eboot, bonusTests(eboot, from, to), outEboot) ??
    inOverlay("game_sub", expected.gameSub, gameSub) ??
    inOverlay("lobby_task", expected.lobbyTask, game.lobbyTask) ??
    inOverlay("edit_task", expected.editTask, game.editTask) ??
    inOverlay("cont_task", expected.contTask, game.contTask);
  if (!why && fuc) {
    const { stock, dragon } = FUC_MENDS;
    why =
      mend(
        stock,
        "FUComplete's check for the Granny's stock doesn't match",
        findAll(eboot, stock.words, from, to),
        outEboot,
      ) ??
      mend(
        dragon,
        "FUComplete's check for the Dragon Element skill doesn't match",
        findAll(gameSub.ovl.reader.buf, dragon.words),
        () => edits.overlay(gameSub),
      );
  }
  if (why) return why;
  for (const { out, at, word } of writes) out().writeUInt32LE(word, at);
  return writes.length;
}

export function downloadBonusesReport(result: number | string): Report {
  if (typeof result === "string") return notApplied(TITLE, result);
  return {
    title: TITLE,
    notes: [
      "Everything the game's Bonus downloads gave is unlocked: the Peddling Granny's special items, the Felyne Samurai armor and a Dragon Element skill for Comrades, wandering Felyne Chefs, 14 titles, Poogie's outfits, Trenya's Boat on the farm from the start and 3,000 Pokke Points, once.",
    ],
    lines: [],
    summary: TITLE,
  };
}
