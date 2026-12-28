/**
 * The new gestures' motions as the blob takes them (`rf_new_gesture_motions`):
 * each finished draft (`drafts.ts`) with the breathing of the hunter's idle
 * under it. The idle and the skeleton are the game's, so they're read from the
 * player's own disc as it's patched. Every disc has the same ones.
 *
 * The table, little-endian: u32 how many, then for each the offsets of its
 * lower and upper body's motion from the table's start; then the motions, in
 * the game's own format (`mhfu-extract/src/models/motion.ts`), each a
 * multiple of 4 bytes.
 */
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { isAhi, readAhi } from "mhfu-extract/src/models/ahi.js";
import { writeMotion } from "mhfu-extract/src/models/motion-write.js";
import { readMotion, readMotionBank } from "mhfu-extract/src/models/motion.js";
import { readPac } from "mhfu-extract/src/models/pac.js";
import { borrowBody, idleUnder, type Pair } from "./breathe.js";
import { DRAFTS } from "./drafts.js";

/** The gestures by their place on the page's second page, which `NAMES` in `blob/new-gestures.c` follows. */
export const NEW_GESTURES = ["shrug"] as const satisfies readonly (keyof typeof DRAFTS)[];

const SKELETON = "player/m/reg/m_reg000.pac";
const HUNTER_MOTIONS = "motion/plcom_tbl.bin";
/** The hunter's standing idle, among them. */
const IDLE = 1;

/** The hunter's bones and idle, from the disc's files. */
export function readHunter(read: (path: string) => Buffer) {
  const skeleton = readPac(read(SKELETON)).find((entry) => isAhi(entry.data));
  const bank = readMotionBank(read(HUNTER_MOTIONS));
  const [legs, upper] = [bank[0]?.[IDLE], bank[1]?.[IDLE]];
  if (!skeleton || !legs || !upper) return "the hunter's skeleton or idle isn't where it should be";
  return { bones: readAhi(skeleton.data), idle: [legs, upper] as Pair };
}

/** The table, or why the disc's files won't do. */
export function buildGestureMotions(read: (path: string) => Buffer): Buffer | string {
  const hunter = readHunter(read);
  if (typeof hunter === "string") return hunter;
  const { bones, idle } = hunter;
  const motions = NEW_GESTURES.flatMap((name) => {
    const [legs, upper] = DRAFTS[name].map((text) =>
      readMotion(new BinaryReader(Buffer.from(text, "base64")), 0),
    );
    const draft: Pair = [legs!, upper!];
    const under = idleUnder({ name: "idle", motion: idle }, draft[0].frames);
    return borrowBody(draft, under, bones).map(writeMotion);
  });
  const head = Buffer.alloc(4 + motions.length * 4);
  head.writeUInt32LE(NEW_GESTURES.length, 0);
  let at = head.length;
  motions.forEach((motion, k) => {
    head.writeUInt32LE(at, 4 + k * 4);
    at += motion.length;
  });
  return Buffer.concat([head, ...motions]);
}
