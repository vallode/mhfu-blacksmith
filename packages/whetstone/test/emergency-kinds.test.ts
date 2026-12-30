/**
 * The second monster of an emergency quest, as it is chosen on departure
 * (`blob/emergency-kinds.c`): `plan()` on hook 3, then `choose()`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { EMERGENCY_OBJECTS } from "../src/blob/emergency-object.js";
import { decodeObjects } from "../src/blob/link.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { BLOB, GAME_TASK, HUD, QUEST, SAVE, bootBlob } from "./game.js";
import { saved } from "./save-data.js";

// Values from blob/game.h and blob/emergency-kinds.c.
const HEADER = 0x08a5c440;
const HEADER_REGION = 0x4000;
const TABLE_OFF = 0x800;
const RECORD_OFF = 0x1800;
const RECORD_BYTES = 60;
const TABLE_WORDS = 4;
const WAVES = 5;
const MAP = 3;
const OTHER_MAP = 9;

const QFILE_LARGE = 0x14;
const QFILE_RANK = 0x44;
const QFILE_ID = 0x64;
const QFILE_STARS = 0x66;
const H_MAP = 0x68;
const QFILE_GOAL = 0x6c;
const QFILE_ARENA = 0x7c;

const RANK_HIGH = 2;
const RANK_G = 5;

const RF_LOAD_DEPART = 1;
const RF_LOAD_AFTER = 2;
const RF_QUEST_LOADED_FILE = 0x714;
const RF_QUEST_LOADER_STEP = 0x716;

const QUEST_HEADER = 0x4c;
const QUEST_REWARDS = 0x5c;
const QUEST_TRACK = 0x768;
const T_RECORD = 0x0;
const T_EM = 0x14;
const T_COUNT = 0x1e;
const T_CURRENT = 0x1f;
const T_REQUESTED = 0x25;

const R_LEVEL = 5;
const R_STAGE = 8;
const R_INDEX = 0x2c;
const PLACE_BYTES = 16;
const SPAWN_LEFT = 0x4;
const SPAWN_PLACE = 0x1c;

const NO_KIND = 0;
const MATE = 1;
const INTRUDER = 2;
const ELITE = 3;
const PACK = 4;
const ELDER = 5;
const NO_FIT = 0xffffffff;
const NO_GROUP = 0xff;

const RF_POOL_ENTRY = 64;
const ELDERS_AT = 0x6a54a;
const ELDER_ROW_BYTES = 32;
const SAVE_SLAIN = 0x46e8;

const SAVE_PHASE = 0x2e;
const NET_ONLINE = 0x40;
const STANDARD_PLACE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];

const LOAD = 0x09c50000;
const POOL_BASE = 0x08b00000;
const NET_GLOBAL = 0x08e00000;
const NET_STATE = 0x08f00000;
const PRICES = 0x08e00200;
const STAGES_GLOBAL = 0x08e00010;
const STAGE_MANAGER = 0x08f01000;
const MONSTERS_GLOBAL = 0x08e00020;
const MONSTER_MANAGER = 0x08f02000;
const PRINTER_GLOBAL = 0x08e00030;
const PRINTER = 0x08f03000;
const PAD_GLOBAL = 0x08e00040;
const PAD = 0x08f04000;
const SOUND_OBJECT_GLOBAL = 0x08e00050;
const SOUND_OBJECT = 0x08f05000;
const SPRITE_TABLE = 0x08f06000;
const ITEM_NAME_TEXT = 0x08f07000;
const DEFAULT_BUF = 0x08a70000;
const EXTERN_BASE = 0x08c00000;

const FUNCTION_NAMES = [
  "sceKernelGetSystemTimeLow",
  "rf_emergency_pause",
  "rf_emergency_unpause",
  "rf_add_booster",
  "rf_emergency_spawn",
  "rf_emergency_roll",
  "rf_emergency_cleared",
  "rf_sound",
  "rf_fill",
  "rf_window",
  "rf_print",
  "rf_hud_sprite",
  "rf_item_icon",
  "rf_item_name",
  "rf_pact_size",
  "rf_pact_overlay",
  "rf_pact_room",
  "rf_pact_map_pool",
  "rf_roam_foreign",
  "rf_roam_reaches",
  "rf_elite_undrawn",
  "rf_endless_on",
  "rf_overrun_on",
  "rf_swarm_on",
  "rf_swarm_free",
  "rf_pact_owed",
  "rf_pact_again",
  "rf_pact_time_share",
  "rf_endless_hold",
  "rf_endless_pay",
  "rf_endless_add_rewards",
  "rf_reward_category",
  "rf_reward_lucky",
  "rf_reward_picked",
  "rf_reward_tag_pick",
  "rf_perks_village_points",
] as const;
const FN: Record<string, number> = Object.fromEntries(
  FUNCTION_NAMES.map((name, k) => [name, EXTERN_BASE + k * 0x100]),
);

type Section = {
  name: string;
  type: number;
  flags: number;
  offset: number;
  size: number;
  link: number;
  info: number;
  align: number;
};
type Symbol = {
  name: string;
  value: number;
  size: number;
  bind: number;
  type: number;
  shndx: number;
};
type ObjectFile = {
  name: string;
  data: Buffer;
  sections: Section[];
  symbols: Symbol[];
  placed: Map<number, number>;
};

function parseObject(name: string, data: Buffer): ObjectFile {
  const shoff = data.readUInt32LE(0x20);
  const shentsize = data.readUInt16LE(0x2e);
  const shnum = data.readUInt16LE(0x30);
  const shstrndx = data.readUInt16LE(0x32);
  const raw = Array.from({ length: shnum }, (_, k) => {
    const at = shoff + k * shentsize;
    return {
      nameOffset: data.readUInt32LE(at),
      type: data.readUInt32LE(at + 4),
      flags: data.readUInt32LE(at + 8),
      offset: data.readUInt32LE(at + 16),
      size: data.readUInt32LE(at + 20),
      link: data.readUInt32LE(at + 24),
      info: data.readUInt32LE(at + 28),
      align: Math.max(1, data.readUInt32LE(at + 32)),
    };
  });
  const cstr = (table: number, offset: number) => {
    const start = raw[table]!.offset + offset;
    return data.toString("latin1", start, data.indexOf(0, start));
  };
  const sections = raw.map((s) => ({ ...s, name: cstr(shstrndx, s.nameOffset) }));
  const symtab = sections.find((s) => s.type === 2);
  const symbols: Symbol[] = [];
  if (symtab) {
    for (let at = symtab.offset; at < symtab.offset + symtab.size; at += 16) {
      const info = data[at + 12]!;
      symbols.push({
        name: cstr(symtab.link, data.readUInt32LE(at)),
        value: data.readUInt32LE(at + 4),
        size: data.readUInt32LE(at + 8),
        bind: info >>> 4,
        type: info & 0xf,
        shndx: data.readUInt16LE(at + 14),
      });
    }
  }
  return { name, data, sections, symbols, placed: new Map() };
}

/** The linked addresses of emergency.o's local symbols (its statics included). */
function localAddresses(): Map<string, number> {
  const files = [...decodeObjects(RUNTIME_OBJECTS), ...decodeObjects(EMERGENCY_OBJECTS)].map((o) =>
    parseObject(o.name, o.data),
  );
  const rank = (s: Section) =>
    s.type === 8 ? 3 : s.name.startsWith(".text") ? 0 : s.name.startsWith(".rodata") ? 1 : 2;
  const pieces = files
    .flatMap((file) => file.sections.map((section, index) => ({ file, section, index })))
    .filter(
      ({ section }) => (section.type === 1 || section.type === 8) && (section.flags & 2) !== 0,
    );
  pieces.sort((a, b) => rank(a.section) - rank(b.section));
  let cursor = BLOB + 0x60;
  for (const { file, section, index } of pieces) {
    if (section.size > 0) cursor = Math.ceil(cursor / section.align) * section.align;
    file.placed.set(index, cursor);
    cursor += section.size;
  }
  const out = new Map<string, number>();
  for (const file of files) {
    if (file.name !== "emergency.o") continue;
    for (const sym of file.symbols) {
      if (!sym.name || sym.shndx === 0 || sym.shndx === 0xfff1 || sym.shndx === 0xfff2) continue;
      const base = file.placed.get(sym.shndx);
      if (base !== undefined) out.set(sym.name, (base + sym.value) >>> 0);
    }
  }
  return out;
}

const LOCAL = localAddresses();

type Rec = {
  em: number;
  level?: number;
  stage?: number;
  place?: readonly number[];
  index?: number;
  marker?: number;
  left?: number;
  state?: number;
  hp?: number;
  slot?: number;
};
type Wave = { track0: Rec; track1?: Rec };
type HeaderOptions = {
  rank?: number;
  arena?: number;
  goal?: number;
  map?: number;
  id?: number;
  stars?: number;
  waves?: readonly Wave[];
};
type BuiltHeader = {
  tableOffset: number;
  tablesAt: number;
  recordAddresses: number[][];
  lastRecord: number;
};
type PoolEntry = { em: number; ranks?: number; rec?: Partial<Rec> };

function recBuffer(rec: Partial<Rec> & { em: number }): Buffer {
  const b = Buffer.alloc(RECORD_BYTES);
  const place = rec.place ?? STANDARD_PLACE;
  b.writeUInt16LE(rec.em & 0xffff, 0);
  b[SPAWN_LEFT] = rec.left ?? 1;
  b[R_LEVEL] = rec.level ?? 7;
  b.writeUInt16LE((rec.stage ?? 5) & 0xffff, R_STAGE);
  b[0x0a] = rec.marker ?? 0x33;
  for (let k = 0; k < PLACE_BYTES; k++) b[SPAWN_PLACE + k] = place[k] ?? 0;
  b.writeUInt16LE((rec.index ?? 0) & 0xffff, R_INDEX);
  if (rec.state !== undefined) b.writeUInt16LE(rec.state & 0xffff, 0x2e);
  if (rec.hp !== undefined) b.writeUInt16LE(rec.hp & 0xffff, 0x32);
  if (rec.slot !== undefined) b[0x34] = rec.slot;
  return b;
}

function makeHarness(options: { missing?: readonly string[] } = {}) {
  const externs: Record<string, number> = {
    sceKernelGetSystemTimeLow: FN.sceKernelGetSystemTimeLow!,
    rf_emergency_pause: FN.rf_emergency_pause!,
    rf_emergency_unpause: FN.rf_emergency_unpause!,
    rf_add_booster: FN.rf_add_booster!,
    rf_emergency_spawn: FN.rf_emergency_spawn!,
    rf_emergency_roll: FN.rf_emergency_roll!,
    rf_emergency_cleared: FN.rf_emergency_cleared!,
    rf_sound: FN.rf_sound!,
    rf_fill: FN.rf_fill!,
    rf_window: FN.rf_window!,
    rf_print: FN.rf_print!,
    rf_hud_sprite: FN.rf_hud_sprite!,
    rf_item_icon: FN.rf_item_icon!,
    rf_item_name: FN.rf_item_name!,
    rf_pact_size: FN.rf_pact_size!,
    rf_pact_overlay: FN.rf_pact_overlay!,
    rf_pact_room: FN.rf_pact_room!,
    rf_pact_map_pool: FN.rf_pact_map_pool!,
    rf_roam_foreign: FN.rf_roam_foreign!,
    rf_roam_reaches: FN.rf_roam_reaches!,
    rf_elite_undrawn: FN.rf_elite_undrawn!,
    rf_endless_on: FN.rf_endless_on!,
    rf_overrun_on: FN.rf_overrun_on!,
    rf_swarm_on: FN.rf_swarm_on!,
    rf_swarm_free: FN.rf_swarm_free!,
    rf_pact_owed: FN.rf_pact_owed!,
    rf_pact_again: FN.rf_pact_again!,
    rf_pact_time_share: FN.rf_pact_time_share!,
    rf_endless_hold: FN.rf_endless_hold!,
    rf_endless_pay: FN.rf_endless_pay!,
    rf_endless_add_rewards: FN.rf_endless_add_rewards!,
    rf_reward_category: FN.rf_reward_category!,
    rf_reward_lucky: FN.rf_reward_lucky!,
    rf_reward_picked: FN.rf_reward_picked!,
    rf_reward_tag_pick: FN.rf_reward_tag_pick!,
    rf_perks_village_points: FN.rf_perks_village_points!,
    rf_emergency_elders: ELDERS_AT,
    rf_emergency_default_buf: DEFAULT_BUF,
    rf_endless_net: NET_GLOBAL,
    rf_endless_net_online: NET_ONLINE,
    rf_endless_prices: PRICES,
    rf_emergency_stages: STAGES_GLOBAL,
    rf_monsters: MONSTERS_GLOBAL,
    rf_hud_sprites: SPRITE_TABLE,
    rf_game_task: GAME_TASK,
    rf_printer: PRINTER_GLOBAL,
    rf_pad: PAD_GLOBAL,
    rf_sound_object: SOUND_OBJECT_GLOBAL,
  };
  for (const name of options.missing ?? []) delete externs[name];

  const g = bootBlob({
    objects: decodeObjects(EMERGENCY_OBJECTS),
    externs,
    data: { rf_emergency_monsters: Buffer.alloc(16) },
  });
  const { cpu } = g;
  assert.equal(LOCAL.get("rf_emergency_init"), g.symbol("rf_emergency_init"));

  const local = (name: string) => {
    const at = LOCAL.get(name);
    if (at === undefined) throw new Error(`emergency.o has no symbol ${name}`);
    return at;
  };
  const fn = (name: string) => {
    const at = FN[name];
    if (at === undefined) throw new Error(`no stub address for ${name}`);
    return at;
  };

  cpu.setU32(STAGES_GLOBAL, STAGE_MANAGER);
  cpu.setU32(STAGE_MANAGER + 0x284, MAP);
  cpu.setU32(NET_GLOBAL, NET_STATE);
  cpu.setU32(NET_STATE + NET_ONLINE, 0);
  cpu.setU32(MONSTERS_GLOBAL, MONSTER_MANAGER);
  cpu.setU32(PRINTER_GLOBAL, PRINTER);
  cpu.setU32(PAD_GLOBAL, PAD);
  cpu.setU32(SOUND_OBJECT_GLOBAL, SOUND_OBJECT);
  cpu.write(GAME_TASK + 0x20, Buffer.from("game_task"));
  cpu.write(ITEM_NAME_TEXT, Buffer.from("Item\0"));
  cpu.setU8(PRINTER + 0x12c, 20);
  cpu.setU8(PRINTER + 0x12d, 20);

  for (const at of Object.values(FN)) cpu.native.set(at, () => 0);

  let clock = 0x12345678;
  let sizeFn: (em: number, sound: number) => number = (_em, sound) => (sound ? 10 : 100);
  let overlayFn: (em: number) => number = (_em) => NO_GROUP;
  let roomFn: (header: number, slots: number) => number = (_header, _slots) => 1000;
  let reaches = false;
  let roamFn: (em: number, map: number) => number = (_em, _map) => 0;
  let endlessOn = false;
  let overrunOn = false;
  let swarmOn = false;
  const roomCalls: { header: number; slots: number }[] = [];
  const roamCalls: { em: number; map: number }[] = [];
  const pools = new Map<number, { addr: number; count: number }>();

  cpu.native.set(fn("sceKernelGetSystemTimeLow"), () => clock >>> 0);
  cpu.native.set(fn("rf_pact_size"), (c) => sizeFn(c.reg[4]! >>> 0, c.reg[5]! >>> 0) >>> 0);
  cpu.native.set(fn("rf_pact_overlay"), (c) => overlayFn(c.reg[4]! >>> 0) >>> 0);
  cpu.native.set(fn("rf_pact_room"), (c) => {
    const header = c.reg[4]! >>> 0;
    const slots = c.reg[5]! >>> 0;
    roomCalls.push({ header, slots });
    return roomFn(header, slots) >>> 0;
  });
  cpu.native.set(fn("rf_pact_map_pool"), (c) => {
    const map = c.reg[4]! >>> 0;
    const countAt = c.reg[5]! >>> 0;
    const pool = pools.get(map);
    const count = pool?.count ?? 0;
    cpu.setU32(countAt, count);
    return count ? pool!.addr : 0;
  });
  cpu.native.set(fn("rf_roam_reaches"), (c) =>
    reaches || roamFn(c.reg[4]! >>> 0, c.reg[5]! >>> 0) ? 1 : 0,
  );
  cpu.native.set(fn("rf_roam_foreign"), (c) => {
    const em = c.reg[4]! >>> 0;
    const map = c.reg[5]! >>> 0;
    roamCalls.push({ em, map });
    return roamFn(em, map) >>> 0;
  });
  cpu.native.set(fn("rf_endless_on"), () => (endlessOn ? 1 : 0));
  cpu.native.set(fn("rf_overrun_on"), () => (overrunOn ? 1 : 0));
  cpu.native.set(fn("rf_swarm_on"), () => (swarmOn ? 1 : 0));

  g.init(0, SAVE);

  const waitsAt = saved("emergency_waits", SAVE);
  const state = () => ({
    kind: cpu.u8(local("next.0")),
    em: cpu.u8(local("next.1")),
    count: cpu.u8(local("next.2")),
    due: cpu.u8(local("next.3")),
    pending: cpu.u8(local("next.4")),
    inFile: cpu.u8(local("next.5")),
    by: cpu.u8(local("next.6")),
    tables: cpu.u32(local("next.7")),
  });

  function buildHeader(opts: HeaderOptions = {}): BuiltHeader {
    const waves = opts.waves ?? [{ track0: { em: 1 } }];
    cpu.fill(HEADER, HEADER_REGION, 0);
    cpu.setU8(HEADER + QFILE_RANK, opts.rank ?? RANK_HIGH);
    cpu.setU32(HEADER + QFILE_ARENA, (opts.arena ?? 0) >>> 0);
    cpu.setU32(HEADER + QFILE_GOAL, (opts.goal ?? 1) >>> 0);
    cpu.setU8(HEADER + H_MAP, opts.map ?? MAP);
    cpu.setU16(HEADER + QFILE_ID, opts.id ?? 1001);
    cpu.setU8(HEADER + QFILE_STARS, opts.stars ?? 6);
    cpu.setU32(HEADER + QFILE_LARGE, TABLE_OFF);
    const tablesAt = HEADER + TABLE_OFF;
    let cursor = 0;
    const recordAddresses: number[][] = [];
    for (let w = 0; w < waves.length; w++) {
      const wave = waves[w]!;
      const recs = wave.track1 ? [wave.track0, wave.track1] : [wave.track0];
      const addrs: number[] = [];
      for (const rec of recs) {
        const addr = HEADER + RECORD_OFF + cursor;
        cpu.write(addr, recBuffer(rec));
        addrs.push(addr);
        cursor += RECORD_BYTES;
      }
      cpu.setU16(HEADER + RECORD_OFF + cursor, 0xffff);
      cursor += RECORD_BYTES;
      const table = tablesAt + w * 16;
      cpu.setU32(table + 0, 1);
      cpu.setU32(table + 4, 0);
      cpu.setU32(table + 8, 0);
      cpu.setU32(table + 12, (addrs[0]! - HEADER) >>> 0);
      recordAddresses.push(addrs);
    }
    const last = recordAddresses[recordAddresses.length - 1]!;
    return { tableOffset: TABLE_OFF, tablesAt, recordAddresses, lastRecord: last[0]! };
  }

  function setPool(map: number, entries: readonly PoolEntry[]) {
    if (entries.length > 64) throw new Error("pool too long");
    const addr = POOL_BASE + map * 0x1000;
    cpu.fill(addr, 0x1000, 0);
    entries.forEach((entry, k) => {
      const at = addr + k * RF_POOL_ENTRY;
      cpu.setU8(at, entry.em);
      cpu.setU8(at + 1, entry.ranks ?? 7);
      cpu.write(at + 4, recBuffer({ ...entry.rec, em: entry.em }));
    });
    pools.set(map, { addr, count: entries.length });
  }

  function fire(phase: number, result: number, buf: number, quest = QUEST) {
    cpu.setU32(LOAD, quest);
    cpu.setU32(LOAD + 4, 1001);
    cpu.setU32(LOAD + 8, buf);
    cpu.setU32(LOAD + 12, result);
    cpu.setU32(LOAD + 16, phase);
    g.hook(3, LOAD);
  }

  function depart(header = HEADER) {
    cpu.setU8(QUEST + RF_QUEST_LOADER_STEP, 0);
    fire(RF_LOAD_DEPART, 0, header);
    fire(RF_LOAD_AFTER, 1, header);
    return state();
  }

  function wireQuest(header = HEADER) {
    cpu.fill(QUEST, 0x900, 0);
    cpu.setU32(QUEST + QUEST_HEADER, header);
    cpu.setU32(QUEST + QUEST_REWARDS, 0);
    cpu.setU8(SAVE + SAVE_PHASE, 0);
  }

  function fillTrack0(records: readonly number[]) {
    const t = QUEST + QUEST_TRACK;
    cpu.fill(t, 0x2c, 0);
    for (let k = 0; k < records.length && k < WAVES; k++) {
      const rec = records[k]!;
      cpu.setU32(t + T_RECORD + k * 4, rec);
      cpu.setU8(t + T_EM + k, cpu.u16(rec));
      cpu.setU8(t + T_REQUESTED + k, 0);
    }
    cpu.setU8(t + T_COUNT, records.length);
    cpu.setU8(t + T_CURRENT, 0);
  }

  return {
    g,
    cpu,
    local,
    state,
    buildHeader,
    setPool,
    fire,
    depart,
    wireQuest,
    fillTrack0,
    roomCalls,
    roamCalls,
    waitsAt,
    waits: () => cpu.u8(waitsAt),
    setWaits: (n: number) => cpu.setU8(waitsAt, n),
    setClock: (n: number) => (clock = n),
    setSizes: (f: (em: number, sound: number) => number) => (sizeFn = f),
    setOverlay: (f: (em: number) => number) => (overlayFn = f),
    setRoom: (f: (header: number, slots: number) => number) => (roomFn = f),
    setReaches: (on: boolean) => (reaches = on),
    setRoamForeign: (f: (em: number, map: number) => number) => (roamFn = f),
    setEndlessOn: (on: boolean) => (endlessOn = on),
    setOverrunOn: (on: boolean) => (overrunOn = on),
    setSwarmOn: (on: boolean) => (swarmOn = on),
    setOnline: (on: boolean) => cpu.setU32(NET_STATE + NET_ONLINE, on ? 1 : 0),
    setWant: (kind: number) => cpu.setU8(local("want"), kind),
    setAlways: (on: boolean) => cpu.setU8(local("always"), on ? 1 : 0),
    setSeed: (seed: number) => cpu.setU32(local("seed"), seed >>> 0),
  };
}

type Harness = ReturnType<typeof makeHarness>;

function tablesOf(h: Harness, header = HEADER) {
  const offset = h.cpu.u32(header + QFILE_LARGE);
  return { offset, at: (header + offset) >>> 0 };
}

function xorshift(seed: number, n: number) {
  let x = seed >>> 0;
  x = (x ^ (x << 13)) >>> 0;
  x = (x >> 17) >>> 0;
  x = (x ^ (x << 5)) >>> 0;
  return [x, x % n] as const;
}

function noDueClock(): number {
  for (let clock = 1; clock < 10000; clock++) {
    const [, value] = xorshift(((0 ^ clock) | 1) >>> 0, 100);
    if (value >= 5) return clock;
  }
  throw new Error("no clock avoids an offer");
}

// --- Mates ---

test("mates: each pair is chosen both ways", () => {
  const h = makeHarness();
  h.setAlways(true);
  h.setWant(MATE);
  const pairs = [
    [1, 11],
    [37, 49],
    [42, 41],
    [43, 14],
  ] as const;
  for (const [a, b] of pairs) {
    for (const [own, mate] of [
      [a, b],
      [b, a],
    ] as const) {
      h.buildHeader({ waves: [{ track0: { em: own } }] });
      h.setPool(MAP, [{ em: mate, ranks: 7, rec: { em: mate, level: 3 } }]);
      const st = h.depart();
      assert.equal(st.kind, MATE, `${own} picks its mate`);
      assert.equal(st.em, mate, `${own} -> ${mate}`);
      assert.equal(st.count, 1);
      const tables = tablesOf(h);
      const rec = (HEADER + h.cpu.u32(tables.at + 16 + 12)) >>> 0;
      assert.equal(h.cpu.u16(rec), mate);
    }
  }
});

test("a mate on the map keeps its own record; a species without one never gets MATE", () => {
  const h = makeHarness({ missing: ["rf_elite_undrawn"] });
  h.setAlways(true);
  h.setWant(MATE);
  // The paired species with only its own record on the map doesn't take itself.
  h.buildHeader({ waves: [{ track0: { em: 1, level: 9 } }] });
  h.setPool(MAP, [{ em: 1, ranks: 7, rec: { em: 1 } }]);
  assert.equal(h.depart().kind, NO_KIND);

  // A species with no mate never gets MATE, nor itself.
  for (const em of [7, 2]) {
    h.buildHeader({ waves: [{ track0: { em } }] });
    h.setPool(MAP, [{ em, ranks: 7, rec: { em } }]);
    const st = h.depart();
    assert.equal(st.kind, NO_KIND, `species ${em} has no mate`);
    assert.notEqual(st.em, em);
  }
});

test("a mate on the map comes from its map record without restaging", () => {
  const h = makeHarness();
  h.setAlways(true);
  h.setWant(MATE);
  const place = Array(16).fill(0x5a);
  h.buildHeader({ waves: [{ track0: { em: 1, level: 9 } }] });
  h.setPool(MAP, [
    { em: 1, ranks: 7, rec: { em: 1, stage: 4, place: Array(16).fill(1) } },
    { em: 11, ranks: 7, rec: { em: 11, level: 3, stage: 7, place, index: 2, marker: 0xab } },
  ]);
  const st = h.depart();
  assert.equal(st.kind, MATE);
  assert.equal(st.em, 11);
  const rec = h.local("records");
  assert.equal(h.cpu.u8(rec + R_LEVEL), 9, "level copied from the quest");
  assert.equal(h.cpu.u16(rec + R_STAGE), 7, "the mate's own stage");
  assert.equal(h.cpu.u8(rec + 0x0a), 0xab, "the mate's own record");
  for (let k = 0; k < PLACE_BYTES; k++) {
    assert.equal(h.cpu.u8(rec + SPAWN_PLACE + k), place[k]);
  }
});

test("a mate off the map comes to a start here only with roam linked", () => {
  const startPlace = Array(16).fill(0x11);
  const foreignPlace = Array(16).fill(0x22);
  const h = makeHarness({ missing: ["rf_elite_undrawn"] });
  h.setAlways(true);
  h.setWant(MATE);
  h.setRoamForeign(() => 1);
  h.buildHeader({ waves: [{ track0: { em: 1, level: 9 } }] });
  h.setPool(MAP, [
    { em: 1, ranks: 7, rec: { em: 1, stage: 0x1234, place: startPlace, marker: 0x77 } },
  ]);
  h.setPool(OTHER_MAP, [
    { em: 11, ranks: 7, rec: { em: 11, stage: 0x5555, place: foreignPlace, marker: 0x99 } },
  ]);
  const st = h.depart();
  assert.equal(st.kind, MATE);
  assert.equal(st.em, 11);
  const rec = h.local("records");
  assert.equal(h.cpu.u8(rec + 0x0a), 0x99, "the mate's own record from another map");
  assert.equal(h.cpu.u16(rec + R_STAGE), 0x1234, "at this map's start");
  for (let k = 0; k < PLACE_BYTES; k++) {
    assert.equal(h.cpu.u8(rec + SPAWN_PLACE + k), startPlace[k]);
  }

  // One its AI knows by the map's day or night twin comes too, though it isn't foreign.
  h.setRoamForeign(() => 0);
  h.setReaches(true);
  h.buildHeader({ waves: [{ track0: { em: 1, level: 9 } }] });
  assert.equal(h.depart().em, 11);
  h.setReaches(false);
  h.buildHeader({ waves: [{ track0: { em: 1, level: 9 } }] });
  assert.equal(h.depart().kind, NO_KIND);

  // No start on this map: no foreign mate.
  h.setPool(MAP, []);
  h.setRoamForeign(() => 1);
  h.buildHeader({ waves: [{ track0: { em: 1 } }] });
  assert.equal(h.depart().kind, NO_KIND);

  // Without roam linked, a mate off the map is not brought in.
  const without = makeHarness({
    missing: ["rf_roam_foreign", "rf_roam_reaches", "rf_elite_undrawn"],
  });
  without.setAlways(true);
  without.setWant(MATE);
  without.buildHeader({ waves: [{ track0: { em: 1 } }] });
  without.setPool(MAP, [{ em: 1, ranks: 7, rec: { em: 1, stage: 0x1234, place: startPlace } }]);
  without.setPool(OTHER_MAP, [{ em: 11, ranks: 7, rec: { em: 11 } }]);
  const none = without.depart();
  assert.equal(none.kind, NO_KIND);
  assert.notEqual(none.em, 11);
});

test("with no kind forced, the kind is drawn by weight from those that fit", () => {
  const h = makeHarness({ missing: ["rf_elite_undrawn"] });
  h.setAlways(true);
  const seen = new Set<number>();
  for (let n = 1; n <= 200; n++) {
    h.setSeed(Math.imul(n, 2654435761));
    h.buildHeader({ waves: [{ track0: { em: 1, level: 9 } }] });
    h.setPool(MAP, [
      { em: 11, ranks: 7, rec: { em: 11 } },
      { em: 27, ranks: 7, rec: { em: 27 } },
    ]);
    const st = h.depart();
    assert.ok(st.kind === MATE || st.kind === PACK, `kind ${st.kind}`);
    assert.equal(st.em, st.kind === MATE ? 11 : 27);
    assert.equal(st.count, st.kind === PACK ? 4 : 1);
    seen.add(st.kind);
    if (seen.size === 2) break;
  }
  assert.deepEqual([...seen].sort(), [MATE, PACK]);
});

// --- Intruders ---

test("intruders: only 75, 81 and 14, only where roam says so, at a start on the map", () => {
  const h = makeHarness();
  h.setAlways(true);
  h.setWant(INTRUDER);
  const startPlace = Array(16).fill(0x31);
  for (const intruder of [75, 81, 14]) {
    h.setRoamForeign((em) => (em === intruder ? 1 : 0));
    h.buildHeader({ waves: [{ track0: { em: 1, level: 9 } }] });
    h.setPool(MAP, [
      { em: 1, ranks: 7, rec: { em: 1, stage: 0x2222, place: startPlace, marker: 0x44 } },
    ]);
    h.setPool(OTHER_MAP, [
      {
        em: intruder,
        ranks: 7,
        rec: { em: intruder, stage: 0x7777, place: Array(16).fill(0x88), marker: 0xbb },
      },
    ]);
    const st = h.depart();
    assert.equal(st.kind, INTRUDER, `intruder ${intruder}`);
    assert.equal(st.em, intruder);
    assert.equal(st.count, 1);
    const rec = h.local("records");
    assert.equal(h.cpu.u8(rec + 0x0a), 0xbb, "its own record");
    assert.equal(h.cpu.u16(rec + R_STAGE), 0x2222, "at this map's start");
    for (let k = 0; k < PLACE_BYTES; k++) {
      assert.equal(h.cpu.u8(rec + SPAWN_PLACE + k), startPlace[k]);
    }
  }

  // Something not on the intruder list is never an intruder.
  h.setRoamForeign(() => 1);
  h.buildHeader({ waves: [{ track0: { em: 1 } }] });
  h.setPool(MAP, [{ em: 1, ranks: 7 }]);
  h.setPool(OTHER_MAP, [{ em: 42, ranks: 7 }]);
  let st = h.depart();
  assert.notEqual(st.kind, INTRUDER);
  assert.notEqual(st.em, 42);

  // A listed intruder whose roam is refused is not chosen.
  h.setRoamForeign((em) => (em === 75 ? 0 : 1));
  h.buildHeader({ waves: [{ track0: { em: 1 } }] });
  h.setPool(MAP, [{ em: 1, ranks: 7 }]);
  h.setPool(OTHER_MAP, [{ em: 75, ranks: 7 }]);
  st = h.depart();
  assert.notEqual(st.kind, INTRUDER);
  assert.notEqual(st.em, 75);

  // Without a start on this map, no intruder.
  h.setRoamForeign(() => 1);
  h.buildHeader({ waves: [{ track0: { em: 1 } }] });
  h.setPool(MAP, []);
  h.setPool(OTHER_MAP, [{ em: 75, ranks: 7 }]);
  st = h.depart();
  assert.notEqual(st.kind, INTRUDER);
  assert.notEqual(st.em, 75);

  // Without roam linked, no intruder.
  const without = makeHarness({
    missing: ["rf_roam_foreign", "rf_roam_reaches", "rf_elite_undrawn"],
  });
  without.setAlways(true);
  without.setWant(INTRUDER);
  without.buildHeader({ waves: [{ track0: { em: 1 } }] });
  without.setPool(MAP, [{ em: 1, ranks: 7 }]);
  without.setPool(OTHER_MAP, [{ em: 75, ranks: 7 }]);
  const none = without.depart();
  assert.equal(none.kind, NO_KIND);
});

// --- Elite ---

test("elite: another map monster of the quest's ranks, never an elder", () => {
  const h = makeHarness();
  h.setWant(ELITE);
  h.setAlways(false);
  h.setWaits(0);
  h.setClock(noDueClock());
  h.setSeed(0);
  for (const [rank, ranks, right] of [
    [RANK_HIGH, 2, [7, 8]],
    [RANK_G, 4, [7, 8]],
  ] as const) {
    const seen = new Set<number>();
    for (let seed = 1; seed <= 60; seed++) {
      h.setSeed(seed * 2654435761);
      h.buildHeader({ rank, waves: [{ track0: { em: 1 } }] });
      h.setPool(MAP, [
        { em: 54, ranks: 7 }, // an elder, never picked
        { em: 6, ranks: rank === RANK_HIGH ? 1 : 2 }, // wrong rank
        { em: right[0], ranks },
        { em: right[1], ranks },
      ]);
      const st = h.depart();
      assert.equal(st.kind, ELITE);
      assert.ok((right as readonly number[]).includes(st.em), `chose ${st.em} at rank ${rank}`);
      assert.notEqual(st.em, 54);
      seen.add(st.em);
    }
    assert.deepEqual([...seen].sort(), [...right].sort(), `both right-rank monsters come`);
  }
});

test("elite: falls back to the quest's own record with the file untouched, never an elder", () => {
  const h = makeHarness();
  h.setAlways(true);
  h.setWant(ELITE);
  // Only an elder and a wrong-rank monster are on the map: neither is elite.
  for (const pool of [
    [{ em: 54, ranks: 7, rec: { em: 54 } }],
    [{ em: 6, ranks: 1, rec: { em: 6 } }],
  ]) {
    const built = h.buildHeader({ rank: RANK_HIGH, waves: [{ track0: { em: 1, level: 9 } }] });
    h.setPool(MAP, pool);
    h.cpu.setU16(QUEST + RF_QUEST_LOADED_FILE, 0x1234);
    const st = h.depart();
    assert.equal(st.kind, ELITE);
    assert.equal(st.em, 1, "the quest's own last monster");
    assert.equal(st.count, 1);
    assert.equal(st.due, 1);
    assert.equal(st.inFile, 0, "no file edit");
    assert.equal(st.by, 0);
    assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), TABLE_OFF, "the file is untouched");
    assert.equal(h.cpu.u16(QUEST + RF_QUEST_LOADED_FILE), 0x1234);
    assert.equal(built.recordAddresses.length, 1);
  }
});

test("elite: a quest's own NO_FIT species has no fallback, but a size or no rf_pact_size falls back", () => {
  const h = makeHarness();
  h.setAlways(true);
  h.setWant(ELITE);
  h.setSizes((em, sound) => (em === 1 ? NO_FIT : sound ? 10 : 100));
  h.buildHeader({ rank: RANK_HIGH, waves: [{ track0: { em: 1, level: 9 } }] });
  h.setPool(MAP, [{ em: 7, ranks: 7 }]);
  let st = h.depart();
  assert.equal(st.kind, NO_KIND, "NO_FIT for the quest's own species: no kind at all");
  assert.equal(st.em, 0);
  assert.equal(st.count, 0);
  assert.equal(st.inFile, 0);
  assert.equal(st.by, 0);
  assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), TABLE_OFF);

  // With a size for its own species and nothing else that fits, it falls back to its own record.
  h.setSizes((_em, sound) => (sound ? 10 : 100));
  h.buildHeader({ rank: RANK_HIGH, waves: [{ track0: { em: 1, level: 9 } }] });
  h.setPool(MAP, [{ em: 7, ranks: 1 }]);
  st = h.depart();
  assert.equal(st.kind, ELITE);
  assert.equal(st.em, 1);
  assert.equal(st.count, 1);
  assert.equal(st.due, 1);
  assert.equal(st.inFile, 0);
  assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), TABLE_OFF);

  // Without rf_pact_size linked, it still falls back to the quest's own record.
  const without = makeHarness({ missing: ["rf_pact_size"] });
  without.setAlways(true);
  without.setWant(ELITE);
  without.buildHeader({ rank: RANK_HIGH, waves: [{ track0: { em: 1, level: 9 } }] });
  without.setPool(MAP, [{ em: 7, ranks: 7 }]);
  st = without.depart();
  assert.equal(st.kind, ELITE);
  assert.equal(st.em, 1);
  assert.equal(st.count, 1);
  assert.equal(st.due, 1);
  assert.equal(st.inFile, 0);
  assert.equal(without.cpu.u32(HEADER + QFILE_LARGE), TABLE_OFF);
});

test("elite is not offered without rf_elite_undrawn linked", () => {
  const h = makeHarness({ missing: ["rf_elite_undrawn"] });
  h.setAlways(true);
  h.setWant(ELITE);
  h.buildHeader({ rank: RANK_HIGH, waves: [{ track0: { em: 1 } }] });
  h.setPool(MAP, [{ em: 7, ranks: 2 }]);
  assert.equal(h.depart().kind, NO_KIND);
});

// --- Packs ---

test("packs: the listed small monsters, four for the raptors and three for the rest", () => {
  const h = makeHarness({ missing: ["rf_elite_undrawn"] });
  h.setAlways(true);
  h.setWant(PACK);
  const packs = [
    [27, 4],
    [28, 4],
    [31, 4],
    [77, 4],
    [68, 3],
    [6, 3],
    [38, 3],
    [48, 3],
  ] as const;
  for (const [em, count] of packs) {
    h.buildHeader({ waves: [{ track0: { em: 1, level: 9, index: 5 } }] });
    h.setPool(MAP, [{ em, ranks: 7, rec: { em, level: 4 } }]);
    const st = h.depart();
    assert.equal(st.kind, PACK, `pack ${em}`);
    assert.equal(st.em, em);
    assert.equal(st.count, count, `pack ${em} has ${count}`);
    const rec = h.local("records");
    assert.equal(h.cpu.u16(rec), em);
    assert.equal(h.cpu.u16(rec + RECORD_BYTES), 0xffff, "the wave's list is terminated");
  }

  // A species not on the pack list never makes a pack.
  h.buildHeader({ waves: [{ track0: { em: 1 } }] });
  h.setPool(MAP, [{ em: 7, ranks: 7 }]);
  assert.equal(h.depart().kind, NO_KIND);
});

// --- Fits ---

test("fits: a model or sound larger than track 0's needs the room, exactly enough passing", () => {
  const h = makeHarness({ missing: ["rf_elite_undrawn"] });
  h.setAlways(true);
  h.setWant(MATE);
  const run = (room: number, waves: Wave[] = [{ track0: { em: 1 } }]) => {
    h.setRoom(() => room);
    h.buildHeader({ waves });
    h.setPool(MAP, [{ em: 11, ranks: 7, rec: { em: 11 } }]);
    return h.depart();
  };

  // Track 0 is 100 model + 10 sound. A 101 model mate needs 111.
  h.setSizes((em, sound) => (em === 11 ? (sound ? 10 : 101) : sound ? 10 : 100));
  assert.equal(run(111).kind, MATE);
  assert.equal(run(110).kind, NO_KIND);
  assert.equal(h.roomCalls[h.roomCalls.length - 1]!.slots, 3, "no track 1: three small slots");

  // A 11 sound mate needs 111 too.
  h.setSizes((em, sound) => (em === 11 ? (sound ? 11 : 100) : sound ? 10 : 100));
  assert.equal(run(111).kind, MATE);
  assert.equal(run(110).kind, NO_KIND);

  // A mate no larger than track 0 needs no more room at all.
  h.setSizes((_em, sound) => (sound ? 10 : 100));
  assert.equal(run(0).kind, MATE);

  // With track 1 (50 model + 5 sound), 101 + 10 + 50 + 5 = 166.
  h.setSizes((em, sound) =>
    em === 2 ? (sound ? 5 : 50) : em === 11 ? (sound ? 10 : 101) : sound ? 10 : 100,
  );
  const waves: Wave[] = [{ track0: { em: 1 }, track1: { em: 2 } }];
  assert.equal(run(166, waves).kind, MATE);
  assert.equal(h.roomCalls[h.roomCalls.length - 1]!.slots, 2, "with track 1: two small slots");
  assert.equal(run(165, waves).kind, NO_KIND);
});

test("fits: unknown NO_FIT sizes never fit", () => {
  const h = makeHarness({ missing: ["rf_elite_undrawn"] });
  h.setAlways(true);
  h.setWant(MATE);
  const check = (sizes: (em: number, sound: number) => number, waves?: Wave[]) => {
    h.setSizes(sizes);
    h.setRoom(() => 1000);
    h.buildHeader({ waves: waves ?? [{ track0: { em: 1 } }] });
    h.setPool(MAP, [{ em: 11, ranks: 7 }]);
    assert.equal(h.depart().kind, NO_KIND);
  };
  // Candidate's model or sound unknown.
  check((_em, sound) => (sound ? 10 : NO_FIT));
  check((em, sound) => (em === 11 && sound ? NO_FIT : sound ? 10 : 100));
  // The quest's own track 0 model or sound unknown.
  check((em, sound) => (em === 1 && !sound ? NO_FIT : sound ? 10 : 100));
  check((em, sound) => (em === 1 && sound ? NO_FIT : sound ? 10 : 100));
  // Track 1's model or sound unknown, with a mate that needs more room.
  const waves = [{ track0: { em: 1 }, track1: { em: 2 } }];
  check(
    (em, sound) => (em === 2 && !sound ? NO_FIT : em === 11 && !sound ? 200 : sound ? 10 : 100),
    waves,
  );
  check(
    (em, sound) => (em === 2 && sound ? NO_FIT : em === 11 && !sound ? 200 : sound ? 10 : 100),
    waves,
  );
});

test("fits: an overlay clash with a track 1 monster is refused; shared or no overlay passes", () => {
  const h = makeHarness({ missing: ["rf_elite_undrawn"] });
  h.setAlways(true);
  h.setWant(MATE);
  const run = (overlays: (em: number) => number) => {
    h.setOverlay(overlays);
    h.buildHeader({ waves: [{ track0: { em: 1 }, track1: { em: 2 } }] });
    h.setPool(MAP, [{ em: 11, ranks: 7 }]);
    return h.depart().kind;
  };
  // Track 1 is group 1; the mate in group 2 needs the other overlay.
  assert.equal(
    run((em) => (em === 2 ? 1 : em === 11 ? 2 : NO_GROUP)),
    NO_KIND,
  );
  // Same group as track 1's monster: shared, fits.
  assert.equal(
    run((em) => (em === 2 ? 1 : em === 11 ? 1 : NO_GROUP)),
    MATE,
  );
  // Track 1's monster needs no overlay: fits.
  assert.equal(
    run((em) => (em === 2 ? NO_GROUP : em === 11 ? 2 : NO_GROUP)),
    MATE,
  );
  // The mate needs no overlay: fits beside track 1's.
  assert.equal(
    run((em) => (em === 2 ? 1 : NO_GROUP)),
    MATE,
  );
});

test("a species on track 1 never comes: one left alive would be taken for the second hunt's", () => {
  const h = makeHarness();
  h.setAlways(true);
  for (const [want, own, other] of [
    [MATE, 1, 11],
    [PACK, 8, 28],
    [ELITE, 1, 6],
  ] as const) {
    h.setWant(want);
    h.setPool(MAP, [{ em: other, ranks: 7 }]);
    h.buildHeader({ rank: RANK_HIGH, waves: [{ track0: { em: own } }] });
    const alone = h.depart();
    assert.deepEqual([alone.kind, alone.em], [want, other]);
    h.buildHeader({
      rank: RANK_HIGH,
      waves: [{ track0: { em: own }, track1: { em: other } }],
    });
    assert.notEqual(h.depart().em, other);
  }
  // The quest's own species again, as an elite, with another of it on track 1.
  h.setPool(MAP, []);
  h.buildHeader({ rank: RANK_HIGH, waves: [{ track0: { em: 1 }, track1: { em: 1 } }] });
  assert.equal(h.depart().kind, NO_KIND);
});

test("fits: without rf_pact_size nothing fits", () => {
  const h = makeHarness({ missing: ["rf_pact_size", "rf_elite_undrawn"] });
  h.setAlways(true);
  h.setWant(MATE);
  h.buildHeader({ waves: [{ track0: { em: 1 } }] });
  h.setPool(MAP, [{ em: 11, ranks: 7 }]);
  assert.equal(h.depart().kind, NO_KIND);
});

// --- No kind, guards and odds ---

test("a quest none fit has no kind and leaves the file alone", () => {
  const h = makeHarness({ missing: ["rf_elite_undrawn"] });
  h.setAlways(true);
  h.setWant(MATE);
  h.setSizes(() => NO_FIT);
  h.setRoom(() => 1000);
  h.buildHeader({ waves: [{ track0: { em: 1 } }] });
  h.setPool(MAP, [{ em: 11, ranks: 7 }]);
  h.cpu.setU16(QUEST + RF_QUEST_LOADED_FILE, 0x1234);
  const st = h.depart();
  assert.equal(st.kind, NO_KIND);
  assert.equal(st.em, 0);
  assert.equal(st.count, 0);
  assert.equal(st.inFile, 0);
  assert.equal(st.by, 0);
  assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), TABLE_OFF);
  assert.equal(h.cpu.u16(QUEST + RF_QUEST_LOADED_FILE), 0x1234);
});

test("low rank, arena and non-hunt quests are not planned", () => {
  const h = makeHarness();
  h.setAlways(true);
  h.setWant(MATE);
  h.setPool(MAP, [{ em: 11, ranks: 7 }]);
  const cases: [string, Partial<HeaderOptions>][] = [
    ["low rank", { rank: 1 }],
    ["no rank", { rank: 0 }],
    ["arena", { arena: 1 }],
    ["no hunt goal", { goal: 2 }],
    ["empty goal", { goal: 0 }],
  ];
  for (const [name, opts] of cases) {
    h.buildHeader({ waves: [{ track0: { em: 1 } }], ...opts });
    h.cpu.setU16(QUEST + RF_QUEST_LOADED_FILE, 0x1234);
    const st = h.depart();
    assert.equal(st.kind, NO_KIND, name);
    assert.equal(st.em, 0, name);
    assert.equal(st.inFile, 0, name);
    assert.equal(st.by, 0, name);
    assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), TABLE_OFF, name);
    assert.equal(h.cpu.u16(QUEST + RF_QUEST_LOADED_FILE), 0x1234, name);
  }
});

test("online, endless, overrun and swarm quests are not planned", () => {
  const h = makeHarness();
  h.setAlways(true);
  h.setWant(MATE);
  h.setPool(MAP, [{ em: 11, ranks: 7 }]);
  const attempt = () => {
    h.buildHeader({ waves: [{ track0: { em: 1 } }] });
    h.cpu.setU16(QUEST + RF_QUEST_LOADED_FILE, 0x1234);
    return h.depart();
  };
  h.setOnline(true);
  let st = attempt();
  assert.equal(st.kind, NO_KIND, "online");
  assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), TABLE_OFF);
  h.setOnline(false);
  for (const [name, on] of [
    ["endless", h.setEndlessOn],
    ["overrun", h.setOverrunOn],
    ["swarm", h.setSwarmOn],
  ] as const) {
    on(true);
    st = attempt();
    assert.equal(st.kind, NO_KIND, name);
    assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), TABLE_OFF, name);
    assert.equal(h.cpu.u16(QUEST + RF_QUEST_LOADED_FILE), 0x1234, name);
    on(false);
  }
  assert.equal(attempt().kind, MATE, "with them all off, it is planned");
});

test("when no offer is due a kind is set but the file is not edited", () => {
  const h = makeHarness();
  h.setAlways(false);
  h.setWant(MATE);
  h.setWaits(0);
  h.setSeed(0);
  h.setClock(noDueClock());
  // Rank 1 entries are ignored by elite's rank filter: no RNG used before rolls_due.
  h.setPool(MAP, [{ em: 11, ranks: 1, rec: { em: 11 } }]);
  h.buildHeader({ waves: [{ track0: { em: 1, level: 9 } }] });
  h.cpu.setU16(QUEST + RF_QUEST_LOADED_FILE, 0x1234);
  const st = h.depart();
  assert.equal(st.kind, MATE);
  assert.equal(st.em, 11);
  assert.equal(st.count, 1);
  assert.equal(st.due, 0, "no offer due");
  assert.equal(st.inFile, 0);
  assert.equal(st.by, 0);
  assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), TABLE_OFF, "the file is untouched");
  assert.equal(h.cpu.u16(QUEST + RF_QUEST_LOADED_FILE), 0x1234);
});

// --- The edited file and put_by ---

test("the edited file adds one wave with the quest's level, a higher index and terminators", () => {
  const h = makeHarness();
  h.setAlways(true);
  h.setWant(MATE);
  h.setRoom(() => 1000);
  const matePlace = Array(16).fill(0x6c);
  const built = h.buildHeader({
    waves: [
      { track0: { em: 1, level: 3, index: 4 }, track1: { em: 2, level: 5, index: 12 } },
      { track0: { em: 1, level: 9, index: 8 } },
    ],
  });
  h.setPool(MAP, [
    {
      em: 11,
      ranks: 7,
      rec: { em: 11, level: 0x33, stage: 7, place: matePlace, index: 0x77, marker: 0xab },
    },
  ]);
  h.cpu.setU16(QUEST + RF_QUEST_LOADED_FILE, 0x1234);
  // Stale data past where the copy's terminator goes: the edit clears it.
  const tablesLocal = h.local("tables");
  for (let k = 0; k < 4; k++) {
    h.cpu.setU32(tablesLocal + (built.recordAddresses.length + 1) * 16 + k * 4, 0xdeadbeef);
  }
  h.cpu.setU16(h.local("records") + RECORD_BYTES, 0x1234);
  const st = h.depart();
  assert.equal(st.kind, MATE);
  assert.equal(st.em, 11);
  assert.equal(st.count, 1);
  assert.equal(st.due, 1);
  assert.equal(st.inFile, 1);
  assert.equal(st.by, 0);
  assert.equal(st.tables, TABLE_OFF, "the file's own tables remembered");
  assert.equal(h.cpu.u16(QUEST + RF_QUEST_LOADED_FILE), 0xffff, "the loader reads it again");
  assert.notEqual(built.tableOffset, h.cpu.u32(HEADER + QFILE_LARGE));
  const tables = tablesOf(h);
  assert.equal(tables.offset, (h.local("tables") - HEADER) >>> 0, "QFILE_LARGE points at the copy");
  assert.equal(tables.at, h.local("tables"));

  // The quest's own two waves are copied unchanged.
  for (let w = 0; w < built.recordAddresses.length; w++) {
    for (let k = 0; k < TABLE_WORDS; k++) {
      assert.equal(
        h.cpu.u32(tables.at + w * 16 + k * 4),
        h.cpu.u32(built.tablesAt + w * 16 + k * 4),
        `wave ${w} preserved`,
      );
    }
  }
  // The new wave follows them, with the species list and record list.
  const next = tables.at + built.recordAddresses.length * 16;
  assert.equal(h.cpu.u32(next + 0), 1);
  assert.equal(h.cpu.u32(next + 4), 0);
  const speciesAt = (HEADER + h.cpu.u32(next + 8)) >>> 0;
  const recordsAt = (HEADER + h.cpu.u32(next + 12)) >>> 0;
  assert.equal(speciesAt, h.local("load_species"));
  assert.equal(recordsAt, h.local("records"));
  assert.equal(h.cpu.u32(speciesAt), 11);
  for (let k = 1; k < 4; k++) assert.equal(h.cpu.u32(speciesAt + k * 4), 0xffffffff);
  // And the table is terminated after it.
  for (let k = 0; k < 16; k += 4) {
    assert.equal(h.cpu.u32(next + 16 + k), 0, "table terminator");
  }

  // The added record: the mate's, with the quest's level and a fresh index.
  assert.equal(h.cpu.u16(recordsAt), 11);
  assert.equal(h.cpu.u8(recordsAt + R_LEVEL), 9, "the quest's last record's level");
  assert.equal(h.cpu.u16(recordsAt + R_STAGE), 7);
  assert.equal(h.cpu.u8(recordsAt + 0x0a), 0xab);
  assert.equal(h.cpu.u8(recordsAt + SPAWN_LEFT), 1);
  assert.equal(h.cpu.u16(recordsAt + R_INDEX), 13, "past the highest index, 12");
  for (let k = 0; k < PLACE_BYTES; k++) {
    assert.equal(h.cpu.u8(recordsAt + SPAWN_PLACE + k), matePlace[k]);
  }
  assert.equal(h.cpu.u16(recordsAt + RECORD_BYTES), 0xffff, "the wave's record list ends");
});

test("put_by takes the new wave off track 0, restores QFILE_LARGE, and a second load starts clean", () => {
  const h = makeHarness();
  h.setAlways(true);
  h.setWant(MATE);
  const built = h.buildHeader({ waves: [{ track0: { em: 1 } }] });
  h.setPool(MAP, [{ em: 11, ranks: 7 }]);
  const first = h.depart();
  assert.equal(first.inFile, 1);
  assert.notEqual(h.cpu.u32(HEADER + QFILE_LARGE), built.tableOffset);

  h.wireQuest();
  h.fillTrack0([built.recordAddresses[0]![0]!, h.local("records")]);
  assert.equal(h.cpu.u8(QUEST + QUEST_TRACK + T_COUNT), 2);
  h.g.hook(0, HUD);
  assert.equal(h.cpu.u8(QUEST + QUEST_TRACK + T_COUNT), 1, "the wave is put by");
  assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), built.tableOffset, "the file is restored");
  assert.equal(h.state().by, 1);
  assert.equal(h.state().inFile, 1);
  // A second frame doesn't take it off again.
  h.g.hook(0, HUD);
  assert.equal(h.cpu.u8(QUEST + QUEST_TRACK + T_COUNT), 1);
  assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), built.tableOffset);

  // Another load starts clean: the next departure plans afresh and edits once.
  h.buildHeader({ waves: [{ track0: { em: 1, level: 9 } }] });
  h.setPool(MAP, [{ em: 11, ranks: 7 }]);
  h.cpu.setU16(QUEST + RF_QUEST_LOADED_FILE, 0x1234);
  h.cpu.setU8(QUEST + RF_QUEST_LOADER_STEP, 0);
  h.fire(RF_LOAD_DEPART, 0, HEADER);
  let st = h.state();
  assert.equal(st.kind, NO_KIND);
  assert.equal(st.due, 0);
  assert.equal(st.pending, 1);
  assert.equal(st.inFile, 0);
  assert.equal(st.by, 0);
  assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), TABLE_OFF);
  h.fire(RF_LOAD_AFTER, 1, HEADER);
  st = h.state();
  assert.equal(st.kind, MATE);
  assert.equal(st.em, 11);
  assert.equal(st.count, 1);
  assert.equal(st.due, 1);
  assert.equal(st.pending, 0);
  assert.equal(st.inFile, 1);
  assert.equal(st.by, 0);
  assert.equal(h.cpu.u16(QUEST + RF_QUEST_LOADED_FILE), 0xffff);
  const tables = tablesOf(h);
  assert.equal(tables.at, h.local("tables"));
  assert.equal(h.cpu.u32(tables.at + 16), 1, "only one new wave");
  assert.equal(h.cpu.u16(tables.at + 2 * 16), 0, "then the terminator");

  // put_by works again after the second load.
  h.wireQuest();
  h.fillTrack0([built.recordAddresses[0]![0]!, h.local("records")]);
  h.g.hook(0, HUD);
  assert.equal(h.cpu.u8(QUEST + QUEST_TRACK + T_COUNT), 1);
  assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), TABLE_OFF);
  assert.equal(h.state().by, 1);
});

test("put_by leaves tracks alone before an edit, with no or too many waves, or another pointer", () => {
  const h = makeHarness();
  h.setAlways(true);
  h.setWant(MATE);
  const built = h.buildHeader({ waves: [{ track0: { em: 1 } }] });
  h.setPool(MAP, [{ em: 11, ranks: 7 }]);
  h.wireQuest();
  // Before any edit: next.in_file is 0.
  h.fillTrack0([built.recordAddresses[0]![0]!, h.local("records")]);
  h.g.hook(0, HUD);
  assert.equal(h.cpu.u8(QUEST + QUEST_TRACK + T_COUNT), 2);
  assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), TABLE_OFF);

  h.depart();
  const edited = h.cpu.u32(HEADER + QFILE_LARGE);
  assert.notEqual(edited, TABLE_OFF);
  h.wireQuest();
  // Track 0 is empty.
  h.fillTrack0([]);
  h.g.hook(0, HUD);
  assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), edited);
  assert.equal(h.state().by, 0);
  // Too many waves for a track.
  h.fillTrack0(Array.from({ length: WAVES + 1 }, () => h.local("records")));
  h.g.hook(0, HUD);
  assert.equal(h.cpu.u8(QUEST + QUEST_TRACK + T_COUNT), WAVES + 1);
  assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), edited);
  assert.equal(h.state().by, 0);
  // Last wave isn't the added pointer: another feature's wave is left alone.
  const other = 0x08a50000;
  h.fillTrack0([built.recordAddresses[0]![0]!, other]);
  h.g.hook(0, HUD);
  assert.equal(h.cpu.u8(QUEST + QUEST_TRACK + T_COUNT), 2);
  assert.equal(h.cpu.u32(HEADER + QFILE_LARGE), edited);
  assert.equal(h.state().by, 0);
});

// --- Elders (the remaining kind) ---

test("elder: a mounted elder is chosen when hurt here or merely met, and never when unmet", () => {
  const h = makeHarness({ missing: ["rf_elite_undrawn"] });
  h.setAlways(true);
  h.setWant(ELDER);
  h.setPool(MAP, [{ em: 54, ranks: 7, rec: { em: 54, level: 3 } }]);
  h.buildHeader({ waves: [{ track0: { em: 1, level: 9 } }] });
  // stars 6 -> row 3: hurt there.
  h.cpu.setU16(SAVE + ELDERS_AT + 3 * ELDER_ROW_BYTES, 100);
  let st = h.depart();
  assert.equal(st.kind, ELDER);
  assert.equal(st.em, 54);

  // Not hurt here, but met elsewhere: still chosen.
  for (let k = 0; k < 5; k++) h.cpu.setU16(SAVE + ELDERS_AT + k * ELDER_ROW_BYTES, 0);
  h.cpu.setU16(SAVE + SAVE_SLAIN + 54 * 2, 1);
  h.buildHeader({ waves: [{ track0: { em: 1, level: 9 } }] });
  st = h.depart();
  assert.equal(st.kind, ELDER);
  assert.equal(st.em, 54);

  // Never met: no elder.
  h.cpu.setU16(SAVE + SAVE_SLAIN + 54 * 2, 0);
  h.buildHeader({ waves: [{ track0: { em: 1 } }] });
  assert.equal(h.depart().kind, NO_KIND);

  // A quest whose own monster is an elder can't have an elder emergency.
  h.cpu.setU16(SAVE + SAVE_SLAIN + 54 * 2, 1);
  h.buildHeader({ waves: [{ track0: { em: 54 } }] });
  assert.equal(h.depart().kind, NO_KIND);
});
