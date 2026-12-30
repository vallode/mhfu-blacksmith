/**
 * One end of a shortcut in its area's pack: the mouth in the model and the gap
 * in the collision (`shortcuts.ts`). Apart from the disc, so the shortcut
 * viewer (`scripts/shortcuts`) carves in the browser with the same code.
 */
import { readPac, writePac } from "mhfu-extract/src/models/pac.js";
import { parsePmo, writePmo } from "mhfu-extract/src/models/pmo-write.js";
import { openWalls, readHits, TUNNEL_END, writeHits } from "./stage-hits.js";
import { cutMouth, type Mouth } from "./stage-mouth.js";

/** VRAM the game keeps for a stage's models (`STAGE_MODEL_VRAM`, `village-chest.ts`). */
const MODEL_VRAM = 0x4e200;

/** One end of a shortcut: the mouth, in one area. */
export interface End {
  mouth: Mouth;
  /** The ground's height a hunter arrives at. */
  ground: number;
}

/** From the mouth's middle: the exit zone's own, and where a hunter comes out. */
export const ZONE_DEPTH = 330;
export const ZONE_RADIUS = 300;
export const ARRIVAL_DEPTH = -520;
/** What a hunter can walk through of the opening: the lip has feet. */
const WALK = 0.85;
/** How far to either side the exit zone reaches at the tunnel's end. */
const ZONE_REACH = Math.sqrt(ZONE_RADIUS ** 2 - (ZONE_DEPTH - TUNNEL_END) ** 2);

/** The pack with the mouth, and how many bytes are left of its room (below 0: too long), or why it can't have it. */
export function carve(pack: Buffer, mouth: Mouth): { pack: Buffer; free: number } | string {
  if (mouth.half * WALK > ZONE_REACH) return "its exit doesn't reach the sides of so wide a mouth";
  const entries = readPac(pack).map((e) => e.data);
  const model = parsePmo(entries[0]!);
  const { cut } = cutMouth(model, mouth);
  if (!cut) return "no wall was where its mouth goes";
  entries[0] = writePmo(model);
  const vram = [entries[0], entries[2]!].reduce((n, p) => n + p.length - p.readUInt32LE(0x34), 0);
  if (vram > MODEL_VRAM) return "its model is too big";

  const hits = readPac(entries[5]!).map((e) => e.data);
  const walls = readHits(hits[0]!);
  openWalls(walls, mouth, mouth.half * WALK);
  hits[0] = writeHits(walls, hits[0]!);
  entries[5] = writePac(hits);
  const made = writePac(entries);
  return { pack: made, free: pack.length - made.length };
}

/** The pack with the mouth, the same length, or why it can't have it. */
export function addMouth(pack: Buffer, mouth: Mouth): Buffer | string {
  const made = carve(pack, mouth);
  if (typeof made === "string") return made;
  if (made.free < 0) return `its pack is ${-made.free} bytes too long`;
  return Buffer.concat([made.pack, Buffer.alloc(made.free)]);
}
