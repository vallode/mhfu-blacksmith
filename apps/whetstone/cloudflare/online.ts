/**
 * `/online.json`: how many hunters are on Whetstone's ad hoc server, for the
 * builder's Play online block, and where they are and what they hunt, for
 * widgets. The server's `/status` is plain HTTP on its own port
 * (apps/adhoc-server), which an HTTPS page can't fetch, so the Worker fetches
 * it and passes on what's in DETAILS, cached for a while so a busy page asks
 * the server at most twice a minute.
 */

export const ONLINE_PATH = "/online.json";
const DEFAULT_STATUS_URL = "http://adhoc.vallode.com:27314/status";
/** How long one answer is kept, at the edge and in the browser. */
const CACHE_SECONDS = 30;
/** How long a failed answer is kept, so an outage isn't a request for every page view. */
export const ERROR_TTL = 10;
/** How long the server may take to answer. */
const ANSWER_MS = 3000;
/**
 * The most of the server's answer is read, before parsing it: a hall lists every
 * game's parties together, and 24 halls full of lone hunters in all four games fit.
 */
export const MAX_BODY_BYTES = 65_536;
/**
 * What's passed on of `/status` besides the count, as the server says it (its README,
 * "Status"). Not checked or picked through: the server is ours and all of it is public.
 */
const DETAILS = ["village", "halls", "training", "pingMs", "hours"] as const;

/** Headers every Worker answer carries (cloudflare/worker.ts). */
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

export interface OnlineEnv {
  /** The ad hoc server's /status (wrangler.jsonc). */
  ADHOC_STATUS_URL?: string;
}

/** What the page gets: the count, or null alone when the server didn't answer. */
export type Online = { hunters: number | null } & Partial<
  Record<(typeof DETAILS)[number], unknown>
>;

/** The hunter count in a /status answer, or null if it isn't one. */
export function huntersIn(status: unknown): number | null {
  const hunters = (status as { hunters?: unknown } | null)?.hunters;
  return Number.isInteger(hunters) && (hunters as number) >= 0 ? (hunters as number) : null;
}

/** What's passed on of a /status answer; the count alone from a server that says no more. */
export function onlineIn(status: unknown): Online {
  const hunters = huntersIn(status);
  if (hunters === null) return { hunters };
  const said = status as Record<string, unknown>;
  const details = DETAILS.filter((name) => said[name] !== undefined);
  return { hunters, ...Object.fromEntries(details.map((name) => [name, said[name]])) };
}

/**
 * The body as text, or null if it is past `limit` bytes. Checks the declared
 * length first, then reads a piece at a time so an unbounded body can't make
 * the Worker buffer it all.
 */
async function readBody(res: Response, limit: number): Promise<string | null> {
  const declared = res.headers.get("content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (declared.trim() === "" || !Number.isInteger(length) || length < 0 || length > limit) {
      await res.body?.cancel();
      return null;
    }
  }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > limit) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

export async function handleOnline(
  request: Request,
  env: OnlineEnv,
  fetcher: typeof fetch = fetch,
  cache: Cache | undefined = (globalThis as { caches?: { default?: Cache } }).caches?.default,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, {
      status: 405,
      headers: { allow: "GET, HEAD", ...SECURITY_HEADERS },
    });
  }
  const key = new Request(`https://cache.invalid${ONLINE_PATH}`);
  let cached: Response | undefined;
  try {
    cached = await cache?.match(key);
  } catch {
    // Ignore transient cache read errors and fall through to upstream.
  }
  if (cached) {
    // Keep the security headers even on an entry made before they were added.
    const headers = new Headers(cached.headers);
    headers.set("x-content-type-options", SECURITY_HEADERS["x-content-type-options"]);
    headers.set("referrer-policy", SECURITY_HEADERS["referrer-policy"]);
    if (request.method === "HEAD") {
      // Cancel without awaiting: on a tee'd Response.clone() stream, cancel()
      // only settles once the other branch closes too.
      void cached.body?.cancel().catch(() => {});
      return new Response(null, {
        status: cached.status,
        statusText: cached.statusText,
        headers,
      });
    }
    return new Response(cached.body, {
      status: cached.status,
      statusText: cached.statusText,
      headers,
    });
  }
  let online: Online = { hunters: null };
  try {
    const res = await fetcher(env.ADHOC_STATUS_URL || DEFAULT_STATUS_URL, {
      signal: AbortSignal.timeout(ANSWER_MS),
    });
    if (res.ok) {
      const body = await readBody(res, MAX_BODY_BYTES);
      if (body !== null) online = onlineIn(JSON.parse(body));
    }
  } catch {
    // Unreachable, too slow, too big, or not JSON: the page says nothing.
  }
  const ttl = online.hunters === null ? ERROR_TTL : CACHE_SECONDS;
  const response = new Response(JSON.stringify(online), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": `public, max-age=${ttl}`,
      ...SECURITY_HEADERS,
    },
  });
  if (cache) {
    try {
      await cache.put(key, response.clone());
    } catch {
      // Cache write failure shouldn't drop the response or its security headers.
    }
  }
  if (request.method === "HEAD") {
    return new Response(null, { status: response.status, headers: response.headers });
  }
  return response;
}
