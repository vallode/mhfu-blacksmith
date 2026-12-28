import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { CARD_NAME, findCards, lastPlayedObjects } from "../src/patches/last-played.js";
import { codeSegment } from "../src/patches/mips.js";
import { bootBlob, elfWith, HUD } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

/** EU's addresses. */
const NAME_CALL = 0x088c0aec;
const PRINT_NAME = 0x088912bc;
const CURSOR_CALL = 0x088c0b88;
const DRAW_CURSOR = 0x08831f3c;
const CARD_CODE = 0x088c0a94;
const CARD_WINDOW = 0x088ba5bc;
const EXTERNS = {
  rf_last_played_site: FIRST_CALL_SITE,
  rf_last_played_cursor_site: FIRST_CALL_SITE + 1,
  rf_last_played_select: 0x09a44c60,
  rf_town_hud: 0x089cbbec,
  rf_print: 0x0882f2c4,
  rf_fill: 0x0882d8dc,
};
const SELECT = 0x09a06a90;
const FILE = 0x092d63c0;
const PRINTER = 0x099712c0;
const SLOT_BYTES = 0x6b100;
const RF_SAVE_LOADED = 0;
const RF_BOOT = 2;
const X = 38;
const cardY = (slot: number) => 68 + slot * 68;
const nameOf = (slot: number) => FILE + 0x1000 + slot * SLOT_BYTES;

/**
 * The screen with `last` in the file's header: `card(slot)` prints a card's
 * name as the game does, `cursor()` draws the selection highlight after them.
 */
function screen(last: number, { reason = RF_BOOT, file = FILE, select = SELECT } = {}) {
  const g = bootBlob({
    objects: lastPlayedObjects(),
    externs: EXTERNS,
    hooks: {
      calls: [
        { call: NAME_CALL, target: PRINT_NAME },
        { call: CURSOR_CALL, target: DRAW_CURSOR },
      ],
    },
  });
  const { cpu, arg } = g;
  cpu.setU32(EXTERNS.rf_last_played_select, select);
  cpu.setU32(EXTERNS.rf_town_hud, HUD);
  cpu.setU32(SELECT + 0x94c, file);
  cpu.setU32(FILE + 0x24, last);
  const drawn: unknown[][] = [];
  cpu.native.set(PRINT_NAME, () => {
    drawn.push(["name", arg(0), arg(1), arg(2), arg(3)]);
    return 7;
  });
  cpu.native.set(DRAW_CURSOR, () => {
    drawn.push(["cursor", arg(0), arg(1), arg(2), arg(3), arg(4), arg(5), arg(6), arg(7)]);
    return 9;
  });
  cpu.native.set(EXTERNS.rf_fill, () => {
    assert.equal(arg(0), HUD);
    drawn.push(["fill", arg(1), arg(2), arg(3), arg(4)]);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_print, () => {
    assert.equal(arg(0), PRINTER);
    drawn.push(["text", arg(1), arg(2), cpu.string(arg(3)), cpu.u8(PRINTER + 0x12c)]);
    return 0;
  });
  g.init(reason);
  const cursor = () => {
    drawn.length = 0;
    const args = [1, 2, 3, 4, 5, 6, 128, 0];
    assert.equal(cpu.call(g.hooks!.calls[1]!, args), 9, "the game gets its draw's result");
    assert.deepEqual(drawn[0], ["cursor", ...args], "the highlight, once, first");
    return drawn.slice(1);
  };
  return {
    cursor,
    card(slot: number, name = nameOf(slot)) {
      drawn.length = 0;
      const result = cpu.call(g.hooks!.calls[0]!, [PRINTER, X, cardY(slot), name]);
      assert.equal(result, 7, "the game gets its print's result");
      assert.deepEqual(drawn, [["name", PRINTER, X, cardY(slot), name]], "the name, once");
    },
    /** A frame's draws: the three names, then what follows the highlight. */
    frame(name = nameOf) {
      for (const slot of [0, 1, 2]) this.card(slot, name(slot));
      return cursor();
    },
  };
}

const tab = (slot: number) => {
  const y = cardY(slot) - 14;
  return [
    ["fill", 96, y, 62, 12],
    ["fill", 97, y + 1, 60, 10],
    ["text", 100, y + 1, "~C05Last played~C00", 10],
  ];
};

for (const [when, reason] of [
  ["before any save has loaded", RF_BOOT],
  ["back at the title after one", RF_SAVE_LOADED],
] as const) {
  test(`the card of the slot last saved has the tab, over the highlight, ${when}`, () => {
    for (const last of [1, 2, 3]) {
      const s = screen(last, { reason });
      assert.deepEqual(s.frame(), tab(last - 1), `${last}`);
      assert.deepEqual(s.cursor(), [], "drawn once a frame's cards");
    }
  });
}

test("no card has it when the file names no slot, or one there isn't", () => {
  for (const last of [0, 4, 0xffffffff]) assert.deepEqual(screen(last).frame(), []);
});

test("no card has it without a select object or its file, or for another file's names", () => {
  assert.deepEqual(screen(1, { select: 0 }).frame(), []);
  assert.deepEqual(screen(1, { file: 0 }).frame(), []);
  assert.deepEqual(
    screen(1).frame((slot) => nameOf(slot) + 0x200000),
    [],
  );
});

const jal = (to: number) => ((3 << 26) | ((to >>> 2) & 0x3ffffff)) >>> 0;
/** The words round the highlight's call: `addiu $t2, $zero, 128`, one more, the call, `move $t3, $zero`. */
const CURSOR_CODE = [0x240a0080, 0x3108ffff, jal(DRAW_CURSOR), 0x00005821];

/** An EBOOT with EU's card code: its window's call, the name's, the highlight's and the window's load of the HUD. */
const eboot = (parts: [number, number[]][] = []) =>
  elfWith(
    [
      [CARD_CODE, CARD_NAME],
      [CURSOR_CALL - 8, CURSOR_CODE],
      [CARD_WINDOW + 0x1c, [0x3c02089d, 0x8c50bbec]],
      ...parts,
    ],
    { size: 0x100000 },
  );
const cards = (elf: Buffer) => findCards(elf, { segment: codeSegment(elf)! });
const calls = (name: number, print: number, cursor: number, draw: number) => [
  { call: name, target: print, site: "rf_last_played_site" },
  { call: cursor, target: draw, site: "rf_last_played_cursor_site" },
];

test("findCards finds the two calls and the HUD", () => {
  assert.deepEqual(cards(eboot()), {
    calls: calls(NAME_CALL, PRINT_NAME, CURSOR_CALL, DRAW_CURSOR),
    hud: EXTERNS.rf_town_hud,
  });
});

test("findCards refuses code that doesn't match", () => {
  const why = "this game's character select screen doesn't match";
  assert.equal(cards(eboot([[CARD_CODE, [0]]])), why, "no card code");
  assert.equal(cards(eboot([[CARD_WINDOW + 0x1c, [0]]])), why, "no lui");
  assert.equal(cards(eboot([[CARD_WINDOW + 0x20, [0]]])), why, "no lw");
  assert.equal(cards(eboot([[CURSOR_CALL, [0]]])), why, "no highlight call");
  assert.equal(cards(eboot([[CURSOR_CALL - 8, [0]]])), why, "another call's arguments");
  assert.equal(cards(eboot([[CURSOR_CALL + 4, [0]]])), why, "another delay slot");
});

for (const [region, name, print, cursor, draw, hud] of [
  ["EU", NAME_CALL, PRINT_NAME, CURSOR_CALL, DRAW_CURSOR, 0x089cbbec],
  ["US", NAME_CALL, PRINT_NAME, CURSOR_CALL, DRAW_CURSOR, 0x089cbd0c],
  ["JP", 0x088c3440, 0x08890d7c, 0x088c34dc, 0x08832064, 0x089c6cbc],
  ["FUC", 0x088c3440, 0x08890d7c, 0x088c34dc, 0x08832064, 0x089c6cbc],
] as const) {
  const disc = realDisc(region);
  test(`the ${region} disc's cards are found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = cards(game.eboot);
    assert.ok(typeof found !== "string", String(found));
    console.log(
      region,
      found.calls.map((c) => [c.call.toString(16), c.target.toString(16)]),
    );
    assert.deepEqual(found, { calls: calls(name, print, cursor, draw), hud });
  });
}
