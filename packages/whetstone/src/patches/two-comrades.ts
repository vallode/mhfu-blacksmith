/**
 * Second Comrade, a Guild perk of the Felyne island: a hunter can take two
 * Felyne Comrades on a quest. The blob code is `blob/two-comrades.c`, on
 * eighteen calls of hook 8, linked with the perks (`perks.ts`); this finds them
 * and the game's addresses per disc.
 *
 * What the game does (EU addresses; the other discs' code matches the
 * signatures, at other addresses):
 *
 * - The save keeps 13 Comrade records (`+0x69BEC`, 0x70 bytes), the first 3
 *   the Active Roster. Bit 1 of a record's first byte takes it on quests;
 *   `record(save)` (EBOOT 0x08857C38) answers the first Active one with it,
 *   and the game asks that wherever a quest needs the Comrade.
 * - The Comrade list (`game_sub`, EU 0x09C20940) clears the bit on all three
 *   and sets the picked one's, copying its name to the save (`+0x6A210`).
 *   Its input call and that `strcpy` are hooked.
 * - The list's draw (`game_sub`, EU 0x09C253E8) puts the saved name, or
 *   dashes, in a one-line box over the list (the two prints are hooked, to
 *   add a line), with layouts in the overlay's data (EU 0x09CD06E0). The help
 *   box between them (EU 0x09C25DA0) takes its `y` from an instruction, which
 *   the blob rewrites; the draw's one call is hooked to do both.
 * - The quest load (`game_task`, EU 0x09A62A70) calls `spawn(units)` (EBOOT
 *   0x088DC774), which makes the Comrade's unit and puts it in the unit
 *   table's slot 1 (`units + 0xC`, 6 slots; hunters online fill 0-3).
 * - The unit's update draws its coat from the record (`game_task`, EU
 *   0x09A75048, one call).
 * - Quest name plates are one EBOOT function (EU 0x08841AB4), which prints
 *   the save's name for a Comrade unit (its `jal` 0x08841DF8).
 * - The quest results step (EBOOT, EU 0x088795F4) ends with the Comrade's
 *   award, from its "is a Comrade along" test (EU 0x08879B5C): XP, points
 *   and Fondness into the record. The blob runs that part again for the
 *   second record. The skills the quest's monsters teach are a call before
 *   it (EU 0x08875150, into `game_sub`).
 * - Comrade Info (START, Reference) is `page(menu, x, y, record, 0)` (EBOOT,
 *   EU 0x08833290), called by Reference's draw with the first Active record
 *   coming along, at x 16 and 224 wide. The paw mark on it (EU 0x08833444) is
 *   at an x of the screen's, not the page's. In town (the players table's
 *   flags word is 1) it looks the names up by the record; elsewhere it prints
 *   the save's, the last chosen Comrade's and its coloration's. Both calls
 *   are hooked, for a second page beside the first.
 * - A Comrade's action (`game_task`, EU 0x09A77AD0) is a jump table of calls,
 *   its horns' `song(unit, big)` at actions 4 to 7 and 9: health (20, and 40
 *   for the big one), Demon, Armor and the cure. A song gives its effect to the
 *   unit and its hunter (`+0x1214`) as its step (`+0x120C`) goes from 1 to 2.
 *   All five calls are hooked, for the other Comrade. The hunter's own flutes
 *   need nothing: each Comrade watches its hunter for them (EU 0x09A86300).
 */
import { decodeObjects } from "../blob/link.js";
import { TWO_COMRADES_OBJECTS } from "../blob/two-comrades-object.js";
import type { GameData, LoadedOverlay } from "../game/load.js";
import type { LoaderCall } from "../mods.js";
import { LIST_DRAW_CODE } from "./bestiary.js";
import { findTownSites } from "./photo.js";
import {
  codeSegment,
  hiLo,
  findUnique,
  jalsTo,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  type Segment,
} from "./mips.js";

/** The quest load's Comrade spawn (EU 0x09A62A38), masked: its test, then `spawn(units)`. */
export const SPAWN_SIGNATURE = [
  0x0c000000, 0x8c440000, 0x50400000, 0x8e220000, 0x3c020000, 0x8c430000, 0x3c020000, 0x00621021,
  0x8c420000, 0x30420000, 0x0002102b, 0x14400000, 0x00000000, 0x3c020000, 0x0c000000, 0x8c440000,
  0x8e220000, 0x24420000, 0xae220000, 0x3c020000, 0x0c000000, 0x8c440000, 0x50400000, 0x8e220000,
  0x3c020000, 0x8c440000, 0x0c000000, 0x24050000, 0x30420000, 0x10400000, 0x00000000, 0x8e220000,
] as const;

/** The Comrade unit's coat update (EU 0x09A75048), masked. */
export const COAT_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb20000, 0xafb10000, 0xafb00000, 0x00808021, 0x8c840000, 0x94820000,
  0x18400000, 0x00009021, 0x0c000000, 0x02402821, 0x8e040000, 0x30510000, 0x02402821, 0x0c000000,
] as const;

/** The name plate's draw (EU 0x08841AB4), masked. */
export const PLATE_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb50000, 0xafb40000, 0xafb30000, 0xafb20000, 0xafb10000, 0xafb00000,
  0x00c09821, 0x94a60000, 0x90a30000, 0x00a0a021, 0x3c020000, 0x30c50000, 0x24420000, 0x00052880,
] as const;

/** The quest results step's awards (EU 0x088795F4), masked. */
export const AWARD_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb70000, 0xafb60000, 0xafb50000, 0xafb40000, 0xafb30000, 0xafb20000,
  0xafb10000, 0xafb00000, 0xa4800000, 0xa4800000, 0x24020000, 0xa4820000, 0x24020000, 0xa4820000,
  0x00808021, 0x3c020000,
] as const;

/** Its Comrade award (EU 0x08879B5C), masked. */
export const AWARD_TAIL_SIGNATURE = [
  0x3c020000, 0x0c000000, 0x8c440000, 0x50400000, 0x8fbf0000, 0x3c020000, 0x0c000000, 0x8c440000,
  0x00408021, 0x3c020000, 0x8c430000, 0x3c020000,
] as const;

/** The monster-taught skills' call (EU 0x0887512C), masked. */
export const TAUGHT_SIGNATURE = [
  0x0c000000, 0x8c440000, 0x10400000, 0x00000000, 0x3c020000, 0x0c000000, 0x8c440000, 0x00402821,
  0x3c020000, 0x0c000000, 0x8c440000,
] as const;

/** The Comrade list's update (EU 0x09C20940), masked. */
export const LIST_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb20000, 0xafb10000, 0xafb00000, 0x00808021, 0x3c020000, 0x0c000000,
  0x8c440000, 0x92040000, 0x24050000, 0x10850000, 0x30510000, 0x24020000, 0x50820000, 0x82040000,
  0x24030000, 0x50830000, 0x82020000, 0x50800000, 0x92020000, 0x10000000, 0x24020000, 0x14430000,
  0x24070000, 0x82020000, 0x54400000, 0x24070000, 0x30a70000, 0x3c020000, 0x8c440000, 0x26050000,
  0x0c000000, 0x02203021, 0x14400000, 0x00000000, 0x32230000, 0x30620000, 0x50400000, 0x30620000,
] as const;

/** The Comrade list's draw (EU 0x09C253E8), masked. */
export const LIST_DRAW_SIGNATURE = [
  0x27bd0000, 0x3c020000, 0xc4410000, 0xafbf0000, 0xafb30000, 0x3c020000, 0xafb20000, 0xafb10000,
  0xc4400000, 0xafb00000, 0xe7a10000, 0x3c020000, 0xc4410000, 0xe7a00000, 0x3c020000, 0xc4400000,
  0xe7a10000, 0x3c020000, 0xe7a00000, 0xc4400000, 0x3c020000, 0x8c430000, 0xe7a00000, 0x3c020000,
] as const;

/** The same in the Japanese discs' build, which copies the layouts as halfwords. */
export const LIST_DRAW_SIGNATURE_JP = [
  0x27bd0000, 0xafbf0000, 0xafb30000, 0xafb20000, 0xafb10000, 0x00808821, 0x3c020000, 0x94440000,
  0xafb00000, 0x3c020000, 0x94430000, 0xa7a40000, 0x3c020000, 0x90440000, 0xa7a30000, 0x3c020000,
  0x90430000, 0xa3a40000, 0x3c020000, 0x90440000, 0xa3a30000, 0x3c020000, 0x90430000, 0xa3a40000,
] as const;

/** Each build's draw: where its two prints are, and the `lui` and load of its layouts, in bytes. */
const LIST_DRAWS = [
  { signature: LIST_DRAW_SIGNATURE, none: 0x190, first: 0x1d0, lui: 0x4, load: 0x8 },
  { signature: LIST_DRAW_SIGNATURE_JP, none: 0x180, first: 0x1c0, lui: 0x18, load: 0x1c },
] as const;

/** Its help box's draw (EU 0x09C25DA0), masked. */
export const LIST_HELP_SIGNATURE = [
  0x27bd0000, 0x7c041c20, 0xafbf0000, 0x30630000, 0x10600000, 0xafb00000, 0x30a30000, 0x24020000,
  0x14620000, 0x00000000, 0x30c20000, 0x14400000, 0x00000000, 0x10000000, 0x24100000, 0x54600000,
  0x24100000, 0x24100000,
] as const;

/** A Comrade's action (EU 0x09A77AD0), masked: its jump table, and the first of its calls. */
export const ACTION_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0x90820000, 0x2c410000, 0x10200000, 0x00000000, 0x3c030000, 0x00021080,
  0x24630000, 0x00431021, 0x8c420000, 0x00400008, 0x00000000, 0x0c000000, 0x00000000, 0x10000000,
  0x8fbf0000,
] as const;
/** Its horns' calls, in bytes from it, in the blob's order. */
const HORN_CALLS = [0x74, 0x84, 0x94, 0xa4, 0xc4] as const;
/**
 * In each horn, in bytes: a call of its glow, and the word that gives the glow's kind
 * (`$a2`): health's is `move $a2, $zero`, the others' `addiu $a2, $zero, kind`.
 */
const HORN_GLOWS = [
  [0x114, 0x10c, 0x00003021],
  [0x114, 0x10c, 0x00003021],
  [0x104, 0x100, 0x24060002],
  [0xf0, 0xe8, 0x24060003],
  [0xc4, 0xbc, 0x24060001],
] as const;

/** `spawn`'s call, and the `lui` and `lw` of its units, in words from the signature. */
const SPAWN_CALL = 14;
const SPAWN_UNITS_LUI = 13;
const SPAWN_UNITS_LW = 15;
/**
 * How far into the name plate's draw the save's name is loaded (EU +0x338, JP
 * +0x34C), and from that word to the `jal print` it's the argument of.
 */
const PLATE_SEARCH = 0x400;
const PLATE_TEXT = 0xc;
/** From the `jal print` back to `addiu $a1, $zero, 10`, the width of the Japanese build's letters. */
const PLATE_GLYPH = 0x24;
const NARROW_GLYPH = 0x2405000a;
/** The Comrade award's start in the results step, in bytes from it. */
const AWARD_TAIL = 0x568;
/** The taught skills' call, in words from its signature. */
const TAUGHT_CALL = 9;
/** The list's calls and what pins them, in bytes from its start. */
const LIST_INPUT = 0x80;
const LIST_ROSTER = 0x13c;
const LIST_NAME_LOAD = 0x1cc;
const LIST_NAME = 0x1d0;
/** In the layouts, in bytes: the name box's rows, and the list's `y`. */
const NAME_ROWS = 0xa;
const LIST_Y = 0x1a;
/** The help box's `addiu $s0, $zero, 62`, in bytes from its draw. */
const HELP_Y = 0x38;
const HELP_Y_WORD = 0x2410003e;
/** `ori $at, $at, 0x9BEC` (the roster's offset) and `ori $at, $at, 0xA210` (the name's). */
const ROSTER_WORD = 0x34219bec;
const NAME_WORD = 0x3421a210;

/** In Reference's draw, in bytes: its call of the Comrade Info page. */
const INFO_CALL = 0xec;
/** The page's size at most, in bytes. */
const INFO_BYTES = 0x1080;
/** `addiu $a1, $zero, 0x9A`, the paw mark's x, and from it to the `jal` that draws it. */
const MARK_X_WORD = 0x2405009a;
const MARK_CALL = 0xc;
/** `ori $at, $at, 0xA224`: the save's coloration; the `jal` of town's lookup is before it. */
const COLOR_WORD = 0x3421a224;
const COLOR_CALL = -0x10;
/** From that `jal`: the `lui` and `addiu` of the colorations' message IDs. */
const COLORS_LUI = -0x18;
const COLORS_ADDIU = -0x14;

export interface TwoComrades {
  externs: Record<string, number>;
  /** Its calls of hook 8, in `blob/two-comrades.c`'s order. */
  calls: LoaderCall[];
  /** The town's frame's call, which other features share: the blob knows it by its target. */
  town: LoaderCall;
}

interface Code {
  buf: Buffer;
  segment: Segment;
  overlay?: LoadedOverlay;
}

const overlayCode = (overlay: LoadedOverlay): Code => {
  const { reader, loadBase } = overlay.ovl;
  return {
    buf: reader.buf,
    segment: { offset: 0, vaddr: loadBase, size: reader.buf.length },
    overlay,
  };
};

const at = (code: Code, vaddr: number) =>
  code.buf.readUInt32LE(code.segment.offset + (vaddr - code.segment.vaddr));

const find = (code: Code, signature: readonly number[]) =>
  findUnique(code.buf, code.segment, [signature], maskImmediates)[0] ?? null;

const isJal = (word: number) => word >>> 26 === 3;

/** The one `jal` to `target` in `code`, or null. */
function onlyCall(code: Code, target: number): number | null {
  const found = jalsTo(code.buf, code.segment, target);
  return found.length === 1 ? found[0]! : null;
}

const call = (code: Code, pc: number): LoaderCall => ({
  call: pc,
  target: jumpTarget(at(code, pc), pc),
  ...(code.overlay && { overlay: code.overlay }),
});

/**
 * A quest name plate's one call (EU 0x08841AB4) and its print of a Comrade's
 * name, and the columns a name has there before the icon after it, or why not.
 * The icon is 78 px from the text and a column 7 px, but in the Japanese
 * discs' build 70 and 5, which sets narrower letters for a Comrade's.
 */
export function findComradePlate(
  elf: Buffer,
): { draw: number; text: number; columns: number } | string {
  const mismatch = "this EBOOT's name plates don't match";
  const segment = codeSegment(elf);
  if (!segment) return "the EBOOT isn't an ELF";
  const eboot: Code = { buf: elf, segment };
  const plate = find(eboot, PLATE_SIGNATURE);
  const draw = plate === null ? null : onlyCall(eboot, plate);
  if (plate === null || draw === null) return mismatch;
  for (let k = 0; k < PLATE_SEARCH; k += 4) {
    if (at(eboot, plate + k) !== NAME_WORD) continue;
    const text = plate + k + PLATE_TEXT;
    if (!isJal(at(eboot, text))) return mismatch;
    const narrow =
      at(eboot, text - PLATE_GLYPH) === NARROW_GLYPH && isJal(at(eboot, text - PLATE_GLYPH + 4));
    return { draw, text, columns: narrow ? 14 : 11 };
  }
  return mismatch;
}

/** The global holding the unit manager (`rf_comrades_units`), found in the quest load, or null. */
export function findUnitManager(gameTask: LoadedOverlay): number | null {
  const task = overlayCode(gameTask);
  const spawn = find(task, SPAWN_SIGNATURE);
  if (spawn === null) return null;
  return luiLwAddress(at(task, spawn + SPAWN_UNITS_LUI * 4), at(task, spawn + SPAWN_UNITS_LW * 4));
}

/**
 * The Comrade's despawn, `despawn(units)` (EBOOT, EU 0x088DC8DC), masked: it
 * takes slot 1's unit out of the game's unit lists and empties the slot, and
 * reads the unit with no test that there is one.
 */
export const DESPAWN_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb10000, 0xafb00000, 0x8c900000, 0x00808821, 0x0c000000, 0x02002821,
  0x02202021, 0x02002821, 0x0c000000, 0xae200000, 0x3c020000, 0x8e050000, 0x8e040000, 0x14a00000,
] as const;
/** Its load of slot 1, `lw $s0, 0x10($a0)`, unmasked. */
const DESPAWN_SLOT_WORD = 0x8c900010;
const DESPAWN_SLOT = 4;

/**
 * The quest end's call of the Comrade's despawn (`game_task`, EU 0x09A61D6C,
 * the one there is), or null where it isn't found.
 */
export function findComradeDespawn(game: Pick<GameData, "eboot" | "gameTask">): LoaderCall | null {
  const segment = game.eboot && codeSegment(game.eboot);
  if (!game.eboot || !segment) return null;
  const eboot: Code = { buf: game.eboot, segment };
  const despawn = find(eboot, DESPAWN_SIGNATURE);
  if (despawn === null || at(eboot, despawn + DESPAWN_SLOT * 4) !== DESPAWN_SLOT_WORD) return null;
  const task = overlayCode(game.gameTask);
  const pc = onlyCall(task, despawn);
  return pc === null ? null : call(task, pc);
}

/** Comrade Info's page: its call, its paw mark's, and town's coloration lookup; or null. */
function findComradeInfo(eboot: Code) {
  const draw = find(eboot, LIST_DRAW_CODE.map(maskImmediates));
  if (draw === null || !isJal(at(eboot, draw + INFO_CALL))) return null;
  const page = jumpTarget(at(eboot, draw + INFO_CALL), draw + INFO_CALL);
  const { vaddr, size } = eboot.segment;
  if (page < vaddr || page + INFO_BYTES > vaddr + size) return null;
  const only = (word: number): number | null => {
    const found: number[] = [];
    for (let k = 0; k < INFO_BYTES; k += 4) if (at(eboot, page + k) === word) found.push(page + k);
    return found.length === 1 ? found[0]! : null;
  };
  const [x, color] = [only(MARK_X_WORD), only(COLOR_WORD)];
  if (x === null || color === null) return null;
  const [mark, lookup] = [x + MARK_CALL, color + COLOR_CALL];
  if (!isJal(at(eboot, mark)) || !isJal(at(eboot, lookup))) return null;
  return {
    calls: [call(eboot, draw + INFO_CALL), call(eboot, mark)],
    externs: {
      rf_comrades_color_text: jumpTarget(at(eboot, lookup), lookup),
      rf_comrades_colors: hiLo(at(eboot, lookup + COLORS_LUI), at(eboot, lookup + COLORS_ADDIU)),
    },
  };
}

/** The Comrade's horns' calls and the glow they all give, or null. */
function findHorns(task: Code): { calls: LoaderCall[]; glow: number } | null {
  const action = find(task, ACTION_SIGNATURE);
  if (action === null || !HORN_CALLS.every((k) => isJal(at(task, action + k)))) return null;
  const calls = HORN_CALLS.map((k) => call(task, action + k));
  const glows = HORN_GLOWS.map(([jal, kind, word], i) => {
    const horn = calls[i]!.target;
    const pc = horn + jal;
    if (at(task, horn + kind) !== word || !isJal(at(task, pc))) return null;
    return jumpTarget(at(task, pc), pc);
  });
  const [glow] = glows;
  if (glow == null || glows.some((g) => g !== glow)) return null;
  return { calls, glow };
}

/** The game's calls and addresses on this disc, or why not. */
export function prepareTwoComrades(
  game: Pick<GameData, "eboot" | "lobbyTask" | "gameTask" | "gameSub">,
): TwoComrades | string {
  const segment = game.eboot && codeSegment(game.eboot);
  if (!game.eboot || !segment) return "the EBOOT wasn't loaded";
  const eboot: Code = { buf: game.eboot, segment };
  const task = overlayCode(game.gameTask);
  const sub = overlayCode(game.gameSub);

  const spawn = find(task, SPAWN_SIGNATURE);
  const coat = find(task, COAT_SIGNATURE);
  const coatCall = coat === null ? null : onlyCall(task, coat);
  if (spawn === null || coatCall === null) return "this game's quest Comrade code doesn't match";

  const plate = findComradePlate(game.eboot);
  if (typeof plate === "string") return plate;

  const award = find(eboot, AWARD_SIGNATURE);
  const awardCall = award === null ? null : onlyCall(eboot, award);
  const tail = find(eboot, AWARD_TAIL_SIGNATURE);
  const taught = find(eboot, TAUGHT_SIGNATURE);
  if (award === null || awardCall === null || tail !== award + AWARD_TAIL || taught === null) {
    return "this EBOOT's Comrade awards don't match";
  }

  const list = find(sub, LIST_SIGNATURE);
  if (
    list === null ||
    at(sub, list + LIST_ROSTER) !== ROSTER_WORD ||
    at(sub, list + LIST_NAME_LOAD) !== NAME_WORD ||
    !isJal(at(sub, list + LIST_INPUT)) ||
    !isJal(at(sub, list + LIST_NAME))
  ) {
    return "this game's Comrade list doesn't match";
  }

  let draw: number | null = null;
  let form: (typeof LIST_DRAWS)[number] = LIST_DRAWS[0];
  for (const f of LIST_DRAWS) {
    const found = find(sub, f.signature);
    if (found !== null) [draw, form] = [found, f];
  }
  const drawCall = draw === null ? null : onlyCall(sub, draw);
  const help = find(sub, LIST_HELP_SIGNATURE);
  if (
    draw === null ||
    drawCall === null ||
    !isJal(at(sub, draw + form.none)) ||
    !isJal(at(sub, draw + form.first)) ||
    help === null ||
    at(sub, help + HELP_Y) !== HELP_Y_WORD
  ) {
    return "this game's Comrade list windows don't match";
  }
  const layouts = luiLwAddress(at(sub, draw + form.lui), at(sub, draw + form.load));

  // As the list's windows, part of the perk: every disc's is known, and the blob counts its calls.
  const info = findComradeInfo(eboot);
  if (info === null) return "this EBOOT's Comrade Info doesn't match";

  // As Comrade Info: part of the perk, known on every disc, and counted by the blob.
  const horns = findHorns(task);
  if (horns === null) return "this game's Comrade horns don't match";

  const townSites = findTownSites(game.lobbyTask);
  if (typeof townSites === "string") return townSites;
  const town = townSites.calls[0]!;

  const calls: LoaderCall[] = [
    { ...call(task, spawn + SPAWN_CALL * 4), site: "rf_comrades_site" },
    call(task, coatCall),
    call(eboot, plate.draw),
    call(eboot, plate.text),
    call(eboot, awardCall),
    call(eboot, taught + TAUGHT_CALL * 4),
    call(sub, list + LIST_INPUT),
    call(sub, list + LIST_NAME),
    call(sub, drawCall),
    call(sub, draw + form.none),
    call(sub, draw + form.first),
    ...info.calls,
    ...horns.calls,
  ];
  return {
    externs: {
      rf_game_task: game.gameTask.ovl.loadBase,
      rf_comrades_units: luiLwAddress(
        at(task, spawn + SPAWN_UNITS_LUI * 4),
        at(task, spawn + SPAWN_UNITS_LW * 4),
      ),
      rf_comrades_award_tail: tail,
      rf_comrades_name_rows: layouts + NAME_ROWS,
      rf_comrades_list_y: layouts + LIST_Y,
      rf_comrades_help_y: help + HELP_Y,
      ...info.externs,
      rf_comrades_effect: horns.glow,
      rf_comrades_town: town.target,
    },
    calls,
    town,
  };
}

export const twoComradesObjects = () => decodeObjects(TWO_COMRADES_OBJECTS);
