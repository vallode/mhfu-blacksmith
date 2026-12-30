import assert from "node:assert/strict";
import { test } from "node:test";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { ACCOUNT_ITEMS } from "../src/game/item-table.js";
import { accountItems } from "../src/patches/perks-carves-rewards.js";
import { carveRescue, carveRescueMissing, perksObjects } from "../src/patches/perks.js";
import { HUD, HUNTER, QUEST, SAVE, bootBlob } from "./game.js";
import { PERKS_OFF } from "./perks-externs.js";
import { perkIndex, perkSaveBit } from "./perks-route.js";
import { saved } from "./save-data.js";

const PICKER = 0x08910100;
const REWARD_ROLL = 0x08910300;
const HUD_UPDATE = 0x08910400;
const CARVE_POINTERS = 0x09b80000;
const CARVE_LIST = 0x09bb0000;
const SPOTS_GLOBAL = 0x09a4f060;
const BLOCK = 0x09b00000;
const CLOCK = QUEST + 0x10;
/** `struct rf_save_data`'s victory_spoils (`blob/rf.h`). */
const OWNED = saved("victory_spoils");
const BOX = SAVE + 0x390;

const RATHALOS = 11;
const KUT_KU = 6; // large
const VELOCIPREY = 4; // small
const FREE = 0xffff;
/** `blob/game.h`: the quest's reward tables, and its count of a species slain. */
const QUEST_FILE = 0x50;
const QUEST_REWARDS = 0x5c;
const QUEST_SLAIN = 0x29c;

function harness({
  owned = true,
  spots = SPOTS_GLOBAL,
  rescue = 0,
  speciesAt = {},
}: {
  owned?: boolean;
  spots?: number;
  rescue?: number;
  speciesAt?: Readonly<Record<number, number>>;
} = {}) {
  const species = Buffer.alloc(1088);
  species[100] = RATHALOS;
  species[101] = VELOCIPREY;
  // More Rathalos lists, for the bodies gone kept by list.
  for (let n = 102; n < 140; n++) species[n] = RATHALOS;
  for (const [n, em] of Object.entries(speciesAt)) species[Number(n)] = em;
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
      rf_perks_fortune: 1,
      rf_perks_fortune_carve_pointers: CARVE_POINTERS,
      rf_perks_fortune_picker: PICKER,
      rf_perks_spoils_spots: spots,
      rf_perks_spoils_rescue: rescue,
    },
    data: {
      rf_perks_fortune_carve_species: species,
      rf_perks_spoils_species: species,
      rf_perks_spoils_account: accountItems(),
    },
    hooks: {
      originals: [
        { hook: HOOK.rewards, target: REWARD_ROLL },
        { hook: HOOK.questFrame, target: HUD_UPDATE },
      ],
    },
    stubs: [REWARD_ROLL, HUD_UPDATE],
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  let rolls = 0;
  cpu.native.set(PICKER, () => (rolls++ % 2 ? 7 : 8));
  cpu.native.set(REWARD_ROLL, () => 0);
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.setU32(SPOTS_GLOBAL, BLOCK);
  cpu.setU32(CARVE_POINTERS + 100 * 4, CARVE_LIST);
  cpu.setU32(CARVE_POINTERS + 101 * 4, CARVE_LIST);
  for (let n = 102; n < 140; n++) cpu.setU32(CARVE_POINTERS + n * 4, CARVE_LIST);
  cpu.setU16(CARVE_LIST, 100);
  cpu.setU16(CARVE_LIST + 2, 7);
  cpu.setU16(CARVE_LIST + 4, FREE);
  const spot = (k: number, pointer: number, count = 0, x = 1000 + k, kind = 2) => {
    const at = BLOCK + 4 + k * 0x20;
    cpu.setU32(at, x);
    cpu.setU16(at + 0x10, pointer);
    cpu.setU16(at + 0x12, count);
    cpu.setU16(at + 0x14, kind);
  };
  for (let k = 0; k < 20; k++) spot(k, FREE);
  g.init();
  if (owned) cpu.setU8(OWNED, 1);
  let clock = 90000;
  const frame = (at?: number) => {
    if (at !== undefined) clock = at;
    cpu.setU32(CLOCK, --clock);
    cpu.call(hooks.stubs[1]!, [HUD]);
  };
  const rewards = () => cpu.call(hooks.stubs[0]!, [QUEST]);
  const load = () => g.hook(3, 0);
  const box = () =>
    Array.from({ length: 32 }, (_, k) => [cpu.u16(BOX + k * 4), cpu.u16(BOX + k * 4 + 2)]).filter(
      ([item]) => item,
    );
  const total = () => box().reduce((n, [, amount]) => n + amount!, 0);
  const f32 = (at: number, v: number) => {
    const b = Buffer.alloc(4);
    b.writeFloatLE(v);
    cpu.write(at, b);
  };
  /** A spot's place, the radius the game carves within and its area (`blob/perks-spoils.c`). */
  const place = (k: number, x: number, y: number, z: number, radius = 400, area = 3) => {
    const at = BLOCK + 4 + k * 0x20;
    f32(at, x);
    f32(at + 4, y);
    f32(at + 8, z);
    f32(at + 0xc, radius);
    cpu.setU16(at + 0x18, area);
  };
  /** The hunter the HUD shows, at a place in an area; 0 for none. */
  const hunter = (x: number, y: number, z: number, area = 3) => {
    cpu.setU32(HUD + 0x530, HUNTER);
    f32(HUNTER + 0x200, x);
    f32(HUNTER + 0x204, y);
    f32(HUNTER + 0x208, z);
    cpu.setU16(HUNTER + 0x29a, area);
  };
  return {
    spot,
    place,
    hunter,
    frame,
    rewards,
    load,
    box,
    total,
    rolls: () => rolls,
    cpu,
    symbol: g.symbol,
  };
}

test("the carves left on a large monster's body are rolled into the rewards", () => {
  const h = harness();
  h.spot(0, 100, 4);
  h.frame();
  h.spot(0, 100, 3); // one carved
  h.frame();
  h.rewards();
  assert.equal(h.total(), 3);
  assert.deepEqual(
    h
      .box()
      .map(([item]) => item)
      .sort(),
    [7, 8],
  );
});

/** Low rank Daimyo Hermitaur's body: its rarest entry is Carapaceon Brains, an Account Item. */
const BRAINS = 306;
const DAIMYO_BODY: [number, number][] = [
  [60, 11],
  [19, 12],
  [10, 13],
  [10, 14],
  [1, BRAINS],
];
/**
 * A harness whose carve list is `entries`, rolled as the game's picker does (a roll modulo the
 * chances' sum, each roll in turn), with the chances each roll saw.
 */
function rolled(entries: [number, number][], options: Parameters<typeof harness>[0]) {
  const h = harness(options);
  const { cpu } = h;
  const chances = () => entries.map((_, k) => cpu.u16(CARVE_LIST + k * 4));
  entries.forEach(([chance, item], k) => {
    cpu.setU16(CARVE_LIST + k * 4, chance);
    cpu.setU16(CARVE_LIST + k * 4 + 2, item);
  });
  cpu.setU16(CARVE_LIST + entries.length * 4, FREE);
  const seen: number[][] = [];
  cpu.native.set(PICKER, () => {
    const now = chances();
    const total = now.reduce((a, b) => a + b, 0);
    assert.ok(total > 0, "the picker divides by the chances' sum");
    let roll = seen.push(now) % total;
    return entries[now.findIndex((c) => (roll -= c) < 0)]![1];
  });
  return { ...h, seen, chances };
}

for (const [how, options] of [
  ["Victory Spoils", { owned: true }],
  ["Out-of-reach carves", { owned: false, rescue: 1 }],
] as const) {
  test(`${how}: an Account Item is never rolled, and the list is put back`, () => {
    const h = rolled(DAIMYO_BODY, options);
    h.spot(0, 100, 99); // each of the 99 rolls there are without the brains
    h.frame();
    h.rewards();
    assert.deepEqual(
      h.box().sort(([a], [b]) => a! - b!),
      [
        [11, 60],
        [12, 19],
        [13, 10],
        [14, 10],
      ],
    );
    assert.deepEqual(h.chances(), [60, 19, 10, 10, 1]);
  });

  test(`${how}: Fortune doubles the rarest parts, not an Account Item rarer than them`, () => {
    const h = rolled(DAIMYO_BODY, options);
    const fortune = perkSaveBit(perkIndex("Rathalos Fortune")); // the harness's body is Rathalos's
    h.cpu.setU32(fortune.at, (h.cpu.u32(fortune.at) | fortune.mask) >>> 0);
    h.spot(0, 100, 2);
    h.frame();
    h.rewards();
    assert.deepEqual(h.seen, [
      [60, 19, 20, 20, 0],
      [60, 19, 20, 20, 0],
    ]);
    assert.deepEqual(h.chances(), [60, 19, 10, 10, 1]);
  });

  test(`${how}: a list of Account Items alone is never rolled, and pays nothing`, () => {
    const h = rolled([[100, BRAINS]], options);
    h.spot(0, 100, 3);
    h.frame();
    h.rewards();
    assert.deepEqual([h.box(), h.seen, h.chances()], [[], [], [100]]);
  });
}

test("every Account Item is on the list the blob leaves out, ended by 0", () => {
  const list = accountItems();
  const ids = Array.from({ length: list.length / 2 }, (_, k) => list.readUInt16LE(k * 2));
  assert.deepEqual(ids, [...ACCOUNT_ITEMS, 0]);
});

test("a body that's gone, or whose slot went to a bigger one, is remembered", () => {
  const h = harness();
  h.spot(0, 100, 3);
  h.spot(1, 100, 2);
  h.frame();
  h.spot(0, FREE, 3); // the body went
  h.frame();
  h.spot(0, 100, 4, 5000); // another takes the slot
  h.spot(1, 100, 1, 6000); // one carved, as far as the game's own counts show
  h.frame();
  h.rewards();
  assert.equal(h.total(), 3 + 4 + 1);
});

test("a spot that moves keeps its count, and a retaken slot with the same list is a new body", () => {
  const h = harness();
  h.spot(0, 100, 4);
  h.place(0, 1000, 500, 1000);
  h.frame();
  h.spot(0, 100, 3);
  h.place(0, 1300, 500, 1000); // moved within its radius, one carved
  h.frame();
  h.spot(0, 100, 5); // another body of the same list takes the slot unseen
  h.frame();
  h.rewards();
  assert.equal(h.total(), 3 + 5);
});

test("a slot whose body is suddenly further off than its radius holds another body", () => {
  const h = harness();
  h.spot(0, 100, 4);
  h.place(0, 1000, 500, 1000);
  h.frame();
  h.spot(0, 100, 2);
  h.place(0, 1000, 500, 1500); // 500 off, past its 400: a new body with fewer carves
  h.frame();
  h.rewards();
  assert.equal(h.total(), 4 + 2);
});

test("bodies gone are summed by list, so there's no cap on how many", () => {
  const h = harness();
  for (let n = 0; n < 50; n++) {
    h.spot(0, 100, 2, 1000 + n);
    h.frame();
    h.spot(0, FREE, 2, 1000 + n);
    h.frame();
  }
  h.rewards();
  assert.equal(h.total(), 100);
});

test("a body carved out as it goes leaves nothing", () => {
  const h = harness();
  h.spot(0, 100, 1);
  h.frame();
  h.spot(0, FREE, 0);
  h.frame();
  h.rewards();
  assert.equal(h.total(), 0);
});

test("small monsters, other spots, infinite counts and an unowned perk give nothing", () => {
  const h = harness();
  h.spot(0, 101, 3);
  h.spot(1, 100, 3, 1001, 0);
  h.spot(2, 100, 0xff);
  h.spot(3, 55, 3);
  h.frame();
  h.rewards();
  assert.equal(h.rolls(), 0);

  const off = harness({ owned: false });
  off.spot(0, 100, 3);
  off.frame();
  off.rewards();
  assert.equal(off.rolls(), 0);
});

test("the next quest starts with nothing noted", () => {
  const h = harness();
  h.spot(0, 100, 3);
  h.frame();
  h.rewards();
  h.spot(0, FREE);
  h.frame();
  h.rewards();
  assert.equal(h.total(), 3);
});

test("a clock rise mid-quest keeps bodies gone, as an endless hunt's next wave does", () => {
  const h = harness();
  h.spot(0, 100, 3);
  h.frame();
  h.spot(0, FREE, 3); // the body went, with its carves left
  h.frame();
  h.frame(500000); // the next wave raises the clock
  h.rewards();
  assert.equal(h.total(), 3);
});

test("a quest load clears bodies gone", () => {
  const h = harness();
  h.spot(0, 100, 3);
  h.frame();
  h.spot(0, FREE, 3);
  h.frame();
  h.load();
  h.spot(0, FREE);
  h.frame();
  h.rewards();
  assert.equal(h.total(), 0);
});

test("Victory Spoils acts on no spots when the spots global wasn't found", () => {
  const h = harness({ spots: 0 });
  // The broken object reads the spots' global from address 0.
  h.cpu.setU32(0, BLOCK);
  h.spot(0, 100, 4);
  h.frame();
  h.rewards();
  assert.equal(h.total(), 0, "nothing is added to the rewards");
  assert.equal(h.rolls(), 0, "no carve is rolled");
});

/** A body at (1000, 500, 1000) in area 3, carvable within 400, with 3 carves left; the hunter at `at`. */
function rescued(at: [number, number, number, number?], { owned = false, rescue = 1 } = {}) {
  const h = harness({ owned, rescue });
  h.spot(0, 100, 3);
  h.place(0, 1000, 500, 1000);
  h.hunter(...at);
  h.frame();
  h.rewards();
  return h.total();
}

test("Out-of-reach carves: a body the hunter never reached pays its carves without the perk", () => {
  assert.equal(rescued([5000, 500, 5000]), 3, "far away");
  assert.equal(rescued([1000, 500, 1000, 4]), 3, "on top of it, but in another area");
  assert.equal(rescued([1000, 299, 1000]), 3, "more than 200 below it");
  assert.equal(rescued([1000, 600, 1000]), 3, "100 or more above it");
  assert.equal(rescued([1300, 500, 1300]), 3, "past its radius, seen from above");
});

test("Out-of-reach carves: a body the hunter could carve isn't rescued", () => {
  assert.equal(rescued([1000, 500, 1000]), 0, "standing on it");
  assert.equal(rescued([1000, 300, 1000]), 0, "200 below it");
  assert.equal(rescued([1000, 599, 1000]), 0, "just under 100 above it");
  assert.equal(rescued([1250, 500, 1250]), 0, "inside its radius");
});

test("Out-of-reach carves: off, a body never reached pays nothing without the perk", () => {
  assert.equal(rescued([5000, 500, 5000], { rescue: 0 }), 0);
});

test("Out-of-reach carves: no hunter in the HUD reaches nothing", () => {
  const h = harness({ owned: false, rescue: 1 });
  h.spot(0, 100, 3);
  h.place(0, 1000, 500, 1000);
  h.frame();
  h.rewards();
  assert.equal(h.total(), 3);
});

test("Out-of-reach carves: once reached, a body stays reached after the hunter leaves", () => {
  const h = harness({ owned: false, rescue: 1 });
  h.spot(0, 100, 3);
  h.place(0, 1000, 500, 1000);
  h.hunter(1000, 500, 1000);
  h.frame();
  h.hunter(9000, 500, 9000, 5);
  h.frame();
  h.rewards();
  assert.equal(h.total(), 0);
});

test("Out-of-reach carves: bodies gone are kept apart by whether they were reached", () => {
  const h = harness({ owned: false, rescue: 1 });
  h.hunter(1000, 500, 1000);
  h.spot(0, 100, 2);
  h.place(0, 1000, 500, 1000); // reached
  h.spot(1, 100, 4);
  h.place(1, 8000, 500, 8000); // never reached
  h.frame();
  h.spot(0, FREE, 2);
  h.spot(1, FREE, 4);
  h.frame();
  h.rewards();
  assert.equal(h.total(), 4, "only the unreached body's carves");
});

test("Out-of-reach carves: a new body in a reached body's slot starts unreached", () => {
  const h = harness({ owned: false, rescue: 1 });
  h.hunter(1000, 500, 1000);
  h.spot(0, 100, 2);
  h.place(0, 1000, 500, 1000);
  h.frame(); // reached
  h.hunter(9000, 500, 9000, 5);
  h.spot(0, 100, 5, 1000); // a bigger count: another body took the slot
  h.place(0, 1000, 500, 1000);
  h.frame();
  h.rewards();
  assert.equal(h.total(), 5);
});

test("Victory Spoils still pays every body, reached or not", () => {
  const h = harness({ owned: true, rescue: 1 });
  h.hunter(1000, 500, 1000);
  h.spot(0, 100, 2);
  h.place(0, 1000, 500, 1000);
  h.spot(1, 100, 4);
  h.place(1, 8000, 500, 8000);
  h.frame();
  h.rewards();
  assert.equal(h.total(), 6);
});

test("Out-of-reach carves go in only with the carve spots and the Fortune perks' lists found", () => {
  assert.equal(carveRescue({ rf_perks_fortune: 1, rf_perks_spoils_spots: 0x09a4f060 }), 1);
  assert.equal(carveRescue({ rf_perks_fortune: 0, rf_perks_spoils_spots: 0x09a4f060 }), 0);
  assert.equal(carveRescue({ rf_perks_fortune: 1, rf_perks_spoils_spots: 0 }), 0);
  assert.equal(carveRescue({}), 0);
});

test("Out-of-reach carves: a new body far off in a reached body's slot starts unreached", () => {
  const h = harness({ owned: false, rescue: 1 });
  h.hunter(1000, 500, 1000);
  h.spot(0, 100, 4);
  h.place(0, 1000, 500, 1000);
  h.frame(); // reached
  h.hunter(9000, 500, 9000, 5);
  h.spot(0, 100, 3); // fewer carves, but far off: in lava, say
  h.place(0, 1000, 500, 3000);
  h.frame();
  h.rewards();
  assert.equal(h.total(), 3, "the new body's carves, not the reached one's");
});

test("Out-of-reach carves: a body that moves within its radius stays reached", () => {
  const h = harness({ owned: false, rescue: 1 });
  h.hunter(1000, 500, 1000);
  h.spot(0, 100, 4);
  h.place(0, 1000, 500, 1000);
  h.frame();
  h.hunter(9000, 500, 9000, 5);
  h.place(0, 1200, 500, 1200);
  h.frame();
  h.rewards();
  assert.equal(h.total(), 0);
});

test("bodies gone take one row a list, reached or not, so 32 lists all pay", () => {
  const h = harness({ owned: true, rescue: 1 });
  h.hunter(1000, 500, 1000);
  for (let n = 0; n < 32; n++) {
    h.spot(0, 102 + n, 1);
    h.place(0, 1000, 500, 1000); // reached
    h.spot(1, 102 + n, 2);
    h.place(1, 8000, 500, 8000); // not
    h.frame();
    h.spot(0, FREE, 1);
    h.spot(1, FREE, 2);
    h.frame();
  }
  h.rewards();
  assert.equal(h.total(), 32 * 3);
});

test("bodies gone sum past 255 carves, and an infinite spot gone pays nothing", () => {
  const h = harness();
  for (let n = 0; n < 130; n++) {
    h.spot(0, 100, 2, 1000 + n);
    h.frame();
    h.spot(0, FREE, 2, 1000 + n);
    h.frame();
  }
  h.spot(1, 102, 0xff);
  h.frame();
  h.spot(1, FREE, 0xff);
  h.frame();
  h.rewards();
  assert.equal(h.total(), 260);
});

test("Out-of-reach carves says why it can't go in", () => {
  const found = { externs: { rf_perks_fortune: 1, rf_perks_spoils_spots: 0x09a4f060 } };
  assert.equal(carveRescueMissing(true, found), null);
  assert.match(carveRescueMissing(false, found)!, /Guild perks, which are off/);
  assert.match(carveRescueMissing(true, undefined)!, /Guild perks, which aren't in/);
  assert.match(carveRescueMissing(true, "no menu")!, /Guild perks, which aren't in/);
  assert.match(
    carveRescueMissing(true, { externs: { rf_perks_fortune: 0, rf_perks_spoils_spots: 1 } })!,
    /carve spots or reward lists/,
  );
});

test("the second hunt's carves pay an out-of-reach body of its species, not another's, and then forget them", () => {
  const h = harness({ owned: false, rescue: 1, speciesAt: { 103: KUT_KU } });
  h.spot(0, 100, 3); // Rathalos, never reached
  h.spot(1, 103, 2); // Kut-Ku, never reached
  h.frame();
  const secondRewards = (em: number) =>
    h.cpu.call(h.symbol("rf_perks_second_rewards"), [QUEST, em, 1]);
  secondRewards(RATHALOS);
  assert.equal(h.total(), 3, "only the Rathalos's carves");
  secondRewards(RATHALOS);
  assert.equal(h.total(), 3, "the bodies were forgotten");
});

test("the second hunt's Hoard is paid only for its row's species, though another species was slain too", () => {
  const h = harness();
  const { cpu } = h;
  const FILE = 0x09b10000;
  const TABLES = 0x09b11000;
  const LIST = 0x09b12000;
  cpu.setU32(QUEST + QUEST_FILE, FILE);
  cpu.setU32(QUEST + QUEST_REWARDS, TABLES);
  cpu.setU16(TABLES, 0x8000);
  cpu.setU32(TABLES + 4, LIST - FILE);
  cpu.setU16(TABLES + 8, 0xffff);
  cpu.setU16(LIST, 100);
  cpu.setU16(LIST + 2, 600);
  cpu.setU16(LIST + 4, 1);
  cpu.setU16(LIST + 6, 0xffff);
  const hoard = perkSaveBit(perkIndex("Kushala Hoard"));
  cpu.setU32(hoard.at, (cpu.u32(hoard.at) | hoard.mask) >>> 0);
  cpu.setU16(QUEST + QUEST_SLAIN + RATHALOS * 2, 1);
  cpu.setU16(QUEST + QUEST_SLAIN + 60 * 2, 1); // Kushala Daora, in the Hoard's row
  cpu.native.set(PICKER, (c) => {
    const amount = c.reg[5]! >>> 0;
    if (amount) cpu.setU16(amount, 1);
    return 600;
  });
  const secondRewards = (em: number) =>
    cpu.call(h.symbol("rf_perks_second_rewards"), [QUEST, em, 0]);
  secondRewards(RATHALOS);
  assert.deepEqual(h.box(), [], "Rathalos isn't in the Hoard's row, though it was slain too");
  secondRewards(60);
  assert.deepEqual(h.box(), [[600, 1]], "Kushala is in its row");
  cpu.setU16(BOX, 0);
  cpu.setU16(BOX + 2, 0);
  secondRewards(54);
  assert.deepEqual(h.box(), [[600, 1]], "its row's subspecies too");
});

test("the second hunt starts with the spoils forgotten, bodies gone and active", () => {
  const h = harness();
  h.spot(0, 100, 3);
  h.frame();
  h.spot(0, FREE, 3); // body gone, 3 carves left
  h.frame();
  h.spot(1, 100, 2); // another body still there
  h.frame();
  h.cpu.call(h.symbol("rf_perks_second_hunt"), []);
  h.rewards();
  assert.equal(h.total(), 0);
});
