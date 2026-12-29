import assert from "node:assert/strict";
import { test } from "node:test";
import { HEADER, LINK_MAGIC } from "../src/link.js";
import {
  FULL,
  MAX_LINKS,
  MAX_SOULS,
  SOUL,
  SOUL_SIZE,
  SOUL_STATE,
  SOUL_STATE_SIZE,
  SOUL_VERSION,
  Souls,
  isSoul,
  readSoul,
} from "../src/souls.js";

const A = "020000000001";
const B = "020000000002";
const C = "020000000003";
const HALL = "WHST00001/MHP2Q000";
const SEED = 0xc0ffee;

interface State {
  seed: number;
  whole: number;
  counted: number;
  faints: number;
}

function read(packet: Uint8Array): State {
  const view = new DataView(packet.buffer, packet.byteOffset, packet.length);
  assert.equal(packet.length, SOUL_STATE_SIZE);
  assert.equal(view.getUint32(0, true), LINK_MAGIC);
  assert.equal(packet[4], SOUL_STATE);
  return {
    seed: view.getUint32(HEADER, true),
    whole: view.getInt32(HEADER + 4, true),
    counted: view.getInt32(HEADER + 8, true),
    faints: view.getUint16(HEADER + 12, true),
  };
}

function setup() {
  const souls = new Souls();
  /** `from`'s running sum; each answer, read, by MAC. */
  const say = (from: string, sum: number, seed = SEED, faints = 0) => {
    const answer = souls.ask(HALL, from, { seed, sum, faints });
    return answer && new Map(answer.to.map(({ mac, packet }) => [mac, read(packet)]));
  };
  return { souls, say };
}

test("readSoul reads a SOUL, and nothing else", () => {
  const packet = new Uint8Array(SOUL_SIZE);
  const view = new DataView(packet.buffer);
  view.setUint32(0, LINK_MAGIC, true);
  packet[4] = SOUL;
  view.setUint32(HEADER, 0xdeadbeef, true);
  view.setInt32(HEADER + 4, -1234, true);
  packet[HEADER + 8] = SOUL_VERSION;
  view.setUint16(HEADER + 10, 3, true);
  assert.ok(isSoul(packet));
  assert.deepEqual(readSoul(packet), { seed: 0xdeadbeef, sum: -1234, faints: 3 });
  assert.equal(readSoul(packet.subarray(0, SOUL_SIZE - 1)), undefined, "short");
  const version = packet.slice();
  version[HEADER + 8] = SOUL_VERSION + 1;
  assert.equal(readSoul(version), undefined, "another version");
  const type = packet.slice();
  type[4] = SOUL_STATE;
  assert.ok(!isSoul(type));
  assert.equal(readSoul(type), undefined, "another type");
  const magic = packet.slice();
  magic[0] = magic[0]! ^ 1;
  assert.ok(!isSoul(magic));
  assert.ok(!isSoul(packet.subarray(0, HEADER - 1)), "shorter than the header");
});

test("each hunter's changes come off one whole, and each is told what of theirs it counted", () => {
  const { say } = setup();
  assert.deepEqual(say(A, 0), new Map([[A, { seed: SEED, whole: FULL, counted: 0, faints: 0 }]]));
  // Nothing new: only the asker hears.
  assert.deepEqual([...say(B, 0)!.keys()], [B]);
  // A takes a quarter: both are told.
  const hit = say(A, -FULL / 4)!;
  assert.deepEqual([...hit.keys()], [A, B]);
  assert.equal(hit.get(A)!.whole, (FULL * 3) / 4);
  assert.equal(hit.get(A)!.counted, -FULL / 4);
  assert.equal(hit.get(B)!.counted, 0);
  // B takes a half; a sum sent again counts once.
  say(B, -FULL / 2);
  assert.equal(say(B, -FULL / 2)!.get(B)!.whole, FULL / 4);
  // A heals an eighth, past what B lost: the whole is at most full.
  assert.equal(say(A, -FULL / 4 + FULL / 8)!.get(A)!.whole, FULL / 4 + FULL / 8);
  assert.equal(say(B, FULL)!.get(B)!.whole, FULL, "at most FULL");
});

test("the whole running out is a faint of the hunter whose change it was, and it's full again", () => {
  const { say } = setup();
  say(A, 0);
  say(B, 0);
  say(B, -FULL / 2);
  const out = say(A, -FULL / 2)!;
  assert.equal(out.get(A)!.faints, 1, "A's change ran it out");
  assert.equal(out.get(B)!.faints, 0);
  assert.equal(out.get(A)!.whole, FULL);
  assert.equal(out.get(B)!.whole, FULL);
  // A hit past what's left is the same one faint.
  const again = say(B, -FULL / 2 - FULL * 2)!;
  assert.equal(again.get(B)!.faints, 1);
  assert.equal(again.get(A)!.faints, 1);
  assert.equal(again.get(B)!.whole, FULL);
  // Exactly to 0 is a faint too.
  assert.equal(say(A, -FULL / 2 - FULL)!.get(A)!.faints, 2);
});

test("each quest's seed keeps its own link; a seed of 0 starts nothing", () => {
  const { souls, say } = setup();
  assert.equal(say(A, -100, 0), undefined);
  assert.equal(souls.size, 0);
  say(A, 0);
  say(A, -FULL / 2);
  say(B, 0, SEED + 1);
  assert.equal(say(B, -FULL / 4, SEED + 1)!.get(B)!.whole, (FULL * 3) / 4, "another quest's whole");
  assert.equal(say(A, -FULL / 2)!.get(A)!.whole, FULL / 2, "the first quest's is kept");
  assert.equal(souls.size, 2);
  souls.forget(HALL);
  assert.equal(souls.size, 0);
});

test("past MAX_LINKS quests in a hall, the least lately heard from goes", () => {
  const { souls, say } = setup();
  for (let k = 0; k <= MAX_LINKS; k++) {
    say(A, 0, SEED + k);
    if (k === 1) say(A, 0, SEED); // the first, heard from again
  }
  assert.equal(souls.size, MAX_LINKS);
  say(A, -FULL / 2, SEED);
  assert.equal(say(A, -FULL / 2, SEED)!.get(A)!.whole, FULL / 2, "the first, kept");
  say(A, -FULL / 2, SEED + 1);
  assert.equal(
    say(A, -FULL / 2, SEED + 1)!.get(A)!.whole,
    FULL,
    "the second, gone: its sum starts afresh",
  );
});

test("a hunter's first SOUL to a quest sets where they start: a restarted server counts nothing twice", () => {
  const { say } = setup();
  const first = say(A, -FULL / 2, SEED, 2)!.get(A)!;
  assert.deepEqual(first, { seed: SEED, whole: FULL, counted: -FULL / 2, faints: 2 });
  assert.equal(say(A, -FULL / 2 - FULL / 4, SEED, 2)!.get(A)!.whole, (FULL * 3) / 4);
});

test("a faint the disc counted (the game's own) runs the whole out once, whichever side counts it first", () => {
  const { say } = setup();
  say(A, 0);
  say(B, 0);
  say(A, -FULL / 4);
  // A's game fainted them: the whole is full again, for everyone, and A's sum is taken as it is.
  const down = say(A, -FULL / 4, SEED, 1)!;
  assert.deepEqual([...down.keys()], [A, B]);
  assert.deepEqual(down.get(A), { seed: SEED, whole: FULL, counted: -FULL / 4, faints: 1 });
  assert.equal(say(A, -FULL / 4, SEED, 1)!.get(A)!.whole, FULL, "said again: once");
  // The server ran it out first, on B's change, and B's game fainted them too: one faint.
  say(B, -FULL);
  const late = say(B, -FULL, SEED, 1)!;
  assert.deepEqual([...late.keys()], [B]);
  assert.equal(late.get(B)!.faints, 1);
  assert.equal(late.get(B)!.whole, FULL);
});

test("at most MAX_SOULS hunters share a quest", () => {
  const { say } = setup();
  for (let k = 0; k < MAX_SOULS; k++)
    assert.ok(say(`0200000001${k.toString(16).padStart(2, "0")}`, 0));
  assert.equal(say(C, 0), undefined);
});
