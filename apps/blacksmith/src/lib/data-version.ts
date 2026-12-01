/**
 * Keeps a page from mixing /data files from two builds.
 *
 * The bundles refer to dictionaries.json by index (a decoration's skills are
 * positions in its `strings`), and the indices move whenever the data
 * changes. A page fetches each bundle the first time it needs one and keeps
 * it for the page's life. So a tab left open across a deploy (an installed
 * app, above all: the new service worker takes it over without a reload, and
 * the fixed build ID in next.config.mjs keeps client-side navigation going)
 * would read a new build's bundle against the old build's dictionaries, and
 * show a decoration with another one's skills.
 *
 * scripts/generate-data.ts stamps every object-shaped /data file with the
 * data version as `v`, and a production build carries its own data version
 * (NEXT_PUBLIC_DATA_VERSION, next.config.mjs), so a page expects that one;
 * without it (tests, `next dev`) the first stamped file it loads sets it. A
 * file with any other version is never handed to the page:
 *
 * - The page's code is new and the file old: the previous deploy's service
 *   worker still answers /data from its precache until the new one has
 *   installed, while the page and its scripts came from the network. The
 *   file is fetched again past the precache, which matches only the bare URL.
 * - The file is newer than the page: the page reloads (at most once a minute)
 *   to take the new deploy's code.
 */

/** The `v` a bundle carries, if it carries one. */
export function dataVersionOf(body: unknown): string | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const v = (body as { v?: unknown }).v;
  return typeof v === "string" ? v : null;
}

export interface DataVersionCheck {
  /** Throws a DataVersionMismatch when `body` is from another version than the page's. */
  check(url: string, body: unknown): void;
  /** The version this page's data is from, once a stamped file has loaded. */
  readonly version: string | null;
}

export class DataVersionMismatch extends Error {
  constructor(
    readonly url: string,
    readonly expected: string,
    readonly got: string,
  ) {
    super(`${url} is data version ${got}, but this page loaded ${expected}`);
    this.name = "DataVersionMismatch";
  }
}

export function createDataVersionCheck(expected: string | null = null): DataVersionCheck {
  let version = expected;
  return {
    check(url, body) {
      const v = dataVersionOf(body);
      if (v === null) return;
      if (version === null) version = v;
      else if (v !== version) throw new DataVersionMismatch(url, version, v);
    },
    get version() {
      return version;
    },
  };
}

/** The data version this build was made with; null in tests and `next dev`. */
const BUILD_DATA_VERSION = process.env.NEXT_PUBLIC_DATA_VERSION || null;

const pageCheck = createDataVersionCheck(BUILD_DATA_VERSION);
const RELOADED_KEY = "mhfu-data-reload";
/** A tab that reloaded this recently for a mismatch doesn't reload again. */
const RELOAD_COOLDOWN_MS = 60_000;

/**
 * Fetches a /data JSON file, checked against the version of the files this
 * page already has. On a mismatch the page reloads, and the returned promise
 * never settles, so nothing renders the mixed data in the meantime. If the
 * tab reloaded for a mismatch within the last minute, the mismatch is thrown
 * instead, so a cache that keeps serving an old file can't loop.
 */
export async function fetchDataJson<T>(url: string): Promise<T> {
  const body = await fetchJson(url);
  try {
    pageCheck.check(url, body);
  } catch (e) {
    if (!(e instanceof DataVersionMismatch) || typeof window === "undefined") throw e;
    const fresh = await refetchForBuild(url, e.expected);
    if (fresh !== null) return fresh as T;
    const now = Date.now();
    let last = 0;
    try {
      last = Number(sessionStorage.getItem(RELOADED_KEY)) || 0;
      if (now - last >= RELOAD_COOLDOWN_MS) sessionStorage.setItem(RELOADED_KEY, String(now));
    } catch {
      // storage blocked: without the timestamp a reload could loop
      throw e;
    }
    if (now - last < RELOAD_COOLDOWN_MS) throw e;
    console.warn(`${e.message}; reloading`);
    window.location.reload();
    return new Promise<T>(() => {});
  }
  return body as T;
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`);
  return res.json();
}

/**
 * The file as this build made it, fetched past the service worker's precache
 * (a URL with a query isn't in it, so the request goes to the network), or
 * null when the server has no such file: it has a newer deploy, or the page
 * has no build version to ask for.
 */
export async function refetchForBuild(url: string, expected: string): Promise<unknown> {
  if (expected !== BUILD_DATA_VERSION) return null;
  try {
    const body = await fetchJson(withDataVersion(url, expected));
    return dataVersionOf(body) === expected ? body : null;
  } catch {
    return null;
  }
}

/** `url` with the data version as a query, so no precache entry matches it. */
export function withDataVersion(url: string, version: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}v=${encodeURIComponent(version)}`;
}
