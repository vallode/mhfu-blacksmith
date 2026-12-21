import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DASHBOARD_HTML } from "../src/dashboard.js";
import { parseLine } from "../src/history.js";
import { LOOK, SPRITES, themeTokens, utilityImage } from "../src/look.js";
import { eventSender, startServer } from "../src/server.js";

test("the dashboard's script parses", () => {
  const script = /<script>([\s\S]*)<\/script>/.exec(DASHBOARD_HTML)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new Function(script));
});

test("the look reads the site's tokens, not those of blocks inside its @theme, and its frames", () => {
  const css =
    "a { --not: 0; } @theme static { --spacing: 0.4rem; @keyframes k { from { --nested: 0; } }" +
    " --color-stat:\n  #ffff50; } @utility card-frame-teal { border-style: solid;" +
    ' border-image-source: url("data:image/png;base64,AAAA"); }';
  assert.deepEqual(Object.fromEntries(themeTokens(css)), {
    "--spacing": "0.4rem",
    "--color-stat": "#ffff50",
  });
  assert.equal(utilityImage(css, "card-frame-teal"), "data:image/png;base64,AAAA");
  // card-frame isn't card-frame-teal.
  assert.throws(() => utilityImage(css, "card-frame"), /card-frame/);
  assert.throws(() => themeTokens("@theme { --spacing: 1px; }"), /no colour tokens/);
});

test("every token, frame and sprite the dashboard names is in its look", () => {
  const page = DASHBOARD_HTML.replace(LOOK, "");
  assert.notEqual(page, DASHBOARD_HTML);
  // The look's properties, and the page's own (in its style and style attributes).
  const defined = new Set([...DASHBOARD_HTML.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  // What the page names: in var(), and as strings its script puts in var().
  const used = new Set([
    ...[...page.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]),
    ...[...page.matchAll(/"(--[\w-]+)"/g)].map((m) => m[1]),
  ]);
  assert.ok(
    used.has("--sprite-whetstone") && used.has("--color-gem-cyan") && used.has("--sprite-note"),
  );
  for (const name of used) assert.ok(defined.has(name), `${name} isn't defined`);
  // And each sprite the look carries is one the page shows.
  for (const name of Object.keys(SPRITES)) assert.ok(used.has(`--sprite-${name}`), name);
  for (const name of Object.keys(SPRITES)) {
    assert.match(LOOK, new RegExp(`--sprite-${name}:url\\("data:(image|font)/`));
  }
  assert.match(LOOK, /^@font-face\{font-family:"BIZ UDGothic";[^}]*url\("data:font\/woff2;base64,/);
  assert.match(LOOK, /--image-card-frame-teal:url\("data:image\/png;base64,/);
});

function get(port: number, path: string): Promise<{ status: number; type?: string; body: string }> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port, path }, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () =>
          resolve({ status: res.statusCode!, type: res.headers["content-type"], body }),
        );
      })
      .on("error", reject);
  });
}

/** Reads server-sent events from /events until `count` have come. */
function events(port: number, count: number): Promise<{ event: string; data: any }[]> {
  return new Promise((resolve, reject) => {
    const got: { event: string; data: any }[] = [];
    const req = http.get({ host: "127.0.0.1", port, path: "/events" }, (res) => {
      assert.equal(res.headers["content-type"], "text/event-stream");
      let buf = "";
      res.on("data", (chunk) => {
        buf += chunk;
        let end;
        while ((end = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, end);
          buf = buf.slice(end + 2);
          const event = /^event: (.*)$/m.exec(block)![1]!;
          const data = JSON.parse(/^data: (.*)$/m.exec(block)![1]!);
          got.push({ event, data });
          if (got.length === count) {
            req.destroy();
            resolve(got);
          }
        }
      });
    });
    req.on("error", (e) => (got.length < count ? reject(e) : undefined));
  });
}

test("the stats port serves the dashboard, its events and the stats", async () => {
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statsPort: 0,
    flushMs: 0,
    release: "abc1234",
    sampleMs: 20,
  });
  try {
    const page = await get(server.statsPort, "/");
    assert.equal(page.status, 200);
    assert.equal(page.type, "text/html; charset=utf-8");
    assert.equal(page.body, DASHBOARD_HTML);

    const stats = await get(server.statsPort, "/stats");
    assert.equal(JSON.parse(stats.body).release, "abc1234");
    assert.equal((await get(server.statsPort, "/nothing")).status, 404);

    const [hello, sample] = await events(server.statsPort, 2);
    assert.equal(hello!.event, "hello");
    assert.equal(hello!.data.release, "abc1234");
    assert.ok(Array.isArray(hello!.data.recent));
    assert.ok(Array.isArray(hello!.data.minutes));
    assert.deepEqual(hello!.data.live.groups, []);
    assert.equal(sample!.event, "sample");
    assert.equal(sample!.data.sample.hunters, 0);
    assert.equal(typeof sample!.data.sample.cpu, "number");
    assert.deepEqual(sample!.data.live.clients, {});
    assert.ok(Array.isArray(hello!.data.log));

    // The log: every line the server logs, found by words, a MAC with colons, or level.
    server.book.add('login 0200000000aa "Aly" WHST00002 from ::1');
    server.book.add("error from ctl 0200000000aa: Error: boom", "error");
    server.book.add('join 0200000000bb "Bo" POKKE');
    const all = await get(server.statsPort, "/log");
    assert.equal(all.type, "text/plain; charset=utf-8");
    assert.match(all.body, /Z login 0200000000aa "Aly"/);
    assert.match(all.body, /Z ERROR error from ctl/);
    const found = JSON.parse(
      (await get(server.statsPort, "/log?format=json&q=02:00:00:00:00:aa")).body,
    );
    assert.deepEqual(
      found.map((l: { text: string }) => l.text.split(" ")[0]),
      ["login", "error"],
    );
    const errors = JSON.parse((await get(server.statsPort, "/log?format=json&level=error")).body);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].level, "error");
    const last = JSON.parse((await get(server.statsPort, "/log?format=json&limit=1")).body);
    assert.equal(last[0].text, 'join 0200000000bb "Bo" POKKE');
  } finally {
    await server.close();
  }
});

test("close ends a dashboard that is still listening", async () => {
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statsPort: 0,
    flushMs: 0,
    sampleMs: 20,
  });
  const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port: server.statsPort, path: "/events" }, resolve)
      .on("error", reject);
  });
  const ended = new Promise<void>((resolve) => res.on("close", () => resolve()));
  res.resume();
  await server.close();
  await ended;
});

test("the dashboard starts from the saved history", async () => {
  const dir = mkdtempSync(join(tmpdir(), "adhoc-dashboard-"));
  const historyFile = join(dir, "history.jsonl");
  const at = Math.floor(Date.now() / 60_000) * 60_000 - 5 * 60_000;
  const saved = {
    at,
    hunters: 12,
    village: 8,
    halls: 4,
    connections: 30,
    msgsIn: 100,
    bytesIn: 2000,
    bytesOut: 5000,
    pdpIn: 90,
    refused: 0,
    cpu: 0.05,
    rss: 1e8,
  };
  // As an older release wrote it, before the health fields.
  writeFileSync(historyFile, JSON.stringify(saved) + "\n");
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statsPort: 0,
    flushMs: 0,
    sampleMs: 20,
    historyFile,
  });
  try {
    const [hello] = await events(server.statsPort, 1);
    // A line from before the health fields reads them as 0.
    assert.deepEqual(hello!.data.minutes, [{ ...saved, lag: 0, errors: 0, logins: 0, logouts: 0 }]);
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an event stream sends while its reader keeps up, and is dropped once too much waits", () => {
  const written: string[] = [];
  let destroyed = 0;
  const res = {
    writableLength: 0,
    write(chunk: string) {
      written.push(chunk);
    },
    destroy() {
      destroyed++;
    },
  };
  const send = eventSender(res, 100);
  assert.equal(send("sample", { n: 1 }), true);
  assert.deepEqual(written, ['event: sample\ndata: {"n":1}\n\n']);
  res.writableLength = 100;
  assert.equal(send("sample", { n: 2 }), true, "at the limit, not past it");
  res.writableLength = 101;
  assert.equal(send("sample", { n: 3 }), false);
  assert.equal(written.length, 2);
  assert.equal(destroyed, 1);
});

test("closing the server saves the minute under way", async () => {
  const dir = mkdtempSync(join(tmpdir(), "adhoc-dashboard-"));
  const historyFile = join(dir, "history.jsonl");
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statsPort: 0,
    flushMs: 0,
    sampleMs: 20,
    historyFile,
  });
  try {
    while (server.monitor!.history().recent.length < 3) await new Promise((r) => setTimeout(r, 10));
  } finally {
    await server.close();
  }
  const lines = readFileSync(historyFile, "utf8").trim().split("\n");
  rmSync(dir, { recursive: true, force: true });
  const last = parseLine(lines[lines.length - 1]!)!;
  assert.equal(last.at, Math.floor(Date.now() / 60_000) * 60_000);
  assert.equal(last.hunters, 0);
});
