import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { siphash24 } from "../src/siphash.js";
import { SqliteStore } from "../src/store.js";
import {
  Linker,
  MemoryStore,
  printableName,
  LINK_MAGIC,
  HEADER,
  HELLO,
  CHALLENGE,
  PROOF,
  KNOWN,
  FORGET,
  ENTER,
  LINKED,
  WRONG,
  ID_LEN,
  KEY_LEN,
  NONCE_LEN,
  TAG_LEN,
  NAME_CHARS,
  DISCORD_NAME_LEN,
  REST_LEN,
  SEQUENCE_LEN,
  SEQUENCE_MS,
  TRIES,
  TRIES_MS,
  RESENT_MS,
  ALL_TRIES,
  MAX_WAITING,
  addressKey,
  type HunterRow,
  type Sender,
} from "../src/link.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const bytesOf = (text: string) => Uint8Array.from(Buffer.from(text, "hex"));
const idOf = (byte: number) => Uint8Array.from({ length: ID_LEN }, (_, k) => (byte + k) & 0xff);
const mac = (n: number) => Uint8Array.of(0x02, 0, 0, 0, 0, n);
const id32 = (n: number) => n.toString(16).padStart(2, "0").repeat(16);

function row(id: string, overrides: Partial<HunterRow> = {}): HunterRow {
  return {
    id,
    key: Uint8Array.from({ length: KEY_LEN }, (_, k) => (k + 1) & 0xff),
    discordId: "1",
    saveName: "Save",
    discordName: "Alice",
    linkedAt: 0,
    lastSeen: 0,
    ...overrides,
  };
}

function packet(type: number, size: number): Uint8Array {
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, LINK_MAGIC, true);
  out[4] = type;
  return out;
}

function writeName(out: Uint8Array, at: number, name: string): void {
  for (let k = 0; k < Math.min(name.length, NAME_CHARS); k++) {
    const c = name.charCodeAt(k);
    out[at + 2 * k] = c & 0xff;
    out[at + 2 * k + 1] = c >>> 8;
  }
}

function hello(id: Uint8Array, name = "Hunter"): Uint8Array {
  const out = packet(HELLO, HEADER + ID_LEN + NAME_CHARS * 2);
  out.set(id, HEADER);
  writeName(out, HEADER + ID_LEN, name);
  return out;
}

function proof(id: Uint8Array, tag: Uint8Array): Uint8Array {
  const out = packet(PROOF, HEADER + ID_LEN + TAG_LEN);
  out.set(id, HEADER);
  out.set(tag, HEADER + ID_LEN);
  return out;
}

function enter(buttons: ArrayLike<number>, was?: Uint8Array, saveName = "Save"): Uint8Array {
  const out = packet(ENTER, HEADER + 8 + ID_LEN + NAME_CHARS * 2);
  out.set(Array.from(buttons).slice(0, SEQUENCE_LEN), HEADER);
  if (was) out.set(was, HEADER + 8);
  writeName(out, HEADER + 8 + ID_LEN, saveName);
  return out;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

/** Sequences for start() first, then unrelated bytes for IDs, keys and nonces. */
function makeRandom(sequences: number[][] = []) {
  let call = 0;
  return (n: number): Uint8Array => {
    if (n === SEQUENCE_LEN && sequences.length) return Uint8Array.from(sequences.shift()!);
    call++;
    return Uint8Array.from({ length: n }, (_, k) => (call * 53 + k * 17) & 0xff);
  };
}

/** A different wrong sequence for each `k`: one entered twice in a row is the game's copy (RESENT_MS). */
const wrongAt = (k: number) => [7, 7, 7, 7, 4 + ((k >> 2) & 3), 4 + (k & 3)];
const asciiAt = (bytes: Uint8Array, at: number, len: number) =>
  Buffer.from(bytes.subarray(at, at + len))
    .toString("latin1")
    .replace(/\0+$/, "");

test("start: eight d-pad directions, and a sequence that lasts 10 minutes", () => {
  const now = 1234;
  const store = new MemoryStore();
  const linker = new Linker({
    store,
    now: () => now,
    random: (n) => new Uint8Array(n).fill(0xff),
  });
  const { buttons, expiresAt } = linker.start("42", "Alice", "tok")!;
  assert.deepEqual(buttons, Array(SEQUENCE_LEN + REST_LEN).fill(7));
  assert.equal(expiresAt, now + SEQUENCE_MS);
});

test("start: any random byte becomes a d-pad direction, never a face button", () => {
  const store = new MemoryStore();
  const linker = new Linker({
    store,
    now: () => 0,
    random: makeRandom([[0, 1, 2, 3, 0x84, 0xfe]]),
  });
  assert.deepEqual(
    linker.start("42", "Alice", "tok")!.buttons.slice(0, SEQUENCE_LEN),
    [4, 5, 6, 7, 4, 6],
  );
});

test("start: the same account asking again replaces its waiting sequence", () => {
  const now = 0;
  const store = new MemoryStore();
  const linker = new Linker({
    store,
    now: () => now,
    random: makeRandom([
      [1, 2, 3, 4, 5, 6],
      [6, 5, 4, 3, 2, 1],
    ]),
  });
  const first = linker.start("42", "Alice", "tok")!;
  const second = linker.start("42", "Alice", "tok")!;
  assert.notDeepEqual(second.buttons, first.buttons);
  const from: Sender = { mac: mac(1) };
  // The old sequence is gone.
  assert.equal(linker.packet(from, enter(first.buttons)).replies[0]![4], WRONG);
  // The new one works.
  assert.equal(linker.packet(from, enter(second.buttons)).replies[0]![4], LINKED);
});

test("start: two accounts never get the same sequence, retrying on a collision", () => {
  const now = 0;
  const store = new MemoryStore();
  const seq = [5, 5, 5, 5, 5, 5];
  const other = [6, 6, 6, 6, 6, 6];
  const linker = new Linker({
    store,
    now: () => now,
    // The second account's first draw collides with the first account's.
    random: makeRandom([seq, seq, other]),
  });
  const first = linker.start("A", "Alice", "tok")!;
  const second = linker.start("B", "Bob", "tok")!;
  assert.deepEqual(first.buttons.slice(0, SEQUENCE_LEN), seq);
  assert.deepEqual(second.buttons.slice(0, SEQUENCE_LEN), other);
  assert.notDeepEqual(first.buttons, second.buttons);
  const answer = linker.packet({ mac: mac(1) }, enter(second.buttons));
  assert.equal(answer.replies[0]![4], LINKED);
  assert.equal(store.get(answer.hunter!)!.discordId, "B");
});

test("ENTER: a waiting sequence sends one LINKED, stores the row and tells Discord", () => {
  const now = 1000;
  const store = new MemoryStore();
  const events: Array<{ waiting: unknown; row: HunterRow }> = [];
  const linker = new Linker({
    store,
    now: () => now,
    random: makeRandom([[3, 4, 5, 6, 7, 0]]),
    linked: (waiting, made) => {
      events.push({ waiting, row: made });
    },
  });
  const { buttons, expiresAt } = linker.start("42", "Alice", "tok")!;
  const answer = linker.packet({ mac: mac(1) }, enter(buttons, undefined, "Al"));
  assert.equal(answer.replies.length, 1);
  const out = answer.replies[0]!;
  const view = new DataView(out.buffer, out.byteOffset, out.length);
  assert.equal(view.getUint32(0, true), LINK_MAGIC);
  assert.equal(out[4], LINKED);
  assert.equal(out.length, HEADER + ID_LEN + KEY_LEN + DISCORD_NAME_LEN);

  const [made] = store.byDiscord("42");
  assert.ok(made);
  assert.equal(answer.hunter, made.id);
  assert.deepEqual(out.subarray(8, 24), bytesOf(made.id));
  assert.deepEqual(out.subarray(24, 40), made.key);
  assert.equal(asciiAt(out, 40, DISCORD_NAME_LEN), "Alice");
  assert.equal(made.saveName, "Al");
  assert.equal(made.discordName, "Alice");
  assert.equal(made.discordId, "42");
  assert.equal(made.linkedAt, now);
  assert.equal(made.lastSeen, Math.floor(now / DAY_MS));

  assert.equal(events.length, 1);
  assert.deepEqual(events[0]!.waiting, {
    discordId: "42",
    discordName: "Alice",
    rest: buttons.slice(SEQUENCE_LEN).join(""),
    token: "tok",
    expiresAt,
  });
  assert.equal(events[0]!.row, made);
});

test("ENTER: a sequence links once; another player entering it after gets WRONG", () => {
  const store = new MemoryStore();
  const now = 0;
  let linked = 0;
  const linker = new Linker({
    store,
    now: () => now,
    random: makeRandom([[1, 0, 1, 0, 1, 0]]),
    linked: () => linked++,
  });
  const { buttons } = linker.start("42", "Alice", "tok")!;
  assert.equal(linker.packet({ mac: mac(1) }, enter(buttons)).replies[0]![4], LINKED);
  assert.equal(linker.packet({ mac: mac(2) }, enter(buttons)).replies[0]![4], WRONG);
  assert.equal(store.byDiscord("42").length, 1);
  assert.equal(linked, 1);
});

test("ENTER again by the same player: the same LINKED, no new row, no try spent", () => {
  const store = new MemoryStore();
  let linked = 0;
  const lines: string[] = [];
  const linker = new Linker({
    store,
    now: () => 0,
    random: makeRandom([[4, 5, 6, 7, 4, 5]]),
    linked: () => linked++,
    log: (line) => lines.push(line),
  });
  const { buttons } = linker.start("42", "Alice", "tok")!;
  const from: Sender = { mac: mac(1) };
  const first = linker.packet(from, enter(buttons));
  const again = linker.packet(from, enter(buttons));
  assert.deepEqual(again.replies, first.replies);
  assert.equal(again.hunter, first.hunter);
  assert.equal(store.byDiscord("42").length, 1);
  assert.equal(linked, 1, "Discord is told once");
  assert.ok(lines.includes("enter 020000000001: entered again, sent its LINKED again"));
  // No try was spent: a wrong entry still has all but one left.
  const wrong = linker.packet(from, enter([4, 4, 4, 4, 4, 4]));
  assert.deepEqual([...wrong.replies[0]!.subarray(HEADER, HEADER + 1)], [TRIES - 1]);
});

test("ENTER again: even locked out by wrong tries, the same player gets its LINKED", () => {
  const store = new MemoryStore();
  const linker = new Linker({ store, now: () => 0, random: makeRandom([[4, 5, 6, 7, 4, 5]]) });
  const { buttons } = linker.start("42", "Alice", "tok")!;
  const from: Sender = { mac: mac(1) };
  const first = linker.packet(from, enter(buttons));
  for (let k = 0; k < TRIES; k++) linker.packet(from, enter([4, 4, 4, 4, 4, 4]));
  assert.deepEqual(linker.packet(from, enter(buttons)).replies, first.replies);
});

test("ENTER again: WRONG once the link is gone, changed, or the sequence's time is up", () => {
  const setUp = () => {
    const store = new MemoryStore();
    let now = 0;
    const linker = new Linker({
      store,
      now: () => now,
      random: makeRandom([[4, 5, 6, 7, 4, 5]]),
    });
    const { buttons, expiresAt } = linker.start("42", "Alice", "tok")!;
    const from: Sender = { mac: mac(1) };
    const { hunter } = linker.packet(from, enter(buttons));
    const again = () => linker.packet(from, enter(buttons)).replies[0]![4];
    return { store, linker, hunter: hunter!, again, expire: () => (now = expiresAt) };
  };
  {
    const { store, hunter, again } = setUp();
    store.delete(hunter); // unlinked
    assert.equal(again(), WRONG);
  }
  {
    const { store, hunter, again } = setUp();
    store.put(row(hunter, { key: new Uint8Array(KEY_LEN).fill(9) }));
    assert.equal(again(), WRONG);
  }
  {
    const { again, expire } = setUp();
    expire();
    assert.equal(again(), WRONG);
  }
});

test("ENTER: a sequence waiting again for another account links it, not the last LINKED", () => {
  const store = new MemoryStore();
  const linker = new Linker({
    store,
    now: () => 0,
    random: makeRandom([
      [4, 5, 6, 7, 4, 5],
      [4, 5, 6, 7, 4, 5],
    ]),
  });
  const from: Sender = { mac: mac(1) };
  const { buttons } = linker.start("42", "Alice", "tok")!;
  const first = linker.packet(from, enter(buttons, undefined, "One"));
  const again = linker.start("43", "Bob", "tok2")!.buttons;
  assert.deepEqual(again.slice(0, SEQUENCE_LEN), buttons.slice(0, SEQUENCE_LEN));
  const second = linker.packet(from, enter(buttons, undefined, "Two"));
  assert.equal(second.replies[0]![4], LINKED);
  assert.notEqual(second.hunter, first.hunter);
  assert.equal(store.byDiscord("43").length, 1);
});

test("WRONG: the game's copies of one wrong entry cost one try, until RESENT_MS has passed", () => {
  const store = new MemoryStore();
  let now = 0;
  const linker = new Linker({ store, now: () => now });
  const tries = (from: Sender, buttons: number[]) =>
    linker.packet(from, enter(buttons)).replies[0]![HEADER];
  const a: Sender = { mac: mac(1) };
  const b: Sender = { mac: mac(2) };
  assert.equal(tries(a, [4, 4, 4, 4, 4, 4]), TRIES - 1);
  now += 2000;
  assert.equal(tries(a, [4, 4, 4, 4, 4, 4]), TRIES - 1, "a copy is answered as the first");
  assert.equal(tries(b, [4, 4, 4, 4, 4, 4]), TRIES - 1, "another player's isn't a copy");
  assert.equal(tries(a, [5, 5, 5, 5, 5, 5]), TRIES - 2, "another sequence isn't");
  assert.equal(tries(a, [4, 4, 4, 4, 4, 4]), TRIES - 3, "nor one after another sequence");
  now += RESENT_MS;
  assert.equal(tries(a, [4, 4, 4, 4, 4, 4]), TRIES - 4, "nor one entered again later");
  const next = new Linker({ store, now: () => now });
  next.takeOver(linker.handOver());
  assert.equal(next.packet(a, enter([4, 4, 4, 4, 4, 4])).replies[0]![HEADER], TRIES - 4);
});

test("ENTER again: kept across a handover, and a state from before it is taken over", () => {
  const store = new MemoryStore();
  const linker = new Linker({ store, now: () => 0, random: makeRandom([[4, 5, 6, 7, 4, 5]]) });
  const { buttons } = linker.start("42", "Alice", "tok")!;
  const from: Sender = { mac: mac(1) };
  const first = linker.packet(from, enter(buttons));
  const next = new Linker({ store, now: () => 0 });
  next.takeOver(linker.handOver());
  assert.deepEqual(next.packet(from, enter(buttons)).replies, first.replies);

  const { entered: _, ...older } = linker.handOver();
  const fromOlder = new Linker({ store, now: () => 0 });
  fromOlder.takeOver(older);
  assert.equal(fromOlder.packet(from, enter(buttons)).replies[0]![4], WRONG);
});

test("ENTER: an expired sequence gets WRONG", () => {
  const store = new MemoryStore();
  let now = 0;
  const linker = new Linker({
    store,
    now: () => now,
    random: makeRandom([[0, 0, 0, 0, 0, 0]]),
  });
  const { buttons, expiresAt } = linker.start("42", "Alice", "tok")!;
  now = expiresAt;
  const answer = linker.packet({ mac: mac(1) }, enter(buttons));
  assert.equal(answer.replies[0]![4], WRONG);
  assert.equal(store.byDiscord("42").length, 0);
});

test("WRONG: tries left counts down per player", () => {
  const store = new MemoryStore();
  const now = 0;
  const linker = new Linker({ store, now: () => now, random: makeRandom() });
  const from: Sender = { mac: mac(1), addr: "10.0.0.1" };
  const left = [];
  for (let k = 0; k < 5; k++) {
    const answer = linker.packet(from, enter(wrongAt(k)));
    assert.equal(answer.replies[0]![4], WRONG);
    left.push(answer.replies[0]![HEADER]);
  }
  assert.deepEqual(left, [4, 3, 2, 1, 0]);
  // Already locked: still WRONG, still 0.
  assert.equal(linker.packet(from, enter(wrongAt(5))).replies[0]![HEADER], 0);
});

test("WRONG: two MACs on one address share the address count", () => {
  const store = new MemoryStore();
  const now = 0;
  const linker = new Linker({ store, now: () => now, random: makeRandom() });
  let k = 0;
  const left = (from: Sender) => linker.packet(from, enter(wrongAt(k++))).replies[0]![HEADER];
  const a: Sender = { mac: mac(1), addr: "10.0.0.1" };
  const b: Sender = { mac: mac(2), addr: "10.0.0.1" };
  const c: Sender = { mac: mac(3), addr: "10.0.0.2" };
  assert.equal(left(a), 4); // a: 1, address: 1
  assert.equal(left(b), 3); // b: 1, address: 2
  assert.equal(left(a), 2); // a: 2, address: 3
  assert.equal(left(c), 4); // another address starts over
});

test("WRONG: five bad entries lock out even a correct sequence, until the count resets", () => {
  const store = new MemoryStore();
  let now = 0;
  const first = [5, 5, 5, 5, 5, 5];
  const second = [6, 6, 6, 6, 6, 6];
  const linker = new Linker({
    store,
    now: () => now,
    random: makeRandom([first, second]),
  });
  const from: Sender = { mac: mac(1), addr: "10.0.0.1" };
  linker.start("A", "Alice", "tok")!;
  for (let k = 0; k < 5; k++) linker.packet(from, enter(wrongAt(k)));
  const blocked = linker.packet(from, enter(first));
  assert.equal(blocked.replies[0]![4], WRONG);
  assert.equal(blocked.replies[0]![HEADER], 0);
  assert.equal(store.rows.size, 0);

  // Ten minutes later the counts are gone, and a fresh sequence works.
  now = TRIES_MS;
  linker.start("A", "Alice", "tok")!;
  assert.equal(linker.packet(from, enter(wrongAt(0))).replies[0]![HEADER], 4);
  assert.equal(linker.packet(from, enter(second)).replies[0]![4], LINKED);
});

test("ENTER: a button value of 8 or more never matches", () => {
  const store = new MemoryStore();
  const now = 0;
  const linker = new Linker({
    store,
    now: () => now,
    random: makeRandom([[0, 1, 2, 3, 4, 5]]),
  });
  const { buttons } = linker.start("42", "Alice", "tok")!;
  const changed = [...buttons];
  changed[SEQUENCE_LEN - 1] = 8;
  const answer = linker.packet({ mac: mac(1) }, enter(changed));
  assert.equal(answer.replies[0]![4], WRONG);
  assert.equal(store.rows.size, 0);
});

test("ENTER: a linked hunter's old row is deleted, but a zero ID deletes nothing", () => {
  const store = new MemoryStore();
  const now = 0;
  const keep = row(id32(0x0a), { discordId: "other", saveName: "Keep" });
  const old = row(id32(0x0b), { discordId: "other", saveName: "Old" });
  store.put(keep);
  const linker = new Linker({
    store,
    now: () => now,
    random: makeRandom([
      [1, 1, 1, 1, 1, 1],
      [2, 2, 2, 2, 2, 2],
    ]),
  });
  const from: Sender = { mac: mac(1) };

  const first = linker.start("42", "Alice", "tok")!;
  linker.packet(from, enter(first.buttons, undefined, "New"));
  assert.ok(store.get(keep.id), "a zero hunter ID deletes nothing");

  store.put(old);
  const second = linker.start("42", "Alice", "tok")!;
  // Proven to be that hunter: only then is another account's its own to move.
  linker.packet({ ...from, hunter: old.id }, enter(second.buttons, bytesOf(old.id), "Another"));
  assert.equal(store.get(old.id), undefined);
  assert.ok(store.get(keep.id));
});

test("ENTER: the same save name from one account replaces its row, another name keeps both", () => {
  const store = new MemoryStore();
  const now = 0;
  const linker = new Linker({
    store,
    now: () => now,
    random: makeRandom([
      [1, 1, 1, 1, 1, 1],
      [2, 2, 2, 2, 2, 2],
      [3, 3, 3, 3, 3, 3],
    ]),
  });
  const from: Sender = { mac: mac(1) };

  const a = linker.start("42", "Alice", "tok")!;
  linker.packet(from, enter(a.buttons, undefined, "Alpha"));
  const [first] = store.byDiscord("42");
  assert.ok(first);

  const b = linker.start("42", "Alice", "tok")!;
  linker.packet(from, enter(b.buttons, undefined, "Alpha"));
  let rows = store.byDiscord("42");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.saveName, "Alpha");
  assert.notEqual(rows[0]!.id, first.id);
  assert.equal(store.get(first.id), undefined);

  const c = linker.start("42", "Alice", "tok")!;
  linker.packet(from, enter(c.buttons, undefined, "Beta"));
  rows = store.byDiscord("42");
  assert.deepEqual(
    rows.map((r) => r.saveName),
    ["Alpha", "Beta"],
  );
});

test("HELLO: zero is silence, unknown is FORGET, known is CHALLENGE", () => {
  const store = new MemoryStore();
  const known = row(id32(0x11));
  store.put(known);
  const nonce = Uint8Array.from({ length: NONCE_LEN }, (_, k) => 0xa0 + k);
  const linker = new Linker({
    store,
    now: () => 0,
    random: (n) => (n === NONCE_LEN ? nonce : new Uint8Array(n)),
  });
  const from: Sender = { mac: mac(1) };

  assert.deepEqual(linker.packet(from, hello(new Uint8Array(ID_LEN))), { replies: [] });

  const unknown = idOf(0x40);
  const forget = linker.packet(from, hello(unknown));
  assert.equal(forget.replies.length, 1);
  assert.equal(forget.replies[0]![4], FORGET);
  assert.deepEqual(forget.replies[0]!.subarray(HEADER, HEADER + ID_LEN), unknown);

  const challenge = linker.packet(from, hello(bytesOf(known.id)));
  assert.equal(challenge.replies.length, 1);
  const out = challenge.replies[0]!;
  assert.equal(out[4], CHALLENGE);
  assert.equal(out.length, HEADER + NONCE_LEN);
  assert.deepEqual(out.subarray(HEADER, HEADER + NONCE_LEN), nonce);
});

test("PROOF: the right tag gets KNOWN, the name, the hunter and a new lastSeen", () => {
  const store = new MemoryStore();
  const id = id32(0x22);
  const key = Uint8Array.from({ length: KEY_LEN }, (_, k) => k + 1);
  store.put(row(id, { key, discordName: "Alice" }));
  const now = 3 * DAY_MS + 5;
  const nonce = Uint8Array.from({ length: NONCE_LEN }, (_, k) => 0x20 + k);
  const linker = new Linker({
    store,
    now: () => now,
    random: (n) => (n === NONCE_LEN ? nonce : new Uint8Array(n)),
  });
  const from: Sender = { mac: mac(1) };
  const idBytes = bytesOf(id);
  assert.equal(linker.packet(from, hello(idBytes)).replies[0]![4], CHALLENGE);

  const tag = siphash24(key, concat(nonce, from.mac));
  const answer = linker.packet(from, proof(idBytes, tag));
  assert.equal(answer.replies.length, 1);
  const known = answer.replies[0]!;
  assert.equal(known[4], KNOWN);
  assert.equal(asciiAt(known, HEADER, DISCORD_NAME_LEN), "Alice");
  assert.equal(answer.hunter, id);
  assert.equal(store.get(id)!.lastSeen, 3);

  // A challenge is good for one proof only.
  assert.deepEqual(linker.packet(from, proof(idBytes, tag)), { replies: [] });
});

test("PROOF: a wrong tag, the wrong hunter, no challenge, an old challenge or another MAC is silence", () => {
  const store = new MemoryStore();
  const id = id32(0x33);
  const other = id32(0x44);
  const key = Uint8Array.from({ length: KEY_LEN }, (_, k) => k + 1);
  const key2 = Uint8Array.from({ length: KEY_LEN }, (_, k) => k + 100);
  store.put(row(id, { key }));
  store.put(row(other, { key: key2 }));
  let now = 0;
  const nonce = Uint8Array.from({ length: NONCE_LEN }, (_, k) => 0x30 + k);
  const linker = new Linker({
    store,
    now: () => now,
    random: (n) => (n === NONCE_LEN ? nonce : new Uint8Array(n)),
  });
  const from: Sender = { mac: mac(1) };
  const idBytes = bytesOf(id);

  // No challenge first.
  assert.deepEqual(linker.packet(from, proof(idBytes, new Uint8Array(TAG_LEN))), { replies: [] });

  // Wrong tag.
  linker.packet(from, hello(idBytes));
  const bad = siphash24(new Uint8Array(KEY_LEN).fill(9), concat(nonce, from.mac));
  assert.deepEqual(linker.packet(from, proof(idBytes, bad)), { replies: [] });

  // The wrong hunter ID.
  linker.packet(from, hello(idBytes));
  const forOther = siphash24(key2, concat(nonce, from.mac));
  assert.deepEqual(linker.packet(from, proof(bytesOf(other), forOther)), { replies: [] });

  // A challenge older than 30 seconds.
  now = 0;
  linker.packet(from, hello(idBytes));
  now = 30_001;
  const good = siphash24(key, concat(nonce, from.mac));
  assert.deepEqual(linker.packet(from, proof(idBytes, good)), { replies: [] });

  // A proof from another MAC than the HELLO.
  now = 0;
  linker.packet(from, hello(idBytes));
  const elsewhere: Sender = { mac: mac(2) };
  const tag = siphash24(key, concat(nonce, elsewhere.mac));
  assert.deepEqual(linker.packet(elsewhere, proof(idBytes, tag)), { replies: [] });

  // A row deleted between the challenge and the proof.
  const gone = id32(0x66);
  store.put(row(gone, { key }));
  linker.packet(from, hello(bytesOf(gone)));
  store.delete(gone);
  const goneTag = siphash24(key, concat(nonce, from.mac));
  assert.deepEqual(linker.packet(from, proof(bytesOf(gone), goneTag)), { replies: [] });
});

test("HELLO again (the disc's next, its proof or KNOWN lost): a new challenge, and the proof for the old one is silence", () => {
  const store = new MemoryStore();
  const id = id32(0x55);
  const key = Uint8Array.from({ length: KEY_LEN }, (_, k) => k + 1);
  store.put(row(id, { key }));
  let n = 0;
  const nonces = () => Uint8Array.from({ length: NONCE_LEN }, (_, k) => (n * 31 + k) & 0xff);
  const linker = new Linker({
    store,
    now: () => 0,
    random: (len) => (len === NONCE_LEN ? (n++, nonces()) : new Uint8Array(len)),
  });
  const from: Sender = { mac: mac(1) };
  const idBytes = bytesOf(id);
  /** A HELLO's challenge: its nonce. */
  const challenge = () =>
    linker.packet(from, hello(idBytes)).replies[0]!.slice(HEADER, HEADER + NONCE_LEN);
  const first = challenge();
  const second = challenge();
  assert.notDeepEqual(first, second, "each HELLO its own nonce");
  const stale = siphash24(key, concat(first, from.mac));
  assert.deepEqual(linker.packet(from, proof(idBytes, stale)), { replies: [] });
  // The stale proof used the challenge up: the disc's next HELLO, 10 s on, proves.
  const third = challenge();
  const answer = linker.packet(from, proof(idBytes, siphash24(key, concat(third, from.mac))));
  assert.equal(answer.replies[0]![4], KNOWN);
  assert.equal(answer.hunter, id);
  // Proven again later in the session (a HELLO after KNOWN was lost): KNOWN again, the same hunter.
  const fourth = challenge();
  const again = linker.packet(from, proof(idBytes, siphash24(key, concat(fourth, from.mac))));
  assert.equal(again.hunter, id);
});

test("a server restarted between the challenge and the proof: the proof is silence, the next HELLO proves", () => {
  const store = new MemoryStore();
  const id = id32(0x56);
  const key = Uint8Array.from({ length: KEY_LEN }, (_, k) => k + 1);
  store.put(row(id, { key }));
  const nonce = Uint8Array.from({ length: NONCE_LEN }, (_, k) => 0x40 + k);
  const make = () =>
    new Linker({
      store,
      now: () => 0,
      random: (len) => (len === NONCE_LEN ? nonce : new Uint8Array(len)),
    });
  const from: Sender = { mac: mac(1) };
  const idBytes = bytesOf(id);
  make().packet(from, hello(idBytes));
  const restarted = make();
  const tag = siphash24(key, concat(nonce, from.mac));
  assert.deepEqual(restarted.packet(from, proof(idBytes, tag)), { replies: [] });
  restarted.packet(from, hello(idBytes));
  assert.equal(restarted.packet(from, proof(idBytes, tag)).hunter, id);
});

test("packets that are too short, have the wrong magic or an unknown type are ignored", () => {
  const store = new MemoryStore();
  const id = id32(0x55);
  store.put(row(id));
  const linker = new Linker({ store, now: () => 0, random: (n) => new Uint8Array(n) });
  const from: Sender = { mac: mac(1) };
  const idBytes = bytesOf(id);

  assert.deepEqual(linker.packet(from, new Uint8Array(4)), { replies: [] });
  assert.deepEqual(linker.packet(from, packet(HELLO, HEADER)), { replies: [] });
  assert.deepEqual(linker.packet(from, packet(PROOF, HEADER)), { replies: [] });
  assert.deepEqual(linker.packet(from, packet(ENTER, HEADER)), { replies: [] });

  const wrongMagic = hello(idBytes);
  wrongMagic[0] = wrongMagic[0]! ^ 0xff;
  assert.deepEqual(linker.packet(from, wrongMagic), { replies: [] });

  assert.deepEqual(linker.packet(from, packet(99, HEADER)), { replies: [] });
});

test("unlink: only the account's own hunter goes, and hunters lists the account's rows", () => {
  const store = new MemoryStore();
  const a1 = row(id32(0x61), { discordId: "A", linkedAt: 1 });
  const a2 = row(id32(0x62), { discordId: "A", linkedAt: 2 });
  const b1 = row(id32(0x63), { discordId: "B", linkedAt: 3 });
  store.put(a1);
  store.put(a2);
  store.put(b1);
  const linker = new Linker({ store, now: () => 0, random: (n) => new Uint8Array(n) });

  assert.equal(linker.unlink("A", b1.id), false);
  assert.equal(linker.unlink("A", "missing"), false);
  assert.equal(linker.unlink("A", a1.id), true);
  assert.equal(linker.unlink("A", a1.id), false);

  assert.deepEqual(
    linker.hunters("A").map((r) => r.id),
    [a2.id],
  );
  assert.deepEqual(
    linker.hunters("B").map((r) => r.id),
    [b1.id],
  );
});

test("live roles choice: kept by a relink, forgotten with an account's last hunter", () => {
  const store = new MemoryStore();
  const linker = new Linker({
    store,
    now: () => 0,
    random: makeRandom([
      [1, 1, 1, 1, 1, 1],
      [2, 2, 2, 2, 2, 2],
      [3, 3, 3, 3, 3, 3],
      [4, 4, 4, 4, 4, 4],
    ]),
  });
  const from: Sender = { mac: mac(1) };
  const link = (discordId: string, saveName: string, was?: string) =>
    linker.packet(
      { ...from, hunter: was },
      enter(linker.start(discordId, "N", "tok")!.buttons, was ? bytesOf(was) : undefined, saveName),
    );

  link("42", "Alpha");
  store.setPresence("42", false);
  // The same save again: the old row goes before the new one, the choice stays.
  link("42", "Alpha");
  assert.equal(store.presence("42"), false);
  // A second hunter, then unlinking one of two: still kept.
  link("42", "Beta");
  const [alpha, beta] = store.byDiscord("42");
  assert.equal(linker.unlink("42", alpha!.id), true);
  assert.equal(store.presence("42"), false);
  // A hunter moving to another account was this one's last: forgotten.
  link("7", "Beta", beta!.id);
  assert.equal(store.byDiscord("42").length, 0);
  assert.equal(store.presence("42"), true);
});

test("unlink: the account's last hunter forgets its choices, another doesn't", () => {
  const store = new MemoryStore();
  store.put(row(id32(0x61), { discordId: "A" }));
  store.put(row(id32(0x62), { discordId: "A" }));
  store.setPresence("A", false);
  const linker = new Linker({ store, now: () => 0, random: (n) => new Uint8Array(n) });
  linker.unlink("A", id32(0x61));
  assert.equal(store.presence("A"), false);
  linker.unlink("A", id32(0x62));
  assert.equal(store.presence("A"), true);
});

test("printableName: ASCII only, no ~, one space, 31 characters, else a fallback", () => {
  assert.equal(printableName("Alpha"), "Alpha");
  assert.equal(printableName("Café ☕"), "Cafe");
  assert.equal(printableName("A~B"), "AB");
  assert.equal(printableName("  A   B  "), "A B");
  assert.equal(printableName("x".repeat(40)), "x".repeat(31));
  assert.equal(printableName("日本語"), "your account");
  assert.equal(printableName("~~~"), "your account");
  assert.equal(printableName(""), "your account");
});

test("addressKey: IPv4 as it is, IPv4-mapped unwrapped, IPv6 by its /64", () => {
  assert.equal(addressKey("203.0.113.7"), "203.0.113.7");
  assert.equal(addressKey("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(addressKey("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2::/64");
  assert.equal(addressKey("2001:0db8:0001:0002:ffff::1"), "2001:db8:1:2::/64");
  assert.equal(addressKey("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(addressKey("2001:db8:1:2::"), "2001:db8:1:2::/64");
  assert.equal(addressKey("::1"), "0:0:0:0::/64");
  assert.equal(addressKey("fe80::1%eth0"), "fe80:0:0:0::/64");
});

test("WRONG: addresses in one IPv6 /64 share the address count", () => {
  const store = new MemoryStore();
  const linker = new Linker({ store, now: () => 0, random: makeRandom() });
  let k = 0;
  const left = (from: Sender) => linker.packet(from, enter(wrongAt(k++))).replies[0]![HEADER];
  const a: Sender = { mac: mac(1), addr: "2001:db8:1:2::a" };
  const b: Sender = { mac: mac(2), addr: "2001:db8:1:2:ffff::1" };
  const c: Sender = { mac: mac(3), addr: "2001:db8:1:3::a" };
  assert.equal(left(a), 4); // a: 1, its /64: 1
  assert.equal(left(b), 3); // b: 1, the same /64: 2
  assert.equal(left(c), 4); // the next /64 starts over
});

test("WRONG: fifty wrong entries from anyone lock everyone out, even a correct sequence, until the window ends", () => {
  const store = new MemoryStore();
  let now = 0;
  const first = [5, 5, 5, 5, 5, 5];
  const second = [6, 6, 6, 6, 6, 6];
  const linker = new Linker({ store, now: () => now, random: makeRandom([first, second]) });
  linker.start("A", "Alice", "tok")!;
  const wrong = [7, 7, 7, 7, 7, 7];
  for (let k = 0; k < ALL_TRIES; k++)
    linker.packet({ mac: mac(k), addr: `10.0.${k}.1` }, enter(wrong));
  const fresh: Sender = { mac: mac(200), addr: "10.9.9.9" };
  const blocked = linker.packet(fresh, enter(first));
  assert.equal(blocked.replies[0]![4], WRONG);
  assert.equal(blocked.replies[0]![HEADER], 0);
  assert.equal(store.rows.size, 0);

  now = TRIES_MS;
  linker.start("A", "Alice", "tok")!;
  assert.equal(linker.packet(fresh, enter(second)).replies[0]![4], LINKED);
});

test("ENTER: eight buttons have to be right to the last; an older disc's six do as they are", () => {
  const store = new MemoryStore();
  const linker = new Linker({ store, now: () => 0 });
  const from = (n: number): Sender => ({ mac: mac(n), addr: `10.0.0.${n}` });
  const all = (buttons: number[]) => {
    const out = enter(buttons);
    out.set(buttons, HEADER);
    return out;
  };
  const { buttons } = linker.start("A", "Alice", "tok")!;
  assert.equal(buttons.length, SEQUENCE_LEN + REST_LEN);
  const off = [...buttons.slice(0, -1), 4 + ((buttons.at(-1)! - 3) % 4)];
  assert.equal(linker.packet(from(1), all(off)).replies[0]![4], WRONG);
  const linked = linker.packet(from(1), all(buttons)).replies[0]!;
  assert.equal(linked[4], LINKED);
  assert.deepEqual(linker.packet(from(1), all(buttons)).replies[0], linked);
  const old = linker.start("B", "Bob", "tok")!.buttons;
  assert.equal(linker.packet(from(2), enter(old)).replies[0]![4], LINKED);
});

test("WRONG: whoever uses up everyone's tries of six buttons locks out no disc that enters eight", () => {
  const linker = new Linker({ store: new MemoryStore(), now: () => 0 });
  for (let k = 0; k < ALL_TRIES; k++)
    linker.packet({ mac: mac(k), addr: `10.0.${k}.1` }, enter([0, 0, 0, 0, 0, 0]));
  const { buttons } = linker.start("A", "Alice", "tok")!;
  const from: Sender = { mac: mac(200), addr: "10.9.9.9" };
  assert.equal(linker.packet(from, enter(buttons)).replies[0]![4], WRONG);
  const whole = enter(buttons);
  whole.set(buttons, HEADER);
  assert.equal(linker.packet(from, whole).replies[0]![4], LINKED);
});

test("start: refuses past MAX_WAITING, but an account asking again still gets one", () => {
  const store = new MemoryStore();
  let now = 0;
  const linker = new Linker({ store, now: () => now });
  for (let k = 0; k < MAX_WAITING; k++) assert.ok(linker.start(String(k), "H", "tok"));
  assert.equal(linker.start("new", "New", "tok"), undefined);
  // Its own replaces its old one, so the count doesn't grow.
  assert.ok(linker.start("0", "H", "tok"));
  assert.equal(linker.start("new", "New", "tok"), undefined);
  // Once they expire there's room again.
  now = SEQUENCE_MS;
  assert.ok(linker.start("new", "New", "tok"));
});

test("replaced: told of a relinked save's old ID, a moved hunter's, and an unlink", () => {
  const store = new MemoryStore();
  const seen: [string, string | undefined][] = [];
  const linker = new Linker({
    store,
    now: () => 0,
    random: makeRandom([
      [4, 4, 4, 4, 4, 4],
      [5, 5, 5, 5, 5, 5],
      [6, 6, 6, 6, 6, 6],
    ]),
    replaced: (from, to) => seen.push([from, to]),
  });
  const from: Sender = { mac: mac(1) };

  linker.packet(from, enter(linker.start("42", "Alice", "tok")!.buttons, undefined, "Alpha"));
  const first = store.byDiscord("42")[0]!;
  assert.deepEqual(seen, []);

  // The same save name again from the same account: the old ID is replaced.
  linker.packet(from, enter(linker.start("42", "Alice", "tok")!.buttons, undefined, "Alpha"));
  const second = store.byDiscord("42")[0]!;
  assert.deepEqual(seen, [[first.id, second.id]]);

  // The hunter, proven, moves to another account, sending the ID it had.
  linker.packet(
    { ...from, hunter: second.id },
    enter(linker.start("77", "Bob", "tok")!.buttons, bytesOf(second.id), "Alpha"),
  );
  const third = store.byDiscord("77")[0]!;
  assert.deepEqual(seen.at(-1), [second.id, third.id]);

  assert.equal(linker.unlink("42", third.id), false); // not theirs: nothing told
  assert.equal(seen.length, 2);
  assert.equal(linker.unlink("77", third.id), true);
  assert.deepEqual(seen.at(-1), [third.id, undefined]);
});

test("a type the linker doesn't speak goes to `other`, with who sent it", () => {
  const store = new MemoryStore();
  const got: Sender[] = [];
  const reply = new Uint8Array([1]);
  const linker = new Linker({
    store,
    other: (sender) => {
      got.push(sender);
      return { replies: [reply] };
    },
  });
  const from: Sender = { mac: mac(1), hunter: id32(3) };
  assert.deepEqual(linker.packet(from, packet(99, HEADER + 4)), { replies: [reply] });
  assert.deepEqual(got, [from]);
  // Without one, silence.
  assert.deepEqual(new Linker({ store }).packet(from, packet(99, HEADER + 4)), { replies: [] });
});

// The log.

test("log: each link asked for, in place of the last, refused past MAX_WAITING and expired", () => {
  const lines: string[] = [];
  const store = new MemoryStore();
  let now = 0;
  const linker = new Linker({ store, now: () => now, log: (l) => lines.push(l) });

  assert.ok(linker.start("42", "Alice", "tok"));
  assert.ok(lines.some((l) => l === 'link asked by "Alice"'));
  // The same account asking again: its last sequence goes.
  assert.ok(linker.start("42", "Alice", "tok"));
  assert.ok(lines.some((l) => l === 'link asked by "Alice" (in place of their last)'));

  for (let k = 0; k < MAX_WAITING - 1; k++) assert.ok(linker.start(`h${k}`, "H", "tok"));
  assert.equal(linker.start("new", "New", "tok"), undefined); // MAX_WAITING already waiting
  assert.ok(lines.some((l) => l === `link for "New" refused: ${MAX_WAITING} already waiting`));

  // A sequence past its time goes, and says so the next time expire() runs.
  now = SEQUENCE_MS;
  assert.ok(linker.start("later", "Late", "tok"));
  assert.ok(lines.some((l) => l === 'link for "H" expired, never entered'));
});

test("log: enter says no link waits (with bad buttons), linked and replacing", () => {
  const lines: string[] = [];
  const store = new MemoryStore();
  const now = 0;
  const linker = new Linker({
    store,
    now: () => now,
    random: makeRandom([
      [1, 2, 3, 4, 5, 6],
      [6, 5, 4, 3, 2, 1],
    ]),
    log: (l) => lines.push(l),
  });

  // A sequence no link waits for; the second also fails its button range.
  linker.packet({ mac: mac(2) }, enter([4, 4, 4, 4, 4, 4]));
  assert.ok(
    lines.some((l) => l === "enter 020000000002: no link waits for that sequence (4 tries left)"),
  );
  linker.packet({ mac: mac(2) }, enter([8, 4, 4, 4, 4, 4]));
  assert.ok(
    lines.some(
      (l) =>
        l === "enter 020000000002: no link waits for that sequence (3 tries left), bad buttons",
    ),
  );

  const from: Sender = { mac: mac(1) };
  const first = linker.start("42", "Alice", "tok")!;
  assert.equal(
    linker.packet(from, enter(first.buttons, undefined, "Alpha")).replies[0]![4],
    LINKED,
  );
  assert.ok(lines.some((l) => l === 'enter 020000000001: linked "Alpha" to "Alice"'));

  // The same account and save again: the old row is replaced.
  const second = linker.start("42", "Alice", "tok")!;
  assert.equal(
    linker.packet(from, enter(second.buttons, undefined, "Alpha")).replies[0]![4],
    LINKED,
  );
  assert.ok(lines.some((l) => l === 'enter 020000000001: linked "Alpha" to "Alice", replacing 1'));
});

test("log: enter says it is locked out after too many wrong tries", () => {
  const lines: string[] = [];
  const store = new MemoryStore();
  const linker = new Linker({
    store,
    now: () => 0,
    random: makeRandom(),
    log: (l) => lines.push(l),
  });
  const from: Sender = { mac: mac(1) };
  for (let k = 0; k <= TRIES; k++) linker.packet(from, enter(wrongAt(k)));
  assert.ok(lines.some((l) => l === "enter 020000000001: locked out, too many wrong tries"));
});

test("log: hello says an unknown hunter was sent FORGET, and each proof's failure and success", () => {
  const lines: string[] = [];
  const store = new MemoryStore();
  const id = id32(0x22);
  const other = id32(0x44);
  const key = Uint8Array.from({ length: KEY_LEN }, (_, k) => k + 1);
  store.put(row(id, { key, discordName: "Alice" }));
  store.put(row(other));
  let now = 0;
  const nonce = Uint8Array.from({ length: NONCE_LEN }, (_, k) => 0x20 + k);
  const linker = new Linker({
    store,
    now: () => now,
    random: (n) => (n === NONCE_LEN ? nonce : new Uint8Array(n)),
    log: (l) => lines.push(l),
  });
  const from: Sender = { mac: mac(1) };
  const who = "020000000001";
  const idBytes = bytesOf(id);
  const head = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex").slice(0, 8);
  const tag = (k: Uint8Array) => siphash24(k, concat(nonce, from.mac));

  // A hunter that was never linked gets FORGET.
  const unknown = idOf(0x40);
  linker.packet(from, hello(unknown));
  assert.ok(
    lines.some((l) => l === `hello ${who}: hunter ${head(unknown)} isn't linked, sent FORGET`),
  );

  // No HELLO before this proof.
  linker.packet(from, proof(idBytes, tag(key)));
  assert.ok(lines.some((l) => l === `proof ${who}: no challenge sent`));

  // A proof for another hunter than the HELLO's.
  linker.packet(from, hello(idBytes));
  linker.packet(from, proof(bytesOf(other), tag(key)));
  assert.ok(lines.some((l) => l === `proof ${who}: for another hunter than its hello`));

  // A challenge past its 30 seconds.
  linker.packet(from, hello(idBytes));
  now = 30_001;
  linker.packet(from, proof(idBytes, tag(key)));
  assert.ok(lines.some((l) => l === `proof ${who}: too late`));

  // The row went between the challenge and the proof.
  now = 0;
  linker.packet(from, hello(idBytes));
  store.delete(id);
  linker.packet(from, proof(idBytes, tag(key)));
  assert.ok(lines.some((l) => l === `proof ${who}: hunter ${head(idBytes)} isn't linked`));

  // A tag from another key.
  store.put(row(id, { key, discordName: "Alice" }));
  linker.packet(from, hello(idBytes));
  linker.packet(from, proof(idBytes, tag(new Uint8Array(KEY_LEN).fill(9))));
  assert.ok(lines.some((l) => l === `proof ${who}: wrong key (a shared MAC?)`));

  // The right tag: the hunter and its account.
  linker.packet(from, hello(idBytes));
  const answer = linker.packet(from, proof(idBytes, tag(key)));
  assert.equal(answer.replies[0]![4], KNOWN);
  assert.ok(lines.some((l) => l === `proof ${who}: hunter ${head(idBytes)}, "Alice"`));
});

for (const [name, make] of [
  ["memory", () => new MemoryStore()],
  ["SQLite", () => new SqliteStore(":memory:")],
] as const)
  test(`PROOF: lastSeen is written once a day (${name})`, () => {
    const store = make();
    const id = id32(0x22);
    const key = Uint8Array.from({ length: KEY_LEN }, (_, k) => k + 1);
    store.put(row(id, { key, lastSeen: 3 }));
    const seen = mock.method(store, "seen");
    let now = 3 * DAY_MS;
    const nonce = new Uint8Array(NONCE_LEN).fill(7);
    const linker = new Linker({ store, now: () => now, random: () => nonce });
    const from: Sender = { mac: mac(1) };
    const prove = () => {
      linker.packet(from, hello(bytesOf(id)));
      const tag = siphash24(key, concat(nonce, from.mac));
      assert.equal(linker.packet(from, proof(bytesOf(id), tag)).hunter, id);
    };
    prove();
    assert.equal(seen.mock.callCount(), 0, "linked that day");
    now += DAY_MS;
    prove();
    prove();
    assert.equal(seen.mock.callCount(), 1, "the next day's first proof only");
    assert.equal(store.byDiscord(store.get(id)!.discordId)[0]!.lastSeen, 4);
  });

test("a linker on SQLite: a link unlinked or replaced is gone from its lookups at once", () => {
  const store = new SqliteStore(":memory:");
  const linker = new Linker({ store, now: () => 0 });
  const id = id32(0x22);
  store.put(row(id, { discordId: "1", discordName: "Alice" }));
  assert.equal(linker.discordName(id), "Alice");
  store.put(row(id, { discordId: "2", discordName: "Bob" }));
  assert.equal(linker.discordName(id), "Bob");
  assert.equal(linker.accountOf(id), "2");
  assert.equal(linker.unlink("1", id), false);
  assert.equal(linker.unlink("2", id), true);
  assert.equal(linker.discordName(id), undefined);
  assert.equal(linker.accountOf(id), undefined);
  // Entered in the game: the hunter it was is gone, the new one found.
  store.put(row(id, { discordId: "1" }));
  assert.equal(linker.accountOf(id), "1");
  const { buttons } = linker.start("1", "Alice", "tok")!;
  const { hunter } = linker.packet({ mac: mac(1) }, enter(buttons, bytesOf(id)));
  assert.equal(linker.accountOf(id), undefined);
  assert.equal(linker.accountOf(hunter!), "1");
  store.close();
});
