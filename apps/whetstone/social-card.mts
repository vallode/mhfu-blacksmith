/**
 * Renders social-card.png, the 1200×630 picture link previews (Discord,
 * Bluesky, Slack, …) show for the app; every page points og:image at it
 * (head.html) and build.mjs copies it into dist/. It's drawn by the built
 * page itself, its background, font, design tokens and teal frame, with the
 * card's markup in place of the page's, so it follows the site's look. Rerun
 * it after changing that look or the wording below, and commit the PNG.
 * Needs Playwright's Chromium.
 *
 *   pnpm social-card
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const web = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(web, "dist");
const out = path.join(web, "social-card.png");
execFileSync(process.execPath, ["--import", "tsx", path.join(web, "build.mjs")], {
  stdio: "inherit",
});

/**
 * A few of the about page's features (index.html), each with its group's
 * sprite, in two rows of three. `scale` shrinks a sprite that fills more of its
 * square than the rest.
 */
const FEATURES: { icon: string; tint?: string; scale?: number; name: string }[] = [
  { icon: "binoculars", tint: "gem-cyan", name: "Camera" },
  { icon: "fluid", tint: "gem-red", name: "HUD" },
  { icon: "sac", tint: "gem-orange", name: "QoL" },
  { icon: "coin", tint: "gem-yellow", name: "Guild perks" },
  { icon: "monsters/rathalos", name: "Aggressive monsters" },
  { icon: "star", tint: "gem-yellow", scale: 0.7, name: "More!" },
];

const CARD = `
<div class="card">
  <h1 class="masthead-title card-title">
    <img class="logomark" src="images/whetstone-icon.png" alt="" />
    <img class="wordmark" src="images/whetstone.png" alt="Whetstone" />
  </h1>
  <p class="card-sub">A Monster Hunter Freedom Unite overhaul mod</p>
  <hr class="divider card-divider" />
  <div class="frame card-frame">
    <ul class="card-features">
      ${FEATURES.map(
        ({ icon, tint, scale, name }) =>
          `<li><span class="icon" style="--icon: url(images/${icon}.png)` +
          (tint ? `; --tint: var(--color-${tint})` : "") +
          (scale ? `; scale: ${scale}` : "") +
          `"></span>${name}</li>`,
      ).join("")}
    </ul>
  </div>
  <p class="card-credit">with &lt;3 by Vallode</p>
</div>`;

const STYLE = `
body { padding: 0; overflow: hidden; }
body::before { background-color: #1b2016; }
.card {
  position: fixed; inset: 0; display: flex; flex-direction: column; align-items: center;
  justify-content: center; padding-bottom: 6px; background: rgb(0 0 0 / 0.3);
}
.card-title { margin: 0; display: flex; align-items: center; gap: 26px; }
.card-title .logomark { width: 68px; height: 68px; image-rendering: pixelated; }
.card-title .wordmark { width: 784px; height: auto; max-width: none; image-rendering: pixelated; }
.card-sub {
  margin: 14px 0 0; font-size: 30px; color: var(--color-parchment);
  text-shadow: 0.25rem 0.25rem 0 black;
}
.card-divider { margin: 28px calc(50% - 50vw) 0; }
.card-frame {
  width: 1100px; max-width: none; margin-top: 30px; padding: 28px 30px;
  display: flex; flex-direction: column; align-items: center;
}
.card-features {
  display: grid; grid-template-columns: repeat(3, auto); column-gap: 64px; row-gap: 18px;
  margin: 0; padding: 0; list-style: none; white-space: nowrap;
}
.card-features li {
  display: flex; align-items: center; gap: 14px; font-size: 28px; color: var(--color-parchment);
  text-shadow: 0.15rem 0.15rem 0 black;
}
.card-credit {
  position: absolute; right: 28px; bottom: 20px; margin: 0; font-size: 20px;
  color: var(--color-parchment); text-shadow: 0.15rem 0.15rem 0 black;
}
.card-features .icon { width: 56px; height: 56px; }
`;

const types: Record<string, string> = {
  ".html": "text/html",
  ".css": "text/css",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};
const server = http.createServer((req, res) => {
  const file = path.join(
    dist,
    path.normalize(new URL(req.url ?? "/", "http://x").pathname).replace(/^\/$/, "/index.html"),
  );
  try {
    const body = readFileSync(file);
    res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;

const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  // Only the page's look is wanted, not the app.
  await page.route("**/*.js", (route: { abort(): Promise<void> }) => route.abort());
  await page.goto(url);
  await page.evaluate(
    ({ card, style }: { card: string; style: string }) => {
      document.body.innerHTML = card;
      const sheet = document.createElement("style");
      sheet.textContent = style;
      document.head.append(sheet);
    },
    { card: CARD, style: STYLE },
  );
  // The sprites are CSS backgrounds, so wait for the network rather than the <img>.
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: out });
  console.log(`Wrote ${path.relative(process.cwd(), out)}`);
} finally {
  await browser.close();
  server.close();
}
