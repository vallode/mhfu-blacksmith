/**
 * Bundles the server into one file, dist/server.mjs, which is all a release
 * ships (deploy/receive.sh). The dashboard's look (src/look.ts), its script
 * (src/dashboard/, bundled for the browser) and the game's names
 * (src/labels.ts) are made from the repo's files here and written in as
 * DASHBOARD_LOOK, DASHBOARD_SCRIPT and GAME_LABELS, so the bundle reads
 * nothing from them as it runs.
 *
 *   pnpm build
 *
 * The handover tests bundle releases with the same options (BUNDLE).
 */
import { build, type BuildOptions } from "esbuild";
import { realpathSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bundleScript } from "../src/dashboard/bundle.js";
import { gameLabels } from "../src/labels.js";
import { siteLook } from "../src/look.js";

const app = fileURLToPath(new URL("..", import.meta.url));

/** How a release is bundled. */
export const BUNDLE = {
  entryPoints: [app + "src/server.ts"],
  bundle: true,
  platform: "node",
  target: "node26",
  format: "esm",
  outfile: app + "dist/server.mjs",
  define: {
    DASHBOARD_LOOK: JSON.stringify(siteLook()),
    DASHBOARD_SCRIPT: JSON.stringify(bundleScript()),
    GAME_LABELS: JSON.stringify(gameLabels()),
  },
  logLevel: "warning",
} satisfies BuildOptions;

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await build(BUNDLE);
}
