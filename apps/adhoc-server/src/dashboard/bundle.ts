/** Bundles the dashboard's script for the browser. Never in a release: script.ts has it only from source. */
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";

export function bundleScript(): string {
  const { outputFiles } = buildSync({
    entryPoints: [fileURLToPath(new URL("client.ts", import.meta.url))],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2017",
    write: false,
    logLevel: "warning",
  });
  return outputFiles[0]!.text;
}
