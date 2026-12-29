/**
 * The Worker's side of the builder's events: takes the page's (client.ts) at
 * EVENT_PATH and writes them to the EVENTS Analytics Engine dataset. Without
 * the binding (a local run, a preview) they're accepted and dropped.
 * `pnpm analytics` reads them back (report.mts). Each address may send 60
 * events a minute (EVENT_LIMITER), a coarse flood guard; a script can still
 * send plausible events slowly.
 */
import { toDataPoint, type Dataset } from "./collect.js";
import type { EventBody } from "./events.js";

export interface EventEnv {
  EVENTS?: Dataset;
  /** Events per minute from one address (wrangler.jsonc); the address isn't stored. */
  EVENT_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

/** Bodies longer than this are refused before parsing. */
export const MAX_EVENT_BODY = 4096;

/** Headers every Worker answer carries (cloudflare/worker.ts). */
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

const empty = (status: number) => new Response(null, { status, headers: SECURITY_HEADERS });

/** Writes one event, with what the request says about its sender. Never throws. */
function record(request: Request, env: EventEnv, body: EventBody | unknown): void {
  try {
    const cf = (request as Request & { cf?: { country?: string } }).cf;
    const point = toDataPoint(body, {
      host: new URL(request.url).host,
      country: cf?.country ?? "",
      userAgent: request.headers.get("user-agent") ?? "",
    });
    if (point) env.EVENTS?.writeDataPoint(point);
  } catch (error) {
    console.error("writeDataPoint failed", error);
  }
}

/** Whether this request's address may still write events; a failing limiter lets them through. */
async function allowEvent(request: Request, env: EventEnv): Promise<boolean> {
  const address = request.headers.get("cf-connecting-ip");
  if (!address || !env.EVENT_LIMITER) return true;
  try {
    return (await env.EVENT_LIMITER.limit({ key: address })).success;
  } catch (error) {
    console.error("rate limit failed", error);
    return true;
  }
}

/**
 * The body as text, or null past MAX_EVENT_BODY bytes. Read a piece at a time,
 * so a long body with no content-length is dropped rather than buffered.
 */
async function eventText(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_EVENT_BODY) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > MAX_EVENT_BODY) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

export async function handleEvent(request: Request, env: EventEnv): Promise<Response> {
  if (request.method !== "POST") return empty(405);
  // Events come from the site's own page: Fetch Metadata says same-origin, or
  // the Origin header names this site. Under Referrer-Policy: no-referrer,
  // Firefox sets `Origin: null` on no-cors sendBeacon POSTs, which is only
  // accepted when Fetch Metadata proves `same-origin`.
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  const sameOrigin = new URL(request.url).origin;
  const originOk = origin === sameOrigin || (origin === "null" && site === "same-origin");
  if (origin !== null && !originOk) return empty(403);
  if (site && site !== "same-origin") return empty(403);
  if (site !== "same-origin" && origin !== sameOrigin) return empty(403);
  if (!(await allowEvent(request, env))) return empty(429);
  const text = await eventText(request);
  if (text === null) return empty(413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return empty(400);
  }
  record(request, env, body);
  return empty(204);
}
