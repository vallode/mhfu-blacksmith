import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { CLEARED, SLAIN, huntPacket, type HuntRecord, HuntLog } from "../src/hunts.js";
import {
  BY_HALL,
  BY_PARTY,
  DAY_MS,
  REPORTED,
  StatsStore,
  Tracker,
  firstDay,
  whereOf,
} from "../src/stats.js";
import { sampleBoards } from "../src/server.js";
import { SqliteStore } from "../src/store.js";

const A = "aa".repeat(16);
const B = "bb".repeat(16);
const C = "cc".repeat(16);
const DAY = 20000;

function tracked(day = DAY) {
  const stats = new StatsStore(":memory:");
  let now = day * DAY_MS + 1000;
  const tracker = new Tracker(stats, () => now, 60);
  return {
    stats,
    tracker,
    nextDay: () => void (now += DAY_MS),
    later: (ms: number) => void (now += ms),
    now: () => now,
  };
}

const value = (stats: StatsStore, stat: Parameters<StatsStore["board"]>[0], hunter: string) =>
  stats.board(stat, 0).find((r) => r.hunter === hunter)?.value ?? 0;

test("whereOf: the village, the 24 halls, and nothing else", () => {
  assert.equal(whereOf("POKKE"), "village");
  assert.equal(whereOf("MHP2Q000"), "hall");
  assert.equal(whereOf("MHP2Q023"), "hall");
  assert.equal(whereOf("MHP2Q024"), undefined);
  assert.equal(whereOf("HALL01"), undefined);
  assert.equal(whereOf(undefined), undefined);
});

test("firstDay: a week and a month count today and the days before it", () => {
  assert.equal(firstDay("week", DAY), DAY - 6);
  assert.equal(firstDay("month", DAY), DAY - 29);
  assert.equal(firstDay("all", DAY), 0);
});

test("a sample adds a minute online, and to the village or a hall", () => {
  const { stats, tracker } = tracked();
  tracker.sample([
    { hunter: A, group: "POKKE" },
    { hunter: B, group: "MHP2Q003" },
    { hunter: C }, // logged in, in no group (scanning)
  ]);
  for (const h of [A, B, C]) assert.equal(value(stats, "playtime", h), 60);
  assert.equal(value(stats, "village", A), 60);
  assert.equal(value(stats, "hall", A), 0);
  assert.equal(value(stats, "hall", B), 60);
  assert.equal(value(stats, "village", C), 0);
  assert.equal(value(stats, "hall", C), 0);
});

test("a session starts when a hunter wasn't there the minute before", () => {
  const { stats, tracker } = tracked();
  tracker.sample([{ hunter: A, group: "POKKE" }]);
  tracker.sample([{ hunter: A, group: "MHP2Q000" }]);
  tracker.sample([]);
  tracker.sample([{ hunter: A, group: "POKKE" }]);
  assert.equal(value(stats, "sessions", A), 2);
  assert.equal(value(stats, "playtime", A), 180);
});

test("a hunter on two logins counts once, in the hall rather than the village", () => {
  const { stats, tracker } = tracked();
  tracker.sample([{ hunter: A, group: "POKKE" }, { hunter: A, group: "MHP2Q001" }, { hunter: A }]);
  assert.equal(value(stats, "playtime", A), 60);
  assert.equal(value(stats, "hall", A), 60);
  assert.equal(value(stats, "village", A), 0);
  assert.equal(value(stats, "sessions", A), 1);
});

test("hunters in the same hall are partners; in different halls, or no group, they aren't", () => {
  const { stats, tracker } = tracked();
  tracker.sample([
    { hunter: A, group: "MHP2Q001" },
    { hunter: B, group: "MHP2Q001" },
    { hunter: C, group: "MHP2Q002" },
  ]);
  tracker.sample([{ hunter: C }, { hunter: A }]);
  assert.equal(value(stats, "partners", A), 1);
  assert.equal(value(stats, "partners", B), 1);
  assert.equal(value(stats, "partners", C), 0);
});

test("hunters in the village together aren't a pair: only halls count", () => {
  const { stats, tracker } = tracked();
  tracker.sample([
    { hunter: A, group: "POKKE" },
    { hunter: B, group: "POKKE" },
  ]);
  const pairs = () =>
    (stats.db.prepare("SELECT COUNT(*) AS n FROM stat_pairs").get() as { n: number }).n;
  assert.equal(pairs(), 0);
  assert.equal(value(stats, "partners", A), 0);
  // Village time is still each one's own.
  assert.equal(value(stats, "village", A), 60);
  // stat_pairs has no village column.
  const columns = stats.db.prepare("PRAGMA table_info(stat_pairs)").all() as { name: string }[];
  assert.deepEqual(
    columns.map((c) => c.name),
    ["day", "a", "b", "hall"],
  );
  tracker.sample([
    { hunter: A, group: "MHP2Q004" },
    { hunter: B, group: "MHP2Q004" },
  ]);
  assert.equal(pairs(), 1);
});

const spans = (stats: StatsStore, hunter: string) =>
  stats.db
    .prepare("SELECT since, until FROM hall_spans WHERE hunter = ? ORDER BY since")
    .all(hunter)
    .map((r) => ({ since: Number(r.since), until: Number(r.until) }));

test("hall with others: a run of samples is one span, stretched; a break starts another", () => {
  const { stats, tracker, later, now } = tracked();
  const t0 = now();
  tracker.sample([{ hunter: A, group: "MHP2Q001", others: 1 }]);
  later(60_000);
  tracker.sample([{ hunter: A, group: "MHP2Q001", others: 3 }]);
  later(60_000);
  tracker.sample([{ hunter: A, group: "MHP2Q001", others: 0 }]); // alone now
  later(60_000);
  tracker.sample([{ hunter: A, group: "MHP2Q001", others: 1 }]);
  assert.deepEqual(spans(stats, A), [
    { since: t0, until: t0 + 60_000 },
    { since: t0 + 180_000, until: t0 + 180_000 },
  ]);
});

test("hall with others: alone in a hall, in the village with others, or no count, marks nothing", () => {
  const { stats, tracker } = tracked();
  tracker.sample([
    { hunter: A, group: "MHP2Q001", others: 0 },
    { hunter: B, group: "POKKE", others: 5 },
    { hunter: C, group: "MHP2Q002" },
  ]);
  assert.deepEqual(spans(stats, A), []);
  assert.deepEqual(spans(stats, B), []);
  assert.deepEqual(spans(stats, C), []);
});

test("hall with others: a hunter on two logins counts once, if either login has others", () => {
  const { stats, tracker, now } = tracked();
  tracker.sample([
    { hunter: A, group: "MHP2Q001", others: 0 },
    { hunter: A, group: "MHP2Q002", others: 2 },
    { hunter: A, group: "MHP2Q002", others: 2 },
  ]);
  assert.deepEqual(spans(stats, A), [{ since: now(), until: now() }]);
});

test("inHallWithOthers: a span within the quest's window, give or take the slack", () => {
  const stats = new StatsStore(":memory:");
  stats.hallSeen(A, 10_000, 20_000);
  const slack = 120;
  assert.equal(stats.inHallWithOthers(A, 15_000, 16_000, slack), true, "inside");
  assert.equal(stats.inHallWithOthers(A, 0, 10_000, slack), true, "touching the start");
  assert.equal(stats.inHallWithOthers(A, 20_100, 30_000, slack), true, "after, within slack");
  assert.equal(stats.inHallWithOthers(A, 20_121, 30_000, slack), false, "after, past slack");
  assert.equal(stats.inHallWithOthers(A, 0, 9_880, slack), true, "before, within slack");
  assert.equal(stats.inHallWithOthers(A, 0, 9_879, slack), false, "before, past slack");
  assert.equal(stats.inHallWithOthers(B, 15_000, 16_000, slack), false, "another hunter");
});

test("days counts days with time online; a week leaves out older days", () => {
  const { stats, tracker, nextDay } = tracked(DAY - 10);
  tracker.sample([{ hunter: A }]);
  for (let k = 0; k < 10; k++) nextDay();
  tracker.sample([{ hunter: A }]);
  assert.equal(value(stats, "days", A), 2);
  assert.deepEqual(stats.board("days", firstDay("week", DAY)), [{ hunter: A, value: 1 }]);
});

test("board: highest first, ties by ID, hunters at 0 left out", () => {
  const stats = new StatsStore(":memory:");
  stats.add(
    DAY,
    [
      { hunter: C, online: 120, village: 0, hall: 0, sessions: 1 },
      { hunter: B, online: 60, village: 0, hall: 0, sessions: 1 },
      { hunter: A, online: 120, village: 0, hall: 0, sessions: 1 },
    ],
    [],
  );
  assert.deepEqual(stats.board("playtime", 0), [
    { hunter: A, value: 120 },
    { hunter: C, value: 120 },
    { hunter: B, value: 60 },
  ]);
  assert.deepEqual(stats.board("hall", 0), []);
});

function hunt(overrides: Partial<HuntRecord>): HuntRecord {
  return {
    hunter: A,
    seq: 1,
    ended: 1000,
    sent: 1600,
    clear: 300,
    party: 0,
    pact: 0,
    version: 20261209,
    quest: 2014,
    weapon: 1,
    result: CLEARED,
    carts: 0,
    weaponClass: 0,
    hunters: 1,
    region: 0,
    pactFlags: 0,
    slain: 2,
    captured: 1,
    monsters: [{ em: 7, how: SLAIN, crown: 0, size: 1000 }],
    ...overrides,
  };
}

test("hunts and monsters count only corroborated clears; the summary has the rest as reported", () => {
  const stats = new StatsStore(":memory:");
  const now = DAY * DAY_MS + DAY_MS / 2;
  const log = new HuntLog({ stats, now: () => now });
  const send = (r: HuntRecord) =>
    log.packet({ mac: new Uint8Array(6), hunter: r.hunter }, huntPacket(r));
  stats.add(DAY, [], [{ a: A, b: B, hall: 60 }]);
  send(hunt({ seq: 1, hunters: 2, party: 77 }));
  send(hunt({ hunter: B, seq: 1, hunters: 2, party: 77 }));
  send(hunt({ seq: 2, ended: 2000, sent: 2100 })); // alone, after the first
  // With an unlinked hunter, in a hall the server saw it in with others.
  const ended = now - 100 * 1000;
  stats.hallSeen(C, ended - 200_000, ended);
  send(hunt({ hunter: C, seq: 1, hunters: 2, party: 99, ended: 2000, sent: 2100 }));
  assert.deepEqual(
    [A, B, C].map((h) => stats.hunts(h)[0]!.corroborated),
    [REPORTED, BY_PARTY, BY_HALL],
  );
  assert.equal(stats.hunts(A)[1]!.corroborated, BY_PARTY);
  assert.deepEqual(stats.board("hunts", 0), [
    { hunter: A, value: 1 },
    { hunter: B, value: 1 },
    { hunter: C, value: 1 },
  ]);
  assert.equal(value(stats, "monsters", A), 3);
  assert.equal(value(stats, "monsters", C), 3);
  const s = stats.summary(A, 0);
  assert.equal(s.hunts, 1);
  assert.equal(s.monsters, 3);
  assert.equal(s.reportedHunts, 2);
  assert.equal(s.reportedMonsters, 6);
  assert.equal(s.partners, 1);
});

test("summary: a hunter with nothing is all zeros", () => {
  const stats = new StatsStore(":memory:");
  assert.deepEqual(stats.summary(A, 0), {
    playtime: 0,
    hall: 0,
    village: 0,
    sessions: 0,
    days: 0,
    partners: 0,
    hunts: 0,
    monsters: 0,
    reportedHunts: 0,
    reportedMonsters: 0,
  });
});

test("replace: a relinked hunter's numbers move to its new ID, adding to any it has", () => {
  const { stats, tracker } = tracked();
  tracker.sample([
    { hunter: A, group: "MHP2Q001" },
    { hunter: B, group: "MHP2Q001" },
  ]);
  stats.add(DAY, [{ hunter: C, online: 60, village: 0, hall: 0, sessions: 1 }], []);
  stats.addHunt(hunt({ seq: 4 }), DAY * DAY_MS, DAY * DAY_MS);
  stats.hallSeen(A, 5, 6);
  stats.replace(A, C);
  assert.deepEqual(spans(stats, C), [{ since: 5, until: 6 }]);
  assert.deepEqual(spans(stats, A), []);
  assert.equal(value(stats, "playtime", A), 0);
  assert.equal(value(stats, "playtime", C), 120);
  assert.equal(value(stats, "hall", C), 60);
  assert.equal(value(stats, "partners", C), 1);
  assert.equal(value(stats, "partners", B), 1);
  assert.deepEqual(
    stats.hunts(C).map((h) => h.seq),
    [4],
  );
  assert.deepEqual(stats.hunts(A), []);
});

test("replace: a pair of the hunter and its new ID isn't kept as a pair with itself", () => {
  const stats = new StatsStore(":memory:");
  stats.add(DAY, [], [{ a: A, b: C, hall: 60 }]);
  stats.replace(A, C);
  assert.equal(value(stats, "partners", C), 0);
  stats.replace(C, C); // nothing to do
  assert.equal(value(stats, "partners", C), 0);
});

test("replace: an unlinked hunter's rows are deleted", () => {
  const { stats, tracker } = tracked();
  tracker.sample([
    { hunter: A, group: "MHP2Q001" },
    { hunter: B, group: "MHP2Q001" },
  ]);
  stats.addHunt(hunt({ seq: 1 }), DAY * DAY_MS, DAY * DAY_MS);
  stats.hallSeen(A, 5, 6);
  stats.replace(A, undefined);
  assert.deepEqual(spans(stats, A), []);
  assert.equal(value(stats, "playtime", A), 0);
  assert.equal(value(stats, "partners", B), 0);
  assert.deepEqual(stats.hunts(A), []);
  assert.equal(value(stats, "playtime", B), 60);
});

test("public: shown by default, hidden once set (a row), shown again with no row left", () => {
  const stats = new StatsStore(":memory:");
  const rows = () =>
    (stats.db.prepare("SELECT COUNT(*) AS n FROM board_hidden").get() as { n: number }).n;
  assert.equal(stats.isPublic("42"), true);
  stats.setPublic("42", false, 5);
  assert.equal(stats.isPublic("42"), false);
  assert.equal(stats.isPublic("43"), true, "only that account");
  assert.equal(rows(), 1);
  stats.setPublic("42", false, 6); // again: still one row
  assert.equal(rows(), 1);
  stats.setPublic("42", true, 7);
  assert.equal(stats.isPublic("42"), true);
  assert.equal(rows(), 0);
});

test("the stats tables live beside the links' in one file, and other tables there change nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "adhoc-stats-"));
  try {
    const path = join(dir, "links.db");
    const links = new SqliteStore(path);
    const stats = new StatsStore(path);
    // Another branch's table beside them.
    stats.db.exec("CREATE TABLE IF NOT EXISTS someone_elses (x INTEGER)");
    stats.add(DAY, [{ hunter: A, online: 60, village: 0, hall: 0, sessions: 1 }], []);
    stats.close();
    // Opened again: the tables are there, and the rows kept.
    const again = new StatsStore(path);
    assert.equal(value(again, "playtime", A), 60);
    again.close();
    links.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the same hall's name on two games is two halls: no pair; the same key is one", () => {
  const { stats, tracker } = tracked();
  tracker.sample([
    { hunter: A, group: "MHP2Q003", groupKey: "MHFU/MHP2Q003" },
    { hunter: B, group: "MHP2Q003", groupKey: "OTHER/MHP2Q003" },
  ]);
  assert.equal(value(stats, "partners", A), 0);
  assert.equal(value(stats, "partners", B), 0);
  // Both still had a minute in a hall.
  assert.equal(value(stats, "hall", A), 60);
  assert.equal(value(stats, "hall", B), 60);
  tracker.sample([
    { hunter: A, group: "MHP2Q003", groupKey: "MHFU/MHP2Q003" },
    { hunter: B, group: "MHP2Q003", groupKey: "MHFU/MHP2Q003" },
  ]);
  assert.equal(value(stats, "partners", A), 1);
  assert.equal(value(stats, "partners", B), 1);
});

test("a hunter the links no longer have isn't counted, nor paired, nor seen in a hall", () => {
  const stats = new StatsStore(":memory:");
  const tracker = new Tracker(
    stats,
    () => DAY * DAY_MS + 1000,
    60,
    (h) => h !== B,
  );
  tracker.sample([
    { hunter: A, group: "MHP2Q001", others: 1 },
    { hunter: B, group: "MHP2Q001", others: 1 },
  ]);
  assert.equal(value(stats, "playtime", A), 60);
  assert.equal(value(stats, "playtime", B), 0);
  assert.equal(value(stats, "partners", A), 0);
  assert.deepEqual(spans(stats, B), []);
  assert.equal(spans(stats, A).length, 1);
});

test("sampleBoards: each sample counts for as long as the samples are apart", () => {
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const stats = new StatsStore(":memory:");
    const timer = sampleBoards(new Tracker(stats, Date.now, 5), () => [
      { hunter: A, group: "POKKE" },
    ]);
    mock.timers.tick(5000);
    assert.equal(value(stats, "playtime", A), 5);
    mock.timers.tick(5000);
    assert.equal(value(stats, "playtime", A), 10);
    clearInterval(timer);
  } finally {
    mock.timers.reset();
  }
});
