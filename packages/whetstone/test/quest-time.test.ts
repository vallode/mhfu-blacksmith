import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { HOOK } from "../src/patches/game-hooks.js";
import { GOAL_SIGNATURE } from "../src/patches/endless-info.js";
import {
  findQuestGoals,
  HEADING_SIGNATURE,
  LABEL_SIGNATURE,
  prepareQuestTime,
  questTimeObjects,
} from "../src/patches/quest-time.js";
import { HUD, VADDR, bootBlob } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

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
/** EU's addresses for the goals the screen leaves out. */
const GOAL_EXTERNS = {
  rf_quest_goal_texts: 0x09a44c5c,
  rf_quest_goal_text: 0x09a63198,
  rf_quest_goal_labels: 0x089b5578,
  rf_quest_goal_format: 0x089b5592,
  rf_quest_goal_names: 0x089ac710,
  rf_quest_goal_name_texts: 0x089cc438,
  rf_quest_goal_name: 0x0885151c,
  rf_quest_goal_print: 0x08891474,
  rf_quest_goal_at: 0x08890dfc,
  rf_quest_goal_count: 0x0884a66c,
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
  goalExterns?: boolean;
}

/** Quest Info's time call through hook 8, with a quest of `limit` ticks and `left` of them left. */
function page({
  limit = 90000,
  left = 89742,
  printer = PRINTER,
  quest = QUEST,
  endless = false,
  goalExterns = false,
}: Page = {}) {
  const externs = { ...EXTERNS, ...(goalExterns ? GOAL_EXTERNS : {}) };
  const g = bootBlob({
    objects: questTimeObjects(),
    externs: endless ? { ...externs, rf_endless_on: ENDLESS_ON } : externs,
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

const BULLDROME = 68;
const HUNT = 0x11;
const DELIVERY = 0x12;
const DRAGON = 0x18014;
/** A Yian Kut-Ku. */
const KUT_KU = 6;

interface Goals {
  /** The two goals as set: flags, ID, count, and how many are left. */
  goals?: [flags: number, id: number, count: number, left: number][];
  needed?: number;
  layout?: number;
  flags?: number;
  /** Track 0's monsters, a Kut-Ku and then others: how many of each. */
  each?: number[];
  endless?: boolean;
  found?: boolean;
}

/** What the blob draws of the quest's goals: "y text" for the heading, "y name done/total" for each. */
function goalLines({
  goals = [
    [DELIVERY, 700, 3, 0],
    [HUNT, BULLDROME, 1, 1],
  ],
  needed = 2,
  layout = 2,
  flags = 0,
  each = [],
  endless = false,
  found = true,
}: Goals = {}): string[] {
  const p = page({ endless, goalExterns: found });
  const { cpu } = p;
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  const G = GOAL_EXTERNS;
  const lines: string[] = [];
  let count = "";
  cpu.setU32(G.rf_quest_goal_texts, 0x111);
  cpu.setU32(G.rf_quest_goal_name_texts, 0x222);
  cpu.setU16(G.rf_quest_goal_labels, 174);
  cpu.setU16(G.rf_quest_goal_format, 185);
  for (const [, em] of goals) cpu.setU16(G.rf_quest_goal_names + em * 2, 1000 + em);
  cpu.native.set(G.rf_quest_goal_text, () => {
    assert.equal(reg(4), 0x111);
    return reg(5);
  });
  cpu.native.set(G.rf_quest_goal_name, () => {
    assert.equal(reg(4), 0x222);
    return reg(5);
  });
  cpu.native.set(G.rf_quest_goal_print, () => {
    assert.deepEqual([reg(4), reg(5), reg(7)], [PRINTER, 0xfc, 185]);
    assert.equal(cpu.u8(PRINTER + COLOUR), 0, "in white");
    lines.push(`${reg(6).toString(16)} em${reg(8) - 1000}`);
    return 0;
  });
  cpu.native.set(G.rf_quest_goal_at, () => {
    assert.deepEqual([reg(4), reg(5)], [PRINTER, 0x188]);
    count = reg(6).toString(16);
    return 0;
  });
  cpu.native.set(G.rf_quest_goal_count, () => {
    assert.equal(reg(4), HUD);
    assert.ok(lines.at(-1)!.startsWith(count), "the count on its goal's row");
    lines[lines.length - 1] += ` ${reg(5)}/${reg(6)}`;
    return 0;
  });
  cpu.native.set(EXTERNS.rf_quest_time_label, () => {
    if (reg(6) === 0xf0) return 0; // the time spent
    assert.deepEqual([reg(4), reg(5), reg(7)], [PRINTER, 0xfc, YELLOW]);
    lines.push(`${reg(6).toString(16)} text${reg(9)}`);
    return 0;
  });
  goals.forEach(([f, id, n, left], k) => {
    for (const [at, c] of [
      [0x728, left],
      [0x738, n],
    ] as const) {
      cpu.setU32(QUEST + at + k * 8, f);
      cpu.setU16(QUEST + at + k * 8 + 4, id);
      cpu.setU16(QUEST + at + k * 8 + 6, c);
    }
  });
  cpu.setU8(QUEST + 0x67c, needed);
  cpu.setU8(QUEST + 0x786, each.length);
  each.forEach((n, k) => {
    cpu.setU8(QUEST + 0x77c + k, KUT_KU + k);
    cpu.setU8(QUEST + 0x781 + k, n);
  });
  cpu.setU8(HUD + 0x584, layout);
  cpu.setU8(HUD + 0x5e6, flags);
  assert.equal(p.draw(), 0x77);
  if (!endless) {
    assert.deepEqual(p.draws[1]!.slice(0, 4), [HUD, 0x142, 0xf0, 0], "and the time spent after");
    assert.equal(p.draws[1]![5], GREY, "in the time's colour");
  }
  return lines;
}

test("a delivery with a hunt besides shows the monster to hunt, and once it's hunted", () => {
  assert.deepEqual(goalLines(), ["80 text174", "90 em68 0/1"]);
  const hunted: Goals["goals"] = [
    [DELIVERY, 700, 3, 3],
    [HUNT, BULLDROME, 1, 0],
  ];
  assert.deepEqual(goalLines({ goals: hunted }), ["80 text174", "90 em68 1/1"]);
});

test("so does an elder dragon's quest, and one that lists its own monsters one by one", () => {
  const dragon: Goals["goals"] = [
    [DRAGON, 60, 1, 1],
    [HUNT, BULLDROME, 1, 1],
  ];
  assert.deepEqual(goalLines({ layout: 1, flags: 2, goals: dragon }), [
    "80 text174",
    "90 em68 0/1",
  ]);
  const own: Goals["goals"] = [
    [HUNT, KUT_KU, 1, 1],
    [HUNT, BULLDROME, 1, 1],
  ];
  const listed = (each: number[]) => goalLines({ layout: 0, flags: 4, goals: own, each });
  // Its heading is of hunts already. Each kind it lists has a row; one with none has not.
  assert.deepEqual(listed([1, 1]), ["90 em68 0/1"]);
  assert.deepEqual(listed([1, 0, 1]), ["90 em68 0/1"]);
  assert.deepEqual(listed([1, 1, 1, 1]), ["b0 em68 0/1"], "the money is a row lower");
  assert.deepEqual(listed([1, 1, 1, 1, 1]), [], "no row left above the money");
});

test("no goal is drawn twice, or where the quest needs none besides", () => {
  assert.deepEqual(goalLines({ layout: 0 }), [], "a hunt lists every hunt");
  assert.deepEqual(goalLines({ layout: 1 }), [], "and so does a slay");
  assert.deepEqual(goalLines({ layout: 0, flags: 1 }), [], "one number, of no goal's");
  for (const layout of [3, 4, 5, 6]) assert.deepEqual(goalLines({ layout }), [], `${layout}`);
  assert.deepEqual(goalLines({ needed: 1 }), []);
  assert.deepEqual(goalLines({ needed: 3 }), [], "either goal clears it (alternative goals)");
  assert.deepEqual(
    goalLines({
      goals: [
        [DELIVERY, 700, 3, 0],
        [DELIVERY, 701, 3, 0],
      ],
    }),
    [],
    "two deliveries",
  );
  const unknown: Goals["goals"] = [
    [DELIVERY, 700, 3, 0],
    [HUNT, 90, 1, 1],
  ];
  assert.deepEqual(goalLines({ goals: unknown }), [], "no species of the game's");
  assert.deepEqual(goalLines({ endless: true }), []);
  assert.deepEqual(goalLines({ found: false }), [], "a disc whose goal line isn't found");
});

test("the goal line's addresses come from its code and the heading's before it", () => {
  // EU's words, 0x08849E7C and 0x0884A1B8.
  const heading = [
    0x92840584, 0x3c03089b, 0x24635578, 0x00042040, 0x00641821, 0x3c0209a4, 0x94650000, 0x0e698c66,
  ];
  const goal = [
    0x3c0208a6, 0x8c442c7c, 0x0e21cb71, 0x02402821, 0x3055ffff, 0x3c0209a4, 0x8c444c5c, 0x3c02089b,
    0x0e698c66, 0x94455592, 0x32a3ffff, 0x0040a821, 0x3c02089b, 0x00031840, 0x2442c710, 0x00431021,
    0x94450000, 0x3c02089d, 0x0e214547, 0x8c44c438, 0x00404021, 0x3c0208a6, 0x8c4431a8, 0x02a03821,
    0x240500fc, 0x0e22451d, 0x02603021, 0x3c0208a6, 0x8c4431a8, 0x24050188, 0x0e22437f, 0x02603021,
    0x320500ff, 0x322600ff, 0x0e21299b, 0x02802021,
  ];
  assert.equal(goal.length, GOAL_SIGNATURE.length);
  assert.equal(heading.length, HEADING_SIGNATURE.length);
  const find = (h: number[], g: number[], gap = 8) => {
    const words = [...h, ...Array<number>(gap).fill(0), ...g];
    const buf = Buffer.alloc(words.length * 4);
    words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, k * 4));
    return findQuestGoals(buf, { offset: 0, vaddr: VADDR, size: buf.length });
  };
  assert.deepEqual(find(heading, goal), GOAL_EXTERNS);
  const edit = (words: number[], k: number, w: number) => words.map((v, i) => (i === k ? w : v));
  assert.equal(
    find(heading, edit(goal, 4, 0)),
    "this EBOOT's quest info goal line doesn't match",
    "no goal line",
  );
  const noHeading = "this EBOOT's quest info heading doesn't match";
  assert.equal(find([], goal), noHeading, "no heading");
  assert.equal(find(edit(heading, 0, 0x92840585), goal), noHeading, "the layout elsewhere");
  assert.equal(find(edit(heading, 6, 0x94650002), goal), noHeading, "another entry of its table");
  assert.equal(find(heading, goal, 0x100), noHeading, "the heading too far before it");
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
    goalsProblem: "this EBOOT's quest info goal line doesn't match", // the time is found without it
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
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = prepareQuestTime(game.eboot!);
    assert.ok(typeof found !== "string", String(found));
    for (const name of Object.keys(GOAL_EXTERNS)) assert.ok(found.externs[name], name);
    if (region === "EU") {
      assert.deepEqual(found, {
        externs: { ...EXTERNS, ...GOAL_EXTERNS },
        calls: [{ call: CALL, target: EXTERNS.rf_quest_time_draw }],
        goalsProblem: null,
      });
    }
  });
}
