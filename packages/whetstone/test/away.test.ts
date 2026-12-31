/**
 * Away hunters (blob/away.c) on the CPU: a hall of two, the local hunter
 * player 0 and a member player 1, and the tag loop's print of their names.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { AWAY_OBJECTS } from "../src/blob/away-object.js";
import { decodeObjects } from "../src/blob/link.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { FILL_SIGNATURE } from "../src/patches/hud-text.js";
import { codeSegment } from "../src/patches/mips.js";
import { NET_EXTERNS_AT, SAVE, SHARED_PORT, bootBlob, netShareObjects } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

const PRINT = 0x088912bc;
const PAD_READ = 0x08868f50;
const CTRL = 0x09a40000;
const STATE = 0x09a30000;
const PLAYERS = 0x09a50000;
const UNITS = 0x09a4f07c;
const MEMBERS = 0x09a60000;
const PRINTER = 0x09a70000;
const COLOURS = PRINTER + 0x168;
const UNIT = (n: number) => 0x09b70000 + n * 0x1000;
const OWN_MAC = Buffer.from([0, 2, 3, 4, 5, 6]);
const THEIR_MAC = Buffer.from([0, 2, 9, 9, 9, 9]);
const OTHER_MAC = Buffer.from([0, 2, 8, 8, 8, 8]);
const EVERYONE = Buffer.alloc(6, 0xff);
const THEIR_ID = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
const MINUTES_3 = 5400;
const PURPLE = 7;
const LIVE = 0xff84ff;
const EXTERNS = {
  rf_away_site: FIRST_CALL_SITE + 1,
  rf_fill: 0x0882e000,
  rf_text_draw: 0x08a80040,
  rf_ghost_online_now: 0x08a80000,
  rf_who_plate_colours: 0x0893abac,
  rf_who_players: 0x08a70100,
  rf_who_units: 0x08a70104,
  rf_who_members: 0x08a70108,
  ...NET_EXTERNS_AT,
};
const said = (away: number, magic = "WAY1") => {
  const out = Buffer.alloc(8);
  out.write(magic, 0, "latin1");
  out.writeUInt32LE(away, 4);
  return out;
};

/**
 * What the HUD fill (hud-text.ts's) does with its `hud` ($a0) before it
 * overwrites $a0: the offsets it loads, and whether $a0 escapes (copied,
 * stored, passed to a call or returned with). The z's give it a HUD
 * of one byte, its layer.
 */
function fillReadsOfHud(eboot: Buffer): { loads: number[]; escapes: boolean } {
  const segment = codeSegment(eboot)!;
  const word = (at: number) => eboot.readUInt32LE(segment.offset + at);
  let start = -1;
  for (let at = 0; at + FILL_SIGNATURE.length * 4 <= segment.size; at += 4) {
    if (FILL_SIGNATURE.every((w, k) => word(at + k * 4) === w)) {
      assert.equal(start, -1, "one fill");
      start = at;
    }
  }
  assert.notEqual(start, -1, "the fill is found");
  const loads: number[] = [];
  let escapes = false;
  for (let at = start; ; at += 4) {
    const w = word(at);
    const op = w >>> 26;
    const rs = (w >>> 21) & 31;
    const rt = (w >>> 16) & 31;
    const rd = (w >>> 11) & 31;
    if (op === 3 || w === 0x03e00008) return { loads, escapes: true };
    const load = op >= 0x20 && op <= 0x27;
    const immediate = op >= 0x08 && op <= 0x0f;
    if (load && rs === 4) loads.push(w & 0xffff);
    else if (op >= 0x28 && op <= 0x2e && (rs === 4 || rt === 4)) escapes = true;
    else if (op === 0 && (rs === 4 || rt === 4)) escapes = true;
    else if (immediate && rs === 4) escapes = true;
    if (op === 0 ? rd === 4 : (load || immediate) && rt === 4) return { loads, escapes };
  }
}

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(
    `the HUD fill reads only its HUD's layer byte on the ${region} disc`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      assert.deepEqual(fillReadsOfHud(game.eboot), { loads: [0x534], escapes: false });
    },
  );
}

function boot() {
  const g = bootBlob({
    objects: [...decodeObjects(AWAY_OBJECTS), ...netShareObjects()],
    externs: EXTERNS,
    hooks: {
      calls: [
        { call: 0x08835874, target: PRINT }, // the shadow's
        { call: 0x088359b8, target: PRINT },
      ],
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
    },
    stubs: [PAD_READ],
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  g.init(0, SAVE);
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  let village = false;
  cpu.native.set(EXTERNS.rf_ghost_online_now, () => (village ? 1 : 0));
  cpu.setU32(EXTERNS.rf_net_state, STATE);
  const hall = (on: boolean) => {
    cpu.setU32(STATE + EXTERNS.rf_net_online, on ? 1 : 0);
    cpu.setU8(EXTERNS.rf_net_link, 1);
    cpu.setU8(EXTERNS.rf_net_link + 5, 4);
  };
  hall(true);
  cpu.setU32(EXTERNS.rf_who_units, UNITS);
  cpu.setU32(EXTERNS.rf_who_players, PLAYERS);
  cpu.setU32(EXTERNS.rf_who_members, MEMBERS);
  for (const n of [0, 1]) {
    cpu.setU32(UNITS + 0xc + n * 4, UNIT(n));
    cpu.setU16(UNIT(n) + 0x1e6, n);
  }
  cpu.write(PLAYERS + 0x30 + 0x8c + 0x81, THEIR_ID);
  const member = MEMBERS + 0x57c + 0xc8;
  cpu.write(member, THEIR_MAC);
  cpu.write(member + 0x10 + 0x81, THEIR_ID);
  cpu.native.set(EXTERNS.rf_net_ether, () => (cpu.write(arg(0), OWN_MAC), 0));
  cpu.native.set(EXTERNS.rf_net_pdp_create, () => 5);
  cpu.native.set(EXTERNS.rf_net_pdp_delete, () => 0);
  const sent: { frame: number; away: number }[] = [];
  let frame = 0;
  cpu.native.set(EXTERNS.rf_net_pdp_send, () => {
    assert.deepEqual(cpu.bytes(arg(1), 6), EVERYONE);
    assert.equal(arg(2), SHARED_PORT);
    const packet = cpu.bytes(arg(3), cpu.reg[8]! >>> 0);
    const away = packet.readUInt32LE(4);
    assert.deepEqual(packet, said(away));
    sent.push({ frame, away });
    return 0;
  });
  const inbox: { from: Buffer; data: Buffer }[] = [];
  cpu.native.set(EXTERNS.rf_net_pdp_recv, () => {
    const next = inbox.shift();
    if (!next) return 0x80410709;
    cpu.write(arg(1), next.from);
    cpu.write(arg(3), next.data);
    cpu.setU32(cpu.reg[8]! >>> 0, next.data.length);
    return 0;
  });
  const fills: { x: number; y: number; w: number; grey: number; layer: number }[] = [];
  cpu.native.set(EXTERNS.rf_fill, () => {
    fills.push({
      x: arg(1) | 0,
      y: arg(2) | 0,
      w: arg(3),
      grey: cpu.reg[9]! & 0xff,
      layer: cpu.u8(arg(0) + 0x534),
    });
    return 0;
  });
  const drawn: number[] = []; // the fills there were as the queued text was drawn
  cpu.native.set(EXTERNS.rf_text_draw, () => {
    assert.deepEqual([arg(0), arg(1)], [PRINTER, 2]);
    drawn.push(fills.length);
    return 0;
  });
  let colour = -1;
  cpu.native.set(PRINT, () => ((colour = cpu.u8(PRINTER + 0x12e)), 0));
  const pad = (buttons = 0, x = 128, y = 128) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.setU8(CTRL + 8, x);
    cpu.setU8(CTRL + 9, y);
  };
  pad();
  return {
    cpu,
    sent,
    pad,
    hall,
    village: (on: boolean) => (village = on),
    frames: (n: number) => {
      for (let k = 0; k < n; k++, frame++) cpu.call(hooks.stubs[0]!, [CTRL]);
    },
    hear: (from: Buffer, data: Buffer) => inbox.push({ from, data }),
    /** The print of slot `n`'s name, 4 characters at (100, 60): the colour it's in, and the fills. */
    tag: (n: number, { call = 1, glyph = 16, queued = 0 } = {}) => {
      fills.length = drawn.length = 0;
      cpu.setU8(PRINTER + 0x136, queued);
      cpu.setU8(PRINTER + 0x12c, glyph);
      cpu.setU8(PRINTER + 0x12e, PURPLE);
      cpu.setU8(PRINTER + 0x12f, 2);
      cpu.setU32(COLOURS + PURPLE * 4, LIVE);
      cpu.reg[18] = n;
      cpu.reg[16] = 16;
      cpu.call(hooks.calls[call]!, [PRINTER, 100, 60, 0]);
      return {
        away: colour !== PURPLE,
        rgb: cpu.u32(COLOURS + colour * 4),
        fills: [...fills],
        drawn: [...drawn],
      };
    },
  };
}

test("three minutes with nothing pressed and the hunter is away; a press ends it", () => {
  const g = boot();
  g.frames(MINUTES_3 - 1);
  assert.equal(g.tag(0).away, false);
  assert.equal(g.tag(0).fills.length, 0);
  g.frames(1);
  const { away, rgb } = g.tag(0);
  assert.ok(away);
  assert.equal(rgb, 0x7f427f, "half the live colour");
  assert.equal(g.tag(1).away, false, "the other isn't");
  assert.equal(g.tag(0, { call: 0 }).away, false, "the shadow's print is left alone");
  g.pad(0x4000);
  g.frames(1);
  assert.equal(g.tag(0).away, false);
});

test("the stick far enough over to walk is a press, a worn one's rest and the system's bits aren't", () => {
  for (const [buttons, x, y, away] of [
    [0, 0, 128, false],
    [0, 255, 128, false],
    [0, 128, 0, false],
    [0, 128, 255, false],
    [0, 168, 128, false],
    [0, 128, 88, false],
    [0, 99, 157, false],
    [0, 167, 128, true],
    [0, 128, 89, true],
    [0, 100, 156, true],
    [0x40000, 128, 128, true],
  ] as const) {
    const g = boot();
    g.pad(buttons, x, y);
    g.frames(MINUTES_3);
    assert.equal(g.tag(0).away, away, `${buttons} ${x} ${y}`);
  }
});

test("two z's start past the name's end, in the printer's layer; a small tag has one", () => {
  const g = boot();
  g.frames(MINUTES_3);
  const { fills } = g.tag(0);
  assert.ok(fills.every((f) => f.x >= 100 + 2 * 16 && f.layer === 11));
  const light = (all: typeof fills) => all.filter((f) => f.grey > 0x80 && f.w > 1);
  assert.deepEqual(
    light(fills).map((f) => [f.x, f.y, f.w]),
    [
      [134, 62, 4],
      [134, 65, 4],
      [139, 57, 5],
      [139, 61, 5],
    ],
  );
  assert.equal(light(g.tag(0, { glyph: 10 }).fills).length, 2);
});

test("the z's go over the names already queued", () => {
  const g = boot();
  g.frames(MINUTES_3);
  assert.deepEqual(g.tag(0).drawn, [], "none queued");
  assert.deepEqual(g.tag(0, { queued: 3 }).drawn, [0], "drawn before the first fill");
  assert.equal(g.cpu.u8(PRINTER + 0x136), 0);
  assert.deepEqual(g.tag(1, { queued: 3 }).drawn, [], "not away: left queued");
});

test("the hall is told three times on a change, then every 3 seconds while away", () => {
  const g = boot();
  g.frames(MINUTES_3 + 200);
  assert.deepEqual(
    g.sent.map((s) => [s.frame - (MINUTES_3 - 1), s.away]),
    [
      [0, 1],
      [10, 1],
      [20, 1],
      [110, 1],
      [200, 1],
    ],
  );
  g.sent.length = 0;
  g.pad(0x1);
  g.frames(400);
  assert.deepEqual(
    g.sent.map((s) => s.away),
    [0, 0, 0],
  );
});

test("a member who says so is away until they say they're back or go quiet", () => {
  const g = boot();
  g.frames(2);
  g.hear(THEIR_MAC, said(1));
  g.frames(1);
  assert.ok(g.tag(1).away);
  assert.equal(g.tag(0).away, false);
  g.hear(THEIR_MAC, said(0));
  g.frames(1);
  assert.equal(g.tag(1).away, false);
  g.hear(THEIR_MAC, said(1));
  g.frames(300);
  assert.ok(g.tag(1).away);
  g.frames(1);
  assert.equal(g.tag(1).away, false);
});

test("others' packets, our own come back and unknown hunters change nothing", () => {
  const g = boot();
  g.frames(2);
  g.hear(THEIR_MAC, said(1, "WRD1"));
  g.hear(THEIR_MAC, Buffer.concat([said(1), Buffer.alloc(4)]));
  g.hear(OWN_MAC, said(1));
  g.hear(OTHER_MAC, said(0));
  g.frames(1);
  assert.equal(g.tag(1).away, false);
  assert.equal(g.tag(0).away, false);
  // More than it keeps: the ones past that aren't known, and nothing else breaks.
  for (let k = 0; k < 17; k++) g.hear(Buffer.from([1, 1, 1, 1, 1, k]), said(1));
  g.hear(THEIR_MAC, said(1));
  g.frames(1);
  assert.equal(g.tag(1).away, false);
});

test("leaving the hall forgets who was away there; offline nobody is", () => {
  const g = boot();
  g.hear(THEIR_MAC, said(1));
  g.frames(MINUTES_3);
  g.hear(THEIR_MAC, said(1));
  g.frames(1);
  assert.ok(g.tag(0).away && g.tag(1).away);
  g.hall(false);
  g.frames(1);
  assert.equal(g.tag(0).away, false);
  assert.equal(g.tag(1).away, false);
  g.village(true);
  assert.ok(g.tag(0).away, "in the village with the ghosts' net up, the own tag shows it");
  g.village(false);
  g.hall(true);
  g.sent.length = 0;
  g.frames(1);
  assert.equal(g.tag(1).away, false);
  assert.equal(g.sent[0]?.away, 1, "a new hall is told");
});
