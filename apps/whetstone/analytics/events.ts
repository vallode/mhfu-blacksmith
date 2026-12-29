/**
 * What the builder counts, shared by the page (client.ts), the Worker that
 * stores it (worker.ts, collect.ts) and the report
 * (report.mts). Page views are Cloudflare Web Analytics' job; these are how
 * patching goes.
 *
 * Every event is one Workers Analytics Engine data point with the same
 * layout: strings (`blob1` onwards, in BLOBS' order) and numbers (`double1`
 * onwards, DOUBLES'). Columns are only ever added at the end, so old rows
 * keep their meaning. The index, which Analytics Engine samples by, is the
 * session.
 *
 * Nothing here comes from the user's files: a disc is described only by what
 * the check tells the page (its ID, region and the Whetstone that made it)
 * and its size. No file names.
 */

/** Where the page sends events: next to it, so `e` from `/build` is `/e`. */
export const EVENT_PATH = "/e";

export const EVENTS = [
  /** The builder loaded. */
  "builder",
  /** A builder step was shown for the first time this visit. `detail` = step id. */
  "step",
  /** The disc was checked. `region`, `discId`, `from`, `ok` = accepted, `detail` = DiscOutcome, `error` = why it can't be undone. */
  "disc",
  /** The disc couldn't be read. `error`. */
  "disc_error",
  /** Patching started. `detail` = in-place when it's to update the player's own file. */
  "run_start",
  /** Patching finished. `ms`, `ok` = there's a disc, `detail` = in-place when it's the player's own file, updated, or overflowed when the download outgrew the browser's Blobs. */
  "run_done",
  /** Patching failed. `error`, `ms`. */
  "run_error",
  /** A download link was clicked. `detail` = iso or log. */
  "download",
  /** The player's own file couldn't be updated, so a download is offered (no download: run_error). `detail` = UpdateFailure, or check: updated, but the disc then failed its check. `error`. */
  "update_error",
  /** An uncaught error on the page or in its worker. `error`, `detail` = where. */
  "js_error",
] as const;
export type EventName = (typeof EVENTS)[number];

/** What the disc check said: a disc that can be patched (new, update), or why it can't. */
export type DiscOutcome = "new" | "update" | "unsupported" | "newer" | "cant-undo" | "old-patch";

export const BLOBS = [
  "event",
  /** A random ID for one browser tab's visit (sessionStorage), never kept past it. */
  "session",
  /** Set by the Worker: the address it was served at (production or a preview). */
  "host",
  /** Set by the Worker: Cloudflare's two-letter country code. */
  "country",
  /** Set by the Worker from the User-Agent: desktop, mobile or tablet. */
  "device",
  /** Set by the Worker from the User-Agent. */
  "browser",
  /** Set by the Worker from the User-Agent. */
  "os",
  /** The disc's region (eu, us, jp, or fuc for FUComplete). */
  "region",
  /** The disc's ID (ULES01213, …). */
  "discId",
  /** The Whetstone version that made the disc, when it's one being updated. */
  "from",
  /** What the event is about: a step, the check's outcome, a download's kind, … */
  "detail",
  /** An error's message. */
  "error",
  /** The page's build: `<Whetstone version> <commit>`. */
  "version",
  /** The address's testing options (poogie-test, …), comma-separated. */
  "testing",
] as const;

export const DOUBLES = [
  /** How long it took, in milliseconds. */
  "ms",
  /** 1 if it worked (a disc that can be patched, a run that made one). */
  "ok",
  /** The disc's size in MB. */
  "sizeMb",
  /** navigator.deviceMemory, in GB (Chromium only, capped at 8). */
  "memoryGb",
] as const;

export type BlobName = (typeof BLOBS)[number];
export type DoubleName = (typeof DOUBLES)[number];

/** Columns the Worker fills in, which the page doesn't send. */
export const SERVER_BLOBS = ["host", "country", "device", "browser", "os"] as const;
type ServerBlob = (typeof SERVER_BLOBS)[number];

/** What's sent: the event and any of its columns. */
export type EventBody = { event: EventName } & Partial<
  Record<Exclude<BlobName, "event" | ServerBlob>, string> & Record<DoubleName, number | boolean>
>;

/** The most UTF-8 bytes a string column may take; anything longer is cut. */
export const BLOB_LIMITS: Partial<Record<BlobName, number>> = { error: 300 };
export const DEFAULT_BLOB_LIMIT = 120;

/** A column's name in Analytics Engine's SQL: `blob3`, `double1`. */
export function column(name: BlobName | DoubleName): string {
  const blob = (BLOBS as readonly string[]).indexOf(name);
  if (blob >= 0) return `blob${blob + 1}`;
  return `double${(DOUBLES as readonly string[]).indexOf(name) + 1}`;
}
