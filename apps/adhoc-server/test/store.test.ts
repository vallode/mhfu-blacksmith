import assert from "node:assert/strict";
import { test } from "node:test";
import { SqliteStore } from "../src/store.js";
import type { HunterRow } from "../src/link.js";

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
