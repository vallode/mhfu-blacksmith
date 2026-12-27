import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { test } from "node:test";
import {
  backupTime,
  expired,
  newestBackup,
  takeBackup,
  type BackupBucket,
} from "../src/backups.js";
import type { StatusNamespace } from "../src/adhoc-status.js";
import { createBot } from "../src/bot.js";
import { context, index, publicKey } from "./helpers.js";

const NOW = Date.parse("2026-12-27T08:00:30Z");
const NAME = "links-2026-12-27T0800Z.db.gz";

/** A bucket as R2 is: checks the hash, and leaves what's there with `onlyIf`. */
function bucket(held: string[] = []) {
  const files = new Map(held.map((name) => [name, "old"]));
  const r2: BackupBucket = {
    async put(key, value, { sha256, onlyIf }) {
      assert.equal(onlyIf.etagDoesNotMatch, "*");
      const text = await new Response(value).text();
      if (createHash("sha256").update(text).digest("hex") !== sha256) throw new Error("hash");
      if (files.has(key)) return null;
      files.set(key, text);
      return {};
    },
    list: async ({ prefix }) => ({
      objects: [...files.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })),
    }),
    delete: async (keys) => keys.forEach((k) => files.delete(k)),
  };
  return { files, r2 };
}

/** The server's signature (apps/adhoc-server/src/api.ts), made apart from the Worker's own. */
function sign(secret: string, t: number, path: string, hash: string) {
  const text = `${t}\nPUT\n${path}\n${hash}`;
  return `t=${t},v1=${createHmac("sha256", secret).update(text).digest("hex")}`;
}

function put(
  over: { name?: string; body?: string; secret?: string; at?: number; hash?: string } = {},
  headers: Record<string, string> = {},
) {
  const { name = NAME, body = "copy", secret = "s", at = NOW } = over;
  const path = `/backup/${name}`;
  const hash = over.hash ?? createHash("sha256").update(body).digest("hex");
  return new Request(`https://bot.example${path}`, {
    method: "PUT",
    headers: {
      "content-length": String(body.length),
      "x-content-sha256": hash,
      "x-link-signature": sign(secret, Math.floor(at / 1000), path, hash),
      ...headers,
    },
    body,
  });
}

test("a signed backup is kept; sent again, the first stays", async () => {
  const { files, r2 } = bucket();
  const env = { BACKUPS: r2, ADHOC_API_SECRET: "s" };
  assert.equal((await takeBackup(put(), env, NOW)).status, 200);
  assert.equal((await takeBackup(put({ body: "another" }), env, NOW)).status, 200);
  assert.deepEqual([...files], [[NAME, "copy"]]);
});

test("what isn't the server's, or isn't a backup, is refused", async () => {
  const { files, r2 } = bucket();
  const env = { BACKUPS: r2, ADHOC_API_SECRET: "s" };
  const status = async (request: Request, e: Parameters<typeof takeBackup>[1] = env) =>
    (await takeBackup(request, e, NOW)).status;
  assert.equal(await status(put({ secret: "wrong" })), 401);
  assert.equal(await status(put({}, { "x-link-signature": "" })), 401, "unsigned");
  assert.equal(await status(put({}, { "x-content-sha256": "0".repeat(64) })), 401, "another hash");
  assert.equal(await status(put({ at: NOW - 61_000 })), 401, "stale");
  assert.equal(await status(put({ at: NOW + 62_000 })), 401, "from the future");
  assert.equal(await status(put({ name: "notes.txt" })), 404);
  assert.equal(await status(put({ name: "links-2026-13-99T0800Z.db.gz" })), 404);
  assert.equal(await status(put({}, { "content-length": "0" })), 411);
  assert.equal(await status(put({}, { "content-length": "999999999" })), 413);
  assert.equal(await status(put(), { ADHOC_API_SECRET: "s" }), 503, "no bucket");
  assert.equal(await status(put(), { BACKUPS: r2 }), 503, "no secret");
  await assert.rejects(takeBackup(put({ hash: "0".repeat(64) }), env, NOW), /hash/);
  assert.equal(files.size, 0);
});

test("two days of every copy are kept, then a month of each day's first", () => {
  const hour = 3_600_000;
  const name = (at: number) =>
    `links-${new Date(at).toISOString().slice(0, 16).replace(/:/g, "")}Z.db.gz`;
  const all = Array.from({ length: 24 * 40 }, (_, k) => name(NOW - k * hour));
  const gone = new Set(expired([...all, "links-note.txt"], NOW));
  const kept = all.filter((n) => !gone.has(n)).sort();
  assert.ok(!gone.has("links-note.txt"), "only backups go");
  const recent = kept.filter((n) => NOW - backupTime(n)! <= 48 * hour);
  assert.equal(recent.length, 48);
  const older = kept.filter((n) => !recent.includes(n));
  assert.ok(older.every((n) => n.includes("T0000Z")));
  assert.equal(older[0], "links-2026-11-28T0000Z.db.gz");
  assert.equal(older.length, 28);
});

test("the cron deletes the old ones once an hour, but never the newest", async () => {
  const old = ["links-2026-10-01T0000Z.db.gz", "links-2026-10-01T0100Z.db.gz"];
  const { files, r2 } = bucket(old);
  const bot = createBot(index);
  const env = {
    DISCORD_PUBLIC_KEY: publicKey,
    BACKUPS: r2,
    STATUS_MESSAGE: { idFromName: () => 0, get: () => ({}) } as unknown as StatusNamespace,
  };
  const at = (time: string) => bot.scheduled({ scheduledTime: Date.parse(time) }, env);
  // The status and roles aren't set up here.
  await at("2026-12-27T08:14:00Z").catch(() => {});
  assert.equal(files.size, 2);
  await at("2026-12-27T08:15:00Z").catch(() => {});
  assert.deepEqual([...files.keys()], [old[1]]);
});

test("the newest is told by its name; one from the future doesn't count", async () => {
  assert.equal(await newestBackup(bucket().r2, NOW), undefined);
  const { r2 } = bucket([NAME, "links-2026-12-26T0000Z.db.gz", "links-2027-01-01T0000Z.db.gz"]);
  assert.equal(await newestBackup(r2, NOW), Date.parse("2026-12-27T08:00Z"));
});

test("the Worker takes backups by PUT alone", async () => {
  const { files, r2 } = bucket();
  const bot = createBot(index);
  const env = { DISCORD_PUBLIC_KEY: publicKey, BACKUPS: r2, ADHOC_API_SECRET: "s" };
  const ask = async (request: Request) => (await bot.fetch(request, env, context())).status;
  assert.equal(await ask(put({ at: Date.now() })), 200);
  assert.equal(files.size, 1);
  const astray = new Request(`https://bot.example/${NAME}`, { method: "PUT", body: "copy" });
  assert.equal(await ask(astray), 405, "BACKUP_URL without /backup");
  const got = await bot.fetch(new Request(`https://bot.example/backup/${NAME}`), env, context());
  assert.doesNotMatch(await got.text(), /copy/);
});
