/**
 * Bundles the server into one file, dist/server.mjs, which is all a release
 * ships (deploy/receive.sh). The dashboard's look (src/look.ts) is read from
 * the sites' files here and written in as DASHBOARD_LOOK, and the quests' names
 * (src/quest-names.ts) from data/ as QUEST_NAMES, so the bundle reads nothing
 * from them as it runs.
 *
 *   pnpm build
 *
 * The handover tests bundle releases with the same options (BUNDLE).
 */
import { build, type BuildOptions } from "esbuild";
import { realpathSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { siteLook } from "../src/look.js";
import { dataQuestNames } from "../src/quest-names.js";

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
    QUEST_NAMES: JSON.stringify(dataQuestNames()),
  },
  logLevel: "warning",
} satisfies BuildOptions;

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await build(BUNDLE);
}
