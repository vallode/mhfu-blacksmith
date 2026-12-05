import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { defaultWhetstoneSettings } from "whetstone/src/settings.js";
import { buildFixtureDisc } from "whetstone/test/fixtures.js";
import { shimmed } from "../bundle.js";
import type { Request, Response } from "../protocol.js";

// Catches what only the browser build can get wrong, such as shared code reading a file the
// fs shim doesn't have, as it loads or as it runs.
test("the built worker loads and patches a disc without Node", async () => {
  const bundle = await build({
    ...shimmed,
    entryPoints: [fileURLToPath(new URL("../worker.ts", import.meta.url))],
    write: false,
    logLevel: "silent",
  });
  const disc = buildFixtureDisc();
  const iso = {
    size: disc.length,
    slice: (start: number, end: number) => new Uint8Array(disc.subarray(start, end)).buffer,
  } as unknown as File;

  let reply: (response: Response) => void;
  const replied = new Promise<Response>((resolve) => (reply = resolve));
  const self = {
    onmessage: null as ((event: { data: Request }) => void) | null,
    postMessage: (response: Response) => {
      if (response.type !== "log") reply(response);
    },
  };
  // A bare context: none of Node's globals, only these of a browser worker's.
  vm.runInNewContext(bundle.outputFiles[0]!.text, {
    self,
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

  self.onmessage!({
    data: { type: "run", iso, settings: defaultWhetstoneSettings(), options: {} },
  });
  const response = await replied;
  assert.equal(response.type, "done", response.type === "error" ? response.message : "");
});
