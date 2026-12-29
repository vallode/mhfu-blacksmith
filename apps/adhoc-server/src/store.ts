/**
 * Links kept in a SQLite file (Node's built-in node:sqlite), for link.ts. In
 * production the file is /var/lib/adhoc-server/links.db (the systemd unit's
 * StateDirectory), outside the release directories so deploys keep it.
 */

import { DatabaseSync } from "node:sqlite";
import type { HunterRow, LinkStore } from "./link.js";
import type { Account, PresenceStore } from "./live.js";
import type { MarkStore } from "./marks.js";

interface Stored {
  id: string;
  key: Uint8Array;
  discord_id: string;
  save_name: string;
  discord_name: string;
  linked_at: number;
  last_seen: number;
}

const toRow = (r: Stored): HunterRow => ({
  id: r.id,
  key: new Uint8Array(r.key),
  discordId: r.discord_id,
  saveName: r.save_name,
  discordName: r.discord_name,
  linkedAt: r.linked_at,
  lastSeen: r.last_seen,
});

export class SqliteStore implements LinkStore, PresenceStore, MarkStore {
  private readonly db: DatabaseSync;

  /** `path` ":memory:" for a store that lasts as long as the process. */
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 1000;
      CREATE TABLE IF NOT EXISTS hunters (
        id TEXT PRIMARY KEY,
        key BLOB NOT NULL,
        discord_id TEXT NOT NULL,
        save_name TEXT NOT NULL,
        discord_name TEXT NOT NULL,
        linked_at INTEGER NOT NULL,
        last_seen INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS hunters_discord ON hunters (discord_id);
      -- Accounts that turned their live roles off (live.ts); on is the
      -- default. A table of its own, so it needs no change to hunters and
      -- adds to any other.
      CREATE TABLE IF NOT EXISTS presence_off (
        discord_id TEXT PRIMARY KEY,
        off_at INTEGER NOT NULL
      );
      -- Marks an account has (marks.ts), kept when it unlinks its last
      -- hunter: they are its for good.
      CREATE TABLE IF NOT EXISTS marks (
        discord_id TEXT NOT NULL,
        mark INTEGER NOT NULL,
        given_at INTEGER NOT NULL,
        PRIMARY KEY (discord_id, mark)
      );
      -- The mark each account chose to show, 0 for none (marks.ts).
      CREATE TABLE IF NOT EXISTS mark_choice (
        discord_id TEXT PRIMARY KEY,
        mark INTEGER NOT NULL,
        chosen_at INTEGER NOT NULL
      );
    `);
  }

  get(id: string): HunterRow | undefined {
    const r = this.db.prepare("SELECT * FROM hunters WHERE id = ?").get(id) as Stored | undefined;
    return r && toRow(r);
  }

  put(row: HunterRow): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO hunters (id, key, discord_id, save_name, discord_name, linked_at, last_seen)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.key,
        row.discordId,
        row.saveName,
        row.discordName,
        row.linkedAt,
        row.lastSeen,
      );
  }

  delete(id: string): boolean {
    return Number(this.db.prepare("DELETE FROM hunters WHERE id = ?").run(id).changes) > 0;
  }

  /**
   * IMMEDIATE takes the write lock at the start, so it waits its turn (busy_timeout) rather
   * than fail halfway: stats.ts, and the other process in a handover, write to this file too.
   */
  transaction<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // SQLite had rolled back by itself (a full disk): `error` says why.
      }
      throw error;
    }
  }

  forgetAccount(discordId: string): void {
    this.db.prepare("DELETE FROM presence_off WHERE discord_id = ?").run(discordId);
  }

  byDiscord(discordId: string): HunterRow[] {
    const rows = this.db
      .prepare("SELECT * FROM hunters WHERE discord_id = ? ORDER BY linked_at")
      .all(discordId) as unknown as Stored[];
    return rows.map(toRow);
  }

  seen(id: string, day: number): void {
    this.db.prepare("UPDATE hunters SET last_seen = ? WHERE id = ?").run(day, id);
  }

  accounts(): Account[] {
    const rows = this.db
      .prepare(
        "SELECT discord_id, MIN(linked_at) AS since FROM hunters GROUP BY discord_id ORDER BY since",
      )
      .all() as unknown as { discord_id: string; since: number }[];
    return rows.map((r) => ({ discordId: r.discord_id, since: r.since }));
  }

  presence(discordId: string): boolean {
    return !this.db.prepare("SELECT 1 FROM presence_off WHERE discord_id = ?").get(discordId);
  }

  setPresence(discordId: string, on: boolean): void {
    if (on) this.db.prepare("DELETE FROM presence_off WHERE discord_id = ?").run(discordId);
    else
      this.db
        .prepare("INSERT OR IGNORE INTO presence_off (discord_id, off_at) VALUES (?, ?)")
        .run(discordId, Date.now());
  }

  marks(discordId: string): number[] {
    const rows = this.db
      .prepare("SELECT mark FROM marks WHERE discord_id = ? ORDER BY mark")
      .all(discordId) as unknown as { mark: number }[];
    return rows.map((r) => r.mark);
  }

  give(discordId: string, mark: number, at: number): void {
    this.db
      .prepare("INSERT OR IGNORE INTO marks (discord_id, mark, given_at) VALUES (?, ?, ?)")
      .run(discordId, mark, at);
  }

  chosen(discordId: string): number | undefined {
    const r = this.db
      .prepare("SELECT mark FROM mark_choice WHERE discord_id = ?")
      .get(discordId) as { mark: number } | undefined;
    return r?.mark;
  }

  choose(discordId: string, mark: number, at: number): void {
    this.db
      .prepare("INSERT OR REPLACE INTO mark_choice (discord_id, mark, chosen_at) VALUES (?, ?, ?)")
      .run(discordId, mark, at);
  }

  close(): void {
    this.db.close();
  }
}
