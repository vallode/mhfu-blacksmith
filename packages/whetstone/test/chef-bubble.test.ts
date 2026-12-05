import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { assembleHooks } from "../src/patches/game-hooks.js";
import { chefBubbleObjects, prepareChefBubbles } from "../src/patches/chef-bubble.js";
import { jalTo } from "../src/patches/mips.js";
import { Cpu } from "./mips-cpu.js";

const LOBBY = 0x09a5f200;
const CALL_AT = LOBBY + 0x100;
const CHECK = LOBBY + 0x200;
const MARK = 0x09a9ed58;
const RAND = 0x088900c4;
const RANDOM_AT = 0x08a631a0;
const GENERATOR = 0x08a70000;
const SAVE_AT = 0x089cc438;
const GAME_SAVE = 0x09900000;
const SAVE = 0x09999c60;
const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const TOWN = 0x09a4c000;
const NPC = 0x09a4d000;
const talkAt = (chef: number) => GAME_SAVE + 0x696fc + chef * 0x70 + 0xe;

/** A lobby_task with the chef's check and its one call (EU's words, made-up addresses). */
function lobbyTask(): Buffer {
  const buf = Buffer.alloc(0x800);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(LOBBY, 0x08);
  buf.write("lobby_task.ovl", 0x20, "latin1");
  const words = (at: number, list: readonly number[]) =>
    list.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at - LOBBY + k * 4));
  words(CALL_AT, [jalTo(CHECK), 0]);
  words(
    CHECK,
    [
      0x27bdffe0, 0xafbf001c, 0xafb30018, 0xafb20014, 0xafb10010, 0xafb0000c, 0x00809821,
      0x10c00029, 0x00a09021, 0x964301e6,
    ],
  );
  // lui $v1; lw $v1, -0x3bc8($v1); lui $at, 6; ori $at, 0x96f4; jal mark
  words(CHECK + 0x30, [0x3c03089d, 0x8c63c438, 0x3c010006, 0x342196f4, jalTo(MARK)]);
  // lui $v0; jal rand; lw $a0, 0x31a0($v0); andi $v0; andi $v1, $v0, 7; slti $v0, $v1, 5
  words(CHECK + 0x2e0, [0x3c0208a6, jalTo(RAND), 0x8c4431a0, 0x3042ffff, 0x30430007, 0x28620005]);
  return buf;
}

const prepare = (file: Buffer) => prepareChefBubbles({ index: 0, ovl: parseOvl(file) });

test("chef bubbles: the finder takes the chef's check and what it uses", () => {
  const found = prepare(lobbyTask());
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(found.externs, {
    rf_chef_check: CHECK,
    rf_chef_mark: MARK,
    rf_chef_rand: RAND,
    rf_chef_random: RANDOM_AT,
    rf_chef_save: SAVE_AT,
  });
  assert.deepEqual(
    found.calls.map((c) => [c.call, c.target]),
    [[CALL_AT, CHECK]],
  );
  const broken = lobbyTask();
  broken.writeUInt32LE(0, CALL_AT - LOBBY);
  assert.equal(prepare(broken), "this game's Felyne chefs don't match");
});

function kitchen() {
  const found = prepare(lobbyTask());
  assert.ok(typeof found !== "string");
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...chefBubbleObjects()], BLOB, {
    ...found.externs,
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [],
    undefined,
    undefined,
    [],
    found.calls.map(({ call, target }) => ({ call, target })),
  );
  cpu.load(HOOKS, hooks.code);
  const game = { checks: 0, marks: 0, rolls: 0, roll: 0 };
  cpu.native.set(CHECK, () => {
    game.checks++;
    return 0;
  });
  cpu.native.set(MARK, () => {
    game.marks++;
    return 0;
  });
  cpu.native.set(RAND, (c) => {
    assert.equal(c.reg[4]! >>> 0, GENERATOR);
    game.rolls++;
    return game.roll;
  });
  cpu.setU32(RANDOM_AT, GENERATOR);
  cpu.setU32(SAVE_AT, GAME_SAVE);
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  return {
    cpu,
    game,
    /** The town's call of the chef's check: for the bubble, or the talk. */
    check: (chef: number, bubble = 1) => {
      cpu.setU32(NPC + 0x1e4, chef << 16);
      cpu.call(hooks.calls[0]!, [TOWN, NPC, bubble]);
    },
  };
}

test("chef bubbles: the talk's roll is made once, and a present gets the bubble", () => {
  // Rolls by what the talk gives: small talk, a present, a request.
  for (const [roll, flags, marks] of [
    [4, 0x03, 0],
    [5, 0x05, 2],
    [14, 0x05, 2],
    [7, 0x09, 0],
  ] as const) {
    const k = kitchen();
    k.game.roll = roll;
    k.cpu.setU8(talkAt(2), 0x01);
    k.check(2);
    k.check(2);
    assert.equal(k.cpu.u8(talkAt(2)), flags, `roll ${roll}`);
    assert.equal(k.game.rolls, 1);
    assert.equal(k.game.marks, marks, `roll ${roll}`);
    assert.equal(k.game.checks, 2, "the game's check still runs");
  }
});

test("chef bubbles: waiting presents only, and the talk is left alone", () => {
  const k = kitchen();
  k.game.roll = 5;
  // Not met yet, and the talk itself.
  k.check(0);
  k.cpu.setU8(talkAt(1), 0x01);
  k.check(1, 0);
  assert.equal(k.cpu.u8(talkAt(0)), 0);
  assert.equal(k.cpu.u8(talkAt(1)), 0x01);
  assert.equal(k.game.rolls + k.game.marks, 0);
  // Handed over; the thanks' present waiting; handed over.
  for (const [flags, marks] of [
    [0x07, 0],
    [0x21, 1],
    [0x23, 1],
  ] as const) {
    k.cpu.setU8(talkAt(3), flags);
    k.check(3);
    assert.equal(k.cpu.u8(talkAt(3)), flags);
    assert.equal(k.game.marks, marks);
  }
  assert.equal(k.game.rolls, 0);
});
