import assert from "node:assert/strict";
import { test } from "node:test";
import { EMERGENCY_OBJECTS } from "../src/blob/emergency-object.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects } from "../src/blob/link.js";
import { BUTTON, GAME_TASK, HUD, HUNTER, SAVE, bootBlob } from "./game.js";
import type { Cpu } from "./mips-cpu.js";

const HUD_QUEST = 0x1220;
const QUEST = HUD + HUD_QUEST;
const HEADER = 0x09106000;
const MONSTER_MANAGER = 0x09104000;
const MONSTER = 0x0910a000;
const BOOST = 0x09107100;
const POOL = 0x09109000;
const SPAWNED = 0x0910c000;
const LOAD = 0x0910f000;

const Q_STATE = 0x0;
const Q_STEP = 0x1;
const Q_FAILED = 0x6;
const Q_TIME = 0x10;
const Q_REWARD = 0x14;
const Q_PENALTY = 0x18;
const Q_SCRIPT = 0x1c;
const Q_PLAYED = 0x24;
const Q_FLAGS = 0x28;
const Q_HEADER = 0x4c;
const Q_REWARDS = 0x5c;
const Q_WARNINGS = 0x83;
const Q_READY = 0x110;
const Q_GOALS_NEEDED = 0x67c;
const Q_COUNTDOWN = 0x710;
const Q_LOADED_FILE = 0x714;
const Q_LOADER_STEP = 0x716;
const Q_GOALS = 0x728;
const Q_GOALS_SET = 0x738;
const Q_TRACK = 0x768;

const QFILE_LARGE = 0x14;
const QFILE_POINTS = 0x3c;
const QFILE_RANK = 0x44;
const QFILE_REWARD = 0x54;
const QFILE_TIME = 0x5c;
const QFILE_ID = 0x64;
const QFILE_STARS = 0x66;
const QFILE_GOAL = 0x6c;
const QFILE_ARENA = 0x7c;
const H_MAP = 0x68;

const T_RECORD = 0x0;
const T_EM = 0x14;
const T_QUANTITY = 0x19;
const T_COUNT = 0x1e;
const T_CURRENT = 0x1f;
const T_REQUESTED = 0x25;

const R_LEVEL = 5;
const R_INDEX = 0x2c;
const SPAWN_LEFT = 0x4;
const SPAWN_STATE = 0x2e;
const SPAWN_HP = 0x32;
const SPAWN_SLOT = 0x34;
const RECORD_BYTES = 60;

const SAVE_PHASE = 0x2e;
const HUNTING = 2;
const CLEARED = 3;
const SAVE_PAUSE = 0x6af1a;
const HUD_MENU_OPEN = 0x52d;
const UNIT_TYPE = 0x1e8;
const UNIT_HP = 0x2e4;
const UNIT_HP_MAX = 0x41e;
const U_ROW = 0x4bc;
const MANAGER_MONSTERS = 0x1220;

const CONFIRM_AFTER = 20;
const TICKS = 20 * 60 * 30;
const PACK_NEED = 0x10000;
const PACK_TRIES = 300;
const ELDERS_AT = 0x6a54a;

const EXTERN_BASE = 0x09400000;
const functions = [
  "rf_emergency_roll",
  "rf_emergency_cleared",
  "rf_emergency_pause",
  "rf_emergency_unpause",
  "rf_emergency_spawn",
  "rf_add_booster",
  "rf_endless_hold",
  "rf_endless_pay",
  "rf_endless_add_rewards",
  "rf_fill",
  "rf_window",
  "rf_print",
  "rf_hud_sprite",
  "rf_item_icon",
  "rf_item_name",
  "rf_sound",
  "rf_pact_again",
  "rf_pact_size",
  "rf_pact_overlay",
  "rf_pact_map_pool",
  "rf_pact_room",
  "rf_swarm_free",
  "rf_elite_undrawn",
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
const PRINTER_GLOBAL = 0x09402030;
const PRINTER = 0x09105000;
const PAD_GLOBAL = 0x09402040;
const PAD = 0x09105100;
const CTRL = 0x09105200;
const SOUND_OBJECT_GLOBAL = 0x09402050;
const SOUND_OBJECT = 0x09105300;
const SPRITE_TABLE = 0x09402200;
const ITEM_NAME_TEXT = 0x09106200;
const QUEST_OBJECT_GLOBAL = 0x09106300;
const CAUGHT_RECORD = 0x09106340;
const SPAWN_RECORD = 0x08a00200;
const CAUGHT = 8;

type ElfInfo = { bssSize: number; bssAlign: number; syms: Map<string, number> };

function elfInfo(object: { base64: string }): ElfInfo {
  const d = Buffer.from(object.base64, "base64");
  const shoff = d.readUInt32LE(0x20);
  const shentsize = d.readUInt16LE(0x2e);
  const shnum = d.readUInt16LE(0x30);
  const shstrndx = d.readUInt16LE(0x32);
  const sections = Array.from({ length: shnum }, (_, k) => {
    const at = shoff + k * shentsize;
    return {
      nameOff: d.readUInt32LE(at),
      type: d.readUInt32LE(at + 4),
      offset: d.readUInt32LE(at + 16),
      size: d.readUInt32LE(at + 20),
      link: d.readUInt32LE(at + 24),
      align: d.readUInt32LE(at + 32),
    };
  });
  const shstr = sections[shstrndx]!;
  const sectionName = (off: number) => {
    const start = shstr.offset + off;
    return d.toString("latin1", start, d.indexOf(0, start));
  };
  const bssIndex = sections.findIndex((s) => sectionName(s.nameOff) === ".bss");
  const bss = sections[bssIndex]!;
  const symtab = sections.find((s) => s.type === 2)!;
  const strtab = sections[symtab.link]!;
  const syms = new Map<string, number>();
  for (let at = symtab.offset; at < symtab.offset + symtab.size; at += 16) {
    const no = d.readUInt32LE(at);
    const start = strtab.offset + no;
    const name = d.toString("latin1", start, d.indexOf(0, start));
    if (d.readUInt16LE(at + 14) === bssIndex) syms.set(name, d.readUInt32LE(at + 4));
  }
  return { bssSize: bss.size, bssAlign: Math.max(1, bss.align), syms };
}

const runtimeElf = elfInfo(RUNTIME_OBJECTS[0]!);
const emergencyElf = elfInfo(EMERGENCY_OBJECTS[0]!);
const alignUp = (n: number, a: number) => Math.ceil(n / a) * a;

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

type PoolEntry = { em: number; ranks?: number; fill?: (cpu: Cpu, record: number) => void };

function makeHarness(options: { missing?: readonly string[] } = {}) {
  let clock = 12345;
  let swarmFree = PACK_NEED;
  let swarmFreeMissing = false;
  let poolEntries: PoolEntry[] = [];
  let poolMap = 2;
  let spawnIndex = 0;
  let spawnImpl: (manager: number, record: number, call: number) => number = (_m, _r, call) =>
    SPAWNED + call * 0x400;
  let booster = 0;
  const clearedCalls: { save: number; id: number }[] = [];
  let capturedUnit = 0;
  const spawnCalls: { manager: number; record: number; monster: number }[] = [];

  const externs: Record<string, number> = {
    rf_emergency_roll: FN.rf_emergency_roll,
    rf_emergency_cleared: FN.rf_emergency_cleared,
    rf_emergency_pause: FN.rf_emergency_pause,
    rf_emergency_unpause: FN.rf_emergency_unpause,
    rf_emergency_spawn: FN.rf_emergency_spawn,
    rf_add_booster: FN.rf_add_booster,
    rf_endless_hold: FN.rf_endless_hold,
    rf_endless_pay: FN.rf_endless_pay,
    rf_endless_add_rewards: FN.rf_endless_add_rewards,
    rf_fill: FN.rf_fill,
    rf_window: FN.rf_window,
    rf_print: FN.rf_print,
    rf_hud_sprite: FN.rf_hud_sprite,
    rf_item_icon: FN.rf_item_icon,
    rf_item_name: FN.rf_item_name,
    rf_sound: FN.rf_sound,
    rf_pact_again: FN.rf_pact_again,
    rf_pact_size: FN.rf_pact_size,
    rf_pact_overlay: FN.rf_pact_overlay,
    rf_pact_map_pool: FN.rf_pact_map_pool,
    rf_pact_room: FN.rf_pact_room,
    rf_swarm_free: FN.rf_swarm_free,
    rf_elite_undrawn: FN.rf_elite_undrawn,
    sceKernelGetSystemTimeLow: FN.sceKernelGetSystemTimeLow,
    rf_endless_net: NET_GLOBAL,
    rf_endless_net_online: NET_ONLINE,
    rf_endless_prices: PRICES,
    rf_emergency_stages: STAGES_GLOBAL,
    rf_emergency_elders: ELDERS_AT,
    rf_monsters: MONSTERS_GLOBAL,
    rf_game_task: GAME_TASK,
    rf_printer: PRINTER_GLOBAL,
    rf_pad: PAD_GLOBAL,
    rf_sound_object: SOUND_OBJECT_GLOBAL,
    rf_hud_sprites: SPRITE_TABLE,
    rf_quest: QUEST_OBJECT_GLOBAL,
    rf_spawn_record: SPAWN_RECORD,
  };
  for (const name of options.missing ?? []) {
    if (name === "rf_swarm_free") swarmFreeMissing = true;
    delete externs[name];
  }

  const g = bootBlob({
    objects: decodeObjects(EMERGENCY_OBJECTS),
    externs,
    data: { rf_emergency_monsters: monsterTable() },
  });
  const { cpu } = g;

  const runtimeBss = g.symbol("rf_kept") - runtimeElf.syms.get("rf_kept")!;
  const emergencyBss = alignUp(runtimeBss + runtimeElf.bssSize, emergencyElf.bssAlign);
  const wantAt = emergencyBss + emergencyElf.syms.get("want")!;
  const alwaysAt = emergencyBss + emergencyElf.syms.get("always")!;
  const recordsAt = emergencyBss + emergencyElf.syms.get("records")!;
  const tablesAt = emergencyBss + emergencyElf.syms.get("tables")!;
  const loadSpeciesAt = emergencyBss + emergencyElf.syms.get("load_species")!;

  cpu.setU32(QUEST_OBJECT_GLOBAL, QUEST);
  cpu.native.set(SPAWN_RECORD, (c) => {
    cpu.setU16(CAUGHT_RECORD + SPAWN_STATE, c.reg[5]! >>> 0 === capturedUnit ? CAUGHT : 0);
    return CAUGHT_RECORD;
  });
  cpu.setU32(STAGES_GLOBAL, STAGE_MANAGER);
  cpu.setU32(STAGE_MANAGER + 0x284, 2);
  cpu.setU32(NET_GLOBAL, NET_STATE);
  cpu.setU32(NET_STATE + NET_ONLINE, 0);
  cpu.setU32(MONSTERS_GLOBAL, MONSTER_MANAGER);
  cpu.setU32(PRINTER_GLOBAL, PRINTER);
  cpu.setU32(PAD_GLOBAL, PAD);
  cpu.setU32(SOUND_OBJECT_GLOBAL, SOUND_OBJECT);
  cpu.write(ITEM_NAME_TEXT, Buffer.from("Item\0"));

  cpu.native.set(FN.rf_emergency_roll, () => 0);
  cpu.native.set(FN.rf_emergency_cleared, (c) => {
    clearedCalls.push({ save: c.reg[4]! >>> 0, id: c.reg[5]! >>> 0 });
    return 0;
  });
  cpu.native.set(FN.rf_emergency_pause, () => {
    cpu.setU8(SAVE + SAVE_PAUSE, 1);
    return 0;
  });
  cpu.native.set(FN.rf_emergency_unpause, () => {
    cpu.setU8(SAVE + SAVE_PAUSE, 0);
    return 0;
  });
  cpu.native.set(FN.rf_emergency_spawn, (c) => {
    const manager = c.reg[4]! >>> 0;
    const record = c.reg[5]! >>> 0;
    const call = ++spawnIndex;
    const monster = spawnImpl(manager, record, call) >>> 0;
    spawnCalls.push({ manager, record, monster });
    return monster;
  });
  cpu.native.set(FN.rf_add_booster, (c) => {
    booster = c.reg[4]! >>> 0;
    return 0;
  });
  cpu.native.set(FN.rf_endless_hold, () => 0);
  cpu.native.set(FN.rf_endless_pay, () => 0);
  cpu.native.set(FN.rf_endless_add_rewards, () => 0);
  cpu.native.set(FN.rf_fill, () => 0);
  cpu.native.set(FN.rf_window, () => 0);
  cpu.native.set(FN.rf_print, () => 0);
  cpu.native.set(FN.rf_hud_sprite, () => 0);
  cpu.native.set(FN.rf_item_icon, () => 0);
  cpu.native.set(FN.rf_item_name, () => ITEM_NAME_TEXT);
  cpu.native.set(FN.rf_sound, () => 0);
  cpu.native.set(FN.rf_pact_again, () => 0);
  cpu.native.set(FN.rf_pact_size, (c) => {
    const em = c.reg[4]! >>> 0;
    return em === 1 ? 200 : 100;
  });
  cpu.native.set(FN.rf_pact_overlay, () => 0xff);
  cpu.native.set(FN.rf_pact_map_pool, (c) => {
    const map = c.reg[4]! >>> 0;
    const count = c.reg[5]! >>> 0;
    const here = map === poolMap;
    cpu.setU32(count, here ? poolEntries.length : 0);
    return here ? POOL : 0;
  });
  cpu.native.set(FN.rf_pact_room, () => 0x10000);
  if (!swarmFreeMissing) cpu.native.set(FN.rf_swarm_free, () => swarmFree);
  cpu.native.set(FN.rf_elite_undrawn, () => 1);
  cpu.native.set(FN.sceKernelGetSystemTimeLow, () => clock >>> 0);

  g.init(0, SAVE);

  const pad = (buttons = 0, stickX = 0x80, stickY = 0x80) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.setU8(CTRL + 8, stickX);
    cpu.setU8(CTRL + 9, stickY);
    g.hook(2, CTRL);
  };
  const frame = () => {
    g.hook(1, HUD);
    g.hook(0, HUD);
  };
  const blind = () => g.hook(0, HUD);

  const setPool = (map: number, entries: readonly PoolEntry[]) => {
    poolMap = map;
    poolEntries = [...entries];
    cpu.fill(POOL, Math.max(1, entries.length) * 64, 0);
    entries.forEach((entry, k) => {
      const at = POOL + k * 64;
      cpu.setU8(at, entry.em);
      cpu.setU8(at + 1, entry.ranks ?? 7);
      const record = at + 4;
      cpu.setU16(record, entry.em);
      entry.fill?.(cpu, record);
    });
  };

  const setSpawn = (fn: (manager: number, record: number, call: number) => number) => {
    spawnImpl = fn;
  };
  const setSwarmFree = (n: number) => {
    swarmFree = n;
  };
  const setClock = (n: number) => {
    clock = n;
  };

  function prepareQuest(
    opts: {
      own?: number;
      waves?: readonly number[];
      rank?: number;
      id?: number;
      stars?: number;
      reward?: number;
      points?: number;
      fileTime?: number;
      questTime?: number;
      questReward?: number;
      penalty?: number;
      level?: number;
      indices?: readonly number[];
      draws?: number;
      chances?: readonly [number, number, number][];
      map?: number;
    } = {},
  ) {
    const own = opts.own ?? 1;
    const waves = opts.waves ?? [own];
    const map = opts.map ?? 2;
    const rank = opts.rank ?? 2;
    const id = opts.id ?? 0x1234;
    const level = opts.level ?? 7;
    const tablesOff = 0x300;
    const mainOff = 0x400;
    const listOff = 0x480;
    const recordBase = 0x600;

    cpu.fill(HEADER, 0x1000, 0);
    cpu.fill(QUEST, 0x800, 0);
    cpu.fill(MONSTER_MANAGER, 0x2000, 0);
    cpu.fill(MONSTER, 0x500, 0);
    cpu.setU8(SAVE + SAVE_PHASE, HUNTING);
    cpu.setU8(SAVE + SAVE_PAUSE, 0);
    cpu.setU8(HUD + HUD_MENU_OPEN, 0);
    cpu.setU32(HUD + 0x530, HUNTER);
    cpu.setU16(HUNTER + UNIT_HP, 100);

    cpu.setU8(HEADER + QFILE_RANK, rank);
    cpu.setU8(HEADER + QFILE_STARS, opts.stars ?? 3);
    cpu.setU16(HEADER + QFILE_ID, id);
    cpu.setU32(HEADER + QFILE_REWARD, opts.reward ?? 5000);
    cpu.setU32(HEADER + QFILE_POINTS, opts.points ?? 300);
    cpu.setU32(HEADER + QFILE_TIME, (opts.fileTime ?? 40000) >>> 0);
    cpu.setU32(HEADER + QFILE_GOAL, 1);
    cpu.setU32(HEADER + QFILE_ARENA, 0);
    cpu.setU8(HEADER + H_MAP, map);
    cpu.setU32(HEADER + QFILE_LARGE, tablesOff);

    waves.forEach((em, k) => {
      const rec = recordBase + k * 0x80;
      cpu.setU16(HEADER + rec, em);
      cpu.setU8(HEADER + rec + R_LEVEL, level);
      cpu.setU16(HEADER + rec + R_INDEX, opts.indices?.[k] ?? 5);
      cpu.setU16(HEADER + rec + RECORD_BYTES, 0xffff);
      const table = HEADER + tablesOff + k * 16;
      cpu.setU32(table, 1);
      cpu.setU32(table + 4, 0);
      cpu.setU32(table + 8, 0);
      cpu.setU32(table + 12, rec);
    });

    cpu.setU16(HEADER + mainOff, 0x8000);
    cpu.setU8(HEADER + mainOff + 3, opts.draws ?? 4);
    cpu.setU32(HEADER + mainOff + 4, listOff);
    cpu.setU16(HEADER + mainOff + 8, 0xffff);
    const chances = opts.chances ?? [
      [60, 100, 1],
      [40, 101, 1],
    ];
    chances.forEach(([chance, item, amount], k) => {
      const at = HEADER + listOff + k * 6;
      cpu.setU16(at, chance);
      cpu.setU16(at + 2, item);
      cpu.setU16(at + 4, amount);
    });
    cpu.setU16(HEADER + listOff + chances.length * 6, 0xffff);

    cpu.setU32(QUEST + Q_HEADER, HEADER);
    cpu.setU8(QUEST + Q_STATE, 0);
    cpu.setU8(QUEST + Q_STEP, 0);
    cpu.setU8(QUEST + Q_FAILED, 0);
    cpu.setU32(QUEST + Q_TIME, (opts.questTime ?? 35000) >>> 0);
    cpu.setU32(QUEST + Q_REWARD, (opts.questReward ?? 3000) >>> 0);
    cpu.setU32(QUEST + Q_PENALTY, (opts.penalty ?? 1000) >>> 0);
    cpu.setU16(QUEST + Q_SCRIPT, 7);
    cpu.setU32(QUEST + Q_PLAYED, 0);
    cpu.setU32(QUEST + Q_READY, 0x1234);
    cpu.setU32(QUEST + Q_REWARDS, HEADER + mainOff);
    cpu.setU8(QUEST + Q_LOADER_STEP, 0);
    cpu.setU8(QUEST + Q_GOALS_NEEDED, 1);
    const lastEm = waves[waves.length - 1]!;
    for (const base of [QUEST + Q_GOALS, QUEST + Q_GOALS_SET]) {
      for (let g = 0; g < 4; g++) {
        const goal = base + g * 8;
        const set = g % 2 === 0;
        cpu.setU32(goal, set ? 0x11 : 0);
        cpu.setU16(goal + 4, set ? lastEm : 0);
        cpu.setU16(goal + 6, set ? 1 : 0);
      }
    }
    setPool(map, []);
    return { own, waves, lastEm, map, tablesOff, mainOff, listOff, recordBase, level, rank, id };
  }

  function fillTrackFromTables() {
    const tablesAddr = HEADER + cpu.u32(HEADER + QFILE_LARGE);
    const t = QUEST + Q_TRACK;
    let w = 0;
    while (w < 6 && cpu.u16(tablesAddr + w * 16) !== 0) {
      const record = HEADER + cpu.u32(tablesAddr + w * 16 + 12);
      cpu.setU32(t + T_RECORD + w * 4, record);
      cpu.setU8(t + T_EM + w, cpu.u16(record) & 0xff);
      cpu.setU8(t + T_QUANTITY + w, 1);
      cpu.setU8(t + T_REQUESTED + w, 0);
      w++;
    }
    cpu.setU8(t + T_COUNT, w);
    cpu.setU8(t + T_CURRENT, 0);
  }

  function loadQuest(
    opts: Parameters<typeof prepareQuest>[0] & {
      want?: number;
      always?: number;
      pool?: readonly PoolEntry[];
      onPlan?: () => void;
    } = {},
  ) {
    const info = prepareQuest(opts);
    if (opts.pool) setPool(info.map, opts.pool);
    cpu.setU8(wantAt, opts.want ?? 4);
    cpu.setU8(alwaysAt, opts.always ?? 1);
    cpu.fill(LOAD, 24, 0);
    cpu.setU32(LOAD + 0, QUEST);
    cpu.setU32(LOAD + 4, opts.id ?? 0x1234);
    cpu.setU32(LOAD + 8, HEADER);
    cpu.setU32(LOAD + 12, 0);
    cpu.setU32(LOAD + 16, 1);
    g.hook(3, LOAD);
    cpu.setU32(LOAD + 12, 1);
    cpu.setU32(LOAD + 16, 2);
    g.hook(3, LOAD);
    opts.onPlan?.();
    fillTrackFromTables();
    frame();
    return info;
  }

  function clearAndOffer() {
    cpu.setU8(SAVE + SAVE_PHASE, CLEARED);
    cpu.setU8(QUEST + Q_STATE, 1);
    cpu.setU8(QUEST + Q_STEP, 2);
    cpu.setU32(QUEST + Q_COUNTDOWN, 1);
    cpu.setU8(QUEST + Q_FAILED, CLEARED);
    frame();
  }

  const settleWindow = () => {
    for (let k = 0; k < CONFIRM_AFTER; k++) pad(0);
  };
  const accept = () => {
    settleWindow();
    pad(BUTTON.up);
    pad(0);
    pad(BUTTON.cross);
  };
  const acceptAndReopen = () => {
    accept();
    pad(0);
    frame();
    frame();
  };

  const addFirst = (
    em: number,
    opts: { hp?: number; maxHp?: number; row?: number; slot?: number } = {},
  ) => {
    const at = MONSTER;
    cpu.fill(at, 0x500, 0);
    const slot = opts.slot ?? 0;
    cpu.setU32(MONSTER_MANAGER + MANAGER_MONSTERS + slot * 4, at);
    cpu.setU8(at + UNIT_TYPE, em);
    cpu.setU16(at + UNIT_HP, opts.hp ?? 500);
    cpu.setU16(at + UNIT_HP_MAX, opts.maxHp ?? 640);
    cpu.setU8(at + U_ROW, opts.row ?? 7);
    return at;
  };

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

  const goalsAt = (base: number) => ({
    flags: cpu.u32(base),
    em: cpu.u16(base + 4),
    count: cpu.u16(base + 6),
  });
  const goal = () => goalsAt(QUEST + Q_GOALS);
  const goalSet = () => goalsAt(QUEST + Q_GOALS_SET);

  return {
    cpu,
    g,
    recordsAt,
    tablesAt,
    loadSpeciesAt,
    clearedCalls,
    spawnCalls,
    pad,
    frame,
    blind,
    setPool,
    setSpawn,
    setSwarmFree,
    /** The one unit that has been captured. */
    setCaptured: (unit: number) => (capturedUnit = unit),
    setClock,
    prepareQuest,
    fillTrackFromTables,
    loadQuest,
    clearAndOffer,
    settleWindow,
    accept,
    acceptAndReopen,
    addFirst,
    callBooster,
    goal,
    goalSet,
    get booster() {
      return booster;
    },
    get spawnCount() {
      return spawnCalls.length;
    },
  };
}

test("accepting a mate's offer adds its wave to track 0 and sets the goals to it", () => {
  const h = makeHarness();
  const { cpu } = h;
  const wave = 1;
  const added = h.tablesAt + wave * 16;
  h.loadQuest({
    own: 1,
    want: 1,
    pool: [{ em: 11, fill: (_cpu, rec) => cpu.setU8(rec + 10, 0x5a) }],
    onPlan: () => {
      assert.equal(
        cpu.u32(HEADER + QFILE_LARGE),
        h.tablesAt - HEADER,
        "the file's tables are the copy",
      );
      assert.equal(cpu.u32(added), 1);
      assert.equal(cpu.u32(added + 4), 0);
      assert.equal(cpu.u32(added + 8), h.loadSpeciesAt - HEADER);
      assert.equal(cpu.u32(added + 12), h.recordsAt - HEADER);
      assert.ok(
        [0, 1, 2, 3].every((k) => cpu.u32(added + 16 + k * 4) === 0),
        "the wave after it is empty",
      );
    },
  });
  assert.equal(cpu.u32(HEADER + QFILE_LARGE), 0x300, "put_by puts the file's own tables back");
  assert.equal(cpu.u8(QUEST + Q_TRACK + T_COUNT), 1, "and takes the added wave off the track");

  h.clearAndOffer();
  h.acceptAndReopen();
  const t = QUEST + Q_TRACK;
  assert.equal(cpu.u8(t + T_COUNT), wave + 1);
  assert.equal(cpu.u8(t + T_CURRENT), wave);
  assert.equal(cpu.u8(t + T_EM + wave), 11);
  assert.equal(cpu.u8(t + T_QUANTITY + wave), 1);
  assert.equal(cpu.u8(t + T_REQUESTED + wave), 0);
  assert.equal(cpu.u32(t + T_RECORD + wave * 4), h.recordsAt);
  const rec = h.recordsAt;
  assert.equal(cpu.u16(rec), 11);
  assert.equal(cpu.u8(rec + SPAWN_LEFT), 1);
  assert.equal(cpu.u16(rec + SPAWN_STATE), 2);
  assert.equal(cpu.u16(rec + SPAWN_HP), 0xffff);
  assert.equal(cpu.u8(rec + SPAWN_SLOT), 0xff);
  assert.equal(cpu.u8(rec + R_LEVEL), 7);
  assert.equal(cpu.u16(rec + R_INDEX), 6);
  assert.equal(cpu.u16(h.recordsAt + RECORD_BYTES), 0xffff, "the list ends after the one record");
  assert.equal(cpu.u8(rec + 10), 0x5a, "the pool's record is copied");
  assert.deepEqual(h.goal(), { flags: 0x11, em: 11, count: 1 });
  assert.deepEqual(h.goalSet(), { flags: 0x11, em: 11, count: 1 });
  assert.equal(cpu.u8(QUEST + Q_GOALS_NEEDED), 1);
  assert.equal(cpu.u32(QUEST + Q_FLAGS) & (0x200000 | 0x400000), 0);
  assert.equal(cpu.u8(QUEST + Q_STATE), 0);
  assert.deepEqual(h.clearedCalls, [{ save: SAVE, id: 0x1234 }]);
});

test("a pack's added wave has copies of the first record with their own indices, ended after them", () => {
  for (const [em, count] of [
    [68, 3],
    [27, 4],
  ] as const) {
    const h = makeHarness();
    const { cpu } = h;
    h.loadQuest({
      own: 1,
      want: 4,
      pool: [
        {
          em,
          fill: (_cpu, rec) => {
            cpu.setU8(rec + 10, 0x5a);
            cpu.setU16(rec + 0x20, 0xbeef);
          },
        },
      ],
    });
    h.clearAndOffer();
    let told: number[] = [];
    cpu.native.set(FN.rf_pact_again, (c) => {
      told = [c.reg[5]! >>> 0, c.reg[6]! >>> 0];
      return 0;
    });
    h.acceptAndReopen();
    assert.deepEqual(told, [em, count], "the pact is told how many");
    const rec = h.recordsAt;
    for (let n = 0; n < count; n++) {
      const at = rec + n * RECORD_BYTES;
      assert.equal(cpu.u16(at), em, `${em} record ${n} species`);
      assert.equal(cpu.u8(at + SPAWN_LEFT), 1);
      assert.equal(cpu.u16(at + SPAWN_STATE), 2);
      assert.equal(cpu.u16(at + SPAWN_HP), 0xffff);
      assert.equal(cpu.u8(at + SPAWN_SLOT), 0xff);
      assert.equal(cpu.u16(at + R_INDEX), 6 + n, `${em} record ${n} index`);
      assert.equal(cpu.u8(at + R_LEVEL), 7);
      assert.equal(cpu.u8(at + 10), 0x5a, "copied bytes");
      assert.equal(cpu.u16(at + 0x20), 0xbeef);
      for (let b = 0; b < RECORD_BYTES; b++) {
        if (b === R_INDEX || b === R_INDEX + 1) continue;
        assert.equal(cpu.u8(at + b), cpu.u8(rec + b), `${em} record ${n} byte ${b} copied`);
      }
    }
    assert.equal(cpu.u16(rec + count * RECORD_BYTES), 0xffff, "the list ends after the pack");
    assert.equal(cpu.u8(QUEST + Q_TRACK + T_EM + 1), em);
  }
});

test("a pack waits for the first to be alive, then adds one a frame with its row and health", () => {
  for (const [em, additions] of [
    [68, 2],
    [27, 3],
  ] as const) {
    const h = makeHarness();
    const { cpu } = h;
    h.loadQuest({ own: 1, want: 4, pool: [{ em }] });
    h.clearAndOffer();
    h.acceptAndReopen();
    assert.equal(cpu.u8(QUEST + Q_STATE), 0);
    for (let k = 0; k < 2; k++) h.blind();
    assert.equal(h.spawnCount, 0, `${em}: nothing before the first is alive`);
    assert.deepEqual(h.goal(), { flags: 0x11, em, count: 1 }, `${em}: goal count stays at one`);

    // A matching species in another slot, or with no health, isn't the first alive.
    h.addFirst(em, { hp: 0, maxHp: 640, row: 7, slot: 1 });
    for (let k = 0; k < 2; k++) h.blind();
    assert.equal(h.spawnCount, 0, `${em}: nor while it is at 0 health`);
    h.addFirst(em + 1, { hp: 500, slot: 1 });
    h.addFirst(em, { hp: 0, slot: 0 });
    h.blind();
    assert.equal(h.spawnCount, 0, `${em}: nor while another species is out`);

    cpu.setU32(MONSTERS_GLOBAL, 0);
    h.blind();
    assert.equal(h.spawnCount, 0, `${em}: nor before the monster manager is up`);
    cpu.setU32(MONSTERS_GLOBAL, MONSTER_MANAGER);

    cpu.setU16(MONSTER + UNIT_HP, 500);
    cpu.setU8(MONSTER + U_ROW, 9);
    cpu.setU16(MONSTER + UNIT_HP_MAX, 640);
    for (let k = 0; k < additions; k++) {
      h.blind();
      assert.equal(h.spawnCount, k + 1, `${em}: one member a frame, ${k + 1}`);
      const call = h.spawnCalls[k]!;
      assert.equal(call.manager, MONSTER_MANAGER);
      assert.equal(call.record, h.recordsAt + (k + 1) * RECORD_BYTES);
      const m = call.monster;
      assert.equal(cpu.u8(m + U_ROW), 9, `${em}: the first's difficulty row`);
      assert.equal(cpu.u16(m + UNIT_HP_MAX), 640, `${em}: the first's health`);
      assert.equal(cpu.u16(m + UNIT_HP), 640);
      assert.equal(cpu.u16(call.record + SPAWN_HP), 640);
      assert.equal(cpu.u16(call.record), em);
      assert.equal(h.goal().count, 2 + k, `${em}: the goal count goes up`);
      assert.equal(h.goalSet().count, 2 + k, `${em}: the set goal count goes up`);
    }
    for (let k = 0; k < 3; k++) h.blind();
    assert.equal(h.spawnCount, additions, `${em}: no more than its count`);
    assert.equal(h.goal().count, additions + 1);
  }
});

test("one captured earlier in the quest isn't taken for the pack's first", () => {
  const h = makeHarness();
  h.loadQuest({ own: 1, want: 4, pool: [{ em: 68 }] });
  h.clearAndOffer();
  h.acceptAndReopen();
  h.addFirst(68);
  h.setCaptured(h.cpu.u32(MONSTER_MANAGER + MANAGER_MONSTERS));
  h.blind();
  assert.equal(h.spawnCount, 0);
  h.setCaptured(0);
  h.blind();
  assert.equal(h.spawnCount, 1);
});

test("every pack species comes in its count: three for the leaders, four for the raptors", () => {
  for (const [em, count] of [
    [68, 3],
    [6, 3],
    [38, 3],
    [48, 3],
    [27, 4],
    [28, 4],
    [31, 4],
    [77, 4],
  ] as const) {
    const h = makeHarness();
    h.loadQuest({ own: 1, want: 4, pool: [{ em }] });
    h.clearAndOffer();
    h.acceptAndReopen();
    h.addFirst(em);
    for (let k = 0; k < 6; k++) h.blind();
    assert.equal(h.spawnCount, count - 1, `${em} has ${count} in its pack`);
    assert.equal(h.goal().count, count);
  }
});

test("a pack waits while rf_swarm_free is under 0x10000, and gives up after 300 frames", () => {
  const h = makeHarness();
  h.loadQuest({ own: 1, want: 4, pool: [{ em: 68 }] });
  h.setSwarmFree(0xffff);
  h.clearAndOffer();
  h.acceptAndReopen();
  h.addFirst(68);
  h.blind();
  assert.equal(h.spawnCount, 0, "no room: none comes");
  h.blind();
  assert.equal(h.spawnCount, 0);
  h.setSwarmFree(0x10000);
  h.blind();
  assert.equal(h.spawnCount, 1, "room at 0x10000: it comes");

  // A second quest, no room for 300 frames: then it has given up even when room frees.
  h.loadQuest({ own: 1, want: 4, pool: [{ em: 68 }] });
  h.setSwarmFree(0xffff);
  h.clearAndOffer();
  h.acceptAndReopen();
  h.addFirst(68);
  for (let k = 0; k < PACK_TRIES; k++) h.blind();
  assert.equal(h.spawnCount, 1, "still nothing while room is short");
  h.setSwarmFree(0x10000);
  for (let k = 0; k < 5; k++) h.blind();
  assert.equal(h.spawnCount, 1, "it gives up after 300 frames");
});

test("a pack's 300-frame wait counts only frames with its first alive", () => {
  const h = makeHarness();
  h.loadQuest({ own: 1, want: 4, pool: [{ em: 68 }] });
  h.clearAndOffer();
  h.acceptAndReopen();
  for (let k = 0; k < 400; k++) h.blind();
  assert.equal(h.spawnCount, 0, "nothing while the first isn't there");
  h.addFirst(68);
  h.blind();
  assert.equal(h.spawnCount, 1, "the rest still come after 400 frames without it");
  h.blind();
  assert.equal(h.spawnCount, 2);
  assert.equal(h.goal().count, 3);
});

test("a spawn that returns 0 is tried again, up to 300 frames", () => {
  const h = makeHarness();
  h.loadQuest({ own: 1, want: 4, pool: [{ em: 68 }] });
  h.clearAndOffer();
  h.acceptAndReopen();
  h.addFirst(68);
  let failures = 1;
  h.setSpawn((_manager, _record, call) => {
    if (call === 1 && failures-- > 0) return 0;
    return SPAWNED + call * 0x400;
  });
  h.blind();
  assert.equal(h.spawnCount, 1, "the failed spawn was tried");
  assert.equal(h.goal().count, 1, "but it adds no goal");
  h.blind();
  assert.equal(h.spawnCount, 2, "and the next frame tries again");
  assert.equal(h.goal().count, 2, "the retry succeeds");
  assert.equal(h.goalSet().count, 2);
  const rec = h.spawnCalls[1]!.record;
  assert.equal(h.cpu.u16(rec), 68);
  assert.equal(h.cpu.u16(rec + SPAWN_HP), 640);

  // Every spawn returning 0: 300 tries, then none.
  const g = makeHarness();
  g.loadQuest({ own: 1, want: 4, pool: [{ em: 68 }] });
  g.clearAndOffer();
  g.acceptAndReopen();
  g.addFirst(68);
  g.setSpawn(() => 0);
  for (let k = 0; k < PACK_TRIES; k++) g.blind();
  assert.equal(g.spawnCount, PACK_TRIES, "300 attempts");
  g.setSpawn((_manager, _record, call) => SPAWNED + call * 0x400);
  for (let k = 0; k < 5; k++) g.blind();
  assert.equal(g.spawnCount, PACK_TRIES, "then it is given up");
  assert.equal(g.goal().count, 1);
});

test("without rf_swarm_free linked, the pack still comes", () => {
  const h = makeHarness({ missing: ["rf_swarm_free"] });
  h.loadQuest({ own: 1, want: 4, pool: [{ em: 68 }] });
  h.clearAndOffer();
  h.acceptAndReopen();
  h.addFirst(68);
  h.blind();
  assert.equal(h.spawnCount, 1);
  h.blind();
  assert.equal(h.spawnCount, 2);
  assert.equal(h.goal().count, 3);
});

test("another quest starts the pack afresh", () => {
  const h = makeHarness();
  h.loadQuest({ own: 1, want: 4, pool: [{ em: 68 }] });
  h.clearAndOffer();
  h.acceptAndReopen();
  h.addFirst(68);
  h.blind();
  assert.equal(h.spawnCount, 1, "the first quest's first member");
  assert.equal(h.goal().count, 2);
  h.setSwarmFree(0xffff);
  for (let k = 0; k < PACK_TRIES; k++) h.blind();
  assert.equal(h.spawnCount, 1, "the first quest gave up part way");

  h.setSwarmFree(PACK_NEED);
  h.loadQuest({ own: 1, want: 4, pool: [{ em: 27 }], indices: [20] });
  h.clearAndOffer();
  h.acceptAndReopen();
  h.addFirst(27);
  h.blind();
  assert.equal(h.spawnCount, 2, "the new quest's first member comes at once");
  const call = h.spawnCalls[1]!;
  assert.equal(call.record, h.recordsAt + RECORD_BYTES, "from its first copy, not the old out");
  assert.equal(h.cpu.u16(call.record + R_INDEX), 22, "with the new quest's index");
  assert.equal(h.goal().count, 2);
  h.blind();
  h.blind();
  assert.equal(h.spawnCount, 4, "and the new quest's full count of four");
  assert.equal(h.goal().count, 4);
  h.blind();
  assert.equal(h.spawnCount, 4, "no more");
});

test("an elite of the quest's own species adds the same record without copying the tables", () => {
  const h = makeHarness();
  const { cpu } = h;
  h.loadQuest({ own: 1, want: 3, pool: [] });
  assert.equal(cpu.u32(HEADER + QFILE_LARGE), 0x300, "the file's own tables are left alone");
  const ownRecord = HEADER + 0x600;
  h.clearAndOffer();
  h.acceptAndReopen();
  const t = QUEST + Q_TRACK;
  assert.equal(cpu.u8(t + T_COUNT), 2);
  assert.equal(cpu.u8(t + T_EM + 1), 1);
  assert.equal(cpu.u32(t + T_RECORD + 4), ownRecord, "the quest's own record, put to come");
  assert.equal(cpu.u8(ownRecord + SPAWN_LEFT), 1);
  assert.equal(cpu.u16(ownRecord + SPAWN_STATE), 2);
  assert.equal(cpu.u16(ownRecord + SPAWN_HP), 0xffff);
  assert.equal(cpu.u8(ownRecord + SPAWN_SLOT), 0xff);
  assert.deepEqual(h.goal(), { flags: 0x11, em: 1, count: 1 });
});

test("boost gives a mate 30% health and 20% attack, a pack attack alone, and nothing else", () => {
  const mate = makeHarness();
  mate.loadQuest({ own: 1, want: 1, pool: [{ em: 11 }] });
  assert.notEqual(mate.booster, 0);
  assert.deepEqual(mate.callBooster(11), zeroBoost(), "nothing before the offer");
  mate.clearAndOffer();
  assert.deepEqual(mate.callBooster(11), zeroBoost(), "nothing during the offer");
  mate.accept();
  mate.pad(0);
  mate.frame();
  assert.deepEqual(mate.callBooster(11), zeroBoost(), "nothing while clearing");
  mate.frame();
  assert.equal(mate.cpu.u8(QUEST + Q_STATE), 0);
  assert.deepEqual(mate.callBooster(11), boost(30, 20), "a mate gets both");
  assert.deepEqual(mate.callBooster(12), zeroBoost(), "another species gets nothing");
  mate.cpu.setU8(SAVE + SAVE_PHASE, 5);
  mate.frame();
  assert.deepEqual(mate.callBooster(11), zeroBoost(), "nothing after the second hunt is lost");

  const pack = makeHarness();
  pack.loadQuest({ own: 1, want: 4, pool: [{ em: 68 }] });
  pack.clearAndOffer();
  pack.acceptAndReopen();
  assert.deepEqual(pack.callBooster(68), boost(0, 20), "a pack gets attack alone");
  assert.deepEqual(pack.callBooster(69), zeroBoost(), "another species gets nothing");

  const elite = makeHarness();
  elite.loadQuest({ own: 1, want: 3, pool: [{ em: 2 }] });
  elite.clearAndOffer();
  elite.acceptAndReopen();
  assert.deepEqual(elite.callBooster(2), zeroBoost(), "an elite has its own boost");
  assert.deepEqual(elite.callBooster(1), zeroBoost(), "another species gets nothing");

  const elder = makeHarness();
  elder.cpu.setU16(SAVE + ELDERS_AT + 2 * 32, 100);
  elder.loadQuest({ own: 1, want: 5, pool: [{ em: 54 }] });
  elder.clearAndOffer();
  elder.acceptAndReopen();
  assert.deepEqual(elder.callBooster(54), boost(0, 20), "an elder gets attack alone");
});

function zeroBoost() {
  return { hp: 0, attack: 0, defense: 0, idle: 0, speed: 0, less: 0 };
}
function boost(hp: number, attack: number) {
  return { hp, attack, defense: 0, idle: 0, speed: 0, less: 0 };
}

test("reopen puts back the file's pay and clock, and clears its loaded file id", () => {
  const h = makeHarness();
  const { cpu } = h;
  h.loadQuest({ own: 1, want: 1, pool: [{ em: 11 }] });
  const main = HEADER + 0x400;
  const list = HEADER + 0x480;
  assert.equal(cpu.u32(HEADER + QFILE_REWARD), 5000);
  assert.equal(cpu.u32(HEADER + QFILE_POINTS), 300);
  assert.equal(cpu.u8(main + 3), 4);
  assert.deepEqual([cpu.u16(list), cpu.u16(list + 6)], [60, 40]);
  h.clearAndOffer();
  // What a pact or an elite added to the file, and what the game loaded since.
  cpu.setU32(HEADER + QFILE_REWARD, 9000);
  cpu.setU32(HEADER + QFILE_POINTS, 450);
  cpu.setU8(main + 3, 7);
  cpu.setU16(list, 80);
  cpu.setU16(list + 6, 70);
  cpu.setU16(QUEST + Q_LOADED_FILE, 0x1234);
  h.acceptAndReopen();
  assert.equal(cpu.u32(HEADER + QFILE_REWARD), 5000, "the file's zenny");
  assert.equal(cpu.u32(HEADER + QFILE_POINTS), 300, "its points");
  assert.equal(cpu.u8(main + 3), 4, "its draws");
  assert.deepEqual([cpu.u16(list), cpu.u16(list + 6)], [60, 40], "its chances");
  assert.equal(cpu.u32(HEADER + QFILE_TIME), TICKS, "the file's clock");
  assert.equal(cpu.u32(QUEST + Q_TIME), TICKS, "the quest's clock");
  assert.equal(cpu.u16(QUEST + Q_LOADED_FILE), 0xffff, "the file is read again");
  assert.equal(cpu.u8(QUEST + Q_WARNINGS), 2);
  assert.equal(cpu.u32(QUEST + Q_PLAYED), 0);
  assert.equal(cpu.u32(QUEST + Q_REWARD), 3000);
  assert.equal(cpu.u32(QUEST + Q_PENALTY), 1000);
  assert.equal(cpu.u16(QUEST + Q_SCRIPT), 7);
  assert.equal(cpu.u32(QUEST + Q_READY), 0x1234);
  assert.equal(cpu.u8(QUEST + Q_FAILED), 0);
  // Finishing the second hunt adds back what the first had spent off the file's clock.
  cpu.setU8(SAVE + SAVE_PHASE, CLEARED);
  cpu.setU8(QUEST + Q_STATE, 1);
  cpu.setU8(QUEST + Q_FAILED, CLEARED);
  h.frame();
  assert.equal(
    cpu.u32(HEADER + QFILE_TIME),
    TICKS + (40000 - 35000),
    "the first hunt's spent time",
  );
});
