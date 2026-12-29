import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { deserialize, serialize } from "node:v8";
import { MAX_REPLAYS, Replays, handleApi, sign } from "../src/api.js";
import { STATE_VERSION, type Parts, type Successor } from "../src/handover.js";
import { Hub, type HubOptions } from "../src/hub.js";
import {
  HUNT_ACK,
  HuntLog,
  MAX_PER_DAY,
  MAX_STEPS_BACK,
  REFUSED,
  STORED,
  huntPacket,
  type HuntRecord,
} from "../src/hunts.js";
import {
  CHALLENGE,
  CHALLENGE_MS,
  ENTER,
  ENTER_SIZE,
  HEADER,
  HELLO,
  HELLO_SIZE,
  ID_LEN,
  KEY_LEN,
  KNOWN,
  LINKED,
  Linker,
  MAX_CHALLENGES,
  MAX_HUNTERS_PER_ACCOUNT,
  MemoryStore,
  NAME_CHARS,
  NONCE_LEN,
  PROOF,
  PROOF_SIZE,
  SEQUENCE_LEN,
  TAG_LEN,
  TRIES,
  WRONG,
  packet,
  type HunterRow,
  type LinkStore,
  type Sender,
} from "../src/link.js";
import { ELIGIBLE, FRESH, Pacts, type PactAsk } from "../src/pacts.js";
import {
  STATUS_HEADERS_MS,
  STATUS_REQUEST_MS,
  capPerAddress,
  discordEditor,
  linkedMessage,
  readBody,
  sparingLog,
  startServer,
} from "../src/server.js";
import { siphash24 } from "../src/siphash.js";
import { BY_HALL, DAY_MS, MAX_HUNT_MS, OVERLAPS, StatsStore } from "../src/stats.js";
import { openStateFile, type Written } from "../src/state-file.js";
import { SqliteStore } from "../src/store.js";
import { GAME_NOW, counts, huntRecord as record } from "./hunt-record.js";
import { until } from "./until.js";

const A = "aa".repeat(16);
const HALL = "WHST00002/MHP2Q000";

const mac = (n: number) => Uint8Array.of(0x02, 0, 0, 0, 0, n);
const macAt = (i: number) =>
  Uint8Array.of(0x02, (i >>> 24) & 0xff, (i >>> 16) & 0xff, (i >>> 8) & 0xff, i & 0xff, 0x01);
const hexOf = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const id32 = (n: number) => n.toString(16).padStart(2, "0").repeat(16);
const bytesOf = (hex: string) => Uint8Array.from(Buffer.from(hex, "hex"));

function hunterRow(id: string, overrides: Partial<HunterRow> = {}): HunterRow {
  return {
    id,
    key: Uint8Array.from({ length: KEY_LEN }, (_, k) => (k + 1) & 0xff),
    discordId: "42",
    saveName: "Save",
    discordName: "Alice",
    linkedAt: 0,
    lastSeen: 0,
    ...overrides,
  };
}

/** Unique d-pad sequences for start(), and distinct IDs/keys/nonces for everything else. */
function uniqueRandom() {
  let sequence = 0;
  let call = 0;
  return (n: number): Uint8Array => {
    if (n === SEQUENCE_LEN) {
      const i = sequence++;
      return Uint8Array.from({ length: n }, (_, k) => Math.floor(i / 4 ** k) % 4);
    }
    call++;
    return Uint8Array.from({ length: n }, (_, k) => (call * 53 + k * 17) & 0xff);
  };
}

function enterPacket(buttons: ArrayLike<number>, was?: Uint8Array, saveName = "Save"): Uint8Array {
  const { out } = packet(ENTER, ENTER_SIZE);
  out.set(Array.from(buttons).slice(0, SEQUENCE_LEN), HEADER);
  if (was) out.set(was, HEADER + 8);
  for (let k = 0; k < Math.min(saveName.length, NAME_CHARS); k++) {
    const c = saveName.charCodeAt(k);
    out[HEADER + 8 + ID_LEN + 2 * k] = c & 0xff;
    out[HEADER + 8 + ID_LEN + 2 * k + 1] = c >>> 8;
  }
  return out;
}

function helloPacket(id: Uint8Array): Uint8Array {
  const { out } = packet(HELLO, HELLO_SIZE);
  out.set(id, HEADER);
  return out;
}

function proofPacket(id: Uint8Array, tag: Uint8Array): Uint8Array {
  const { out } = packet(PROOF, PROOF_SIZE);
  out.set(id, HEADER);
  out.set(tag, HEADER + ID_LEN);
  return out;
}

function huntAck(answer: { replies: Uint8Array[] }) {
  assert.equal(answer.replies.length, 1);
  const out = answer.replies[0]!;
  assert.equal(out[4], HUNT_ACK);
  const view = new DataView(out.buffer, out.byteOffset, out.length);
  return { seq: view.getUint32(HEADER, true), status: out[HEADER + 4] };
}

function partsWith(linker?: Linker): Parts {
  return {
    pacts: undefined,
    souls: undefined,
    quests: undefined,
    linker,
    tracker: undefined,
    monitor: undefined,
    releases: undefined,
    log: undefined,
    days: undefined,
    latency: undefined,
    records: undefined,
    peers: undefined,
    servers: undefined,
    alerts: undefined,
  };
}

/** Links one save to an account, returning the LINKED answer. */
function linkSave(
  linker: Linker,
  discordId: string,
  saveName: string,
  from: Sender = { mac: mac(1) },
  discordName = "Alice",
) {
  const started = linker.start(discordId, discordName, "tok");
  assert.ok(started, "a waiting sequence");
  return linker.packet(from, enterPacket(started.buttons, undefined, saveName));
}

// 1. Hunts overlap & the SQLite index (stats.ts, hunts.ts).

test("StatsStore: hunts_hunter_ended exists and overlapped() uses it", () => {
  const stats = new StatsStore(":memory:");
  try {
    const indexes = stats.db.prepare("PRAGMA index_list(hunts)").all() as unknown as {
      name: string;
    }[];
    assert.ok(indexes.some((index) => index.name === "hunts_hunter_ended"));
    const plan = stats.db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT MAX(started) AS at FROM hunts
           WHERE hunter = ? AND ended > ? AND ended < ? AND NOT (log = ? AND seq = ?)
             AND MIN(ended, ?) - MAX(started, ?) > MIN(?, MIN(ended - started, ?) / 2.0)`,
      )
      .all(A, 0, MAX_HUNT_MS, 1, 1, 1000, 0, 1000, 1000) as unknown as { detail: string }[];
    assert.ok(
      plan.some((row) => row.detail.includes("hunts_hunter_ended")),
      JSON.stringify(plan),
    );
  } finally {
    stats.close();
  }
});

test("StatsStore.overlapped: exact boundary cases, for durations up to MAX_HUNT_MS", () => {
  const S = 1_000_000;
  const E = S + 100_000;
  const check = (
    label: string,
    existingStarted: number,
    existingDuration: number,
    expected: number | undefined,
    slack = 0,
  ) => {
    const stats = new StatsStore(":memory:");
    try {
      const existing = record({
        hunter: A,
        log: 1,
        seq: 1,
        counts: counts({ time: existingDuration / 1000 }),
      });
      stats.addHunt(existing, existingStarted + existingDuration, 0);
      assert.equal(stats.overlapped({ hunter: A, log: 2, seq: 1 }, S, E, slack), expected, label);
    } finally {
      stats.close();
    }
  };
  check("strictly before", S - 100_000, 50_000, undefined);
  check("touching the start", S - 50_000, 50_000, undefined);
  check("overlapping the start", S - 50_000, 75_000, S - 50_000);
  check("strictly inside", S + 10_000, 40_000, S + 10_000);
  check("overlapping the end", E - 25_000, 50_000, E - 25_000);
  check("touching the end", E, 50_000, undefined);
  check("strictly after", E + 10_000, 50_000, undefined);
  check("a duration of MAX_HUNT_MS ending just past the start", E - 1, MAX_HUNT_MS, E - 1);
  check(
    "a duration of MAX_HUNT_MS covering the whole candidate",
    S - 10_000,
    MAX_HUNT_MS,
    S - 10_000,
  );
  check("a duration just under MAX_HUNT_MS", S - 10_000, MAX_HUNT_MS - 1000, S - 10_000);
  // Slack is capped by half the shorter quest.
  check("slack alone lets a short overlap through", S - 50_000, 80_000, undefined, 120_000);
  check("an overlap over half the shorter quest counts", S - 50_000, 110_000, S - 50_000, 120_000);
});

test("HuntLog.packet: a clock set back stops stepping at MAX_STEPS_BACK and stores OVERLAPS", () => {
  const stats = new StatsStore(":memory:");
  try {
    const now = 20000 * DAY_MS + DAY_MS / 2;
    const log = new HuntLog({ stats, now: () => now });
    stats.hallSeen(A, now - DAY_MS, now);
    const send = (r: HuntRecord) =>
      log.packet({ mac: new Uint8Array(6), hunter: r.hunter }, huntPacket(r));
    const existing = MAX_STEPS_BACK + 6;
    for (let k = 0; k < existing; k++) {
      const ack = huntAck(
        send(
          record({
            hunter: A,
            seq: k + 1,
            hunters: 2,
            ended: GAME_NOW - 60 * k,
            sent: GAME_NOW,
            time: 60,
          }),
        ),
      );
      assert.deepEqual(ack, { seq: k + 1, status: STORED }, `existing hunt ${k}`);
    }
    assert.equal(stats.hunts(A).find((h) => h.seq === 1)!.corroborated, BY_HALL);
    const started = Date.now();
    const ack = huntAck(
      send(
        record({
          hunter: A,
          seq: 1000,
          hunters: 2,
          ended: GAME_NOW + 3600,
          sent: GAME_NOW,
          time: 60,
        }),
      ),
    );
    const elapsed = Date.now() - started;
    assert.deepEqual(ack, { seq: 1000, status: STORED });
    assert.ok(elapsed < 1000, `took ${elapsed} ms`);
    const row = stats.db
      .prepare("SELECT ended, started, corroborated FROM hunts WHERE seq = ?")
      .get(1000) as { ended: number; started: number; corroborated: number };
    assert.equal(row.ended, now - MAX_STEPS_BACK * 60_000);
    assert.equal(row.started, row.ended - 60_000);
    assert.equal(row.corroborated, OVERLAPS);
  } finally {
    stats.close();
  }
});

test("StatsStore.placeBefore finds the very place that asking overlapped() at each step does", () => {
  const stats = new StatsStore(":memory:");
  // A small seeded generator, so a failure comes again.
  let seed = 12345;
  const below = (n: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % n;
  };
  const now = 20000 * DAY_MS;
  const me = { hunter: A, log: 1, seq: 9999 };
  const stepped = (time: number, slack: number, earliest: number, steps: number) => {
    let ended = now;
    let at = stats.overlapped(me, ended - time, ended, slack);
    for (let k = 0; k < steps && at !== undefined && at >= earliest; k++) {
      ended = at;
      at = stats.overlapped(me, ended - time, ended, slack);
    }
    return { ended, overlaps: at !== undefined };
  };
  const seen = { free: 0, moved: 0, outOfSteps: 0, tooEarly: 0 };
  try {
    for (let round = 0; round < 150; round++) {
      stats.db.exec("DELETE FROM hunts");
      const spread = [300, 3000, 20_000][below(3)]!;
      const longest = [5, 300, 3000, 0xffff][below(4)]!;
      const hunts = 1 + below(60);
      for (let seq = 1; seq <= hunts; seq++)
        stats.addHunt(
          record({ hunter: A, log: 1, seq, time: 1 + below(longest) }),
          now + (300 - below(spread)) * 1000,
          now,
        );
      // Neither another hunter's hunt nor the one there under its own number is in its way.
      stats.addHunt(record({ hunter: id32(0xbb), log: 1, seq: 1, time: 900 }), now, now);
      stats.addHunt(record({ ...me, time: 900 }), now, now);
      for (let k = 0; k < 10; k++) {
        const time = (1 + below(longest)) * 1000;
        const slack = [0, 1000, 120_000][below(3)]!;
        const earliest = now - [0, 200, 2000, 86_400][below(4)]! * 1000;
        const steps = [0, 1, 5, MAX_STEPS_BACK][below(4)]!;
        const got = stats.placeBefore(me, now, time, slack, earliest, steps);
        const label = JSON.stringify({ round, k, time, slack, earliest: now - earliest, steps });
        assert.deepEqual(got, stepped(time, slack, earliest, steps), label);
        if (!got.overlaps) seen[got.ended === now ? "free" : "moved"]++;
        else if (stepped(time, slack, earliest, Infinity).ended < got.ended) seen.outOfSteps++;
        else seen.tooEarly++;
      }
    }
    for (const [how, times] of Object.entries(seen)) assert.ok(times > 20, `${how}: ${times}`);
  } finally {
    stats.close();
  }
});

/** A HuntLog on a store that already has `kept` one-minute hunts, back to back up to `now`. */
function packedHunts(kept: number) {
  const stats = new StatsStore(":memory:");
  const now = 20000 * DAY_MS + DAY_MS / 2;
  for (let k = 0; k < kept; k++)
    stats.addHunt(record({ hunter: A, seq: k + 1, time: 60 }), now - k * 60_000, now);
  const queries: string[] = [];
  const sqlMap = (stats as unknown as { sql: Record<string, unknown> }).sql;
  for (const stmt of Object.values(sqlMap)) {
    if (!stmt || typeof (stmt as { sourceSQL?: unknown }).sourceSQL !== "string") continue;
    const s = stmt as Record<"get" | "all" | "run" | "iterate", (...args: unknown[]) => unknown> & {
      sourceSQL: string;
    };
    for (const method of ["get", "all", "run", "iterate"] as const) {
      const orig = s[method].bind(s);
      s[method] = (...args: unknown[]) => {
        queries.push(s.sourceSQL);
        return orig(...args);
      };
    }
  }
  const lines: string[] = [];
  const log = new HuntLog({ stats, now: () => now, log: (line) => lines.push(line) });
  const send = (r: HuntRecord) => {
    queries.length = 0;
    return huntAck(log.packet({ mac: new Uint8Array(6), hunter: A }, huntPacket(r)));
  };
  return { stats, now, queries, lines, send };
}

test("HuntLog.packet: a clock set back over hundreds of packed hunts looks for its place in one query", () => {
  const { stats, now, queries, send } = packedHunts(250);
  try {
    const r = record({ hunter: A, seq: 1000, ended: GAME_NOW + 3600, sent: GAME_NOW, time: 60 });
    assert.deepEqual(send(r), { seq: 1000, status: STORED });
    // Whether it's kept, its place, how many that day, and keeping it.
    assert.equal(queries.length, 4, queries.join("\n"));
    const [place] = queries.filter((sql) => sql.includes("ORDER BY started DESC"));
    const plan = stats.db.prepare(`EXPLAIN QUERY PLAN ${place}`).all(A, 0, 1, 1, 1) as unknown as {
      detail: string;
    }[];
    assert.ok(
      plan.some((row) => row.detail.includes("hunts_hunter_ended")),
      JSON.stringify(plan),
    );
    const row = stats.db
      .prepare("SELECT ended, corroborated FROM hunts WHERE seq = 1000")
      .get() as { ended: number; corroborated: number };
    assert.equal(row.ended, now - MAX_STEPS_BACK * 60_000);
    assert.equal(row.corroborated, OVERLAPS);
  } finally {
    stats.close();
  }
});

test("HuntLog.packet: past MAX_PER_DAY a hunt is refused before the overlaps are looked for", () => {
  const { stats, queries, lines, send } = packedHunts(MAX_PER_DAY);
  try {
    const on = record({ hunter: A, seq: 1000, ended: GAME_NOW, sent: GAME_NOW, time: 60 });
    assert.deepEqual(send(on), { seq: 1000, status: REFUSED });
    assert.equal(queries.length, 2, queries.join("\n"));
    // One whose clock went back needs its place first, as that says which day.
    assert.deepEqual(send({ ...on, ended: GAME_NOW + 60 }), { seq: 1000, status: REFUSED });
    assert.equal(queries.length, 3, queries.join("\n"));
    assert.equal(lines.filter((line) => line.endsWith("too many that day")).length, 2);
    assert.equal(stats.hunts(A).length, MAX_PER_DAY);
  } finally {
    stats.close();
  }
});

// 2. Linker: hunter cap, ENTER.was, constant-time comparisons, challenges, state file, transaction.

test("Linker: MAX_HUNTERS_PER_ACCOUNT links 25, refuses the 26th with no try spent, and retries after unlink", () => {
  const store = new MemoryStore();
  const lines: string[] = [];
  const linker = new Linker({
    store,
    now: () => 0,
    random: uniqueRandom(),
    log: (line) => lines.push(line),
  });
  for (let k = 0; k < MAX_HUNTERS_PER_ACCOUNT; k++) {
    const answer = linkSave(linker, "42", `Save${k}`, { mac: mac(k + 1) });
    assert.equal(answer.replies[0]![4], LINKED, `link ${k + 1}`);
  }
  assert.equal(linker.hunters("42").length, MAX_HUNTERS_PER_ACCOUNT);
  assert.equal(MAX_HUNTERS_PER_ACCOUNT, 25);

  const waiting = linker.start("42", "Alice", "tok")!;
  const from: Sender = { mac: mac(200) };
  const refused = linker.packet(from, enterPacket(waiting.buttons, undefined, "Save26"));
  assert.equal(refused.replies[0]![4], WRONG);
  assert.equal(refused.replies[0]![HEADER], 0);
  assert.equal(refused.hunter, undefined);
  assert.equal(linker.hunters("42").length, MAX_HUNTERS_PER_ACCOUNT);
  assert.ok(
    lines.some((line) => line.includes('refused, "Alice" has 25 hunters')),
    lines.join("\n"),
  );
  // No try was spent by the refusal.
  assert.equal(linker.handOver().wrong.size, 0);
  const wrong = linker.packet(from, enterPacket([4, 4, 4, 4, 4, 4]));
  assert.equal(wrong.replies[0]![4], WRONG);
  assert.equal(wrong.replies[0]![HEADER], TRIES - 1);
  assert.equal(linker.handOver().wrong.get(`mac:${hexOf(from.mac)}`)?.count, 1);

  const first = linker.hunters("42")[0]!;
  assert.equal(linker.unlink("42", first.id), true);
  const retry = linker.packet(from, enterPacket(waiting.buttons, undefined, "Save26"));
  assert.equal(retry.replies[0]![4], LINKED);
  assert.equal(linker.hunters("42").length, MAX_HUNTERS_PER_ACCOUNT);
});

test("Linker at the cap: was of an own hunter, or an own save name, replaces; a proven hunter of another account doesn't", () => {
  // Replacing one of the account's own hunters via was (proven).
  {
    const store = new MemoryStore();
    const replaced: [string, string | undefined][] = [];
    const linker = new Linker({
      store,
      now: () => 0,
      random: uniqueRandom(),
      replaced: (from, to) => replaced.push([from, to]),
    });
    for (let k = 0; k < MAX_HUNTERS_PER_ACCOUNT; k++)
      linkSave(linker, "42", `Save${k}`, { mac: mac(k + 1) });
    const victim = linker.hunters("42")[0]!;
    const { buttons } = linker.start("42", "Alice", "tok")!;
    const answer = linker.packet(
      { mac: mac(50), hunter: victim.id },
      enterPacket(buttons, bytesOf(victim.id), "Moved"),
    );
    assert.equal(answer.replies[0]![4], LINKED);
    assert.equal(linker.hunters("42").length, MAX_HUNTERS_PER_ACCOUNT);
    assert.equal(store.get(victim.id), undefined);
    assert.equal(store.get(answer.hunter!)!.saveName, "Moved");
    assert.deepEqual(replaced, [[victim.id, answer.hunter!]]);
  }
  // Replacing one of the account's own hunters with the same save name.
  {
    const store = new MemoryStore();
    const replaced: [string, string | undefined][] = [];
    const linker = new Linker({
      store,
      now: () => 0,
      random: uniqueRandom(),
      replaced: (from, to) => replaced.push([from, to]),
    });
    for (let k = 0; k < MAX_HUNTERS_PER_ACCOUNT; k++)
      linkSave(linker, "42", `Save${k}`, { mac: mac(k + 1) });
    const victim = linker.hunters("42").find((row) => row.saveName === "Save5")!;
    const { buttons } = linker.start("42", "Alice", "tok")!;
    const answer = linker.packet({ mac: mac(60) }, enterPacket(buttons, undefined, "Save5"));
    assert.equal(answer.replies[0]![4], LINKED);
    assert.equal(linker.hunters("42").length, MAX_HUNTERS_PER_ACCOUNT);
    assert.equal(store.get(victim.id), undefined);
    assert.equal(store.get(answer.hunter!)!.saveName, "Save5");
    assert.deepEqual(replaced, [[victim.id, answer.hunter!]]);
  }
  // Moving a proven hunter from another account is refused at the cap, and preserves its original link.
  {
    const store = new MemoryStore();
    const replaced: [string, string | undefined][] = [];
    const linker = new Linker({
      store,
      now: () => 0,
      random: uniqueRandom(),
      replaced: (from, to) => replaced.push([from, to]),
    });
    for (let k = 0; k < MAX_HUNTERS_PER_ACCOUNT; k++)
      linkSave(linker, "42", `Save${k}`, { mac: mac(k + 1) });
    const victimAnswer = linkSave(linker, "77", "Victim", { mac: mac(70) }, "Bob");
    const victim = victimAnswer.hunter!;
    const waiting = linker.start("42", "Alice", "tok")!;
    const from: Sender = { mac: mac(71), hunter: victim };
    const refused = linker.packet(from, enterPacket(waiting.buttons, bytesOf(victim), "Moved"));
    assert.equal(refused.replies[0]![4], WRONG);
    assert.equal(refused.replies[0]![HEADER], 0);
    assert.equal(store.get(victim)!.discordId, "77");
    assert.equal(linker.hunters("42").length, MAX_HUNTERS_PER_ACCOUNT);
    assert.deepEqual(replaced, []);
    // The sequence still works once there is room.
    const first = linker.hunters("42")[0]!;
    assert.equal(linker.unlink("42", first.id), true);
    replaced.length = 0; // the unlink itself
    const retry = linker.packet(from, enterPacket(waiting.buttons, bytesOf(victim), "Moved"));
    assert.equal(retry.replies[0]![4], LINKED);
    assert.equal(store.get(victim), undefined);
    assert.equal(store.get(retry.hunter!)!.discordId, "42");
    assert.equal(linker.hunters("42").length, MAX_HUNTERS_PER_ACCOUNT);
    assert.deepEqual(replaced, [[victim, retry.hunter!]]);
  }
});

test("ENTER.was: another account's unproven hunter is ignored and left alone; proven or own is replaced", () => {
  // Unproven hunter of another account: was is ignored.
  {
    const store = new MemoryStore();
    const replaced: [string, string | undefined][] = [];
    const lines: string[] = [];
    const linker = new Linker({
      store,
      now: () => 0,
      random: uniqueRandom(),
      replaced: (from, to) => replaced.push([from, to]),
      log: (line) => lines.push(line),
    });
    const victim = hunterRow(id32(0xaa), { discordId: "77", saveName: "Victim" });
    store.put(victim);
    const { buttons } = linker.start("42", "Alice", "tok")!;
    const answer = linker.packet({ mac: mac(1) }, enterPacket(buttons, bytesOf(victim.id), "Mine"));
    assert.equal(answer.replies[0]![4], LINKED);
    assert.notEqual(answer.hunter, victim.id);
    assert.equal(store.get(answer.hunter!)!.discordId, "42");
    assert.equal(store.get(victim.id)!.discordId, "77");
    assert.deepEqual(replaced, []);
    assert.ok(
      lines.includes(
        `enter 020000000001: hunter ${victim.id.slice(0, 8)} isn't proven, left as it is`,
      ),
      lines.join("\n"),
    );
  }
  // Proven hunter of another account: allowed to move.
  {
    const store = new MemoryStore();
    const replaced: [string, string | undefined][] = [];
    const linker = new Linker({
      store,
      now: () => 0,
      random: uniqueRandom(),
      replaced: (from, to) => replaced.push([from, to]),
    });
    const victim = hunterRow(id32(0xbb), { discordId: "77", saveName: "Victim" });
    store.put(victim);
    const { buttons } = linker.start("42", "Alice", "tok")!;
    const answer = linker.packet(
      { mac: mac(2), hunter: victim.id },
      enterPacket(buttons, bytesOf(victim.id), "Moved"),
    );
    assert.equal(answer.replies[0]![4], LINKED);
    assert.equal(store.get(victim.id), undefined);
    assert.equal(store.get(answer.hunter!)!.discordId, "42");
    assert.deepEqual(replaced, [[victim.id, answer.hunter!]]);
  }
  // Same Discord account: allowed to replace without proving was.
  {
    const store = new MemoryStore();
    const replaced: [string, string | undefined][] = [];
    const lines: string[] = [];
    const linker = new Linker({
      store,
      now: () => 0,
      random: uniqueRandom(),
      replaced: (from, to) => replaced.push([from, to]),
      log: (line) => lines.push(line),
    });
    const own = hunterRow(id32(0xcc), { discordId: "42", saveName: "Old" });
    store.put(own);
    const { buttons } = linker.start("42", "Alice", "tok")!;
    const answer = linker.packet({ mac: mac(3) }, enterPacket(buttons, bytesOf(own.id), "New"));
    assert.equal(answer.replies[0]![4], LINKED);
    assert.equal(store.get(own.id), undefined);
    assert.equal(store.get(answer.hunter!)!.discordId, "42");
    assert.deepEqual(replaced, [[own.id, answer.hunter!]]);
    assert.ok(!lines.some((line) => line.includes("isn't proven")));
  }
});

test("proof and ENTER again use constant-time comparisons, rejecting bad lengths and bytes", () => {
  // proof(): wrong bytes and a wrong-length tag are rejected; the right one is accepted.
  {
    const store = new MemoryStore();
    const id = id32(0x22);
    const key = Uint8Array.from({ length: KEY_LEN }, (_, k) => k + 1);
    store.put(hunterRow(id, { key }));
    const nonce = Uint8Array.from({ length: NONCE_LEN }, (_, k) => 0xa0 + k);
    const linker = new Linker({ store, now: () => 0, random: () => nonce.slice() });
    const from: Sender = { mac: mac(1) };
    const idBytes = bytesOf(id);
    const message = new Uint8Array(NONCE_LEN + 6);
    message.set(nonce);
    message.set(from.mac, NONCE_LEN);
    const goodTag = siphash24(key, message);

    assert.equal(linker.packet(from, helloPacket(idBytes)).replies[0]![4], CHALLENGE);
    const known = linker.packet(from, proofPacket(idBytes, goodTag));
    assert.equal(known.replies[0]![4], KNOWN);
    assert.equal(known.hunter, id);

    linker.packet(from, helloPacket(idBytes));
    const wrongTag = goodTag.slice();
    wrongTag[3] = wrongTag[3]! ^ 0x80;
    assert.deepEqual(linker.packet(from, proofPacket(idBytes, wrongTag)), { replies: [] });

    linker.packet(from, helloPacket(idBytes));
    const shortTag = proofPacket(idBytes, goodTag).subarray(0, PROOF_SIZE - 1);
    assert.deepEqual(linker.packet(from, shortTag), { replies: [] });

    linker.packet(from, helloPacket(idBytes));
    const accepted = linker.packet(from, proofPacket(idBytes, goodTag));
    assert.equal(accepted.replies[0]![4], KNOWN);
    assert.equal(accepted.hunter, id);
  }
  // ENTER again: valid key accepted, wrong-length and wrong-byte keys rejected without throwing.
  {
    const store = new MemoryStore();
    let now = 0;
    const linker = new Linker({ store, now: () => now, random: uniqueRandom() });
    const { buttons } = linker.start("42", "Alice", "tok")!;
    const from: Sender = { mac: mac(2) };
    const first = linker.packet(from, enterPacket(buttons, undefined, "Save"));
    assert.equal(first.replies[0]![4], LINKED);
    const id = first.hunter!;
    const good = store.get(id)!;
    const again = linker.packet(from, enterPacket(buttons, undefined, "Save"));
    assert.deepEqual(again.replies, first.replies);
    assert.equal(again.hunter, id);

    const badBytes = good.key.slice();
    badBytes[0] = badBytes[0]! ^ 0xff;
    store.put({ ...good, key: badBytes });
    assert.equal(
      linker.packet(from, enterPacket(buttons, undefined, "Save")).replies[0]![4],
      WRONG,
    );
    now += 15_000;

    store.put({ ...good, key: good.key.slice(0, KEY_LEN - 1) });
    assert.equal(
      linker.packet(from, enterPacket(buttons, undefined, "Save")).replies[0]![4],
      WRONG,
    );
    now += 15_000;

    store.put({ ...good, key: good.key.slice() });
    const validAgain = linker.packet(from, enterPacket(buttons, undefined, "Save"));
    assert.equal(validAgain.replies[0]![4], LINKED);
    assert.equal(validAgain.hunter, id);
  }
});

test("challenges expire after CHALLENGE_MS and are swept by a later HELLO", () => {
  const store = new MemoryStore();
  const idA = id32(0x11);
  const idB = id32(0x22);
  const idC = id32(0x33);
  for (const id of [idA, idB, idC]) store.put(hunterRow(id));
  let now = 0;
  const linker = new Linker({ store, now: () => now, random: (n) => new Uint8Array(n) });
  const challenges = () => linker.handOver().challenges!;
  const hello = (id: string) => helloPacket(bytesOf(id));
  const fromA: Sender = { mac: mac(1) };
  const fromB: Sender = { mac: mac(2) };
  const fromC: Sender = { mac: mac(3) };

  assert.equal(linker.packet(fromA, hello(idA)).replies[0]![4], CHALLENGE);
  assert.equal(challenges().size, 1);
  assert.ok(challenges().has(hexOf(fromA.mac)));

  now = CHALLENGE_MS;
  assert.equal(linker.packet(fromB, hello(idB)).replies[0]![4], CHALLENGE);
  assert.equal(challenges().size, 2, "at exactly CHALLENGE_MS, the first remains");

  now = CHALLENGE_MS + 1;
  assert.equal(linker.packet(fromC, hello(idC)).replies[0]![4], CHALLENGE);
  assert.equal(challenges().size, 2);
  assert.equal(challenges().has(hexOf(fromA.mac)), false, "expired and swept");
  assert.ok(challenges().has(hexOf(fromB.mac)));
  assert.ok(challenges().has(hexOf(fromC.mac)));
});

test("challenges stay capped at MAX_CHALLENGES, evicting the oldest; a repeated HELLO refreshes its place", () => {
  const store = new MemoryStore();
  const id = id32(0x44);
  store.put(hunterRow(id));
  const linker = new Linker({ store, now: () => 0, random: (n) => new Uint8Array(n) });
  const hello = helloPacket(bytesOf(id));
  const challenges = () => linker.handOver().challenges!;
  for (let i = 0; i < MAX_CHALLENGES; i++) {
    assert.equal(linker.packet({ mac: macAt(i) }, hello).replies[0]![4], CHALLENGE);
  }
  assert.equal(challenges().size, MAX_CHALLENGES);
  const first = hexOf(macAt(0));
  const second = hexOf(macAt(1));
  assert.ok(challenges().has(first));

  // Repeating HELLO from the oldest MAC moves it to the newest end.
  assert.equal(linker.packet({ mac: macAt(0) }, hello).replies[0]![4], CHALLENGE);
  assert.equal(challenges().size, MAX_CHALLENGES);

  const fresh = hexOf(macAt(MAX_CHALLENGES));
  assert.equal(linker.packet({ mac: macAt(MAX_CHALLENGES) }, hello).replies[0]![4], CHALLENGE);
  assert.equal(challenges().size, MAX_CHALLENGES);
  assert.equal(challenges().has(first), true, "refreshed, so not evicted");
  assert.equal(challenges().has(second), false, "the oldest is evicted");
  assert.equal(challenges().has(fresh), true);
});

/** A linker with one linked hunter, and the proof its game gives to a CHALLENGE. */
function linkedVictim() {
  const id = id32(0x21);
  const row = hunterRow(id);
  const store = new MemoryStore();
  store.put(row);
  const linker = new Linker({ store, now: () => 1_000_000, random: uniqueRandom() });
  const hello = (from: Sender) => {
    const { replies } = linker.packet(from, helloPacket(bytesOf(id)));
    assert.equal(replies[0]?.[4], CHALLENGE);
    return replies[0].slice(HEADER, HEADER + NONCE_LEN);
  };
  const prove = (from: Sender, nonce: Uint8Array) =>
    linker.packet(
      from,
      proofPacket(bytesOf(id), siphash24(row.key, Uint8Array.of(...nonce, ...from.mac))),
    );
  const junk = (from: Sender) =>
    linker.packet(from, proofPacket(bytesOf(id), new Uint8Array(TAG_LEN)));
  return { id, linker, hello, prove, junk };
}

for (const [family, owner, stranger] of [
  ["IPv4", "203.0.113.7", "198.51.100.9"],
  ["IPv6, another /64", "2001:db8:1:2::a", "2001:db8:1:3::a"],
] as const) {
  test(`a stranger's HELLO or junk PROOF on a player's MAC leaves the player's challenge (${family})`, () => {
    const { id, linker, hello, prove, junk } = linkedVictim();
    const victim: Sender = { mac: mac(1), addr: owner };
    const rival: Sender = { mac: mac(1), addr: stranger };

    // A junk PROOF with no challenge of its own.
    let nonce = hello(victim);
    assert.deepEqual(junk(rival), { replies: [] });
    let answer = prove(victim, nonce);
    assert.equal(answer.replies[0]?.[4], KNOWN);
    assert.equal(answer.hunter, id);

    // A HELLO, whose challenge is its own, then a junk PROOF of that one.
    nonce = hello(victim);
    assert.notDeepEqual(hello(rival), nonce);
    assert.equal(linker.handOver().challenges?.size, 2);
    assert.deepEqual(junk(rival), { replies: [] });
    assert.equal(linker.handOver().challenges?.size, 1);
    answer = prove(victim, nonce);
    assert.equal(answer.replies[0]?.[4], KNOWN);
    assert.equal(answer.hunter, id);

    // A challenge is for the address it was sent to, and still only good once.
    nonce = hello(victim);
    assert.deepEqual(prove(rival, nonce), { replies: [] });
    assert.equal(prove(victim, nonce).hunter, id);
    assert.deepEqual(prove(victim, nonce), { replies: [] });
  });
}

test("a player's challenge is kept by IPv6 /64, and an IPv4-mapped address is its IPv4 one", () => {
  for (const [asked, proved] of [
    ["2001:db8:1:2::a", "2001:db8:1:2:ffff::1"],
    ["203.0.113.7", "::ffff:203.0.113.7"],
  ] as const) {
    const { id, linker, hello, prove } = linkedVictim();
    hello({ mac: mac(1), addr: asked });
    const nonce = hello({ mac: mac(1), addr: proved });
    assert.equal(linker.handOver().challenges?.size, 1, "one key for both");
    assert.equal(prove({ mac: mac(1), addr: asked }, nonce).hunter, id);
  }
});

for (const [family, owner, stranger] of [
  ["IPv4", "203.0.113.7", "198.51.100.9"],
  ["IPv6, another /64", "2001:db8:1:2::a", "2001:db8:1:3::a"],
] as const) {
  test(`a stranger's wrong ENTERs on a player's MAC cost the player no tries (${family})`, () => {
    const linker = new Linker({
      store: new MemoryStore(),
      now: () => 1_000_000,
      random: uniqueRandom(),
    });
    const victim: Sender = { mac: mac(1), addr: owner };
    const rival: Sender = { mac: mac(1), addr: stranger };
    const triesLeft = (from: Sender, last: number) => {
      const { replies } = linker.packet(from, enterPacket([7, 7, 7, 7, 7, last]));
      assert.equal(replies[0]?.[4], WRONG);
      return replies[0][HEADER];
    };

    assert.equal(triesLeft(victim, 0), TRIES - 1);
    for (let k = 1; k <= TRIES; k++) assert.equal(triesLeft(rival, k), TRIES - k);
    assert.equal(triesLeft(rival, 6), 0, "the stranger is locked out");
    // The game's copy of its last wrong entry is still known as one, and costs no try.
    assert.equal(triesLeft(victim, 0), TRIES - 1);
    assert.equal(triesLeft(victim, 1), TRIES - 2);

    const answer = linkSave(linker, "42", "Save", victim);
    assert.equal(answer.replies[0]?.[4], LINKED);
    assert.ok(answer.hunter);
    const locked = linkSave(linker, "43", "Other", rival);
    assert.equal(locked.replies[0]?.[4], WRONG, "right or not, until its window ends");
  });
}

test("state.bin omits challenges, and loads both omitted and legacy challenges Maps, skipping non-Maps", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "adhoc-state-hardening-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let files = 0;
  const freshPath = () => join(dir, `state-${++files}.bin`);
  const store = new MemoryStore();
  const id = id32(0x55);
  const key = Uint8Array.from({ length: KEY_LEN }, (_, k) => k + 1);
  store.put(hunterRow(id, { key }));
  const from: Sender = { mac: mac(1) };
  const nonce = Uint8Array.from({ length: NONCE_LEN }, (_, k) => 0x50 + k);
  const old = new Linker({
    store,
    now: () => 0,
    random: (n) => (n === NONCE_LEN ? nonce : new Uint8Array(n)),
  });
  assert.equal(old.packet(from, helloPacket(bytesOf(id))).replies[0]![4], CHALLENGE);
  assert.equal(old.handOver().challenges?.size, 1);

  // Saving writes the linker state without challenges, leaving the live linker's own map alone.
  const path = freshPath();
  openStateFile({ path, parts: partsWith(old), now: () => 0 }).save();
  const written = deserialize(readFileSync(path)) as Written;
  assert.equal("challenges" in written.parts.linker!, false);
  assert.equal(old.handOver().challenges?.size, 1);

  // Loading a state with challenges omitted is clean, with an empty challenges Map.
  const noChallenges = new Linker({ store, now: () => 0 });
  assert.deepEqual(openStateFile({ path, parts: partsWith(noChallenges), now: () => 0 }).load(), [
    "linker",
  ]);
  assert.equal(noChallenges.handOver().challenges?.size, 0);

  // Loading a legacy state that still has a valid challenges Map works.
  const legacyPath = freshPath();
  const legacy: Written = {
    version: STATE_VERSION,
    at: 0,
    parts: { linker: old.handOver() },
  };
  writeFileSync(legacyPath, serialize(legacy));
  const withChallenges = new Linker({ store, now: () => 0 });
  assert.deepEqual(
    openStateFile({ path: legacyPath, parts: partsWith(withChallenges), now: () => 0 }).load(),
    ["linker"],
  );
  assert.equal(withChallenges.handOver().challenges?.size, 1);
  assert.equal(withChallenges.handOver().challenges?.has(hexOf(from.mac)), true);

  // A non-Map challenges value passes the whole linker state over.
  for (const bad of [[], null, "challenges"]) {
    const badPath = freshPath();
    const written: Written = {
      version: STATE_VERSION,
      at: 0,
      parts: {
        linker: {
          waiting: new Map(),
          waitingFor: new Map(),
          wrong: new Map(),
          challenges: bad as never,
        },
      },
    };
    writeFileSync(badPath, serialize(written));
    const logged: string[] = [];
    const next = new Linker({ store, now: () => 0 });
    assert.deepEqual(
      openStateFile({
        path: badPath,
        parts: partsWith(next),
        now: () => 0,
        log: (line) => logged.push(line),
      }).load(),
      [],
      String(bad),
    );
    assert.deepEqual(logged, [`state ${badPath}: linker passed over, not its shape`]);
  }
});

test("Linker.enter with SqliteStore rolls back a failed put and keeps the waiting sequence", () => {
  // SqliteStore.transaction commits its return value and rolls back a throw.
  {
    const sqlite = new SqliteStore(":memory:");
    try {
      const id = id32(0x66);
      const result = sqlite.transaction(() => {
        sqlite.put(hunterRow(id));
        return 7;
      });
      assert.equal(result, 7);
      assert.ok(sqlite.get(id));
      assert.throws(
        () =>
          sqlite.transaction(() => {
            sqlite.delete(id);
            throw new Error("no");
          }),
        /no/,
      );
      assert.ok(sqlite.get(id));
    } finally {
      sqlite.close();
    }
  }
  // A failing put rolls back the delete, and the waiting sequence remains usable.
  const sqlite = new SqliteStore(":memory:");
  try {
    const victim = hunterRow(id32(0x77), { discordId: "42", saveName: "Old" });
    sqlite.put(victim);
    let fail = true;
    const failure = new Error("disk full");
    const store: LinkStore = {
      get: (id) => sqlite.get(id),
      put: (row) => {
        if (fail) throw failure;
        sqlite.put(row);
      },
      delete: (id) => sqlite.delete(id),
      byDiscord: (discordId) => sqlite.byDiscord(discordId),
      seen: (id, day) => sqlite.seen(id, day),
      forgetAccount: (discordId) => sqlite.forgetAccount(discordId),
      transaction: (work) => sqlite.transaction(work),
    };
    const replaced: [string, string | undefined][] = [];
    let linked = 0;
    const linker = new Linker({
      store,
      now: () => 0,
      random: uniqueRandom(),
      replaced: (from, to) => replaced.push([from, to]),
      linked: () => linked++,
    });
    const { buttons } = linker.start("42", "Alice", "tok")!;
    const enter = enterPacket(buttons, bytesOf(victim.id), "New");
    assert.throws(
      () => linker.packet({ mac: mac(1) }, enter),
      (error) => error === failure,
    );
    assert.equal(sqlite.get(victim.id)?.discordId, "42", "the delete was rolled back");
    assert.equal(linked, 0);
    assert.deepEqual(replaced, []);

    fail = false;
    const retry = linker.packet({ mac: mac(1) }, enter);
    assert.equal(retry.replies[0]![4], LINKED);
    assert.equal(retry.hunter, sqlite.byDiscord("42")[0]!.id);
    assert.equal(sqlite.get(victim.id), undefined);
    assert.equal(sqlite.get(retry.hunter!)!.saveName, "New");
    assert.deepEqual(replaced, [[victim.id, retry.hunter!]]);
    assert.equal(linked, 1);
  } finally {
    sqlite.close();
  }
});

// 3. Public statusPort and Discord API hardening.

test("the status HTTP server uses STATUS_HEADERS_MS and STATUS_REQUEST_MS", async () => {
  assert.equal(STATUS_HEADERS_MS, 3000);
  assert.equal(STATUS_REQUEST_MS, 5000);
  const original = http.createServer;
  const captured: http.Server[] = [];
  const mutable = http as unknown as { createServer: typeof http.createServer };
  mutable.createServer = function (this: unknown, ...args: unknown[]) {
    const server = Reflect.apply(original, http, args) as http.Server;
    captured.push(server);
    return server;
  } as unknown as typeof http.createServer;
  let server: Awaited<ReturnType<typeof startServer>>;
  try {
    server = await startServer({
      host: "127.0.0.1",
      ctlPort: 0,
      poPort: 0,
      statsHost: "127.0.0.1",
      statusPort: 0,
      flushMs: 0,
    });
  } finally {
    mutable.createServer = original;
  }
  try {
    assert.equal(captured.length, 1);
    assert.equal(captured[0]!.headersTimeout, STATUS_HEADERS_MS);
    assert.equal(captured[0]!.requestTimeout, STATUS_REQUEST_MS);
  } finally {
    await server.close();
  }
});

class FakeSocket extends EventEmitter {
  readonly remoteAddress: string;
  destroyed = false;
  constructor(remoteAddress: string) {
    super();
    this.remoteAddress = remoteAddress;
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit("close");
  }
}

class FakeServer extends EventEmitter {}

test("capPerAddress allows max TCP connections, destroys the next, and frees a slot on close", async () => {
  const server = net.createServer();
  capPerAddress(server, 2);
  const accepted: net.Socket[] = [];
  server.on("connection", (socket) => {
    if (socket.destroyed) return;
    accepted.push(socket);
    socket.on("error", () => {});
    socket.write("ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as net.AddressInfo).port;
  const clients: net.Socket[] = [];
  const openClient = async () => {
    const socket = net.connect(port, "127.0.0.1");
    socket.on("error", () => {});
    clients.push(socket);
    await once(socket, "connect");
    return socket;
  };
  const firstData = (socket: net.Socket) =>
    new Promise<string>((resolve) => {
      socket.setEncoding("utf8");
      socket.once("data", (chunk: string) => resolve(chunk));
    });
  try {
    const c1 = await openClient();
    const d1 = firstData(c1);
    const c2 = await openClient();
    const d2 = firstData(c2);
    await until("two accepted", () => accepted.length === 2);
    assert.equal(await d1, "ok");
    assert.equal(await d2, "ok");

    const c3 = await openClient();
    let thirdGot = "";
    c3.setEncoding("utf8");
    c3.on("data", (chunk: string) => (thirdGot += chunk));
    await until("the third destroyed", () => c3.destroyed);
    assert.equal(thirdGot, "");
    assert.equal(accepted.length, 2);

    const closed = once(accepted[0]!, "close");
    c1.destroy();
    await closed;
    const c4 = await openClient();
    const d4 = firstData(c4);
    await until("three accepted", () => accepted.length === 3);
    assert.equal(await d4, "ok");
  } finally {
    for (const socket of clients) socket.destroy();
    for (const socket of accepted) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("capPerAddress: IPv4 addresses are independent, IPv6 addresses in one /64 share a cap", () => {
  const server = new FakeServer();
  capPerAddress(server as unknown as net.Server, 2);
  const open = (addr: string) => {
    const socket = new FakeSocket(addr);
    server.emit("connection", socket);
    return socket;
  };
  // IPv4: two on one address, the third destroyed; another address has room.
  const a1 = open("203.0.113.1");
  const a2 = open("203.0.113.1");
  const a3 = open("203.0.113.1");
  assert.equal(a1.destroyed, false);
  assert.equal(a2.destroyed, false);
  assert.equal(a3.destroyed, true);
  const b1 = open("203.0.113.2");
  const b2 = open("203.0.113.2");
  const b3 = open("203.0.113.2");
  assert.equal(b1.destroyed, false);
  assert.equal(b2.destroyed, false);
  assert.equal(b3.destroyed, true);
  // Closing one frees a slot.
  a1.destroy();
  const a4 = open("203.0.113.1");
  assert.equal(a4.destroyed, false);

  // IPv6: both addresses in 2001:db8:1:2::/64 share the cap; another /64 is independent.
  const v1 = open("2001:db8:1:2::a");
  const v2 = open("2001:db8:1:2:ffff::1");
  const v3 = open("2001:db8:1:2::3");
  assert.equal(v1.destroyed, false);
  assert.equal(v2.destroyed, false);
  assert.equal(v3.destroyed, true);
  const other = open("2001:db8:1:3::a");
  assert.equal(other.destroyed, false);
});

test("sparingLog logs the first line, suppresses within everyMs, and counts what it left out", () => {
  let now = 1000;
  const lines: string[] = [];
  const say = sparingLog(
    (line) => lines.push(line),
    60_000,
    () => now,
  );
  say("first");
  assert.deepEqual(lines, ["first"]);
  now = 60_999;
  say("second");
  say("third");
  assert.deepEqual(lines, ["first"]);
  now = 61_000;
  say("fourth");
  assert.deepEqual(lines, ["first", "fourth (2 more refused since the last said)"]);
  now = 61_001;
  say("fifth");
  assert.deepEqual(lines, ["first", "fourth (2 more refused since the last said)"]);
  now = 121_000;
  say("sixth");
  assert.deepEqual(lines, [
    "first",
    "fourth (2 more refused since the last said)",
    "sixth (1 more refused since the last said)",
  ]);
  now = 181_000;
  say("seventh");
  assert.equal(lines.at(-1), "seventh");
});

test("Replays accepts a signature once, rejects replays and malformed headers, and forgets on request", () => {
  const secret = "replay secret";
  const t = 1_700_000_000;
  const replays = new Replays();
  const header = sign(secret, t, "POST", "/link", "body");
  assert.equal(replays.take(header, t), true);
  assert.equal(replays.take(header, t), false, "exact replay");

  const macHex = header.slice(-64);
  assert.equal(replays.take(`t=0${t},v1=${macHex}`, t), false, "padded timestamp replay");
  for (const bad of [
    "",
    "nonsense",
    `t=${t}`,
    `t=${t},v1=${"a".repeat(63)}`,
    `t=${t},v1=${"A".repeat(64)}`,
    `t=${t},v1=${"g".repeat(64)}`,
    `t=${t},v1=${"a".repeat(64)}x`,
  ]) {
    assert.equal(replays.take(bad, t), false, bad);
  }
  assert.equal(replays.size, 1);

  replays.forget(header);
  assert.equal(replays.size, 0);
  assert.equal(replays.take(header, t), true, "forgotten signatures verify again");
  replays.forget("not a signature");
  assert.equal(replays.size, 1);
});

test("Replays sweeps expired signatures and keeps at most MAX_REPLAYS, evicting the oldest", () => {
  const secret = "replay secret";
  const base = 1_700_000_000;
  const replays = new Replays();
  const first = sign(secret, base, "POST", "/a", "");
  const second = sign(secret, base + 1, "POST", "/b", "");
  assert.equal(replays.take(first, base), true);
  assert.equal(replays.take(second, base + 61), true);
  assert.equal(replays.size, 1, "the expired one was swept");
  assert.equal(replays.take(second, base + 61), false);

  const bounded = new Replays();
  const headers = Array.from(
    { length: MAX_REPLAYS + 1 },
    (_, i) => `t=1000,v1=${i.toString(16).padStart(64, "0")}`,
  );
  for (let i = 0; i < MAX_REPLAYS; i++) {
    assert.equal(bounded.take(headers[i]!, 1000), true, `take ${i}`);
  }
  assert.equal(bounded.size, MAX_REPLAYS);
  assert.equal(bounded.take(headers[MAX_REPLAYS]!, 1000), true);
  assert.equal(bounded.size, MAX_REPLAYS);
  // The oldest (header 0) was evicted; 1 and 2 are evicted in turn as it is accepted again.
  assert.equal(bounded.take(headers[0]!, 1000), true);
  assert.equal(bounded.take(headers[1]!, 1000), true);
  assert.equal(bounded.size, MAX_REPLAYS);
  assert.equal(bounded.take(headers[MAX_REPLAYS - 1]!, 1000), false, "a newer one remains");
});

test("status API: a replayed 200 or 400 is 401, while a 500 forgets the signature for a retry", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "adhoc-replays-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const secret = "api secret";
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statusPort: 0,
    flushMs: 0,
    linkSecret: secret,
    boardSampleMs: 0,
  });
  try {
    const linker = (server.hub as unknown as { options: HubOptions }).options.linker!;
    const linked = linkSave(linker, "42", "Save", { mac: mac(1) });
    assert.equal(linked.replies[0]![4], LINKED);

    const url = `http://127.0.0.1:${server.statusPort}`;
    const post = (path: string, body: string, header: string) =>
      fetch(`${url}${path}`, {
        method: "POST",
        headers: { "x-link-signature": header },
        body,
      });
    const t0 = Math.floor(Date.now() / 1000);

    const body200 = JSON.stringify({
      discordId: "42",
      discordName: "Alice",
      token: "tok-unique-1",
    });
    const header200 = sign(secret, t0, "POST", "/link", body200);
    const first200 = await post("/link", body200, header200);
    assert.equal(first200.status, 200);
    await first200.text();
    assert.equal((await post("/link", body200, header200)).status, 401);

    const body400 = JSON.stringify({ discordId: "42", discordName: "Alice", token: ".." });
    const header400 = sign(secret, t0, "POST", "/link", body400);
    const first400 = await post("/link", body400, header400);
    assert.equal(first400.status, 400);
    assert.deepEqual(await first400.json(), { error: "token" });
    assert.equal((await post("/link", body400, header400)).status, 401);

    // Other endpoints have no nonce, so two identical calls in the same second both succeed.
    const sameSecBody = JSON.stringify({ discordId: "42" });
    const sameSecHeader = sign(secret, t0, "POST", "/hunters", sameSecBody);
    const h1 = await post("/hunters", sameSecBody, sameSecHeader);
    assert.equal(h1.status, 200);
    await h1.text();
    const h2 = await post("/hunters", sameSecBody, sameSecHeader);
    assert.equal(h2.status, 200);
    await h2.text();

    // A 500 on /link forgets the signature so a retry succeeds.
    const body500 = JSON.stringify({
      discordId: "42",
      discordName: "Alice",
      token: "tok-retry-500",
    });
    const header500 = sign(secret, t0, "POST", "/link", body500);
    const original = linker.start.bind(linker);
    let fail = true;
    linker.start = (...args) => {
      if (fail) {
        fail = false;
        throw new Error("link failed");
      }
      return original(...args);
    };
    const first500 = await post("/link", body500, header500);
    assert.equal(first500.status, 500);
    await first500.text();
    const retry500 = await post("/link", body500, header500);
    assert.equal(retry500.status, 200);
    await retry500.text();
  } finally {
    await server.close();
  }
});

class FakeRequest extends EventEmitter {
  complete = false;
  destroyed = false;
  destroy() {
    this.destroyed = true;
    this.emit("close");
  }
}

test("readBody: full body, over max, closed early, and request errors", async () => {
  {
    const req = new FakeRequest();
    const body = readBody(req as unknown as http.IncomingMessage, 20);
    req.emit("data", Buffer.from("hello "));
    req.complete = true;
    req.emit("data", Buffer.from("world"));
    req.emit("end");
    assert.equal(await body, "hello world");
  }
  {
    const req = new FakeRequest();
    const body = readBody(req as unknown as http.IncomingMessage, 5);
    req.emit("data", Buffer.from("12345"));
    req.complete = true;
    req.emit("end");
    assert.equal(await body, "12345", "exactly max is accepted");
  }
  {
    const req = new FakeRequest();
    const body = readBody(req as unknown as http.IncomingMessage, 5);
    req.emit("data", Buffer.from("123456"));
    assert.equal(await body, undefined);
    assert.equal(req.destroyed, true);
  }
  {
    const req = new FakeRequest();
    const body = readBody(req as unknown as http.IncomingMessage, 20);
    req.emit("data", Buffer.from("part"));
    req.emit("close");
    await assert.rejects(body, /closed before the whole request/);
  }
  {
    const req = new FakeRequest();
    const body = readBody(req as unknown as http.IncomingMessage, 20);
    const error = new Error("socket broke");
    req.emit("error", error);
    await assert.rejects(body, (got) => got === error);
  }
});

test("handleApi /link validates the interaction token", () => {
  const linker = new Linker({ store: new MemoryStore(), now: () => 0, random: uniqueRandom() });
  const ask = (token: unknown) =>
    handleApi(linker, "/link", JSON.stringify({ discordId: "42", discordName: "Alice", token }));
  const invalid: unknown[] = [
    undefined,
    null,
    42,
    "",
    ".",
    "..",
    "../x",
    "a/b",
    "a?b",
    "a#b",
    " a",
    "a b",
    "a\nb",
    "a\\b",
    "ü",
    "a=/b",
    "a=?b",
    "x".repeat(1001),
  ];
  for (const token of invalid) {
    assert.deepEqual(ask(token), { status: 400, json: { error: "token" } }, String(token));
  }
  const valid = ["a", "A_b-c.d9", "...", "a....b", "aW50ZXJhY3Rpb24==", "=", "x".repeat(1000)];
  for (const token of valid) {
    assert.equal(ask(token).status, 200, token.length > 20 ? "1000 chars" : token);
  }
});

test("linkedMessage pings nobody, and discordEditor URL-encodes the token", async () => {
  const row = hunterRow(id32(0x42), { saveName: "@everyone *Hunter*" });
  const message = linkedMessage(row);
  assert.deepEqual(message.allowed_mentions, { parse: [] });
  assert.deepEqual(message.embeds, []);
  assert.deepEqual(message.components, []);
  assert.match(message.content, /Linked \*\*@everyone \\\*Hunter\\\*\*\*/);

  let requested = "";
  let init: RequestInit | undefined;
  const fetcher = ((url: string | URL | Request, options?: RequestInit) => {
    requested = String(url);
    init = options;
    return Promise.resolve({ ok: true, status: 200 } as Response);
  }) as typeof fetch;
  const editor = discordEditor("app-123", fetcher);
  editor(
    { discordId: "42", discordName: "Alice", token: "a/b?c#d e%", expiresAt: 0 },
    hunterRow(id32(0x43), { saveName: "Hunter" }),
  );
  assert.equal(
    requested,
    "https://discord.com/api/v10/webhooks/app-123/a%2Fb%3Fc%23d%20e%25/messages/@original",
  );
  assert.equal(init?.method, "PATCH");
  const body = JSON.parse(String(init?.body)) as { allowed_mentions: unknown };
  assert.deepEqual(body.allowed_mentions, { parse: [] });
  await Promise.resolve();
});

// 4. Server and Pacts handover / lifecycle.

test("a failed handover stops the next server, saves state and records, then rethrows the original error", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "adhoc-handover-fail-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const stateFile = join(dir, "state.bin");
  const recordsDir = join(dir, "records");
  const secret = "handover secret";
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statusPort: 0,
    flushMs: 0,
    linkSecret: secret,
    stateFile,
    recordsDir,
    boardSampleMs: 0,
  });
  try {
    const t0 = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ discordId: "42", discordName: "Alice", token: "tok" });
    const linked = await fetch(`http://127.0.0.1:${server.statusPort}/link`, {
      method: "POST",
      headers: { "x-link-signature": sign(secret, t0, "POST", "/link", body) },
      body,
    });
    assert.equal(linked.status, 200);
    await linked.text();
    const days = (server.hub as unknown as { options: HubOptions }).options.days!;
    days.login("020000000001", "P1");

    /** What's on disk of what a failed handover saves. */
    const saved = () => [
      ...(existsSync(stateFile) ? ["state.bin"] : []),
      ...readdirSync(recordsDir).filter((file) => file.startsWith("players-")),
    ];
    // Whatever was saved before the handover is out of the way, so what's there is its own.
    for (const file of saved())
      rmSync(file === "state.bin" ? stateFile : join(recordsDir, file), { force: true });
    const savedAtStop: string[][] = [];

    const failure = new Error("successor send failed");
    let sends = 0;
    const successor = {
      send: () => {
        sends++;
        return sends === 1 ? Promise.reject(failure) : Promise.resolve();
      },
      listensOn: () => Promise.resolve(),
      taken: () => Promise.resolve(),
      stop: () => savedAtStop.push(saved()),
    } as unknown as Successor;
    await assert.rejects(server.handOver(successor), (error) => {
      assert.equal(error, failure);
      return true;
    });
    assert.ok(sends >= 1);
    assert.deepEqual(savedAtStop, [[]], "stopped once, before anything was saved");
    assert.equal(saved().length, 2, saved().join(", "));

    const written = deserialize(readFileSync(stateFile)) as Written;
    assert.equal(written.parts.linker?.waiting.size, 1, "saved the waiting link");
    const files = readdirSync(recordsDir);
    const logFile = files.find((file) => file.startsWith("log-"));
    assert.ok(logFile, files.join(", "));
    const logLines = readFileSync(join(recordsDir, logFile!), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { text: string });
    assert.ok(logLines.some((line) => line.text.includes('link asked by "Alice"')));
    const playersFile = files.find((file) => file.startsWith("players-"));
    assert.ok(playersFile, files.join(", "));
    const savedDay = JSON.parse(readFileSync(join(recordsDir, playersFile!), "utf8")) as {
      players: Record<string, { name: string; logins: number }>;
    };
    assert.equal(savedDay.players["020000000001"]?.name, "P1");
    assert.equal(savedDay.players["020000000001"]?.logins, 1);
  } finally {
    await server.close();
  }
});

test("an heir does not reload event quests or releases before takeOver()", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "adhoc-heir-events-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const eventDir = join(dir, "events");
  mkdirSync(eventDir);
  let releaseHits = 0;
  const releaseServer = http.createServer((_req, res) => {
    releaseHits++;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ releases: ["2026.12.20"] }));
  });
  await new Promise<void>((resolve) => releaseServer.listen(0, "127.0.0.1", resolve));
  const releasePort = (releaseServer.address() as net.AddressInfo).port;
  const logs: string[] = [];
  const sent: unknown[] = [];
  const originalSend = process.send;
  const mutableProcess = process as unknown as { send: typeof process.send };
  mutableProcess.send = ((message: unknown) => {
    sent.push(message);
    return true;
  }) as unknown as typeof process.send;
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    const starting = startServer(
      {
        host: "127.0.0.1",
        ctlPort: 0,
        poPort: 0,
        statsHost: "127.0.0.1",
        flushMs: 0,
        eventQuestsDir: eventDir,
        releasesUrl: `http://127.0.0.1:${releasePort}/releases.json`,
        log: (line) => logs.push(line),
      },
      true,
    );
    await until("the heir to say ready", () => sent.length > 0);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(releaseHits, 0, "no release reload before takeOver");
    assert.ok(!logs.some((line) => line.includes("event quests")), logs.join("\n"));

    const state = new Hub({ flushMs: 0 }).handOver().state;
    process.emit("message", { type: "state", state: { hub: state, at: Date.now() } }, undefined);
    server = await starting;
    await until("the releases to load after takeOver", () => releaseHits > 0);
    assert.ok(
      logs.some((line) => line.includes("event quests")),
      logs.join("\n"),
    );
  } finally {
    await server?.close();
    await new Promise<void>((resolve) => releaseServer.close(() => resolve()));
    mutableProcess.send = originalSend;
  }
});

test("Pacts.takeOver handles a legacy round without departures", () => {
  const old = new Pacts({ now: () => 0, random: () => 1 });
  const ask = (over: Partial<PactAsk> = {}): PactAsk => ({
    quest: 1234,
    flags: ELIGIBLE,
    kinds: 0xff,
    votes: 0,
    departure: 7,
    ...over,
  });
  const members = [{ mac: "020000000001", state: 5 }];
  old.ask(HALL, members, "020000000001", ask());
  const state = old.handOver();
  const [group, round] = [...state.rounds][0]!;
  const { departures: _departures, ...legacyRound } = round;
  const legacy = {
    rounds: new Map([[group, legacyRound]]),
  } as unknown as ReturnType<Pacts["handOver"]>;
  const next = new Pacts({ now: () => 1000, random: () => 2 });
  next.takeOver(legacy);
  assert.equal(next.size, 1);
  let answer: ReturnType<Pacts["ask"]>;
  assert.doesNotThrow(() => {
    answer = next.ask(
      group,
      members,
      "020000000001",
      ask({ flags: ELIGIBLE | FRESH, departure: 9 }),
    );
  });
  assert.ok(answer);
  assert.deepEqual(answer.to, ["020000000001"]);
});
