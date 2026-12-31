/** The pact's blob run on the test CPU with a quest round it: pact.test.ts's, and the editor's simulator's. */
import assert from "node:assert/strict";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import {
  encodeOnlineState,
  encodeOptionalFn,
  encodePause,
  pactObjects,
} from "../src/patches/pact.js";
import { type PactPool } from "../src/patches/pact-pool.js";
import { POUCH_GAME_AT } from "../src/patches/pouch-slots.js";
import {
  encodeCapturable,
  encodeDrops,
  encodeTokens,
  encodeMapAreas,
  encodePactPool,
  encodePieceMaterials,
} from "../src/patches/pact-tables.js";
import { PAUSE_AT, UNPAUSE_AT, type PauseSites, type PauseSound } from "../src/patches/photo.js";
import { encodePartBreaks, type PartBreak } from "../src/game/part-breaks.js";
import { BLOB, HOOKS, HUD, HUNTER, QUEST, SAVE, bootBlob } from "./game.js";
import { saved } from "./save-data.js";

export { BLOB, HOOKS, HUD, HUNTER, QUEST, SAVE };

export const HUD_UPDATE = 0x0883f270;
export const GAUGES = 0x088405e4;
export const CTRL_READ = 0x0890e120;
export const REWARD_ROLL = 0x0886f894;
export const CTRL = 0x09fffe00;
export const HEADER = 0x08a5c440;
export const MANAGER = 0x09c10f20;
/** The global holding the unit manager, its slot 1 (+0x10) the Comrade's unit, and a test unit. */
export const UNITS = 0x08a70100;
export const UNIT_MANAGER = 0x09c20000;
/** The global holding the quest's cutscene object, 0 until a test sets one. */
export const CUTSCENES = 0x08a70400;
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
export const REWARD_BOX = SAVE + 0x390;
export const EQUIPMENT_BOX = SAVE + 0x548;
export const POUCH = SAVE + 0x43c8;
export const ITEM_BOX = SAVE + 0x3428;
/** The hunter's copy of the pouch, which the game uses in a quest. */
export const HUNTER_POUCH = HUNTER + 0x568;
/**
 * The live pouch (W), which item use reaches through `pouch_slot`, without
 * pouch-slots.c: the quest's pickups and uses change it, not the save's.
 */
export const LIVE_POUCH = SAVE + POUCH_GAME_AT;
/** The game's `pouch_slot(save, slot)` (EU 0x08856884): W's slot, the first past its bound. */
export const POUCH_SLOT_FN = 0x08856884;
/** Where the red bar's two refill calls of add_health return to (EU, game_task). */
export const REFILL_RETURNS = [0x09a69ad4, 0x09a69aec] as const;
/** The health drain (heat, poison, lava; EU, game_task), and where its call of add_health returns to. */
export const DRAIN = 0x09a6dd70;
export const DRAIN_RETURN = 0x09a6ddc4;
/** Where the drain's four calls return to (EU). */
export const DRAIN_FROM = {
  poison: 0x09a6d584,
  carried: 0x09a6d7a0,
  heat: 0x09a6d9cc,
  lava: 0x09a6dd50,
} as const;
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
  rf_pact_refill: REFILL_RETURNS[0],
  rf_pact_refill_more: REFILL_RETURNS[1],
  rf_pact_drain: DRAIN,
  rf_pact_poison: DRAIN_FROM.poison,
  rf_pact_carried: DRAIN_FROM.carried,
  rf_pact_heat: DRAIN_FROM.heat,
  rf_pact_lava: DRAIN_FROM.lava,
  rf_pact_rest: 0x09a6a1d0, // stamina_add (EU): Winded and Exhausted
  rf_pact_elder_clock: 0x0886a35c, // quest_time (EU), as an elder dragon's goal asks it for the limit
  rf_pact_village_roll: 0x08855428, // roll(save) (EU): the village's roll after a quest, the round's turn
  rf_pact_perks: 0x08a70000,
  rf_pact_hunt: 2,
  rf_pact_stage_manager: 0x08a4f060,
  rf_pact_stage_lists: 0x09ce470c,
  rf_pact_combine_id: 111,
  // Cloaked's: the scene's draw and the map's test (EU), and a stand-in for the GE list's global.
  rf_pact_cloak: 1, // 2 offers Cloaked: its own tests do (pact-cloak.test.ts)
  rf_pact_thirst: 1, // 2 offers Bloodthirst: its own tests do (pact-thirst.test.ts)
  rf_pact_ge_list: 0x08a70200,
  rf_pact_scene_draw: 0x0884bb58,
  rf_pact_map_test: 0x08844578,
  rf_pact_hud_off_set: 0x0883f8b4, // Instinct's: called right after the HUD update decides if the HUD shows (EU)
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
/** `pause`'s sound calls (EU): the sound's global, mute(sound, 1), stop(sound, 4, 0). */
export const PAUSE_SOUND: PauseSound = {
  global: 0x08a62d8c,
  mute: 0x08882f10,
  muteArg: 1,
  stop: 0x08885798,
  stopArg: 4,
};
const SOUND = 0x09c28000;
/** The EBOOT's box size, pages × 100, which `freeSlot` calls. */
export const BOX_SLOTS_FN = 0x08850ec4;
/** freeSlot(save) as the EU EBOOT has it (EU 0x088506A4, FUC 0x088505E8). */
export const FREE_SLOT_EU = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x0e2143b1, 0x249004a0, 0x7c021e20, 0x1860000c, 0x00002821,
  0x00002021, 0x02041021, 0x904200a8, 0x54400003, 0x24a20001, 0x10000006, 0x30a2ffff, 0x7c022e20,
  0x00a3102a, 0x1440fff7, 0x2484000c, 0x3402ffff, 0x8fbf000c, 0x8fb00008, 0x03e00008, 0x27bd0010,
];
export const LARGE = 77;
/** Marks `em` a large monster's species, as game_task's species table does. */
export const makeLarge = (cpu: { setU8(at: number, v: number): void }, em: number) =>
  cpu.setU8(EXTERNS.rf_em_chunks + em * 0x1d0 + 0x14f, 1);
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

/**
 * Low Rank has one of each kind; High Rank only equipment; G Rank nothing.
 * The pieces are made from what the test hunt's monster drops at their rank
 * (`DEFAULT_DROPS`), as the pact offers no other.
 */
export const POOL: PactPool = [
  [
    [{ id: 202, type: 0xff, amount: 10, name: "Iron Ore" }],
    [{ id: 203, type: 0xff, amount: 5, name: "Machalite Ore" }],
    [{ id: 204, type: 0xff, amount: 2, name: "Dragonite Ore" }],
    [{ id: 40, type: 5, amount: 1, name: "Bone Kris", materials: [204] }],
  ],
  [[], [], [], [{ id: 300, type: 1, amount: 1, name: "Rathalos Cap", materials: [205] }]],
  [[], [], [], []],
];

/** What the test hunt's monster drops: the pool's Low Rank items, and a High Rank part. */
export const DEFAULT_DROPS = encodeDrops([
  ...[202, 203, 204].map((itemId) => ({ band: "low" as const, emId: LARGE, itemId })),
  { band: "high" as const, emId: LARGE, itemId: 205 },
]);

export const runtime = () =>
  RUNTIME_OBJECTS.map((o) => ({ name: o.name, data: Buffer.from(o.base64, "base64") }));

/** The blob, the hooks and a quest in a CPU; the printer records the lines drawn. */
/** Every rarity at every rank and star level: the pool's test pieces have none. */
export const ANY_LEVEL = Buffer.alloc(3 * 16, 0xf0);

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

/** The Added monster's tables, track call, start spawn, the game's spawn and default buffer for the quests built next; none by default. */
let addedSetup: {
  data: Buffer;
  tracks: number;
  start: number;
  /** The game's spawn, `rf_pact_spawn_fn`, which Infested's setup may give too. */
  spawn: number;
  buf: number;
  /** endless.c's and overrun.c's "is it under way", as addresses a test stubs. */
  others?: { rf_endless_on?: number; rf_overrun_on?: number; rf_emergency_on?: number };
} | null = null;
export const setAdded = (setup: typeof addedSetup) => {
  addedSetup = setup;
};

/** Infested's table and spawn for the quests built next; none by default. */
let infestSetup: {
  data: Buffer;
  spawn: number;
  /** endless.c's and overrun.c's "is it under way", as addresses a test stubs. */
  others?: { rf_endless_on?: number; rf_overrun_on?: number; rf_emergency_on?: number };
} | null = null;
export const setInfest = (setup: typeof infestSetup) => {
  infestSetup = setup;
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
  /**
   * The game's pause: found, whether the game is online (its pause() leaves the byte 0), whether
   * noPause refuses (a quest that can't be paused) and whether its sound calls weren't found. Not
   * found by default.
   */
  pause: { online?: boolean; refuses?: boolean; noSound?: boolean } | null = null,
  /** The pact's objects: the committed ones, or ones built from edited C (the editor's simulator). */
  objects: { name: string; data: Buffer }[] = pactObjects(),
  /** The items only a training quest's jackpot pays (`rf_pact_tokens`). */
  tokens: number[] = [],
) {
  const {
    cpu,
    blob,
    hooks: assembled,
  } = bootBlob({
    objects,
    externs: addedSetup
      ? { ...externs, ...addedSetup.others, rf_pact_default_buf: addedSetup.buf }
      : infestSetup?.others
        ? { ...externs, ...infestSetup.others }
        : externs,
    hooks: {
      originals: [
        { hook: HOOK.questFrame, target: HUD_UPDATE },
        { hook: HOOK.hud, target: GAUGES },
        { hook: HOOK.pad, target: CTRL_READ },
        { hook: HOOK.rewards, target: REWARD_ROLL },
      ],
      menus: [MENU_SITES],
    },
    stubs: [MENU_SITES.label.target, MENU_SITES.select.target, MENU_SITES.run.target],
    names: { HUD_UPDATE, GAUGES, CTRL_READ, REWARD_ROLL, LEVEL_FN, FREE_SLOT_FN, BOX_SLOTS_FN },
    data: {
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
      rf_pact_pause_fns: encodePause(
        pause ? PAUSE_SITES : null,
        pause && !pause.noSound ? PAUSE_SOUND : null,
      ),
      rf_pact_cutscenes: encodeOptionalFn(CUTSCENES),
      rf_pact_online_state: encodeOnlineState({ net: 0x08a631a0, online: 0x100 }),
      ...(addedSetup && {
        rf_pact_added: addedSetup.data,
        rf_pact_tracks_fn: encodeOptionalFn(addedSetup.tracks),
        rf_pact_start_fn: encodeOptionalFn(addedSetup.start),
      }),
      ...(infestSetup && { rf_pact_infest: infestSetup.data }),
      ...((addedSetup || infestSetup) && {
        rf_pact_spawn_fn: encodeOptionalFn(addedSetup?.spawn || infestSetup?.spawn || null),
      }),
    },
  });
  const hooks = assembled!;
  cpu.logCalls = false; // thousands of frames a test, and nothing reads them
  cpu.setU32(0x08a631a0, 0x09100000);
  cpu.setU32(0x09100100, 0);
  // The game's own free-slot routine, over a box of `boxSlots`.
  cpu.load(FREE_SLOT_FN, FREE_SLOT_EU);
  cpu.native.set(BOX_SLOTS_FN, () => boxSlots);
  // pouch_slot(save, slot): W's slot, slot 0 past the bound (25: the 24 and the bow's marker).
  let livePouch = LIVE_POUCH;
  let bound = 25;
  const slotAt = (slot: number) => livePouch + (slot < bound ? slot : 0) * 4;
  cpu.native.set(POUCH_SLOT_FN, () => slotAt(cpu.reg[5]! >>> 0));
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
  let ranWith = -1;
  let buttons = 0;
  let stickY = 0x80;
  let stickX = 0x80;
  const layers = () => [cpu.u8(HUD + 0x534), cpu.u8(PRINTER + 0x12f)];
  /** That the drawing is on top of the HUD; deepEqual only to explain a failure, as it runs every draw. */
  const onTop = (message?: string) => {
    if (cpu.u8(HUD + 0x534) !== 14 || cpu.u8(PRINTER + 0x12f) !== 5) {
      assert.deepEqual(layers(), [14, 5], message);
    }
  };
  cpu.native.set(HUD_UPDATE, () => 0);
  // The other features' "under way": off until a test switches one on.
  for (const fn of Object.values({ ...addedSetup?.others, ...infestSetup?.others }))
    cpu.native.set(fn, () => 0);
  // pouch-slots.c's live pouch, where a test links it: none until the test stubs it (the first quest settles before).
  const live = (externs as Record<string, number>).rf_pouch_live;
  if (live) cpu.native.set(live, () => 0);
  // And what it says of the slots past 24: as they left, until a test says otherwise.
  const { rf_pouch_unchanged: unchangedFn, rf_pouch_keep: keepFn } = externs as Record<
    string,
    number
  >;
  if (unchangedFn) cpu.native.set(unchangedFn, () => 1);
  if (keepFn) cpu.native.set(keepFn, () => 0);
  cpu.native.set(GAUGES, () => 0);
  cpu.native.set(REWARD_ROLL, () => 0);
  // The game's pause: noPause(save, 0), pause(save) (the byte 1; online it leaves 0), unpause(save)
  // (4; the game clears it).
  const pauses: string[] = [];
  cpu.native.set(PAUSE_SITES.noPause, () => (pause?.refuses ? 1 : 0));
  cpu.setU32(PAUSE_SOUND.global, SOUND);
  cpu.native.set(PAUSE_SOUND.mute, () => {
    assert.deepEqual([arg(0), arg(1)], [SOUND, 1]);
    pauses.push("mute");
    return 0;
  });
  cpu.native.set(PAUSE_SOUND.stop, () => {
    assert.deepEqual([arg(0), arg(1), arg(2)], [SOUND, 4, 0]);
    pauses.push("stop");
    return 0;
  });
  cpu.native.set(PAUSE_SITES.paused + PAUSE_AT, () => {
    assert.equal(arg(0), SAVE);
    pauses.push("pause");
    cpu.setU8(PAUSE, pause?.online ? 0 : 1);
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
    onTop("on top of the HUD");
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
    onTop();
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
    onTop();
    fills.push([...[1, 2, 3, 4, 5, 6, 7].map(arg), cpu.u32(cpu.reg[29]! >>> 0)]);
    return 0;
  });
  // itemIcon(hud, item, x, y, w, h, marks, alpha)
  cpu.native.set(EXTERNS.rf_item_icon, () => {
    assert.equal(arg(0), HUD);
    onTop();
    icons.push([1, 2, 3, 4, 5, 6, 7].map(arg));
    return 0;
  });
  // equipmentIcon(hud, type, id, x, y, w, h, alpha, dim): the ninth on the stack.
  cpu.native.set(EXTERNS.rf_equipment_icon, () => {
    assert.equal(arg(0), HUD);
    onTop();
    pieces.push([...[1, 2, 3, 4, 5, 6, 7].map(arg), cpu.u32(cpu.reg[29]! >>> 0)]);
    return 0;
  });
  // The START menu's entry run: the buttons the game's own got.
  cpu.native.set(MENU_SITES.run.target, () => {
    ranWith = arg(2);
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
    onTop();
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
  makeLarge(cpu, LARGE);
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
  // The pouch, the hunter's copy of it and the live one: 10 Potions (item 1).
  cpu.load(POUCH, [0x000a_0001]);
  cpu.load(HUNTER_POUCH, [0x000a_0001]);
  cpu.load(LIVE_POUCH, [0x000a_0001]);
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
    // A round of its own each clock (as a cleared quest or a night's sleep moves it on): the offers are the round's.
    cpu.setU32(saved("pact_round"), time);
    cpu.setU32(QUEST + 0x10, time);
    cpu.setU32(HEADER + 0x5c, time);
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
      // The goal: hunt it; and in the quest object, left and as set.
      cpu.load(HEADER + 0x6c, [1, LARGE | (1 << 16)]);
      for (const at of [0x728, 0x738]) cpu.load(QUEST + at, [0x11, LARGE | (1 << 16)]);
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
    cpu.setU8(at + 0x6db, 1); // this console runs it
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
  const call = (game: number, a0 = 0, a1 = 0) => {
    for (let k = 0; k < MENU_CALL_BYTES; k += 4) cpu.setU32(MENU_CALL + k, 0);
    cpu.setU32(MENU_CALL, a0);
    cpu.setU32(MENU_CALL + 4, a1);
    cpu.setU32(MENU_CALL + 24, FIRST_CALL_SITE);
    cpu.setU32(MENU_CALL + 28, game);
    cpu.call(blob.symbols.get("rf_hook8")!, [MENU_CALL]);
    return cpu.u32(MENU_CALL + 32) !== 0;
  };
  return {
    settle,
    cpu,
    call,
    /** What the last `call` handled gave back. */
    called: () => cpu.u32(MENU_CALL + 36) | 0,
    /** A blob symbol's address. */
    symbol: (name: string) => blob.symbols.get(name)!,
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
    /** A frame of entry `cursor` running, `pressed` held: 0 stays in it, 8 closes the menu. */
    menuRun: (cursor: number, pressed = 0) => {
      sounds = [];
      ranWith = -1;
      return cpu.call(hooks.menus[0]!.run, [HUD, cursor, pressed]);
    },
    /** The buttons the game's entry run got in the last `menuRun`, or -1 where it wasn't called. */
    ranWith: () => ranWith,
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
     * Where `pouch_slot` finds the live pouch, `at`, and its bound: pouch-slots.c moves W and
     * writes the bound for its slots (and the bow's marker).
     */
    setLivePouch: (at: number, slots = 24) => {
      livePouch = at;
      bound = slots + 1;
    },
    /**
     * The game's item use looking at the pouch slot in hand (hook 8, the site Dry's call has):
     * what the blob answered with, or null where the game's own slot is what it gets (the
     * blob's call of it, or the game's own call).
     */
    useSlot: (slot: number) => {
      const m = 0x09b20000;
      cpu.write(m, Buffer.alloc(0x38));
      cpu.setU32(m, SAVE);
      cpu.setU32(m + 4, slot);
      cpu.setU32(m + 24, EXTERNS.rf_pact_dry_site);
      cpu.setU32(m + 28, POUCH_SLOT_FN);
      cpu.call(blob.symbols.get("rf_hook8")!, [m]);
      if (!cpu.u32(m + 32)) return null;
      const at = cpu.u32(m + 36);
      if (at === slotAt(slot)) return null;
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
     * The hunter's health change (hook 13) of `delta` on `hunter` (the quest's own by default),
     * called from `ra` (some other code than the red bar's refill by default): the change the
     * game goes on with. `caller` is where the drain's own caller's $ra is, on the drain's frame
     * past the registers.
     */
    healHook: (delta: number, hunter = HUNTER, ra = 0x09a70000, caller = 0) => {
      const regs = 0x09b22000;
      cpu.load(regs, [hunter, delta >>> 0, 0, 0, 0, ra, 0, 0, 0, 0]);
      cpu.setU32(regs + 15 * 4, caller);
      cpu.call(blob.symbols.get("rf_hook13")!, [regs]);
      return (cpu.u32(regs + 4) << 16) >> 16;
    },
    /** What the blob says took the hunter's health last (rf_faint_cause, rf.h). */
    faintCause: () => cpu.call(blob.symbols.get("rf_faint_cause")!, []) >>> 0,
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
