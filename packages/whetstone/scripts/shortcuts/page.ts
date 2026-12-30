/** The viewer as one HTML file, with the areas in it: game data, so it's never committed. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { cachePaths } from "mhfu-extract/src/cli/paths.js";
import { SHORTCUTS } from "../../src/patches/shortcuts.js";
import { readOptions } from "./options.js";
import type { PageData } from "./page/data.js";

const here = (file: string) => fileURLToPath(new URL(`page/${file}`, import.meta.url));

export async function makePage(served: boolean): Promise<string> {
  const script = await build({
    stdin: {
      contents: `import { Buffer } from "buffer/"; globalThis.Buffer = Buffer; await import("./app.ts");`,
      resolveDir: here("."),
    },
    bundle: true,
    minify: true,
    format: "esm",
    write: false,
  });
  const { ends, stages } = SHORTCUTS[0]!;
  const packs = stages.flat().map((stage) => {
    const file = path.join(
      cachePaths().unpacked,
      `data-bin/stage/st${String(stage).padStart(3, "0")}.pac`,
    );
    if (!existsSync(file)) throw new Error("No unpacked disc: run pnpm link:cache.");
    return gzipSync(readFileSync(file), { level: 9 }).toString("base64");
  });
  const data: PageData = { served, ends, options: readOptions(), packs };
  return readFileSync(here("page.html"), "utf8")
    .replace("@@DATA@@", () => JSON.stringify(data).replaceAll("<", "\\u003c"))
    .replace("@@JS@@", () => script.outputFiles[0]!.text.replaceAll("</script", "<\\/script"));
}
