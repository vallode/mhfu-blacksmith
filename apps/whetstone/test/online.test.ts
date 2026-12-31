import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ERROR_TTL,
  MAX_BODY_BYTES,
  ONLINE_PATH,
  handleOnline,
  huntersIn,
} from "../cloudflare/online.js";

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

const get = (method = "GET") =>
  new Request(`https://whetstone.vallode.com${ONLINE_PATH}`, { method });

const answering = (body: unknown, status = 200) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

function secure(res: Response): void {
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
}

test("huntersIn takes a whole, non-negative count and nothing else", () => {
  assert.equal(huntersIn({ hunters: 3, village: 1, halls: [] }), 3);
  assert.equal(huntersIn({ hunters: 0 }), 0);
  assert.equal(huntersIn({ hunters: -1 }), null);
  assert.equal(huntersIn({ hunters: 1.5 }), null);
  assert.equal(huntersIn({ hunters: "3" }), null);
  assert.equal(huntersIn({}), null);
  assert.equal(huntersIn(null), null);
});

test("passes on where hunters are and what they hunt, and no other field of the answer", async () => {
  const status = {
    hunters: 3,
    village: 1,
    halls: [
      { hall: 8, hunters: 2, out: [{ hunters: 2, minutes: 4, quest: "Sandstorm Summoner" }] },
    ],
    training: 0,
    pingMs: 75,
    hours: [1, 3],
  };
  const res = await handleOnline(get(), {}, answering({ ...status, secret: "x" }));
  assert.deepEqual(await res.json(), status);
  // No count, no details: the server's answer isn't one.
  const broken = await handleOnline(get(), {}, answering({ ...status, hunters: "3" }));
  assert.deepEqual(await broken.json(), { hunters: null });
});

test("a full server's answer fits", async () => {
  const party = { hunters: 1, minutes: 50, quest: "Q".repeat(60), monster: 41, stars: 8, rank: 2 };
  const halls = Array.from({ length: 24 }, (_, i) => ({
    ...{ hall: i + 1, hunters: 16, lastRank: 3 },
    out: Array.from({ length: 16 }, () => ({ ...party, limit: 50 })),
  }));
  const res = await handleOnline(get(), {}, answering({ hunters: 384, village: 0, halls }));
  assert.equal(((await res.json()) as { hunters: number }).hunters, 384);
});

test("passes on the server's hunter count and caches it", async () => {
  const { held, cache } = memoryCache();
  let asked = "";
  const fetcher = (async (url: string) => {
    asked = url;
    return new Response(JSON.stringify({ hunters: 4, village: 2, halls: [] }));
  }) as unknown as typeof fetch;
  const res = await handleOnline(
    get(),
    { ADHOC_STATUS_URL: "http://example.test/status" },
    fetcher,
    cache,
  );
  assert.equal(asked, "http://example.test/status");
  assert.deepEqual(await res.json(), { hunters: 4, village: 2, halls: [] });
  assert.match(res.headers.get("cache-control")!, /max-age=30/);
  assert.equal(res.headers.get("content-type"), "application/json; charset=utf-8");
  secure(res);
  assert.equal(held.size, 1);
});

test("HEAD gets the headers with no body, from upstream or the cache", async () => {
  const { held, cache } = memoryCache();
  const fetcher = (async () =>
    new Response(JSON.stringify({ hunters: 5 }))) as unknown as typeof fetch;
  const res = await handleOnline(get("HEAD"), {}, fetcher, cache);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "");
  assert.equal(res.headers.get("content-type"), "application/json; charset=utf-8");
  assert.match(res.headers.get("cache-control")!, /max-age=30/);
  secure(res);
  assert.equal(held.size, 1);

  const cached = await handleOnline(
    get("HEAD"),
    {},
    (async () => {
      throw new Error("asked the server");
    }) as unknown as typeof fetch,
    cache,
  );
  assert.equal(cached.status, 200);
  assert.equal(await cached.text(), "");
  secure(cached);

  // A cached stream discarded for HEAD must be cancelled rather than left open.
  let cancelled = false;
  const streamCache = {
    async match() {
      return new Response(
        new ReadableStream({
          cancel() {
            cancelled = true;
          },
        }),
        { headers: { "content-type": "application/json; charset=utf-8" } },
      );
    },
    async put() {},
  } as unknown as Cache;
  const head = await handleOnline(get("HEAD"), {}, answering({ hunters: 9 }), streamCache);
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  assert.equal(cancelled, true);
  secure(head);
});

test("answers from the cache without asking the server", async () => {
  const { cache } = memoryCache();
  await handleOnline(get(), {}, answering({ hunters: 2 }), cache);
  const fetcher = (async () => {
    throw new Error("asked the server");
  }) as unknown as typeof fetch;
  const cached = await handleOnline(get(), {}, fetcher, cache);
  assert.deepEqual(await cached.json(), { hunters: 2 });
  secure(cached);
});

test("a cached answer gets the security headers even if it was stored without them", async () => {
  const cached = {
    async match() {
      return new Response('{"hunters":3}', {
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    },
    async put() {},
  } as unknown as Cache;
  const res = await handleOnline(get(), {}, answering({ hunters: 9 }), cached);
  assert.deepEqual(await res.json(), { hunters: 3 });
  secure(res);
  const head = await handleOnline(get("HEAD"), {}, answering({ hunters: 9 }), cached);
  assert.equal(await head.text(), "");
  secure(head);
});

test("only GET and HEAD are allowed", async () => {
  for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
    const { held, cache } = memoryCache();
    let asked = false;
    const fetcher = (async () => {
      asked = true;
      return new Response('{"hunters":1}');
    }) as unknown as typeof fetch;
    const res = await handleOnline(get(method), {}, fetcher, cache);
    assert.equal(res.status, 405, method);
    assert.equal(res.headers.get("allow"), "GET, HEAD");
    secure(res);
    assert.equal(await res.text(), "");
    assert.equal(asked, false);
    assert.equal(held.size, 0);
  }
});

test("says null and negatively caches it when the server fails, errs or answers nonsense", async () => {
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
    const res = await handleOnline(get(), {}, fetcher, cache);
    assert.deepEqual(await res.json(), { hunters: null });
    assert.equal(res.headers.get("cache-control"), `public, max-age=${ERROR_TTL}`);
    assert.ok(ERROR_TTL > 0 && ERROR_TTL < 30);
    secure(res);
    assert.equal(held.size, 1);
    // A second caller inside the error's cache window doesn't ask again.
    let again = false;
    const cached = await handleOnline(
      get(),
      {},
      (async () => {
        again = true;
        return new Response('{"hunters":9}');
      }) as unknown as typeof fetch,
      cache,
    );
    assert.deepEqual(await cached.json(), { hunters: null });
    assert.equal(again, false);
  }
});

test("rejects an upstream body past MAX_BODY_BYTES by content-length or by streaming", async () => {
  const tooLong = new Response(JSON.stringify({ hunters: 2 }), {
    headers: { "content-length": String(MAX_BODY_BYTES + 1) },
  });
  const badLength = new Response(JSON.stringify({ hunters: 2 }), {
    headers: { "content-length": "not a number" },
  });
  const negativeLength = new Response(JSON.stringify({ hunters: 2 }), {
    headers: { "content-length": "-1" },
  });
  const emptyLength = new Response(JSON.stringify({ hunters: 2 }), {
    headers: { "content-length": "" },
  });

  let cancelled = false;
  const endless = new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(1024).fill(0x20));
      },
      cancel() {
        cancelled = true;
      },
    }),
  );
  const broken = new Response(
    new ReadableStream<Uint8Array>({
      pull() {
        throw new Error("upstream broke");
      },
    }),
  );
  const failing = [
    (async () => tooLong) as unknown as typeof fetch,
    (async () => badLength) as unknown as typeof fetch,
    (async () => negativeLength) as unknown as typeof fetch,
    (async () => emptyLength) as unknown as typeof fetch,
    (async () => endless) as unknown as typeof fetch,
    (async () => broken) as unknown as typeof fetch,
  ];
  for (const fetcher of failing) {
    const { held, cache } = memoryCache();
    const res = await handleOnline(get(), {}, fetcher, cache);
    assert.deepEqual(await res.json(), { hunters: null });
    assert.equal(res.headers.get("cache-control"), `public, max-age=${ERROR_TTL}`);
    secure(res);
    assert.equal(held.size, 1);
  }
  assert.ok(cancelled, "the oversized stream was cancelled");

  // Exactly the limit is allowed.
  const exact = JSON.stringify({ hunters: 7 });
  const padded = exact + " ".repeat(MAX_BODY_BYTES - exact.length);
  const atLimit = (async () =>
    new Response(padded, {
      headers: { "content-length": String(MAX_BODY_BYTES) },
    })) as unknown as typeof fetch;
  assert.deepEqual(await (await handleOnline(get(), {}, atLimit)).json(), { hunters: 7 });
});

test("works with no cache at all", async () => {
  assert.deepEqual(
    await (await handleOnline(get(), {}, answering({ hunters: 1 }), undefined)).json(),
    {
      hunters: 1,
    },
  );
  assert.deepEqual(
    await (await handleOnline(get(), {}, answering({ nope: true }), undefined)).json(),
    {
      hunters: null,
    },
  );
});
