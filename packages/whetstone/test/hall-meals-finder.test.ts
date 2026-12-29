import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareHallMeals } from "../src/patches/hall-meals.js";
import { hi16, jalTo } from "../src/patches/mips.js";
import { GAME_TASK, VADDR, elfWith, overlayOf } from "./game.js";

const EBOOT = VADDR;
const LOBBY = GAME_TASK;
const SUB = 0x09c19000;
const KITCHEN = 0x09cfb898;
const SAVE = 0x089cc438;
const HUD = 0x089cbbec;
/** The menu's data in game_sub: the ingredients on offer (1-based), the categories, the rects. */
const COUNTS = SUB + 0x7a1f;
const CATEGORIES = SUB + 0x79d0;
const TASTES = SUB + 0x7418;
const LIST = SUB + 0x8000;
const FIRST = SUB + 0x8028;
const SECOND = SUB + 0x803c;
const BOX = EBOOT + 0x4000;
const WINDOW = EBOOT + 0x5000;
const lo = (address: number) => address & 0xffff;

/** A region of code at `base`: `put` writes a word at an address in it. */
function region(base: number, size: number) {
  const buf = Buffer.alloc(size);
  const put = (at: number, word: number) => buf.writeUInt32LE(word >>> 0, at - base);
  const words = (at: number, list: readonly number[]) => list.forEach((w, k) => put(at + k * 4, w));
  return { buf, put, words };
}

/** The shapes prepareHallMeals reads (EU's, at made-up addresses), and what it should find. */
function fixture() {
  const eboot = region(EBOOT, 0x10000);
  const lobby = region(LOBBY, 0x10000);
  const sub = region(SUB, 0x10000);
  const at = {
    switchCase: LOBBY + 0x1000,
    seated: LOBBY + 0x2000,
    set: LOBBY + 0x3000,
    drink: LOBBY + 0x4000,
    kitchenCalls: LOBBY + 0x5000,
    mealCalls: LOBBY + 0x5100,
    boxWait: LOBBY + 0x6000,
    open: SUB + 0x1000,
    run: SUB + 0x1100,
    chefs: SUB + 0x1200,
    price: SUB + 0x1300,
    server: SUB + 0x1400,
    reset: SUB + 0x1500,
    rolls: SUB + 0x1600,
    mark: SUB + 0x1700,
    meal: SUB + 0x1800,
    finish: SUB + 0x2000,
    effects: SUB + 0x2100,
    skills: SUB + 0x2200,
    skillText: SUB + 0x2300,
    chefsPart: SUB + 0x2400,
    xp: SUB + 0x2500,
    message: SUB + 0x3000,
    eaten: SUB + 0x4000,
    unmark: SUB + 0x5000,
    names: EBOOT + 0x1000,
    nameCalls: EBOOT + 0x2000,
    play: EBOOT + 0x3000,
    check: LOBBY + 0x8000,
    checkCall: LOBBY + 0x7000,
  };
  // rolls(): a chef's row of tastes.
  sub.words(at.rolls + 0x40, [0x3c040000 | hi16(TASTES), 0x24840000 | lo(TASTES), 0x000528c0]);
  // A chef's check and its call, as chef-bubble.test.ts has them.
  lobby.words(at.checkCall, [jalTo(at.check), 0]);
  lobby.words(
    at.check,
    [
      0x27bdffe0, 0xafbf001c, 0xafb30018, 0xafb20014, 0xafb10010, 0xafb0000c, 0x00809821,
      0x10c00029, 0x00a09021, 0x964301e6,
    ],
  );
  lobby.words(at.check + 0x30, [
    0x3c030000 | hi16(SAVE),
    0x8c630000 | lo(SAVE),
    0x3c010006,
    0x342196f4,
    jalTo(LOBBY + 0x9000),
  ]);
  lobby.words(at.check + 0x2e0, [
    0x3c0208a6,
    jalTo(EBOOT + 0x6000),
    0x8c4431a0,
    0x3042ffff,
    0x30430007,
    0x28620005,
  ]);
  // The actions' switch: sitting down, seated, then (two cases on) the drink.
  lobby.words(at.switchCase, [0x02602021, jalTo(at.seated), 0x2405000f]);
  lobby.words(at.switchCase + 0x14, [0x02602021, jalTo(at.seated), 0x24050010]);
  lobby.words(at.switchCase + 0x38, [jalTo(at.drink), 0x02602021]);
  // seated(): its step, the local hunter's test, ○'s drink.
  lobby.put(at.seated + 0x10, 0x908601d5);
  lobby.words(at.seated + 0x40, [0x962501e6, 0x90840028]);
  lobby.words(at.seated + 0x80, [0x02202021, 0x00002821, jalTo(at.set), 0x24060012]);
  lobby.put(at.seated + 0x100, 0x03e00008);
  lobby.words(at.set, [0xa0850298, 0xa0860299]);
  // The drink: its motion, its test of it, and its return to the seat.
  lobby.words(at.drink + 0x10, [0x24050263, 0x24060006, jalTo(at.play), 0x00003821]);
  lobby.words(at.drink + 0x40, [0x960300bc, 0x30630001]);
  lobby.words(at.drink + 0x60, [jalTo(at.set), 0x24060010, 0x03e00008]);
  // The kitchen's calls: `lui $v0; jal f; lw $a0, lo($v0)`.
  const kitchenCall = (jal: number, target: number) =>
    lobby.words(jal - 4, [0x3c020000 | hi16(KITCHEN), jalTo(target), 0x8c440000 | lo(KITCHEN)]);
  kitchenCall(at.kitchenCalls + 4, at.open);
  kitchenCall(at.kitchenCalls + 0x24, at.run);
  // server, reset and rolls one after the other.
  kitchenCall(at.kitchenCalls + 0x44, at.server);
  kitchenCall(at.kitchenCalls + 0x50, at.reset);
  kitchenCall(at.kitchenCalls + 0x5c, at.rolls);
  // mark, the reset, the state's step and meal().
  kitchenCall(at.mealCalls + 4, at.mark);
  kitchenCall(at.mealCalls + 0x14, at.reset);
  lobby.put(at.mealCalls + 0x1c, 0xae00001c);
  kitchenCall(at.mealCalls + 0x24, at.meal);
  kitchenCall(at.mealCalls + 0x44, at.finish);
  kitchenCall(at.mealCalls + 0x64, at.eaten);
  // The kitchen's wait for the box.
  lobby.words(at.boxWait, [0x8c420000 | lo(HUD), 0x804210f8, 0x14400004]);
  // run(): chefs(k), then price(k, chefs).
  sub.words(at.run + 0x10, [jalTo(at.chefs), 0, jalTo(at.price)]);
  // Then the ingredients on offer by the first chef's level.
  sub.words(at.run + 0x28, [
    0x3c030000 | hi16(COUNTS),
    0x24630000 | lo(COUNTS),
    0x3c020007,
    0x00a21021,
    0x804296ff,
    0x00621021,
    0x80510000,
  ]);
  // The list's box, then the picks' windows (and the price's, its rect on the stack).
  sub.words(at.run + 0x50, [
    0x3c050000 | hi16(LIST),
    0x02603821,
    0x24a50000 | lo(LIST),
    0x240800ff,
    jalTo(BOX),
    0x24090001,
  ]);
  const pickWindow = (pc: number, rect: number) =>
    sub.words(pc, [0x3c050000 | hi16(rect), 0x24a50000 | lo(rect), jalTo(WINDOW), 0x240700ff]);
  pickWindow(at.run + 0x80, FIRST);
  pickWindow(at.run + 0xa0, SECOND);
  sub.words(at.run + 0xc4, [0x27a5012c, jalTo(WINDOW), 0x240700ff]);
  sub.buf.writeUInt16LE(0x13a, LIST + 0xc - SUB);
  sub.buf.writeUInt16LE(0x98, FIRST + 0xc - SUB);
  sub.buf.writeUInt16LE(0x98, SECOND + 0xc - SUB);
  // meal(): the categories.
  sub.words(at.meal, [
    0x8c850080,
    0x3c030000 | hi16(CATEGORIES),
    0x8c820074,
    0x24630000 | lo(CATEGORIES),
  ]);
  // finish(): five calls on the kitchen, the first its message on the HUD.
  sub.words(at.finish + 0xc, [jalTo(at.message), 0x00808021]);
  [at.effects, at.skills, at.skillText, at.chefsPart].forEach((part, k) =>
    sub.words(at.finish + 0x14 + k * 8, [jalTo(part), 0x02002021]),
  );
  // The chefs' part: its XP call, ten a chef; and the message's own call, the text on the stack.
  sub.words(at.chefsPart + 0x20, [jalTo(at.xp), 0x2406000a]);
  sub.words(at.message + 0x40, [jalTo(0x08830a94), 0x27a50018]);
  sub.words(at.message + 0x20, [
    0x3c030000 | hi16(HUD),
    0x8c640000 | lo(HUD),
    jalTo(0x08830000),
    0x00402821,
  ]);
  sub.words(at.eaten, [
    0x3c030000 | hi16(SAVE),
    0x8c640000 | lo(SAVE),
    0x24050001,
    0x3c030007,
    0x00831821,
    0x03e00008,
    0xa0659936,
  ]);
  sub.words(at.unmark, [0xa080000c, 0xa0800018, 0xa0800024, 0xa0800030, 0x03e00008, 0xa080003c]);
  // The town HUD's name plates and two calls of them.
  eboot.put(at.names, 0x27bdff50);
  eboot.put(at.names + 0x44, 0x2ca10006);
  eboot.words(at.names + 0xac, [0x2402000e, 0xa2820534]);
  eboot.words(at.nameCalls, [jalTo(at.names), 0x00002821]);
  eboot.words(at.nameCalls + 0x20, [jalTo(at.names), 0x00002821]);
  return { eboot, lobby, sub, at };
}

/** The EBOOT as an ELF with one code segment, and the overlays as the finder reads them. */
function args(f: ReturnType<typeof fixture>) {
  return [
    elfWith([[EBOOT, f.eboot.buf]], { size: f.eboot.buf.length }),
    overlayOf(f.lobby.buf, LOBBY, 9),
    overlayOf(f.sub.buf, SUB, 7),
  ] as const;
}

test("prepareHallMeals finds the table's, the drink's, the kitchen's and the name plates' addresses", () => {
  const f = fixture();
  const found = prepareHallMeals(...args(f));
  assert.ok(typeof found !== "string", String(found));
  const { at } = f;
  assert.deepEqual(found.externs, {
    rf_hall_seated: at.seated,
    rf_hall_set: at.set,
    rf_hall_step: 0x1d5,
    rf_hall_category: 0x298,
    rf_hall_action: 0x299,
    rf_hall_drink: at.drink,
    rf_hall_play: at.play,
    rf_hall_playing: 0xbc,
    rf_hall_drink_motion: 611,
    rf_hall_blend: 6,
    rf_hall_names: at.names,
    rf_hall_player: 0x1e6,
    rf_hall_kitchen: KITCHEN,
    rf_hall_open: at.open,
    rf_hall_run: at.run,
    rf_hall_chefs: at.chefs,
    rf_hall_price: at.price,
    rf_hall_server: at.server,
    rf_hall_rolls: at.rolls,
    rf_hall_mark: at.mark,
    rf_hall_unmark: at.unmark,
    rf_hall_meal: at.meal,
    rf_hall_effects: at.effects,
    rf_hall_skills: at.skills,
    rf_hall_xp: at.xp,
    rf_hall_show: 0x08830a94,
    rf_hall_eaten: at.eaten,
    rf_hall_eaten_flag: 0x69936,
    rf_hall_save: SAVE,
    rf_hall_hud: HUD,
    rf_hall_box_open: 0x10f8,
    rf_kitchen_counts: COUNTS,
    rf_kitchen_level: 0x696ff,
    rf_kitchen_categories: CATEGORIES,
    rf_kitchen_meal_table: CATEGORIES + 0x60,
    rf_kitchen_box: BOX,
    rf_kitchen_list: LIST,
    rf_kitchen_list_x: 0x13a,
    rf_kitchen_window: WINDOW,
    rf_kitchen_first: FIRST,
    rf_kitchen_second: SECOND,
    rf_kitchen_tastes: TASTES,
    rf_kitchen_check: at.check,
  });
  assert.deepEqual(
    found.calls.map(({ call, target }) => [call, target]),
    [
      [at.switchCase + 4, at.seated],
      [at.switchCase + 0x18, at.seated],
      [at.switchCase + 0x38, at.drink],
      [at.nameCalls, at.names],
      [at.nameCalls + 0x20, at.names],
      [at.run + 0x60, BOX],
      [at.run + 0x88, WINDOW],
      [at.run + 0xa8, WINDOW],
      [at.checkCall, at.check],
    ],
  );
});

test("prepareHallMeals says which part doesn't match", () => {
  const broken = (edit: (f: ReturnType<typeof fixture>) => void) => {
    const f = fixture();
    edit(f);
    return String(prepareHallMeals(...args(f)));
  };
  assert.match(
    broken((f) => f.lobby.put(f.at.switchCase + 0x3c, 0)),
    /Gathering Hall table/,
    "no drink two cases on",
  );
  assert.match(
    broken((f) => f.lobby.put(f.at.drink + 0x44, 0)),
    /Gathering Hall table/,
    "no motion test",
  );
  assert.match(
    broken((f) => f.eboot.words(f.at.names + 0xac, [0, 0])),
    /name plates/,
  );
  assert.match(
    broken((f) => f.lobby.put(f.at.kitchenCalls + 0x50, 0)),
    /Felyne Kitchen/,
  );
  assert.match(
    broken((f) => f.sub.put(f.at.unmark, 0)),
    /Felyne Kitchen/,
  );
  assert.match(
    broken((f) => f.sub.put(f.at.run + 0x40, 0)),
    /Felyne Kitchen menu/,
    "no count of the ingredients",
  );
  assert.match(
    broken((f) => f.sub.put(f.at.meal + 8, 0)),
    /Felyne Kitchen menu/,
    "no categories",
  );
  assert.match(
    broken((f) => f.sub.put(f.at.run + 0x64, 0)),
    /Felyne Kitchen menu/,
    "no list box",
  );
  assert.match(
    broken((f) => f.sub.put(f.at.run + 0xac, 0)),
    /Felyne Kitchen menu/,
    "one pick's window",
  );
  assert.match(
    broken((f) => f.sub.buf.writeUInt16LE(0x99, SECOND + 0xc - SUB)),
    /Felyne Kitchen menu/,
    "the picks' text apart",
  );
  assert.match(
    broken((f) => f.sub.put(f.at.rolls + 0x48, 0)),
    /Felyne Kitchen menu/,
    "no tastes",
  );
  assert.match(
    broken((f) => f.lobby.put(f.at.checkCall, 0)),
    /Felyne chefs/,
    "no check of the chefs",
  );
});

test("prepareHallMeals takes only the HUD's calls of the name plates with `move $a1, $zero`", () => {
  const f = fixture();
  f.eboot.put(f.at.nameCalls + 4, 0x24050001);
  const found = prepareHallMeals(...args(f));
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(
    found.calls.filter((c) => c.target === f.at.names).map((c) => c.call),
    [f.at.nameCalls + 0x20],
  );
  f.eboot.put(f.at.nameCalls + 0x24, 0x24050001);
  assert.match(String(prepareHallMeals(...args(f))), /name plates/);
});
