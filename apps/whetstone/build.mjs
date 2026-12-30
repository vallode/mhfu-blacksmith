/**
 * Builds the Whetstone web app into dist/: its pages (index.html, the about
 * page; faq.html; pacts.html and perks.html, every pact and Guild perk, from
 * pacts.ts and perks.ts; patch-notes.html, the releases' notes, from whetstone's
 * RELEASES; roadmap.html, from roadmap.ts; and build.html, the builder), each linking the one
 * stylesheet (style.<hash>.css: the site's tokens and style.css), the builder's app.js, worker.js
 * and worker-run.js, and the few images and the font it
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
 * filled in, as are `%CARD%` and `%CARD_ALT%`, the picture they show and its
 * alt text: social-card.png (drawn by
 * social-card.mts), or on the patch notes a release's own, drawn here
 * (release-card.ts).
 *
 * It imports TypeScript (whetstone), so it runs under tsx:
 * `node --import tsx build.mjs`.
 */
import { build, transform } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import postcss from "postcss";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RELEASES } from "whetstone/src/releases.ts";
import { LOCALES } from "whetstone/src/locale.ts";
import { loadLocaleBundle, localeCoverage } from "whetstone/src/locale-fs.ts";
import { appBundle, shimmed } from "./bundle.ts";
import { escape } from "./html.ts";
import { pactsHtml } from "./pacts.ts";
import { patchNoteReleases, patchNotesHtml, releasePage, releaseTitleHtml } from "./patch-notes.ts";
import { perksHtml } from "./perks.ts";
import { releaseCard, releaseCardAlt } from "./release-card.ts";
import { roadmapHtml, roadmapUpdatedHtml } from "./roadmap.ts";

const web = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(web, "..", "blacksmith");
// DIST_DIR builds elsewhere, so the tests leave dist/ alone.
const dist = process.env.DIST_DIR || path.join(web, "dist");

/** The commit the build is made from, which every analytics event carries. */
function buildId() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 8);
  try {
    return execFileSync("git", ["rev-parse", "--short=8", "HEAD"], { cwd: web }).toString().trim();
  } catch {
    return "dev";
  }
}

/** Each language's translated share, for the page to offer only those with some. */
function languageCoverage() {
  return Object.fromEntries(
    LOCALES.filter((locale) => locale !== "en").map((locale) => {
      const { translated, total } = localeCoverage(locale);
      return [locale, translated / total];
    }),
  );
}

mkdirSync(dist, { recursive: true });
const id = JSON.stringify(buildId());
const coverage = JSON.stringify(languageCoverage());
const shared = {
  outdir: dist,
  minify: true,
  sourcemap: true,
  legalComments: "linked",
  logLevel: "warning",
};
await Promise.all([
  build({
    entryPoints: { app: path.join(web, "app.ts") },
    ...appBundle,
    ...shared,
    define: { ...appBundle.define, BUILD_ID: id, LANGUAGE_COVERAGE: coverage },
  }),
  build({
    entryPoints: {
      worker: path.join(web, "worker.ts"),
      "worker-run": path.join(web, "worker-run.ts"),
    },
    ...shimmed,
    ...shared,
    define: { ...shimmed.define, BUILD_ID: id, LANGUAGE_COVERAGE: coverage },
  }),
]);

// ---------------------------------------------------------------- the site's look

// Parsed rather than pattern-matched, so the file's formatting doesn't matter.
const globals = postcss.parse(readFileSync(path.join(site, "src", "app", "globals.css"), "utf8"));

/** The site's design tokens: every custom property declared directly in its `@theme` block, with its value. */
function siteTokens() {
  let theme;
  globals.walkAtRules("theme", (rule) => {
    theme = rule;
  });
  if (!theme) throw new Error("Couldn't find the @theme block in globals.css");
  const tokens = new Map(
    (theme.nodes ?? [])
      .filter((node) => node.type === "decl" && node.prop.startsWith("--"))
      .map((decl) => [decl.prop, decl.value]),
  );
  if (!tokens.has("--color-stat")) {
    throw new Error("The @theme block in globals.css has no colour tokens");
  }
  return tokens;
}

/** The image of one of the site's `@utility` rules (its in-game frames and chain). */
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
  // For the link-preview pictures (social-card.mts).
  "--image-divider-tile": utilityImage("divider-tile"),
};
const tokens = siteTokens();
const rootRule = [
  ":root {",
  ...Array.from(tokens, ([name, value]) => `  ${name}: ${value};`),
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

// Nested rules are written out flat: Safari before 16.5 doesn't know nesting, and an iPhone 7
// stops at iOS 15.
const { code: style } = await transform(readFileSync(path.join(web, "style.css"), "utf8"), {
  loader: "css",
  target: "safari15",
});
// Named by its content, so a browser can keep it for good (_headers).
const stylesheet = `${rootRule}\n${style.trim()}\n`;
const styleName = `style.${createHash("sha256").update(stylesheet).digest("hex").slice(0, 8)}.css`;
// An earlier build's stylesheet would be deployed with this one.
for (const file of readdirSync(dist)) {
  if (/^style\.[\da-f]{8}\.css$/.test(file)) rmSync(path.join(dist, file));
}
writeFileSync(path.join(dist, styleName), stylesheet);
const head = readFileSync(path.join(web, "head.html"), "utf8");
const masthead = readFileSync(path.join(web, "masthead.html"), "utf8");
/** A partial without the comment it opens with. */
const withoutComment = (partial) => partial.replace(/^<!--[\s\S]*?-->\s*/, "");

/**
 * The pages: the about page, the FAQ, the pacts and perks, the patch
 * notes, the roadmap and the builder. Each gets
 * head.html and masthead.html in place of its <!--HEAD--> and <!--MASTHEAD-->,
 * and its own link in the masthead marked as the current page. They sit side
 * by side in dist/ so the relative paths (images/, worker.js) hold.
 */
const pages = {
  "index.html": "./",
  "faq.html": "faq.html",
  "pacts.html": "pacts.html",
  "perks.html": "perks.html",
  "patch-notes.html": "patch-notes.html",
  "roadmap.html": "roadmap.html",
  "build.html": "build.html",
};
/**
 * What's written out at build time, by source page: each mark it must have
 * and what goes in its place, given the release a release's page is for.
 */
const generated = {
  "patch-notes.html": { "<!--RELEASES-->": (version) => patchNotesHtml(RELEASES, version) },
  "pacts.html": { "<!--PACTS-->": () => pactsHtml() },
  "perks.html": { "<!--PERKS-->": () => perksHtml() },
  "roadmap.html": {
    "<!--ROADMAP-->": () => roadmapHtml(),
    "<!--UPDATED-->": () => roadmapUpdatedHtml(),
  },
};

// ---------------------------------------------------------------- the link-preview pictures

/**
 * Writes a picture into dist/images/. Gives its path, with a hash of its
 * content as Discord and others keep a picture by its address, and its alt.
 */
function writeCard(name, bytes, alt) {
  mkdirSync(path.join(dist, "images"), { recursive: true });
  writeFileSync(path.join(dist, "images", name), bytes);
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 8);
  return { src: `images/${name}?v=${hash}`, alt };
}
/** The value of one of the site's colour tokens ("gem-cyan"). */
function siteColor(token) {
  const value = tokens.get(`--color-${token}`);
  if (!value) throw new Error(`globals.css has no --color-${token}`);
  return value;
}
const socialCard = writeCard(
  "social-card.png",
  readFileSync(path.join(web, "social-card.png")),
  "Whetstone: a Monster Hunter Freedom Unite overhaul. Perks, Challenges, Expanded Online, QoL.",
);
/** One more page per release, from the patch notes page, newest first: [file, its release's version, its card]. */
const releasePages = [];
for (const release of patchNoteReleases(RELEASES)) {
  const page = releasePage(release.version);
  const card = writeCard(
    page.replace(/\.html$/, ".jpg"),
    await releaseCard(release, siteColor),
    releaseCardAlt(release),
  );
  releasePages.push([page, release.version, card]);
}
/** The pages with a picture other than social-card.png: the list of releases has the newest's. */
const cards = { "patch-notes.html": releasePages[0]?.[2] };

for (const [page, href, version, card = socialCard] of [
  ...Object.entries(pages).map(([page, href]) => [page, href, undefined, cards[page]]),
  ...releasePages.map(([page, version, card]) => [page, "patch-notes.html", version, card]),
]) {
  const source = readFileSync(path.join(web, version ? "patch-notes.html" : page), "utf8")
    .replace(/Patch notes — Whetstone/g, (match) =>
      version ? `${version} — Patch notes — Whetstone` : match,
    )
    .replaceAll("%SITE_URL%/patch-notes", () =>
      version ? `%SITE_URL%/${page.replace(/\.html$/, "")}` : "%SITE_URL%/patch-notes",
    )
    .replace(/(<meta property="og:description"\s+content=")[^"]*"/, (match, prefix) =>
      version ? `${prefix}What changed in Whetstone ${version}."` : match,
    )
    .replace(/(<meta\s+name="description"\s+content=")[^"]*"/, (match, prefix) =>
      version
        ? `${prefix}What changed in Whetstone ${version}: new features, changes and fixes."`
        : match,
    )
    .replace('<h2 class="page-title" id="page-title">Patch notes</h2>', () =>
      version
        ? releaseTitleHtml(RELEASES, version)
        : '<h2 class="page-title" id="page-title">Patch notes</h2>',
    )
    .replace("</main>", () =>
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
  // Previews stay out of search.
  if (!production) {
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
    .replace("<!--HEAD-->", () => pageHead)
    .replace("<!--MASTHEAD-->", () => withoutComment(masthead))
    .replace(link, () => `<a href="${href}" aria-current="page">`)
    .replace("%STYLE%", styleName)
    .replaceAll("%SITE_URL%", () => siteUrl)
    .replaceAll("%CARD%", () => card.src)
    .replaceAll("%CARD_ALT%", () => escape(card.alt));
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
  "umd.png",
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
// Pokke Village's night music, added to the user's disc; the worker fetches it too.
mkdirSync(path.join(dist, "audio"), { recursive: true });
copyFileSync(
  fileURLToPath(import.meta.resolve("whetstone/assets/pokke-night.at3")),
  path.join(dist, "audio", "pokke-night.at3"),
);
// Community locale bundles, merged per language; the worker fetches one only when chosen.
mkdirSync(path.join(dist, "locales"), { recursive: true });
for (const locale of LOCALES) {
  if (locale === "en") continue;
  const bundle = loadLocaleBundle(locale);
  if (bundle) {
    writeFileSync(path.join(dist, "locales", `${locale}.json`), JSON.stringify(bundle));
  }
}
copyFileSync(path.join(web, "LICENSE"), path.join(dist, "LICENSE.txt"));
// What crawlers may fetch: everything in production, nothing in a preview.
writeFileSync(
  path.join(dist, "robots.txt"),
  production
    ? `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}/sitemap.xml\n`
    : "User-agent: *\nDisallow: /\n",
);
writeFileSync(
  path.join(dist, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[
    "/",
    "/build",
    "/faq",
    "/pacts",
    "/perks",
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
// Says so when a browser is too old for app.js; not bundled, as it has to stay ES5.
copyFileSync(path.join(web, "old-browser.js"), path.join(dist, "old-browser.js"));
// Response headers and redirects for Cloudflare (see the files).
copyFileSync(path.join(web, "_headers"), path.join(dist, "_headers"));
copyFileSync(path.join(web, "_redirects"), path.join(dist, "_redirects"));
console.log(`Built ${path.relative(process.cwd(), dist)}`);
