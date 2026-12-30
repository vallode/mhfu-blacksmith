import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import { defaultWhetstoneSettings } from "whetstone/src/settings.js";
import { WHETSTONE_VERSION } from "whetstone/src/version.js";
import { buildFixtureDisc } from "whetstone/test/fixtures.js";
import { PastEndError } from "../block-cache.js";
import { shimmed } from "../bundle.js";
import { isDiscFormatError } from "../check-error.js";
import type { Request, Response } from "../protocol.js";
import { fakeStorage } from "./fake-storage.js";

/** The scripts bundled so far: each test loads the same few. */
const scripts = new Map<string, Promise<string>>();

/** A script as the build bundles it, unminified. `entry` is relative to the app. */
function bundled(entry: string, globalName?: string): Promise<string> {
  const made = scripts.get(entry) ?? bundle(entry, globalName);
  scripts.set(entry, made);
  return made;
}

async function bundle(entry: string, globalName?: string): Promise<string> {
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
  const code = await bundled("worker-run.ts");
  assert.doesNotMatch(await bundled("worker.ts"), /readFileSync/, "the check reads a file");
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

const ASSET_FETCH = async (url: string) => {
  // The worker fetches the build's cover art and night music, which build.mjs copies from the package.
  const asset = { "images/ICON0.PNG": "ICON0.PNG", "audio/pokke-night.at3": "pokke-night.at3" }[
    url
  ];
  assert.ok(asset, url);
  const file = readFileSync(new URL(import.meta.resolve(`whetstone/assets/${asset}`)));
  return { ok: true, arrayBuffer: async () => new Uint8Array(file).buffer };
};

/**
 * The built worker in a bare context: none of Node's globals, only these of a browser worker's.
 * `readable` is how much of the file the browser can read.
 */
async function harness(
  disc: Uint8Array,
  options: {
    readable?: number;
    failure?: Error;
    /** Filled with the progress it's sent. */
    progress?: number[];
    fetch?: (url: string) => Promise<unknown>;
    /** Whether worker-run.js can be fetched, asked each time. */
    online?: () => boolean;
    /** The release worker-run.js is of, if not worker.js's. */
    release?: string;
    /** Whether an answer can be sent, asked for each. */
    sendable?: (response: Response) => boolean;
    /** Its private storage. With one, it has no room for Blobs. */
    navigator?: object;
  } = {},
) {
  const {
    readable = disc.length,
    failure = new DOMException("gone", "NotReadableError"),
    progress = [],
    fetch = ASSET_FETCH,
    online = () => true,
    release,
    sendable = () => true,
    navigator,
  } = options;
  const code = await bundled("worker.ts");
  const runCode = await bundled("worker-run.ts");
  /** The scripts it has loaded after its own. */
  const loaded: string[] = [];
  const iso = {
    size: disc.length,
    slice: (start: number, end: number) => ({ start, end }),
  } as unknown as File;

  let reply: ((response: Response) => void) | null = null;
  const self = {
    onmessage: null as ((event: { data: Request }) => void) | null,
    postMessage: (response: Response) => {
      if (!sendable(response)) throw new DOMException("out of memory", "DataCloneError");
      if (response.type === "progress") progress.push(response.done);
      else if (response.type !== "log") {
        const resolve = reply;
        reply = null;
        resolve?.(response);
      }
    },
    importScripts: (url: string) => {
      assert.equal(url, "worker-run.js");
      if (!online()) throw new DOMException("The script failed to load.", "NetworkError");
      loaded.push(url);
      vm.runInContext(runCode, context);
      if (release) vm.runInContext(`self.whetstoneRun.version = "${release}"`, context);
    },
  };
  const context = vm.createContext({
    self,
    fetch,
    FileReaderSync: class {
      readAsArrayBuffer(blob: Blob | { start: number; end: number }) {
        if (blob instanceof Blob) {
          if (navigator) throw new DOMException("dropped", "NotReadableError");
          return new ArrayBuffer(1);
        }
        const { start, end } = blob;
        if (end > readable) throw failure;
        return new Uint8Array(disc.subarray(start, end)).buffer;
      }
    },
    Blob,
    navigator,
    crypto,
    DOMException,
    TextDecoder,
    TextEncoder,
    URL,
    btoa,
    atob,
    console,
    setTimeout,
    clearTimeout,
  });
  vm.runInContext(code, context);
  return {
    iso,
    loaded,
    ask(request: Request): Promise<Response> {
      const answered = new Promise<Response>((resolve) => (reply = resolve));
      self.onmessage!({ data: request });
      return answered;
    },
  };
}

/** The built worker's answer to one request. */
async function answer(
  disc: Uint8Array,
  request: (iso: File) => Request,
  readable?: number,
  failure?: Error,
  progress: number[] = [],
): Promise<Response> {
  const worker = await harness(disc, { readable, failure, progress });
  return worker.ask(request(worker.iso));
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
    response.type === "done" && response.segments?.some((segment) => "blob" in segment),
    "the disc wasn't changed",
  );
  assert.equal(progress.at(-1), 1, "the bar ends full");

  const old = await run({});
  assert.equal(old.response.type, "done");
  assert.deepEqual(old.progress, [], "a page from before the bar is sent none");
});

test("the check needs none of the patcher, which is loaded once it has answered", async () => {
  // Some 150 KB. More is an import that brought the mods, the blob or the item data along.
  const size = (await bundled("worker.ts")).length;
  assert.ok(size < 400_000, `worker.js has ${size} bytes before it's minified`);

  let online = false;
  const worker = await harness(buildFixtureDisc(), { online: () => online });
  const check = async () => {
    const { type } = await worker.ask({ type: "check", iso: worker.iso });
    assert.equal(type, "checked");
  };
  const run = () =>
    worker.ask({
      type: "run",
      iso: worker.iso,
      settings: defaultWhetstoneSettings(),
      options: {},
    });
  assert.equal((await worker.ask({ type: "release" })).type, "released");
  await check();
  assert.deepEqual(worker.loaded, [], "a check is answered even if it can't be loaded");

  const offline = await run();
  assert.ok(offline.type === "error" && /Couldn't load the patcher/.test(offline.message));
  online = true;
  assert.equal((await run()).type, "done", "a load that failed is tried again");
  await check();
  assert.equal((await run()).type, "done");
  assert.deepEqual(worker.loaded, ["worker-run.js"]);

  const ready = await harness(buildFixtureDisc());
  await ready.ask({ type: "check", iso: ready.iso });
  assert.deepEqual(ready.loaded, ["worker-run.js"], "it's there before the first run");
});

test("a patcher of another release than the page's is refused", async () => {
  const run = async (release?: string, version?: string) => {
    const worker = await harness(buildFixtureDisc(), { release });
    assert.equal((await worker.ask({ type: "check", iso: worker.iso })).type, "checked");
    const made = await worker.ask({
      type: "run",
      iso: worker.iso,
      settings: defaultWhetstoneSettings(),
      options: {},
      ...(version && { version }),
    });
    return made.type === "error" ? made.message : made.type;
  };
  const newer = "2099.01.01";
  assert.equal(await run(undefined, WHETSTONE_VERSION), "done");
  assert.match(await run(newer, WHETSTONE_VERSION), /has been updated\. Reload/);
  // The page is the older one: both scripts are of a release since.
  assert.match(await run(undefined, "2026.01.01"), /has been updated\. Reload/);
  // One that doesn't say goes by the check's script.
  assert.match(await run(newer), /has been updated\. Reload/);
});

test("an answer the browser can't send is an error, not silence", async () => {
  const worker = await harness(buildFixtureDisc(), { sendable: (r) => r.type === "error" });
  const response = await worker.ask({ type: "check", iso: worker.iso });
  assert.ok(response.type === "error" && /out of memory/.test(response.message));
});

test("the check tells a game it can't read or that's cut short from a file that isn't one", async () => {
  const disc = buildFixtureDisc();
  const says = async (bytes: Uint8Array, readable?: number, failure?: Error) => {
    const response = await answer(bytes, (iso) => ({ type: "check", iso }), readable, failure);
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
  // Out of memory or an internal bug isn't reported as "This isn't a PSP game".
  assert.match(
    await says(disc, 4096, new RangeError("Array buffer allocation failed")),
    /Array buffer allocation failed/,
  );
  assert.match(await says(disc, 4096, new TypeError("internal worker bug")), /internal worker bug/);
});

test("only non-ISO format errors are blamed on the user's file", () => {
  for (const error of [
    new PastEndError("read past the end"),
    new Error("Not an ISO 9660 image (bad primary volume descriptor)"),
    new Error("Missing root directory record in PVD"),
    new Error('Path not found in ISO: /PSP_GAME/PARAM.SFO (missing segment "PSP_GAME")'),
    new Error("Not a PARAM.SFO file (bad magic)"),
    new Error("/PSP_GAME is a file, not a directory"),
    new Error("/PSP_GAME/USRDIR is a directory, not a file"),
    new Error('Path segment "x" in /a is not a directory'),
    new RangeError(
      'The value of "offset" is out of range. It must be >= 0 and <= 2044. Received 2050',
    ),
    new RangeError("Attempt to access memory outside buffer bounds"),
    new RangeError("Trying to access beyond buffer length"),
  ]) {
    assert.ok(isDiscFormatError(error), error.message);
  }
  for (const error of [
    new RangeError("Array buffer allocation failed"),
    new RangeError("Invalid typed array length: -1"),
    new TypeError("pvd.readUInt8 is not a function"),
    new Error("unexpected internal failure"),
    "boom",
    null,
  ]) {
    assert.equal(isDiscFormatError(error), false, String(error));
  }
});

test("the worker fetches both assets in parallel and keeps them for later runs", async () => {
  const disc = buildFixtureDisc();
  let calls = 0;
  let parallel = false;
  const worker = await harness(disc, {
    fetch: async (url: string) => {
      calls++;
      if (calls === 1) {
        await Promise.resolve();
        parallel = calls > 1;
      }
      return ASSET_FETCH(url);
    },
  });
  const run = () =>
    worker.ask({
      type: "run",
      iso: worker.iso,
      settings: defaultWhetstoneSettings(),
      options: {},
    });
  const first = await run();
  assert.equal(first.type, "done");
  assert.ok(parallel, "both assets were requested before waiting on either");
  assert.equal(calls, 2);
  const second = await run();
  assert.equal(second.type, "done");
  assert.equal(calls, 2, "assets were kept between runs");
});

test("a failed asset fetch isn't cached, so a later run can try again", async () => {
  const disc = buildFixtureDisc();
  let calls = 0;
  let fail = true;
  const worker = await harness(disc, {
    fetch: async (url: string) => {
      calls++;
      if (fail && url === "images/ICON0.PNG") {
        fail = false;
        return { ok: false };
      }
      return ASSET_FETCH(url);
    },
  });
  const run = () =>
    worker.ask({
      type: "run",
      iso: worker.iso,
      settings: defaultWhetstoneSettings(),
      options: {},
    });
  const first = await run();
  assert.equal(first.type, "error");
  assert.ok(first.type === "error" && /cover art/.test(first.message));
  const second = await run();
  assert.equal(second.type, "done");
  assert.equal(calls, 4, "both assets were fetched again after the failed run");
});

test("a disc the browser has no Blobs for goes in a file, held until it's released", async () => {
  const { navigator, files, held } = fakeStorage();
  const worker = await harness(buildFixtureDisc(), { navigator });
  const made = await worker.ask({
    type: "run",
    iso: worker.iso,
    settings: defaultWhetstoneSettings(),
    options: {},
  });
  assert.ok(made.type === "done" && made.file);
  assert.deepEqual([...files.keys()], [made.file]);
  assert.deepEqual(held, [{ name: made.file }]);
  assert.equal((await worker.ask({ type: "release" })).type, "released");
  await new Promise((done) => setTimeout(done));
  assert.deepEqual(held, []);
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
    await Promise.all(
      made.segments.map(async (s) =>
        "blob" in s ? new Uint8Array(await s.blob.arrayBuffer()) : disc.subarray(s.start, s.end),
      ),
    ),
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
