import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { SAVE, bootBlob } from "./game.js";
import { PERKS_OFF } from "./perks-externs.js";
import { BIT_OF } from "./perks-route.js";
import { saved } from "./save-data.js";

const STEP_GAME = 0x08910300;
const HUD_UPDATE = 0x08910400;
const HUNTER = 0x09b70000;
const OTHER_HUNTER = 0x09b78000;
const MANAGER_GLOBAL = 0x09c121b0;
const MANAGER = 0x09c20000;
const UNITS_GLOBAL = 0x09c121c0;
const UNITS = 0x09c30000;
const MONSTER = 0x09b30000;
const BULLFANGO_UNIT = 0x09b40000;
const CHUNKS = 0x09bb89b0;
/** The quest's step, the call Cat Overboard and Herd Breaker take. */
const STEP_CALL = 0x09aab000;

const BULLDROME = 68;
const BULLFANGO = 5;
const RATHALOS = 11;

const GUILD_POINTS = SAVE + 0x696ec;
const PERKS = saved("perks");
const ISLAND = saved("bulldrome_island");
/** `struct rf_save_data`'s magic (`RF_SAVE_DATA_MAGIC`): a save Whetstone has seen, kept on load. */
const MAGIC = saved("magic");
const SPENT = saved("points_spent");
const COUNTED = saved("points_counted");

const NAMES = [
  ...readFileSync(new URL("../blob/perks-chart.h", import.meta.url), "utf8").matchAll(
    /^ {4}\{"([^"]+)"/gm,
  ),
].map((m) => m[1]!);
/** Each perk's price, by its place in the chart... */
const PRICES = [
  ...readFileSync(new URL("../blob/perks-chart.h", import.meta.url), "utf8").matchAll(
    /^ {4}\{"[^"]+", "(?:[^"\\]|\\.)*", -?\d+, -?\d+, -?\d+, -?\d+, \w+, \d+, (\d+)/gm,
  ),
].map((m) => Number(m[1]));
/** ...and by its save bit. */
const COSTS: number[] = [];
BIT_OF.forEach((b, k) => (COSTS[b] = PRICES[k]!));
const at = (name: string) => {
  const k = NAMES.indexOf(name);
  assert.ok(k > 0, name);
  return k;
};

/** The perks on a quest: Bulldrome in the monster manager's slot 0, a Bullfango in slot 1. */
function quest({
  vitals = 1,
  fling = true,
  island = 1,
  perks = [] as number[],
  points = 0,
  spent = undefined as number | undefined,
} = {}) {
  const g = bootBlob({
    objects: perksObjects(),
    externs: {
      ...PERKS_OFF,
      rf_perks_site: FIRST_CALL_SITE + 100,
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
      rf_perks_vitals: vitals,
      rf_perks_vitals_monsters: MANAGER_GLOBAL,
      rf_perks_vitals_em_chunks: CHUNKS,
      ...(fling ? { rf_felyne_units: UNITS_GLOBAL, rf_felyne_step: STEP_GAME } : {}),
    },
    hooks: {
      originals: [{ hook: HOOK.questFrame, target: HUD_UPDATE }],
      calls: [{ call: STEP_CALL, target: STEP_GAME }],
    },
    stubs: [HUD_UPDATE],
  });
  const { cpu } = g;
  const hooks = g.hooks!;

  let reactionSeen = -1;
  cpu.native.set(STEP_GAME, () => {
    reactionSeen = cpu.u16(HUNTER + 0x3ca);
    return 0;
  });
  cpu.native.set(HUD_UPDATE, () => 0);

  // The monsters and the hunter.
  cpu.setU32(MANAGER_GLOBAL, MANAGER);
  cpu.setU32(MANAGER + 0x1220, MONSTER);
  cpu.setU32(MANAGER + 0x1224, BULLFANGO_UNIT);
  cpu.setU8(MONSTER + 0x1e8, BULLDROME);
  cpu.setU16(MONSTER + 0x2e4, 1000);
  cpu.setU8(BULLFANGO_UNIT + 0x1e8, BULLFANGO);
  cpu.setU32(UNITS_GLOBAL, UNITS);
  cpu.setU32(UNITS + 0xc, HUNTER);

  // The save as it was before the island changed: its bits, Guild Points and migration byte.
  cpu.setU32(MAGIC, 0x31534652);
  for (const k of perks)
    cpu.setU32(PERKS + (k >> 5) * 4, cpu.u32(PERKS + (k >> 5) * 4) | (1 << (k & 31)));
  cpu.setU32(GUILD_POINTS, points);
  cpu.setU8(ISLAND, island);
  if (spent !== undefined) (cpu.setU32(SPENT, spent), cpu.setU8(COUNTED, 1));
  g.init();

  const own = (...names: string[]) => {
    for (const name of names) {
      const k = BIT_OF[at(name)]!;
      cpu.setU32(PERKS + (k >> 5) * 4, cpu.u32(PERKS + (k >> 5) * 4) | (1 << (k & 31)));
    }
  };
  const bit = (k: number) => (cpu.u32(PERKS + (k >> 5) * 4) >>> (k & 31)) & 1;
  const frame = () => cpu.call(hooks.stubs[0]!, [0x09a04ba0]);
  /** A hit on the hunter from `by` with `reaction`, then the quest's step: the reaction it saw. */
  const hit = (by = BULLFANGO_UNIT, reaction = 3, landed = 2) => {
    cpu.setU8(HUNTER + 0x285, landed);
    cpu.setU32(HUNTER + 0x2f4, by);
    cpu.setU16(HUNTER + 0x3ca, reaction);
    reactionSeen = -1;
    cpu.call(hooks.calls[0]!, [0]);
    return reactionSeen;
  };
  const limp = (on: boolean, { priority = 0x80, call = 1, hp = 1000 } = {}) => {
    cpu.setU8(MONSTER + 0x546, on ? 1 : 0);
    cpu.setU8(MONSTER + 0x53d, priority);
    cpu.setU8(MONSTER + 0x544, call);
    cpu.setU16(MONSTER + 0x2e4, hp);
  };
  const move = () => ({ call: cpu.u8(MONSTER + 0x544), priority: cpu.u8(MONSTER + 0x53d) });
  return { cpu, g, own, bit, frame, hit, limp, move };
}

const OLD = [750, 1500, 2500, 7350, 2500, 3650, 5000];

test("an old save's Bulldrome perks are refunded at their price and cleared, once", () => {
  const q = quest({ island: 0, perks: [7, 9, 10, 13], points: 100 });
  assert.equal(q.cpu.u32(GUILD_POINTS), 100 + OLD[0]! + OLD[2]! + OLD[3]! + OLD[6]!);
  for (let k = 7; k < 14; k++) assert.equal(q.bit(k), 0, `place ${k} cleared`);
  assert.equal(q.cpu.u8(ISLAND), 1);
  // Bought afresh, then loaded again: kept, and nothing more is paid.
  q.own("Bulldrome Stand");
  q.g.init();
  assert.equal(q.bit(7), 1);
  assert.equal(q.cpu.u32(GUILD_POINTS), 100 + OLD[0]! + OLD[2]! + OLD[3]! + OLD[6]!);
});

test("an old save with none of the old perks only marks the island done", () => {
  const q = quest({ island: 0, perks: [14, 21], points: 100 });
  // What the two owned perks cost goes back on the game's count, as spent (perks.c, count_points).
  assert.equal(q.cpu.u32(SPENT), COSTS[14]! + COSTS[21]!);
  assert.equal(q.cpu.u32(GUILD_POINTS), 100 + COSTS[14]! + COSTS[21]!);
  assert.equal(q.bit(14), 1, "Cephadrome's first perk after it kept");
  assert.equal(q.bit(21), 1, "Daimyo's first perk kept");
  assert.equal(q.cpu.u8(ISLAND), 1);
});

test("a save past the change keeps its Bulldrome perks", () => {
  const q = quest({ island: 1, perks: [7, 8, 9], points: 100 });
  const cost = COSTS[7]! + COSTS[8]! + COSTS[9]!;
  assert.equal(q.cpu.u32(GUILD_POINTS) - q.cpu.u32(SPENT), 100, "the balance as it was");
  assert.equal(q.cpu.u32(GUILD_POINTS), 100 + cost);
  assert.deepEqual([7, 8, 9].map(q.bit), [1, 1, 1]);
});

test("an old save's owned perks go back on the game's count once, as spent", () => {
  // A save from before the spent count: Bulldrome Stand (7) bought, its price taken off the count.
  const q = quest({ island: 1, perks: [14, 7], points: 15000 - COSTS[14]! - COSTS[7]! });
  assert.equal(q.cpu.u8(COUNTED), 1);
  assert.equal(q.cpu.u32(GUILD_POINTS), 15000, "the Village board's elder dragons are back");
  assert.equal(q.cpu.u32(SPENT), COSTS[14]! + COSTS[7]!);
  // Loaded again, or with another perk owned since: counted already, nothing changes.
  q.own("Bulldrome Stand");
  q.g.init();
  assert.equal(q.cpu.u32(GUILD_POINTS), 15000);
  assert.equal(q.cpu.u32(SPENT), COSTS[14]! + COSTS[7]!);
});

test("a save with no perks owned is counted with nothing spent", () => {
  const q = quest({ island: 1, perks: [], points: 2500 });
  assert.equal(q.cpu.u8(COUNTED), 1);
  assert.equal(q.cpu.u32(SPENT), 0);
  assert.equal(q.cpu.u32(GUILD_POINTS), 2500);
});

test("an old save's count stops at 99,999,999 Guild Points", () => {
  const q = quest({ island: 1, perks: [14], points: 99_999_998 });
  assert.equal(q.cpu.u32(GUILD_POINTS), 99_999_999);
  assert.equal(q.cpu.u32(SPENT), COSTS[14]!);
});

test("an old save's count doesn't wrap past the game's cap", () => {
  const q = quest({ island: 1, perks: [14], points: 0xffff_ffff });
  assert.equal(q.cpu.u32(GUILD_POINTS), 99_999_999);
  assert.equal(q.cpu.u32(SPENT), COSTS[14]!);
});

/** The Bestiary's keystone's and the Field Guides' save bits and prices, from before they went
 * (perks.c, gone_refund). */
const GONE = [
  [1, 500],
  [6, 5000],
  [35, 12500],
  [85, 50000],
  [129, 120000],
  [163, 200000],
] as const;

test("an old save's Bestiary keystone and Field Guides are refunded onto the game's count and cleared", () => {
  // Before the spent count, a perk's price came off the game's count.
  const q = quest({ perks: [1, 6, 129, 14], points: 1000 });
  assert.equal(q.cpu.u32(GUILD_POINTS), 1000 + 500 + 5000 + 120000 + COSTS[14]!);
  assert.equal(q.cpu.u32(SPENT), COSTS[14]!, "only Cephadrome's perk counted as spent");
  for (const [b] of GONE) assert.equal(q.bit(b), 0, `guide bit ${b} cleared`);
  assert.equal(q.bit(14), 1);
  q.g.init();
  assert.equal(q.cpu.u32(GUILD_POINTS), 1000 + 500 + 5000 + 120000 + COSTS[14]!, "paid once");
});

test("a counted save's gone perks come off what was spent", () => {
  const all = GONE.reduce((n, [, cost]) => n + cost, 0);
  const q = quest({
    perks: [...GONE.map(([b]) => b), 14],
    points: 500_000,
    spent: all + COSTS[14]!,
  });
  assert.equal(q.cpu.u32(GUILD_POINTS), 500_000, "the game's count as it was");
  assert.equal(q.cpu.u32(SPENT), COSTS[14]!, "the balance up by 388,000");
  for (const [b] of GONE) assert.equal(q.bit(b), 0);
});

test("a guide spent past what was counted pays the rest onto the game's count", () => {
  const q = quest({ perks: [163], points: 10, spent: 50_000 });
  assert.equal(q.cpu.u32(SPENT), 0);
  assert.equal(q.cpu.u32(GUILD_POINTS), 10 + 150_000);
});

test("Bulldrome Stand holds a limping Bulldrome's call to move on, and lets go after", () => {
  const q = quest();
  q.own("Bulldrome Stand");
  q.limp(true);
  q.frame();
  assert.deepEqual(q.move(), { call: 0, priority: 0xfe }, "held");
  q.cpu.setU8(MONSTER + 0x546, 0);
  q.frame();
  assert.equal(q.move().priority, 0, "the limp over: given back");
});

test("Bulldrome Stand leaves the call to the game unowned, unlimping, dead or for another species", () => {
  const unowned = quest();
  unowned.limp(true);
  unowned.frame();
  assert.deepEqual(unowned.move(), { call: 1, priority: 0x80 }, "unowned");

  const steady = quest();
  steady.own("Bulldrome Stand");
  steady.limp(false);
  steady.frame();
  assert.deepEqual(steady.move(), { call: 1, priority: 0x80 }, "not limping");

  const dead = quest();
  dead.own("Bulldrome Stand");
  dead.limp(true, { hp: 0 });
  dead.frame();
  assert.deepEqual(dead.move(), { call: 1, priority: 0x80 }, "dead");

  const other = quest();
  other.own("Bulldrome Stand");
  other.cpu.setU8(MONSTER + 0x1e8, RATHALOS);
  other.limp(true);
  other.frame();
  assert.deepEqual(other.move(), { call: 1, priority: 0x80 }, "Rathalos");

  const off = quest({ vitals: 0 });
  off.own("Bulldrome Stand");
  off.limp(true);
  off.frame();
  assert.deepEqual(off.move(), { call: 1, priority: 0x80 }, "no monster manager found");
});

test("Bulldrome Stand leaves Hunted's hold to Hunted, and an unowned Stand lets its own go", () => {
  const q = quest();
  q.own("Bulldrome Stand");
  q.limp(true, { priority: 0xff, call: 0 });
  q.frame();
  assert.equal(q.move().priority, 0xff, "Hunted's");
  q.limp(true, { priority: 0xfe, call: 0 });
  q.cpu.setU32(PERKS, 0);
  q.frame();
  assert.equal(q.move().priority, 0, "sold: given back");
});

test("Herd Breaker makes a Bullfango's knockback or knockdown a flinch", () => {
  const q = quest();
  q.own("Herd Breaker");
  for (const r of [2, 3, 4]) assert.equal(q.hit(BULLFANGO_UNIT, r), 1, `reaction ${r}`);
  for (const r of [0, 1, 5, 19, 22])
    assert.equal(q.hit(BULLFANGO_UNIT, r), r, `reaction ${r} kept`);
});

test("Herd Breaker leaves other hits, no hit, other calls and an unowned perk alone", () => {
  const q = quest();
  q.own("Herd Breaker");
  assert.equal(q.hit(MONSTER, 3), 3, "Bulldrome's charge");
  q.cpu.setU8(0x09b50000 + 0x1e8, BULLFANGO);
  assert.equal(q.hit(0x09b50000, 3), 3, "a Bullfango-typed unit not in the manager");
  assert.equal(q.hit(BULLFANGO_UNIT, 3, 0), 3, "no hit waiting");
  assert.equal(q.hit(0, 3), 3, "no attacker");

  const unowned = quest();
  assert.equal(unowned.hit(BULLFANGO_UNIT, 3), 3, "unowned");

  const nofling = quest({ fling: false });
  nofling.own("Herd Breaker");
  assert.equal(nofling.hit(BULLFANGO_UNIT, 3), 3, "the step wasn't found");

  const novitals = quest({ vitals: 0 });
  novitals.own("Herd Breaker");
  assert.equal(novitals.hit(BULLFANGO_UNIT, 3), 3, "the monster manager wasn't found");
});

test("Herd Breaker is the console's own hunter's, whatever their place in the party", () => {
  const q = quest();
  q.own("Herd Breaker");
  // Joined another's quest: the host is in slot 0, this console's hunter in slot 2.
  q.cpu.setU8(SAVE + 0x28, 2);
  q.cpu.setU32(UNITS + 0xc, OTHER_HUNTER);
  q.cpu.setU32(UNITS + 0xc + 8, HUNTER);
  q.cpu.setU8(OTHER_HUNTER + 0x285, 2);
  q.cpu.setU32(OTHER_HUNTER + 0x2f4, BULLFANGO_UNIT);
  q.cpu.setU16(OTHER_HUNTER + 0x3ca, 3);
  assert.equal(q.hit(BULLFANGO_UNIT, 3), 1, "their own");
  assert.equal(q.cpu.u16(OTHER_HUNTER + 0x3ca), 3, "the host's left alone");
  // No unit in their slot, and a place past the table.
  q.cpu.setU32(UNITS + 0xc + 8, 0);
  assert.equal(q.hit(BULLFANGO_UNIT, 3), 3, "no hunter there");
  q.cpu.setU8(SAVE + 0x28, 0xff);
  assert.equal(q.hit(BULLFANGO_UNIT, 3), 3, "no such place");
});
