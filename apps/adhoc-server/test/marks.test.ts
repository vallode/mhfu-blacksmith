import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { HEADER, LINK_MAGIC, MemoryStore, type HunterRow } from "../src/link.js";
import {
  DEFAULT_EARLY_TESTER_UNTIL,
  EARLY_TESTER,
  HALL_REGULAR,
  HALL_REGULAR_SECONDS,
  MARKS,
  MARKS_MAX,
  Marks,
  TEAM,
  isMarksAsk,
  parseCutoff,
  parseTeam,
  MARKS_ASK,
} from "../src/marks.js";
import { onLinked, startServer } from "../src/server.js";
import { StatsStore } from "../src/stats.js";
import { SqliteStore } from "../src/store.js";

const DAY = 24 * 3600 * 1000;

function row(id: string, discordId: string, linkedAt: number): HunterRow {
  return {
    id,
    key: new Uint8Array(16),
    discordId,
    saveName: "Save",
    discordName: "Name",
    linkedAt,
    lastSeen: 0,
  };
}

const mac = (n: number) => Uint8Array.of(2, 0, 0, 0, 0, n);

/** A MARKS packet's entries, as [last MAC byte, mark]. */
function entries(packet: Uint8Array): [number, number][] {
  assert.equal(new DataView(packet.buffer).getUint32(0, true), LINK_MAGIC);
  assert.equal(packet[4], MARKS);
  const count = packet[HEADER]!;
  assert.equal(packet.length, HEADER + 4 + count * 8);
  return Array.from({ length: count }, (_, k) => {
    const at = HEADER + 4 + k * 8;
    return [packet[at + 5]!, packet[at + 6]!];
  });
}

test("with no cutoff set, every linked hunter is an Early Tester; an unlinked one has no mark", () => {
  const store = new MemoryStore();
  store.put(row("a", "1", 10 * DAY));
  const marks = new Marks({ links: store, store, now: () => 20 * DAY });
  assert.equal(marks.markOf("a"), EARLY_TESTER);
  assert.equal(marks.markOf("nobody"), 0);
});

test("the cutoff: an account that first linked before it is an Early Tester, after it isn't", () => {
  const store = new MemoryStore();
  store.put(row("early", "1", 9 * DAY));
  store.put(row("late", "2", 11 * DAY));
  // An account whose first hunter was early: its later hunters show the mark too.
  store.put(row("first", "3", 5 * DAY));
  store.put(row("second", "3", 30 * DAY));
  const marks = new Marks({ links: store, store, earlyTesterUntil: 10 * DAY });
  assert.equal(marks.markOf("early"), EARLY_TESTER);
  assert.equal(marks.markOf("late"), 0);
  assert.equal(marks.markOf("second"), EARLY_TESTER);
  // Exactly at the cutoff is too late.
  store.put(row("edge", "4", 10 * DAY));
  assert.equal(marks.markOf("edge"), 0);
});

test("a mark is the account's for good: unlinking its hunters and linking a new one keeps it", () => {
  const store = new MemoryStore();
  store.put(row("old", "1", 1 * DAY));
  const marks = new Marks({ links: store, store, earlyTesterUntil: 10 * DAY });
  assert.equal(marks.markOf("old"), EARLY_TESTER);
  store.delete("old");
  store.put(row("new", "1", 50 * DAY)); // after the cutoff
  assert.equal(marks.markOf("new"), EARLY_TESTER);
});

test("an account with several marks shows its lowest", () => {
  const store = new MemoryStore();
  store.put(row("a", "1", 50 * DAY));
  store.give("1", 7);
  store.give("1", 5);
  const marks = new Marks({ links: store, store, earlyTesterUntil: 10 * DAY });
  assert.equal(marks.markOf("a"), 5);
  store.give("1", EARLY_TESTER);
  assert.equal(marks.markOf("a"), EARLY_TESTER);
});

test("an account shows the mark it chose, or none; a mark it doesn't have can't be chosen", () => {
  const store = new MemoryStore();
  store.put(row("a", "1", 1));
  store.give("1", 4);
  const marks = new Marks({ links: store, store });
  assert.equal(marks.markOf("a"), EARLY_TESTER, "the lowest until it chooses");
  assert.equal(marks.show("1", 4), true);
  assert.equal(marks.markOf("a"), 4);
  assert.equal(marks.show("1", 9), false);
  assert.equal(marks.markOf("a"), 4, "unchanged");
  assert.equal(marks.show("1", 0), true);
  assert.equal(marks.markOf("a"), 0, "none: the weapon icon");
  assert.deepEqual(marks.marksOf("1"), [EARLY_TESTER, 4], "still its marks");
  // A choice of a mark the store no longer holds falls back to the lowest.
  store.choose("1", 7);
  assert.equal(marks.markOf("a"), EARLY_TESTER);
});

test("an account with no linked hunter keeps its marks but isn't given Early Tester", () => {
  const store = new MemoryStore();
  const marks = new Marks({ links: store, store });
  assert.deepEqual(marks.marksOf("1"), []);
  store.give("1", 5);
  assert.deepEqual(marks.marksOf("1"), [5]);
  assert.equal(marks.shownBy("1"), 5);
});

test("MARKS lists the members with a mark, by MAC, at most MARKS_MAX", () => {
  const store = new MemoryStore();
  store.put(row("a", "1", 1));
  store.put(row("b", "2", 1));
  const marks = new Marks({ links: store, store });
  const packet = marks.packet([
    { mac: mac(1), hunter: "a" },
    { mac: mac(2) }, // not linked
    { mac: mac(3), hunter: "gone" }, // proven, then unlinked
    { mac: mac(4), hunter: "b" },
  ]);
  assert.deepEqual(entries(packet), [
    [1, EARLY_TESTER],
    [4, EARLY_TESTER],
  ]);
  assert.deepEqual(entries(marks.packet([])), []);
  const many = Array.from({ length: MARKS_MAX + 4 }, (_, k) => ({ mac: mac(k), hunter: "a" }));
  assert.equal(entries(marks.packet(many)).length, MARKS_MAX);
});

test("isMarksAsk: a link packet of type MARKS_ASK, nothing else", () => {
  const ask = new Uint8Array(HEADER);
  new DataView(ask.buffer).setUint32(0, LINK_MAGIC, true);
  ask[4] = MARKS_ASK;
  assert.equal(isMarksAsk(ask), true);
  assert.equal(isMarksAsk(ask.subarray(0, HEADER - 1)), false, "too short");
  const other = ask.slice();
  other[4] = MARKS_ASK + 1;
  assert.equal(isMarksAsk(other), false, "another type");
  const magic = ask.slice();
  magic[0] = 0;
  assert.equal(isMarksAsk(magic), false, "not a link packet");
});

test("parseCutoff: a date or a time, nothing when unset, an error when unreadable", () => {
  assert.equal(parseCutoff(undefined), undefined);
  assert.equal(parseCutoff(""), undefined);
  assert.equal(parseCutoff("2027-01-31"), Date.UTC(2027, 0, 31));
  assert.equal(parseCutoff("2027-01-31T12:00:00Z"), Date.UTC(2027, 0, 31, 12));
  assert.throws(() => parseCutoff("soon"), /EARLY_TESTER_UNTIL/);
});

test("SqliteStore keeps marks per account, lowest first, a mark given twice once", () => {
  const store = new SqliteStore(":memory:");
  assert.deepEqual(store.marks("1"), []);
  store.give("1", 5, 100);
  store.give("1", EARLY_TESTER, 200);
  store.give("1", 5, 300);
  store.give("2", 9, 100);
  assert.deepEqual(store.marks("1"), [EARLY_TESTER, 5]);
  assert.deepEqual(store.marks("2"), [9]);
  // Unlinking every hunter doesn't touch them.
  store.put(row("a", "1", 1));
  store.delete("a");
  store.forgetAccount("1");
  assert.deepEqual(store.marks("1"), [EARLY_TESTER, 5]);
  assert.equal(store.chosen("1"), undefined);
  store.choose("1", 5, 400);
  store.choose("1", 0, 500);
  assert.equal(store.chosen("1"), 0);
  store.close();
});

test("a link before the cutoff gives Early Tester for good: linking again later, stamped anew, keeps it", () => {
  const store = new MemoryStore();
  const marks = new Marks({ links: store, store, earlyTesterUntil: 10 * DAY });
  store.put(row("a", "1", 9 * DAY));
  marks.linked("1", 9 * DAY);
  // Linked again after the cutoff (a link that wasn't saved): the row's time is the new one.
  store.delete("a");
  store.put(row("a2", "1", 20 * DAY));
  marks.linked("1", 20 * DAY);
  assert.deepEqual(marks.marksOf("1"), [EARLY_TESTER]);
  assert.equal(marks.markOf("a2"), EARLY_TESTER);
});

test("a link at or after the cutoff gives nothing; with no cutoff every link does", () => {
  const store = new MemoryStore();
  const cut = new Marks({ links: store, store, earlyTesterUntil: 10 * DAY });
  cut.linked("1", 10 * DAY);
  cut.linked("2", 11 * DAY);
  assert.deepEqual([store.marks("1"), store.marks("2")], [[], []]);
  const open = new Marks({ links: store, store });
  open.linked("3", 100 * DAY);
  assert.deepEqual(store.marks("3"), [EARLY_TESTER]);
});

test("a second early link doesn't give Early Tester again (its first time stays)", () => {
  const store = new SqliteStore(":memory:");
  const marks = new Marks({ links: store, store });
  marks.linked("1", 1 * DAY);
  marks.linked("1", 2 * DAY);
  assert.deepEqual(store.marks("1"), [EARLY_TESTER]);
  store.close();
});

test("server.ts's link callback gives Early Tester, then edits the bot's reply", () => {
  const store = new MemoryStore();
  const marks = new Marks({ links: store, store, earlyTesterUntil: 10 * DAY });
  const edited: string[] = [];
  const linked = onLinked(
    () => marks,
    (_, r) => edited.push(r.id),
  );
  const waiting = { discordId: "1", discordName: "Name" } as Parameters<typeof linked>[0];
  linked(waiting, row("a", "1", 9 * DAY));
  assert.deepEqual(store.marks("1"), [EARLY_TESTER]);
  assert.deepEqual(edited, ["a"]);
  // No marks (no LINK_SECRET) or no bot: the rest still runs.
  onLinked(() => undefined)(waiting, row("b", "2", 9 * DAY));
  assert.deepEqual(store.marks("2"), []);
});

test("the default cutoff is the end of 22 December 2026 in Pacific time", () => {
  assert.equal(parseCutoff(DEFAULT_EARLY_TESTER_UNTIL), Date.UTC(2026, 11, 23, 8));
});

test("a server gives Early Tester as it starts to accounts linked before the cutoff, and no others", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marks-"));
  const linkDb = join(dir, "links.db");
  try {
    const before = new SqliteStore(linkDb);
    before.put(row("early", "1", 9 * DAY));
    before.put(row("onTheDot", "2", 10 * DAY));
    before.put(row("late", "3", 11 * DAY));
    before.close();
    const server = await startServer({
      host: "127.0.0.1",
      ctlPort: 0,
      poPort: 0,
      statsHost: "127.0.0.1",
      linkSecret: "secret",
      linkDb,
      earlyTesterUntil: 10 * DAY,
      boardSampleMs: 0,
      flushMs: 10,
      aliveEvery: 0,
    });
    await server.close();
    const after = new SqliteStore(linkDb);
    assert.deepEqual(
      ["1", "2", "3"].map((id) => after.marks(id)),
      [[EARLY_TESTER], [], []],
    );
    after.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Marks whose hunters' hall time is `hall`, by hunter ID; Early Tester off by a cutoff before every link. */
function withHall(hall: Record<string, number>) {
  const store = new MemoryStore();
  const marks = new Marks({
    links: store,
    store,
    earlyTesterUntil: 0,
    hallSeconds: (hunter) => hall[hunter] ?? 0,
  });
  return { store, marks };
}

test("Hall Regular: an account whose hunters reach HALL_REGULAR_SECONDS in the halls, together", () => {
  const { store, marks } = withHall({ a: HALL_REGULAR_SECONDS / 2, b: HALL_REGULAR_SECONDS / 2 });
  store.put(row("a", "1", DAY));
  assert.deepEqual(marks.marksOf("1"), [], "one hunter's half isn't enough");
  store.put(row("b", "1", DAY));
  assert.deepEqual(marks.marksOf("1"), [HALL_REGULAR], "two hunters' halves are");
  assert.equal(marks.markOf("a"), HALL_REGULAR);
});

test("Hall Regular: a second short of it is nothing; an account with no hunters is nothing", () => {
  const { store, marks } = withHall({ a: HALL_REGULAR_SECONDS - 1 });
  store.put(row("a", "1", DAY));
  assert.deepEqual(marks.marksOf("1"), []);
  assert.deepEqual(marks.marksOf("2"), [], "no hunters");
});

test("Hall Regular is kept: given once, it stays after the hall time is gone, and isn't given twice", () => {
  const hall: Record<string, number> = { a: HALL_REGULAR_SECONDS };
  const store = new MemoryStore();
  const marks = new Marks({
    links: store,
    store,
    earlyTesterUntil: 0,
    hallSeconds: (h) => hall[h] ?? 0,
  });
  store.put(row("a", "1", DAY));
  assert.deepEqual(marks.marksOf("1"), [HALL_REGULAR]);
  hall.a = 0;
  store.delete("a");
  assert.deepEqual(marks.marksOf("1"), [HALL_REGULAR], "kept with no hunters and no time");
  assert.deepEqual(store.marks("1"), [HALL_REGULAR], "stored once");
});

test("Hall Regular: without hall time to read, nobody has it", () => {
  const store = new MemoryStore();
  store.put(row("a", "1", DAY));
  const marks = new Marks({ links: store, store, earlyTesterUntil: 0 });
  assert.deepEqual(marks.marksOf("1"), []);
});

test("Hall Regular and Early Tester together: both given, Early Tester shown first", () => {
  const store = new MemoryStore();
  store.put(row("a", "1", DAY));
  const marks = new Marks({ links: store, store, hallSeconds: () => HALL_REGULAR_SECONDS });
  assert.deepEqual(marks.marksOf("1"), [EARLY_TESTER, HALL_REGULAR]);
  assert.equal(marks.shownBy("1"), EARLY_TESTER);
  assert.ok(marks.show("1", HALL_REGULAR));
  assert.equal(marks.markOf("a"), HALL_REGULAR);
});

test("StatsStore.hallSeconds: a hunter's hall time over every day, 0 for none", () => {
  const stats = new StatsStore(":memory:");
  stats.add(1, [{ hunter: "a", online: 120, village: 60, hall: 60, sessions: 1 }], []);
  stats.add(400, [{ hunter: "a", online: 60, village: 0, hall: 60, sessions: 0 }], []);
  assert.equal(stats.hallSeconds("a"), 120);
  assert.equal(stats.hallSeconds("b"), 0);
  stats.close();
});

test("Team: only the listed accounts, shown before their other marks unless they chose one", () => {
  const store = new MemoryStore();
  store.put(row("a", "1", 1));
  store.put(row("b", "2", 1));
  const marks = new Marks({ links: store, store, team: new Set(["1"]) });
  assert.deepEqual(marks.marksOf("1"), [EARLY_TESTER, TEAM]);
  assert.equal(marks.markOf("a"), TEAM);
  assert.equal(marks.markOf("b"), EARLY_TESTER);
  assert.equal(marks.show("2", TEAM), false, "nobody else can choose it");
  assert.equal(marks.markOf("b"), EARLY_TESTER);
  assert.ok(marks.show("1", EARLY_TESTER));
  assert.equal(marks.markOf("a"), EARLY_TESTER);
  assert.ok(marks.show("1", TEAM));
  assert.equal(marks.markOf("a"), TEAM);
});

test("Team goes with the list: off it, even an account that chose it or has it stored shows another", () => {
  const store = new MemoryStore();
  store.put(row("a", "1", 1));
  assert.ok(new Marks({ links: store, store, team: new Set(["1"]) }).show("1", TEAM));
  assert.deepEqual(store.marks("1"), [EARLY_TESTER], "never stored");
  store.give("1", TEAM);
  const after = new Marks({ links: store, store });
  assert.deepEqual(after.marksOf("1"), [EARLY_TESTER]);
  assert.equal(after.markOf("a"), EARLY_TESTER);
});

test("parseTeam: IDs alone or as name=ID; none when empty; anything else is an error", () => {
  assert.deepEqual(parseTeam("12, Vallode = 34,A B=56,"), [
    { name: undefined, discordId: "12" },
    { name: "Vallode", discordId: "34" },
    { name: "A B", discordId: "56" },
  ]);
  assert.deepEqual(parseTeam(undefined), []);
  assert.deepEqual(parseTeam(""), []);
  for (const bad of ["12,vallode", "=12", "Vallode=", "12 34"])
    assert.throws(() => parseTeam(bad), /TEAM_ACCOUNTS/, bad);
});

/** Marks on SQLite with hall time, wired as server.ts does, and how often the stores were read. */
function cached() {
  const store = new SqliteStore(":memory:");
  const stats = new StatsStore(store.db);
  const marks = new Marks({
    links: store,
    store,
    earlyTesterUntil: 10 * DAY,
    hallSeconds: (hunter) => stats.hallSeconds(hunter),
  });
  stats.onHallSecondsChanged = (hunters) => {
    for (const hunter of hunters) marks.invalidateHunter(hunter);
  };
  const reads = mock.method(store, "marks");
  const hall = (hunter: string, seconds: number) =>
    stats.add(1, [{ hunter, online: seconds, village: 0, hall: seconds, sessions: 0 }], []);
  return { store, stats, marks, hall, reads: () => reads.mock.callCount() };
}

test("a MARKS asked again runs no query", () => {
  const { store, marks } = cached();
  store.put(row("a", "1", DAY));
  store.put(row("b", "2", 20 * DAY));
  const members = [
    { mac: mac(1), hunter: "a" },
    { mac: mac(2), hunter: "b" },
  ];
  const first = marks.packet(members);
  const proto = Object.getPrototypeOf(store.db.prepare("SELECT 1")) as Record<
    "get" | "all" | "run",
    (...args: unknown[]) => unknown
  >;
  const mocks = (["get", "all", "run"] as const).map((name) => mock.method(proto, name));
  try {
    assert.deepEqual(marks.packet(members), first);
    assert.deepEqual(
      mocks.map((m) => m.mock.callCount()),
      [0, 0, 0],
    );
  } finally {
    for (const m of mocks) m.mock.restore();
  }
  assert.deepEqual(entries(first), [[1, EARLY_TESTER]]);
  store.close();
});

test("marks kept in memory follow show, linked, playtester, unlinking and relinking", () => {
  const { store, marks } = cached();
  store.put(row("a", "1", 20 * DAY));
  assert.equal(marks.markOf("a"), 0);
  marks.playtester("1");
  assert.equal(marks.markOf("a"), EARLY_TESTER);
  assert.ok(marks.show("1", 0));
  assert.equal(marks.markOf("a"), 0);
  assert.ok(marks.show("1", EARLY_TESTER));
  assert.equal(marks.markOf("a"), EARLY_TESTER);
  assert.deepEqual(marks.marksOf("2"), []);
  marks.linked("2", DAY);
  assert.deepEqual(marks.marksOf("2"), [EARLY_TESTER]);
  // Moved to an account with none, then unlinked.
  store.put(row("a", "3", 20 * DAY));
  assert.equal(marks.markOf("a"), 0);
  store.delete("a");
  assert.equal(marks.markOf("a"), 0);
  // Its account's hunters are read again: the first link before the cutoff counts.
  store.put(row("b", "3", DAY));
  assert.deepEqual(marks.marksOf("3"), [EARLY_TESTER]);
  store.close();
});

test("marksOf's array is the caller's: changing it changes nothing kept", () => {
  const { store, marks } = cached();
  store.put(row("a", "1", DAY));
  marks.marksOf("1").push(9);
  assert.deepEqual(marks.marksOf("1"), [EARLY_TESTER]);
  store.close();
});

test("hall time that changes has its account's marks worked out again, until it's a Hall Regular", () => {
  const { store, stats, marks, hall, reads } = cached();
  store.put(row("a", "1", 20 * DAY));
  store.put(row("b", "2", 20 * DAY));
  hall("a", HALL_REGULAR_SECONDS - 60);
  assert.equal(marks.markOf("a"), 0);
  assert.equal(marks.markOf("b"), 0);
  hall("a", 60);
  let before = reads();
  assert.equal(marks.markOf("b"), 0);
  assert.equal(reads(), before, "another account's is kept");
  assert.equal(marks.markOf("a"), HALL_REGULAR);
  before = reads();
  hall("a", 60);
  assert.equal(marks.markOf("a"), HALL_REGULAR);
  assert.equal(reads(), before, "more hall time changes nothing");
  // Hall time moved to another hunter, as a relink does.
  stats.replace("a", "b");
  assert.equal(marks.markOf("b"), HALL_REGULAR);
  marks.invalidateHunter("nobody");
  store.close();
});

test("invalidate: one account's marks, or everyone's, are read again", () => {
  const { store, marks, reads } = cached();
  store.put(row("a", "1", DAY));
  store.put(row("b", "2", DAY));
  const ask = () => {
    const before = reads();
    marks.markOf("a");
    marks.markOf("b");
    return reads() - before;
  };
  ask();
  assert.equal(ask(), 0);
  marks.invalidate("1");
  assert.equal(ask(), 1);
  marks.invalidate();
  assert.equal(ask(), 2);
  store.close();
});

test("a store that can't say when an account changes is read every time", () => {
  const links = new MemoryStore();
  links.put(row("a", "1", DAY));
  const given = new Set<number>();
  const marks = new Marks({
    links,
    earlyTesterUntil: 0,
    store: {
      marks: () => [...given],
      give: (_, mark) => void given.add(mark),
      chosen: () => undefined,
      choose: () => {},
    },
  });
  assert.equal(marks.markOf("a"), 0);
  given.add(5);
  assert.equal(marks.markOf("a"), 5);
  marks.invalidate("1"); // nothing kept, no error
  marks.invalidate();
  marks.invalidateHunter("a");
});
