import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { DataPoint } from "../analytics/collect.js";
import worker from "../cloudflare/worker.js";

const ORIGIN = "https://whetstone.vallode.com";

function secure(res: Response): void {
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
}

test("the Worker answers its own addresses and leaves the rest to the assets", async (t) => {
  const asked: string[] = [];
  const points: DataPoint[] = [];
  const env = {
    ADHOC_STATUS_URL: "http://example.test/status",
    EVENTS: { writeDataPoint: (point: DataPoint) => points.push(point) },
    ASSETS: {
      fetch: async (request: Request) => {
        asked.push(new URL(request.url).pathname);
        return new Response(null, { status: 404 });
      },
    },
  };
  t.mock.method(globalThis, "fetch", async () => new Response('{"hunters":4}'));

  const online = await worker.fetch(new Request(`${ORIGIN}/online.json`), env);
  assert.deepEqual(await online.json(), { hunters: 4 });
  secure(online);

  const event = new Request(`${ORIGIN}/e`, {
    method: "POST",
    body: '{"event":"builder"}',
    headers: {
      "sec-fetch-site": "same-origin",
      "user-agent": "Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36",
    },
  });
  const accepted = await worker.fetch(event, env);
  assert.equal(accepted.status, 204);
  secure(accepted);
  assert.equal(points.length, 1);
  assert.deepEqual(asked, []);

  assert.equal((await worker.fetch(new Request(`${ORIGIN}/nope`), env)).status, 404);
  assert.deepEqual(asked, ["/nope"]);
});

test("the Worker refuses other methods on /online.json and unsafe events", async (t) => {
  const env = {
    ADHOC_STATUS_URL: "http://example.test/status",
    EVENTS: { writeDataPoint: () => {} },
    ASSETS: {
      fetch: async () => new Response(null, { status: 404 }),
    },
  };
  let fetched = false;
  t.mock.method(globalThis, "fetch", async () => {
    fetched = true;
    return new Response('{"hunters":4}');
  });

  const post = await worker.fetch(new Request(`${ORIGIN}/online.json`, { method: "POST" }), env);
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET, HEAD");
  secure(post);
  assert.equal(fetched, false);

  const noSite = await worker.fetch(
    new Request(`${ORIGIN}/e`, {
      method: "POST",
      body: '{"event":"builder"}',
      headers: { "user-agent": "Mozilla/5.0" },
    }),
    env,
  );
  assert.equal(noSite.status, 403);
  secure(noSite);

  const wrongOrigin = await worker.fetch(
    new Request(`${ORIGIN}/e`, {
      method: "POST",
      body: '{"event":"builder"}',
      headers: { origin: "https://evil.example", "sec-fetch-site": "same-origin" },
    }),
    env,
  );
  assert.equal(wrongOrigin.status, 403);
  secure(wrongOrigin);

  const getEvent = await worker.fetch(new Request(`${ORIGIN}/e`), env);
  assert.equal(getEvent.status, 405);
  secure(getEvent);
});

test("the Worker runs first for the addresses it answers", () => {
  const config = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  assert.match(config, /"run_worker_first": \["\/online\.json", "\/e"\]/);
  assert.match(config, /"name": "EVENT_LIMITER"[\s\S]*?"limit": 60, "period": 60/);
});

test("the discs' Discord link and old invite links redirect", () => {
  const lines = readFileSync(new URL("../_redirects", import.meta.url), "utf8").split("\n");
  const redirects = new Map(
    lines
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => line.split(" ") as [string, string]),
  );
  assert.match(redirects.get("/link") ?? "", /^https:\/\/discord\.gg\//);
  for (const from of ["/invite", "/invite/", "/invite.html"]) {
    assert.equal(redirects.get(from), "/build", from);
  }
});

test("the Worker doesn't let a 404 be cached, whatever _headers put on it", async () => {
  const answer = (status: number) => ({
    ADHOC_STATUS_URL: "http://example.test/status",
    EVENTS: { writeDataPoint: () => {} },
    ASSETS: {
      fetch: async () =>
        new Response(null, { status, headers: { "cache-control": "public, immutable" } }),
    },
  });
  const request = new Request(`${ORIGIN}/style.00000000.css`);
  const missing = await worker.fetch(request, answer(404));
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("cache-control"), "no-store");
  const found = await worker.fetch(request, answer(200));
  assert.equal(found.headers.get("cache-control"), "public, immutable");
});
