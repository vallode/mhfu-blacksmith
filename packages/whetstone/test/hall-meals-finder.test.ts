import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadedOverlay } from "../src/game/load.js";
import { prepareHallMeals } from "../src/patches/hall-meals.js";
import { hi16, jalTo } from "../src/patches/mips.js";

const EBOOT = 0x08804000;
const LOBBY = 0x09a5f200;
const SUB = 0x09c19000;
const KITCHEN = 0x09cfb898;
const SAVE = 0x089cc438;
const HUD = 0x089cbbec;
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
    message: SUB + 0x3000,
    eaten: SUB + 0x4000,
    unmark: SUB + 0x5000,
    names: EBOOT + 0x1000,
    nameCalls: EBOOT + 0x2000,
    play: EBOOT + 0x3000,
  };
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
  // finish(): five calls on the kitchen, the first its message on the HUD.
  sub.words(at.finish + 0xc, [jalTo(at.message), 0x00808021]);
  for (let k = 1; k < 5; k++) sub.words(at.finish + 0xc + k * 8, [jalTo(at.meal), 0x02002021]);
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
  const header = Buffer.alloc(0x100);
  header.writeUInt32LE(0x464c457f, 0);
  header.writeUInt32LE(0x34, 0x1c);
  header.writeUInt16LE(1, 0x2c);
  header.writeUInt32LE(1, 0x34);
  header.writeUInt32LE(0x100, 0x38);
  header.writeUInt32LE(EBOOT, 0x3c);
  header.writeUInt32LE(f.eboot.buf.length, 0x44);
  const overlay = (buf: Buffer, loadBase: number, index: number) =>
    ({ index, ovl: { reader: { buf }, loadBase } }) as unknown as LoadedOverlay;
  return [
    Buffer.concat([header, f.eboot.buf]),
    overlay(f.lobby.buf, LOBBY, 9),
    overlay(f.sub.buf, SUB, 7),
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
    rf_hall_finish: at.finish,
    rf_hall_eaten: at.eaten,
    rf_hall_eaten_flag: 0x69936,
    rf_hall_save: SAVE,
    rf_hall_hud: HUD,
    rf_hall_box_open: 0x10f8,
  });
  assert.deepEqual(
    found.calls.map(({ call, target }) => [call, target]),
    [
      [at.switchCase + 4, at.seated],
      [at.switchCase + 0x18, at.seated],
      [at.switchCase + 0x38, at.drink],
      [at.nameCalls, at.names],
      [at.nameCalls + 0x20, at.names],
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
