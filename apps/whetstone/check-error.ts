/**
 * Errors that mean the chosen file isn't a usable PSP disc (not ISO 9660, no
 * PARAM.SFO, or malformed directory records), rather than something
 * unexpected like the browser running out of memory. `check()` uses this so
 * it doesn't blame the user's file for its own failure.
 */
import { PastEndError } from "./block-cache.js";

/** What the player is told when the browser can't read their file. */
export const UNREADABLE =
  "Your game couldn't be read, or part of it is missing. Copy it to this device again, then choose it.";

/** Whether `error` came from reading a file that isn't an ISO or PSP game disc. */
export function isDiscFormatError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error instanceof PastEndError) return true;
  if (error instanceof TypeError) return false;
  if (error instanceof RangeError) {
    // Node's Buffer throws these when a malformed directory record or PARAM.SFO
    // points past the bytes it read; an allocation failure is something else.
    return /out of range|outside buffer bounds|beyond buffer length|index out of range/i.test(
      error.message,
    );
  }
  return /^(Not an ISO 9660 image|Missing root directory record|Path not found in ISO|Not a PARAM\.SFO)| is not a directory$| is a directory, not a file$| is a file, not a directory$| is too large: /.test(
    error.message,
  );
}
