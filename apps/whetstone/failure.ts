/** What the worker answers when a request fails. */
import { FileReadError } from "./disc-source.js";
import { NoRoomError } from "./piece-store.js";
import type { Response } from "./protocol.js";

export function failure(error: unknown): Response {
  return {
    type: "error",
    message: error instanceof Error ? error.message : String(error),
    ...(error instanceof FileReadError && { detail: error.detail }),
    ...(error instanceof NoRoomError && { why: String(error.cause) }),
  };
}
