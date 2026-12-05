/**
 * A game ID of its own: a Whetstone disc's PARAM.SFO says `WHST00001`, not
 * the retail `ULES01213`, `ULUS10391` or `ULJM05500`. PPSSPP keys a game's
 * cheats, savestates, settings and textures by that ID, so a patched disc
 * no longer shares them with the unmodified game, or with a FUComplete disc
 * (a JP disc, `ULJM05500` too). One ID serves every region: players patch
 * the disc they play on, and a cheat or a savestate is only good for the
 * build it was made on. Always on; not a setting.
 *
 * Only PARAM.SFO changes. The game's own copies of its ID (the save's
 * folder, see `save-folder.ts`) are left to their patches.
 *
 * The ID no longer says which game the disc was made from, so the region
 * ("eu", "us", "jp") goes in the DISC_ID field's spare bytes after the ID's
 * NUL (the field holds 16; a reader of the string stops at the NUL).
 * `whetstoneRegion` reads it back, so a patched disc still loads.
 */
import type { Region } from "mhfu-extract/src/container/sfo.js";
import type { Edits } from "../edits.js";
import type { Report } from "../report.js";

export const WHETSTONE_DISC_ID = "WHST00001";
export const PARAM_SFO_PATH = "/PSP_GAME/PARAM.SFO";

const MAGIC = 0x46535000;

/** Where the DISC_ID field's value is, and its room. */
function discIdField(sfo: Buffer): { entry: number; at: number; max: number } | null {
  if (sfo.length < 0x14 || sfo.readUInt32LE(0) !== MAGIC) return null;
  const keys = sfo.readUInt32LE(0x08);
  const data = sfo.readUInt32LE(0x0c);
  const count = sfo.readUInt32LE(0x10);
  for (let i = 0; i < count; i++) {
    const entry = 0x14 + i * 16;
    const keyAt = keys + sfo.readUInt16LE(entry);
    if (sfo.toString("latin1", keyAt, keyAt + 8) !== "DISC_ID\0") continue;
    const max = sfo.readUInt32LE(entry + 8);
    const at = data + sfo.readUInt32LE(entry + 12);
    return at + max <= sfo.length ? { entry, at, max } : null;
  }
  return null;
}

const REGIONS: readonly Region[] = ["eu", "us", "jp"];

/** The region a Whetstone disc was made from, from its PARAM.SFO, or null. */
export function whetstoneRegion(sfo: Buffer): Region | null {
  const field = discIdField(sfo);
  if (!field) return null;
  const bytes = sfo.toString("latin1", field.at, field.at + field.max).split("\0");
  return bytes[0] === WHETSTONE_DISC_ID ? (REGIONS.find((r) => r === bytes[1]) ?? null) : null;
}

/** The SFO with its DISC_ID (and the region after it) replaced in place, or null when it can't be. */
export function withDiscId(sfo: Buffer, id: string, region: Region): Buffer | null {
  const field = discIdField(sfo);
  const tail = `${id}\0${region}\0`;
  if (!field || tail.length > field.max) return null;
  const out = Buffer.from(sfo);
  out.fill(0, field.at, field.at + field.max);
  out.write(tail, field.at, "latin1");
  out.writeUInt32LE(id.length + 1, field.entry + 4);
  return out;
}

/** Queues the new PARAM.SFO, or says why not. */
export function patchDiscId(sfo: Buffer | undefined, region: Region, edits: Edits): string | null {
  if (!sfo) return "PARAM.SFO wasn't loaded";
  const out = withDiscId(sfo, WHETSTONE_DISC_ID, region);
  if (!out) return "PARAM.SFO has no DISC_ID field that holds it";
  edits.discFile(PARAM_SFO_PATH, out);
  return null;
}

export function discIdReport(problem: string | null): Report {
  if (problem) {
    return {
      title: "Game ID",
      notes: [`The disc keeps its own game ID: ${problem}.`],
      lines: [],
      summary: `Game ID: unchanged (${problem})`,
    };
  }
  return {
    title: "Game ID",
    notes: [
      `The game ID is ${WHETSTONE_DISC_ID}, so PPSSPP keeps this disc's cheats, savestates and settings apart from the unmodified game's.`,
    ],
    lines: [],
    summary: `Game ID: ${WHETSTONE_DISC_ID}`,
  };
}
