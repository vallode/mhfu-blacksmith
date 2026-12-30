import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { accountItems } from "../src/patches/perks-carves-rewards.js";
import { perksObjects } from "../src/patches/perks.js";
import { SAVE, bootBlob } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { perkSaveBit } from "./perks-route.js";

const FIND_SPOT = 0x08910000;
const PICKER = 0x08910100;
const CARVE_GAME = 0x08910200;
const REWARD_ROLL = 0x08910300;
const HUNTER = 0x09b70000;
const CARVE_POINTERS = 0x09b80000;
const CAP_POINTERS = 0x09b90000;
const CAP_INDEX = 0x09ba0000;
const CARVE_LIST = 0x09bb0000;
const CAP_LIST = 0x09bc0000;
const SPOT = 0x09bd0000;
const QUEST = 0x09be0000;
const QUEST_FILE = 0x09bf0000;
const QUEST_TABLES = 0x09c00000;
const CAP_QUANTITY = 0x09c10000;
const QUEST_GLOBAL = 0x08a62c7c;
const HUD_UPDATE = 0x08910400;
/** Two fortune calls: the carve roll (game_task), then the capture/break picker. */
const CALLS = [0x09aaa7c8, 0x088725f4];
const FORTUNE_SITE = FIRST_CALL_SITE;
const CARVE = 0;
const CAP = 1;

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

const EXTERNS = {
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
  rf_perks_fortune_site: FORTUNE_SITE,
  rf_perks_fortune_calls: CALLS.length,
  rf_perks_fortune_find_spot: FIND_SPOT,
  rf_perks_fortune_carve_pointers: CARVE_POINTERS,
  rf_perks_fortune_cap_pointers: CAP_POINTERS,
  rf_perks_fortune_cap_index: CAP_INDEX,
  rf_perks_fortune_picker: PICKER,
  rf_perks_fortune_quest: QUEST_GLOBAL,
};

/** `struct rf_save_data`'s perks (`blob/rf.h`): a bit per perk owned. */
const SECOND = 0x08a00100; // rf_emergency_second
const UNRAISED = 0x08a00200; // rf_elite_unraised
/** The reward box: 32 slots of item and amount, 4 bytes each. */
const BOX = SAVE + 0x390;

/** A pointer number to species table: Rathalos's body pointer 100, and the rest none. */
function speciesTable() {
  const table = Buffer.alloc(1088);
  table[100] = 11; // Rathalos
  return table;
}

/** Writes a (chance, item) list at `address`. */
function list2(cpu: Cpu, address: number, entries: readonly (readonly [number, number])[]) {
  entries.forEach(([chance, item], k) => {
    cpu.setU16(address + k * 4, chance);
    cpu.setU16(address + k * 4 + 2, item);
  });
  cpu.setU16(address + entries.length * 4, 0xffff);
}
/** Writes a (chance, item, amount) list at `address`. */
function list3(cpu: Cpu, address: number, entries: readonly (readonly [number, number, number])[]) {
  entries.forEach(([chance, item, amount], k) => {
    cpu.setU16(address + k * 6, chance);
    cpu.setU16(address + k * 6 + 2, item);
    cpu.setU16(address + k * 6 + 4, amount);
  });
  cpu.setU16(address + entries.length * 6, 0xffff);
}

/** The blob on the fortune calls, with a game that records the lists it is given. */
function fortune({
  found = 1,
  hoardItem = 101,
  carvePointers = CARVE_POINTERS,
  capPointers = CAP_POINTERS,
  capIndex = CAP_INDEX,
  questGlobal = QUEST_GLOBAL,
  second,
  unraised,
}: {
  found?: number;
  hoardItem?: number;
  carvePointers?: number;
  capPointers?: number;
  capIndex?: number;
  questGlobal?: number;
  second?: () => number;
  /** An entry's chance without an elite's rise, by its address. */
  unraised?: (entry: number) => number;
} = {}) {
  const g = bootBlob({
    objects: perksObjects(),
    externs: {
      ...EXTERNS,
      rf_perks_fortune: found,
      rf_perks_fortune_carve_pointers: carvePointers,
      rf_perks_fortune_cap_pointers: capPointers,
      rf_perks_fortune_cap_index: capIndex,
      rf_perks_fortune_quest: questGlobal,
      ...(second ? { rf_emergency_second: SECOND } : {}),
      ...(unraised ? { rf_elite_unraised: UNRAISED } : {}),
    },
    data: {
      rf_perks_fortune_carve_species: speciesTable(),
      rf_perks_spoils_account: accountItems(),
    },
    hooks: {
      originals: [
        { hook: HOOK.rewards, target: REWARD_ROLL },
        { hook: HOOK.questFrame, target: HUD_UPDATE },
      ],
      calls: CALLS.map((call, k) => ({ call, target: k === CARVE ? CARVE_GAME : PICKER })),
    },
    stubs: [REWARD_ROLL, HUD_UPDATE],
  });
  const { cpu, arg } = g;
  if (second) cpu.native.set(SECOND, second);
  if (unraised) cpu.native.set(UNRAISED, () => unraised(arg(0)));
  const hooks = g.hooks!;

  let carveSeen: number[] = [];
  let pickerSeen: number[] = [];
  let pickerCalls = 0;
  let carved = 0;
  let foundSpot = 0;

  cpu.native.set(FIND_SPOT, () => {
    foundSpot++;
    return SPOT;
  });
  cpu.native.set(CARVE_GAME, () => {
    carved++;
    carveSeen = Array.from({ length: 5 }, (_, k) => cpu.u16(CARVE_LIST + k * 4));
    return 5;
  });
  cpu.native.set(PICKER, () => {
    pickerCalls++;
    const list = arg(0);
    pickerSeen = Array.from({ length: 12 }, (_, k) => cpu.u16(list + k * 2));
    const quantity = arg(1);
    if (quantity) cpu.setU16(quantity, 1);
    return hoardItem;
  });
  cpu.native.set(REWARD_ROLL, () => 0);
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.setU32(QUEST_GLOBAL, QUEST);

  // The carve spot: pointer 100, four carves left, kind 2. Its list.
  cpu.setU16(SPOT + 0x10, 100);
  cpu.setU16(SPOT + 0x12, 4);
  cpu.setU16(SPOT + 0x14, 2);
  cpu.setU32(CARVE_POINTERS + 100 * 4, CARVE_LIST);
  list2(cpu, CARVE_LIST, [
    [45, 1],
    [26, 2],
    [8, 3],
    [2, 4],
    [15, 5],
  ]);

  // A capture list at cap pointer 5, its index entry naming Rathalos (emID 11).
  cpu.setU32(CAP_POINTERS + 5 * 4, CAP_LIST);
  cpu.setU8(CAP_INDEX, 11);
  cpu.setU8(CAP_INDEX + 1, 128);
  for (let k = 0; k < 6; k++) cpu.setU16(CAP_INDEX + 2 + k * 2, k === 0 ? 5 : 0xffff);
  cpu.setU8(CAP_INDEX + 14, 0xff);
  list3(cpu, CAP_LIST, [
    [36, 10, 1],
    [52, 11, 2],
    [10, 12, 1],
    [2, 13, 1],
  ]);

  // The quest's reward tables: one main table (kind 0x8000).
  cpu.setU32(QUEST + 0x50, QUEST_FILE);
  cpu.setU32(QUEST + 0x5c, QUEST_TABLES);
  cpu.setU16(QUEST_TABLES, 0x8000);
  cpu.setU32(QUEST_TABLES + 4, 0x100);
  cpu.setU16(QUEST_TABLES + 8, 0xffff);
  list3(cpu, QUEST_FILE + 0x100, [
    [16, 100, 1],
    [2, 101, 1],
    [40, 102, 1],
  ]);

  g.init();
  const own = (...names: string[]) => {
    for (const name of names) {
      const k = at(name);
      {
        const b = perkSaveBit(k);
        cpu.setU32(b.at, (cpu.u32(b.at) | b.mask) >>> 0);
      }
    }
  };
  const carve = () => cpu.call(hooks.calls[CARVE]!, [QUEST, HUNTER]);
  const cap = () => cpu.call(hooks.calls[CAP]!, [CAP_LIST, CAP_QUANTITY]);
  const rewards = () => cpu.call(hooks.stubs[0]!, [QUEST]);
  const frame = () => cpu.call(hooks.stubs[1]!, [0x09a04ba0]);
  const main = () => [0, 1, 2].map((k) => cpu.u16(QUEST_FILE + 0x100 + k * 6));
  return {
    cpu,
    g,
    own,
    carve,
    cap,
    rewards,
    frame,
    main,
    hooks,
    carveSeen: () => carveSeen,
    pickerSeen: () => pickerSeen,
    pickerCalls: () => pickerCalls,
    carved: () => carved,
    foundSpot: () => foundSpot,
    box: (slot: number) => ({ item: cpu.u16(BOX + slot * 4), amount: cpu.u16(BOX + slot * 4 + 2) }),
  };
}

test("Fortune doubles its monster's rarest carve, then restores the list", () => {
  const f = fortune();
  f.own("Rathalos Fortune");
  f.carve();
  assert.deepEqual(f.carveSeen(), [45, 26, 8, 4, 15], "the 2% entry was doubled");
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((k) => f.cpu.u16(CARVE_LIST + k * 4)),
    [45, 26, 8, 2, 15],
    "the list is put back",
  );
  assert.equal(f.carved(), 1, "the game's roll ran");
  assert.equal(f.foundSpot(), 1, "the game's spot was found");
});

test("Fortune leaves another monster's carve and an unowned perk alone", () => {
  const f = fortune();
  f.own("Rathian Fortune");
  f.carve();
  assert.deepEqual(f.carveSeen(), [45, 26, 8, 2, 15], "Rathalos isn't owned");

  const off = fortune({ found: 0 });
  off.own("Rathalos Fortune");
  off.carve();
  assert.deepEqual(off.carveSeen(), [45, 26, 8, 2, 15], "the track is off");
});

test("Fortune leaves a list whose cheapest reward is common alone", () => {
  const f = fortune();
  f.own("Rathalos Fortune");
  list2(f.cpu, CARVE_LIST, [
    [40, 1],
    [30, 2],
    [25, 3],
  ]);
  f.carve();
  assert.deepEqual(f.carveSeen().slice(0, 3), [40, 30, 25]);
});

test("Fortune doubles every entry tied for the least chance", () => {
  const f = fortune();
  f.own("Rathalos Fortune");
  list2(f.cpu, CARVE_LIST, [
    [10, 1],
    [10, 2],
    [40, 3],
  ]);
  f.carve();
  assert.deepEqual(f.carveSeen().slice(0, 3), [20, 20, 40]);
});

test("Fortune doubles the rarest parts of a carve, not an Account Item rarer than them", () => {
  const f = fortune();
  f.own("Rathalos Fortune");
  // Low Rank Daimyo Hermitaur's body: Carapaceon Brains (306) at 1%.
  const body: [number, number][] = [
    [60, 11],
    [19, 12],
    [10, 13],
    [10, 14],
    [1, 306],
  ];
  list2(f.cpu, CARVE_LIST, body);
  f.carve();
  assert.deepEqual(f.carveSeen(), [60, 19, 20, 20, 1], "the brains can still be carved, as rarely");
  assert.deepEqual(
    body.map((_, k) => f.cpu.u16(CARVE_LIST + k * 4)),
    [60, 19, 10, 10, 1],
    "the list is put back",
  );
  // As rare as the rarest part: the part alone is doubled.
  list2(f.cpu, CARVE_LIST, [
    [80, 11],
    [10, 12],
    [10, 306],
  ]);
  f.carve();
  assert.deepEqual(f.carveSeen().slice(0, 3), [80, 20, 10]);
});

test("Fortune doubles its monster's rarest capture/break reward", () => {
  const f = fortune();
  f.own("Rathalos Fortune");
  f.cpu.setU16(CAP_QUANTITY, 0);
  f.cap();
  assert.deepEqual(
    f.pickerSeen().slice(0, 12),
    [36, 10, 1, 52, 11, 2, 10, 12, 1, 4, 13, 1],
    "the 2% entry was doubled, the common ones left",
  );
  assert.equal(f.cpu.u16(CAP_LIST + 3 * 6), 2, "the list is put back");
  assert.equal(f.cpu.u16(CAP_QUANTITY), 1, "the game's picker wrote the amount");
});

test("Hoard adds one main reward from the hunted elder", () => {
  const f = fortune();
  f.own("Kirin Hoard");
  f.cpu.setU16(QUEST + 0x29c + 33 * 2, 1); // Kirin slain
  f.rewards();
  assert.deepEqual(f.box(0), { item: 101, amount: 1 });
  assert.equal(f.pickerCalls(), 1, "the game's picker rolled the main table");

  const captured = fortune();
  captured.own("Kirin Hoard");
  captured.cpu.setU16(QUEST + 0x350 + 33 * 2, 1); // Kirin captured
  captured.rewards();
  assert.deepEqual(captured.box(0), { item: 101, amount: 1 });
});

test("Hoard does nothing for another elder, without the perk, or with the slots full", () => {
  const other = fortune();
  other.own("Kirin Hoard");
  other.cpu.setU16(QUEST + 0x29c + 65 * 2, 1); // Teostra
  other.rewards();
  assert.deepEqual(other.box(0), { item: 0, amount: 0 });

  const off = fortune();
  off.cpu.setU16(QUEST + 0x29c + 33 * 2, 1);
  off.rewards();
  assert.deepEqual(off.box(0), { item: 0, amount: 0 });

  const full = fortune();
  full.own("Kirin Hoard");
  full.cpu.setU16(QUEST + 0x29c + 33 * 2, 1);
  for (let slot = 0; slot < 16; slot++) full.cpu.setU16(BOX + slot * 4, 700 + slot);
  full.rewards();
  assert.deepEqual(full.box(0), { item: 700, amount: 0 });
  assert.equal(full.pickerCalls(), 0, "no room: no roll");
});

test("Hoard fills the next free quest slot", () => {
  const f = fortune();
  f.own("Kirin Hoard");
  f.cpu.setU16(QUEST + 0x29c + 33 * 2, 1);
  f.cpu.setU16(BOX, 700);
  f.cpu.setU16(BOX + 4, 701);
  f.rewards();
  assert.deepEqual(f.box(2), { item: 101, amount: 1 });
});

test("Fortune doubles the quest's rare rewards once its monster is hunted, then puts them back", () => {
  const f = fortune();
  f.own("Rathalos Fortune");
  f.frame();
  assert.deepEqual(f.main(), [16, 2, 40], "nothing hunted yet");
  f.cpu.setU16(QUEST + 0x29c + 11 * 2, 1); // Rathalos slain
  f.frame();
  f.frame();
  assert.deepEqual(f.main(), [16, 4, 40], "the 2% reward doubled, once");
  f.rewards();
  assert.deepEqual(f.main(), [16, 2, 40], "put back after the rewards");
});

test("rf_perks_fortune_again puts the quest's chances back, then the next frame doubles them once", () => {
  const f = fortune();
  f.own("Rathalos Fortune");
  f.cpu.setU16(QUEST + 0x29c + 11 * 2, 1); // Rathalos slain
  f.frame();
  assert.deepEqual(f.main(), [16, 4, 40], "doubled once");
  f.cpu.call(f.g.symbol("rf_perks_fortune_again"), []);
  assert.deepEqual(f.main(), [16, 2, 40], "put back as the rewards hook does");
  assert.equal(f.cpu.u16(QUEST + 0x29c + 11 * 2), 1, "the monster is still counted as hunted");
  f.frame();
  assert.deepEqual(f.main(), [16, 4, 40], "doubled again, twice the original");
  f.frame();
  assert.deepEqual(f.main(), [16, 4, 40], "not four times");
});

test("Poogie's luck can ask for a chance without Fortune's doubling: of the quest's, and of the list being rolled", () => {
  const f = fortune();
  f.own("Rathalos Fortune");
  const undoubled = (at: number) => f.cpu.call(f.g.symbol("rf_perks_fortune_undoubled"), [at]);
  const quests = () => [0, 1, 2].map((k) => undoubled(QUEST_FILE + 0x100 + k * 6));
  f.cpu.setU16(QUEST + 0x29c + 11 * 2, 1);
  f.frame();
  assert.deepEqual(f.main(), [16, 4, 40]);
  assert.deepEqual(quests(), [16, 2, 40]);
  let carves: number[] = [];
  f.cpu.native.set(CARVE_GAME, (cpu) => {
    const regs = [...cpu.reg];
    assert.equal(cpu.u16(CARVE_LIST + 3 * 4), 4);
    carves = [0, 1, 2, 3, 4].map((k) => undoubled(CARVE_LIST + k * 4));
    regs.forEach((v, k) => (cpu.reg[k] = v));
    return 5;
  });
  f.carve();
  assert.deepEqual(carves, [45, 26, 8, 2, 15]);
  assert.equal(undoubled(CARVE_LIST + 3 * 4), 2, "put back");
});

test("Fortune doubles the rare rewards an elite raised, telling them by the quest's own chances", () => {
  // 16 and 19 are rare; the elite made them 24 and 29, past what's rare and with 20 the least.
  const own = [16, 19, 20, 45];
  const f = fortune({ unraised: (entry) => own[(entry - QUEST_FILE - 0x100) / 6]! });
  const now = () => own.map((_, k) => f.cpu.u16(QUEST_FILE + 0x100 + k * 6));
  list3(f.cpu, QUEST_FILE + 0x100, [
    [24, 100, 1],
    [29, 101, 1],
    [20, 102, 1],
    [45, 103, 1],
  ]);
  f.own("Rathalos Fortune");
  f.cpu.setU16(QUEST + 0x29c + 11 * 2, 1);
  f.frame();
  assert.deepEqual(now(), [48, 58, 40, 45]);
  f.rewards();
  assert.deepEqual(now(), [24, 29, 20, 45], "put back as the elite had them");
});

test("an emergency's second hunt has Fortune's chances for its own monster alone", () => {
  for (const [second, chance] of [
    [75, 2], // a Tigrex, after a Rathalos
    [11, 4],
    [0, 4], // no emergency
  ] as const) {
    const f = fortune({ second: () => second });
    f.own("Rathalos Fortune");
    f.cpu.setU16(QUEST + 0x29c + 11 * 2, 1); // Rathalos slain
    f.frame();
    assert.deepEqual(f.main(), [16, chance, 40]);
  }
});

test("Fortune's quest rewards: another monster, unowned, and a list read again", () => {
  const other = fortune();
  other.own("Rathian Fortune");
  other.cpu.setU16(QUEST + 0x29c + 11 * 2, 1);
  other.frame();
  assert.deepEqual(other.main(), [16, 2, 40]);

  const f = fortune();
  f.own("Rathalos Fortune");
  f.cpu.setU16(QUEST + 0x350 + 11 * 2, 1); // captured
  f.frame();
  assert.deepEqual(f.main(), [16, 4, 40]);
  // The quest ends unrewarded; the next quest's file is read over it.
  f.cpu.setU16(QUEST + 0x350 + 11 * 2, 0);
  f.cpu.setU16(QUEST_FILE + 0x100 + 6, 4);
  f.cpu.setU16(QUEST_FILE + 0x100 + 8, 555);
  f.frame();
  assert.deepEqual(f.main(), [16, 4, 40], "another item there: left alone");
});

test("Hoard rolls the main table with Fortune's bias", () => {
  const f = fortune();
  f.own("Kirin Hoard", "Kirin Fortune");
  f.cpu.setU16(QUEST + 0x29c + 33 * 2, 1);
  f.frame();
  f.rewards();
  assert.deepEqual(f.pickerSeen().slice(0, 9), [16, 100, 1, 4, 101, 1, 40, 102, 1]);
  assert.deepEqual(f.main(), [16, 2, 40]);
});

test("Fortune reads no carve pointer table when its own wasn't found", () => {
  const f = fortune({ carvePointers: 0 });
  // The broken object reads its pointer table from address 0; there, the list.
  f.cpu.setU32(100 * 4, CARVE_LIST);
  f.own("Rathalos Fortune");
  f.carve();
  assert.deepEqual(f.carveSeen(), [45, 26, 8, 2, 15], "the game's roll sees the list as it was");
});

test("Fortune reads no capture pointer table when its own wasn't found", () => {
  const f = fortune({ capPointers: 0 });
  // The broken object walks address 0 as the pointer table: its first entry is the list.
  f.cpu.setU32(0, CAP_LIST);
  f.cpu.setU16(CAP_INDEX + 2, 0); // its first index entry names pointer 0
  f.own("Rathalos Fortune");
  f.cap();
  assert.deepEqual(
    f.pickerSeen().slice(0, 12),
    [36, 10, 1, 52, 11, 2, 10, 12, 1, 2, 13, 1],
    "the game's roll sees the list as it was",
  );
});

test("Fortune reads no capture index when its own wasn't found", () => {
  const f = fortune({ capIndex: 0 });
  // The broken object reads the index entry from address 0: Rathalos, naming pointer 5.
  f.cpu.setU8(0, 11);
  f.cpu.setU16(2, 5);
  f.cpu.setU8(14, 0xff);
  f.own("Rathalos Fortune");
  f.cap();
  assert.deepEqual(
    f.pickerSeen().slice(0, 12),
    [36, 10, 1, 52, 11, 2, 10, 12, 1, 2, 13, 1],
    "the game's roll sees the list as it was",
  );
});

test("Fortune's quest frame reads no quest global when its own wasn't found", () => {
  const f = fortune({ questGlobal: 0 });
  // The broken object reads the quest object from address 0.
  f.cpu.setU32(0, QUEST);
  f.own("Rathalos Fortune");
  f.cpu.setU16(QUEST + 0x29c + 11 * 2, 1); // Rathalos slain
  f.frame();
  assert.deepEqual(f.main(), [16, 2, 40], "the quest's rewards are left alone");
});
