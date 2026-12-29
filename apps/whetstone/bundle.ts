/**
 * How esbuild bundles the shared code for the browser: Node-only modules are
 * swapped for the versions in shims/. build.mjs builds with it, and the tests
 * load the worker bundled the same way.
 */
import type { BuildOptions } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const web = path.dirname(fileURLToPath(import.meta.url));
const shim = (name: string) => path.join(web, "shims", name);

/** Browser bundle options for the UI page (`app.ts`), which needs no `Buffer` polyfill. */
export const appBundle = {
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  // The shared code finds its vendored files relative to its own module; any path will do,
  // since the fs shim serves them by name.
  define: { "import.meta.url": JSON.stringify("file:///whetstone/bundle.js") },
  alias: {
    "node:crypto": shim("crypto.ts"),
    "node:fs": shim("fs.ts"),
    "node:path": shim("path.ts"),
    "node:url": shim("url.ts"),
  },
  loader: { ".csv": "text" },
} satisfies BuildOptions;

/** Worker bundle options: adds the `Buffer` global polyfill used by the patcher. */
export const shimmed = {
  ...appBundle,
  inject: [shim("buffer-global.ts")],
} satisfies BuildOptions;
