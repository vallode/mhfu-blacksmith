// What blob/build.mjs compiles, found from the files: each blob/<name>.c is an
// object of its own, src/blob/<name>-object.ts, unless another file #includes
// it or BUNDLES puts it in an object with others. A line like this one before
// a file's first #include builds it for Allegrex's FPU (single precision only):
//
//   /* @fpu: why */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Objects of several files, under their first one's name and with its flags. */
const BUNDLES = [
  ["hunt-stats.c", "hunt-log.c"],
  ["weapon-history.c", "weapon-rite.c", "weapon-boon.c"],
  [
    "village-ghosts.c",
    "link.c",
    "hunt-share.c",
    "ppsspp-setup.c",
    "ppsspp-text.c",
    "release-notice.c",
    "ghost-gear.c",
    "ghost-gesture.c",
    "net-keep.c",
  ],
];

/** Objects only the tests link, written to test/: name: [sources, extra flags]. */
const TEST_BLOBS = {
  "link-test": [["link-test.c"]],
  // release-notice.c alone, which the village ghosts' object links in, for test/intro.test.ts.
  "release-notice-test": [["release-notice.c"]],
  // link.c and hunt-share.c alone, likewise, for test/discord-link.test.ts.
  "discord-link-test": [["link.c", "hunt-share.c"]],
  // ppsspp-setup.c alone, likewise, for test/ppsspp-setup.test.ts.
  "ppsspp-setup-test": [["ppsspp-setup.c", "ppsspp-text.c"]],
  demo: [["test/demo.c"]],
  "siphash-test": [["test/siphash.c"]],
  "common-test": [["test/common-a.c", "test/common-b.c"], ["-fcommon"]],
  "town-test": [["test/town.c"]],
  "town-code-test": [["test/town-code.c", "test/town-code-resident.c"]],
};

const FPU = /^\/\* @fpu\b.*\*\/$/m;
const FPU_FLAGS = ["-mhard-float", "-msingle-float"];

/** The objects to build, for `buildBlobs`: name: [sources, where the object's TS goes, extra flags]. */
export function findBlobs() {
  const files = readdirSync(here)
    .filter((file) => file.endsWith(".c"))
    .sort();
  const text = new Map(files.map((file) => [file, readFileSync(path.join(here, file), "utf8")]));
  const taken = new Set([
    ...[...text.values()].flatMap((source) =>
      [...source.matchAll(/^#include "([^"]+\.c)"/gm)].map(([, included]) => included),
    ),
    ...BUNDLES.flat(),
    ...Object.values(TEST_BLOBS).flatMap(([sources]) => sources),
  ]);
  const blobs = {};
  for (const sources of [...files.filter((file) => !taken.has(file)).map((f) => [f]), ...BUNDLES]) {
    const [first] = sources;
    const flags = FPU.test(text.get(first) ?? "") ? FPU_FLAGS : [];
    blobs[first.replace(/\.c$/, "")] = [sources, "src/blob", flags];
  }
  for (const [name, [sources, flags = []]] of Object.entries(TEST_BLOBS)) {
    blobs[name] = [sources, "test", flags];
  }
  return blobs;
}
