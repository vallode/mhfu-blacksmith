import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { formatLine, openHistory, openHistoryAsync, parseLine } from "../src/history.js";
import type { Sample } from "../src/monitor.js";

const dir = mkdtempSync(join(tmpdir(), "adhoc-history-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const file = () => join(dir, `history-${n++}.jsonl`);

function sample(at: number, more: Partial<Sample> = {}): Sample {
  return {
    at,
    hunters: 1,
    village: 0,
    halls: 0,
    connections: 2,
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
    ...more,
  };
}

test("a line rounds the rates to whole numbers and CPU to 0.01%", () => {
  const line = formatLine(sample(60_000, { bytesIn: 10.6, cpu: 0.123456 }));
  assert.ok(line.endsWith("\n"));
  const back = parseLine(line)!;
  assert.equal(back.bytesIn, 11);
  assert.equal(back.cpu, 0.1235);
});

test("parseLine takes a sample and refuses anything else", () => {
  assert.deepEqual(parseLine(formatLine(sample(1))), sample(1));
  assert.equal(parseLine("{not json"), undefined);
  assert.equal(parseLine("null"), undefined);
  assert.equal(parseLine("7"), undefined);
  const { rss: _, ...missing } = sample(1);
  assert.equal(parseLine(JSON.stringify(missing)), undefined);
  assert.equal(parseLine(JSON.stringify({ ...sample(1), cpu: "0.5" })), undefined);
  assert.equal(parseLine(JSON.stringify({ ...sample(1), at: null })), undefined);
});

test("a missing file opens empty, and is made", () => {
  const path = file();
  const history = openHistory({ path });
  assert.deepEqual(history.samples, []);
  assert.equal(readFileSync(path, "utf8"), "");
});

test("opening keeps what's young enough, newest copy of a minute, oldest first, and rewrites the file", () => {
  const path = file();
  writeFileSync(
    path,
    [
      formatLine(sample(300)),
      formatLine(sample(100)), // too old
      "garbage\n",
      formatLine(sample(200, { hunters: 1 })),
      formatLine(sample(200, { hunters: 7 })),
      '{"at":400,"hun', // cut short by a crash
    ].join(""),
  );
  const history = openHistory({ path, now: () => 1150, keepMs: 1000 });
  assert.deepEqual(
    history.samples.map((s) => [s.at, s.hunters]),
    [
      [200, 7],
      [300, 1],
    ],
  );
  assert.equal(
    readFileSync(path, "utf8"),
    formatLine(sample(200, { hunters: 7 })) + formatLine(sample(300)),
  );
});

test("record adds a line, and trim drops what has aged out since", async () => {
  const path = file();
  let now = 1000;
  const history = openHistory({ path, now: () => now, keepMs: 1000 });
  history.record(sample(500));
  history.record(sample(1500));
  await history.close();
  assert.equal(openHistory({ path, now: () => now, keepMs: 1000 }).samples.length, 2);
  now = 2000;
  await history.trim();
  assert.equal(readFileSync(path, "utf8"), formatLine(sample(1500)));
  assert.equal(existsSync(`${path}.tmp`), false);
});

test("record appends asynchronously in order and reports errors through onError", async () => {
  const path = file();
  const history = openHistory({ path, now: () => 0 });
  for (let at = 1; at <= 50; at++) history.record(sample(at));
  await history.close();
  assert.equal(
    readFileSync(path, "utf8"),
    Array.from({ length: 50 }, (_, k) => formatLine(sample(k + 1))).join(""),
  );

  const errors: unknown[] = [];
  const missing = join(dir, "no-such-dir", "history.jsonl");
  const broken = openHistory({ path: missing, onError: (e) => errors.push(e) });
  broken.record(sample(1));
  broken.record(sample(2));
  await broken.close();
  assert.equal(errors.length, 3, "one opening error and one for each append");
  assert.ok(errors.every((e) => (e as NodeJS.ErrnoException).code === "ENOENT"));
});

test("openHistoryAsync loads, trims and makes its file without blocking", async () => {
  const path = file();
  writeFileSync(path, [formatLine(sample(300)), formatLine(sample(100)), "garbage\n"].join(""));
  const history = await openHistoryAsync({ path, now: () => 1150, keepMs: 1000 });
  assert.deepEqual(
    history.samples.map((s) => s.at),
    [300],
  );
  assert.equal(readFileSync(path, "utf8"), formatLine(sample(300)));
  history.record(sample(1100));
  await history.close();
  assert.equal(readFileSync(path, "utf8"), formatLine(sample(300)) + formatLine(sample(1100)));

  const made = file();
  const empty = await openHistoryAsync({ path: made });
  assert.deepEqual(empty.samples, []);
  assert.equal(readFileSync(made, "utf8"), "");

  const errors: unknown[] = [];
  const missing = join(dir, "missing-dir", "history.jsonl");
  const broken = await openHistoryAsync({ path: missing, onError: (e) => errors.push(e) });
  assert.deepEqual(broken.samples, []);
  assert.equal(errors.length, 1);
});

test("record trims the file every trimEvery minutes, and not between", async () => {
  const path = file();
  let now = 0;
  const history = openHistory({ path, now: () => now, keepMs: 1000, trimEvery: 3 });
  history.record(sample(0));
  history.record(sample(500));
  now = 1200; // sample 0 has aged out, but no trim is due yet
  await history.close();
  assert.equal(readFileSync(path, "utf8").split("\n").length - 1, 2);
  history.record(sample(1200)); // the third: trims
  await history.close();
  assert.equal(readFileSync(path, "utf8"), formatLine(sample(500)) + formatLine(sample(1200)));
});

test("minutes recorded during a trim are written after it, in order", async () => {
  const path = file();
  let now = 0;
  const history = openHistory({ path, now: () => now, keepMs: 1000 });
  history.record(sample(100));
  now = 1500;
  const trimming = history.trim();
  assert.equal(history.trim(), trimming, "a second trim waits on the first");
  history.record(sample(1400));
  history.record(sample(1500));
  await history.close();
  assert.equal(readFileSync(path, "utf8"), formatLine(sample(1400)) + formatLine(sample(1500)));
});

test("the daily trim drops lines without a leading at", async () => {
  const path = file();
  const history = openHistory({ path, now: () => 0, keepMs: 1000 });
  writeFileSync(path, "garbage\n" + formatLine(sample(10)) + '{"hunters":1,"at":20}\n');
  await history.trim();
  assert.equal(readFileSync(path, "utf8"), formatLine(sample(10)));
});

test("a trim of a file that has gone writes an empty one", async () => {
  const path = file();
  const history = openHistory({ path });
  rmSync(path);
  await history.trim();
  assert.equal(readFileSync(path, "utf8"), "");
});

test("a file it can't read or write is reported, and nothing throws", async () => {
  const errors: unknown[] = [];
  const path = join(dir, "no-such-dir", "history.jsonl");
  const history = openHistory({ path, onError: (e) => errors.push(e) });
  assert.deepEqual(history.samples, []);
  history.record(sample(1));
  await history.trim();
  assert.equal(errors.length, 3);
});

test("a failed trim still writes the minutes that waited on it", async () => {
  const errors: unknown[] = [];
  const path = file();
  const history = openHistory({ path, onError: (e) => errors.push(e) });
  // A directory where the temporary file goes: the trim's write fails.
  const { mkdirSync } = await import("node:fs");
  mkdirSync(`${path}.tmp`);
  const trimming = history.trim();
  history.record(sample(5));
  await trimming;
  assert.equal(errors.length, 1);
  assert.equal(readFileSync(path, "utf8"), formatLine(sample(5)));
});

test("a read that fails for a reason other than a missing file is reported", () => {
  const errors: unknown[] = [];
  // A directory can't be read as a file.
  const history = openHistory({ path: dir, onError: (e) => errors.push(e) });
  assert.deepEqual(history.samples, []);
  assert.equal(errors.length, 1);
  assert.equal((errors[0] as NodeJS.ErrnoException).code, "EISDIR");
});

test("a line keeps the mean and p99 lag to a hundredth of a ms, and one without it reads as without it", () => {
  const plain = parseLine(formatLine(sample(60_000)))!;
  assert.equal("lagMean" in plain, false);
  const line = formatLine({ ...sample(60_000), lagMean: 0.4567, lagP99: 1.234 });
  assert.equal(parseLine(line)!.lagMean, 0.46);
  assert.equal(parseLine(line)!.lagP99, 1.23);
  assert.equal("lagP99" in plain, false);
  assert.equal("lagMean" in parseLine(line.replace("0.46", '"x"'))!, false);
});
