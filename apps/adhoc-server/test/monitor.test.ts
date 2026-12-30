import assert from "node:assert/strict";
import { test } from "node:test";
import {
  busiest,
  fold,
  HOUR_MS,
  MINUTE_MS,
  Monitor,
  type Reading,
  type Sample,
} from "../src/monitor.js";

function reading(at: number, more: Partial<Reading> = {}): Reading {
  return {
    at,
    hunters: 0,
    village: 0,
    halls: 0,
    connections: 0,
    msgsIn: 0,
    bytesIn: 0,
    bytesOut: 0,
    pdpIn: 0,
    refused: 0,
    cpuMicros: 0,
    rss: 0,
    ...more,
  };
}

/** A monitor read from a list, with a hand-cranked timer. */
function scripted(readings: Reading[], options: { recentLength?: number } = {}) {
  let i = 0;
  const monitor = new Monitor({
    read: () => readings[i++]!,
    setInterval: () => "timer",
    clearInterval: () => {},
    ...options,
  });
  monitor.start();
  return monitor;
}

test("a sample's rates are per second over its span", () => {
  const monitor = scripted([
    reading(0),
    reading(2000, {
      hunters: 3,
      msgsIn: 10,
      bytesIn: 2000,
      bytesOut: 4000,
      pdpIn: 6,
      refused: 1,
      cpuMicros: 500_000,
      rss: 99,
    }),
  ]);
  const sample = monitor.tick()!;
  assert.deepEqual(sample, {
    at: 2000,
    hunters: 3,
    village: 0,
    halls: 0,
    connections: 0,
    msgsIn: 5,
    bytesIn: 1000,
    bytesOut: 2000,
    pdpIn: 3,
    refused: 1,
    cpu: 0.25,
    rss: 99,
    lag: 0,
    errors: 0,
    logins: 0,
    logouts: 0,
  });
});

test("a counter that goes down counts as nothing, not a negative rate", () => {
  const monitor = scripted([reading(0, { bytesIn: 500, refused: 4 }), reading(1000)]);
  const sample = monitor.tick()!;
  assert.equal(sample.bytesIn, 0);
  assert.equal(sample.refused, 0);
});

test("two readings at the same time don't divide by zero", () => {
  const monitor = scripted([reading(5000), reading(5000, { bytesIn: 10 })]);
  assert.equal(monitor.tick()!.bytesIn, 10_000);
});

test("tick before start takes the first reading and no sample", () => {
  const monitor = new Monitor({ read: () => reading(0) });
  assert.equal(monitor.tick(), undefined);
  assert.equal(monitor.history().recent.length, 0);
});

test("the recent ring keeps only the newest samples", () => {
  const monitor = scripted(
    Array.from({ length: 6 }, (_, i) => reading(i * 1000, { hunters: i })),
    { recentLength: 3 },
  );
  for (let i = 0; i < 5; i++) monitor.tick();
  assert.deepEqual(
    monitor.history().recent.map((s) => s.hunters),
    [3, 4, 5],
  );
});

test("a minute is folded once the next one starts, and not before", () => {
  // Samples at 30 s .. 59 s, then one at 60 s that starts the next minute.
  const readings = [reading(29_000)];
  for (let t = 30; t <= 60; t++) readings.push(reading(t * 1000, { hunters: t === 45 ? 7 : 1 }));
  const monitor = scripted(readings);
  for (let t = 30; t < 60; t++) monitor.tick();
  assert.equal(monitor.history().minutes.length, 0);
  monitor.tick();
  const { minutes } = monitor.history();
  assert.equal(minutes.length, 1);
  assert.equal(minutes[0]!.at, 0);
  assert.equal(minutes[0]!.hunters, 7);
});

test("subscribers hear each sample until they unsubscribe", () => {
  const monitor = scripted([reading(0), reading(1000), reading(2000)]);
  const heard: number[] = [];
  const stop = monitor.subscribe((s) => heard.push(s.at));
  monitor.tick();
  stop();
  monitor.tick();
  assert.deepEqual(heard, [1000]);
});

test("stop clears the timer it started, once", () => {
  const cleared: unknown[] = [];
  const monitor = new Monitor({
    read: () => reading(0),
    setInterval: () => "timer",
    clearInterval: (h) => cleared.push(h),
  });
  monitor.stop();
  monitor.start();
  monitor.stop();
  monitor.stop();
  assert.deepEqual(cleared, ["timer"]);
});

test("fold keeps the most of the counts, the mean of the rates and the sum of refusals", () => {
  const base: Sample = {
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
  };
  const folded = fold([
    {
      ...base,
      at: 61_000,
      hunters: 2,
      village: 1,
      halls: 3,
      connections: 9,
      bytesIn: 10,
      cpu: 0.2,
      refused: 1,
      rss: 5,
    },
    {
      ...base,
      at: 62_000,
      hunters: 4,
      village: 0,
      halls: 1,
      connections: 4,
      bytesIn: 30,
      cpu: 0.4,
      refused: 2,
      rss: 3,
    },
  ]);
  assert.equal(folded.at, 60_000);
  assert.equal(folded.hunters, 4);
  assert.equal(folded.village, 1);
  assert.equal(folded.halls, 3);
  assert.equal(folded.connections, 9);
  assert.equal(folded.bytesIn, 20);
  assert.ok(Math.abs(folded.cpu - 0.3) < 1e-9);
  assert.equal(folded.refused, 3);
  assert.equal(folded.rss, 5);
});

function minuteSample(at: number, hunters = 1): Sample {
  return {
    at,
    hunters,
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
  };
}

const H = 3_600_000;
const M = 60_000;

test("a seed's whole hours are folded, and its newest hour waits for the next", () => {
  const seed = [
    minuteSample(0 * H + 5 * M, 2),
    minuteSample(0 * H + 6 * M, 9),
    // Hour 1 has nothing: the server was down.
    minuteSample(2 * H + 1 * M, 4),
    minuteSample(3 * H + 0 * M, 1),
    minuteSample(3 * H + 1 * M, 3),
  ];
  const monitor = new Monitor({ read: () => reading(0), seed, minutesLength: 4 });
  const { minutes, hours } = monitor.history();
  assert.deepEqual(
    hours.map((h) => [h.at, h.hunters]),
    [
      [0, 9],
      [2 * H, 4],
    ],
  );
  assert.deepEqual(
    minutes.map((m) => m.at),
    seed.slice(-4).map((m) => m.at),
  );
});

test("a minute that starts a new hour folds the last one, and is saved", () => {
  // A seeded minute in hour 0, then live samples from 0:59:58 into hour 1.
  const saved: number[] = [];
  const readings = [
    reading(H - 2000),
    reading(H - 1000, { hunters: 5 }),
    reading(H),
    reading(H + M),
  ];
  let i = 0;
  const monitor = new Monitor({
    read: () => readings[i++]!,
    seed: [minuteSample(H - 2 * M, 3)],
    onMinute: (m) => saved.push(m.at),
    setInterval: () => "t",
    clearInterval: () => {},
  });
  monitor.start();
  monitor.tick();
  monitor.tick(); // 1:00:00 ends 0:59, which is in the same hour as the seed.
  assert.deepEqual(saved, [H - M]);
  assert.equal(monitor.history().hours.length, 0);
  monitor.tick(); // 1:01:00 ends 1:00, the first minute of hour 1: hour 0 is folded.
  assert.deepEqual(saved, [H - M, H]);
  const { hours } = monitor.history();
  assert.deepEqual(
    hours.map((h) => [h.at, h.hunters]),
    [[0, 5]],
  );
});

test("a minute no newer than the last one kept is dropped, not saved", () => {
  const saved: number[] = [];
  const readings = [reading(5 * M - 1000), reading(5 * M), reading(6 * M)];
  let i = 0;
  const monitor = new Monitor({
    read: () => readings[i++]!,
    // Saved before a restart within the same minute.
    seed: [minuteSample(5 * M)],
    onMinute: (m) => saved.push(m.at),
    setInterval: () => "t",
    clearInterval: () => {},
  });
  monitor.start();
  monitor.tick();
  monitor.tick();
  assert.deepEqual(saved, []);
  assert.equal(monitor.history().minutes.length, 1);
});

test("fold by the hour stamps the hour's start", () => {
  assert.equal(fold([minuteSample(H + 30 * M)], H).at, H);
});

test("flush folds the minute under way and hands it on", () => {
  const saved: Sample[] = [];
  const readings = [
    reading(10_000),
    reading(11_000, { hunters: 2 }),
    reading(12_000, { hunters: 6 }),
  ];
  let i = 0;
  const monitor = new Monitor({
    read: () => readings[i++]!,
    onMinute: (s) => saved.push(s),
    setInterval: () => "t",
    clearInterval: () => {},
  });
  monitor.start();
  monitor.tick();
  monitor.tick();
  monitor.flush();
  assert.deepEqual(
    saved.map((s) => [s.at, s.hunters]),
    [[0, 6]],
  );
  assert.equal(monitor.history().minutes.length, 1);
});

test("flush with no minute under way does nothing, and ticking goes on after it", () => {
  const saved: number[] = [];
  const readings = [reading(0), reading(61_000), reading(122_000)];
  let i = 0;
  const monitor = new Monitor({
    read: () => readings[i++]!,
    onMinute: (m) => saved.push(m.at),
    setInterval: () => "t",
    clearInterval: () => {},
  });
  monitor.flush();
  monitor.start();
  monitor.flush();
  assert.deepEqual(saved, []);
  monitor.tick();
  monitor.flush(); // 1:01, partial
  monitor.tick(); // 2:02 ends a minute that holds nothing since the flush
  assert.deepEqual(saved, [60_000]);
});

test("errors, logins and logouts are counted for the span, and lag passes through", () => {
  const monitor = scripted([
    reading(0, { errors: 2, logins: 10, logouts: 4 }),
    reading(1000, { errors: 3, logins: 12, logouts: 4, lagMs: 37 }),
  ]);
  const sample = monitor.tick()!;
  assert.equal(sample.errors, 1);
  assert.equal(sample.logins, 2);
  assert.equal(sample.logouts, 0);
  assert.equal(sample.lag, 37);
});

test("a total the last reading lacks (an older release's) counts from now, not from 0", () => {
  const monitor = scripted([reading(0), reading(1000, { errors: 5, logins: 40, logouts: 30 })]);
  const sample = monitor.tick()!;
  assert.equal(sample.errors, 0);
  assert.equal(sample.logins, 0);
  assert.equal(sample.lag, 0);
});

test("the mean lag passes through, and folds over the samples that have one", () => {
  const monitor = scripted([
    reading(0),
    reading(1000, { lagMs: 8, lagMeanMs: 0.5 }),
    reading(2000),
  ]);
  assert.equal(monitor.tick()!.lagMean, 0.5);
  assert.equal("lagMean" in monitor.tick()!, false);
  const some = [
    minuteSample(0),
    { ...minuteSample(1), lagMean: 1 },
    { ...minuteSample(2), lagMean: 2 },
  ];
  assert.equal(fold(some).lagMean, 1.5);
  assert.equal("lagMean" in fold([minuteSample(0)]), false);
});

test("the 99th percentile lag passes through, and folds to each minute's last, then their mean", () => {
  const monitor = scripted([reading(0), reading(1000, { lagP99Ms: 1.5 }), reading(2000)]);
  assert.equal(monitor.tick()!.lagP99, 1.5);
  assert.equal("lagP99" in monitor.tick()!, false);
  const at = (ms: number, lagP99?: number) => ({
    ...minuteSample(0),
    at: ms,
    ...(lagP99 === undefined ? {} : { lagP99 }),
  });
  assert.equal(fold([at(0, 9), at(1000, 1), at(2000)]).lagP99, 1);
  assert.equal(fold([at(0, 9), at(59_000, 1), at(60_000, 3)], 3_600_000).lagP99, 2);
  assert.equal("lagP99" in fold([at(0)]), false);
});

test("the average ping passes through when known, and a fold has it by player", () => {
  const monitor = scripted([reading(0), reading(1000, { pingMs: 90 }), reading(2000)]);
  const sample = monitor.tick()!;
  assert.equal(sample.ping, 90);
  assert.equal("ping" in monitor.tick()!, false);
  assert.equal(fold([sample]).ping, 90);
  const folded = fold([
    { ...sample, ping: 100, pinged: 3 },
    { ...sample, ping: undefined, pinged: undefined },
    { ...sample, ping: 20, pinged: 1 },
  ]);
  assert.deepEqual([folded.ping, folded.pinged], [80, 4 / 3]);
  assert.equal("ping" in fold([{ ...sample, ping: undefined }]), false);
  // An average of nobody counts for nothing.
  assert.equal("ping" in fold([{ ...sample, pinged: 0 }]), false);
});

test("fold keeps the longest lag and sums errors, logins and logouts", () => {
  const base = fold([
    { ...minuteSample(0), lag: 5, errors: 1, logins: 2, logouts: 1 },
    { ...minuteSample(1000), lag: 90, errors: 0, logins: 1, logouts: 3 },
  ]);
  assert.equal(base.lag, 90);
  assert.equal(base.errors, 1);
  assert.equal(base.logins, 3);
  assert.equal(base.logouts, 4);
});

test("the busiest moment of each clock hour, the one under way last", () => {
  const minute = (at: number, hunters: number) => ({ at, hunters }) as Sample;
  const start = 100 * HOUR_MS;
  const minutes = [
    minute(start - 1, 99), // before the first hour asked for
    minute(start, 3),
    minute(start + 30 * MINUTE_MS, 7),
    minute(start + 2 * HOUR_MS, 4),
  ];
  const at = start + 2 * HOUR_MS + 5 * MINUTE_MS;
  assert.deepEqual(busiest(minutes, at, 2, 3), [7, 0, 4]);
  assert.deepEqual(busiest(minutes, at, 6, 3), [7, 0, 6]);
  assert.equal(busiest([], at, 1).length, 24);
});
