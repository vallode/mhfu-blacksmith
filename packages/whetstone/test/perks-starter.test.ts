import assert from "node:assert/strict";
import { test } from "node:test";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { PERKS_OFF } from "./perks-externs.js";
import { HUD, QUEST, SAVE, bootBlob } from "./game.js";
import { saved } from "./save-data.js";

const CTRL = 0x09fff000;
const MENU = 0x09d10000;
const HUNTER = 0x09d30000;
const HEADER = 0x09b40000;
const QUEST_OBJ = 0x09b50000;
const LOAD = 0x09b51000;
const STARTER_SITE = FIRST_CALL_SITE + 10;
const TACTICIAN_SITE = FIRST_CALL_SITE + 20;
const EMERGENCY_ON = 0x09d40000;
const EMERGENCY_HOLDING = 0x09d40100;
const EXTERNS = {
  ...PERKS_OFF,
  rf_emergency_on: EMERGENCY_ON,
  rf_emergency_holding: EMERGENCY_HOLDING,
  rf_perks_site: 0xffffffff,
  rf_perks_starter: 1,
  rf_perks_starter_site: STARTER_SITE,
  rf_perks_tactician: 1,
  rf_perks_tactician_site: TACTICIAN_SITE,
  rf_perks_tactician_calls: 3,
  rf_perks_camera: 0x09b60000,
  rf_chat_talk: 0x09a95b70,
  rf_town_hud: 0x089cbbec,
  rf_show_message: 0x0883095c,
  rf_pad: 0,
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
/** `struct rf_save_data`'s starter_perks (`blob/rf.h`), and each perk's bit (`blob/perks.c`). */
const STARTER_PERKS = saved("starter_perks");
const BIT = {
  provisions: 0,
  packMule: 1,
  connections: 5,
  insurance: 6,
  resilience: 7,
  early: 8,
};
const GUILD_POINTS = SAVE + 0x696ec;
/** The supply box's copy in the save: 32 slots of { u16 item, u16 amount }. */
const BOX = SAVE + 0x390;
/** The quest's fields, HUD-relative (the quest object is HUD + 0x1220). */
const STATE = QUEST;
const TIME = HUD + 0x1230;
const REWARD = HUD + 0x1234;
const PENALTY = HUD + 0x1238;
const LATE = HUD + 0x134d;
/** elite.c's, told of Connections' tenth. */
const ZENNY_RAISED = 0x09f00c00;
const RATION = 865;
const FIRST_AID = 864;

function game() {
  const g = bootBlob({
    objects: perksObjects(),
    externs: { ...EXTERNS, rf_elite_zenny_raised: ZENNY_RAISED },
  });
  const { cpu } = g;
  cpu.native.set(ZENNY_RAISED, () => 0);
  let emergencyOn = 0;
  cpu.native.set(EMERGENCY_ON, () => emergencyOn);
  let holding = 0;
  cpu.native.set(EMERGENCY_HOLDING, () => holding);
  cpu.setU32(CTRL + 4, 0);
  g.init();
  const hook = (n: number, arg: number) => g.hook(n, arg);
  const own = (...bits: number[]) =>
    cpu.setU16(
      STARTER_PERKS,
      bits.reduce((m, b) => m | (1 << b), 0),
    );
  /** A hook-8 call at `site` with the hunter in $a0: whether the blob took it. */
  const call = (site: number) => {
    cpu.setU32(MENU, HUNTER);
    cpu.setU32(MENU + 4, 0xffffffff);
    cpu.setU32(MENU + 24, site);
    cpu.setU32(MENU + 28, 0);
    cpu.setU32(MENU + 32, 0);
    hook(8, MENU);
    return cpu.u32(MENU + 32);
  };
  let time = 60 * 30 * 50;
  /** A quest departs: the loader's hook, then `frames` quest frames, the clock counting down. */
  const depart = ({ reward = 1200, penalty = 400, cond = 0, frames = 10 } = {}) => {
    cpu.setU32(LOAD + 16, 1); // RF_LOAD_DEPART
    hook(3, LOAD);
    cpu.setU32(HUD + 0x126c, HEADER);
    cpu.setU8(HEADER + 0x46, cond);
    cpu.setU8(LATE, cond);
    cpu.setU8(STATE, 0);
    cpu.setU32(REWARD, reward);
    cpu.setU32(PENALTY, penalty);
    time = 60 * 30 * 50;
    for (let k = 0; k < frames; k++) frame();
  };
  const frame = () => {
    cpu.setU32(TIME, time--);
    hook(0, HUD);
  };
  const jump = (to: number) => {
    time = to;
    frame();
  };
  const faint = () => {
    cpu.setU32(REWARD, Math.max(0, cpu.u32(REWARD) - cpu.u32(PENALTY)));
    frame();
  };
  const end = () => {
    cpu.setU8(STATE, 1);
    frame();
  };
  return {
    cpu,
    own,
    call,
    depart,
    frame,
    jump,
    emergency: (on: boolean) => (emergencyOn = on ? 1 : 0),
    holding: (on: boolean) => (holding = on ? 1 : 0),
    faint,
    end,
    hook,
    symbol: g.symbol,
  };
}

test("Pack Mule skips one of every five carry drain calls; the game's own without it", () => {
  const g = game();
  const taken = (site: number) => Array.from({ length: 10 }, () => g.call(site)).filter(Boolean);
  assert.equal(taken(STARTER_SITE).length, 0, "not owned");
  g.own(BIT.packMule);
  assert.equal(taken(STARTER_SITE).length, 2, "the every-other-frame drain");
  assert.equal(taken(STARTER_SITE + 2).length, 2, "stamina_use");
  assert.equal(g.call(STARTER_SITE + 3), 0, "past its three calls");
});

test("Guild Provisions adds 2 Rations and 2 First-aid Meds to the supply box", () => {
  const g = game();
  g.own(BIT.provisions);
  // The box has 1 Ration; First-aid Meds go in the first free slot.
  g.cpu.setU16(BOX, 1);
  g.cpu.setU16(BOX + 2, 5);
  g.cpu.setU16(BOX + 4, RATION);
  g.cpu.setU16(BOX + 6, 1);
  g.depart({ frames: 9 });
  assert.equal(g.cpu.u16(BOX + 6), 1, "not before the quest settles");
  g.frame();
  assert.deepEqual([g.cpu.u16(BOX + 4), g.cpu.u16(BOX + 6)], [RATION, 3]);
  assert.deepEqual([g.cpu.u16(BOX + 8), g.cpu.u16(BOX + 10)], [FIRST_AID, 2]);
  for (let k = 0; k < 30; k++) g.frame();
  assert.equal(g.cpu.u16(BOX + 6), 3, "once a quest");
  // A quest with no supply box gets none.
  for (let k = 0; k < 32 * 4; k += 2) g.cpu.setU16(BOX + k, 0);
  g.depart();
  assert.equal(g.cpu.u16(BOX), 0);
});

test("Early Delivery: supplies that come later are in the box from the start", () => {
  const g = game();
  g.depart({ cond: 1 });
  assert.equal(g.cpu.u8(LATE), 1, "not owned");
  const early = () => g.cpu.u32(g.symbol("rf_supplies_early"));
  assert.equal(early(), 0);
  g.own(BIT.early);
  g.depart({ cond: 2 });
  assert.equal(g.cpu.u8(LATE), 0);
  // hunt-rejoin.c is told they're the hunter's own, on that quest alone.
  assert.equal(early(), 1);
  g.depart({ cond: 0 });
  assert.equal(early(), 0);
});

test("Early Delivery leaves a quest won by delivering what its box holds: the horde quests' Paw Pass Ticket", () => {
  const g = game();
  g.own(BIT.early);
  const PAW_PASS = 927;
  // The supply list at +0x700: 1 Ration, then a Paw Pass Ticket, then the end.
  g.cpu.setU32(HEADER + 0x08, 0x700);
  g.cpu.load(HEADER + 0x700, [(1 << 16) | RATION, (1 << 16) | PAW_PASS, 0]);
  const late = (goal: number, target: number) => {
    g.cpu.setU32(HEADER + 0x6c, goal);
    g.cpu.setU16(HEADER + 0x70, target);
    g.depart({ cond: 2 });
    return g.cpu.u8(LATE);
  };
  assert.equal(late(2, PAW_PASS), 2, "a delivery of the box's ticket: it still comes later");
  assert.equal(late(2, 300), 0, "a delivery of something the box doesn't hold");
  assert.equal(late(1, PAW_PASS), 0, "a hunt, its target the ticket's ID by chance");
  g.cpu.setU32(HEADER + 0x08, 0);
  assert.equal(late(2, PAW_PASS), 0, "no supply list to read");
  g.cpu.setU32(HEADER + 0x08, 0x700);
  g.cpu.setU32(HEADER + 0x700, 0);
  assert.equal(late(2, PAW_PASS), 0, "an empty box");
});

test("Connections: a tenth more zenny, the faint's share the same", () => {
  const g = game();
  const raised: number[][] = [];
  g.cpu.native.set(ZENNY_RAISED, (cpu) => (raised.push([cpu.reg[4]!, cpu.reg[5]!]), 0));
  g.own(BIT.connections);
  g.depart({ reward: 1200, penalty: 400 });
  assert.equal(g.cpu.u32(REWARD), 1320);
  assert.equal(g.cpu.u32(PENALTY), 440);
  // As a zenny pact leaves it, a third rounded up.
  g.depart({ reward: 5000, penalty: 1667 });
  assert.equal(g.cpu.u32(REWARD), 5500);
  assert.equal(Math.ceil(5500 / g.cpu.u32(PENALTY)), 3, "three faints, not a fourth over a zenny");
  g.depart({ reward: 999000, penalty: 333000 });
  assert.equal(g.cpu.u32(REWARD), 999999, "six digits at most");
  assert.deepEqual(
    raised,
    [
      [1200, 1320],
      [5000, 5500],
      [999000, 999999],
    ],
    "the elites are told",
  );
});

test("Guild Insurance: the first faint's cut comes back on a cleared quest; three still fail", () => {
  const g = game();
  g.own(BIT.insurance);
  g.depart({ reward: 1200, penalty: 400 });
  g.faint();
  assert.equal(g.cpu.u32(REWARD), 800, "the game's cut, while the quest is on");
  g.faint();
  g.end();
  assert.equal(g.cpu.u32(REWARD), 800, "one faint back");
  g.depart({ reward: 1200, penalty: 400 });
  g.faint();
  g.faint();
  g.faint();
  g.end();
  assert.equal(g.cpu.u32(REWARD), 0, "three faints: failed");
  // A pact jackpot lost lowers the reward and the penalty alike: not a faint.
  g.depart({ reward: 1200, penalty: 400 });
  g.cpu.setU32(REWARD, 900);
  g.cpu.setU32(PENALTY, 100);
  g.frame();
  g.faint();
  g.end();
  assert.equal(g.cpu.u32(REWARD), 900);
  // What a pact takes back itself isn't one either, however little of it the penalty was.
  const lost = (reward: number, penalty: number) => {
    const took = [g.cpu.u32(REWARD) - reward, g.cpu.u32(PENALTY) - penalty];
    g.cpu.setU32(REWARD, reward);
    g.cpu.setU32(PENALTY, penalty);
    g.cpu.call(g.symbol("rf_perks_zenny_cut"), took);
  };
  g.depart({ reward: 1200, penalty: 400 });
  lost(900, 300);
  g.frame();
  g.end();
  assert.equal(g.cpu.u32(REWARD), 900, "nothing to give back");
  g.depart({ reward: 1200, penalty: 400 });
  g.faint();
  g.frame();
  lost(600, 300);
  g.frame();
  g.end();
  assert.equal(g.cpu.u32(REWARD), 900, "the faint back, without the lost pact's part of it");
  // An elite's zenny in the frame of the first faint doesn't hide it.
  g.depart({ reward: 1200, penalty: 400 });
  g.cpu.setU32(REWARD, 800);
  lost(1400, 700);
  g.frame();
  g.end();
  assert.equal(g.cpu.u32(REWARD), 1800, "the faint's 400 back, the elite's 600 kept");
  // A pact sealed raising the penalty to the whole reward isn't a faint.
  g.depart({ reward: 1200, penalty: 400 });
  g.cpu.setU32(PENALTY, 1200);
  g.frame();
  g.end();
  assert.equal(g.cpu.u32(REWARD), 1200, "One cart, cleared without a faint");
  // Not owned: the game's own.
  g.own();
  g.depart({ reward: 1200, penalty: 400 });
  g.faint();
  g.end();
  assert.equal(g.cpu.u32(REWARD), 800);
});

test("Guild Insurance gives back a first faint in an emergency's second hunt", () => {
  const g = game();
  g.own(BIT.insurance);
  g.depart({ reward: 1200, penalty: 400 });
  g.end();
  assert.equal(g.cpu.u32(REWARD), 1200, "the first hunt, without a faint");
  g.emergency(true);
  g.cpu.setU8(STATE, 0);
  g.jump(95000);
  g.faint();
  g.end();
  assert.equal(g.cpu.u32(REWARD), 1200);
});

test("Guild Insurance gives nothing back once a pact took the pay, on an emergency's stake too", () => {
  const g = game();
  g.own(BIT.insurance);
  g.depart({ reward: 1200, penalty: 400 });
  g.faint();
  g.frame();
  g.cpu.setU32(REWARD, 2400); // the stake, which the broken pact leaves
  g.cpu.setU32(PENALTY, 0);
  g.cpu.setU8(STATE, 1);
  g.cpu.call(g.symbol("rf_perks_zenny_lost"), []);
  g.end();
  assert.equal(g.cpu.u32(REWARD), 2400);
});

test("Resilience: once a quest, a blow that would kill leaves 1 health", () => {
  const g = game();
  const hit = (hp: number, damage: number) => {
    g.cpu.setU16(HUNTER + 0x2e4, hp);
    g.cpu.setU16(HUNTER + 0x3b8, damage);
    g.call(TACTICIAN_SITE);
    return g.cpu.u16(HUNTER + 0x3b8);
  };
  g.depart();
  assert.equal(hit(50, 80), 80, "not owned");
  g.own(BIT.resilience);
  assert.equal(hit(50, 30), 30, "not a killing blow");
  assert.equal(hit(50, 80), 49);
  assert.equal(hit(50, 80), 80, "once a quest");
  g.depart();
  assert.equal(hit(1, 80), 80, "at 1 health already");
  assert.equal(hit(100, 100), 99, "a new quest");
});

test("Resilience stays spent through an emergency second hunt, and resets on a new quest", () => {
  const g = game();
  const hit = (hp: number, damage: number) => {
    g.cpu.setU16(HUNTER + 0x2e4, hp);
    g.cpu.setU16(HUNTER + 0x3b8, damage);
    g.call(TACTICIAN_SITE);
    return g.cpu.u16(HUNTER + 0x3b8);
  };
  g.own(BIT.resilience);
  g.depart();
  assert.equal(hit(50, 80), 49, "spared once");
  assert.equal(hit(50, 80), 80, "spent for the quest");
  g.emergency(true);
  g.jump(95000);
  assert.equal(hit(50, 80), 80, "still spent on the emergency second hunt");
  g.emergency(false);
  g.jump(96000);
  assert.equal(hit(50, 80), 49, "a new quest spares again");
});

test("a clear's Guild Points wait while an emergency holds its rewards, for it to ask for", () => {
  const g = game();
  g.cpu.setU32(GUILD_POINTS, 1000);
  g.cpu.setU32(QUEST_OBJ + 0x68, HEADER + 0x4c);
  g.cpu.setU16(HEADER + 0x64, 10_007);
  g.cpu.setU32(HEADER + 0x3c, 600);
  g.holding(true);
  g.hook(4, QUEST_OBJ);
  assert.equal(g.cpu.u32(GUILD_POINTS), 1000);
  g.cpu.call(g.symbol("rf_perks_village_points"), [QUEST_OBJ]);
  assert.equal(g.cpu.u32(GUILD_POINTS), 1300);
});

test("a cleared Village quest pays half its Pokke points in Guild Points", () => {
  const g = game();
  g.cpu.setU32(GUILD_POINTS, 1000);
  const clear = (id: number, pokke: number) => {
    g.cpu.setU32(QUEST_OBJ + 0x68, HEADER + 0x4c);
    g.cpu.setU16(HEADER + 0x64, id);
    g.cpu.setU32(HEADER + 0x3c, pokke);
    g.hook(4, QUEST_OBJ);
    return g.cpu.u32(GUILD_POINTS);
  };
  assert.equal(clear(10004, 40), 1020, "Village 1★");
  assert.equal(clear(11999, 301), 1170);
  assert.equal(clear(1004, 400), 1170, "a Guild quest pays its own");
  assert.equal(clear(60010, 400), 1170, "an event quest");
});
