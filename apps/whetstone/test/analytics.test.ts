import assert from "node:assert/strict";
import { test } from "node:test";
import { safeError } from "../analytics/client.js";
import { browser, cutBytes, device, os, toDataPoint } from "../analytics/collect.js";
import { BLOBS, DOUBLES, column } from "../analytics/events.js";
import { handleEvent, MAX_EVENT_BODY, type EventEnv } from "../analytics/worker.js";
import type { DataPoint } from "../analytics/collect.js";
import { discOutcome } from "../update.js";

const UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36";
const facts = { host: "whetstone.vallode.com", country: "ID", userAgent: UA };
const at = (point: DataPoint, name: (typeof BLOBS)[number]) => point.blobs[BLOBS.indexOf(name)];

test("a data point has every column, with the Worker's own facts", () => {
  const point = toDataPoint(
    { event: "disc", session: "abc", region: "eu", ok: true, ms: 12, host: "spoofed" },
    facts,
  )!;
  assert.equal(point.blobs.length, BLOBS.length);
  assert.equal(point.doubles.length, DOUBLES.length);
  assert.deepEqual(point.indexes, ["abc"]);
  assert.equal(at(point, "host"), "whetstone.vallode.com");
  assert.equal(at(point, "device"), "mobile");
  assert.equal(at(point, "region"), "eu");
  assert.equal(point.doubles[DOUBLES.indexOf("ok")], 1);
  assert.equal(column("event"), "blob1");
  assert.equal(column("ms"), "double1");
});

test("bots, unknown events and junk aren't stored", () => {
  assert.equal(toDataPoint({ event: "disc" }, { ...facts, userAgent: "" }), null);
  assert.equal(toDataPoint({ event: "disc" }, { ...facts, userAgent: "Googlebot/2.1" }), null);
  assert.equal(toDataPoint({ event: "nope" }, facts), null);
  for (const userAgent of ["facebookexternalhit/1.1", "WhatsApp/2.23.20.0 A"]) {
    assert.equal(toDataPoint({ event: "disc" }, { ...facts, userAgent }), null);
  }
  const cubot = "Mozilla/5.0 (Linux; Android 10; CUBOT P30) Chrome/120.0 Mobile Safari/537.36";
  assert.ok(toDataPoint({ event: "disc" }, { ...facts, userAgent: cubot }));
  assert.equal(toDataPoint([], facts), null);
  assert.equal(toDataPoint(null, facts), null);
});

test("the User-Agent is read and long text is cut at a character", () => {
  assert.deepEqual([device(UA), browser(UA), os(UA)], ["mobile", "Chrome", "Android"]);
  assert.equal(cutBytes("ééé", 3), "é");
  assert.equal(safeError("Unexpected token 'x', \"secret\" is not valid JSON"), "Unreadable JSON");
  assert.equal(safeError("Array buffer allocation failed"), "Array buffer allocation failed");
});

function env(allowed = true): EventEnv & { points: DataPoint[] } {
  const points: DataPoint[] = [];
  return {
    points,
    EVENTS: { writeDataPoint: (point) => points.push(point) },
    EVENT_LIMITER: { limit: async () => ({ success: allowed }) },
  };
}

function secure(res: Response): void {
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
}

function post(
  body: string,
  headers: Record<string, string> = { "sec-fetch-site": "same-origin" },
): Request {
  return new Request("https://whetstone.vallode.com/e", {
    method: "POST",
    body,
    headers: { "user-agent": UA, "cf-connecting-ip": "192.0.2.1", ...headers },
  });
}

test("the Worker takes the page's events and refuses the rest", async () => {
  const ok = env();
  const accepted = await handleEvent(post('{"event":"builder"}'), ok);
  assert.equal(accepted.status, 204);
  secure(accepted);
  assert.equal(ok.points.length, 1);

  const refused = env();
  const statuses = [
    new Request("https://whetstone.vallode.com/e"),
    post("{}", { "sec-fetch-site": "cross-site" }),
    post("x".repeat(MAX_EVENT_BODY + 1)),
    post("nope"),
  ];
  const got = [];
  for (const request of statuses) {
    const response = await handleEvent(request, refused);
    secure(response);
    got.push(response.status);
  }
  assert.deepEqual(got, [405, 403, 413, 400]);
  const limited = await handleEvent(post('{"event":"builder"}'), env(false));
  assert.equal(limited.status, 429);
  secure(limited);
  // No content-length: the read stops at the limit.
  let cancelled = false;
  const endless = new ReadableStream<Uint8Array>({
    pull: (controller) => controller.enqueue(new Uint8Array(1024)),
    cancel: () => {
      cancelled = true;
    },
  });
  const chunked = new Request("https://whetstone.vallode.com/e", {
    method: "POST",
    body: endless,
    headers: { "sec-fetch-site": "same-origin" },
    duplex: "half",
  } as RequestInit);
  assert.equal((await handleEvent(chunked, refused)).status, 413);
  assert.ok(cancelled);
  assert.equal(refused.points.length, 0);
});

test("events must come from this site: same-origin or a matching Origin, never both wrong", async () => {
  const allowed = [
    // Sec-Fetch-Site: same-origin alone, the default post() headers.
    post('{"event":"builder"}'),
    // A matching Origin alone, without Fetch Metadata.
    post('{"event":"builder"}', { origin: "https://whetstone.vallode.com" }),
    // Both agreeing.
    post('{"event":"builder"}', {
      origin: "https://whetstone.vallode.com",
      "sec-fetch-site": "same-origin",
    }),
    // Firefox sends Origin: null on no-cors sendBeacon under Referrer-Policy: no-referrer.
    post('{"event":"builder"}', {
      origin: "null",
      "sec-fetch-site": "same-origin",
    }),
  ];
  for (const request of allowed) {
    const e = env();
    const response = await handleEvent(request, e);
    assert.equal(response.status, 204);
    secure(response);
    assert.equal(e.points.length, 1);
  }

  const refused = [
    // Neither header.
    post('{"event":"builder"}', {}),
    // A different Origin, even when Fetch Metadata says same-origin.
    post('{"event":"builder"}', {
      origin: "https://evil.example",
      "sec-fetch-site": "same-origin",
    }),
    // Cross-site Fetch Metadata without an Origin.
    post('{"event":"builder"}', { "sec-fetch-site": "cross-site" }),
    // A cross-site header even with a matching Origin is still refused.
    post('{"event":"builder"}', {
      origin: "https://whetstone.vallode.com",
      "sec-fetch-site": "cross-site",
    }),
    // Origin: null without same-origin Fetch Metadata (e.g. sandboxed iframe or cross-site).
    post('{"event":"builder"}', { origin: "null" }),
    post('{"event":"builder"}', { origin: "null", "sec-fetch-site": "cross-site" }),
    // A matching Origin is for this URL's origin, not another host.
    new Request("https://preview.vallode.com/e", {
      method: "POST",
      body: '{"event":"builder"}',
      headers: { origin: "https://whetstone.vallode.com" },
    }),
  ];
  for (const request of refused) {
    const e = env();
    const response = await handleEvent(request, e);
    assert.equal(response.status, 403);
    secure(response);
    assert.equal(e.points.length, 0);
  }
});

test("the disc check's outcome in one word", () => {
  const disc = {
    type: "checked" as const,
    discId: "ULES01213",
    region: "eu",
    supported: true,
    patched: false,
    previous: null,
    undoProblem: null,
    fuc: false,
    saveFolderMoved: false,
  };
  const current = "2026.12.22";
  const made = (version: string) => ({ patched: true, previous: { version, settings: "WSx" } });
  const outcome = (over: object) => discOutcome({ ...disc, ...over }, current, []);
  assert.equal(outcome({}), "new");
  assert.equal(outcome(made("2026.12.01")), "update");
  assert.equal(outcome(made("2026.12.30")), "newer");
  assert.equal(outcome({ supported: false }), "unsupported");
  assert.equal(outcome({ ...made("2026.12.01"), supported: false }), "unsupported");
  assert.equal(
    outcome({ patched: true, undoProblem: { newer: false, reason: "damaged" } }),
    "cant-undo",
  );
  assert.equal(
    outcome({ patched: true, undoProblem: { newer: true, reason: "format 9" } }),
    "newer",
  );
  assert.equal(outcome({ patched: true }), "old-patch");
});
