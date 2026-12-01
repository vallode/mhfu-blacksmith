// Code next-pwa bundles into the service worker (its customWorkerSrc,
// "worker/" by default), next to the generated public/sw.js.

// The runtime page caches in next.config.mjs. A cached page names its build's
// hashed JS and CSS chunks, which a new build's precache drops and the server
// no longer has. So a new service worker (a new build) clears these on
// activation, rather than serving an old page that can't load its scripts
// when the network is slow (networkTimeoutSeconds) or down. Offline, pages
// not yet visited again fall back to /offline/.
const PAGE_CACHES = ["pages", "pages-rsc", "pages-rsc-prefetch", "mhfu-offline-v1"];
const PRECACHE_RE = /^mhfu-([^-]+)-precache-/;
const DATA_CACHE_PREFIX = "mhfu-data-";

// The DOM lib types `self` as a Window; this is the part of a service
// worker's scope used here.
const sw = self as unknown as {
  addEventListener(
    type: "activate",
    listener: (event: { waitUntil(promise: Promise<unknown>): void }) => void,
  ): void;
};

sw.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      // Workbox creates the new build's precache (named with cacheId
      // `mhfu-<dataVersion>`) during install, so the newest matching entry
      // holds the active data version. Keep its matching mhfu-data-* cache
      // across code-only deploys and delete stale data caches on data updates.
      const precaches = keys.filter((k) => PRECACHE_RE.test(k));
      const latest = precaches[precaches.length - 1];
      const activeDataCache = latest ? `${DATA_CACHE_PREFIX}${PRECACHE_RE.exec(latest)![1]}` : null;

      const toDelete = new Set<string>(PAGE_CACHES);
      for (const key of keys) {
        if (key.startsWith(DATA_CACHE_PREFIX) && key !== activeDataCache) {
          toDelete.add(key);
        }
      }
      await Promise.all([...toDelete].map((name) => caches.delete(name)));
    })(),
  );
});
