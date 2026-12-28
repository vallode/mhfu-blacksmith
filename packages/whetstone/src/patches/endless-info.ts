/**
 * The endless hunts on the quest's info screen (START → Quest Info in a
 * quest; EU 0x08849D7C): it shows the goal as "Monsters Slain: <monster>
 * done/total" and the money as "TtlReward" (the quest record's) and
 * "RwdRemain" (quest +0x14). An endless run keeps a goal that can't be met
 * (99 of monster 200, which has no name) and keeps +0x14 high to count
 * faints, so the screen would show a junk name, 0/99 and 900,000z. The blob
 * answers four of the screen's calls (hook 8) while a run is under way: the
 * goal's name ("Large Monsters"), its count (the monsters hunted, in the
 * screen's one-number style), and both money lines (what the run pays so
 * far).
 *
 * The goal line, the same on EU, US, JP and FUC but for addresses: `id =
 * goal_id(quest, k)`, the "Monsters Slain:" label, `name = text(table,
 * names[id])`, `print(printer, 0xfc, y, label, name)`, then `count(hud,
 * done, total)` (EU 0x0884A66C: "%2d/%d", or "%5d" with HUD +0x5E6 bit 0).
 * The money lines are the function's last two calls before its `jr $ra`,
 * both `number(hud, x, y, zenny)`: TtlReward with `lw $a3, 8($v0)` (the
 * record's reward) and RwdRemain with `lw $a3, 0x14($v0)` (the quest's).
 */
import type { LoaderCall } from "../mods.js";
import { jumpTarget, maskImmediates, type Segment, segmentWords, JR_RA } from "./mips.js";

/** EU 0x0884A1B8: from `goal_id` to the `count` call and its delay slot. */
export const GOAL_SIGNATURE = [
  0x3c0208a6, 0x8c442c7c, 0x0e21cb71, 0x02402821, 0x3055ffff, 0x3c0209a4, 0x8c444c5c, 0x3c02089b,
  0x0e698c66, 0x94455592, 0x32a3ffff, 0x0040a821, 0x3c02089b, 0x00031840, 0x2442c710, 0x00431021,
  0x94450000, 0x3c02089d, 0x0e214547, 0x8c44c438, 0x00404021, 0x3c0208a6, 0x8c4431a8, 0x02a03821,
  0x240500fc, 0x0e22451d, 0x02603021, 0x3c0208a6, 0x8c4431a8, 0x24050188, 0x0e22437f, 0x02603021,
  0x320500ff, 0x322600ff, 0x0e21299b, 0x02802021,
].map(maskImmediates);
const NAME_CALL = 18;
const COUNT_CALL = 34;
/** How far past the goal line the function's end is (EU 0x484). */
const END_SCAN = 0x800;
/** `lw $a3, 8($v0)`: the record's reward; `lw $a3, 0x14($v0)`: the quest's. */
const LOAD_TOTAL = 0x8c470008;
const LOAD_LEFT = 0x8c470014;
/** How many words after its load each money call may come. */
const LOAD_TO_CALL = 4;

const isJal = (w: number) => w >>> 26 === 0x03;

/** Where the goal line's code starts (`GOAL_SIGNATURE`); null where it isn't there once. */
export function findGoalLine(eboot: Buffer, segment: Segment): number | null {
  const at = segmentWords(eboot, segment);
  const end = segment.vaddr + segment.size;
  const hits: number[] = [];
  for (let pc = segment.vaddr; pc + GOAL_SIGNATURE.length * 4 <= end; pc += 4) {
    if (GOAL_SIGNATURE.every((w, k) => maskImmediates(at(pc + k * 4)) === w)) hits.push(pc);
  }
  return hits.length === 1 ? hits[0]! : null;
}

export function findQuestInfo(eboot: Buffer, segment: Segment): LoaderCall[] | string {
  const at = segmentWords(eboot, segment);
  const end = segment.vaddr + segment.size;
  const goal = findGoalLine(eboot, segment);
  if (goal === null) return "this EBOOT's quest info goal line doesn't match";
  const call = (pc: number, site: string): LoaderCall => ({
    call: pc,
    target: jumpTarget(at(pc), pc),
    site,
  });

  // The money: the last loads of the two before the function's end, each with its call after.
  let ret: number | null = null;
  const after = goal + GOAL_SIGNATURE.length * 4;
  for (let pc = after; pc < Math.min(after + END_SCAN, end - 4) && ret === null; pc += 4) {
    if (at(pc) === JR_RA) ret = pc;
  }
  if (ret === null) return "this EBOOT's quest info screen doesn't end where Whetstone expects";
  const money = (load: number): number | null => {
    let found: number | null = null;
    for (let pc = after; pc < ret; pc += 4) {
      if (at(pc) !== load) continue;
      found = null;
      for (let k = 0; k <= LOAD_TO_CALL && pc + k * 4 < ret; k++) {
        if (isJal(at(pc + k * 4))) {
          found = pc + k * 4;
          break;
        }
      }
    }
    return found;
  };
  const total = money(LOAD_TOTAL);
  const left = money(LOAD_LEFT);
  if (
    total === null ||
    left === null ||
    left <= total ||
    jumpTarget(at(total), total) !== jumpTarget(at(left), left)
  ) {
    return "this EBOOT's quest info money lines don't match";
  }
  return [
    call(goal + NAME_CALL * 4, "rf_endless_info_name_site"),
    call(goal + COUNT_CALL * 4, "rf_endless_info_count_site"),
    call(total, "rf_endless_info_total_site"),
    call(left, "rf_endless_info_left_site"),
  ];
}
