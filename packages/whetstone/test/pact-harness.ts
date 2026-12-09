/**
 * What the Hunter's Pact's tests (`pact-*.test.ts`) and the editor's simulator
 * (`scripts/editor/simulate.ts`) share: the EU addresses, a test pool, and
 * `quest`, which runs the blob, the hooks and a quest in a CPU; and the
 * helpers that open, read and seal the pact window.
 */
import assert from "node:assert/strict";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { linkBlob } from "../src/blob/link.js";
import { FIRST_CALL_SITE, HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import {
  encodeOnlineState,
  encodeOptionalFn,
  encodePause,
  pactObjects,
} from "../src/patches/pact.js";
import { type PactPool } from "../src/patches/pact-pool.js";
import {
  encodeCapturable,
  encodeDrops,
  encodeTokens,
  encodeMapAreas,
  encodePactPool,
  encodePieceMaterials,
} from "../src/patches/pact-tables.js";
import { PAUSE_AT, UNPAUSE_AT, type PauseSites } from "../src/patches/photo.js";
import { encodePartBreaks, type PartBreak } from "../src/game/part-breaks.js";
import { Cpu } from "./mips-cpu.js";

export const BLOB = 0x09d65500;

export const HOOKS = 0x08901d38;

export const HUD_UPDATE = 0x0883f270;

export const GAUGES = 0x088405e4;

export const CTRL_READ = 0x0890e120;

export const REWARD_ROLL = 0x0886f894;

export const CTRL = 0x09fffe00;

export const HUD = 0x09a04ba0;

export const QUEST = HUD + 0x1220;

export const HEADER = 0x08a5c440;

export const HUNTER = 0x090b3440;

export const MANAGER = 0x09c10f20;

/** The global holding the unit manager, its slot 1 (+0x10) the Comrade's unit, and a test unit. */
export const UNITS = 0x08a70100;
export const UNIT_MANAGER = 0x09c20000;
export const COMRADE_UNIT = 0x09c30000;
/** The Comrade's despawn, `despawn(units)`, whose quest-end call comes through hook 8. */
export const DESPAWN = 0x088dc8dc;
/** A `struct rf_menu` for that call (`blob/rf.h`), 0x38 bytes. */
const MENU_CALL = 0x09c40000;
const MENU_CALL_BYTES = 0x38;
/** A test map's Base Camp, its first area. */
export const CAMP = 21;

export const PAD = 0x08b206dc;

export const TABLES = HEADER + 0x780;

export const PRINTER = 0x099712c0;

export const SAVE = 0x09999c60;

export const REWARD_BOX = SAVE + 0x390;

export const EQUIPMENT_BOX = SAVE + 0x548;

export const ITEM_BOX = SAVE + 0x3428;
export const POUCH = SAVE + 0x43c8;

/** The hunter's copy of the pouch, which the game uses in a quest. */
export const HUNTER_POUCH = HUNTER + 0x568;

export const EXTERNS = {
  rf_game_task: 0x09a5f200,
  rf_monsters: 0x09c121b0,
  rf_em_chunks: 0x09bb89b0,
  rf_window: 0x0882fc50,
  rf_fill: 0x0882d8dc,
  rf_item_icon: 0x0882e2c0,
  rf_equipment_icon: 0x08831338,
  rf_pad: 0x08a62c64,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_sound: 0x08872c40,
  rf_sound_object: 0x08a63300,
  rf_hud_sprite: 0x0882af70,
  rf_hud_sprites: 0x089391a8,
  rf_reward_confirm: 0x4000,
  rf_pact_test: 1,
  rf_pact_dry: 1,
  rf_pact_dry_site: 20,
  rf_pact_perks: 0x08a70000,
  rf_pact_hunt: 2,
  rf_pact_stage_manager: 0x08a4f060,
  rf_pact_stage_lists: 0x09ce470c,
  rf_pact_combine_id: 111,
  // menu.c's, never called: there when the START menu's calls are.
  rf_menu_settings: 0x08a70100,
};
/** The quest START menu's label getter and × in its list, hook 8's. */
const MENU_SITES = {
  menu: 0,
  entry: 11,
  placeholder: 120,
  label: { call: 0x08819000, target: 0x08819100 },
  select: { call: 0x08849000, target: 0x08849120 },
  run: { call: 0x08849200, target: 0x08849214 },
  draw: { call: 0x0883f800, target: 0x0883f900 },
};
/** A menu row's colour byte. */
const ROW_COLOUR = 0x09b0f000;
export const SOUND_OBJECT = 0x09b00000;

export const FREE_SLOT_FN = 0x088506a4;

export const CLEARED_FN = 0x0884fe80;

/** The game's pause, as photo mode finds it on EU, and its byte in the save. */
export const PAUSE_SITES: PauseSites = { paused: 0x088567b4, dim: 0x0885658c, noPause: 0x0884fa5c };

export const PAUSE = SAVE + 0x6af1a;

/** The EBOOT's box size, pages × 100, which `freeSlot` calls. */
export const BOX_SLOTS_FN = 0x08850ec4;

/** freeSlot(save) as the EU EBOOT has it (EU 0x088506A4, FUC 0x088505E8). */
export const FREE_SLOT_EU = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x0e2143b1, 0x249004a0, 0x7c021e20, 0x1860000c, 0x00002821,
  0x00002021, 0x02041021, 0x904200a8, 0x54400003, 0x24a20001, 0x10000006, 0x30a2ffff, 0x7c022e20,
  0x00a3102a, 0x1440fff7, 0x2484000c, 0x3402ffff, 0x8fbf000c, 0x8fb00008, 0x03e00008, 0x27bd0010,
];

export const LARGE = 77;

/** The EBOOT's sharpness level function, and the test weapon's bar: red to 50, orange to 100 ... white to 400. */
export const LEVEL_FN = 0x088dab94;

export const CURVE = [50, 100, 150, 200, 250, 400, 400];

export const SETTLE = 2; // SETTLE_MIN in pact.c

export const B = {
  start: 0x8,
  up: 0x10,
  right: 0x20,
  down: 0x40,
  left: 0x80,
  circle: 0x2000,
  cross: 0x4000,
  r: 0x200,
  square: 0x8000,
} as const;

/** Low Rank has one of each kind; High Rank only equipment; G Rank nothing. */
export const POOL: PactPool = [
  [
    [{ id: 202, type: 0xff, amount: 10, name: "Iron Ore" }],
    [{ id: 203, type: 0xff, amount: 5, name: "Machalite Ore" }],
    [{ id: 204, type: 0xff, amount: 2, name: "Dragonite Ore" }],
    [{ id: 40, type: 5, amount: 1, name: "Bone Kris" }],
  ],
  [[], [], [], [{ id: 300, type: 1, amount: 1, name: "Rathalos Cap" }]],
  [[], [], [], []],
];

/** What the test hunt's monster drops: the pool's Low Rank items. */
export const DEFAULT_DROPS = encodeDrops(
  [202, 203, 204].map((itemId) => ({ band: "low" as const, emId: LARGE, itemId })),
);

export const runtime = () =>
  RUNTIME_OBJECTS.map((o) => ({ name: o.name, data: Buffer.from(o.base64, "base64") }));

/** The blob, the hooks and a quest in a CPU; the printer records the lines drawn. */
/** Every rarity at every rank and star level: the pool's test pieces have none. */
export const ANY_LEVEL = Buffer.alloc(3 * 16, 0xf0);

/** Each grade has an Ore and a Tigrex part; the Tigrex parts are what the hunt's monster drops. */
export const TIED_POOL: PactPool = [
  [
    [
      { id: 202, type: 0xff, amount: 10, name: "Iron Ore" },
      { id: 205, type: 0xff, amount: 5, name: "Tigrex Scale" },
    ],
    [
      { id: 203, type: 0xff, amount: 5, name: "Machalite Ore" },
      { id: 206, type: 0xff, amount: 3, name: "Tigrex Shell" },
    ],
    [
      { id: 204, type: 0xff, amount: 2, name: "Dragonite Ore" },
      { id: 207, type: 0xff, amount: 1, name: "Tigrex Claw" },
    ],
    [],
  ],
  [[], [], [], []],
  [[], [], [], []],
];

export const TIGREX_DROPS = [205, 206, 207].map((itemId) => ({
  band: "low" as const,
  emId: LARGE,
  itemId,
}));

export type Printed = { x: number; y: number; raw: string; text: string };

/** What each frame printed, where, with its codes: by the lines `frame` returned. */
export const PRINTED = new WeakMap<string[], Printed[]>();

/** The game's rapid fire table, as findRapidFire gives it (EU's address): weapon 10 and 12 have some, 11 has none. */
export const RAPID_FIRE = 0x08979488;
export const RAPID_TABLE = [10, 5, 11, 0, 12, 0x100, 999, 0];
let despawnFound = true;
/** Whether the quests built next have the Comrade's despawn found (without it, no Solo). */
export const setDespawnFound = (found: boolean) => {
  despawnFound = found;
};
/** The hunter's six active skills (`has_skill`'s list), at +0x676 on EU. */
export const SKILL_LIST = 0x676;
let skillsFound = true;
/** Whether the quests built next have the hunter's skills found (without them, no curses). */
export const setSkillsFound = (found: boolean) => {
  skillsFound = found;
};
let rapidFound = true;
/** Whether the quests built next have the rapid fire table found. */
export const setRapidFound = (found: boolean) => {
  rapidFound = found;
};

/** The parts Break may ask for in the next quests built. */
let partBreakList: PartBreak[] = [];
/** The parts Break may ask for in the quests built next. */
export const setPartBreaks = (list: PartBreak[]) => {
  partBreakList = list;
};

export function quest(
  pool: PactPool = POOL,
  capturable: number[] = [LARGE],
  levels: Buffer = ANY_LEVEL,
  drops: Buffer = DEFAULT_DROPS,
  levelFn: number | null = LEVEL_FN,
  boxSlots = 800,
  freeSlotFn: number | null = FREE_SLOT_FN,
  externs: typeof EXTERNS = EXTERNS,
  cleared: ((id: number) => number) | null = null,
  /** The game's pause: found, and whether the game can't pause (online). Not found by default. */
  pause: { online: boolean } | null = null,
  /** The pact's objects: the committed ones, or ones built from edited C (the editor's simulator). */
  objects: { name: string; data: Buffer }[] = pactObjects(),
  /** The items only a training quest's jackpot pays (`rf_pact_tokens`). */
  tokens: number[] = [],
) {
  const blob = linkBlob([...runtime(), ...objects], BLOB, externs, Infinity, {
    rf_pact_pool: encodePactPool(pool),
    rf_pact_materials: encodePieceMaterials(pool),
    rf_pact_areas: encodeMapAreas(),
    rf_pact_breaks: encodePartBreaks(partBreakList),
    rf_pact_capturable: encodeCapturable(capturable),
    rf_pact_tokens: encodeTokens(tokens),
    rf_pact_levels: levels,
    rf_pact_drops: drops,
    rf_pact_level_fn: encodeOptionalFn(levelFn),
    rf_pact_free_slot_fn: encodeOptionalFn(freeSlotFn),
    rf_pact_units: encodeOptionalFn(UNITS),
    rf_pact_despawn: encodeOptionalFn(despawnFound ? DESPAWN : null),
    rf_pact_rapid_fire: encodeOptionalFn(rapidFound ? RAPID_FIRE : null),
    rf_pact_skill_list: encodeOptionalFn(skillsFound ? SKILL_LIST : null),
    rf_pact_cleared_fn: encodeOptionalFn(cleared ? CLEARED_FN : null),
    rf_pact_pause_fns: encodePause(pause ? PAUSE_SITES : null),
    rf_pact_online_state: encodeOnlineState({ net: 0x08a631a0, online: 0x100 }),
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  cpu.setU32(0x08a631a0, 0x09100000);
  cpu.setU32(0x09100100, 0);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [
      { hook: HOOK.questFrame, target: HUD_UPDATE },
      { hook: HOOK.hud, target: GAUGES },
      { hook: HOOK.pad, target: CTRL_READ },
      { hook: HOOK.rewards, target: REWARD_ROLL },
    ],
    undefined,
    undefined,
    [MENU_SITES],
  );
  cpu.load(HOOKS, hooks.code);
  cpu.native.set(MENU_SITES.label.target, () => 0);
  cpu.native.set(MENU_SITES.select.target, () => 0);
  cpu.native.set(MENU_SITES.run.target, () => 0);
  // The game's own free-slot routine, over a box of `boxSlots`.
  cpu.load(FREE_SLOT_FN, FREE_SLOT_EU);
  cpu.native.set(BOX_SLOTS_FN, () => boxSlots);
  // quest_cleared(save, id), where a test gives it.
  if (cleared) cpu.native.set(CLEARED_FN, () => cleared(cpu.reg[5]! >>> 0));
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;

  let lines: string[] = [];
  let printed: Printed[] = [];
  let windows: number[][] = [];
  let sprites: number[][] = [];
  let fills: number[][] = [];
  let icons: number[][] = [];
  let pieces: number[][] = [];
  let sounds: number[] = [];
  let buttons = 0;
  let stickY = 0x80;
  let stickX = 0x80;
  const layers = () => [cpu.u8(HUD + 0x534), cpu.u8(PRINTER + 0x12f)];
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.native.set(GAUGES, () => 0);
  cpu.native.set(REWARD_ROLL, () => 0);
  // The game's pause: noPause(save, 0), pause(save) (the byte 1), unpause(save) (4; the game clears it).
  const pauses: string[] = [];
  cpu.native.set(PAUSE_SITES.noPause, () => (pause?.online ? 1 : 0));
  cpu.native.set(PAUSE_SITES.paused + PAUSE_AT, () => {
    assert.equal(arg(0), SAVE);
    pauses.push("pause");
    cpu.setU8(PAUSE, 1);
    return 0;
  });
  cpu.native.set(PAUSE_SITES.paused + UNPAUSE_AT, () => {
    assert.equal(arg(0), SAVE);
    assert.equal(cpu.u8(PAUSE), 1, "the game's own pause, which its unpause ends");
    pauses.push("unpause");
    cpu.setU8(PAUSE, 4);
    return 0;
  });
  // The pact's Guild perks owned (perks-pact.c's rf_pact_perks): none until a test buys some.
  let owned = 0;
  cpu.native.set(EXTERNS.rf_pact_perks, () => owned);
  // level(hunter, sharpness): 0 for a gunner, else the colour on the test curve.
  cpu.native.set(LEVEL_FN, () => {
    if (cpu.u8(arg(0) + 0x4e9) !== 5) return 0;
    const v = arg(1) | 0;
    let c = 0;
    while (c < 7 && CURVE[c]! < v) c++;
    return c;
  });
  // The system's controller read, into a SceCtrlData: buttons at +4, the stick at +8.
  cpu.native.set(CTRL_READ, () => {
    cpu.setU32(arg(0) + 4, buttons);
    cpu.setU8(arg(0) + 8, stickX);
    cpu.setU8(arg(0) + 9, stickY);
    return 1;
  });
  cpu.native.set(EXTERNS.rf_window, () => {
    assert.equal(arg(0), HUD);
    assert.equal(arg(2), 0, "no text of its own");
    assert.deepEqual(layers(), [14, 5], "on top of the HUD");
    const r = arg(1);
    windows.push([
      cpu.u16(r),
      cpu.u16(r + 2),
      cpu.u16(r + 4),
      cpu.u16(r + 6),
      cpu.u8(r + 8),
      cpu.u8(r + 11),
    ]);
    return 0;
  });
  // sprite(hud, x, y, w, h, index): index × 12 into rf_hud_sprites (12-byte {u, v, w, h, tex, set}).
  cpu.native.set(EXTERNS.rf_hud_sprite, () => {
    assert.equal(arg(0), HUD);
    assert.deepEqual(layers(), [14, 5]);
    const rec = (EXTERNS.rf_hud_sprites + Math.imul(arg(5), 12)) >>> 0;
    const s16 = (a: number) => (cpu.u16(a) << 16) >> 16;
    sprites.push([
      arg(1) | 0,
      arg(2) | 0,
      arg(3) | 0,
      arg(4) | 0,
      s16(rec),
      s16(rec + 2),
      s16(rec + 4),
      s16(rec + 6),
      cpu.u16(rec + 8),
    ]);
    return 0;
  });
  // fill(hud, x, y, w, h, r, g, b, alpha): the ninth on the stack.
  cpu.native.set(EXTERNS.rf_fill, () => {
    assert.equal(arg(0), HUD);
    assert.deepEqual(layers(), [14, 5]);
    fills.push([...[1, 2, 3, 4, 5, 6, 7].map(arg), cpu.u32(cpu.reg[29]! >>> 0)]);
    return 0;
  });
  // itemIcon(hud, item, x, y, w, h, marks, alpha)
  cpu.native.set(EXTERNS.rf_item_icon, () => {
    assert.equal(arg(0), HUD);
    assert.deepEqual(layers(), [14, 5]);
    icons.push([1, 2, 3, 4, 5, 6, 7].map(arg));
    return 0;
  });
  // equipmentIcon(hud, type, id, x, y, w, h, alpha, dim): the ninth on the stack.
  cpu.native.set(EXTERNS.rf_equipment_icon, () => {
    assert.equal(arg(0), HUD);
    assert.deepEqual(layers(), [14, 5]);
    pieces.push([...[1, 2, 3, 4, 5, 6, 7].map(arg), cpu.u32(cpu.reg[29]! >>> 0)]);
    return 0;
  });
  // sound(object, 0, id, 0, 0, 0, 0, 0, [sp] 0)
  cpu.native.set(EXTERNS.rf_sound, () => {
    assert.equal(arg(0), SOUND_OBJECT);
    sounds.push(arg(2));
    return 0;
  });
  cpu.native.set(EXTERNS.rf_print, () => {
    assert.equal(arg(0), PRINTER);
    assert.equal(cpu.string(arg(3)), "%s");
    assert.deepEqual(layers(), [14, 5]);
    const raw = Buffer.from(cpu.bytes(cpu.reg[8]! >>> 0, 96))
      .toString("utf8")
      .split("\0")[0]!;
    // Without the colour (~Cnn) and button icon (~Bnn) codes; skip ~C01 drop shadows from logical lines.
    const text = raw.replace(/~[CB]\d\d/g, "");
    if (!raw.startsWith("~C01")) lines.push(text);
    printed.push({ x: arg(1) | 0, y: arg(2) | 0, raw, text });
    return 0;
  });

  cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  // Sprite 32 of the HUD's sprite table: the gold crown (232, 52, 16, 12, 0x8001).
  const crown = Buffer.alloc(12);
  crown.writeInt16LE(232, 0);
  crown.writeInt16LE(52, 2);
  crown.writeInt16LE(16, 4);
  crown.writeInt16LE(12, 6);
  crown.writeUInt16LE(0x8001, 8);
  cpu.write(EXTERNS.rf_hud_sprites + 32 * 12, crown);
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU32(EXTERNS.rf_pad, PAD);
  cpu.setU32(EXTERNS.rf_sound_object, SOUND_OBJECT);
  cpu.setU32(EXTERNS.rf_monsters, MANAGER);
  cpu.setU32(UNITS, UNIT_MANAGER); // its slots empty: no Comrade along
  cpu.setU8(EXTERNS.rf_em_chunks + LARGE * 0x1d0 + 0x14f, 1);
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU8(HUD + 0x534, 9);
  cpu.setU8(PRINTER + 0x12f, 1);
  cpu.setU16(HUNTER + 0x2e4, 100);
  cpu.setU16(HUNTER + 0x41e, 100);
  cpu.setU16(HUNTER + 0x41c, 100);
  cpu.setU16(HUNTER + 0x55a, 300);
  cpu.setU16(HUNTER + 0x62e, 300);
  // Full sharpness, white on the test curve; the weapon's kind (+0x4E9) is a gunner's until a test says.
  cpu.setU16(HUNTER + 0x60c, 300);
  cpu.setU16(HUNTER + 0x10f2, 300);
  // The pouch, and the hunter's copy of it: 10 Potions (item 1).
  cpu.load(POUCH, [0x000a_0001]);
  cpu.load(HUNTER_POUCH, [0x000a_0001]);
  cpu.load(RAPID_FIRE, RAPID_TABLE);

  /**
   * The quest: 50 minutes, 900z (300z a faint), 50 HRP, a supply box, Low
   * Rank, and a large monster to hunt. `kind` makes it a delivery of 10 of
   * item 300 with no large monster, or a gathering quest: deliver the Paw
   * Pass Ticket (item 101) from the supply box.
   */
  const setUpQuest = (
    time = 90000,
    rank = 1,
    kind: "hunt" | "delivery" | "ticket" = "hunt",
    hrp = 50,
  ) => {
    cpu.write(HEADER, Buffer.alloc(0x900));
    cpu.write(QUEST + 0x728, Buffer.alloc(0x20));
    cpu.setU32(QUEST + 0x10, time);
    cpu.setU32(QUEST + 0x14, 900);
    cpu.setU32(QUEST + 0x18, 300);
    cpu.setU32(QUEST + 0x4c, HEADER);
    // The reward tables, as the quest object points at them: the main one draws 3 times.
    cpu.setU32(QUEST + 0x5c, TABLES);
    cpu.load(TABLES, [0x0300_8000, 0x7a0, 0x0000_ffff]);
    cpu.setU16(QUEST + 0x714, 0x13be);
    cpu.setU32(HEADER + 0x08, 0x700);
    cpu.setU32(HEADER + 0x3c, hrp);
    cpu.setU8(HEADER + 0x44, rank);
    cpu.load(HEADER + 0x700, [0x0002_0064, 0x000a_0065, 0x01f4_0000]); // 2× 100, 10× 101, end (quest 500)
    if (kind === "hunt") {
      // One large monster table, its list: emID 77, then the end.
      cpu.setU32(HEADER + 0x14, 0x600);
      cpu.setU16(HEADER + 0x600, 1);
      cpu.setU32(HEADER + 0x60c, 0x640);
      cpu.setU16(HEADER + 0x640, LARGE);
      cpu.setU16(HEADER + 0x640 + 60, 0xffff);
      cpu.setU8(HEADER + 0x4c, 4);
    } else {
      const item = kind === "delivery" ? 300 : 101;
      const count = kind === "delivery" ? 10 : 1;
      cpu.setU8(HEADER + 0x4c, 2);
      cpu.setU16(HEADER + 0x70, item);
      cpu.setU16(HEADER + 0x72, count);
      cpu.load(HEADER + 0x28, [2, item | (count << 16)]);
      cpu.setU32(HEADER + 0x6c, 2); // the goal: a delivery, its item and count at +0x70
      // The game's goals in the quest object, left and as set, as it copies them at the start:
      // the delivery, then a hunt's (another kind, which a delivery pact leaves).
      for (const at of [0x728, 0x738]) {
        cpu.load(QUEST + at, [0x12, item | (count << 16), 0x11, LARGE | (1 << 16)]);
      }
    }
  };
  setUpQuest();

  const monster = (slot: number, hp: number, attack: number) => {
    const at = 0x090bd2e0 + slot * 0x53b0;
    cpu.setU32(MANAGER + 0x1220 + slot * 4, at);
    cpu.setU32(at + 4, 3);
    cpu.setU8(at + 0x1e8, LARGE);
    cpu.setU16(at + 0x2e4, hp);
    cpu.setU16(at + 0x41e, hp);
    const f = Buffer.alloc(4);
    f.writeFloatLE(attack);
    cpu.setU32(at + 0x380, f.readUInt32LE());
    return at;
  };
  const attackOf = (at: number) => {
    const f = Buffer.alloc(4);
    f.writeUInt32LE(cpu.u32(at + 0x380));
    return f.readFloatLE();
  };

  /** A frame: the pad, then game_task's HUD update and the gauges inside it. */
  const frame = (pressed = 0, hud = true, stick = 0x80, stickAcross = 0x80) => {
    lines = [];
    printed = [];
    windows = [];
    sprites = [];
    fills = [];
    icons = [];
    pieces = [];
    sounds = [];
    buttons = pressed;
    stickY = stick;
    stickX = stickAcross;
    cpu.call(hooks.stubs[2]!, [CTRL]);
    if (pause) {
      // The HUD's update draws the gauges (and so hook 1) only while the game isn't paused.
      if (hud && !cpu.u8(PAUSE)) cpu.call(hooks.stubs[1]!, [HUD]);
      cpu.call(hooks.stubs[0]!, [HUD]);
      if (cpu.u8(PAUSE) === 4) cpu.setU8(PAUSE, 0);
    } else {
      cpu.call(hooks.stubs[0]!, [HUD]);
      if (hud) cpu.call(hooks.stubs[1]!, [HUD]);
    }
    PRINTED.set(lines, printed);
    return lines;
  };
  /** Presses a button for a frame, then lets go. */
  const press = (button: number) => {
    frame(button);
    return frame();
  };
  /** The frames a new quest waits before it draws its pacts. */
  const settle = () => {
    for (let k = 0; k < SETTLE; k++) frame();
  };
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  settle();
  /**
   * A hook-8 call of the game's to `game` (with $a0 `a0`), as the loader
   * makes it for a call that isn't a START menu's (its site from
   * FIRST_CALL_SITE on); whether it was handled.
   */
  const call = (game: number, a0 = 0) => {
    for (let k = 0; k < MENU_CALL_BYTES; k += 4) cpu.setU32(MENU_CALL + k, 0);
    cpu.setU32(MENU_CALL, a0);
    cpu.setU32(MENU_CALL + 24, FIRST_CALL_SITE);
    cpu.setU32(MENU_CALL + 28, game);
    cpu.call(blob.symbols.get("rf_hook8")!, [MENU_CALL]);
    return cpu.u32(MENU_CALL + 32) !== 0;
  };
  return {
    settle,
    cpu,
    call,
    frame,
    press,
    monster,
    attackOf,
    setUpQuest,
    windows: () => windows,
    sprites: () => sprites,
    fills: () => fills,
    icons: () => icons,
    pieces: () => pieces,
    sounds: () => sounds,
    /** The START menu's list drawing the row of label `id`: the colour it's left in. */
    menuRow: (id: number) => {
      cpu.setU8(ROW_COLOUR, 0);
      cpu.reg[16] = ROW_COLOUR; // $s0
      cpu.call(hooks.menus[0]!.label, [0, id]);
      return cpu.u8(ROW_COLOUR);
    },
    /** × on entry `cursor` of the list: 0 opens it, else it's refused. */
    menuSelect: (cursor: number) => cpu.call(hooks.menus[0]!.select, [HUD, cursor]),
    /** A frame of entry `cursor` running: 0 stays in it, 8 closes the menu. */
    menuRun: (cursor: number) => cpu.call(hooks.menus[0]!.run, [HUD, cursor, 0]),
    /** What the pact asked of the game's pause, in order. */
    pauses,
    layers,
    /** Owns the pact's Guild perks in `mask` (bit RF_PACT_*), from the next quest. */
    perks: (mask: number) => {
      owned = mask;
    },
    /** Puts the quest on a map of `areas` stages, from `CAMP`, as the stage manager has it. */
    roam: (areas = 4) => {
      const manager = 0x09b10000;
      const stages = 0x09b11000;
      cpu.setU32(EXTERNS.rf_pact_stage_manager, manager);
      cpu.setU32(manager + 0x284, 2);
      cpu.setU32(EXTERNS.rf_pact_stage_lists + 2 * 8 - 4, areas);
      cpu.setU32(EXTERNS.rf_pact_stage_lists + 2 * 8, stages);
      for (let k = 0; k < areas; k++) cpu.setU16(stages + k * 2, CAMP + k);
    },
    /**
     * The game's item use looking at the pouch slot in hand (hook 8, the site Dry's call has):
     * what the blob answered with, or null where it left the game's own call to run.
     */
    useSlot: (slot: number) => {
      const m = 0x09b20000;
      cpu.write(m, Buffer.alloc(0x38));
      cpu.setU32(m + 4, slot);
      cpu.setU32(m + 24, EXTERNS.rf_pact_dry_site);
      cpu.call(blob.symbols.get("rf_hook8")!, [m]);
      if (!cpu.u32(m + 32)) return null;
      const at = cpu.u32(m + 36);
      return { item: cpu.u16(at), count: cpu.u16(at + 2) };
    },
    /**
     * The item icon routine's entry hook (hook 12) for an icon at (x, y), w by h: the fills it makes
     * as [x, y, w, h, r, g, b, alpha], and the HUD layer after (the game's own again).
     */
    iconHook: (item: number, x: number, y: number, w: number, h: number) => {
      const regs = 0x09b21000;
      cpu.load(regs, [HUD, item, x, y, 0, 0, w, h, 0, 0]);
      fills = [];
      cpu.setU8(PRINTER + 0x12f, 5);
      cpu.call(blob.symbols.get("rf_hook12")!, [regs]);
      cpu.setU8(PRINTER + 0x12f, 1);
      return { fills: fills.map((f) => f.slice(0, 8)), layer: cpu.u8(HUD + 0x534) };
    },
    /**
     * The hunter's health change (hook 13) of `delta` on `hunter` (the quest's own by default):
     * the change the game goes on with.
     */
    healHook: (delta: number, hunter = HUNTER) => {
      const regs = 0x09b22000;
      cpu.load(regs, [hunter, delta >>> 0, 0, 0, 0, 0, 0, 0, 0, 0]);
      cpu.call(blob.symbols.get("rf_hook13")!, [regs]);
      return (cpu.u32(regs + 4) << 16) >> 16;
    },
    /** Marks the game as online (1) or offline (0) for the next quest. */
    setOnline: (on: boolean) => cpu.setU32(0x09100100, on ? 1 : 0),
    /** The quest is completed: the game rolls its rewards. */
    complete: () => cpu.call(hooks.stubs[3]!, [0x09a10000]),
    /** What the game gets: nothing while its input lock (`+0x17`) is set. */
    pad: () => (cpu.u8(PAD + 0x17) ? [0, 0] : [buttons, stickY]),
  };
}

export type Quest = ReturnType<typeof quest>;

/** The cards' layout, as pact.c draws them. */
export const CARD = { x: 12, y: 64, w: 144, gap: 12, h: 144, penaltyFrom: 95 } as const;
export const FOOT_Y = CARD.y + CARD.h + 6;

/**
 * The window's offers, a card each: its reward's name (in yellow once it's
 * taken), then its penalty, each on one line or two.
 */
export function offers(lines: string[]) {
  const cards = [0, 1, 2].map(() => ({
    reward: [] as string[],
    penalty: [] as string[],
    taken: false,
  }));
  for (const { x, y, raw, text } of PRINTED.get(lines) ?? []) {
    if (y < CARD.y - 10 || y >= FOOT_Y || raw.startsWith("~C01")) continue;
    const card = cards[Math.floor((x - CARD.x) / (CARD.w + CARD.gap))]!;
    if (y >= CARD.y + CARD.penaltyFrom) card.penalty.push(text);
    else {
      card.reward.push(text);
      card.taken ||= raw.startsWith("~C05");
    }
  }
  return cards
    .filter((c) => c.reward.length)
    .map((c) => ({ penalty: c.penalty.join(" "), reward: c.reward.join(" "), taken: c.taken }));
}

/** Moves down from a card to the foot ("Seal the pact" / "Hunt without a pact") and presses it. */
export function seal(q: Quest) {
  q.press(B.down);
  q.press(B.cross);
}

/** Takes the offers that match, then seals; returns the offers. */
export function take(q: Quest, wanted: (o: { penalty: string; reward: string }) => boolean) {
  const list = offers(q.frame());
  list.forEach((o, k) => {
    if (k > 0) q.press(B.right);
    if (wanted(o)) q.press(B.cross);
  });
  seal(q);
  closeWindow(q);
  return list;
}

/**
 * Frames until the sealing is shown and the window (its frames the last to
 * fade) closes: its strips, the width of the pact, are gone (a gathering
 * pact's own strip after it is narrower).
 */
export function closeWindow(q: Quest) {
  for (let k = 0; k < 100; k++) {
    q.frame();
    if (!q.windows().some((w) => w[2] === 456)) return;
  }
  throw new Error("the window stayed open");
}

export type Kind = "hunt" | "delivery" | "ticket";

/** A new quest (its clock is fuller than the last one's), and its offers. */
export function next(q: Quest, n: number, rank = 1, kind: Kind = "hunt", hrp = 50) {
  q.setUpQuest(90000 + n, rank, kind, hrp);
  q.settle();
  return offers(q.frame());
}

/** A quest whose hunter owns the perks in `mask`, from its next quest. */
export function perked(mask: number, pool: PactPool = POOL) {
  const q = quest(pool);
  q.perks(mask);
  return q;
}

/** As `questOffering`, in a quest already set up (its own pool, say). */
export function questOfferingIn(
  q: Quest,
  wanted: (o: { penalty: string; reward: string }) => boolean,
) {
  for (let n = 1; n < 3000; n++) {
    if (next(q, n).some(wanted)) return { q, time: 90000 + n };
  }
  throw new Error("no offer matched");
}

/** A quest whose offers include one matching `wanted` (the draw is random); its clock. */
export function questOffering(
  wanted: (o: { penalty: string; reward: string }) => boolean,
  rank = 1,
  kind: Kind = "hunt",
  q = quest(),
) {
  for (let n = 1; n < 2000; n++) {
    if (next(q, n, rank, kind).some(wanted)) return { q, time: 90000 + n };
  }
  throw new Error("no offer matched");
}

export const penalty = (re: RegExp) => (o: { penalty: string }) => re.test(o.penalty);

export const reward = (re: RegExp) => (o: { reward: string }) => re.test(o.reward);

/** What a zenny or draws offer shows: the amount it adds. */
export const amount = (o: { reward: string }) => Number(o.reward.match(/\d+/)![0]);

/**
 * Quest text: an English block (Japanese, English and Korean point at it,
 * as on the EU disc) and a German one for the rest, with only their fail
 * conditions and details set. Returns each language's details, as the
 * game reads them: the file's start plus the block's offset.
 */
export function questText(q: Quest) {
  const strings = { en: 0x800, de: 0x830 };
  const blocks = { en: 0x860, de: 0x880 };
  const table = 0x8a0;
  q.cpu.write(HEADER + strings.en, Buffer.from("Reward Zero\nTime Over\0It seems that\0"));
  q.cpu.write(HEADER + strings.de, Buffer.from("Belohnung null\0Es scheint\0"));
  q.cpu.fill(HEADER + blocks.en, 0x40, 0);
  q.cpu.setU32(HEADER + blocks.en + 8, strings.en);
  q.cpu.setU32(HEADER + blocks.en + 12, strings.en + 22);
  q.cpu.setU32(HEADER + blocks.de + 8, strings.de);
  q.cpu.setU32(HEADER + blocks.de + 12, strings.de + 15);
  const slots = [blocks.en, blocks.en, blocks.de, blocks.de, blocks.de, blocks.de, blocks.en];
  slots.forEach((b, k) => q.cpu.setU32(table + HEADER + k * 4, b));
  q.cpu.setU32(HEADER + 0x60, table);
  const read = (address: number) => {
    const bytes = q.cpu.bytes(address, 400);
    return bytes.subarray(0, bytes.indexOf(0)).toString("utf8");
  };
  return {
    details: () =>
      slots.map((_, k) => {
        const block = q.cpu.u32(HEADER + table + k * 4);
        return read((HEADER + q.cpu.u32(HEADER + block + 12)) >>> 0);
      }),
    /** Everything but the details' offsets. */
    rest: () => [
      q.cpu.bytes(HEADER + strings.en, 0x60),
      q.cpu.bytes(HEADER + table, 28),
      [0, 4, 8, 16, 20].map((at) => q.cpu.u32(HEADER + blocks.en + at)),
      [0, 4, 8, 16, 20].map((at) => q.cpu.u32(HEADER + blocks.de + at)),
    ],
  };
}

/** The penalty's weight, from the names in pact.c. */
export const weightOf = (o: { penalty: string }) =>
  JACKPOT.test(o.penalty)
    ? 4
    : /\+30%|No supply|Weary|Brittle|^Solo|^Cursed: (Attack|Defense|Hunger|Recovery|Sharpening|Reloading|Taunt)/.test(
          o.penalty,
        )
      ? 1
      : /\+100%|One cart|twice|at once|^Dry/.test(o.penalty)
        ? 3
        : 2;

/** The quest's goals: [flags, id, count] left (quest +0x728) and as set (+0x738). */
export const goals = (q: Quest) =>
  [0x728, 0x738].map((at) =>
    [0, 8].map((k) => [
      q.cpu.u32(QUEST + at + k),
      q.cpu.u16(QUEST + at + k + 4),
      q.cpu.u16(QUEST + at + k + 6),
    ]),
  );

export const glass = penalty(/^Glass: 1 health, a faint fails$/);

export const JACKPOT =
  /^(Glass: 1 health, a faint fails|Exhausted: a quarter stamina|Bleeding: health drains to 1|Capture or nothing: no kills|Lost pouch: items to the box)$/;

export const jackpot = penalty(JACKPOT);

/** Each jackpot's reward on the Low Rank test quest (900z): its share of the floor, its amount of Dragonite Ore (2 a hard pact). */
export const JACKPOT_REWARDS: Record<string, string> = {
  Glass: "Dragonite Ore x10 +30000z",
  Exhausted: "Dragonite Ore x6 +15000z",
  Bleeding: "Dragonite Ore x8 +21000z",
  Capture: "Dragonite Ore x6 +18000z",
  Lost: "Dragonite Ore x8 +24000z",
};

/** The game's coin (Tigrex Coin's icon, gold) for zenny, and its "?" (Khezu Whelp Ice Cream's, white) for more rewards. */
export const COIN_ITEM = 890;

export const sharpness = (q: Quest) => [q.cpu.u16(HUNTER + 0x10f2), q.cpu.u16(HUNTER + 0x60c)];

/** The pact's Guild perks (whetstone's rf.h, RF_PACT_*): bit k of rf_pact_perks(). */
export const PERK = {
  head: 1 << 0,
  lucky: 1 << 1,
  clover: 1 << 2,
  wind: 1 << 3,
  fate: 1 << 4,
  haul: 1 << 5,
  pockets: 1 << 6,
  armory: 1 << 7,
  due: 1 << 8,
  look: 1 << 9,
  gambler: 1 << 10,
  terms: 1 << 11,
} as const;

/** The gathered item. */
export const FIND = 300;

/** The points' list in the file (area 1 of map 11), each giving FIND. */
export const POINTS_AT = 0x400;

export const left = (q: Quest, k: number) => q.cpu.u16(HEADER + POINTS_AT + k * 24 + 0x12);

export const gather = (q: Quest, k: number) =>
  q.cpu.setU16(HEADER + POINTS_AT + k * 24 + 0x12, left(q, k) - 1);

/** The supply copy's { item, amount } pairs that are filled. */
export const supplyBox = (q: Quest) =>
  Array.from({ length: 32 }, (_, k) => [
    q.cpu.u16(REWARD_BOX + k * 4),
    q.cpu.u16(REWARD_BOX + k * 4 + 2),
  ]).filter(([item]) => item);
export const PRTBL_SHOCK = 868;
export const SPLY_PITFALL = 871;
export const TRANQ_BOMB = 74;
