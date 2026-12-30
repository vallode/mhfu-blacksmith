// Sharing hunts (blob/hunt-share.c), with link.c alone on the CPU: the ghosts'
// calls and hunt-log.c's hunts are natives here, and the test plays the server
// (apps/adhoc-server/src/hunts.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects } from "../src/blob/link.js";
import { DISCORD_LINK_TEST_OBJECTS } from "./discord-link-test-object.js";
import { bootBlob } from "./game.js";
import { saved } from "./save-data.js";

const LNK1 = 0x314b4e4c;
const CHALLENGE = 2;
const KNOWN = 4;
const FORGET = 5;
const HUNT = 9;
const HUNT_ACK = 10;
const RESEND_EVERY = 150;
const SENDS = 6;
/** Hunts the save keeps (hunt-log.c's HUNT_LOG). */
const KEPT = 64;
const LOG_ID = 0x1a2b3c4d;
const CLOCK = 1_800_000_000;
const NATIVES = {
  rf_ghost_online_now: 0x08a80000,
  rf_ghost_to_beacon: 0x08a80010,
  rf_ghost_own_mac: 0x08a80020,
  rf_ghost_save_name: 0x08a80030,
  rf_window: 0x08a80040,
  rf_ghost_no_relay: 0x08a80050,
  rf_add_setting: 0x08a80060,
};
const LOG = {
  rf_hunts_recent: 0x08a80070,
  rf_hunts_now: 0x08a80080,
  rf_hunts_id: 0x08a80090,
  rf_hunts_extra: 0x08a800a0,
};
const RECORDS = 0x09a50000;
const IN = 0x09a40000;
const EXTRA = 0x09a60002; // even, not a word's: as the struct allows
const ID = Buffer.from(Array.from({ length: 16 }, (_, k) => 0xa0 + k));

function share({ linked = true, log = true, folder = "WHSTONE_FUC", withExtra = true } = {}) {
  const logExterns = withExtra
    ? LOG
    : {
        rf_hunts_recent: LOG.rf_hunts_recent,
        rf_hunts_now: LOG.rf_hunts_now,
        rf_hunts_id: LOG.rf_hunts_id,
      };
  const g = bootBlob({
    objects: decodeObjects(DISCORD_LINK_TEST_OBJECTS),
    externs: { ...NATIVES, ...(log && logExterns) },
    data: log ? { rf_hunts_folder: Buffer.from(`${folder}\0`) } : {},
  });
  const { cpu } = g;
  let count = 0;
  let frames = 0;
  const hunts: { number: number; at: number; packet: Buffer }[] = [];
  const rows: number[] = [];
  for (const at of Object.values(NATIVES)) cpu.native.set(at, () => 0);
  cpu.native.set(NATIVES.rf_ghost_online_now, () => 1);
  cpu.native.set(NATIVES.rf_ghost_own_mac, () => IN + 0x100);
  cpu.native.set(NATIVES.rf_add_setting, () => {
    rows.push(g.arg(0));
    return 0;
  });
  cpu.native.set(NATIVES.rf_ghost_to_beacon, () => {
    const packet = Buffer.from(cpu.bytes(g.arg(0), g.arg(1)));
    if (packet[4] === HUNT) hunts.push({ number: packet.readUInt32LE(36), at: frames, packet });
    return 1;
  });
  cpu.native.set(LOG.rf_hunts_now, () => CLOCK);
  cpu.native.set(LOG.rf_hunts_id, () => LOG_ID);
  cpu.native.set(LOG.rf_hunts_recent, () => {
    const back = g.arg(0);
    if (back >= KEPT || back >= count) return 0;
    const number = count - back;
    const at = RECORDS + (number % KEPT) * 128;
    cpu.write(at, Buffer.alloc(128, number));
    cpu.setU32(at, number);
    return at;
  });
  let extra: Buffer | null = null;
  let extraOf = 0;
  cpu.native.set(LOG.rf_hunts_extra, () => {
    extraOf = g.arg(0);
    if (!extra) return 0;
    cpu.write(EXTRA, extra);
    return EXTRA;
  });
  g.init();
  cpu.call(g.symbol("rf_link_init"), []);
  if (linked) cpu.write(saved("discord_id"), ID);
  const row = rows.find((at) => cpu.string(cpu.u32(at)) === "Share Hunt Stats");
  const from = (type: number, body = Buffer.alloc(0)) => {
    const p = Buffer.alloc(8 + body.length);
    p.writeUInt32LE(LNK1, 0);
    p[4] = type;
    body.copy(p, 8);
    cpu.write(IN, p);
    cpu.call(g.symbol("rf_link_packet"), [IN, p.length]);
  };
  return {
    cpu,
    row,
    hunts,
    numbers: () => hunts.map((h) => h.number),
    /** The hunter finishes `n` hunts. */
    finish: (n = 1) => (count += n),
    frame: (n = 1) => {
      for (let k = 0; k < n; k++, frames++) cpu.call(g.symbol("rf_link_frame"), []);
    },
    from,
    known: () => from(KNOWN, Buffer.alloc(32, "a")),
    ack: (number: number, status = 0) => {
      const body = Buffer.alloc(8);
      body.writeUInt32LE(number, 0);
      body[4] = status;
      from(HUNT_ACK, body);
    },
    off: () => cpu.call(g.symbol("rf_link_off"), []),
    set: (on: number) => cpu.call(cpu.u32(row! + 0x14), [on]),
    get: () => cpu.call(cpu.u32(row! + 0x10), []),
    help: () => cpu.string(cpu.u32(row! + 4)),
    shared: () => cpu.u32(saved("hunts_shared")),
    /** What rf_hunts_extra returns for the next send, or null for none. */
    setExtra: (bytes: Buffer | null) => {
      extra = bytes;
    },
    /** The record pointer rf_hunts_extra was last given. */
    extraOf: () => extraOf,
  };
}

test("off until it's turned on: nothing is sent, however well the server knows the hunter", () => {
  const s = share();
  assert.equal(s.get(), 0);
  s.finish(3);
  s.known();
  s.frame(RESEND_EVERY * 3);
  assert.deepEqual(s.numbers(), []);
});

test("turned on: only the hunts from then on, the oldest first, each once the last is answered", () => {
  const s = share();
  s.finish(5);
  s.set(1);
  assert.equal(s.get(), 1);
  s.known();
  s.frame(3);
  assert.deepEqual(s.numbers(), [], "none of those from before");
  s.finish(2);
  s.frame(3);
  assert.deepEqual(s.numbers(), [6]);
  s.ack(6);
  s.frame(3);
  assert.deepEqual(s.numbers(), [6, 7]);
  s.ack(7, 2);
  s.frame(RESEND_EVERY * 2);
  assert.deepEqual(s.numbers(), [6, 7], "one the server refused is done with too");
  assert.equal(s.shared(), 7);
});

test("the packet: the hunter's ID, the clock, the disc and the record as the save has it", () => {
  const s = share();
  s.set(1);
  s.finish();
  s.known();
  s.frame();
  const { packet } = s.hunts[0]!;
  assert.equal(packet.length, 196);
  assert.equal(packet.readUInt32LE(0), LNK1);
  assert.deepEqual(packet.subarray(8, 24), ID);
  assert.equal(packet.readUInt32LE(24), CLOCK);
  assert.equal(packet.toString("latin1", 28, 32), "FUC\0");
  assert.equal(packet.readUInt32LE(32), LOG_ID);
  assert.equal(packet.readUInt32LE(36), 1);
  assert.deepEqual(packet.subarray(40, 164), Buffer.alloc(124, 1));
  assert.deepEqual(packet.subarray(164), Buffer.alloc(32), "no extra: zeros");
  const none = share({ folder: "" });
  none.set(1);
  none.finish();
  none.known();
  none.frame();
  assert.deepEqual(none.hunts[0]!.packet.subarray(28, 32), Buffer.alloc(4), "no folder: no disc");
});

test("not before the server knows the hunter: a CHALLENGE isn't enough, and Online off ends it", () => {
  const s = share();
  s.set(1);
  s.finish();
  s.frame(3);
  s.from(CHALLENGE, Buffer.alloc(16));
  s.frame(3);
  assert.deepEqual(s.numbers(), []);
  s.known();
  s.frame();
  assert.deepEqual(s.numbers(), [1]);
  s.off();
  s.frame(RESEND_EVERY * 2);
  assert.deepEqual(s.numbers(), [1], "the new login hasn't proven itself");
  s.known();
  s.frame();
  assert.deepEqual(s.numbers(), [1, 1]);
});

test("no answer: again every 5 s, 6 times, then not until Online comes on again", () => {
  const s = share();
  s.set(1);
  s.finish();
  s.known();
  s.frame(RESEND_EVERY * 20);
  assert.equal(s.hunts.length, SENDS);
  assert.ok(s.hunts[1]!.at - s.hunts[0]!.at >= RESEND_EVERY);
  s.off();
  s.known();
  s.frame();
  assert.equal(s.hunts.length, SENDS + 1);
});

test("another hunt's answer, or one cut short, isn't taken for this one's", () => {
  const s = share();
  s.ack(1); // nothing sent yet
  s.set(1);
  s.finish(2);
  s.known();
  s.frame();
  s.ack(2);
  s.from(HUNT_ACK, Buffer.from([1, 0, 0, 0]));
  assert.equal(s.shared(), 0);
  s.ack(1);
  assert.equal(s.shared(), 1);
});

test("turned off it stops, and the hunts from while it was off are never sent", () => {
  const s = share();
  s.set(1);
  s.finish();
  s.known();
  s.frame();
  s.set(0);
  s.ack(1); // late: what it answers is no longer waited for
  s.finish(3);
  s.frame(RESEND_EVERY * 2);
  s.set(1);
  s.finish();
  s.frame();
  assert.deepEqual(s.numbers(), [1, 5]);
});

test("more hunts than the save keeps: the ones it still has are sent", () => {
  const s = share();
  s.set(1);
  s.finish(KEPT + 10);
  s.known();
  s.frame();
  s.ack(11);
  s.frame();
  assert.deepEqual(s.numbers(), [11, 12]);
});

test("an unlinked hunter can't turn it on, and FORGET turns it off", () => {
  const s = share({ linked: false });
  s.set(1);
  assert.equal(s.get(), 0);
  const l = share();
  l.set(1);
  l.from(FORGET, ID);
  assert.equal(l.cpu.u8(saved("share_hunts")), 0);
  l.cpu.write(saved("discord_id"), ID);
  assert.equal(l.get(), 0, "linked again, it's still to be turned on");
});

const EXTRA_BYTES = Buffer.from(Array.from({ length: 32 }, (_, k) => 0x40 + k));

test("the packet carries the hunt's extra after its record", () => {
  const s = share();
  s.set(1);
  s.finish();
  s.known();
  s.setExtra(EXTRA_BYTES);
  s.frame();
  const { packet } = s.hunts[0]!;
  assert.equal(packet.length, 196);
  assert.equal(packet.readUInt32LE(36), 1, "the record's offset doesn't move");
  assert.deepEqual(packet.subarray(164), EXTRA_BYTES);
  assert.equal(s.extraOf(), RECORDS + 128, "rf_hunts_extra gets the saved record");
});

test("without an extra, or an older hunt-log without one, its 32 bytes are zero", () => {
  const s = share();
  s.set(1);
  s.finish();
  s.known();
  s.frame();
  assert.equal(s.hunts[0]!.packet.length, 196);
  assert.deepEqual(s.hunts[0]!.packet.subarray(164), Buffer.alloc(32));

  const old = share({ withExtra: false });
  old.set(1);
  old.finish();
  old.known();
  old.frame();
  assert.equal(old.hunts[0]!.packet.length, 196);
  assert.deepEqual(old.hunts[0]!.packet.subarray(164), Buffer.alloc(32));
});

test("one after the other: an extra never carries over to the next hunt", () => {
  const s = share();
  s.set(1);
  s.setExtra(EXTRA_BYTES);
  s.finish();
  s.known();
  s.frame();
  s.ack(1);
  s.setExtra(null);
  s.finish();
  s.frame();
  s.ack(2);
  const other = Buffer.alloc(32, 0xa5);
  s.setExtra(other);
  s.finish();
  s.frame();
  assert.deepEqual(s.numbers(), [1, 2, 3]);
  assert.deepEqual(s.hunts[0]!.packet.subarray(164), EXTRA_BYTES);
  assert.deepEqual(
    s.hunts[1]!.packet.subarray(164),
    Buffer.alloc(32),
    "the next hunt without one has zeros, not the last one's",
  );
  assert.deepEqual(s.hunts[2]!.packet.subarray(164), other);
});

test("its help fits the window, and there's no row without hunt statistics", () => {
  const help = share().help();
  const lines = help.split("\n");
  assert.ok(lines.length <= 6);
  for (const line of lines) assert.ok(line.length <= 26, line);
  assert.match(help, /pacts,\nyour build, rank, faints/);
  assert.match(help.replace(/\n/g, " "), /\/unlink there deletes them/);
  const none = share({ log: false });
  assert.equal(none.row, undefined);
  none.known();
  none.frame(3);
  none.ack(1);
  assert.deepEqual(none.numbers(), []);
});
