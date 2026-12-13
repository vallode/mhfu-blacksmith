import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { HOOK } from "../src/patches/game-hooks.js";
import { LABEL_SIGNATURE, prepareQuestTime, questTimeObjects } from "../src/patches/quest-time.js";
import { memorySource } from "./fixtures.js";
import { HUD, VADDR, bootBlob } from "./game.js";
import { realDisc } from "./real-discs.js";

const PAD_READ = 0x0890e120;
const PRINTER = 0x09a20000;
const QUEST = 0x09a05dc0;
const CLOCK = QUEST + 0x10;
/** EU's addresses. */
const EXTERNS = {
  rf_quest_time_printer: 0x08a631a8,
  rf_quest_time_label: 0x088915b0,
  rf_quest_time_format: 0x0893b650,
  rf_quest_time_quest: 0x08a62c7c,
  rf_quest_time_get: 0x0886a35c,
  rf_quest_time_draw: 0x0881a8f8,
};
const CALL = 0x08849e74;
const OTHER = 0x08812340;
/** endless.c's rf_endless_on, standing in. */
const ENDLESS_ON = 0x08a00000;
const COLOUR = 0x12e;
const YELLOW = 5;
const GREY = 10;

interface Page {
  limit?: number;
  left?: number;
  printer?: number;
  quest?: number;
  endless?: boolean;
}

/** Quest Info's time call through hook 8, with a quest of `limit` ticks and `left` of them left. */
function page({
  limit = 90000,
  left = 89742,
  printer = PRINTER,
  quest = QUEST,
  endless = false,
}: Page = {}) {
  const g = bootBlob({
    objects: questTimeObjects(),
    externs: endless ? { ...EXTERNS, rf_endless_on: ENDLESS_ON } : EXTERNS,
    hooks: {
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
      calls: [
        { call: CALL, target: EXTERNS.rf_quest_time_draw },
        { call: 0x0884a000, target: OTHER },
      ],
    },
    ...(endless ? { stubs: new Map([[ENDLESS_ON, 1]]) } : {}),
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  const text = (at: number) => {
    let s = "";
    for (let c; (c = cpu.u8(at + s.length));) s += String.fromCharCode(c);
    return s;
  };
  /** Each call of `time`: its arguments, the quest's clock and the printer's colour then. */
  const draws: number[][] = [];
  cpu.native.set(EXTERNS.rf_quest_time_draw, () => {
    draws.push([reg(4), reg(5), reg(6), reg(7), cpu.u32(CLOCK) | 0, cpu.u8(PRINTER + COLOUR)]);
    cpu.setU8(PRINTER + COLOUR, 1); // the game's print leaves it as it likes
    return 0x77;
  });
  cpu.native.set(EXTERNS.rf_quest_time_get, () => {
    assert.equal(reg(4), quest);
    return reg(5) === 1 ? limit : Math.max(cpu.u32(CLOCK) | 0, 0);
  });
  cpu.native.set(OTHER, () => 0x55);
  const labels: { x: number; y: number; colour: number; text: string }[] = [];
  cpu.native.set(EXTERNS.rf_quest_time_label, () => {
    assert.equal(reg(4), PRINTER);
    assert.equal(reg(8), EXTERNS.rf_quest_time_format);
    labels.push({ x: reg(5), y: reg(6), colour: reg(7), text: text(reg(9)) });
    cpu.setU8(PRINTER + COLOUR, reg(7));
    return 0;
  });
  cpu.setU32(EXTERNS.rf_quest_time_printer, printer);
  cpu.setU32(EXTERNS.rf_quest_time_quest, quest);
  cpu.setU32(CLOCK, left);
  cpu.setU8(PRINTER + COLOUR, GREY);
  g.init();
  const draw = (k = 0, which = 0) => {
    cpu.setU8(PRINTER + COLOUR, GREY);
    return cpu.call(hooks.calls[k]!, [HUD, 0x142, 0xe0, which]) >>> 0;
  };
  return { cpu, draw, draws, labels };
}

test("the time spent is drawn under the time left, by the screen's own calls", () => {
  const p = page();
  assert.equal(p.draw(), 0x77, "the call's result");
  assert.deepEqual(p.labels, [{ x: 0xfc, y: 0xf0, colour: YELLOW, text: "TimeSpent:" }]);
  assert.deepEqual(p.draws, [
    [HUD, 0x142, 0xe0, 0, 89742, GREY],
    [HUD, 0x142, 0xf0, 0, 90000 - 89742, GREY],
  ]);
  assert.equal(p.cpu.u32(CLOCK), 89742, "the quest's clock is put back");
  assert.equal(
    p.cpu.u8(PRINTER + COLOUR),
    1,
    "and the printer's colour left as the game's call leaves it",
  );
});

test("it's the limit less the time left, never less than none", () => {
  const spent = (limit: number, left: number) => {
    const p = page({ limit, left });
    p.draw();
    assert.equal(p.cpu.u32(CLOCK) | 0, left);
    return p.draws[1]![4];
  };
  assert.equal(spent(90000, 90000), 0);
  assert.equal(spent(90000, 76020), 13980);
  assert.equal(spent(90000, 0), 90000);
  assert.equal(spent(90000, -30), 90000, "the game counts what's left from 0");
  assert.equal(spent(90000, 91000), 0);
});

test("the quest card's call, other calls, and no quest, printer or limit get no line", () => {
  const card = page();
  assert.equal(card.draw(0, 1), 0x77);
  assert.deepEqual(card.draws, [[HUD, 0x142, 0xe0, 1, 89742, GREY]]);
  assert.deepEqual(card.labels, []);
  const other = page();
  assert.equal(other.draw(1), 0x55);
  assert.deepEqual(other.draws, []);
  for (const p of [page({ printer: 0 }), page({ quest: 0 }), page({ limit: 0 })]) {
    assert.equal(p.draw(), 0x77);
    assert.equal(p.draws.length, 1);
    assert.deepEqual(p.labels, []);
  }
});

test("an endless hunt, whose clock is each monster's, gets no line", () => {
  const p = page({ endless: true });
  assert.equal(p.draw(), 0x77);
  assert.equal(p.draws.length, 1);
  assert.deepEqual(p.labels, []);
});

const LABEL_AT = 0x100;
const CALL_AT = LABEL_AT + 0x58;
const TIME_AT = 0x400;
const GET_AT = TIME_AT + 0x58;
const jal = (target: number) => (0x0c000000 | ((target >>> 2) & 0x3ffffff)) >>> 0;

/** An ELF of one code segment with the screen's label, its call and `time`, each word as `edit` leaves it. */
function eboot(edit: (words: Map<number, number>) => void = () => {}): Buffer {
  const time = VADDR + TIME_AT;
  const words = new Map<number, number>();
  [
    0x3c0208a6,
    0x8c4431a8,
    0x3c080894,
    0x240500fc,
    0x240600e0,
    0x24070005,
    jal(EXTERNS.rf_quest_time_label),
    0x2508b650,
  ].forEach((w, k) => words.set(LABEL_AT + k * 4, w));
  words.set(LABEL_AT + 0x28, jal(VADDR + 0x700)); // another call, $a1 0
  words.set(LABEL_AT + 0x2c, 0x00002821);
  words.set(CALL_AT, jal(time));
  words.set(CALL_AT + 4, 0x00003821);
  [0x3c0208a6, 0x8c442c7c, jal(EXTERNS.rf_quest_time_get), 0x30e500ff].forEach((w, k) =>
    words.set(GET_AT + k * 4, w),
  );
  edit(words);
  const code = 0x800;
  const elf = Buffer.alloc(0x60 + code);
  elf.write("\x7fELF", 0, "latin1");
  elf.writeUInt32LE(0x34, 0x1c); // program headers
  elf.writeUInt16LE(0x20, 0x2a);
  elf.writeUInt16LE(1, 0x2c);
  [1, 0x60, VADDR, VADDR, code, code, 5, 0x10].forEach((v, k) =>
    elf.writeUInt32LE(v, 0x34 + k * 4),
  );
  for (const [at, w] of words) elf.writeUInt32LE(w >>> 0, 0x60 + at);
  return elf;
}

test("the addresses come from Quest Info's label, its time call and the time it calls", () => {
  const time = VADDR + TIME_AT;
  assert.deepEqual(prepareQuestTime(eboot()), {
    externs: { ...EXTERNS, rf_quest_time_draw: time },
    calls: [{ call: VADDR + CALL_AT, target: time }],
  });
});

test("an EBOOT whose screen or time is another is left alone", () => {
  const why = "this EBOOT's Quest Info time doesn't match";
  const edits: [string, (w: Map<number, number>) => void][] = [
    ["no label", (w) => w.set(LABEL_AT, 0)],
    ["two labels", (w) => LABEL_SIGNATURE.forEach((v, k) => w.set(0x600 + k * 4, v))],
    ["its x", (w) => w.set(LABEL_AT + 0x0c, 0x240500fd)],
    ["its y", (w) => w.set(LABEL_AT + 0x10, 0x240600d0)],
    ["its colour", (w) => w.set(LABEL_AT + 0x14, 0x24070004)],
    ["no time call", (w) => w.set(CALL_AT + 4, 0x24070001)],
    [
      "the call too far",
      (w) => {
        w.delete(CALL_AT);
        w.delete(CALL_AT + 4);
        w.set(LABEL_AT + 0x84, jal(VADDR + TIME_AT));
        w.set(LABEL_AT + 0x88, 0x00003821);
      },
    ],
    ["time out of the code", (w) => w.set(CALL_AT, jal(VADDR + 0x7f0))],
    ["time before the code", (w) => w.set(CALL_AT, jal(VADDR - 0x100))],
    ["no quest_time call", (w) => w.set(GET_AT + 0xc, 0x30e5000f)],
    [
      "quest_time too far",
      (w) => {
        for (let k = 0; k < 4; k++) w.delete(GET_AT + k * 4);
        [0x3c0208a6, 0x8c442c7c, jal(EXTERNS.rf_quest_time_get), 0x30e500ff].forEach((v, k) =>
          w.set(TIME_AT + 0x84 + k * 4, v),
        );
      },
    ],
  ];
  for (const [name, edit] of edits) assert.equal(prepareQuestTime(eboot(edit)), why, name);
  assert.equal(prepareQuestTime(Buffer.alloc(64)), "the EBOOT isn't an ELF");
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: Quest Info's time is found`, { skip: disc.skip }, async () => {
    const source = new OverlaySource(memorySource(readFileSync(disc.path)));
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = prepareQuestTime(game.eboot!);
    assert.notEqual(typeof found, "string", String(found));
    if (region === "EU") {
      assert.deepEqual(found, {
        externs: EXTERNS,
        calls: [{ call: CALL, target: EXTERNS.rf_quest_time_draw }],
      });
    }
  });
}
