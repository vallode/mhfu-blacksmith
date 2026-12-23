// Linking to Discord's proof each time Online comes on (blob/link.c), alone on
// the CPU: village-ghosts.c's calls to the beacon are natives here, and the
// test plays the server (apps/adhoc-server/src/link.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects } from "../src/blob/link.js";
import { bootBlob } from "./game.js";
import { saved } from "./save-data.js";
import { DISCORD_LINK_TEST_OBJECTS } from "./discord-link-test-object.js";

const LNK1 = 0x314b4e4c;
enum Type {
  Hello = 1,
  Challenge,
  Proof,
  Known,
  Forget,
}
/** village-ghosts.c's, natives here. */
const GHOSTS = {
  rf_ghost_online_now: 0x08a80000,
  rf_ghost_to_beacon: 0x08a80010,
  rf_ghost_own_mac: 0x08a80020,
  rf_ghost_save_name: 0x08a80030,
  rf_ghost_no_relay: 0x08a80050,
  /* rf-util.h's: the window's drawing, which these tests don't open. */
  rf_window: 0x08a80040,
};
const OWN_MAC = 0x08a81000;
const IN = 0x09a40000;
const LINK_ID = Buffer.from(Array.from({ length: 16 }, (_, k) => 0xa0 + k));
/** The frames the first HELLOs go out at, then every 300 (link.c's hello_at, HELLO_EVERY). */
const FIRST = [60, 240, 600];
const EVERY = 300;
const HELLOS = 32;

function packet(type: Type, body: Buffer = Buffer.alloc(0)) {
  const out = Buffer.alloc(8 + body.length);
  out.writeUInt32LE(LNK1, 0);
  out[4] = type;
  body.copy(out, 8);
  return out;
}

/** link.c with Online on: `frame` runs the ghosts' frame, `from` hands it a packet from the beacon. */
function linkBlob({ linked = true } = {}) {
  const g = bootBlob({ objects: decodeObjects(DISCORD_LINK_TEST_OBJECTS), externs: GHOSTS });
  const { cpu } = g;
  const sent: { type: number; at: number; body: Buffer }[] = [];
  let frames = 0;
  cpu.native.set(GHOSTS.rf_ghost_online_now, () => 1);
  cpu.native.set(GHOSTS.rf_ghost_own_mac, () => OWN_MAC);
  cpu.native.set(GHOSTS.rf_ghost_save_name, () => 0);
  cpu.native.set(GHOSTS.rf_ghost_to_beacon, () => {
    const p = cpu.bytes(g.arg(0), g.arg(1));
    assert.equal(p.readUInt32LE(0), LNK1);
    sent.push({ type: p[4]!, at: frames, body: Buffer.from(p.subarray(8)) });
    return 1;
  });
  cpu.write(OWN_MAC, Buffer.from([0, 2, 3, 4, 5, 6]));
  g.init();
  cpu.call(g.symbol("rf_link_init"), []);
  const link = () => {
    cpu.write(saved("discord_id"), LINK_ID);
    cpu.write(saved("discord_key"), Buffer.alloc(16, 0x5a));
  };
  if (linked) link();
  const frame = (n = 1) => {
    for (let k = 0; k < n; k++) {
      frames++;
      cpu.call(g.symbol("rf_link_frame"), []);
    }
  };
  const from = (p: Buffer) => {
    cpu.write(IN, p);
    cpu.call(g.symbol("rf_link_packet"), [IN, p.length]);
  };
  return {
    cpu,
    sent,
    frame,
    from,
    link,
    /** Online goes off: the next frame it's on again counts from 1. */
    off: () => {
      cpu.call(g.symbol("rf_link_off"), []);
      frames = 0;
    },
    hellos: () => sent.filter((s) => s.type === Type.Hello).map((s) => s.at),
  };
}

test("with no answer, HELLO goes out at 2, 8 and 20 s, then every 10 s, 32 times at most", () => {
  const b = linkBlob();
  b.frame(FIRST[2]! + EVERY * 40);
  const at = b.hellos();
  assert.equal(at.length, HELLOS);
  assert.deepEqual(at.slice(0, 4), [...FIRST, FIRST[2]! + EVERY]);
  for (let k = 3; k < at.length; k++) assert.equal(at[k]! - at[k - 1]!, EVERY);
  assert.deepEqual(b.sent[0]!.body.subarray(0, 16), LINK_ID, "HELLO names the hunter");
});

test("a CHALLENGE gets its PROOF, but isn't an answer: the HELLOs go on until KNOWN", () => {
  const b = linkBlob();
  b.frame(FIRST[0]!);
  b.from(packet(Type.Challenge, Buffer.alloc(16, 0x33)));
  const proof = b.sent.at(-1)!;
  assert.equal(proof.type, Type.Proof);
  assert.deepEqual(proof.body.subarray(0, 16), LINK_ID);
  assert.equal(proof.body.length, 24, "the ID and its tag");
  // The proof, or the KNOWN for it, was lost (or the server restarted): the next HELLO still goes.
  b.frame(FIRST[1]! - FIRST[0]!);
  assert.equal(b.hellos().length, 2);
  b.from(packet(Type.Challenge, Buffer.alloc(16, 0x44)));
  const name = Buffer.alloc(32);
  name.write("hunter#1", "latin1");
  b.from(packet(Type.Known, name));
  b.frame(EVERY * 4);
  assert.equal(b.hellos().length, 2, "KNOWN: no HELLO more");
});

test("a KNOWN cut short isn't taken as the answer", () => {
  const b = linkBlob();
  b.frame(FIRST[0]!);
  b.from(packet(Type.Known, Buffer.alloc(8)));
  b.frame(FIRST[1]! - FIRST[0]!);
  assert.equal(b.hellos().length, 2);
});

test("FORGET stops the HELLOs and drops this save's link", () => {
  const b = linkBlob();
  b.frame(FIRST[0]!);
  b.from(packet(Type.Forget, LINK_ID));
  assert.deepEqual(b.cpu.bytes(saved("discord_id"), 16), Buffer.alloc(16));
  b.frame(EVERY * 4);
  assert.equal(b.hellos().length, 1);
});

test("an unlinked save says no HELLO; one linked later in the session says it at once", () => {
  const b = linkBlob({ linked: false });
  b.frame(FIRST[2]! + EVERY);
  assert.deepEqual(b.hellos(), []);
  b.link();
  b.frame();
  assert.deepEqual(b.hellos(), [FIRST[2]! + EVERY + 1]);
  b.frame(EVERY - 1);
  assert.equal(b.hellos().length, 1, "not the marks it passed, one a frame");
  b.frame();
  assert.equal(b.hellos().length, 2, "then every 10 s");
});

test("Online off and on again starts the HELLOs afresh, after an answer or the 32", () => {
  const b = linkBlob();
  b.frame(FIRST[0]!);
  b.from(packet(Type.Known, Buffer.alloc(32)));
  b.off();
  b.frame(FIRST[0]!);
  assert.equal(b.hellos().length, 2, "a new session proves itself again");
  b.frame(FIRST[2]! + EVERY * 40);
  assert.equal(b.hellos().length, 1 + HELLOS);
  b.off();
  b.frame(FIRST[0]!);
  assert.equal(b.hellos().length, 2 + HELLOS);
});

test("a CHALLENGE cut short, or to an unlinked save, gets no PROOF", () => {
  const b = linkBlob();
  b.frame(FIRST[0]!);
  b.from(packet(Type.Challenge, Buffer.alloc(8)));
  const unlinked = linkBlob({ linked: false });
  unlinked.from(packet(Type.Challenge, Buffer.alloc(16)));
  assert.deepEqual(
    [...b.sent, ...unlinked.sent].map((s) => s.type),
    [Type.Hello],
  );
});
