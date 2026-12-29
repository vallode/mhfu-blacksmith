import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, mock, test } from "node:test";
import { deserialize, serialize } from "node:v8";
import { STATE_VERSION, type Parts } from "../src/handover.js";
import {
  ENTER,
  ENTER_SIZE,
  HEADER,
  HELLO,
  HELLO_SIZE,
  ID_LEN,
  KNOWN,
  LINKED,
  Linker,
  MemoryStore,
  NONCE_LEN,
  PROOF,
  PROOF_SIZE,
  packet,
} from "../src/link.js";
import { siphash24 } from "../src/siphash.js";
import {
  ELIGIBLE,
  KEEP_MS as ROUND_MS,
  Pacts,
  SEALED,
  VOTING,
  type PactAsk,
} from "../src/pacts.js";
import { FULL, Souls } from "../src/souls.js";
import { KEEP_MS, SAVE_MS, openStateFile, type Written } from "../src/state-file.js";

const dir = mkdtempSync(join(tmpdir(), "adhoc-state-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let files = 0;
const freshPath = () => join(dir, `state-${++files}.bin`);

const A = "020000000001";
const B = "020000000002";
const HALL = "WHST00002/MHP2Q000";
const members = [A, B].map((mac) => ({ mac, state: 5 }));
const ask = (over: Partial<PactAsk> = {}): PactAsk => ({
  quest: 1234,
  flags: ELIGIBLE,
  kinds: 0xff,
  votes: 0,
  departure: 7,
  ...over,
});
const phase = (packet: Uint8Array) => packet[HEADER + 2];
const seed = (packet: Uint8Array) => new DataView(packet.buffer).getUint32(HEADER + 4, true);
const whole = (packet: Uint8Array) => new DataView(packet.buffer).getInt32(HEADER + 4, true);

/** A server's parts, as server.ts makes them, on a clock the test turns. */
function server(clock: { now: number }, store = new MemoryStore()) {
  const pacts = new Pacts({ now: () => clock.now, random: () => 0xabcdef });
  const souls = new Souls();
  const linker = new Linker({
    store,
    now: () => clock.now,
    random: (n) => new Uint8Array(n).fill(7),
  });
  const parts: Parts = {
    pacts,
    souls,
    quests: undefined,
    linker,
    log: undefined,
    peers: undefined,
    tracker: undefined,
    monitor: undefined,
    releases: undefined,
    days: undefined,
    latency: undefined,
    records: undefined,
    servers: undefined,
    alerts: undefined,
  };
  return { pacts, souls, linker, parts };
}

/** Two hunters voting, the host's cards taken; Soullink 1000 down; a link waiting for its buttons. */
function busy(s: ReturnType<typeof server>) {
  s.pacts.ask(HALL, members, A, ask(), A);
  const voting = s.pacts.ask(HALL, members, B, ask(), A)!;
  assert.equal(phase(voting.packet), VOTING);
  s.pacts.ask(HALL, members, A, ask({ votes: 1 }), A);
  s.souls.ask(HALL, A, { seed: 99, sum: 0, faints: 0 });
  s.souls.ask(HALL, A, { seed: 99, sum: -1000, faints: 0 });
  return s.linker.start("discord-1", "Alice", "token")!;
}

test("saved and taken up by a cold start: the vote, the shared health and the waiting link go on", () => {
  const path = freshPath();
  const clock = { now: 1_000_000 };
  const before = server(clock);
  const { buttons } = busy(before);
  const logged: string[] = [];
  openStateFile({ path, parts: before.parts, now: () => clock.now }).save();

  clock.now += 5000;
  const after = server(clock);
  const file = openStateFile({
    path,
    parts: after.parts,
    now: () => clock.now,
    log: (l) => logged.push(l),
  });
  assert.deepEqual(file.load(), ["pacts", "souls", "linker"]);
  assert.deepEqual(logged, []);
  // The host seals: decided with the cards it had, on the round's seed.
  const decided = after.pacts.ask(HALL, members, A, ask({ votes: 1 | SEALED }), A)!;
  assert.equal(seed(decided.packet), 0xabcdef);
  assert.deepEqual(decided.to.sort(), [A, B]);
  // Soullink counts from where it was: another 500 down is 1500 off the whole.
  const soul = after.souls.ask(HALL, A, { seed: 99, sum: -1500, faints: 0 })!;
  assert.equal(whole(soul.to[0]!.packet), FULL - 1500);
  // The buttons still link.
  const { out: enter } = packet(ENTER, ENTER_SIZE);
  enter.set(buttons, HEADER);
  const linked = after.linker.packet({ mac: Uint8Array.of(2, 0, 0, 0, 0, 1) }, enter);
  assert.equal(linked.replies[0]![4], LINKED);
});

test("each part takes its state only while it matters: pacts for KEEP_MS, Soullink a minute, links 10 minutes", () => {
  const path = freshPath();
  const clock = { now: 1_000_000 };
  const s = server(clock);
  busy(s);
  openStateFile({ path, parts: s.parts, now: () => clock.now }).save();
  const at = clock.now;
  const taken = (age: number) => {
    clock.now = at + age;
    return openStateFile({ path, parts: server(clock).parts, now: () => clock.now }).load();
  };
  assert.deepEqual(taken(KEEP_MS.souls), ["pacts", "souls", "linker"]);
  assert.deepEqual(taken(KEEP_MS.souls + 1), ["pacts", "linker"]);
  assert.deepEqual(taken(ROUND_MS + 1), ["linker"]);
  assert.deepEqual(taken(KEEP_MS.linker + 1), []);
  assert.deepEqual(taken(-1), [], "written in the future: a clock gone back, not trusted");
});

test("a cold start with no file goes on with nothing, and says nothing", () => {
  const logged: string[] = [];
  const s = server({ now: 0 });
  const file = openStateFile({ path: freshPath(), parts: s.parts, log: (l) => logged.push(l) });
  assert.deepEqual(file.load(), []);
  assert.deepEqual(logged, []);
  assert.equal(s.pacts.size, 0);
});

test("a file this release can't read, or that isn't a state, is passed over, never a crash", () => {
  const cases: [string, Buffer][] = [
    ["garbage", Buffer.from("not v8 at all")],
    ["not an object", serialize(42)],
    ["another version", serialize({ version: STATE_VERSION + 1, at: 0, parts: {} })],
    ["no version", serialize({ at: 0, parts: {} })],
    ["no time", serialize({ version: STATE_VERSION, parts: {} })],
    ["no parts", serialize({ version: STATE_VERSION, at: 0 })],
  ];
  for (const [what, bytes] of cases) {
    const path = freshPath();
    writeFileSync(path, bytes);
    const logged: string[] = [];
    const s = server({ now: 0 });
    const file = openStateFile({ path, parts: s.parts, now: () => 0, log: (l) => logged.push(l) });
    assert.deepEqual(file.load(), [], what);
    assert.equal(logged.length, 1, what);
    assert.match(logged[0]!, /passed over/, what);
  }
});

test("a part whose state isn't its shape is passed over; the others are taken", () => {
  const path = freshPath();
  const clock = { now: 0 };
  const s = server(clock);
  busy(s);
  const written: Written = {
    version: STATE_VERSION,
    at: 0,
    parts: {
      pacts: { rounds: [] } as never,
      souls: s.souls.handOver(),
      linker: { waiting: new Map() } as never,
    },
  };
  writeFileSync(path, serialize(written));
  const logged: string[] = [];
  const file = openStateFile({
    path,
    parts: server(clock).parts,
    now: () => 0,
    log: (l) => logged.push(l),
  });
  assert.deepEqual(file.load(), ["souls"]);
  assert.deepEqual(logged, [
    `state ${path}: pacts passed over, not its shape`,
    `state ${path}: linker passed over, not its shape`,
  ]);
});

test("a part the server does without, or that throws taking its state, is passed over", () => {
  const path = freshPath();
  const clock = { now: 0 };
  const s = server(clock);
  busy(s);
  openStateFile({ path, parts: s.parts, now: () => 0 }).save();
  const logged: string[] = [];
  const parts: Parts = {
    ...server(clock).parts,
    linker: undefined,
    souls: {
      handOver: () => ({ halls: new Map() }),
      takeOver: () => {
        throw new Error("broken");
      },
    },
  };
  const file = openStateFile({ path, parts, now: () => 0, log: (l) => logged.push(l) });
  assert.deepEqual(file.load(), ["pacts"]);
  assert.deepEqual(logged, [`state ${path}: souls passed over, broken`]);
});

test("a server without a part saves none for it", () => {
  const path = freshPath();
  const s = server({ now: 0 });
  openStateFile({ path, parts: { ...s.parts, linker: undefined }, now: () => 0 }).save();
  const file = openStateFile({ path, parts: server({ now: 0 }).parts, now: () => 0 });
  assert.deepEqual(file.load(), ["pacts", "souls"]);
});

test("a write that fails is said once, until one works again", () => {
  const logged: string[] = [];
  const missing = join(dir, "no such dir", "state.bin");
  const file = openStateFile({
    path: missing,
    parts: server({ now: 0 }).parts,
    log: (l) => logged.push(l),
  });
  file.save();
  file.save();
  assert.equal(logged.length, 1);
  assert.match(logged[0]!, /no such dir/);
});

test("an idle server writes its empty state once, not again until something changes", () => {
  const path = freshPath();
  const s = server({ now: 0 });
  const file = openStateFile({ path, parts: s.parts, now: () => 0 });
  file.save();
  assert.equal(existsSync(path), true);
  rmSync(path);
  file.save();
  assert.equal(existsSync(path), false, "still empty: not written again");
  busy(s);
  file.save();
  assert.equal(existsSync(path), true, "something to keep");
});

test("started, it writes every SAVE_MS until stopped", async () => {
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const path = freshPath();
    const clock = { now: 0 };
    const s = server(clock);
    const file = openStateFile({ path, parts: s.parts, now: () => clock.now });
    file.start();
    assert.equal(existsSync(path), false);
    mock.timers.tick(SAVE_MS);
    await file.saveAsync();
    assert.equal(existsSync(path), true);
    busy(s);
    file.stop();
    mock.timers.tick(SAVE_MS * 3);
    const later = server(clock);
    openStateFile({ path, parts: later.parts, now: () => clock.now }).load();
    assert.equal(later.pacts.size, 0, "nothing written after stop");
    file.start();
    mock.timers.tick(SAVE_MS);
    await file.saveAsync();
    openStateFile({ path, parts: later.parts, now: () => clock.now }).load();
    assert.equal(later.pacts.size, 1);
  } finally {
    mock.timers.reset();
  }
});

/** A server's parts with one mutable number in its pact round, for async write tests. */
function numberedParts(initial: number) {
  let value = initial;
  const base = server({ now: 0 }).parts;
  const parts: Parts = {
    ...base,
    pacts: {
      handOver: () => ({ rounds: new Map([[1, value]]) }),
      takeOver: () => {},
    } as never,
    souls: undefined,
    linker: undefined,
  };
  return { parts, set: (next: number) => (value = next) };
}

function roundOf(path: string): number {
  const written = deserialize(readFileSync(path)) as Written;
  return (written.parts.pacts as unknown as { rounds: Map<number, number> }).rounds.get(1)!;
}

function noTempFiles(path: string): void {
  const names = readdirSync(dir).filter((n) => n.startsWith(basename(path)));
  assert.deepEqual(names, [basename(path)], "no temp file left behind");
}

test("the timer's async writes serialize and coalesce, leaving no temp files", async () => {
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const path = freshPath();
    const p = numberedParts(1);
    const file = openStateFile({ path, parts: p.parts, now: () => 0 });
    file.start();
    mock.timers.tick(SAVE_MS);
    p.set(2);
    mock.timers.tick(SAVE_MS);
    p.set(3);
    mock.timers.tick(SAVE_MS);
    await file.saveAsync();
    file.stop();
    assert.equal(roundOf(path), 3, "the last state written wins");
    noTempFiles(path);
  } finally {
    mock.timers.reset();
  }
});

test("a synchronous save supersedes an async write in flight without stale overwrite", async () => {
  const path = freshPath();
  const p = numberedParts(1);
  const file = openStateFile({ path, parts: p.parts, now: () => 0 });
  const pending = file.saveAsync();
  p.set(2);
  file.save();
  await pending;
  assert.equal(roundOf(path), 2);
  noTempFiles(path);
});

test("shutdown save keeps its snapshot even if parts are emptied while an async rename races", async () => {
  for (let trial = 0; trial < 80; trial++) {
    const path = freshPath();
    let rounds = new Map<number, number>([[1, 1]]);
    const base = server({ now: 0 }).parts;
    const parts: Parts = {
      ...base,
      pacts: {
        handOver: () => ({ rounds: new Map(rounds) }),
        takeOver: () => {},
      } as never,
      souls: undefined,
      linker: undefined,
    };
    const file = openStateFile({ path, parts, now: () => 0 });
    const pending = file.saveAsync();
    // Spread timing across the writeFile/rename window before shutdown's save() + empty + stop().
    if (trial % 4 !== 0) {
      await new Promise((r) => setImmediate(r));
    }
    rounds = new Map([[1, 2]]);
    file.save();
    rounds = new Map(); // simulates hub.closed() emptying rounds right after save()
    file.stop();
    await pending;
    assert.equal(roundOf(path), 2, `trial ${trial} must keep the shutdown snapshot, not empty`);
    noTempFiles(path);
  }
});

test("stop() supersedes an async write in flight", async () => {
  const path = freshPath();
  const p = numberedParts(1);
  const file = openStateFile({ path, parts: p.parts, now: () => 0 });
  const pending = file.saveAsync();
  file.stop();
  await pending;
  assert.equal(existsSync(path), false, "the superseded write never renamed");
  assert.deepEqual(
    readdirSync(dir).filter((n) => n.startsWith(basename(path))),
    [],
  );
});

test("settled() waits for an in-flight async write and resolves immediately when idle", async () => {
  const path = freshPath();
  const p = numberedParts(1);
  const file = openStateFile({ path, parts: p.parts, now: () => 0 });
  await file.settled();
  void file.saveAsync();
  p.set(2);
  file.save();
  file.stop();
  await file.settled();
  assert.equal(roundOf(path), 2);
  noTempFiles(path);
});

test("async write failures log once per failure streak and never reject", async () => {
  const logged: string[] = [];
  const missing = join(dir, "no such dir", "state.bin");
  const p = numberedParts(1);
  const file = openStateFile({
    path: missing,
    parts: p.parts,
    log: (line) => logged.push(line),
  });
  await file.saveAsync();
  await file.saveAsync();
  assert.equal(logged.length, 1);
  assert.match(logged[0]!, /no such dir/);
});

test("a challenge isn't saved: after a crash its proof is silence, and the next HELLO proves", () => {
  const path = freshPath();
  const clock = { now: 0 };
  const store = new MemoryStore();
  const key = Uint8Array.from({ length: 16 }, (_, k) => k + 1);
  const id = new Uint8Array(16).fill(1);
  store.put({
    id: Buffer.from(id).toString("hex"),
    key,
    discordId: "1",
    saveName: "Save",
    discordName: "Alice",
    linkedAt: 0,
    lastSeen: 0,
  });
  const from = { mac: Uint8Array.of(2, 0, 0, 0, 0, 1) };
  const s = server(clock, store);
  const { out: hello } = packet(HELLO, HELLO_SIZE);
  hello.set(id, HEADER);
  const nonce = s.linker.packet(from, hello).replies[0]!.slice(HEADER, HEADER + NONCE_LEN);
  assert.equal(s.linker.handOver().challenges?.size, 1, "a deploy still hands it over");
  openStateFile({ path, parts: s.parts, now: () => 0 }).save();
  const written = deserialize(readFileSync(path)) as Written;
  assert.equal("challenges" in written.parts.linker!, false);
  clock.now = 5000;
  const later = server(clock, store);
  const file = openStateFile({ path, parts: later.parts, now: () => clock.now });
  assert.deepEqual(file.load(), ["pacts", "souls", "linker"]);
  const message = new Uint8Array(NONCE_LEN + 6);
  message.set(nonce);
  message.set(from.mac, NONCE_LEN);
  const { out: proof } = packet(PROOF, PROOF_SIZE);
  proof.set(id, HEADER);
  proof.set(siphash24(key, message), HEADER + ID_LEN);
  assert.deepEqual(later.linker.packet(from, proof), { replies: [] });
  // The test's nonces are all the same, so the same proof answers the next challenge.
  later.linker.packet(from, hello);
  const answer = later.linker.packet(from, proof);
  assert.equal(answer.replies[0]![4], KNOWN);
  assert.equal(answer.hunter, Buffer.from(id).toString("hex"));
});
