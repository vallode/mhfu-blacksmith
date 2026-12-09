/**
 * Links kept in a SQLite file (Node's built-in node:sqlite), for link.ts. In
 * production the file is /var/lib/adhoc-server/links.db (the systemd unit's
 * StateDirectory), outside the release directories so deploys keep it.
 */

import { DatabaseSync } from "node:sqlite";
import type { HunterRow, LinkStore } from "./link.js";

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

export class SqliteStore implements LinkStore {
  private readonly db: DatabaseSync;

  /** `path` ":memory:" for a store that lasts as long as the process. */
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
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

  byDiscord(discordId: string): HunterRow[] {
    const rows = this.db
      .prepare("SELECT * FROM hunters WHERE discord_id = ? ORDER BY linked_at")
      .all(discordId) as unknown as Stored[];
    return rows.map(toRow);
  }

  seen(id: string, day: number): void {
    this.db.prepare("UPDATE hunters SET last_seen = ? WHERE id = ?").run(day, id);
  }

  close(): void {
    this.db.close();
  }
}
