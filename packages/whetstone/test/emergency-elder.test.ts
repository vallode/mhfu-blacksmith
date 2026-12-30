/** The ELDER kind of emergency quests (blob/emergency-kinds.c, emergency.c). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { EMERGENCY_OBJECTS } from "../src/blob/emergency-object.js";
import { decodeObjects } from "../src/blob/link.js";
import { BUTTON, GAME_TASK, HUD, QUEST, SAVE, bootBlob } from "./game.js";
import { saved } from "./save-data.js";

const ELDER_KIND = 5;
const ELDERS = [54, 60, 64, 65, 59] as const;
const ELDER_TABLE = 0x6a54a;
const ELDER_ROW_BYTES = 32;

const SAVE_PHASE = 0x2e;
const HUNTING = 2;
const CLEARED = 3;
const SAVE_SLAIN = 0x46e8;
const RF_SAVE_PAUSE = 0x6af1a;
const RF_PAUSED = 1;

const HUD_MENU_OPEN = 0x52d;

const Q_STATE = 0x0;
const Q_STEP = 0x1;
const Q_FAILED = 0x6;
const Q_TIME = 0x10;
const Q_REWARD = 0x14;
const Q_PENALTY = 0x18;
const Q_SCRIPT = 0x1c;
const Q_FLAGS = 0x28;
const Q_HEADER = 0x4c;
const Q_REWARDS = 0x5c;
const Q_READY = 0x110;
const Q_ELDER_HP = 0x114;
const Q_COUNTDOWN = 0x710;
const Q_LOADER_STEP = 0x716;
const Q_THE_ELDER = 0x720;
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
const QFILE_MAP = 0x68;
const QFILE_GOAL = 0x6c;
const QFILE_ARENA = 0x7c;

const T_RECORD = 0x0;
const T_EM = 0x14;
const T_QUANTITY = 0x19;
const T_COUNT = 0x1e;
const T_CURRENT = 0x1f;
const T_REQUESTED = 0x25;

const RECORD_BYTES = 60;
const R_LEVEL = 5;
const R_INDEX = 0x2c;

const MANAGER_MONSTERS = 0x1220;
const UNIT_TYPE = 0x1e8;
const UNIT_HP = 0x2e4;
const MONSTER_FULL = 0x41e;
const UNIT_BYTES = 0x500;

const BOX_SLOTS = 32;

const EXTERN_BASE = 0x09400000;
const functions = [
  "rf_add_booster",
  "rf_emergency_cleared",
  "rf_emergency_pause",
  "rf_emergency_unpause",
  "rf_emergency_roll",
  "rf_emergency_spawn",
  "rf_endless_hold",
  "rf_endless_pay",
  "rf_endless_add_rewards",
  "rf_endless_on",
  "rf_pact_size",
  "rf_pact_overlay",
  "rf_pact_map_pool",
  "rf_pact_room",
  "rf_pact_time_share",
  "rf_pact_again",
  "rf_pact_owed",
  "rf_perks_village_points",
  "rf_fill",
  "rf_window",
  "rf_print",
  "rf_hud_sprite",
  "rf_item_icon",
  "rf_item_name",
  "rf_sound",
  "sceKernelGetSystemTimeLow",
] as const;
const FN = Object.fromEntries(
  functions.map((name, k) => [name, EXTERN_BASE + k * 0x100]),
) as Record<(typeof functions)[number], number>;

const STAGES_GLOBAL = 0x09404000;
const STAGE_MANAGER = 0x09103000;
const NET_GLOBAL = 0x09404010;
const NET_STATE = 0x09103200;
const NET_ONLINE = 0x40;
const PRICES = 0x09404100;
const MONSTERS_GLOBAL = 0x09404020;
const PRINTER_GLOBAL = 0x09404030;
const PAD_GLOBAL = 0x09404040;
const SOUND_OBJECT_GLOBAL = 0x09404050;
const SPRITE_TABLE = 0x09102000;
const MONSTER_TABLE = 0x09102400;

const PAD = 0x09106000;
const CTRL = 0x09106100;
const LOAD = 0x09106200;
const BOOST = 0x09106300;
const ITEM_NAME = 0x09106400;
const HEADER = 0x09110000;
const TABLE_OFF = 0x200;
const RECORD_OFF = 0x400;
const RECORD = HEADER + RECORD_OFF;
const MAP_POOL = 0x09112000;
const MAP_POOL_BYTES = 0x200;
const MONSTER_MANAGER = 0x09113000;
const UNITS = 0x09115000;
const BOOST_MONSTER = 0x09117000;

const POOL_ENTRY = 64;
const POOL_RECORD = 4;

type PoolEntry = { em: number; ranks?: number };

type SectionHeader = {
  index: number;
  name: string;
  type: number;
  flags: number;
  offset: number;
  size: number;
  link: number;
  info: number;
};
type ObjectSymbol = {
  name: string;
  value: number;
  size: number;
  bind: number;
  type: number;
  shndx: number;
};

const SHT_SYMTAB = 2;
const SHT_REL = 9;
const SHF_EXECINSTR = 4;
const STT_OBJECT = 1;
const R_MIPS_HI16 = 5;
const R_MIPS_LO16 = 6;

/** Where the emergency object's static variables landed in `g.blob`'s image. */
function emergencyStatics(g: ReturnType<typeof bootBlob>): Map<string, number> {
  const objects = decodeObjects(EMERGENCY_OBJECTS);
  const object = objects.find((o) => o.name === "emergency.o") ?? objects[0]!;
  const data = object.data;
  const shoff = data.readUInt32LE(0x20);
  const shentsize = data.readUInt16LE(0x2e);
  const shnum = data.readUInt16LE(0x30);
  const shstrndx = data.readUInt16LE(0x32);
  const raw = Array.from({ length: shnum }, (_, k) => {
    const at = shoff + k * shentsize;
    return {
      index: k,
      nameOffset: data.readUInt32LE(at),
      type: data.readUInt32LE(at + 4),
      flags: data.readUInt32LE(at + 8),
      offset: data.readUInt32LE(at + 16),
      size: data.readUInt32LE(at + 20),
      link: data.readUInt32LE(at + 24),
      info: data.readUInt32LE(at + 28),
    };
  });
  const shstr = raw[shstrndx]!;
  const headers: SectionHeader[] = raw.map((s) => {
    const start = shstr.offset + s.nameOffset;
    return {
      index: s.index,
      name: data.toString("latin1", start, data.indexOf(0, start)),
      type: s.type,
      flags: s.flags,
      offset: s.offset,
      size: s.size,
      link: s.link,
      info: s.info,
    };
  });
  const symtab = headers.find((h) => h.type === SHT_SYMTAB)!;
  const strtab = headers[symtab.link]!;
  const symbols: ObjectSymbol[] = Array.from({ length: symtab.size / 16 }, (_, k) => {
    const at = symtab.offset + k * 16;
    const start = strtab.offset + data.readUInt32LE(at);
    const info = data[at + 12]!;
    return {
      name: data.toString("latin1", start, data.indexOf(0, start)),
      value: data.readUInt32LE(at + 4),
      size: data.readUInt32LE(at + 8),
      bind: info >>> 4,
      type: info & 0xf,
      shndx: data.readUInt16LE(at + 14),
    };
  });
  const text = headers.find((h) => h.name === ".text")!;
  const init = symbols.find((s) => s.name === "rf_emergency_init")!;
  const textBase = g.symbol("rf_emergency_init") - init.value;
  const placed = new Map<number, number>();
  for (const rel of headers) {
    if (rel.type !== SHT_REL || rel.info !== text.index) continue;
    let high: { offset: number; symbol: number } | null = null;
    for (let r = rel.offset; r < rel.offset + rel.size; r += 8) {
      const offset = data.readUInt32LE(r);
      const info = data.readUInt32LE(r + 4);
      const type = info & 0xff;
      const symbolIndex = info >>> 8;
      if (type === R_MIPS_HI16) high = { offset, symbol: symbolIndex };
      if (type !== R_MIPS_LO16 || high?.symbol !== symbolIndex) continue;
      const sym = symbols[symbolIndex]!;
      if (!sym.shndx || sym.shndx >= headers.length || placed.has(sym.shndx)) continue;
      const target = headers[sym.shndx]!;
      if (target.flags & SHF_EXECINSTR) continue;
      const immediate = (hi: number, lo: number) =>
        (((hi & 0xffff) << 16) + ((lo << 16) >> 16)) >>> 0;
      const linked = immediate(g.cpu.u32(textBase + high!.offset), g.cpu.u32(textBase + offset));
      const ownHi = data.readUInt32LE(text.offset + high!.offset);
      const ownLo = data.readUInt32LE(text.offset + offset);
      const own = immediate(ownHi, ownLo);
      placed.set(sym.shndx, (linked - own - sym.value) >>> 0);
    }
  }
  const addresses = new Map<string, number>();
  for (const sym of symbols) {
    if (sym.type !== STT_OBJECT || !sym.name || sym.name.startsWith("$")) continue;
    const base = placed.get(sym.shndx);
    if (base === undefined) continue;
    addresses.set(sym.name, (base + sym.value) >>> 0);
  }
  return addresses;
}

function makeHarness() {
  let clock = 0;
  let booster = 0;
  let rollCalls = 0;
  const clearedCalls: { save: number; id: number }[] = [];
  const pool: PoolEntry[] = [];
  let currentMap = 5;

  const externs: Record<string, number> = {
    rf_add_booster: FN.rf_add_booster,
    rf_emergency_cleared: FN.rf_emergency_cleared,
    rf_emergency_monsters: MONSTER_TABLE,
    rf_emergency_pause: FN.rf_emergency_pause,
    rf_emergency_roll: FN.rf_emergency_roll,
    rf_emergency_spawn: FN.rf_emergency_spawn,
    rf_emergency_stages: STAGES_GLOBAL,
    rf_emergency_unpause: FN.rf_emergency_unpause,
    rf_endless_add_rewards: FN.rf_endless_add_rewards,
    rf_endless_hold: FN.rf_endless_hold,
    rf_endless_on: FN.rf_endless_on,
    rf_endless_pay: FN.rf_endless_pay,
    rf_endless_net: NET_GLOBAL,
    rf_endless_net_online: NET_ONLINE,
    rf_endless_prices: PRICES,
    rf_fill: FN.rf_fill,
    rf_game_task: GAME_TASK,
    rf_hud_sprite: FN.rf_hud_sprite,
    rf_hud_sprites: SPRITE_TABLE,
    rf_item_icon: FN.rf_item_icon,
    rf_item_name: FN.rf_item_name,
    rf_monsters: MONSTERS_GLOBAL,
    rf_pact_again: FN.rf_pact_again,
    rf_pact_map_pool: FN.rf_pact_map_pool,
    rf_pact_overlay: FN.rf_pact_overlay,
    rf_pact_owed: FN.rf_pact_owed,
    rf_pact_room: FN.rf_pact_room,
    rf_pact_size: FN.rf_pact_size,
    rf_pact_time_share: FN.rf_pact_time_share,
    rf_pad: PAD_GLOBAL,
    rf_perks_village_points: FN.rf_perks_village_points,
    rf_print: FN.rf_print,
    rf_printer: PRINTER_GLOBAL,
    rf_sound: FN.rf_sound,
    rf_sound_object: SOUND_OBJECT_GLOBAL,
    rf_window: FN.rf_window,
    sceKernelGetSystemTimeLow: FN.sceKernelGetSystemTimeLow,
    rf_emergency_elders: ELDER_TABLE,
  };

  const g = bootBlob({
    objects: decodeObjects(EMERGENCY_OBJECTS),
    externs,
  });
  const { cpu } = g;
  const statics = emergencyStatics(g);
  const staticAddress = (name: string) => {
    const at = statics.get(name);
    assert.ok(at !== undefined && at >= 0x08800000, `static ${name} was placed in the blob`);
    return at;
  };

  cpu.setU32(STAGES_GLOBAL, STAGE_MANAGER);
  cpu.setU32(STAGE_MANAGER + 0x284, currentMap);
  cpu.setU32(NET_GLOBAL, NET_STATE);
  cpu.setU32(NET_STATE + NET_ONLINE, 0);
  cpu.setU32(MONSTERS_GLOBAL, MONSTER_MANAGER);
  cpu.setU32(PRINTER_GLOBAL, 0);
  cpu.setU32(PAD_GLOBAL, PAD);
  cpu.setU32(SOUND_OBJECT_GLOBAL, 0);
  cpu.write(ITEM_NAME, Buffer.from("Item\0"));

  cpu.native.set(FN.rf_add_booster, (c) => {
    booster = c.reg[4]! >>> 0;
    return 0;
  });
  cpu.native.set(FN.rf_emergency_cleared, (c) => {
    clearedCalls.push({ save: c.reg[4]! >>> 0, id: c.reg[5]! >>> 0 });
    return 0;
  });
  cpu.native.set(FN.rf_emergency_pause, () => {
    cpu.setU8(SAVE + RF_SAVE_PAUSE, RF_PAUSED);
    return 0;
  });
  cpu.native.set(FN.rf_emergency_unpause, () => {
    cpu.setU8(SAVE + RF_SAVE_PAUSE, 0);
    return 0;
  });
  cpu.native.set(FN.rf_emergency_roll, () => {
    rollCalls++;
    for (let k = 0; k < BOX_SLOTS; k++) {
      cpu.setU16(SAVE + 0x390 + k * 4, 0);
      cpu.setU16(SAVE + 0x390 + k * 4 + 2, 0);
    }
    return 0;
  });
  cpu.native.set(FN.rf_emergency_spawn, () => 0);
  cpu.native.set(FN.rf_endless_hold, (c) => {
    const items = c.reg[4]! >>> 0;
    const cats = c.reg[5]! >>> 0;
    cpu.setU16(items, 100);
    cpu.setU16(items + 2, 1);
    cpu.setU8(cats, 1);
    return 1;
  });
  cpu.native.set(FN.rf_endless_pay, () => 0);
  cpu.native.set(FN.rf_endless_add_rewards, () => 0);
  cpu.native.set(FN.rf_endless_on, () => 0);
  cpu.native.set(FN.rf_pact_size, () => 100);
  cpu.native.set(FN.rf_pact_overlay, () => 0xff);
  cpu.native.set(FN.rf_pact_map_pool, (c) => {
    const map = c.reg[4]! >>> 0;
    const countAt = c.reg[5]! >>> 0;
    if (map !== currentMap || pool.length === 0) {
      if (countAt) cpu.setU32(countAt, 0);
      return 0;
    }
    cpu.setU32(countAt, pool.length);
    return MAP_POOL;
  });
  cpu.native.set(FN.rf_pact_room, () => 0x10000);
  cpu.native.set(FN.rf_pact_time_share, () => 1);
  cpu.native.set(FN.rf_pact_again, () => 0);
  cpu.native.set(FN.rf_pact_owed, () => 0);
  cpu.native.set(FN.rf_perks_village_points, () => 0);
  cpu.native.set(FN.rf_fill, () => 0);
  cpu.native.set(FN.rf_window, () => 0);
  cpu.native.set(FN.rf_print, () => 0);
  cpu.native.set(FN.rf_hud_sprite, () => 0);
  cpu.native.set(FN.rf_item_icon, () => 0);
  cpu.native.set(FN.rf_item_name, () => ITEM_NAME);
  cpu.native.set(FN.rf_sound, () => 0);
  cpu.native.set(FN.sceKernelGetSystemTimeLow, () => clock >>> 0);

  g.init(0, SAVE);
  assert.notEqual(booster, 0, "the emergency feature registered its booster");

  const waitsAt = saved("emergency_waits", SAVE);

  function setWant(kind: number): void {
    cpu.setU8(staticAddress("want"), kind);
  }
  function setAlways(on: boolean): void {
    cpu.setU8(staticAddress("always"), on ? 1 : 0);
  }
  function nextKind(): number {
    return cpu.u8(staticAddress("next.0"));
  }
  function nextEm(): number {
    return cpu.u8(staticAddress("next.1"));
  }
  function setElder(species: number, row: number, health: number): void {
    const index = ELDERS.indexOf(species as (typeof ELDERS)[number]);
    assert.ok(index >= 0, `known elder ${species}`);
    cpu.setU16(SAVE + ELDER_TABLE + row * ELDER_ROW_BYTES + index * 4, health & 0xffff);
  }
  function setSlain(species: number, count: number): void {
    cpu.setU16(SAVE + SAVE_SLAIN + species * 2, count & 0xffff);
  }
  function clearElders(): void {
    cpu.fill(SAVE + ELDER_TABLE, ELDER_ROW_BYTES * 5, 0);
    for (const species of ELDERS) cpu.setU16(SAVE + SAVE_SLAIN + species * 2, 0);
  }
  function setPool(entries: readonly PoolEntry[]): void {
    pool.length = 0;
    cpu.fill(MAP_POOL, MAP_POOL_BYTES, 0);
    entries.forEach((entry, k) => {
      pool.push(entry);
      const at = MAP_POOL + k * POOL_ENTRY;
      cpu.setU8(at, entry.em);
      cpu.setU8(at + 1, entry.ranks ?? 7);
      const record = at + POOL_RECORD;
      cpu.setU16(record, entry.em);
      cpu.setU8(record + R_LEVEL, 1);
      cpu.setU16(record + R_INDEX, k);
    });
  }

  type StartOptions = {
    id?: number;
    stars?: number;
    rank?: number;
    map?: number;
    last?: number;
    flags?: number;
    reward?: number;
    penalty?: number;
    waits?: number;
  };

  function startQuest(opts: StartOptions = {}) {
    const id = opts.id ?? 0x1234;
    const stars = opts.stars ?? 6;
    const rank = opts.rank ?? 2;
    const map = opts.map ?? 5;
    const last = opts.last ?? 1;
    currentMap = map;

    cpu.fill(HEADER, 0x1000, 0);
    cpu.fill(QUEST, 0x900, 0);
    cpu.fill(MONSTER_MANAGER, 0x1300, 0);
    cpu.fill(UNITS, 0x2000, 0);
    cpu.setU8(HUD + HUD_MENU_OPEN, 0);

    cpu.setU32(HEADER + QFILE_LARGE, TABLE_OFF);
    cpu.setU8(HEADER + QFILE_MAP, map);
    cpu.setU16(HEADER + QFILE_ID, id & 0xffff);
    cpu.setU8(HEADER + QFILE_STARS, stars);
    cpu.setU8(HEADER + QFILE_RANK, rank);
    cpu.setU32(HEADER + QFILE_ARENA, 0);
    cpu.setU32(HEADER + QFILE_GOAL, 1);
    cpu.setU32(HEADER + QFILE_REWARD, 5000);
    cpu.setU32(HEADER + QFILE_POINTS, 300);
    cpu.setU32(HEADER + QFILE_TIME, 40000);

    cpu.setU16(HEADER + TABLE_OFF, 1);
    cpu.setU32(HEADER + TABLE_OFF + 12, RECORD_OFF);

    cpu.setU16(RECORD, last);
    cpu.setU8(RECORD + R_LEVEL, 1);
    cpu.setU16(RECORD + R_INDEX, 0);
    cpu.setU16(RECORD + RECORD_BYTES, 0xffff);

    cpu.setU32(QUEST + Q_HEADER, HEADER);
    cpu.setU8(QUEST + Q_STATE, 0);
    cpu.setU8(QUEST + Q_STEP, 0);
    cpu.setU8(QUEST + Q_FAILED, 0);
    cpu.setU32(QUEST + Q_TIME, 35000);
    cpu.setU32(QUEST + Q_REWARD, opts.reward ?? 3000);
    cpu.setU32(QUEST + Q_PENALTY, opts.penalty ?? 1000);
    cpu.setU16(QUEST + Q_SCRIPT, 7);
    cpu.setU32(QUEST + Q_FLAGS, opts.flags ?? 0);
    cpu.setU32(QUEST + Q_READY, 0x1234);
    cpu.setU32(QUEST + Q_REWARDS, 0);
    cpu.setU8(QUEST + Q_LOADER_STEP, 0);

    cpu.setU8(SAVE + SAVE_PHASE, HUNTING);
    cpu.setU8(SAVE + RF_SAVE_PAUSE, 0);
    cpu.setU8(waitsAt, opts.waits ?? 0);

    cpu.fill(LOAD, 32, 0);
    cpu.setU32(LOAD + 0, QUEST);
    cpu.setU32(LOAD + 4, id);
    cpu.setU32(LOAD + 8, HEADER);
    cpu.setU32(LOAD + 12, 0);
    cpu.setU32(LOAD + 16, 1); // RF_LOAD_DEPART
    g.hook(3, LOAD);

    cpu.setU32(LOAD + 8, HEADER);
    cpu.setU32(LOAD + 12, 1);
    cpu.setU32(LOAD + 16, 2); // RF_LOAD_AFTER
    g.hook(3, LOAD);

    const tableOffset = cpu.u32(HEADER + QFILE_LARGE);
    const tables = (HEADER + tableOffset) >>> 0;
    let count = 1;
    if (tableOffset !== TABLE_OFF && cpu.u16(tables + 16) !== 0) count = 2;
    const track = QUEST + Q_TRACK;
    cpu.setU8(track + T_COUNT, count);
    cpu.setU8(track + T_CURRENT, 0);
    for (let k = 0; k < count; k++) {
      const entry = tables + k * 16;
      const recordOffset = cpu.u32(entry + 12);
      const record = (HEADER + recordOffset) >>> 0;
      const em = k === 0 ? last : cpu.u16((HEADER + cpu.u32(entry + 8)) >>> 0);
      cpu.setU32(track + T_RECORD + k * 4, record);
      cpu.setU8(track + T_EM + k, em);
      cpu.setU8(track + T_QUANTITY + k, 1);
      cpu.setU8(track + T_REQUESTED + k, 0);
    }
    cpu.setU32(QUEST + Q_GOALS_SET, 0x11);
    cpu.setU16(QUEST + Q_GOALS_SET + 4, last & 0xffff);
    cpu.setU16(QUEST + Q_GOALS_SET + 6, 1);
    cpu.setU32(QUEST + Q_GOALS, 0x11);
    cpu.setU16(QUEST + Q_GOALS + 4, last & 0xffff);
    cpu.setU16(QUEST + Q_GOALS + 6, 1);

    frame();
    return { count, tables };
  }

  function frame(): void {
    g.hook(1, HUD);
    g.hook(0, HUD);
  }
  function pad(buttons = 0, stickX = 0x80, stickY = 0x80): void {
    cpu.setU32(CTRL + 4, buttons >>> 0);
    cpu.setU8(CTRL + 8, stickX);
    cpu.setU8(CTRL + 9, stickY);
    g.hook(2, CTRL);
  }
  function finish(): void {
    cpu.setU8(SAVE + SAVE_PHASE, CLEARED);
    cpu.setU8(QUEST + Q_STATE, 1);
    cpu.setU8(QUEST + Q_STEP, 2);
    cpu.setU32(QUEST + Q_COUNTDOWN, 1);
    cpu.setU8(QUEST + Q_FAILED, CLEARED);
  }
  function settleWindow(): void {
    for (let k = 0; k < 20; k++) pad(0);
  }
  function accept(): void {
    settleWindow();
    pad(BUTTON.up);
    pad(0);
    pad(BUTTON.cross);
  }
  function offerAndReopen(opts: StartOptions = {}) {
    const started = startQuest(opts);
    finish();
    frame();
    assert.equal(rollCalls, 1, "the offer opened");
    accept();
    pad(0);
    frame(); // OFFER -> CLEARING
    frame(); // CLEARING -> reopen
    return started;
  }
  function addUnit(slot: number, species: number, health: number, full = 10500): number {
    const unit = (UNITS + slot * UNIT_BYTES) >>> 0;
    cpu.fill(unit, UNIT_BYTES, 0);
    cpu.setU32(MONSTER_MANAGER + MANAGER_MONSTERS + slot * 4, unit);
    cpu.setU8(unit + UNIT_TYPE, species);
    cpu.setU16(unit + UNIT_HP, health & 0xffff);
    cpu.setU16(unit + MONSTER_FULL, full & 0xffff);
    return unit;
  }
  function callBooster(species: number) {
    assert.notEqual(booster, 0);
    cpu.fill(BOOST_MONSTER, UNIT_BYTES, 0);
    cpu.setU8(BOOST_MONSTER + UNIT_TYPE, species);
    cpu.fill(BOOST, 12, 0);
    cpu.call(booster, [BOOST_MONSTER, 0, BOOST]);
    return {
      hp: cpu.u16(BOOST),
      attack: cpu.u16(BOOST + 2),
      defense: cpu.u16(BOOST + 4),
      idle: cpu.u16(BOOST + 6),
      speed: cpu.u16(BOOST + 8),
      less: cpu.u16(BOOST + 10),
    };
  }

  return {
    cpu,
    g,
    setWant,
    setAlways,
    nextKind,
    nextEm,
    setElder,
    setSlain,
    clearElders,
    setPool,
    startQuest,
    frame,
    pad,
    finish,
    settleWindow,
    accept,
    offerAndReopen,
    addUnit,
    callBooster,
    setClock: (n: number) => (clock = n),
    get rollCalls() {
      return rollCalls;
    },
    get booster() {
      return booster;
    },
    get clearedCalls() {
      return clearedCalls;
    },
    get waits() {
      return cpu.u8(waitsAt);
    },
  };
}

function elderReady() {
  const h = makeHarness();
  h.setAlways(true);
  h.setWant(ELDER_KIND);
  return h;
}

// --- Which elder can come ---

test("a hunter who has met no elder gets no elder offer", () => {
  const h = elderReady();
  h.setPool(ELDERS.map((em) => ({ em })));
  h.startQuest();
  assert.equal(h.nextKind(), 0);
  assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), TABLE_OFF);
});

test("an elder with health left in any row can come", () => {
  for (let row = 0; row < 5; row++) {
    const h = elderReady();
    h.setPool([{ em: 54 }]);
    h.setElder(54, row, 500);
    h.startQuest();
    assert.equal(h.nextKind(), ELDER_KIND, `row ${row}`);
    assert.equal(h.nextEm(), 54, `row ${row}`);
  }
});

test("each elder species can come by its own save entry", () => {
  for (const species of ELDERS) {
    const h = elderReady();
    h.setPool([{ em: species }]);
    h.setElder(species, 2, 500);
    h.startQuest();
    assert.equal(h.nextKind(), ELDER_KIND, `species ${species}`);
    assert.equal(h.nextEm(), species, `species ${species}`);
  }
});

test("an elder with a slain count can come", () => {
  for (const species of ELDERS) {
    const h = elderReady();
    h.setPool([{ em: species }]);
    h.setSlain(species, 1);
    h.startQuest();
    assert.equal(h.nextKind(), ELDER_KIND, `species ${species}`);
    assert.equal(h.nextEm(), species, `species ${species}`);
  }
});

test("Kirin (33) never comes as an elder", () => {
  const h = elderReady();
  h.setPool([{ em: 33 }]);
  // Even with a health left in a spare table slot and a slain count saved.
  h.cpu.setU16(SAVE + ELDER_TABLE + 2 * ELDER_ROW_BYTES + 5 * 4, 500);
  h.setSlain(33, 3);
  h.startQuest();
  assert.notEqual(h.nextKind(), ELDER_KIND);
  assert.equal(h.nextKind(), 0);
  assert.notEqual(h.nextEm(), 33);
});

test("no elder comes after a quest whose last monster is an elder", () => {
  for (const species of ELDERS) {
    const h = elderReady();
    h.setPool([{ em: species }]);
    h.setElder(species, 2, 500);
    h.startQuest({ last: species });
    assert.equal(h.nextKind(), 0, `last ${species}`);
    assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), TABLE_OFF);
  }
});

test("no elder comes if the map has no record for one that was met", () => {
  const h = elderReady();
  h.setElder(54, 2, 500);
  h.setPool([{ em: 60 }]);
  h.startQuest();
  assert.equal(h.nextKind(), 0, "another elder on the map is not met");
  const h2 = elderReady();
  h2.setElder(54, 2, 500);
  h2.setPool([{ em: 54, ranks: 0 }]);
  h2.startQuest();
  assert.equal(h2.nextKind(), 0, "a record with no ranks is not used");
});

test("a wounded elder at the quest's own row comes before one only met", () => {
  const h = elderReady();
  h.setPool([{ em: 54 }, { em: 60 }]);
  h.setElder(60, 2, 500); // met from another row
  h.setElder(54, 3, 500); // wounded at row 3
  h.setClock(16);
  h.startQuest({ id: 0x1234, stars: 6 }); // non-village stars 6: row 3
  assert.equal(h.nextKind(), ELDER_KIND);
  assert.equal(h.nextEm(), 54, "54 is wounded at row 3; 60 is only met from row 2");
});

test("the quest's row picks the preferred elder at every boundary", () => {
  const cases: { id: number; stars: number; row: number }[] = [
    { id: 9999, stars: 5, row: 2 },
    { id: 9999, stars: 6, row: 3 },
    { id: 20000, stars: 5, row: 2 },
    { id: 20000, stars: 8, row: 3 },
    { id: 20000, stars: 9, row: 4 },
    { id: 10000, stars: 6, row: 0 },
    { id: 10000, stars: 7, row: 1 },
    { id: 19999, stars: 6, row: 0 },
    { id: 19999, stars: 7, row: 1 },
  ];
  for (const { id, stars, row } of cases) {
    const h = elderReady();
    h.setPool([{ em: 54 }, { em: 60 }]);
    h.setElder(54, row, 500);
    for (let other = 0; other < 5; other++) {
      if (other !== row) h.setElder(60, other, 500);
    }
    h.setClock(16);
    h.startQuest({ id, stars });
    assert.equal(h.nextKind(), ELDER_KIND, `id ${id} stars ${stars}`);
    assert.equal(h.nextEm(), 54, `id ${id} stars ${stars} prefers row ${row}`);
  }
});

test("want 5 forces the elder where possible, and falls back when none is possible", () => {
  const h = elderReady();
  h.setPool([{ em: 54 }, { em: 11 }]);
  h.setElder(54, 2, 500);
  h.startQuest();
  assert.equal(h.nextKind(), ELDER_KIND);
  assert.equal(h.nextEm(), 54);

  const h2 = elderReady();
  h2.setPool([{ em: 54 }, { em: 11 }]);
  h2.startQuest();
  assert.equal(h2.nextKind(), 1, "MATE is chosen when no elder can be");
  assert.equal(h2.nextEm(), 11);
});

test("always 1 forces an offer where the hunt can have one", () => {
  const h = elderReady();
  h.setPool([{ em: 54 }]);
  h.setElder(54, 2, 500);
  h.setClock(0);
  h.startQuest({ waits: 0 });
  h.finish();
  h.frame();
  assert.equal(h.rollCalls, 1, "the offer opened despite no waits");
  assert.equal(h.waits, 0, "an offer resets the count");

  const h2 = elderReady();
  h2.setAlways(false);
  h2.setPool([{ em: 54 }]);
  h2.setElder(54, 2, 500);
  h2.setClock(0);
  h2.startQuest({ waits: 0 });
  h2.finish();
  h2.frame();
  assert.equal(h2.rollCalls, 0, "without always, this clock's roll is not due");
  assert.equal(h2.waits, 1);
});

// --- Accepting ---

test("accepting an elder offer puts the quest's goals and flags on the elder", () => {
  const h = elderReady();
  h.setPool([{ em: 54 }]);
  h.setElder(54, 2, 500);
  h.offerAndReopen({ flags: 0x601004 });
  assert.equal(h.nextKind(), ELDER_KIND);
  assert.equal(h.cpu.u8(QUEST + Q_STATE), 0, "the hunt is reopened");
  assert.equal(h.cpu.u32(QUEST + Q_FLAGS), 0x1081);
});

test("accepting another kind of offer only loses the one-monster flags", () => {
  const h = makeHarness();
  h.setAlways(true);
  h.setWant(1); // MATE
  h.setPool([{ em: 11 }]);
  h.offerAndReopen({ last: 1, flags: 0x601004 });
  assert.equal(h.nextKind(), 1);
  assert.equal(h.cpu.u8(QUEST + Q_STATE), 0);
  assert.equal(h.cpu.u32(QUEST + Q_FLAGS), 0x1004);
});

test("accepting a mate's offer resets Quest Info's layout and flags", () => {
  const h = makeHarness();
  h.setAlways(true);
  h.setWant(1); // MATE
  h.setPool([{ em: 11 }]);
  h.cpu.setU8(HUD + 0x584, 1);
  h.cpu.setU8(HUD + 0x5e6, 5);
  h.offerAndReopen({ last: 1, flags: 0x601004 });
  assert.equal(h.nextKind(), 1);
  assert.equal(h.cpu.u8(HUD + 0x584), 0, "the hunt's own layout");
  assert.equal(h.cpu.u8(HUD + 0x5e6), 0, "with no elder flags");
});

test("accepting an elder's offer sets Quest Info's layout and flags only once it is seen", () => {
  const h = elderReady();
  h.setPool([{ em: 54 }]);
  h.setElder(54, 2, 500);
  h.cpu.setU8(HUD + 0x584, 1);
  h.cpu.setU8(HUD + 0x5e6, 5);
  h.offerAndReopen({ flags: 0x601004 });
  assert.equal(h.nextKind(), ELDER_KIND);
  assert.equal(h.cpu.u8(HUD + 0x584), 0, "not the elder's layout yet");
  assert.equal(h.cpu.u8(HUD + 0x5e6), 0, "nor its flags");
  h.addUnit(0, 54, 500);
  h.frame();
  assert.equal(h.cpu.u8(HUD + 0x584), 1, "the elder's slay layout");
  assert.equal(h.cpu.u8(HUD + 0x5e6), 2, "the dragons' goals only");
});

// --- The elder's goal and health ---

test("the living elder sets the goal and health once, and not before it is there", () => {
  const h = elderReady();
  h.setPool([{ em: 54 }]);
  h.setElder(54, 2, 500);
  h.offerAndReopen({ flags: 0x600004 });
  assert.equal(h.cpu.u32(QUEST + Q_THE_ELDER), 0);
  assert.equal(h.cpu.u16(QUEST + Q_ELDER_HP), 0);
  assert.equal(h.cpu.u32(QUEST + Q_GOALS), 0x11);
  assert.equal(h.cpu.u32(QUEST + Q_GOALS_SET), 0x11);
  assert.equal(h.cpu.u16(QUEST + Q_GOALS_SET + 6), 1);

  h.addUnit(0, 1, 500); // another species
  h.frame();
  assert.equal(h.cpu.u32(QUEST + Q_THE_ELDER), 0, "wrong species is not the elder");
  assert.equal(h.cpu.u32(QUEST + Q_GOALS), 0x11);

  h.addUnit(0, 54, 0); // dead
  h.frame();
  assert.equal(h.cpu.u32(QUEST + Q_THE_ELDER), 0, "a dead elder is not living");
  assert.equal(h.cpu.u32(QUEST + Q_GOALS), 0x11);

  const unit = h.addUnit(3, 54, 1234, 10500);
  h.frame();
  assert.equal(h.cpu.u32(QUEST + Q_THE_ELDER), unit);
  assert.equal(h.cpu.u16(QUEST + Q_ELDER_HP), 1234);
  assert.equal(h.cpu.u32(QUEST + Q_GOALS), 0x18014);
  assert.equal(h.cpu.u16(QUEST + Q_GOALS + 4), 54);
  assert.equal(h.cpu.u16(QUEST + Q_GOALS + 6), 35);
  assert.equal(h.cpu.u32(QUEST + Q_GOALS_SET), 0x18014);
  assert.equal(h.cpu.u16(QUEST + Q_GOALS_SET + 4), 54);
  assert.equal(h.cpu.u16(QUEST + Q_GOALS_SET + 6), 35);

  h.cpu.setU16(unit + UNIT_HP, 777);
  h.cpu.setU16(unit + MONSTER_FULL, 14625);
  h.frame();
  assert.equal(h.cpu.u16(QUEST + Q_ELDER_HP), 1234, "the first health is kept");
  assert.equal(h.cpu.u16(QUEST + Q_GOALS_SET + 6), 35, "the first goal is kept");
  assert.equal(h.cpu.u32(QUEST + Q_GOALS_SET), 0x18014);
});

test("the elder's goal count is a third of its full health in hundreds", () => {
  const cases: [number, number][] = [
    [10500, 35],
    [13650, 46],
    [11250, 38],
    [14625, 49],
  ];
  for (const [full, count] of cases) {
    const h = elderReady();
    h.setPool([{ em: 54 }]);
    h.setElder(54, 2, 500);
    h.offerAndReopen();
    const unit = h.addUnit(5, 54, 1000, full);
    h.frame();
    assert.equal(h.cpu.u32(QUEST + Q_THE_ELDER), unit, `full ${full}`);
    assert.equal(h.cpu.u32(QUEST + Q_GOALS), 0x18014, `full ${full}`);
    assert.equal(h.cpu.u16(QUEST + Q_GOALS + 4), 54, `full ${full}`);
    assert.equal(h.cpu.u16(QUEST + Q_GOALS + 6), count, `full ${full}`);
    assert.equal(h.cpu.u32(QUEST + Q_GOALS_SET), 0x18014, `full ${full}`);
    assert.equal(h.cpu.u16(QUEST + Q_GOALS_SET + 4), 54, `full ${full}`);
    assert.equal(h.cpu.u16(QUEST + Q_GOALS_SET + 6), count, `full ${full}`);
  }
});

// --- The booster ---

test("the booster gives an elder 20% attack and no health", () => {
  const h = elderReady();
  h.setPool([{ em: 54 }]);
  h.setElder(54, 2, 500);
  h.offerAndReopen();
  assert.equal(h.nextKind(), ELDER_KIND);
  assert.deepEqual(h.callBooster(54), {
    hp: 0,
    attack: 20,
    defense: 0,
    idle: 0,
    speed: 0,
    less: 0,
  });
  assert.deepEqual(h.callBooster(1), {
    hp: 0,
    attack: 0,
    defense: 0,
    idle: 0,
    speed: 0,
    less: 0,
  });
});
