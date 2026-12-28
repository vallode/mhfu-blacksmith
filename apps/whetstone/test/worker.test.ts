import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { defaultWhetstoneSettings } from "whetstone/src/settings.js";
import { buildFixtureDisc } from "whetstone/test/fixtures.js";
import { shimmed } from "../bundle.js";
import type { Request, Response } from "../protocol.js";

/** A script as the build bundles it, unminified. `entry` is relative to the app. */
async function bundled(entry: string, globalName?: string): Promise<string> {
  const result = await build({
    ...shimmed,
    entryPoints: [fileURLToPath(new URL(`../${entry}`, import.meta.url))],
    globalName,
    write: false,
    logLevel: "silent",
  });
  return result.outputFiles[0]!.text;
}

// A run only reads the files its settings and disc call for, so this goes by the code: every
// file the worker's bundle can read has to be one the fs shim serves, from what it embeds or
// from what the worker hands it (`provideFile`).
test("the fs shim has every file the worker can read", async () => {
  const code = await bundled("worker.ts");
  const fs = vm.runInNewContext(`${await bundled("shims/fs.ts", "fs")};fs`, {}) as {
    existsSync(path: string): boolean;
  };
  const reads = [...code.matchAll(/(?<!function )\breadFileSync\)?\(([^,)]*)/g)].map((m) => m[1]!);
  assert.ok(reads.length > 0, "found no reads in the bundle");
  const provided = [...code.matchAll(/provideFile\d*\("([^"]+)"/g)].map((m) => m[1]!);
  for (const read of reads) {
    // The path has to be a constant built from the module's folder, as `NAMES_PATH` is.
    const value = code.match(new RegExp(`var ${read} = ([^;]*);`))?.[1];
    assert.ok(value, `can't tell which file readFileSync(${read}) reads`);
    const parts = [...value.matchAll(/"([^"]*)"/g)].map((m) => m[1]!);
    const file = parts.filter((part) => !part.startsWith("file:")).join("/");
    assert.ok(
      fs.existsSync(`/whetstone/${file}`) || provided.some((suffix) => file.endsWith(suffix)),
      `shims/fs.ts doesn't serve ${file} (${read})`,
    );
  }
});

// Catches what only the browser build can get wrong as it loads or runs. The fixture disc has
// none of the game's code, so Whetstone skips most mods on it.
test("the built worker loads and patches a disc without Node", async () => {
  const code = await bundled("worker.ts");
  const disc = buildFixtureDisc();
  const iso = {
    size: disc.length,
    slice: (start: number, end: number) => new Uint8Array(disc.subarray(start, end)).buffer,
  } as unknown as File;

  let reply: (response: Response) => void;
  const progress: number[] = [];
  const self = {
    onmessage: null as ((event: { data: Request }) => void) | null,
    postMessage: (response: Response) => {
      if (response.type === "progress") progress.push(response.done);
      else if (response.type !== "log") reply(response);
    },
  };
  // A bare context: none of Node's globals, only these of a browser worker's.
  vm.runInNewContext(code, {
    self,
    // The worker fetches the build's cover art and night music, which build.mjs copies from the package.
    fetch: async (url: string) => {
      const asset = { "images/ICON0.PNG": "ICON0.PNG", "audio/pokke-night.at3": "pokke-night.at3" }[
        url
      ];
      assert.ok(asset, url);
      const file = readFileSync(new URL(import.meta.resolve(`whetstone/assets/${asset}`)));
      return { ok: true, arrayBuffer: async () => new Uint8Array(file).buffer };
    },
    FileReaderSync: class {
      readAsArrayBuffer = (slice: ArrayBuffer) => slice;
    },
    TextDecoder,
    TextEncoder,
    URL,
    console,
    setTimeout,
    clearTimeout,
  });

  const run = (asks: { progress?: boolean }) => {
    const replied = new Promise<Response>((resolve) => (reply = resolve));
    self.onmessage!({
      data: { type: "run", iso, settings: defaultWhetstoneSettings(), options: {}, ...asks },
    });
    return replied;
  };
  const response = await run({ progress: true });
  assert.equal(response.type, "done", response.type === "error" ? response.message : "");
  assert.ok(
    response.type === "done" && response.segments?.some((segment) => "data" in segment),
    "the disc wasn't changed",
  );
  assert.equal(progress.at(-1), 1, "the bar ends full");

  progress.length = 0;
  assert.equal((await run({})).type, "done");
  assert.deepEqual(progress, [], "a page from before the bar is sent none");
});
