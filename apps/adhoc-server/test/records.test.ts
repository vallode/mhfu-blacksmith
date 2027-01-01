import assert from "node:assert/strict";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Records, type RecordsOptions, dayOf, lastDays } from "../src/records.js";

const root = mkdtempSync(join(tmpdir(), "adhoc-records-"));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const DAY = 86_400_000;
const T = Date.UTC(2026, 11, 23, 12);

function open(more: Partial<RecordsOptions> = {}) {
  const dir = more.dir ?? join(root, `${n++}`);
  const errors: string[] = [];
  const records = new Records({ dir, now: () => T, onError: (e) => errors.push(e), ...more });
  const read = async (kind: "log" | "latency", days: string[]) => {
    const out: unknown[] = [];
    for await (const value of records.read(kind, days)) out.push(value);
    return out;
  };
  return { dir, records, errors, read };
}

test("days are UTC, and the last n end with today", () => {
  assert.equal(dayOf(Date.UTC(2026, 11, 23, 23, 59, 59)), "2026-12-23");
  assert.deepEqual(lastDays(3, Date.UTC(2027, 0, 1)), ["2026-12-30", "2026-12-31", "2027-01-01"]);
});

test("lines go to their own day's file, in order, readable by the server's user alone", async () => {
  const { dir, records, read } = open();
  records.add("log", T - DAY, { k: 1 });
  records.add("log", T, { k: 2 });
  records.add("log", T, { k: 3 });
  records.add("latency", T, { k: 4 });
  await records.flush();
  records.add("log", T, { k: 5 });
  assert.deepEqual(await read("log", lastDays(3, T)), [{ k: 1 }, { k: 2 }, { k: 3 }, { k: 5 }]);
  assert.deepEqual(await read("latency", ["2026-12-23"]), [{ k: 4 }]);
  assert.deepEqual(await read("log", ["2026-12-22"]), [{ k: 1 }]);
  assert.equal(statSync(join(dir, "log-2026-12-23.jsonl")).mode & 0o777, 0o600);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
});

test("lines are written by themselves soon after they're added", async () => {
  const { dir, records } = open();
  records.add("log", T, { k: 1 });
  assert.equal(existsSync(join(dir, "log-2026-12-23.jsonl")), false, "not at once: asynchronously");
  await new Promise((r) => setTimeout(r, 1300));
  assert.equal(readFileSync(join(dir, "log-2026-12-23.jsonl"), "utf8"), '{"k":1}\n');
});

test("a line longer than a read's chunk comes whole; junk and a cut line are passed over", async () => {
  const { dir, records, read } = open();
  const long = "x".repeat(200_000);
  records.add("log", T, { long });
  await records.flush();
  appendFileSync(join(dir, "log-2026-12-23.jsonl"), 'junk\n7\nnull\n{"k":2}\n{"k":');
  assert.deepEqual(await read("log", ["2026-12-23"]), [{ long }, { k: 2 }]);
  const having: unknown[] = [];
  for await (const value of records.read("log", ["2026-12-23"], '"k"')) having.push(value);
  assert.deepEqual(having, [{ k: 2 }]);
});

test("a day's whole file is replaced, and one that isn't there is undefined", async () => {
  const { dir, records, errors } = open();
  records.put("players", "2026-12-23", "a");
  assert.equal(await records.day("players", "2026-12-23"), "a");
  records.put("players", "2026-12-23", "b");
  records.put("players", "2026-12-23", "c");
  assert.equal(await records.day("players", "2026-12-23"), "c");
  assert.equal(records.dayNow("players", "2026-12-23"), "c");
  assert.equal(await records.day("players", "2026-12-22"), undefined);
  assert.equal(records.dayNow("players", "2026-12-22"), undefined);
  assert.deepEqual(readdirSync(dir), ["players-2026-12-23.json"]);
  // There, but it can't be read: not the same as none.
  mkdirSync(join(dir, "players-2026-12-21.json"));
  assert.deepEqual(errors, []);
  assert.equal(await records.day("players", "2026-12-21"), "");
  assert.match(errors.join(), /EISDIR/);
});

test("days past the window go, at the start and as a new day comes; other files stay", async () => {
  const dir = join(root, `${n++}`);
  mkdirSync(dir);
  const old = ["log-2026-12-20.jsonl", "latency-2026-12-20.jsonl", "players-2026-12-20.json"];
  for (const f of [...old, "log-2026-12-21.jsonl", "notes-2026-12-20.txt"])
    writeFileSync(join(dir, f), "");
  let now = T;
  const { records } = open({ dir, keepDays: 3, now: () => now });
  records.add("log", now, {});
  await records.flush();
  assert.deepEqual(readdirSync(dir).sort(), [
    "log-2026-12-21.jsonl",
    "log-2026-12-23.jsonl",
    "notes-2026-12-20.txt",
  ]);
  now += DAY;
  records.add("log", now, {});
  await records.flush();
  assert.deepEqual(readdirSync(dir).sort(), [
    "log-2026-12-23.jsonl",
    "log-2026-12-24.jsonl",
    "notes-2026-12-20.txt",
  ]);
});

test("a day's file stops at its limit, also one found on disk, and says so once", async () => {
  const { dir, records, errors, read } = open({ maxFileBytes: 20 });
  records.add("log", T, { k: 1 });
  await records.flush();
  records.add("log", T, { k: 22222222 });
  await records.flush();
  records.add("log", T, { k: 33333333 });
  await records.flush();
  assert.deepEqual(await read("log", ["2026-12-23"]), [{ k: 1 }]);
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, /log-2026-12-23\.jsonl is full/);
  const again = open({ dir, maxFileBytes: 10 });
  again.records.add("log", T, { k: 2 });
  await again.records.flush();
  assert.equal(again.errors.length, 1);
});

test("a folder it can't write is reported at most once an hour, and nothing throws", async () => {
  const file = join(root, `${n++}`);
  writeFileSync(file, "");
  let now = T;
  const errors: string[] = [];
  let records: Records | undefined = undefined;
  records = new Records({
    dir: join(file, "sub"),
    now: () => now,
    // As server.ts does: what it says is a line of the log, which fails again.
    onError(e) {
      errors.push(e);
      records?.add("log", now, { e });
    },
  });
  records.add("log", T, {});
  await records.flush();
  assert.equal(errors.length, 1);
  now += 3_600_000;
  records.add("log", T, {});
  await records.flush();
  assert.equal(errors.length, 2);
  await assert.rejects(async () => {
    for await (const _ of records.read("log", ["2026-12-23"]));
  }, /ENOTDIR/);
});

test("a handover: the old one stops writing, and the next writes what it hadn't, first", async () => {
  const { dir, records, read } = open();
  records.add("log", T, { k: 1 });
  void records.flush();
  await records.hold();
  const path = join(dir, "log-2026-12-23.jsonl");
  assert.equal(readFileSync(path, "utf8"), '{"k":1}\n', "what was being written is");
  records.add("log", T, { k: 2 });
  records.add("latency", T, { k: 3 });
  records.put("players", "2026-12-23", "old");
  records.put("players", "2026-12-22", "yesterday");
  await records.flush();
  assert.equal(readFileSync(path, "utf8"), '{"k":1}\n', "and nothing more");

  const next = open({ dir, held: true });
  next.records.add("log", T, { k: 4 });
  next.records.put("players", "2026-12-23", "new");
  await next.records.flush();
  assert.equal(readFileSync(path, "utf8"), '{"k":1}\n', "nor by the next, till it goes on");
  next.records.takeOver(structuredClone(records.handOver()));
  next.records.go();
  assert.deepEqual(await next.read("log", ["2026-12-23"]), [{ k: 1 }, { k: 2 }, { k: 4 }]);
  assert.deepEqual(await read("latency", ["2026-12-23"]), [{ k: 3 }]);
  assert.equal(await next.records.day("players", "2026-12-23"), "new");
  assert.equal(await next.records.day("players", "2026-12-22"), "yesterday");
});

test("close writes all there is, and nothing after", async () => {
  const { dir, records } = open();
  records.add("log", T, { k: 1 });
  await records.close();
  records.add("log", T, { k: 2 });
  await records.flush();
  assert.equal(readFileSync(join(dir, "log-2026-12-23.jsonl"), "utf8"), '{"k":1}\n');
});
