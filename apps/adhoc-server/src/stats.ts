/**
 * Leaderboards for linked hunters (docs/leaderboards.md): what the server
 * sees for itself, and the hunts games report (hunts.ts).
 *
 * The server's own: once a minute `Tracker.sample` looks at which linked
 * hunters are logged in and in which group (hub.ts's linkedPresence), and adds
 * a minute to each one's day: online, in the village (POKKE) or in a
 * Gathering Hall (MHP2Q000 to MHP2Q023), a session if it wasn't there the
 * minute before, and a minute together to each pair of hunters in the same
 * hall. Only these per-day sums are kept, by hunter ID: no MACs, addresses,
 * groups or times of day. Besides them, when each hunter was in a hall with
 * anyone else (linked or not), as spans of time, so a hunt with unlinked
 * players can still rank (hunts.ts): no group, nor who the others were.
 *
 * Kept in the links' SQLite file (store.ts), in tables of their own that
 * are made if missing, so another table added beside them changes nothing.
 * Unlinking a hunter deletes its rows; relinking moves them to the new ID.
 */

import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { HuntRecord } from "./hunts.js";

export const DAY_MS = 24 * 60 * 60 * 1000;
/** How often the tracker samples, and what one sample counts for. */
export const SAMPLE_MS = 60 * 1000;

export const STATS = [
  "playtime",
  "hall",
  "village",
  "sessions",
  "days",
  "partners",
  "hunts",
  "monsters",
] as const;
export type Stat = (typeof STATS)[number];
export const PERIODS = ["week", "month", "all"] as const;
export type Period = (typeof PERIODS)[number];

/** The first day a period counts, from today (days since 1970). */
export function firstDay(period: Period, today: number): number {
  return period === "week" ? today - 6 : period === "month" ? today - 29 : 0;
}

/** Where a group puts a hunter, for the playtime split. */
export function whereOf(group: string | undefined): "village" | "hall" | undefined {
  if (group === "POKKE") return "village";
  const hall = /^MHP2Q0(\d\d)$/.exec(group ?? "");
  return hall && Number(hall[1]) < 24 ? "hall" : undefined;
}

export interface Summary {
  /** Seconds. */
  playtime: number;
  hall: number;
  village: number;
  sessions: number;
  days: number;
  partners: number;
  /** Hunts and monsters on the leaderboards: corroborated by a party member. */
  hunts: number;
  monsters: number;
  /** All the hunter reported, corroborated or not. */
  reportedHunts: number;
  reportedMonsters: number;
}

/** A linked hunter logged in (hub.ts's linkedPresence). */
export interface Presence {
  hunter: string;
  /** The group's name, e.g. POKKE or MHP2Q003. */
  group?: string;
  /**
   * The group's key, its game and name (hub/groups.ts's), which tells two games'
   * same-named groups apart; the name stands in for it when missing.
   */
  groupKey?: string;
  /** Other players in that group, linked or not, the hunter's own other logins aside. */
  others?: number;
}

/** Which record: a hunter's, by its number in the run of numbers (`log`) it's one of. */
export type HuntKey = Pick<HuntRecord, "hunter" | "log" | "seq">;

interface DayAdd {
  hunter: string;
  online: number;
  village: number;
  hall: number;
  sessions: number;
}

interface PairAdd {
  a: string;
  b: string;
  hall: number;
}

const CLEARED = 1;

/** What a board's SQL takes: the day, twice for partners. */
const boardArgs = (stat: Stat, from: number) => (stat === "partners" ? [from, from] : [from]);

/** How a kept hunt record stands (hunts.corroborated); only those above REPORTED rank. */
/** At the same time as another of the hunter's: it stays unranked whatever anyone reports. */
export const OVERLAPS = -1;
export const REPORTED = 0;
/** Another linked hunter in the party sent the same record. */
export const BY_PARTY = 1;
/** The server saw the hunter in a hall with someone else while the quest went on. */
export const BY_HALL = 2;

/** Each stat's per-hunter value from a first day on, as SQL with that day as `?` (once, or twice for partners). */
const BOARD_SQL: Record<Stat, string> = {
  playtime: "SELECT hunter, SUM(online) AS v FROM stat_days WHERE day >= ? GROUP BY hunter",
  hall: "SELECT hunter, SUM(hall) AS v FROM stat_days WHERE day >= ? GROUP BY hunter",
  village: "SELECT hunter, SUM(village) AS v FROM stat_days WHERE day >= ? GROUP BY hunter",
  sessions: "SELECT hunter, SUM(sessions) AS v FROM stat_days WHERE day >= ? GROUP BY hunter",
  days: "SELECT hunter, COUNT(*) AS v FROM stat_days WHERE day >= ? AND online > 0 GROUP BY hunter",
  partners: `SELECT hunter, COUNT(DISTINCT other) AS v FROM (
      SELECT a AS hunter, b AS other FROM stat_pairs WHERE day >= ? AND hall > 0
      UNION ALL SELECT b, a FROM stat_pairs WHERE day >= ? AND hall > 0
    ) GROUP BY hunter`,
  hunts: `SELECT hunter, COUNT(*) AS v FROM hunts
      WHERE day >= ? AND corroborated > 0 AND result = ${CLEARED} GROUP BY hunter`,
  monsters: `SELECT hunter, SUM(slain + captured) AS v FROM hunts
      WHERE day >= ? AND corroborated > 0 AND result = ${CLEARED} GROUP BY hunter`,
};

/** The longest a kept hunt can have taken: its record's time is a u16 of seconds (hunts.ts). */
export const MAX_HUNT_MS = 0xffff * 1000;
/**
 * How long hall_spans are kept: a record may be a year old when it's sent
 * (hunts.ts's MAX_AGE_S), and its quest's start and the slack go back under
 * a day more.
 */
export const HALL_SPANS_KEPT_MS = 367 * DAY_MS;

/** A board's value with its hunter's link: its account, and whether that shows its names. */
export interface OwnedValue {
  hunter: string;
  value: number;
  discordId: string;
  saveName: string;
  isPublic: boolean;
}

const HUNT_COLUMNS = [
  "hunter",
  "log",
  "seq",
  "received",
  "ended",
  "started",
  "day",
  "clock",
  "disc",
  "version",
  "quest",
  "flags",
  "result",
  "time_s",
  "hunters",
  "comrades",
  "weapon_class",
  "weapon",
  "zenny",
  "party_damage",
  "party_faints",
  "slain",
  "captured",
  "parts",
  "monsters",
  "damage",
  "element",
  "small_damage",
  "fixed",
  "counts",
  "corroborated",
  "extra",
] as const;

/** A statement for each stat's board, its SQL from `sql`. */
const perStat = (db: DatabaseSync, sql: (board: string) => string) =>
  Object.fromEntries(STATS.map((s) => [s, db.prepare(sql(BOARD_SQL[s]))])) as Record<
    Stat,
    StatementSync
  >;

/** Every statement the store runs, prepared once. */
const statements = (db: DatabaseSync) => ({
  addDay: db.prepare(`
    INSERT INTO stat_days (hunter, day, online, village, hall, sessions) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (hunter, day) DO UPDATE SET online = online + excluded.online,
      village = village + excluded.village, hall = hall + excluded.hall,
      sessions = sessions + excluded.sessions`),
  addPair: db.prepare(`
    INSERT INTO stat_pairs (day, a, b, hall) VALUES (?, ?, ?, ?)
    ON CONFLICT (day, a, b) DO UPDATE SET hall = hall + excluded.hall`),
  hallSeen: db.prepare(`
    INSERT INTO hall_spans (hunter, since, until) VALUES (?, ?, ?)
    ON CONFLICT (hunter, since) DO UPDATE SET until = MAX(until, excluded.until)`),
  pruneSpans: db.prepare("DELETE FROM hall_spans WHERE until < ?"),
  // +since: by hall_spans_hunter_until, where a recent quest has few spans after it, not by
  // the primary key, where it has all of them before it.
  inHall: db.prepare(
    "SELECT 1 FROM hall_spans WHERE hunter = ? AND +since <= ? AND until >= ? LIMIT 1",
  ),
  moveDays: db.prepare(`
    INSERT INTO stat_days (hunter, day, online, village, hall, sessions)
    SELECT ?, day, online, village, hall, sessions FROM stat_days WHERE hunter = ?
    ON CONFLICT (hunter, day) DO UPDATE SET online = online + excluded.online,
      village = village + excluded.village, hall = hall + excluded.hall,
      sessions = sessions + excluded.sessions`),
  pairsOf: db.prepare("SELECT * FROM stat_pairs WHERE a = ? OR b = ?"),
  moveSpans: db.prepare(`
    INSERT INTO hall_spans (hunter, since, until) SELECT ?, since, until FROM hall_spans
    WHERE hunter = ? ON CONFLICT (hunter, since) DO UPDATE SET until = MAX(until, excluded.until)`),
  moveHunts: db.prepare("UPDATE OR IGNORE hunts SET hunter = ? WHERE hunter = ?"),
  deleteDays: db.prepare("DELETE FROM stat_days WHERE hunter = ?"),
  deletePairs: db.prepare("DELETE FROM stat_pairs WHERE a = ? OR b = ?"),
  deleteHunts: db.prepare("DELETE FROM hunts WHERE hunter = ?"),
  deleteSpans: db.prepare("DELETE FROM hall_spans WHERE hunter = ?"),
  hasHunt: db.prepare(
    "SELECT 1 FROM hunts WHERE hunter = ? AND log = ? AND seq = ? AND clock = ? AND quest = ?",
  ),
  huntsOn: db.prepare(
    "SELECT COUNT(*) AS n FROM hunts WHERE hunter = ? AND day = ? AND NOT (log = ? AND seq = ?)",
  ),
  // The bounds on ended change no answer (to overlap at all, a quest ends after the other's
  // start, and starts before its end): they keep it to hunts_hunter_ended's few.
  overlapped: db.prepare(
    `SELECT MAX(started) AS at FROM hunts
       WHERE hunter = ? AND ended > ? AND ended < ? AND NOT (log = ? AND seq = ?)
         AND MIN(ended, ?) - MAX(started, ?) > MIN(?, MIN(ended - started, ?) / 2.0)`,
  ),
  // The same bounds, for placeBefore: every quest around, the last started first.
  around: db.prepare(
    `SELECT started, ended FROM hunts WHERE hunter = ? AND ended > ? AND ended < ?
       AND NOT (log = ? AND seq = ?) ORDER BY started DESC`,
  ),
  addHunt: db.prepare(
    `INSERT OR REPLACE INTO hunts (${HUNT_COLUMNS.join(", ")})
     VALUES (${HUNT_COLUMNS.map(() => "?").join(", ")})`,
  ),
  huntToMatch: db.prepare(
    "SELECT quest, hunters, result, ended, day FROM hunts WHERE hunter = ? AND log = ? AND seq = ?",
  ),
  matching: db.prepare(
    `SELECT hunter, log, seq FROM hunts WHERE quest = ? AND hunters = ? AND result = ?
       AND corroborated > ${OVERLAPS} AND ended BETWEEN ? AND ? AND hunter != ?`,
  ),
  together: db.prepare(
    "SELECT 1 FROM stat_pairs WHERE a = ? AND b = ? AND day BETWEEN ? AND ? AND hall > 0 LIMIT 1",
  ),
  corroborated: db.prepare(
    "UPDATE hunts SET corroborated = ? WHERE hunter = ? AND log = ? AND seq = ?",
  ),
  huntToPlace: db.prepare(
    `SELECT started, ended, hunters, corroborated FROM hunts
       WHERE hunter = ? AND log = ? AND seq = ?`,
  ),
  hunts: db.prepare(
    "SELECT seq, quest, corroborated FROM hunts WHERE hunter = ? ORDER BY ended DESC",
  ),
  board: perStat(db, (board) => board),
  hallSeconds: db.prepare("SELECT COALESCE(SUM(hall), 0) AS s FROM stat_days WHERE hunter = ?"),
  daysSummary: db.prepare(
    `SELECT COALESCE(SUM(online), 0) AS online, COALESCE(SUM(village), 0) AS village,
       COALESCE(SUM(hall), 0) AS hall, COALESCE(SUM(sessions), 0) AS sessions,
       COUNT(CASE WHEN online > 0 THEN 1 END) AS days
     FROM stat_days WHERE hunter = ? AND day >= ?`,
  ),
  partnersSummary: db.prepare(
    `SELECT COUNT(DISTINCT other) AS n FROM (
       SELECT b AS other FROM stat_pairs WHERE a = ? AND day >= ? AND hall > 0
       UNION ALL SELECT a FROM stat_pairs WHERE b = ? AND day >= ? AND hall > 0)`,
  ),
  huntsSummary: db.prepare(
    `SELECT COUNT(CASE WHEN corroborated > 0 THEN 1 END) AS hunts,
       COALESCE(SUM(CASE WHEN corroborated > 0 THEN slain + captured END), 0) AS monsters,
       COUNT(*) AS reportedHunts, COALESCE(SUM(slain + captured), 0) AS reportedMonsters
     FROM hunts WHERE hunter = ? AND day >= ? AND result = ${CLEARED}`,
  ),
  isHidden: db.prepare("SELECT 1 FROM board_hidden WHERE discord_id = ?"),
  show: db.prepare("DELETE FROM board_hidden WHERE discord_id = ?"),
  hide: db.prepare("INSERT OR REPLACE INTO board_hidden (discord_id, at) VALUES (?, ?)"),
});

/** The boards joined with store.ts's hunters; undefined in a file without them. */
const ownedBoards = (db: DatabaseSync) =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'hunters'").get()
    ? perStat(
        db,
        (board) =>
          `SELECT b.hunter, b.v, h.discord_id, h.save_name, x.discord_id IS NULL AS public
             FROM (${board}) AS b JOIN hunters AS h ON h.id = b.hunter
             LEFT JOIN board_hidden AS x ON x.discord_id = h.discord_id
             WHERE b.v > 0 ORDER BY b.v DESC, b.hunter`,
      )
    : undefined;

export class StatsStore {
  readonly db: DatabaseSync;
  /** Whether `close` closes the file: not one it was given open. */
  private readonly ownsDb: boolean;
  private readonly sql: ReturnType<typeof statements>;
  private readonly owned: Record<Stat, StatementSync> | undefined;
  /** Transactions open, one in another. */
  private depth = 0;
  /** Hunters whose hall time changed in the open transaction. */
  private hallChanged = new Set<string>();

  /**
   * Told which hunters' `hallSeconds` changed, once it's saved: a sample's
   * (`add`), or a replaced hunter's, both IDs. Marks.invalidateHunter's.
   */
  onHallSecondsChanged?: (hunters: Iterable<string>) => void;

  /** `from`: the links' file, ":memory:", or store.ts's open one to share (SqliteStore.db). */
  constructor(from: string | DatabaseSync) {
    this.ownsDb = typeof from === "string";
    this.db = typeof from === "string" ? new DatabaseSync(from) : from;
    if (this.ownsDb)
      this.db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA busy_timeout = 1000;
      `);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS stat_days (
        hunter TEXT NOT NULL,
        day INTEGER NOT NULL,
        online INTEGER NOT NULL DEFAULT 0,
        village INTEGER NOT NULL DEFAULT 0,
        hall INTEGER NOT NULL DEFAULT 0,
        sessions INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (hunter, day)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS stat_days_day ON stat_days (day);
      CREATE TABLE IF NOT EXISTS stat_pairs (
        day INTEGER NOT NULL,
        a TEXT NOT NULL,
        b TEXT NOT NULL,
        hall INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, a, b)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS stat_pairs_a ON stat_pairs (a);
      CREATE INDEX IF NOT EXISTS stat_pairs_b ON stat_pairs (b);
      -- hunts.ts's records. ended and started are ms by the server's clock, clock is the
      -- console's own. monsters is JSON, [{em, slain, captured}], and counts too, by
      -- COUNTERS' names, and extra (hunts.ts's HuntExtra, NULL for none). log is the save's own file ID, so two saves' numbers, moved to one
      -- hunter by a relink, stay apart. (hunt_reports, from before any game sent one, was never filled.)
      CREATE TABLE IF NOT EXISTS hunts (
        hunter TEXT NOT NULL,
        log INTEGER NOT NULL,
        seq INTEGER NOT NULL,
        received INTEGER NOT NULL,
        ended INTEGER NOT NULL,
        started INTEGER NOT NULL,
        day INTEGER NOT NULL,
        clock INTEGER NOT NULL,
        disc TEXT NOT NULL,
        version INTEGER NOT NULL,
        quest INTEGER NOT NULL,
        flags INTEGER NOT NULL,
        result INTEGER NOT NULL,
        time_s INTEGER NOT NULL,
        hunters INTEGER NOT NULL,
        comrades INTEGER NOT NULL,
        weapon_class INTEGER NOT NULL,
        weapon INTEGER NOT NULL,
        zenny INTEGER NOT NULL,
        party_damage INTEGER NOT NULL,
        party_faints INTEGER NOT NULL,
        slain INTEGER NOT NULL,
        captured INTEGER NOT NULL,
        parts INTEGER NOT NULL,
        monsters TEXT NOT NULL,
        damage INTEGER NOT NULL,
        element INTEGER NOT NULL,
        small_damage INTEGER NOT NULL,
        fixed INTEGER NOT NULL,
        counts TEXT NOT NULL,
        corroborated INTEGER NOT NULL DEFAULT 0,
        extra TEXT,
        PRIMARY KEY (hunter, log, seq)
      );
      CREATE INDEX IF NOT EXISTS hunts_match ON hunts (quest, ended);
      CREATE INDEX IF NOT EXISTS hunts_day ON hunts (hunter, day);
      CREATE INDEX IF NOT EXISTS hunts_result_corr_day ON hunts (result, corroborated, day);
      CREATE INDEX IF NOT EXISTS hunts_hunter_ended ON hunts (hunter, ended);
      CREATE TABLE IF NOT EXISTS hall_spans (
        hunter TEXT NOT NULL,
        since INTEGER NOT NULL,
        until INTEGER NOT NULL,
        PRIMARY KEY (hunter, since)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS hall_spans_hunter_until ON hall_spans (hunter, until);
      CREATE TABLE IF NOT EXISTS board_hidden (
        discord_id TEXT PRIMARY KEY,
        at INTEGER NOT NULL
      );
    `);
    this.upgrade();
    this.sql = statements(this.db);
    this.owned = ownedBoards(this.db);
  }

  /**
   * Adds the columns a file from an earlier release lacks. A restart has two processes at
   * once, so it looks again once no other can write. Columns added here must be nullable or
   * have a default: the release before goes on inserting without them.
   */
  private upgrade(): void {
    const columns = this.db.prepare("PRAGMA table_info(hunts)");
    const lacks = () => !columns.all().some((c) => c.name === "extra");
    if (!lacks()) return;
    this.transaction(() => {
      if (lacks()) this.db.exec("ALTER TABLE hunts ADD COLUMN extra TEXT");
    });
  }

  /**
   * Runs `work` (nothing async) as one transaction: all its writes, or none if it
   * throws. One within another is a savepoint, undone alone if its error is
   * caught.
   */
  transaction<T>(work: () => T): T {
    const inner = this.depth > 0;
    const name = `t${this.depth}`;
    // Immediate: a read before the first write would fail at once if another connection wrote between.
    this.db.exec(inner ? `SAVEPOINT ${name}` : "BEGIN IMMEDIATE");
    this.depth++;
    let result: T;
    try {
      result = work();
      this.db.exec(inner ? `RELEASE ${name}` : "COMMIT");
    } catch (error) {
      try {
        this.db.exec(inner ? `ROLLBACK TO ${name}; RELEASE ${name}` : "ROLLBACK");
      } catch {
        // SQLite undid the whole transaction itself (a full disk): `error` says why.
      }
      if (!inner) this.hallChanged.clear();
      throw error;
    } finally {
      this.depth--;
    }
    if (!inner && this.hallChanged.size) {
      const hunters = this.hallChanged;
      this.hallChanged = new Set();
      this.onHallSecondsChanged?.(hunters);
    }
    return result;
  }

  /** One sample's additions to a day. */
  add(day: number, hunters: DayAdd[], pairs: PairAdd[]): void {
    if (!hunters.length && !pairs.length) return;
    this.transaction(() => {
      for (const h of hunters) {
        this.sql.addDay.run(h.hunter, day, h.online, h.village, h.hall, h.sessions);
        if (h.hall) this.hallChanged.add(h.hunter);
      }
      for (const p of pairs) {
        const [a, b] = p.a < p.b ? [p.a, p.b] : [p.b, p.a];
        this.sql.addPair.run(day, a, b, p.hall);
      }
    });
  }

  /**
   * The hunter was seen in a hall with someone else at `at` (ms): a span
   * from `since` (the first sample of a run of them) is made or stretched.
   */
  hallSeen(hunter: string, since: number, at: number): void {
    this.sql.hallSeen.run(hunter, since, at);
  }

  /** Deletes the spans too old for any hunt still to come (HALL_SPANS_KEPT_MS). */
  pruneHallSpans(now: number): void {
    this.sql.pruneSpans.run(now - HALL_SPANS_KEPT_MS);
  }

  /** Whether the hunter was seen in a hall with someone else between start and end, give or take `slack` ms. */
  inHallWithOthers(hunter: string, start: number, end: number, slack: number): boolean {
    return !!this.sql.inHall.get(hunter, end + slack, start - slack);
  }

  /**
   * A hunter's link was replaced (`to`) or removed (undefined): its rows
   * move to the new ID, adding to any it has, or are deleted.
   */
  replace(from: string, to: string | undefined): void {
    if (from === to) return;
    this.transaction(() => {
      this.hallChanged.add(from);
      if (to !== undefined) {
        this.hallChanged.add(to);
        this.sql.moveDays.run(to, from);
        const pairs = this.sql.pairsOf.all(from, from) as unknown as {
          day: number;
          a: string;
          b: string;
          hall: number;
        }[];
        for (const p of pairs) {
          const other = p.a === from ? p.b : p.a;
          if (other === to) continue;
          const [a, b] = to < other ? [to, other] : [other, to];
          this.sql.addPair.run(p.day, a, b, p.hall);
        }
        this.sql.moveSpans.run(to, from);
        // The same save goes on counting its records from where it was; a new one of the same name
        // counts its own (`log`), so it takes none of these's places.
        this.sql.moveHunts.run(to, from);
      }
      this.sql.deleteDays.run(from);
      this.sql.deletePairs.run(from, from);
      this.sql.deleteHunts.run(from);
      this.sql.deleteSpans.run(from);
    });
  }

  // Hunt records (hunts.ts).

  /**
   * Whether this very record is kept. One with its number but another end isn't
   * it: a save was gone back on and played on from, and addHunt puts the new
   * one in the old one's place, as the game's own file does.
   */
  hasHunt(r: HuntRecord): boolean {
    return !!this.sql.hasHunt.get(r.hunter, r.log, r.seq, r.ended, r.quest);
  }

  /** The hunter's records of quests that ended on this day, this one aside. */
  huntsOn({ hunter, log, seq }: HuntKey, day: number): number {
    return Number((this.sql.huntsOn.get(hunter, day, log, seq) as { n: number }).n);
  }

  /**
   * When the last of the hunter's kept quests (this one aside) that overlap start..end
   * started; undefined if none does. To overlap is by more than
   * `slack` ms, or by more than half of the shorter of the two, whichever is
   * less: a slack meant for two clocks read apart mustn't let two short
   * quests at the same time (or one sent twice under two numbers) through.
   *
   * The bounds on `ended` say nothing the overlap doesn't, but have SQLite read only the
   * hunts around start..end (hunts_hunter_ended), not all the hunter's: one that overlaps
   * ended after `start`, and started before `end`, so ended within MAX_HUNT_MS of it.
   */
  overlapped(
    { hunter, log, seq }: HuntKey,
    start: number,
    end: number,
    slack: number,
  ): number | undefined {
    const r = this.sql.overlapped.get(
      hunter,
      start,
      end + MAX_HUNT_MS,
      log,
      seq,
      end,
      start,
      slack,
      end - start,
    ) as { at: number | null };
    return r.at === null ? undefined : Number(r.at);
  }

  /**
   * Finds a quest of `time` ms its place: at `end`, or if that overlaps another of the hunter's
   * kept quests, before it, and so on, as long as the one it goes before started at `earliest`
   * or later, and `steps` times at most. `overlaps` when it still does where it was left.
   *
   * The same as asking `overlapped` again at each place, with its very rule, but in one query
   * of the hunts around them all. Those come the last started first, and one passed over
   * needn't be looked at again: a quest goes only before one that started earlier still, and
   * what starts after its end doesn't overlap it.
   */
  placeBefore(
    { hunter, log, seq }: HuntKey,
    end: number,
    time: number,
    slack: number,
    earliest: number,
    steps: number,
  ): { ended: number; overlaps: boolean } {
    const near = this.sql.around.iterate(
      hunter,
      Math.min(end, earliest) - time,
      end + MAX_HUNT_MS,
      log,
      seq,
    ) as unknown as Iterable<{ started: number; ended: number }>;
    let ended = end;
    let left = steps;
    for (const other of near) {
      const shared = Math.min(other.ended, ended) - Math.max(other.started, ended - time);
      if (shared <= Math.min(slack, Math.min(other.ended - other.started, time) / 2)) continue;
      if (left-- <= 0 || other.started < earliest) return { ended, overlaps: true };
      ended = other.started;
    }
    return { ended, overlaps: false };
  }

  /** Keeps a record, in place of any with its number. */
  addHunt(r: HuntRecord, ended: number, received: number, corroborated = REPORTED): void {
    const row: Record<(typeof HUNT_COLUMNS)[number], string | number | null> = {
      hunter: r.hunter,
      log: r.log,
      seq: r.seq,
      received,
      ended,
      started: ended - r.counts.time * 1000,
      day: Math.floor(ended / DAY_MS),
      clock: r.ended,
      disc: r.disc,
      version: r.version,
      quest: r.quest,
      flags: r.flags,
      result: r.result,
      time_s: r.counts.time,
      hunters: r.hunters,
      comrades: r.comrades,
      weapon_class: r.weaponClass,
      weapon: r.weapon,
      zenny: r.zenny,
      party_damage: r.partyDamage,
      party_faints: r.partyFaints,
      slain: r.slain,
      captured: r.captured,
      parts: r.parts,
      monsters: JSON.stringify(r.monsters),
      damage: r.damage,
      element: r.element,
      small_damage: r.smallDamage,
      fixed: r.fixed,
      counts: JSON.stringify(r.counts),
      corroborated,
      extra: r.extra ? JSON.stringify(r.extra) : null,
    };
    this.sql.addHunt.run(...HUNT_COLUMNS.map((name) => row[name]));
  }

  /**
   * Marks a record and its party members' as corroborated by the party
   * (BY_PARTY, over BY_HALL): another linked hunter sent the same quest,
   * with as many hunters and the same result, within `within` ms of it, and the
   * two were in a Gathering Hall together that day or the one before.
   */
  corroborate({ hunter, log, seq }: HuntKey, within: number): boolean {
    const mine = this.sql.huntToMatch.get(hunter, log, seq) as
      { quest: number; hunters: number; result: number; ended: number; day: number } | undefined;
    if (!mine || mine.hunters < 2) return false;
    const others = this.sql.matching.all(
      mine.quest,
      mine.hunters,
      mine.result,
      mine.ended - within,
      mine.ended + within,
      hunter,
    ) as unknown as HuntKey[];
    let found = false;
    for (const o of others) {
      const [a, b] = hunter < o.hunter ? [hunter, o.hunter] : [o.hunter, hunter];
      if (!this.sql.together.get(a, b, mine.day - 1, mine.day)) continue;
      this.sql.corroborated.run(BY_PARTY, o.hunter, o.log, o.seq);
      found = true;
    }
    if (found) this.sql.corroborated.run(BY_PARTY, hunter, log, seq);
    return found;
  }

  /**
   * Marks a party's record BY_HALL if it's still only reported and the
   * server saw its hunter in a hall with someone else while the quest went
   * on, give or take `slack` ms.
   */
  corroborateByHall({ hunter, log, seq }: HuntKey, slack: number): boolean {
    const mine = this.sql.huntToPlace.get(hunter, log, seq) as
      { started: number; ended: number; hunters: number; corroborated: number } | undefined;
    if (!mine || mine.hunters < 2 || mine.corroborated !== REPORTED) return false;
    if (!this.inHallWithOthers(hunter, mine.started, mine.ended, slack)) return false;
    this.sql.corroborated.run(BY_HALL, hunter, log, seq);
    return true;
  }

  /** A hunter's records, newest first (for tests and the hunt feed to come). */
  hunts(hunter: string): { seq: number; quest: number; corroborated: number }[] {
    return this.sql.hunts.all(hunter).map((r) => ({
      seq: Number(r.seq),
      quest: Number(r.quest),
      corroborated: Number(r.corroborated),
    }));
  }

  // Reading.

  /** Every hunter's value of a stat from a day on, highest first; hunters at 0 left out. */
  board(stat: Stat, from: number): { hunter: string; value: number }[] {
    const rows = this.sql.board[stat].all(...boardArgs(stat, from)) as unknown as {
      hunter: string;
      v: number;
    }[];
    return rows
      .map((r) => ({ hunter: r.hunter, value: Number(r.v) }))
      .filter((r) => r.value > 0)
      .sort((a, b) => b.value - a.value || (a.hunter < b.hunter ? -1 : 1));
  }

  /**
   * `board` with each hunter's link and whether its account shows, in one
   * query, hunters no longer linked left out; undefined when the links aren't
   * in this file, or weren't when it was opened.
   */
  ownedBoard(stat: Stat, from: number): OwnedValue[] | undefined {
    const rows = this.owned?.[stat].all(...boardArgs(stat, from)) as unknown as
      | { hunter: string; v: number; discord_id: string; save_name: string; public: number }[]
      | undefined;
    return rows?.map((r) => ({
      hunter: r.hunter,
      value: Number(r.v),
      discordId: r.discord_id,
      saveName: r.save_name,
      isPublic: !!r.public,
    }));
  }

  /** The hunter's time in the halls, all days, in seconds: Hall Regular's (marks.ts). */
  hallSeconds(hunter: string): number {
    return Number((this.sql.hallSeconds.get(hunter) as { s: number }).s);
  }

  /** One hunter's numbers from a day on. */
  summary(hunter: string, from: number): Summary {
    const d = this.sql.daysSummary.get(hunter, from) as Record<string, number>;
    const p = this.sql.partnersSummary.get(hunter, from, hunter, from) as { n: number };
    const h = this.sql.huntsSummary.get(hunter, from) as Record<string, number>;
    return {
      playtime: Number(d.online),
      hall: Number(d.hall),
      village: Number(d.village),
      sessions: Number(d.sessions),
      days: Number(d.days),
      partners: Number(p.n),
      hunts: Number(h.hunts),
      monsters: Number(h.monsters),
      reportedHunts: Number(h.reportedHunts),
      reportedMonsters: Number(h.reportedMonsters),
    };
  }

  // Whether an account's names show (the bot's /stats button): shown unless it hid them.

  isPublic(discordId: string): boolean {
    return !this.sql.isHidden.get(discordId);
  }

  setPublic(discordId: string, shown: boolean, now: number): void {
    // Shown is the default: no row to keep.
    if (shown) this.sql.show.run(discordId);
    else this.sql.hide.run(discordId, now);
  }

  /** Closes the file, unless it's store.ts's, which closes it itself. */
  close(): void {
    if (this.ownsDb) this.db.close();
  }
}

/** What Tracker.handOver gives. */
export interface TrackerState {
  last: Set<string>;
  withOthers: Map<string, number>;
}

/** Samples who's online, once every SAMPLE_MS (server.ts runs it), into the store. */
export class Tracker {
  /** Who was there at the last sample: a hunter not in it starts a session. */
  private last = new Set<string>();
  /** Hunters in a hall with others at the last sample, and when that run of samples began. */
  private withOthers = new Map<string, number>();
  /** The day the old hall spans were last deleted. */
  private prunedOn: number | undefined;

  /**
   * `everyS`: what one sample counts for, in seconds (how often it's run).
   * `known`: whether a hunter is still linked; one that isn't (unlinked
   * between hub.ts's forgetting it and this sample) isn't counted.
   */
  constructor(
    private readonly store: StatsStore,
    private readonly now: () => number = Date.now,
    readonly everyS = SAMPLE_MS / 1000,
    private readonly known: (hunter: string) => boolean = () => true,
  ) {}

  /**
   * Who was there at the last sample, for the process that takes over (handover.ts), so
   * their sessions go on; `takeOver` goes on from it.
   */
  handOver(): TrackerState {
    return { last: this.last, withOthers: this.withOthers };
  }

  takeOver(state: TrackerState): void {
    this.last = state.last;
    this.withOthers = state.withOthers;
  }

  /**
   * Who's logged in (hub.ts's linkedPresence). Hunters are together when
   * their group's key is the same, not only its name: two games' MHP2Q003
   * are two halls.
   */
  sample(all: Presence[]): void {
    const presence = all.filter((p) => this.known(p.hunter));
    // One place a hunter: a hall over the village over neither, if it's on two logins.
    const rank = { hall: 2, village: 1, none: 0 } as const;
    const where = new Map<string, { at: "hall" | "village" | "none"; group?: string }>();
    for (const p of presence) {
      const at = whereOf(p.group) ?? "none";
      const had = where.get(p.hunter);
      if (!had || rank[at] > rank[had.at])
        where.set(p.hunter, { at, group: p.groupKey ?? p.group });
    }
    const s = this.everyS;
    const hunters = [...where].map(([hunter, { at }]) => ({
      hunter,
      online: s,
      village: at === "village" ? s : 0,
      hall: at === "hall" ? s : 0,
      sessions: this.last.has(hunter) ? 0 : 1,
    }));
    const groups = new Map<string, string[]>();
    for (const [hunter, { at, group }] of where) {
      if (at === "none") continue;
      const members = groups.get(group!) ?? [];
      members.push(hunter);
      groups.set(group!, members);
    }
    // Pairs in halls only: the village is where everyone waits, not who you play with.
    const pairs: PairAdd[] = [];
    for (const members of groups.values()) {
      if (where.get(members[0]!)!.at !== "hall") continue;
      for (let i = 0; i < members.length; i++)
        for (let j = i + 1; j < members.length; j++)
          pairs.push({ a: members[i]!, b: members[j]!, hall: s });
    }
    const now = this.now();
    const day = Math.floor(now / DAY_MS);
    // In a hall with anyone else, on any of the hunter's logins.
    const withOthers = new Map<string, number>();
    for (const p of presence) {
      if (whereOf(p.group) !== "hall" || !(p.others ?? 0) || withOthers.has(p.hunter)) continue;
      withOthers.set(p.hunter, this.withOthers.get(p.hunter) ?? now);
    }
    // Nobody there is nothing to write, not even an empty transaction.
    if (hunters.length) {
      this.store.transaction(() => {
        this.store.add(day, hunters, pairs);
        for (const [hunter, since] of withOthers) this.store.hallSeen(hunter, since, now);
        if (day !== this.prunedOn) this.store.pruneHallSpans(now);
      });
      this.prunedOn = day;
    }
    this.last = new Set(where.keys());
    this.withOthers = withOthers;
  }
}
