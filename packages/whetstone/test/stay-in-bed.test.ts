import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import { prepareStayInBed, stayInBedObjects } from "../src/patches/stay-in-bed.js";
import { jalTo } from "../src/patches/mips.js";
import { Cpu } from "./mips-cpu.js";

const LOBBY = 0x09a5f200;
const ACTION_AT = LOBBY + 0x100;
const CALL_AT = ACTION_AT + 0x34;
const POLL = 0x09ab13c0;
const GET_UP = 0x09aaf7a0;
const HUNTER = 0x090b3440;
const SAVE = 0x09999c60;
const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const PAD_READ = 0x08868f50;
const CTRL = 0x09a4c000;
const STEP = HUNTER + 0x1d5;

/** A lobby_task with the lying action's motion and poll (EU's words, made-up addresses). */
function lobbyTask(): Buffer {
  const buf = Buffer.alloc(0x400);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(LOBBY, 0x08);
  buf.write("lobby_task.ovl", 0x20, "latin1");
  const words = (at: number, list: readonly number[]) =>
    list.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at - LOBBY + k * 4));
  words(ACTION_AT, [0x240501ab, 0x00003021]);
  words(CALL_AT - 4, [
    0x02002021,
    jalTo(POLL),
    0xa200111c,
    0x24030001,
    0x54430005,
    0x24030002,
    jalTo(GET_UP),
    0x02002021,
  ]);
  return buf;
}

const prepare = (file: Buffer) => prepareStayInBed({ index: 0, ovl: parseOvl(file) });

test("stay in bed: the finder takes the lying action's poll, and says why not", () => {
  const found = prepare(lobbyTask());
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(found.externs, { rf_bed_poll: POLL });
  assert.deepEqual(
    found.calls.map((c) => [c.call, c.target]),
    [[CALL_AT, POLL]],
  );
  // Another motion ahead of it: not the bed's.
  const broken = lobbyTask();
  broken.writeUInt32LE(0x240501aa, ACTION_AT - LOBBY);
  assert.equal(prepare(broken), "this game's bed doesn't match");
});

function bed() {
  const found = prepare(lobbyTask());
  assert.ok(typeof found !== "string");
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...stayInBedObjects()], BLOB, {
    ...found.externs,
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [{ hook: HOOK.pad, target: PAD_READ }],
    undefined,
    undefined,
    [],
    found.calls.map(({ call, target }) => ({ call, target })),
  );
  cpu.load(HOOKS, hooks.code);
  cpu.native.set(PAD_READ, () => 0);
  const game = { polls: 0, answer: 0 };
  cpu.native.set(POLL, (c) => {
    assert.equal(c.reg[4]! >>> 0, HUNTER);
    game.polls++;
    return game.answer;
  });
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  cpu.setU8(STEP, 1);
  return {
    cpu,
    game,
    /** A frame: the pad's read with these buttons down, then the lying action's call. */
    frame: (buttons = 0) => {
      cpu.setU32(CTRL + 4, buttons);
      cpu.call(hooks.stubs[0]!, [CTRL]);
      return cpu.call(hooks.calls[0]!, [HUNTER]);
    },
  };
}

test("stay in bed: the dialogs' keep playing is held until a new press", () => {
  const b = bed();
  // The dialogs up: the game's.
  assert.equal(b.frame(0x4000), 0);
  assert.equal(b.cpu.u8(STEP), 1);
  // Done, with × still down from the last answer.
  b.game.answer = 1;
  assert.equal(b.frame(0x4000), 0);
  assert.equal(b.cpu.u8(STEP), 2, "resting");
  assert.equal(b.frame(0x4000), 0, "a held button doesn't wake");
  assert.equal(b.frame(0), 0);
  assert.equal(b.frame(0x0010), 0, "the d-pad doesn't wake");
  assert.equal(b.game.polls, 2, "the dialogs aren't polled again");
  assert.equal(b.frame(0x4000), 1, "a new press gets up");
});

test("stay in bed: Exit game still leaves, and the next sleep starts over", () => {
  const b = bed();
  b.game.answer = 2;
  assert.equal(b.frame(), 2);
  assert.equal(b.cpu.u8(STEP), 1);
  for (const button of [0x1000, 0x2000, 0x8000]) {
    b.cpu.setU8(STEP, 1);
    b.game.answer = 1;
    assert.equal(b.frame(), 0);
    assert.equal(b.frame(button), 1);
  }
});
