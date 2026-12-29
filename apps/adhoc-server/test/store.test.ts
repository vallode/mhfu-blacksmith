import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { SqliteStore } from "../src/store.js";
import { MemoryStore, REMEMBERED, type HunterRow } from "../src/link.js";
import { StatsStore } from "../src/stats.js";

function row(id: string, overrides: Partial<HunterRow> = {}): HunterRow {
  return {
    id,
    key: Uint8Array.from({ length: 16 }, (_, k) => (k + 1) & 0xff),
    discordId: "42",
    saveName: "Hunter",
    discordName: "Alice",
    linkedAt: 100,
    lastSeen: 1,
    ...overrides,
  };
}

test("SqliteStore: put/get round trips, key bytes included", () => {
  const store = new SqliteStore(":memory:");
  try {
    const put = row("aa".repeat(16));
    store.put(put);
    const got = store.get(put.id);
    assert.ok(got);
    assert.equal(got.id, put.id);
    assert.deepEqual(new Uint8Array(got.key), put.key);
    assert.equal(got.discordId, put.discordId);
    assert.equal(got.saveName, put.saveName);
    assert.equal(got.discordName, put.discordName);
    assert.equal(got.linkedAt, put.linkedAt);
    assert.equal(got.lastSeen, put.lastSeen);
  } finally {
    store.close();
  }
});

test("SqliteStore: get of a missing id is undefined", () => {
  const store = new SqliteStore(":memory:");
  try {
    assert.equal(store.get("ff".repeat(16)), undefined);
  } finally {
    store.close();
  }
});

test("SqliteStore: byDiscord is ordered by linkedAt and ignores other accounts", () => {
  const store = new SqliteStore(":memory:");
  try {
    store.put(row("aa".repeat(16), { linkedAt: 30 }));
    store.put(row("bb".repeat(16), { linkedAt: 10 }));
    store.put(row("cc".repeat(16), { linkedAt: 20 }));
    store.put(row("dd".repeat(16), { discordId: "other", linkedAt: 0 }));
    assert.deepEqual(
      store.byDiscord("42").map((r) => r.id),
      ["bb".repeat(16), "cc".repeat(16), "aa".repeat(16)],
    );
  } finally {
    store.close();
  }
});

test("SqliteStore: delete is true once, then false", () => {
  const store = new SqliteStore(":memory:");
  try {
    const id = "aa".repeat(16);
    store.put(row(id));
    assert.equal(store.delete(id), true);
    assert.equal(store.delete(id), false);
    assert.equal(store.get(id), undefined);
  } finally {
    store.close();
  }
});

test("SqliteStore: seen updates lastSeen", () => {
  const store = new SqliteStore(":memory:");
  try {
    const id = "aa".repeat(16);
    store.put(row(id, { lastSeen: 1 }));
    store.seen(id, 5);
    assert.equal(store.get(id)!.lastSeen, 5);
    store.seen("missing", 9); // no row, no error
  } finally {
    store.close();
  }
});

/** How many statements run on the store's file while `work` does. */
function queries(store: SqliteStore, work: () => void): number {
  const proto = Object.getPrototypeOf(store.db.prepare("SELECT 1")) as Record<
    "get" | "all" | "run",
    (...args: unknown[]) => unknown
  >;
  const mocks = (["get", "all", "run"] as const).map((name) => mock.method(proto, name));
  try {
    work();
    return mocks.reduce((n, m) => n + m.mock.callCount(), 0);
  } finally {
    for (const m of mocks) m.mock.restore();
  }
}

test("SqliteStore: a hunter looked up again takes no query; put, seen and delete are seen at once", () => {
  const store = new SqliteStore(":memory:");
  const id = "aa".repeat(16);
  store.put(row(id));
  store.get(id);
  assert.equal(
    queries(store, () => assert.equal(store.get(id)!.discordName, "Alice")),
    0,
  );
  store.seen(id, 7);
  assert.equal(store.get(id)!.lastSeen, 7);
  store.put(row(id, { discordName: "Bob" }));
  assert.equal(store.get(id)!.discordName, "Bob");
  assert.equal(store.delete(id), true);
  assert.equal(store.get(id), undefined);
  // One that wasn't there is asked for again: it may be linked since.
  assert.equal(
    queries(store, () => store.get(id)),
    1,
  );
  store.close();
});

test("SqliteStore: past REMEMBERED hunters, the oldest looked up is read again", () => {
  const store = new SqliteStore(":memory:");
  const ids = Array.from({ length: REMEMBERED + 1 }, (_, k) => k.toString(16).padStart(32, "0"));
  store.db.exec("BEGIN");
  for (const id of ids) store.put(row(id));
  store.db.exec("COMMIT");
  for (const id of ids) store.get(id);
  assert.equal(
    queries(store, () => store.get(ids.at(-1)!)),
    0,
  );
  assert.equal(
    queries(store, () => assert.equal(store.get(ids[0]!)!.id, ids[0])),
    1,
  );
  store.close();
});

for (const [name, make] of [
  ["SqliteStore", () => new SqliteStore(":memory:")],
  ["MemoryStore", () => new MemoryStore()],
] as const)
  test(`${name}: watch is told of the account each change is to, both when a hunter moves`, () => {
    const store = make();
    const told: string[] = [];
    store.watch((id) => told.push(id));
    const after = (work: () => void) => {
      told.length = 0;
      work();
      return [...told];
    };
    const id = "aa".repeat(16);
    assert.deepEqual(
      after(() => store.put(row(id, { discordId: "1" }))),
      ["1"],
    );
    assert.deepEqual(
      after(() => store.put(row(id, { discordId: "1" }))),
      ["1"],
    );
    assert.deepEqual(
      after(() => store.put(row(id, { discordId: "2" }))),
      ["1", "2"],
    );
    assert.deepEqual(
      after(() => store.give("3", 1, 0)),
      ["3"],
    );
    assert.deepEqual(
      after(() => store.choose("4", 1, 0)),
      ["4"],
    );
    assert.deepEqual(
      after(() => store.delete(id)),
      ["2"],
    );
    assert.deepEqual(
      after(() => store.delete(id)),
      [],
    );
  });

test("a StatsStore shares the links' open file, and closing it leaves the file open", () => {
  const store = new SqliteStore(":memory:");
  const stats = new StatsStore(store.db);
  assert.equal(stats.db, store.db);
  const id = "aa".repeat(16);
  store.put(row(id));
  stats.add(1, [{ hunter: id, online: 60, village: 0, hall: 0, sessions: 1 }], []);
  assert.deepEqual(stats.ownedBoard("playtime", 0), [
    { hunter: id, value: 60, discordId: "42", saveName: "Hunter", isPublic: true },
  ]);
  stats.close();
  assert.equal(store.byDiscord("42").length, 1, "still open");
  store.close();
  assert.throws(() => store.byDiscord("42"));
  assert.doesNotThrow(() => stats.close(), "nor closed twice, whichever is first");
});

test("both stores open their file with synchronous NORMAL; a StatsStore of its own closes it", () => {
  const store = new SqliteStore(":memory:");
  const stats = new StatsStore(":memory:");
  for (const { db } of [store, stats])
    assert.equal(db.prepare("PRAGMA synchronous").get()!.synchronous, 1);
  assert.equal(stats.ownedBoard("playtime", 0), undefined, "no hunters in its file");
  stats.close();
  assert.throws(() => stats.isPublic("1"));
  store.close();
});

test("SqliteStore: a rolled-back transaction clears the row cache and notifies watchers", () => {
  const store = new SqliteStore(":memory:");
  try {
    const id1 = "aa".repeat(16);
    const id2 = "bb".repeat(16);
    store.put(row(id1, { discordId: "1", discordName: "First" }));
    assert.equal(store.get(id1)!.discordName, "First");

    const notified: string[] = [];
    store.watch((account) => notified.push(account));

    assert.throws(() =>
      store.transaction(() => {
        store.delete(id1);
        store.put(row(id2, { discordId: "2", discordName: "Second" }));
        throw new Error("boom");
      }),
    );

    // Rolled-back writes are not served from the row cache.
    assert.equal(store.get(id1)!.discordName, "First");
    assert.equal(store.get(id2), undefined);
    // Watchers are notified of the rolled-back accounts so dependent caches invalidate.
    assert.ok(notified.includes("1"));
    assert.ok(notified.includes("2"));
  } finally {
    store.close();
  }
});
