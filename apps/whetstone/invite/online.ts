/**
 * `/online.json`: how many hunters are on Whetstone's ad hoc server, for the
 * builder's Play online block. The server's `/status` is plain HTTP on its
 * own port (apps/adhoc-server), which an HTTPS page can't fetch, so the Worker
 * fetches it and passes on the one count the page shows, cached for a while
 * so a busy page asks the server at most twice a minute.
 */

export const ONLINE_PATH = "/online.json";
const DEFAULT_STATUS_URL = "http://adhoc.vallode.com:27314/status";
/** How long one answer is kept, at the edge and in the browser. */
const CACHE_SECONDS = 30;
/** How long the server may take to answer. */
const ANSWER_MS = 3000;

export interface OnlineEnv {
  /** The ad hoc server's /status (wrangler.jsonc). */
  ADHOC_STATUS_URL?: string;
}

/** What the page gets: the count, or null when the server didn't answer. */
export interface Online {
  hunters: number | null;
}

/** The hunter count in a /status answer, or null if it isn't one. */
export function huntersIn(status: unknown): number | null {
  const hunters = (status as { hunters?: unknown } | null)?.hunters;
  return Number.isInteger(hunters) && (hunters as number) >= 0 ? (hunters as number) : null;
}

export async function handleOnline(
  env: OnlineEnv,
  fetcher: typeof fetch = fetch,
  cache: Cache | undefined = (globalThis as { caches?: { default?: Cache } }).caches?.default,
): Promise<Response> {
  const key = new Request(`https://cache.invalid${ONLINE_PATH}`);
  const cached = await cache?.match(key);
  if (cached) return cached;
  let hunters: number | null = null;
  try {
    const res = await fetcher(env.ADHOC_STATUS_URL || DEFAULT_STATUS_URL, {
      signal: AbortSignal.timeout(ANSWER_MS),
    });
    if (res.ok) hunters = huntersIn(await res.json());
  } catch {
    // Unreachable, too slow, or not JSON: the page says nothing.
  }
  const body: Online = { hunters };
  const response = new Response(JSON.stringify(body), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": `public, max-age=${CACHE_SECONDS}`,
    },
  });
  if (cache && hunters !== null) await cache.put(key, response.clone());
  return response;
}
