/**
 * Builds the Whetstone web app into dist/: its pages (index.html, the about
 * page; faq.html; patch-notes.html, the releases' notes, from whetstone's
 * RELEASES; roadmap.html, from roadmap.ts; and build.html, the builder), each with style.css inlined,
 * the builder's app.js and worker.js, and the few images and the font it
 * shares with the MHFU Blacksmith site. The masthead's wordmark
 * (whetstone.png) spells WHETSTONE from the game's title-screen alphabet, and
 * its logomark (whetstone-icon.png) is the game's Whetstone item sprite in the
 * item's yellow, with the letters' shadow; the favicons are the logomark too. Node-only modules the shared code
 * imports are swapped for the browser versions in shims/ (bundle.ts).
 *
 * The look comes from the site (apps/blacksmith): its design tokens (the
 * `@theme` block) and its in-game frames are read from its
 * src/app/globals.css, and its sprites and font are copied from its public/,
 * so the two stay in step.
 *
 *   pnpm build
 *
 * The link-preview tags need absolute URLs, so `%SITE_URL%` in the pages is
 * filled in, and the picture they show (social-card.png, drawn by
 * social-card.mts) is copied in.
 *
 * It imports TypeScript (whetstone), so it runs under tsx:
 * `node --import tsx build.mjs`.
 */
import { build } from "esbuild";
import postcss from "postcss";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RELEASES } from "whetstone/src/releases.ts";
import { shimmed } from "./bundle.ts";
import { patchNoteReleases, patchNotesHtml, releasePage, releaseTitleHtml } from "./patch-notes.ts";
import { roadmapHtml, roadmapUpdatedHtml } from "./roadmap.ts";

const web = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(web, "..", "blacksmith");
const dist = path.join(web, "dist");

mkdirSync(dist, { recursive: true });
await build({
  entryPoints: { app: path.join(web, "app.ts"), worker: path.join(web, "worker.ts") },
  outdir: dist,
  ...shimmed,
  minify: true,
  sourcemap: true,
  legalComments: "linked",
  logLevel: "warning",
});

// ---------------------------------------------------------------- the site's look

// Parsed rather than pattern-matched, so the file's formatting doesn't matter.
const globals = postcss.parse(readFileSync(path.join(site, "src", "app", "globals.css"), "utf8"));

/** The site's design tokens: every custom property declared directly in its `@theme` block. */
function siteTokens() {
  let theme;
  globals.walkAtRules("theme", (rule) => {
    theme = rule;
  });
  if (!theme) throw new Error("Couldn't find the @theme block in globals.css");
  const tokens = (theme.nodes ?? [])
    .filter((node) => node.type === "decl" && node.prop.startsWith("--"))
    .map((decl) => `${decl.prop}: ${decl.value};`);
  if (!tokens.some((t) => t.startsWith("--color-stat:"))) {
    throw new Error("The @theme block in globals.css has no colour tokens");
  }
  return tokens;
}

/** The image of one of the site's `@utility` rules (its in-game frames). */
function utilityImage(name) {
  let url;
  globals.walkAtRules("utility", (rule) => {
    if (rule.params.trim() !== name) return;
    rule.walkDecls((decl) => {
      url ??= decl.value.match(/url\(\s*["']?(data:image\/png;base64,[^"')]+)/)?.[1];
    });
  });
  if (!url) throw new Error(`Couldn't find the image of @utility ${name} in globals.css`);
  return url;
}

const images = {
  "--image-card-frame": utilityImage("card-frame"),
  "--image-card-frame-teal": utilityImage("card-frame-teal"),
};
const rootRule = [
  ":root {",
  ...siteTokens().map((t) => `  ${t}`),
  ...Object.entries(images).map(([name, url]) => `  ${name}: url("${url}");`),
  "}",
].join("\n");

// ---------------------------------------------------------------- the pages

/**
 * Where the pages are served, for their link-preview tags, which need
 * absolute URLs. SITE_URL overrides it for a build served elsewhere (a
 * preview), so its link previews show that build's card.
 */
const siteUrl = (process.env.SITE_URL || "https://whetstone.vallode.com").replace(/\/$/, "");

/**
 * Whether this build is the production site. Previews (a SITE_URL elsewhere)
 * ask crawlers to stay away, so they don't compete with it in search.
 */
const production = siteUrl === "https://whetstone.vallode.com";

const style = readFileSync(path.join(web, "style.css"), "utf8");
const head = readFileSync(path.join(web, "head.html"), "utf8");
const masthead = readFileSync(path.join(web, "masthead.html"), "utf8");
/** A partial without the comment it opens with. */
const withoutComment = (partial) => partial.replace(/^<!--[\s\S]*?-->\s*/, "");

/**
 * The pages: the about page, the FAQ, the patch notes, the roadmap, the builder, and the invite gate the
 * Worker serves in place of the builder until a visitor unlocks it. Each gets
 * head.html and masthead.html in place of its <!--HEAD--> and <!--MASTHEAD-->,
 * and its own link in the masthead marked as the current page. They sit side
 * by side in dist/ so the relative paths (images/, worker.js) hold.
 */
const pages = {
  "index.html": "./",
  "faq.html": "faq.html",
  "patch-notes.html": "patch-notes.html",
  "roadmap.html": "roadmap.html",
  "build.html": "build.html",
  "invite.html": "build.html",
};
/**
 * What's written out at build time, by source page: each mark it must have
 * and what goes in its place, given the release a release's page is for.
 */
const generated = {
  "patch-notes.html": { "<!--RELEASES-->": (version) => patchNotesHtml(RELEASES, version) },
  "roadmap.html": {
    "<!--ROADMAP-->": () => roadmapHtml(),
    "<!--UPDATED-->": () => roadmapUpdatedHtml(),
  },
};
/** One more page per release, from the patch notes page: [file, its release's version]. */
const releasePages = patchNoteReleases(RELEASES).map((r) => [releasePage(r.version), r.version]);
for (const [page, href, version] of [
  ...Object.entries(pages).map(([page, href]) => [page, href, undefined]),
  ...releasePages.map(([page, version]) => [page, "patch-notes.html", version]),
]) {
  const source = readFileSync(path.join(web, version ? "patch-notes.html" : page), "utf8")
    .replace(/Patch notes — Whetstone/g, version ? `${version} — Patch notes — Whetstone` : "$&")
    .replaceAll(
      "%SITE_URL%/patch-notes",
      version ? `%SITE_URL%/${page.replace(/\.html$/, "")}` : "%SITE_URL%/patch-notes",
    )
    .replace(
      /(<meta property="og:description"\s+content=")[^"]*"/,
      version ? `$1What changed in Whetstone ${version}."` : "$&",
    )
    .replace(
      /(<meta\s+name="description"\s+content=")[^"]*"/,
      version ? `$1What changed in Whetstone ${version}: new features, changes and fixes."` : "$&",
    )
    .replace(
      '<h2 class="page-title" id="page-title">Patch notes</h2>',
      version
        ? () => releaseTitleHtml(RELEASES, version)
        : '<h2 class="page-title" id="page-title">Patch notes</h2>',
    )
    .replace(
      "</main>",
      version
        ? `<p class="page-actions"><a href="patch-notes.html">All patch notes</a></p>\n    </main>`
        : "</main>",
    );
  for (const mark of ["<!--HEAD-->", "<!--MASTHEAD-->"]) {
    if (!source.includes(mark)) throw new Error(`${page} has no ${mark}`);
  }
  const link = `<a href="${href}">`;
  if (!masthead.includes(link)) throw new Error(`masthead.html has no link to ${page}`);
  let pageHead = withoutComment(head);
  if (page === "invite.html") {
    // The invite page runs no script and posts its form to the Worker (/invite).
    pageHead = pageHead
      // Only the analytics beacon, none of the site's own scripts.
      .replace("script-src 'self' ", "script-src ")
      .replace("worker-src 'self'", "worker-src 'none'")
      .replace("form-action 'none'", "form-action 'self'");
  }
  // The invite gate and previews stay out of search; the about page and FAQ are what to find.
  if (page === "invite.html" || page === "build.html" || !production) {
    pageHead += '\n<meta name="robots" content="noindex" />';
  }
  let html = source;
  for (const [mark, render] of Object.entries(
    generated[version ? "patch-notes.html" : page] ?? {},
  )) {
    if (!html.includes(mark)) throw new Error(`${page} has no ${mark}`);
    html = html.replace(mark, () => render(version));
  }
  html = html
    .replace("<!--HEAD-->", pageHead)
    .replace("<!--MASTHEAD-->", withoutComment(masthead))
    .replace(link, `<a href="${href}" aria-current="page">`)
    .replace("/*STYLE*/", `${rootRule}\n${style.trim()}`)
    .replaceAll("%SITE_URL%", siteUrl);
  writeFileSync(path.join(dist, page), html);
}

// Sprites, background and font from the site's public/ folder.
const assets = [
  "fonts/biz-udgothic-latin-400-normal.woff2",
  "fonts/biz-udgothic-OFL.txt",
  "images/bg.webp",
  "images/arrow.png",
  "images/loading.gif",
  // The steps, the option sections' headings (steps.ts) and the about page's features.
  "images/binoculars.png",
  "images/star.png",
  "images/ticket.png",
  "images/max.png",
  "images/fluid.png",
  "images/dragon.png",
  "images/note.png",
  "images/deco.png",
  "images/sac.png",
  "images/ore.png",
  "images/herb.png",
  "images/great-sword.png",
  "images/helmet.png",
  "images/scroll.png",
  "images/ko.png",
  // The patch notes' change kinds (patch-notes.ts).
  "images/cog.png",
  "images/fire.png",
  "images/egg.png",
  "images/cycle.png",
  "images/heavenly.png",
  "images/crown-gold.png",
  "images/coin.png",
  "images/scale.png",
  "images/monsters/felyne.png",
  "images/monsters/rathalos.png",
  "images/monsters/flying-wyvern.png",
  "images/monsters/elder-dragon.png",
];
for (const asset of assets) {
  mkdirSync(path.join(dist, path.dirname(asset)), { recursive: true });
  copyFileSync(path.join(site, "public", asset), path.join(dist, asset));
}
for (const image of [
  "whetstone.png",
  "whetstone-icon.png",
  "whetstone-favicon.png",
  "whetstone-apple-touch-icon.png",
]) {
  copyFileSync(path.join(web, image), path.join(dist, "images", image));
}
// The icon patched into the user's disc, which the worker fetches.
copyFileSync(
  fileURLToPath(import.meta.resolve("whetstone/assets/ICON0.PNG")),
  path.join(dist, "images", "ICON0.PNG"),
);
// The link-preview picture (og:image), drawn by social-card.mts.
copyFileSync(path.join(web, "social-card.png"), path.join(dist, "images", "social-card.png"));
copyFileSync(path.join(web, "LICENSE"), path.join(dist, "LICENSE.txt"));
// What crawlers may fetch: the about page, FAQ, patch notes and roadmap. The builder sits behind the invite gate.
writeFileSync(
  path.join(dist, "robots.txt"),
  production
    ? `User-agent: *\nAllow: /\nDisallow: /build\nDisallow: /invite\n\nSitemap: ${siteUrl}/sitemap.xml\n`
    : "User-agent: *\nDisallow: /\n",
);
writeFileSync(
  path.join(dist, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[
    "/",
    "/faq",
    "/patch-notes",
    "/roadmap",
    ...releasePages.map(([page]) => `/${page.replace(/\.html$/, "")}`),
  ]
    .map((p) => `  <url><loc>${siteUrl}${p}</loc></url>\n`)
    .join("")}</urlset>\n`,
);
// The releases, which Whetstone's ad hoc server reads to tell a disc that a newer one is out
// (apps/adhoc-server/src/releases.ts): their versions, newest first.
writeFileSync(
  path.join(dist, "releases.json"),
  JSON.stringify({
    releases: RELEASES.map((release) => release.version),
  }),
);
// Response headers and redirects for Cloudflare (see the files).
copyFileSync(path.join(web, "_headers"), path.join(dist, "_headers"));
copyFileSync(path.join(web, "_redirects"), path.join(dist, "_redirects"));
console.log(`Built ${path.relative(process.cwd(), dist)}`);
