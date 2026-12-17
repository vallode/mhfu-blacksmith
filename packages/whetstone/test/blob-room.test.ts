/**
 * A blob over `BLOB_ROOM` still makes a disc, one without the START menu and
 * everything that goes with it, and only its log says so. How big a blob is
 * depends on the disc, which CI doesn't have, so this holds every committed
 * object to the room less an allowance for what's built per disc. See "Room"
 * in `docs/code-loader.md`.
 */
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { decodeObjects } from "../src/blob/link.js";
import { BLOB_ROOM } from "../src/patches/code-loader.js";

/**
 * For the tables built per disc and the hook code: 427 KB on EU with the
 * defaults (2026-12-16), of which the village ghosts' meshes are 198 KB and
 * the bestiary 84 KB. Raise it when a per-disc table grows: CI can't see one.
 */
export const PER_DISC = 430 * 1024;

/**
 * Objects only a test build links (the testing `ModsOptions`), never a
 * player's disc: such a build's own log says whether its blob fit.
 */
const TESTING_ONLY = new Set(["extra-hunter.o"]);

const SHT_PROGBITS = 1;
const SHT_NOBITS = 8;
const SHF_ALLOC = 0x2;

/** What an object takes in the blob: its allocated sections, zeroed ones too, and their padding. */
export function loadedBytes(elf: Buffer): number {
  const table = elf.readUInt32LE(0x20);
  const entry = elf.readUInt16LE(0x2e);
  let bytes = 0;
  for (let k = 0; k < elf.readUInt16LE(0x30); k++) {
    const at = table + k * entry;
    const type = elf.readUInt32LE(at + 4);
    const size = elf.readUInt32LE(at + 20);
    if (type !== SHT_PROGBITS && type !== SHT_NOBITS) continue;
    if (!(elf.readUInt32LE(at + 8) & SHF_ALLOC) || size === 0) continue;
    bytes += size + elf.readUInt32LE(at + 32) - 1;
  }
  return bytes;
}

test("every blob object fits the room, with an allowance for the per-disc tables", async () => {
  const dir = fileURLToPath(new URL("../src/blob", import.meta.url));
  const files = readdirSync(dir).filter((name) => name.endsWith("-object.ts"));
  const modules = await Promise.all(
    files.map(
      (name) =>
        import(pathToFileURL(path.join(dir, name)).href) as Promise<
          Record<string, Parameters<typeof decodeObjects>[0]>
        >,
    ),
  );
  const objects = modules
    .flatMap((module) => Object.values(module).flatMap(decodeObjects))
    .filter((object) => !TESTING_ONLY.has(object.name));
  assert.ok(objects.length > 40, `only ${objects.length} objects found`);
  const bytes = objects.reduce((sum, object) => sum + loadedBytes(object.data), 0);
  assert.ok(
    bytes + PER_DISC <= BLOB_ROOM,
    `The blob's objects take ${bytes} bytes, which with ${PER_DISC} for per-disc tables is over ` +
      `BLOB_ROOM (${BLOB_ROOM}). Shrink them, or see "Room" in docs/code-loader.md.`,
  );
});
