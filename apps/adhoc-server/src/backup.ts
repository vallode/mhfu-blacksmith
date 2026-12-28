/**
 * Hourly copies of links.db (store.ts, stats.ts): linked hunters and their
 * keys, marks and leaderboards, the only thing on the machine that can't be
 * made again. Each is a whole database, gzipped, named after when it was made
 * (links-2026-12-27T0800Z.db.gz). The newest KEEP_LOCAL stay in
 * $STATE_DIRECTORY/backups, for a mistake or a bad release; each is also sent
 * to Mossie's Worker (BACKUP_URL; apps/mossie/src/backups.ts), which keeps them in
 * Cloudflare R2, for a machine that's gone. docs/adhoc-recovery.md has how to
 * put one back.
 *
 *   PUT <BACKUP_URL>/<name>
 *   X-Content-Sha256: <hex>
 *   X-Link-Signature: api.ts's, over that hash in place of the body
 *
 * While Mossie can't be reached only the newest waits to be sent: the ones it
 * overtook stay here alone.
 *
 * A thread of its own makes and checks the copy, so players don't wait for it.
 */

import { createHash } from "node:crypto";
import { mkdirSync, readdirSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { Worker } from "node:worker_threads";
import { gzip } from "node:zlib";
import { sign, SIGNATURE_HEADER } from "./api.js";

export const BACKUP_EVERY_MS = 3_600_000;
/** How often it looks whether one is due: by the files, so deploys don't put it off. */
export const BACKUP_CHECK_MS = 60_000;
/** Copies kept on this machine: a day's. */
export const KEEP_LOCAL = 24;
/** Between tries, after a copy that failed or one that wasn't taken. */
export const RETRY_MS = 5 * 60_000;
const SEND_MS = 60_000;

const NAME = /^links-(\d{4}-\d{2}-\d{2})T(\d{2})(\d{2})Z\.db\.gz$/;

export const backupName = (at: number) =>
  `links-${new Date(at).toISOString().slice(0, 16).replace(/:/g, "")}Z.db.gz`;

/** When a copy was made (ms), from its name; undefined for any other file. */
export function backupTime(name: string): number | undefined {
  const m = NAME.exec(name);
  const at = m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}Z`) : NaN;
  return Number.isNaN(at) ? undefined : at;
}

export interface BackupOptions {
  /** The database to copy. */
  db: string;
  /** Where this machine's copies go. */
  dir: string;
  /** Where they're sent, and the secret it knows this server by; undefined: nowhere. */
  remote?: { url: string; secret: string };
  log: (line: string, level?: "warn") => void;
  now?: () => number;
  fetcher?: typeof fetch;
}

export class Backups {
  private readonly now: () => number;
  private busy = false;
  /** The copy being made, which writes files another process would too. */
  private copying: Promise<void> = Promise.resolve();
  private looked = false;
  /** When to try a copy again, after one that failed. */
  private copyAfter = 0;
  /** The copy still to be sent, and when to try. */
  private waiting?: { name: string; at: number };
  /** What has failed since it last worked: each is said once. */
  private readonly failing = new Set<string>();

  constructor(private readonly options: BackupOptions) {
    this.now = options.now ?? Date.now;
  }

  /** Makes a copy if one is due, and sends what's waiting. Never throws. */
  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await (this.copying = this.attempt("backup", () => this.copy()));
      await this.attempt("sending a backup", () => this.send());
    } finally {
      this.busy = false;
    }
  }

  /** Once no copy is being made. One being sent isn't waited for: the next process sends it again. */
  settled(): Promise<void> {
    return this.copying;
  }

  private async attempt(what: string, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      // Not an error, which is posted as one that dropped a player: Mossie says when backups stop.
      if (!this.failing.has(what)) this.options.log(`${what}: ${(error as Error).message}`, "warn");
      this.failing.add(what);
    }
  }

  private worked(what: string): void {
    if (this.failing.delete(what)) this.options.log(`${what}: works again`);
  }

  private async copy(): Promise<void> {
    const { db, dir } = this.options;
    const now = this.now();
    if (now < this.copyAfter) return;
    this.copyAfter = now + RETRY_MS;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // By name is by age. One from the future, from before a clock was put right, doesn't count,
    // but isn't deleted: it may be this clock that's wrong, and those the good ones.
    const names = readdirSync(dir)
      .filter((name) => (backupTime(name) ?? Infinity) <= now)
      .sort();
    const newest = names.at(-1);
    // The last process may have ended before it was taken; one that was is taken again, unchanged.
    if (!this.looked && newest && this.options.remote) this.waiting = { name: newest, at: now };
    this.looked = true;
    if (newest && now - backupTime(newest)! < BACKUP_EVERY_MS) {
      this.copyAfter = 0;
      return;
    }

    const name = backupName(now);
    const raw = join(dir, "copying.db");
    const packed = join(dir, "copying.db.gz");
    // What a killed process left goes, too: SQLite's journal beside a half-made copy among it.
    const clear = () =>
      Promise.all([raw, packed, `${raw}-journal`].map((f) => rm(f, { force: true })));
    await clear();
    try {
      await copyDatabase(db, raw);
      await writeFile(packed, await promisify(gzip)(await readFile(raw)), {
        mode: 0o600,
        // On the disk before it has its name, or a power cut could leave an empty one that counts.
        flush: true,
      });
      await rename(packed, join(dir, name));
    } finally {
      await clear();
    }
    this.copyAfter = 0;
    if (this.options.remote) this.waiting = { name, at: now };
    for (const old of [...names, name].slice(0, -KEEP_LOCAL))
      await rm(join(dir, old), { force: true });
    this.worked("backup");
  }

  private async send(): Promise<void> {
    const { remote, dir, fetcher = fetch } = this.options;
    const { waiting } = this;
    const now = this.now();
    if (!remote || !waiting || now < waiting.at) return;
    waiting.at = now + RETRY_MS;
    const body = await readFile(join(dir, waiting.name));
    const hash = createHash("sha256").update(body).digest("hex");
    const url = new URL(`${remote.url.replace(/\/$/, "")}/${waiting.name}`);
    const res = await fetcher(url, {
      method: "PUT",
      headers: {
        "Content-Type": "application/gzip",
        "X-Content-Sha256": hash,
        [SIGNATURE_HEADER]: sign(remote.secret, Math.floor(now / 1000), "PUT", url.pathname, hash),
      },
      body,
      signal: AbortSignal.timeout(SEND_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    // Any page answers 200; only Mossie's backups.ts says this.
    if ((await res.text()) !== "Kept")
      throw new Error("what answers at BACKUP_URL doesn't keep backups");
    this.waiting = undefined;
    this.worked("sending a backup");
  }
}

/**
 * What the thread runs. VACUUM INTO writes only what the tables hold: a plain
 * copy of the file has the bytes of deleted rows too, an unlinked hunter's key
 * and account among them. What it writes is a single file, with no -wal.
 */
const COPY = `
  const { DatabaseSync } = require("node:sqlite");
  const { from, to } = require("node:worker_threads").workerData;
  const db = new DatabaseSync(from, { readOnly: true });
  db.exec("PRAGMA busy_timeout = 5000");
  db.prepare("VACUUM INTO ?").run(to);
  db.close();
  const copy = new DatabaseSync(to, { readOnly: true });
  const said = copy.prepare("PRAGMA quick_check").get().quick_check;
  copy.close();
  if (said !== "ok") throw new Error("the copy is damaged: " + said);
`;

function copyDatabase(from: string, to: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const thread = new Worker(COPY, { eval: true, workerData: { from, to } });
    thread.once("error", reject);
    thread.once("exit", (code) => (code ? reject(new Error(`ended with ${code}`)) : resolve()));
  });
}
