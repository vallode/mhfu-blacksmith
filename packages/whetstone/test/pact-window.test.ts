import assert from "node:assert/strict";
import { test } from "node:test";
import { codeSegment } from "../src/patches/mips.js";
import {
  EQUIPMENT_ICON_SIGNATURE,
  FILL_SIGNATURE,
  findTextExterns,
  ITEM_ICON_SIGNATURE,
  ITEM_ICON_SIGNATURE_AT,
  TEXT_SETTERS,
  WINDOW_SIGNATURE,
} from "../src/patches/hud-text.js";
import {
  HUD,
  QUEST,
  HEADER,
  HUNTER,
  PAD,
  TABLES,
  SAVE,
  EXTERNS,
  FREE_SLOT_FN,
  PAUSE,
  LARGE,
  LEVEL_FN,
  SETTLE,
  B,
  POOL,
  DEFAULT_DROPS,
  ANY_LEVEL,
  quest,
  Quest,
  offers,
  seal,
  take,
  closeWindow,
  next,
  questOffering,
  penalty,
  reward,
  amount,
  weightOf,
  glass,
  COIN_ITEM,
  left,
} from "./pact-harness.js";

test("the pact waits for the Guild's first urgent quest or the Village's", () => {
  const offered = (done: number[]) => {
    const q = quest(
      POOL,
      [LARGE],
      ANY_LEVEL,
      DEFAULT_DROPS,
      LEVEL_FN,
      800,
      FREE_SLOT_FN,
      EXTERNS,
      (id) => (done.includes(id) ? 1 : 0),
    );
    return q.frame()[0] === "Hunter's Pact";
  };
  assert.equal(offered([]), false);
  assert.equal(offered([1101, 10101]), false);
  assert.equal(offered([1104]), true);
  assert.equal(offered([10104]), true);
});

test("a quest opens the window: three pacts, each a penalty and its reward, and a way out", () => {
  const q = quest();
  const lines = q.frame();
  assert.equal(lines[0], "Hunter's Pact");
  const o = offers(lines);
  assert.equal(o.length, 3);
  assert.equal(new Set(o.map((x) => x.penalty)).size, 3);
  for (const { reward } of o) {
    assert.match(
      reward,
      /^(Zenny \+\d+z|Quest rewards \+[123]|Iron Ore x(10|20)|Machalite Ore x(5|10)|Dragonite Ore x(2|10 \+\d+z)|Bone Kris)$/,
    );
  }
  assert.ok(lines.includes("Hunt without a pact"));
  assert.equal(lines[1], "Quest pays 900z", "what the quest pays, then the offers");
  assert.ok(
    o.every((x) => !x.taken),
    "none taken",
  );
});

test("while it's open the game gets no buttons, no stick, and the clock stands still", () => {
  const q = quest();
  q.frame();
  q.cpu.setU32(QUEST + 0x10, 89990); // the game ticks the clock
  q.frame(B.down);
  assert.deepEqual(q.pad(), [0, 0]);
  assert.equal(q.cpu.u32(QUEST + 0x10), 90000);
});

test("taking no penalty changes nothing", () => {
  const q = quest();
  const m = q.monster(0, 3000, 1.5);
  q.frame();
  const state = () => [
    q.cpu.bytes(QUEST, 0x720),
    q.cpu.bytes(HEADER, 0x900),
    q.cpu.bytes(HUNTER, 0x700),
    q.cpu.bytes(SAVE, 0x2000),
  ];
  const before = state();
  // START does nothing here: the window stays, and the game doesn't get it.
  q.frame(B.start);
  assert.deepEqual(q.pad(), [0, 0]);
  assert.equal(q.frame()[0], "Hunter's Pact");
  seal(q);
  // Circle is held back until it's let go; then the game gets the pad again.
  for (let k = 0; k < 5; k++) q.frame();
  q.frame(B.circle);
  assert.equal(q.pad()[0], B.circle);
  q.complete();
  assert.deepEqual(state(), before);
  assert.equal(q.cpu.u16(m + 0x41e), 3000);
  assert.equal(q.attackOf(m), 1.5);
  assert.deepEqual(q.frame(), [], "the window is closed");
});

test("taking a pact shows it, and the last row seals", () => {
  const q = quest();
  q.frame();
  const lines = q.press(B.cross);
  assert.deepEqual(
    offers(lines).map((o) => o.taken),
    [true, false, false],
  );
  assert.ok(lines.includes("Seal the pact"));
  const off = q.press(B.cross);
  assert.ok(off.includes("Hunt without a pact"));
});

test("a zenny reward pays the amount it shows", () => {
  const { q } = questOffering(reward(/^Zenny/));
  const list = take(q, reward(/^Zenny/));
  const zenny = list.find(reward(/^Zenny/))!;
  // Low Rank: half, all or twice the quest's 900z, but at least 600, 1200 or 2400.
  assert.equal(amount(zenny), [600, 1200, 2400][weightOf(zenny) - 1]);
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + amount(zenny));
  assert.equal(q.cpu.u32(QUEST + 0x18), Math.floor((300 * (900 + amount(zenny))) / 900));
  assert.equal(q.cpu.u32(HEADER + 0x3c), 50, "HRP as it was");
});

test("no HRP, and no two pacts in a window give the same thing", () => {
  // Iron Ore in every grade: it may come up once a window, never twice.
  const ore = (amount: number) => [{ id: 202, type: 0xff, amount, name: "Iron Ore" }];
  const q = quest([
    [ore(10), ore(5), ore(2), [{ id: 40, type: 5, amount: 1, name: "Bone Kris" }]],
    [[], [], [], []],
    [[], [], [], []],
  ]);
  let ores = 0;
  for (let n = 1; n < 300; n++) {
    const list = next(q, n);
    const here = list.filter(reward(/^Iron Ore/)).length;
    assert.ok(here <= 1, list.map((o) => o.reward).join(", "));
    ores += here;
    for (const o of list) assert.doesNotMatch(o.reward, /^HRP/);
    assert.equal(new Set(list.map((o) => o.reward.replace(/\d+/g, ""))).size, 3);
  }
  assert.ok(ores > 50, "it does come up");
});

test("a gathering quest offers no monster, delivery or time penalties", () => {
  const q = quest();
  const seen = new Set<string>();
  for (let n = 1; n < 200; n++) {
    for (const o of next(q, n, 1, "gathering")) seen.add(o.penalty);
  }
  assert.deepEqual([...seen].sort(), [
    "Frail: health capped at 50",
    "No combines: only what's crafted",
    "One cart: a faint fails",
    "Weary: stamina capped at half",
  ]);
});

test("a treasure hunt keeps its supply box; half the time is a penalty there", () => {
  const q = quest();
  const seen = new Set<string>();
  for (let n = 1; n < 200; n++) {
    q.setUpQuest(90000 + n);
    // Type 16, with a large monster: deliver 1 Limited Paw Pass (928), in the box after 2× 100.
    q.cpu.setU8(HEADER + 0x4c, 16);
    q.cpu.load(HEADER + 0x70, [928 | (1 << 16)]);
    q.cpu.load(HEADER + 0x700, [0x0002_0064, 0x0001_03a0, 0x01f4_0000]);
    q.settle();
    for (const o of offers(q.frame())) seen.add(o.penalty);
  }
  assert.ok(seen.has("Half the time"));
  for (const p of seen) assert.doesNotMatch(p, /^(No supply box|Deliver)/);
});

test("a gathering quest's cards are three penalties even where little can be paid", () => {
  const q = quest();
  for (let n = 1; n < 300; n++) {
    q.setUpQuest(90000 + n, 1, "gathering");
    // The main table draws 8 times: room for one more draw only.
    q.cpu.load(TABLES, [0x0800_8000, 0x7a0, 0x0000_ffff]);
    q.settle();
    const list = offers(q.frame()).map((o) => o.penalty);
    assert.equal(new Set(list).size, 3, list.join(", "));
  }
});

test("the window waits for the quest to settle, and for its file", () => {
  const q = quest();
  q.setUpQuest(95000);
  for (let k = 0; k < SETTLE - 1; k++) assert.deepEqual(q.frame(), []);
  q.cpu.setU32(QUEST + 0x4c, 0); // not loaded yet
  for (let k = 0; k < 5; k++) assert.deepEqual(q.frame(), []);
  q.cpu.setU32(QUEST + 0x4c, HEADER);
  q.frame();
  assert.equal(q.frame()[0], "Hunter's Pact");
});

test("the next quest starts afresh, and a hidden HUD lets go of the pad", () => {
  const q = quest();
  q.frame();
  q.press(B.cross);
  seal(q);
  closeWindow(q);
  q.setUpQuest(90000);
  // The new quest's clock is full again.
  q.cpu.setU32(QUEST + 0x10, 80000);
  q.frame();
  q.setUpQuest(90000);
  q.settle();
  const lines = q.frame();
  assert.ok(offers(lines).every((o) => !o.taken));
  for (let k = 0; k < 4; k++) q.frame(0, false);
  q.frame(B.circle, false);
  assert.equal(q.pad()[0], B.circle);
});

test("the text externs are found in an EBOOT with the game's own words", () => {
  const VADDR = 0x08804000;
  const CODE = 0x100;
  const elf = Buffer.alloc(CODE + 0x2000);
  elf.writeUInt32LE(0x464c457f, 0);
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt16LE(1, 0x2c);
  elf.writeUInt32LE(1, 0x34);
  elf.writeUInt32LE(CODE, 0x38);
  elf.writeUInt32LE(VADDR, 0x3c);
  elf.writeUInt32LE(0x2000, 0x44);
  const put = (vaddr: number, words: readonly number[]) =>
    words.forEach((w, k) => elf.writeUInt32LE(w >>> 0, CODE + vaddr - VADDR + k * 4));
  const setters = VADDR + 0x100;
  const fill = VADDR + 0x400;
  const pad = VADDR + 0xc00;
  const print = VADDR + 0x1800;
  const itemIcon = VADDR + 0x1400;
  const equipmentIcon = VADDR + 0x1c00;
  // Unmasked, as on the disc: `li a1, 5` and the stores' offsets are real.
  put(setters, TEXT_SETTERS);
  put(fill, FILL_SIGNATURE);
  put(itemIcon, [0x27bdffb0]);
  put(itemIcon + ITEM_ICON_SIGNATURE_AT, ITEM_ICON_SIGNATURE);
  put(equipmentIcon, EQUIPMENT_ICON_SIGNATURE);
  const window = VADDR + 0x1000;
  put(window, WINDOW_SIGNATURE);
  put(window + 0xfc, [0x0c000000 | ((print >>> 2) & 0x3ffffff)]);
  // `lui v0, hi; jal padRead; lw a0, lo(pad)(v0); lui v0, hi; jal reset; lw a0, lo(printer)(v0)`
  put(pad - 4, [0x3c020000 | 0x08a6, 0x0c000000, 0x8c440000 | 0x2c64]);
  put(pad + 8, [0x3c020000 | 0x08a6, 0x0c000000, 0x8c440000 | 0x31a8]);
  const found = findTextExterns(elf, { segment: codeSegment(elf)!, pad } as never);
  assert.deepEqual(found, {
    rf_printer: 0x08a631a8,
    rf_print: print,
    rf_window: window,
    rf_fill: fill,
    rf_item_icon: itemIcon,
    rf_equipment_icon: equipmentIcon,
    rf_pad: 0x08a62c64,
  });
});

test("a quest after the village starts afresh even with less time on its clock", () => {
  const { q } = questOffering(penalty(/^Monsters' health/));
  const m = q.monster(0, 3000, 1.5);
  const list = take(q, penalty(/^Monsters' health/));
  const hp = Number(list.find(penalty(/^Monsters' health/))!.penalty.match(/\+(\d+)%/)![1]);
  const boosted = Math.floor((3000 * (100 + hp)) / 100);
  assert.equal(q.cpu.u16(m + 0x41e), boosted);

  // Back to the village, where lobby_task loads in game_task's place.
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task"));
  q.frame(0, false);
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  // A shorter quest; its monster in the same memory, as tough as the last one ended.
  q.setUpQuest(30000);
  q.cpu.setU16(m + 0x2e4, boosted);
  q.settle();
  assert.equal(offers(q.frame()).length, 3, "the window opens");
  assert.equal(q.cpu.u16(m + 0x41e), boosted, "no pact yet: left as the game has it");
  assert.equal(q.cpu.u32(QUEST + 0x10), 30000);
});

test("the window is three parchment cards under a floating header and above a foot strip", () => {
  const q = quest();
  const lines = q.frame();
  const windows = q.windows();
  assert.equal(windows.length, 1, "the foot strip");
  for (const [x, y, w, h, glyph, style] of windows) {
    assert.equal(glyph, 14);
    assert.equal(style, 0, "the card's frame");
    assert.ok(
      x! >= 0 && y! >= 34 && x! + w! <= 480 && y! + h! <= 272,
      "on screen, under the gauges",
    );
  }
  const cards = q.sprites().filter(([, , w, h]) => w === 144 && h === 144);
  assert.deepEqual(
    cards.map(([x, y, w, h]) => [x, y, w, h]),
    [
      [12, 59, 144, 144], // under the cursor: lifted
      [168, 64, 144, 144],
      [324, 64, 144, 144],
    ],
  );
  assert.ok(
    cards.every(
      ([, , , , u, v, , , tex]) =>
        tex === 0x8001 && ((u === 89 && v === 97) || (u === 140 && v === 224)),
    ),
    "drawn from the HUD's parchment or dark hide sprite",
  );
  const stars = q.sprites().filter(([, , , , u, v]) => u === 122 && v === 1);
  assert.ok(stars.length >= 3, "gold weight stars on the cards");
  const fills = q.fills();
  assert.deepEqual(fills[0], [0, 0, 480, 272, 0, 0, 0, 0x70], "the screen, darkened");
  for (const [fx, fy, fw, fh] of fills) {
    assert.ok(fx! >= 0 && fy! >= 0 && fx! + fw! <= 480 && fy! + fh! <= 272, "on screen");
  }
  assert.ok(fills.length < 2500, "within the HUD's fill budget");
  // The cursor: a yellow frame round the first card.
  const marks = fills.filter(([, , , , r, g, b]) => r === 0xf0 && g === 0xd0 && b === 0x40);
  assert.equal(marks.length, 4);
  assert.ok(
    marks.every(([mx, , mw]) => mx! >= 10 && mx! + mw! <= 158),
    "round the first card",
  );
  assert.ok(lines.at(-1)!.includes("Choose"), "the controls");
  assert.deepEqual(q.layers(), [9, 1], "the HUD's own layers back after");
});

test("taking a zenny pact updates the header payout live", () => {
  const { q } = questOffering(reward(/^Zenny \+(\d+)z$/));
  const before = q.frame();
  assert.ok(before.includes("Quest pays 900z"));
  const index = offers(before).findIndex(reward(/^Zenny \+(\d+)z$/));
  for (let k = 0; k < index; k++) q.press(B.right);
  q.press(B.cross);
  const after = q.frame();
  assert.ok(
    after.some((l) => /^Quest pays \d+z \(\+\d+z\)$/.test(l)),
    `live payout in ${after}`,
  );
});

test("a card's text breaks where its phrase does: after a colon or comma, before a value", () => {
  const { q } = questOffering(penalty(/^Monsters' (attack|health) \+\d+%$/));
  const lines = q.frame();
  const o = offers(lines).find(penalty(/^Monsters'/))!;
  assert.ok(lines.includes(o.penalty.replace(/ \+\d+%$/, "")), "Monsters' attack, then");
  assert.ok(lines.includes(o.penalty.match(/\+\d+%$/)![0]), "+60%");
  const glassQuest = questOffering(glass).q;
  const g = glassQuest.frame();
  assert.ok(g.includes("Glass: 1 health,") && g.includes("a faint fails"));
});

/** The crimson paw stamp on a taken card (HUD texture 0x8001, u=0 v=94). */
const stamps = (q: Quest) => q.sprites().filter(([, , , , u, v]) => u === 0 && v === 94);

/** The light that crosses a card as it's sealed. */
const shine = (q: Quest) =>
  q.fills().filter(([, , , , r, g, b]) => r === 0xff && g === 0xf4 && b === 0xc0);

test("sounds: the cursor ticks, a pact is taken and put back, and each card chimes as it's sealed", () => {
  const q = quest();
  q.frame();
  q.frame(B.down);
  assert.deepEqual(q.sounds(), [9]);
  q.frame();
  q.frame(B.up); // back to the card
  q.frame();
  q.frame(B.cross);
  assert.deepEqual(q.sounds(), [0x13], "taken");
  q.frame();
  q.frame(B.cross);
  assert.deepEqual(q.sounds(), [0x14], "put back");
  q.frame();
  q.frame(B.cross);
  q.frame();
  q.frame(B.down); // to the seal row
  q.frame();
  q.frame(B.cross); // sealed this frame: the first card's chime with it
  let chimes = q.sounds().filter((s) => s === 25).length;
  for (let k = 0; k < 80; k++) {
    q.frame();
    chimes += q.sounds().filter((s) => s === 25).length;
  }
  assert.equal(chimes, 1, "one card");
  // Hunting without a pact closes at once, with the choose sound.
  const none = quest();
  none.frame();
  none.frame(B.up);
  none.frame();
  none.frame(B.cross);
  assert.deepEqual(none.sounds(), [0x13]);
  assert.deepEqual(none.frame(), []);
  assert.equal(none.windows().length, 0);
});

test("only the disc's confirm button takes a pact and seals; the other does nothing", () => {
  const q = quest(); // EU: Cross confirms
  q.frame();
  q.press(B.circle);
  assert.ok(
    offers(q.frame()).every((o) => !o.taken),
    "Circle takes nothing",
  );
  q.press(B.cross);
  assert.deepEqual(
    offers(q.frame()).map((o) => o.taken),
    [true, false, false],
  );
  q.press(B.up);
  q.press(B.circle);
  assert.ok(q.frame().includes("Seal the pact"), "Circle doesn't seal");
  assert.deepEqual(q.sounds(), []);
});

test("left and right go along the cards, round the ends; from the foot, to the end they face", () => {
  const q = quest();
  q.frame();
  const lifted = () =>
    q
      .sprites()
      .filter(([, , w, h]) => w === 144 && h === 144)
      .findIndex(([, y]) => y === 59);
  assert.equal(lifted(), 0);
  q.press(B.right);
  assert.equal(lifted(), 1);
  q.press(B.right);
  q.press(B.right);
  assert.equal(lifted(), 0, "round from the last to the first");
  q.press(B.left);
  assert.equal(lifted(), 2, "and back");
  q.frame(0, true, 0x80, 0x10); // the stick, left
  q.frame();
  assert.equal(lifted(), 1);
  q.press(B.down);
  assert.equal(lifted(), -1, "on the foot");
  q.press(B.up);
  assert.equal(lifted(), 1, "back to the card left");
  q.press(B.up);
  assert.equal(lifted(), -1, "up reaches the foot too");
  q.press(B.down);
  assert.equal(lifted(), 1);
  q.press(B.down);
  q.press(B.right);
  assert.equal(lifted(), 0);
  q.press(B.up);
  q.press(B.left);
  assert.equal(lifted(), 2);
});

test("sealing: the rest fall away, a gleam crosses each taken card in turn, the clock held, then it fades", () => {
  const q = quest();
  q.frame();
  q.press(B.cross);
  q.press(B.right);
  q.press(B.right);
  q.press(B.cross); // the first and third
  assert.equal(stamps(q).length, 2, "two stamped");
  q.press(B.down);
  q.frame(B.cross);
  const time = q.cpu.u32(QUEST + 0x10);
  let lines = q.frame();
  assert.ok(lines.includes("Pact sealed"));
  assert.ok(!lines.some((l) => l.includes("Choose")), "no controls while it's sealed");
  const gleams: number[] = [];
  let frames = 0;
  let faded = false;
  while (q.windows().length && frames < 100) {
    gleams.push(Math.min(...shine(q).map(([x]) => x!)));
    q.cpu.setU32(QUEST + 0x10, 1); // the game ticks the clock
    lines = q.frame();
    if (q.windows().length) assert.equal(q.cpu.u32(QUEST + 0x10), time, "the clock waits");
    faded ||= q.windows().length > 0 && !lines.length;
    frames++;
  }
  assert.ok(frames > 20 && frames < 60, `about a second: ${frames} frames`);
  assert.ok(gleams[0]! < 160, "the first card's gleam first");
  assert.ok(
    gleams.some((x) => x >= 320 && x < 480),
    "then the third's",
  );
  assert.ok(faded, "the frames fade after the text");
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 0, "the hunter can move");

  const skip = quest();
  skip.frame();
  skip.press(B.cross);
  skip.press(B.up);
  skip.frame(B.cross);
  skip.frame();
  assert.deepEqual(skip.frame(B.cross), [], "closed by the press");
  assert.equal(skip.windows().length, 0);
  assert.equal(skip.cpu.u8(PAD + 0x17), 1, "held until the button is up");
  skip.frame();
  assert.equal(skip.cpu.u8(PAD + 0x17), 0);
});

const UNKNOWN_ITEM = 883;

test("item and equipment rewards show their own icons; zenny the game's coin and more rewards its ?", () => {
  const item = reward(/ x\d+$/);
  const piece = reward(/^Bone Kris$/);
  const { q } = questOffering((o) => item(o));
  const list = offers(q.frame());
  const all = q.icons();
  assert.equal(all.length + q.pieces().length, 3, "an icon on every card");
  assert.equal(q.pieces().length, list.filter(piece).length);
  const ids0: Record<string, number> = {
    "Iron Ore": 202,
    "Machalite Ore": 203,
    "Dragonite Ore": 204,
  };
  assert.deepEqual(
    all.map(([id]) => id),
    list
      .filter((o) => !piece(o))
      .map((o) =>
        /^Zenny/.test(o.reward)
          ? COIN_ITEM
          : /^Quest rewards/.test(o.reward)
            ? UNKNOWN_ITEM
            : ids0[o.reward.replace(/ x\d+( \+\d+z)?$/, "")],
      ),
    "in card order",
  );
  const icons = all.filter(([id]) => id !== COIN_ITEM && id !== UNKNOWN_ITEM);
  const items = list.filter(item);

  // Bone Kris: a melee weapon (type 5), ID 40, by the game's routine in its rarity's colour.
  const kris = questOffering(piece).q;
  offers(kris.frame());
  const [[type, id, x, y, w, h, alpha, dim]] = kris.pieces() as [number[]];
  assert.deepEqual([type, id, w, h, alpha, dim], [5, 40, 32, 32, 0xff, 0]);
  assert.ok(x! > 0 && y! > 0 && x! + w! <= 480 && y! + h! <= 272, "on screen");
  const ids: Record<string, number> = {
    "Iron Ore": 202,
    "Machalite Ore": 203,
    "Dragonite Ore": 204,
  };
  items.forEach((o, k) => {
    const [id, x, y, w, h, marks, alpha] = icons[k]!;
    assert.equal(id, ids[o.reward.replace(/ x\d+$/, "")]);
    assert.deepEqual(
      [w, h, marks, alpha],
      [32, 32, 0, 0xff],
      "twice the pouch's icon, without overlays",
    );
    assert.ok(x! > 0 && y! > 0 && x! + w! <= 480 && y! + h! <= 272, "on screen");
  });
});

/** A quest on a disc whose pause was found, its window just opened. */
function pausingQuest(online = false) {
  const q = quest(
    POOL,
    [LARGE],
    ANY_LEVEL,
    DEFAULT_DROPS,
    LEVEL_FN,
    800,
    FREE_SLOT_FN,
    EXTERNS,
    null,
    { online },
  );
  for (let k = 0; k < 3 && !q.cpu.u8(PAD + 0x17); k++) q.frame();
  return q;
}

test("the game stops while the window is open, and goes on once it's closed", () => {
  const q = pausingQuest();
  assert.equal(q.cpu.u8(PAUSE), 2, "paused, without the game's dimming");
  assert.deepEqual(q.pauses, ["pause"]);
  // Stopped, the game skips the HUD hook: the window is drawn all the same, once a frame.
  for (let k = 0; k < 5; k++) {
    assert.equal(offers(q.frame()).length, 3);
    assert.equal(q.windows().length, 1);
  }
  q.press(B.cross);
  q.press(B.up);
  q.frame(B.cross);
  assert.equal(q.cpu.u8(PAUSE), 2, "the sealing shows while it's still stopped");
  let n = 0;
  while (q.cpu.u8(PAUSE) && n++ < 100) {
    assert.ok(q.windows().length, "drawn until the game goes on");
    q.frame();
  }
  assert.ok(n > 10 && n < 100);
  assert.deepEqual(q.pauses, ["pause", "unpause"]);
  for (let k = 0; k < 5; k++) assert.deepEqual(q.frame(), []);
  assert.equal(q.cpu.u8(PAD + 0x17), 0);
  assert.deepEqual(q.pauses, ["pause", "unpause"]);
});

test("without a pact the game goes on at once", () => {
  const q = pausingQuest();
  q.press(B.up);
  q.frame(B.cross);
  assert.equal(q.cpu.u8(PAUSE), 0);
  assert.deepEqual(q.pauses, ["pause", "unpause"]);
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 0);
});

test("where the game can't pause, the window opens all the same", () => {
  const q = pausingQuest(true);
  assert.equal(offers(q.frame()).length, 3);
  assert.equal(q.windows().length, 1);
  assert.equal(q.cpu.u8(PAUSE), 0);
  q.press(B.up);
  q.press(B.cross);
  assert.deepEqual(q.frame(), []);
  assert.deepEqual(q.pauses, []);
});

test("the game's input lock holds while the window is open, and is handed back after", () => {
  const q = quest();
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 1);
  // The stick moves the cursor too: down to the last row, then Cross (the disc's confirm).
  for (let k = 0; k < 3; k++) {
    q.frame(0, true, 0xff);
    q.frame();
  }
  q.frame(B.cross);
  assert.equal(q.cpu.u8(PAD + 0x17), 1, "held while Cross is down");
  assert.deepEqual(q.frame(), [], "the window is closed");
  assert.equal(q.cpu.u8(PAD + 0x17), 0);
});

test("a lock the game holds itself is left alone", () => {
  const q = quest();
  seal(q);
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 0);
  q.cpu.setU8(PAD + 0x17, 1); // say, a dialogue, as the next quest starts
  q.setUpQuest(95000);
  q.settle();
  q.frame();
  q.frame(B.up);
  q.frame(B.cross);
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 1);
  q.cpu.setU8(PAD + 0x17, 0); // the dialogue closes
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 0, "not set again: the pact was sealed with nothing");
});

test("online quests skip pacts until multiplayer voting and shared effects exist", () => {
  const q = quest();
  q.setOnline(true);
  assert.deepEqual(next(q, 1), []);
  assert.deepEqual(q.windows(), []);
  // Going back offline offers pacts again.
  q.setOnline(false);
  assert.equal(next(q, 2).length, 3);
});
