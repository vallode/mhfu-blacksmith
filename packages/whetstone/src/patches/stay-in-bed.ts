/**
 * Stay in bed (`house.stayInBed`): after resting in the House's bed, the
 * hunter stays lying, with the house's music, until △, ○, × or □, then gets
 * up as usual. The blob code is `blob/stay-in-bed.c`, on a call of hook 8;
 * this finds it per disc.
 *
 * What the game does (`lobby_task.ovl`, EU addresses; US, JP and FUC have the
 * same code elsewhere):
 *
 * - The bed is the House's interaction point of type 5. Its case sets the
 *   hunter's action 0/9 and the town's state 15.
 * - 0/9 (EU 0x09AAB890) asks to save, then lays the hunter down (motion 426)
 *   and goes on to 0/10. Declining there asks Exit game, whose No stands the
 *   hunter up.
 * - 0/10 (EU 0x09AABAC0) plays the lying motion (427) and, every frame at its
 *   step (`+0x1D5`) 1 or more, calls `poll(hunter)` (EU 0x09AB13C0), the save
 *   and Exit game dialogs: 1 gets the hunter up (0/11, then town state 0),
 *   2 leaves the game.
 */
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { decodeObjects } from "../blob/link.js";
import { STAY_IN_BED_OBJECTS } from "../blob/stay-in-bed-object.js";
import type { HookCall } from "./game-hooks.js";
import { jumpTarget, op } from "./mips.js";

/** `li $a1, 427`: the lying motion, played just before. */
const LYING_MOTION = 0x240501ab;
/**
 * `move $a0, $s0; jal poll; sb $zero, 0x111c($s0); li $v1, 1;
 * bnel $v0, $v1, +5; li $v1, 2; jal getUp; move $a0, $s0`.
 */
const POLL_WORDS = [
  0x02002021,
  null,
  0xa200111c,
  0x24030001,
  0x54430005,
  0x24030002,
  null,
  0x02002021,
] as const;
/** How far ahead of the poll the motion is. */
const MOTION_WITHIN = 0x60;

export function prepareStayInBed(
  lobbyTask: LoadedOverlay,
): { externs: Record<string, number>; calls: HookCall[] } | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const at = (vaddr: number) =>
    vaddr >= base && vaddr + 4 <= base + code.length ? code.readUInt32LE(vaddr - base) : 0;
  const sites: number[] = [];
  for (let pc = base; pc + POLL_WORDS.length * 4 <= base + code.length; pc += 4) {
    if (
      !POLL_WORDS.every((w, k) => (w == null ? op(at(pc + k * 4)) === 3 : at(pc + k * 4) === w))
    ) {
      continue;
    }
    for (let k = pc - 4; k >= pc - MOTION_WITHIN; k -= 4) {
      if (at(k) === LYING_MOTION) {
        sites.push(pc + 4);
        break;
      }
    }
  }
  if (sites.length !== 1) return "this game's bed doesn't match";
  const call = sites[0]!;
  const poll = jumpTarget(at(call), call);
  return { externs: { rf_bed_poll: poll }, calls: [{ call, target: poll, overlay: lobbyTask }] };
}

export const stayInBedObjects = () => decodeObjects(STAY_IN_BED_OBJECTS);

export const stayInBedReport = (): Report => ({
  title: "Stay in bed",
  notes: [
    "After resting in your House's bed, your hunter stays lying with the house's music playing. Press △, ○, × or □ to get up.",
  ],
  lines: [],
  summary: "Stay in bed: lie on after resting, until a button",
});

export const stayInBed: LoaderFeature = {
  title: "Stay in bed",
  on: (settings) => settings["house.stayInBed"],
  prepare: ({ game }) => {
    const found = prepareStayInBed(game.lobbyTask);
    if (typeof found === "string") return found;
    return { ...found, objects: stayInBedObjects(), report: stayInBedReport() };
  },
};
