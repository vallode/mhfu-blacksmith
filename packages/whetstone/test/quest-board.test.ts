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
const HALL_ASK = 0x088b4184;
const HALL_WAIT = 0x088b41b4;
const SENDER_OF = 0x088aef64;
const SESSION = 0x09a1fe98;
const MEMBER_BYTES = 0xc8;
const REQUEST = 0x09230000;
const PEER_LIST = 0x0890e4c0;
const BEACON = Buffer.from([0x3e, 0x5d, 0x1a, 0xbe, 0x7b, 0xd8]);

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
      rf_board_ask: HALL_ASK,
      rf_board_wait: HALL_WAIT,
      rf_board_answer_site: FIRST_CALL_SITE + 5,
      rf_board_sender: SENDER_OF,
      rf_group_session: SESSION,
      rf_group_peer_list: PEER_LIST,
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

const hunter = (n: number) => Buffer.from([2, 0, 0, 0, 0, n]);

/** The hall's ask, over the members named: this hunter is 1. */
function hall(...members: (number | null)[]) {
  const w = world();
  const place = (slot: number, n: number | null) =>
    w.cpu.write(SESSION + slot * MEMBER_BYTES, n === null ? Buffer.alloc(6) : hunter(n));
  members.forEach((n, slot) => place(slot, n));
  let from = hunter(0);
  w.cpu.native.set(SENDER_OF, (c) => {
    c.write(c.reg[4]!, Buffer.concat([from, Buffer.alloc(2)]));
    return 0;
  });
  /** The network's list; without one it fails. */
  let peers: Buffer[] | undefined;
  w.cpu.native.set(PEER_LIST, (c) => {
    if (!peers) return -1;
    peers.forEach((mac, k) => c.write(c.reg[5]! + k * 152 + 132, mac));
    c.setU32(c.reg[4]!, peers.length * 152);
    return 0;
  });
  const wait = () => w.cpu.u32(REQUEST + 0xc);
  return {
    place,
    lists: (...macs: Buffer[]) => (peers = macs),
    ask() {
      assert.ok(!w.call(HALL_ASK, 0, REQUEST), "the game asks");
      w.cpu.setU32(REQUEST + 0xc, 90);
    },
    answer(n: number) {
      from = hunter(n);
      assert.ok(!w.call(0x088afe84, FIRST_CALL_SITE + 5), "the game reads it");
    },
    /** Whether the wait is over: the game's step runs after, and ends at 0. */
    over() {
      assert.ok(!w.call(HALL_WAIT, 0, REQUEST), "the game waits");
      assert.ok(wait() === 90 || wait() === 0);
      return wait() === 0;
    },
  };
}

test("the board stops waiting for the hall once every other hunter has answered", () => {
  const h = hall(1, 2, null, 3);
  h.ask();
  assert.ok(!h.over());
  h.answer(2);
  h.answer(2); // twice is still one
  assert.ok(!h.over());
  h.answer(9); // nobody here
  assert.ok(!h.over());
  h.answer(3);
  assert.ok(h.over());
  h.ask();
  assert.ok(!h.over(), "each ask starts over");
});

test("this hunter's place in the hall doesn't matter, and one who leaves isn't waited for", () => {
  const h = hall(3, 2, 1, null);
  h.ask();
  h.answer(3);
  assert.ok(!h.over());
  h.place(1, null);
  assert.ok(h.over());
});

test("an empty hall isn't waited for, if the network's list has the beacon and nobody else", () => {
  const h = hall(1, null, null, null);
  h.lists(BEACON);
  h.ask();
  assert.ok(h.over());
  h.lists(); // as with the connection lost
  h.ask();
  assert.ok(!h.over());
  h.lists(hunter(2)); // no beacon
  assert.ok(!h.over());
});

test("a hunter the network lists is waited for before the session knows them", () => {
  const h = hall(1, null, null, null);
  h.lists(hunter(2), BEACON);
  h.ask();
  assert.ok(!h.over());
  h.place(1, 2);
  assert.ok(!h.over());
  h.answer(2);
  assert.ok(h.over());
  h.lists(hunter(2), hunter(3), BEACON);
  h.ask();
  h.answer(2);
  assert.ok(!h.over());
});

test("a hunter who joins as another leaves is waited for", () => {
  const h = hall(1, 2, null, null);
  h.lists(hunter(3), BEACON);
  h.ask();
  h.answer(2);
  assert.ok(!h.over());
  h.place(1, 3);
  assert.ok(!h.over(), "the one before had answered");
  h.answer(3);
  assert.ok(h.over());
});

test("without the network's list, those the session knows are waited for", () => {
  const h = hall(1, 2, null, null);
  h.ask();
  assert.ok(!h.over());
  h.answer(2);
  assert.ok(h.over());
});

test("with nobody else known in the hall and no list, the game's own wait stands", () => {
  const alone = hall(1, null, null, null);
  alone.ask();
  assert.ok(!alone.over());
  const unknown = hall(null, null, null, null);
  unknown.ask();
  assert.ok(!unknown.over());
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
    assert.equal(found.calls.length, 6);
    if (region !== "EU") return;
    assert.deepEqual(found.externs, {
      rf_board_step: BOARD_STEP,
      rf_board_file: FILE_STEP,
      rf_board_send: SEND,
      rf_board_net: NET_GLOBAL,
      rf_board_ask: HALL_ASK,
      rf_board_wait: HALL_WAIT,
      rf_board_sender: SENDER_OF,
      rf_group_session: SESSION,
      rf_group_peer_list: PEER_LIST,
    });
    assert.equal(found.asked, 0x0889b53c);
  });
}
