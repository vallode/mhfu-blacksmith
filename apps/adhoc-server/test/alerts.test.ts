import assert from "node:assert/strict";
import { test } from "node:test";
import { ALERT_RULES, Alerts, webhookPoster } from "../src/alerts.js";
import type { LogLine } from "../src/logbook.js";
import { MEMORY_GUIDE } from "../src/memory.js";
import type { Sample } from "../src/monitor.js";

function sample(overrides: Partial<Sample> = {}): Sample {
  return {
    at: 0,
    hunters: 0,
    village: 0,
    halls: 0,
    connections: 0,
    msgsIn: 0,
    bytesIn: 0,
    bytesOut: 0,
    pdpIn: 0,
    refused: 0,
    cpu: 0,
    rss: 0,
    lag: 0,
    errors: 0,
    logins: 0,
    logouts: 0,
    ...overrides,
  };
}

function logLine(level: LogLine["level"], text: string): LogLine {
  return { at: 0, level, text };
}

/** An Alerts with a hand-cranked clock and a list of what it posted. */
function alertsAt(start = 1_000_000) {
  let now = start;
  const posted: string[] = [];
  const alerts = new Alerts({
    post: (text) => posted.push(text),
    now: () => now,
  });
  return {
    alerts,
    posted,
    set: (at: number) => {
      now = at;
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const M = 60_000;
const H = 3_600_000;

test("started without a crash names the release cut to seven characters", () => {
  const { alerts, posted } = alertsAt();
  alerts.started("abcdefghijk");
  alerts.started(undefined);
  assert.deepEqual(posted, [
    "started abcdefg cold: everyone online was dropped",
    "started ? cold: everyone online was dropped",
  ]);
});

test("started with a crash includes it in a code block, escaping fences", () => {
  const { alerts, posted } = alertsAt();
  alerts.started("v1.2.3", "boom\n  at game```end");
  assert.equal(
    posted[0],
    "started v1.2.3 cold: everyone online was dropped, after a crash:\n```\nboom\n  at game'''end\n```",
  );
});

test("line ignores info and warn lines", () => {
  const { alerts, posted, advance } = alertsAt();
  alerts.line(logLine("info", "all good"));
  alerts.line(logLine("warn", "careful"));
  advance(ALERT_RULES.errorWindowMs);
  alerts.sample(sample());
  assert.deepEqual(posted, []);
});

test("line posts the first error at once", () => {
  const { alerts, posted } = alertsAt();
  alerts.line(logLine("error", "boom"));
  assert.deepEqual(posted, ["error caught:\n```\nboom\n```"]);
});

test("line counts later errors in the window without posting; sample sums them once it has passed", () => {
  const { alerts, posted, set } = alertsAt();
  const t0 = 1_000_000;
  alerts.line(logLine("error", "first"));
  assert.equal(posted.length, 1);

  set(t0 + 1000);
  alerts.line(logLine("error", "second"));
  alerts.line(logLine("error", "third"));
  assert.equal(posted.length, 1);

  set(t0 + ALERT_RULES.errorWindowMs - 1);
  alerts.sample(sample());
  assert.equal(posted.length, 1);

  set(t0 + ALERT_RULES.errorWindowMs);
  alerts.sample(sample());
  assert.deepEqual(posted.slice(1), [
    "2 more errors in the last 10 minutes; the latest:\n```\nthird\n```",
  ]);

  // The summary reset the count; a later sample has nothing to add.
  alerts.sample(sample());
  assert.equal(posted.length, 2);
});

test("sample's error summary says one more error in the singular", () => {
  const { alerts, posted, set } = alertsAt();
  const t0 = 1_000_000;
  alerts.line(logLine("error", "first"));
  set(t0 + 1000);
  alerts.line(logLine("error", "second"));
  set(t0 + ALERT_RULES.errorWindowMs);
  alerts.sample(sample());
  assert.deepEqual(posted[1], "1 more error in the last 10 minutes; the latest:\n```\nsecond\n```");
});

test("sample says nothing about errors when none are pending", () => {
  const { alerts, posted, set } = alertsAt();
  const t0 = 1_000_000;
  alerts.line(logLine("error", "first"));
  set(t0 + ALERT_RULES.errorWindowMs);
  alerts.sample(sample());
  assert.equal(posted.length, 1);
});

test("a long error line is cut inside the code block", () => {
  const { alerts, posted } = alertsAt();
  alerts.line(logLine("error", "e".repeat(5000)));
  assert.equal(posted[0], "error caught:\n```\n" + "e".repeat(1700) + "\n…\n```");
  assert.ok(posted[0]!.length < 1900);
});

test("lag at or over lagNowMs posts at once", () => {
  const { alerts, posted } = alertsAt();
  alerts.sample(sample({ lag: ALERT_RULES.lagNowMs, hunters: 2, cpu: 0.5 }));
  assert.deepEqual(posted, [
    `slow: the event loop was held up ${ALERT_RULES.lagNowMs} ms, with 2 hunters on and CPU at 50%`,
  ]);
});

test("lag over lagMs for lagSeconds in a row posts, and a dip below resets the run", () => {
  const { alerts, posted } = alertsAt();
  for (let i = 0; i < ALERT_RULES.lagSeconds - 1; i++)
    alerts.sample(sample({ lag: ALERT_RULES.lagMs + 50 }));
  assert.deepEqual(posted, []);

  // Exactly lagMs is not over it, so the run starts again.
  alerts.sample(sample({ lag: ALERT_RULES.lagMs }));
  for (let i = 0; i < ALERT_RULES.lagSeconds - 1; i++)
    alerts.sample(sample({ lag: ALERT_RULES.lagMs + 50 }));
  assert.deepEqual(posted, []);

  alerts.sample(sample({ lag: ALERT_RULES.lagMs + 50 }));
  assert.deepEqual(posted, [
    `slow: the event loop was held up ${ALERT_RULES.lagMs + 50} ms ` +
      `(over ${ALERT_RULES.lagMs} ms for ${ALERT_RULES.lagSeconds} s), with 0 hunters on and CPU at 0%`,
  ]);

  // A dip to no lag also resets the run.
  const { alerts: dipped, posted: dippedPosted } = alertsAt();
  for (let i = 0; i < ALERT_RULES.lagSeconds - 1; i++)
    dipped.sample(sample({ lag: ALERT_RULES.lagMs + 50 }));
  dipped.sample(sample({ lag: 0 }));
  for (let i = 0; i < ALERT_RULES.lagSeconds - 1; i++)
    dipped.sample(sample({ lag: ALERT_RULES.lagMs + 50 }));
  assert.deepEqual(dippedPosted, []);
});

test("lag keeps quiet during its cooldown and posts again once it has passed", () => {
  const { alerts, posted, set } = alertsAt();
  const t0 = 1_000_000;
  alerts.sample(sample({ lag: ALERT_RULES.lagNowMs }));
  assert.equal(posted.length, 1);

  set(t0 + 30 * M - 1);
  alerts.sample(sample({ lag: ALERT_RULES.lagNowMs }));
  assert.equal(posted.length, 1);

  set(t0 + 30 * M);
  alerts.sample(sample({ lag: ALERT_RULES.lagNowMs }));
  assert.equal(posted.length, 2);
  assert.ok(posted[1]!.startsWith("slow:"));
});

test("quiet posts after quietSeconds with hunters on and nothing read", () => {
  const { alerts, posted, advance } = alertsAt();
  for (let i = 0; i < ALERT_RULES.quietSeconds - 1; i++) {
    advance(1000);
    alerts.sample(sample({ hunters: 2, msgsIn: 0 }));
  }
  assert.deepEqual(posted, []);
  advance(1000);
  alerts.sample(sample({ hunters: 2, msgsIn: 0 }));
  assert.deepEqual(posted, [
    `quiet: 2 hunters logged in, but nothing read from anyone for ${ALERT_RULES.quietSeconds} s`,
  ]);
});

test("quiet resets when a message comes in or when no hunters are on", () => {
  const { alerts, posted, advance } = alertsAt();
  const run = (n: number, s: Partial<Sample>) => {
    for (let i = 0; i < n; i++) {
      advance(1000);
      alerts.sample(sample(s));
    }
  };

  run(ALERT_RULES.quietSeconds - 1, { hunters: 2, msgsIn: 0 });
  run(1, { hunters: 2, msgsIn: 1 });
  run(ALERT_RULES.quietSeconds - 1, { hunters: 2, msgsIn: 0 });
  assert.equal(posted.length, 0);

  run(1, { hunters: 0, msgsIn: 0 });
  run(ALERT_RULES.quietSeconds - 1, { hunters: 2, msgsIn: 0 });
  assert.equal(posted.length, 0);

  run(1, { hunters: 2, msgsIn: 0 });
  assert.equal(posted.length, 1);
  assert.ok(posted[0]!.startsWith("quiet: 2 hunters logged in"));
});

test("cpu posts only after 60 samples whose mean is at or over the limit", () => {
  const quietFree = { hunters: 1, msgsIn: 1 };

  const below = alertsAt();
  for (let i = 0; i < 60; i++)
    below.alerts.sample(sample({ ...quietFree, cpu: ALERT_RULES.cpu - 0.01 }));
  assert.deepEqual(below.posted, []);

  const high = alertsAt();
  for (let i = 0; i < 60; i++)
    high.alerts.sample(sample({ ...quietFree, cpu: ALERT_RULES.cpu + 0.05 }));
  assert.deepEqual(high.posted, [
    `busy: ${Math.round((ALERT_RULES.cpu + 0.05) * 100)}% of a core for a minute, with 1 hunter on`,
  ]);

  const atLimit = alertsAt();
  for (let i = 0; i < 60; i++)
    atLimit.alerts.sample(sample({ ...quietFree, cpu: ALERT_RULES.cpu }));
  assert.equal(atLimit.posted.length, 1);
});

test("cpu does not post before 60 samples, and only the last 60 count", () => {
  const { alerts, posted } = alertsAt();
  for (let i = 0; i < 59; i++) alerts.sample(sample({ cpu: 1 }));
  assert.deepEqual(posted, []);
  alerts.sample(sample({ cpu: 1 }));
  assert.equal(posted.length, 1);

  // A 61st sample shifts the window, and the cooldown stops a second alert.
  alerts.sample(sample({ cpu: 1 }));
  assert.equal(posted.length, 1);

  // Ten idle samples leave the mean under the limit at 60; one more high
  // sample shifts an idle one out and the window's mean reaches the limit.
  const { alerts: shifted, posted: shiftedPosted } = alertsAt();
  for (let i = 0; i < 10; i++) shifted.sample(sample({ cpu: 0 }));
  for (let i = 0; i < 50; i++) shifted.sample(sample({ cpu: 1 }));
  assert.deepEqual(shiftedPosted, []);
  shifted.sample(sample({ cpu: 1 }));
  assert.equal(shiftedPosted.length, 1);
});

/** Seconds of samples of a server's memory. */
function remember({ alerts, advance }: ReturnType<typeof alertsAt>) {
  return (seconds: number, rss: number, server?: string) => {
    for (let i = 0; i < seconds; i++) {
      advance(1000);
      alerts.memory(rss, server);
    }
  };
}

test("memory posts after a minute over the guide, and a dip starts it again", () => {
  const world = alertsAt();
  const { posted } = world;
  const run = remember(world);
  run(120, MEMORY_GUIDE);
  run(60, MEMORY_GUIDE + 20e6);
  run(1, MEMORY_GUIDE);
  run(60, MEMORY_GUIDE + 20e6);
  assert.deepEqual(posted, []);
  run(1, MEMORY_GUIDE + 20e6);
  assert.deepEqual(posted, [
    "memory: the server is at 320 MB, over 300 MB for 60 s. " +
      "A deploy may push it into swap, slow for everyone on it",
  ]);
  // Said again six hours on, if it's still so.
  run(6 * 3600 - 1, MEMORY_GUIDE + 20e6);
  assert.equal(posted.length, 1);
  run(1, MEMORY_GUIDE + 20e6);
  assert.match(posted[1]!, /over 300 MB for 6 h 1 min\./);
});

test("memory is each server's own, and what it was while unheard isn't guessed", () => {
  const world = alertsAt();
  const { posted, advance } = world;
  const run = remember(world);
  for (let i = 0; i < 90; i++) {
    run(1, MEMORY_GUIDE + 1e6, "EU");
    world.alerts.memory(MEMORY_GUIDE - 1e6, "US");
  }
  assert.equal(posted.length, 1);
  assert.match(posted[0]!, /^memory: EU is at 301 MB/);
  // Its cooldown isn't another's.
  run(50, MEMORY_GUIDE + 1e6, "SG");
  advance(2 * H);
  run(60, MEMORY_GUIDE + 1e6, "SG");
  assert.equal(posted.length, 1);
  run(1, MEMORY_GUIDE + 1e6, "SG");
  assert.match(posted[1]!, /^memory: SG is at 301 MB, over 300 MB for 60 s/);
});

test("memory's waits and cooldowns go on in the next process, also from a release without them", () => {
  const before = alertsAt();
  remember(before)(61, MEMORY_GUIDE + 1e6, "SG");
  remember(before)(5, MEMORY_GUIDE + 1e6, "US");
  assert.equal(before.posted.length, 1);
  const after = alertsAt(1_000_000 + 66_000);
  after.alerts.takeOver(structuredClone(before.alerts.handOver()));
  for (let i = 0; i < 56; i++) {
    after.advance(1000);
    after.alerts.memory(MEMORY_GUIDE + 1e6, "SG");
    after.alerts.memory(MEMORY_GUIDE + 1e6, "US");
  }
  assert.equal(after.posted.length, 1);
  assert.match(after.posted[0]!, /^memory: US/);

  const older = alertsAt();
  older.alerts.takeOver({ links: new Map() });
  remember(older)(61, MEMORY_GUIDE + 1e6);
  assert.equal(older.posted.length, 1);
});

test("cpu's cooldown allows another alert after six hours", () => {
  const { alerts, posted, set } = alertsAt();
  const t0 = 1_000_000;
  for (let i = 0; i < 60; i++) alerts.sample(sample({ cpu: 0.9 }));
  assert.equal(posted.length, 1);
  set(t0 + 6 * H - 1);
  alerts.sample(sample({ cpu: 0.9 }));
  assert.equal(posted.length, 1);
  set(t0 + 6 * H);
  alerts.sample(sample({ cpu: 0.9 }));
  assert.equal(posted.length, 2);
});

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function webhook() {
  const warnings: string[] = [];
  const calls: { url: string; init: RequestInit }[] = [];
  const pending: { resolve: (res: Response) => void; reject: (error: Error) => void }[] = [];
  const fetcher = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Promise<Response>((resolve, reject) => pending.push({ resolve, reject }));
  }) as unknown as typeof fetch;
  const post = webhookPoster(
    "https://example.test/webhook",
    (line) => warnings.push(line),
    fetcher,
  );
  return { post, warnings, calls, pending };
}

const ok = { ok: true, status: 200 } as Response;
const fail = (status: number) => ({ ok: false, status }) as Response;

test("webhookPoster posts content and allowed_mentions to the URL as JSON", async () => {
  const h = webhook();
  h.post("hello hunters");
  assert.equal(h.calls.length, 1);
  const { url, init } = h.calls[0]!;
  assert.equal(url, "https://example.test/webhook");
  assert.equal(init.method, "POST");
  assert.deepEqual(init.headers, { "Content-Type": "application/json" });
  assert.deepEqual(JSON.parse(String(init.body)), {
    username: "Ad hoc server",
    content: "hello hunters",
    allowed_mentions: { parse: [] },
  });
  h.pending[0]!.resolve(ok);
  await tick();
  assert.deepEqual(h.warnings, []);
});

test("webhookPoster warns once on a non-ok response until a post succeeds", async () => {
  const h = webhook();

  h.post("one");
  h.pending[0]!.resolve(fail(500));
  await tick();
  assert.deepEqual(h.warnings, ["alert not sent: HTTP 500"]);

  h.post("two");
  h.pending[1]!.resolve(fail(503));
  await tick();
  assert.deepEqual(h.warnings, ["alert not sent: HTTP 500"]);

  h.post("three");
  h.pending[2]!.resolve(ok);
  await tick();
  assert.deepEqual(h.warnings, ["alert not sent: HTTP 500"]);

  h.post("four");
  h.pending[3]!.resolve(fail(502));
  await tick();
  assert.deepEqual(h.warnings, ["alert not sent: HTTP 500", "alert not sent: HTTP 502"]);
});

test("webhookPoster warns once on a rejected fetch until a post succeeds", async () => {
  const h = webhook();

  h.post("one");
  h.pending[0]!.reject(new Error("boom"));
  await tick();
  assert.deepEqual(h.warnings, ["alert not sent: boom"]);

  h.post("two");
  h.pending[1]!.reject(new Error("network down"));
  await tick();
  assert.deepEqual(h.warnings, ["alert not sent: boom"]);

  h.post("three");
  h.pending[2]!.resolve(ok);
  await tick();
  assert.deepEqual(h.warnings, ["alert not sent: boom"]);

  h.post("four");
  h.pending[3]!.reject(new Error("timeout"));
  await tick();
  assert.deepEqual(h.warnings, ["alert not sent: boom", "alert not sent: timeout"]);
});

test("a link down for a minute is said once, and its return once it has held for one", () => {
  const { alerts, posted, advance } = alertsAt();
  const pass = (seconds: number, connected: boolean) => {
    for (let k = 0; k < seconds; k++) {
      alerts.links([{ name: "EU–SG", connected }]);
      advance(1000);
    }
  };
  // A deploy, and a server that restarts.
  pass(5, true);
  pass(2, false);
  pass(5, true);
  pass(59, false);
  pass(1, true);
  assert.deepEqual(posted, []);
  pass(60, false);
  assert.deepEqual(posted, []);
  pass(300, false);
  assert.equal(posted.length, 1);
  assert.match(posted[0]!, /^no link: EU–SG has been down for 60 s/);
  // Up for a moment isn't back.
  pass(30, true);
  pass(10, false);
  assert.equal(posted.length, 1);
  pass(120, true);
  assert.equal(posted.length, 2);
  assert.equal(posted[1], "link back: EU–SG, after 6 min");
});

test("a link's wait goes on in the next process, and one nobody tells of stays as it was", () => {
  const before = alertsAt();
  before.alerts.links([{ name: "SG–US", connected: false }]);
  const after = alertsAt(1_000_000 + 59_000);
  after.alerts.takeOver(structuredClone(before.alerts.handOver()));
  after.alerts.links([{ name: "SG–US", connected: false }]);
  after.advance(1000);
  after.alerts.links([]);
  assert.deepEqual(after.posted, []);
  after.alerts.links([{ name: "SG–US", connected: false }]);
  assert.equal(after.posted.length, 1);
});

test("quiet counts only this server's hunters: the others' aren't heard here", () => {
  const { alerts, posted } = alertsAt();
  for (let k = 0; k < 100; k++) alerts.sample(sample({ hunters: 12, ownHunters: 0 }));
  assert.deepEqual(posted, []);
  for (let k = 0; k < 60; k++) alerts.sample(sample({ hunters: 12, ownHunters: 2 }));
  assert.match(posted[0]!, /^quiet: 2 hunters/);
});
