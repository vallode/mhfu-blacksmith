// The hand lists a blob feature goes into ("Adding a mod" in CLAUDE.md),
// checked against each other from the files themselves: a C file left out of
// BLOBS in blob/build.mjs, or an init left out of rf_init in blob/runtime.c,
// would otherwise be silently missing from the disc.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const blobDir = path.join(root, "blob");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

// An init runtime.c calls that no Whetstone file defines, and why.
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

/** BLOBS in blob/build.mjs, read as text: importing it would run clang. */
function readBlobs(): Blob[] {
  const text = read("blob/build.mjs");
  const body = /const BLOBS = \{([\s\S]*?)\n\};/.exec(text)?.[1];
  assert.ok(body, "blob/build.mjs: no `const BLOBS = { … };` to read");
  const blobs = [...body.matchAll(/(\w+):\s*\[\s*\[([^\]]*)\],\s*"([^"]+)"/g)].map(
    ([, name, sources, dir]) => ({
      name: name!,
      sources: [...sources!.matchAll(/"([^"]+)"/g)].map(([, source]) => source!),
      dir: dir!,
    }),
  );
  assert.ok(blobs.length > 0, "blob/build.mjs: BLOBS has no entries this test can read");
  return blobs;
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

const blobs = readBlobs();
const compiled = new Set(
  blobs.flatMap((blob) => blob.sources.flatMap((s) => [...withIncludes(s)])),
);

/** The object file build.mjs writes for a BLOBS entry, and its export. */
function objectOf(blob: Blob) {
  const file = blob.name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  return {
    file: path.join(blob.dir, `${file}-object.ts`),
    constant: `${file.replace(/-/g, "_").toUpperCase()}_OBJECTS`,
  };
}

test("every blob/*.c is compiled: in BLOBS (blob/build.mjs) or #included by a file that is", () => {
  for (const blob of blobs) {
    for (const source of blob.sources) {
      assert.ok(
        existsSync(path.join(blobDir, source)),
        `BLOBS in blob/build.mjs: ${blob.name} lists blob/${source}, which doesn't exist`,
      );
    }
  }
  const missing = cFiles().filter((file) => !compiled.has(file));
  assert.deepEqual(
    missing.map((file) => `blob/${file}`),
    [],
    "not compiled: add each to BLOBS in blob/build.mjs, or #include it from a file that is",
  );
});

test("every rf_<name>_init a compiled file defines is declared weak and called in rf_init (blob/runtime.c)", () => {
  const defined = new Map<string, string>();
  for (const file of compiled) {
    if (file === "runtime.c") continue;
    const text = readFileSync(path.join(blobDir, file), "utf8");
    for (const [, init] of text.matchAll(/^void (rf_\w+_init)\(u32 \w+, u8 \*\w+\)/gm)) {
      defined.set(init!, file);
    }
  }
  assert.ok(defined.size > 0, "no rf_<name>_init found in the compiled blob files");

  const runtime = read("blob/runtime.c");
  const weak = new Set(
    [...runtime.matchAll(/^__attribute__\(\(weak\)\) void (rf_\w+_init)\(u32/gm)].map(
      ([, init]) => init!,
    ),
  );
  const body = /^void rf_init\(u32 [^)]*\) \{\n([\s\S]*?)\n\}\n/m.exec(runtime)?.[1];
  assert.ok(body, "blob/runtime.c: no rf_init body to read");
  const called = new Set(
    [...body.matchAll(/^\s*if \((rf_\w+_init)\) (rf_\w+_init)\(reason, save\);/gm)].map(
      ([, test, call]) => {
        assert.equal(call, test, `blob/runtime.c, rf_init: \`if (${test})\` calls ${call}`);
        return test!;
      },
    ),
  );

  for (const [init, file] of defined) {
    assert.ok(
      weak.has(init),
      `blob/${file} defines ${init}, which blob/runtime.c doesn't declare weak`,
    );
    assert.ok(
      called.has(init),
      `blob/${file} defines ${init}, which rf_init in blob/runtime.c doesn't call`,
    );
  }
  for (const init of new Set([...weak, ...called])) {
    if (defined.has(init) || init in FOREIGN_INITS) continue;
    assert.fail(`blob/runtime.c declares or calls ${init}, which no blob file in BLOBS defines`);
  }
  for (const init of Object.keys(FOREIGN_INITS)) {
    assert.ok(
      weak.has(init) && called.has(init),
      `FOREIGN_INITS in this test names ${init}, which blob/runtime.c no longer declares and calls`,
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

test("every BLOBS object is committed and imported, and every committed object is in BLOBS", () => {
  // The .ts files of src/ or test/, each with its text, read once.
  const sources = new Map<string, [string, string][]>();
  for (const blob of blobs) {
    const { file, constant } = objectOf(blob);
    assert.ok(
      existsSync(path.join(root, file)),
      `BLOBS in blob/build.mjs: ${blob.name}'s ${file} isn't committed (run pnpm --filter whetstone blob)`,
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
      assert.ok(built.has(file), `${file} is built by no entry of BLOBS in blob/build.mjs`);
    }
  }
});
