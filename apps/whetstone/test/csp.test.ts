/** The built pages against their Content-Security-Policy: one hashed stylesheet, no inline styles. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { patchNotesHtml } from "../patch-notes.js";
import { pactsHtml } from "../pacts.js";
import { perksHtml } from "../perks.js";
import { roadmapHtml } from "../roadmap.js";
import { sprite } from "../html.js";
import { FEATURES } from "../social-card-features.js";
import { RELEASES } from "whetstone/src/releases.js";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = mkdtempSync(path.join(tmpdir(), "whetstone-web-"));
after(() => rmSync(dist, { recursive: true, force: true }));
const read = (file: string) => readFileSync(path.join(dist, file), "utf8");

let pages: string[];
let stylesheets: string[];
before(() => {
  execFileSync(process.execPath, ["--import", "tsx", path.join(web, "build.mjs")], {
    cwd: web,
    env: { ...process.env, DIST_DIR: dist },
  });
  const files = readdirSync(dist);
  pages = files.filter((file) => file.endsWith(".html"));
  stylesheets = files.filter((file) => file.endsWith(".css"));
});

test("the stylesheet is one file, named by a hash of its content and cached for good", () => {
  assert.equal(stylesheets.length, 1);
  const hash = createHash("sha256").update(read(stylesheets[0]!)).digest("hex").slice(0, 8);
  assert.equal(stylesheets[0], `style.${hash}.css`);
  assert.match(read("_headers"), /^\/style\.\*\n {2}Cache-Control: .*immutable$/m);
});

test("every page links the stylesheet, under a policy that allows no inline styles", () => {
  assert.ok(pages.includes("build.html"));
  for (const page of pages) {
    const html = read(page).replace(/<!--[\s\S]*?-->/g, "");
    assert.ok(html.includes(`<link rel="stylesheet" href="${stylesheets[0]}" />`), page);
    assert.match(html, /; style-src 'self';/, page);
    assert.doesNotMatch(html, /unsafe-inline/, page);
    assert.doesNotMatch(html, /<style[\s>]/, page);
    assert.doesNotMatch(html, /\sstyle\s*=/, page);
  }
});

test("every icon written into a page or the social card has a rule for its sprite and its tint", () => {
  const css = read(stylesheets[0]!);
  const html = [
    ...pages.map(read),
    pactsHtml(),
    perksHtml(),
    roadmapHtml(),
    patchNotesHtml(RELEASES),
    ...FEATURES.map(({ icon, tint }) => sprite(icon, tint)),
  ].join("\n");
  const classes = new Set(html.match(/(?<=[ "])(?:sprite|tint)-[\w-]+(?=[ "])/g));
  assert.ok(classes.size > 0);
  for (const name of classes) assert.match(css, new RegExp(`\\.${name} \\{`), name);
});
