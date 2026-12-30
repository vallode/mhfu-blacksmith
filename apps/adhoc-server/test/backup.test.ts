import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  renameSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { mkdir as mkdirAsync, writeFile as writeFileAsync } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { gunzipSync } from "node:zlib";
import { verify } from "../src/api.js";
import {
  BACKUP_EVERY_MS,
  backupName,
  Backups,
  backupTime,
  KEEP_LOCAL,
  RETRY_MS,
} from "../src/backup.js";
import { startServer } from "../src/server.js";
import { StatsStore } from "../src/stats.js";
import { SqliteStore } from "../src/store.js";
import { huntRecord } from "./hunt-record.js";
import { until } from "./until.js";

const root = mkdtempSync(join(tmpdir(), "adhoc-backup-"));
after(() => rmSync(root, { recursive: true, force: true }));
let made = 0;

const START = Date.parse("2026-12-27T08:00:30Z");

function setUp(answer: () => Response | Promise<Response> = () => new Response("Kept")) {
  const home = join(root, String(made++));
  const db = `${home}.db`;
  const store = new SqliteStore(db);
  const add = (id: string) =>
    store.put({
      id,
      key: new Uint8Array(16),
      discordId: "42",
      saveName: "Kissa",
      discordName: "k",
      linkedAt: 1,
      lastSeen: 1,
    });
  add("aa");
  const world = { now: START, lines: [] as string[], sent: [] as [string, RequestInit][] };
  const backups = new Backups({
    db,
    dir: home,
    remote: { url: "https://bot.example/backup/", secret: "s" },
    log: (line, level) => world.lines.push(`${level ?? "info"} ${line}`),
    now: () => world.now,
    fetcher: (async (url: URL, init: RequestInit) => {
      world.sent.push([String(url), init]);
      return answer();
    }) as typeof fetch,
  });
  return { home, db, store, add, world, backups };
}

/** The hunters in a copy, read as restore.sh would leave it. */
function huntersIn(file: string): number {
  const path = join(root, `restored-${made++}.db`);
  writeFileSync(path, gunzipSync(readFileSync(file)));
  const store = new SqliteStore(path);
  const { length } = store.byDiscord("42");
  store.close();
  return length;
}

test("a copy's name says when it was made; other names say nothing", () => {
  assert.equal(backupName(START), "links-2026-12-27T0800Z.db.gz");
  assert.equal(backupTime("links-2026-12-27T0800Z.db.gz"), Date.parse("2026-12-27T08:00Z"));
  assert.equal(backupTime("links-2026-13-99T0800Z.db.gz"), undefined);
  assert.equal(backupTime("copying.db"), undefined);
});

test("a copy holds what's still in the write-ahead log, whole, and is sent signed", async () => {
  const { home, store, world, backups } = setUp();
  await backups.tick();
  const name = "links-2026-12-27T0800Z.db.gz";
  assert.deepEqual(readdirSync(home), [name], "nothing left beside it");
  assert.equal(huntersIn(join(home, name)), 1);
  const [[url, init]] = world.sent as [[string, RequestInit]];
  assert.equal(url, `https://bot.example/backup/${name}`);
  const headers = new Headers(init.headers);
  const hash = createHash("sha256")
    .update(init.body as Buffer)
    .digest("hex");
  assert.equal(headers.get("x-content-sha256"), hash);
  assert.ok(
    verify("s", headers.get("x-link-signature")!, "PUT", `/backup/${name}`, hash, START / 1000),
  );
  assert.deepEqual(world.lines, []);
  store.close();
});

test("an unlinked hunter's key and account aren't left in the next copy", async () => {
  const { home, store, world, backups } = setUp();
  const row = (id: string) => ({
    id,
    key: Buffer.from("THE-KEY-OF-ONE--"),
    discordId: "123456789012345",
    saveName: "Unlinked",
    discordName: "unlinked",
    linkedAt: 1,
    lastSeen: 1,
  });
  const copy = (at: number) => gunzipSync(readFileSync(join(home, backupName(at))));
  store.put(row("bb"));
  await backups.tick();
  assert.ok(copy(world.now).includes("THE-KEY-OF-ONE--"));
  store.delete("bb");
  world.now += BACKUP_EVERY_MS;
  await backups.tick();
  for (const left of ["THE-KEY-OF-ONE--", "123456789012345", "Unlinked"])
    assert.equal(copy(world.now).includes(left), false, left);
  store.close();
});

test("one an hour by the files, so a new process doesn't make another", async () => {
  const { home, db, store, add, world, backups } = setUp();
  await backups.tick();
  world.now += BACKUP_EVERY_MS / 2;
  await new Backups({ db, dir: home, log: () => {}, now: () => world.now }).tick();
  assert.equal(readdirSync(home).length, 1);
  add("bb");
  world.now += BACKUP_EVERY_MS / 2;
  await backups.tick();
  const names = readdirSync(home).sort();
  assert.equal(names.length, 2);
  assert.deepEqual(
    names.map((n) => huntersIn(join(home, n))),
    [1, 2],
  );
  store.close();
});

test("a copy from the future doesn't put the next off", async () => {
  const { home, store, world, backups } = setUp();
  await backups.tick();
  world.now -= 48 * BACKUP_EVERY_MS;
  await backups.tick();
  assert.equal(readdirSync(home).length, 2);
  world.now += 60_000;
  await backups.tick();
  assert.equal(readdirSync(home).length, 2, "nor has one made every minute");
  store.close();
});

test("a new process sends the newest copy, which the last may not have", async () => {
  const { home, db, store, world, backups } = setUp(() => new Response("", { status: 503 }));
  await backups.tick();
  const sent: string[] = [];
  const next = new Backups({
    db,
    dir: home,
    remote: { url: "https://bot.example/backup", secret: "s" },
    log: () => {},
    now: () => world.now,
    fetcher: (async (url: URL) => {
      sent.push(String(url));
      return new Response("Kept");
    }) as typeof fetch,
  });
  world.now += 60_000;
  await next.tick();
  await next.tick();
  assert.deepEqual(sent, ["https://bot.example/backup/links-2026-12-27T0800Z.db.gz"]);
  store.close();
});

test("settled waits for the copy being made, not for it to be sent", async () => {
  let taken = () => {};
  const { home, store, backups } = setUp(
    () => new Promise<Response>((done) => (taken = () => done(new Response("Kept")))),
  );
  const ticked = backups.tick();
  await backups.settled();
  assert.deepEqual(readdirSync(home), ["links-2026-12-27T0800Z.db.gz"]);
  await new Promise((done) => setTimeout(done, 50));
  taken();
  await ticked;
  store.close();
});

test("the newest day's are kept, and other files left alone", async () => {
  const { home, store, world, backups } = setUp();
  await backups.tick();
  writeFileSync(join(home, "a-note.txt"), "");
  for (let k = 0; k < KEEP_LOCAL + 2; k++) {
    world.now += BACKUP_EVERY_MS;
    await backups.tick();
  }
  const names = readdirSync(home);
  assert.ok(names.includes("a-note.txt"));
  const times = names.flatMap((n) => backupTime(n) ?? []);
  assert.equal(times.length, KEEP_LOCAL);
  assert.equal(Math.max(...times), Date.parse("2026-12-28T10:00Z"));
  store.close();
});

test("copy makes a missing directory and prunes old backups asynchronously", async () => {
  const home = join(root, String(made++), "nested", "backups");
  const db = join(root, `${made++}.db`);
  const store = new SqliteStore(db);
  store.put({
    id: "aa",
    key: new Uint8Array(16),
    discordId: "42",
    saveName: "Kissa",
    discordName: "k",
    linkedAt: 1,
    lastSeen: 1,
  });
  await mkdirAsync(home, { recursive: true });
  for (let k = KEEP_LOCAL + 2; k >= 1; k--)
    await writeFileAsync(join(home, backupName(START - k * BACKUP_EVERY_MS)), "old");
  await writeFileAsync(join(home, "keep-me.txt"), "note");
  const backups = new Backups({
    db,
    dir: home,
    log: () => {},
    now: () => START,
  });
  await backups.tick();
  const names = readdirSync(home);
  assert.ok(names.includes("keep-me.txt"));
  const kept = names.filter((name) => backupTime(name) !== undefined);
  assert.equal(kept.length, KEEP_LOCAL);
  assert.ok(kept.includes(backupName(START)));
  assert.equal(
    names.filter((name) => name.startsWith("copying.")).length,
    0,
    "no copy temp files left",
  );
  store.close();
});

test("one that isn't taken is sent again later, and the failure said once", async () => {
  let status = 503;
  const { home, store, world, backups } = setUp(() => new Response("Kept", { status }));
  await backups.tick();
  await backups.tick();
  assert.equal(world.sent.length, 1, "not at once");
  world.now += RETRY_MS;
  await backups.tick();
  assert.equal(world.sent.length, 2);
  assert.deepEqual(world.lines, ["warn sending a backup: HTTP 503"]);
  status = 200;
  world.now += RETRY_MS;
  await backups.tick();
  world.now += RETRY_MS;
  await backups.tick();
  assert.equal(world.sent.length, 3, "and not after it's taken");
  assert.equal(world.lines[1], "info sending a backup: works again");
  assert.equal(readdirSync(home).length, 1);
  store.close();
});

test("a 200 from something that keeps no backups isn't taken for one that does", async () => {
  const { store, world, backups } = setUp(() => new Response("Mossie, a bot"));
  await backups.tick();
  world.now += RETRY_MS;
  await backups.tick();
  assert.equal(world.sent.length, 2, "sent again");
  assert.match(world.lines[0]!, /^warn sending a backup: .*BACKUP_URL/);
  store.close();
});

test("a database that can't be copied is an error, said once, and leaves nothing", async () => {
  const { home, db, store, world, backups } = setUp();
  store.close();
  writeFileSync(db, "not a database".repeat(500));
  await backups.tick();
  await backups.tick();
  assert.equal(world.lines.length, 1);
  assert.match(world.lines[0]!, /^warn backup: /);
  assert.deepEqual(readdirSync(home), []);
  assert.equal(world.sent.length, 0);
});

test("what a killed process left half made goes; a copy that fails waits to be tried again", async () => {
  const { home, db, store, world, backups } = setUp();
  mkdirSync(home);
  const left = ["copying.db", "copying.db-journal", "copying.db.gz"];
  for (const name of left) writeFileSync(join(home, name), "half");
  renameSync(db, `${db}.away`);
  await backups.tick();
  assert.deepEqual(readdirSync(home), []);
  renameSync(`${db}.away`, db);
  world.now += 60_000;
  await backups.tick();
  assert.deepEqual(readdirSync(home), [], "not every minute");
  world.now += RETRY_MS;
  await backups.tick();
  assert.equal(readdirSync(home).length, 1);
  assert.equal(world.lines.at(-1), "info backup: works again");
  store.close();
});

test("the home makes one as it starts; a server without links makes none", async () => {
  const at = (dir: string, linkSecret?: string, linkDb = join(root, `${dir}.db`)) =>
    startServer({
      host: "127.0.0.1",
      ctlPort: 0,
      poPort: 0,
      statsHost: "127.0.0.1",
      flushMs: 0,
      linkSecret,
      linkDb,
      backupDir: join(root, dir),
    });
  const other = await at("other");
  const memory = await at("memory", "s", ":memory:");
  const home = await at("home", "s");
  try {
    await until("the copy", () => {
      const dir = join(root, "home");
      return existsSync(dir) && readdirSync(dir).some((n) => backupTime(n) !== undefined);
    });
    assert.equal(existsSync(join(root, "other")), false);
    assert.equal(existsSync(join(root, "memory")), false, "nor one with nothing on disk");
  } finally {
    await home.close();
    await other.close();
    await memory.close();
  }
  const [name] = readdirSync(join(root, "home"));
  const path = join(root, "whole.db");
  writeFileSync(path, gunzipSync(readFileSync(join(root, "home", name!))));
  // Both halves' tables are there: opening them makes none.
  const stats = new StatsStore(path);
  const tables = stats.db.prepare("SELECT count(*) AS n FROM sqlite_master").get() as { n: number };
  assert.ok(tables.n >= 8);
  stats.close();
});

test("a copy has the hunts, their extra too", async () => {
  const { db, home, backups } = setUp();
  const stats = new StatsStore(db);
  const extra = { rank: 3, stars: 2, skills: [], perks: 1, defense: 90, foes: [], faints: [] };
  const armor = { legs: 1, head: 2, chest: 3, arms: 4, waist: 5 };
  stats.addHunt(huntRecord({ extra: { ...extra, armor } }), START, START);
  await backups.tick();
  stats.close();
  const path = join(root, `restored-${made++}.db`);
  writeFileSync(path, gunzipSync(readFileSync(join(home, backupName(START)))));
  const copy = new StatsStore(path);
  assert.deepEqual(JSON.parse(copy.db.prepare("SELECT extra FROM hunts").get()!.extra as string), {
    ...extra,
    armor,
  });
  copy.close();
});
