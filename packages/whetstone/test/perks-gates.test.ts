import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { pathTo, perkIndex, perkSaveBit, retiredPerk } from "./perks-route.js";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { PERKS_NPC, perksObjects } from "../src/patches/perks.js";
import { prepareGates } from "../src/patches/perks-gates.js";
import { BUTTON, HUD, SAVE, VADDR, bootBlob, elfWith } from "./game.js";
import { saved } from "./save-data.js";

const PAD_READ = 0x0890e120;
const REWARD_ROLL = 0x0886f894;
const CTRL = 0x09fff000;
const PRINTER = 0x09b00000;
const PAD = 0x09b01000;
const SOUNDS = 0x09b02000;
const TALK = 0x09b0ffc0;
const HUNTER = 0x09b30000;
const QUEST = 0x09b20000;
const HEADER = 0x09b21000;
/** EU's addresses (src/patches/perks.ts on the EU disc). */
const EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: FIRST_CALL_SITE,
  rf_chat_talk: 0x09a95b70,
  rf_town_hud: 0x089cbbec,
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
  rf_gates_cleared: 0x0884fe80,
  rf_perks_gates: 1,
};
const TALK_CALL = 0x09a7af38;
const MAP_CALL = 0x08843260;
const HAS_MAP = 0x08844654;
const HAS_SKILL = 0x088d6a1c;
const NERVE_CALLS = [
  0x09a6c1fc, 0x09a6c250, 0x09a6bf30, 0x09a6bec4, 0x09a6bee0, 0x09a6bf64, 0x09a6c3d0,
];
const GUILD_POINTS = SAVE + 0x696ec;
/** `struct rf_save_data` (`blob/rf.h`): the perks, then the gates' counters. */
const PERKS = saved("perks");
const GATE_AREA = saved("gate_area");
const GATE_NAKED = saved("gate_naked");
const GATE_KEYQUEST = saved("gate_keyquest");
const CAPTURED = SAVE + 0x44cc;
const SLAIN = SAVE + 0x46e8;
const ITEM_BOX = SAVE + 0x3428;
const ARMOR = SAVE + 0x4cc;

const NAMES = [
  ...readFileSync(new URL("../blob/perks-chart.h", import.meta.url), "utf8").matchAll(
    /^ {4}\{"([^"]+)"/gm,
  ),
].map((m) => m[1]!);
const at = (name: string) => {
  const k = NAMES.indexOf(name);
  assert.ok(k > 0, name);
  return k;
};
const CROSS = BUTTON.cross;
const TRIANGLE = BUTTON.triangle;
const AT_EASE = saved("at_ease");

/** A Hall whose cleared-quest answer comes from `cleared`, and the reward hook's stub. */
function hall({ gates = true, board = false, vitals = false, sprint = false, loaded = true } = {}) {
  const g = bootBlob({
    objects: perksObjects(),
    externs: {
      ...EXTERNS,
      rf_perks_board: board ? 2 : 1,
      rf_perks_gates: gates ? 1 : 0,
      rf_perks_vitals: vitals ? 1 : 0,
      rf_perks_sprint: sprint ? 1 : 0,
    },
    hooks: {
      originals: [
        { hook: HOOK.pad, target: PAD_READ },
        { hook: HOOK.rewards, target: REWARD_ROLL },
      ],
      calls: [
        { call: TALK_CALL, target: EXTERNS.rf_chat_talk },
        { call: MAP_CALL, target: HAS_MAP },
        ...NERVE_CALLS.map((call) => ({ call, target: HAS_SKILL })),
      ],
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  cpu.native.set(PAD_READ, () => 1);
  cpu.native.set(REWARD_ROLL, () => 0);
  const cleared = new Set<number>();
  cpu.native.set(EXTERNS.rf_gates_cleared, () => (cleared.has(arg(1)) ? 1 : 0));

  const npc = PERKS_NPC;
  cpu.native.set(EXTERNS.rf_chat_talk, () => {
    assert.equal(arg(0), TALK);
    if (cpu.u8(TALK + 0x39) === 0) {
      cpu.setU8(TALK + 0x39, 1);
      cpu.setU8(TALK + 0x3b, npc);
    }
    return 2;
  });
  cpu.native.set(HAS_MAP, () => 0);
  cpu.native.set(HAS_SKILL, () => 0);
  cpu.native.set(EXTERNS.rf_show_message, () => 0);
  cpu.native.set(EXTERNS.rf_window, () => 0);
  cpu.native.set(EXTERNS.rf_fill, () => 0);
  cpu.native.set(EXTERNS.rf_item_icon, () => 0);
  const lines: string[] = [];
  cpu.native.set(EXTERNS.rf_print, () => {
    const text = cpu.string(arg(4));
    if (!text.startsWith("~C01")) lines.push(text); // not the drop shadow's pass
    return 0;
  });
  cpu.native.set(EXTERNS.rf_sound, () => 0);
  cpu.setU32(EXTERNS.rf_town_hud, HUD);
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU32(EXTERNS.rf_pad, PAD);
  cpu.setU32(EXTERNS.rf_sound_object, SOUNDS);
  cpu.setU8(HUD + 0x534, 11);
  cpu.setU8(PRINTER + 0x12c, 12);
  cpu.setU32(GUILD_POINTS, 500000);
  cpu.setU32(HUNTER + 0x2f4, 0);
  if (loaded) g.init(0, SAVE);
  // The fog of war has lifted from every region (blob/rf.h, regions_seen).
  cpu.setU16(saved("regions_seen"), 0xffff);

  const frame = (buttons = 0) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.setU16(CTRL + 8, 0x8080); // the stick at rest
    cpu.call(hooks.stubs[0]!, [CTRL]);
    lines.length = 0;
    return cpu.call(hooks.calls[0]!, [TALK]) >>> 0;
  };
  const open = () => {
    cpu.setU8(TALK + 0x39, 0);
    assert.equal(frame(), 2);
    return frame();
  };
  const press = (buttons: number) => {
    const v0 = frame(buttons);
    if (v0 === 2) frame();
    return v0;
  };
  const shown = () =>
    lines.map((l) => Buffer.from(l.replace(/~[CB]\d\d/g, ""), "latin1").toString("utf8"));
  const chosen = () => shown().at(-4);
  const go = (path: number[]) => {
    for (const button of path) press(button);
  };
  /** A clear: the reward hook on a quest whose header is written here. */
  const reward = ({ id, map, type = 0 }: { id: number; map: number; type?: number }) => {
    cpu.setU32(QUEST + 0x68, HEADER);
    cpu.setU32(HEADER, type);
    cpu.setU16(HEADER + 0x18, id);
    cpu.setU8(HEADER + 0x1c, map);
    return cpu.call(hooks.stubs[1]!, [QUEST]) >>> 0;
  };
  /** What a hunt's extra asks (`blob/rf.h`). */
  const owned = () => cpu.call(g.symbol("rf_perks_owned"), []) >>> 0;
  const progress = () => cpu.call(g.symbol("rf_perks_progress"), []) >>> 0;
  return {
    cpu,
    cleared,
    owned,
    progress,
    open,
    press,
    go,
    reward,
    shown,
    chosen,
    raw: () => [...lines],
  };
}

/** Layers' colours: the gate chips draw their met ones in white (~C00), unmet in red (~C02). */
const chip = (h: ReturnType<typeof hall>, row = -3) => h.raw().at(row) ?? "";

test("prepareGates finds the cleared-quest test, and rejects one that doesn't read 0x4428", () => {
  const vaddr = VADDR;
  const offset = 0x100;
  const make = (lw: number) => {
    // The words as the signature has them, with the one immediate that matters.
    const words = [
      0x27bdfff0,
      0xafbf000c,
      0xafb00008,
      0x0c000000,
      0x00808021,
      0x304300ff,
      0x3402ffff,
      0x50620000,
      0x00001021,
      0x7c627940,
      0x00021080,
      0x00501021,
      lw,
    ];
    return elfWith([[vaddr, words]], { offset, size: 0x1000 });
  };
  const found = prepareGates(make(0x8c444428));
  if (typeof found === "string") assert.fail(found);
  assert.equal(found.externs.rf_gates_cleared, vaddr);
  assert.equal(found.externs.rf_perks_gates, 1);
  assert.equal(typeof prepareGates(make(0x8c444428 & 0xffff0000)), "string");
});

test("G_HR is the game's Hunter Rank, and is off when the gates' code isn't found", () => {
  const h = hall();
  h.open();
  h.press(CROSS);
  h.go(pathTo("Demolitionist")); // HR 5
  assert.equal(h.chosen(), "Demolitionist");
  assert.match(chip(h), /^~C02HR 5 /, "HR 1: the rank's gate isn't met");
  for (const id of [1104, 1201, 1218, 2120]) h.cleared.add(id);
  h.press(0);
  assert.match(chip(h), /^~C00HR 5 /, "four urgents: HR 5");

  const off = hall({ gates: false });
  for (const id of [1104, 1201, 1218, 2120]) off.cleared.add(id);
  off.open();
  off.press(CROSS);
  off.go(pathTo("Demolitionist"));
  assert.match(chip(off), /^~C02HR 5 /, "no gates' code: nothing counts");
});

test("At Ease is bought into its own save byte, past the perks' bits, and refunded", () => {
  const h = hall({ vitals: true });
  const sprinter = at("Sprinter");
  const bit = perkSaveBit(sprinter);
  h.cpu.setU32(bit.at, bit.mask);
  for (const id of [1104, 1201, 1218, 2120]) h.cleared.add(id);
  h.open();
  h.press(CROSS);
  h.go(pathTo("At Ease"));
  assert.equal(h.chosen(), "At Ease");
  const perks = () => Array.from({ length: 8 }, (_, w) => h.cpu.u32(PERKS + w * 4));
  const before = perks();
  h.press(CROSS);
  assert.equal(h.cpu.u8(AT_EASE), 1);
  assert.equal(h.cpu.u32(GUILD_POINTS) - h.cpu.u32(saved("points_spent")), 440000);
  assert.equal(h.cpu.u32(GUILD_POINTS), 500000, "the game's count isn't spent");
  assert.deepEqual(perks(), before);
  assert.equal(h.cpu.u16(GATE_AREA), 0, "nothing written past perks[8]");
  h.press(TRIANGLE);
  assert.equal(h.cpu.u8(AT_EASE), 0);
  assert.equal(h.cpu.u32(GUILD_POINTS), 500000);
  assert.equal(h.cpu.u32(saved("points_spent")), 0);
});

test("Sprint is bought straight from the Guild Hall into its save bit, and refunded", () => {
  const h = hall({ vitals: true, sprint: true });
  const bit = perkSaveBit(at("Sprint"));
  h.open();
  h.press(CROSS);
  h.go(pathTo("Sprint"));
  assert.equal(h.chosen(), "Sprint");
  assert.equal(h.cpu.u32(bit.at) & bit.mask, 0);
  h.press(CROSS);
  assert.equal(h.cpu.u32(bit.at) & bit.mask, bit.mask);
  assert.equal(h.cpu.u32(saved("points_spent")), 1000);
  h.press(TRIANGLE);
  assert.equal(h.cpu.u32(bit.at) & bit.mask, 0);
  assert.equal(h.cpu.u32(saved("points_spent")), 0);

  // Without either the dash call or vitals externs, Sprint isn't for sale.
  const off = hall({ vitals: true, sprint: false });
  off.open();
  off.press(CROSS);
  off.go(pathTo("Sprint"));
  assert.equal(off.chosen(), "Sprint");
  off.press(CROSS);
  assert.equal(off.cpu.u32(bit.at) & bit.mask, 0);
});

test("G_VILLAGE is each star's key quests, found from the Village urgents", () => {
  const h = hall();
  h.open();
  h.press(CROSS);
  h.go(pathTo("Drill Sergeant")); // Village 3★
  assert.equal(h.chosen(), "Drill Sergeant");
  assert.match(h.shown().at(-3)!, /Comrade level 0\/5    3  /);
  assert.match(chip(h), /~C02  3  /, "the 3★ gate isn't met yet");
  h.cleared.add(10203);
  h.press(0);
  assert.match(chip(h), /~C00  3  /, "the 3★ urgent cleared its key quests");
  h.cleared.add(10302);
  h.press(0);
  assert.match(chip(h), /~C00  3  /);
});

test("hunts are the save's lifetime captures plus kills for a monster and its variants", () => {
  const h = hall();
  // Bulldrome (68): 14 hunts, then one more kill.
  h.cpu.setU16(CAPTURED + 68 * 2, 5);
  h.cpu.setU16(SLAIN + 68 * 2, 9);
  h.open();
  h.press(CROSS);
  h.go(pathTo("Truffle Snout")); // Hunted 15
  assert.equal(h.chosen(), "Truffle Snout");
  assert.match(h.shown().at(-3)!, /^Hunted 14\/15  /);
  h.cpu.setU16(SLAIN + 68 * 2, 10);
  h.press(0);
  assert.match(h.shown().at(-3)!, /^Hunted 15\/15  /);
});

test("CT_CAPTURED sums every species' captures", () => {
  const h = hall();
  h.cpu.setU16(CAPTURED + 1 * 2, 7);
  h.cpu.setU16(CAPTURED + 37 * 2, 8);
  h.cpu.setU16(CAPTURED + 49 * 2, 5);
  h.open();
  h.press(CROSS);
  h.go(pathTo("Quick Trapper")); // Captured 20
  assert.equal(h.chosen(), "Quick Trapper");
  assert.match(h.shown().at(-3)!, /^Captured 20\/20  /);
});

test("RF_HOOK_REWARDS counts area clears, key quests and unarmored clears once", () => {
  const h = hall();
  // Guild 2★ in Forest and Hills, key quest, with armor on.
  h.cpu.setU16(ARMOR + 2, 372);
  h.reward({ id: 1004, map: 2, type: 1 << 26 });
  assert.equal(h.cpu.u16(GATE_AREA + 0 * 2), 1);
  assert.equal(h.cpu.u16(GATE_KEYQUEST), 1);
  assert.equal(h.cpu.u16(GATE_NAKED), 0);
  // Village in Snowy Mountains, no key quest, no armor.
  h.cpu.setU16(ARMOR + 2, 0);
  h.reward({ id: 10004, map: 21 });
  assert.equal(h.cpu.u16(GATE_AREA + 5 * 2), 1);
  assert.equal(h.cpu.u16(GATE_KEYQUEST), 1);
  assert.equal(h.cpu.u16(GATE_NAKED), 1);
  // Treasure and event quests are not the chart's boards (and armor is on).
  h.cpu.setU16(ARMOR + 2, 372);
  h.reward({ id: 4001, map: 3 });
  h.reward({ id: 60010, map: 3 });
  assert.equal(h.cpu.u16(GATE_AREA + 1 * 2), 0);
  // A 5★ urgent finishes Village 5★, and the panel says so.
  h.cleared.add(10401);
  h.open();
  h.press(CROSS);
  h.go(pathTo("Light Feet"));
  assert.equal(h.chosen(), "Light Feet");
  assert.match(h.shown().at(-3)!, /^Unarmored 1\/5  /);
});

test("G_DEPOSIT reads the real Item Box off the board", () => {
  const h = hall();
  // 120 Paintballs in the Item Box, and HR 4 (four urgents).
  h.cpu.setU16(ITEM_BOX, 64);
  h.cpu.setU16(ITEM_BOX + 2, 120);
  for (const id of [1104, 1201, 1218, 2120]) h.cleared.add(id);
  h.open();
  h.press(CROSS);
  h.go(pathTo("Lasting Paint")); // HR 4, 99 Paintballs
  assert.equal(h.chosen(), "Lasting Paint");
  assert.match(h.shown().at(-3)!, /120\/99/);
});

test("the Apothecary's gates read drinks and heals taken", () => {
  const h = hall();
  const drinks = saved("gate_drinks");
  const heals = saved("gate_heals");
  h.cpu.setU16(drinks, 39);
  h.cpu.setU16(heals, 100);
  h.open();
  h.press(CROSS);
  h.go(pathTo("Quick Swig"));
  assert.equal(h.chosen(), "Quick Swig");
  assert.match(chip(h), /^~C02Drinks taken 39\/40 /, "one short: unmet");
  h.go(pathTo("Quick Potions", { from: perkIndex("Quick Swig") }));
  assert.equal(h.chosen(), "Quick Potions");
  assert.match(chip(h), /^~C00Heals taken 100\/100 /, "met");
});

/** `rf_perks_progress`: Hunter Rank, and the village stars above it. */
const ranks = (hr: number, stars: number) => hr | (stars << 4);

test("a hunt's progress is Hunter Rank and village stars, from each urgent alone", () => {
  const h = hall();
  assert.equal(h.progress(), ranks(1, 1), "no urgent cleared");
  const only = (id: number) => {
    h.cleared.clear();
    h.cleared.add(id);
    return h.progress();
  };
  const guild = [1104, 1201, 1218, 2120, 2201, 3009, 3103, 3228];
  guild.forEach((id, k) => assert.equal(only(id), ranks(k + 2, 1), `urgent ${id}`));
  const village = [
    [10104, 2],
    [10203, 3],
    [10302, 4],
    [10401, 5],
    [10501, 6],
    [10509, 6],
    [11005, 7],
    [11107, 8],
    [11201, 9],
    [11225, 9],
    [11226, 9],
  ] as const;
  for (const [id, stars] of village) assert.equal(only(id), ranks(1, stars), `urgent ${id}`);
  for (const id of [...guild, ...village.map(([id]) => id)]) h.cleared.add(id);
  assert.equal(h.progress(), ranks(9, 9), "the highest");
});

test("a hunt's progress is unknown without the gates' code or a save", () => {
  const off = hall({ gates: false });
  off.cleared.add(3228);
  assert.equal(off.progress(), 0);
  const early = hall({ loaded: false });
  assert.equal(early.progress(), 0);
  assert.equal(early.owned(), 0);
});

test("a hunt's perks owned counts every perk, wherever its bit is, and not the root", () => {
  const h = hall();
  assert.equal(h.owned(), 0);
  const bit = perkSaveBit(at("Sprinter"));
  h.cpu.setU32(bit.at, bit.mask);
  assert.equal(h.owned(), 1);
  // Those kept outside `perks[]`, one in each field.
  const fields = [
    "felyne_perks",
    "poogie_perks",
    "starter_perks",
    "pouch_perks",
    "stun_perks",
    "uncharted_perks",
    "at_ease",
    "mithridatism",
    "victory_spoils",
  ] as const;
  fields.forEach((field, k) => {
    h.cpu.setU8(saved(field), 1);
    assert.equal(h.owned(), k + 2, field);
  });
});

test("a hunt's perks owned is every perk on sale with every bit set, and fits 9 bits", () => {
  const h = hall();
  // Every field a perk's bit can be in, its whole width (`struct rf_save_data`, blob/rf.h).
  const widths = {
    perks: 32,
    perks_more: 16,
    felyne_perks: 4,
    starter_perks: 2,
    poogie_perks: 1,
    pouch_perks: 1,
    stun_perks: 1,
    uncharted_perks: 1,
    at_ease: 1,
    mithridatism: 1,
    victory_spoils: 1,
  };
  for (const [field, bytes] of Object.entries(widths)) {
    for (let k = 0; k < bytes; k++) h.cpu.setU8(saved(field) + k, 0xff);
  }
  const chart = readFileSync(new URL("../blob/perks-chart.h", import.meta.url), "utf8");
  const count = Number(/#define PERKS (\d+)/.exec(chart)![1]);
  const places = Array.from({ length: count }, (_, k) => k).filter((k) => k && !retiredPerk(k));
  assert.equal(h.owned(), places.length);
  assert.ok(places.length <= 511, String(places.length));
});
