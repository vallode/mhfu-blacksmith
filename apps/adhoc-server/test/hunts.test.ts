import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ABANDONED,
  CAPTURED,
  CLEARED,
  DUPLICATE,
  FAILED,
  HUNT,
  HUNT_ACK,
  HUNT_SIZE,
  HuntLog,
  MAX_AGE_S,
  MAX_CLEAR_S,
  MAX_MONSTERS,
  MAX_PER_DAY,
  OVERLAP_S,
  REFUSED,
  SLAIN,
  STORED,
  type HuntRecord,
  huntPacket,
  implausible,
  parseHunt,
  partyHash,
} from "../src/hunts.js";
import { HEADER, LINK_MAGIC } from "../src/link.js";
import { BY_HALL, BY_PARTY, DAY_MS, REPORTED, StatsStore } from "../src/stats.js";

const A = "aa".repeat(16);
const B = "bb".repeat(16);
const C = "cc".repeat(16);
/** Server time: noon on day 20000. */
const NOW = 20000 * DAY_MS + DAY_MS / 2;
/** The game's clock, wrong by a few hours, as a PSP's may be. */
const GAME_NOW = 1_700_000_000;

function record(overrides: Partial<HuntRecord> = {}): HuntRecord {
  return {
    hunter: A,
    seq: 1,
    ended: GAME_NOW - 600,
    sent: GAME_NOW,
    clear: 900,
    party: 0,
    pact: 0,
    version: 20261209,
    quest: 2014,
    weapon: 12,
    result: CLEARED,
    carts: 0,
    weaponClass: 3,
    hunters: 1,
    region: 0,
    pactFlags: 0,
    slain: 1,
    captured: 0,
    monsters: [{ em: 7, how: SLAIN, crown: 3, size: 1230 }],
    ...overrides,
  };
}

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
    party: 0xdeadbeef,
    hunters: 4,
    pact: 0x81,
    pactFlags: 1,
    captured: 2,
    monsters: [
      { em: 7, how: SLAIN, crown: 0, size: 1000 },
      { em: 300, how: CAPTURED, crown: 1, size: 870 },
    ],
  });
  const packet = huntPacket(r);
  assert.equal(packet.length, HUNT_SIZE);
  assert.equal(packet[4], HUNT);
  assert.deepEqual(parseHunt(packet), r);
});

test("parseHunt: a packet of another size, type or magic, or too many monsters, isn't read", () => {
  const good = huntPacket(record());
  assert.equal(parseHunt(good.subarray(0, HUNT_SIZE - 1)), undefined);
  const long = new Uint8Array(HUNT_SIZE + 1);
  long.set(good);
  assert.equal(parseHunt(long), undefined);
  const type = good.slice();
  type[4] = HUNT + 1;
  assert.equal(parseHunt(type), undefined);
  const magic = good.slice();
  magic[0] ^= 1;
  assert.equal(parseHunt(magic), undefined);
  const many = good.slice();
  many[HEADER + 58] = MAX_MONSTERS + 1;
  assert.equal(parseHunt(many), undefined);
  many[HEADER + 58] = MAX_MONSTERS;
  assert.equal(parseHunt(many)?.monsters.length, MAX_MONSTERS);
});

test("partyHash: the same for every member, whatever order they're in, and differs by quest", () => {
  const one = partyHash(2014, ["Alpha", "Bravo", "Charlie"]);
  assert.equal(partyHash(2014, ["Charlie", "Alpha", "Bravo"]), one);
  assert.notEqual(partyHash(2015, ["Alpha", "Bravo", "Charlie"]), one);
  assert.notEqual(partyHash(2014, ["Alpha", "Bravo"]), one);
  assert.ok(one > 0 && one <= 0xffffffff);
});

test("implausible: each check refuses, and a good record passes", () => {
  assert.equal(implausible(record()), undefined);
  assert.equal(implausible(record({ result: FAILED, slain: 0, monsters: [] })), undefined);
  assert.equal(implausible(record({ result: ABANDONED, slain: 0, monsters: [] })), undefined);
  const cases: [string, Partial<HuntRecord>][] = [
    ["seq", { seq: 0 }],
    ["result", { result: 0 }],
    ["result", { result: 4 }],
    ["age", { sent: GAME_NOW - 601 }],
    ["age", { ended: GAME_NOW - MAX_AGE_S - 1 }],
    ["clear time", { clear: 0 }],
    ["clear time", { clear: MAX_CLEAR_S + 1 }],
    ["hunters", { hunters: 0 }],
    ["hunters", { hunters: 7, party: 1 }],
    ["party", { hunters: 2, party: 0 }],
    ["party", { hunters: 1, party: 5 }],
    ["carts", { carts: 10 }],
    ["monsters", { slain: 200, captured: 56 }],
    ["monster", { monsters: [{ em: 7, how: 3, crown: 0, size: 1000 }] }],
    ["crown", { monsters: [{ em: 7, how: SLAIN, crown: 4, size: 1000 }] }],
    ["monster count", { slain: 0 }],
    ["monster count", { captured: 0, monsters: [{ em: 7, how: CAPTURED, crown: 0, size: 1 }] }],
  ];
  for (const [why, overrides] of cases)
    assert.equal(implausible(record(overrides)), why, JSON.stringify(overrides));
  // At the edges: as old and as long as allowed, six hunters.
  assert.equal(implausible(record({ ended: GAME_NOW - MAX_AGE_S })), undefined);
  assert.equal(implausible(record({ clear: MAX_CLEAR_S })), undefined);
  assert.equal(implausible(record({ hunters: 6, party: 9 })), undefined);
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
  const row = stats.db.prepare("SELECT ended, day FROM hunt_reports").get() as {
    ended: number;
    day: number;
  };
  assert.equal(row.ended, NOW - DAY_MS);
  assert.equal(row.day, 19999);
});

test("no answer for an unproven connection, another hunter's record, or a packet that can't be read", () => {
  const { stats, log, send } = setup();
  assert.equal(ack(send(record(), null)), undefined);
  assert.equal(ack(send(record(), B)), undefined);
  const from = { mac: new Uint8Array(6), hunter: A };
  const short = huntPacket(record()).subarray(0, HUNT_SIZE - 4);
  assert.equal(ack(log.packet(from, short)), undefined);
  const long = new Uint8Array(HUNT_SIZE + 64);
  long.set(huntPacket(record()));
  assert.equal(ack(log.packet(from, long)), undefined);
  const other = huntPacket(record());
  other[4] = HUNT + 5;
  assert.equal(ack(log.packet(from, other)), undefined);
  assert.deepEqual(stats.hunts(A), []);
});

test("an implausible record is acknowledged as refused, so the game drops it, and isn't kept", () => {
  const { stats, send } = setup();
  assert.deepEqual(ack(send(record({ seq: 3, carts: 12 }))), { seq: 3, status: REFUSED });
  assert.deepEqual(stats.hunts(A), []);
});

test("past MAX_PER_DAY records a day, the rest of that day's are refused", () => {
  const { send } = setup();
  // Back to back, each 5 minutes, all ending on the same server day.
  for (let k = 0; k < MAX_PER_DAY; k++) {
    const ended = GAME_NOW - 600 * (MAX_PER_DAY - k);
    const got = ack(send(record({ seq: k + 1, ended, clear: 300 })));
    assert.equal(got?.status, STORED, `record ${k + 1}`);
  }
  assert.equal(ack(send(record({ seq: 999, ended: GAME_NOW - 10, clear: 5 })))?.status, REFUSED);
  // Another day's still go in.
  assert.equal(
    ack(send(record({ seq: 1000, ended: GAME_NOW - DAY_MS / 1000, clear: 5 })))?.status,
    STORED,
  );
});

test("two of one hunter's quests at the same time: the second is refused, a little overlap isn't", () => {
  const { send } = setup();
  assert.equal(ack(send(record({ seq: 1, ended: GAME_NOW - 600, clear: 900 })))?.status, STORED);
  // Within the first quest.
  assert.equal(ack(send(record({ seq: 2, ended: GAME_NOW - 900, clear: 600 })))?.status, REFUSED);
  // Starts 60 s before the first ended: two clocks read apart.
  assert.equal(ack(send(record({ seq: 3, ended: GAME_NOW + 0, clear: 660 })))?.status, STORED);
});

/** Two hunters in a hall together today, by the tracker's pair table. */
function together(stats: StatsStore, a: string, b: string, day = 20000) {
  stats.add(day, [], [{ a, b, hall: 60 }]);
}

test("party members' matching records corroborate each other", () => {
  const { stats, send } = setup();
  const party = partyHash(2014, ["A", "B"]);
  together(stats, A, B);
  send(record({ hunter: A, hunters: 2, party }));
  assert.equal(stats.hunts(A)[0]!.corroborated, REPORTED); // alone, so far
  send(record({ hunter: B, hunters: 2, party, ended: GAME_NOW - 640 }));
  assert.equal(stats.hunts(A)[0]!.corroborated, BY_PARTY);
  assert.equal(stats.hunts(B)[0]!.corroborated, BY_PARTY);
});

test("no corroboration without hall time together, from another party, too far apart, or alone", () => {
  const party = partyHash(2014, ["A", "C"]);
  {
    const { stats, send } = setup();
    send(record({ hunter: A, hunters: 2, party }));
    send(record({ hunter: C, hunters: 2, party }));
    assert.equal(stats.hunts(C)[0]!.corroborated, REPORTED, "never in a hall together");
  }
  {
    const { stats, send } = setup();
    together(stats, A, C, 19990);
    send(record({ hunter: A, hunters: 2, party }));
    send(record({ hunter: C, hunters: 2, party }));
    assert.equal(stats.hunts(C)[0]!.corroborated, REPORTED, "together, but days before");
  }
  {
    const { stats, send } = setup();
    together(stats, A, C);
    send(record({ hunter: A, hunters: 2, party }));
    send(record({ hunter: C, hunters: 2, party: party ^ 1 }));
    assert.equal(stats.hunts(C)[0]!.corroborated, REPORTED, "another party");
  }
  {
    const { stats, send } = setup();
    together(stats, A, C);
    send(record({ hunter: A, hunters: 2, party }));
    send(record({ hunter: C, hunters: 2, party, ended: GAME_NOW - 600 - 181 }));
    assert.equal(stats.hunts(C)[0]!.corroborated, REPORTED, "ended minutes apart");
  }
  {
    const { stats, send } = setup();
    together(stats, A, C);
    send(record({ hunter: A, hunters: 2, party }));
    send(record({ hunter: C, hunters: 2, party, result: FAILED, slain: 0, monsters: [] }));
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
  const party = partyHash(2014, ["A", "B"]);
  together(stats, A, B, 19999);
  send(record({ hunter: A, hunters: 2, party }));
  send(record({ hunter: B, hunters: 2, party }));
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
  send(record({ hunters: 3, party: 5 }));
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
    send(record({ hunters: 2, party: 5 }));
    assert.equal(stats.hunts(A)[0]!.corroborated, want, why);
  }
});

test("hall with others never ranks a solo hunt, nor another hunter's time in a hall", () => {
  {
    const { stats, send } = setup();
    inHall(stats, A, STARTED, ENDED);
    send(record({ hunters: 1, party: 0 }));
    assert.equal(stats.hunts(A)[0]!.corroborated, REPORTED, "party of 1");
    assert.equal(stats.corroborateByHall(A, 1, OVERLAP_S * 1000), false, "party of 1, asked");
  }
  {
    const { stats, send } = setup();
    inHall(stats, B, STARTED, ENDED);
    send(record({ hunters: 2, party: 5 }));
    assert.equal(stats.hunts(A)[0]!.corroborated, REPORTED, "B was in a hall, not A");
  }
  {
    // Alone in a hall: the tracker keeps no span (stats.test.ts), so nothing to match.
    const { stats, send } = setup();
    send(record({ hunters: 2, party: 5 }));
    assert.equal(stats.hunts(A)[0]!.corroborated, REPORTED, "no span");
  }
});

test("a linked party member's record still corroborates, over the hall's mark", () => {
  const { stats, send } = setup();
  const party = partyHash(2014, ["A", "B"]);
  inHall(stats, A, STARTED, ENDED);
  send(record({ hunter: A, hunters: 2, party }));
  assert.equal(stats.hunts(A)[0]!.corroborated, BY_HALL);
  together(stats, A, B);
  send(record({ hunter: B, hunters: 2, party }));
  assert.equal(stats.hunts(A)[0]!.corroborated, BY_PARTY);
  assert.equal(stats.hunts(B)[0]!.corroborated, BY_PARTY);
});

test("corroborateByHall: a record that's already corroborated, or not there, is left alone", () => {
  const { stats, send } = setup();
  const party = partyHash(2014, ["A", "B"]);
  together(stats, A, B);
  send(record({ hunter: A, hunters: 2, party }));
  send(record({ hunter: B, hunters: 2, party }));
  inHall(stats, A, STARTED, ENDED);
  assert.equal(stats.corroborateByHall(A, 1, OVERLAP_S * 1000), false);
  assert.equal(stats.hunts(A)[0]!.corroborated, BY_PARTY);
  assert.equal(stats.corroborateByHall(A, 99, OVERLAP_S * 1000), false);
});

test("short quests: the overlap allowed is at most half the shorter one, so the same quest twice is refused", () => {
  const E = GAME_NOW - 2000;
  /** A 100 s quest is kept first; then `second`'s status. */
  const after = (second: Partial<HuntRecord>) => {
    const { send } = setup();
    assert.equal(ack(send(record({ seq: 1, ended: E, clear: 100 })))?.status, STORED);
    return ack(send(record({ seq: 2, ...second })))?.status;
  };
  // The same window under another number: what a forged client would send 48 times.
  assert.equal(after({ ended: E, clear: 100 }), REFUSED);
  // Ending at the same time, shorter: inside the first.
  assert.equal(after({ ended: E, clear: 10 }), REFUSED);
  // The next quest, after it.
  assert.equal(after({ ended: E + 200, clear: 100 }), STORED);
  // The edge: 50 s (half of 100) is allowed, 51 s isn't.
  assert.equal(after({ ended: E - 50, clear: 100 }), STORED);
  assert.equal(after({ ended: E - 49, clear: 100 }), REFUSED);
  // A long quest against the short one: half the short one's still the limit.
  assert.equal(after({ ended: E - 50 + 900, clear: 900 }), STORED);
  assert.equal(after({ ended: E - 51 + 900, clear: 900 }), REFUSED);
});

test("long quests: the overlap allowed is OVERLAP_S, either side of it", () => {
  const E = GAME_NOW - 2000;
  const after = (second: Partial<HuntRecord>) => {
    const { send } = setup();
    assert.equal(ack(send(record({ seq: 1, ended: E, clear: 900 })))?.status, STORED);
    return ack(send(record({ seq: 2, ...second })))?.status;
  };
  assert.equal(after({ ended: E - OVERLAP_S + 720, clear: 720 }), STORED);
  assert.equal(after({ ended: E - OVERLAP_S - 1 + 720, clear: 720 }), REFUSED);
  // Before it, the same way round.
  assert.equal(after({ ended: E - 900 + OVERLAP_S, clear: 720 }), STORED);
  assert.equal(after({ ended: E - 900 + OVERLAP_S + 1, clear: 720 }), REFUSED);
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
