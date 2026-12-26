/**
 * Wide Area shares more items (`hunter.wideArea`, with `online.play`, `blob/wide-area.c`).
 * docs/multiplayer.md has the rules and what the game shares by itself.
 *
 * What the game does (`game_task`, EU; the same code on the other discs):
 *
 * - The item effect, `use(hunter)` (0x09AAB210), switches on the item in use
 *   (hunter +0x694). It has two callers: the pose after a drink or a bite,
 *   for the hunter's own player only (0x09AA4A6C, the Apothecary's), and the
 *   receiver of another hunter's action (0x09A71D7C), which is hook 8's call
 *   here.
 * - Called with another hunter, the cases of the five items Wide Area shares
 *   ask that hunter's `has_skill` for 0x5D (+1) and 0x5E (+2) and give the
 *   local hunter, kept in `$s0`, the share. The blob's routines are read
 *   from those cases' calls, at their places in the effect.
 */
import { decodeObjects } from "../blob/link.js";
import { WIDE_AREA_OBJECTS } from "../blob/wide-area-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { LoaderCall } from "./game-hooks.js";
import { findUnique, jumpTarget, maskWord, word } from "./mips.js";
import { FLEX_SIGNATURE } from "./perks-apothecary.js";

const NO_MATCH = "this game's item effects don't match";
/** The flex's call of the item effect, by its word. */
const FLEX_CALL = 25;
const JAL = 0x03;
const MOVE_A0_S0 = 0x02002021; // the local hunter
const MOVE_A0_S1 = 0x02202021; // the hunter the packet is from

/** Each routine's call in the item effect: where, and the word in its delay slot. */
export const ROUTINES = {
  rf_wide_duration: [0x57c, 0x24051518], // the Power Seed's share: 5400 frames
  rf_wide_skill: [0x58c, 0x2405005e], // Wide Area +2
  rf_wide_notice: [0x72c, 0x00003821], // the Hot Drink's notice: move $a3, $zero
  rf_wide_heal: [0xb50, 0x2405000f], // the Potion's share at +1: 15
  rf_wide_cure: [0x1370, MOVE_A0_S0], // the Antidote's share
  rf_wide_effect: [0x1390, 0x00004021], // its sparkle: move $t0, $zero
  rf_wide_kitchen: [0x185c, 0x24050005], // the Antidote Herb's sure cure
} as const;
/** `lui $v0` and `lw $a0, lo($v0)`: the unit manager's global, as the local hunter is looked up. */
export const UNITS = [0x1c, 0x28] as const;
/** The same two for the HUD's, before the Hot Drink's notice. */
export const HUD = [0x71c, 0x720] as const;

export interface WideArea {
  call: LoaderCall;
  externs: Record<keyof typeof ROUTINES | "rf_wide_units" | "rf_wide_hud", number>;
}

/** The receiver's call of the item effect and the routines its shares use, or why not. */
export function findWideArea(gameTask: LoadedOverlay): WideArea | string {
  const { reader, loadBase } = gameTask.ovl;
  const buf = reader.buf;
  const at = (vaddr: number) => {
    const offset = vaddr - loadBase;
    return offset >= 0 && offset + 4 <= buf.length ? word(buf, offset) : 0;
  };
  const target = (vaddr: number) =>
    at(vaddr) >>> 26 === JAL ? jumpTarget(at(vaddr), vaddr) : null;

  const segment = { offset: 0, vaddr: loadBase, size: buf.length };
  const [flex] = findUnique(buf, segment, [FLEX_SIGNATURE], maskWord);
  if (flex == null) return NO_MATCH;
  const own = flex + FLEX_CALL * 4;
  const effect = target(own);
  if (effect === null) return NO_MATCH;

  const jal = at(own);
  const others: number[] = [];
  for (let offset = 0; offset + 4 <= buf.length; offset += 4) {
    if (word(buf, offset) === jal && loadBase + offset !== own) others.push(loadBase + offset);
  }
  const [call] = others;
  if (call === undefined || others.length !== 1 || at(call - 4) !== MOVE_A0_S1) return NO_MATCH;

  const externs = {} as WideArea["externs"];
  for (const [name, [offset, delay]] of Object.entries(ROUTINES)) {
    const routine = target(effect + offset);
    if (routine === null || at(effect + offset + 4) !== delay) return NO_MATCH;
    externs[name as keyof typeof ROUTINES] = routine;
  }
  for (const [name, offsets] of [
    ["rf_wide_units", UNITS],
    ["rf_wide_hud", HUD],
  ] as const) {
    const [hi, lo] = offsets.map((offset) => at(effect + offset)) as [number, number];
    if (hi >>> 16 !== 0x3c02 || lo >>> 16 !== 0x8c44) return NO_MATCH;
    externs[name] = (((hi & 0xffff) << 16) + ((lo << 16) >> 16)) >>> 0;
  }
  return {
    call: { call, target: effect, overlay: gameTask, site: "rf_wide_site" },
    externs,
  };
}

export const wideAreaObjects = () => decodeObjects(WIDE_AREA_OBJECTS);

export const wideArea: LoaderFeature = {
  title: "Wide Area shares more items",
  on: (settings) => settings["hunter.wideArea"] && settings["online.play"],
  prepare: ({ game }) => {
    const found = findWideArea(game.gameTask);
    if (typeof found === "string") return found;
    return {
      objects: wideAreaObjects(),
      externs: found.externs,
      calls: [found.call],
      report: {
        title: "Wide Area shares more items",
        notes: [
          "Wide Area also shares Mega Potion, First-Aid Med, Herbal Medicine, Antidote Herb, Immunizer, Cool Drink and Hot Drink, half the health or time at +1 and all of it at +2, and at +2 Demondrug, Armorskin and their Mega ones.",
        ],
        lines: [],
        summary: "Wide Area shares more items: on",
      },
    };
  },
};
