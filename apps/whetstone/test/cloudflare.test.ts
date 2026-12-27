import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { DataPoint } from "../analytics/collect.js";
import worker from "../cloudflare/worker.js";

const ORIGIN = "https://whetstone.vallode.com";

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

  const event = new Request(`${ORIGIN}/e`, {
    method: "POST",
    body: '{"event":"builder"}',
    headers: { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36" },
  });
  assert.equal((await worker.fetch(event, env)).status, 204);
  assert.equal(points.length, 1);
  assert.deepEqual(asked, []);

  assert.equal((await worker.fetch(new Request(`${ORIGIN}/nope`), env)).status, 404);
  assert.deepEqual(asked, ["/nope"]);
});

test("the Worker runs first for the addresses it answers", () => {
  const config = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  assert.match(config, /"run_worker_first": \["\/online\.json", "\/e"\]/);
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
