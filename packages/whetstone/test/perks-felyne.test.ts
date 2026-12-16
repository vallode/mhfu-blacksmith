import assert from "node:assert/strict";
import { test } from "node:test";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { SAVE, bootBlob } from "./game.js";
import { PERKS_OFF } from "./perks-externs.js";
import { saved } from "./save-data.js";

const PERKS = saved("perks");
/** `struct rf_save_data` (`blob/rf.h`): the Felyne island's fields. */
const FELYNE_MOVED = saved("felyne_moved");
const FELYNE_CARRIED = saved("felyne_carried");
const GATE_MEALS = saved("gate_meals");
const FELYNE_PERKS = saved("felyne_perks");
/** The save's own fields: the chefs, the comrades and the meal eaten. */
const SAVE_CHEFS = SAVE + 0x696fc;
const SAVE_COMRADES = SAVE + 0x69bec;
const SAVE_EATEN = SAVE + 0x69936;
const RECORD_BYTES = 0x70;
/** The calls' game functions (EU): rand and has_skill. */
const RAND = 0x089a0000;
const HAS_SKILL = 0x088d6a1c;
/** The comrade and Kitchen calls' game functions, made up. */
const FETCH = 0x088a1000;
const ELEMENT = 0x088a2000;
const UPDATE = 0x088a3000;
const CLEAR = 0x088a4000;
const XP = 0x088a5000;
/**
 * The Felyne track's calls, in `blob/perks-felyne.c`'s order: the first part's
 * three, then the comrade's three and the Kitchen's two.
 */
const CALLS = [
  { call: 0x09c1dcd8, target: RAND },
  { call: 0x09a86ab0, target: HAS_SKILL },
  { call: 0x09a86cd8, target: HAS_SKILL },
  { call: 0x09a87500, target: FETCH },
  { call: 0x09a87a00, target: ELEMENT },
  { call: 0x09a87c00, target: UPDATE },
  { call: 0x09c1e000, target: CLEAR },
  { call: 0x09c1e400, target: XP },
];
const HUNTER = 0x09b30000;
/** The data the blob looks at, made up: the monster manager, chunks and the tables. */
const MONSTERS = 0x09c00000;
const CHUNKS = 0x09c08000;
const MENU = 0x09c09000;
const MENU_0 = 0x09c0e300;
const MENU_1 = 0x09c0e304;
const PANTRY = 0x09c0a000;
const GIFTS = 0x09c0b000;
const MEALS = 0x09c0c000;
const ROB = 0x09c0d000;
const WEAPON = 0x09c0e000;
const LEVEL_UP = 0x09c0e100;
const UNLOCK = 0x09c0e200;
const CTRL = 0x09fff000;
const PAD_READ = 0x0890e120;
/** A target comrade's field offsets (`blob/perks-felyne.c`). */
const CM_SKILLS = 0x11e0;
const CM_OWNER = 0x1214;
const CM_TARGET = 0x1218;
const CM_HITBOX = 0x121c;
const MANAGER = 0x09c10000;
const MONSTER = 0x09c20000;
const HITBOX = 0x09c30000;
const TABLES = 0x09c40000;
const ROWS = 0x09c50000;
const COMRADE = 0x09c60000;
/** The Felyne island's perks, by their bit in felyne_perks (`blob/perks-felyne.c`). */
const FELYNE = [
  "Kitchen Hand",
  "Comrade's Bell",
  "Comrade Attack Up",
  "Comrade Defense Up",
  "Sous Chef",
  "Head Chef",
  "Fast Learners",
  "Better BBQ",
  "Leftovers",
  "Full Pantry",
  "Banquet",
  "Drill Sergeant",
  "Sharp Claws",
  "Elemental Claws",
  "Element Attack Up",
  "Status Claws",
  "Abnormal Status Up",
  "Partner in Arms",
  "Thick Fur",
  "Hyperdrive",
  "Sticky Paws",
  "Cat Burglar",
  "Blast Paws",
  "Big Barrel",
  "Second Helpings",
  "Watchful Eye",
  "Second Comrade",
];

/**
 * The blob, its calls, and the game's own functions. `found` is the disc's
 * Felyne track; when it isn't, the comrade's and Kitchen's parts aren't either.
 */
function felyne({ found = true, init = true } = {}) {
  const data = {
    rf_felyne_rob_disc: Buffer.alloc(12 * 4),
    rf_kitchen_pantry_disc: Buffer.alloc(9),
    rf_kitchen_gifts_disc: Buffer.alloc(12 * 64),
    rf_kitchen_meals_disc: Buffer.alloc(5 * 28 * 6),
  };
  const g = bootBlob({
    objects: perksObjects(),
    externs: {
      ...PERKS_OFF,
      rf_perks_site: 0xffff,
      rf_perks_felyne_site: FIRST_CALL_SITE,
      rf_perks_felyne: found ? 1 : 0,
      rf_felyne_comrade: found ? 1 : 0,
      rf_felyne_kitchen: found ? 1 : 0,
      rf_felyne_rob: ROB,
      rf_felyne_weapon: WEAPON,
      rf_felyne_level_up: LEVEL_UP,
      rf_felyne_unlock: UNLOCK,
      rf_felyne_monsters: MONSTERS,
      rf_felyne_chunks: CHUNKS,
      rf_kitchen_menu: MENU,
      rf_kitchen_menu_0: MENU_0,
      rf_kitchen_menu_1: MENU_1,
      rf_kitchen_pantry: PANTRY,
      rf_kitchen_gifts: GIFTS,
      rf_kitchen_meals: MEALS,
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
    },
    data,
    hooks: {
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
      calls: CALLS,
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const arg = (k: number) => cpu.reg[k]! >>> 0;

  let rand = 0x1234;
  let randCalls = 0;
  cpu.native.set(RAND, () => {
    randCalls++;
    return rand;
  });
  let skill = 0;
  const skillArgs: number[] = [];
  let skillCalls = 0;
  cpu.native.set(HAS_SKILL, () => {
    skillCalls++;
    skillArgs.push(arg(5));
    assert.equal(arg(4), HUNTER);
    return skill;
  });
  let fetched = 0;
  let fetchCalls = 0;
  cpu.native.set(FETCH, () => {
    fetchCalls++;
    return fetched;
  });
  const elementCalls: { c: number; skills: number }[] = [];
  cpu.native.set(ELEMENT, () => {
    elementCalls.push({ c: arg(4), skills: cpu.u32(arg(4) + CM_SKILLS) });
    return 1;
  });
  let updateCallback: (() => void) | null = null;
  let updateCalls = 0;
  cpu.native.set(UPDATE, () => {
    updateCalls++;
    updateCallback?.();
    return 1;
  });
  let clearResult = 0;
  let clearCalls = 0;
  cpu.native.set(CLEAR, () => {
    clearCalls++;
    return clearResult;
  });
  const xpArgs: number[] = [];
  cpu.native.set(XP, () => {
    xpArgs.push(arg(6));
    return 0;
  });
  let levelUps = 0;
  let unlocks = 0;
  cpu.native.set(LEVEL_UP, () => {
    levelUps++;
    return 0;
  });
  cpu.native.set(UNLOCK, () => {
    unlocks++;
    return 0;
  });
  const weaponCalls: { hunter: number; kind: number }[] = [];
  let weaponAnswer = (_kind: number) => 0;
  cpu.native.set(WEAPON, () => {
    const hunter = arg(4);
    const kind = arg(5);
    weaponCalls.push({ hunter, kind });
    return weaponAnswer(kind);
  });
  cpu.native.set(PAD_READ, () => 1);

  if (init) g.init();
  /**
   * Owns the island's perks by their bit in felyne_perks. felyne_moved is set
   * first, so the old places' move doesn't run.
   */
  const own = (...names: string[]) => {
    cpu.setU8(FELYNE_MOVED, 1);
    for (const n of names) {
      const bit = FELYNE.indexOf(n);
      assert.ok(bit >= 0, n);
      cpu.setU32(FELYNE_PERKS, (cpu.u32(FELYNE_PERKS) | (1 << bit)) >>> 0);
    }
  };

  /** The meal roll's rand() call: what the hook answered. */
  const kitchen = () => cpu.call(hooks.calls[0]!, [0x08a631a0, 1]) >>> 0;
  /** A comrade's has_skill(owner, skill). */
  const hasSkill = (which = 0) =>
    cpu.call(hooks.calls[1 + which]!, [HUNTER, which ? 0xc1 : 0xc0]) >>> 0;
  /** The comrade's record fetch at its init. */
  const record = () => cpu.call(hooks.calls[3]!, [0x09b10000, 0, 0, 0]) >>> 0;
  /** The comrade's attack's element(comrade, &type, &value). */
  const element = (c: number, type: number, value: number) =>
    cpu.call(hooks.calls[4]!, [c, type, value, 0]) >>> 0;
  /** The post-quest comrade update. */
  const update = () => cpu.call(hooks.calls[5]!, [0x09b20000, 0, 0, 0]) >>> 0;
  /** The meal's clear at a quest's end. */
  const clear = () => cpu.call(hooks.calls[6]!, [0x09b20000, 0, 0, 0]) >>> 0;
  /** A working chef's meal XP. */
  const mealXp = (chef: number, amount: number) =>
    cpu.call(hooks.calls[7]!, [0x09b20000, chef, amount, 0]) >>> 0;
  /** A frame of the pad hook, which writes the Kitchen's tables. */
  const frame = (buttons = 0) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.setU16(CTRL + 8, 0x8080); // the stick at rest
    return cpu.call(hooks.stubs[0]!, [CTRL]) >>> 0;
  };

  return {
    cpu,
    own,
    kitchen,
    hasSkill,
    record,
    element,
    update,
    clear,
    mealXp,
    /** A meal at the Gathering Hall's table: the XP the chef gets for it (hall-meals.c). */
    hallMealXp: (chef: number, amount: number) =>
      cpu.call(g.symbol("rf_felyne_hall_meal_xp"), [chef, amount]) >>> 0,
    frame,
    rand: (value: number) => (rand = value),
    randCalls: () => randCalls,
    skill: (value: number) => (skill = value),
    skillCalls: () => skillCalls,
    skillArgs,
    callCount: () => hooks.calls.length,
    fetchResult: (value: number) => (fetched = value),
    fetchCalls: () => fetchCalls,
    elementCalls,
    weaponAnswer: (fn: (kind: number) => number) => (weaponAnswer = fn),
    weaponCalls,
    onUpdate: (fn: () => void) => (updateCallback = fn),
    updateCalls: () => updateCalls,
    clearResult: (value: number) => (clearResult = value),
    clearCalls: () => clearCalls,
    xpArgs,
    levelUps: () => levelUps,
    unlocks: () => unlocks,
    disc: {
      rob: g.symbol("rf_felyne_rob_disc"),
      pantry: g.symbol("rf_kitchen_pantry_disc"),
      gifts: g.symbol("rf_kitchen_gifts_disc"),
      meals: g.symbol("rf_kitchen_meals_disc"),
    },
    felynePerks: () => cpu.u32(FELYNE_PERKS),
    moved: () => cpu.u8(FELYNE_MOVED),
    carried: () => cpu.u8(FELYNE_CARRIED),
    gateMeals: () => cpu.u16(GATE_MEALS),
  };
}

/** The comrade's target and the chunk that says what part is weak to what. */
function foundTarget(f: ReturnType<typeof felyne>) {
  f.cpu.setU32(MONSTERS, MANAGER);
  f.cpu.setU32(MANAGER + 0x1220, MONSTER);
  f.cpu.setU16(MONSTER + 0x4ac, 7);
  f.cpu.setU8(MONSTER + 0x1e8, 5);
  f.cpu.setU8(MONSTER + 0x481, 0);
  const chunk = CHUNKS + 5 * 0x1d0;
  f.cpu.setU32(chunk + 0x10c, TABLES);
  f.cpu.setU32(TABLES, ROWS);
  // The targeted part's row: fire, water, ice, thunder, dragon.
  [10, 5, 20, 40, 30].forEach((v, k) => f.cpu.setU8(ROWS + 2 * 10 + 4 + k, v));
  f.cpu.setU16(COMRADE + CM_TARGET, 7);
  f.cpu.setU32(COMRADE + CM_HITBOX, HITBOX);
  f.cpu.setU16(HITBOX + 4, 2);
  return { c: COMRADE, monster: MONSTER };
}

test("unowned: the meal and the comrade run the game's own calls", () => {
  const f = felyne();
  f.rand(0x00004d2);
  assert.equal(f.kitchen(), 0x4d2, "the game's rand");
  assert.equal(f.randCalls(), 1);

  f.skill(0);
  assert.equal(f.hasSkill(0), 0);
  assert.equal(f.hasSkill(1), 0);
  assert.deepEqual(f.skillArgs, [0xc0, 0xc1]);
  assert.equal(f.skillCalls(), 2);
});

test("the Kitchen scales the meal's roll, or always triggers", () => {
  const f = felyne();
  f.rand(0x0000ffff); // the game's value: the hooks answer with it modulo the scale
  f.own("Kitchen Hand");
  assert.equal(f.kitchen(), 0xffff % 6666, "x1.5: a roll under 10000 / 1.5");
  f.own("Sous Chef");
  assert.equal(f.kitchen(), 0xffff % 5000, "x2: a roll under 10000 / 2");
  f.own("Head Chef");
  assert.equal(f.kitchen(), 0, "always: chance >= 0");
  assert.equal(f.randCalls(), 2, "the game's rand isn't asked when it always triggers");
});

test("the comrade's Attack and Defense answer its own skill checks", () => {
  const f = felyne();
  f.skill(0);
  f.own("Comrade Attack Up");
  assert.equal(f.hasSkill(0), 1, "Attack Up");
  assert.equal(f.skillCalls(), 0, "the game's check didn't run");
  assert.equal(f.hasSkill(1), 0, "Defense Up isn't owned");
  assert.equal(f.skillCalls(), 1);
  f.own("Comrade Defense Up");
  assert.equal(f.hasSkill(1), 1, "Defense Up");
  assert.equal(f.skillCalls(), 1);
});

test("the Comrade's Bell grants the comrade skill that shortens its faint", () => {
  const record = 0x09c82000;
  const f = felyne();
  f.cpu.setU32(record + 0x34, 0);
  f.fetchResult(record);
  f.own("Comrade's Bell");
  const got = f.record();
  assert.notEqual(got, record, "a copy, not the game's pointer");
  assert.equal(f.cpu.u32(got + 0x34), 0x20, "skill bit 0x20 with the perk");
  assert.equal(f.cpu.u32(record + 0x34), 0, "the game's record is untouched");

  const plain = felyne();
  plain.fetchResult(record);
  assert.equal(plain.record(), record, "without the perk: the game's result, no bit 0x20");
  assert.equal(plain.fetchCalls(), 1);
});

test("the Felyne track's eight calls stay in the blob's order", () => {
  const f = felyne();
  assert.equal(f.callCount(), 8, "three, then three, then two");
  f.rand(0x4d2);
  assert.equal(f.kitchen(), 0x4d2);
  f.skill(0);
  assert.equal(f.hasSkill(0), 0);
  assert.equal(f.hasSkill(1), 0);
  const record = 0x09c83000;
  f.fetchResult(record);
  f.cpu.setU32(record + 0x34, 0);
  f.own("Comrade's Bell");
  assert.notEqual(f.record(), record);
  f.cpu.setU32(COMRADE + CM_SKILLS, 0);
  f.element(COMRADE, 0x09c90000, 0x09c90004);
  f.update();
  f.clear();
  f.mealXp(0, 10);
  assert.equal(f.randCalls(), 1);
  assert.equal(f.skillCalls(), 2);
  assert.equal(f.fetchCalls(), 1);
  assert.equal(f.elementCalls.length, 1);
  assert.equal(f.updateCalls(), 1);
  assert.equal(f.clearCalls(), 1);
  assert.deepEqual(f.xpArgs, [10]);
});

test("the island's old places move to felyne_perks when it's first read", () => {
  const f = felyne();
  // The six perks the island used to own by their place in the chart.
  for (const place of [5, 225, 226, 227, 228, 229]) {
    const at = PERKS + (place >> 5) * 4;
    f.cpu.setU32(at, (f.cpu.u32(at) | (1 << (place & 31))) >>> 0);
  }
  // The load's count of what owned perks cost (perks.c, count_points) reads the island
  // already; not yet moved, as a save from before the move.
  f.cpu.setU8(FELYNE_MOVED, 0);
  assert.equal(f.moved(), 0);
  f.skill(0);
  assert.equal(f.hasSkill(0), 1, "Comrade Attack Up moved along with the rest");
  assert.equal(f.moved(), 1);
  const bits =
    (1 << FELYNE.indexOf("Comrade's Bell")) |
    (1 << FELYNE.indexOf("Comrade Attack Up")) |
    (1 << FELYNE.indexOf("Comrade Defense Up")) |
    (1 << FELYNE.indexOf("Kitchen Hand")) |
    (1 << FELYNE.indexOf("Sous Chef")) |
    (1 << FELYNE.indexOf("Head Chef"));
  assert.equal(f.felynePerks(), bits, "the six bits, Kitchen Hand's among them");
  for (const place of [5, 225, 226, 227, 228, 229]) {
    assert.equal((f.cpu.u32(PERKS + (place >> 5) * 4) >>> (place & 31)) & 1, 0, `${place} cleared`);
  }
});

test("the comrade's record fetch copies the record with its granted skills", () => {
  const f = felyne();
  const record = 0x09c80000;
  for (let k = 0; k < RECORD_BYTES; k++) f.cpu.setU8(record + k, 0xa0 + k);
  f.cpu.setU32(record + 0x34, 0x01000000);
  f.fetchResult(record);
  const disc = [10, 50, 60, 100, 5, 80, 44, 90, 91, 0, 12, 33];
  disc.forEach((v, k) => f.cpu.setU32(f.disc.rob + k * 4, v));

  f.own("Thick Fur", "Sharp Claws");
  const got = f.record();
  assert.notEqual(got, record, "a copy, not the game's pointer");
  const want = f.cpu.bytes(record, RECORD_BYTES);
  const skills = (want.readUInt32LE(0x34) | (1 << 21) | (1 << 24)) >>> 0;
  want.writeUInt32LE(skills, 0x34);
  assert.deepEqual(f.cpu.bytes(got, RECORD_BYTES), want, "only +0x34's skills changed");
  disc.forEach((v, k) => assert.equal(f.cpu.u32(ROB + k * 4), v, "without Cat Burglar: disc"));

  f.own("Cat Burglar");
  f.record();
  disc.forEach((v, k) =>
    assert.equal(f.cpu.u32(ROB + k * 4), Math.min(v * 2, 90), "with Cat Burglar: doubled, 90"),
  );

  const bare = felyne();
  const bareRecord = 0x09c81000;
  bare.fetchResult(bareRecord);
  assert.equal(bare.record(), bareRecord, "no granted skills: the game's result");
  assert.equal(bare.fetchCalls(), 1);
});

test("Elemental Claws calls the element with only the target's weakest element", () => {
  const f = felyne();
  const { c } = foundTarget(f);
  f.own("Elemental Claws");
  const had = (1 << 10) | (1 << 21);
  f.cpu.setU32(c + CM_SKILLS, had);
  assert.equal(f.element(c, 0x09c90000, 0x09c90004), 1, "the game's element call");
  assert.equal(f.elementCalls.length, 1);
  assert.equal(f.elementCalls[0]!.skills & (0xff << 10), 1 << 12, "thunder is weakest");
  assert.equal(f.elementCalls[0]!.skills & ~(0xff << 10), 1 << 21, "the other skills stay");
  assert.equal(f.cpu.u32(c + CM_SKILLS), had, "the comrade's skills are put back");
});

test("Status Claws calls the element with the status furthest from resisting", () => {
  const f = felyne();
  const { c, monster } = foundTarget(f);
  f.own("Status Claws");
  f.cpu.setU16(monster + 0x456, 0); // paralysis: skipped when its threshold is 0
  f.cpu.setU16(monster + 0x450, 100);
  f.cpu.setU16(monster + 0x388, 10); // poison: 90 left
  f.cpu.setU16(monster + 0x444, 100);
  f.cpu.setU16(monster + 0x446, 50); // sleep: 50 left, the least
  f.cpu.setU8(monster + 0x522, 0);
  const had = 1 << 11;
  f.cpu.setU32(c + CM_SKILLS, had);
  assert.equal(f.element(c, 0x09c90000, 0x09c90004), 1);
  assert.equal(f.elementCalls[0]!.skills & (0xff << 10), 1 << 17, "sleep");
  assert.equal(f.cpu.u32(c + CM_SKILLS), had);
});

test("Partner in Arms takes the weapon's element", () => {
  const f = felyne();
  const hunter = 0x09c70000;
  f.own("Partner in Arms");
  f.cpu.setU32(COMRADE + CM_OWNER, hunter);
  f.weaponAnswer((kind) => (kind === 2 ? 80 : 0)); // thunder
  const type = 0x09c90000;
  const value = 0x09c90004;
  assert.equal(f.element(COMRADE, type, value), 1);
  assert.equal(f.cpu.u16(type), 0x40, "thunder's attack type");
  assert.equal(f.cpu.u16(value), 80);
  assert.deepEqual(
    f.weaponCalls.map((call) => call.kind),
    [0, 1, 2, 3, 7],
    "elements first",
  );
  assert.ok(f.weaponCalls.every((call) => call.hunter === hunter));
});

test("Drill Sergeant doubles the home comrades' gains, up to their caps", () => {
  const f = felyne();
  f.own("Drill Sergeant");
  const home = SAVE_COMRADES + 0 * RECORD_BYTES;
  const along = SAVE_COMRADES + 1 * RECORD_BYTES;
  const capped = SAVE_COMRADES + 2 * RECORD_BYTES;
  f.cpu.setU8(home, 1);
  f.cpu.setU16(home + 0x26, 100);
  f.cpu.setU32(home + 0x30, 100);
  f.cpu.setU8(along, 0x03);
  f.cpu.setU16(along + 0x26, 100);
  f.cpu.setU32(along + 0x30, 100);
  f.cpu.setU8(capped, 1);
  f.cpu.setU16(capped + 0x26, 9990);
  f.cpu.setU32(capped + 0x30, 9990);
  f.onUpdate(() => {
    for (const r of [home, along, capped]) {
      f.cpu.setU16(r + 0x26, f.cpu.u16(r + 0x26) + 100);
      f.cpu.setU32(r + 0x30, f.cpu.u32(r + 0x30) + 100);
    }
  });
  f.update();
  assert.equal(f.cpu.u16(home + 0x26), 300, "XP gained again");
  assert.equal(f.cpu.u32(home + 0x30), 300, "points gained again");
  assert.equal(f.cpu.u16(along + 0x26), 200, "a comrade going along isn't trained");
  assert.equal(f.cpu.u32(along + 0x30), 200);
  assert.equal(f.cpu.u16(capped + 0x26), 10000, "XP caps at 10000");
  assert.equal(f.cpu.u32(capped + 0x30), 9999, "points cap at 9999");
  assert.equal(f.levelUps(), 1);
  assert.equal(f.unlocks(), 1);
});

test("Leftovers keeps the meal through one quest's end", () => {
  const f = felyne();
  f.own("Leftovers");
  f.cpu.setU8(SAVE_EATEN, 1);
  f.clearResult(0x55);
  assert.equal(f.clear(), 0, "the first clear is skipped");
  assert.equal(f.clearCalls(), 0);
  assert.equal(f.carried(), 1);
  assert.equal(f.clear(), 0x55, "the second runs the game's clear");
  assert.equal(f.clearCalls(), 1);
  assert.equal(f.carried(), 0);

  // Second Helpings keeps it through two quest ends, so the meal lasts three quests.
  const seconds = felyne();
  seconds.own("Leftovers", "Second Helpings");
  seconds.cpu.setU8(SAVE_EATEN, 1);
  seconds.clearResult(0x55);
  assert.equal(seconds.clear(), 0, "the first clear is skipped");
  assert.equal(seconds.carried(), 1);
  assert.equal(seconds.clear(), 0, "so is the second");
  assert.equal(seconds.carried(), 2);
  assert.equal(seconds.clearCalls(), 0);
  assert.equal(seconds.clear(), 0x55, "the third runs the game's clear");
  assert.equal(seconds.clearCalls(), 1);
  assert.equal(seconds.carried(), 0);

  const plain = felyne();
  plain.cpu.setU8(SAVE_EATEN, 1);
  plain.clearResult(0x55);
  assert.equal(plain.clear(), 0x55);
  assert.equal(plain.clear(), 0x55);
  assert.equal(plain.clearCalls(), 2, "without the perk the clear always runs");
});

test("Fast Learners doubles the meal's XP, and the first chef counts the meal", () => {
  const f = felyne();
  f.own("Fast Learners");
  f.cpu.setU8(SAVE_CHEFS + 1 * RECORD_BYTES, 3);
  f.cpu.setU8(SAVE_CHEFS + 2 * RECORD_BYTES, 3);
  f.mealXp(1, 10);
  assert.equal(f.gateMeals(), 1, "the first working chef counts the meal");
  assert.equal(f.xpArgs.at(-1), 20, "Fast Learners asks for twice the XP");
  f.mealXp(2, 10);
  assert.equal(f.gateMeals(), 1, "the second working chef doesn't count it again");
  assert.equal(f.xpArgs.at(-1), 20);

  const plain = felyne();
  plain.cpu.setU8(SAVE_CHEFS + 1 * RECORD_BYTES, 3);
  plain.cpu.setU8(SAVE_CHEFS + 2 * RECORD_BYTES, 3);
  plain.mealXp(1, 10);
  assert.equal(plain.gateMeals(), 1);
  assert.equal(plain.xpArgs.at(-1), 10, "without the perk the XP is as the game's");
});

test("a meal at the Gathering Hall's table counts as eaten, and Fast Learners doubles its XP", () => {
  const f = felyne();
  f.own("Fast Learners");
  f.cpu.setU8(SAVE_CHEFS + 1 * RECORD_BYTES, 3);
  f.cpu.setU8(SAVE_CHEFS + 2 * RECORD_BYTES, 3);
  assert.equal(f.hallMealXp(1, 10), 20, "Fast Learners gives twice the XP");
  assert.equal(f.gateMeals(), 1, "the first working chef counts the meal");
  assert.equal(f.hallMealXp(2, 10), 20);
  assert.equal(f.gateMeals(), 1, "the second working chef doesn't count it again");

  const plain = felyne();
  plain.cpu.setU8(SAVE_CHEFS + 1 * RECORD_BYTES, 3);
  assert.equal(plain.hallMealXp(1, 10), 10, "without the perk the XP is as the game's");
  assert.equal(plain.gateMeals(), 1);

  // A chef who isn't working doesn't count it; the first working one does.
  const late = felyne();
  late.cpu.setU8(SAVE_CHEFS + 3 * RECORD_BYTES, 3);
  late.hallMealXp(2, 10);
  assert.equal(late.gateMeals(), 0, "a chef who isn't working doesn't count it");
  late.hallMealXp(3, 10);
  assert.equal(late.gateMeals(), 1);

  // No working chef: nothing to count.
  const none = felyne();
  assert.equal(none.hallMealXp(0, 10), 10);
  assert.equal(none.gateMeals(), 0);

  // The count stops at its top.
  const full = felyne();
  full.cpu.setU8(SAVE_CHEFS, 3);
  full.cpu.setU16(GATE_MEALS, 0xffff);
  full.hallMealXp(0, 10);
  assert.equal(full.gateMeals(), 0xffff, "the count stays at 0xffff");

  // The Kitchen's code not found: no count and no doubling, as at the Kitchen.
  const unfound = felyne({ found: false });
  unfound.own("Fast Learners");
  unfound.cpu.setU8(SAVE_CHEFS, 3);
  assert.equal(unfound.hallMealXp(0, 10), 10, "Fast Learners isn't built");
  assert.equal(unfound.gateMeals(), 0, "the meal isn't counted");

  // Before the save data is set up: the XP as the game's, nothing counted.
  const early = felyne({ init: false });
  early.cpu.setU8(SAVE_CHEFS, 3);
  assert.equal(early.hallMealXp(0, 10), 10);
  assert.equal(early.gateMeals(), 0);
});

/** The disc's Kitchen tables, and the bytes a tier's best boost writes. */
function kitchenTables(f: ReturnType<typeof felyne>) {
  for (let k = 0; k < 9; k++) f.cpu.setU8(f.disc.pantry + k, 1 + k);
  for (let r = 0; r < 12; r++) {
    for (let b = 0; b < 64; b++) f.cpu.setU8(f.disc.gifts + r * 64 + b, r + 1);
  }
  for (let t = 0; t < 5; t++) {
    for (let n = 0; n < 28; n++) {
      const at = f.disc.meals + t * 28 * 6 + n * 6;
      f.cpu.setU8(at, 1);
      f.cpu.setU8(at + 1, t * 10 + n);
      f.cpu.setU8(at + 2, 2);
      f.cpu.setU8(at + 3, t * 10 + 80 - n);
    }
  }
}

test("the Kitchen's tables follow the perks while its menu is loaded", () => {
  // Owned: Full Pantry's 16s, Better BBQ's two rows better, Banquet's best boosts.
  const f = felyne();
  kitchenTables(f);
  f.own("Full Pantry", "Better BBQ", "Banquet");
  f.cpu.write(MEALS, f.cpu.bytes(f.disc.meals, 5 * 28 * 6));
  f.cpu.setU32(MENU, MENU_0);
  f.cpu.setU32(MENU + 4, MENU_1);
  f.frame();
  for (let k = 0; k < 9; k++) assert.equal(f.cpu.u8(PANTRY + k), 16, "Full Pantry");
  for (let r = 0; r < 12; r++) {
    const from = r + 2 < 12 ? r + 2 : 11;
    assert.deepEqual(
      f.cpu.bytes(GIFTS + r * 64, 64),
      f.cpu.bytes(f.disc.gifts + from * 64, 64),
      `gift row ${r} from ${from}`,
    );
  }
  for (let t = 0; t < 5; t++) {
    for (let n = 0; n < 28; n++) {
      const at = MEALS + t * 28 * 6 + n * 6;
      assert.equal(f.cpu.u8(at + 1), t * 10 + 27, `tier ${t} attack best`);
      assert.equal(f.cpu.u8(at + 3), t * 10 + 80, `tier ${t} defense best`);
    }
  }

  // Without the perks the tables are written back as the disc has them.
  const plain = felyne();
  kitchenTables(plain);
  plain.cpu.fill(PANTRY, 9, 0xee);
  plain.cpu.fill(GIFTS, 12 * 64, 0xee);
  // The meal rows' types aren't written, so start them as the disc has them.
  plain.cpu.write(MEALS, plain.cpu.bytes(plain.disc.meals, 5 * 28 * 6));
  for (let t = 0; t < 5; t++) {
    for (let n = 0; n < 28; n++) {
      const at = MEALS + t * 28 * 6 + n * 6;
      plain.cpu.setU8(at + 1, 0xee);
      plain.cpu.setU8(at + 3, 0xee);
    }
  }
  plain.cpu.setU32(MENU, MENU_0);
  plain.cpu.setU32(MENU + 4, MENU_1);
  plain.frame();
  assert.deepEqual(plain.cpu.bytes(PANTRY, 9), plain.cpu.bytes(plain.disc.pantry, 9));
  assert.deepEqual(plain.cpu.bytes(GIFTS, 12 * 64), plain.cpu.bytes(plain.disc.gifts, 12 * 64));
  assert.deepEqual(
    plain.cpu.bytes(MEALS, 5 * 28 * 6),
    plain.cpu.bytes(plain.disc.meals, 5 * 28 * 6),
  );

  // The menu's words don't match: game_sub isn't loaded, so nothing is written.
  const away = felyne();
  kitchenTables(away);
  away.own("Full Pantry", "Better BBQ", "Banquet");
  away.cpu.fill(PANTRY, 9, 0xee);
  away.cpu.fill(GIFTS, 12 * 64, 0xee);
  away.cpu.fill(MEALS, 5 * 28 * 6, 0xee);
  away.cpu.setU32(MENU, MENU_1);
  away.cpu.setU32(MENU + 4, MENU_0);
  away.frame();
  for (let k = 0; k < 9; k++) assert.equal(away.cpu.u8(PANTRY + k), 0xee);
  for (let k = 0; k < 12 * 64; k++) assert.equal(away.cpu.u8(GIFTS + k), 0xee);
  for (let k = 0; k < 5 * 28 * 6; k++) assert.equal(away.cpu.u8(MEALS + k), 0xee);
});

test("without the disc's code the Felyne perks leave every call alone", () => {
  const f = felyne({ found: false });
  f.own("Comrade's Bell", "Comrade Attack Up", "Comrade Defense Up", "Head Chef");
  f.rand(0x00004d2);
  assert.equal(f.kitchen(), 0x4d2);
  assert.equal(f.randCalls(), 1);
  f.skill(0);
  assert.equal(f.hasSkill(0), 0);
  assert.equal(f.hasSkill(1), 0);
  assert.equal(f.skillCalls(), 2);
});
