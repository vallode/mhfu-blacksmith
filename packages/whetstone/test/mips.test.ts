import assert from "node:assert/strict";
import test from "node:test";
import {
  branchTarget,
  functionStart,
  imm,
  jalsTo,
  jalTo,
  jTo,
  jumpTarget,
  masked,
  op,
  rs,
  rt,
  word,
} from "../src/patches/mips.js";

const BASE = 0x08804000;
const NOP = 0;

/** A file of `words`, whose code starts `offset` bytes in and is loaded at `BASE`. */
function code(words: readonly number[], offset = 0) {
  const buf = Buffer.alloc(offset + words.length * 4);
  words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, offset + k * 4));
  return { buf, segment: { offset, vaddr: BASE, size: words.length * 4 } };
}

test("an instruction's fields are unsigned", () => {
  const lw = 0x8fbffffc; // lw $ra, -4($sp)
  assert.deepEqual([op(lw), rs(lw), rt(lw), imm(lw)], [0x23, 29, 31, 0xfffc]);
  assert.equal(word(code([NOP, lw]).buf, 4), lw);
});

test("masked drops immediates and call targets, and keeps R-type words", () => {
  assert.deepEqual(
    masked([0x27bdfff0, 0x0e235a87, 0x00808021]),
    [0x27bd0000, 0x0c000000, 0x00808021],
  );
});

test("jTo and jalTo make what jumpTarget reads", () => {
  assert.equal(jTo(0x08850000), 0x0a214000);
  assert.equal(jalTo(0x08850000), 0x0e214000);
  assert.equal(jumpTarget(jTo(0x08850000), BASE), 0x08850000);
});

test("branchTarget goes forward and back from the delay slot", () => {
  assert.equal(branchTarget(0x10000003, BASE), BASE + 16);
  assert.equal(branchTarget(0x1440fffe, BASE + 16), BASE + 12);
});

test("jalsTo gives the calls' addresses, in the segment only", () => {
  const target = BASE + 0x100;
  const jal = jalTo(target);
  const words = [jal, NOP, jTo(target), jalTo(target + 4), target, jal];
  const calls = [BASE, BASE + 20];
  for (const offset of [0, 0x80]) {
    const { buf, segment } = code(words, offset);
    assert.deepEqual(jalsTo(buf, segment, target), calls);
    // A call that starts or ends outside the segment isn't in it.
    assert.deepEqual(jalsTo(buf, { ...segment, size: segment.size - 1 }, target), [BASE]);
  }
  // A jal reaches only its own 256 MB.
  const { buf, segment } = code(words);
  assert.deepEqual(jalsTo(buf, segment, target + 0x10000000), []);
});

test("functionStart is the nearest stack frame at or before an address", () => {
  const { buf, segment } = code(
    [0x27bdffe0, NOP, 0x27bdfff0, NOP, 0x27bd0010, NOP, NOP], // the fifth gives the frame back
    0x80,
  );
  assert.equal(functionStart(buf, segment, BASE + 24), BASE + 8);
  assert.equal(functionStart(buf, segment, BASE + 8), BASE + 8);
  assert.equal(functionStart(buf, segment, BASE + 4), BASE);
  // As far back as the limit, and no further than the segment.
  assert.equal(functionStart(buf, segment, BASE + 24, 16), BASE + 8);
  assert.equal(functionStart(buf, segment, BASE + 24, 12), null);
  assert.equal(functionStart(buf, { ...segment, offset: 0x84, vaddr: BASE + 4 }, BASE + 4), null);
});
