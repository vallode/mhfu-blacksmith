import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { API_PATHS, handleApi, sign } from "../src/api.js";
import { Linker, MemoryStore, type HunterRow, type LinkStore } from "../src/link.js";
import {
  Live,
  LIVE_PATHS,
  handleLive,
  hallOf,
  type OnlineHunter,
  type PresenceStore,
} from "../src/live.js";
import { startServer } from "../src/server.js";
import { SqliteStore } from "../src/store.js";

function row(id: string, discordId: string, linkedAt = 0): HunterRow {
  return {
    id,
    key: new Uint8Array(16),
    discordId,
    saveName: `S${id}`,
    discordName: "Name",
    linkedAt,
    lastSeen: 0,
  };
}

function setup(online: OnlineHunter[] = []) {
  const store = new MemoryStore();
  const live = new Live(store, () => online);
  return { store, live, online };
}

test("hallOf: the 24 halls by number from 1, nothing else", () => {
  assert.equal(hallOf("MHP2Q000"), 1);
  assert.equal(hallOf("MHP2Q023"), 24);
  assert.equal(hallOf("MHP2Q024"), undefined);
  assert.equal(hallOf("MHP2Q00"), undefined);
  assert.equal(hallOf("POKKE"), undefined);
  assert.equal(hallOf(undefined), undefined);
});

test("places: every account but those that turned live roles off", () => {
  const { store, live } = setup([
    { hunter: "a", group: "POKKE" },
    { hunter: "b", group: "MHP2Q002" },
  ]);
  store.put(row("a", "1"));
  store.put(row("b", "2"));
  store.setPresence("2", false);
  assert.deepEqual(live.places(), [{ discordId: "1", village: true, halls: [] }]);
  store.setPresence("2", true);
  assert.deepEqual(live.places(), [
    { discordId: "1", village: true, halls: [] },
    { discordId: "2", village: false, halls: [3] },
  ]);
});

test("places: a hunter unlinked since it was proven is left out", () => {
  const { store, live } = setup([{ hunter: "gone", group: "POKKE" }]);
  store.setPresence("1", true);
  assert.deepEqual(live.places(), []);
});

test("places: one account's hunters are merged, halls once each and in order", () => {
  const { store, live } = setup([
    { hunter: "a", group: "MHP2Q010" },
    { hunter: "b", group: "MHP2Q001" },
    { hunter: "c", group: "MHP2Q010" },
    { hunter: "d", group: "POKKE" },
    { hunter: "e", group: "SOMEGAME" },
    { hunter: "f" },
  ]);
  for (const id of "abcdef") store.put(row(id, "1"));
  store.setPresence("1", true);
  assert.deepEqual(live.places(), [{ discordId: "1", village: true, halls: [2, 11] }]);
});

test("places: online with no group or another group is online, nowhere in particular", () => {
  const { store, live } = setup([{ hunter: "a", group: "OTHER" }]);
  store.put(row("a", "1"));
  store.setPresence("1", true);
  assert.deepEqual(live.places(), [{ discordId: "1", village: false, halls: [] }]);
});

test("setPresence: on by default; an account with no hunter can't change it", () => {
  const { store, live } = setup();
  assert.equal(live.setPresence("1", false), false);
  assert.equal(live.setPresence("1", true), false);
  assert.equal(store.presence("1"), true);
  store.put(row("a", "1"));
  assert.equal(store.presence("1"), true);
  assert.equal(live.setPresence("1", false), true);
  assert.equal(store.presence("1"), false);
  assert.equal(live.setPresence("1", true), true);
  assert.equal(store.presence("1"), true);
});

test("handleLive /linked: every account and its earliest link", () => {
  const { store, live } = setup();
  store.put(row("a", "1", 500));
  store.put(row("b", "1", 200));
  store.put(row("c", "2", 300));
  const reply = handleLive(live, "/linked", {});
  assert.equal(reply.status, 200);
  const accounts = (reply.json as { accounts: { discordId: string; since: number }[] }).accounts;
  assert.deepEqual(
    accounts.sort((x, y) => x.since - y.since),
    [
      { discordId: "1", since: 200 },
      { discordId: "2", since: 300 },
    ],
  );
});

test("handleLive /online: places, but not of accounts that opted out", () => {
  const { store, live } = setup([{ hunter: "a", group: "POKKE" }]);
  store.put(row("a", "1"));
  assert.deepEqual(handleLive(live, "/online", {}), {
    status: 200,
    json: { online: [{ discordId: "1", village: true, halls: [] }] },
  });
  store.setPresence("1", false);
  assert.deepEqual(handleLive(live, "/online", {}), { status: 200, json: { online: [] } });
});

test("handleLive /presence: guards and answers", () => {
  const { store, live } = setup();
  assert.deepEqual(handleLive(live, "/presence", {}), {
    status: 400,
    json: { error: "discordId" },
  });
  assert.deepEqual(handleLive(live, "/presence", { discordId: "1", on: "yes" }), {
    status: 400,
    json: { error: "on" },
  });
  // No hunter: nothing changes.
  assert.deepEqual(handleLive(live, "/presence", { discordId: "1", on: false }), {
    status: 200,
    json: { on: true, linked: false },
  });
  store.put(row("a", "1"));
  // Reading only: on by default.
  assert.deepEqual(handleLive(live, "/presence", { discordId: "1" }), {
    status: 200,
    json: { on: true, linked: true },
  });
  assert.deepEqual(handleLive(live, "/presence", { discordId: "1", on: false }), {
    status: 200,
    json: { on: false, linked: true },
  });
  assert.deepEqual(handleLive(live, "/presence", { discordId: "1", on: true }), {
    status: 200,
    json: { on: true, linked: true },
  });
});

test("handleLive: an unknown path is a 404", () => {
  assert.deepEqual(handleLive(setup().live, "/nope", {}), { status: 404 });
});

test("handleApi: live paths go to Live, need no discordId, and are 404s without it", () => {
  for (const path of LIVE_PATHS) assert.ok(API_PATHS.has(path));
  const { live } = setup();
  const linker = new Linker({ store: new MemoryStore() });
  assert.deepEqual(handleApi(linker, "/online", "{}", live), {
    status: 200,
    json: { online: [] },
  });
  assert.deepEqual(handleApi(linker, "/online", "{}"), { status: 404 });
  assert.equal(handleApi(linker, "/online", "nope", live).status, 400);
});

/** The same rules for both stores. */
function storeRules(name: string, make: () => LinkStore & PresenceStore) {
  test(`${name}: unlinking the last hunter forgets the live roles choice, another doesn't`, () => {
    const store = make();
    store.put(row("a", "1"));
    store.put(row("b", "1"));
    store.put(row("c", "2"));
    store.setPresence("1", false);
    store.setPresence("2", false);
    assert.equal(store.delete("a"), true);
    assert.equal(store.presence("1"), false);
    assert.equal(store.delete("b"), true);
    // Back to the default, for a link made later.
    assert.equal(store.presence("1"), true);
    // A hunter that isn't there forgets nothing.
    assert.equal(store.delete("zz"), false);
    assert.equal(store.presence("2"), false);
  });

  test(`${name}: accounts lists each account once with its earliest link`, () => {
    const store = make();
    assert.deepEqual(store.accounts(), []);
    store.put(row("a", "1", 50));
    store.put(row("b", "1", 10));
    store.put(row("c", "2", 30));
    assert.deepEqual(
      store.accounts().sort((x, y) => x.since - y.since),
      [
        { discordId: "1", since: 10 },
        { discordId: "2", since: 30 },
      ],
    );
  });

  test(`${name}: setPresence on twice stays on, off twice stays off`, () => {
    const store = make();
    store.setPresence("1", true);
    store.setPresence("1", true);
    assert.equal(store.presence("1"), true);
    store.setPresence("1", false);
    store.setPresence("1", false);
    assert.equal(store.presence("1"), false);
  });
}

storeRules("MemoryStore", () => new MemoryStore());
storeRules("SqliteStore", () => new SqliteStore(":memory:"));

test("SqliteStore: opens a links file made before live roles, beside another branch's tables", () => {
  const dir = mkdtempSync(join(tmpdir(), "live-roles-"));
  try {
    const path = join(dir, "links.db");
    const old = new DatabaseSync(path);
    old.exec(`
      CREATE TABLE hunters (id TEXT PRIMARY KEY, key BLOB NOT NULL, discord_id TEXT NOT NULL,
        save_name TEXT NOT NULL, discord_name TEXT NOT NULL, linked_at INTEGER NOT NULL,
        last_seen INTEGER NOT NULL);
      CREATE TABLE someone_elses (x INTEGER);
      INSERT INTO hunters VALUES ('a', x'00', '1', 'S', 'N', 5, 0);
    `);
    old.close();
    const store = new SqliteStore(path);
    assert.deepEqual(store.accounts(), [{ discordId: "1", since: 5 }]);
    assert.equal(store.presence("1"), true);
    store.setPresence("1", false);
    store.close();
    const again = new SqliteStore(path);
    assert.equal(again.presence("1"), false);
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("over HTTP: live paths need a fresh signature", async () => {
  const secret = "s3cret";
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statusPort: 0,
    flushMs: 0,
    linkSecret: secret,
  });
  try {
    const url = `http://127.0.0.1:${server.statusPort}`;
    const post = (path: string, body: string, header?: string) =>
      fetch(`${url}${path}`, {
        method: "POST",
        body,
        headers: header ? { "x-link-signature": header } : {},
      });
    const now = Math.floor(Date.now() / 1000);
    for (const path of LIVE_PATHS) {
      assert.equal((await post(path, "{}")).status, 401, `${path} unsigned`);
      const stale = sign(secret, now - 120, "POST", path, "{}");
      assert.equal((await post(path, "{}", stale)).status, 401, `${path} stale`);
      const wrong = sign("other", now, "POST", path, "{}");
      assert.equal((await post(path, "{}", wrong)).status, 401, `${path} wrong secret`);
    }
    const online = await post("/online", "{}", sign(secret, now, "POST", "/online", "{}"));
    assert.equal(online.status, 200);
    assert.deepEqual(await online.json(), { online: [] });
    const linked = await post("/linked", "{}", sign(secret, now, "POST", "/linked", "{}"));
    assert.deepEqual(await linked.json(), { accounts: [] });
    // A GET is never the API.
    assert.equal((await fetch(`${url}/online`)).status, 404);
  } finally {
    await server.close();
  }
});
