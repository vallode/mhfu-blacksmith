/**
 * The scars each Dire monster has: a species is a file of its own, listed here (docs/dire.md).
 * Places are in the model's own units, x to its left, y up, z ahead.
 */
import type { PmoGroupRecord } from "mhfu-extract/src/models/pmo-write.js";
import type { Body, Triangle } from "./render.js";
import { diablos } from "./diablos.js";
import { khezu } from "./khezu.js";
import { tigrex } from "./tigrex.js";

/** One look of a texture: its number in `body.textures` once painted, and where it's shown. */
export interface Layer {
  of: number;
  texture: number;
  /**
   * `left` and `right`: draws of that side alone, all of whose triangles have
   * it. `patch`: just the triangles of `on`, drawn once more over the
   * texture's own look, for a side that shares its draws with the other. Where the
   * draw's side has a look too, the patch is what the other side has instead of it.
   * `cut`: `groups`' draws, made again as `body` has them now (`snap`).
   */
  where: "left" | "right" | "patch" | "cut";
  groups?: Set<PmoGroupRecord>;
  /** The most palette entries its texture's scars take, if fewer than `MOST_ENTRIES`: few colours, less of a page. */
  entries?: number;
  on?: (t: Triangle) => boolean;
}
export interface Skin {
  em: number;
  name: string;
  scar: (body: Body) => Layer[];
}

export const SKINS: readonly Skin[] = [
  { em: 14, name: "Diablos", scar: diablos },
  { em: 15, name: "Khezu", scar: khezu },
  { em: 75, name: "Tigrex", scar: tigrex },
];
