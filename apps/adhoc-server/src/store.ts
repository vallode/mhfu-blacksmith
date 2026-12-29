/**
 * Links kept in a SQLite file (Node's built-in node:sqlite), for link.ts. In
 * production the file is /var/lib/adhoc-server/links.db (the systemd unit's
 * StateDirectory), outside the release directories so deploys keep it.
 */

import { DatabaseSync } from "node:sqlite";
import { type HunterRow, type LinkStore, remember } from "./link.js";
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

/** Every statement the store runs, prepared once. */
const statements = (db: DatabaseSync) => ({
  get: db.prepare("SELECT * FROM hunters WHERE id = ?"),
  put: db.prepare(
    `INSERT OR REPLACE INTO hunters (id, key, discord_id, save_name, discord_name, linked_at, last_seen)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ),
  delete: db.prepare("DELETE FROM hunters WHERE id = ?"),
  byDiscord: db.prepare("SELECT * FROM hunters WHERE discord_id = ? ORDER BY linked_at"),
  seen: db.prepare("UPDATE hunters SET last_seen = ? WHERE id = ?"),
  accounts: db.prepare(
    "SELECT discord_id, MIN(linked_at) AS since FROM hunters GROUP BY discord_id ORDER BY since",
  ),
  presence: db.prepare("SELECT 1 FROM presence_off WHERE discord_id = ?"),
  presenceOn: db.prepare("DELETE FROM presence_off WHERE discord_id = ?"),
  presenceOff: db.prepare("INSERT OR IGNORE INTO presence_off (discord_id, off_at) VALUES (?, ?)"),
  marks: db.prepare("SELECT mark FROM marks WHERE discord_id = ? ORDER BY mark"),
  give: db.prepare("INSERT OR IGNORE INTO marks (discord_id, mark, given_at) VALUES (?, ?, ?)"),
  chosen: db.prepare("SELECT mark FROM mark_choice WHERE discord_id = ?"),
  choose: db.prepare(
    "INSERT OR REPLACE INTO mark_choice (discord_id, mark, chosen_at) VALUES (?, ?, ?)",
  ),
});

export class SqliteStore implements LinkStore, PresenceStore, MarkStore {
  /** The open file, which stats.ts's StatsStore can share. */
  readonly db: DatabaseSync;
  private readonly sql: ReturnType<typeof statements>;
  /**
   * Hunters looked up, by ID: every packet of a linked hunter asks for its
   * row. Kept here, not in the linker, so no write can go around it. An ID
   * with no row isn't kept: a game can send any.
   */
  private readonly rows = new Map<string, HunterRow>();
  private readonly watchers = new Set<(discordId: string) => void>();
  /** Accounts changed in the open transaction, to say so again if it's undone. */
  private touched: Set<string> | undefined;

  /** `path` ":memory:" for a store that lasts as long as the process. */
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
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
    this.sql = statements(this.db);
  }

  watch(changed: (discordId: string) => void): void {
    this.watchers.add(changed);
  }

  private changed(discordId: string): void {
    this.touched?.add(discordId);
    for (const watcher of this.watchers) watcher(discordId);
  }

  get(id: string): HunterRow | undefined {
    const kept = this.rows.get(id);
    if (kept) return kept;
    const r = this.sql.get.get(id) as Stored | undefined;
    if (!r) return undefined;
    const row = toRow(r);
    remember(this.rows, id, row);
    return row;
  }

  put(row: HunterRow): void {
    const was = this.get(row.id)?.discordId;
    this.sql.put.run(
      row.id,
      row.key,
      row.discordId,
      row.saveName,
      row.discordName,
      row.linkedAt,
      row.lastSeen,
    );
    this.rows.delete(row.id);
    if (was !== undefined && was !== row.discordId) this.changed(was);
    this.changed(row.discordId);
  }

  delete(id: string): boolean {
    const was = this.get(id);
    if (!was) return false;
    this.sql.delete.run(id);
    this.rows.delete(id);
    this.changed(was.discordId);
    return true;
  }

  /**
   * IMMEDIATE takes the write lock at the start, so it waits its turn (busy_timeout) rather
   * than fail halfway: the other process in a handover writes to this file too. Undone, what
   * `work` had read or changed is forgotten here and by the watchers: it may never have been.
   */
  transaction<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    const touched = (this.touched = new Set<string>());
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
      this.rows.clear();
      this.touched = undefined;
      for (const discordId of touched) this.changed(discordId);
      throw error;
    } finally {
      this.touched = undefined;
    }
  }

  forgetAccount(discordId: string): void {
    this.sql.presenceOn.run(discordId);
  }

  byDiscord(discordId: string): HunterRow[] {
    return (this.sql.byDiscord.all(discordId) as unknown as Stored[]).map(toRow);
  }

  seen(id: string, day: number): void {
    this.sql.seen.run(day, id);
    const kept = this.rows.get(id);
    if (kept) kept.lastSeen = day;
  }

  accounts(): Account[] {
    const rows = this.sql.accounts.all() as unknown as { discord_id: string; since: number }[];
    return rows.map((r) => ({ discordId: r.discord_id, since: r.since }));
  }

  presence(discordId: string): boolean {
    return !this.sql.presence.get(discordId);
  }

  setPresence(discordId: string, on: boolean): void {
    if (on) this.sql.presenceOn.run(discordId);
    else this.sql.presenceOff.run(discordId, Date.now());
  }

  marks(discordId: string): number[] {
    return (this.sql.marks.all(discordId) as unknown as { mark: number }[]).map((r) => r.mark);
  }

  give(discordId: string, mark: number, at: number): void {
    this.sql.give.run(discordId, mark, at);
    this.changed(discordId);
  }

  chosen(discordId: string): number | undefined {
    return (this.sql.chosen.get(discordId) as { mark: number } | undefined)?.mark;
  }

  choose(discordId: string, mark: number, at: number): void {
    this.sql.choose.run(discordId, mark, at);
    this.changed(discordId);
  }

  /** Closes the file, for a StatsStore sharing it too. */
  close(): void {
    this.db.close();
  }
}
