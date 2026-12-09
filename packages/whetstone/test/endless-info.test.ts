import assert from "node:assert/strict";
import { test } from "node:test";
import { findQuestInfo } from "../src/patches/endless-info.js";
import { VADDR as BASE } from "./game.js";

/** EU's goal line (0x0884A1B8), its calls' targets as on the disc. */
const GOAL = [
  0x3c0208a6, 0x8c442c7c, 0x0e21cb71, 0x02402821, 0x3055ffff, 0x3c0209a4, 0x8c444c5c, 0x3c02089b,
  0x0e698c66, 0x94455592, 0x32a3ffff, 0x0040a821, 0x3c02089b, 0x00031840, 0x2442c710, 0x00431021,
  0x94450000, 0x3c02089d, 0x0e214547, 0x8c44c438, 0x00404021, 0x3c0208a6, 0x8c4431a8, 0x02a03821,
  0x240500fc, 0x0e22451d, 0x02603021, 0x3c0208a6, 0x8c4431a8, 0x24050188, 0x0e22437f, 0x02603021,
  0x320500ff, 0x322600ff, 0x0e21299b, 0x02802021,
];
const NOP = 0;
const jal = (target: number) => (0x0c000000 | ((target >>> 2) & 0x3ffffff)) >>> 0;
const NUMBER = 0x0881a8e0;

/** A segment with the goal line at 0x100, then the money lines and the function's end. */
function eboot(money: number[] = moneyLines(), end = [0x03e00008, NOP]) {
  const words = [...Array(0x40).fill(NOP), ...GOAL, NOP, ...money, ...end, ...Array(8).fill(NOP)];
  const buf = Buffer.alloc(words.length * 4);
  words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, k * 4));
  return { buf, segment: { offset: 0, vaddr: BASE, size: buf.length } };
}
function moneyLines(total = NUMBER, left = NUMBER) {
  return [0x8c470008, NOP, NOP, jal(total), NOP, 0x8c470014, jal(left), NOP];
}
const goalAt = BASE + 0x40 * 4;
const moneyAt = goalAt + (GOAL.length + 1) * 4;

test("the quest info screen's four calls: the goal's name and count, then both money lines", () => {
  const { buf, segment } = eboot();
  const found = findQuestInfo(buf, segment);
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(
    found.map(({ call, site }) => [site, call]),
    [
      ["rf_endless_info_name_site", goalAt + 18 * 4],
      ["rf_endless_info_count_site", goalAt + 34 * 4],
      ["rf_endless_info_total_site", moneyAt + 3 * 4],
      ["rf_endless_info_left_site", moneyAt + 6 * 4],
    ],
  );
  assert.deepEqual(
    found.map(({ target }) => target),
    [0x0885151c, 0x0884a66c, NUMBER, NUMBER],
  );
});

test("without the goal line, or with two, the screen is left alone", () => {
  const { buf, segment } = eboot();
  buf.writeUInt32LE(0x00000021, 0x40 * 4 + 4 * 4); // its `andi` another instruction
  assert.equal(findQuestInfo(buf, segment), "this EBOOT's quest info goal line doesn't match");
  const twice = Buffer.concat([eboot().buf, eboot().buf]);
  assert.equal(
    findQuestInfo(twice, { offset: 0, vaddr: BASE, size: twice.length }),
    "this EBOOT's quest info goal line doesn't match",
  );
});

test("without the function's end, the screen is left alone", () => {
  const { buf, segment } = eboot(moneyLines(), [NOP, NOP]);
  assert.equal(
    findQuestInfo(buf, segment),
    "this EBOOT's quest info screen doesn't end where Whetstone expects",
  );
});

test("money lines missing, out of order or to different calls leave the screen alone", () => {
  const problem = "this EBOOT's quest info money lines don't match";
  const lines = moneyLines();
  const cases: number[][] = [
    lines.map((w) => (w === 0x8c470008 ? NOP : w)), // no total
    lines.map((w) => (w === 0x8c470014 ? NOP : w)), // no left
    [0x8c470014, jal(NUMBER), NOP, 0x8c470008, jal(NUMBER), NOP], // left before total
    moneyLines(NUMBER, NUMBER + 0x40), // different calls
    [0x8c470008, NOP, NOP, NOP, NOP, NOP, jal(NUMBER), 0x8c470014, jal(NUMBER)], // total's call too far
  ];
  for (const money of cases) {
    const { buf, segment } = eboot(money);
    assert.equal(findQuestInfo(buf, segment), problem, money.map((w) => w.toString(16)).join(" "));
  }
});
