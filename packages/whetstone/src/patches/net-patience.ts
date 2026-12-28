/**
 * Hunters online stay together through a minute of silence instead of 20
 * seconds, on every disc with online play. docs/online-play.md.
 *
 * What the game does (EU addresses): each game keeps a session with its party
 * and a time it last heard each of the others. The check at 0x088A920C drops
 * one it hasn't heard for the session's `+0x130` seconds, for good: they never
 * find each other again before the quest ends. The session's settings are
 * filled in at 0x088AB068, on the stack: 20.0 for that (`lui v0, 0x41A0` at
 * 0x088AB0E4), then 60.0 and 15.0 for others. Nothing else reads `+0x130`.
 *
 * Every console counts for itself, so with an older disc in the party a
 * silent hunter is still lost to that one after 20 seconds.
 *
 * The ad hoc server must wait longer than this for a hunter on a quest
 * (`CTL_QUEST_IDLE_MS`, `apps/adhoc-server/src/hub.ts`).
 */
import type { Edits } from "../edits.js";
import { notApplied, type Report } from "../report.js";
import { codeSegment, findUnique } from "./mips.js";

const TITLE = "Quiet connections";

/** The seconds of silence a party sits through, as the game's own code has it and as patched. */
export const PATIENCE = [0x3c0241a0, 0x3c024270] as const; // lui v0, 20.0f; 60.0f

/** The stores that follow, the same on every disc. */
export const PATIENCE_CODE = [
  PATIENCE[0],
  0x240303e8, // li v1, 1000
  0xafa2006c, // sw v0, 0x6C(sp): the silence
  0x3c024270, // lui v0, 60.0f
  0xafa20074,
  0x3c024170, // lui v0, 15.0f
  0xafa20070,
] as const;

/** Raises the wait; the address of its instruction, or why not. */
export function patchNetPatience(eboot: Buffer, edits: Edits): number | string {
  const code = codeSegment(eboot);
  const at = code && findUnique(eboot, code, [PATIENCE_CODE], (word) => word >>> 0)[0];
  if (!code || at == null)
    return "the EBOOT's code for how long a silent hunter is kept doesn't match";
  edits.eboot().writeUInt32LE(PATIENCE[1], at - code.vaddr + code.offset);
  return at;
}

export function netPatienceReport(result: number | string): Report {
  if (typeof result === "string") return notApplied(TITLE, result);
  return {
    title: TITLE,
    notes: [
      "A hunter whose connection goes quiet stays in the party for a minute instead of 20 seconds.",
    ],
    lines: [],
    summary: `${TITLE}: kept in the party for a minute`,
  };
}
