/**
 * Lost relay (blob/net-send.c) on the CPU: the game's own send, hooked, against a
 * PPSSPP whose relay comes and goes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { NET_SEND_OBJECTS } from "../src/blob/net-send-object.js";
import { decodeObjects } from "../src/blob/link.js";
import { PatchableImage } from "../src/disc/image.js";
import { Edits } from "../src/edits.js";
import { loadGame } from "../src/game/load.js";
import { applyMods } from "../src/mods.js";
import { codeSegment, jalTo, jumpTarget } from "../src/patches/mips.js";
import { findNetSend, SEND_CALL, SEND_CODE } from "../src/patches/net-send.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { bootBlob, elfWith, VADDR } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { openDisc, realDisc } from "./real-discs.js";

const SEND = 0x0890e4c0;
const CLOCK = 0x0890dfb8;
const AT = 0x08a00000;
const CALL = AT + 4 + SEND_CALL;
const [MAC_AT, BUFFER, ID, BYTES] = [0x28, 0x09a11f70, 7, 34];
const [PARTY, HALL] = [20001, 10000];
const SECOND = 1_000_000;
const FRAME = 33_333;
const TIMED_OUT = 0x80410715 | 0;
const WOULD_BLOCK = 0x80410709 | 0;
/** The game's send, called on its own: `$ra` kept in `$s6`, which `jr $s6` ends. */
const KEEP_RA = 0x03e0b021;
const RETURN = [0x02c00008, 0];

/** The game with its send hooked, and PPSSPP's clock and relay. */
function start() {
  const g = bootBlob({
    objects: decodeObjects(NET_SEND_OBJECTS),
    externs: { rf_net_send_call: SEND, sceKernelGetSystemTimeLow: CLOCK },
    hooks: { calls: [{ call: CALL, target: SEND }] },
  });
  const { cpu } = g;
  // The clock's low word wraps around within the tests. `quick`: how much of a wait it shows;
  // `says`: a broadcast's result when it timed out, which PPSSPP 2.0 has as 0;
  // `stuck`: a port whose socket alone lost it.
  const world = { now: 0xfff00000, relay: true, stuck: 0, slow: 300, quick: 1, says: 0 };
  const later = (us: number) => (world.now = (world.now + us) >>> 0);
  let tried = false;
  let arrived = false;
  let port = 0;
  cpu.native.set(CLOCK, () => world.now | 0);
  cpu.native.set(SEND, (c) => {
    const arg = [4, 5, 6, 7, 8, 9, 10].map((r) => c.reg[r]! >>> 0);
    assert.deepEqual(arg.slice(0, 5), [ID, Cpu.STACK + MAC_AT, port, BUFFER, BYTES]);
    const [timeout, nonblock] = [arg[5]!, arg[6]!];
    assert.equal(nonblock, 0);
    const there = world.relay && port !== world.stuck;
    if (!there && !timeout) throw new Error("the game stands still for good");
    // It tries every 0.5 ms until its timeout.
    later(there ? world.slow : (timeout + 500) * world.quick);
    tried = true;
    arrived = there;
    return arrived ? 0 : world.says;
  });
  g.init();
  const code = SEND_CODE.map((w, k) => (k * 4 === SEND_CALL ? jalTo(g.hooks!.calls[0]!) : w));
  cpu.load(AT, [KEEP_RA, ...code, ...RETURN]);
  /** One packet: how long the game waited, whether it went, and what the game was told. */
  const send = (to: number) => {
    port = to;
    cpu.reg[29] = Cpu.STACK;
    [BYTES, BUFFER, to, ID].forEach((v, k) => (cpu.reg[16 + k] = v));
    tried = arrived = false;
    const from = world.now;
    const result = cpu.call(AT) | 0;
    return { waited: (world.now - from) >>> 0, tried, arrived, result };
  };
  return { world, later, send };
}
const WENT = { waited: 300, tried: true, arrived: true, result: 0 };

test("lost relay: with it there, a send goes as the game's own does", () => {
  const { send } = start();
  for (const port of [PARTY, HALL, PARTY, HALL]) assert.deepEqual(send(port), WENT);
});

test("lost relay: the game stands still for a moment once, then plays on", () => {
  const { world, later, send } = start();
  send(PARTY);
  world.relay = false;
  const first = send(HALL).waited;
  assert.ok(first > 200_000 && first < 300_000, `${first}`);
  // 20 s of frames with a packet to each port: a hundredth of each second goes for each socket.
  let waited = 0;
  for (let k = 0; k < 600; k++) {
    waited += send(PARTY).waited + send(HALL).waited;
    later(FRAME);
  }
  assert.ok(waited > 0 && waited < 20 * 22_000, `${waited}`);
  // Back: found within a second, and the next loss is a new one.
  world.relay = true;
  later(SECOND);
  assert.deepEqual(send(PARTY), WENT);
  assert.deepEqual(send(HALL), WENT);
  world.relay = false;
  assert.ok(send(PARTY).waited > 200_000);
});

test("lost relay: the hall's queue keeps every packet that didn't go, and sends it later", () => {
  const { world, later, send } = start();
  // As the game's (EU 0x088ADBA4): in order, one that fails stays first.
  const queue = Array.from({ length: 12 }, (_, k) => k);
  const got: number[] = [];
  for (let frame = 0; frame < 400; frame++) {
    world.relay = frame < 5 || frame >= 245;
    // It's asked for a packet every ten frames.
    if (frame % 10 === 0 && queue.length) {
      const { arrived, result } = send(HALL);
      assert.equal(result < 0, !arrived, "the game is told");
      if (arrived) got.push(queue[0]!);
      if (result >= 0) queue.shift();
    }
    send(PARTY);
    later(FRAME);
  }
  assert.deepEqual([got, queue], [Array.from({ length: 12 }, (_, k) => k), []]);
});

test("lost relay: PPSSPP before 2.0 says it timed out, whatever the game's clock has", () => {
  const { world, later, send } = start();
  Object.assign(world, { relay: false, quick: 0.1, says: TIMED_OUT });
  assert.equal(send(PARTY).result, WOULD_BLOCK);
  let waited = 0;
  for (let k = 0; k < 90; k++) {
    waited += send(PARTY).waited;
    later(FRAME);
  }
  assert.ok(waited < 3 * 11_000, `${waited}`);
});

test("lost relay: a packet that went late went, so the hall doesn't send it twice", () => {
  const { world, send } = start();
  world.slow = 240_000;
  assert.deepEqual(send(HALL), { ...WENT, waited: 240_000 });
});

test("lost relay: one socket's says nothing of the other's", () => {
  const { world, later, send } = start();
  world.stuck = HALL;
  assert.ok(send(HALL).waited > 200_000);
  let hall = 0;
  for (let k = 0; k < 300; k++) {
    assert.deepEqual(send(PARTY), WENT);
    hall += send(HALL).waited;
    later(FRAME);
  }
  assert.ok(hall < 10 * 11_000, `${hall}`);
});

test("lost relay: a socket that's no longer used doesn't shorten the other's wait", () => {
  const { world, later, send } = start();
  world.stuck = PARTY;
  send(PARTY);
  later(3 * SECOND);
  Object.assign(world, { stuck: 0, slow: 100_000 });
  assert.deepEqual(send(HALL), { ...WENT, waited: 100_000 });
});

test("lost relay: another error is the game's to see, and says nothing of the relay", () => {
  const { world, later, send } = start();
  const GONE = 0x80410701 | 0;
  world.relay = false;
  send(HALL);
  later(SECOND);
  Object.assign(world, { quick: 0, says: GONE });
  assert.equal(send(HALL).result, GONE);
  assert.deepEqual(send(HALL), { waited: 0, tried: false, arrived: false, result: WOULD_BLOCK });
});

test("lost relay: no EBOOT code, none that matches or two that do aren't taken for it", () => {
  const at = (...places: number[]) =>
    elfWith(
      places.map((p) => [p, SEND_CODE.map((w, k) => (k * 4 === SEND_CALL ? jalTo(SEND) : w))]),
    );
  assert.deepEqual(findNetSend(at(VADDR + 0x40)), { call: VADDR + 0x40 + SEND_CALL, target: SEND });
  for (const file of [Buffer.alloc(0x400), at(), at(VADDR + 0x40, VADDR + 0x100)])
    assert.match(String(findNetSend(file)), /sending a packet/);
});

const ON_DISC = { EU: 0x088aaff4, US: 0x088aaff4, JP: 0x088ade78, FUC: 0x088ade78 } as const;
for (const [region, at] of Object.entries(ON_DISC)) {
  const disc = realDisc(region as keyof typeof ON_DISC);
  test(`${region}: players' disc has the send hooked`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = findNetSend(game.eboot);
    if (typeof found === "string") assert.fail(found);
    assert.equal(found.call.toString(16), at.toString(16));

    const { offset, vaddr } = codeSegment(game.eboot)!;
    const built = (online: boolean) => {
      const edits = new Edits(game);
      const settings = { ...defaultWhetstoneSettings(), "online.play": online };
      const { reports } = applyMods(game, edits, settings, {});
      const word = edits.eboot().readUInt32LE(at - vaddr + offset);
      return [
        jumpTarget(word, at) !== found.target,
        reports.find((r) => r.title === "Lost relay")?.summary,
      ];
    };
    assert.deepEqual(built(true), [true, "Lost relay"]);
    if (region === "EU") assert.deepEqual(built(false), [false, undefined], "an offline disc");
  });
}
