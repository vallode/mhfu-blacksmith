// Plain JavaScript, not next.config.ts, on purpose. Next compiles a .ts config
// and everything it imports, next-pwa included, down to ES5 with SWC, which
// turns next-pwa's async plugin functions (the offline fallback, the start-URL
// cache) into calls to helpers defined elsewhere in its module. next-pwa
// writes those functions into public/sw.js as source text, without the
// helpers, so the service worker threw "_async_to_generator is not defined"
// whenever a request failed, offline or not, instead of serving /offline/.
// A .mjs config is imported as is.
import withPWA, { runtimeCaching as defaultRuntimeCaching } from "@ducanh2912/next-pwa";
import fs from "fs";
import path from "path";

// ---------------------------------------------------------------------------
// Build ID: fixed, changed by hand. Next writes the build ID into every
// exported page (two copies in its HTML, one in its RSC payload), so any ID
// that changes with the code (Next's random one, or a hash of src/) changes
// all ~11,000 page files on every deploy that touches src/, and Cloudflare
// uploads every one of them again. With a fixed ID a deploy uploads only the
// files whose content changed: a set-builder change is a handful of files.
//
// The cost: the client router compares this ID to tell an old tab from a new
// deploy, and reloads the page when they differ instead of loading the new
// deploy's chunks into the old page. With a fixed ID, a tab left open across
// a deploy keeps navigating client-side into the new pages. That's fine for
// most changes, since chunks are content-hashed and module IDs are stable.
// Bump BUILD_ID when a deploy must force open tabs to reload, e.g. a Next or
// React upgrade, or a change to the root layout or to shared client state.
// Bumping it re-uploads every page once.
// ---------------------------------------------------------------------------
const BUILD_ID = "2026-12-01";

// The data version (the manifest's hash of public/data): the service worker's
// cacheId & data cache name (so code-only deploys keep cached bundles and data
// updates purge older mhfu-data-* caches in worker/index.ts), and the page's
// own version (NEXT_PUBLIC_DATA_VERSION, src/lib/data-version.ts).
/** @type {string | undefined} */
let dataVersion;
let cacheId = "mhfu-blacksmith";
try {
  /** @type {{ version?: string }} */
  const manifest = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "public", "data", "data-manifest.json"), "utf-8"),
  );
  if (manifest.version) {
    dataVersion = manifest.version;
    cacheId = `mhfu-${manifest.version}`;
  }
} catch {
  // manifest not generated yet (e.g. plain `next build` without the pipeline)
}
const DATA_CACHE = `mhfu-data-${dataVersion ?? "v1"}`;

/** @type {import("next").NextConfig} */
const dev = process.env.NODE_ENV === "development";

const nextConfig = {
  // Next warns that rewrites don't work with an export, so `next dev` (which
  // needs the share-link rewrite below) doesn't set it.
  ...(!dev && { output: "export" }),
  // The workspace root, so Next doesn't guess it from whichever lockfile it
  // finds first (other worktrees carry their own pnpm-lock.yaml).
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  trailingSlash: true,
  // The game data's loader (packages/game-data) is TypeScript source, and
  // imports its own modules as "./files.js", as Node's ESM resolution wants.
  // Webpack finds the .ts file behind each.
  transpilePackages: ["game-data"],
  webpack: (config) => {
    config.resolve.extensionAlias = { ...config.resolve.extensionAlias, ".js": [".ts", ".js"] };
    return config;
  },
  experimental: { viewTransition: true },
  generateBuildId: () => BUILD_ID,
  // The data this build was made with, so a page can tell its own build's
  // /data files from another's (src/lib/data-version.ts). Not in `next dev`,
  // where generate-data rewrites the files under a running server.
  ...(!dev && dataVersion && { env: { NEXT_PUBLIC_DATA_VERSION: dataVersion } }),
  // Share links (/sets/<code>/<slug>/, SHARE_PATH in src/lib/set-link.ts) are
  // the set builder's page, served there by the Worker
  // (src/cloudflare/worker.ts). `next dev` has no Worker, so it does the same
  // here. An export can't rewrite, so only in development.
  ...(dev && {
    rewrites: async () => [{ source: "/sets/:path*", destination: "/set-builder/" }],
  }),
};

// ---------------------------------------------------------------------------
// Service worker caching.
// Game data bundles, search-data.json, and images are NOT precached at SW
// install — doing so forced every first-time visitor on a limited connection
// to download ~5.2 MB across ~440 files in the background. Instead they are
// runtime-cached on demand as the visitor browses (CacheFirst in DATA_CACHE),
// and anyone who wants the entire site offline up front can opt in via
// Options -> Offline (src/lib/offline-cache.ts), which writes into the same
// caches.
// ---------------------------------------------------------------------------

// How long the service worker waits for the network before it serves a page
// (HTML or RSC payload) from its cache instead. Without one, NetworkFirst
// waits as long as the connection does: real-user data (Cloudflare Web
// Analytics, Nov 2026) had reloads of already-visited pages waiting 24-35 s
// for their HTML on stalled connections, the slowest loads on desktop. The
// network fetch carries on and updates the cache when it lands, and a page
// that isn't cached still waits for the network. Only pages: scripts, workers
// and other files must match the page that loads them. A new build's service
// worker clears the page caches (worker/index.ts), so the fallback is never an
// older build's page, whose chunks are gone.
const PAGE_NETWORK_TIMEOUT = 4;

export default withPWA({
  dest: "public",
  // Don't fetch full HTML documents in a background worker on every client
  // navigation or start URL: /offline/ + OfflineNavGuard reconstructs routes
  // from the compact JSON bundles without re-downloading ~50 KB HTML per click.
  cacheStartUrl: false,
  cacheOnFrontEndNav: false,
  aggressiveFrontEndNavCaching: false,
  reloadOnOnline: true,
  disable: process.env.NODE_ENV === "development",
  // When a navigation (full page load, or the hard-navigation Next.js falls
  // back to when a client-side RSC fetch fails offline) misses every cache,
  // serve this precached shell instead of a network error. It reads the
  // *actual* requested URL client-side and renders the right weapon/armor/
  // monster/decoration detail view from the already-cached data bundles —
  // see src/app/offline. This is what lets any of the ~3800 detail pages
  // work offline without precaching every single one of them.
  fallbacks: {
    document: "/offline/",
  },
  workboxOptions: {
    disableDevLogs: true,
    cacheId,
    // Keep SW install precache minimal: exclude all webpack static chunks and
    // CSS from install-time precaching (which otherwise downloads ~2.2 MB
    // across ~90 chunks including Three.js, every page, and non-English
    // dictionaries on a first visit). Visited chunks are cached CacheFirst on
    // demand via `next-static-assets` below, and Options -> Offline caches
    // /offline/'s scripts explicitly when a visitor opts into full offline use.
    exclude: [
      /\/_next\/static\/.*(?<!\.p)\.woff2/,
      /\.map$/,
      /^manifest.*\.js$/,
      /static\/chunks\//,
      /static\/css\//,
    ],
    // Only precache the tiny data manifest (~1 KB) alongside /offline/ (added
    // automatically by next-pwa's fallbacks) so Options -> Offline can check
    // cache status even offline.
    additionalManifestEntries: [{ url: "/data/data-manifest.json", revision: dataVersion ?? "v1" }],
    runtimeCaching: [
      {
        // Manifests: check network with a short timeout so offline settings
        // see updates when online and still work offline.
        urlPattern: /\/data\/(data|image)-manifest\.json$/,
        handler: "NetworkFirst",
        options: {
          cacheName: "mhfu-manifests",
          networkTimeoutSeconds: PAGE_NETWORK_TIMEOUT,
        },
      },
      {
        // Game text in other languages (data/locales): outside the data hash,
        // so NetworkFirst picks up re-extracted files online and falls back
        // quickly on stalled connections.
        urlPattern: /\/data\/locale-[a-z]+\.json$/,
        handler: "NetworkFirst",
        options: {
          cacheName: "mhfu-locales",
          networkTimeoutSeconds: PAGE_NETWORK_TIMEOUT,
        },
      },
      {
        // Compact game data bundles: served CacheFirst from the data-versioned
        // cache (zero bytes on repeat visits; worker/index.ts deletes older
        // mhfu-data-* caches on data updates, and data-version.ts refetches
        // with ?v=<version> — which doesn't match this bare .json pattern — if
        // an older SW is still active during the first load after a deploy).
        urlPattern: /\/data\/.+\.json$/,
        handler: "CacheFirst",
        options: {
          cacheName: DATA_CACHE,
        },
      },
      {
        // Search index, likewise.
        urlPattern: /\/search-data\.json$/,
        handler: "CacheFirst",
        options: {
          cacheName: DATA_CACHE,
        },
      },
      {
        // 3D models and the files beside them (motions, hitboxes; public/models,
        // see packages/mhfu-extract export-site): too big to precache, so keep
        // the ones a visitor has viewed. NetworkFirst, not CacheFirst: a model
        // is re-extracted in place (a GLB names its motions file), and a cached
        // old one hid new motions until a hard refresh. "no-cache" makes the fetch
        // revalidate past the browser's HTTP cache, so unchanged files cost a
        // 304; offline, the cached copy serves. No network timeout: a slow
        // load would fall back to the stale copy. Also covers the manifest.
        urlPattern: /\/models\/.+\.(glb|bin|json)$/,
        handler: "NetworkFirst",
        options: {
          cacheName: "models",
          fetchOptions: { cache: "no-cache" },
          expiration: { maxEntries: 200, maxAgeSeconds: 30 * 24 * 60 * 60 },
        },
      },
      {
        // Content-hashed Next.js JS and CSS chunks are immutable.
        urlPattern: /\/_next\/static\/.+\.(js|css)$/,
        handler: "CacheFirst",
        options: {
          cacheName: "next-static-assets",
          expiration: { maxEntries: 200, maxAgeSeconds: 30 * 24 * 60 * 60 },
        },
      },
      {
        // Self-hosted fonts never change at a given path: CacheFirst avoids
        // background re-downloads on every page load.
        urlPattern: /\/fonts\/.+\.(woff2|woff|ttf)$/,
        handler: "CacheFirst",
        options: {
          cacheName: "fonts",
          expiration: { maxEntries: 10, maxAgeSeconds: 365 * 24 * 60 * 60 },
        },
      },
      {
        // Cache images (pixel art sprites, background, area maps)
        urlPattern: /\/images\/.+\.(png|jpg|jpeg|webp|gif|svg)$/,
        handler: "CacheFirst",
        options: {
          cacheName: "images",
          expiration: { maxEntries: 1000, maxAgeSeconds: 30 * 24 * 60 * 60 },
        },
      },
      {
        // Save parser worker scripts, changed in place by a deploy: a cached
        // old one would read a save into a shape the new pages don't know.
        urlPattern: /\/javascript\/.+\.js$/,
        handler: "NetworkFirst",
        options: {
          cacheName: "worker-scripts",
          networkTimeoutSeconds: PAGE_NETWORK_TIMEOUT,
          fetchOptions: { cache: "no-cache" },
          expiration: { maxEntries: 10, maxAgeSeconds: 30 * 24 * 60 * 60 },
        },
      },
      // Every weapon/armor/monster/decoration is its own statically-exported
      // route (~3800 of them) — App Router client navigation needs that
      // specific route's RSC payload (and the "pages" cache for a plain
      // document load/refresh) to exist offline, even though the visible
      // content is rendered from the already-cached compact JSON bundles
      // (src/lib/client-data.ts). Raise next-pwa's default 32-entry cap so
      // visited pages stay cached without unbounded growth.
      {
        urlPattern: ({ request, url: { pathname }, sameOrigin }) =>
          request.headers.get("RSC") === "1" &&
          request.headers.get("Next-Router-Prefetch") === "1" &&
          sameOrigin &&
          !pathname.startsWith("/api/"),
        handler: "NetworkFirst",
        options: {
          cacheName: "pages-rsc-prefetch",
          networkTimeoutSeconds: PAGE_NETWORK_TIMEOUT,
          expiration: { maxEntries: 500, maxAgeSeconds: 86400 },
        },
      },
      {
        urlPattern: ({ request, url: { pathname }, sameOrigin }) =>
          request.headers.get("RSC") === "1" && sameOrigin && !pathname.startsWith("/api/"),
        handler: "NetworkFirst",
        options: {
          cacheName: "pages-rsc",
          networkTimeoutSeconds: PAGE_NETWORK_TIMEOUT,
          expiration: { maxEntries: 500, maxAgeSeconds: 86400 },
        },
      },
      {
        // Page loads: navigate requests only (so static assets aren't shadowed).
        urlPattern: ({ request, url: { pathname }, sameOrigin }) =>
          request.mode === "navigate" && sameOrigin && !pathname.startsWith("/api/"),
        handler: "NetworkFirst",
        options: {
          cacheName: "pages",
          networkTimeoutSeconds: PAGE_NETWORK_TIMEOUT,
          expiration: { maxEntries: 500, maxAgeSeconds: 86400 },
        },
      },
      // Fall through to next-pwa's stock rules for anything uncovered above.
      ...defaultRuntimeCaching,
    ],
  },
})(nextConfig);
