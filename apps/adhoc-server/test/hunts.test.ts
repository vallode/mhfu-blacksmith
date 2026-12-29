import assert from "node:assert/strict";
import { mock, test } from "node:test";
import {
  ABANDONED,
  COUNTERS,
  DUPLICATE,
  FAILED,
  HUNT,
  HUNT_ACK,
  HUNT_SIZE,
  HuntLog,
  MAX_AGE_S,
  MAX_BACK_S,
  MAX_PER_DAY,
  OVERLAP_S,
  REFUSED,
  STORED,
  type HuntRecord,
  huntPacket,
  implausible,
  parseHunt,
} from "../src/hunts.js";
import { HEADER, LINK_MAGIC } from "../src/link.js";
import { BY_HALL, BY_PARTY, DAY_MS, OVERLAPS, REPORTED, StatsStore } from "../src/stats.js";
import { GAME_NOW, counts, huntRecord as record } from "./hunt-record.js";

const A = "aa".repeat(16);
const B = "bb".repeat(16);
const C = "cc".repeat(16);
/** Server time: noon on day 20000. */
const NOW = 20000 * DAY_MS + DAY_MS / 2;
function setup(now = NOW) {
  const stats = new StatsStore(":memory:");
  const log = new HuntLog({ stats, now: () => now });
  /** From a connection that proved `hunter` (the record's own by default; null: none). */
  const send = (r: HuntRecord, hunter: string | null = r.hunter) =>
    log.packet({ mac: new Uint8Array(6), hunter: hunter ?? undefined }, huntPacket(r));
  return { stats, log, send };
}

/** The ACK's seq and status; undefined when nothing came back. */
function ack(answer: { replies: Uint8Array[] }) {
  if (!answer.replies.length) return undefined;
  assert.equal(answer.replies.length, 1);
  const out = answer.replies[0]!;
  const view = new DataView(out.buffer, out.byteOffset, out.length);
  assert.equal(view.getUint32(0, true), LINK_MAGIC);
  assert.equal(out[4], HUNT_ACK);
  return { seq: view.getUint32(HEADER, true), status: out[HEADER + 4] };
}

test("a HUNT packet reads back as it was written", () => {
  const r = record({
    hunters: 4,
    disc: "FUC",
    slain: 3,
    captured: 2,
    monsters: [
      { em: 7, slain: 3, captured: 0 },
      { em: 200, slain: 0, captured: 2 },
    ],
    counts: counts(Object.fromEntries(COUNTERS.map((name, k) => [name, 1000 + k]))),
  });
  const packet = huntPacket(r);
  assert.equal(packet.length, HUNT_SIZE);
  assert.equal(packet[4], HUNT);
  assert.deepEqual(parseHunt(packet), r);
});

test("the packet's bytes are where the game puts them (blob/hunt-share.c, blob/hunt-log.h)", () => {
  const p = Buffer.from(huntPacket(record({ seq: 9, disc: "US" })));
  assert.equal(p.length, 164);
  assert.equal(p.readUInt32LE(24), GAME_NOW);
  assert.equal(p.toString("latin1", 28, 32), "US\0\0");
  assert.equal(p.readUInt32LE(32), 0x1a2b3c4d);
  assert.equal(p.readUInt32LE(36), 9);
  assert.equal(p.readUInt16LE(36 + 0xc), 2014);
  assert.equal(p.readUInt16LE(36 + 0x44), 80, "hits");
  assert.equal(p.readUInt16LE(36 + 0x44 + 28 * 2), 900, "time");
});

test("parseHunt: a shorter packet, another type or magic isn't read; a longer record is", () => {
  const good = huntPacket(record());
  assert.equal(parseHunt(good.subarray(0, HUNT_SIZE - 1)), undefined);
  const long = new Uint8Array(HUNT_SIZE + 16);
  long.set(good);
  assert.deepEqual(parseHunt(long), record());
  const type = good.slice();
  type[4] = HUNT + 1;
  assert.equal(parseHunt(type), undefined);
  const magic = good.slice();
  magic[0]! ^= 1;
  assert.equal(parseHunt(magic), undefined);
});

test("implausible: each check refuses, and a good record passes", () => {
  assert.equal(implausible(record()), undefined);
  assert.equal(implausible(record({ result: FAILED, slain: 0, monsters: [] })), undefined);
  assert.equal(implausible(record({ result: ABANDONED, slain: 0, monsters: [] })), undefined);
  const cases: [string, Partial<HuntRecord>][] = [
    ["seq", { seq: 0 }],
    ["result", { result: 0 }],
    ["result", { result: 4 }],
    ["clock", { ended: 0 }],
    ["clock", { sent: 0 }],
    ["age", { sent: GAME_NOW, ended: GAME_NOW + MAX_BACK_S + 1 }],
    ["age", { ended: GAME_NOW - MAX_AGE_S - 1 }],
    ["weapon", { weaponClass: 11 }],
    ["hunters", { hunters: 0 }],
    ["hunters", { hunters: 7 }],
    ["disc", { disc: "e<" }],
    ["seq", { log: 0 }],
    ["time", { counts: counts({ time: 0 }) }],
    ["monster count", { slain: 0 }],
    ["monster count", { slain: 2 }],
    ["monster count", { captured: 1 }],
    ["monster count", { slain: 255, captured: 255, monsters: [] }],
    // Slain are at the list's limit, captured aren't.
    ["monster count", { slain: 40, captured: 1, monsters: [{ em: 7, slain: 15, captured: 0 }] }],
    ["monster count", { slain: 200, captured: 56, monsters: [{ em: 7, slain: 15, captured: 15 }] }],
    ["monster count", { monsters: [{ em: 7, slain: 0, captured: 1 }] }],
  ];
  for (const [why, overrides] of cases)
    assert.equal(implausible(record(overrides)), why, JSON.stringify(overrides));
  // At the edges.
  assert.equal(implausible(record({ ended: GAME_NOW - MAX_AGE_S })), undefined);
  assert.equal(implausible(record({ ended: GAME_NOW + MAX_BACK_S })), undefined);
  // More counted than listed: a species past 15, or more than 8 of them.
  const past = [{ em: 7, slain: 15, captured: 15 }];
  assert.equal(implausible(record({ slain: 200, captured: 55, monsters: past })), undefined);
  const full = Array.from({ length: 8 }, (_, k) => ({ em: k + 1, slain: 1, captured: 0 }));
  assert.equal(implausible(record({ slain: 10, captured: 1, monsters: full })), undefined);
  assert.equal(implausible(record({ counts: counts({ time: 1 }) })), undefined);
  assert.equal(implausible(record({ hunters: 6, weaponClass: 10, disc: "" })), undefined);
});

test("a record from a proven hunter is kept and acknowledged; sent again, it's a duplicate", () => {
  const { stats, send } = setup();
  assert.deepEqual(ack(send(record({ seq: 5 }))), { seq: 5, status: STORED });
  assert.deepEqual(ack(send(record({ seq: 5 }))), { seq: 5, status: DUPLICATE });
  assert.deepEqual(stats.hunts(A), [{ seq: 5, quest: 2014, corroborated: REPORTED }]);
});

test("the quest's end is placed by the server's clock, from how long ago the game says it was", () => {
  const { stats, send } = setup();
  send(record({ ended: GAME_NOW - DAY_MS / 1000, sent: GAME_NOW }));
  const row = stats.db.prepare("SELECT ended, day FROM hunts").get() as {
    ended: number;
    day: number;
  };
  assert.equal(row.ended, NOW - DAY_MS);
  assert.equal(row.day, 19999);
});

test("a console's clock set back since the hunt: it ended just now", () => {
  const { stats, send } = setup();
  assert.equal(ack(send(record({ ended: GAME_NOW + 3600 })))?.status, STORED);
  const row = stats.db.prepare("SELECT ended FROM hunts").get() as { ended: number };
  assert.equal(row.ended, NOW);
});

test("a clock set back while several hunts waited: they line up before it, and all may rank", () => {
  const { stats, send } = setup();
  stats.hallSeen(A, NOW - DAY_MS, NOW);
  for (const seq of [1, 2, 3])
    send(record({ seq, hunters: 2, ended: GAME_NOW + 600 + 1000 * seq }));
  const rows = stats.db.prepare("SELECT ended, corroborated FROM hunts ORDER BY seq").all();
  assert.deepEqual(
    rows.map((r) => [(NOW - Number(r.ended)) / 1000, r.corroborated]),
    [0, 900, 1800].map((ago) => [ago, BY_HALL]),
  );
});

test("a clock set back: past a day of such hunts there's no more room, and they never rank", () => {
  const { stats, send } = setup();
  const time = 40_000;
  for (const seq of [1, 2, 3, 4]) send(record({ seq, ended: GAME_NOW + seq, time }));
  assert.deepEqual(
    stats.db
      .prepare("SELECT corroborated AS c FROM hunts ORDER BY seq")
      .all()
      .map((r) => r.c),
    [REPORTED, REPORTED, REPORTED, OVERLAPS],
  );
});

test("two saves' hunts under one hunter: the same numbers are kept apart", () => {
  const { stats, send } = setup();
  send(record({ hunter: B, seq: 1, ended: GAME_NOW - 9000 }));
  stats.replace(B, A); // a new save of the same name, linked in the old one's place
  assert.equal(ack(send(record({ log: 2, seq: 1 })))?.status, STORED);
  assert.equal(ack(send(record({ log: 2, seq: 1 })))?.status, DUPLICATE);
  assert.equal(stats.hunts(A).length, 2);
  // The same time still overlaps, whichever save's it is.
  send(record({ log: 3, seq: 1 }));
  assert.equal(stats.hunts(A).filter((h) => h.corroborated === OVERLAPS).length, 1);
});

test("what's kept reads back with SQLite's JSON: every counter and monster", () => {
  const { stats, send } = setup();
  send(record({ counts: counts({ time: 900, crits: 12 }) }));
  const row = stats.db
    .prepare(
      `SELECT disc, damage, time_s, counts ->> 'crits' AS crits, m.value ->> 'em' AS em
         FROM hunts, json_each(monsters) AS m`,
    )
    .get();
  assert.deepEqual({ ...row }, { disc: "EU", damage: 3200, time_s: 900, crits: 12, em: 7 });
});

test("a save gone back on: its new hunt takes the place of the one with its number", () => {
  const { stats, send } = setup();
  send(record({ seq: 5, quest: 1, ended: GAME_NOW - 5000 }));
  // Another end by the clock, or another quest: another hunt.
  assert.equal(ack(send(record({ seq: 5, quest: 2, ended: GAME_NOW - 5000 })))?.status, STORED);
  assert.equal(ack(send(record({ seq: 5, quest: 2, ended: GAME_NOW - 600 })))?.status, STORED);
  assert.equal(ack(send(record({ seq: 5, quest: 2, ended: GAME_NOW - 600 })))?.status, DUPLICATE);
  assert.deepEqual(stats.hunts(A), [{ seq: 5, quest: 2, corroborated: REPORTED }]);
});

test("no answer for an unproven connection, another hunter's record, or a packet that can't be read", () => {
  const { stats, log, send } = setup();
  assert.equal(ack(send(record(), null)), undefined);
  assert.equal(ack(send(record(), B)), undefined);
  const from = { mac: new Uint8Array(6), hunter: A };
  const short = huntPacket(record()).subarray(0, HUNT_SIZE - 4);
  assert.equal(ack(log.packet(from, short)), undefined);
  const other = huntPacket(record());
  other[4] = HUNT + 5;
  assert.equal(ack(log.packet(from, other)), undefined);
  assert.deepEqual(stats.hunts(A), []);
});

test("an implausible record is acknowledged as refused, so the game drops it, and isn't kept", () => {
  const { stats, send } = setup();
  assert.deepEqual(ack(send(record({ seq: 3, weaponClass: 12 }))), { seq: 3, status: REFUSED });
  assert.deepEqual(stats.hunts(A), []);
});

test("past MAX_PER_DAY records a day, the rest of that day's are refused", () => {
  const { send } = setup();
  // Back to back, each a minute, all ending on the same server day.
  for (let k = 0; k < MAX_PER_DAY; k++) {
    const ended = GAME_NOW - 100 * (MAX_PER_DAY - k);
    const got = ack(send(record({ seq: k + 1, ended, time: 60 })));
    assert.equal(got?.status, STORED, `record ${k + 1}`);
  }
  assert.equal(ack(send(record({ seq: 999, ended: GAME_NOW - 10, time: 5 })))?.status, REFUSED);
  // Another day's still go in.
  assert.equal(
    ack(send(record({ seq: 1000, ended: GAME_NOW - DAY_MS / 1000, time: 5 })))?.status,
    STORED,
  );
});

/** How a hunt after `first` stands: kept either way, ranked only if they don't overlap. */
function standsAfter(first: Partial<HuntRecord> & { time: number }) {
  return (second: Partial<HuntRecord> & { time: number }) => {
    const { stats, send } = setup();
    // In a hall with others all along, so whatever may rank does.
    stats.hallSeen(A, NOW - DAY_MS, NOW);
    assert.equal(ack(send(record({ hunters: 2, seq: 1, ...first })))?.status, STORED);
    assert.equal(ack(send(record({ hunters: 2, seq: 2, ...second })))?.status, STORED);
    assert.equal(stats.hunts(A).find((h) => h.seq === 1)!.corroborated, BY_HALL);
    return stats.hunts(A).find((h) => h.seq === 2)!.corroborated;
  };
}

test("two of one hunter's quests at the same time: the second never ranks, a little overlap does", () => {
  const after = standsAfter({ ended: GAME_NOW - 600, time: 900 });
  // Within the first quest: forged, or a village quest played in fast forward.
  assert.equal(after({ ended: GAME_NOW - 900, time: 600 }), OVERLAPS);
  // Starts 60 s before the first ended: two clocks read apart.
  assert.equal(after({ ended: GAME_NOW, time: 660 }), BY_HALL);
});

test("a hunt that overlapped stays unranked when a party member's matches it", () => {
  const { stats, send } = setup();
  together(stats, A, B);
  send(record({ seq: 1, hunters: 2, quest: 1 }));
  send(record({ seq: 2, hunters: 2 }));
  send(record({ hunter: B, hunters: 2 }));
  assert.equal(stats.hunts(A).find((h) => h.seq === 2)!.corroborated, OVERLAPS);
  assert.equal(stats.hunts(B)[0]!.corroborated, REPORTED);
});

/** Two hunters in a hall together today, by the tracker's pair table. */
function together(stats: StatsStore, a: string, b: string, day = 20000) {
  stats.add(day, [], [{ a, b, hall: 60 }]);
}

test("party members' matching records corroborate each other", () => {
  const { stats, send } = setup();
  together(stats, A, B);
  send(record({ hunter: A, hunters: 2 }));
  assert.equal(stats.hunts(A)[0]!.corroborated, REPORTED); // alone, so far
  send(record({ hunter: B, hunters: 2, ended: GAME_NOW - 640 }));
  assert.equal(stats.hunts(A)[0]!.corroborated, BY_PARTY);
  assert.equal(stats.hunts(B)[0]!.corroborated, BY_PARTY);
});

test("no corroboration without hall time together, from another party, too far apart, or alone", () => {
  {
    const { stats, send } = setup();
    send(record({ hunter: A, hunters: 2 }));
    send(record({ hunter: C, hunters: 2 }));
    assert.equal(stats.hunts(C)[0]!.corroborated, REPORTED, "never in a hall together");
  }
  {
    const { stats, send } = setup();
    together(stats, A, C, 19990);
    send(record({ hunter: A, hunters: 2 }));
    send(record({ hunter: C, hunters: 2 }));
    assert.equal(stats.hunts(C)[0]!.corroborated, REPORTED, "together, but days before");
  }
  {
    const { stats, send } = setup();
    together(stats, A, C);
    send(record({ hunter: A, hunters: 2 }));
    send(record({ hunter: C, hunters: 3 }));
    assert.equal(stats.hunts(C)[0]!.corroborated, REPORTED, "another party");
  }
  {
    const { stats, send } = setup();
    together(stats, A, C);
    send(record({ hunter: A, hunters: 2 }));
    send(record({ hunter: C, hunters: 2, ended: GAME_NOW - 600 - 181 }));
    assert.equal(stats.hunts(C)[0]!.corroborated, REPORTED, "ended minutes apart");
  }
  {
    const { stats, send } = setup();
    together(stats, A, C);
    send(record({ hunter: A, hunters: 2 }));
    send(record({ hunter: C, hunters: 2, result: FAILED, slain: 0, monsters: [] }));
    assert.equal(stats.hunts(C)[0]!.corroborated, REPORTED, "another result");
  }
  {
    const { stats, send } = setup();
    together(stats, A, C);
    send(record({ hunter: A }));
    send(record({ hunter: C }));
    assert.equal(stats.hunts(A)[0]!.corroborated, REPORTED, "both alone");
    assert.equal(stats.hunts(C)[0]!.corroborated, REPORTED, "both alone");
  }
});

test("a pair counted the day before the quest ended still corroborates it (a hunt past midnight)", () => {
  const { stats, send } = setup();
  together(stats, A, B, 19999);
  send(record({ hunter: A, hunters: 2 }));
  send(record({ hunter: B, hunters: 2 }));
  assert.equal(stats.hunts(B)[0]!.corroborated, BY_PARTY);
});

/** The server saw `hunter` in a hall with someone else from `since` to `until` (server ms). */
const inHall = (stats: StatsStore, hunter: string, since: number, until: number) =>
  stats.hallSeen(hunter, since, until);

// record()'s quest, placed by the server: it ended 600 s before NOW and took 900 s.
const ENDED = NOW - 600_000;
const STARTED = ENDED - 900_000;

test("a party hunt with no linked party member ranks if the server saw the hunter in a hall with others", () => {
  const { stats, send } = setup();
  inHall(stats, A, STARTED + 60_000, ENDED - 60_000);
  send(record({ hunters: 3 }));
  assert.equal(stats.hunts(A)[0]!.corroborated, BY_HALL);
});

test("hall with others: the quest's window, give or take OVERLAP_S, and nothing past it", () => {
  const slack = OVERLAP_S * 1000;
  const cases: [string, number, number, number][] = [
    [
      "seen just before the quest, within slack",
      STARTED - slack - 60_000,
      STARTED - slack,
      BY_HALL,
    ],
    ["seen before the quest, past slack", STARTED - slack - 60_000, STARTED - slack - 1, REPORTED],
    ["seen just after the quest, within slack", ENDED + slack, ENDED + slack + 60_000, BY_HALL],
    ["seen after the quest, past slack", ENDED + slack + 1, ENDED + slack + 60_000, REPORTED],
  ];
  for (const [why, since, until, want] of cases) {
    const { stats, send } = setup();
    inHall(stats, A, since, until);
    send(record({ hunters: 2 }));
    assert.equal(stats.hunts(A)[0]!.corroborated, want, why);
  }
});

test("hall with others never ranks a solo hunt, nor another hunter's time in a hall", () => {
  {
    const { stats, send } = setup();
    inHall(stats, A, STARTED, ENDED);
    send(record({ hunters: 1 }));
    assert.equal(stats.hunts(A)[0]!.corroborated, REPORTED, "party of 1");
    assert.equal(
      stats.corroborateByHall(record({ seq: 1 }), OVERLAP_S * 1000),
      false,
      "party of 1, asked",
    );
  }
  {
    const { stats, send } = setup();
    inHall(stats, B, STARTED, ENDED);
    send(record({ hunters: 2 }));
    assert.equal(stats.hunts(A)[0]!.corroborated, REPORTED, "B was in a hall, not A");
  }
  {
    // Alone in a hall: the tracker keeps no span (stats.test.ts), so nothing to match.
    const { stats, send } = setup();
    send(record({ hunters: 2 }));
    assert.equal(stats.hunts(A)[0]!.corroborated, REPORTED, "no span");
  }
});

test("a linked party member's record still corroborates, over the hall's mark", () => {
  const { stats, send } = setup();
  inHall(stats, A, STARTED, ENDED);
  send(record({ hunter: A, hunters: 2 }));
  assert.equal(stats.hunts(A)[0]!.corroborated, BY_HALL);
  together(stats, A, B);
  send(record({ hunter: B, hunters: 2 }));
  assert.equal(stats.hunts(A)[0]!.corroborated, BY_PARTY);
  assert.equal(stats.hunts(B)[0]!.corroborated, BY_PARTY);
});

test("corroborateByHall: a record that's already corroborated, or not there, is left alone", () => {
  const { stats, send } = setup();
  together(stats, A, B);
  send(record({ hunter: A, hunters: 2 }));
  send(record({ hunter: B, hunters: 2 }));
  inHall(stats, A, STARTED, ENDED);
  assert.equal(stats.corroborateByHall(record({ seq: 1 }), OVERLAP_S * 1000), false);
  assert.equal(stats.hunts(A)[0]!.corroborated, BY_PARTY);
  assert.equal(stats.corroborateByHall(record({ seq: 99 }), OVERLAP_S * 1000), false);
});

test("short quests: the overlap allowed is at most half the shorter one, so the same quest twice doesn't rank", () => {
  const E = GAME_NOW - 2000;
  const after = standsAfter({ ended: E, time: 100 });
  // The same window under another number: what a forged client would send over and over.
  assert.equal(after({ ended: E, time: 100 }), OVERLAPS);
  // Ending at the same time, shorter: inside the first.
  assert.equal(after({ ended: E, time: 10 }), OVERLAPS);
  // The next quest, after it.
  assert.equal(after({ ended: E + 200, time: 100 }), BY_HALL);
  // The edge: 50 s (half of 100) is allowed, 51 s isn't.
  assert.equal(after({ ended: E - 50, time: 100 }), BY_HALL);
  assert.equal(after({ ended: E - 49, time: 100 }), OVERLAPS);
  // A long quest against the short one: half the short one's still the limit.
  assert.equal(after({ ended: E - 50 + 900, time: 900 }), BY_HALL);
  assert.equal(after({ ended: E - 51 + 900, time: 900 }), OVERLAPS);
});

test("long quests: the overlap allowed is OVERLAP_S, either side of it", () => {
  const E = GAME_NOW - 2000;
  const after = standsAfter({ ended: E, time: 900 });
  assert.equal(after({ ended: E - OVERLAP_S + 720, time: 720 }), BY_HALL);
  assert.equal(after({ ended: E - OVERLAP_S - 1 + 720, time: 720 }), OVERLAPS);
  // Before it, the same way round.
  assert.equal(after({ ended: E - 900 + OVERLAP_S, time: 720 }), BY_HALL);
  assert.equal(after({ ended: E - 900 + OVERLAP_S + 1, time: 720 }), OVERLAPS);
});

test("a hunter that's no longer linked gets no answer, and nothing's kept", () => {
  const stats = new StatsStore(":memory:");
  let linked = true;
  const log = new HuntLog({ stats, now: () => NOW, known: () => linked });
  const send = (seq: number) =>
    log.packet({ mac: new Uint8Array(6), hunter: A }, huntPacket(record({ seq })));
  assert.equal(ack(send(1))?.status, STORED);
  linked = false;
  assert.equal(ack(send(2)), undefined);
  assert.deepEqual(
    stats.hunts(A).map((h) => h.seq),
    [1],
  );
});

test("a record whose corroboration fails isn't kept, so sent again it's stored and ranks", () => {
  const { stats, send } = setup();
  together(stats, A, B);
  send(record({ hunter: B, hunters: 2 }));
  const failing = mock.method(stats, "corroborate", () => {
    throw new Error("database is locked");
  });
  assert.throws(() => send(record({ hunters: 2 })), /locked/);
  assert.deepEqual(stats.hunts(A), []);
  failing.mock.restore();
  assert.equal(ack(send(record({ hunters: 2 })))?.status, STORED);
  assert.equal(stats.hunts(A)[0]!.corroborated, BY_PARTY);
  assert.equal(stats.hunts(B)[0]!.corroborated, BY_PARTY);
});
