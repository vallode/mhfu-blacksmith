/**
 * A blob over `BLOB_ROOM` makes no disc (Whetstone's `LoaderRoomError`). How big a blob is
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
import { TOWN_OBJECTS } from "whetstone/src/patches/town-bank.js";
// Its own tests, Whetstone's objects alone, run here too.
import { loadedBytes, PER_DISC } from "whetstone/test/blob-room.test.js";

/**
 * What randomfu's shuffled recipes can add to Whetstone's `PER_DISC`: fewer of
 * the Hunter's Pact's pieces share a list of materials (`encodePieceMaterials`),
 * all of which are 13 KB unshared.
 */
const SHUFFLED = 16 * 1024;

/**
 * Objects only a test build links (Whetstone's testing `ModsOptions`), never
 * a player's disc: such a build's own log says whether its blob fit.
 */
const TESTING_ONLY = new Set(["extra-hunter.o"]);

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
  const bytes = objects.reduce(
    (sum, object) => sum + loadedBytes(object.data, false, TOWN_OBJECTS.has(object.name)),
    0,
  );
  assert.ok(
    bytes + PER_DISC + SHUFFLED <= BLOB_ROOM,
    `The blob's objects take ${bytes} bytes, which with ${PER_DISC + SHUFFLED} for per-disc tables is over ` +
      `BLOB_ROOM (${BLOB_ROOM}). Shrink them, or see "Room" in Whetstone's docs/code-loader.md.`,
  );
});
