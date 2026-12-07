/**
 * A blob over `BLOB_ROOM` still makes a disc, one without the START menu and
 * everything that goes with it, and only its log says so. How big a blob is
 * depends on the disc, which CI doesn't have, so this holds every committed
 * object to the room less an allowance for what's built per disc. See "Room"
 * in Whetstone's `docs/code-loader.md`.
 */
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { decodeObjects } from "whetstone/src/blob/link.js";
import { BLOB_ROOM } from "whetstone/src/patches/code-loader.js";

/** For the tables built per disc and the hook code: 156 KB at most when measured. */
const PER_DISC = 256 * 1024;

/**
 * Objects only a test build links (Whetstone's testing `ModsOptions`), never
 * a player's disc: such a build's own log says whether its blob fit.
 */
const TESTING_ONLY = new Set(["village-ghosts.o", "extra-hunter.o", "hall-marks.o"]);

const SHT_PROGBITS = 1;
const SHT_NOBITS = 8;
const SHF_ALLOC = 0x2;

/** What an object takes in the blob: its allocated sections, zeroed ones too, and their padding. */
function loadedBytes(elf: Buffer): number {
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

/** Every object in a package's `src/blob`, as `blob/build.mjs` wrote them. */
async function objectsOf(packageJson: string) {
  const dir = path.join(path.dirname(packageJson), "src/blob");
  const files = readdirSync(dir).filter((name) => name.endsWith("-object.ts"));
  const modules = await Promise.all(
    files.map(
      (name) =>
        import(pathToFileURL(path.join(dir, name)).href) as Promise<
          Record<string, Parameters<typeof decodeObjects>[0]>
        >,
    ),
  );
  return modules.flatMap((module) => Object.values(module).flatMap(decodeObjects));
}

test("every blob object fits the room, with an allowance for the per-disc tables", async () => {
  const objects = [
    ...(await objectsOf(createRequire(import.meta.url).resolve("whetstone/package.json"))),
    ...(await objectsOf(fileURLToPath(new URL("../package.json", import.meta.url)))),
  ].filter((object) => !TESTING_ONLY.has(object.name));
  assert.ok(objects.length > 40, `only ${objects.length} objects found`);
  const bytes = objects.reduce((sum, object) => sum + loadedBytes(object.data), 0);
  assert.ok(
    bytes + PER_DISC <= BLOB_ROOM,
    `The blob's objects take ${bytes} bytes, which with ${PER_DISC} for per-disc tables is over ` +
      `BLOB_ROOM (${BLOB_ROOM}). Shrink them, or see "Room" in Whetstone's docs/code-loader.md.`,
  );
});
