import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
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

/**
 * The built worker's answer to a request, in a bare context: none of Node's globals, only
 * these of a browser worker's. `readable` is how much of the file the browser can read.
 */
async function answer(
  disc: Uint8Array,
  request: (iso: File) => Request,
  readable = disc.length,
  failure: Error = new DOMException("gone", "NotReadableError"),
  /** Filled with the progress it's sent. */
  progress: number[] = [],
): Promise<Response> {
  const code = await bundled("worker.ts");
  const iso = {
    size: disc.length,
    slice: (start: number, end: number) => ({ start, end }),
  } as unknown as File;

  let reply: (response: Response) => void;
  const replied = new Promise<Response>((resolve) => (reply = resolve));
  const self = {
    onmessage: null as ((event: { data: Request }) => void) | null,
    postMessage: (response: Response) => {
      if (response.type === "progress") progress.push(response.done);
      else if (response.type !== "log") reply(response);
    },
  };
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
      readAsArrayBuffer({ start, end }: { start: number; end: number }) {
        if (end > readable) throw failure;
        return new Uint8Array(disc.subarray(start, end)).buffer;
      }
    },
    DOMException,
    TextDecoder,
    TextEncoder,
    URL,
    console,
    setTimeout,
    clearTimeout,
  });
  self.onmessage!({ data: request(iso) });
  return replied;
}

// Catches what only the browser build can get wrong as it loads or runs. The fixture disc has
// none of the game's code, so Whetstone skips most mods on it.
test("the built worker loads and patches a disc without Node", async () => {
  const run = async (asks: { progress?: boolean }) => {
    const progress: number[] = [];
    const response = await answer(
      buildFixtureDisc(),
      (iso) => ({
        type: "run",
        iso,
        settings: defaultWhetstoneSettings(),
        options: {},
        ...asks,
      }),
      undefined,
      undefined,
      progress,
    );
    return { response, progress };
  };
  const { response, progress } = await run({ progress: true });
  assert.equal(response.type, "done", response.type === "error" ? response.message : "");
  assert.ok(
    response.type === "done" && response.segments?.some((segment) => "data" in segment),
    "the disc wasn't changed",
  );
  assert.equal(progress.at(-1), 1, "the bar ends full");

  const old = await run({});
  assert.equal(old.response.type, "done");
  assert.deepEqual(old.progress, [], "a page from before the bar is sent none");
});

test("the check tells a game it can't read or that's cut short from a file that isn't one", async () => {
  const disc = buildFixtureDisc();
  const says = async (bytes: Uint8Array, readable?: number) => {
    const response = await answer(bytes, (iso) => ({ type: "check", iso }), readable);
    return response.type === "error" ? response.message : response.type;
  };
  assert.equal(await says(disc), "checked");
  assert.match(await says(disc, 0), /couldn't be read/);
  // Its volume descriptor is there, the files it names aren't.
  assert.match(await says(disc.subarray(0, 17 * 2048)), /part of it is missing/);
  // Everything up to the middle of DATA.BIN, as from a copy that stopped.
  const { lba, size } = new Iso9660Reader({
    totalBytes: disc.length,
    read: (offset, length) => disc.subarray(offset, offset + length),
    close: () => {},
  }).stat("/PSP_GAME/USRDIR/DATA.BIN");
  assert.match(await says(disc.subarray(0, lba * 2048 + (size >> 1))), /part of it is missing/);
  // All there, but its root directory's records are junk: not a file to copy again.
  const junk = Buffer.from(disc);
  const root = junk.readUInt32LE(16 * 2048 + 158) * 2048;
  junk.fill(0xff, root, root + 2048);
  assert.match(await says(junk), /isn't a PSP game/);
  assert.match(await says(new Uint8Array(4096)), /isn't a PSP game/);
  assert.match(await says(new Uint8Array(40 * 2048)), /isn't a PSP game/);
});

// The shared code catches a failed read of the undo record as a damaged one, and a run could
// leave out what it couldn't read.
test("a Whetstone game the browser stops reading partway couldn't be read, not damaged", async () => {
  const disc = buildFixtureDisc();
  const made = await answer(disc, (iso) => ({
    type: "run",
    iso,
    settings: defaultWhetstoneSettings(),
    options: {},
  }));
  assert.ok(made.type === "done" && made.segments);
  const patched = Buffer.concat(
    made.segments.map((s) => {
      assert.ok(!("blob" in s));
      return "data" in s ? s.data : disc.subarray(s.start, s.end);
    }),
  );
  const check = (readable: number) => answer(patched, (iso) => ({ type: "check", iso }), readable);
  const whole = await check(patched.length);
  assert.ok(whole.type === "checked" && whole.previous, "the disc isn't one to update");
  const partly = await check(patched.length - 1);
  assert.equal(partly.type, "error");
  assert.ok(partly.type === "error" && /couldn't be read/.test(partly.message));
  assert.match(partly.detail ?? "", /NotReadableError/);
  // Out of memory, which copying the game again wouldn't help.
  const full = await answer(
    patched,
    (iso) => ({ type: "check", iso }),
    patched.length - 1,
    new RangeError("Array buffer allocation failed"),
  );
  assert.ok(full.type === "error" && /Array buffer allocation failed/.test(full.message));
});
