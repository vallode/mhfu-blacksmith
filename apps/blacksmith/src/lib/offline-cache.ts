import { WEAPON_TYPES, ARMOR_SLOTS, ARMOR_RANKS, MONSTER_CATEGORIES } from "./constants";
import { QUEST_HUB_SLUGS } from "./quests";

// Matches the `cacheName` rules in next.config.mjs so files cached during
// ordinary browsing count toward offline progress and are reused rather than
// downloaded twice.
const DATA_CACHE_PREFIX = "mhfu-data-";
const IMAGES_CACHE = "images";
const PAGES_CACHE = "pages";
const STATIC_ASSETS_CACHE = "next-static-assets";
const LEGACY_DATA_CACHE = "mhfu-offline-v1";

interface Manifest {
  version?: string;
  files?: string[];
}

export interface OfflineManifest {
  version: string;
  dataUrls: string[];
  imageUrls: string[];
}

const dataCacheName = (version: string) => `${DATA_CACHE_PREFIX}${version}`;

/**
 * Offline downloads only cover the compact data bundles + images — the raw
 * material every page renders from client-side (see src/lib/client-data.ts).
 * We deliberately don't precache individual page documents here: with ~3800
 * weapon/armor/monster/decoration routes, that meant thousands of near-
 * identical HTML/RSC fetches for pages whose actual content is just this
 * same data rendered client-side, which was slow and mostly redundant bytes.
 * Pages you actually visit still get cached for offline reuse automatically
 * by next-pwa's normal runtime caching (the "pages"/"pages-rsc" rules in
 * next.config.mjs) — this button just guarantees the underlying data is there
 * up front so search and any page you do open work offline.
 */
export async function collectOfflineManifest(): Promise<OfflineManifest> {
  const manifest: Manifest = await fetch("/data/data-manifest.json").then((r) => r.json());
  const version = manifest.version ?? "v1";
  const dataUrls = (manifest.files ?? []).map((f) => `/data/${f}`);
  dataUrls.push("/search-data.json");
  let imageUrls: string[] = [];
  try {
    imageUrls = await fetch("/data/image-manifest.json").then((r) => r.json());
  } catch {
    // image manifest missing; data-only offline is still useful
  }
  return { version, dataUrls, imageUrls };
}

/**
 * The finite set of list/tree pages (weapon types, armor slot+rank, monster
 * categories, top-level nav) — unlike the ~3800 individual weapon/armor/
 * monster/decoration pages, there are only a few dozen of these, so we just
 * cache the real documents instead of relying on the generic offline shell.
 * Detail pages still fall back to src/app/offline at runtime.
 */
export function collectStaticPageUrls(): string[] {
  const urls = [
    "/",
    "/offline/",
    "/blacksmith/",
    "/armorsmith/",
    "/monsters/",
    "/decorations/",
    "/quests/",
    "/items/",
    "/maps/",
    "/veggie-elder/",
    "/kitchen/",
    "/kitchen/skills/",
    "/wishlist/",
    "/damage/",
    "/compare/",
    "/hunter/",
    "/hunter/guild-card/",
    "/hunter/awards/",
    "/hunter/quests/",
    "/hunter/monsters/",
    "/hunter/crowns/",
    "/hunter/save/",
    "/options/",
  ];
  for (const type of WEAPON_TYPES) urls.push(`/blacksmith/${type}/`);
  for (const slot of ARMOR_SLOTS) {
    for (const rank of ARMOR_RANKS) urls.push(`/armorsmith/${slot}/${rank}/`);
  }
  for (const category of MONSTER_CATEGORIES) urls.push(`/monsters/${category}/`);
  for (const hub of QUEST_HUB_SLUGS) urls.push(`/quests/${hub}/`);
  return urls;
}

/** Pathnames currently stored in a Cache, read in a single keys() call. */
async function cachedPathnames(cache: Cache): Promise<Set<string>> {
  const keys = await cache.keys();
  const paths = new Set<string>();
  for (const req of keys) {
    try {
      paths.add(new URL(req.url).pathname);
    } catch {
      // ignore malformed URLs
    }
  }
  return paths;
}

export async function countCached(manifest: OfflineManifest): Promise<number> {
  try {
    const [dataCache, imagesCache] = await Promise.all([
      caches.open(dataCacheName(manifest.version)),
      caches.open(IMAGES_CACHE),
    ]);
    const [dataPaths, imagePaths] = await Promise.all([
      cachedPathnames(dataCache),
      cachedPathnames(imagesCache),
    ]);
    let n = 0;
    for (const u of manifest.dataUrls) if (dataPaths.has(u)) n++;
    for (const u of manifest.imageUrls) if (imagePaths.has(u)) n++;
    return n;
  } catch {
    return 0;
  }
}

const FETCH_TIMEOUT_MS = 15000;

export async function downloadOffline(
  manifest: OfflineManifest,
  onProgress: (done: number, total: number) => void,
): Promise<number> {
  const [dataCache, imagesCache] = await Promise.all([
    caches.open(dataCacheName(manifest.version)),
    caches.open(IMAGES_CACHE),
  ]);
  const [existingData, existingImages] = await Promise.all([
    cachedPathnames(dataCache),
    cachedPathnames(imagesCache),
  ]);

  const items: { url: string; cache: Cache; present: boolean }[] = [
    ...manifest.dataUrls.map((url) => ({
      url,
      cache: dataCache,
      present: existingData.has(url),
    })),
    ...manifest.imageUrls.map((url) => ({
      url,
      cache: imagesCache,
      present: existingImages.has(url),
    })),
  ];
  const total = items.length;
  let done = 0;
  for (const item of items) if (item.present) done++;
  if (done > 0) onProgress(done, total);

  const missing = items.filter((item) => !item.present);

  // Download in small batches for progress without hammering the server.
  // Each fetch is time-boxed so one stalled request can't freeze the whole
  // download — it just counts as failed and the batch moves on.
  const BATCH = 12;
  const fetchInto = async ({ url, cache }: { url: string; cache: Cache }) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (res.ok) await cache.put(url, res);
    } catch {
      // individual file failed or timed out; keep going
    } finally {
      clearTimeout(timer);
    }
  };
  for (let i = 0; i < missing.length; i += BATCH) {
    const batch = missing.slice(i, i + BATCH);
    await Promise.all(batch.map(fetchInto));
    done += batch.length;
    onProgress(Math.min(done, total), total);
  }

  // Bonus: also grab the handful of static list/tree pages (including
  // /offline/ and its JS/CSS bundles) so they work offline regardless of
  // browsing history. Doesn't count towards the reported total/progress above
  // — those track the data bundles and images.
  try {
    const [pagesCache, assetsCache] = await Promise.all([
      caches.open(PAGES_CACHE),
      caches.open(STATIC_ASSETS_CACHE),
    ]);
    const [existingPages, existingAssets] = await Promise.all([
      cachedPathnames(pagesCache),
      cachedPathnames(assetsCache),
    ]);
    const missingPages = collectStaticPageUrls().filter((u) => !existingPages.has(u));
    const discoveredAssets = new Set<string>();
    const collectAssets = (html: string) => {
      for (const m of html.matchAll(/<script\b([^>]*)>/gi)) {
        if (/\bnomodule\b/i.test(m[1]!)) continue;
        const src = /\bsrc=["'](\/_next\/static\/[^"']+\.js)["']/i.exec(m[1]!);
        if (src) discoveredAssets.add(src[1]!);
      }
      for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
        if (!/\brel=["']stylesheet["']/i.test(m[1]!)) continue;
        const href = /\bhref=["'](\/_next\/static\/[^"']+\.css)["']/i.exec(m[1]!);
        if (href) discoveredAssets.add(href[1]!);
      }
    };

    for (let i = 0; i < missingPages.length; i += BATCH) {
      await Promise.all(
        missingPages.slice(i, i + BATCH).map(async (u) => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
          try {
            const res = await fetch(u, { signal: controller.signal });
            if (res.ok) {
              if (u === "/offline/") collectAssets(await res.clone().text());
              await pagesCache.put(u, res);
            }
          } catch {
            // best-effort; the offline shell fallback still covers navigation
          } finally {
            clearTimeout(timer);
          }
        }),
      );
    }

    // If /offline/ was already cached, inspect it to make sure its chunks are too.
    if (discoveredAssets.size === 0) {
      const cachedOffline = await pagesCache.match("/offline/");
      if (cachedOffline) collectAssets(await cachedOffline.clone().text());
    }

    const missingAssets = [...discoveredAssets].filter((u) => !existingAssets.has(u));
    for (let i = 0; i < missingAssets.length; i += BATCH) {
      await Promise.all(
        missingAssets.slice(i, i + BATCH).map((url) => fetchInto({ url, cache: assetsCache })),
      );
    }
  } catch {
    // caches API hiccup; data/images above are the important part
  }

  return countCached(manifest);
}

export async function clearOffline(): Promise<void> {
  const keys = await caches.keys();
  const dataCaches = keys.filter((k) => k.startsWith(DATA_CACHE_PREFIX));
  await Promise.all([
    ...dataCaches.map((k) => caches.delete(k)),
    caches.delete(LEGACY_DATA_CACHE),
    caches.delete(IMAGES_CACHE),
    caches.delete(PAGES_CACHE),
  ]);
}

export function cachesSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "caches" in window;
}
