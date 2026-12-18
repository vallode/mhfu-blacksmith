import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SCREEN_CODE,
  SKILLS_CODE,
  TREE_NAME_CODE,
  decorationNamesObjects,
  findDecorationDraws,
  findDecorationNames,
} from "../src/patches/decoration-names.js";
import { jTo, jalTo } from "../src/patches/mips.js";
import { bootBlob, elfWith, overlayWith } from "./game.js";
import { saved } from "./save-data.js";

/* --- The finders, on a stand-in EBOOT and lobby_task (EU addresses). --- */

const SKILLS = 0x0885e834;
const LINE = 0x08823050;
const TEXT = 0x088514ac;
const GROUP_0 = 0x0885151c;
const ITEMS = 0x08851528;
/** A text group's stub; group 0's clears `$a1` with a `move`. */
const stub = (group: number) => [0x00a03021, jTo(TEXT), group ? 0x24050000 | group : 0x00002821];

function eboot(
  o: {
    skills?: boolean;
    line?: boolean;
    lines?: number;
    group0?: number[];
    lineCalls?: number;
  } = {},
) {
  const parts: [number, number[]][] = [
    [GROUP_0, o.group0 ?? stub(0)],
    [ITEMS, stub(1)],
  ];
  if (o.skills !== false) parts.push([SKILLS, SKILLS_CODE]);
  if (o.line !== false) {
    const line = [...TREE_NAME_CODE];
    line[10] = jalTo(o.lineCalls ?? GROUP_0);
    for (let k = 0; k < (o.lines ?? 1); k++) parts.push([LINE + k * 0x100, line]);
  }
  return elfWith(parts, { vaddr: 0x08804000, size: 0x60000 });
}

test("decoration names: the finder reads the skills records, the tree names and group 0's text", () => {
  assert.deepEqual(findDecorationNames(eboot(), ITEMS), {
    rf_deco_skill: SKILLS,
    rf_deco_records: 0x089779d4,
    rf_deco_tree_names: 0x089acc70,
    rf_deco_text: GROUP_0,
  });
});

test("decoration names: the finder refuses a game that doesn't match", () => {
  assert.equal(findDecorationNames(Buffer.alloc(16), ITEMS), "the EBOOT isn't an ELF");
  assert.match(findDecorationNames(eboot({ skills: false }), ITEMS) as string, /decoration skills/);
  assert.match(findDecorationNames(eboot({ line: false }), ITEMS) as string, /skill names/);
  assert.match(findDecorationNames(eboot({ lines: 2 }), ITEMS) as string, /skill names/);
  assert.match(findDecorationNames(eboot({ lineCalls: ITEMS }), ITEMS) as string, /skill names/);
  // Group 0's stub: its first word, its jump, its group.
  assert.match(
    findDecorationNames(eboot({ group0: [0, jTo(TEXT), 0x00002821] }), ITEMS) as string,
    /skill names/,
  );
  assert.match(
    findDecorationNames(
      eboot({ group0: [0x00a03021, jTo(TEXT + 8), 0x00002821] }),
      ITEMS,
    ) as string,
    /skill names/,
  );
  assert.match(
    findDecorationNames(eboot({ group0: [0x00a03021, jTo(TEXT), 0x24050002] }), ITEMS) as string,
    /skill names/,
  );
});

const LOBBY = 0x09a5f200;
const DRAW = 0x09a80560;
const DRAW_OVER = 0x09a80968;
const SCREEN = 0x09aa1b84;
const UPDATE = 0x09aa6b40;
const PAIR = 0x09aa71c8;
const pairWords = (draw = DRAW) => [
  0x02002021,
  jalTo(draw),
  0x24050001,
  0x02002021,
  jalTo(DRAW_OVER),
  0x24050002,
];

function lobby(o: { screens?: number; pairs?: number; draw?: number } = {}) {
  const parts: [number, number[]][] = [];
  const screen = [...SCREEN_CODE.slice(0, 2), 0x14620005, SCREEN_CODE[3]!, jalTo(UPDATE)];
  for (let k = 0; k < (o.screens ?? 1); k++) parts.push([SCREEN + k * 0x40, screen]);
  for (let k = 0; k < (o.pairs ?? 1); k++) parts.push([PAIR + k * 0x40, pairWords(o.draw)]);
  return overlayWith(LOBBY, parts, { size: 0x60000 });
}

test("decoration names: the Decorations screen's own two draws are hooked", () => {
  const overlay = lobby();
  assert.deepEqual(findDecorationDraws(overlay, DRAW, DRAW_OVER), [
    { call: PAIR + 4, target: DRAW, overlay },
    { call: PAIR + 16, target: DRAW_OVER, overlay },
  ]);
});

test("decoration names: the draws' finder refuses a game that doesn't match", () => {
  assert.match(
    findDecorationDraws(lobby({ screens: 0 }), DRAW, DRAW_OVER) as string,
    /screen doesn't match/,
  );
  assert.match(
    findDecorationDraws(lobby({ screens: 2 }), DRAW, DRAW_OVER) as string,
    /screen doesn't match/,
  );
  assert.match(
    findDecorationDraws(lobby({ pairs: 0 }), DRAW, DRAW_OVER) as string,
    /draw as expected/,
  );
  assert.match(
    findDecorationDraws(lobby({ pairs: 2 }), DRAW, DRAW_OVER) as string,
    /draw as expected/,
  );
  assert.match(
    findDecorationDraws(lobby({ draw: DRAW + 8 }), DRAW, DRAW_OVER) as string,
    /draw as expected/,
  );
});

/* --- The blob, on its calls of hook 8. --- */

const OBJECT = 0x09b10000;
const LIST = OBJECT + 0x6c;
const ARG = 0x08b00000;
const PRINTER = 0x08b10000;
const PAD = 0x08b30000;
const RECORDS = 0x08c00000;
const TREES = 0x08c10000;
const TREE_TEXT = 0x08c20000;
const ITEM_TEXT = 0x08c40000;
const SELECT = 0x0001;
const EXTERNS = {
  rf_tree_smithy: 0x09aa1a18,
  rf_tree_draw: DRAW,
  rf_tree_draw_over: DRAW_OVER,
  rf_tree_trigger: 0x0884fb6c,
  rf_tree_pad: 0x089cc400,
  rf_tree_sfx: 0x09a7ba50,
  rf_tree_item_name: ITEMS,
  rf_deco_skill: SKILLS,
  rf_deco_records: RECORDS,
  rf_deco_tree_names: TREES,
  rf_deco_text: GROUP_0,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
};
const DECO_SKILLS = saved("deco_skills");

/** Decorations by item: its record's index, tree and points. */
const DECOS = new Map([
  [1000, { record: 2, tree: 1, points: 1 }],
  [1001, { record: 3, tree: 2, points: -3 }],
  [1002, { record: 4, tree: 3, points: 12 }],
  // Past the blob's room for names: left as the game's.
  [1003, { record: 300, tree: 1, points: 1 }],
]);

function smithy() {
  const g = bootBlob({ objects: decorationNamesObjects(), externs: EXTERNS });
  const { cpu } = g;
  let buttons = 0;
  const sounds: number[] = [];
  const prints: string[] = [];
  cpu.setU32(EXTERNS.rf_tree_pad, PAD);
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  for (let t = 0; t < 4; t++) {
    cpu.setU16(TREES + t * 2, 800 + t);
    cpu.write(TREE_TEXT + t * 32, Buffer.from(`Tree${t}\0`));
  }
  for (const d of DECOS.values()) {
    cpu.setU8(RECORDS + d.record * 16 + 8, d.tree);
    cpu.setU8(RECORDS + d.record * 16 + 9, d.points & 0xff);
  }
  cpu.native.set(EXTERNS.rf_tree_trigger, () => buttons);
  cpu.native.set(EXTERNS.rf_tree_sfx, () => (sounds.push(g.arg(1)), 0));
  cpu.native.set(EXTERNS.rf_print, () => (prints.push(cpu.string(cpu.reg[8]! >>> 0)), 0));
  cpu.native.set(ITEMS, () => {
    const item = g.arg(1);
    cpu.write(ITEM_TEXT + item * 32, Buffer.from(`Item${item}\0`));
    return ITEM_TEXT + item * 32;
  });
  cpu.native.set(SKILLS, () => {
    const d = DECOS.get(g.arg(1));
    return d ? RECORDS + d.record * 16 : 0;
  });
  cpu.native.set(GROUP_0, () => TREE_TEXT + (g.arg(1) - 800) * 32);
  g.init();

  // The Create Decoration list, slid in.
  cpu.setU8(OBJECT + 0x20, 2);
  cpu.setU8(OBJECT + 0x21, 6);
  cpu.setU8(OBJECT + 0x23, 3);
  cpu.setU8(OBJECT + 0x29, 3);
  cpu.setU32(OBJECT + 0x18, 6);
  const items = [1000, 1001, 5, 1002, 1003];
  const list = (rows = items) => {
    cpu.setU32(OBJECT + 0x10, LIST);
    cpu.setU32(OBJECT + 0x48, rows.length);
    rows.forEach((item, k) => {
      cpu.setU16(LIST + k * 16 + 0xc, item);
      cpu.setU32(LIST + k * 16 + 4, ITEM_TEXT + item * 32);
      cpu.write(ITEM_TEXT + item * 32, Buffer.from(`Item${item}\0`));
    });
  };
  list();
  const call = (game: number, handled = 0) => {
    for (let k = 0; k < 64; k += 4) cpu.setU32(ARG + k, 0);
    cpu.setU32(ARG, OBJECT);
    cpu.setU32(ARG + 28, game);
    cpu.setU32(ARG + 32, handled);
    g.hook(8, ARG);
    assert.equal(cpu.u32(ARG + 32), handled, "the blob never takes a call");
  };
  /** One frame of the smithy: its task, with `pressed`, then its two draws. */
  const frame = (pressed = 0) => {
    buttons = pressed;
    prints.length = 0;
    call(EXTERNS.rf_tree_smithy);
    call(EXTERNS.rf_tree_draw);
    call(EXTERNS.rf_tree_draw_over);
    return { prints: [...prints] };
  };
  const names = () =>
    Array.from({ length: cpu.u32(OBJECT + 0x48) }, (_, k) =>
      cpu.string(cpu.u32(LIST + k * 16 + 4)),
    );
  return { cpu, frame, names, list, call, sounds, items };
}

const GAME = ["Item1000", "Item1001", "Item5", "Item1002", "Item1003"];
const SKILL_NAMES = ["Tree1 +1", "Tree2 -3", "Item5", "Tree3 +12", "Item1003"];

test("decoration names: SELECT shows the decorations by their skills, and again by their names", () => {
  const s = smithy();
  let f = s.frame();
  assert.deepEqual(s.names(), GAME);
  assert.deepEqual(f.prints, ["~B07", "Skills"]);
  assert.equal(s.cpu.u8(DECO_SKILLS), 0);

  f = s.frame(SELECT);
  assert.equal(s.cpu.u8(DECO_SKILLS), 1, "kept in the save");
  assert.deepEqual(s.sounds, [1]);
  assert.deepEqual(s.names(), SKILL_NAMES);
  assert.deepEqual(f.prints, ["~B07", "Names"]);

  // A list made again by the game shows skills too.
  s.list();
  s.frame();
  assert.deepEqual(s.names(), SKILL_NAMES);

  s.frame(SELECT);
  assert.equal(s.cpu.u8(DECO_SKILLS), 0);
  assert.deepEqual(s.names(), GAME);
});

test("decoration names: with names shown, rows the blob didn't name are left as they are", () => {
  const s = smithy();
  const other = 0x08c50000;
  s.cpu.write(other, Buffer.from("Elsewhere\0"));
  s.cpu.setU32(LIST + 4, other);
  s.frame();
  assert.equal(s.names()[0], "Elsewhere");
});

test("decoration names: SELECT and the hint only in a decoration list", () => {
  const cases: [string, number, number][] = [
    ["the smithy not running", 0x20, 1],
    ["another screen", 0x23, 2],
    ["the equipment box, not a list", 0x29, 4],
  ];
  for (const [what, at, value] of cases) {
    const s = smithy();
    s.cpu.setU8(OBJECT + at, value);
    const f = s.frame(SELECT);
    assert.equal(s.cpu.u8(DECO_SKILLS), 0, what);
    assert.deepEqual(f.prints, [], what);
    assert.deepEqual(s.sounds, [], what);
  }
  // Sliding in: SELECT works, the hint waits.
  const s = smithy();
  s.cpu.setU32(OBJECT + 0x18, 3);
  const f = s.frame(SELECT);
  assert.equal(s.cpu.u8(DECO_SKILLS), 1);
  assert.deepEqual(f.prints, []);
});

test("decoration names: a list out of bounds, a call taken already or no printer is left alone", () => {
  const empty = smithy();
  empty.frame(SELECT);
  empty.cpu.setU32(OBJECT + 0x48, 0);
  empty.frame();
  const huge = smithy();
  huge.frame(SELECT);
  huge.list();
  huge.cpu.setU32(OBJECT + 0x48, 0x4ee);
  huge.frame();
  huge.cpu.setU32(OBJECT + 0x48, 5);
  assert.deepEqual(huge.names(), GAME);
  const nowhere = smithy();
  nowhere.frame(SELECT);
  nowhere.list();
  nowhere.cpu.setU32(OBJECT + 0x10, 0);
  nowhere.frame();
  nowhere.cpu.setU32(OBJECT + 0x10, LIST);
  assert.deepEqual(nowhere.names(), GAME);

  const taken = smithy();
  taken.frame(SELECT);
  taken.list();
  taken.call(EXTERNS.rf_tree_draw, 1);
  assert.deepEqual(taken.names(), GAME);

  const s = smithy();
  s.cpu.setU32(EXTERNS.rf_printer, 0);
  assert.deepEqual(s.frame().prints, []);
});
