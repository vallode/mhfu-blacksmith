/**
 * Signal bars (blob/signal-bars.c) on the CPU: a hall of two, the local
 * hunter player 0 and a member player 1, timing PINGs against a clock the
 * test moves, and the bars drawn in place of the quest name plates' icons.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects } from "../src/blob/link.js";
import { SIGNAL_BARS_OBJECTS } from "../src/blob/signal-bars-object.js";
import { HUNTER_MARKS_OBJECTS } from "../src/blob/hunter-marks-object.js";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { HUD, SAVE, NET_EXTERNS_AT, SHARED_PORT, bootBlob, netShareObjects } from "./game.js";
import { saved } from "./save-data.js";

const SPRITE = 0x0882b624;
const CAP = 0x0882a9dc;
const PLATE_CALL = 0x08841c30;
/** Another hooked call, to something else: not a plate's. */
const OTHER_CALL = 0x08830000;
const COLOURS = 0x0893abac;
const PAD_READ = 0x08868f50;
const CTRL = 0x09a40000;
const EXTERNS = {
  rf_signal_site: FIRST_CALL_SITE,
  rf_signal_mode: 2,
  rf_add_setting: 0x08a80020,
  rf_fill: 0x0882e000,
  sceKernelGetSystemTimeLow: 0x08a80010,
  rf_who_plate_colours: COLOURS,
  rf_who_players: 0x08a70100,
  rf_who_units: 0x08a70104,
  rf_who_members: 0x08a70108,
  ...NET_EXTERNS_AT,
};
/** Hunter marks' own, for the two together. */
const MARKS_EXTERNS = {
  rf_printer: 0x08a7f000,
  rf_text_draw: 0x08a7f040,
  rf_marks_cap: CAP,
  rf_marks_lists: 0x08a7f080,
  rf_marks_link: 0x08a7f0c0,
  rf_marks_site: FIRST_CALL_SITE + 1,
  rf_marks_plate_site: FIRST_CALL_SITE,
  rf_ghost_online_now: 0x08a80000,
};
/** The frame's display lists, which a mark's sprite goes into. */
const LISTS = 0x09c00000;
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
const ONLINE_LAN = 0x08a80030;
const PING = 23;
const PINGS = 24;
const NONE = 0xffff;
/** In a told round trip: the connection is unsteady. */
const UNSTEADY = 0x8000;
const GREEN = 0x6cd84c;
const YELLOW = 0xf0c830;
const RED = 0xe84030;
const GREY = 0x494949;
const BODIES = new Set([GREEN, YELLOW, RED, GREY]);
const BAR_FILLS = 16;

/** PINGS: the stamp back, then each member's MAC and round trip. */
function pingsAnswer(
  stamp: number,
  members: [number[], number][],
  { type = PINGS, count = -1 } = {},
) {
  const out = Buffer.alloc(16 + members.length * 8);
  out.writeUInt32LE(LNK1, 0);
  out[4] = type;
  out.writeUInt32LE(stamp >>> 0, 8);
  out[12] = count < 0 ? members.length : count;
  members.forEach(([mac, ms], k) => {
    Buffer.from(mac).copy(out, 16 + k * 8);
    out.writeUInt16LE(ms, 16 + k * 8 + 6);
  });
  return out;
}

/** MARKS: one hunter's mark. */
function marksAnswer(mac: number[], mark: number) {
  const out = Buffer.alloc(8 + 4 + 8);
  out.writeUInt32LE(LNK1, 0);
  out[4] = 12;
  out[8] = 1;
  Buffer.from(mac).copy(out, 12);
  out[18] = mark;
  return out;
}

/** `mode` is the disc's choice (1 off, 2 on), `chosen` the START menu's, 0 or none for the disc's. */
function signalBlob({ marks = false, mode = 2, chosen = 0, lan = false } = {}) {
  const g = bootBlob({
    objects: [
      ...decodeObjects(SIGNAL_BARS_OBJECTS),
      ...(marks ? decodeObjects(HUNTER_MARKS_OBJECTS) : []),
      ...netShareObjects(),
    ],
    externs: {
      ...EXTERNS,
      rf_signal_mode: mode,
      ...(marks ? MARKS_EXTERNS : {}),
      ...(lan && { rf_online_lan: ONLINE_LAN }),
    },
    hooks: {
      calls: [
        { call: PLATE_CALL, target: SPRITE },
        { call: OTHER_CALL, target: CAP },
      ],
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
    },
    stubs: [PAD_READ],
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const added: number[] = [];
  cpu.native.set(EXTERNS.rf_add_setting, () => (added.push(cpu.reg[4]! >>> 0), 0));
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  g.init(0, SAVE);
  cpu.setU8(saved("signal_bars", SAVE), chosen);
  let clock = 1_000_000;
  cpu.native.set(EXTERNS.sceKernelGetSystemTimeLow, () => clock >>> 0);
  if (marks) cpu.native.set(MARKS_EXTERNS.rf_ghost_online_now, () => 0);
  // Online, the net all up.
  cpu.setU32(EXTERNS.rf_net_state, STATE);
  const online = (on: boolean) => {
    cpu.setU32(STATE + EXTERNS.rf_net_online, on ? 1 : 0);
    cpu.setU8(EXTERNS.rf_net_link, 1);
    cpu.setU8(EXTERNS.rf_net_link + 5, 4);
  };
  online(true);
  // Two units: slot 0 the local hunter (player 0), slot 1 player 1, a member of the hall.
  cpu.setU32(EXTERNS.rf_who_units, UNITS);
  cpu.setU32(EXTERNS.rf_who_players, PLAYERS);
  cpu.setU32(EXTERNS.rf_who_members, MEMBERS);
  cpu.setU8(PLAYERS + 0x28, 0);
  const unit = (slot: number, player: number, type = 0, flags = 1) => {
    cpu.setU32(UNITS + 0xc + slot * 4, UNIT(slot));
    cpu.setU16(UNIT(slot) + 0x1e6, player);
    cpu.setU8(UNIT(slot) + 0x1e8, type);
    cpu.setU32(UNIT(slot) + 4, flags);
  };
  unit(0, 0);
  unit(1, 1);
  THEIR_ID.forEach((v, k) => cpu.setU8(PLAYERS + 0x30 + 0x8c + 0x81 + k, v));
  const member = MEMBERS + 0x57c + 0xc8;
  cpu.write(member, Buffer.from(THEIR_MAC));
  THEIR_ID.forEach((v, k) => cpu.setU8(member + 0x10 + 0x81 + k, v));

  cpu.native.set(EXTERNS.rf_net_ether, () => (cpu.write(arg(0), Buffer.from(OWN_MAC)), 0));
  let opened = 0;
  let deleted = 0;
  // The one socket, the features' shared one, numbered by its port.
  cpu.native.set(EXTERNS.rf_net_pdp_create, () => {
    assert.equal(arg(1), SHARED_PORT);
    opened++;
    return arg(1);
  });
  cpu.native.set(
    EXTERNS.rf_net_pdp_delete,
    () => (assert.equal(arg(0), SHARED_PORT), deleted++, 0),
  );
  let onLan = false;
  cpu.native.set(ONLINE_LAN, () => (onLan ? 1 : 0));
  const sent: Buffer[] = [];
  const marksSent: Buffer[] = [];
  cpu.native.set(EXTERNS.rf_net_pdp_send, () => {
    assert.equal(arg(0), SHARED_PORT);
    assert.deepEqual(cpu.bytes(arg(1), 6), BEACON);
    assert.equal(arg(2), SHARED_PORT, "to the beacon's same port");
    const packet = Buffer.from(cpu.bytes(arg(3), cpu.reg[8]! >>> 0));
    (packet[4] === PING ? sent : marksSent).push(packet);
    return 0;
  });
  const inbox: { from: Buffer; data: Buffer }[] = [];
  let recvFails = false;
  cpu.native.set(EXTERNS.rf_net_pdp_recv, () => {
    assert.equal(arg(0), SHARED_PORT);
    if (recvFails) return 0x80410001;
    const next = inbox.shift();
    if (!next) return 0x80410709;
    cpu.write(arg(1), next.from);
    cpu.write(arg(3), next.data);
    cpu.setU32(cpu.reg[8]! >>> 0, next.data.length);
    return 0;
  });
  const fills: { x: number; y: number; w: number; h: number; rgb: number }[] = [];
  // EABI: hud, x, y, w, h, r, g, b in $a0-$t3, alpha on the stack.
  cpu.native.set(EXTERNS.rf_fill, () => {
    fills.push({
      x: arg(1),
      y: arg(2),
      w: arg(3),
      h: cpu.reg[8]! >>> 0,
      rgb: ((cpu.reg[9]! & 0xff) << 16) | ((cpu.reg[10]! & 0xff) << 8) | (cpu.reg[11]! & 0xff),
    });
    return 0;
  });
  let marksDrawn = 0;
  cpu.setU32(MARKS_EXTERNS.rf_marks_lists, LISTS);
  cpu.setU32(LISTS + 0x80198, LISTS + 0x198);
  cpu.native.set(MARKS_EXTERNS.rf_marks_link, () => (marksDrawn++, 0));
  let icons = 0;
  cpu.native.set(SPRITE, () => (icons++, 0));
  cpu.native.set(CAP, () => 0);
  return {
    cpu,
    sent,
    lan: (on: boolean) => (onLan = on),
    tick: (ms: number) => (clock += ms * 1000),
    frames: (n: number) => {
      for (let k = 0; k < n; k++) cpu.call(hooks.stubs[0]!, [CTRL]);
    },
    /** The last PING's stamp and the round trip it told. */
    lastPing: () => {
      const p = sent.at(-1)!;
      assert.equal(p.readUInt32LE(0), LNK1);
      assert.equal(p[4], PING);
      assert.equal(p.length, 16);
      return { stamp: p.readUInt32LE(8), ms: p.readUInt16LE(12) };
    },
    answer: (data: Buffer, from: Buffer = BEACON) => inbox.push({ from, data }),
    marksSent,
    /** The `rf_setting`s it added: its name, choices, `get` and `set`. */
    settings: () =>
      added.map((at) => ({
        name: cpu.string(cpu.u32(at)),
        choices: Array.from({ length: cpu.u32(at + 12) }, (_, k) =>
          cpu.string(cpu.u32(cpu.u32(at + 8) + k * 4)),
        ),
        get: () => cpu.call(cpu.u32(at + 16), []) >>> 0,
        set: (choice: number) => cpu.call(cpu.u32(at + 20), [choice]),
        group: cpu.u32(at + 24),
      })),
    /** The START menu's choice: 1 off, 2 on. */
    saved: () => cpu.u8(saved("signal_bars", SAVE)),
    choose: (c: number) => cpu.setU8(saved("signal_bars", SAVE), c),
    /**
     * The plate of player `n` (its colour in $s0), its icon at (40, 60): the
     * bars' bodies' colours left to right and their top left, or undefined
     * when none were drawn; and whether the game's icon was drawn.
     */
    plate: (n: number, { call = 0, s0 = COLOURS + n * 4 } = {}) => {
      fills.length = 0;
      marksDrawn = 0;
      icons = 0;
      cpu.reg[16] = s0;
      cpu.reg[8] = 0xff;
      cpu.reg[9] = 0xff;
      cpu.reg[10] = 0x1e0;
      cpu.reg[11] = 0;
      cpu.call(hooks.calls[call]!, [HUD, 40, 60, 0xff]);
      // The bars are 16 fills, three of them bodies in a level's colour or grey.
      const bodies = fills
        .filter((f) => f.w === 3 && f.h > 1 && BODIES.has(f.rgb))
        .sort((a, b) => a.x - b.x);
      const drawn = bodies.length === 3;
      return {
        icon: icons > 0,
        /** Hunter marks' marks, and fills that aren't the bars'. */
        others: marksDrawn + fills.length - (drawn ? BAR_FILLS : 0),
        bars: drawn
          ? {
              lit: bodies.map((f) => f.rgb),
              x: Math.min(...fills.map((f) => f.x)),
              y: Math.min(...fills.map((f) => f.y)),
              bottom: Math.max(...fills.map((f) => f.y + f.h)),
              right: Math.max(...fills.map((f) => f.x + f.w)),
            }
          : undefined,
      };
    },
    unit,
    online,
    sockets: () => ({ opened, deleted }),
    failReceives: () => (recvFails = true),
  };
}

test("online, a PING goes to the beacon at once from the shared socket, then every second", () => {
  const b = signalBlob();
  b.frames(1); // the socket opens on the first try, and pings
  assert.deepEqual(b.sockets(), { opened: 1, deleted: 0 });
  assert.equal(b.sent.length, 1);
  assert.deepEqual(b.lastPing(), { stamp: 1_000_000, ms: NONE }, "no round trip yet");
  b.frames(29);
  assert.equal(b.sent.length, 1);
  b.frames(1);
  assert.equal(b.sent.length, 2);
});

test("its own plate shows its round trip: the answer's time, smoothed, and told in the next PING", () => {
  const b = signalBlob();
  b.frames(1);
  const { stamp } = b.lastPing();
  b.tick(40);
  b.answer(pingsAnswer(stamp, []));
  b.frames(1);
  assert.deepEqual(b.plate(0).bars?.lit, [GREEN, GREEN, GREEN]);
  b.frames(29);
  assert.equal(b.lastPing().ms, 40);
  // 200 ms: smoothed to (40 × 3 + 200) / 4 = 80.
  const next = b.lastPing().stamp;
  b.tick(200);
  b.answer(pingsAnswer(next, []));
  b.frames(1);
  b.frames(29);
  assert.equal(b.lastPing().ms, 80);
});

test("the bars take the icon's place, top and bottom on its ring", () => {
  const b = signalBlob();
  b.frames(1);
  b.answer(pingsAnswer(b.lastPing().stamp, []));
  b.frames(1);
  const p = b.plate(0);
  assert.equal(p.icon, false, "the game's icon isn't drawn");
  assert.equal(p.others, 0);
  assert.deepEqual(
    { x: p.bars!.x, y: p.bars!.y, right: p.bars!.right, bottom: p.bars!.bottom },
    { x: 40, y: 60 + 2, right: 40 + 13, bottom: 60 + 2 + 12 },
  );
});

test("a member's bars are the round trip the server lists for its MAC, by how long", () => {
  const b = signalBlob();
  b.frames(1);
  // Each answered in turn: once answered, the socket isn't read until the next PING.
  const answer = (members: [number[], number][]) => {
    b.answer(pingsAnswer(b.lastPing().stamp, members));
    b.frames(1);
    const plate = b.plate(1);
    b.frames(29);
    return plate;
  };
  for (const [ms, lit] of [
    [149, [GREEN, GREEN, GREEN]],
    [150, [GREEN, GREEN, GREY]],
    [299, [GREEN, GREEN, GREY]],
    [300, [YELLOW, GREY, GREY]],
    [449, [YELLOW, GREY, GREY]],
    [450, [RED, GREY, GREY]],
    [UNSTEADY | 40, [RED, GREY, GREY]],
    [NONE, [GREY, GREY, GREY]],
  ] as const) {
    assert.deepEqual(answer([[THEIR_MAC, ms]]).bars?.lit, lit, `${ms} ms`);
  }
  const other = answer([[[0, 2, 7, 7, 7, 7], 50]]);
  assert.equal(other.bars, undefined, "not listed (an older Whetstone): no bars");
  assert.equal(other.icon, true, "the weapon icon instead");
});

/** PINGs a second apart, each answered after so many ms (undefined: not at all). */
function weather(b: ReturnType<typeof signalBlob>, answers: (number | undefined)[]) {
  for (const ms of answers) {
    const { stamp } = b.lastPing();
    b.tick(ms ?? 0);
    if (ms !== undefined) b.answer(pingsAnswer(stamp, [[THEIR_MAC, 60]]));
    b.frames(1);
    b.tick(1000 - (ms ?? 0));
    b.frames(29);
  }
}
const steady = (n: number, ms = 40) => Array.from({ length: n }, () => ms);

test("a member's bars are the whole way: this disc's round trip and theirs", () => {
  const b = signalBlob();
  b.frames(1);
  weather(b, steady(3, 120));
  assert.deepEqual(b.plate(0).bars?.lit, [GREEN, GREEN, GREEN], "its own alone");
  assert.deepEqual(b.plate(1).bars?.lit, [GREEN, GREEN, GREY], "120 and their 60");
});

test("three late PINGs of the last 16 are an unsteady connection: its own bars red, and told", () => {
  const b = signalBlob();
  b.frames(1);
  weather(b, [...steady(4), 400, ...steady(4), 400, ...steady(4)]);
  assert.deepEqual(b.plate(0).bars?.lit, [GREEN, GREEN, GREEN], "two aren't");
  assert.ok(b.lastPing().ms < UNSTEADY);
  weather(b, [400, ...steady(4)]);
  assert.deepEqual(b.plate(0).bars?.lit, [RED, GREY, GREY]);
  assert.equal(b.lastPing().ms & UNSTEADY, UNSTEADY);
  assert.ok((b.lastPing().ms & ~UNSTEADY) < 150, "with its round trip");
  assert.deepEqual(b.plate(1).bars?.lit, [GREEN, GREEN, GREEN], "not the members' fault");
  weather(b, steady(16));
  assert.deepEqual(b.plate(0).bars?.lit, [GREEN, GREEN, GREEN], "and it passes");
});

test("PINGs not answered by the next are late too; far but steady isn't unsteady", () => {
  const b = signalBlob();
  b.frames(1);
  weather(b, [...steady(2), undefined, 40, undefined, 40, undefined, 40]);
  assert.deepEqual(b.plate(0).bars?.lit, [RED, GREY, GREY]);
  const far = signalBlob();
  far.frames(1);
  weather(far, steady(20, 350));
  assert.deepEqual(far.plate(0).bars?.lit, [YELLOW, GREY, GREY]);
  assert.equal(far.lastPing().ms, 350);
});

test("on a LAN the icons stay, though PINGs went out before the scan said it was one", () => {
  const g = signalBlob({ lan: true });
  g.frames(1);
  assert.equal(g.sent.length, 1);
  g.lan(true);
  g.frames(600);
  assert.equal(g.sent.length, 1);
  const own = g.plate(0);
  assert.equal(own.bars, undefined);
  assert.equal(own.icon, true);
});

test("with no answer for 5 seconds its own bars go dark and the members' go", () => {
  const b = signalBlob();
  b.frames(1);
  b.answer(pingsAnswer(b.lastPing().stamp, [[THEIR_MAC, 60]]));
  b.frames(1);
  b.frames(150);
  assert.deepEqual(b.plate(0).bars?.lit, [GREEN, GREEN, GREEN], "within 5 s");
  b.frames(1);
  assert.deepEqual(b.plate(0).bars?.lit, [GREY, GREY, GREY]);
  assert.equal(b.plate(1).bars, undefined);
  b.frames(29);
  assert.equal(b.lastPing().ms, NONE, "and tells none");
});

test("before any answer its own bars are dark, and nobody else has any", () => {
  const b = signalBlob();
  b.frames(1);
  assert.deepEqual(b.plate(0).bars?.lit, [GREY, GREY, GREY]);
  assert.equal(b.plate(1).bars, undefined);
});

test("answers that aren't a round trip are ignored", () => {
  const b = signalBlob();
  b.frames(1);
  const stamp = b.lastPing().stamp;
  const bad: [string, Buffer, Buffer?][] = [
    ["not from the beacon", pingsAnswer(stamp, []), Buffer.from(THEIR_MAC)],
    ["another type", pingsAnswer(stamp, [], { type: 12 })],
    ["more members than its room", pingsAnswer(stamp, [[THEIR_MAC, 50]], { count: 16 })],
    ["shorter than its count", pingsAnswer(stamp, [[THEIR_MAC, 50]], { count: 2 })],
    ["too short for its header", pingsAnswer(stamp, []).subarray(0, 15)],
    ["another magic", Buffer.concat([Buffer.from("XXXX"), pingsAnswer(stamp, []).subarray(4)])],
    ["a PING more than 5 s old", pingsAnswer(stamp - 5_000_001, [])],
  ];
  for (const [why, data, from] of bad) {
    b.answer(data, from);
    b.frames(1);
    assert.deepEqual(b.plate(0).bars?.lit, [GREY, GREY, GREY], why);
  }
  b.answer(pingsAnswer(stamp - 5_000_000, []));
  b.frames(1);
  assert.equal(b.plate(0).bars?.lit.length, 3, "5 s exactly still counts");
  assert.deepEqual(b.plate(0).bars?.lit, [RED, GREY, GREY]);
});

test("only a plate's icon call, with a plate's colour and one hunter in it, gets bars", () => {
  const b = signalBlob();
  b.frames(1);
  b.answer(pingsAnswer(b.lastPing().stamp, [[THEIR_MAC, 60]]));
  b.frames(1);
  assert.equal(b.plate(1, { call: 1 }).bars, undefined, "another call");
  assert.equal(b.plate(1, { s0: COLOURS + 2 }).bars, undefined, "between colours");
  assert.equal(b.plate(4).bars, undefined, "past the colour table");
  assert.equal(b.plate(3).bars, undefined, "no hunter with that colour");
  b.unit(2, 1, 12);
  assert.ok(b.plate(1).bars, "a Comrade with the colour doesn't count");
  b.unit(3, 1, 0, 0);
  assert.ok(b.plate(1).bars, "nor a hunter in another area");
  b.unit(4, 5); // player 5 has player 1's colour: which plate is whose can't be told
  assert.equal(b.plate(1).bars, undefined);
});

test("offline there's no socket and no bars; going offline closes it, and a failed receive too", () => {
  const b = signalBlob();
  b.online(false);
  b.frames(60);
  assert.deepEqual(b.sockets(), { opened: 0, deleted: 0 });
  assert.equal(b.plate(0).bars, undefined);
  b.online(true);
  b.frames(1);
  b.answer(pingsAnswer(b.lastPing().stamp, [[THEIR_MAC, 60]]));
  b.frames(1);
  b.online(false);
  b.frames(1);
  assert.deepEqual(b.sockets(), { opened: 1, deleted: 1 });
  assert.equal(b.plate(0).bars, undefined);
  b.online(true);
  b.frames(1);
  assert.deepEqual(b.sockets(), { opened: 2, deleted: 1 });
  assert.deepEqual(b.plate(0).bars?.lit, [GREY, GREY, GREY], "nothing kept from before");
  assert.equal(b.plate(1).bars, undefined);
  b.failReceives();
  b.frames(1);
  assert.deepEqual(b.sockets(), { opened: 2, deleted: 2 });
});

test("with Hunter marks taking the plate's call too, a mark shows only with the bars switched off", () => {
  const b = signalBlob({ marks: true });
  b.frames(1);
  assert.equal(b.marksSent[0]?.[4], 11, "Hunter marks asks on the same socket");
  assert.deepEqual(b.sockets(), { opened: 1, deleted: 0 }, "one socket for both");
  b.answer(pingsAnswer(b.lastPing().stamp, [[THEIR_MAC, 60]]));
  // MARKS: the member has mark 1.
  b.answer(marksAnswer(THEIR_MAC, 1));
  b.frames(1);
  const p = b.plate(1);
  assert.equal(p.icon, false);
  assert.equal(p.others, 0, "no mark under or over the bars");
  assert.deepEqual(p.bars?.lit, [GREEN, GREEN, GREEN]);
  // The next answer leaves the member out (an older Whetstone): the weapon icon, not its mark.
  b.frames(29);
  b.answer(pingsAnswer(b.lastPing().stamp, []));
  b.frames(1);
  const unlisted = b.plate(1);
  assert.equal(unlisted.bars, undefined);
  assert.equal(unlisted.icon, true, "the weapon icon");
  assert.equal(unlisted.others, 0, "no mark among the others' bars");
  b.choose(1);
  const off = b.plate(1);
  assert.equal(off.bars, undefined);
  assert.equal(off.icon, false, "the mark in the icon's place");
  assert.ok(off.others > 0, "the mark drawn");
});

test("a mark on a plate goes by the disc's choice of bars until the START menu has one", () => {
  for (const [options, marked] of [
    [{ mode: 1 }, true],
    [{ mode: 2 }, false],
    [{ mode: 1, chosen: 2 }, false],
    [{ mode: 2, chosen: 1 }, true],
  ] as const) {
    const b = signalBlob({ marks: true, ...options });
    b.frames(1);
    b.answer(marksAnswer(THEIR_MAC, 1));
    b.frames(1);
    const p = b.plate(1); // not listed: no bars either way
    assert.equal(p.others > 0, marked, JSON.stringify(options));
    assert.equal(p.icon, !marked, "or the weapon icon");
  }
});

test("an answer is taken only while a PING is unanswered", () => {
  const b = signalBlob();
  b.frames(1);
  const { stamp } = b.lastPing();
  b.tick(40);
  b.answer(pingsAnswer(stamp, []));
  b.frames(1);
  // Answered: another answer to the same PING, later, isn't a round trip.
  b.tick(400);
  b.answer(pingsAnswer(stamp, []));
  b.frames(28);
  assert.deepEqual(b.plate(0).bars?.lit, [GREEN, GREEN, GREEN]);
  b.frames(1);
  assert.equal(b.lastPing().ms, 40, "the next PING tells the first answer's");
});

test("switched off in game, or off on the disc until chosen, it draws no bars but still tells its round trip", () => {
  for (const options of [{ chosen: 1 }, { mode: 1 }, { mode: 2, chosen: 1 }]) {
    const b = signalBlob(options);
    b.frames(1);
    b.tick(40);
    b.answer(pingsAnswer(b.lastPing().stamp, [[THEIR_MAC, 60]]));
    b.frames(30);
    assert.equal(b.sent.length, 2, JSON.stringify(options));
    assert.equal(b.lastPing().ms, 40, "for the others' screens");
    for (const n of [0, 1]) {
      assert.equal(b.plate(n).bars, undefined);
      assert.equal(b.plate(n).icon, true, "the weapon icon");
    }
  }
});

test("the START menu's choice wins over the disc's, either way", () => {
  const on = signalBlob({ mode: 1, chosen: 2 });
  on.frames(30);
  assert.notEqual(on.plate(0).bars, undefined);
  const off = signalBlob({ mode: 2, chosen: 1 });
  off.frames(30);
  assert.equal(off.plate(0).bars, undefined);
});

test("turned off while online, the plates have no bars but its PINGs go on; on again, the bars are there at once", () => {
  const b = signalBlob();
  b.frames(30);
  const sent = b.sent.length;
  b.choose(1);
  b.frames(90);
  assert.equal(b.sent.length, sent + 3, "a PING a second while off");
  b.answer(pingsAnswer(b.lastPing().stamp, [[THEIR_MAC, 60]]));
  b.frames(1);
  assert.equal(b.plate(0).bars, undefined);
  assert.equal(b.plate(1).bars, undefined);
  b.choose(2);
  assert.deepEqual(b.plate(0).bars?.lit, [GREEN, GREEN, GREEN]);
  assert.deepEqual(b.plate(1).bars?.lit, [GREEN, GREEN, GREEN]);
});

test("it adds one setting, OFF and ON on the Online tab, that reads and writes its save byte", () => {
  const b = signalBlob({ mode: 1 });
  const [setting, ...more] = b.settings();
  assert.equal(more.length, 0);
  assert.equal(setting!.name, "Signal bars");
  assert.deepEqual(setting!.choices, ["OFF", "ON"]);
  assert.equal(setting!.group, 8);
  assert.equal(setting!.get(), 0, "the disc's own, off, until chosen");
  setting!.set(1);
  assert.equal(b.saved(), 2);
  assert.equal(setting!.get(), 1);
  setting!.set(0);
  assert.equal(b.saved(), 1);
  assert.equal(setting!.get(), 0);
  setting!.set(2);
  assert.equal(b.saved(), 1, "a choice past the last is ignored");
});

test("a save byte past ON is no choice: the disc's goes", () => {
  for (const [mode, expected] of [
    [1, 0],
    [2, 1],
  ] as const) {
    const b = signalBlob({ mode, chosen: 3 });
    assert.equal(b.settings()[0]!.get(), expected, `disc ${mode}`);
  }
});
