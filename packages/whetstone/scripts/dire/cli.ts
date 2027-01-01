// The Dire monsters' scars: docs/dire.md.
//
//   pnpm --filter whetstone dire build               writes src/dire-data.ts
//   pnpm --filter whetstone dire preview <folder>    pictures of each, without the game
//
// They read the unpacked disc (`pnpm link:cache`).
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { encodePng } from "mhfu-extract/src/models/png.js";
import { build } from "./data.js";
import { draw, loadBody, type V3 } from "./render.js";
import { SKINS } from "./skins.js";

function preview(folder: string) {
  mkdirSync(folder, { recursive: true });
  const size = { width: 900, height: 640 };
  for (const { em, name, scar } of SKINS) {
    const body = loadBody(`em${em}`);
    scar(body);
    const shown = body.triangles.filter((t) => !t.hidden).flatMap((t) => t.p);
    const [low, high] = [Math.min, Math.max].map((f) => [0, 1, 2].map((k) => shown.reduce((m, p) => f(m, p[k]!), shown[0]![k]!)) as V3) as [V3, V3]; // prettier-ignore
    const to = low.map((c, k) => (c + high[k]!) / 2) as V3;
    const head: V3 = [0, to[1] + 60, high[2] - 90];
    const views: [string, V3, V3, number][] = [
      ["above", [0, 1000, -300], to, (high[2] - low[2]) * 0.4],
      ["left", [900, 250, 1000], head, 130],
      ["right", [-900, 250, 1000], head, 130],
    ];
    for (const [view, from, at, span] of views)
      writeFileSync(
        path.join(folder, `${name}-${view}.png`),
        encodePng(size.width, size.height, draw(body, { from, to: at, span, ...size })),
      );
  }
}

const [command, folder] = process.argv.slice(2);
if (command === "build") build();
else if (command === "preview" && folder) preview(folder);
else {
  console.error("dire build | dire preview <folder>");
  process.exitCode = 1;
}
