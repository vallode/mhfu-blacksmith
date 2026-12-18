/**
 * Time spent, on every disc with the START menu entry: a quest's Quest Info
 * shows how long the quest has run under its time left. The blob code is
 * `blob/quest-time.c`, on hook 8: the screen's call that prints the time left
 * goes through the hook's stub. This finds the addresses per disc.
 *
 * What the game does (EBOOT, EU addresses; JP's in brackets, FUC's are JP's):
 *
 * - Quest Info's first page (0x08849D7C [0x08849CB0], START → Quest Info in
 *   a quest) prints its "TimeRmain:" label with `label(printer, 0xFC, 0xE0,
 *   5, "%s", text)` (0x088915B0 [0x08891070]), 5 its yellow, then sets the
 *   printer's colour and calls `time(hud, 0x142 + dx, 0xE0, 0)` (0x08849E74
 *   [0x08849D50]), `dx` on EU the label's extra width in the game's language
 *   (15 in one of them, 0 in the rest).
 * - `time` (0x0881A8F8 [0x0881B3EC]) is also the quest card's time limit,
 *   called with 1. It reads `quest_time(*0x08A62C7C, which)` (0x0886A35C
 *   [0x0886A354]): with 0 the quest's ticks left (quest +0x10, at least 0),
 *   with 1 its limit (`+0x10` of what quest +0x68 points to: 90000 for 50
 *   minutes). It prints minutes and seconds as `%02d:%02d`, in the printer's
 *   colour; JP's makes the digits full width first.
 */
import { decodeObjects } from "../blob/link.js";
import { QUEST_TIME_OBJECTS } from "../blob/quest-time-object.js";
import type { LoaderFeature } from "../mods.js";
import type { HookCall } from "./game-hooks.js";
import {
  codeSegment,
  findUnique,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  segmentWords,
} from "./mips.js";

/**
 * The time's label (EU 0x08849E00), masked but for its x, y and colour:
 * `lui; lw` the printer, `lui` the format, then `label(printer, 0xFC, 0xE0,
 * 5, format, text)`.
 */
export const LABEL_SIGNATURE = [
  0x3c020000, 0x8c440000, 0x3c080000, 0x240500fc, 0x240600e0, 0x24070005, 0x0c000000, 0x25080000,
];
const LABEL = { printerLui: 0x00, printerLw: 0x04, formatLui: 0x08, call: 0x18, formatAddiu: 0x1c };
/** `addiu $a1`/`$a2`/`$a3, $zero, n`: the label's x, y and colour, compared whole. */
const maskLabel = (w: number) =>
  w >>> 16 >= 0x2405 && w >>> 16 <= 0x2407 ? w >>> 0 : maskImmediates(w);
/** How far after the label the time's call may be (EU 0x58, JP 0x38). */
const TO_CALL = 0x80;
/** `move $a3, $zero`: the call's delay slot, `which` 0. */
const WHICH_LEFT = 0x00003821;

/** In `time`, how far its `quest_time` call may be (EU 0x60). */
const TO_GET = 0x80;
/** `quest_time(*quest, which & 0xFF)`, masked: `lui; lw $a0` the quest, `jal`, `andi $a1, $a3, 0xFF`. */
export const GET_SIGNATURE = [0x3c020000, 0x8c440000, 0x0c000000, 0x30e50000];
const GET_WHICH = 0x30e500ff;

const isJal = (w: number) => w >>> 26 === 0x03;

export interface QuestTime {
  externs: Record<string, number>;
  /** The call it adds to hook 8. */
  calls: HookCall[];
}

/** The line's externs and call, from the vanilla EBOOT, or why not. */
export function prepareQuestTime(vanillaEboot: Buffer): QuestTime | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const why = "this EBOOT's Quest Info time doesn't match";
  const [label] = findUnique(vanillaEboot, segment, [LABEL_SIGNATURE], maskLabel);
  if (label == null) return why;
  const at = segmentWords(vanillaEboot, segment);
  const end = segment.vaddr + segment.size;

  let call: number | null = null;
  const from = label + LABEL.formatAddiu + 4;
  for (let pc = from; pc <= label + TO_CALL && pc + 8 <= end && call === null; pc += 4) {
    if (isJal(at(pc)) && at(pc + 4) === WHICH_LEFT) call = pc;
  }
  if (call === null) return why;
  const time = jumpTarget(at(call), call);
  if (time < segment.vaddr || time + TO_GET + GET_SIGNATURE.length * 4 > end) return why;

  let get: number | null = null;
  for (let pc = time; pc <= time + TO_GET && get === null; pc += 4) {
    if (
      GET_SIGNATURE.every((w, k) => maskImmediates(at(pc + k * 4)) === w) &&
      at(pc + 12) === GET_WHICH
    ) {
      get = pc;
    }
  }
  if (get === null) return why;
  const getCall = get + 8;
  return {
    externs: {
      rf_quest_time_printer: luiLwAddress(
        at(label + LABEL.printerLui),
        at(label + LABEL.printerLw),
      ),
      rf_quest_time_label: jumpTarget(at(label + LABEL.call), label + LABEL.call),
      rf_quest_time_format: luiLwAddress(
        at(label + LABEL.formatLui),
        at(label + LABEL.formatAddiu),
      ),
      rf_quest_time_quest: luiLwAddress(at(get), at(get + 4)),
      rf_quest_time_get: jumpTarget(at(getCall), getCall),
      rf_quest_time_draw: time,
    },
    calls: [{ call, target: time }],
  };
}

export const questTimeObjects = () => decodeObjects(QUEST_TIME_OBJECTS);

export const questTime: LoaderFeature = {
  title: "Time spent",
  prepare: ({ game }) => {
    const found = prepareQuestTime(game.eboot!);
    if (typeof found === "string") return found;
    return {
      ...found,
      objects: questTimeObjects(),
      report: {
        title: "Time spent",
        notes: ["Quest Info shows how long the quest has run, under the time left."],
        lines: [],
        summary: "Time spent: on Quest Info",
      },
    };
  },
};
