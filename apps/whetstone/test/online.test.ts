import assert from "node:assert/strict";
import { test } from "node:test";
import { handleOnline, huntersIn } from "../cloudflare/online.js";

/** A Cache that holds what it's given, keyed by URL. */
function memoryCache() {
  const held = new Map<string, Response>();
  return {
    held,
    cache: {
      async match(key: Request) {
        return held.get(key.url)?.clone();
      },
      async put(key: Request, res: Response) {
        held.set(key.url, res);
      },
    } as unknown as Cache,
  };
}

const answering = (body: unknown, status = 200) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

test("huntersIn takes a whole, non-negative count and nothing else", () => {
  assert.equal(huntersIn({ hunters: 3, village: 1, halls: [] }), 3);
  assert.equal(huntersIn({ hunters: 0 }), 0);
  assert.equal(huntersIn({ hunters: -1 }), null);
  assert.equal(huntersIn({ hunters: 1.5 }), null);
  assert.equal(huntersIn({ hunters: "3" }), null);
  assert.equal(huntersIn({}), null);
  assert.equal(huntersIn(null), null);
});

test("passes on the server's hunter count and caches it", async () => {
  const { held, cache } = memoryCache();
  let asked = "";
  const fetcher = (async (url: string) => {
    asked = url;
    return new Response(JSON.stringify({ hunters: 4, village: 2, halls: [] }));
  }) as unknown as typeof fetch;
  const res = await handleOnline(
    { ADHOC_STATUS_URL: "http://example.test/status" },
    fetcher,
    cache,
  );
  assert.equal(asked, "http://example.test/status");
  assert.deepEqual(await res.json(), { hunters: 4 });
  assert.match(res.headers.get("cache-control")!, /max-age=30/);
  assert.equal(held.size, 1);
});

test("answers from the cache without asking the server", async () => {
  const { cache } = memoryCache();
  await handleOnline({}, answering({ hunters: 2 }), cache);
  const fetcher = (async () => {
    throw new Error("asked the server");
  }) as unknown as typeof fetch;
  assert.deepEqual(await (await handleOnline({}, fetcher, cache)).json(), { hunters: 2 });
});

test("says null, uncached, when the server fails, errs or answers nonsense", async () => {
  const failing = [
    (async () => {
      throw new Error("unreachable");
    }) as unknown as typeof fetch,
    answering({ hunters: 2 }, 500),
    answering({ nope: true }),
    (async () => new Response("not json")) as unknown as typeof fetch,
  ];
  for (const fetcher of failing) {
    const { held, cache } = memoryCache();
    assert.deepEqual(await (await handleOnline({}, fetcher, cache)).json(), { hunters: null });
    assert.equal(held.size, 0);
  }
});

test("works with no cache at all", async () => {
  assert.deepEqual(await (await handleOnline({}, answering({ hunters: 1 }), undefined)).json(), {
    hunters: 1,
  });
});
