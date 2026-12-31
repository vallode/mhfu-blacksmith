// What a blob feature goes into ("Adding a mod" in CLAUDE.md), checked from
// the files themselves: an init left out of blob/inits.h, or an object nothing
// links, would otherwise be silently missing from the disc.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { findBlobs } from "../blob/blobs.mjs";
import { SMALL } from "../blob/compile.mjs";
import { readInits } from "./inits.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const blobDir = path.join(root, "blob");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

// An init in inits.h that no Whetstone file defines, and why.
const FOREIGN_INITS: Record<string, string> = {
  // randomfu's blob (packages/randomfu/blob/unknown-quests.c) links its own
  // object with Whetstone's runtime, which calls it when it's there.
  rf_unknown_quests_init: "defined by randomfu's unknown-quests.c",
};

interface Blob {
  name: string;
  sources: string[];
  dir: string;
}

/** A source and every .c file it #includes, transitively, relative to blob/. */
function withIncludes(source: string, seen = new Set<string>()): Set<string> {
  if (seen.has(source)) return seen;
  seen.add(source);
  const text = readFileSync(path.join(blobDir, source), "utf8");
  for (const [, included] of text.matchAll(/^#include "([^"]+\.c)"/gm)) {
    withIncludes(path.join(path.dirname(source), included!), seen);
  }
  return seen;
}

/** Every .c file under blob/, relative to it. */
function cFiles(dir = ""): string[] {
  return readdirSync(path.join(blobDir, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return cFiles(file);
    return entry.name.endsWith(".c") ? [file] : [];
  });
}

const blobs: Blob[] = Object.entries(findBlobs()).map(([name, [sources, dir]]) => ({
  name,
  sources,
  dir,
}));
const compiled = new Set(
  blobs.flatMap((blob) => blob.sources.flatMap((s) => [...withIncludes(s)])),
);

/** The object file build.mjs writes for a blob, and its export. */
function objectOf({ name, dir }: Blob) {
  return {
    file: path.join(dir, `${name}-object.ts`),
    constant: `${name.replace(/-/g, "_").toUpperCase()}_OBJECTS`,
  };
}

test("every blob/*.c is compiled, and every file a bundle or test object names is there", () => {
  for (const { name, sources } of blobs) {
    for (const source of sources) {
      assert.ok(
        existsSync(path.join(blobDir, source)),
        `blob/blobs.mjs: ${name} lists blob/${source}, which doesn't exist`,
      );
    }
  }
  const missing = cFiles().filter((file) => !compiled.has(file));
  assert.deepEqual(
    missing.map((file) => `blob/${file}`),
    [],
    "not compiled: list each in blob/blobs.mjs, or #include it from a file that is",
  );
});

test("an @fpu comment builds a file for the FPU, and one without it isn't", () => {
  const flags = (name: string) => findBlobs()[name]![2];
  assert.deepEqual(flags("camera"), ["-mhard-float", "-msingle-float"]);
  assert.deepEqual(flags("village-ghosts"), ["-mhard-float", "-msingle-float"], "a bundle's first");
  assert.deepEqual(flags("menu"), []);
  for (const file of cFiles()) {
    const text = readFileSync(path.join(blobDir, file), "utf8");
    if (!text.includes("@fpu")) continue;
    const blob = blobs.find((b) => b.sources[0] === file);
    assert.ok(
      blob && flags(blob.name).length > 0,
      `blob/${file}: its @fpu does nothing: put it on a line of its own, as \`/* @fpu */\`, in the file an object is named for`,
    );
  }
});

test("an @small comment is where it builds the file small", () => {
  for (const file of cFiles()) {
    const text = readFileSync(path.join(blobDir, file), "utf8");
    if (!text.includes("@small")) continue;
    assert.ok(
      SMALL.test(text) && blobs.some((b) => b.sources.includes(file)),
      `blob/${file}: its @small does nothing: put it on a line of its own, as \`/* @small: why */\`, in a file that's compiled itself`,
    );
  }
});

test("every rf_<name>_init a compiled file defines is in blob/inits.h, once, and nothing else is", () => {
  const defined = new Map<string, string>();
  for (const file of compiled) {
    if (file === "runtime.c") continue;
    const text = readFileSync(path.join(blobDir, file), "utf8");
    for (const [, init] of text.matchAll(/^void (rf_\w+_init)\(u32 \w+, u8 \*\w+\)/gm)) {
      defined.set(init!, file);
    }
  }
  assert.ok(defined.size > 0, "no rf_<name>_init found in the compiled blob files");

  const listed = readInits();
  assert.equal(new Set(listed).size, listed.length, "blob/inits.h lists an init twice");
  for (const [init, file] of defined) {
    assert.ok(
      listed.includes(init),
      `blob/${file} defines ${init}, which has no INIT line in blob/inits.h`,
    );
  }
  for (const init of listed) {
    assert.ok(
      defined.has(init) || init in FOREIGN_INITS,
      `blob/inits.h lists ${init}, which no compiled blob file defines`,
    );
  }
  for (const init of Object.keys(FOREIGN_INITS)) {
    assert.ok(
      listed.includes(init),
      `FOREIGN_INITS in this test names ${init}, which blob/inits.h no longer lists`,
    );
  }
});

/** Every .ts file under a directory of the package, relative to the package. */
function tsFiles(dir: string): string[] {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return tsFiles(file);
    return entry.name.endsWith(".ts") ? [file] : [];
  });
}

test("every blob object is committed and imported, and every committed object is built", () => {
  // The .ts files of src/ or test/, each with its text, read once.
  const sources = new Map<string, [string, string][]>();
  for (const blob of blobs) {
    const { file, constant } = objectOf(blob);
    assert.ok(
      existsSync(path.join(root, file)),
      `blob/${blob.sources[0]}: its ${file} isn't committed (run pnpm --filter whetstone blob)`,
    );
    assert.match(
      read(file),
      new RegExp(`export const ${constant}\\b`),
      `${file} doesn't export ${constant}`,
    );
    // An object in src/blob is linked by src/; a test object, by the tests.
    const users = blob.dir === "src/blob" ? "src" : "test";
    if (!sources.has(users))
      sources.set(
        users,
        tsFiles(users)
          .filter((ts) => !ts.endsWith("-object.ts"))
          .map((ts) => [ts, read(ts)]),
      );
    const imports = new RegExp(`import \\{[^}]*\\b${constant}\\b[^}]*\\} from`);
    const importers = sources.get(users)!.filter(([, text]) => imports.test(text));
    assert.ok(
      importers.length > 0,
      `${file}: nothing under ${users}/ imports ${constant}, so no disc links it`,
    );
  }

  const built = new Set(blobs.map((blob) => objectOf(blob).file));
  for (const dir of new Set(blobs.map((blob) => blob.dir))) {
    for (const name of readdirSync(path.join(root, dir))) {
      if (!name.endsWith("-object.ts")) continue;
      const file = path.join(dir, name);
      assert.ok(built.has(file), `${file} is built from no file in blob/`);
    }
  }
});
