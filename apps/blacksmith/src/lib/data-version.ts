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
 * data version as `v`. The first stamped file a page loads sets the version;
 * a file with any other version means the page's data (and maybe its code)
 * is from an older deploy, so the page reloads (at most once a minute), and
 * the mismatched file is never handed to the page.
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

export function createDataVersionCheck(): DataVersionCheck {
  let version: string | null = null;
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

const pageCheck = createDataVersionCheck();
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
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`);
  const body: unknown = await res.json();
  try {
    pageCheck.check(url, body);
  } catch (e) {
    if (!(e instanceof DataVersionMismatch) || typeof window === "undefined") throw e;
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
