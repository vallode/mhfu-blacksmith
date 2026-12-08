import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import type { LoadedOverlay } from "../src/game/load.js";
import { findPressed, saveAnywhere, saveAnywhereObjects } from "../src/patches/save-anywhere.js";
import { WHETSTONE_OPTIONS } from "../src/settings.js";
import { Cpu } from "./mips-cpu.js";

test("save anywhere: an option, on by default, with its blob's entry on the village menu's third page", () => {
  const option = WHETSTONE_OPTIONS.find((o) => o.key === "village.saveAnywhere");
  assert.equal(option?.default, true);
  assert.equal(saveAnywhere.on?.({ "village.saveAnywhere": false } as never), false);
  assert.equal(saveAnywhere.on?.({ "village.saveAnywhere": true } as never), true);
  const c = readFileSync(new URL("../blob/save-anywhere.c", import.meta.url), "utf8");
  assert.match(c, /rf_add_entry\(RF_MENU_VILLAGE/);
});

const BLOB = 0x09d65500;
const POLL = 0x09ab13c0;
const EXIT = 0x09a7b870;
const ADD_ENTRY = 0x08800100;
const TOWN = 0x09b22d70;
const SITE = 0x09a60000;
const PAD_GLOBAL = 0x08a62c64;
const PAD = 0x09900000;
const PRESSED = 0x08a62c6c;
const CTRL = 0x09901000;
const MENU = 0x09902000;
const HUD = 0x09a04ba0;
const LOCK = PAD + 0x17;
const [UP, LEFT, START, SQUARE, CIRCLE, CROSS] = [0x10, 0x80, 0x8, 0x8000, 0x2000, 0x4000];

/** The blob with Save game chosen on the START menu, its dialogs a fake that records what it reads. */
function saving() {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...saveAnywhereObjects()], BLOB, {
    rf_save_poll: POLL,
    rf_save_exit: EXIT,
    rf_save_town: TOWN,
    rf_save_pressed: PRESSED,
    rf_intro_site: SITE,
    rf_pad: PAD_GLOBAL,
    rf_add_entry: ADD_ENTRY,
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  let entry = 0;
  let answer = 0;
  const read: number[] = [];
  let exits = 0;
  cpu.native.set(ADD_ENTRY, (c) => {
    entry = c.reg[5]!;
    return 0;
  });
  cpu.native.set(POLL, (c) => {
    read.push(c.u32(PRESSED));
    // The game's dialog lets go of the pad's lock after a memory stick step.
    c.setU8(LOCK, 0);
    return answer;
  });
  cpu.native.set(EXIT, () => ++exits);
  cpu.setU32(PAD_GLOBAL, PAD);
  cpu.call(blob.symbols.get("rf_init")!, [0, 0x09999c60, BLOB]);
  cpu.setU32(MENU, HUD);
  cpu.setU32(MENU + 24, SITE);

  /** A pad read; whether the game's lock check, which follows the hook, sees the lock. */
  const pad = (buttons: number) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.call(blob.symbols.get("rf_hook2")!, [CTRL]);
    return cpu.u8(LOCK) === 1;
  };
  /** The town HUD's draw; what the dialogs read in it. */
  const draw = (done = 0) => {
    answer = done;
    const polls = read.length;
    cpu.call(blob.symbols.get("rf_hook8")!, [MENU]);
    return read.length > polls ? read.at(-1) : undefined;
  };
  const choose = () => cpu.call(cpu.u32(entry + 8));
  return { cpu, pad, draw, choose, exits: () => exits };
}

test("save anywhere: the game is locked out while saving, and only the dialogs get the presses", () => {
  const { cpu, pad, draw, choose } = saving();
  assert.equal(pad(CIRCLE), false);
  choose();
  assert.equal(pad(CIRCLE), true);
  // The button that chose Save game isn't an answer.
  assert.equal(draw(), 0);
  for (const button of [CIRCLE, CROSS, LEFT, UP]) {
    assert.equal(pad(0), true);
    // The dialog let the lock go: the next pad read has it again.
    draw();
    assert.equal(pad(button), true, "locked for the press itself");
    assert.equal(draw(), button);
    // The game's own word is put back, and a held button isn't pressed twice.
    assert.equal(cpu.u32(PRESSED), 0);
    assert.equal(pad(button), true);
    assert.equal(draw(), 0);
  }
  pad(0);
  pad(START | SQUARE);
  assert.equal(draw(), 0, "the dialogs get nothing else");
});

test("save anywhere: the answer to the last question stays from the game until it's up", () => {
  for (const [confirm, done] of [
    [CIRCLE, 1],
    [CROSS, 2],
  ] as const) {
    const { cpu, pad, draw, choose, exits } = saving();
    choose();
    pad(0);
    draw();
    pad(confirm);
    assert.equal(draw(done), confirm);
    assert.equal(exits(), done === 2 ? 1 : 0);
    assert.equal(pad(confirm), true, "still held");
    assert.equal(pad(0), false);
    assert.equal(draw(), undefined, "no more polls");
    // Nothing else's lock is touched afterwards.
    cpu.setU8(LOCK, 1);
    pad(0);
    assert.equal(cpu.u8(LOCK), 1);
  }
});

test("save anywhere: finds the pressed buttons the dialogs' poll reads, or says it can't", () => {
  const base = 0x09ab0000;
  const overlay = (words: number[]) => {
    const buf = Buffer.alloc(words.length * 4);
    words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, k * 4));
    return { ovl: { loadBase: base, reader: { buf } } } as unknown as LoadedOverlay;
  };
  // lui v0, 0x8a6; lw a0, 0x2c6c(v0); andi v0, a0, 0x80
  const read = [0x3c0208a6, 0x8c442c6c, 0x30820080];
  assert.equal(findPressed(overlay([0, ...read]), base), PRESSED);
  const none = "this game's save dialogs don't match";
  assert.equal(findPressed(overlay([0x3c0208a6, 0x8c442c6c, 0x30820020]), base), none, "andi");
  assert.equal(findPressed(overlay([0x3c0208a6, 0x8c432c6c, 0x30820080]), base), none, "lw");
  assert.equal(findPressed(overlay([0x24020001, 0x8c442c6c, 0x30820080]), base), none, "lui");
  assert.equal(findPressed(overlay(read), base - 0x1000), none, "poll before the overlay");
  assert.equal(findPressed(overlay([...Array<number>(0x180).fill(0), ...read]), base), none, "far");
});
