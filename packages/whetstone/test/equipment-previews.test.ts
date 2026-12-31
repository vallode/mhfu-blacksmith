import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { Edits } from "../src/edits.js";
import { loadGame } from "../src/game/load.js";
import {
  equipmentPreviewsReport,
  patchEquipmentPreviews,
} from "../src/patches/equipment-previews.js";
import { JR_RA } from "../src/patches/mips.js";
import { VIEW_CODE } from "../src/patches/weapon-tree.js";
import { overlayWith } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { openDisc, realDisc } from "./real-discs.js";

const BASE = 0x09a5f200;
const VIEW = BASE + 0x400;
const V0 = 0x8042adde; // lb $v0, -0x5222($v0)
const V1 = 0x8063adde; // lb $v1, -0x5222($v1)
const HAIR = BASE + 0x200;
const every = (n: number, from: number, step: number) =>
  Array.from({ length: n }, (_, k) => from + k * step);
/** The window's read, then the lists'. */
const READS = every(10, VIEW + 0x100, 0x20);
const REQUESTS = every(3, VIEW + 0x400, 0x100);
const FORGETS = every(5, VIEW + 0x800, 0x20);
const WHOSE = VIEW + 0xa00;
const CLEAR = 0x0e69f4f0; // jal 0x09a7d3c0
/** A list's request for a model, with its object in $s4 or $s3, as EU has it. */
const request = (s: number) => [
  ...[0x00021021 | (s << 21), 0x90429e1a, 0x1440000e, 0, 0x0e6a16ba, 0x00002021 | (s << 21)],
  ...[0x3c0209b2, CLEAR, 0x8c443690, 0x3c020001, 0x24030001, 0x00021021 | (s << 21), 0xa0439e1a],
  ...[0x7c001420, 0xa000002c | (s << 21), 0x24420001, 0xa002002c | (s << 21)],
  ...[JR_RA, 0],
];
const objectOf = (k: number) => (k === 2 ? 19 : 20);
const forget = (clear = CLEAR) => [0xa0409e1a, 0x3c0209b2, clear, 0x8c443690];
const WHOSE_CODE = [
  0xa680003a, 0xa6800032, 0xa680003c, 0xae800040, 0xa680003c, 0x24020001, 0xa2820050,
];
const COVER = VIEW + 0xb00;
/** The model's draw, from `lui $a2, 0xdbff` to the blend mode's store, as EU has it. */
const COVER_CODE = [
  ...[0x3c06dbff, 0x34dec007, 0x3c05089d, 0x25070004, 0xaca7c000, 0x34c50006, 0xad050004],
  ...[0x3c05089d, 0x8ca8c000, 0x3c062100, 0x3c05089d, 0x25070004, 0xaca7c000, 0x34c50001],
  ...[0xad050004, 0x3c05089d, 0x8ca9c000, 0x3c07df00, 0x34e70032, 0x3c05089d, 0x25280004],
  ...[0xaca8c000, 0xad270004],
];
const FUC = Buffer.from("disc0:/FUC/PRELOAD.BIN\0");

type Part = [number, readonly number[]];
const DEFAULTS = {
  views: [VIEW],
  reads: READS,
  requests: REQUESTS,
  forgets: FORGETS,
  whose: [WHOSE],
  covers: [COVER],
  /** Another call in one of the places the queue is emptied. */
  otherClear: false,
};
type Layout = Partial<typeof DEFAULTS>;
function lobby(layout: Layout = {}) {
  const l = { ...DEFAULTS, ...layout };
  return overlayWith(BASE, [
    [HAIR, [V0]],
    ...l.views.map((at): Part => [at, VIEW_CODE]),
    ...l.reads.map((at, k): Part => [at, [k ? V0 : V1]]),
    ...l.requests.map((at, k): Part => [at, request(objectOf(k))]),
    ...l.forgets.map((at, k): Part => [at, forget(l.otherClear && !k ? CLEAR + 1 : CLEAR)]),
    ...l.whose.map((at): Part => [at, WHOSE_CODE]),
    ...l.covers.map((at): Part => [at, COVER_CODE]),
  ]);
}

function patched(o: ReturnType<typeof lobby>, eboot = Buffer.alloc(64)) {
  const copy = Buffer.from(o.ovl.reader.buf);
  const why = patchEquipmentPreviews({ eboot, lobbyTask: o }, { overlay: () => copy });
  return { why, copy, word: (at: number) => copy.readUInt32LE(at - BASE) };
}

test("every read from the viewer on is as if installed, and the hair styles' isn't", () => {
  const { why, word } = patched(lobby());
  assert.equal(why, null);
  assert.deepEqual(READS.map(word), [0x34030001, ...Array<number>(9).fill(0x34020001)]);
  assert.equal(word(HAIR), V0);
  assert.match(equipmentPreviewsReport(why).summary ?? "", /: on$/);
});

test("the lobby's queue is never emptied, and △ counts as a move", () => {
  const { copy, word } = patched(lobby());
  for (let at = 0; at < copy.length; at += 4) assert.notEqual(copy.readUInt32LE(at), CLEAR);
  assert.equal(word(WHOSE + 16), 0x2410ffff);
});

test("the model's draw sets its own alpha test and depth writes for its clear sprite", () => {
  const { why, copy } = patched(lobby());
  assert.equal(why, null);
  const LIST = 0x089cc000;
  const cpu = new Cpu();
  cpu.write(BASE, copy);
  cpu.write(COVER + COVER_CODE.length * 4, Buffer.from("0800e00300000000", "hex")); // jr $ra
  cpu.setU32(LIST, 0x08a00000);
  cpu.reg[8] = 0x08a00000 - 4;
  cpu.call(COVER);
  const words = [0, 4, 8].map((at) => cpu.u32(0x08a00000 + at));
  assert.deepEqual(
    words,
    [0xdbff0001, 0x21000001, 0xe7000000],
    "any alpha, blended, depth written",
  );
});

test("FUComplete, which has the reads already, gets the rest", () => {
  const { why, word } = patched(lobby({ reads: [] }), FUC);
  assert.equal(why, null);
  assert.equal(word(WHOSE + 16), 0x2410ffff);
  assert.equal(word(FORGETS[0]! + 8), 0);
});

test("a list asks for its model once, and only when the queue is empty", () => {
  const { copy } = patched(lobby());
  const [OBJECT, QUEUE, QUEUE_AT] = [0x09b00000, 0x09b30000, 0x09b23690];
  for (const [k, at] of REQUESTS.entries()) {
    const cpu = new Cpu();
    cpu.write(BASE, copy);
    cpu.setU32(QUEUE_AT, QUEUE);
    const ask = () => {
      cpu.reg[objectOf(k)] = OBJECT;
      cpu.reg[2] = 0x10000;
      cpu.call(at);
      return [0x2b, 0x2c, 0x9e1a].map((field) => cpu.u8(OBJECT + field));
    };
    // Its own last model loading, and a hunter arriving behind it.
    cpu.setU32(QUEUE, 4);
    cpu.setU32(QUEUE + 0x84, 1);
    assert.deepEqual(ask(), [0, 0, 0]);
    assert.equal(cpu.u32(QUEUE + 0x84), 1, "the hunter still arrives");
    cpu.setU32(QUEUE, 0);
    assert.deepEqual(ask(), [1, 1, 1]);
    cpu.setU8(OBJECT + 0x2c, 2);
    assert.deepEqual(ask(), [1, 2, 1], "once");
  }
});

for (const [name, layout, why] of [
  ["no viewer", { views: [] }, /viewer wasn't found/],
  ["two viewers", { views: [VIEW, VIEW + 0xc00] }, /viewer wasn't found/],
  ["a read missing", { reads: READS.slice(1) }, /^9 reads/],
  ["a read too many", { reads: [...READS, VIEW + 0xc00] }, /^11 reads/],
  ["no requests", { requests: [] }, /steps don't match/],
  ["a request missing", { requests: REQUESTS.slice(1) }, /steps don't match/],
  ["one place too few emptying the queue", { forgets: FORGETS.slice(1) }, /steps don't match/],
  ["another call there", { otherClear: true }, /steps don't match/],
  ["△ missing", { whose: [] }, /steps don't match/],
  ["no draw of the model", { covers: [] }, /draw doesn't match/],
  ["two draws of the model", { covers: [COVER, COVER + 0x80] }, /draw doesn't match/],
  ["△ twice", { whose: [WHOSE, WHOSE + 0x40] }, /steps don't match/],
] as [string, Layout, RegExp][]) {
  test(`${name}: reported, and nothing is changed`, () => {
    const o = lobby(layout);
    const { why: result, copy } = patched(o);
    assert.match(result ?? "", why);
    assert.ok(copy.equals(o.ovl.reader.buf));
    assert.match(equipmentPreviewsReport(result).summary ?? "", /not applied/);
    // What `pnpm check:discs --fit` looks for.
    assert.match(equipmentPreviewsReport(result).notes[0]!, /isn't in this image/);
  });
}

test("FUComplete with the reads still there: reported, and nothing is changed", () => {
  const { why } = patched(lobby(), FUC);
  assert.match(why ?? "", /^10 reads of the install option, not 0/);
});

async function load(file: string) {
  const source = openDisc(file);
  const game = await loadGame(source, new PatchableImage(source).iso);
  const edits = new Edits(game);
  assert.equal(patchEquipmentPreviews(game, edits), null);
  return { theirs: game.lobbyTask.ovl, ours: edits.overlay(game.lobbyTask) };
}

const discs = { EU: realDisc("EU"), US: realDisc("US"), JP: realDisc("JP"), FUC: realDisc("FUC") };
test("US: the lists are found", { skip: discs.US.skip }, async () => {
  await load(discs.US.path);
});

test("JP ends up as FUComplete does", { skip: discs.JP.skip ?? discs.FUC.skip }, async () => {
  const [jp, fuc] = [await load(discs.JP.path), await load(discs.FUC.path)];
  let changed = 0;
  for (let at = 0; at < jp.ours.length; at += 4) {
    const word = jp.ours.readUInt32LE(at);
    if (word === jp.theirs.reader.buf.readUInt32LE(at)) continue;
    changed++;
    assert.equal(word, fuc.ours.readUInt32LE(at), at.toString(16));
  }
  assert.ok(changed > 10);
});

test("EU: the model's draw is the one changed", { skip: discs.EU.skip }, async () => {
  const { ours, theirs } = await load(discs.EU.path);
  const word = (at: number) => ours.readUInt32LE(at - theirs.loadBase);
  assert.equal(word(0x09ab5934), 0x34c50001);
  assert.equal(word(0x09ab5964), 0x3c07e700);
  assert.equal(word(0x09ab5968), 0x34e70000);
});

test("EU: Create Armor's list follows the cursor and △", { skip: discs.EU.skip }, async () => {
  const { ours, theirs } = await load(discs.EU.path);
  const [OBJECT, LIST, QUEUE] = [0x09c00000, 0x09c20000, 0x09c30000];
  const [TRIANGLE, DOWN] = [0x1000, 0x40];
  const cpu = new Cpu();
  cpu.write(theirs.loadBase, ours);
  let pressed = 0;
  cpu.native.set(0x0884fb6c, () => pressed); // the pad
  cpu.native.set(0x09a80160, () => 8); // the page's rows
  cpu.native.set(0x09a85510, () => 0); // the viewer's frame
  cpu.native.set(0x09a85b68, () => 1); // the windows are still
  cpu.native.set(0x09a7ba50, () => 0); // a sound
  cpu.native.set(0x08883988, () => 0);
  cpu.native.set(0x09aa29b8, () => 0); // makes the list
  cpu.native.set(0x0881c2e4, () => (cpu.setU16(OBJECT + 0x3c, 1), 0)); // moves the cursor
  cpu.setU32(0x09b23690, QUEUE);
  cpu.setU32(OBJECT + 0x10, LIST);
  cpu.setU8(OBJECT + 0x29, 2); // armor
  cpu.setU8(OBJECT + 0x24, 1);
  cpu.setU8(OBJECT + 0x26, 1);
  cpu.setU8(OBJECT + 0x2b, 1);
  const frame = (buttons = 0) => {
    pressed = buttons;
    cpu.call(0x09aa2de0, [OBJECT]);
    return cpu.u8(OBJECT + 0x2c);
  };
  const shown = () => (cpu.setU8(OBJECT + 0x2b, 0), cpu.setU8(OBJECT + 0x2c, 0));

  assert.equal(frame(), 1, "asks for the first row's");
  shown();
  assert.equal(frame(), 0);
  frame(TRIANGLE); // from the first row
  assert.equal(cpu.u8(OBJECT + 0x2b), 1, "the last list's is put away");
  assert.equal(frame(), 1, "and the new list's asked for");

  // Down while it loads, with another hunter arriving behind it.
  cpu.setU32(QUEUE, 4);
  cpu.setU32(QUEUE + 0x84, 1);
  frame(DOWN);
  assert.equal(cpu.u32(OBJECT + 0x40), 1);
  assert.equal(frame(), 0, "waits for the queue");
  assert.equal(cpu.u32(QUEUE + 0x84), 1);
  cpu.setU32(QUEUE, 0);
  assert.equal(frame(), 1);
});
