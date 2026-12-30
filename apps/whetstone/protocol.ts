/** Messages between the page (app.ts) and the worker (worker.ts). */
import type { RunOptions } from "whetstone/src/run.js";
import type { WhetstoneSettings } from "whetstone/src/settings.js";

export interface RunRequest {
  type: "run";
  iso: File;
  settings: WhetstoneSettings;
  options: RunOptions;
  /**
   * Whether the page takes `progress` messages. A page left open since before
   * there were any can load this worker, and would take one for the run's answer.
   */
  progress?: boolean;
  /** The page's release, which its disc has to be of. A page from before December 30, 2026 doesn't say. */
  version?: string;
}

export type Request =
  | { type: "check"; iso: File }
  | RunRequest
  /** The last run's disc isn't offered as a download, so its file can go (`disc-file.ts`). */
  | { type: "release" };

/**
 * A piece of the finished image: a range of the user's own file, or new bytes
 * the worker made a Blob, a chunk at a time.
 */
export type Segment = { start: number; end: number } | { blob: Blob };

export type Response =
  | {
      type: "checked";
      discId: string | null;
      region: string | null;
      supported: boolean;
      /** Already patched by Whetstone or randomfu. */
      patched: boolean;
      /** The Whetstone that made it, when its undo record says; null for an untouched disc. */
      previous: { version: string; settings: string } | null;
      /**
       * Why the disc's undo record can't be used: `newer` when a newer Whetstone wrote it, or it's
       * damaged or doesn't match the disc. Null if it has none or one that works.
       */
      undoProblem: { newer: boolean; reason: string } | null;
      /** A JP disc patched by FUComplete. */
      fuc: boolean;
      /** Whetstone up to 2026.12.24.3 saved in another folder on this disc (`save-folder.ts`). */
      saveFolderMoved: boolean;
    }
  | { type: "released" }
  | { type: "log"; line: string }
  /** How much of the run is done, 0 to 1. Only sent to a page that asks (`Request`). */
  | { type: "progress"; done: number }
  /**
   * `noUndo` says why the image can't be updated later, if it can't. `file` is the name of the one
   * some of the disc is in, if the browser's room for Blobs ran out (`disc-file.ts`).
   */
  | {
      type: "done";
      report: string;
      segments: Segment[] | null;
      noUndo: string | null;
      file: string | null;
    }
  /**
   * `detail` is the technical reason the user's file couldn't be read, and
   * `why` the one the browser had no room for the disc: the messages leave them out.
   */
  | { type: "error"; message: string; detail?: string; why?: string };

/**
 * What worker-run.js gives worker.js, which loads it after the first check.
 * After a deploy the two can be of different builds, so a change here has to
 * work with the one before.
 */
export interface RunPart {
  /** The release it patches to. */
  version: string;
  /** Makes the disc, posting its log and progress; answers with an error, never throws one. */
  run(request: RunRequest, post: (message: Response) => void): Promise<Response>;
  /** Lets go of the last run's file, if its disc needed one. */
  release(): void;
}
