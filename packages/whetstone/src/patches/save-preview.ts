/**
 * The hunters on the character select screen, for Hide helmet and the Wardrobe
 * (`blob/save-preview.c`): which save each one is drawn from.
 *
 * What the game does (EU addresses; the two routines are the same on every disc):
 *
 * - Load Game's select object (`last-played.ts`), in its state 2, asks a
 *   step (EU 0x088C0E58, its call EU 0x088BCBFC) every frame until it has built
 *   the three hunters. For each used slot it copies the character's looks and
 *   equipment from the file into player record n, the slot's number, loads
 *   the parts with the part loader (`helmet.ts`), and keeps the head's model ID:
 *   all through the getters a quest's hunters are built with, by record. The
 *   save itself is still empty, or the last one played.
 * - Every state after it that shows them draws them with one routine (EU
 *   0x088C1178), which has them moved with a call at its +0xE8.
 *
 * Hook 8 takes both calls, whose sites the blob tells them by.
 */
import { decodeObjects } from "../blob/link.js";
import { SAVE_PREVIEW_OBJECTS } from "../blob/save-preview-object.js";
import { findTitleGlobals } from "./boot.js";
import { NO_SITE } from "./game-hooks.js";
import type { LoaderCall } from "../mods.js";
import { codeSegment, findUnique, jumpTarget, maskWord, op, segmentWords } from "./mips.js";

/** The step's start. */
export const STEP = [
  0x27bdffe0, // addiu $sp, $sp, -0x20
  0xafbf001c, // sw $ra, 28($sp)
  0xafb30018, // sw $s3, 24($sp)
  0xafb20014, // sw $s2, 20($sp)
  0xafb10010, // sw $s1, 16($sp)
  0xafb0000c, // sw $s0, 12($sp)
  0x8c820998, // lw $v0, 0x998($a0): how far it is
  0x1440000b, // bnez $v0, past its start
  0x00808021, // move $s0, $a0
  0x3c0209a5, // lui $v0, hi(loader)
  0x8c44f0d0, // lw $a0, lo(loader)($v0)
  0x24050007, // li $a1, 7
];
/** The drawing routine's start. */
export const DRAW = [
  0x27bdffe0, // addiu $sp, $sp, -0x20
  0xafbf001c, // sw $ra, 28($sp)
  0xafb50018, // sw $s5, 24($sp)
  0xafb40014, // sw $s4, 20($sp)
  0xafb30010, // sw $s3, 16($sp)
  0xafb2000c, // sw $s2, 12($sp)
  0xafb10008, // sw $s1, 8($sp)
  0xafb00004, // sw $s0, 4($sp)
  0x0080a021, // move $s4, $a0
  0x7c058e20, // seh $s1, $a1: the chosen slot
  0x00009821, // move $s3, $zero
  0x00009021, // move $s2, $zero
  0x3c02089d, // lui $v0, hi(players)
  0x8c42c438, // lw $v0, lo(players)($v0)
  0x00521021, // addu $v0, $v0, $s2
  0x90420030, // lbu $v0, 0x30($v0): the record is used
];
/** Its call that moves the hunters, in bytes from its start. */
const MOVE_CALL = 0xe8;
const JAL = 3;

export function findSavePreview(
  eboot: Buffer,
): { externs: Record<string, number>; calls: LoaderCall[] } | string {
  const why = "this game's character select screen doesn't match";
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const title = findTitleGlobals(eboot);
  if (typeof title === "string") return title;
  const [step, draw] = findUnique(eboot, segment, [STEP.map(maskWord), DRAW.map(maskWord)]);
  if (step == null || draw == null) return why;
  const word = segmentWords(eboot, segment);
  // The step's only call: the code round it isn't the same on JP.
  const builds: number[] = [];
  for (let pc = segment.vaddr; pc + 4 <= segment.vaddr + segment.size; pc += 4)
    if (op(word(pc)) === JAL && jumpTarget(word(pc), pc) === step) builds.push(pc);
  if (builds.length !== 1) return why;
  const move = draw + MOVE_CALL;
  if (op(word(move)) !== JAL) return why;
  const hooked = (call: number, site: string) => ({
    call,
    target: jumpTarget(word(call), call),
    site,
  });
  return {
    externs: { rf_last_played_select: title.saveDialogs },
    calls: [hooked(builds[0]!, "rf_preview_build_site"), hooked(move, "rf_preview_draw_site")],
  };
}

/**
 * What a feature drawn on the screen's hunters brings for them. Where the
 * screen's code isn't found it still goes in, for everywhere else: no calls, so the
 * blob never takes the screen for up, and `notes` say so.
 */
export function savePreviewPart(eboot: Buffer): {
  externs: Record<string, number>;
  calls: LoaderCall[];
  notes: string[];
} {
  const found = findSavePreview(eboot);
  if (typeof found !== "string") return { ...found, notes: [] };
  // Last played and 60 FPS name this one too: the same value as theirs, wherever they go in.
  const title = findTitleGlobals(eboot);
  return {
    externs: {
      rf_last_played_select: typeof title === "string" ? 0 : title.saveDialogs,
      rf_preview_build_site: NO_SITE,
      rf_preview_draw_site: NO_SITE,
    },
    calls: [],
    notes: [`The character select screen shows its hunters without it: ${found}.`],
  };
}

export const savePreviewObjects = () => decodeObjects(SAVE_PREVIEW_OBJECTS);
