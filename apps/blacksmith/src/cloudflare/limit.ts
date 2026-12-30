/**
 * The limit on drawing set cards, and the online server's. A card is cached once
 * drawn, but there is one for every code, so a script asking for new codes would otherwise
 * have the Worker render without end. Pure and free of the Workers runtime,
 * so it is tested in Node (test/worker-limit.test.ts).
 */

/** A rate limiting binding (`ratelimits` in wrangler.jsonc). */
export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/**
 * What an address is counted as: an IPv4 address as it is, an IPv6 address by
 * its /64, since one connection usually has all of that to send from.
 */
function addressKey(address: string): string {
  // A dot is IPv4, bare or mapped into IPv6.
  if (!address.includes(":") || address.includes(".")) return address;
  const [head, tail] = address.toLowerCase().split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const rest = tail ? tail.split(":") : [];
    groups.push(...Array<string>(8 - groups.length - rest.length).fill("0"), ...rest);
  }
  const prefix = groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16));
  return `${prefix.join(":")}::/64`;
}

/**
 * Whether this request's address may have a card drawn. Open when there is
 * nothing to count by (no binding or no address) and when the limiter fails:
 * a limiter hiccup shouldn't cost links their images.
 */
export async function mayDraw(request: Request, limiter?: RateLimiter): Promise<boolean> {
  const address = request.headers.get("cf-connecting-ip");
  if (!address || !limiter) return true;
  try {
    return (await limiter.limit({ key: addressKey(address) })).success;
  } catch (e) {
    console.error("Rate limit failed", e);
    return true;
  }
}

/** The answer past the limit: not kept, so the same link works a minute on. */
export function tooManyCards(): Response {
  return new Response("Too many cards, try again in a minute", {
    status: 429,
    headers: { "Retry-After": "60", "Cache-Control": "no-store" },
  });
}
