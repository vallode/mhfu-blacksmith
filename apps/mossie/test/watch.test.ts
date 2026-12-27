import assert from "node:assert/strict";
import { test } from "node:test";
import { StatusMessage, type StatusNamespace } from "../src/adhoc-status.js";
import type { BackupBucket } from "../src/backups.js";
import { parseServers, watch, type WatchEnv } from "../src/watch.js";

const MINUTE = 60_000;
/** On the hour. */
const START = Date.parse("2026-12-27T08:00:00Z");

function store(): StatusNamespace {
  const values = new Map<string, unknown>();
  const object = new StatusMessage({
    storage: {
      get: async <T>(key: string) => values.get(key) as T | undefined,
      put: async (key, value) => void values.set(key, value),
    },
  });
  return {
    idFromName: (name) => name,
    get: () => ({ fetch: (url, init) => object.fetch(new Request(url, init)) }),
  };
}

function world(newest?: string) {
  const w = {
    down: new Set<string>(),
    posts: [] as string[],
    discord: 204,
    minute: 0,
    backups: newest ? [newest] : [],
    env: {} as WatchEnv,
    async run(minutes = 1) {
      for (let k = 0; k < minutes; k++) await watch(w.env, START + w.minute++ * MINUTE, fetcher);
    },
  };
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://discord/hook") {
      if (w.discord < 400) w.posts.push(JSON.parse(String(init?.body)).content);
      return new Response(null, { status: w.discord });
    }
    if (w.down.has(new URL(url).hostname)) throw new Error("unreachable");
    return Response.json({ hunters: 0, village: 0, halls: [] });
  }) as typeof fetch;
  w.env = {
    ALERT_WEBHOOK: "https://discord/hook",
    ADHOC_WATCH: "EU=http://eu/status,SG=http://sg/status",
    STATUS_MESSAGE: store(),
    BACKUPS: {
      list: async () => ({ objects: w.backups.map((key) => ({ key })) }),
    } as unknown as BackupBucket,
  };
  return w;
}

test("the servers' list is read; what isn't name=url is left out", () => {
  assert.deepEqual(parseServers("A b = http://x/s?a=1 ,junk,=http://y,C="), [
    { name: "A b", url: "http://x/s?a=1" },
  ]);
  assert.deepEqual(parseServers(undefined), []);
});

test("a server down for three checks is said once, and once when it's back", async () => {
  const w = world();
  await w.run();
  w.down.add("eu");
  await w.run(2);
  assert.deepEqual(w.posts, []);
  await w.run(5);
  assert.equal(w.posts.length, 1);
  assert.match(w.posts[0]!, /EU is down/);
  w.down.clear();
  await w.run(3);
  assert.equal(w.posts.length, 2);
  assert.match(w.posts[1]!, /EU is back\*\*, after 7 min/);
});

test("a server that comes and goes isn't said each time", async () => {
  const w = world("links-2026-12-27T0800Z.db.gz");
  for (let k = 0; k < 10; k++) {
    w.down.add("sg");
    await w.run(3);
    w.down.clear();
    await w.run();
  }
  assert.equal(w.posts.length, 1);
});

test("a restart says nothing, and the next one counts from the start", async () => {
  const w = world();
  for (let k = 0; k < 3; k++) {
    w.down.add("sg");
    await w.run(2);
    w.down.clear();
    await w.run();
  }
  assert.deepEqual(w.posts, []);
});

test("an alert Discord doesn't take is tried again the next minute", async () => {
  const w = world();
  w.down.add("eu").add("sg");
  await w.run(2);
  w.discord = 500;
  await assert.rejects(w.run(), /500/);
  w.discord = 204;
  await w.run(2);
  assert.equal(w.posts.length, 2, "one a server");
  w.down.clear();
  await w.run(2);
  w.discord = 500;
  await assert.rejects(w.run(), /500/);
  w.discord = 204;
  await w.run(2);
  assert.equal(w.posts.length, 4, "that it's back, too");
});

test("backups that stop are said once, and once when they come again", async () => {
  const w = world("links-2026-12-27T0800Z.db.gz");
  await w.run(150);
  assert.deepEqual(w.posts, [], "2.5 hours is fine");
  await w.run(180);
  assert.equal(w.posts.length, 1);
  assert.match(w.posts[0]!, /No backups.*<t:1798358400:f>/);
  w.backups.push("links-2026-12-27T1300Z.db.gz");
  await w.run(120);
  assert.equal(w.posts.length, 2);
  assert.match(w.posts[1]!, /coming in again\*\*$/, "no time: it was noticed later");
});

test("a backup alert Discord doesn't take is tried again the next minute", async () => {
  const w = world();
  await w.run(32);
  w.discord = 500;
  await assert.rejects(w.run(), /500/);
  w.discord = 204;
  await w.run();
  assert.equal(w.posts.length, 1);
});

test("no backup at all is said; with no bucket, nothing", async () => {
  const w = world();
  await w.run(33);
  assert.match(w.posts[0]!, /there are none/);
  const none = world();
  none.env.BACKUPS = undefined;
  await none.run(33);
  assert.deepEqual(none.posts, []);
});

test("a bucket that can't be read is said, but not one failed reading", async () => {
  const w = world("links-2026-12-27T0800Z.db.gz");
  const { list } = w.env.BACKUPS!;
  const broken = async () => {
    throw new Error("no such bucket");
  };
  await w.run(30);
  w.env.BACKUPS!.list = broken;
  await w.run();
  w.env.BACKUPS!.list = list;
  await w.run(59);
  assert.deepEqual(w.posts, []);
  w.env.BACKUPS!.list = broken;
  await w.run(5);
  assert.equal(w.posts.length, 1);
  assert.match(w.posts[0]!, /can't be read \(no such bucket\)/);
});

test("a server taken off the list while it's down starts afresh when it's back on", async () => {
  const w = world();
  const all = w.env.ADHOC_WATCH;
  w.down.add("sg");
  await w.run(3);
  assert.equal(w.posts.length, 1);
  w.env.ADHOC_WATCH = "EU=http://eu/status";
  await w.run();
  w.down.clear();
  w.env.ADHOC_WATCH = all;
  await w.run();
  assert.equal(w.posts.length, 1);
});

test("without the webhook or the store it asks nobody", async () => {
  const never = (() => assert.fail("asked")) as typeof fetch;
  const { env } = world();
  await watch({ ...env, ALERT_WEBHOOK: undefined }, START, never);
  await watch({ ...env, STATUS_MESSAGE: undefined }, START, never);
});
