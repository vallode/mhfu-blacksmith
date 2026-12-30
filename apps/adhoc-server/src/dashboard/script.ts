/**
 * The dashboard's script, as the page has it inlined. The server's bundle
 * (scripts/build.ts) has it written in as DASHBOARD_SCRIPT, and leaves
 * bundle.ts, and esbuild with it, out; run from source (tsx: the tests,
 * `pnpm start`), it's bundled as this module loads.
 */
declare const DASHBOARD_SCRIPT: string | undefined;

export const SCRIPT: string =
  typeof DASHBOARD_SCRIPT === "string"
    ? DASHBOARD_SCRIPT
    : (await import("./bundle.js")).bundleScript();
