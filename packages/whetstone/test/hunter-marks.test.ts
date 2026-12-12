import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { decodeObjects } from "../src/blob/link.js";
import { HUNTER_MARKS_OBJECTS } from "../src/blob/hunter-marks-object.js";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { findIconCall } from "../src/patches/hunter-marks.js";
import { memorySource } from "./fixtures.js";
import { HUD, SAVE, bootBlob } from "./game.js";
import { realDisc, type Region } from "./real-discs.js";
import { saved } from "./save-data.js";

/** The weapon icon's call and `cap` on each disc (`blob/hunter-marks.c`). */
const EXPECTED: Record<Region, { call: number; cap: number }> = {
  EU: { call: 0x088357c8, cap: 0x0882a9dc },
  US: { call: 0x088357c8, cap: 0x0882a9dc },
  JP: { call: 0x088357f0, cap: 0x0882b078 },
  FUC: { call: 0x088357f0, cap: 0x0882b078 },
};

for (const region of Object.keys(EXPECTED) as Region[]) {
  const disc = realDisc(region);
  test(
    `the name tags' weapon icon call is found on the ${region} disc`,
    { skip: disc.skip },
    async () => {
      const source = new OverlaySource(memorySource(readFileSync(disc.path)));
      const game = await loadGame(source, new PatchableImage(source).iso);
      assert.deepEqual(findIconCall(game), EXPECTED[region]);
    },
  );
}

/* --- The blob (blob/hunter-marks.c) on the CPU: a hall of two, the local hunter player 0. --- */

const CAP = 0x0882a9dc;
const TAG_CALL = 0x088357c8;
/** Another call to cap, which another feature might take. */
const OTHER_CALL = 0x08830000;
const PAD_READ = 0x08868f50;
const CTRL = 0x09a40000;
const NET = {
  rf_marks_cap: CAP,
  rf_marks_site: FIRST_CALL_SITE,
  rf_fill: 0x0882e000,
  rf_marks_state: 0x08a631a0,
  rf_marks_online: 0x100,
  rf_marks_link: 0x08a70000,
  rf_marks_players: 0x08a70100,
  rf_marks_units: 0x08a70104,
  rf_marks_members: 0x08a70108,
  rf_marks_pdp_create: 0x0890e3f8,
  rf_marks_pdp_delete: 0x0890e400,
  rf_marks_pdp_send: 0x0890e430,
  rf_marks_pdp_recv: 0x0890e440,
  rf_marks_ether: 0x0890e460,
};
const STATE = 0x09a30000;
const PLAYERS = 0x09a50000;
const UNITS = 0x09a4f07c;
const MEMBERS = 0x09a60000;
const UNIT = (n: number) => 0x09b70000 + n * 0x1000;
const OWN_MAC = [0, 2, 3, 4, 5, 6];
const THEIR_MAC = [0, 2, 9, 9, 9, 9];
const THEIR_ID = [1, 2, 3, 4, 5, 6, 7, 8];
const BEACON = Buffer.from([0x3e, 0x5d, 0x1a, 0xbe, 0x7b, 0xd8]);
const LNK1 = 0x314b4e4c;
const SOCKET = 7;
const LINK_ID = Buffer.from(Array.from({ length: 16 }, (_, k) => 0xa0 + k));

function linkPacket(type: number, body: Buffer = Buffer.alloc(0)) {
  const out = Buffer.alloc(8 + body.length);
  out.writeUInt32LE(LNK1, 0);
  out[4] = type;
  body.copy(out, 8);
  return out;
}

/** MARKS: these MACs' marks. */
function marksAnswer(entries: [number[], number][]) {
  const body = Buffer.alloc(4 + entries.length * 8);
  body[0] = entries.length;
  entries.forEach(([mac, mark], k) => {
    Buffer.from(mac).copy(body, 4 + k * 8);
    body[4 + k * 8 + 6] = mark;
  });
  return linkPacket(12, body);
}

function marksBlob() {
  const g = bootBlob({
    objects: decodeObjects(HUNTER_MARKS_OBJECTS),
    externs: NET,
    hooks: {
      calls: [
        { call: TAG_CALL, target: CAP },
        { call: OTHER_CALL, target: CAP },
      ],
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
    },
    stubs: [PAD_READ],
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  g.init(0, SAVE);
  // Online, the net all up.
  cpu.setU32(NET.rf_marks_state, STATE);
  cpu.setU32(STATE + NET.rf_marks_online, 1);
  cpu.setU8(NET.rf_marks_link, 1);
  cpu.setU8(NET.rf_marks_link + 5, 4);
  // Two units: slot 0 the local hunter (player 0), slot 1 player 1, a member of the hall.
  cpu.setU32(NET.rf_marks_units, UNITS);
  cpu.setU32(NET.rf_marks_players, PLAYERS);
  cpu.setU32(NET.rf_marks_members, MEMBERS);
  cpu.setU8(PLAYERS + 0x28, 0);
  for (const n of [0, 1]) {
    cpu.setU32(UNITS + 0xc + n * 4, UNIT(n));
    cpu.setU16(UNIT(n) + 0x1e6, n);
  }
  THEIR_ID.forEach((v, k) => cpu.setU8(PLAYERS + 0x30 + 0x8c + 0x81 + k, v));
  const member = MEMBERS + 0x57c + 0xc8;
  cpu.write(member, Buffer.from(THEIR_MAC));
  THEIR_ID.forEach((v, k) => cpu.setU8(member + 0x10 + 0x81 + k, v));

  cpu.native.set(NET.rf_marks_ether, () => (cpu.write(arg(0), Buffer.from(OWN_MAC)), 0));
  cpu.native.set(NET.rf_marks_pdp_create, () => SOCKET);
  cpu.native.set(NET.rf_marks_pdp_delete, () => 0);
  const sent: Buffer[] = [];
  cpu.native.set(NET.rf_marks_pdp_send, () => {
    assert.deepEqual(cpu.bytes(arg(1), 6), BEACON);
    sent.push(Buffer.from(cpu.bytes(arg(3), cpu.reg[8]! >>> 0)));
    return 0;
  });
  const inbox: Buffer[] = [];
  cpu.native.set(NET.rf_marks_pdp_recv, () => {
    const next = inbox.shift();
    if (!next) return 0x80410709;
    cpu.write(arg(1), BEACON);
    cpu.write(arg(3), next);
    cpu.setU32(cpu.reg[8]! >>> 0, next.length);
    return 0;
  });
  let fills = 0;
  cpu.native.set(NET.rf_fill, () => (fills++, 0));
  const caps: number[] = [];
  cpu.native.set(CAP, () => (caps.push(arg(3)), 0));
  return {
    cpu,
    sent,
    inbox,
    frames: (n: number) => {
      for (let k = 0; k < n; k++) cpu.call(hooks.stubs[0]!, [CTRL]);
    },
    /** The tag of unit slot `slot` through `call` (0: the tag's, 1: another): "mark" or "icon". */
    tag: (slot: number, call = 0) => {
      fills = 0;
      caps.length = 0;
      cpu.reg[18] = slot;
      cpu.call(hooks.calls[call]!, [HUD, 100, 50, 0x77]);
      return fills > 0 && !caps.length ? "mark" : caps.length && !fills ? "icon" : "both";
    },
    link: () => {
      cpu.write(saved("discord_id"), LINK_ID);
      cpu.write(saved("discord_key"), Buffer.alloc(16, 0x5a));
    },
    types: () => sent.map((p) => p[4]),
  };
}

test("a hall member's mark replaces the weapon icon on their tag; the others keep it", () => {
  const b = marksBlob();
  b.frames(30); // the socket opens on the first try, and asks
  assert.deepEqual(b.types(), [11]);
  b.inbox.push(marksAnswer([[THEIR_MAC, 1]]));
  b.frames(1);
  assert.equal(b.tag(1), "mark");
  assert.equal(b.tag(0), "icon", "the local hunter has no mark");
  b.inbox.push(marksAnswer([[OWN_MAC, 1]]));
  b.frames(1);
  assert.equal(b.tag(0), "mark");
  assert.equal(b.tag(1), "icon", "a new answer replaces the last");
});

test("only the tag's call is taken: another call to cap, with the same $s2, is the game's", () => {
  const b = marksBlob();
  b.frames(30);
  b.inbox.push(marksAnswer([[THEIR_MAC, 1]]));
  b.frames(1);
  assert.equal(b.tag(1, 0), "mark");
  assert.equal(b.tag(1, 1), "icon");
});

test("a linked save proves itself once the hall answers; FORGET clears its link and stops the HELLOs", () => {
  const b = marksBlob();
  b.link();
  b.frames(30);
  assert.deepEqual(b.types(), [11], "no HELLO before the first answer");
  b.inbox.push(marksAnswer([]));
  b.frames(1);
  b.frames(1);
  assert.deepEqual(b.types(), [11, 1], "HELLO once the beacon answered");
  b.inbox.push(linkPacket(5, LINK_ID)); // FORGET: this save's ID
  b.frames(1);
  assert.deepEqual(b.cpu.bytes(saved("discord_id"), 16), Buffer.alloc(16), "the link is gone");
  assert.deepEqual(b.cpu.bytes(saved("discord_key"), 16), Buffer.alloc(16));
  b.frames(600);
  assert.equal(b.types().filter((t) => t === 1).length, 1, "no HELLO after FORGET");
});

test("a FORGET for another ID stops the HELLOs but keeps this save's link", () => {
  const b = marksBlob();
  b.link();
  b.frames(30);
  b.inbox.push(marksAnswer([]));
  b.frames(2);
  b.inbox.push(linkPacket(5, Buffer.alloc(16, 0x11)));
  b.frames(1);
  assert.deepEqual(b.cpu.bytes(saved("discord_id"), 16), LINK_ID);
  b.frames(600);
  assert.equal(b.types().filter((t) => t === 1).length, 1);
});

test("without FORGET or KNOWN, a linked save sends HELLO four times, 5 s apart", () => {
  const b = marksBlob();
  b.link();
  b.frames(30);
  b.inbox.push(marksAnswer([]));
  b.frames(900);
  assert.equal(b.types().filter((t) => t === 1).length, 4);
});
