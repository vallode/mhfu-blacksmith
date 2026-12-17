/**
 * Contract fees in saves: with Save anywhere or Enter house on a quest, a
 * save can be made while a quest is taken. The save doesn't keep the quest,
 * so the file gets the fee back in its zenny. The blob code is
 * `blob/contract-fee.c`, on two calls of hook 8; this finds them per disc.
 *
 * What the game does (EBOOT, EU addresses):
 *
 * - Taking a quest (`lobby_task` EU 0x09A88AD0) keeps its fee at the save's
 *   `+0x47C` and takes it from the zenny (`+0x696F0`). Canceling or abandoning
 *   gives it back and zeroes it (`refund(save)`, EU 0x088553DC). Setting off
 *   doesn't, so the fee alone doesn't say a quest is taken: the town object's
 *   `+0x12D91` does (`isQuestAccepted`, EU 0x09A7BFA8).
 * - A save file holds the save's `+0x4A0` to `+0x6ADD8`, so the zenny but not
 *   the fee. Two of the save dialogs copy it into the file about to be
 *   written: `memcpy(slot, save + 0x4A0, 0x6A938)` (EU 0x088BB390 and
 *   0x088BC46C).
 */
import { decodeObjects } from "../blob/link.js";
import { CONTRACT_FEE_OBJECTS } from "../blob/contract-fee-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { HookCall } from "./game-hooks.js";
import { codeSegment, findAllInSegment, jumpTarget, maskCall, segmentWords } from "./mips.js";
import { findExit } from "./save-anywhere.js";
import { prepareStayInBed } from "./stay-in-bed.js";

/** A `jal` to anywhere, as `maskCall` leaves it. */
const JAL = 0x0c000000;
/** `addiu $a0, $v0, 0x1000; lui $v0, 6; jal memcpy; ori $a2, $v0, 0xa938`. */
const COPY_WORDS = [0x24441000, 0x3c020006, JAL, 0x3446a938] as const;
/**
 * `lw $a1, 0x47c($a0); beqz $a1, +4; move $s0, $a0; jal addZenny; nop;
 * sw $zero, 0x47c($s0)`: the refund, which says the fee is still kept there.
 */
const REFUND_WORDS = [0x8c85047c, 0x10a00004, 0x00808021, JAL, 0, 0xae00047c] as const;

/**
 * `isQuestAccepted`'s offline end: `addu $v0, $a0, $v0; lbu $v0, 0x2d91($v0);
 * sltu $v0, $zero, $v0; jr $ra`, with 1 in `$v0`'s upper half from the branch
 * to it: where the flag is.
 */
const TAKEN_WORDS = [0x00821021, 0x90422d91, 0x0002102b, 0x03e00008];

export const contractFeeObjects = () => decodeObjects(CONTRACT_FEE_OBJECTS);

/** The two calls that copy the save into the file about to be written, and the `memcpy` they call. */
export function findSaveCopies(vanillaEboot: Buffer): { copy: number; calls: HookCall[] } | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const word = segmentWords(vanillaEboot, segment);
  const calls = findAllInSegment(vanillaEboot, segment, COPY_WORDS, maskCall).map((start) => {
    const call = start + 8;
    return { call, target: jumpTarget(word(call), call) };
  });
  if (calls.length !== 2 || calls[0]!.target !== calls[1]!.target) {
    return "this game's save copies don't match";
  }
  return { copy: calls[0]!.target, calls };
}

/** The save's copies, on a game that keeps the fee where the blob gives it back from. */
export function findContractFee(
  vanillaEboot: Buffer,
): { copy: number; calls: HookCall[] } | string {
  const segment = codeSegment(vanillaEboot);
  if (segment && findAllInSegment(vanillaEboot, segment, REFUND_WORDS, maskCall).length !== 1) {
    return "this game's fee refund doesn't match";
  }
  return findSaveCopies(vanillaEboot);
}

/** The global holding the town object, which has the quest-taken flag. */
export function findQuestTown(lobbyTask: LoadedOverlay): number | string {
  const code = lobbyTask.ovl.reader.buf;
  let flags = 0;
  for (let at = 0; at + TAKEN_WORDS.length * 4 <= code.length; at += 4) {
    if (TAKEN_WORDS.every((word, n) => code.readUInt32LE(at + n * 4) === word)) flags++;
  }
  if (flags !== 1) return "this game's quest-taken flag doesn't match";
  const bed = prepareStayInBed(lobbyTask);
  if (typeof bed === "string") return bed;
  const exit = findExit(lobbyTask, bed.externs.rf_bed_poll!);
  return typeof exit === "string" ? exit : exit.town;
}

export const contractFee: LoaderFeature = {
  title: "Contract fees in saves",
  on: (settings) => settings["village.saveAnywhere"] || settings["house.onQuest"],
  prepare: ({ game }) => {
    const found = findContractFee(game.eboot);
    if (typeof found === "string") return found;
    const town = findQuestTown(game.lobbyTask);
    if (typeof town === "string") return town;
    return {
      externs: { rf_fee_copy: found.copy, rf_fee_town: town },
      calls: found.calls,
      objects: contractFeeObjects(),
      report: {
        title: "Contract fees in saves",
        notes: [
          "Saving with a quest taken keeps its contract fee: the save doesn't keep the quest, so the fee is back in the zenny when you load it.",
        ],
        lines: [],
        summary: "Saving with a quest taken keeps its contract fee",
      },
    };
  },
};
