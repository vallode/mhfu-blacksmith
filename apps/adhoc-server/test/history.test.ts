import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { formatLine, openHistory, parseLine } from "../src/history.js";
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

test("append adds a line, and trim drops what has aged out since", () => {
  const path = file();
  let now = 1000;
  const history = openHistory({ path, now: () => now, keepMs: 1000 });
  history.append(sample(500));
  history.append(sample(1500));
  assert.equal(openHistory({ path, now: () => now, keepMs: 1000 }).samples.length, 2);
  now = 2000;
  history.trim();
  assert.equal(readFileSync(path, "utf8"), formatLine(sample(1500)));
});

test("a file it can't read or write is reported, and nothing throws", () => {
  const errors: unknown[] = [];
  const path = join(dir, "no-such-dir", "history.jsonl");
  const history = openHistory({ path, onError: (e) => errors.push(e) });
  assert.deepEqual(history.samples, []);
  history.append(sample(1));
  history.trim();
  assert.equal(errors.length, 3);
});

test("a read that fails for a reason other than a missing file is reported", () => {
  const errors: unknown[] = [];
  // A directory can't be read as a file.
  const history = openHistory({ path: dir, onError: (e) => errors.push(e) });
  assert.deepEqual(history.samples, []);
  assert.equal(errors.length, 1);
  assert.equal((errors[0] as NodeJS.ErrnoException).code, "EISDIR");
});
