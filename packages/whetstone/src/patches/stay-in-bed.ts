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

/** Where the overlays' code begins; the EBOOT's is below. */
const OVERLAYS = 0x09000000;

/**
 * What a quest's end does for the village, in `game_task`: three calls that
 * take a global each (the third restocks the farm), then the village's roll
 * (`roll(save)`) with the save's global. Four `lui $v0; jal; lw $a0` in a row.
 */
export interface VillageRoll {
  roll: number;
  save: number;
  /** The third call: the farm's restock, and the global holding its object. */
  farm: number;
  farmObject: number;
}

export function findVillageRoll(gameTask: LoadedOverlay): VillageRoll | string {
  const { reader, loadBase: base } = gameTask.ovl;
  const code = reader.buf;
  const at = (vaddr: number) =>
    vaddr >= base && vaddr + 4 <= base + code.length ? code.readUInt32LE(vaddr - base) : 0;
  const step = (pc: number) =>
    at(pc) >>> 16 === 0x3c02 && op(at(pc + 4)) === 3 && at(pc + 8) >>> 16 === 0x8c44;
  const found: VillageRoll[] = [];
  for (let pc = base; pc + 0x30 <= base + code.length; pc += 4) {
    // Not the fifth: the roll's four come after a check, not another call.
    if (!step(pc) || !step(pc + 12) || !step(pc + 24) || !step(pc + 36) || step(pc + 48)) continue;
    if (step(pc - 12)) continue;
    const last = pc + 36;
    // The first three are the overlay's (`game_sub`), the roll the EBOOT's.
    const target = (call: number) => jumpTarget(at(call + 4), call + 4);
    if (target(last) >= OVERLAYS || [pc, pc + 12, pc + 24].some((c) => target(c) < OVERLAYS)) {
      continue;
    }
    const global = (call: number) => ((at(call) << 16) + ((at(call + 8) << 16) >> 16)) >>> 0;
    found.push({
      roll: target(last),
      save: global(last),
      farm: target(pc + 24),
      farmObject: global(pc + 24),
    });
  }
  return found.length === 1 ? found[0]! : "this game's village roll doesn't match";
}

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

export const stayInBedReport = (stay = true, cycle = false, missed?: string): Report => ({
  title: stay ? "Stay in bed" : "Resting moves the village on",
  notes: [
    ...(stay
      ? [
          "After resting in your House's bed, your hunter stays lying with the house's music playing. Press △, ○, × or □ to get up.",
        ]
      : []),
    ...(cycle
      ? [
          "Resting in your House's bed moves the village on as clearing a quest does: the Peddling Granny's stock and who is about in town change, and the farm's spots are restocked.",
        ]
      : []),
    ...(missed ? [`Resting moves the village on is not applied: ${missed}.`] : []),
  ],
  lines: [],
  summary: [
    stay && "Stay in bed: lie on after resting, until a button",
    cycle && "Resting moves the village on",
  ]
    .filter(Boolean)
    .join("; "),
});

export const stayInBed: LoaderFeature = {
  title: "The House's bed",
  on: (settings) => settings["house.stayInBed"] || settings["house.bedCycle"],
  prepare: ({ game, settings }) => {
    const found = prepareStayInBed(game.lobbyTask);
    if (typeof found === "string") return found;
    const stay = settings["house.stayInBed"];
    let cycle = settings["house.bedCycle"];
    let roll = { roll: 1, save: 1, farm: 1, farmObject: 1 };
    let missed: string | undefined;
    if (cycle) {
      const village = findVillageRoll(game.gameTask);
      if (typeof village === "string") {
        // Stay in bed doesn't need it: it goes in alone, and the cycle says why not.
        if (!stay) return village;
        cycle = false;
        missed = village;
      } else {
        roll = village;
      }
    }
    // The modes' places are 1 for off and 2 for on: an extern is never 0.
    const externs = {
      ...found.externs,
      rf_bed_roll: roll.roll,
      rf_bed_save: roll.save,
      rf_bed_farm: roll.farm,
      rf_bed_farm_object: roll.farmObject,
      rf_bed_stay: stay ? 2 : 1,
      rf_bed_cycle: cycle ? 2 : 1,
    };
    return {
      externs,
      calls: found.calls,
      objects: stayInBedObjects(),
      report: stayInBedReport(stay, cycle, missed),
    };
  },
};
