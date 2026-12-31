import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { decodeObjects } from "../src/blob/link.js";
import { HUNTER_MARKS_OBJECTS } from "../src/blob/hunter-marks-object.js";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { findIconCall, findMarkDraw, findPlateIcon } from "../src/patches/hunter-marks.js";
import { findTextDraw } from "../src/patches/hud-text.js";
import { codeSegment } from "../src/patches/mips.js";
import { HUD, SAVE, BLOB, NET_EXTERNS_AT, bootBlob, netShareObjects } from "./game.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";
import { saved } from "./save-data.js";

/** The weapon icon's call and `cap` on each disc (`blob/hunter-marks.c`). */
const EXPECTED: Record<Region, { call: number; cap: number; table: number }> = {
  EU: { call: 0x088357c8, cap: 0x0882a9dc, table: 0x0893ae68 },
  US: { call: 0x088357c8, cap: 0x0882a9dc, table: 0x0893af88 },
  JP: { call: 0x088357f0, cap: 0x0882b078, table: 0x089383b0 },
  FUC: { call: 0x088357f0, cap: 0x0882b078, table: 0x089383b0 },
};
/** The quest name plate's routine, its weapon icon call, its coloured sprite routine and the plate's colours. */
const PLATE_EXPECTED: Record<
  Region,
  { start: number; call: number; sprite: number; colours: number }
> = {
  EU: { start: 0x08841ab4, call: 0x08841c30, sprite: 0x0882b624, colours: 0x0893abac },
  US: { start: 0x08841ab4, call: 0x08841c30, sprite: 0x0882b624, colours: 0x0893accc },
  JP: { start: 0x08841ad0, call: 0x08841c4c, sprite: 0x0882b868, colours: 0x089380f4 },
  FUC: { start: 0x08841ad0, call: 0x08841c4c, sprite: 0x0882b868, colours: 0x089380f4 },
};

for (const region of Object.keys(EXPECTED) as Region[]) {
  const disc = realDisc(region);
  test(
    `the name tags' weapon icon call is found on the ${region} disc`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      assert.deepEqual(findIconCall(game), EXPECTED[region]);
      assert.deepEqual(findPlateIcon(game, EXPECTED[region].table), PLATE_EXPECTED[region]);
      assert.equal(typeof findPlateIcon(game, 0x08900000), "string", "another table is refused");
    },
  );
}

/** The printer's draw of a layer's text on each disc (`blob/text-now.h`). */
const TEXT_DRAW: Record<Region, number> = {
  EU: 0x08891a28,
  US: 0x08891a28,
  JP: 0x088914e8,
  FUC: 0x088914e8,
};
for (const region of Object.keys(TEXT_DRAW) as Region[]) {
  const disc = realDisc(region);
  test(
    `the draw of a layer's text is found on the ${region} disc`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const { eboot } = await loadGame(source, new PatchableImage(source).iso);
      assert.equal(findTextDraw(eboot, codeSegment(eboot)!), TEXT_DRAW[region]);
    },
  );
}

/** Where a flat draw goes on each disc: the lists' global and the routine that links a block. */
const DRAW: Record<Region, { fill: number; lists: number; link: number }> = {
  EU: { fill: 0x0882d8dc, lists: 0x08a62c40, link: 0x088596c8 },
  US: { fill: 0x0882d8dc, lists: 0x08a62d60, link: 0x088596c8 },
  JP: { fill: 0x0882db20, lists: 0x08a5dd10, link: 0x088595e8 },
  FUC: { fill: 0x0882db20, lists: 0x08a5dd10, link: 0x088595e8 },
};
for (const region of Object.keys(DRAW) as Region[]) {
  const disc = realDisc(region);
  test(
    `the frame's lists and their linking are found on the ${region} disc`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const { eboot } = await loadGame(source, new PatchableImage(source).iso);
      const { fill, ...found } = DRAW[region];
      assert.deepEqual(findMarkDraw(eboot, fill), found);
      assert.equal(typeof findMarkDraw(eboot, fill + 4), "string", "another place is refused");
    },
  );
}

/* --- The blob (blob/hunter-marks.c) on the CPU: a hall of two, the local hunter player 0. --- */

const CAP = 0x0882a9dc;
const TAG_CALL = 0x088357c8;
/** Another call to cap, which another feature might take. */
const OTHER_CALL = 0x08830000;
/** The quest name plate's icon call, the coloured sprite routine and the plate's colours. */
const PLATE_CALL = 0x08841c30;
const SPRITE = 0x0882b624;
const COLOURS = 0x0893abac;
const PAD_READ = 0x08868f50;
const CTRL = 0x09a40000;
const NET = {
  rf_marks_cap: CAP,
  rf_marks_site: FIRST_CALL_SITE,
  rf_marks_plate_site: FIRST_CALL_SITE + 2,
  rf_who_plate_colours: COLOURS,
  rf_marks_lists: 0x08a70110,
  rf_marks_link: 0x088596c8,
  rf_who_players: 0x08a70100,
  rf_who_units: 0x08a70104,
  rf_who_members: 0x08a70108,
  ...NET_EXTERNS_AT,
  /* village-ghosts.c's, a native here: its net is up. */
  rf_ghost_online_now: 0x08a80000,
  rf_ghost_socket: 0x08a800c0,
  rf_ghost_tags: 0x08a80040,
  rf_printer: 0x08a7010c,
  rf_text_draw: 0x08a80080,
};
const PRINTER = 0x09a49000;
/** The frame's display lists, the second buffer being filled. */
const LISTS = 0x09c00000;
const BUFFER = LISTS + 0x198 + 0x40000;
const FILLED = LISTS + 0x80198;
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

interface Sprite {
  layer: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Its pixels, a row a string: `.` clear, `#` the outline, a letter any other colour. */
  rows: string[];
}

/** What the GE makes of a block's commands: one sprite off a 4-bit sheet. */
function readSprite(cpu: ReturnType<typeof bootBlob>["cpu"], at: number, words: number) {
  const command = new Map<number, number>();
  for (let k = 0; k < words; k++) {
    const w = cpu.u32(at + k * 4);
    command.set(w >>> 24, k === words - 2 ? (command.get(0x10) ?? 0) : w & 0xffffff);
  }
  const has = (op: number) => command.get(op) ?? assert.fail(`no command ${op.toString(16)}`);
  const last = [cpu.u32(at + (words - 2) * 4), cpu.u32(at + (words - 1) * 4)];
  assert.deepEqual(last, [0x10000000, 0x08000000], "link()'s two words come last");
  assert.deepEqual([has(0x1e), has(0x12), has(0x04)], [1, 0x800116, 0x060002]);
  assert.deepEqual([has(0xc2), has(0xc3), has(0xc5) & 0xff, has(0xc4)], [0, 4, 3, 2]);
  assert.equal(has(0xc6), 0, "sharp, whatever the text before it left");
  const vertices = ((has(0x10) << 8) | has(0x01)) >>> 0;
  assert.equal(vertices, at - 24, "the vertices are in the list's buffer, before the commands");
  const s16 = (k: number) => (cpu.u16(vertices + k * 2) << 16) >> 16;
  const [u, v, white, x, y] = [s16(0), s16(1), s16(2), s16(3), s16(4)];
  const [w, h] = [s16(6) - u!, s16(7) - v!];
  assert.equal(white, -1);
  assert.deepEqual(
    [s16(9) - x!, s16(10) - y!],
    [w, h],
    "a pixel of the sheet a pixel of the screen",
  );
  const pixels = (((has(0xa8) & 0xff0000) << 8) | has(0xa0)) >>> 0;
  const palette = ((has(0xb1) << 8) | has(0xb0)) >>> 0;
  assert.deepEqual([pixels % 16, palette % 16], [0, 0], "aligned as the GE reads them");
  const width = has(0xa8) & 0xffff;
  assert.equal(1 << (has(0xb8) & 0xff), width);
  assert.ok(u! + w <= width && v! + h <= 1 << (has(0xb8) >> 8), "on the sheet");
  const rows = Array.from({ length: h }, (_, j) =>
    Array.from({ length: w }, (_, i) => {
      const n = (v! + j) * width + u! + i;
      const colour = (cpu.u8(pixels + (n >> 1)) >> ((n & 1) * 4)) & 15;
      const rgba = cpu.u32(palette + colour * 4);
      if (rgba >>> 24 === 0) return ".";
      assert.equal(rgba >>> 24, 0xff);
      return rgba === 0xff141414 ? "#" : String.fromCharCode(96 + colour);
    }).join(""),
  );
  return { x: x!, y: y!, w, h, rows };
}

function marksBlob({ village = false } = {}) {
  const g = bootBlob({
    objects: [...decodeObjects(HUNTER_MARKS_OBJECTS), ...netShareObjects()],
    externs: NET,
    hooks: {
      calls: [
        { call: TAG_CALL, target: CAP },
        { call: OTHER_CALL, target: CAP },
        { call: PLATE_CALL, target: SPRITE },
      ],
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
    },
    stubs: [PAD_READ],
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  g.init(0, SAVE);
  // Online, the net all up; or, in the village, the game offline and the ghosts' net up.
  let ghostsOn = village;
  cpu.native.set(NET.rf_ghost_socket, () => (ghostsOn ? SOCKET : -1));
  // It hands on the beacon's packets before this feature's turn, whose first question this is.
  cpu.native.set(NET.rf_ghost_online_now, () => {
    const regs = [...cpu.reg];
    for (const p of ghostsOn ? inbox.splice(0) : []) {
      cpu.write(0x09a47000, BEACON);
      cpu.write(0x09a47010, p);
      cpu.call(g.symbol("rf_net_put"), [0x09a47000, 0x09a47010, p.length]);
    }
    regs.forEach((v, k) => (cpu.reg[k] = v));
    return ghostsOn ? 1 : 0;
  });
  cpu.setU32(NET.rf_net_state, STATE);
  cpu.setU32(STATE + NET.rf_net_online, village ? 0 : 1);
  cpu.setU8(NET.rf_net_link, 1);
  cpu.setU8(NET.rf_net_link + 5, 4);
  // Two units: slot 0 the local hunter (player 0), slot 1 player 1, a member of the hall.
  cpu.setU32(NET.rf_who_units, UNITS);
  cpu.setU32(NET.rf_who_players, PLAYERS);
  cpu.setU32(NET.rf_who_members, MEMBERS);
  cpu.setU8(PLAYERS + 0x28, 0);
  for (const n of [0, 1]) {
    cpu.setU32(UNITS + 0xc + n * 4, UNIT(n));
    cpu.setU16(UNIT(n) + 0x1e6, n);
    cpu.setU32(UNIT(n) + 4, 1); // active in the hunter's area
  }
  THEIR_ID.forEach((v, k) => cpu.setU8(PLAYERS + 0x30 + 0x8c + 0x81 + k, v));
  const member = MEMBERS + 0x57c + 0xc8;
  cpu.write(member, Buffer.from(THEIR_MAC));
  THEIR_ID.forEach((v, k) => cpu.setU8(member + 0x10 + 0x81 + k, v));

  cpu.native.set(NET.rf_net_ether, () => (cpu.write(arg(0), Buffer.from(OWN_MAC)), 0));
  let opened = 0;
  let deleted = 0;
  cpu.native.set(NET.rf_net_pdp_create, () => (opened++, SOCKET));
  cpu.native.set(NET.rf_net_pdp_delete, () => (deleted++, 0));
  const sent: Buffer[] = [];
  const inbox: Buffer[] = [];
  cpu.native.set(NET.rf_net_pdp_send, () => {
    assert.deepEqual(cpu.bytes(arg(1), 6), BEACON);
    sent.push(Buffer.from(cpu.bytes(arg(3), cpu.reg[8]! >>> 0)));
    return 0;
  });
  cpu.native.set(NET.rf_net_pdp_recv, () => {
    const next = inbox.shift();
    if (!next) return 0x80410709;
    cpu.write(arg(1), BEACON);
    cpu.write(arg(3), next);
    cpu.setU32(cpu.reg[8]! >>> 0, next.length);
    return 0;
  });
  // The names queued in the printer's layer 2, and what's drawn, in order.
  cpu.setU32(NET.rf_printer, PRINTER);
  cpu.setU8(PRINTER + 0x12f, 2);
  const order: string[] = [];
  const queued = () => cpu.u8(PRINTER + 0x136);
  cpu.native.set(NET.rf_text_draw, () => {
    assert.deepEqual([arg(0), arg(1)], [PRINTER, 2]);
    order.push(`${queued()} names`);
    return 0;
  });
  cpu.native.set(NET.rf_ghost_tags, () => {
    assert.equal(arg(0), PRINTER);
    order.push("ghosts");
    cpu.setU8(PRINTER + 0x136, queued() + 2);
    return 0;
  });
  cpu.setU32(NET.rf_marks_lists, LISTS);
  cpu.setU32(LISTS + 4, 1);
  cpu.setU32(FILLED, BUFFER + 0x100);
  const sprites: Sprite[] = [];
  cpu.native.set(NET.rf_marks_link, () => {
    order.push("mark");
    assert.equal(arg(0), LISTS);
    assert.equal(arg(1) + arg(2) * 4, cpu.u32(FILLED), "the lists' pointer is past the block");
    sprites.push({ layer: arg(3), ...readSprite(cpu, arg(1), arg(2)) });
    return 0;
  });
  const caps: number[] = [];
  cpu.native.set(CAP, () => (caps.push(arg(3)), order.push("icon"), 0));
  cpu.native.set(SPRITE, () => (caps.push(cpu.reg[10]! >>> 0), 0));
  return {
    cpu,
    blob: g.blob,
    sent,
    inbox,
    order,
    queue: (names: number) => cpu.setU8(PRINTER + 0x136, names),
    queued,
    frames: (n: number) => {
      for (let k = 0; k < n; k++) cpu.call(hooks.stubs[0]!, [CTRL]);
    },
    /** The tag of unit slot `slot` through `call` (0: the tag's, 1: another): "mark" or "icon". */
    tag: (slot: number, call = 0) => {
      sprites.length = 0;
      caps.length = 0;
      cpu.reg[18] = slot;
      cpu.call(hooks.calls[call]!, [HUD, 100, 50, 0x77]);
      return sprites.length === 1 && !caps.length
        ? "mark"
        : caps.length && !sprites.length
          ? "icon"
          : caps.length
            ? "both"
            : "neither";
    },
    /** The quest name plate of player `n` (its colour in $s0): "mark" or "icon", and the mark's corner. */
    plate: (n: number) => {
      sprites.length = 0;
      caps.length = 0;
      cpu.reg[16] = COLOURS + n * 4;
      cpu.reg[8] = 0xff; // g, b, the sprite, 0
      cpu.reg[9] = 0xff;
      cpu.reg[10] = 0x1e0;
      cpu.reg[11] = 0;
      cpu.call(hooks.calls[2]!, [HUD, 40, 60, 0xff]);
      const what =
        sprites.length === 1 && !caps.length
          ? "mark"
          : caps.length && !sprites.length
            ? "icon"
            : caps.length
              ? "both"
              : "neither";
      return what === "mark" ? { what, x: sprites[0]!.x, y: sprites[0]!.y } : { what };
    },
    /** Unit slot `slot`'s player number, type and flags. */
    unit: (slot: number, player: number, type = 0, flags = 1) => {
      cpu.setU32(UNITS + 0xc + slot * 4, UNIT(slot));
      cpu.setU16(UNIT(slot) + 0x1e6, player);
      cpu.setU8(UNIT(slot) + 0x1e8, type);
      cpu.setU32(UNIT(slot) + 4, flags);
    },
    /** A ghost's tag in the village (rf_marks_tag): the sprite, if a mark was drawn. */
    ghostTag: (mac: number[], layer = 11, x = 100, y = 50, glyphW = 16) => {
      sprites.length = 0;
      const at = 0x09a48000;
      cpu.write(at, Buffer.from(mac));
      cpu.setU32((cpu.reg[29]! >>> 0) + 0x10, glyphW); // the fifth argument, on the stack
      cpu.call(g.symbol("rf_marks_tag"), [layer, at, x, y]);
      assert.ok(sprites.length <= 1);
      return sprites[0];
    },
    sprites,
    /** The game goes online for the hall; the ghosts' net goes down with it. */
    toHall: () => {
      ghostsOn = false;
      cpu.setU32(STATE + NET.rf_net_online, 1);
    },
    sockets: () => ({ opened, deleted }),
    link: () => {
      cpu.write(saved("discord_id"), LINK_ID);
      cpu.write(saved("discord_key"), Buffer.alloc(16, 0x5a));
    },
    types: () => sent.map((p) => p[4]),
    /** HELLOs sent so far. */
    hellos: () => sent.filter((p) => p[4] === 1).length,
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

test("without FORGET or KNOWN, a linked save says HELLO every 10 s, 30 times at most", () => {
  const b = marksBlob();
  b.link();
  b.frames(30);
  b.inbox.push(marksAnswer([]));
  const at: number[] = [];
  for (let k = 0; k < 300 * 40; k++) {
    const before = b.hellos();
    b.frames(1);
    if (b.hellos() > before) at.push(k);
  }
  assert.equal(at.length, 30);
  for (let k = 2; k < at.length; k++) assert.equal(at[k]! - at[k - 1]!, 300);
});

test("a CHALLENGE gets its PROOF but isn't the answer: the HELLOs go on until KNOWN", () => {
  const b = marksBlob();
  b.link();
  b.frames(30);
  b.inbox.push(marksAnswer([]));
  b.frames(2);
  b.inbox.push(linkPacket(2, Buffer.alloc(16, 0x33))); // CHALLENGE
  b.frames(1);
  assert.equal(b.types().at(-1), 3, "PROOF");
  b.frames(300);
  assert.equal(b.hellos(), 2, "the PROOF or its KNOWN was lost: HELLO again");
  b.inbox.push(linkPacket(4, Buffer.alloc(32))); // KNOWN
  b.frames(1);
  b.frames(1200);
  assert.equal(b.hellos(), 2, "KNOWN: no HELLO more");
});

/** The MACs a village MARKS_ASK names. */
function asked(packet: Buffer): number[][] {
  assert.equal(packet[4], 11);
  const count = packet[8]!;
  assert.equal(packet.length, 8 + 4 + count * 6);
  return Array.from({ length: count }, (_, k) => [...packet.subarray(12 + k * 6, 18 + k * 6)]);
}

/** Checks a village MARKS_ASK packet: header, count, exact length, and every MAC in order. */
function expectAsk(packet: Buffer, macs: number[][]) {
  assert.equal(packet.length, 8 + 4 + macs.length * 6);
  assert.equal(packet.readUInt32LE(0), LNK1, "link magic");
  assert.equal(packet[4], 11, "MARKS_ASK");
  assert.deepEqual([...packet.subarray(5, 8)], [0, 0, 0], "header pad");
  assert.equal(packet[8], macs.length, "count");
  assert.deepEqual([...packet.subarray(9, 12)], [0, 0, 0], "count pad");
  assert.deepEqual(asked(packet), macs, "every MAC");
}

/**
 * Answers every MAC just asked for and checks each gets its mark. The answer
 * matches against `asked[]` in .bss (immediately adjacent to `to_beacon.out`),
 * so this catches any overflow past `out` into adjacent .bss globals.
 */
function expectAllMarks(b: ReturnType<typeof marksBlob>, macs: number[][]) {
  const entries = macs.map((mac): [number[], number] => [mac, 1]);
  b.inbox.push(marksAnswer(entries));
  b.frames(1);
  for (const mac of macs) {
    assert.ok(b.ghostTag(mac), `a mark for ${mac.join(":")}`);
  }
  assert.equal(b.sent.length, 1, "no extra ask");
}

for (const n of [6, 8, 16]) {
  test(`in the village, a MARKS_ASK for ${n} tags is intact and does not corrupt adjacent .bss`, () => {
    const b = marksBlob({ village: true });
    const guardAt = BLOB + b.blob.image.length;
    const sentinel = Buffer.alloc(64, 0xaa);
    b.cpu.write(guardAt, sentinel);
    b.frames(1); // socket opens; ask_village runs 40 frames after the first tag
    const macs = Array.from({ length: n }, (_, k) => [0, 2, 7, 7, 7, k]);
    for (const mac of macs) b.ghostTag(mac);
    b.frames(40);
    assert.equal(b.sent.length, 1);
    expectAsk(b.sent[0]!, macs);
    expectAllMarks(b, macs);
    assert.deepEqual(b.cpu.bytes(guardAt, sentinel.length), sentinel, "no write past blob .bss");
    assert.deepEqual(b.sockets(), { opened: 0, deleted: 0 }, "shared net .bss intact");
  });
}

test("in the village, ask_village with no tags sends nothing, then asks for a new tag", () => {
  const b = marksBlob({ village: true });
  b.frames(1);
  b.frames(90); // frames - asked_at reaches ASK_EVERY: ask_village runs with n = 0
  assert.deepEqual(b.sent, [], "no empty ask");
  b.ghostTag(THEIR_MAC);
  b.frames(40);
  assert.equal(b.sent.length, 1);
  expectAsk(b.sent[0]!, [THEIR_MAC]);
});

test("in the village, more than MARKS_MAX tags are capped at 16, with the packet and answers intact", () => {
  const b = marksBlob({ village: true });
  b.frames(1);
  const macs = Array.from({ length: 20 }, (_, k) => [0, 2, 7, 7, 7, k]);
  for (const mac of macs) b.ghostTag(mac);
  b.frames(40);
  assert.equal(b.sent.length, 1);
  const first = macs.slice(0, 16);
  expectAsk(b.sent[0]!, first);
  expectAllMarks(b, first);
  for (const mac of macs.slice(16)) {
    assert.equal(b.ghostTag(mac), undefined, "capped tag not asked");
  }
});

test("the last mark with an icon (Bug Hunter, 4) is drawn; a newer one keeps the weapon icon", () => {
  const b = marksBlob();
  b.frames(30);
  b.inbox.push(marksAnswer([[THEIR_MAC, 4]]));
  b.frames(1);
  assert.equal(b.tag(1), "mark");
  b.inbox.push(marksAnswer([[THEIR_MAC, 5]]));
  b.frames(1);
  assert.equal(b.tag(1), "icon");
});

test("in the village, a ghost's tag is asked about soon after it's first drawn, and gets its mark left of the name", () => {
  const b = marksBlob({ village: true });
  b.frames(1);
  assert.deepEqual(b.types(), [], "no ask before a tag is drawn: the village isn't listed whole");
  assert.equal(b.ghostTag(THEIR_MAC), undefined, "no mark known yet");
  b.frames(39);
  assert.deepEqual(b.types(), []);
  b.frames(1);
  assert.deepEqual(b.sent.map(asked), [[THEIR_MAC]], "asked 40 frames after the socket opened");
  b.inbox.push(marksAnswer([[THEIR_MAC, 1]]));
  b.frames(1);
  // The hall's icon is 14 left of the name and 2 up, 12x16; the 18x18 mark is centred on it.
  const mark = b.ghostTag(THEIR_MAC, 12, 100, 50);
  assert.ok(mark, "drawn");
  assert.equal(mark.layer, 12, "in the name's layer");
  assert.deepEqual([mark.x, mark.y], [100 - 14 - 3, 50 - 2 - 1]);
  assert.deepEqual([mark.w, mark.h], [18, 18]);
  // Far away the name's glyphs are 10 wide, not 16: the mark and its place shrink with them.
  const far = b.ghostTag(THEIR_MAC, 12, 100, 50, 10);
  assert.ok(far, "drawn");
  assert.deepEqual([far.x, far.y, far.w, far.h], [89, 48, 11, 11], "11x11");
  assert.equal(b.ghostTag(OWN_MAC), undefined, "a tag with no mark");
});

test("every mark is on the sheet whole, outlined all round, at each size a village name is drawn at", () => {
  const b = marksBlob({ village: true });
  b.frames(1);
  b.ghostTag(THEIR_MAC);
  b.frames(40);
  for (const n of [1, 2, 3, 4]) {
    b.inbox.push(marksAnswer([[THEIR_MAC, n]]));
    b.frames(1);
    for (const [glyphW, size] of [
      [16, 18],
      [14, 16],
      [12, 14],
      [10, 11],
    ] as const) {
      const mark = b.ghostTag(THEIR_MAC, 11, 100, 50, glyphW)!;
      assert.deepEqual([mark.w, mark.h], [size, size]);
      const at = (x: number, y: number) => mark.rows[y]?.[x] ?? ".";
      const beside = (x: number, y: number) => [
        at(x - 1, y),
        at(x + 1, y),
        at(x, y - 1),
        at(x, y + 1),
      ];
      let inside = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (at(x, y) === "." || at(x, y) === "#") continue;
          inside++;
          assert.ok(!beside(x, y).includes("."), `mark ${n} at ${size}: open at ${x}, ${y}`);
        }
      }
      assert.ok(inside > size, `mark ${n} at ${size} has its colours`);
    }
  }
});

test("a mark isn't drawn when the frame's list is full", () => {
  const b = marksBlob();
  b.frames(30);
  b.inbox.push(marksAnswer([[THEIR_MAC, 4]]));
  b.frames(1);
  const end = BUFFER + 0x40000;
  b.cpu.setU32(FILLED, end - 26 * 4);
  assert.equal(b.tag(1), "neither", "nor the icon, which the full list has no room for");
  assert.equal(b.cpu.u32(FILLED), end - 26 * 4);
  b.cpu.setU32(FILLED, end - 27 * 4);
  assert.equal(b.tag(1), "mark");
});

test("in the village, the asks name only the tags drawn lately, and repeat every 3 s", () => {
  const b = marksBlob({ village: true });
  b.frames(1);
  b.ghostTag(THEIR_MAC);
  b.ghostTag(OWN_MAC);
  b.frames(40);
  assert.deepEqual(b.sent.map(asked), [[THEIR_MAC, OWN_MAC]]);
  for (let k = 0; k < 90; k++) {
    b.ghostTag(THEIR_MAC); // still on screen; the other not
    b.frames(1);
  }
  assert.deepEqual(b.sent.map(asked).at(-1), [THEIR_MAC], "the other dropped");
  b.frames(200);
  assert.equal(b.sent.length, 2, "nothing drawn: nothing asked");
});

test("in the village, a linked save sends no HELLO (link.c proved it), and a tag that isn't the local hunter's keeps its icon", () => {
  const b = marksBlob({ village: true });
  b.link();
  b.frames(30);
  b.ghostTag(THEIR_MAC);
  b.frames(40);
  b.inbox.push(marksAnswer([[THEIR_MAC, 1]]));
  b.frames(300);
  assert.ok(!b.types().includes(1), "no HELLO");
  assert.equal(b.tag(1), "icon", "a template's tag, whoever it's numbered as");
});

test("in the village, the local hunter's own tag is asked about, and its mark replaces the weapon icon", () => {
  const b = marksBlob({ village: true });
  b.frames(1);
  assert.equal(b.tag(0), "icon", "no mark known yet");
  assert.equal(b.tag(0, 1), "icon", "another call to cap");
  b.frames(40);
  assert.deepEqual(b.sent.map(asked), [[OWN_MAC]]);
  b.inbox.push(marksAnswer([[OWN_MAC, 3]]));
  b.frames(1);
  assert.equal(b.tag(0), "mark");
  assert.equal(b.tag(0, 1), "icon", "another call to cap stays the game's");
  assert.equal(b.tag(1), "icon", "only the local hunter's");
  for (let k = 0; k < 90; k++) {
    b.tag(0);
    b.frames(1);
  }
  assert.deepEqual(b.sent.map(asked).at(-1), [OWN_MAC], "asked again while it's drawn");
  b.inbox.push(marksAnswer([])); // hidden with /mark
  b.frames(1);
  assert.equal(b.tag(0), "icon");
});

test("offline in the village, the local hunter's tag keeps its icon and nothing is asked", () => {
  const b = marksBlob({ village: true });
  b.toHall();
  b.cpu.setU8(NET.rf_net_link + 5, 0); // neither net up
  assert.equal(b.tag(0), "icon");
  b.frames(120);
  assert.equal(b.tag(0), "icon");
  assert.deepEqual(b.sent, []);
});

test("going from the village to the hall opens a new socket, and the hall's marks replace the village's", () => {
  const b = marksBlob({ village: true });
  b.frames(1);
  b.ghostTag(THEIR_MAC);
  b.frames(40);
  b.inbox.push(marksAnswer([[THEIR_MAC, 1]]));
  b.frames(1);
  assert.deepEqual(b.sockets(), { opened: 0, deleted: 0 }, "the ghosts' own");
  b.toHall();
  b.frames(1);
  assert.deepEqual(b.sockets(), { opened: 1, deleted: 0 }, "the hall's opened");
  assert.equal(b.ghostTag(THEIR_MAC), undefined, "no village marks in the hall");
  assert.equal(b.tag(1), "icon", "nothing heard in the hall yet");
  b.frames(30);
  assert.equal(b.sockets().opened, 1);
  assert.deepEqual(b.sent.at(-1)!.length, 8, "the hall's ask, with no body");
  b.inbox.push(marksAnswer([[THEIR_MAC, 1]]));
  b.frames(1);
  assert.equal(b.tag(1), "mark");
});

test("with neither the hall nor the ghosts' net up, nothing opens", () => {
  const b = marksBlob({ village: true });
  b.toHall();
  b.cpu.setU8(NET.rf_net_link + 5, 0); // the game's net not up yet
  b.frames(120);
  assert.deepEqual(b.sockets(), { opened: 0, deleted: 0 });
  assert.equal(b.ghostTag(THEIR_MAC), undefined);
});

test("in the village, a tag that leaves the screen and comes back has its mark at once", () => {
  const b = marksBlob({ village: true });
  b.frames(30);
  b.ghostTag(THEIR_MAC);
  b.frames(40);
  b.inbox.push(marksAnswer([[THEIR_MAC, 1]]));
  b.frames(1);
  assert.ok(b.ghostTag(THEIR_MAC));
  b.frames(300); // off screen: no longer asked about
  assert.ok(b.ghostTag(THEIR_MAC), "kept in the cache");
});

test("in the village, a MAC asked about and left out of the answer has no mark", () => {
  const b = marksBlob({ village: true });
  b.frames(30);
  b.ghostTag(THEIR_MAC);
  b.frames(40);
  b.inbox.push(marksAnswer([[THEIR_MAC, 1]]));
  b.frames(1);
  for (let k = 0; k < 90; k++) {
    b.ghostTag(THEIR_MAC);
    b.frames(1);
  }
  assert.equal(b.sent.length, 2, "asked again");
  b.inbox.push(marksAnswer([])); // its mark hidden with /mark
  b.frames(1);
  assert.equal(b.ghostTag(THEIR_MAC), undefined);
});

test("in the village, with more tags than an ask holds, the asks keep the same 16 rather than churn", () => {
  const b = marksBlob({ village: true });
  b.frames(30);
  const macs = Array.from({ length: 20 }, (_, k) => [0, 2, 7, 7, 7, k]);
  for (let f = 0; f < 200; f++) {
    for (const mac of macs) b.ghostTag(mac);
    b.frames(1);
  }
  const asks = b.sent.map(asked);
  assert.ok(asks.length >= 2);
  for (const ask of asks) assert.deepEqual(ask, macs.slice(0, 16));
  // Once the first 16 are gone for an ask's while, the others take their place.
  for (let f = 0; f < 200; f++) {
    for (const mac of macs.slice(16)) b.ghostTag(mac);
    b.frames(1);
  }
  assert.deepEqual(b.sent.map(asked).at(-1), macs.slice(16));
});

test("in an online quest, a hunter's mark replaces the weapon icon on their name plate; the others keep it", () => {
  const b = marksBlob();
  b.frames(30);
  b.inbox.push(marksAnswer([[THEIR_MAC, 1]]));
  b.frames(1);
  // The icon is 12x16 at (40, 60); the 18x18 mark is centred on it.
  assert.deepEqual(b.plate(1), { what: "mark", x: 40 - 3, y: 60 - 1 });
  assert.deepEqual(b.plate(0), { what: "icon" }, "the local hunter has no mark");
  assert.deepEqual(b.plate(3), { what: "icon" }, "no hunter with that colour");
});

test("a quest name plate's hunter must be the only active hunter with its colour", () => {
  const b = marksBlob();
  b.frames(30);
  b.inbox.push(marksAnswer([[THEIR_MAC, 1]]));
  b.frames(1);
  b.unit(2, 1, 12); // a Comrade numbered as player 1: not a hunter
  b.unit(3, 1, 0, 0); // a hunter numbered 1 in another area
  assert.equal(b.plate(1).what, "mark");
  b.unit(4, 5); // player 5 has player 1's colour: which plate is whose can't be told
  assert.equal(b.plate(1).what, "icon");
  assert.equal(b.plate(5).what, "icon", "past the colour table");
});

test("a quest name plate keeps its icon when the game isn't online", () => {
  const b = marksBlob({ village: true });
  b.frames(30);
  b.ghostTag(THEIR_MAC);
  b.frames(40);
  b.inbox.push(marksAnswer([[THEIR_MAC, 1]]));
  b.frames(1);
  assert.equal(b.plate(1).what, "icon");
});

test("in the hall, a tag's icon or mark is drawn over the names of the tags before it", () => {
  const b = marksBlob();
  b.frames(30);
  b.inbox.push(marksAnswer([[THEIR_MAC, 1]]));
  b.frames(1);
  b.order.length = 0;
  b.tag(0);
  assert.deepEqual(b.order, ["icon"], "nothing queued: nothing to draw first");
  b.queue(2);
  b.order.length = 0;
  b.tag(1);
  assert.deepEqual(b.order, ["2 names", "mark"]);
  assert.equal(b.queued(), 0, "not drawn again at the frame's end");
  b.queue(2);
  b.order.length = 0;
  b.tag(0);
  assert.deepEqual(b.order, ["2 names", "icon"]);
  b.queue(2);
  b.order.length = 0;
  b.tag(0, 1);
  assert.deepEqual(b.order, ["icon"], "another call to cap");
});

test("in the village, the local hunter's tag goes over the ghosts', and a ghost's mark over the names before it", () => {
  const b = marksBlob({ village: true });
  b.frames(1);
  b.ghostTag(THEIR_MAC);
  b.tag(0);
  b.frames(40);
  b.inbox.push(
    marksAnswer([
      [THEIR_MAC, 1],
      [OWN_MAC, 3],
    ]),
  );
  b.frames(1);
  b.queue(0);
  b.order.length = 0;
  b.tag(0);
  assert.deepEqual(b.order, ["ghosts", "2 names", "mark"]);
  b.queue(4);
  b.order.length = 0;
  b.ghostTag(THEIR_MAC);
  assert.equal(b.order[0], "4 names");
  b.queue(4);
  b.order.length = 0;
  b.ghostTag([0, 2, 7, 7, 7, 7]);
  assert.deepEqual(b.order, [], "no mark: its name just joins the queue");
  assert.equal(b.queued(), 4);
});

test("offline, the tag loop draws as the game does", () => {
  const b = marksBlob({ village: true });
  b.toHall();
  b.cpu.setU8(NET.rf_net_link + 5, 0);
  b.queue(2);
  b.tag(0);
  assert.deepEqual(b.order, ["icon"]);
});
