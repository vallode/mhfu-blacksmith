/**
 * A blob over `BLOB_ROOM` makes no disc (`LoaderRoomError`). How big a blob is
 * depends on the disc, which CI doesn't have, so this holds every committed
 * object to the room less an allowance for what's built per disc. See "Room"
 * in `docs/code-loader.md`. Its `.town` sections, and the town's features whole
 * (`TOWN_OBJECTS`), are held to the town bank's room instead ("The town bank"
 * there).
 */
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { decodeObjects } from "../src/blob/link.js";
import { BLOB_ROOM } from "../src/patches/code-loader.js";
import { TOWN_OBJECTS } from "../src/patches/town-bank.js";

/**
 * For the tables built per disc and the hook code: the built blob less what
 * this adds up for its objects, on every disc with the defaults, rounded up
 * (329.6 KB on 2026-12-31). The dyes' (`src/dye-data.ts`) is 106 KB of it, the
 * Hunter's Pact's pool and what its pieces are made from 65 KB. The
 * Bestiary's and the Item List's pages stay on the disc
 * (`src/patches/disc-page.ts`), and the village ghosts' meshes
 * (198 KB) and equipment aren't in it: they're in the town bank. Keep it that
 * close: an allowance under what the discs take lets through a blob that
 * makes no disc. Raise it when a per-disc table grows: CI can't see one.
 */
export const PER_DISC = 330 * 1024;

/**
 * The town bank's room on the smallest (EU and US: lobby_task's end to
 * game_sub, src/patches/town-bank.ts), and its tables: 209 KB on EU
 * (2026-12-16), the village ghosts' meshes and equipment.
 */
const TOWN_ROOM = 1_004_736;
const TOWN_PER_DISC = 220 * 1024;
const TOWN_SECTION = /^\.town(\.|$)/;

/**
 * Objects only a test build links (the testing `ModsOptions`), never a
 * player's disc: such a build's own log says whether its blob fit.
 */
const TESTING_ONLY = new Set(["extra-hunter.o"]);

const SHT_PROGBITS = 1;
const SHT_NOBITS = 8;
const SHF_ALLOC = 0x2;

/**
 * What an object takes in the blob: its allocated sections, zeroed ones too,
 * and their padding; with `town`, what it takes in the town bank instead.
 * `whole` says it goes there but for its `.resident` sections.
 */
export function loadedBytes(elf: Buffer, town = false, whole = false): number {
  const table = elf.readUInt32LE(0x20);
  const entry = elf.readUInt16LE(0x2e);
  const names = table + elf.readUInt16LE(0x32) * entry;
  const nameOf = (at: number) => {
    const from = elf.readUInt32LE(names + 16) + elf.readUInt32LE(at);
    return elf.toString("latin1", from, elf.indexOf(0, from));
  };
  let bytes = 0;
  for (let k = 0; k < elf.readUInt16LE(0x30); k++) {
    const at = table + k * entry;
    const type = elf.readUInt32LE(at + 4);
    const size = elf.readUInt32LE(at + 20);
    if (type !== SHT_PROGBITS && type !== SHT_NOBITS) continue;
    if (!(elf.readUInt32LE(at + 8) & SHF_ALLOC) || size === 0) continue;
    const name = nameOf(at);
    if ((whole ? !name.endsWith(".resident") : TOWN_SECTION.test(name)) !== town) continue;
    bytes += size + elf.readUInt32LE(at + 32) - 1;
  }
  return bytes;
}

/** Every committed object a player's disc may link. */
async function playerObjects() {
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
  return objects;
}

test("every blob object fits the room, with an allowance for the per-disc tables", async () => {
  const objects = await playerObjects();
  const bytes = objects.reduce(
    (sum, object) => sum + loadedBytes(object.data, false, TOWN_OBJECTS.has(object.name)),
    0,
  );
  assert.ok(
    bytes + PER_DISC <= BLOB_ROOM,
    `The blob's objects take ${bytes} bytes, which with ${PER_DISC} for per-disc tables is over ` +
      `BLOB_ROOM (${BLOB_ROOM}). Shrink them, or see "Room" in docs/code-loader.md.`,
  );
});

test("every object's town sections fit the town bank's room, with its tables", async () => {
  const objects = await playerObjects();
  const bytes = objects.reduce(
    (sum, object) => sum + loadedBytes(object.data, true, TOWN_OBJECTS.has(object.name)),
    0,
  );
  assert.ok(bytes > 0, "the village ghosts' are counted");
  const names = new Set(objects.map((object) => object.name));
  for (const name of TOWN_OBJECTS) assert.ok(names.has(name), `${name} is an object of the blob's`);
  assert.ok(
    bytes + TOWN_PER_DISC <= TOWN_ROOM,
    `The objects' town sections take ${bytes} bytes, which with ${TOWN_PER_DISC} for its tables ` +
      `is over the town bank's room (${TOWN_ROOM}). See "The town bank" in docs/code-loader.md.`,
  );
});
