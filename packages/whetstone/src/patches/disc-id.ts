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
 * Its TITLE, the name PPSSPP's game list shows, becomes the game's name,
 * "WHETSTONE" and Whetstone's version ("MONSTER HUNTER FREEDOM UNITE
 * WHETSTONE <version>"), in place of the retail name or FUComplete's
 * ("... COMPLETE v1.4.0"). A plain JP disc keeps its own game's name
 * ("MONSTER HUNTER PORTABLE 2nd G WHETSTONE <version>"); FUComplete, a JP
 * disc in English, takes Freedom Unite's. Every disc's field holds 128
 * bytes, a NUL-terminated string (format 0x0204).
 *
 * The ID no longer says which game the disc was made from, so the region
 * ("eu", "us", "jp") goes in the DISC_ID field's spare bytes after the ID's
 * NUL (the field holds 16; a reader of the string stops at the NUL).
 * `whetstoneRegion` reads it back, so a patched disc still loads.
 */
import type { Region } from "mhfu-extract/src/container/sfo.js";
import type { Edits } from "../edits.js";
import type { Report } from "../report.js";
import { WHETSTONE_VERSION, formatWhetstoneVersion } from "../version.js";

export const WHETSTONE_DISC_ID = "WHST00001";

/** The title PPSSPP lists a Whetstone disc by: the game it was made from, Whetstone and its version. */
export function whetstoneTitle(region: Region, fuc: boolean): string {
  const game =
    region === "jp" && !fuc ? "MONSTER HUNTER PORTABLE 2nd G" : "MONSTER HUNTER FREEDOM UNITE";
  return `${game} WHETSTONE ${formatWhetstoneVersion(WHETSTONE_VERSION)}`;
}
export const PARAM_SFO_PATH = "/PSP_GAME/PARAM.SFO";

const MAGIC = 0x46535000;
/** A string field's format: UTF-8, NUL-terminated. */
const UTF8_NUL = 0x0204;

/** Where a string field's value is, and its room. */
function stringField(sfo: Buffer, key: string): { entry: number; at: number; max: number } | null {
  if (sfo.length < 0x14 || sfo.readUInt32LE(0) !== MAGIC) return null;
  const keys = sfo.readUInt32LE(0x08);
  const data = sfo.readUInt32LE(0x0c);
  const count = sfo.readUInt32LE(0x10);
  for (let i = 0; i < count; i++) {
    const entry = 0x14 + i * 16;
    const keyAt = keys + sfo.readUInt16LE(entry);
    if (sfo.toString("latin1", keyAt, keyAt + key.length + 1) !== `${key}\0`) continue;
    const max = sfo.readUInt32LE(entry + 8);
    const at = data + sfo.readUInt32LE(entry + 12);
    return at + max <= sfo.length ? { entry, at, max } : null;
  }
  return null;
}

function discIdField(sfo: Buffer): { entry: number; at: number; max: number } | null {
  return stringField(sfo, "DISC_ID");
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

/** The SFO with its TITLE replaced in place, or null when it can't be. */
export function withTitle(sfo: Buffer, title: string): Buffer | null {
  const field = stringField(sfo, "TITLE");
  const bytes = Buffer.from(`${title}\0`, "utf8");
  if (!field || sfo.readUInt16LE(field.entry + 2) !== UTF8_NUL || bytes.length > field.max) {
    return null;
  }
  const out = Buffer.from(sfo);
  out.fill(0, field.at, field.at + field.max);
  bytes.copy(out, field.at);
  out.writeUInt32LE(bytes.length, field.entry + 4);
  return out;
}

/** What the PARAM.SFO patch did: the title written, and each problem, or null where it worked. */
export interface DiscIdResult {
  name: string;
  id: string | null;
  title: string | null;
}

/** Queues the new PARAM.SFO, or says why not. `fuc`: the disc is FUComplete's. */
export function patchDiscId(
  sfo: Buffer | undefined,
  region: Region,
  fuc: boolean,
  edits: Edits,
): DiscIdResult {
  const name = whetstoneTitle(region, fuc);
  if (!sfo) return { name, id: "PARAM.SFO wasn't loaded", title: "PARAM.SFO wasn't loaded" };
  const withId = withDiscId(sfo, WHETSTONE_DISC_ID, region);
  const out = withTitle(withId ?? sfo, name);
  const patched = out ?? withId;
  if (patched) edits.discFile(PARAM_SFO_PATH, patched);
  return {
    name,
    id: withId ? null : "PARAM.SFO has no DISC_ID field that holds it",
    title: out ? null : "PARAM.SFO has no TITLE field (a NUL-terminated string) that holds it",
  };
}

/** Its notes word a part left out as "isn't in this image", which `pnpm check:discs` looks for. */
export function discIdReport({ name, id, title }: DiscIdResult): Report {
  const notes = [
    id
      ? `Whetstone's game ID isn't in this image: ${id}.`
      : `The game ID is ${WHETSTONE_DISC_ID}, so PPSSPP keeps this disc's cheats, savestates and settings apart from the unmodified game's.`,
    title
      ? `Whetstone's title isn't in this image: ${title}.`
      : `PPSSPP's game list names the disc "${name}".`,
  ];
  return {
    title: "Game ID",
    notes,
    lines: [],
    summary: `Game ID: ${id ? `unchanged (${id})` : WHETSTONE_DISC_ID}; title: ${title ? "unchanged" : "Whetstone's"}`,
  };
}
