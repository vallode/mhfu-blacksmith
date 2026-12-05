/**
 * Damage mitigation, on every disc: the START menu's Status shows, in
 * the empty row under Defense, how much of a hit's damage that defense takes
 * off. The blob code is `blob/mitigation.c`, on hook 8: the page's call that
 * prints the weapon's class goes through the hook's stub. This finds the
 * addresses per disc.
 *
 * What the game does (EBOOT, EU addresses):
 *
 * - Status is `status(hud, hunter, page)` (0x0881AAA4), in town and in quests.
 *   Its first page prints the labels from a table of message IDs whose row
 *   under Defense is 0xFFFF, none; then the values, 16 pixels a row, with
 *   `print(printer, x, y, format, ...)` (0x08891474). The second row's is
 *   `weapon(hud, x, y, hunter + 0x4E8)` (0x0881B384), its only call with the
 *   hunter and the page's position. Defense is the hunter's `u16 +0x422`.
 * - The stat refresh that writes `+0x422` (0x088D9620 on) also writes the
 *   float `+0x384`: half of it, at least 1. A quest's hit on a hunter
 *   (`game_sub` 0x09C431C8) takes `damage * d / (d + 80)` off with that `d`,
 *   then the elemental resistance's percentage. So defense takes off
 *   defense / (defense + 160). In RAM: 597 and 298.5.
 */
import { decodeObjects } from "../blob/link.js";
import { MITIGATION_OBJECTS } from "../blob/mitigation-object.js";
import type { LoaderFeature } from "../mods.js";
import type { HookCall } from "./game-hooks.js";
import { codeSegment, findUnique, jumpTarget, luiLwAddress, maskImmediates } from "./mips.js";

/**
 * Status's white, then its Weapon row (EU 0x0881AD70), masked: `lui; lw` the
 * printer, `jal colour`, the page's x, y and row height from the stack, and
 * `weapon(hud, x + 0x46, y + row, hunter + 0x4E8)`.
 */
export const WEAPON_ROW_SIGNATURE = [
  0x3c020000, 0x8c440000, 0x0c000000, 0x00002821, 0x97a40000, 0x97a30000, 0x97a20000, 0x24840000,
  0x7c048e20, 0x00621021, 0x7c023620, 0x02a02021, 0x02202821, 0x0c000000, 0x26870000,
];
/** Words of it, from its start: what the blob's offsets count on. */
const ROW = {
  printerLui: 0x00,
  printerLw: 0x04,
  x: 0x1c, // addiu $a0, $a0, 0x46
  weapon: 0x34, // jal weapon
  hunter: 0x38, // addiu $a3, $s4, 0x4E8
} as const;
const ROW_WORDS: readonly [number, number][] = [
  [ROW.x, 0x24840046],
  [ROW.hunter, 0x268704e8],
];

/**
 * Its Defense value (EU 0x0881B12C): `lhu $t0, 0x422($s4)`, x, y, then `jal
 * print` with the format's address in the delay slot.
 */
export const DEFENSE_ROW_SIGNATURE = [
  0x96880000, 0x7c102e20, 0x7c023620, 0x0c000000, 0x24e70000, 0x97a20000, 0xc6800000,
];
const DEFENSE_PRINT = 0x0c;
const DEFENSE_WORD = 0x96880422;
/** Both are in Status, the Defense row this far on at most. */
const PAGE_BYTES = 0x600;

export interface Mitigation {
  externs: Record<string, number>;
  /** The call it adds to hook 8. */
  calls: HookCall[];
}

/** The line's externs and call, from the vanilla EBOOT, or why not. */
export function prepareMitigation(vanillaEboot: Buffer): Mitigation | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [row, defense] = findUnique(
    vanillaEboot,
    segment,
    [WEAPON_ROW_SIGNATURE, DEFENSE_ROW_SIGNATURE],
    maskImmediates,
  );
  const at = (vaddr: number) => vanillaEboot.readUInt32LE(segment.offset + (vaddr - segment.vaddr));
  if (
    row == null ||
    defense == null ||
    defense < row ||
    defense - row > PAGE_BYTES ||
    ROW_WORDS.some(([offset, w]) => at(row + offset) !== w) ||
    at(defense) !== DEFENSE_WORD
  ) {
    return "this EBOOT's status page doesn't match";
  }
  const call = row + ROW.weapon;
  const weapon = jumpTarget(at(call), call);
  const print = defense + DEFENSE_PRINT;
  return {
    externs: {
      rf_status_printer: luiLwAddress(at(row + ROW.printerLui), at(row + ROW.printerLw)),
      rf_status_print: jumpTarget(at(print), print),
      rf_status_weapon: weapon,
    },
    calls: [{ call, target: weapon }],
  };
}

export const mitigationObjects = () => decodeObjects(MITIGATION_OBJECTS);

export const mitigation: LoaderFeature = {
  title: "Damage mitigation",
  prepare: ({ game }) => {
    const found = prepareMitigation(game.eboot!);
    if (typeof found === "string") return found;
    return {
      ...found,
      objects: mitigationObjects(),
      report: {
        title: "Damage mitigation",
        notes: [
          "Status in the START menu shows DMG Mit under Defense: how much of a hit's damage your defense takes off, defense / (defense + 160). Elemental resistance comes on top.",
        ],
        lines: [],
        summary: "Damage mitigation: on the status page",
      },
    };
  },
};
