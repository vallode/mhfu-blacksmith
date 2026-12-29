/** The character select screen's save file, for the features that dress its hunters (`blob/save-preview.c`). */
import type { Cpu } from "./mips-cpu.js";
import { RF, SAVE_DATA, saveField } from "./save-data.js";

const SELECT = 0x09a06a90;
const FILE = 0x08c00000;
const SLOT_BYTES = 0x6b100;
/** `rf_save_data`'s and `rf_save_more`'s magics, after a word of 0. */
const MAGIC = 4;

export const PREVIEW = {
  /** The select object's global (EU). */
  select: 0x09a44c60,
  /** The step that builds the hunters, and the call that moves them: their calls and targets (EU). */
  build: { call: 0x088bcbfc, target: 0x088c0e58 },
  draw: { call: 0x088c1260, target: 0x088db068 },
} as const;

/** Slot `n`'s save, as if it started where the loaded one does: a field is at `slot(n) + its offset`. */
export const slot = (n: number) => FILE + 0x1000 + n * SLOT_BYTES - 0x4a0;
export const slotData = (n: number, field: string) => slot(n) + SAVE_DATA + saveField(field);
export const slotMore = (n: number, offset: number) =>
  slot(n) + SAVE_DATA - 2 * RF.RF_SAVE_DATA_BYTES! + offset;

/** A save file open on the screen, with Whetstone's data in the slots of `used`. */
export function openFile(cpu: Cpu, used: readonly number[]): void {
  cpu.setU32(PREVIEW.select, SELECT);
  cpu.setU32(SELECT + 0x94c, FILE);
  for (const n of used) {
    cpu.write(slot(n) + SAVE_DATA + MAGIC, Buffer.from("RFS1"));
    cpu.write(slotMore(n, MAGIC), Buffer.from("RFS2"));
  }
}
