/** The extra 32 bytes of a hunt (hunts.ts), and the column that keeps them (stats.ts). */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import {
  ABANDONED,
  CLEARED,
  DUPLICATE,
  EXTRA_SIZE,
  FAILED,
  HUNT_SIZE,
  HuntLog,
  STORED,
  type HuntExtra,
  type HuntRecord,
  huntPacket,
  implausible,
  parseHunt,
} from "../src/hunts.js";
import { HEADER } from "../src/link.js";
import { BY_HALL, DAY_MS, StatsStore } from "../src/stats.js";
import { huntRecord as record } from "./hunt-record.js";

const A = "aa".repeat(16);
const B = "bb".repeat(16);
const NOW = 20000 * DAY_MS + DAY_MS / 2;

const root = mkdtempSync(join(tmpdir(), "adhoc-extra-"));
after(() => rmSync(root, { recursive: true, force: true }));
let made = 0;

const extra = (some: Partial<HuntExtra> = {}): HuntExtra => ({
  rank: 9,
  stars: 6,
  skills: [1, 40, 255],
  armor: { legs: 511, head: 1, chest: 256, arms: 0, waist: 300 },
  perks: 511,
  defense: 612,
  foes: [{ left: 1, eliteBeaten: true, eliteUnbeaten: false }],
  faints: [
    { cause: 7, row: 12 },
    { cause: 0, row: 0 },
    { cause: 206, row: 0 },
  ],
  ...some,
});

function setup(stats = new StatsStore(":memory:")) {
  const lines: string[] = [];
  const log = new HuntLog({ stats, now: () => NOW, log: (line) => lines.push(line) });
  const sendPacket = (r: HuntRecord, packet: Uint8Array) =>
    log.packet({ mac: new Uint8Array(6), hunter: r.hunter }, packet).replies[0]![HEADER + 4];
  const send = (r: HuntRecord) => sendPacket(r, huntPacket(r));
  return { stats, lines, send, sendPacket };
}

const kept = (stats: StatsStore) =>
  stats.db
    .prepare("SELECT hunter, seq, extra FROM hunts ORDER BY hunter, seq")
    .all()
    .map((r) => ({
      hunter: r.hunter as string,
      seq: r.seq as number,
      extra: r.extra === null ? null : (JSON.parse(r.extra as string) as HuntExtra),
    }));

/** A HUNT with these bytes of the extra set, the rest 0. */
function withBytes(bytes: Record<number, number>): Uint8Array {
  const out = new Uint8Array(HUNT_SIZE + EXTRA_SIZE);
  out.set(huntPacket(record()));
  for (const [at, v] of Object.entries(bytes)) out[HUNT_SIZE + Number(at)] = v;
  return out;
}

test("an extra reads back as written, and its bytes are where hunt-log.h's struct puts them", () => {
  const r = record({ extra: extra() });
  const packet = Buffer.from(huntPacket(r));
  assert.equal(packet.length, 196);
  assert.deepEqual(parseHunt(packet), r);
  const at = 164;
  assert.notEqual(packet.readUInt16LE(at), 0, "tag");
  assert.equal(packet[at + 2], 9 | (6 << 4));
  assert.deepEqual([...packet.subarray(at + 3, at + 9)], [1, 40, 255, 0, 0, 0]);
  const gear = packet.readBigUInt64LE(at + 9) & ((1n << 56n) - 1n);
  assert.equal(gear, 511n | (1n << 9n) | (256n << 18n) | (300n << 36n) | (511n << 45n));
  assert.equal(packet.readUInt16LE(at + 16), 612);
  assert.deepEqual([...packet.subarray(at + 18, at + 26)], [0x21, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual([...packet.subarray(at + 26, at + 32)], [7, 0, 206, 12, 0, 0]);
});

test("a shorter packet or 32 zero bytes has no extra; a tag alone is one all unknown", () => {
  const short = huntPacket(record());
  assert.equal(short.length, 164);
  assert.ok(!("extra" in parseHunt(short)!));
  assert.ok(!("extra" in parseHunt(withBytes({}))!));
  assert.ok(!("extra" in parseHunt(withBytes({ 2: 3 }).subarray(0, 195))!));
  const unknown = parseHunt(withBytes({ 0: 5 }))!.extra!;
  assert.deepEqual([unknown.rank, unknown.skills, unknown.faints], [0, [], []]);
});

test("foes stay beside their own monster, those not beaten among them", () => {
  const monsters = [
    { em: 7, slain: 1, captured: 0 },
    { em: 11, slain: 0, captured: 0 },
  ];
  const foes = [
    { left: 1, eliteBeaten: false, eliteUnbeaten: false },
    { left: 17, eliteBeaten: false, eliteUnbeaten: true },
  ];
  const r = record({ monsters, extra: extra({ foes }) });
  assert.deepEqual(parseHunt(huntPacket(r)), r);
  // An empty place in the middle of the list takes its foe with it.
  const packet = huntPacket(r);
  const list = HUNT_SIZE - 128 + 0x24;
  packet.copyWithin(list + 4, list + 2, list + 4);
  packet.fill(0, list + 2, list + 4);
  packet[HUNT_SIZE + 18 + 2] = packet[HUNT_SIZE + 18 + 1]!;
  packet[HUNT_SIZE + 18 + 1] = 31;
  assert.deepEqual(parseHunt(packet), r);
});

test("monsters not beaten count for nothing: any result, any place, a full list", () => {
  const up = { em: 11, slain: 0, captured: 0 };
  for (const result of [CLEARED, FAILED, ABANDONED]) {
    assert.equal(implausible(record({ result, slain: 0, monsters: [up] })), undefined);
    assert.equal(implausible(record({ result, monsters: [...record().monsters, up] })), undefined);
  }
  const full = [
    ...record().monsters,
    ...Array.from({ length: 7 }, (_, k) => ({ ...up, em: 20 + k })),
  ];
  assert.equal(implausible(record({ monsters: full })), undefined);
  assert.equal(implausible(record({ slain: 0, monsters: full })), "monster count");
  assert.equal(
    implausible(record({ slain: 2, monsters: [...record().monsters, up] })),
    "monster count",
  );
});

test("a full list hides beaten monsters only if none on it is unbeaten", () => {
  const em = (k: number, slain: number) => ({ em: 20 + k, slain, captured: 0 });
  const foes = (last: number) =>
    Array.from({ length: 8 }, (_, k) => ({
      left: k < 7 ? 1 : last,
      eliteBeaten: false,
      eliteUnbeaten: false,
    }));
  const monsters = Array.from({ length: 8 }, (_, k) => em(k, k < 7 ? 1 : 0));
  const kept = (last: number, slain: number) =>
    implausible(record({ slain, monsters, extra: extra({ foes: foes(last) }) }));
  assert.equal(kept(1, 9), undefined, "driven off: more may have been cut");
  assert.equal(kept(16, 7), undefined);
  assert.equal(kept(16, 200), "monster count");
  assert.equal(kept(0, 200), "monster count", "its health unknown");
  assert.equal(implausible(record({ slain: 200, monsters })), undefined, "no extra to tell by");
  assert.equal(implausible(record({ result: FAILED, slain: 200, monsters })), "monster count");
});

test("boards, summaries and corroboration count only the beaten", () => {
  const { stats, send } = setup();
  const monsters = [...record().monsters, { em: 11, slain: 0, captured: 0 }];
  stats.add((NOW / DAY_MS) | 0, [], [{ a: A, b: B, hall: 60 }]);
  for (const hunter of [A, B]) assert.equal(send(record({ hunter, hunters: 2, monsters })), STORED);
  send(
    record({
      seq: 2,
      ended: record().ended - 2000,
      result: FAILED,
      slain: 0,
      monsters: [monsters[1]!],
    }),
  );
  assert.deepEqual(stats.board("monsters", 0), [
    { hunter: A, value: 1 },
    { hunter: B, value: 1 },
  ]);
  const s = stats.summary(A, 0);
  assert.deepEqual([s.hunts, s.monsters, s.reportedHunts, s.reportedMonsters], [1, 1, 1, 1]);
});

test("an extra is kept as JSON, none as NULL, and a duplicate changes neither", () => {
  const { stats, send } = setup();
  assert.equal(send(record({ extra: extra() })), STORED);
  assert.equal(send(record({ seq: 2, ended: record().ended - 2000 })), STORED);
  const zero = record({ seq: 3, ended: record().ended - 4000 });
  const packet = new Uint8Array(HUNT_SIZE + EXTRA_SIZE);
  packet.set(huntPacket(zero));
  setup(stats).sendPacket(zero, packet);
  assert.equal(send(record()), DUPLICATE);
  assert.deepEqual(
    kept(stats).map((r) => r.extra),
    [extra(), null, null],
  );
  assert.equal(
    stats.db.prepare("SELECT extra ->> 'defense' AS d FROM hunts WHERE seq = 1").get()!.d,
    612,
  );
});

test("a value out of range drops the extra alone, and is logged", () => {
  const bad: [string, Record<number, number>][] = [
    ["rank", { 2: 10 }],
    ["stars", { 2: 0xa1 }],
    // Perks' nine bits start at bit 45 of the gear.
    ["faint cause", { 26: 90 }],
    ["faint cause", { 27: 199 }],
    ["faint cause", { 28: 207 }],
  ];
  for (const [why, bytes] of bad) {
    const { stats, lines, sendPacket } = setup();
    assert.equal(sendPacket(record(), withBytes(bytes)), STORED, why);
    assert.equal(kept(stats)[0]!.extra, null, why);
    assert.deepEqual(lines, [`hunt 1 of aaaaaaaa: extra dropped: ${why}`]);
  }
  for (const cause of [89, 200, 206])
    assert.ok(parseHunt(withBytes({ 26: cause }))!.extra, `${cause}`);
});

test("a save gone back on replaces the extra, with none too; a relink moves it, /unlink deletes it", () => {
  const { stats, send } = setup();
  send(record({ extra: extra() }));
  const earlier = record().ended - 5000;
  send(record({ ended: earlier, extra: extra({ defense: 1 }) }));
  assert.deepEqual(
    kept(stats).map((r) => r.extra?.defense),
    [1],
  );
  send(record({ ended: earlier - 5000 }));
  assert.deepEqual(
    kept(stats).map((r) => r.extra),
    [null],
  );
  send(record({ seq: 2, extra: extra() }));
  stats.replace(A, B);
  assert.deepEqual(kept(stats), [
    { hunter: B, seq: 1, extra: null },
    { hunter: B, seq: 2, extra: extra() },
  ]);
  stats.replace(B, undefined);
  assert.deepEqual(kept(stats), []);
});

/** The hunts table as releases before the extra made it, and as they insert into it. */
const OLD_TABLE = `CREATE TABLE IF NOT EXISTS hunts (
  hunter TEXT NOT NULL, log INTEGER NOT NULL, seq INTEGER NOT NULL, received INTEGER NOT NULL,
  ended INTEGER NOT NULL, started INTEGER NOT NULL, day INTEGER NOT NULL, clock INTEGER NOT NULL,
  disc TEXT NOT NULL, version INTEGER NOT NULL, quest INTEGER NOT NULL, flags INTEGER NOT NULL,
  result INTEGER NOT NULL, time_s INTEGER NOT NULL, hunters INTEGER NOT NULL,
  comrades INTEGER NOT NULL, weapon_class INTEGER NOT NULL, weapon INTEGER NOT NULL,
  zenny INTEGER NOT NULL, party_damage INTEGER NOT NULL, party_faints INTEGER NOT NULL,
  slain INTEGER NOT NULL, captured INTEGER NOT NULL, parts INTEGER NOT NULL,
  monsters TEXT NOT NULL, damage INTEGER NOT NULL, element INTEGER NOT NULL,
  small_damage INTEGER NOT NULL, fixed INTEGER NOT NULL, counts TEXT NOT NULL,
  corroborated INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (hunter, log, seq))`;
const OLD_INSERT = `INSERT OR REPLACE INTO hunts (hunter, log, seq, received, ended, started, day,
  clock, disc, version, quest, flags, result, time_s, hunters, comrades, weapon_class, weapon,
  zenny, party_damage, party_faints, slain, captured, parts, monsters, damage, element,
  small_damage, fixed, counts, corroborated)
  VALUES (?, 1, ?, 0, 0, 0, 0, 0, 'EU', 1, 1, 0, 1, 1, 2, 0, 0, 0, 0, 0, 0, 1, 0, 0, '[]', 0, 0, 0,
  0, '{}', ${BY_HALL})`;

/** A links file from before the extra, with one hunt in it. */
function oldFile(): string {
  const path = join(root, `${made++}.db`);
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode = WAL; ${OLD_TABLE}`);
  db.prepare(OLD_INSERT).run(B, 7);
  db.close();
  return path;
}

const columns = (stats: StatsStore) =>
  stats.db
    .prepare("PRAGMA table_info(hunts)")
    .all()
    .filter((c) => c.name === "extra").length;

test("an older file gets the column as it opens, keeps its hunts, and opens again", () => {
  const path = oldFile();
  const first = new StatsStore(path);
  assert.equal(setup(first).send(record({ extra: extra() })), STORED);
  first.close();
  const again = new StatsStore(path);
  assert.equal(columns(again), 1);
  assert.deepEqual(kept(again), [
    { hunter: A, seq: 1, extra: extra() },
    { hunter: B, seq: 7, extra: null },
  ]);
  again.close();
});

test("an older release still inserts into the upgraded table, its statement prepared before or after", () => {
  const path = oldFile();
  const old = new DatabaseSync(path);
  const before = old.prepare(OLD_INSERT);
  const stats = new StatsStore(path);
  before.run(A, 1);
  old.prepare(OLD_INSERT).run(A, 2);
  assert.deepEqual(
    kept(stats).map((r) => [r.seq, r.extra]),
    [
      [1, null],
      [2, null],
      [7, null],
    ],
  );
  old.close();
  stats.close();
});

test("two processes opening an older file at once: the second finds the column made", () => {
  const path = oldFile();
  const db = new DatabaseSync(path);
  const exec = db.exec.bind(db);
  let other: StatsStore | undefined;
  // The other one upgrades after this one has seen the column missing, before it has the lock.
  db.exec = (sql: string) => {
    if (sql === "BEGIN IMMEDIATE" && !other) other = new StatsStore(path);
    exec(sql);
  };
  const stats = new StatsStore(db);
  assert.ok(other, "the race happened");
  assert.equal(columns(stats), 1);
  other.close();
  db.close();
});
