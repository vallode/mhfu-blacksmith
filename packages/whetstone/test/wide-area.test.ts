import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { FLEX_WORDS } from "../src/patches/perks-apothecary.js";
import {
  HUD,
  ROUTINES,
  UNITS,
  findWideArea,
  wideArea,
  wideAreaObjects,
} from "../src/patches/wide-area.js";
import { perksObjects } from "../src/patches/perks.js";
import { PERKS_OFF } from "./perks-externs.js";
import { perkSaveBit } from "./perks-route.js";
import { SAVE, bootBlob, overlayWith } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

const USE = 0x09aab210;
const CALL = 0x09a71d7c;
const SKILL = 0x088d6a1c;
const KITCHEN = 0x088d6a54;
const HEAL = 0x09aace80;
const CURE = 0x09a703a8;
const DURATION = 0x09aaccf8;
const EFFECT = 0x09c60ca0;
const NOTICE = 0x08830728;
const HUD_GLOBAL = 0x089cbbec;
const HUD_AT = 0x09b10000;
const UNITS_GLOBAL = 0x09a4f0c4;
const UNITS_AT = 0x09b20000;
const ME = 0x09b30000;
const USER = 0x09b38000;

const ITEM = {
  potion: 0x07,
  megaPotion: 0x08,
  immunizer: 0x0c,
  demondrug: 0x0f,
  megaDemondrug: 0x10,
  armorskin: 0x12,
  megaArmorskin: 0x13,
  coolDrink: 0x15,
  hotDrink: 0x16,
  herbalMedicine: 0x1e,
  maxPotion: 0x1f,
  ancientPotion: 0x20,
  antidoteHerb: 0xa4,
  firstAidMed: 0x360,
};
const FX = { heal: 0, cure: 1, attack: 2, defense: 3, cool: 5, hot: 6, immunizer: 7 };
const DEMONDRUG = 0x38a;
const ARMORSKIN = 0x38b;
const COOL = 0x624;
const HOT = 0x626;
const IMMUNIZER = 0x628;
const DEFENSE_DOWN = 0x110e;
const HP = 0x2e4;
const AREA = 0x29a;
const ROLL = 0x322;

/** The Guild perks' blob, with only the Acclimations' code found. */
const STAGE = 0x09a4f060;
const MANAGER = 0x09c10f20;
const PERKS_IN = {
  ...PERKS_OFF,
  rf_perks_site: 0xffff,
  rf_perks_acclimation: 1,
  rf_perks_acclimation_site: 0xffff,
  rf_perks_acclimation_stage: STAGE,
  rf_chat_talk: 0x09a95b70,
  rf_town_hud: HUD_GLOBAL,
  rf_show_message: 0x0883095c,
  rf_pad: 0x08a62c64,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_window: 0x0882fc50,
  rf_fill: 0x0882d8dc,
  rf_item_icon: 0x0882e2c0,
  rf_sound: 0x08883988,
  rf_sound_object: 0x08a62d8c,
  rf_reward_confirm: 0x4000,
  rf_perks_board: 1,
};
const PERK_NAMES = [
  ...readFileSync(new URL("../blob/perks-chart.h", import.meta.url), "utf8").matchAll(
    /^ {4}\{"([^"]+)"/gm,
  ),
].map((m) => m[1]!);

/** The hunter here (player 1) and one with Wide Area +`level` (player 2) in area 7. */
function world({ level = 2, kitchen = false, longer = 1, before = 0, perk = "", map = 3 } = {}) {
  const g = bootBlob({
    objects: perk ? [...perksObjects(), ...wideAreaObjects()] : wideAreaObjects(),
    externs: {
      ...(perk && PERKS_IN),
      rf_wide_site: FIRST_CALL_SITE + before,
      rf_wide_units: UNITS_GLOBAL,
      rf_wide_skill: SKILL,
      rf_wide_kitchen: KITCHEN,
      rf_wide_heal: HEAL,
      rf_wide_cure: CURE,
      rf_wide_duration: DURATION,
      rf_wide_effect: EFFECT,
      rf_wide_notice: NOTICE,
      rf_wide_hud: HUD_GLOBAL,
    },
    hooks: {
      originals: [],
      calls: [
        ...Array.from({ length: before }, (_, k) => ({ call: 0x09b90000 + k * 4, target: USE })),
        { call: CALL, target: USE },
      ],
    },
  });
  const { cpu } = g;
  const log: (string | number)[][] = [];
  const args = (n: number) => Array.from({ length: n }, (_, k) => cpu.reg[4 + k]! >>> 0);
  cpu.native.set(USE, () => {
    log.push(["use", ...args(1)]);
    return 0x77;
  });
  cpu.native.set(SKILL, () => {
    const [h, skill] = args(2);
    return h === USER && skill === 0x5c + level ? 1 : 0;
  });
  cpu.native.set(KITCHEN, () => {
    const [h, skill] = args(2);
    return kitchen && h === USER && skill === 5 ? 1 : 0;
  });
  cpu.native.set(HEAL, () => (log.push(["heal", ...args(2)]), 0));
  cpu.native.set(CURE, () => (log.push(["cure", ...args(1)]), 0));
  cpu.native.set(DURATION, () => {
    assert.equal(args(1)[0], ME, "the receiver's Item Duration counts, not the user's");
    return args(2)[1]! * longer;
  });
  cpu.native.set(EFFECT, () => {
    const [h, zero, kind, ten, last] = args(5);
    assert.deepEqual([h, zero, ten, last], [ME, 0, 10, 0]);
    log.push(["effect", kind!]);
    return 0;
  });
  cpu.native.set(NOTICE, () => {
    const [hud, kind, line, last] = args(4);
    assert.deepEqual([hud, kind, last], [HUD_AT, 0, 0]);
    log.push(["notice", line!]);
    return 0;
  });
  cpu.setU32(HUD_GLOBAL, HUD_AT);
  cpu.setU32(UNITS_GLOBAL, UNITS_AT);
  cpu.setU32(UNITS_AT + 0xc + 4, ME);
  cpu.setU32(UNITS_AT + 0xc + 8, USER);
  cpu.setU8(SAVE + 0x28, 1);
  for (const h of [ME, USER]) {
    cpu.setU16(h + AREA, 7);
    cpu.setU16(h + HP, 50);
  }
  if (perk) {
    cpu.setU32(STAGE, MANAGER);
    cpu.setU32(MANAGER + 0x284, map);
  }
  g.init(0, SAVE);
  if (perk) {
    const { at, mask } = perkSaveBit(PERK_NAMES.indexOf(perk));
    cpu.setU32(at, (cpu.u32(at) | mask) >>> 0);
  }
  const use = (item: number, { h = USER, call = before } = {}) => {
    log.length = 0;
    cpu.setU16(h + 0x694, item);
    assert.equal(cpu.call(g.hooks!.calls[call]!, [h]) >>> 0, 0x77, "the game's result");
    assert.deepEqual(log.shift(), ["use", h], "the game's own effect runs first");
    return [...log];
  };
  return { cpu, use };
}

test("heals: half the health at +1, all of it at +2", () => {
  for (const [item, health] of [
    [ITEM.megaPotion, 50],
    [ITEM.firstAidMed, 30],
  ] as const) {
    assert.deepEqual(world({ level: 1 }).use(item), [
      ["heal", ME, health / 2],
      ["effect", FX.heal],
    ]);
    assert.deepEqual(world({ level: 2 }).use(item), [
      ["heal", ME, health],
      ["effect", FX.heal],
    ]);
  }
});

test("Herbal Medicine heals by the level and cures at either", () => {
  for (const [level, health] of [
    [1, 5],
    [2, 10],
  ] as const) {
    assert.deepEqual(world({ level }).use(ITEM.herbalMedicine), [
      ["heal", ME, health],
      ["cure", ME],
      ["effect", FX.cure],
    ]);
  }
});

test("Antidote Herb cures the others only when it works for its user", () => {
  const cured = [
    ["cure", ME],
    ["effect", FX.cure],
  ];
  const w = world({ level: 1 });
  w.cpu.setU16(USER + ROLL, 2);
  assert.deepEqual(w.use(ITEM.antidoteHerb), []);
  w.cpu.setU16(USER + ROLL, 3);
  assert.deepEqual(w.use(ITEM.antidoteHerb), cured);
  assert.deepEqual(world({ kitchen: true }).use(ITEM.antidoteHerb), cured);
});

const DRINKS = [
  [ITEM.coolDrink, COOL, FX.cool, 0x10],
  [ITEM.hotDrink, HOT, FX.hot, 0x11],
  [ITEM.immunizer, IMMUNIZER, FX.immunizer, 0x17],
] as const;

test("drinks: half the time at +1, all of it at +2", () => {
  for (const [item, at, kind, line] of DRINKS) {
    for (const [level, frames] of [
      [1, 9000],
      [2, 18000],
    ] as const) {
      const w = world({ level });
      assert.deepEqual(w.use(item), [
        ["notice", line],
        ["effect", kind],
      ]);
      assert.equal(w.cpu.u16(ME + at), frames);
      assert.equal(w.cpu.u16(USER + at), 0, "the user's is the game's");
    }
  }
});

test("a drink's share has the receiver's Item Duration, and never cuts a longer one short", () => {
  const w = world({ level: 2, longer: 1.5 });
  w.use(ITEM.coolDrink);
  assert.equal(w.cpu.u16(ME + COOL), 27000);
  w.cpu.setU16(ME + COOL, 40000); // past an s16
  assert.deepEqual(w.use(ITEM.coolDrink), [["effect", FX.cool]], "no notice for no change");
  assert.equal(w.cpu.u16(ME + COOL), 40000);
});

test("a drink with no HUD to write on still counts", () => {
  const w = world();
  w.cpu.setU32(HUD_GLOBAL, 0);
  assert.deepEqual(w.use(ITEM.hotDrink), [["effect", FX.hot]]);
  assert.equal(w.cpu.u16(ME + HOT), 18000);
});

test("the receiver's Acclimation perks double a shared drink, up to what its timer holds", () => {
  const has = (item: number, at: number, options: Parameters<typeof world>[0]) => {
    const w = world(options);
    w.use(item);
    return w.cpu.u16(ME + at);
  };
  const desert = { perk: "Desert Acclimation", map: 3 };
  assert.equal(has(ITEM.coolDrink, COOL, { ...desert, level: 1 }), 18000);
  assert.equal(has(ITEM.coolDrink, COOL, desert), 36000);
  assert.equal(has(ITEM.hotDrink, HOT, desert), 36000);
  assert.equal(has(ITEM.immunizer, IMMUNIZER, desert), 18000, "not an Immunizer");
  assert.equal(has(ITEM.coolDrink, COOL, { ...desert, longer: 2 }), 0xffff);
  assert.equal(has(ITEM.coolDrink, COOL, { ...desert, map: 2 }), 18000, "another map");
  const volcano = { perk: "Volcano Acclimation", map: 5 };
  assert.equal(has(ITEM.coolDrink, COOL, volcano), 36000);
  assert.equal(has(ITEM.hotDrink, HOT, volcano), 18000);
  const snowy = { perk: "Snowy Mountains Acclimation", map: 11 };
  assert.equal(has(ITEM.hotDrink, HOT, snowy), 36000);
  assert.equal(has(ITEM.coolDrink, COOL, snowy), 18000);
});

const TONICS = [
  [ITEM.demondrug, DEMONDRUG, 3, FX.attack],
  [ITEM.megaDemondrug, DEMONDRUG, 5, FX.attack],
  [ITEM.armorskin, ARMORSKIN, 10, FX.defense],
  [ITEM.megaArmorskin, ARMORSKIN, 20, FX.defense],
] as const;

test("Demondrug, Armorskin and their Mega ones are shared at +2 only", () => {
  for (const [item, at, amount, kind] of TONICS) {
    const one = world({ level: 1 });
    assert.deepEqual(one.use(item), []);
    assert.equal(one.cpu.u8(ME + at), 0);
    const two = world({ level: 2 });
    assert.deepEqual(two.use(item), [["effect", kind]]);
    assert.equal(two.cpu.u8(ME + at), amount);
  }
});

test("a weaker tonic doesn't replace a stronger one", () => {
  const w = world();
  w.use(ITEM.megaDemondrug);
  w.use(ITEM.demondrug);
  assert.equal(w.cpu.u8(ME + DEMONDRUG), 5);
  w.use(ITEM.megaArmorskin);
  w.use(ITEM.armorskin);
  assert.equal(w.cpu.u8(ME + ARMORSKIN), 20);
});

test("with defense down, an Armorskin only clears it, and a Demondrug leaves it", () => {
  const w = world();
  w.cpu.setU16(ME + DEFENSE_DOWN, 300);
  w.use(ITEM.demondrug);
  assert.equal(w.cpu.u16(ME + DEFENSE_DOWN), 300);
  assert.equal(w.cpu.u8(ME + DEMONDRUG), 3);
  w.use(ITEM.armorskin);
  assert.equal(w.cpu.u16(ME + DEFENSE_DOWN), 0);
  assert.equal(w.cpu.u8(ME + ARMORSKIN), 0);
});

test("what the game shares already, and what isn't shared, is left to it", () => {
  const w = world();
  for (const item of [
    0x0b,
    0xa3,
    0xba,
    0xbb,
    0x25,
    ITEM.potion,
    ITEM.maxPotion,
    ITEM.ancientPotion,
  ]) {
    assert.deepEqual(w.use(item), [], `item ${item}`);
  }
});

test("no share without Wide Area, in another area, down, for the user, or with no unit", () => {
  const cases: ((w: ReturnType<typeof world>) => void)[] = [
    (w) => w.cpu.setU16(USER + AREA, 8),
    (w) => w.cpu.setU16(ME + HP, 0),
    (w) => w.cpu.setU16(ME + HP, 0xffff),
    (w) => w.cpu.setU8(SAVE + 0x28, 2), // the user is the hunter here
    (w) => w.cpu.setU8(SAVE + 0x28, 6), // past the units
    (w) => w.cpu.setU32(UNITS_AT + 0xc + 4, 0),
    (w) => w.cpu.setU32(UNITS_GLOBAL, 0),
  ];
  for (const [k, change] of cases.entries()) {
    const w = world();
    change(w);
    assert.deepEqual(w.use(ITEM.megaPotion), [], `case ${k}`);
  }
  assert.deepEqual(world({ level: 0 }).use(ITEM.megaPotion), []);
});

test("another call through hook 8 isn't the receiver's", () => {
  const w = world({ before: 1 });
  assert.deepEqual(w.use(ITEM.megaPotion, { call: 0 }), []);
  assert.equal(w.use(ITEM.megaPotion, { call: 1 }).length, 2);
});

test("on with its option, on a disc that plays online", () => {
  const on = (share: boolean, online: boolean) =>
    wideArea.on?.({ "hunter.wideArea": share, "online.play": online } as never);
  assert.equal(on(true, true), true);
  assert.equal(on(false, true), false);
  assert.equal(on(true, false), false);
});

// The finder, on a game_task with only what it reads.
const FLEX = 0x09aa4a08;
const jal = (to: number) => ((0x03 << 26) | ((to >>> 2) & 0x3ffffff)) >>> 0;
const TARGETS: Record<keyof typeof ROUTINES, number> = {
  rf_wide_duration: DURATION,
  rf_wide_skill: SKILL,
  rf_wide_heal: HEAL,
  rf_wide_cure: CURE,
  rf_wide_effect: EFFECT,
  rf_wide_kitchen: KITCHEN,
  rf_wide_notice: NOTICE,
};
type Name = keyof typeof ROUTINES;
const parts = (): [number, number[]][] => [
  [FLEX, FLEX_WORDS],
  [CALL - 4, [0x02202021, jal(USE), 0]],
  [USE + UNITS[0], [0x3c0209a5]],
  [USE + UNITS[1], [0x8c44f0c4]],
  [USE + HUD[0], [0x3c02089d]],
  [USE + HUD[1], [0x8c44bbec]],
  ...(Object.keys(ROUTINES) as Name[]).map((name): [number, number[]] => [
    USE + ROUTINES[name][0],
    [jal(TARGETS[name]), ROUTINES[name][1]],
  ]),
];
const find = (p: [number, number[]][]) =>
  findWideArea(overlayWith(0x09a5f200, p, { size: 0x50000 }));

test("the finder reads the call, the routines and the units", () => {
  const found = find(parts());
  assert.ok(typeof found !== "string", String(found));
  assert.equal(found.call.call, CALL);
  assert.equal(found.call.target, USE);
  assert.equal(found.call.site, "rf_wide_site");
  assert.deepEqual(found.externs, {
    ...TARGETS,
    rf_wide_units: UNITS_GLOBAL,
    rf_wide_hud: HUD_GLOBAL,
  });
});

test("the finder refuses code that differs anywhere it reads", () => {
  const no = "this game's item effects don't match";
  assert.equal(find([]), no);
  const changed = (index: number, words: number[]) =>
    find(parts().map((p, k) => (k === index ? [p[0], words] : p)));
  assert.equal(
    changed(
      0,
      FLEX_WORDS.map((w, k) => (k === 25 ? 0 : w)),
    ),
    no,
    "no call in the flex",
  );
  assert.equal(changed(1, [0x02202021, 0, 0]), no, "no other caller");
  assert.equal(changed(1, [0x02002021, jal(USE), 0]), no, "another hunter's register");
  assert.equal(find([...parts(), [CALL + 0x40, [0x02202021, jal(USE), 0]]]), no, "a third caller");
  assert.equal(changed(2, [0x3c0309a5]), no, "the global's lui");
  assert.equal(changed(3, [0x8c45f0c4]), no, "the global's lw");
  assert.equal(changed(4, [0x3c03089d]), no, "the HUD's lui");
  assert.equal(changed(5, [0x8c45bbec]), no, "the HUD's lw");
  for (const [k, name] of (Object.keys(ROUTINES) as Name[]).entries()) {
    assert.equal(changed(6 + k, [0, ROUTINES[name][1]]), no, `${name}: no call`);
    assert.equal(changed(6 + k, [jal(TARGETS[name]), 0]), no, `${name}: its delay slot`);
  }
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the item effects are found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = findWideArea(game.gameTask);
    assert.ok(typeof found !== "string", String(found));
    if (region === "EU") {
      assert.equal(found.call.call, CALL);
      assert.equal(found.call.target, USE);
      assert.deepEqual(found.externs, {
        ...TARGETS,
        rf_wide_units: UNITS_GLOBAL,
        rf_wide_hud: HUD_GLOBAL,
      });
    }
  });
}
