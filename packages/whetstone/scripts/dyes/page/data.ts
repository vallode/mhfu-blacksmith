/** What `page.ts` writes into the tuning page and `app.ts` reads. */
import type { Ramps } from "../color.js";
import type { Body } from "../split.js";

/** A mesh in the page's binary part, by offset: 16-byte vertices, then u16 triangles. */
export interface Geometry {
  vertices: number;
  vertexCount: number;
  indices: number;
  /** Indices with the piece's own texture. */
  own: number;
  /** Indices after those with the skin's. */
  skin: number;
}

export interface PagePiece {
  names: string[];
  /** An armor slot, or "weapon". */
  slot: string;
  /** "f" or "m", or "" for a weapon. */
  sex: string;
  /** Its palette is 5 bits a color: the page gives it back exactly. */
  fiveBit: boolean;
  body: Body;
  /** The split's groups now, or BY_COLOR with `mask`. */
  bits: number;
  /** Hex, a bit a palette entry. */
  mask?: string;
  /** Offsets: 256 RGBA colors, 64 x 64 texels in reading order. */
  palette: number;
  texels: number;
  geometry: Geometry | null;
}

export interface Question {
  /** The models asked about: look-alikes, the first standing for them all. */
  models: string[];
  why: string[];
}

export interface PageData {
  pieces: Record<string, PagePiece>;
  questions: Question[];
  outfits: Record<string, readonly string[]>;
  ramps: Ramps;
  /** Each sex's face, and the helmets that hide it. */
  faces: Record<string, { geometry: Geometry | null; hiddenBy: number[] }>;
}

export const VERTEX_BYTES = 16;
/** Texture coordinates' fixed point. */
export const UV_ONE = 8192;
