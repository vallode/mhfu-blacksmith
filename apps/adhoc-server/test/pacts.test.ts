import assert from "node:assert/strict";
import { test } from "node:test";
import { gameLabels } from "../src/labels.js";
import { HEADER, LINK_MAGIC } from "../src/link.js";
import {
  DECIDED,
  CARDS_SIZE,
  ELIGIBLE,
  FRESH,
  GATHERING,
  GATHER_MS,
  KEEP_MS,
  MAX_VOTERS,
  NONE,
  NO_HOST,
  PACT,
  PARTY,
  PACT_SIZE,
  PACT_STATE,
  PACT_VERSION,
  Pacts,
  SEALED,
  VOTE_MS,
  VOTING,
  isPact,
  readPact,
  type PactAsk,
  type PartyMember,
} from "../src/pacts.js";

const A = "020000000001";
const B = "020000000002";
const C = "020000000003";
const HALL = "WHST00001/MHP2Q000";

function ask(over: Partial<PactAsk> = {}): PactAsk {
  return { quest: 1234, flags: ELIGIBLE, kinds: 0xff, votes: 0, departure: 0, ...over };
}

function out(...macs: string[]): PartyMember[] {
  return macs.map((mac) => ({ mac, state: 5 }));
}

interface State {
  quest: number;
  phase: number;
  seed: number;
  kinds: number;
  left: number;
  taken: number;
  host: number;
  voters: { mac: string; votes: number }[];
  /** Each voter's name, as text. */
  names: string[];
  /** What the host's cards pay, once it has said. */
  cards?: Uint8Array;
}

function read(packet: Uint8Array): State {
  const view = new DataView(packet.buffer, packet.byteOffset, packet.length);
  assert.equal(view.getUint32(0, true), LINK_MAGIC);
  assert.equal(packet[4], PACT_STATE);
  const n = packet[HEADER + 3]!;
  const end = HEADER + 16 + n * 24;
  assert.ok(packet.length === end || packet.length === end + CARDS_SIZE);
  return {
    ...(packet.length > end && { cards: packet.slice(end) }),
    quest: view.getUint16(HEADER, true),
    phase: packet[HEADER + 2]!,
    seed: view.getUint32(HEADER + 4, true),
    kinds: view.getUint32(HEADER + 8, true),
    left: view.getUint16(HEADER + 12, true),
    taken: packet[HEADER + 14]!,
    host: packet[HEADER + 15]!,
    voters: Array.from({ length: n }, (_, k) => {
      const at = HEADER + 16 + k * 24;
      assert.equal(packet[at + 7], 0);
      return {
        mac: Buffer.from(packet.subarray(at, at + 6)).toString("hex"),
        votes: packet[at + 6]!,
      };
    }),
    names: Array.from({ length: n }, (_, k) => {
      const at = HEADER + 16 + k * 24 + 8;
      return Buffer.from(packet.subarray(at, at + 16))
        .toString("utf16le")
        .replace(/\0+$/, "");
    }),
  };
}

function setup(seed = 0x1234) {
  let clock = 1_000_000;
  const pacts = new Pacts({ now: () => clock, random: () => seed });
  const tick = (ms: number) => void (clock += ms);
  return { pacts, tick };
}

/** A and B out on quest 1234, both asked: the vote's open, A the host. */
function voting() {
  const s = setup();
  s.pacts.ask(HALL, out(A, B), A, ask({ kinds: 0b1011 }), A);
  const answer = s.pacts.ask(HALL, out(A, B), B, ask({ kinds: 0b0111 }), A)!;
  return { ...s, answer };
}

test("a hall left with some who may be back keeps what was decided, not a vote under way", () => {
  for (const decided of [true, false]) {
    const s = setup();
    s.pacts.ask(HALL, out(A), A, ask({ votes: decided ? SEALED : 0 }), A);
    s.pacts.ask(HALL, out(A), A, ask({ votes: decided ? SEALED : 0 }), A);
    s.pacts.forgetVote(HALL);
    s.tick(VOTE_MS + 1000);
    const late = read(s.pacts.ask(HALL, out(A, B), B, ask(), B)!.packet);
    assert.equal(late.phase === DECIDED, decided);
  }
});

test("readPact reads a PACT, and nothing else", () => {
  const packet = new Uint8Array(PACT_SIZE);
  const view = new DataView(packet.buffer);
  view.setUint32(0, LINK_MAGIC, true);
  packet[4] = PACT;
  view.setUint16(HEADER, 2001, true);
  packet[HEADER + 2] = ELIGIBLE | FRESH;
  packet[HEADER + 3] = PACT_VERSION;
  view.setUint32(HEADER + 4, 0xdeadbeef, true);
  packet[HEADER + 8] = 0x7f; // bits 3-6 aren't votes
  packet.set([0x56, 0x34, 0x12], HEADER + 9); // the departure, u24
  assert.ok(isPact(packet));
  assert.deepEqual(readPact(packet), {
    quest: 2001,
    flags: ELIGIBLE | FRESH,
    kinds: 0xdeadbeef,
    votes: 0x07,
    departure: 0x123456,
  });

  assert.equal(readPact(packet.subarray(0, PACT_SIZE - 1)), undefined, "short");
  const version = packet.slice();
  version[HEADER + 3] = PACT_VERSION + 1;
  assert.equal(readPact(version), undefined, "another version");
  const type = packet.slice();
  type[4] = PACT_STATE;
  assert.ok(!isPact(type));
  assert.equal(readPact(type), undefined, "another type");
  const magic = packet.slice();
  magic[0] = magic[0]! ^ 1;
  assert.ok(!isPact(magic));
  assert.equal(readPact(magic), undefined, "not a link packet");
  assert.ok(!isPact(packet.subarray(0, HEADER - 1)), "shorter than the header");
});

test("the vote opens once everyone out on the quest has asked: one seed, the kinds that fit all, the taker the host", () => {
  const { pacts } = setup(0xabcd);
  const first = read(pacts.ask(HALL, out(A, B), A, ask({ kinds: 0b1011 }), B)!.packet);
  assert.equal(first.phase, GATHERING);
  assert.equal(first.host, NO_HOST);
  assert.equal(first.seed, 0);

  const answer = pacts.ask(HALL, out(A, B), B, ask({ kinds: 0b0111 }), B)!;
  const state = read(answer.packet);
  assert.equal(state.phase, VOTING);
  assert.equal(state.quest, 1234);
  assert.equal(state.seed, 0xabcd);
  assert.equal(state.kinds, 0b0011);
  assert.equal(state.left, VOTE_MS / 100);
  assert.equal(state.host, 1, "B took the quest");
  assert.deepEqual(
    state.voters.map((v) => v.mac),
    [A, B],
  );
  assert.deepEqual(answer.to, [A, B], "a change goes to every voter");
});

test("the members still in the hall aren't waited for; with no states known, every member is", () => {
  const { pacts } = setup();
  const members = [...out(A, B), { mac: C, state: 2 }];
  pacts.ask(HALL, members, A, ask(), A);
  assert.equal(read(pacts.ask(HALL, members, B, ask(), A)!.packet).phase, VOTING);

  // A hunter at the gate (4) or with the quest taken (3) is on it: waited for.
  for (const state of [3, 4]) {
    const gate = setup();
    const party = [...out(A), { mac: B, state }];
    assert.equal(
      read(gate.pacts.ask(HALL, party, A, ask(), A)!.packet).phase,
      GATHERING,
      `state ${state}`,
    );
    assert.equal(
      read(gate.pacts.ask(HALL, party, B, ask(), A)!.packet).phase,
      VOTING,
      `state ${state}`,
    );
  }

  const other = setup();
  const unknown = [A, B].map((mac) => ({ mac, state: 0 }));
  assert.equal(read(other.pacts.ask(HALL, unknown, A, ask())!.packet).phase, GATHERING);
  assert.equal(read(other.pacts.ask(HALL, unknown, B, ask())!.packet).phase, VOTING);
});

test("past GATHER_MS the vote opens with those who asked, the first the host when the taker didn't", () => {
  const { pacts, tick } = setup();
  pacts.ask(HALL, out(A, B, C), B, ask());
  tick(GATHER_MS - 1);
  assert.equal(read(pacts.ask(HALL, out(A, B, C), B, ask())!.packet).phase, GATHERING);
  tick(1);
  const state = read(pacts.ask(HALL, out(A, B, C), B, ask(), C)!.packet);
  assert.equal(state.phase, VOTING);
  assert.deepEqual(
    state.voters.map((v) => v.mac),
    [B],
  );
  assert.equal(state.host, 0, "C took it, but isn't voting");
  // Late, while the vote is open: in it, and everyone told.
  const late = pacts.ask(HALL, out(A, B, C), A, ask({ votes: 1 }))!;
  assert.deepEqual(late.to, [B, A]);
  assert.deepEqual(
    read(late.packet).voters.map((v) => v.mac),
    [B, A],
  );
  assert.equal(read(late.packet).host, 0, "the host stays");
});

test("a late hunter who can't have pacts, or lacks what the penalties need, has none; the vote goes on", () => {
  for (const phase of [VOTING, DECIDED]) {
    for (const late of [ask({ flags: 0 }), ask({ kinds: 0b0001 })]) {
      const { pacts } = voting(); // kinds 0b0011
      if (phase === DECIDED) pacts.ask(HALL, out(A, B, C), A, ask({ votes: SEALED }), A);
      const answer = pacts.ask(HALL, out(A, B, C), C, late, A)!;
      assert.deepEqual(answer.to, [C], "only the late hunter");
      const state = read(answer.packet);
      assert.equal(state.phase, NONE);
      assert.equal(state.seed, 0);
      assert.equal(state.voters.length, 0);
      const others = read(pacts.ask(HALL, out(A, B, C), A, ask(), A)!.packet);
      assert.equal(others.phase, phase, "the others' round is as it was");
      assert.equal(others.voters.length, 2);
    }
  }
});

test("a late hunter who fits sees a decided vote, and isn't put in it; one the hub hasn't in the group joins nothing", () => {
  const { pacts } = voting();
  pacts.ask(HALL, out(A, B, C), A, ask({ votes: 0b010 | SEALED }), A);
  const decided = read(pacts.ask(HALL, out(A, B, C), C, ask(), A)!.packet);
  assert.equal(decided.phase, DECIDED);
  assert.equal(decided.taken, 0b010);
  assert.equal(decided.voters.length, 2);

  const other = voting();
  const stray = read(other.pacts.ask(HALL, out(A, B), C, ask(), A)!.packet);
  assert.equal(stray.phase, VOTING);
  assert.equal(stray.voters.length, 2);
});

test("with every voter gone, a late hunter hosts; with nobody to host, time's up decides nothing taken", () => {
  const { pacts } = voting();
  pacts.ask(HALL, [], A, ask(), A); // every voter out
  const joined = read(pacts.ask(HALL, out(C), C, ask({ votes: 0b100 | SEALED }))!.packet);
  assert.deepEqual(
    joined.voters.map((v) => v.mac),
    [C],
  );
  assert.equal(joined.host, 0);
  assert.equal(joined.phase, DECIDED, "its seal decides");
  assert.equal(joined.taken, 0b100);

  const other = voting();
  other.pacts.ask(HALL, [], A, ask(), A);
  other.tick(VOTE_MS);
  const late = read(other.pacts.ask(HALL, [], A, ask(), A)!.packet);
  assert.equal(late.phase, DECIDED);
  assert.equal(late.taken, 0);
});

test("a hunter who can't have pacts means no pacts for anyone", () => {
  const { pacts } = setup();
  pacts.ask(HALL, out(A, B), A, ask());
  const state = read(pacts.ask(HALL, out(A, B), B, ask({ flags: 0 }))!.packet);
  assert.equal(state.phase, NONE);
  assert.equal(state.seed, 0);
});

test("the host's seal decides with their cards; another's doesn't", () => {
  const { pacts } = voting();
  const b = pacts.ask(HALL, out(A, B), B, ask({ votes: 0b001 | SEALED }), A)!;
  assert.equal(read(b.packet).phase, VOTING);
  assert.deepEqual(read(b.packet).voters[1], { mac: B, votes: 0b001 | SEALED });
  assert.deepEqual(b.to, [A, B], "a vote changed: everyone sees it");

  const again = pacts.ask(HALL, out(A, B), B, ask({ votes: 0b001 | SEALED }), A)!;
  assert.deepEqual(again.to, [B], "nothing changed: only the asker");

  const a = read(pacts.ask(HALL, out(A, B), A, ask({ votes: 0b110 | SEALED }), A)!.packet);
  assert.equal(a.phase, DECIDED);
  assert.equal(a.taken, 0b110);
  assert.equal(a.left, 0);

  // Decided: a vote changes nothing.
  const after = read(pacts.ask(HALL, out(A, B), B, ask({ votes: 0b111 }), A)!.packet);
  assert.equal(after.taken, 0b110);
  assert.equal(after.voters[1]!.votes, 0b001 | SEALED);
});

test("when the time's up, the host's cards then are decided", () => {
  const { pacts, tick } = voting();
  pacts.ask(HALL, out(A, B), A, ask({ votes: 0b010 }), A);
  tick(VOTE_MS - 100);
  assert.equal(read(pacts.ask(HALL, out(A, B), B, ask(), A)!.packet).left, 1);
  tick(100);
  const state = read(pacts.ask(HALL, out(A, B), B, ask(), A)!.packet);
  assert.equal(state.phase, DECIDED);
  assert.equal(state.taken, 0b010);
});

test("a voter who leaves the hall is out of the vote, and a host who leaves passes it on", () => {
  const { pacts } = voting();
  pacts.ask(HALL, out(A, B, C), B, ask({ votes: 0b100 }), A);
  const state = read(pacts.ask(HALL, out(B), B, ask({ votes: 0b100 }), A)!.packet);
  assert.deepEqual(
    state.voters.map((v) => v.mac),
    [B],
  );
  assert.equal(state.host, 0);
  assert.equal(
    read(pacts.ask(HALL, out(B), B, ask({ votes: 0b100 | SEALED }))!.packet).taken,
    0b100,
  );

  // A voter who isn't the host leaving keeps the host.
  const other = voting();
  const kept = read(other.pacts.ask(HALL, out(A), A, ask(), A)!.packet);
  assert.equal(kept.voters.length, 1);
  assert.equal(kept.host, 0);
  assert.equal(kept.voters[0]!.mac, A);
});

test("a host who leaves passes it on, and the new host's seal decides; with every voter gone, nobody hosts", () => {
  const { pacts } = setup();
  pacts.ask(HALL, out(A, B, C), A, ask(), A);
  pacts.ask(HALL, out(A, B, C), B, ask(), A);
  pacts.ask(HALL, out(A, B, C), C, ask(), A);
  const state = read(pacts.ask(HALL, out(C), C, ask({ votes: 0b001 | SEALED }), A)!.packet);
  assert.equal(state.host, 0);
  assert.equal(state.phase, DECIDED);
  assert.equal(state.taken, 0b001);

  // An ask from a hunter the hub no longer has in the group (a race): every voter out.
  const other = voting();
  const empty = read(other.pacts.ask(HALL, [], A, ask({ votes: SEALED }), A)!.packet);
  assert.equal(empty.voters.length, 0);
  assert.equal(empty.host, NO_HOST);
  assert.equal(empty.phase, VOTING);
});

test("a round ends with another quest, a voter asking afresh once it's decided, or KEEP_MS", () => {
  const { pacts, tick } = voting();
  pacts.ask(HALL, out(A, B), A, ask({ votes: SEALED }), A);
  // Someone who wasn't on the quest asking afresh: the party went out again, with them.
  const newcomer = voting();
  newcomer.pacts.ask(HALL, out(A, B), A, ask({ votes: SEALED }), A);
  assert.equal(
    read(newcomer.pacts.ask(HALL, out(A, B, C), C, ask({ flags: ELIGIBLE | FRESH }))!.packet).phase,
    GATHERING,
  );
  // FRESH while voting is only a slow first ask: nothing ends.
  const other = voting();
  assert.equal(
    read(other.pacts.ask(HALL, out(A, B), A, ask({ flags: ELIGIBLE | FRESH }), A)!.packet).phase,
    VOTING,
  );
  // A voter asking afresh: the party went out again.
  assert.equal(
    read(pacts.ask(HALL, out(A, B), A, ask({ flags: ELIGIBLE | FRESH }), A)!.packet).phase,
    GATHERING,
  );

  assert.equal(read(pacts.ask(HALL, out(A, B), A, ask({ quest: 999 }), A)!.packet).quest, 999);
  pacts.ask(HALL, out(A, B), B, ask({ quest: 999 }), A);
  tick(KEEP_MS);
  const fresh = read(pacts.ask(HALL, out(A, B), A, ask({ quest: 999 }), A)!.packet);
  assert.equal(fresh.phase, GATHERING, "kept too long");
});

test("sweep drops the rounds nobody has asked about for KEEP_MS, in any hall, and keeps the rest", () => {
  const { pacts, tick } = voting();
  const OTHER = "WHST00001/MHP2Q001";
  tick(KEEP_MS - 1000);
  pacts.ask(OTHER, out(C), C, ask(), C);
  pacts.sweep();
  assert.equal(pacts.size, 2, "neither is KEEP_MS old");
  tick(1000);
  pacts.sweep();
  assert.equal(pacts.size, 1, "the first hall's is");
  assert.equal(read(pacts.ask(OTHER, out(C), C, ask(), C)!.packet).voters[0]!.mac, C);
  tick(KEEP_MS);
  pacts.sweep();
  assert.equal(pacts.size, 0);
});

test("forget drops a hall's round", () => {
  const { pacts } = voting();
  assert.equal(pacts.size, 1);
  pacts.forget(HALL);
  assert.equal(pacts.size, 0);
  assert.equal(read(pacts.ask(HALL, out(A, B), A, ask(), A)!.packet).phase, GATHERING);
});

test("at most MAX_VOTERS vote", () => {
  const { pacts } = setup();
  const macs = Array.from(
    { length: MAX_VOTERS + 1 },
    (_, k) => `0200000001${k.toString(16).padStart(2, "0")}`,
  );
  for (const mac of macs) pacts.ask(HALL, out(...macs), mac, ask());
  const state = read(pacts.ask(HALL, out(...macs), macs[0]!, ask())!.packet);
  assert.equal(state.voters.length, MAX_VOTERS);
  assert.equal(
    state.phase,
    GATHERING,
    "the last one is out on it but can't vote: wait out GATHER_MS",
  );
});

test("each voter's name goes with its vote, as the hall's roster has it; none where it isn't known", () => {
  const { pacts } = setup();
  const name = (text: string) => {
    const out = new Uint8Array(16);
    out.set(Buffer.from(text, "utf16le"));
    return out;
  };
  const members: PartyMember[] = [
    { mac: A, state: 5, name: name("Alice") },
    { mac: B, state: 5 },
  ];
  pacts.ask(HALL, members, A, ask(), A);
  const state = read(pacts.ask(HALL, members, B, ask(), A)!.packet);
  assert.deepEqual(state.names, ["Alice", ""]);
});

test("a slow load on the quest sees the decision once; asking afresh after that is the next departure (a disc that doesn't number departures)", () => {
  const { pacts, tick } = setup();
  // C is out on the quest, but loads too slowly to vote.
  pacts.ask(HALL, out(A, B, C), A, ask(), A);
  pacts.ask(HALL, out(A, B, C), B, ask(), A);
  tick(GATHER_MS);
  pacts.ask(HALL, out(A, B, C), B, ask(), A);
  tick(VOTE_MS);
  assert.equal(read(pacts.ask(HALL, out(A, B, C), A, ask(), A)!.packet).phase, DECIDED);
  const slow = read(pacts.ask(HALL, out(A, B, C), C, ask({ flags: ELIGIBLE | FRESH }), A)!.packet);
  assert.equal(slow.phase, DECIDED, "C was out on it: a slow load");
  const again = read(pacts.ask(HALL, out(A, B, C), C, ask({ flags: ELIGIBLE | FRESH }), A)!.packet);
  assert.equal(again.phase, GATHERING, "C has had it: the next departure");
});

test("a vote of one keeps the party's penalties (PARTY) out; of two, in", () => {
  const one = setup();
  const alone = read(
    one.pacts.ask(HALL, out(A), A, ask({ kinds: (PARTY | 0b11) >>> 0 }), A)!.packet,
  );
  assert.equal(alone.phase, VOTING);
  assert.equal(alone.kinds, 0b11);
  const two = setup();
  two.pacts.ask(HALL, out(A, B), A, ask({ kinds: (PARTY | 0b11) >>> 0 }), A);
  const both = read(
    two.pacts.ask(HALL, out(A, B), B, ask({ kinds: (PARTY | 0b01) >>> 0 }), A)!.packet,
  );
  assert.equal(both.kinds, (PARTY | 0b01) >>> 0);
});

test("numbered departures: the same one asking afresh sees the decision, however late; another is a new vote, however soon", () => {
  const { pacts, tick } = setup();
  const fresh = (departure: number) => ask({ flags: ELIGIBLE | FRESH, departure });
  // C is out on the quest, but loads too slowly to vote.
  pacts.ask(HALL, out(A, B, C), A, ask({ departure: 11 }), A);
  pacts.ask(HALL, out(A, B, C), B, ask({ departure: 21 }), A);
  tick(GATHER_MS);
  pacts.ask(HALL, out(A, B, C), B, ask({ departure: 21 }), A);
  tick(VOTE_MS);
  assert.equal(
    read(pacts.ask(HALL, out(A, B, C), A, ask({ departure: 11 }), A)!.packet).phase,
    DECIDED,
  );
  // C's first ask comes 40 s after the decision; its answer is lost, and it asks again a second later.
  tick(40_000);
  assert.equal(
    read(pacts.ask(HALL, out(A, B, C), C, fresh(31), A)!.packet).phase,
    DECIDED,
    "a slow load",
  );
  tick(1000);
  assert.equal(
    read(pacts.ask(HALL, out(A, B, C), C, fresh(31), A)!.packet).phase,
    DECIDED,
    "the same departure: its answer was lost",
  );
  // A voter on the same departure asking afresh (its answers lost all along) sees it too.
  assert.equal(read(pacts.ask(HALL, out(A, B, C), A, fresh(11), A)!.packet).phase, DECIDED);
  // Not FRESH, on another departure: nothing ends (it has had a state of this round).
  assert.equal(
    read(pacts.ask(HALL, out(A, B, C), A, ask({ departure: 12 }), A)!.packet).phase,
    DECIDED,
  );
});

test("numbered departures: the party out on the same quest again soon after a decision votes again", () => {
  const { pacts, tick } = voting();
  pacts.ask(HALL, out(A, B), A, ask({ votes: SEALED, departure: 11 }), A);
  tick(5000);
  const again = read(
    pacts.ask(HALL, out(A, B), A, ask({ flags: ELIGIBLE | FRESH, departure: 12 }), A)!.packet,
  );
  assert.equal(again.phase, GATHERING, "another departure, 5 s after the decision");
});

test("numbered departures: another departure is a new vote while the last one's is still open", () => {
  const { pacts, tick } = setup();
  const go = (from: string, departure: number, votes = 0) =>
    read(
      pacts.ask(HALL, out(A, B), from, ask({ flags: ELIGIBLE | FRESH, departure, votes }), A)!
        .packet,
    );
  go(A, 11);
  go(B, 21);
  pacts.ask(HALL, out(A, B), A, ask({ departure: 11, votes: 1 }), A); // a card ticked, not sealed
  tick(VOTE_MS + 1000); // both lost the server, and are out again
  assert.equal(go(B, 22).phase, GATHERING, "not decided with the last vote's cards");
  assert.equal(go(A, 12).phase, VOTING, "one vote for the two");
});

test("numbered departures: one hunter back on another departure joins the vote the others still have open", () => {
  const { pacts, tick } = setup();
  const go = (from: string, departure: number) =>
    read(pacts.ask(HALL, out(A, B), from, ask({ flags: ELIGIBLE | FRESH, departure }), A)!.packet);
  go(A, 11);
  const open = go(B, 21);
  assert.equal(open.phase, VOTING);
  tick(5000);
  pacts.ask(HALL, out(A, B), A, ask({ departure: 11 }), A);
  assert.deepEqual([go(B, 22).phase, go(B, 22).seed], [VOTING, open.seed]);
  // Out again without what the vote's cards need, it has none.
  const without = ask({ flags: ELIGIBLE | FRESH, departure: 23, kinds: 0 });
  assert.equal(read(pacts.ask(HALL, out(A, B), B, without, A)!.packet).phase, NONE);
  const voters = read(pacts.ask(HALL, out(A, B), A, ask({ departure: 11 }), A)!.packet).voters;
  assert.equal(voters.length, 1);
});

test("numbered departures: the host back on another departure is still the host", () => {
  const { pacts, tick } = setup();
  const fresh = (departure: number) => ask({ flags: ELIGIBLE | FRESH, departure });
  pacts.ask(HALL, out(A, B), A, fresh(11), A);
  pacts.ask(HALL, out(A, B), B, fresh(21), A);
  tick(1000);
  pacts.ask(HALL, out(A, B), B, ask({ departure: 21, votes: SEALED | 1 }), A); // ready
  const back = read(pacts.ask(HALL, out(A, B), A, fresh(12), A)!.packet);
  assert.equal(back.phase, VOTING, "a guest's ready doesn't seal it");
  assert.equal(back.host, 0);
});

test("numbered departures: a vote whose time runs out as a hunter comes back is decided, not begun again", () => {
  const { pacts, tick } = setup();
  const fresh = (departure: number) => ask({ flags: ELIGIBLE | FRESH, departure });
  pacts.ask(HALL, out(A, B), A, fresh(11), A);
  const open = read(pacts.ask(HALL, out(A, B), B, fresh(21), A)!.packet);
  for (let k = 0; k < VOTE_MS / 1000 - 1; k++) {
    tick(1000);
    pacts.ask(HALL, out(A, B), A, ask({ departure: 11, votes: 1 }), A);
  }
  tick(1200);
  const back = read(pacts.ask(HALL, out(A, B), B, fresh(22), A)!.packet);
  assert.deepEqual([back.phase, back.seed], [DECIDED, open.seed]);
});

test("numbered departures: a party that lost the server before its vote opened gathers again", () => {
  const { pacts, tick } = setup();
  const go = (from: string, departure: number) =>
    read(pacts.ask(HALL, out(A, B), from, ask({ flags: ELIGIBLE | FRESH, departure }), A)!.packet)
      .phase;
  assert.equal(go(A, 11), GATHERING);
  tick(60_000);
  assert.equal(go(A, 12), GATHERING, "it waits for the other");
  assert.equal(go(B, 22), VOTING);
});

test("numbered departures: one not on the quest when it opened asking afresh is a new vote", () => {
  const { pacts } = voting();
  pacts.ask(HALL, out(A, B), A, ask({ votes: SEALED, departure: 11 }), A);
  const newcomer = read(
    pacts.ask(HALL, out(A, B, C), C, ask({ flags: ELIGIBLE | FRESH, departure: 31 }))!.packet,
  );
  assert.equal(newcomer.phase, GATHERING);
});

test("news: how a vote opens, is decided, or gives nobody pacts, once each", () => {
  let now = 0;
  const pacts = new Pacts({ now: () => now });
  const say = (from: string, over: Partial<PactAsk> = {}) =>
    pacts.ask(HALL, out(A, B, C), from, ask(over), A)!.news;
  assert.equal(say(A), undefined);
  assert.equal(say(B), undefined);
  now = GATHER_MS;
  assert.equal(say(A), `vote open after 4.0 s with ${A}, ${B}, without ${C}`);
  assert.equal(say(B), undefined);
  assert.equal(say(C, { flags: FRESH }), `none for ${C}, who came late and can't have these`);
  assert.equal(say(C, { flags: 0 }), undefined);
  assert.equal(
    say(A, { votes: SEALED | 5 }),
    `decided by the host's seal, 2 taken (1; 3), left (2), the host didn't say what they pay; host ${A}, votes ${A} 1+3, ${B} none`,
  );
  assert.equal(say(A, { votes: SEALED | 5 }), undefined);
  // Everyone in it: none left out. One who can't have them: nobody has.
  say(A, { quest: 2 });
  say(B, { quest: 2 });
  assert.equal(say(C, { quest: 2 }), `vote open after 0.0 s with ${A}, ${B}, ${C}`);
  say(A, { quest: 3 });
  say(B, { quest: 3, flags: 0 });
  assert.equal(say(C, { quest: 3 }), `none, as ${B} can't have pacts`);
});

test("news: the decision names the cards taken and left, and what they pay", () => {
  let now = 0;
  const pacts = new Pacts({ now: () => now });
  const paying = new Uint8Array(CARDS_SIZE);
  const view = new DataView(paying.buffer);
  const names = gameLabels().pacts;
  // Zenny; an item (a jackpot's, with zenny); more quest rewards.
  view.setUint32(8, 800, true);
  paying.set([1, 4, 0xff, 6], 12);
  view.setUint16(16, 611, true);
  view.setUint32(20, 4000, true);
  paying.set([2, 1, 0, 2], 24);
  pacts.ask(HALL, out(A, B), A, ask(), A);
  pacts.ask(HALL, out(A, B), B, ask({ votes: 1 }), A);
  pacts.ask(HALL, out(A, B), A, ask({ votes: 2, cards: paying }), A);
  now = VOTE_MS;
  assert.equal(
    pacts.ask(HALL, out(A, B), A, ask({ votes: 2, cards: paying }), A)!.news,
    `decided as time ran out, 1 taken (2: #1 ${names[1]} for HvnlyNargaScale x6 and 4000z), ` +
      `left (1: #0 ${names[0]} for 800z; 3: #2 ${names[2]} for 2 more quest rewards); ` +
      `host ${A}, votes ${A} 2, ${B} 1`,
  );
});

const cards = (fill: number) => new Uint8Array(CARDS_SIZE).fill(fill);

test("readPact reads the host's cards after the body, and not part of them", () => {
  const packet = new Uint8Array(PACT_SIZE + CARDS_SIZE).fill(7, PACT_SIZE);
  new DataView(packet.buffer).setUint32(0, LINK_MAGIC, true);
  packet[4] = PACT;
  packet[HEADER + 3] = PACT_VERSION;
  assert.deepEqual(readPact(packet)!.cards, cards(7));
  assert.equal(readPact(packet.subarray(0, PACT_SIZE + CARDS_SIZE - 1))!.cards, undefined);
});

test("what the host's cards pay goes to every voter, as it changes, and with the decision", () => {
  const { pacts, answer } = voting();
  assert.equal(read(answer.packet).cards, undefined);
  const first = pacts.ask(HALL, out(A, B), A, ask({ cards: cards(1) }), A)!;
  assert.deepEqual(first.to.sort(), [A, B]);
  assert.deepEqual(read(first.packet).cards, cards(1));
  const same = pacts.ask(HALL, out(A, B), A, ask({ cards: cards(1) }), A)!;
  assert.deepEqual(same.to, [A], "nothing new");
  // A guest's aren't anyone's.
  const guest = pacts.ask(HALL, out(A, B), B, ask({ cards: cards(9) }), A)!;
  assert.deepEqual(read(guest.packet).cards, cards(1));
  // The seal comes with the cards it seals; none after it count.
  const sealed = pacts.ask(HALL, out(A, B), A, ask({ votes: SEALED | 1, cards: cards(2) }), A)!;
  assert.equal(read(sealed.packet).phase, DECIDED);
  assert.deepEqual(read(sealed.packet).cards, cards(2));
  const late = pacts.ask(HALL, out(A, B), A, ask({ cards: cards(3) }), A)!;
  assert.deepEqual(read(late.packet).cards, cards(2));
});

test("the host leaving, its cards stay the party's until the next host's", () => {
  const { pacts } = voting();
  pacts.ask(HALL, out(A, B), A, ask({ cards: cards(1) }), A);
  assert.deepEqual(read(pacts.ask(HALL, out(B), B, ask(), A)!.packet).cards, cards(1));
  const next = pacts.ask(HALL, out(B), B, ask({ cards: cards(4) }), A)!;
  assert.deepEqual(read(next.packet).cards, cards(4));
});

test("a late hunter who can't have the pacts isn't sent the cards", () => {
  const { pacts } = voting();
  pacts.ask(HALL, out(A, B), A, ask({ cards: cards(1) }), A);
  const none = read(pacts.ask(HALL, out(A, B, C), C, ask({ flags: 0 }), A)!.packet);
  assert.equal(none.phase, NONE);
  assert.equal(none.cards, undefined);
});
