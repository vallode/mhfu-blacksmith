import assert from "node:assert/strict";
import { test } from "node:test";
import { EMERGENCY_OBJECTS } from "../src/blob/emergency-object.js";
import { decodeObjects } from "../src/blob/link.js";
import { BUTTON, GAME_TASK, HUD, HUNTER, QUEST, SAVE, bootBlob } from "./game.js";
import type { Cpu } from "./mips-cpu.js";
import { saved } from "./save-data.js";

const Q_STATE = 0x0;
const Q_STEP = 0x1;
const Q_FAILED = 0x6;
const Q_TIME = 0x10;
const Q_REWARD = 0x14;
const Q_PENALTY = 0x18;
const Q_SCRIPT = 0x1c;
const Q_PLAYED = 0x24;
const Q_HEADER = 0x4c;
const Q_WARNINGS = 0x83;
const Q_READY = 0x110;
const Q_CAPTURED = 0x350;
const Q_BROKEN = 0x5c2;
const Q_GIVEN = 0x61c;
const Q_GOALS_NEEDED = 0x67c;
const Q_LOADED_FILE = 0x714;
const Q_LOADER_STEP = 0x716;
const Q_REWARDS = 0x5c;
const Q_COUNTDOWN = 0x710;
const Q_GOALS = 0x728;
const Q_GOALS_SET = 0x738;
const Q_TRACK = 0x768;

const HEADER_LARGE = 0x14; /* QFILE_LARGE: the large monster tables' offset */
const HEADER_POINTS = 0x3c;
const HEADER_RANK = 0x44;
const HEADER_REWARD = 0x54;
const HEADER_TIME = 0x5c;
const HEADER_ID = 0x64;
const HEADER_GOAL = 0x6c; /* QFILE_GOAL: its flags, a hunt's */
const HEADER_ARENA = 0x7c;
const GOAL_HUNT = 1;
const PAY_LIST = 0x400;
/* The large monster tables in the file: a wave's 16 bytes, its records 0x40 apart. */
const FILE_TABLES = 0x600;
const FILE_RECORDS = 0x680;

const T_RECORD = 0x0;
const T_EM = 0x14;
const T_QUANTITY = 0x19;
const T_COUNT = 0x1e;
const T_CURRENT = 0x1f;
const T_REQUESTED = 0x25;
const WAVES = 5;

const SPAWN_LEFT = 0x4;
const SPAWN_STATE = 0x2e;
const SPAWN_HP = 0x32;
const SPAWN_SLOT = 0x34;

const SAVE_PHASE = 0x2e;
const HUNTING = 2;
const CLEARED = 3;

/* The save's pause byte (rf.h): 0 playing, 1 the game's pause, 2 Whetstone's stop. */
const RF_SAVE_PAUSE = 0x6af1a;
const RF_PAUSED = 1;
const RF_STOPPED = 2;

/* The quest loader's hook (rf.h): a struct rf_load, its phase first. */
const RF_LOAD_ACCEPT = 0;
const RF_LOAD_DEPART = 1;
const RF_LOAD_AFTER = 2;
const LOAD = 0x09403000;

const HUD_MENU_OPEN = 0x52d;
const HUD_HUNTER = 0x530;
const UNIT_LIFE = 0x1d4;
const UNIT_TYPE = 0x1e8;
const UNIT_GONE = 3;
const UNIT_HP = 0x2e4;

const MANAGER_MONSTERS = 0x1220;
const PAD_LOCK = 0x17;

const BOX_SLOTS = 32;
const BOX = SAVE + 0x390;
const TICKS = 20 * 60 * 30;
const CONFIRM_AFTER = 20;

const EXTERN_BASE = 0x09400000;
const functions = [
  "rf_emergency_roll",
  "rf_emergency_cleared",
  "rf_emergency_pause",
  "rf_emergency_unpause",
  "rf_emergency_spawn",
  "rf_endless_hold",
  "rf_endless_pay",
  "rf_endless_add_rewards",
  "rf_endless_on",
  "rf_overrun_on",
  "rf_swarm_on",
  "rf_add_booster",
  "rf_fill",
  "rf_window",
  "rf_print",
  "rf_hud_sprite",
  "rf_item_icon",
  "rf_item_name",
  "rf_sound",
  "rf_pact_again",
  "rf_pact_owed",
  "rf_pact_time_share",
  "rf_elite_undrawn",
  "rf_perks_fortune_again",
  "rf_perks_second_hunt",
  "rf_perks_second_rewards",
  "rf_perks_village_points",
  "rf_reward_category",
  "rf_reward_lucky",
  "rf_reward_picked",
  "rf_reward_tag_pick",
  "sceKernelGetSystemTimeLow",
] as const;
const FN = Object.fromEntries(
  functions.map((name, k) => [name, EXTERN_BASE + k * 0x100]),
) as Record<(typeof functions)[number], number>;

const STAGES_GLOBAL = 0x09402000;
const STAGE_MANAGER = 0x09103000;
const NET_GLOBAL = 0x09402010;
const NET_STATE = 0x09103200;
const NET_ONLINE = 0x40;
const PRICES = 0x09402100;
const MONSTERS_GLOBAL = 0x09402020;
const MONSTER_MANAGER = 0x09104000;
const PRINTER_GLOBAL = 0x09402030;
const PRINTER = 0x09105000;
const PAD_GLOBAL = 0x09402040;
const PAD = 0x09105100;
const CTRL = 0x09105200;
const SOUND_OBJECT_GLOBAL = 0x09402050;
const SOUND_OBJECT = 0x09105300;
const SPRITE_TABLE = 0x09402200;
const HEADER = 0x09106000;
const RECORD = 0x09106100;
const ITEM_NAME_TEXT = 0x09106200;
const QUEST_OBJECT_GLOBAL = 0x09106300;
const CAUGHT_RECORD = 0x09106340;
const SPAWN_RECORD = 0x08a00200;
const MONSTER = 0x09107000;
const BOOST = 0x09107100;
const SPAWNED = 0x09108000;
const GRID_X = 245;
const GRID_Y = 41;
const STEP_X = 28;
const STEP_Y = 24;
const COLS = 8;

type Stack = [number, number];
type PayCall = { items: Stack[]; cats: number[]; n: number; times: number };
type AddCall = { items: Stack[]; n: number; category: number };
type Fill = { x: number; y: number; w: number; h: number; rgb: number };

function monsterTable(): Buffer {
  const entries = 91;
  const base = entries * 8;
  const table = Buffer.alloc(base + entries * 16);
  for (let em = 0; em < entries; em++) {
    table.writeUInt32LE(base + em * 16, em * 8);
    table.write(`Monster${em}\0`, base + em * 16, "latin1");
  }
  return table;
}

function makeHarness(
  options: {
    missing?: readonly string[];
    onFortuneAgain?: (cpu: Cpu) => void;
  } = {},
) {
  let clock = 12345;
  let endlessOn = false;
  let rollStacks: Stack[] = [[100, 1]];
  let rollRewardDelta = 0;
  let rollCalls = 0;
  let booster = 0;
  let callbacks = 0;
  let holdCalls = 0;
  let pauseWorks = true;
  let pauseCalls = 0;
  let unpauseCalls = 0;
  let timeShare = 1;
  let overrunOn = false;
  let swarmOn = false;
  const clearedCalls: { save: number; id: number }[] = [];
  const payCalls: PayCall[] = [];
  const addCalls: AddCall[] = [];
  let secondHuntCalls = 0;
  const secondRewardCalls: { q: number; em: number; carves: number }[] = [];
  const order: string[] = [];
  const fills: Fill[] = [];
  const sounds: number[] = [];
  const owed: number[] = [];
  const again: { hud: number; em: number; count: number }[] = [];
  const spawnCalls: { monsters: number; record: number }[] = [];
  let heldOverride: Stack[] | null = null;

  const externs: Record<string, number> = {
    rf_emergency_roll: FN.rf_emergency_roll,
    rf_emergency_cleared: FN.rf_emergency_cleared,
    rf_emergency_pause: FN.rf_emergency_pause,
    rf_emergency_unpause: FN.rf_emergency_unpause,
    rf_emergency_spawn: FN.rf_emergency_spawn,
    rf_endless_hold: FN.rf_endless_hold,
    rf_endless_pay: FN.rf_endless_pay,
    rf_endless_add_rewards: FN.rf_endless_add_rewards,
    rf_endless_on: FN.rf_endless_on,
    rf_overrun_on: FN.rf_overrun_on,
    rf_swarm_on: FN.rf_swarm_on,
    rf_add_booster: FN.rf_add_booster,
    rf_fill: FN.rf_fill,
    rf_window: FN.rf_window,
    rf_print: FN.rf_print,
    rf_hud_sprite: FN.rf_hud_sprite,
    rf_item_icon: FN.rf_item_icon,
    rf_item_name: FN.rf_item_name,
    rf_sound: FN.rf_sound,
    rf_pact_again: FN.rf_pact_again,
    rf_pact_owed: FN.rf_pact_owed,
    rf_pact_time_share: FN.rf_pact_time_share,
    rf_elite_undrawn: FN.rf_elite_undrawn,
    rf_perks_fortune_again: FN.rf_perks_fortune_again,
    rf_perks_second_hunt: FN.rf_perks_second_hunt,
    rf_perks_second_rewards: FN.rf_perks_second_rewards,
    rf_perks_village_points: FN.rf_perks_village_points,
    rf_reward_category: FN.rf_reward_category,
    rf_reward_lucky: FN.rf_reward_lucky,
    rf_reward_picked: FN.rf_reward_picked,
    rf_reward_tag_pick: FN.rf_reward_tag_pick,
    sceKernelGetSystemTimeLow: FN.sceKernelGetSystemTimeLow,
    rf_endless_net: NET_GLOBAL,
    rf_endless_net_online: NET_ONLINE,
    rf_endless_prices: PRICES,
    rf_emergency_stages: STAGES_GLOBAL,
    /* Where the quest loader decrypts with buffer 0: the file as loaded. */
    rf_emergency_default_buf: HEADER,
    /* The elders' health in the save: an offset, a number. */
    rf_emergency_elders: 0x6a54a,
    rf_monsters: MONSTERS_GLOBAL,
    rf_quest: QUEST_OBJECT_GLOBAL,
    rf_spawn_record: SPAWN_RECORD,
    rf_game_task: GAME_TASK,
    rf_printer: PRINTER_GLOBAL,
    rf_pad: PAD_GLOBAL,
    rf_sound_object: SOUND_OBJECT_GLOBAL,
    rf_hud_sprites: SPRITE_TABLE,
  };
  for (const name of options.missing ?? []) delete externs[name];

  const g = bootBlob({
    objects: decodeObjects(EMERGENCY_OBJECTS),
    externs,
    data: { rf_emergency_monsters: monsterTable() },
  });
  const { cpu } = g;

  cpu.setU32(STAGES_GLOBAL, STAGE_MANAGER);
  cpu.setU32(STAGE_MANAGER + 0x284, 3);
  cpu.setU32(NET_GLOBAL, NET_STATE);
  cpu.setU32(NET_STATE + NET_ONLINE, 0);
  cpu.setU32(MONSTERS_GLOBAL, MONSTER_MANAGER);
  cpu.setU32(QUEST_OBJECT_GLOBAL, QUEST);
  let capturedState = 0;
  cpu.native.set(SPAWN_RECORD, () => {
    cpu.setU16(CAUGHT_RECORD + 0x2e, capturedState);
    return CAUGHT_RECORD;
  });
  cpu.setU32(PRINTER_GLOBAL, PRINTER);
  cpu.setU8(PRINTER + 0x12c, 20);
  cpu.setU8(PRINTER + 0x12d, 20);
  cpu.setU8(PRINTER + 0x12f, 0);
  cpu.setU32(PAD_GLOBAL, PAD);
  cpu.setU32(SOUND_OBJECT_GLOBAL, SOUND_OBJECT);
  cpu.write(GAME_TASK + 0x20, Buffer.from("game_task"));
  cpu.write(ITEM_NAME_TEXT, Buffer.from("Item\0"));

  const table = (at: number, n: number): Stack[] => {
    const out: Stack[] = [];
    for (let k = 0; k < n; k++) out.push([cpu.u16(at + k * 4), cpu.u16(at + k * 4 + 2)]);
    return out;
  };

  cpu.native.set(FN.rf_emergency_roll, (c) => {
    rollCalls++;
    for (let k = 0; k < BOX_SLOTS; k++) {
      cpu.setU16(BOX + k * 4, 0);
      cpu.setU16(BOX + k * 4 + 2, 0);
    }
    rollStacks.slice(0, BOX_SLOTS).forEach(([item, amount], k) => {
      cpu.setU16(BOX + k * 4, item);
      cpu.setU16(BOX + k * 4 + 2, amount);
    });
    if (rollRewardDelta) {
      const q = c.reg[4]! >>> 0;
      cpu.setU32(q + Q_REWARD, (cpu.u32(q + Q_REWARD) + rollRewardDelta) >>> 0);
    }
    return 0;
  });
  cpu.native.set(FN.rf_emergency_cleared, (c) => {
    clearedCalls.push({ save: c.reg[4]! >>> 0, id: c.reg[5]! >>> 0 });
    return 0;
  });
  cpu.native.set(FN.rf_endless_hold, (c) => {
    const items = c.reg[4]! >>> 0;
    const cats = c.reg[5]! >>> 0;
    holdCalls++;
    const stacks = heldOverride ?? table(BOX, BOX_SLOTS).filter(([item, amount]) => item && amount);
    stacks.forEach(([item, amount], k) => {
      cpu.setU16(items + k * 4, item);
      cpu.setU16(items + k * 4 + 2, amount);
      cpu.setU8(cats + k, 1);
    });
    return stacks.length;
  });
  cpu.native.set(FN.rf_endless_pay, (c) => {
    order.push("pay");
    const items = c.reg[4]! >>> 0;
    const cats = c.reg[5]! >>> 0;
    const n = c.reg[6]! >>> 0;
    const times = c.reg[7]! >>> 0;
    payCalls.push({
      items: table(items, n),
      cats: Array.from({ length: n }, (_, k) => cpu.u8(cats + k)),
      n,
      times,
    });
    return 0;
  });
  cpu.native.set(FN.rf_endless_add_rewards, (c) => {
    order.push("add");
    const items = c.reg[4]! >>> 0;
    const n = c.reg[5]! >>> 0;
    const category = c.reg[6]! >>> 0;
    addCalls.push({ items: table(items, n), n, category });
    return 0;
  });
  cpu.native.set(FN.rf_endless_on, () => (endlessOn ? 1 : 0));
  cpu.native.set(FN.rf_overrun_on, () => (overrunOn ? 1 : 0));
  cpu.native.set(FN.rf_swarm_on, () => (swarmOn ? 1 : 0));
  /* The game's own pause and unpause, which only touch the save's byte. */
  cpu.native.set(FN.rf_emergency_pause, (c) => {
    pauseCalls++;
    if (pauseWorks) cpu.setU8((c.reg[4]! >>> 0) + RF_SAVE_PAUSE, RF_PAUSED);
    return 0;
  });
  cpu.native.set(FN.rf_emergency_unpause, (c) => {
    unpauseCalls++;
    cpu.setU8((c.reg[4]! >>> 0) + RF_SAVE_PAUSE, 0);
    return 0;
  });
  cpu.native.set(FN.rf_emergency_spawn, (c) => {
    spawnCalls.push({ monsters: c.reg[4]! >>> 0, record: c.reg[5]! >>> 0 });
    return SPAWNED + spawnCalls.length * 0x800;
  });
  cpu.native.set(FN.rf_pact_again, (c) => {
    again.push({ hud: c.reg[4]! >>> 0, em: c.reg[5]! >>> 0, count: c.reg[6]! >>> 0 });
    return 0;
  });
  cpu.native.set(FN.rf_pact_owed, (c) => {
    owed.push(c.reg[4]! >>> 0);
    return 0;
  });
  cpu.native.set(FN.rf_pact_time_share, () => timeShare);
  cpu.native.set(FN.rf_elite_undrawn, () => 0);
  cpu.native.set(FN.rf_add_booster, (c) => {
    booster = c.reg[4]! >>> 0;
    return 0;
  });
  cpu.native.set(FN.rf_fill, (c) => {
    fills.push({
      x: c.reg[5]! >>> 0,
      y: c.reg[6]! >>> 0,
      w: c.reg[7]! >>> 0,
      h: c.reg[8]! >>> 0,
      rgb: ((c.reg[9]! & 0xff) << 16) | ((c.reg[10]! & 0xff) << 8) | (c.reg[11]! & 0xff),
    });
    return 0;
  });
  cpu.native.set(FN.rf_window, () => 0);
  cpu.native.set(FN.rf_print, () => 0);
  cpu.native.set(FN.rf_hud_sprite, () => 0);
  cpu.native.set(FN.rf_item_icon, () => 0);
  cpu.native.set(FN.rf_item_name, () => ITEM_NAME_TEXT);
  cpu.native.set(FN.rf_sound, (c) => {
    sounds.push(c.reg[6]! >>> 0);
    return 0;
  });
  cpu.native.set(FN.sceKernelGetSystemTimeLow, () => clock >>> 0);

  const holding: number[] = [];
  /** The box's slots whose rewards Poogie's luck made, as rolled; and those tagged as they're put back. */
  const luck = new Set<number>();
  const tagged: { slot: number; lucky: boolean }[] = [];
  let pending = false;
  cpu.native.set(FN.rf_reward_lucky, (c) => (luck.has(c.reg[4]!) ? 1 : 0));
  cpu.native.set(FN.rf_reward_picked, (c) => {
    pending = c.reg[6] === 1;
    return 0;
  });
  cpu.native.set(FN.rf_reward_tag_pick, (c) => {
    tagged.push({ slot: c.reg[4]!, lucky: pending });
    pending = false;
    return 0;
  });
  let points = 0;
  cpu.native.set(FN.rf_perks_fortune_again, () => {
    options.onFortuneAgain?.(cpu);
    return 0;
  });
  cpu.native.set(FN.rf_perks_village_points, () => (points++, 0));
  cpu.native.set(FN.rf_perks_second_hunt, () => {
    secondHuntCalls++;
    return 0;
  });
  cpu.native.set(FN.rf_perks_second_rewards, (c) => {
    const carves = c.reg[6]! >>> 0;
    secondRewardCalls.push({ q: c.reg[4]! >>> 0, em: c.reg[5]! >>> 0, carves });
    order.push(carves ? "second:1" : "second:0");
    return 0;
  });
  const categories = new Map<number, number>();
  cpu.native.set(FN.rf_reward_category, (c) => categories.get(c.reg[4]!) ?? 0);

  g.init(0, SAVE);

  const waitsAt = saved("emergency_waits", SAVE);
  const waits = () => cpu.u8(waitsAt);
  const setWaits = (n: number) => cpu.setU8(waitsAt, n);
  /** A quest frame with the HUD hidden, and one with it drawn. */
  const blind = () => g.hook(0, HUD);
  const frame = () => {
    g.hook(1, HUD);
    blind();
  };
  const pad = (buttons = 0, stickX = 0x80, stickY = 0x80) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.setU8(CTRL + 8, stickX);
    cpu.setU8(CTRL + 9, stickY);
    g.hook(2, CTRL);
  };
  /** The quest loader's hook: `phase` of a struct rf_load, its buffer and result. */
  const load = (phase: number, buf = 0, result = 1) => {
    cpu.setU32(LOAD, QUEST);
    cpu.setU32(LOAD + 4, 0x1234);
    cpu.setU32(LOAD + 8, buf >>> 0);
    cpu.setU32(LOAD + 12, result >>> 0);
    cpu.setU32(LOAD + 16, phase);
    g.hook(3, LOAD);
  };
  /** A load begins: only its step 0 is a new quest's, whose last stake is lost. */
  const depart = (step = 0) => {
    cpu.setU8(QUEST + Q_LOADER_STEP, step);
    load(RF_LOAD_DEPART);
  };
  /** The loader returns, the file in `buf`, `result` 1 with the quest loaded. */
  const arrive = (buf = HEADER, result = 1) => load(RF_LOAD_AFTER, buf, result);

  function startHunt(
    opts: {
      rank?: number;
      em?: number;
      ems?: readonly number[];
      goalFlags?: number;
      goalEm?: number;
      arena?: number;
      id?: number;
      fileTime?: number;
      time?: number;
      reward?: number;
      penalty?: number;
      script?: number;
      scriptEnd?: number;
      ready?: number;
      waits?: number;
      hunterHp?: number;
      /** The load's first call: a departure by default, an acceptance in town. */
      phase?: number;
      /** Where the loader decrypted the file: HEADER by default, 0 its own buffer. */
      buf?: number;
      /** The loader's $v0: 1 with the quest loaded. */
      result?: number;
    } = {},
  ) {
    const em = opts.em ?? 1;
    const ems = opts.ems ?? [em];
    /* The quest file as the loader left it: its fields, its large monsters'
     * tables, and each wave's records. */
    cpu.fill(HEADER, 0x80, 0);
    cpu.fill(HEADER + FILE_TABLES, 0x200, 0);
    cpu.setU8(HEADER + HEADER_RANK, opts.rank ?? 2);
    cpu.setU32(HEADER + HEADER_ARENA, opts.arena ?? 0);
    cpu.setU32(HEADER + HEADER_TIME, (opts.fileTime ?? 40000) >>> 0);
    cpu.setU16(HEADER + HEADER_ID, opts.id ?? 0x1234);
    cpu.setU32(HEADER + HEADER_GOAL, GOAL_HUNT);
    cpu.setU32(HEADER + HEADER_LARGE, FILE_TABLES);
    ems.forEach((e, w) => {
      const wave = HEADER + FILE_TABLES + w * 0x10;
      cpu.setU16(wave, 1); /* one of it, out on track 0 */
      cpu.setU32(wave + 12, FILE_RECORDS + w * 0x40);
      const at = HEADER + FILE_RECORDS + w * 0x40;
      cpu.setU16(at, e);
      cpu.setU16(at + 60, 0xffff); /* the list's end */
    });
    cpu.fill(QUEST, 0x800, 0);
    cpu.setU32(QUEST + Q_HEADER, HEADER);
    cpu.setU8(QUEST + Q_STATE, 0);
    cpu.setU8(QUEST + Q_STEP, 0);
    cpu.setU8(QUEST + Q_FAILED, opts.scriptEnd ?? 0);
    cpu.setU32(QUEST + Q_TIME, (opts.time ?? 35000) >>> 0);
    cpu.setU32(QUEST + Q_REWARD, (opts.reward ?? 3000) >>> 0);
    cpu.setU32(QUEST + Q_PENALTY, (opts.penalty ?? 1000) >>> 0);
    cpu.setU16(QUEST + Q_SCRIPT, (opts.script ?? 7) & 0xffff);
    cpu.setU32(QUEST + Q_READY, (opts.ready ?? 0x1234) >>> 0);
    const t = QUEST + Q_TRACK;
    cpu.setU8(t + T_COUNT, ems.length);
    ems.forEach((e, k) => cpu.setU8(t + T_EM + k, e));
    for (let k = 0; k < WAVES; k++) cpu.setU32(t + T_RECORD + k * 4, k === 0 ? RECORD : 0);
    cpu.setU32(QUEST + Q_GOALS_SET, opts.goalFlags ?? 0x11);
    cpu.setU16(QUEST + Q_GOALS_SET + 4, (opts.goalEm ?? ems[ems.length - 1] ?? em) & 0xffff);
    cpu.setU16(QUEST + Q_GOALS_SET + 6, 1);
    cpu.fill(RECORD, 0x100, 0);
    cpu.setU16(RECORD, em);
    cpu.setU8(SAVE + SAVE_PHASE, HUNTING);
    cpu.setU8(SAVE + RF_SAVE_PAUSE, 0);
    setWaits(opts.waits ?? 9);
    cpu.setU32(HUD + HUD_HUNTER, HUNTER);
    cpu.setU16(HUNTER + UNIT_HP, opts.hunterHp ?? 100);
    cpu.setU8(HUD + HUD_MENU_OPEN, 0);
    /* The quest loader: a new load, then its return with the file. What comes
     * is settled here, once and for the hunt. */
    cpu.setU8(QUEST + Q_LOADER_STEP, 0);
    load(opts.phase ?? RF_LOAD_DEPART);
    arrive(opts.buf ?? HEADER, opts.result ?? 1);
    frame();
  }

  function finish(opts: { savePhase?: number; failed?: number } = {}) {
    cpu.setU8(SAVE + SAVE_PHASE, opts.savePhase ?? CLEARED);
    cpu.setU8(QUEST + Q_STATE, 1);
    cpu.setU8(QUEST + Q_STEP, 2);
    cpu.setU32(QUEST + Q_COUNTDOWN, 1);
    cpu.setU8(QUEST + Q_FAILED, opts.failed ?? CLEARED);
  }

  function offer(
    opts: Parameters<typeof startHunt>[0] & {
      equipmentBox?: Stack[];
      stacks?: Stack[];
      rewardDelta?: number;
      hunterHp?: number;
    } = {},
  ) {
    if (opts.stacks) rollStacks = opts.stacks;
    if (opts.rewardDelta != null) rollRewardDelta = opts.rewardDelta;
    startHunt(opts);
    if (opts.equipmentBox) setBox(opts.equipmentBox);
    finish();
    frame();
  }

  function setBox(stacks: readonly Stack[]) {
    for (let k = 0; k < BOX_SLOTS; k++) {
      cpu.setU16(BOX + k * 4, 0);
      cpu.setU16(BOX + k * 4 + 2, 0);
    }
    stacks.slice(0, BOX_SLOTS).forEach(([item, amount], k) => {
      cpu.setU16(BOX + k * 4, item);
      cpu.setU16(BOX + k * 4 + 2, amount);
    });
  }

  function settleWindow() {
    for (let k = 0; k < CONFIRM_AFTER; k++) pad(0);
  }
  function accept() {
    settleWindow();
    pad(BUTTON.up);
    pad(0);
    pad(BUTTON.cross);
  }
  function decline() {
    settleWindow();
    pad(BUTTON.cross);
  }

  function cursorCell() {
    fills.length = 0;
    blind(); /* the offer is drawn from the quest frame, stopped */
    const top = fills.find((f) => f.rgb === 0xffffff && f.w === 26 && f.h === 2);
    assert.ok(top, "the reward cursor is drawn");
    const col = (top.x + 2 - GRID_X) / STEP_X;
    const row = (top.y + 2 - GRID_Y) / STEP_Y;
    return row * COLS + col;
  }

  function callBooster(species: number) {
    cpu.setU8(MONSTER + UNIT_TYPE, species);
    cpu.fill(BOOST, 12, 0);
    cpu.call(booster, [MONSTER, 0, BOOST]);
    return {
      hp: cpu.u16(BOOST),
      attack: cpu.u16(BOOST + 2),
      defense: cpu.u16(BOOST + 4),
      idle: cpu.u16(BOOST + 6),
      speed: cpu.u16(BOOST + 8),
      less: cpu.u16(BOOST + 10),
    };
  }

  // As a feature's rewards callback asks whether they're only being held.
  const asks = 0x0894ff00;
  cpu.native.set(asks, () => {
    const regs = [...cpu.reg]; // a call in a call: the first one's registers back after
    if (cpu.call(g.symbol("rf_emergency_holding"), [])) holding.push(1);
    regs.forEach((value, k) => (cpu.reg[k] = value));
    return 0;
  });
  cpu.call(g.symbol("rf_on"), [4, asks]);

  return {
    cpu,
    g,
    luck,
    tagged,
    owed,
    again,
    waits,
    setWaits,
    frame,
    blind,
    pad,
    startHunt,
    finish,
    offer,
    setBox,
    settleWindow,
    accept,
    decline,
    cursorCell,
    callBooster,
    categories,
    depart,
    arrive,
    points: () => points,
    setCaptured: (on: boolean) => (capturedState = on ? 8 : 0),
    setTimeShare: (share: number) => (timeShare = share),
    setPauseWorks: (on: boolean) => (pauseWorks = on),
    setOverrunOn: (on: boolean) => (overrunOn = on),
    setSwarmOn: (on: boolean) => (swarmOn = on),
    get holding() {
      return holding;
    },
    get rollCalls() {
      return rollCalls;
    },
    get holdCalls() {
      return holdCalls;
    },
    get booster() {
      return booster;
    },
    get fills() {
      return fills;
    },
    get sounds() {
      return sounds;
    },
    get clearedCalls() {
      return clearedCalls;
    },
    get payCalls() {
      return payCalls;
    },
    get addCalls() {
      return addCalls;
    },
    get secondHuntCalls() {
      return secondHuntCalls;
    },
    get secondRewardCalls() {
      return secondRewardCalls;
    },
    get order() {
      return order;
    },
    get box() {
      return table(BOX, BOX_SLOTS);
    },
    get pauseCalls() {
      return pauseCalls;
    },
    get unpauseCalls() {
      return unpauseCalls;
    },
    get spawnCalls() {
      return spawnCalls;
    },
    setRoll(stacks: Stack[], delta = 0) {
      rollStacks = stacks;
      rollRewardDelta = delta;
    },
    setHeld(stacks: Stack[] | null) {
      heldOverride = stacks;
    },
    setClock(n: number) {
      clock = n;
    },
    setEndlessOn(on: boolean) {
      endlessOn = on;
    },
    setOnline(on: boolean) {
      cpu.setU32(NET_STATE + NET_ONLINE, on ? 1 : 0);
    },
    on() {
      return cpu.call(g.symbol("rf_emergency_on"), []) >>> 0;
    },
    unpaid() {
      return cpu.call(g.symbol("rf_emergency_unpaid"), []) >>> 0;
    },
    registerRewards(fn: (cpu: Cpu, q: number) => void) {
      const at = 0x08950000 + callbacks * 0x10;
      callbacks++;
      cpu.native.set(at, (c) => {
        fn(c, c.reg[4]! >>> 0);
        return 0;
      });
      cpu.call(g.symbol("rf_on"), [4, at]);
    },
  };
}

type Harness = ReturnType<typeof makeHarness>;

/** Takes the offer that's open, up to the second hunt's first frame. */
function reopen(h: Harness) {
  h.accept();
  h.pad(0);
  h.frame(); // the first monster's body
  h.frame();
  assert.equal(h.cpu.u8(QUEST + Q_STATE), 0, "the hunt is on again");
}

function assertRefused(h: Harness) {
  assert.equal(h.waits(), 3, "the count of hunts without an offer is left alone");
  assert.equal(h.rollCalls, 0, "the rewards are not rolled");
}

/** Sets the quest's main reward chances, and has the next quest frame note them. */
function loadMainRewards(h: Harness, chances: readonly number[]) {
  const tables = HEADER + 0x300;
  const { cpu } = h;
  cpu.setU32(HEADER + HEADER_REWARD, 5000);
  cpu.setU32(HEADER + HEADER_POINTS, 300);
  cpu.setU32(QUEST + Q_REWARDS, tables);
  cpu.setU16(tables, 7);
  cpu.setU16(tables + 8, 0x8000);
  cpu.setU8(tables + 8 + 3, 4);
  cpu.setU32(tables + 8 + 4, PAY_LIST);
  cpu.setU16(tables + 16, 0xffff);
  [...chances, 0xffff].forEach((chance, k) => cpu.setU16(HEADER + PAY_LIST + k * 6, chance));
  h.depart();
  h.arrive();
  h.frame();
  return PAY_LIST;
}

// --- What the departing load settles ---

test("the offer is settled as the quest is departed on, not as it clears", () => {
  const h = makeHarness();
  h.setClock(2); // the load's roll: 7, under the 17% at four waits
  h.startHunt({ waits: 4 });
  assert.equal(h.waits(), 4, "the roll isn't counted until the clear");
  h.setClock(0); // a roll at the clear would be 69, over it
  h.finish();
  h.frame();
  assert.equal(h.rollCalls, 1, "the load's roll is the one that counts");
  assert.equal(h.waits(), 0);
});

test("a hunt the load left without an offer gets none at its clear", () => {
  const h = makeHarness();
  h.setClock(0); // the load's roll: 69, over the 17% at four waits
  h.startHunt({ waits: 4 });
  h.setClock(2); // a roll at the clear would be 7, under it
  h.finish();
  h.frame();
  assert.equal(h.rollCalls, 0);
  assert.equal(h.waits(), 5, "it counts as a wait");
});

test("a quest accepted in town settles nothing: only a departing load does", () => {
  const h = makeHarness();
  h.startHunt({ waits: 3, phase: RF_LOAD_ACCEPT });
  h.finish();
  h.frame();
  assertRefused(h);
});

test("a load that comes back without the quest settles nothing", () => {
  const h = makeHarness();
  h.startHunt({ waits: 3, result: 0 });
  h.finish();
  h.frame();
  assertRefused(h);
});

test("a load with no buffer of its own reads the default one", () => {
  const h = makeHarness();
  h.startHunt({ waits: 9, buf: 0 });
  h.finish();
  h.frame();
  assert.equal(h.rollCalls, 1);
});

test("a load whose buffer isn't the game's memory settles nothing", () => {
  const h = makeHarness();
  h.startHunt({ waits: 3, buf: 0x1000 });
  h.finish();
  h.frame();
  assertRefused(h);
});

test("a hunt departed on online is never settled an offer", () => {
  const h = makeHarness();
  h.setOnline(true);
  h.startHunt({ waits: 3 });
  h.finish();
  h.frame();
  assertRefused(h);
});

test("a hunt departed on as an endless, overrun or swarm quest settles nothing", () => {
  for (const on of [
    (h: Harness) => h.setEndlessOn(true),
    (h: Harness) => h.setOverrunOn(true),
    (h: Harness) => h.setSwarmOn(true),
  ]) {
    const h = makeHarness();
    on(h);
    h.startHunt({ waits: 3 });
    h.finish();
    h.frame();
    assertRefused(h);
  }
});

test("a hunt that no kind fits is settled no offer, and doesn't count", () => {
  const h = makeHarness({ missing: ["rf_elite_undrawn"] });
  h.startHunt({ waits: 3 });
  h.finish();
  h.frame();
  assertRefused(h);
});

test("a hunt whose loaded file's tables can't be read is refused an offer", () => {
  const h = makeHarness();
  h.startHunt({ waits: 3 });
  h.cpu.setU32(HEADER + HEADER_LARGE, 0xf0000000);
  h.depart();
  h.arrive();
  h.finish();
  h.frame();
  assertRefused(h);
});

test("what comes is an elite of the quest's own species, by its own record", () => {
  const h = makeHarness();
  const { cpu, g } = h;
  h.startHunt({ waits: 9, em: 1 });
  assert.equal(cpu.u32(HEADER + HEADER_LARGE), FILE_TABLES, "the file keeps its own tables");
  assert.equal(cpu.u16(QUEST + Q_LOADED_FILE), 0, "and the game isn't told to read them again");
  assert.equal(cpu.u8(QUEST + Q_TRACK + T_COUNT), 1, "no wave is put into the track");
  h.finish();
  h.frame();
  reopen(h);
  cpu.setU8(MONSTER + UNIT_TYPE, 1);
  assert.equal(
    cpu.call(g.symbol("rf_emergency_elite"), [MONSTER]),
    1,
    "the second hunt's monster is told to the game as an elite",
  );
  cpu.setU8(MONSTER + UNIT_TYPE, 2);
  assert.equal(cpu.call(g.symbol("rf_emergency_elite"), [MONSTER]), 0, "another species isn't");
  assert.equal(cpu.u32(QUEST + Q_TRACK + T_RECORD + 4) >>> 0, RECORD, "the quest's own record");
});

// --- Eligibility ---

test("a cleared High Rank or G Rank hunt with a due offer is offered once", () => {
  for (const rank of [2, 5]) {
    const h = makeHarness();
    h.startHunt({ rank, waits: 9 });
    h.finish();
    h.frame();
    assert.equal(h.rollCalls, 1, `rank ${rank}`);
    assert.equal(h.cpu.u32(QUEST + Q_COUNTDOWN), 2, "the countdown is held at two");
    assert.equal(h.waits(), 0, "the count starts again");
  }
});

test("a Low Rank hunt is refused an offer", () => {
  const h = makeHarness();
  h.startHunt({ rank: 1, waits: 3 });
  h.finish();
  h.frame();
  assertRefused(h);
  h.cpu.setU32(QUEST + Q_COUNTDOWN, 1);
  h.frame();
  assertRefused(h);
});

test("a hunt whose save hasn't cleared is refused an offer", () => {
  const h = makeHarness();
  h.startHunt({ waits: 3 });
  h.finish({ savePhase: 5 });
  h.frame();
  assertRefused(h);
});

test("a hunt whose quest byte isn't cleared is refused an offer", () => {
  const h = makeHarness();
  h.startHunt({ waits: 3 });
  h.finish({ failed: 5 });
  h.frame();
  assertRefused(h);
});

test("the second hunt starts from the zenny as the first one's last frame left it", () => {
  const h = makeHarness();
  h.startHunt({ reward: 4000, penalty: 1334 });
  // Lost to a pact after the emergency's own look at that frame.
  h.cpu.setU32(QUEST + Q_REWARD, 3000);
  h.cpu.setU32(QUEST + Q_PENALTY, 1000);
  h.finish();
  h.cpu.setU32(QUEST + Q_COUNTDOWN, 30);
  h.frame();
  h.cpu.setU32(QUEST + Q_REWARD, 3700); // a bonus as it ended
  h.cpu.setU32(QUEST + Q_COUNTDOWN, 1);
  h.frame();
  h.accept();
  reopen(h);
  assert.equal(h.cpu.u32(QUEST + Q_REWARD), 3000);
  assert.equal(h.cpu.u32(QUEST + Q_PENALTY), 1000);
});

test("a hunt over as its hunter faints is refused an offer: the faint would be the second hunt's", () => {
  const h = makeHarness();
  h.startHunt({ waits: 3, hunterHp: 0 });
  h.finish();
  h.frame();
  assertRefused(h);
});

test("an online hunt is refused an offer", () => {
  const h = makeHarness();
  h.startHunt({ waits: 3 });
  h.finish();
  h.setOnline(true);
  h.frame();
  assertRefused(h);
});

test("an offline hunt with no network state loaded is still eligible", () => {
  const h = makeHarness();
  h.startHunt({ waits: 9 });
  h.finish();
  h.cpu.setU32(NET_GLOBAL, 0);
  h.frame();
  assert.equal(h.rollCalls, 1);
});

test("an endless hunt under way is refused an offer", () => {
  const h = makeHarness();
  h.startHunt({ waits: 3 });
  h.finish();
  h.setEndlessOn(true);
  h.frame();
  assertRefused(h);
});

test("an arena quest is refused an offer", () => {
  const h = makeHarness();
  h.startHunt({ arena: 1, waits: 3 });
  h.finish();
  h.frame();
  assertRefused(h);
});

test("a hunt whose goal isn't set is refused an offer", () => {
  const h = makeHarness();
  h.startHunt({ goalFlags: 0, waits: 3 });
  h.finish();
  h.frame();
  assertRefused(h);
});

test("a hunt whose goal isn't a hunt is refused an offer", () => {
  const h = makeHarness();
  h.startHunt({ goalFlags: 0x10, waits: 3 });
  h.finish();
  h.frame();
  assertRefused(h);
});

test("a hunt with no waves is refused an offer", () => {
  const h = makeHarness();
  h.startHunt({ ems: [], waits: 3 });
  h.finish();
  h.frame();
  assertRefused(h);
});

test("a hunt with five waves is refused an offer", () => {
  const h = makeHarness();
  h.startHunt({ ems: [1, 2, 3, 4, 5], waits: 3 });
  h.finish();
  h.frame();
  assertRefused(h);
});

test("a hunt whose last wave isn't the goal's monster is refused an offer", () => {
  const h = makeHarness();
  h.startHunt({ ems: [1, 2], goalEm: 1, waits: 3 });
  h.finish();
  h.frame();
  assertRefused(h);
});

test("a siege species is refused an offer", () => {
  for (const em of [7, 50, 55]) {
    const h = makeHarness();
    h.startHunt({ em, waits: 3 });
    h.finish();
    h.frame();
    assertRefused(h);
  }
});

test("a last wave species past the species table is refused an offer", () => {
  const h = makeHarness();
  h.startHunt({ em: 90, waits: 3 });
  h.finish();
  h.frame();
  assertRefused(h);
});

test("a hunt with no quest header is refused an offer", () => {
  const h = makeHarness();
  h.startHunt({ waits: 3 });
  h.cpu.setU32(QUEST + Q_HEADER, 0);
  h.finish();
  h.frame();
  assertRefused(h);
});

test("without the endless hunts' hooks or tables no hunt is offered", () => {
  for (const name of ["rf_endless_hold", "rf_endless_pay", "rf_endless_prices"]) {
    const h = makeHarness({ missing: [name] });
    h.startHunt({ waits: 3 });
    h.finish();
    h.frame();
    assertRefused(h);
  }
});

/*
 * emergency.ts links with the Guild perks on and the Endless hunts off, and
 * only endless.ts gives rf_endless_net.
 */
test("without the endless hunts' network state no hunt is offered", () => {
  const h = makeHarness({ missing: ["rf_endless_net"] });
  h.startHunt({ waits: 3 });
  h.finish();
  h.frame();
  assertRefused(h);
});

// --- The odds ---

test("a hunt without an offer adds one to the count of waits", () => {
  const h = makeHarness();
  h.setClock(0); // the load's roll is 69
  h.startHunt({ waits: 0 });
  h.finish();
  h.frame();
  assert.equal(h.rollCalls, 0);
  assert.equal(h.waits(), 1);
});

test("a hunt with an offer starts the count of waits over", () => {
  const h = makeHarness();
  h.setClock(2); // the load's roll is 7
  h.startHunt({ waits: 4 });
  h.finish();
  h.frame();
  assert.equal(h.rollCalls, 1);
  assert.equal(h.waits(), 0);
});

test("the offer chance, rolled at the load, is about five percent at zero waits and twenty-nine at eight", () => {
  const h = makeHarness();
  const trials = 500;
  const rate = (waits: number) => {
    let offered = 0;
    for (let k = 0; k < trials; k++) {
      h.setClock((Math.imul(k + 1, 2654435761) ^ (waits << 16)) >>> 0);
      h.startHunt({ waits });
      h.finish();
      h.frame();
      if (h.waits() === 0) offered++;
    }
    return offered / trials;
  };
  const five = rate(0);
  const twentyNine = rate(8);
  assert.ok(five > 0.02 && five < 0.09, `zero waits: ${(five * 100).toFixed(1)}%`);
  assert.ok(
    twentyNine > 0.22 && twentyNine < 0.36,
    `eight waits: ${(twentyNine * 100).toFixed(1)}%`,
  );
});

// --- While the offer is open ---

test("the offer isn't opened while the START menu is open and is once it's clear", () => {
  const h = makeHarness();
  h.startHunt({ waits: 9 });
  h.finish();
  h.cpu.setU8(HUD + HUD_MENU_OPEN, 1);
  h.frame();
  assert.equal(h.rollCalls, 0, "not while the menu is open");
  assert.equal(h.waits(), 9);
  assert.equal(h.cpu.u32(QUEST + Q_COUNTDOWN), 2, "the countdown is held at two");
  h.cpu.setU32(QUEST + Q_COUNTDOWN, 1);
  h.frame();
  assert.equal(h.rollCalls, 0);
  h.cpu.setU8(HUD + HUD_MENU_OPEN, 0);
  h.cpu.setU32(QUEST + Q_COUNTDOWN, 1);
  h.frame();
  assert.equal(h.rollCalls, 1, "once the menu is closed");
  assert.equal(h.waits(), 0);
});

test("without an offer due, the countdown isn't held by the START menu or a recent HUD", () => {
  for (const wait of ["menu", "hud"] as const) {
    const h = makeHarness();
    h.setClock(0); // the load's roll: 69, over the 5% at zero waits
    h.startHunt({ waits: 0 });
    h.finish();
    if (wait === "menu") {
      h.cpu.setU8(HUD + HUD_MENU_OPEN, 1);
    } else {
      h.cpu.setU8(QUEST + Q_STEP, 1); // not the wait's last frame: only unseen grows
      for (let k = 0; k < 3; k++) h.blind();
      h.cpu.setU8(QUEST + Q_STEP, 2);
    }
    h.blind();
    assert.equal(h.cpu.u32(QUEST + Q_COUNTDOWN), 1, `${wait}: as the game left it`);
    assert.equal(h.rollCalls, 0, wait);
  }
});

test("with an offer due, the countdown is held by the START menu or a recent HUD", () => {
  for (const wait of ["menu", "hud"] as const) {
    const h = makeHarness();
    h.startHunt({ waits: 9 });
    h.finish();
    if (wait === "menu") {
      h.cpu.setU8(HUD + HUD_MENU_OPEN, 1);
    } else {
      h.cpu.setU8(QUEST + Q_STEP, 1);
      for (let k = 0; k < 3; k++) h.blind();
      h.cpu.setU8(QUEST + Q_STEP, 2);
    }
    h.blind();
    assert.equal(h.cpu.u32(QUEST + Q_COUNTDOWN), 2, wait);
    assert.equal(h.rollCalls, 0, "the offer waits");
  }
});

test("the offer waits until the quest's end wait is on its last frame", () => {
  const h = makeHarness();
  h.startHunt({ waits: 9 });
  h.finish();
  h.cpu.setU8(QUEST + Q_STEP, 1);
  h.frame();
  assert.equal(h.rollCalls, 0, "not during the banner");
  h.cpu.setU8(QUEST + Q_STEP, 2);
  h.cpu.setU32(QUEST + Q_COUNTDOWN, 2);
  h.frame();
  assert.equal(h.rollCalls, 0, "not with more than one frame left");
  h.cpu.setU32(QUEST + Q_COUNTDOWN, 1);
  h.frame();
  assert.equal(h.rollCalls, 1, "with the last frame");
});

test("the supply box is what it was before the rewards roll", () => {
  const h = makeHarness();
  const supplies: Stack[] = [
    [1, 5],
    [2, 3],
    [31, 1],
  ];
  h.offer({
    waits: 9,
    stacks: [
      [100, 2],
      [101, 1],
    ],
    equipmentBox: supplies,
  });
  assert.equal(h.rollCalls, 1);
  assert.deepEqual(h.box.slice(0, 3), supplies, "the supply box is put back");
  assert.ok(
    h.box.slice(3).every(([item, amount]) => !item && !amount),
    "and the roll's rewards are held aside",
  );
});

test("the game is stopped once as the offer opens, and let go once on taking it", () => {
  const h = makeHarness();
  h.offer({ waits: 9 });
  assert.equal(h.pauseCalls, 1, "the game's pause, asked for once");
  assert.equal(h.cpu.u8(SAVE + RF_SAVE_PAUSE), RF_STOPPED, "taken as Whetstone's own stop");
  h.frame();
  h.blind();
  assert.equal(h.pauseCalls, 1, "and not asked for once a frame while it asks");
  assert.equal(h.cpu.u8(SAVE + RF_SAVE_PAUSE), RF_STOPPED);
  h.accept();
  h.frame(); // the answer: into CLEARING
  assert.equal(h.unpauseCalls, 1, "let go once");
  assert.equal(h.cpu.u8(SAVE + RF_SAVE_PAUSE), 0, "the game plays again");
  h.frame(); // reopened
  h.frame();
  assert.equal(h.unpauseCalls, 1, "and not let go again");
});

test("going home lets the game go on once", () => {
  const h = makeHarness();
  h.offer({ waits: 9 });
  h.decline();
  h.frame();
  assert.equal(h.unpauseCalls, 1, "let go once");
  assert.equal(h.cpu.u8(SAVE + RF_SAVE_PAUSE), 0);
  h.frame();
  assert.equal(h.unpauseCalls, 1, "only once");
});

test("the game's own pause is left alone: the offer isn't stopped over it", () => {
  const h = makeHarness();
  h.startHunt({ waits: 9 });
  h.finish();
  h.cpu.setU8(SAVE + RF_SAVE_PAUSE, RF_PAUSED); // the player paused
  h.frame();
  assert.equal(h.pauseCalls, 0, "the game's pause isn't asked for again");
  assert.equal(h.cpu.u8(SAVE + RF_SAVE_PAUSE), RF_PAUSED);
  h.accept();
  h.frame();
  assert.equal(h.unpauseCalls, 0, "and the answer doesn't lift what the game holds");
  assert.equal(h.cpu.u8(SAVE + RF_SAVE_PAUSE), RF_PAUSED);
});

test("a pause that doesn't take leaves the game running under the offer", () => {
  const h = makeHarness();
  h.setPauseWorks(false);
  h.offer({ waits: 9 });
  assert.equal(h.pauseCalls, 1, "the game's pause was asked for");
  assert.equal(h.cpu.u8(SAVE + RF_SAVE_PAUSE), 0, "but it didn't take");
  h.accept();
  h.frame();
  assert.equal(h.unpauseCalls, 0, "so the answer lifts nothing");
});

test("a game that went on by itself isn't unpauseed by the answer", () => {
  const h = makeHarness();
  h.offer({ waits: 9 });
  assert.equal(h.cpu.u8(SAVE + RF_SAVE_PAUSE), RF_STOPPED);
  h.cpu.setU8(SAVE + RF_SAVE_PAUSE, 0); // the game's own flow ran on
  h.accept();
  h.frame();
  assert.equal(h.unpauseCalls, 0, "the pause is already gone");
  assert.equal(h.cpu.u8(SAVE + RF_SAVE_PAUSE), 0);
});

test("a load still under way, its step past 0, leaves the offer alone", () => {
  const h = makeHarness();
  h.offer({
    waits: 9,
    stacks: [
      [100, 2],
      [101, 3],
    ],
  });
  h.depart(3); // the loader runs every frame; step 0 is the new load alone
  assert.equal(h.unpauseCalls, 0, "the game is still stopped under the offer");
  assert.equal(h.cpu.u8(SAVE + RF_SAVE_PAUSE), RF_STOPPED);
  h.g.hook(4, QUEST);
  assert.ok(
    h.box.slice(0, 2).every(([item, amount]) => !item && !amount),
    "nothing is paid",
  );
});

test("another quest loading during the offer lets the game go on and loses the stake", () => {
  const h = makeHarness();
  h.offer({
    waits: 9,
    stacks: [
      [100, 2],
      [101, 3],
    ],
  });
  h.owed.length = 0;
  h.depart();
  h.arrive();
  assert.equal(h.unpauseCalls, 1, "the game goes on with the load");
  assert.equal(h.cpu.u8(SAVE + RF_SAVE_PAUSE), 0);
  assert.deepEqual(h.owed, [0], "the stake is lost");
  h.g.hook(4, QUEST);
  assert.deepEqual(h.box.slice(0, 1), [[0, 0]], "and nothing is paid of it");
  assert.equal(h.on(), 0, "the second hunt never was");
});

test("confirm on the starting row, Go home, declines", () => {
  const h = makeHarness();
  h.offer({
    waits: 9,
    stacks: [
      [100, 2],
      [101, 3],
    ],
  });
  h.decline();
  h.frame();
  h.g.hook(4, QUEST);
  assert.equal(h.cpu.u8(QUEST + Q_STATE), 1, "the hunt isn't reopened");
  assert.deepEqual(
    h.box.slice(0, 2),
    [
      [100, 2],
      [101, 3],
    ],
    "the held stacks are paid",
  );
  assert.equal(h.payCalls.length, 0, "straight into the box, once");
});

test("up chooses Stay and hunt and confirm accepts", () => {
  const h = makeHarness();
  h.offer({ waits: 9 });
  h.accept();
  h.frame();
  h.frame();
  assert.equal(h.cpu.u8(QUEST + Q_STATE), 0, "the hunt is reopened");
  assert.equal(h.clearedCalls.length, 1);
});

test("back moves the cursor to Go home", () => {
  const h = makeHarness();
  h.offer({ waits: 9 });
  h.settleWindow();
  h.pad(BUTTON.up);
  h.pad(0);
  h.pad(BUTTON.circle);
  h.pad(0);
  h.pad(BUTTON.cross);
  h.pad(0);
  h.frame();
  assert.equal(h.cpu.u8(QUEST + Q_STATE), 1, "it declined rather than accepting");
  assert.equal(h.clearedCalls.length, 0);
});

test("a confirm press on an early pad frame does nothing", () => {
  const h = makeHarness();
  h.offer({ waits: 9 });
  h.pad(0);
  h.pad(BUTTON.cross);
  h.pad(0);
  h.frame();
  assert.equal(h.cpu.u8(QUEST + Q_STATE), 1);
  assert.equal(h.clearedCalls.length, 0);
});

test("left and right wrap around the rewards", () => {
  const h = makeHarness();
  h.offer({
    waits: 9,
    stacks: [
      [1234, 1],
      [1234, 2],
      [1234, 3],
    ],
  });
  assert.equal(h.cursorCell(), 0, "the cursor starts on the first reward");
  const press = (button: number) => {
    h.pad(0);
    h.pad(button);
    return h.cursorCell();
  };
  assert.equal(press(BUTTON.right), 1);
  assert.equal(press(BUTTON.right), 2);
  assert.equal(press(BUTTON.right), 0, "right wraps to the first");
  assert.equal(press(BUTTON.left), 2, "left wraps to the last");
  assert.equal(press(BUTTON.left), 1);
  assert.equal(press(BUTTON.left), 0);
});

test("the pad lock is taken while the window is open and only let go once every button is up", () => {
  const h = makeHarness();
  h.offer({ waits: 9 });
  h.pad(0);
  assert.equal(h.cpu.u8(PAD + PAD_LOCK), 1, "taken while the window is open");
  for (let k = 1; k < CONFIRM_AFTER; k++) h.pad(0);
  h.pad(BUTTON.cross);
  assert.equal(h.cpu.u8(PAD + PAD_LOCK), 1, "still held while the button is down");
  h.pad(BUTTON.cross);
  assert.equal(h.cpu.u8(PAD + PAD_LOCK), 1, "and for as long as any button is down");
  h.pad(0);
  assert.equal(h.cpu.u8(PAD + PAD_LOCK), 0, "let go once every button is up");
});

test("240 quest frames without the HUD being drawn leave the offer open", () => {
  const h = makeHarness();
  h.offer({
    waits: 9,
    stacks: [
      [100, 2],
      [101, 3],
    ],
  });
  for (let k = 1; k <= 240; k++) h.blind();
  h.g.hook(4, QUEST);
  assert.ok(
    h.box.slice(0, 2).every(([item, amount]) => !item && !amount),
    "the offer is still asking, nothing paid",
  );
  h.accept();
  h.pad(0);
  h.frame();
  h.frame();
  assert.equal(h.cpu.u8(QUEST + Q_STATE), 0, "and it can still be taken");
});

test("the hunter's health lost while the offer is open is no longer given back", () => {
  const h = makeHarness();
  h.offer({ waits: 9, hunterHp: 100 });
  h.cpu.setU16(HUNTER + UNIT_HP, 40);
  h.frame();
  assert.equal(h.cpu.u16(HUNTER + UNIT_HP), 40, "what was lost stays lost");
  h.cpu.setU16(HUNTER + UNIT_HP, 120);
  h.frame();
  assert.equal(h.cpu.u16(HUNTER + UNIT_HP), 120, "and what was gained stays");
});

test("a hunt with a pact sealed is offered one, and the pact goes with it", () => {
  const h = makeHarness();
  h.startHunt({ waits: 9 });
  h.finish();
  h.frame();
  assert.equal(h.rollCalls, 1, "a sealed pact no longer holds the offer back");
  reopen(h);
  assert.equal(h.again.length, 1, "the pact is told of the second hunt");
});

// --- Accepting ---

test("accepting waits at most ninety frames for a body that stays", () => {
  const h = makeHarness();
  h.offer({ waits: 9, em: 1 });
  h.cpu.setU32(MONSTER_MANAGER + MANAGER_MONSTERS, MONSTER);
  h.cpu.setU8(MONSTER + UNIT_TYPE, 1);
  h.cpu.setU8(MONSTER + UNIT_LIFE, 1);
  h.accept();
  h.pad(0);
  h.frame(); // into CLEARING
  for (let k = 0; k < 90; k++) {
    h.frame();
    assert.equal(h.cpu.u8(QUEST + Q_STATE), 1, `still waiting on frame ${k + 1}`);
    assert.equal(h.cpu.u8(MONSTER + UNIT_LIFE), UNIT_GONE);
  }
  h.frame();
  assert.equal(h.cpu.u8(QUEST + Q_STATE), 0, "then the hunt reopens");
});

test("a captured body goes though it has health left; a living one of its species stays", () => {
  for (const captured of [1, 0]) {
    const h = makeHarness();
    h.offer({ waits: 9, em: 1 });
    h.cpu.setU32(MONSTER_MANAGER + MANAGER_MONSTERS, MONSTER);
    h.cpu.setU8(MONSTER + UNIT_TYPE, 1);
    h.cpu.setU16(MONSTER + UNIT_HP, 500);
    h.cpu.setU8(MONSTER + UNIT_LIFE, 1);
    h.setCaptured(captured === 1);
    h.accept();
    h.pad(0);
    h.frame();
    h.frame();
    assert.equal(h.cpu.u8(MONSTER + UNIT_LIFE), captured ? UNIT_GONE : 1);
  }
});

test("a hunter who falls as the second hunt is about to begin goes home with the rewards", () => {
  const h = makeHarness();
  h.offer({ waits: 9 });
  h.accept();
  h.pad(0);
  h.frame(); // into CLEARING
  h.cpu.setU16(HUNTER + UNIT_HP, 0);
  h.frame();
  assert.equal(h.cpu.u8(QUEST + Q_STATE), 1, "not reopened");
  h.owed.length = 0;
  h.g.hook(4, QUEST);
  assert.deepEqual(h.owed, [1], "paid as going home is");
});

test("text on the right ends where it should in characters of several bytes", () => {
  const right = (name: string) => {
    const h = makeHarness();
    h.offer({ waits: 9, stacks: [[1, 1]] });
    h.cpu.write(ITEM_NAME_TEXT, Buffer.from(`${name}\0`));
    let end = 0;
    h.cpu.native.set(FN.rf_print, (c) => {
      const text = Buffer.from(c.string(c.reg[9]! >>> 0), "latin1").toString();
      if (text.endsWith(" x 1")) {
        const wide = [...text].reduce((n, ch) => n + (ch.charCodeAt(0) > 0xff ? 2 : 1), 0);
        end = c.reg[5]! + wide * 7;
      }
      return 0;
    });
    h.frame();
    return end;
  };
  const latin = right("Rathian Scale");
  assert.ok(latin > 0, "shown");
  assert.equal(right("\u96cc\u706b\u7adc\u306e\u9c57"), latin);
});

test("accepting reopens the quest with its state, clock, track and goals put back", () => {
  const h = makeHarness();
  h.startHunt({ em: 1, waits: 9, script: 7, scriptEnd: 4, ready: 0x1234 });
  h.cpu.setU8(QUEST + Q_WARNINGS, 1);
  h.cpu.setU32(QUEST + Q_PLAYED, 555);
  h.cpu.setU16(QUEST + Q_CAPTURED + 1 * 2, 5);
  h.cpu.setU8(QUEST + Q_BROKEN + 1, 1);
  h.cpu.setU8(QUEST + Q_GIVEN + 1, 1);
  h.cpu.setU8(QUEST + Q_GOALS_NEEDED, 2);
  const t = QUEST + Q_TRACK;
  h.cpu.setU8(QUEST + Q_FAILED, 6);
  h.cpu.setU8(t + T_QUANTITY, 3);
  h.cpu.setU8(t + T_REQUESTED + 1, 7);
  h.cpu.setU32(t + T_RECORD + 4, 0x0bad0000);
  h.cpu.setU8(RECORD + SPAWN_LEFT, 9);
  h.cpu.setU16(RECORD + SPAWN_STATE, 8);
  h.cpu.setU16(RECORD + SPAWN_HP, 123);
  h.cpu.setU8(RECORD + SPAWN_SLOT, 7);
  h.finish();
  h.frame();
  h.cpu.setU16(QUEST + Q_SCRIPT, 0xffff);
  h.cpu.setU32(QUEST + Q_READY, 0x9999);
  h.accept();
  h.pad(0);
  h.frame(); // into CLEARING
  h.frame(); // no body: reopened
  assert.equal(h.cpu.u8(QUEST + Q_STATE), 0);
  assert.equal(h.cpu.u8(QUEST + Q_STEP), 0);
  assert.equal(h.cpu.u8(QUEST + Q_FAILED), 4, "byte +6 is what it was in the hunt");
  assert.equal(h.cpu.u16(QUEST + Q_SCRIPT), 7);
  assert.equal(h.cpu.u32(QUEST + Q_PLAYED), 0);
  assert.equal(h.cpu.u32(QUEST + Q_READY), 0x1234);
  assert.equal(h.cpu.u8(SAVE + SAVE_PHASE), HUNTING);
  assert.equal(h.cpu.u32(HEADER + HEADER_TIME), TICKS);
  assert.equal(h.cpu.u32(QUEST + Q_TIME), TICKS);
  assert.equal(h.cpu.u32(QUEST + Q_REWARD), 3000);
  assert.equal(h.cpu.u8(QUEST + Q_WARNINGS), 2);
  assert.equal(h.cpu.u32(QUEST + Q_GOALS_SET), 0x11);
  assert.equal(h.cpu.u8(QUEST + Q_GOALS_NEEDED), 1);
  assert.equal(
    h.cpu.u16(QUEST + Q_LOADED_FILE),
    0xffff,
    "its clock was changed: read again next time",
  );
  assert.equal(h.cpu.u16(QUEST + Q_CAPTURED + 2), 0);
  assert.equal(h.cpu.u8(QUEST + Q_BROKEN + 1), 0);
  assert.equal(h.cpu.u8(QUEST + Q_GIVEN + 1), 0);
  assert.equal(h.cpu.u8(t + T_COUNT), 2, "a wave is added");
  assert.equal(h.cpu.u8(t + T_CURRENT), 1);
  assert.equal(h.cpu.u8(t + T_EM + 1), 1);
  assert.equal(h.cpu.u8(t + T_QUANTITY + 1), 1);
  assert.equal(h.cpu.u8(t + T_REQUESTED + 1), 0);
  assert.equal(h.cpu.u32(t + T_RECORD + 4), RECORD, "the same record again");
  assert.equal(h.cpu.u8(RECORD + SPAWN_LEFT), 1);
  assert.equal(h.cpu.u16(RECORD + SPAWN_STATE), 2);
  assert.equal(h.cpu.u16(RECORD + SPAWN_HP), 0xffff);
  assert.equal(h.cpu.u8(RECORD + SPAWN_SLOT), 0xff);
  for (let g = 0; g < 4; g++) {
    const goal = QUEST + Q_GOALS + g * 8;
    const set = g % 2 === 0;
    assert.equal(h.cpu.u32(goal), set ? 0x11 : 0);
    assert.equal(h.cpu.u16(goal + 4), set ? 1 : 0);
    assert.equal(h.cpu.u16(goal + 6), set ? 1 : 0);
  }
  assert.equal(h.clearedCalls.length, 1);
  assert.deepEqual(h.clearedCalls[0], { save: SAVE, id: 0x1234 });
});

test("a confirm press on the 20th pad frame does nothing, and on the next accepts", () => {
  for (const [idle, accepted] of [
    [CONFIRM_AFTER - 1, false],
    [CONFIRM_AFTER, true],
  ] as const) {
    const h = makeHarness();
    h.offer({ waits: 9 });
    for (let k = 0; k < idle - 2; k++) h.pad(0);
    h.pad(BUTTON.up);
    h.pad(0);
    h.pad(BUTTON.cross);
    h.frame();
    h.frame();
    assert.equal(h.cpu.u8(QUEST + Q_STATE), accepted ? 0 : 1, `after ${idle} frames`);
  }
});

test("accepting tells the pact of the second hunt, by the HUD and its monster", () => {
  const h = makeHarness();
  h.offer({ waits: 9, em: 1 });
  reopen(h);
  assert.deepEqual(h.again, [{ hud: HUD, em: 1, count: 1 }]);
});

test("a pact's share of the clock shortens the second hunt's twenty minutes, rounded up", () => {
  const h = makeHarness();
  h.setTimeShare(3);
  h.offer({ waits: 9 });
  reopen(h);
  assert.equal(h.cpu.u32(QUEST + Q_TIME), 7 * 60 * 30, "a third of twenty minutes, rounded up");
  assert.equal(h.cpu.u32(HEADER + HEADER_TIME), 7 * 60 * 30);
});

test("a hunt left with no zenny, or whose faints cost none, is refused an offer", () => {
  for (const pay of [{ reward: 0 }, { penalty: 0 }]) {
    const h = makeHarness();
    h.startHunt({ waits: 3, ...pay });
    h.finish();
    h.frame();
    assertRefused(h);
  }
  const h = makeHarness();
  h.startHunt({ waits: 3 });
  h.finish();
  h.cpu.setU32(QUEST + Q_REWARD, 0); // a pact took it as the hunt ended
  h.frame();
  assertRefused(h);
});

test("what's added to the zenny as the hunt ends gives no faints back", () => {
  const h = makeHarness();
  h.startHunt({ waits: 9, reward: 1000, penalty: 1000 });
  h.finish();
  // The features that add to it (Guild Insurance, a jackpot's speed bonus) come after the emergency in a frame.
  h.cpu.setU32(QUEST + Q_COUNTDOWN, 30);
  h.frame();
  h.cpu.setU32(QUEST + Q_COUNTDOWN, 1);
  h.cpu.setU32(QUEST + Q_REWARD, 3000);
  h.cpu.setU32(QUEST + Q_PENALTY, 1500);
  h.frame();
  reopen(h);
  assert.equal(h.cpu.u32(QUEST + Q_REWARD), 1000);
  assert.equal(h.cpu.u32(QUEST + Q_PENALTY), 1000);
  h.finish();
  h.frame();
  assert.equal(h.cpu.u32(QUEST + Q_REWARD), 7000, "but it's paid, twice");
});

test("accepting calls the Fortune again hook once before writing the plain chances back", () => {
  const seen: number[] = [];
  const h = makeHarness({
    onFortuneAgain: (cpu) => seen.push(cpu.u16(HEADER + PAY_LIST)),
  });
  h.startHunt({ waits: 9 });
  const list = loadMainRewards(h, [60, 40]);
  h.finish();
  h.frame();
  assert.equal(h.rollCalls, 1, "the offer is open");
  seen.length = 0; // as each quest starts, too
  h.cpu.setU16(HEADER + list, 120); // Fortune doubled the main reward on the hunt
  h.cpu.setU16(HEADER + list + 6, 80);
  h.accept();
  h.pad(0);
  h.frame(); // into CLEARING
  h.frame(); // reopened
  assert.deepEqual(seen, [120], "called once, with the doubled chance still there");
  assert.equal(h.cpu.u16(HEADER + list), 60, "then the plain chance is put back");
  assert.equal(h.cpu.u16(HEADER + list + 6), 40);
});

test("the chances put back are the quest's own, though Fortune's were still on them as it started", () => {
  let on = true; // from the quest left before, whose file is still there
  const h = makeHarness({
    onFortuneAgain: (cpu) => {
      if (on && cpu.u16(HEADER + PAY_LIST) === 120) cpu.setU16(HEADER + PAY_LIST, 60);
    },
  });
  h.startHunt({ waits: 9 });
  const list = loadMainRewards(h, [120, 40]);
  on = false;
  h.finish();
  h.frame();
  reopen(h);
  assert.equal(h.cpu.u16(HEADER + list), 60);
});

test("accepting still puts the plain chances back with the Fortune again hook unlinked", () => {
  const h = makeHarness({ missing: ["rf_perks_fortune_again"] });
  h.startHunt({ waits: 9 });
  const list = loadMainRewards(h, [60, 40]);
  h.finish();
  h.frame();
  h.cpu.setU16(HEADER + list, 120);
  reopen(h);
  assert.equal(h.cpu.u16(HEADER + list), 60);
  assert.equal(h.cpu.u16(HEADER + list + 6), 40);
});

test("the file has its own chances back for the next quest, won or turned down", () => {
  for (const end of ["win", "home"] as const) {
    let again = 0;
    const h = makeHarness({ onFortuneAgain: () => again++ });
    h.offer({ waits: 9 });
    if (end === "home") h.decline();
    else (reopen(h), h.finish());
    h.frame();
    const before = again;
    h.g.hook(4, QUEST);
    assert.equal(again, before + 1, end);
  }
});

test("a clock cut by a Time limit has only the warnings still ahead of it", () => {
  for (const [share, warnings] of [
    [1, 2],
    [3, 1], // 7 minutes
    [5, 0], // 4 minutes
  ] as const) {
    const h = makeHarness();
    h.setTimeShare(share);
    h.offer({ waits: 9 });
    reopen(h);
    assert.equal(h.cpu.u8(QUEST + Q_WARNINGS), warnings);
  }
});

test("the stake is known as such once it's in the reward", () => {
  const h = makeHarness();
  const stake = () => h.cpu.call(h.g.symbol("rf_emergency_stake"), []) >>> 0;
  h.offer({ waits: 9 });
  assert.equal(stake(), 0);
  const first = h.cpu.u32(QUEST + Q_REWARD);
  reopen(h);
  assert.equal(stake(), 0, "not won yet");
  const bare = h.cpu.u32(QUEST + Q_REWARD);
  h.finish();
  h.frame();
  assert.equal(stake(), 2 * first);
  assert.equal(h.cpu.u32(QUEST + Q_REWARD), bare + stake());
});

test("the second hunt is paid by the quest file as it was loaded", () => {
  const h = makeHarness();
  const list = 0x400;
  const tables = HEADER + 0x300;
  const { cpu } = h;
  h.startHunt({ waits: 9 });
  // The file as the loader read it: 5000z, 300 points, four draws.
  cpu.setU32(HEADER + HEADER_REWARD, 5000);
  cpu.setU32(HEADER + HEADER_POINTS, 300);
  cpu.setU32(QUEST + Q_REWARDS, tables);
  cpu.setU16(tables, 7);
  cpu.setU16(tables + 8, 0x8000);
  cpu.setU8(tables + 8 + 3, 4);
  cpu.setU32(tables + 8 + 4, list);
  cpu.setU16(tables + 16, 0xffff);
  [60, 40, 0xffff].forEach((chance, k) => cpu.setU16(HEADER + list + k * 6, chance));
  h.depart();
  h.arrive(); // the file read again: what was loaded is what's kept
  h.frame();
  // A pact's and an elite's additions.
  cpu.setU32(HEADER + HEADER_REWARD, 9000);
  cpu.setU32(HEADER + HEADER_POINTS, 450);
  cpu.setU8(tables + 8 + 3, 7);
  cpu.setU16(HEADER + list + 6, 80);
  h.finish();
  h.frame();
  assert.equal(cpu.u8(tables + 8 + 3), 7, "the first hunt's roll has them");
  reopen(h);
  assert.equal(cpu.u32(HEADER + HEADER_REWARD), 5000);
  assert.equal(cpu.u32(HEADER + HEADER_POINTS), 300);
  assert.equal(cpu.u8(tables + 8 + 3), 4);
  assert.equal(cpu.u16(HEADER + list), 60);
  assert.equal(cpu.u16(HEADER + list + 6), 40);
  h.finish();
  h.frame();
  assert.equal(cpu.u32(HEADER + HEADER_POINTS), 300 + 2 * 450, "the first hunt's points, twice");
});

test("the first hunt's captures and breaks are out of the second's roll, and back for the records", () => {
  for (const won of [true, false]) {
    const h = makeHarness();
    const { cpu } = h;
    const caught = QUEST + Q_CAPTURED;
    h.startHunt({ waits: 9, em: 1 });
    cpu.setU16(caught + 2, 1);
    cpu.setU16(caught + 5 * 2, 2);
    cpu.setU8(QUEST + Q_BROKEN + 1, 1);
    cpu.setU8(QUEST + Q_GIVEN + 5, 4);
    h.finish();
    h.frame();
    reopen(h);
    assert.equal(cpu.u16(caught + 2), 0);
    assert.equal(cpu.u16(caught + 10), 0, "another species' too");
    const aside = (em: number) => cpu.call(h.g.symbol("rf_emergency_aside"), [em]) >>> 0;
    assert.deepEqual([aside(1), aside(5), aside(91)], [0x10001, 2, 0], "said to who counts them");
    cpu.setU16(caught + 2, 1);
    cpu.setU8(QUEST + Q_BROKEN + 1, 2);
    if (won) {
      h.finish();
      h.frame();
      assert.equal(cpu.u16(caught + 2), 1, "as the game rolls");
      h.g.hook(4, QUEST);
    } else {
      cpu.setU8(SAVE + SAVE_PHASE, 5);
      h.frame();
    }
    assert.equal(cpu.u16(caught + 2), 2);
    assert.equal(cpu.u16(caught + 10), 2);
    assert.equal(cpu.u8(QUEST + Q_BROKEN + 1), 3);
    assert.equal(cpu.u8(QUEST + Q_GIVEN + 5), 4);
    assert.equal(aside(1), 0, "back in the quest's own");
    h.frame();
    assert.equal(cpu.u16(caught + 2), 2, "once");
    assert.equal(h.on(), 0);
  }
});

test("the Guild Points of the clear wait for the rewards: once on a win or going home, none on a loss", () => {
  for (const end of ["win", "home", "lose"] as const) {
    const h = makeHarness();
    h.offer({ waits: 9 });
    assert.deepEqual(h.holding, [1], "features are told the rewards are only held");
    assert.equal(h.points(), 0, end);
    if (end === "home") h.decline();
    else reopen(h);
    if (end === "win") h.finish();
    if (end === "lose") h.cpu.setU8(SAVE + SAVE_PHASE, 5);
    h.frame();
    if (end !== "lose") h.g.hook(4, QUEST);
    assert.equal(h.points(), end === "lose" ? 0 : 1, end);
  }
});

test("a win's zenny stops at the screens' six digits", () => {
  const h = makeHarness();
  h.offer({ waits: 9, reward: 400_000, penalty: 100_000 });
  reopen(h);
  h.finish();
  h.frame();
  assert.equal(h.cpu.u32(QUEST + Q_REWARD), 999_999);
});

test("a win keeps Poogie's luck on the first hunt's rewards that are in the box", () => {
  const h = makeHarness();
  h.luck.add(1);
  h.offer({
    waits: 9,
    stacks: [
      [100, 2],
      [101, 3],
    ],
  });
  reopen(h);
  h.finish();
  h.frame();
  h.setBox([
    [300, 1],
    [101, 6],
    [101, 1],
  ]);
  h.categories.set(1, 1).set(2, 4);
  h.g.hook(4, QUEST);
  assert.deepEqual(h.tagged, [{ slot: 1, lucky: true }], "not another category's of the same item");
});

// --- Winning and declining ---

test("a win keeps Poogie's luck on held rewards of 32 kinds or fewer, and drops it past 32", () => {
  for (const [kinds, tags] of [
    [32, [{ slot: 0, lucky: true }]],
    [33, []],
  ] as const) {
    const h = makeHarness();
    const held: Stack[] = Array.from({ length: kinds }, (_, k) => [200 + k, k + 1]);
    h.setHeld(held);
    h.luck.add(0);
    h.offer({ waits: 9, em: 1, stacks: [[200, 1]] });
    reopen(h);
    h.finish();
    h.frame();
    h.setBox([[200, 1]]);
    h.categories.set(0, 1);
    h.g.hook(4, QUEST);
    assert.deepEqual(h.tagged, tags, `${kinds} kinds`);
  }
});

test("the second hunt tells the spoils to forget its bodies on each played frame until its monster is seen alive, and never after", () => {
  const h = makeHarness();
  h.offer({ waits: 9, em: 1 });
  assert.equal(h.secondHuntCalls, 0, "nothing before the second hunt");
  reopen(h);
  assert.equal(h.secondHuntCalls, 0, "the reopen frame was still the first hunt's");
  h.frame();
  assert.equal(h.secondHuntCalls, 1, "the first played frame");
  h.frame();
  h.frame();
  assert.equal(h.secondHuntCalls, 3, "each played frame");
  h.cpu.setU8(SAVE + RF_SAVE_PAUSE, RF_PAUSED);
  h.frame();
  assert.equal(h.secondHuntCalls, 3, "not a frame the game paused");
  h.cpu.setU8(SAVE + RF_SAVE_PAUSE, 0);
  h.cpu.setU32(MONSTER_MANAGER + MANAGER_MONSTERS, MONSTER);
  h.cpu.setU8(MONSTER + UNIT_TYPE, 1);
  h.cpu.setU16(MONSTER + UNIT_HP, 100);
  h.frame();
  assert.equal(h.secondHuntCalls, 4, "still asked on the frame it's first seen alive");
  h.frame();
  h.frame();
  assert.equal(h.secondHuntCalls, 4, "never after");
});

test("a win tells the spoils of the second species' Hoard before the held pay and its carves after the rare part", () => {
  const h = makeHarness();
  h.offer({ waits: 9, em: 1, rank: 2 });
  reopen(h);
  h.finish();
  h.frame();
  h.order.length = 0;
  h.g.hook(4, QUEST);
  assert.deepEqual(
    h.secondRewardCalls,
    [
      { q: QUEST, em: 1, carves: 0 },
      { q: QUEST, em: 1, carves: 1 },
    ],
    "the Hoard then the carves, for the second hunt's monster",
  );
  assert.deepEqual(h.order, ["second:0", "pay", "add", "second:1"]);
  assert.equal(h.addCalls.length, 1, "one rare part was added");
});

test("a loss or going home tells the spoils nothing of the second hunt", () => {
  for (const end of ["home", "lose"] as const) {
    const h = makeHarness();
    h.offer({ waits: 9, em: 1 });
    if (end === "home") {
      h.decline();
      h.frame();
      assert.equal(h.secondHuntCalls, 0, "going home: no second hunt");
    } else {
      reopen(h);
      h.cpu.setU8(SAVE + SAVE_PHASE, 5);
      h.frame();
    }
    h.g.hook(4, QUEST);
    assert.deepEqual(h.secondRewardCalls, [], end);
  }
});

test("a win, going home and a loss all work with the spoils' second-hunt hooks unlinked", () => {
  const missing = ["rf_perks_second_hunt", "rf_perks_second_rewards"];

  const win = makeHarness({ missing });
  win.offer({
    waits: 9,
    em: 1,
    stacks: [
      [100, 2],
      [101, 3],
    ],
  });
  reopen(win);
  win.frame();
  win.finish();
  win.frame();
  win.g.hook(4, QUEST);
  assert.equal(win.payCalls.length, 1);
  assert.equal(win.payCalls[0]!.times, 2);
  assert.equal(win.addCalls.length, 1, "the rare part still added");

  const home = makeHarness({ missing });
  home.offer({
    waits: 9,
    em: 1,
    stacks: [
      [100, 2],
      [101, 3],
    ],
  });
  home.decline();
  home.frame();
  home.g.hook(4, QUEST);
  assert.deepEqual(
    home.box.slice(0, 2),
    [
      [100, 2],
      [101, 3],
    ],
    "the held stacks still paid",
  );

  const lose = makeHarness({ missing });
  lose.offer({
    waits: 9,
    em: 1,
    stacks: [
      [100, 2],
      [101, 3],
    ],
  });
  reopen(lose);
  lose.cpu.setU8(SAVE + SAVE_PHASE, 5);
  lose.frame();
  lose.g.hook(4, QUEST);
  assert.equal(lose.payCalls.length, 0, "nothing on a loss");
  assert.equal(lose.addCalls.length, 0);
});

test("winning pays the held rewards twice, adds one rare part and the held zenny", () => {
  const h = makeHarness();
  let callbacks = 0;
  h.registerRewards((cpu, q) => {
    callbacks++;
    cpu.setU32(q + Q_REWARD, (cpu.u32(q + Q_REWARD) + 500) >>> 0);
  });
  h.offer({
    waits: 9,
    em: 1,
    rank: 2,
    stacks: [
      [100, 2],
      [101, 3],
    ],
    reward: 3000,
  });
  assert.equal(callbacks, 1, "the first roll's callbacks counted the clear");
  callbacks = 0;
  h.accept();
  h.pad(0);
  h.frame(); // CLEARING
  h.frame(); // reopened
  h.finish();
  h.frame(); // won
  assert.equal(
    h.cpu.u32(QUEST + Q_REWARD),
    10_000,
    "the held zenny of 3500 twice over the 3000 bare",
  );
  h.g.hook(4, QUEST);
  assert.equal(callbacks, 0, "other rewards callbacks don't run for this roll");
  assert.equal(h.payCalls.length, 1);
  assert.equal(h.payCalls[0]!.times, 2);
  assert.deepEqual(h.payCalls[0]!.items, [
    [100, 2],
    [101, 3],
  ]);
  assert.equal(h.addCalls.length, 1);
  assert.equal(h.addCalls[0]!.n, 1);
  assert.equal(h.addCalls[0]!.category, 2);
  const [part, amount] = h.addCalls[0]!.items[0]!;
  assert.ok([524, 529, 530, 523].includes(part), `rare part ${part}`);
  assert.equal(amount, 1);
});

test("declining pays exactly the held stacks, once", () => {
  const h = makeHarness();
  let callbacks = 0;
  h.registerRewards(() => callbacks++);
  h.offer({
    waits: 9,
    stacks: [
      [100, 2],
      [101, 3],
    ],
    equipmentBox: [[7, 1]],
  });
  assert.equal(callbacks, 1);
  callbacks = 0;
  h.decline();
  h.frame();
  h.g.hook(4, QUEST);
  assert.equal(callbacks, 0, "no other callback settles this");
  assert.equal(h.payCalls.length, 0);
  assert.equal(h.addCalls.length, 0);
  assert.deepEqual(h.box.slice(0, 3), [
    [100, 2],
    [101, 3],
    [0, 0],
  ]);
  assert.ok(h.box.slice(3).every(([item, amount]) => !item && !amount));
  h.g.hook(4, QUEST);
  assert.equal(callbacks, 1, "a later rewards roll is the game's own");
  assert.deepEqual(
    h.box.slice(0, 3),
    [
      [100, 2],
      [101, 3],
      [0, 0],
    ],
    "and pays nothing more",
  );
});

test("declining keeps Poogie's luck on the rewards it made", () => {
  const h = makeHarness();
  h.luck.add(2);
  h.offer({
    waits: 9,
    stacks: [
      [100, 2],
      [0, 0],
      [101, 3],
      [102, 1],
    ],
  });
  h.decline();
  h.frame();
  h.g.hook(4, QUEST);
  assert.deepEqual(h.tagged, [
    { slot: 0, lucky: false },
    { slot: 1, lucky: true },
    { slot: 2, lucky: false },
  ]);
});

test("declining more kinds than the box holds pays them once through the endless pile", () => {
  const h = makeHarness();
  const many: Stack[] = Array.from({ length: 33 }, (_, k) => [200 + k, k + 1]);
  h.setHeld(many);
  h.offer({ waits: 9, stacks: many.slice(0, 32), equipmentBox: [[7, 1]] });
  h.decline();
  h.frame();
  h.g.hook(4, QUEST);
  assert.equal(h.payCalls.length, 1);
  assert.equal(h.payCalls[0]!.n, 33);
  assert.equal(h.payCalls[0]!.times, 1);
  assert.deepEqual(h.payCalls[0]!.items, many);
  assert.ok(
    h.box.every(([item, amount]) => !item && !amount),
    "the box is cleared first",
  );
});

test("the pact is paid its share: twice on a win, once going home, nothing on a loss", () => {
  for (const [end, times] of [
    ["win", 2],
    ["home", 1],
    ["lose", 0],
  ] as const) {
    const h = makeHarness();
    h.offer({ waits: 9 });
    h.owed.length = 0;
    if (end === "home") {
      h.decline();
      h.frame();
    } else {
      reopen(h);
      if (end === "lose") h.cpu.setU8(SAVE + SAVE_PHASE, 5);
      else h.finish();
      h.frame();
    }
    if (end !== "lose") h.g.hook(4, QUEST);
    assert.deepEqual(h.owed, [times], end);
  }
});

// --- Losing and the next quest ---

test("a losing second hunt pays nothing and the next quest gets its own rewards", () => {
  const h = makeHarness();
  let callbacks = 0;
  let ownRewards = false;
  h.registerRewards((cpu, _q) => {
    callbacks++;
    if (ownRewards) {
      cpu.setU16(BOX, 777);
      cpu.setU16(BOX + 2, 1);
    }
  });
  h.offer({
    waits: 9,
    stacks: [
      [100, 2],
      [101, 3],
    ],
    equipmentBox: [[7, 1]],
  });
  h.accept();
  h.pad(0);
  h.frame();
  h.frame(); // reopened
  assert.equal(h.cpu.u8(QUEST + Q_STATE), 0);
  callbacks = 0;
  h.finish({ savePhase: 5, failed: 5 });
  h.frame();
  assert.equal(h.payCalls.length, 0, "nothing is paid");
  assert.equal(h.addCalls.length, 0);
  h.g.hook(4, QUEST);
  assert.equal(h.payCalls.length, 0);
  assert.equal(h.addCalls.length, 0);
  assert.deepEqual(h.box.slice(0, 1), [[7, 1]], "the stake isn't put back");
  // The next quest, after its load hook, clears without an offer.
  callbacks = 0;
  ownRewards = true;
  h.setBox([]);
  h.startHunt({ rank: 1, waits: 9, reward: 7777, id: 0x2222 });
  h.finish();
  h.frame();
  assert.equal(h.rollCalls, 1, "only the first hunt rolled an offer's rewards");
  callbacks = 0;
  h.g.hook(4, QUEST);
  assert.equal(callbacks, 1, "the next quest's own rewards callback runs");
  assert.deepEqual(h.box.slice(0, 1), [[777, 1]], "its own rewards, not the old stake");
  assert.equal(h.payCalls.length, 0);
  assert.equal(h.addCalls.length, 0);
});

// --- Emergency state and the booster ---

test("rf_emergency_on is off before and during the offer, on in the second hunt and off after the next quest loads", () => {
  const h = makeHarness();
  h.startHunt({ waits: 9, em: 1 });
  assert.equal(h.on(), 0, "before the offer");
  h.finish();
  h.frame();
  assert.equal(h.on(), 0, "during the offer");
  h.accept();
  h.pad(0);
  h.frame();
  h.frame(); // reopened
  assert.equal(h.cpu.u8(QUEST + Q_STATE), 0);
  assert.equal(h.on(), 1, "in the second hunt");
  h.depart();
  assert.equal(h.on(), 0, "after a quest load hook");
});

test("rf_emergency_unpaid is 0 around the offer, 1 from the second hunt until won, and 0 after another quest loads", () => {
  const lost = makeHarness();
  lost.startHunt({ waits: 9, em: 1 });
  assert.equal(lost.unpaid(), 0, "before the offer");
  lost.finish();
  lost.frame();
  assert.equal(lost.unpaid(), 0, "during the offer");
  lost.accept();
  lost.pad(0);
  lost.frame(); // into CLEARING
  lost.frame(); // reopened
  assert.equal(lost.cpu.u8(QUEST + Q_STATE), 0, "the second hunt is on");
  assert.equal(lost.unpaid(), 1, "from accepting");
  lost.cpu.setU8(SAVE + SAVE_PHASE, 5);
  lost.frame();
  assert.equal(lost.unpaid(), 1, "still 1 once lost");
  lost.depart();
  assert.equal(lost.unpaid(), 0, "0 after another quest loads");

  const won = makeHarness();
  won.offer({ waits: 9, em: 1 });
  assert.equal(won.unpaid(), 0, "during the offer");
  reopen(won);
  assert.equal(won.unpaid(), 1, "in the second hunt");
  won.finish();
  won.frame();
  assert.equal(won.unpaid(), 0, "0 once won");
});

test("an elite second hunt has no boost of its own: the elite's own does that work", () => {
  const h = makeHarness();
  assert.notEqual(h.booster, 0);
  const zeros = {
    hp: 0,
    attack: 0,
    defense: 0,
    idle: 0,
    speed: 0,
    less: 0,
  };
  h.startHunt({ waits: 9, em: 1 });
  assert.deepEqual(h.callBooster(1), zeros, "nothing before the offer");
  h.finish();
  h.frame(); // offer open
  assert.deepEqual(h.callBooster(1), zeros, "nothing during the offer");
  h.accept();
  h.pad(0);
  h.frame();
  h.frame(); // reopened
  assert.deepEqual(h.callBooster(1), zeros, "an elite is left to its own boost");
  assert.deepEqual(h.callBooster(2), zeros, "and another species gets nothing");
});

test("the offer window is drawn from the quest frame, only during an offer with the game task and a printer", () => {
  const h = makeHarness();
  h.blind();
  assert.equal(h.fills.length, 0, "nothing before an offer");
  h.offer({ waits: 9, em: 1 });
  h.fills.length = 0;
  h.blind();
  assert.ok(h.fills.length > 0, "drawn during an offer, stopped");
  h.cpu.write(GAME_TASK + 0x20, Buffer.alloc(8));
  h.fills.length = 0;
  h.blind();
  assert.equal(h.fills.length, 0, "not without the game task loaded");
  h.cpu.write(GAME_TASK + 0x20, Buffer.from("game_task"));
  h.cpu.setU32(PRINTER_GLOBAL, 0);
  h.fills.length = 0;
  h.blind();
  assert.equal(h.fills.length, 0, "not without a printer");
});
