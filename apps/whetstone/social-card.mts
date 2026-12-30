/**
 * Draws the link-preview pictures (Discord, Bluesky, Slack, …), 1200×630:
 *
 * - social-card.png: the one the pages show (head.html).
 * - release-card.jpg: the picture behind each release's own card, which
 *   build.mjs puts the release's version, day and counts on (release-card.ts).
 *
 * Both are Pokke Village at night (social-card-night.webp: PPSSPP at 4x on a
 * disc with Whetstone's defaults, brightened), under the game's gold chain.
 * They're drawn by the built page itself, with its font and design tokens and
 * the card's markup in place of the page's. Rerun it after changing that look
 * or the wording below, and commit the pictures. Needs Playwright's Chromium
 * (CHROMIUM picks another build of it).
 *
 *   pnpm social-card
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sprite } from "./html.js";

const web = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(web, "dist");
execFileSync(process.execPath, ["--import", "tsx", path.join(web, "build.mjs")], {
  stdio: "inherit",
});

/** What the card lists along its foot, each with its sprite. */
const FEATURES: { icon: string; tint?: string; name: string }[] = [
  { icon: "coin", tint: "gem-yellow", name: "Perks" },
  { icon: "crown-gold", name: "Challenges" },
  { icon: "helmet", tint: "gem-cyan", name: "Expanded Online" },
  { icon: "sac", tint: "gem-orange", name: "QoL" },
];

const CARDS: Record<string, string> = {
  "social-card.png": `
<div class="card">
  <div class="lit"></div>
  <div class="title">
    <img src="images/whetstone.png" alt="" />
    <p>A Monster Hunter Freedom Unite overhaul</p>
  </div>
  <ul class="foot">
    ${FEATURES.map(({ icon, tint, name }) => `<li>${sprite(icon, tint)}${name}</li>`).join("")}
  </ul>
</div>`,
  "release-card.jpg": `
<div class="card">
  <div class="lit release"></div>
  <div class="title release"><img src="images/whetstone.png" alt="" /></div>
  <div class="foot"></div>
</div>`,
};

const STYLE = `
body { padding: 0; overflow: hidden; }
.card { position: fixed; inset: 0; overflow: hidden; }
.card::before {
  content: ""; position: absolute; inset: -50px 0 0; filter: brightness(1.5) saturate(1.3);
  background: url(night.webp) center top / 1200px auto no-repeat;
}
.lit {
  position: absolute; inset: 0;
  background:
    linear-gradient(transparent 70%, rgb(5 8 20 / 0.5) 86%),
    radial-gradient(ellipse 760px 170px at 50% 31%, rgb(5 8 24 / 0.6) 30%, transparent);
}
.lit.release {
  background:
    linear-gradient(rgb(5 8 22 / 0.35), rgb(5 8 22 / 0.35)),
    radial-gradient(ellipse 760px 260px at 50% 36%, rgb(5 8 24 / 0.75) 40%, transparent);
}
.card img { display: block; max-width: none; height: auto; image-rendering: pixelated; filter: drop-shadow(0 4px 0 rgb(0 0 0 / 0.7)); }
.card p { margin: 0; line-height: 1.2; white-space: nowrap; color: #efe9cb; text-shadow: 3px 3px 0 black; }
.title { position: absolute; inset: 104px 0 auto; display: flex; flex-direction: column; align-items: center; gap: 18px; }
.title img { width: 1120px; }
.title.release { top: 48px; }
.title.release img { width: 720px; }
.title p { font-size: 40px; }
.foot {
  position: absolute; inset: auto 0 0; height: 92px; margin: 0; padding: 12px 48px 0; list-style: none;
  display: flex; align-items: center; justify-content: space-between;
  background: var(--image-divider-tile) center top / 32px 16px repeat-x, rgb(8 11 22 / 0.88); image-rendering: pixelated;
}
.foot li {
  display: flex; align-items: center; gap: 14px; font-size: 34px; white-space: nowrap; color: white;
  text-shadow: 3px 3px 0 black;
}
.foot .icon { width: 48px; height: 48px; }
`;

const types: Record<string, string> = {
  ".html": "text/html",
  ".css": "text/css",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};
const server = http.createServer((req, res) => {
  const asked = path.normalize(new URL(req.url ?? "/", "http://x").pathname);
  const file =
    asked === "/night.webp"
      ? path.join(web, "social-card-night.webp")
      : path.join(dist, asked.replace(/^\/$/, "/index.html"));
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
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  // Only the page's look is wanted, not the app.
  await page.route("**/*.js", (route: { abort(): Promise<void> }) => route.abort());
  for (const [file, card] of Object.entries(CARDS)) {
    await page.goto(url);
    await page.evaluate(
      ({ card, style }: { card: string; style: string }) => {
        document.body.innerHTML = card;
        // A constructed sheet, as the page's Content-Security-Policy refuses a <style>.
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(style);
        document.adoptedStyleSheets = [sheet];
      },
      { card, style: STYLE },
    );
    // The pictures are CSS backgrounds, so wait for the network rather than the <img>.
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: path.join(web, file),
      ...(file.endsWith(".jpg") ? { type: "jpeg", quality: 90 } : {}),
    });
    console.log(`Wrote ${file}`);
  }
} finally {
  await browser.close();
  server.close();
}
