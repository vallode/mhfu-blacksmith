import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { findQuestBoard, questBoard, questBoardObjects } from "../src/patches/quest-board.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { bootBlob } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

/** EU's. */
const BOARD_STEP = 0x09a8e188;
const FILE_STEP = 0x0889e508;
const SEND = 0x0889d8a8;
const MEMCPY = 0x0880c084;
const NET_GLOBAL = 0x09a0b544;
const NET = 0x09100000;
const TRANSFER = NET + 0x1b00;
const FILE = 0x09200000;
/** Where a part's packet has its bytes, and its sender's MAC. */
const PACKET = 0x09210000;
const SENDER = PACKET - 0x3c;
const HOST = Buffer.from([2, 0, 0, 0, 0, 1]);
const BOARD = 0x09220000;
const ARG = 0x09900000;

const AT = {
  active: 0,
  to: 4,
  phase: 8,
  asked: 0xc,
  wait: 0x10,
  part: 0x14,
  result: 0x20,
  tries: 0x24,
};
const PARTS = 37;
const PART_BYTES = 0x2e0;
const LAST_BYTES = 0x80;
const WINDOW = 8;
const AGAIN = 45;

/** The blob with the game's transfer step and copy played by JavaScript, as they are on the EU disc. */
function world() {
  const g = bootBlob({
    objects: questBoardObjects(),
    externs: {
      rf_board_step: BOARD_STEP,
      rf_board_file: FILE_STEP,
      rf_board_send: SEND,
      rf_board_net: NET_GLOBAL,
      rf_board_part_site: FIRST_CALL_SITE + 2,
    },
  });
  const { cpu, blob } = g;
  const asks: number[] = [];
  cpu.setU32(NET_GLOBAL, NET);
  cpu.native.set(SEND, (c) => {
    assert.deepEqual([c.reg[4], c.reg[5], c.reg[6]], [NET, TRANSFER + 0x18, 4]);
    asks.push(c.u32(c.reg[7]!));
    return 0;
  });
  cpu.native.set(MEMCPY, (c) => {
    for (let k = 0; k < c.reg[6]!; k++) c.setU8(c.reg[4]! + k, c.u8(c.reg[5]! + k));
    return c.reg[4]!;
  });
  const t = {
    get: (at: number) => cpu.u32(TRANSFER + at),
    set: (at: number, v: number) => cpu.setU32(TRANSFER + at, v),
  };
  /** 0x0889E508, but for the host's presence. */
  cpu.native.set(FILE_STEP, () => {
    if (t.get(AT.phase) === 0) t.set(AT.phase, 1);
    if (!cpu.u8(TRANSFER + AT.asked)) {
      const part = (t.get(AT.part) + 1) | 0;
      t.set(AT.part, part);
      if (part >= PARTS) {
        cpu.setU8(TRANSFER + AT.active, 0);
        t.set(AT.phase, 0);
        t.set(AT.result, 0);
        return 0;
      }
      asks.push(part);
      t.set(AT.wait, 150);
      cpu.setU8(TRANSFER + AT.asked, 1);
      cpu.setU8(TRANSFER + AT.tries, 5);
      return 0;
    }
    t.set(AT.wait, t.get(AT.wait) - 1);
    return 0;
  });
  g.init();
  const call = (game: number, site: number, ...args: number[]) => {
    args.forEach((a, k) => cpu.setU32(ARG + k * 4, a));
    cpu.setU32(ARG + 24, site);
    cpu.setU32(ARG + 28, game);
    cpu.setU32(ARG + 32, 0);
    cpu.call(blob.symbols.get("rf_hook8")!, [ARG]);
    return cpu.u32(ARG + 32) === 1;
  };
  return {
    cpu,
    t,
    asks,
    call,
    start() {
      asks.length = 0;
      cpu.setU8(TRANSFER + AT.active, 1);
      cpu.write(TRANSFER + 0x18, HOST);
      t.set(AT.to, FILE);
      t.set(AT.phase, 0);
      t.set(AT.part, -1 >>> 0);
      t.set(AT.result, 1);
      cpu.setU8(TRANSFER + AT.asked, 0);
    },
    frame: () => call(FILE_STEP, 0, TRANSFER),
    /** A part's packet: each byte is its number + 1. The game's own checks come before the copy. */
    part(
      k: number,
      bytes = k === PARTS - 1 ? LAST_BYTES : PART_BYTES,
      at = k * PART_BYTES,
      from = HOST,
    ) {
      if (!cpu.u8(TRANSFER + AT.asked) || !cpu.u8(TRANSFER + AT.active)) return;
      cpu.write(SENDER, from);
      for (let b = 0; b < bytes; b++) cpu.setU8(PACKET + b, k + 1);
      call(MEMCPY, FIRST_CALL_SITE + 2, (FILE + at) >>> 0, PACKET, bytes);
    },
    active: () => cpu.u8(TRANSFER + AT.active) === 1,
  };
}

test("asks for a window of parts at once, and for more as they come", () => {
  const w = world();
  w.start();
  assert.ok(w.frame());
  assert.deepEqual(w.asks, [...Array(WINDOW).keys()]);
  w.part(0);
  w.part(1); // two in one frame
  w.asks.length = 0;
  w.frame();
  assert.deepEqual(w.asks, [WINDOW, WINDOW + 1]);
});

test("the file comes whole, in any order, in few frames", () => {
  const w = world();
  w.start();
  w.frame();
  let frames = 1;
  while (w.active()) {
    const come = w.asks.splice(0).reverse();
    for (const k of come) w.part(k);
    w.frame();
    assert.ok(++frames < 10, "never ends");
  }
  assert.equal(w.t.get(AT.result), 0);
  for (let k = 0; k < PARTS; k++) {
    assert.equal(w.cpu.u8(FILE + k * PART_BYTES), k + 1);
    const bytes = k === PARTS - 1 ? LAST_BYTES : PART_BYTES;
    assert.equal(w.cpu.u8(FILE + k * PART_BYTES + bytes - 1), k + 1);
  }
  assert.equal(w.cpu.u8(FILE + 0x6800), 0);
  // And the next file starts over.
  w.start();
  w.frame();
  assert.deepEqual(w.asks, [...Array(WINDOW).keys()]);
});

test("a part that's lost is asked for again, and only it; a part keeps the game's wait from running out", () => {
  const w = world();
  w.start();
  w.frame();
  for (let k = 1; k < WINDOW; k++) w.part(k);
  assert.equal(w.t.get(AT.wait), 150);
  w.frame();
  w.asks.length = 0;
  for (let f = 0; f < AGAIN - 2; f++) w.frame();
  assert.deepEqual(w.asks, []);
  assert.equal(w.t.get(AT.part), 0, "the game's own repeat asks for the one missing");
  w.frame();
  w.frame();
  assert.deepEqual(w.asks[0], 0);
});

test("a packet that isn't a part of the file is dropped", () => {
  const w = world();
  w.start();
  w.frame();
  w.part(0, PART_BYTES, PARTS * PART_BYTES); // past the end
  w.part(0, PART_BYTES, -PART_BYTES); // before the start
  w.part(0, PART_BYTES, 4); // between parts
  w.part(1, PART_BYTES + 4); // too long
  w.part(PARTS - 1, PART_BYTES); // the last, too long
  for (const at of [PARTS * PART_BYTES, -PART_BYTES, 4, PART_BYTES, (PARTS - 1) * PART_BYTES])
    assert.equal(w.cpu.u8(FILE + at), 0, `0x${at.toString(16)}`);
});

test("a part from another hunter, late from the file before, isn't this file's", () => {
  const w = world();
  w.start();
  w.frame();
  w.part(3, PART_BYTES, 3 * PART_BYTES, Buffer.from([2, 0, 0, 0, 0, 2]));
  assert.equal(w.cpu.u8(FILE + 3 * PART_BYTES), 0);
  w.part(3);
  assert.equal(w.cpu.u8(FILE + 3 * PART_BYTES), 4);
});

test("another call of the same routine, and a copy with no transfer of ours, are the game's", () => {
  const w = world();
  assert.ok(!w.call(MEMCPY, 0, FILE, PACKET, 4));
  w.cpu.setU8(PACKET, 7);
  w.cpu.setU8(TRANSFER + AT.asked, 1);
  w.call(MEMCPY, FIRST_CALL_SITE + 2, FILE + 5, PACKET, 1);
  assert.equal(w.cpu.u8(FILE + 5), 7);
  assert.equal(w.cpu.u8(TRANSFER + AT.asked), 0, "as the word taken out did");
  // With no file coming the step just runs.
  w.frame();
  assert.equal(w.asks.length, 1, "only the game's own ask");
});

test("Processing... is held one frame in the steps that only wait, and as long as ever elsewhere", () => {
  const w = world();
  w.cpu.native.set(BOARD_STEP, () => 0);
  for (const [step, shown, after] of [
    [6, 16, 1],
    [21, 16, 1],
    [22, 16, 1],
    [6, 0, 0],
    [5, 16, 16],
    [7, 16, 16],
  ] as const) {
    w.cpu.setU8(BOARD, step);
    w.cpu.setU8(BOARD + 6, shown);
    assert.ok(w.call(BOARD_STEP, 0, BOARD));
    assert.equal(w.cpu.u8(BOARD + 6), after, `step ${step}`);
  }
});

test("it's only for a disc with online play", () => {
  const on = (play: boolean, board: boolean) =>
    questBoard.on!({
      ...defaultWhetstoneSettings(),
      "online.play": play,
      "online.questBoard": board,
    });
  assert.deepEqual([on(true, true), on(false, true), on(true, false)], [true, false, false]);
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the board and its transfer are found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const found = findQuestBoard(await loadGame(source, new PatchableImage(source).iso));
    if (typeof found === "string") return assert.fail(found);
    assert.equal(found.calls.length, 3);
    if (region !== "EU") return;
    assert.deepEqual(found.externs, {
      rf_board_step: BOARD_STEP,
      rf_board_file: FILE_STEP,
      rf_board_send: SEND,
      rf_board_net: NET_GLOBAL,
    });
    assert.equal(found.asked, 0x0889b53c);
  });
}
