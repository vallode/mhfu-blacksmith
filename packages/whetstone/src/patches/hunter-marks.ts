/**
 * Hunter marks (`online.marks`, with `online.play`): the mark each
 * hunter's Discord account has earned, from the ad hoc server
 * (`apps/adhoc-server/src/marks.ts`), on their name tag in the Online
 * Gathering Hall in place of the weapon-class icon, as on the local hunter's own
 * in the village, and on the village ghosts' tags left of the name
 * (`blob/village-ghosts.c` hands those over).
 * See `blob/hunter-marks.c`.
 *
 * What the game does (EU addresses; US the same, JP and FUC 0x28 on in the
 * loop): the name tags' loop (EU 0x08835560, the hall's and the village's)
 * draws each hunter's weapon-class icon left of its name with `cap(hud, x,
 * y, sprite)` (EU 0x0882A9DC, JP 0x0882B078), the sprite a u16 of a table
 * (EU 0x0893AE68) by the unit's class byte (+0x1E8): `lbu $v1, 0x1E8($s1);
 * andi $a2, $v0, 0xFFFF; lui $v0, hi; addiu $v0, $v0, lo; sll $v1, $v1, 1;
 * addu $v0, $v0, $v1; lhu $a3, 0($v0); jal cap; move $a0, $s4`. Hook 8 takes
 * that call (EU 0x088357C8, JP 0x088357F0).
 *
 * In a quest, the name plates on the left (`plate(hud, unit, x, y)`, EU
 * 0x08841AB4, two-comrades.ts's) draw a hunter's weapon-class icon from the
 * same table, tinted in the player's colour, with the coloured sprite
 * routine (EU 0x0882B624): `sprite(hud, x, y, r, g, b, sprite, 0)`, the
 * colour's bytes read from `$s0`, which the plate set to its colour table
 * plus (player & 3) × 4. Hook 8 takes that call too (EU 0x08841C30). The
 * plate's own call is two-comrades.c's, and a call can't be taken twice, so
 * the blob finds the unit from `$s0`.
 */
import { decodeObjects } from "../blob/link.js";
import { HUNTER_MARKS_OBJECTS } from "../blob/hunter-marks-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import {
  codeSegment,
  findUnique,
  hiLo,
  jalTo,
  jumpTarget,
  luiLwAddress,
  masked,
  maskImmediates,
  maskWord,
} from "./mips.js";
import { LINK_SIGNATURE } from "./ratio.js";
import { PLATE_SIGNATURE } from "./two-comrades.js";
import { findTextDraw, findTextExterns } from "./hud-text.js";
import { findExtraHunter } from "./extra-hunter.js";
import { findNetManager } from "./hall-marks.js";
import { findGhostNet, netExterns, netShareObjects, wordsOf } from "./village-ghosts.js";

const TITLE = "Hunter marks";

/** The weapon icon's call in the name tag loop, from its class byte's load (EU 0x088357AC). */
export const ICON_SIGNATURE = [
  0x922301e8, 0x3046ffff, 0x3c020894, 0x2442ae68, 0x00031840, 0x00431021, 0x94470000, 0x0e20aa77,
  0x02802021,
] as const;
const CLASS_LOAD = 0x922301e8;
const ICON_CALL = 0x1c;
const MOVE_HUD = 0x02802021;

/** The tag loop's weapon icon call and `cap`, or why not. */
export function findIconCall(
  game: GameData,
): { call: number; cap: number; table: number } | string {
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [at] = findUnique(game.eboot, segment, [masked(ICON_SIGNATURE)], maskImmediates);
  if (at == null) return "the name tags' weapon icon call wasn't found";
  const word = wordsOf(game.eboot.subarray(segment.offset), segment.vaddr);
  const call = at + ICON_CALL;
  if (word(at) !== CLASS_LOAD || word(call + 4) !== MOVE_HUD) {
    return "the name tags' weapon icon call doesn't match";
  }
  return { call, cap: jumpTarget(word(call), call), table: hiLo(word(at + 8), word(at + 12)) };
}

/**
 * The fill's own drawing (hud-text.ts's, EU 0x0882D8DC), which goes into the
 * frame's lists as every flat draw does: `lui $v1, hi; sw; lw $a0, lo($v1)`
 * loads the global holding the lists object, and its last call links the
 * block, `link(lists, commands, words, layer)` (ratio.ts's, EU 0x088596C8).
 */
const FILL_LISTS_LUI = 0xb8;
const FILL_LISTS_LW = 0xc0;
const FILL_LINK_CALL = 0x1d0;
const LUI_V1 = 0x3c03;
const LW_A0_V1 = 0x8c64;

/** Where the blob links the marks' sprites: the lists' global and `link`, from the fill at `fill`; or why not. */
export function findMarkDraw(
  eboot: Buffer,
  fill: number,
): { lists: number; link: number } | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const word = wordsOf(eboot.subarray(segment.offset), segment.vaddr);
  const lui = word(fill + FILL_LISTS_LUI);
  const lw = word(fill + FILL_LISTS_LW);
  const call = fill + FILL_LINK_CALL;
  const [link] = findUnique(eboot, segment, [LINK_SIGNATURE.map(maskWord)]);
  if (
    lui >>> 16 !== LUI_V1 ||
    lw >>> 16 !== LW_A0_V1 ||
    link == null ||
    word(call) !== jalTo(link)
  ) {
    return "the HUD's drawing code doesn't match";
  }
  return { lists: luiLwAddress(lui, lw), link };
}

/** The plate's weapon icon (EU 0x08841BF4): its sprite from the class table, its colour from `$s0`, the coloured sprite's call. */
export const PLATE_ICON_SIGNATURE = [
  0x3c020894, 0x9444b598, 0x00031840, 0x3271ffff, 0x3c020894, 0x2442ae68, 0x00431021, 0x944a0000,
  0x02241821, 0x92070000, 0x92080001, 0x92090002, 0x3065ffff, 0x02a02021, 0x02403021, 0x0e20ad89,
  0x00005821,
] as const;
const PLATE_ICON_TABLE_LUI = 4;
const PLATE_ICON_TABLE_ADDIU = 5;
const PLATE_ICON_CALL = 15;
/** The plate's colour table: `lui $v0` and `addiu $v0` in words from the plate's start. */
const PLATE_COLOURS_LUI = 12;
const PLATE_COLOURS_ADDIU = 14;
/** How far into the plate its icon is (EU +0x140). */
const PLATE_ICON_SEARCH = 0x300;

/**
 * The quest name plate's weapon icon call, the coloured sprite routine it
 * calls, and the plate's colour table; or why not. Its sprite table must be
 * the hall tag's (`hallTable`).
 */
export function findPlateIcon(
  game: GameData,
  hallTable: number,
): { start: number; call: number; sprite: number; colours: number } | string {
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [plate] = findUnique(game.eboot, segment, [masked(PLATE_SIGNATURE)], maskImmediates);
  if (plate == null) return "the quest's name plates weren't found";
  const word = wordsOf(game.eboot.subarray(segment.offset), segment.vaddr);
  const icon = masked(PLATE_ICON_SIGNATURE);
  let found: number | null = null;
  for (let at = plate; at < plate + PLATE_ICON_SEARCH; at += 4) {
    if (icon.every((w, k) => maskImmediates(word(at + k * 4)) === w)) {
      if (found !== null) return "the quest name plates' weapon icon is ambiguous";
      found = at;
    }
  }
  if (found === null) return "the quest name plates' weapon icon wasn't found";
  const table = hiLo(
    word(found + PLATE_ICON_TABLE_LUI * 4),
    word(found + PLATE_ICON_TABLE_ADDIU * 4),
  );
  if (table !== hallTable) return "the quest name plates' weapon icons aren't the name tags'";
  const call = found + PLATE_ICON_CALL * 4;
  return {
    start: plate,
    call,
    sprite: jumpTarget(word(call), call),
    colours: hiLo(word(plate + PLATE_COLOURS_LUI * 4), word(plate + PLATE_COLOURS_ADDIU * 4)),
  };
}

/**
 * What `blob/who.h` needs to tell who a hunter on screen is, and the
 * quest name plate's weapon icon call it tells a plate's hunter at; or why
 * not. Shared by the features that show something per hunter online.
 */
export function findWho(game: GameData) {
  const icon = findIconCall(game);
  if (typeof icon === "string") return icon;
  const extra = findExtraHunter(game);
  if (typeof extra === "string") return extra;
  const members = findNetManager(game);
  if (typeof members === "string") return members;
  const plate = findPlateIcon(game, icon.table);
  if (typeof plate === "string") return plate;
  return {
    externs: {
      rf_who_players: extra.externs.rf_extra_players!,
      rf_who_units: extra.externs.rf_extra_units!,
      rf_who_members: members,
      rf_who_plate_colours: plate.colours,
    },
    icon,
    plate: { start: plate.start, call: plate.call, sprite: plate.sprite },
  };
}

const report = (applied: boolean, why?: string): Report => ({
  title: TITLE,
  notes: [
    applied
      ? "In the Online Gathering Hall, a hunter whose Discord account has a mark shows it on their name tag in place of the weapon icon, and on their name plate in a quest while Signal bars is off; online in Pokke Village, your own tag shows it in place of the weapon icon too, and the others' left of the name."
      : `Not on this disc: ${why ?? "the code loader isn't on it"}.`,
  ],
  lines: [],
  summary: applied ? "Hunter marks" : "Hunter marks: not applied",
});

export const hunterMarks: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["online.marks"] && settings["online.play"],
  prepare: ({ game, sites }) => {
    if (typeof sites === "string") return sites;
    const who = findWho(game);
    if (typeof who === "string") return who;
    const { icon, plate } = who;
    const text = findTextExterns(game.eboot, sites);
    if (typeof text === "string") return text;
    const draw = findTextDraw(game.eboot, sites.segment);
    if (typeof draw === "string") return draw;
    const sheet = findMarkDraw(game.eboot, text.rf_fill!);
    if (typeof sheet === "string") return sheet;
    const net = findGhostNet(game);
    if (typeof net === "string") return net;
    return {
      objects: [...decodeObjects(HUNTER_MARKS_OBJECTS), ...netShareObjects()],
      externs: {
        rf_marks_cap: icon.cap,
        rf_marks_lists: sheet.lists,
        rf_marks_link: sheet.link,
        rf_printer: text.rf_printer!,
        rf_text_draw: draw,
        ...netExterns(net),
        ...who.externs,
      },
      // Known by its site in the blob: other features may take cap's other calls.
      calls: [
        { call: icon.call, target: icon.cap, site: "rf_marks_site" },
        { call: plate.call, target: plate.sprite, site: "rf_marks_plate_site" },
      ],
      finish: (applied) => report(applied),
    };
  },
};
