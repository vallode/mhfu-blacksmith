import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readData } from "game-data";
import { parseQuest } from "mhfu-extract/src/quests/parser.js";
import { ELITE_SHARE_OBJECTS } from "../src/blob/elite-share-object.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { HOOK } from "../src/patches/game-hooks.js";
import type { LoaderPlan } from "../src/loader-plan.js";
import { codeSegment } from "../src/patches/mips.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { PatchableImage } from "../src/disc/image.js";
import type { Edits } from "../src/edits.js";
import { type GameData, loadGame } from "../src/game/load.js";
import {
  eliteObjects,
  eliteQuests,
  encodeEliteQuests,
  findBoardPage,
  findEliteCard,
  findMonsterBase,
  rendererExterns,
} from "../src/patches/elite.js";
import { QUESTS as ENDLESS_QUESTS } from "../src/patches/endless.js";
import {
  aggressionExterns,
  aggressionObjects,
  CODE_SPAWNED_TAILS,
  encodeMotionTails,
  idleCapProblem,
  tailSpeedProblem,
} from "../src/patches/aggression.js";
import { MOTION_TAILS } from "../src/patches/monster-motions.js";
import { monsterHpObjects } from "../src/patches/monster-hp.js";
import { rewardColorsObjects } from "../src/patches/reward-colors.js";
import { chaseExterns } from "../src/patches/chase.js";
import { findChaseOps } from "../src/patches/roam.js";
import {
  BLOB,
  GAME_TASK,
  HUD,
  HUNTER,
  NET_EXTERNS_AT,
  SHARED_PORT,
  bootBlob,
  netShareObjects,
} from "./game.js";
import { buildQuestPayload, FIXTURE_QUESTS } from "./fixtures.js";
import { openDisc, realDisc } from "./real-discs.js";
import { saved } from "./save-data.js";

const HUD_UPDATE = 0x0883f270;
const PAD_READ = 0x08868f50;
const PAD = 0x08a62c00;
const MANAGER = 0x09c10f20;
const QUEST = 0x08a5bc00;
const FILE = 0x09100000;
const RNG = 0x08800100;
const RAGE = 0x09bd0000;
const RENDERER = 0x08a00000;
const STAGE_MANAGER = 0x09c30000;
const STAGES = 0x09c31000;
const OP_ROUTE = 0x09ab8d48;
const OP_MOVE = 0x09abbc90;
const STAGE_TWINS = 0x09ce5220;
const MAP = 2;
const CAMP = 1;
/** Where `dung.c`'s answer is stubbed: whether a Dung Bomb drives a monster out. */
const DUNG = 0x09f00800;
/** Where `rf_emergency_on` is linked: whether an emergency's second hunt is under way. */
const EMERGENCY_ON = 0x09f00900;
/** And `rf_emergency_second`: the species it's for. */
const EMERGENCY_SECOND = 0x09f00980;
const EXTERNS = {
  rf_dung_drives: DUNG,
  rf_game_task: GAME_TASK,
  rf_monsters: 0x09c121b0,
  rf_em_chunks: 0x09bb89b0,
  rf_quest: 0x08a62c7c,
  rf_rng: 0x08a631a0,
  rf_rng_streams: 0x00f7a56c,
  rf_apply_size: 0x09ac7668,
  rf_elite_renderer: 0x089cbbe4,
  rf_chase_stage_manager: 0x09a4f060,
  rf_chase_stage_lists: 0x09ce470c,
  rf_chase_op_route: OP_ROUTE,
  rf_chase_op_move: OP_MOVE,
  rf_chase_stage_twins: STAGE_TWINS,
  rf_elite_chase: 2,
  rf_spawn_record: 0x0886d000,
  rf_card_record: 0x09b03f40,
  rf_card_hud: 0x089cbbec,
  rf_fill: 0x0882d8dc,
  rf_elite_band_x: 236,
  rf_elite_band_y: 59,
  rf_elite_band_w: 232,
  rf_elite_card: 2,
};
/* The quest counter's card, the town's HUD and the counter object it's drawn for. */
const CARD = 0x09a8ca40;
const TOWN_HUD = 0x09a04ba0;
const COUNTER = 0x09b0ffc0;
/* The Quest Board's page of a posted quest, its object, and the poster's MAC it points at. */
const PAGE = 0x09a90858;
const BOARD = 0x09b10100;
const BOARD_POSTER = 0x09b10300;
/** Where monster slot k's spawn record is in the quest file: one a slot. */
const RECORDS = 0x400;
const RECORD_BYTES = 60;
const recordOf = (slot: number) => RECORDS + slot * RECORD_BYTES;
/** A quest whose only large monster is slot 0's, to see the card and the hunt agree. */
const ONE_MONSTER = { rank: 2, id: 2102, stars: 7 };
/** The quests the tests play, each with a record for every slot. */
const TABLE_QUESTS = [
  { rank: 2, id: 2101, stars: 7 },
  { rank: 5, id: 3201, stars: 11 },
  { rank: 2, id: 11001, stars: 7 },
  { rank: 5, id: 11226, stars: 9 },
  { rank: 1, id: 10101, stars: 2 },
  { rank: 1, id: 10501, stars: 6 },
  { rank: 0, id: 1, stars: 1 },
  { rank: 1, id: 1201, stars: 5 },
  { rank: 1, id: 10001, stars: 1 },
  { rank: 0, id: 10005, stars: 1 },
  { rank: 2, id: 60001, stars: 7 },
];
/** A quest whose one record brings its monster back until REPEATS have come. */
const REPEATING = { rank: 2, id: 2121, stars: 7 };
const REPEATS = 10;
/** The quests' table, each record `shift` bytes further on in its file, as other discs have them. */
const eliteTable = (shift = 0) =>
  encodeEliteQuests([
    ...TABLE_QUESTS.map((q) => ({
      ...q,
      records: Array.from({ length: 20 }, (_, k) => ({ offset: recordOf(k) + shift, quantity: 1 })),
    })),
    { ...ONE_MONSTER, records: [{ offset: recordOf(0) + shift, quantity: 1 }] },
    { ...REPEATING, records: [{ offset: recordOf(0) + shift, quantity: REPEATS }] },
  ]);
const ELITE_QUESTS = eliteTable();
/* The net manager, and hunters by their MACs. */
const MEMBERS = 0x09a60000;
const MEMBERS_GLOBAL = 0x08a70108;
const MAC = {
  own: Buffer.from([0, 2, 3, 4, 5, 6]),
  host: Buffer.from([0, 2, 9, 9, 9, 9]),
  other: Buffer.from([0, 2, 7, 7, 7, 7]),
};
/* reward-colors.c's: only rf_reward_elite_draws is reached here. */
const REWARD_COLORS_EXTERNS = {
  rf_fill: 0x0882d8dc,
  rf_window: 0x0882fc50,
  rf_reward_quest: 0x08a62c7c,
  rf_reward_cap_prob: 0x089a7f74,
  rf_reward_roll_site: 0x100,
  rf_reward_cap_break_site: 0x101,
  rf_reward_cap_pick_site: 0x102,
  rf_reward_grid_site: 0x103,
  rf_reward_grid_end_site: 0x104,
};
const LARGE = 77;
const CALM = 11; // a large monster with no rage parameters
const SMALL = 35;
const ZENNY = 3000;
/** What a faint takes off it. */
const PENALTY = 1000;
/** The quest state's first byte, once the hunt is over. */
const OVER = 1;
/** The Hunter's Pact's and the Guild perks' answers to an elite's zenny, stubbed. */
const RAISED = 0x09f00a00;
const CUT = 0x09f00b00;
/** Hunt rejoin's, which counts faints by the reward. */
const REJOIN = 0x09f00d00;
/** Fortune's doubled chances put back, stubbed. */
const FORTUNE_AGAIN = 0x09f00c00;
const POINTS = 400;
const DRAWS = 5;
const CHANCES = [40, 30, 20, 8, 2];
/** A material: diffuse RGB, alpha, ambient RGB, then its texture and more. */
const MATERIAL = Buffer.from("feffffff7f7f7f000000008000000000", "hex");

const f32 = (x: number) => new Uint32Array(new Float32Array([x]).buffer)[0]!;
const fromF32 = (bits: number) => new Float32Array(new Uint32Array([bits]).buffer)[0]!;
const near = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} isn't ${expected}`);

/**
 * The blob, the hooks and a quest in a CPU, with elites at `chance`% (their
 * idle cap `eliteIdle` frames, 0 for none) and Monster aggression's pauses
 * if `aggression` is on. `tails` is the moves' last hits (MOTION_TAILS'
 * format), none by default.
 */
function quest(
  chance: number,
  {
    eliteIdle = 20,
    aggression,
    tails,
    rewardColors,
    online = false,
    table = ELITE_QUESTS,
    told = false,
    fortune = false,
    emergency = true,
  }: {
    eliteIdle?: number;
    aggression?: "more" | "relentless";
    tails?: Record<number, string>;
    /** Link the reward screen's categories, to see what elites tell it. */
    rewardColors?: boolean;
    /** Link what the discs of an online party tell each other. */
    online?: boolean;
    table?: Buffer;
    /** Stand in for the pact and the perks, which are told of the zenny (RAISED, CUT), and hunt rejoin (REJOIN). */
    told?: boolean;
    /** Stand in for Fortune's perks, which double the rare rewards' chances (FORTUNE_AGAIN). */
    fortune?: boolean;
    /** Link `rf_emergency_on` (the default) or leave it weak, as without Emergency quests. */
    emergency?: boolean;
  } = {},
) {
  const objects = [...decodeObjects(RUNTIME_OBJECTS), ...eliteObjects()];
  if (aggression) objects.push(...aggressionObjects());
  if (rewardColors) objects.push(...rewardColorsObjects());
  if (online) objects.push(...decodeObjects(ELITE_SHARE_OBJECTS), ...netShareObjects());
  const g = bootBlob({
    runtime: false,
    objects: objects.filter((o, k) => objects.findIndex((x) => x.name === o.name) === k),
    externs: {
      ...EXTERNS,
      rf_elite_chance: chance,
      rf_elite_idle: eliteIdle + 1,
      ...(aggression && aggressionExterns(aggression)),
      ...(rewardColors && REWARD_COLORS_EXTERNS),
      ...(told && {
        ...{ rf_pact_reward_moved: RAISED, rf_perks_zenny_cut: CUT },
        rf_rejoin_zenny_moved: REJOIN,
      }),
      ...(fortune && { rf_perks_fortune_again: FORTUNE_AGAIN }),
      ...(online && { ...NET_EXTERNS_AT, rf_who_members: MEMBERS_GLOBAL, rf_elite_page: PAGE }),
      ...(emergency && { rf_emergency_on: EMERGENCY_ON, rf_emergency_second: EMERGENCY_SECOND }),
    },
    data: {
      rf_elite_quests: table,
      ...(tails && { rf_motion_tails: encodeMotionTails(tails) }),
    },
    hooks: {
      originals: [
        { hook: HOOK.questFrame, target: HUD_UPDATE },
        { hook: HOOK.pad, target: PAD_READ },
        { hook: HOOK.questCard, target: CARD },
      ],
    },
    stubs: [HUD_UPDATE, PAD_READ, CARD],
  });
  const { cpu } = g;
  let emergencyOn = 0;
  cpu.native.set(EMERGENCY_ON, () => emergencyOn);
  cpu.native.set(EMERGENCY_SECOND, () => (emergencyOn ? LARGE : 0));
  if (fortune) cpu.native.set(FORTUNE_AGAIN, () => 0);
  cpu.native.set(DUNG, () => 0);
  const hooks = g.hooks!;

  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  // Stub op 06 (route) and op 3F (exit path): record the operands the game receives.
  const opCalls: { op: "route" | "move"; monster: number; bytes: number[] }[] = [];
  cpu.native.set(OP_ROUTE, () => {
    const m = arg(0);
    const pc = arg(1);
    const mode = cpu.u8(pc);
    const bytes = Array.from({ length: mode === 3 ? 4 : 3 }, (_, k) => cpu.u8(pc + k));
    opCalls.push({ op: "route", monster: m, bytes });
    if (mode === 3) {
      const area = (bytes[2]! << 8) | bytes[3]!;
      cpu.setU16(m + 0x506, 3);
      cpu.setU16(m + 0x504, area);
      cpu.setU16(m + 0x508, area);
      cpu.setU16(m + 0x2e0, area);
      cpu.setU16(m + 0x540, 0xffff);
      return pc + 4;
    }
    return pc + 3;
  });
  cpu.native.set(OP_MOVE, () => {
    const m = arg(0);
    const pc = arg(1);
    const bytes = [cpu.u8(pc), cpu.u8(pc + 1), cpu.u8(pc + 2)];
    opCalls.push({ op: "move", monster: m, bytes });
    const area = (bytes[0]! << 8) | bytes[1]!;
    cpu.setU16(m + 0x2e0, area);
    cpu.setU16(m + 0x506, 9);
    cpu.setU32(m + 0x4fc, pc + 3);
    return 0x09f09000; // jumps to the move script, saving pc+3 in +0x4fc
  });
  // The game's size function: the model's scale from the size (here just a record of the call).
  const resized: number[] = [];
  cpu.native.set(EXTERNS.rf_apply_size, () => (resized.push(arg(0)), 0));
  // The quest's record of a monster: one a manager slot.
  cpu.native.set(EXTERNS.rf_spawn_record, () => {
    assert.equal(arg(0), QUEST);
    return FILE + recordOf((arg(1) - 0x090bd2e0) / 0x53b0);
  });
  // The card's band: what the fill draws, on the town's HUD.
  const bands: number[][] = [];
  cpu.native.set(EXTERNS.rf_fill, () => {
    const sp = cpu.reg[29]! >>> 0;
    const regs = [4, 5, 6, 7, 8, 9, 10, 11].map((r) => cpu.reg[r]! >>> 0);
    bands.push([...regs, cpu.u32(sp)]);
    return 0;
  });
  cpu.setU32(EXTERNS.rf_card_hud, TOWN_HUD);

  const task = (name: string) => cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from(`${name}\0`));
  task("game_task");
  cpu.setU32(EXTERNS.rf_monsters, MANAGER);
  for (const em of [LARGE, CALM]) cpu.setU8(EXTERNS.rf_em_chunks + em * 0x1d0 + 0x14f, 1);
  cpu.setU32(EXTERNS.rf_em_chunks + LARGE * 0x1d0 + 0x1ac, RAGE);
  cpu.setU16(RAGE, 300);
  cpu.setU32(EXTERNS.rf_rng, RNG);
  // The renderer follows the hunter: index 0, in area 3.
  cpu.setU32(EXTERNS.rf_elite_renderer, RENDERER);
  cpu.setU32(RENDERER + 0xa84, HUNTER);
  cpu.setU16(HUNTER + 0x1e6, 0);
  cpu.setU16(HUNTER + 0x29a, 3);
  // The quest's map, its stages from Base Camp: 1, 2, 3, 4, 5.
  cpu.setU32(EXTERNS.rf_chase_stage_manager, STAGE_MANAGER);
  cpu.setU32(STAGE_MANAGER + 0x284, MAP);
  cpu.setU32(EXTERNS.rf_chase_stage_lists + MAP * 8 - 4, 5);
  cpu.setU32(EXTERNS.rf_chase_stage_lists + MAP * 8, STAGES);
  [CAMP, 2, 3, 4, 5].forEach((stage, k) => cpu.setU16(STAGES + k * 2, stage));

  // The quest: its clocks (the quest state's and the HUD's), and its file with a main
  // reward table and another after it.
  cpu.setU32(EXTERNS.rf_quest, QUEST);
  const clock = (left: number) => {
    cpu.setU32(QUEST + 0x10, left);
    cpu.setU32(HUD + 0x1230, left);
  };
  // The quest file's rank (+0x44), ID (+0x64) and stars (+0x66).
  const header = ({ rank, id, stars }: { rank: number; id: number; stars: number }) => {
    cpu.setU8(FILE + 0x44, rank);
    cpu.setU16(FILE + 0x64, id);
    cpu.setU8(FILE + 0x66, stars);
  };
  /** The quest file's goals: the monsters to hunt, and how many of the goals it needs. */
  const goals = (hunts: number[], needed = hunts.length) => {
    cpu.setU8(FILE + 0x6a, needed);
    for (const k of [0, 1]) {
      cpu.setU32(FILE + 0x6c + k * 8, k < hunts.length ? 1 : 0);
      cpu.setU32(FILE + 0x70 + k * 8, (1 << 16) | (hunts[k] ?? 0));
    }
  };
  const load = (left = 90000) => {
    clock(left);
    cpu.setU32(QUEST + 0x50, FILE);
    cpu.setU32(QUEST + 0x5c, FILE + 0x200);
    cpu.setU32(FILE + 0x3c, POINTS);
    cpu.setU32(FILE + 0x54, ZENNY);
    // Its setup's copies, which a cleared quest pays from.
    cpu.setU32(QUEST + 0x14, ZENNY);
    cpu.setU32(QUEST + 0x18, PENALTY);
    header(HIGH_RANK);
    goals([LARGE, CALM]);
    cpu.load(FILE + 0x200, [((DRAWS << 24) | 0x8000) >>> 0, 0x300, 0x00008001, 0x340, 0xffff]);
    CHANCES.forEach((c, k) => cpu.setU16(FILE + 0x300 + k * 6, c));
    cpu.setU16(FILE + 0x300 + CHANCES.length * 6, 0xffff);
  };
  load();

  const monster = (slot: number, em = LARGE, hp = 480, max = 480) => {
    const at = 0x090bd2e0 + slot * 0x53b0;
    cpu.setU32(MANAGER + 0x1220 + slot * 4, at);
    cpu.setU32(at + 4, 3);
    cpu.setU8(FILE + recordOf(slot) + 4, 1); // the only one of its record
    cpu.setU8(at + 0x1e8, em);
    cpu.setU8(at + 0x6db, 1); // this console runs it
    cpu.setU16(at + 0x2e4, hp);
    cpu.setU16(at + 0x41e, max);
    cpu.setU32(at + 0x270, f32(1.0));
    cpu.setU16(at + 0x274, 100);
    cpu.setU32(at + 0x380, f32(1.0));
    cpu.setU32(at + 0x4b0, f32(1.0));
    // A move under way: its first animation's frame, and its step.
    cpu.setU32(at + 0x90, f32(50));
    cpu.setU32(at + 0x94, f32(2));
    cpu.setU16(at + 0xbc, 1);
    cpu.setU8(at + 0x1d5, 1);
    cpu.setU8(at + 0x4b9, 1);
    cpu.setU16(at + 0x570, em === LARGE ? 300 : 0);
    // Its own materials, as Giadrome's: 12 of them inside the entity.
    cpu.setU32(at + 0x58, at + 0x830);
    cpu.setU32(at + 0x5c, at + 0x830 + 12 * 16);
    for (let k = 0; k < 12; k++) cpu.write(at + 0x830 + k * 16, MATERIAL);
    return at;
  };
  /** The capture code's mark on the quest's record of slot `slot`'s monster. */
  const capture = (at: number) => cpu.setU16(FILE + recordOf((at - 0x090bd2e0) / 0x53b0) + 0x2e, 8);
  // A frame: the main loop reads the pad, then game_task runs the quest.
  const frame = () => {
    cpu.call(hooks.stubs[1]!, [PAD]);
    cpu.call(hooks.stubs[0]!, [HUD]);
    clock(cpu.u32(QUEST + 0x10) - 1);
  };
  g.init();
  const draws = () => cpu.u8(FILE + 0x203);
  const chances = () => CHANCES.map((_, k) => cpu.u16(FILE + 0x300 + k * 6));
  /** The card drawn for quest `id`: the band's fills. */
  const card = (id: number) => {
    bands.length = 0;
    cpu.setU16(EXTERNS.rf_card_record + 0x18, id);
    cpu.call(hooks.stubs[2]!, [COUNTER]);
    return [...bands];
  };
  /** One of hook 8's calls of `fn(a, b)`: the hook, then the game's own if it left it. */
  const MENU_ARG = 0x09f10200;
  const menuCall = (fn: number, a: number, b = 0) => {
    cpu.setU32(MENU_ARG, a);
    cpu.setU32(MENU_ARG + 4, b);
    cpu.setU32(MENU_ARG + 8, 0);
    cpu.setU32(MENU_ARG + 12, 0);
    cpu.setU32(MENU_ARG + 28, fn);
    cpu.setU32(MENU_ARG + 32, 0);
    cpu.setU32(MENU_ARG + 36, 0);
    g.hook(8, MENU_ARG);
    if (cpu.u32(MENU_ARG + 32) === 1) return cpu.u32(MENU_ARG + 36);
    return cpu.call(fn, [a, b]);
  };
  /** Back to the village after a quest, as its end is: the next round. */
  const village = () => {
    task("lobby_task");
    frame();
    task("game_task");
  };
  const rested = () => cpu.call(g.symbol("rf_elite_rested"), []);
  const callRoute = (m: number, bytes: number[]) => {
    const pc = 0x09f10000;
    bytes.forEach((b, k) => cpu.setU8(pc + k, b));
    return menuCall(OP_ROUTE, m, pc);
  };
  const callMove = (m: number, area: number, speed = 0x0a) => {
    const pc = 0x09f10100;
    cpu.setU8(pc, (area >> 8) & 0xff);
    cpu.setU8(pc + 1, area & 0xff);
    cpu.setU8(pc + 2, speed);
    return menuCall(OP_MOVE, m, pc);
  };
  return {
    ...{ cpu, g, frame, monster, load, clock, task, resized, draws, chances, header },
    ...{ card, village, rested, opCalls, callRoute, callMove, capture, goals },
    ...{ menuCall, bands },
    /** Whether an emergency's second hunt is under way, as `rf_emergency_on` answers. */
    setEmergency: (on: boolean) => (emergencyOn = on ? 1 : 0),
  };
}

test("an elite has more HP, attack, speed and size, and a shorter fuse for longer rage", () => {
  const q = quest(100);
  const m = q.monster(0, LARGE, 480, 480);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x41e), 720);
  assert.equal(q.cpu.u16(m + 0x2e4), 720, "HP scales with max HP");
  near(fromF32(q.cpu.u32(m + 0x380)), 1.3);
  assert.equal(q.cpu.u8(m + 0x769), 10);
  assert.equal(q.cpu.u16(m + 0x570), 180);
  assert.equal(q.cpu.u16(m + 0x274), 100, "Guild Card size record stays untouched");
  near(fromF32(q.cpu.u32(m + 0x270)), 1.15);
  assert.deepEqual(q.resized, [m]);

  // Rage starts: it lasts half again as long, once.
  q.cpu.setU32(m + 0x638, 0x20);
  q.cpu.setU16(m + 0x56c, 600);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x56c), 900);
  q.cpu.setU16(m + 0x56c, 899);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x56c), 899);
});

test("the boosts hold when the game rewrites the fields, and leave a move's own speed", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.frame();
  // Rage start writes the attack anew (row × rage), a reset puts base scale back to 1.0.
  q.cpu.setU32(m + 0x380, f32(1.2));
  q.cpu.setU32(m + 0x270, f32(1.0));
  q.cpu.setU8(m + 0x769, 50);
  q.frame();
  q.frame();
  near(fromF32(q.cpu.u32(m + 0x380)), 1.2 * 1.3);
  assert.equal(q.cpu.u16(m + 0x274), 100);
  near(fromF32(q.cpu.u32(m + 0x270)), 1.15);
  assert.deepEqual(q.resized, [m, m]);
  assert.equal(q.cpu.u8(m + 0x769), 50);
  assert.equal(q.cpu.u16(m + 0x41e), 720, "max HP isn't raised twice");
  // A change of move clears the bonus; the elite's comes back.
  q.cpu.setU8(m + 0x769, 0);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 10);
});

test("elites' quests pay more: a draw, zenny and points each, rarer items once", () => {
  const q = quest(100);
  q.monster(0);
  q.frame();
  assert.equal(q.cpu.u32(FILE + 0x54), ZENNY * 1.5);
  assert.equal(q.cpu.u32(FILE + 0x3c), POINTS * 1.5);
  assert.equal(q.draws(), DRAWS + 1);
  assert.deepEqual(q.chances(), [40, 30, 20, 12, 3], "below-average chances rise by half");
  q.monster(1);
  q.frame();
  assert.equal(q.cpu.u32(FILE + 0x54), ZENNY * 2);
  assert.equal(q.draws(), DRAWS + 2);
  assert.deepEqual(q.chances(), [40, 30, 20, 12, 3]);
  assert.equal(q.cpu.u32(FILE + 0x208), 0x8001, "other tables are left alone");
});

/** What the quest pays, and what a faint takes off it. */
const pays = ({ cpu }: ReturnType<typeof quest>) => [cpu.u32(QUEST + 0x14), cpu.u32(QUEST + 0x18)];

test("each elite's zenny is on what the quest pays, not only in its file, and a faint costs the same share", () => {
  const q = quest(100);
  q.monster(0);
  q.frame();
  assert.deepEqual(pays(q), [ZENNY * 1.5, PENALTY * 1.5]);
  q.monster(1);
  q.frame();
  for (let k = 0; k < 5; k++) q.frame();
  assert.deepEqual(pays(q), [ZENNY * 2, PENALTY * 2], "once an elite");
  assert.equal(q.cpu.u16(QUEST + 0x714), 0xffff, "the file is read afresh next time");
  // The next quest's setup copies its file afresh: only its own elite's is added.
  q.village();
  for (const slot of [0, 1]) q.cpu.setU32(MANAGER + 0x1220 + slot * 4, 0);
  q.load();
  q.frame();
  assert.deepEqual(pays(q), [ZENNY, PENALTY], "no elite yet");
  q.monster(0);
  q.frame();
  assert.deepEqual(pays(q), [ZENNY * 1.5, PENALTY * 1.5]);
});

test("an elite that isn't the quest's target pays once it's slain or captured, and not if it's never met", () => {
  for (const end of ["slain", "captured"] as const) {
    const q = quest(100, { rewardColors: true });
    const told: number[] = [];
    q.cpu.native.set(
      q.g.symbol("rf_reward_elite_draws"),
      (cpu) => (told.push(cpu.reg[4]! >>> 0), 0),
    );
    const all = () => [pays(q), q.cpu.u32(FILE + 0x3c), q.draws(), q.chances(), told.at(-1)];
    q.goals([SMALL]);
    const m = q.monster(0);
    for (let k = 0; k < 3; k++) q.frame();
    assert.equal(q.cpu.u16(m + 0x41e), 720, "an elite all the same");
    assert.deepEqual(all(), [[ZENNY, PENALTY], POINTS, DRAWS, CHANCES, 0]);
    if (end === "slain") q.cpu.setU16(m + 0x2e4, 0);
    else q.capture(m);
    for (let k = 0; k < 3; k++) q.frame();
    assert.deepEqual(all(), [
      [ZENNY * 1.5, PENALTY * 1.5],
      POINTS * 1.5,
      DRAWS + 1,
      [40, 30, 20, 12, 3],
      1 << DRAWS,
    ]);
  }
});

test("an elite that isn't the target adds nothing once the hunt is over", () => {
  const q = quest(100);
  q.goals([SMALL]);
  const m = q.monster(0);
  q.frame();
  q.cpu.setU8(QUEST, OVER);
  q.cpu.setU16(m + 0x2e4, 0);
  q.frame();
  q.frame();
  assert.deepEqual(pays(q), [ZENNY, PENALTY]);
});

test("the pact is told of the elites still to pay, until they do or the quest is left", () => {
  const q = quest(100);
  const owed = () => q.cpu.call(q.g.symbol("rf_elite_owed"), []);
  q.goals([CALM]);
  const slain = q.monster(0);
  q.monster(1);
  q.monster(2, CALM);
  q.frame();
  assert.equal(owed(), 2, "the target has paid");
  q.cpu.setU16(slain + 0x2e4, 0);
  q.frame();
  assert.equal(owed(), 1);
  q.village();
  assert.equal(owed(), 0);
});

test("an elite slain after Fortune doubled the rare rewards raises the quest's own, for Fortune to double again", () => {
  const q = quest(100, { fortune: true });
  const unraised = () =>
    CHANCES.map((_, k) => q.cpu.call(q.g.symbol("rf_elite_unraised"), [FILE + 0x300 + k * 6]));
  q.goals([SMALL]);
  const m = q.monster(0);
  q.frame();
  assert.deepEqual(unraised(), CHANCES);
  // As perks-fortune.c has them: the least doubled, and back when it's asked.
  const least = FILE + 0x300 + 4 * 6;
  q.cpu.setU16(least, 4);
  const seen: number[] = [];
  q.cpu.native.set(FORTUNE_AGAIN, () => (seen.push(q.cpu.u16(least)), q.cpu.setU16(least, 2), 0));
  q.cpu.setU16(m + 0x2e4, 0);
  q.frame();
  assert.deepEqual(seen, [4], "off before they rise, not after");
  assert.deepEqual(q.chances(), [40, 30, 20, 12, 3]);
  assert.deepEqual(unraised(), CHANCES, "by which Fortune tells the rare ones");
  q.cpu.setU16(0x09f00d00, 77);
  assert.equal(q.cpu.call(q.g.symbol("rf_elite_unraised"), [0x09f00d00]), 77, "another list's");
});

test("an elder dragon to drive off pays though it's never downed, as does an emergency's second monster", () => {
  const elder = quest(100);
  elder.goals([LARGE]);
  elder.cpu.setU32(FILE + 0x6c, 0x18004);
  elder.monster(0);
  elder.frame();
  assert.deepEqual(pays(elder), [ZENNY * 1.5, PENALTY * 1.5]);
  const second = quest(100);
  second.goals([SMALL]);
  second.monster(1, SMALL);
  second.monster(0);
  second.frame();
  assert.deepEqual(pays(second), [ZENNY, PENALTY], "the first hunt's isn't its target");
  second.setEmergency(true);
  second.monster(3, CALM);
  second.frame();
  assert.deepEqual(pays(second), [ZENNY, PENALTY], "another that comes late isn't either");
  second.monster(2);
  second.frame();
  assert.deepEqual(pays(second), [ZENNY * 1.5, PENALTY * 1.5]);
});

test("an elite's rise is on the quest's own chances where Fortune had doubled them before it came", () => {
  const q = quest(100, { fortune: true });
  const least = FILE + 0x300 + 4 * 6;
  q.cpu.setU16(least, 4);
  q.cpu.native.set(FORTUNE_AGAIN, () => (q.cpu.setU16(least, 2), 0));
  q.monster(0);
  q.frame();
  assert.deepEqual(q.chances(), [40, 30, 20, 12, 3]);
});

test("a quest without an elite pays its own zenny", () => {
  const q = quest(0);
  q.monster(0);
  q.frame();
  assert.deepEqual(pays(q), [ZENNY, PENALTY]);
});

test("an elite of a later wave leaves as many faints as there were", () => {
  // Penalties a third of the reward, rounded up as the game's are, a whole reward, and more than fits 32 bits multiplied.
  for (const [reward, penalty] of [
    [3000, 1000],
    [20_000, 6700],
    [1000, 334],
    [500, 500],
    [800_000, 266_700],
  ] as const) {
    const faints = Math.ceil(reward / penalty);
    for (let before = 0; before < faints; before++) {
      const q = quest(100);
      q.frame();
      const left = reward - before * penalty;
      q.cpu.setU32(FILE + 0x54, reward);
      q.cpu.setU32(QUEST + 0x14, left);
      q.cpu.setU32(QUEST + 0x18, penalty);
      q.village();
      q.monster(0);
      q.frame();
      const [now, cut] = pays(q) as [number, number];
      assert.equal(now, Math.min(999_999, left + reward / 2));
      assert.equal(Math.ceil(now / cut), faints - before, `${reward}z, ${before} faints before`);
    }
  }
});

test("an emergency's second hunt starts without the first's elites' zenny, and pays for its own", () => {
  for (const pact of [0, 1200]) {
    for (let faints = 0; faints < 3; faints++) {
      const q = quest(100);
      const first = q.monster(0);
      q.frame();
      const add = (zenny: number, penalty: number) => {
        const [paid, cut] = pays(q) as [number, number];
        q.cpu.setU32(QUEST + 0x14, paid + zenny);
        q.cpu.setU32(QUEST + 0x18, cut + penalty);
      };
      // A pact's zenny, sealed after the elite came, stays in force.
      if (pact) add(pact, pact / 3);
      q.frame();
      for (let k = 0; k < faints; k++) {
        add(-q.cpu.u32(QUEST + 0x18), 0);
        q.frame();
      }
      q.cpu.setU16(first + 0x2e4, 0);
      q.frame();
      const stake = pays(q);
      assert.deepEqual(stake[0], ((ZENNY * 1.5 + pact) * (3 - faints)) / 3);
      // A speed bonus as the first hunt ends, then emergency.c puts back what was there and opens it again.
      q.cpu.setU8(QUEST, OVER);
      add(777, 0);
      q.frame();
      add(-777, 0);
      q.cpu.setU8(QUEST, 0);
      q.cpu.setU32(FILE + 0x54, ZENNY);
      q.cpu.setU32(FILE + 0x3c, POINTS);
      q.setEmergency(true);
      q.frame();
      const own = ((ZENNY + pact) * (3 - faints)) / 3;
      const which = `${pact}z pact, ${faints} faints`;
      assert.ok(Math.abs(pays(q)[0]! - own) <= 1, `${which}: ${pays(q)[0]}z, not ${own}z`);
      assert.equal(Math.ceil(pays(q)[0]! / pays(q)[1]!), 3 - faints, which);
      q.frame();
      q.monster(1);
      q.frame();
      q.frame();
      assert.ok(Math.abs(pays(q)[0]! - own - ZENNY / 2) <= 1, `${which}, its own elite`);
      assert.equal(Math.ceil(pays(q)[0]! / pays(q)[1]!), 3 - faints, which);
    }
  }
});

/** The first hunt's elite in, `during` it, its end with `after`, and an emergency's second hunt from what was there before that. */
function reopened(
  during: (q: ReturnType<typeof quest>) => void,
  after: (q: ReturnType<typeof quest>) => void,
) {
  const q = quest(100);
  q.monster(0);
  q.frame();
  during(q);
  const bare = pays(q) as [number, number];
  q.cpu.setU8(QUEST, OVER);
  q.frame();
  after(q);
  q.frame();
  q.cpu.setU8(QUEST, 0);
  q.cpu.setU32(QUEST + 0x14, bare[0]);
  q.cpu.setU32(QUEST + 0x18, bare[1]);
  q.setEmergency(true);
  q.frame();
  return pays(q);
}
const addZenny = ({ cpu }: ReturnType<typeof quest>, add: number) =>
  cpu.setU32(QUEST + 0x14, cpu.u32(QUEST + 0x14) + add);

test("Guild Insurance's zenny as the first hunt ends, off again as the second starts, isn't a faint", () => {
  const faint = (q: ReturnType<typeof quest>) => {
    addZenny(q, -PENALTY * 1.5);
    q.frame();
  };
  assert.deepEqual(
    reopened(faint, (q) => addZenny(q, PENALTY * 1.5)),
    [ZENNY - PENALTY, PENALTY],
  );
});

test("an elite that comes once the hunt is over adds nothing to it, nor takes from the second hunt", () => {
  const late = (q: ReturnType<typeof quest>) => {
    const file = () => [FILE + 0x3c, FILE + 0x54, FILE + 0x200].map((at) => q.cpu.u32(at)); // points, zenny, draws
    const before = [pays(q), file()];
    q.monster(1);
    q.frame();
    assert.deepEqual([pays(q), file()], before);
  };
  assert.deepEqual(
    reopened(() => {}, late),
    [ZENNY, PENALTY],
  );
});

test("Connections' tenth is on the elites' zenny too: one there, one yet to come, and off a second hunt with it", () => {
  for (const early of [true, false]) {
    const q = quest(100);
    if (early) {
      q.monster(0);
      q.frame();
    }
    // As perks-starter.c's st_start() does.
    const [was, cut] = pays(q) as [number, number];
    q.cpu.setU32(QUEST + 0x14, was + was / 10);
    q.cpu.setU32(QUEST + 0x18, cut + cut / 10);
    q.cpu.call(q.g.symbol("rf_elite_zenny_raised"), [was, was + was / 10]);
    q.frame();
    q.monster(1);
    q.frame();
    const elites = early ? 2 : 1;
    assert.deepEqual(
      pays(q),
      [1.1, 1.1].map((x, k) => Math.round([ZENNY, PENALTY][k]! * x * (1 + elites / 2))),
    );
    q.setEmergency(true);
    q.frame();
    assert.deepEqual(pays(q), [ZENNY + ZENNY / 10, PENALTY + PENALTY / 10], "the second hunt's");
    q.monster(2);
    q.frame();
    assert.deepEqual(pays(q), [ZENNY * 1.65, PENALTY * 1.65], "and its own elite's");
  }
});

test("a jackpot that goes takes none of the elites' zenny, with a faint in its frame or not", () => {
  for (const faint of [0, 1]) {
    // A jackpot as big as a faint's penalty with it, which could pass for one.
    const jackpot = (ZENNY * 1.5) / 2;
    const lost = (q: ReturnType<typeof quest>) => {
      addZenny(q, jackpot);
      q.cpu.setU32(QUEST + 0x18, PENALTY * 1.5 + jackpot / 3);
      q.frame();
      // As pact-keep.c's lose_jackpot() does, before the elites' frame.
      if (faint) addZenny(q, -(PENALTY * 1.5 + jackpot / 3));
      const was = q.cpu.u32(QUEST + 0x14);
      q.cpu.setU32(QUEST + 0x14, ZENNY * 1.5 - faint * PENALTY * 1.5);
      q.cpu.setU32(QUEST + 0x18, PENALTY * 1.5);
      q.cpu.call(q.g.symbol("rf_elite_zenny_moved"), [was]);
      q.frame();
    };
    assert.deepEqual(
      reopened(lost, () => {}),
      [ZENNY - faint * PENALTY, PENALTY],
      `${faint} faints`,
    );
  }
});

test("an elite's zenny stops at six digits, and brings nothing back to a quest that pays none", () => {
  const q = quest(100);
  q.cpu.setU32(QUEST + 0x14, 999_000);
  q.cpu.setU32(QUEST + 0x18, 333_000);
  q.monster(0);
  q.frame();
  const [most, cut] = pays(q) as [number, number];
  assert.equal(most, 999_999);
  assert.equal(Math.ceil(most / cut), 3, "still three faints");
  q.monster(1);
  q.frame();
  assert.deepEqual(pays(q), [most, cut]);
  const none = quest(100);
  none.cpu.setU32(QUEST + 0x14, 0);
  none.monster(0);
  none.frame();
  assert.deepEqual(pays(none), [0, PENALTY]);
});

test("the pact, the perks and hunt rejoin are told of an elite's zenny, which isn't a faint", () => {
  const q = quest(100, { told: true });
  const said: [string, number, number][] = [];
  const say = (who: string) => () => (said.push([who, q.cpu.reg[4]! | 0, q.cpu.reg[5]! | 0]), 0);
  q.cpu.native.set(RAISED, say("pact"));
  q.cpu.native.set(CUT, say("perks"));
  const rejoin: number[] = [];
  q.cpu.native.set(REJOIN, () => (rejoin.push(q.cpu.reg[4]! | 0), 0));
  q.monster(0);
  q.frame();
  assert.deepEqual(rejoin, [ZENNY]);
  assert.deepEqual(said, [
    ["pact", ZENNY, ZENNY * 1.5],
    ["perks", -ZENNY / 2, -PENALTY / 2],
  ]);
});

test("the endless hunts, which keep a bank of their own in the quest's zenny, have no elites", () => {
  const data = fileURLToPath(new URL("../../../data", import.meta.url));
  const ids = new Set(
    ["village", "guild", "event", "challenge"].flatMap((board) =>
      readData<{ quests: { id: number }[] }>(data, `quests/${board}.json`).quests.map((q) => q.id),
    ),
  );
  assert.ok(ids.size > 300);
  for (const { id } of ENDLESS_QUESTS) {
    assert.ok(!ids.has(id), `${id} is one of the disc's`);
    // Not in the table, which is made from the disc's: no elite, at any chance.
    const q = quest(100);
    q.cpu.setU16(FILE + 0x64, id);
    q.monster(0);
    q.frame();
    assert.deepEqual(pays(q), [ZENNY, PENALTY]);
  }
});

test("the reward screen is told which of the main table's draws the elites added", () => {
  const q = quest(100, { rewardColors: true });
  const told: number[] = [];
  q.cpu.native.set(q.g.symbol("rf_reward_elite_draws"), (cpu) => (told.push(cpu.reg[4]! >>> 0), 0));
  q.monster(0);
  q.frame();
  // A new quest says none, then the elite's draw is the table's sixth (after its own 5).
  assert.deepEqual(told, [0, 1 << DRAWS]);
  // Say the Hunter's Pact is sealed now, with 2 more draws: the next elite's is the eighth.
  q.cpu.setU8(FILE + 0x203, DRAWS + 3);
  q.monster(1);
  q.frame();
  assert.deepEqual(told.at(-1), (1 << DRAWS) | (1 << (DRAWS + 3)));
  // A full table (9 draws) takes no more, so none is marked.
  q.cpu.setU8(FILE + 0x203, 9);
  q.monster(2);
  q.frame();
  assert.equal(q.draws(), 9);
  assert.deepEqual(told.at(-1), (1 << DRAWS) | (1 << (DRAWS + 3)));
  // A new quest starts afresh.
  const before = told.length;
  q.task("lobby_task");
  q.frame();
  q.task("game_task");
  q.load();
  q.monster(0, CALM);
  q.frame();
  // (Its monsters, still in their slots, roll again: the first one's draw is the sixth again.)
  assert.deepEqual(told.slice(before, before + 2), [0, 1 << DRAWS]);
});

test("draws the pact takes back: the elites' move down, and one that had no room goes in", () => {
  const q = quest(100, { rewardColors: true });
  const told: number[] = [];
  q.cpu.native.set(q.g.symbol("rf_reward_elite_draws"), (cpu) => (told.push(cpu.reg[4]! >>> 0), 0));
  // The table's own 5, the pact's 3, an elite's (the ninth), and a second elite's that doesn't fit.
  q.frame();
  q.cpu.setU8(FILE + 0x203, DRAWS + 3);
  q.monster(0);
  q.frame();
  q.monster(1);
  q.frame();
  assert.equal(q.draws(), 9);
  assert.equal(told.at(-1), 1 << (DRAWS + 3));
  // As the pact's undraw() does.
  q.cpu.setU8(FILE + 0x203, 9 - 3);
  q.cpu.call(q.g.symbol("rf_elite_undrawn"), [DRAWS, 3]);
  assert.equal(q.draws(), DRAWS + 2);
  assert.equal(told.at(-1), 0b11 << DRAWS);
});

test("an arena quest's elites mark no draws, as its roll doesn't read the byte", () => {
  const q = quest(100, { rewardColors: true });
  const told: number[] = [];
  q.cpu.native.set(q.g.symbol("rf_reward_elite_draws"), (cpu) => (told.push(cpu.reg[4]! >>> 0), 0));
  q.cpu.setU32(FILE + 0x7c, 0x400);
  q.monster(0);
  q.frame();
  assert.equal(q.draws(), DRAWS + 1);
  assert.deepEqual(told, [0, 0]);
});

test("elites add to zenny and points, keeping what another feature added", () => {
  const q = quest(100);
  q.monster(0);
  q.frame();
  assert.equal(q.cpu.u32(FILE + 0x3c), POINTS * 1.5);
  // Say the Hunter's Pact is sealed now: 500 more points, 1000 more zenny.
  q.cpu.setU32(FILE + 0x3c, POINTS * 1.5 + 500);
  q.cpu.setU32(FILE + 0x54, ZENNY * 1.5 + 1000);
  q.monster(1);
  q.frame();
  assert.equal(q.cpu.u32(FILE + 0x3c), POINTS * 2 + 500);
  assert.equal(q.cpu.u32(FILE + 0x54), ZENNY * 2 + 1000);
});

test("at 0% nothing changes, and small monsters never roll", () => {
  const q = quest(0);
  const m = q.monster(0);
  const small = q.monster(1, SMALL, 50, 50);
  const before = [q.cpu.bytes(m, 0x800), q.cpu.bytes(small, 0x800), q.cpu.bytes(FILE, 0x400)];
  q.frame();
  assert.deepEqual(
    [q.cpu.bytes(m, 0x800), q.cpu.bytes(small, 0x800), q.cpu.bytes(FILE, 0x400)],
    before,
  );
  const always = quest(100);
  const tiny = always.monster(0, SMALL, 50, 50);
  always.frame();
  assert.equal(always.cpu.u16(tiny + 0x41e), 50);
});

test("a monster without rage gets the rest", () => {
  const q = quest(100);
  const m = q.monster(0, CALM);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x41e), 720);
  assert.equal(q.cpu.u16(m + 0x570), 0);
});

test("each monster rolls once a quest; a new quest or a new monster in its place rolls again", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.frame();
  q.frame();
  assert.equal(q.cpu.u32(FILE + 0x54), ZENNY * 1.5, "paid once");
  // Dead: no more boosts. Then the struct is used for another monster.
  q.cpu.setU16(m + 0x2e4, 0);
  q.frame();
  q.monster(0);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x41e), 720);

  // A new quest from the same file, still as the blob left it: put back, then paid again once.
  q.monster(0);
  q.clock(100000);
  q.frame();
  assert.equal(q.cpu.u32(FILE + 0x54), ZENNY * 1.5);
  assert.equal(q.draws(), DRAWS + 1);
  assert.deepEqual(q.chances(), [40, 30, 20, 12, 3]);
  // A new quest read afresh.
  q.load(120000);
  q.monster(0);
  q.frame();
  assert.equal(q.cpu.u32(FILE + 0x54), ZENNY * 1.5);
});

test("a shorter quest after the village is a new quest too", () => {
  const q = quest(100);
  q.monster(0);
  q.frame();
  // Back to the village (lobby_task where game_task was), then a quest with less time.
  q.task("lobby_task");
  q.frame();
  q.task("game_task");
  q.clock(5000);
  q.monster(0);
  q.frame();
  assert.equal(q.cpu.u32(FILE + 0x54), ZENNY * 1.5, "put back, then paid once");
  assert.equal(q.draws(), DRAWS + 1);
});

test("an emergency's clock going up isn't a new quest, so a boosted monster isn't scaled twice", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x41e), 720);
  // The same clock isn't a new quest.
  q.clock(q.cpu.u32(QUEST + 0x10) + 1);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x41e), 720, "an unchanged clock starts no quest");
  // An emergency's second hunt puts the clock up: the elite's +50% holds, not another.
  q.setEmergency(true);
  q.clock(100000);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x41e), 720, "not scaled a second time");
  assert.equal(q.cpu.u16(m + 0x2e4), 720);
  // Even a later clock jump while it lasts.
  q.clock(200000);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x41e), 720);
  // Without an emergency, a clock jump is a new quest again.
  q.setEmergency(false);
  q.clock(300000);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x41e), 1080, "a new quest scales the 720 it has");
  assert.equal(q.cpu.u16(m + 0x2e4), 1080);
});

test("without the Emergency extern, a clock jump is a new quest", () => {
  const q = quest(100, { emergency: false });
  const m = q.monster(0);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x41e), 720);
  q.clock(100000);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x41e), 1080);
});

test("an emergency's first frame starts the quest's elites and bonuses over, and later frames don't", () => {
  const q = quest(100, { rewardColors: true });
  q.monster(0);
  const told: number[] = [];
  q.cpu.native.set(q.g.symbol("rf_reward_elite_draws"), (cpu) => (told.push(cpu.reg[4]! >>> 0), 0));
  q.frame();
  assert.equal(q.cpu.u32(FILE + 0x54), ZENNY * 1.5);
  assert.equal(q.cpu.u32(FILE + 0x3c), POINTS * 1.5);
  assert.equal(q.draws(), DRAWS + 1);
  assert.deepEqual(q.chances(), [40, 30, 20, 12, 3]);
  assert.deepEqual(told, [0, 1 << DRAWS]);

  // The second hunt starts: emergency.c has put the file back to what it is then, and the clock up.
  q.setEmergency(true);
  q.cpu.setU32(FILE + 0x54, ZENNY + 1000);
  q.cpu.setU32(FILE + 0x3c, POINTS + 100);
  q.cpu.setU8(FILE + 0x203, DRAWS);
  CHANCES.forEach((c, k) => q.cpu.setU16(FILE + 0x300 + k * 6, c));
  q.clock(100000);
  told.length = 0;
  q.frame();
  assert.deepEqual(told, [0], "the draw marks start over at none");
  assert.equal(q.cpu.u32(FILE + 0x54), ZENNY + 1000, "the file as it is then is kept");
  assert.equal(q.cpu.u32(FILE + 0x3c), POINTS + 100);
  assert.equal(q.draws(), DRAWS);
  assert.deepEqual(q.chances(), CHANCES);

  // The second hunt's elite: its reward adds to the file's values as they are then, once.
  q.monster(0);
  told.length = 0;
  q.frame();
  assert.equal(q.cpu.u32(FILE + 0x54), (ZENNY + 1000) * 1.5);
  assert.equal(q.cpu.u32(FILE + 0x3c), (POINTS + 100) * 1.5);
  assert.equal(q.draws(), DRAWS + 1);
  assert.deepEqual(q.chances(), [40, 30, 20, 12, 3], "the first elite's rares rise again");
  assert.deepEqual(told, [1 << DRAWS]);

  // Later frames with it still on, even as the clock goes up, don't start over.
  q.clock(200000);
  told.length = 0;
  q.frame();
  assert.deepEqual(told, [], "not told the draws are cleared again");
  assert.equal(q.cpu.u32(FILE + 0x54), (ZENNY + 1000) * 1.5);
  assert.equal(q.cpu.u32(FILE + 0x3c), (POINTS + 100) * 1.5);
  assert.equal(q.draws(), DRAWS + 1);

  // Emergency off: frames with the clock running don't start over, then on again does.
  q.setEmergency(false);
  q.frame();
  told.length = 0;
  q.frame();
  assert.deepEqual(told, [], "off and the clock falling is no new quest");
  q.setEmergency(true);
  q.frame();
  assert.deepEqual(told, [0], "on again, the draw marks start over");
  assert.equal(q.cpu.u32(FILE + 0x54), ZENNY + 1000, "the second hunt's reward is put back");
  assert.equal(q.cpu.u32(FILE + 0x3c), POINTS + 100);
  assert.equal(q.draws(), DRAWS);
  assert.deepEqual(q.chances(), CHANCES);
});

test("an elite's reward makes the quest loader read its file again", () => {
  const q = quest(100);
  q.monster(0);
  q.cpu.setU16(QUEST + 0x714, 0x1234);
  q.frame();
  assert.equal(q.cpu.u16(QUEST + 0x714), 0xffff);
});

test("a quest without an elite leaves the quest loader's loaded file alone", () => {
  const q = quest(0);
  q.monster(0);
  q.cpu.setU16(QUEST + 0x714, 0x1234);
  q.frame();
  assert.equal(q.cpu.u16(QUEST + 0x714), 0x1234);
});

test("a monster rolls once it's set up", () => {
  const q = quest(100);
  const m = q.monster(0, LARGE, 0, 0);
  q.frame();
  assert.equal(q.cpu.u32(FILE + 0x54), ZENNY, "nothing yet");
  q.cpu.setU16(m + 0x2e4, 480);
  q.cpu.setU16(m + 0x41e, 480);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x41e), 720);
  assert.equal(q.cpu.u32(FILE + 0x54), ZENNY * 1.5);
});

test("about the chance's share of monsters are elites", () => {
  const q = quest(12);
  let elites = 0;
  const runs = 300;
  for (let k = 0; k < runs; k++) {
    q.village(); // each quest in a round of its own
    q.clock(200000 + k * 10);
    const m = q.monster(k % 20);
    q.frame();
    if (q.cpu.u16(m + 0x41e) === 720) elites++;
  }
  assert.ok(elites > runs * 0.07 && elites < runs * 0.17, `${elites} of ${runs}`);
});

const HIGH_RANK = { rank: 2, id: 2101, stars: 7 };

/** How many of `runs` monsters roll elite at `chance`% in a quest with this header. */
function eliteShare(
  chance: number,
  header: { rank: number; id: number; stars: number },
  runs: number,
) {
  const q = quest(chance);
  let elites = 0;
  for (let k = 0; k < runs; k++) {
    q.village();
    q.clock(200000 + k * 10);
    q.header(header);
    const m = q.monster(k % 20);
    q.frame();
    if (q.cpu.u16(m + 0x41e) === 720) elites++;
  }
  return elites;
}

test("a quest with an elite has a faint purple band behind its name on the quest card", () => {
  const q = quest(100);
  assert.deepEqual(q.card(2101), [[TOWN_HUD, 236, 59, 232, 20, 0xb8, 0x38, 0xd8, 0x28]]);
  // Quests that can't have one: not in the table, and the Village's 1★.
  assert.deepEqual(q.card(4242), []);
  assert.deepEqual(q.card(10001), []);
  assert.deepEqual(quest(0).card(2101), []);
});

test("the card and the hunt agree, and both hold until a quest ends or the hunter sleeps", () => {
  const q = quest(50);
  const seen = { elite: 0, plain: 0 };
  for (let round = 0; round < 40; round++) {
    const shown = q.card(ONE_MONSTER.id).length > 0;
    assert.equal(q.card(ONE_MONSTER.id).length > 0, shown, "the card holds");
    q.clock(200000 + round * 10);
    q.header(ONE_MONSTER);
    const m = q.monster(0);
    q.frame();
    const elite = q.cpu.u16(m + 0x41e) === 720;
    assert.equal(elite, shown, `round ${round}: the card said ${shown}`);
    seen[elite ? "elite" : "plain"]++;
    assert.equal(q.card(ONE_MONSTER.id).length > 0, shown, "and says the same during it");
    q.village();
  }
  assert.ok(seen.elite > 5 && seen.plain > 5, JSON.stringify(seen));

  // Sleeping moves the round on as well.
  const shown = Array.from({ length: 20 }, () => (q.rested(), q.card(ONE_MONSTER.id).length));
  assert.equal(new Set(shown).size, 2, "sleeping rolls the board anew");
});

test("the roll is the same on discs whose quest files have their records elsewhere", () => {
  const discs = [quest(50), quest(50, { table: eliteTable(0x4c4) })];
  const seen = new Set<string>();
  for (let round = 1; round <= 40; round++) {
    const [one, other] = discs.map((q) => {
      q.cpu.setU32(ROUND, round);
      return [ONE_MONSTER.id, REPEATING.id].map((id) => q.card(id).length).join();
    });
    assert.equal(one, other, `round ${round}`);
    seen.add(one!);
  }
  assert.equal(seen.size, 4);
});

/** The save's round, which elites are rolled in. */
const ROUND = saved("elite_round");

/** A game online: what it says to the others, what it hears, and whose quest it's on. */
function party(chance = 50) {
  const q = quest(chance, { online: true });
  const { cpu } = q;
  cpu.setU32(ROUND, 1);
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  const said: number[] = [];
  const inbox: { from: Buffer; data: Buffer }[] = [];
  cpu.native.set(NET_EXTERNS_AT.rf_net_ether, () => (cpu.write(arg(0), MAC.own), 0));
  cpu.native.set(NET_EXTERNS_AT.rf_net_pdp_create, () => 5);
  cpu.native.set(NET_EXTERNS_AT.rf_net_pdp_delete, () => 0);
  cpu.native.set(NET_EXTERNS_AT.rf_net_pdp_send, () => {
    assert.deepEqual(cpu.bytes(arg(1), 6), Buffer.alloc(6, 0xff));
    assert.equal(arg(2), SHARED_PORT);
    const p = cpu.bytes(arg(3), cpu.reg[8]! >>> 0);
    assert.equal(p.length, 8);
    assert.equal(p.toString("latin1", 0, 4), "ELT1");
    said.push(p.readUInt32LE(4));
    return 0;
  });
  cpu.native.set(NET_EXTERNS_AT.rf_net_pdp_recv, () => {
    const next = inbox.shift();
    if (!next) return 0x80410709;
    cpu.write(arg(1), next.from);
    cpu.write(arg(3), next.data);
    cpu.setU32(cpu.reg[8]! >>> 0, next.data.length);
    return 0;
  });
  const online = (on: boolean) => {
    cpu.setU32(RNG + NET_EXTERNS_AT.rf_net_online, on ? 1 : 0);
    cpu.setU8(NET_EXTERNS_AT.rf_net_link, on ? 1 : 0);
    cpu.setU8(NET_EXTERNS_AT.rf_net_link + 5, on ? 4 : 0);
  };
  online(true);
  cpu.setU32(MEMBERS_GLOBAL, MEMBERS);
  // The hall: the host first, then this hunter.
  const member = (k: number) => MEMBERS + 0x57c + k * 0xc8;
  cpu.write(member(0), MAC.host);
  cpu.write(member(1), MAC.own);
  /** On `poster`'s quest, as the game keeps it from taking the quest on. */
  const takes = (poster: Buffer) => cpu.write(member(1) + 0xb8, poster);
  /** The last quest's party, in the manager's third list, was on `poster`'s. */
  const tookBefore = (poster: Buffer) => {
    cpu.write(MEMBERS + 0xbc0, MAC.own);
    cpu.write(MEMBERS + 0xbc0 + 0xb8, poster);
  };
  /** `from`'s disc says its round. */
  const hears = (from: Buffer, round: number, magic = "ELT1") => {
    const data = Buffer.alloc(8);
    data.write(magic, 0, "latin1");
    data.writeUInt32LE(round, 4);
    inbox.push({ from, data });
  };
  /** The village's frames, then a quest's first: whether its one monster is an elite. */
  let quests = 0;
  const plays = (before: () => void = () => {}) => {
    q.task("lobby_task");
    q.frame();
    before();
    q.frame();
    q.task("game_task");
    q.clock(200000 + quests++ * 10);
    q.header(ONE_MONSTER);
    const m = q.monster(0);
    q.frame();
    return cpu.u16(m + 0x41e) === 720;
  };
  let pages = 0;
  cpu.native.set(PAGE, () => {
    assert.equal(arg(0), BOARD);
    assert.equal(q.bands.length, 0, "the band goes on after the page");
    return pages++;
  });
  /** The Quest Board's page of quest `id`, which `poster` posted (null: none yet): the band's fills. */
  const page = (id: number, poster: Buffer | null) => {
    q.bands.length = 0;
    cpu.setU16(BOARD + 4, id);
    cpu.setU32(BOARD + 0x1c, poster ? BOARD_POSTER : 0);
    if (poster) cpu.write(BOARD_POSTER, poster);
    const drawn = pages;
    q.menuCall(PAGE, BOARD);
    assert.equal(pages, drawn + 1, "the game's page is drawn once");
    return [...q.bands];
  };
  return { ...q, said, takes, tookBefore, hears, plays, online, page };
}

/** Whether ONE_MONSTER's is an elite in rounds 1, 2, 3 and so on, as their own hunter's card says. */
function byRound(rounds: number): boolean[] {
  const q = quest(50);
  return Array.from({ length: rounds }, (_, k) => {
    q.cpu.setU32(ROUND, k + 1);
    return q.card(ONE_MONSTER.id).length > 0;
  });
}

test("online, a quest has the elites of the hunter who posted it, not each hunter's own", () => {
  const rounds = byRound(60);
  const q = party();
  q.takes(MAC.host);
  let apart = 0;
  for (let round = 30; round > 0; round--) {
    const elite = q.plays(() => {
      q.hears(MAC.other, round + 20);
      q.hears(MAC.host, round);
    });
    assert.equal(elite, rounds[round - 1], `the host's round ${round}`);
    if (rounds[round - 1] !== rounds[q.said.at(-1)! - 1]) apart++;
  }
  assert.ok(apart > 5, "this hunter's own rounds rolled otherwise");
});

test("the Quest Board's page of a posted quest has the card's band, in its poster's round", () => {
  const rounds = byRound(40);
  const own = quest(100).card(ONE_MONSTER.id);
  assert.equal(own.length, 1);
  const q = party();
  q.task("lobby_task");
  q.frame();
  assert.deepEqual(q.page(ONE_MONSTER.id, MAC.host), [], "the host hasn't been heard");
  let apart = 0;
  for (const [k, elite] of rounds.entries()) {
    q.hears(MAC.host, k + 1);
    q.hears(MAC.other, k + 2);
    q.frame();
    assert.deepEqual(q.page(ONE_MONSTER.id, MAC.host), elite ? own : [], `round ${k + 1}`);
    if (elite !== rounds[0]) apart++;
  }
  assert.ok(apart > 5, "this hunter's own round, 1, rolls otherwise");
  for (const round of [1, 2, 3, 4, 5, 6]) {
    q.cpu.setU32(ROUND, round);
    assert.deepEqual(q.page(ONE_MONSTER.id, MAC.own), q.card(ONE_MONSTER.id), "their own");
  }
  assert.deepEqual(q.page(ONE_MONSTER.id, null), [], "no poster");
  assert.deepEqual(q.page(9999, MAC.host), [], "a quest with no elites");
});

test("online, health another console sent before it scaled an elite is scaled as it's heard", () => {
  const start = (runs: number, said = true, poster = MAC.host) => {
    const q = party(100);
    q.takes(poster);
    q.task("lobby_task");
    if (said) q.hears(MAC.host, 5);
    q.frame();
    q.frame();
    q.task("game_task");
    q.clock(200000);
    q.header(ONE_MONSTER);
    const m = q.monster(0);
    q.cpu.setU8(m + 0x6db, runs);
    q.frame();
    const hears = (hp: number) => {
      q.cpu.setU16(m + 0x2e4, hp);
      q.frame();
      return q.cpu.u16(m + 0x2e4);
    };
    assert.equal(q.cpu.u16(m + 0x2e4), 720);
    return { q, m, hears };
  };
  const late = start(0);
  assert.equal(late.hears(480), 720);
  assert.equal(late.hears(480), 720, "each time, as the console may say it twice");
  // Once it's hurt, 480 is what's left of it.
  assert.equal(late.hears(700), 700);
  assert.equal(late.hears(480), 480);

  // It takes the monster over in the same frame; a hit to 480 after that is one.
  const taken = start(0);
  taken.q.cpu.setU8(taken.m + 0x6db, 1);
  assert.equal(taken.hears(480), 720);
  assert.equal(taken.hears(480), 480);

  // Heard scaled before it's scaled here, full or hurt, it's right as it is, then and after.
  for (const hp of [720, 650]) {
    const early = quest(100);
    const m = early.monster(0, LARGE, hp, 480);
    early.cpu.setU8(m + 0x6db, 0);
    early.frame();
    assert.deepEqual([early.cpu.u16(m + 0x2e4), early.cpu.u16(m + 0x41e)], [hp, 720]);
    early.frame();
    assert.equal(early.cpu.u16(m + 0x2e4), hp);
  }

  assert.equal(start(1).hears(480), 480, "the console that runs it knows best");
  assert.equal(start(0, false, MAC.own).hears(480), 720, "its poster's too, once another runs it");
  assert.equal(start(0, false).hears(480), 480, "it may be no elite there, on an older disc");
  // A pact's cut comes next: 480 is still from before both, and 720 from a console without the cut.
  const cut = start(0);
  const CUT = 0x09f00900;
  cut.q.cpu.native.set(CUT, () => (cut.q.cpu.setU16((cut.q.cpu.reg[6]! >>> 0) + 10, 20), 0));
  cut.q.cpu.call(cut.q.g.symbol("rf_add_booster"), [CUT]);
  cut.q.frame();
  assert.equal(cut.q.cpu.u16(cut.m + 0x2e4), 576);
  assert.equal(cut.hears(480), 576);
  assert.equal(cut.hears(720), 720);
  const old = start(0);
  for (let k = 0; k < 900; k++) old.q.frame();
  assert.equal(old.hears(480), 480, "and after 30 s it isn't late");
});

test("a quest rolls in this hunter's own round offline, when they posted it, and when its host's disc doesn't say", () => {
  const rounds = byRound(60);
  const cases: Record<string, (q: ReturnType<typeof party>) => void> = {
    "none taken": (q) => q.hears(MAC.host, 77),
    "their own": (q) => (q.takes(MAC.own), q.hears(MAC.host, 77)),
    "a silent host's": (q) => (q.takes(MAC.host), q.hears(MAC.other, 77)),
    "another feature's packet": (q) => (q.takes(MAC.host), q.hears(MAC.host, 77, "WAY1")),
    "their own, after the host's": (q) => {
      q.takes(MAC.own);
      q.tookBefore(MAC.host);
      q.hears(MAC.host, 77);
    },
    "a silent host's, after another's": (q) => {
      q.takes(MAC.host);
      q.tookBefore(MAC.other);
      q.hears(MAC.other, 77);
    },
    "no round": (q) => (q.takes(MAC.host), q.hears(MAC.host, 0)),
    offline: (q) => {
      q.takes(MAC.host);
      q.hears(MAC.host, 77);
      q.frame();
      q.online(false);
    },
  };
  for (const [name, set] of Object.entries(cases)) {
    const q = party();
    for (let k = 0; k < 12; k++) {
      const elite = q.plays(() => (q.online(true), q.frame(), set(q)));
      const own = q.said.at(-1)!;
      assert.equal(elite, rounds[own - 1], `${name}, round ${own}`);
    }
  }
});

test("a quest keeps its round to its end, though its host leaves for the next one", () => {
  const play = (leaves: boolean) => {
    const q = party();
    q.takes(MAC.host);
    q.task("lobby_task");
    q.hears(MAC.host, 9);
    q.frame();
    q.task("game_task");
    q.clock(200000);
    q.header(REPEATING);
    const m = q.monster(0);
    const elites: boolean[] = [];
    for (let left = REPEATS; left > 0; left--) {
      elites.push(comeBack(q, m, left));
      if (leaves) q.hears(MAC.host, 10 + left);
      q.cpu.setU16(m + 0x2e4, 0);
      q.frame();
    }
    return elites;
  };
  const stays = play(false);
  assert.equal(new Set(stays).size, 2);
  assert.deepEqual(play(true), stays);
});

test("a quest's round is the one it started in, for a monster that comes late or once the clock goes up", () => {
  const rounds = byRound(60);
  let apart = 0;
  for (let round = 1; round < 30; round++) {
    const q = party();
    q.takes(MAC.host);
    q.task("lobby_task");
    q.hears(MAC.host, round);
    q.frame();
    q.task("game_task");
    q.clock(200000);
    q.header(ONE_MONSTER);
    q.frame();
    // The host is out of it, and in the next round, before the first large monster is there.
    q.hears(MAC.host, round + 1);
    q.frame();
    const m = q.monster(0);
    q.frame();
    const elite = () => q.cpu.u16(m + 0x41e) === 720;
    assert.equal(elite(), rounds[round - 1], `round ${round}`);
    if (rounds[round - 1] !== rounds[round]) apart++;
    q.clock(300000);
    q.cpu.setU16(m + 0x2e4, 480);
    q.cpu.setU16(m + 0x41e, 480);
    q.frame();
    assert.equal(elite(), rounds[round - 1], `round ${round}, the clock up`);
  }
  assert.ok(apart > 5);
});

test("a host first heard as the quest loads is waited for until its first monster, and not past it", () => {
  const rounds = byRound(60);
  let apart = 0;
  for (let round = 1; round < 30; round++) {
    const q = party();
    if (round % 2) q.takes(MAC.host);
    else q.online(false);
    q.frame(); // game_task is there, the host not heard yet, or the game's net not back
    q.online(true);
    q.takes(MAC.host);
    q.clock(200000);
    q.header(ONE_MONSTER);
    q.hears(MAC.host, round);
    let m = q.monster(0);
    q.frame();
    const elite = () => q.cpu.u16(m + 0x41e) === 720;
    assert.equal(elite(), rounds[round - 1], `heard in time, round ${round}`);

    const late = party();
    late.takes(MAC.host);
    late.cpu.setU32(ROUND, 30);
    late.header(REPEATING);
    const first = late.monster(0);
    const seen = [comeBack(late, first, 2)];
    late.hears(MAC.host, round);
    late.cpu.setU16(first + 0x2e4, 0);
    late.frame();
    seen.push(comeBack(late, first, 1));
    const own = party();
    own.takes(MAC.own);
    own.cpu.setU32(ROUND, 30);
    own.header(REPEATING);
    m = own.monster(0);
    const alone = [comeBack(own, m, 2)];
    own.cpu.setU16(m + 0x2e4, 0);
    own.frame();
    alone.push(comeBack(own, m, 1));
    assert.deepEqual(seen, alone, `heard too late, round ${round}`);
    if (rounds[round - 1] !== rounds[0]) apart++;
  }
  assert.ok(apart > 5);
});

test("a host not heard for 30 s, as one back on an older disc, is forgotten", () => {
  const rounds = byRound(60);
  for (const [frames, known] of [
    [600, true],
    [950, false],
  ] as const) {
    let apart = 0;
    for (let round = 2; round < 30; round++) {
      const q = party();
      q.takes(MAC.host);
      const elite = q.plays(() => {
        q.hears(MAC.host, round);
        for (let k = 0; k < frames; k++) q.frame();
      });
      const own = q.said.at(-1)!;
      assert.equal(elite, rounds[(known ? round : own) - 1], `round ${round}, ${frames} frames on`);
      if (rounds[round - 1] !== rounds[own - 1]) apart++;
    }
    assert.ok(apart > 5);
  }
});

test("a host still in the hall is remembered, however many hunters have come and gone", () => {
  const rounds = byRound(60);
  for (let round = 1; round < 20; round++) {
    const q = party();
    q.takes(MAC.host);
    const elite = q.plays(() => {
      for (let k = 0; k < round; k++) {
        q.hears(MAC.host, round);
        q.hears(Buffer.from([0, 1, 1, 1, 1, k]), 77);
        q.frame();
      }
      q.hears(Buffer.from([0, 1, 1, 1, 2, 0]), 77);
    });
    assert.equal(elite, rounds[round - 1], `round ${round}`);
  }
});

test("online, a disc says its round at once, when it changes and every 2 s, and nothing offline", () => {
  const q = party();
  q.frame();
  assert.deepEqual(q.said, [1]);
  for (let k = 0; k < 59; k++) q.frame();
  assert.deepEqual(q.said, [1]);
  q.frame();
  assert.deepEqual(q.said, [1, 1]);
  q.village();
  q.frame();
  assert.equal(q.said.at(-1), 2);
  const before = q.said.length;
  q.online(false);
  for (let k = 0; k < 130; k++) q.frame();
  assert.equal(q.said.length, before);
});

/** Slot 0's monster after `left` more of its record: set up in the last one's body, as the game does. */
function comeBack(q: ReturnType<typeof quest>, m: number, left: number, max = 480) {
  q.cpu.setU8(FILE + recordOf(0) + 4, left);
  q.cpu.setU16(FILE + recordOf(0) + 0x2e, 2);
  q.cpu.setU16(m + 0x2e4, max);
  q.cpu.setU16(m + 0x41e, max);
  q.cpu.setU32(m + 0x270, f32(1.0));
  q.cpu.setU32(m + 0x380, f32(1.0));
  q.frame();
  return q.cpu.u16(m + 0x41e) > max;
}

test("each monster of a record that brings it back rolls on its own, slain or captured, and the card tells of the first", () => {
  const q = quest(12);
  const seen = { shown: 0, unannounced: 0, none: 0 };
  for (let round = 0; round < 60; round++) {
    const shown = q.card(REPEATING.id).length > 0;
    q.clock(200000 + round * 1000);
    q.header(REPEATING);
    const m = q.monster(0);
    const elites: boolean[] = [];
    for (let left = REPEATS; left > 0; left--) {
      elites.push(comeBack(q, m, left));
      if (left % 2) q.capture(m);
      else q.cpu.setU16(m + 0x2e4, 0);
      q.frame();
    }
    assert.equal(elites[0], shown, `round ${round}: ${elites}`);
    seen[shown ? "shown" : elites.includes(true) ? "unannounced" : "none"]++;
    assert.ok(elites.includes(false), "never all of them");
    q.village();
  }
  assert.ok(seen.shown > 1 && seen.unannounced > 20 && seen.none > 5, JSON.stringify(seen));
});

test("a captured monster's successor is a new one, though its health is the same", () => {
  // Two in a row that aren't elites, then one that is: only told apart by the capture.
  const q = quest(12);
  let found = 0;
  for (let round = 0; round < 200 && !found; round++) {
    q.clock(200000 + round * 1000);
    q.header(REPEATING);
    const m = q.monster(0);
    if (!comeBack(q, m, 2)) {
      q.capture(m);
      q.frame();
      q.frame();
      if (comeBack(q, m, 1)) found++;
    }
    q.village();
  }
  assert.equal(found, 1);
});

test("an elite that comes back in the same body is as the first, and one that isn't is as the game has it", () => {
  const q = quest(100);
  q.header(REPEATING);
  const m = q.monster(0);
  const colours = () => [0, 1, 2, 4, 5, 6].map((c) => q.cpu.u8(m + 0x830 + 11 * 16 + c));
  const greenest: number[] = [];
  for (let left = 5; left > 0; left--) {
    assert.ok(comeBack(q, m, left));
    assert.equal(q.cpu.u16(m + 0x570), 180, "its fuse is no shorter");
    const greens: number[] = [];
    for (let k = 0; k < 150; k++) {
      q.frame();
      greens.push(colours()[1]!);
    }
    greenest.push(Math.min(...greens));
    q.cpu.setU16(m + 0x2e4, 0);
    q.frame();
  }
  assert.equal(new Set(greenest).size, 1, `greens ${greenest}`);
  // A record the table hasn't got: never an elite, so the game's own colours again.
  q.header({ rank: 2, id: 4242, stars: 7 });
  assert.ok(!comeBack(q, m, 1));
  assert.deepEqual(colours(), [0xfe, 0xff, 0xff, 0x7f, 0x7f, 0x7f]);
  assert.equal(q.cpu.u16(m + 0x570), 300, "and it takes as much to enrage");
});

test("the tint left on a body isn't taken off another species set up in it", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.frame();
  const tinted = [...q.cpu.bytes(m + 0x830, 7)];
  q.cpu.setU16(m + 0x2e4, 0);
  q.frame();
  q.header({ rank: 2, id: 4242, stars: 7 });
  q.cpu.setU8(m + 0x1e8, CALM);
  comeBack(q, m, 1);
  assert.deepEqual([...q.cpu.bytes(m + 0x830, 7)], tinted);
});

test("a large monster whose record isn't the quest's in the table is never an elite", () => {
  const q = quest(100);
  q.header(ONE_MONSTER);
  q.clock(300000);
  const other = q.monster(1);
  q.frame();
  assert.equal(q.cpu.u16(other + 0x41e), 480);
  q.village();
  q.header({ rank: 2, id: 4242, stars: 7 });
  q.clock(400000);
  const m = q.monster(0);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x41e), 480);
});

test("the Training School's quests are left out of the elites' table", () => {
  const load = (questId: number) => {
    const payload = buildQuestPayload({ ...FIXTURE_QUESTS[0]!, questId });
    return { payload, parsed: parseQuest(payload) };
  };
  const ids = [101, 10101, 20001, 21001, 22999];
  const game = { quests: ids.map(load) } as unknown as GameData;
  const edits = { questNow: (q: { payload: Buffer }) => q.payload } as unknown as Edits;
  assert.deepEqual(
    eliteQuests(game, edits).map((q) => q.id),
    [101, 10101],
  );
});

test("High and G Rank roll at the full chance, Village and Guild alike", () => {
  for (const header of [
    HIGH_RANK,
    { rank: 5, id: 3201, stars: 11 },
    { rank: 2, id: 11001, stars: 7 },
    { rank: 5, id: 11226, stars: 9 },
  ]) {
    assert.equal(eliteShare(100, header, 20), 20, JSON.stringify(header));
  }
});

test("Low Rank rolls at 1%: the Village from 2★, the Gathering Hall from 1★", () => {
  for (const header of [
    { rank: 1, id: 10101, stars: 2 },
    { rank: 1, id: 10501, stars: 6 },
    { rank: 0, id: 1, stars: 1 },
    { rank: 1, id: 1201, stars: 5 },
  ]) {
    const elites = eliteShare(100, header, 400);
    assert.ok(elites >= 1 && elites <= 12, `${elites} of 400 for ${JSON.stringify(header)}`);
  }
});

test("the Village's 1★ quests (the rank-0 Tigrex one too) never roll elite", () => {
  for (const header of [
    { rank: 1, id: 10001, stars: 1 },
    { rank: 0, id: 10005, stars: 1 },
  ]) {
    assert.equal(eliteShare(100, header, 300), 0, JSON.stringify(header));
  }
});

test("Low Rank's chance is never above elites.chance", () => {
  assert.equal(eliteShare(0, { rank: 1, id: 1201, stars: 5 }, 300), 0);
});

test("an elite's own materials have a hint of purple; the game's alpha, textures and other monsters stay", () => {
  const q = quest(100);
  const m = q.monster(0);
  const other = q.monster(1, SMALL, 50, 50);
  const colours = (at: number) => [0, 1, 2, 4, 5, 6].map((c) => q.cpu.u8(at + c));
  const seen: number[][] = [];
  for (let k = 0; k < 150; k++) {
    q.frame();
    seen.push(colours(m + 0x830));
  }
  const reds = seen.map((c) => c[0]!);
  const greens = seen.map((c) => c[1]!);
  assert.ok(
    reds.every((r) => r === 255),
    "red goes full",
  );
  assert.ok(
    Math.min(...greens) < 250 && Math.min(...greens) > 240 && Math.max(...greens) < 255,
    `greens ${greens}`,
  );
  const ambient = seen.map((c) => c[3]!);
  assert.ok(
    Math.max(...ambient) > 0x7f && Math.max(...ambient) < 0x7f * 1.04,
    "the ambient red brightens",
  );
  assert.ok(Math.max(...seen.map((c) => c[5]!)) > 0x7f, "and its blue");
  assert.ok(Math.min(...seen.map((c) => c[4]!)) < 0x7f, "and its green darkens");
  for (let k = 0; k < 12; k++) {
    const at = m + 0x830 + k * 16;
    assert.equal(q.cpu.u8(at + 3), 0xff, "alpha");
    assert.deepEqual(q.cpu.bytes(at + 7, 9), MATERIAL.subarray(7), "texture and the rest");
  }
  assert.deepEqual(q.cpu.bytes(other + 0x830, 16), MATERIAL);

  // The game sets a colour of its own (say, fading out): the tint follows it.
  q.cpu.setU8(m + 0x830 + 1, 40);
  q.frame();
  assert.ok(q.cpu.u8(m + 0x830 + 1) <= 40);
});

test("monster health alone links without elites", () => {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...monsterHpObjects()], BLOB, {
    ...EXTERNS,
    rf_hud_frame: 0x0882ac18,
    rf_hud_fill: 0x0882d6f0,
    rf_map_shows: 0x08844578,
    rf_hud_sprite: 0x0882af70,
    rf_hud_sprites: 0x089391a8,
    rf_crowns: 0x08930bdc,
    rf_crown_groups: 0x0899bf40,
    rf_monster_hp_mode: 3, // always (its mode + 1)
  });
  assert.equal(blob.symbols.get("rf_add_booster"), undefined);
});

/** Stands the monster in its idle: action group 0, motion record 1. */
const idle = (q: ReturnType<typeof quest>, m: number) => {
  q.cpu.setU8(m + 0x298, 0);
  q.cpu.setU16(m + 0x324, 1001);
};
/** Frames until the monster is told to pick its next move (its "think now" flag), up to `most`. */
function framesToThink(q: ReturnType<typeof quest>, m: number, most = 200): number | null {
  for (let n = 1; n <= most; n++) {
    q.frame();
    if (q.cpu.u8(m + 0x4b5)) return n;
  }
  return null;
}

test("an elite stands in its idle 20 frames at most, then picks its next move", () => {
  const q = quest(100);
  const m = q.monster(0);
  idle(q, m);
  assert.equal(framesToThink(q, m), 20);
  // The game clears the flag as its AI runs; the next idle gets its own 20 frames.
  q.cpu.setU8(m + 0x4b5, 0);
  assert.equal(framesToThink(q, m), 20);
});

test("only the idle is cut: other moves and motions, and a dead monster, run as the game has them", () => {
  const q = quest(100);
  const m = q.monster(0);
  idle(q, m);
  for (let k = 0; k < 15; k++) q.frame();
  // Another motion starts the count again.
  q.cpu.setU16(m + 0x324, 1021);
  assert.equal(framesToThink(q, m, 60), null);
  idle(q, m);
  q.cpu.setU8(m + 0x298, 3); // an attack's group, playing record 1 for a moment
  assert.equal(framesToThink(q, m, 60), null);
  idle(q, m);
  assert.equal(framesToThink(q, m), 20);
  q.cpu.setU8(m + 0x4b5, 0);
  q.cpu.setU16(m + 0x2e4, 0);
  assert.equal(framesToThink(q, m, 60), null);
});

test("monsters that aren't elites keep their idle; with no cap, elites keep theirs", () => {
  const q = quest(0);
  const m = q.monster(0);
  idle(q, m);
  assert.equal(framesToThink(q, m), null);
  const r = quest(100, { eliteIdle: 0 });
  const e = r.monster(0);
  idle(r, e);
  assert.equal(framesToThink(r, e), null);
});

test("aggression caps every large monster's idle, elites' at the shorter cap; small monsters keep theirs", () => {
  const q = quest(0, { aggression: "more" });
  const m = q.monster(0);
  const small = q.monster(1, SMALL, 50, 50);
  idle(q, m);
  idle(q, small);
  assert.equal(framesToThink(q, m), 30);
  assert.equal(q.cpu.u8(small + 0x4b5), 0);
  assert.equal(q.cpu.u16(m + 0x41e), 480, "aggression alone doesn't boost");

  const elite = quest(100, { aggression: "more" });
  const e = elite.monster(0);
  idle(elite, e);
  assert.equal(framesToThink(elite, e), 20, "the elite's cap is shorter");

  const relentless = quest(100, { aggression: "relentless" });
  const r = relentless.monster(0);
  idle(relentless, r);
  assert.equal(framesToThink(relentless, r), 10, "relentless is shorter still");
});

test("the idle cap goes in only where game_task's AI is the one it was made for", () => {
  // The AI gate (EU 0x09AD8284) and the AI's start (0x09AB4B68), as the EU disc has them.
  const gate = [
    0x84830778, 0x1c600008, 0x00808021, 0x920304b5, 0x50600008, 0x8fbf000c, 0x0e6ad2da, 0,
    0x10000003, 0xa20004b5, 0x2463ffff, 0xa6030778,
  ];
  const think = [
    0x27bdffe0, 0xafbf001c, 0xafb30018, 0xafb20014, 0xafb10010, 0xafb0000c, 0x90850298,
  ];
  const task = (...parts: number[][]) => {
    const words = parts.flatMap((p) => [0, ...p]);
    const buf = Buffer.alloc(words.length * 4);
    words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, k * 4));
    return buf;
  };
  assert.equal(idleCapProblem(task(gate, think)), null);
  assert.match(idleCapProblem(task(think)) ?? "", /gate/);
  assert.match(idleCapProblem(task(gate)) ?? "", /AI doesn't match/);
  assert.match(idleCapProblem(task(gate, gate, think)) ?? "", /gate/);
});

/** Giadrome's moves, made up: record 2 a turn, record 5's last hit ending at frame 100. */
const TAILS = { [LARGE]: "2:0 5:100" };
/** Plays motion `record` at `frame`. */
const play = (q: ReturnType<typeof quest>, m: number, record: number, frame: number) => {
  q.cpu.setU8(m + 0x298, 3);
  q.cpu.setU16(m + 0x324, 1000 + record);
  q.cpu.setU32(m + 0x90, f32(frame));
};

test("an elite recovers from a move 50% faster past its last hit, and turns 25% faster", () => {
  const q = quest(100, { tails: TAILS });
  const m = q.monster(0);
  play(q, m, 5, 60);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 10, "before the last hit ends, the elite's own 10%");
  // The elite's 10% gets its motion there sooner: the tail starts at 110.
  play(q, m, 5, 108);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 10);
  play(q, m, 5, 110.5);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 50);
  // Another move: back to what was there.
  play(q, m, 7, 120);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 10);
  play(q, m, 2, 4);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 25, "a turn gets half the recovery boost");
  // A move's own bonus that's faster stays.
  play(q, m, 5, 140);
  q.cpu.setU8(m + 0x769, 70);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 70);
  play(q, m, 6, 0);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 70, "the game's 70 isn't ours to put back");
});

test("the game's new bonus wins over the one written, and a dead monster isn't sped up", () => {
  const q = quest(100, { tails: TAILS });
  const m = q.monster(0);
  play(q, m, 5, 150);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 50);
  // A move change clears it while still in the tail: the elite's 10 comes back, then ours.
  q.cpu.setU8(m + 0x769, 0);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 50);
  play(q, m, 8, 4);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 10, "what the elite wrote is put back, not the cleared 0");
  q.cpu.setU16(m + 0x2e4, 0);
  play(q, m, 5, 150);
  q.frame();
  assert.notEqual(q.cpu.u8(m + 0x769), 50);
});

/**
 * Each tick the action's code looks for its moments from the frame it's at to
 * a step ahead, the game steps the animation by its speed, then the attacks'
 * code looks the same way. While the last move blends into it (+0xBE) it stays
 * at its first frame and every look says no.
 */
test("no moment of a move is lost as an elite's speed changes, and its attacks' come once", () => {
  for (const rate of [1, 1.3]) {
    const q = quest(100, { tails: TAILS });
    const m = q.monster(0);
    const { cpu } = q;
    cpu.setU32(m + 0x4b0, f32(rate));
    play(q, m, 5, 0);
    const looks: [number, number][] = [];
    const bonuses = new Set<number>();
    let action = 0;
    let blends = 2;
    // The last move's bonus was still in its step as this one began.
    cpu.setU32(m + 0x94, f32(3));
    cpu.setU8(m + 0xbe, 1);
    q.frame();
    for (let k = 0; k < 90; k++) {
      const speed = (2 * rate * (100 + cpu.u8(m + 0x769))) / 100;
      const [from, step] = [fromF32(cpu.u32(m + 0x90)), fromF32(cpu.u32(m + 0x94))];
      if (looks.length) {
        assert.ok(from < action + 1e-3 && from > action - rate, `the action's look ${k}`);
        action = from + step;
      }
      cpu.setU32(m + 0x94, f32(speed));
      if (blends) blends--;
      else {
        cpu.setU8(m + 0xbe, 0);
        const at = fromF32(cpu.u32(m + 0x90)) + speed;
        cpu.setU32(m + 0x90, f32(at));
        if (!looks.length) action = at; // it said no until now
        looks.push([at, at + speed]);
      }
      q.frame();
      bonuses.add(cpu.u8(m + 0x769));
    }
    assert.deepEqual([...bonuses], [0, 10, 50]);
    near(looks[0]![0], 2 * rate); // the game's own first step: Khezu's discharge spawns there
    looks.slice(1).forEach(([from], k) => assert.ok(Math.abs(from - looks[k]![1]) < 1e-3, `${k}`));
  }
});

test("a move's next motion takes its first step at the game's own speed", () => {
  // The last motion is over (+0xBC: not playing, not a loop), blends into the next (+0xBE), or
  // is still on as a new action, yet to start its own, was picked (+0x1D5, its step).
  for (const [state, blends, step] of [
    [4, 0, 1],
    [7, 1, 1],
    [7, 0, 0],
  ] as const) {
    for (const own of [0, 20]) {
      const q = quest(100, { tails: TAILS });
      const m = q.monster(0);
      const { cpu } = q;
      cpu.setU8(m + 0x769, own);
      play(q, m, 5, 150);
      q.frame();
      q.frame();
      assert.equal(cpu.u8(m + 0x769), 50, "its recovery");
      cpu.setU16(m + 0xbc, state);
      cpu.setU8(m + 0xbe, blends);
      cpu.setU8(m + 0x1d5, step);
      const at = cpu.u32(m + 0x90);
      for (let k = 0; k < 3; k++) {
        q.frame();
        assert.equal(cpu.u8(m + 0x769), own);
      }
      assert.equal(cpu.u32(m + 0x90), at);
      // The same move goes on to another motion.
      cpu.setU16(m + 0xbc, 7);
      cpu.setU8(m + 0xbe, 0);
      cpu.setU8(m + 0x1d5, 1);
      play(q, m, 5, 4);
      q.frame();
      assert.equal(cpu.u8(m + 0x769), own || 10);
    }
  }
});

test("a new action's own speed is the game's even when it's what the blob left", () => {
  for (const controlled of [1, 0]) {
    const q = quest(100, { tails: TAILS });
    const m = q.monster(0);
    const { cpu } = q;
    cpu.setU8(m + 0x6db, controlled);
    play(q, m, 5, 150);
    q.frame();
    q.frame();
    assert.equal(cpu.u8(m + 0x769), 50);
    // The game cleared it for this action, which set 50: another console's too.
    cpu.setU8(m + 0x299, cpu.u8(m + 0x299) + 1);
    cpu.setU8(m + 0xbe, 1);
    q.frame();
    assert.equal(cpu.u8(m + 0x769), 50);
  }
});

test("a recovery's speed goes even where it couldn't be raised", () => {
  const q = quest(100, { tails: TAILS });
  const m = q.monster(0);
  play(q, m, 5, 150);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 50);
  play(q, m, 5, 0); // it loops
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 10);
});

test("aggression speeds every large monster's recoveries, the faster of it and an elite's winning", () => {
  const more = quest(0, { aggression: "more", tails: TAILS });
  const m = more.monster(0);
  const small = more.monster(1, SMALL, 50, 50);
  play(more, m, 5, 150);
  play(more, small, 5, 150);
  more.frame();
  assert.equal(more.cpu.u8(m + 0x769), 50);
  assert.equal(more.cpu.u8(small + 0x769), 0);

  const relentless = quest(100, { aggression: "relentless", tails: TAILS });
  const r = relentless.monster(0);
  play(relentless, r, 5, 150);
  relentless.frame();
  assert.equal(relentless.cpu.u8(r + 0x769), 100, "relentless is faster than the elite's 50");

  const untabled = quest(0, { aggression: "relentless" });
  const u = untabled.monster(0);
  play(untabled, u, 5, 150);
  untabled.frame();
  assert.equal(untabled.cpu.u8(u + 0x769), 0, "without the table nothing is sped up");
});

test("the moves' last hits pack as monsters.c reads them", () => {
  const out = encodeMotionTails({ 3: "7:0 2:41", 5: "1:600" });
  const at = (k: number) => out.readUInt16LE(k * 2);
  assert.equal(out.length, (91 + 3) * 2);
  assert.deepEqual([at(0), at(3), at(4), at(5), at(6), at(90)], [0, 0, 2, 2, 3, 3]);
  assert.deepEqual([at(91), at(92), at(93)], [2 | (11 << 8), 7, 1 | (150 << 8)]);
  assert.throws(() => encodeMotionTails({ 1: "256:10" }), /doesn't fit/);
  encodeMotionTails(); // every species' table fits
  // Tigrex: its turns all through, its tail swipe's recovery past frame 186.
  assert.match(MOTION_TAILS[75] ?? "", /^2:0 7:0 8:0 .*\b43:186\b/);
});

test("Plesioth's land beam is never sped up: its jet comes from code after the listed frame", () => {
  const out = encodeMotionTails({ 21: "4:220 47:76 108:208", 46: "47:76", 20: "47:76" });
  const at = (k: number) => out.readUInt16LE(k * 2);
  // em20 (not listed) keeps its 47; Plesioth keeps its other moves; Green Plesioth has none left.
  assert.deepEqual([at(20), at(21), at(22), at(46), at(47)], [0, 1, 3, 3, 3]);
  const entries = Array.from({ length: (out.length >> 1) - 91 }, (_, k) => at(91 + k));
  assert.deepEqual(entries, [47 | (19 << 8), 4 | (55 << 8), 108 | (52 << 8)]);
});

test("every move left out for code that hits late is one the sweep lists", () => {
  for (const [em, records] of Object.entries(CODE_SPAWNED_TAILS)) {
    const listed = new Set(
      (MOTION_TAILS[Number(em)] ?? "").split(" ").map((p) => Number(p.split(":")[0])),
    );
    for (const record of records) assert.ok(listed.has(record), `em${em} record ${record}`);
  }
  // Rajang's beam (80, listed at 82) and Khezu's projectile (47 at 174) are
  // left out of the table monsters.c reads; their other moves stay.
  const out = encodeMotionTails();
  const at = (k: number) => out.readUInt16LE(k * 2);
  const records = (em: number) =>
    Array.from({ length: at(em + 1) - at(em) }, (_, k) => at(91 + at(em) + k) & 0xff);
  for (const [em, gone, kept] of [
    [53, 80, 21],
    [15, 47, 3],
    [21, 47, 4],
  ] as const) {
    assert.ok(!records(em).includes(gone), `em${em} still has ${gone}`);
    assert.ok(records(em).includes(kept), `em${em} lost ${kept}`);
  }
});

test("recoveries are sped up only where game_task's speed code is the one they were made for", () => {
  // The monster update's speed (EU 0x09AC667C), as the EU disc has it.
  const speed = [
    0x92430769, 0x3c0242c8, 0x44820000, 0x24620064, 0x44820800, 0x46800860, 0xc64204b0, 0x3c034000,
    0x24020001, 0x46000803, 0x46001042, 0x44830000, 0x46010002, 0xe6400094,
  ];
  const task = (...parts: number[][]) => {
    const words = parts.flatMap((p) => [0, ...p]);
    const buf = Buffer.alloc(words.length * 4);
    words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, k * 4));
    return buf;
  };
  assert.equal(tailSpeedProblem(task(speed)), null);
  assert.match(tailSpeedProblem(task()) ?? "", /speed code/);
  assert.match(tailSpeedProblem(task(speed, speed)) ?? "", /speed code/);
});

test("siege monsters are excluded from elites and aggression; one that starts hurt rolls as any other", () => {
  const q = quest(100, {
    aggression: "relentless",
    tails: { 7: "2:0 5:100", [LARGE]: "2:0 5:100" },
  });
  q.cpu.setU8(EXTERNS.rf_em_chunks + 7 * 0x1d0 + 0x14f, 1); // Lao-Shan Lung
  const lao = q.monster(0, 7, 1000, 1000);
  const hurt = q.monster(1, LARGE, 300, 480); // starting the quest hurt
  idle(q, lao);
  q.frame();
  assert.equal(q.cpu.u16(lao + 0x41e), 1000, "siege monster never becomes elite");
  assert.equal(
    q.cpu.u16(hurt + 0x41e),
    720,
    "a monster that starts hurt is an elite, as the card says",
  );
  assert.equal(framesToThink(q, lao, 40), null, "siege monster keeps its idle");
  play(q, lao, 5, 150);
  q.frame();
  assert.equal(q.cpu.u8(lao + 0x769), 0, "siege monster isn't sped up");
});

test("idle cap respects awareness and pause; rage speed scales tail start; 1% rares round up", () => {
  const q = quest(100, { tails: TAILS });
  // Set a 1% rare reward in the main table to confirm round-to-nearest (1 -> 2, not 1).
  q.cpu.setU16(FILE + 0x300 + 4 * 6, 1);
  const m = q.monster(0);
  q.cpu.setU8(m + 0x4b9, 0); // unaware
  idle(q, m);
  assert.equal(framesToThink(q, m, 40), null, "unaware monster keeps its idle");
  assert.equal(q.cpu.u16(FILE + 0x300 + 4 * 6), 2, "1% rare chance rounds up to 2%");

  // Once spotted, idle cap activates, but stops counting while paused (clock frozen).
  q.cpu.setU8(m + 0x4b9, 1);
  for (let k = 0; k < 10; k++) q.frame();
  const frozen = q.cpu.u32(QUEST + 0x10);
  for (let k = 0; k < 30; k++) {
    q.clock(frozen);
    q.frame();
    q.clock(frozen);
  }
  assert.equal(q.cpu.u8(m + 0x4b5), 0, "paused frames don't advance idle cap");

  // Rage speed (1.2x) scales the tail threshold: 100 * 1.1 (elite) * 1.2 (rage) = 132.
  q.cpu.setU32(m + 0x4b0, f32(1.2));
  play(q, m, 5, 125);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 10, "before rage-adjusted tail start");
  play(q, m, 5, 133);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 50, "past rage-adjusted tail start");
});

test("new_quest does not touch an unrelated quest that happens to share the boosted zenny", () => {
  const q = quest(100);
  q.cpu.setU16(FILE + 0x64, 60001);
  q.monster(0);
  q.frame();
  const boostedZenny = q.cpu.u32(FILE + 0x54);
  assert.equal(boostedZenny, ZENNY * 1.5);
  // Start a different quest whose base zenny happens to equal the previous quest's boosted zenny.
  q.load(90000);
  q.cpu.setU16(FILE + 0x64, 60002);
  q.cpu.setU32(FILE + 0x54, boostedZenny);
  q.cpu.setU32(MANAGER + 0x1220, 0); // no monster yet
  q.frame();
  assert.equal(q.cpu.u32(FILE + 0x54), boostedZenny, "different quest ID is not reverted");
});

test("an engaged elite redirects op 06 mode 3 to the hunter's area and stays engaged while apart", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.cpu.setU16(EXTERNS.rf_em_chunks + LARGE * 0x1d0 + 0x146, 1800);
  q.frame();
  // In area 4, engaged with hunter 0 in area 3, the route op names area 5.
  const route = () => {
    q.cpu.setU16(m + 0x29a, 4);
    q.cpu.setU8(m + 0x503, 1);
    q.cpu.setU16(m + 0x53e, 3);
    q.cpu.setU16(m + 0x514, 100);
    q.cpu.setU16(m + 0x550, 5000);
    q.cpu.setU8(m + 0x298, 1);
  };
  route();
  const next = q.callRoute(m, [3, 0, 0, 5]);
  assert.equal(next, 0x09f10004, "returns past the 4-byte op 06 mode 3");
  for (const at of [0x504, 0x508, 0x2e0]) assert.equal(q.cpu.u16(m + at), 3);
  assert.equal(q.cpu.u16(m + 0x53e), 0xffff, "CAME_FROM cleared so it can turn back");
  assert.equal(q.cpu.u16(m + 0x540), 0xffff);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x514), 1800);
  assert.equal(q.cpu.u16(m + 0x550), 60, "it leaves in 2 s");
  assert.equal(q.cpu.u8(m + 0x769), 60, "and moves quicker");

  // Mid-flight: if the hunter moves to another area while ROUTE_GOAL is set, ROUTE_GOAL updates.
  q.cpu.setU16(m + 0x540, 3);
  q.cpu.setU16(HUNTER + 0x29a, 5);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x540), 5, "ROUTE_GOAL tracks the hunter mid-flight");
  q.cpu.setU16(HUNTER + 0x29a, 3);

  // op 06 with mode != 3 (e.g. stepping mode 2) is left untouched.
  q.opCalls.length = 0;
  assert.equal(q.callRoute(m, [2, 1, 0]), 0x09f10003);
  assert.deepEqual(q.opCalls[0]!.bytes, [2, 1, 0]);

  // Not engaged with the hunter: it goes where its script sent it.
  route();
  q.cpu.setU8(m + 0x503, 0);
  q.cpu.setU16(m + 0x514, 100);
  q.callRoute(m, [3, 0, 0, 5]);
  assert.equal(q.cpu.u16(m + 0x504), 5);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x514), 100);
  assert.equal(q.cpu.u16(m + 0x550), 5000);

  // In the hunter's area already: op 06 isn't rewritten.
  route();
  q.cpu.setU16(m + 0x29a, 3);
  q.callRoute(m, [3, 0, 0, 5]);
  assert.equal(q.cpu.u16(m + 0x504), 5);
});

test("a monster that isn't an elite doesn't follow, nor is held in a fight", () => {
  const q = quest(0);
  const m = q.monster(0);
  q.cpu.setU16(m + 0x29a, 4);
  q.cpu.setU8(m + 0x503, 1);
  q.cpu.setU16(m + 0x506, 3);
  q.cpu.setU16(m + 0x504, 5);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x504), 5);
  // In the hunter's area, about to run out: not held.
  q.cpu.setU16(m + 0x29a, 3);
  q.cpu.setU16(m + 0x550, 1);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 1);
});

test("the chase leaves alone what it shouldn't: bad areas, moves with their own speed, other hunters' bits", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.frame();
  const engaged = (mode: number) => {
    q.cpu.setU16(m + 0x29a, 4);
    q.cpu.setU8(m + 0x503, 1);
    q.cpu.setU16(m + 0x506, mode);
    q.cpu.setU16(m + 0x504, 5);
    q.cpu.setU16(m + 0x550, 5000);
    q.cpu.setU8(m + 0x769, 20);
    q.cpu.setU8(m + 0x298, 1);
  };
  // The hunter between areas: nothing is written.
  q.cpu.setU16(HUNTER + 0x29a, 0xffff);
  engaged(3);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x504), 5);
  assert.equal(q.cpu.u16(m + 0x2e0), 0);
  assert.equal(q.cpu.u16(m + 0x550), 5000);
  q.cpu.setU16(HUNTER + 0x29a, 3);

  // An attack (or any move that isn't a walk) keeps its own speed.
  engaged(0);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 20);

  // Nor does an idle or turn that left the route mode set: only movement and posture groups.
  engaged(2);
  q.cpu.setU8(m + 0x298, 3);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 20);

  // The hunter's index is masked, as the tactician perks do: 4 is hunter 0.
  q.cpu.setU16(HUNTER + 0x1e6, 4);
  engaged(2);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 60);
  q.cpu.setU16(HUNTER + 0x1e6, 0);

  // Engaged with another hunter's bit only: nothing.
  engaged(2);
  q.cpu.setU8(m + 0x503, 2);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 20);
  assert.equal(q.cpu.u16(m + 0x550), 5000);
});

test("the area time is cut to 2 s once per change of area, and the engagement is held for a while", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.cpu.setU16(EXTERNS.rf_em_chunks + LARGE * 0x1d0 + 0x146, 1800);
  q.frame();
  const apart = (area: number) => {
    q.cpu.setU16(m + 0x29a, area);
    q.cpu.setU8(m + 0x503, 1);
    q.cpu.setU16(m + 0x550, 5000);
  };
  apart(4);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 60);
  // The game sets it again: it's left alone while the areas stay the same.
  apart(4);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 5000);
  // A new area is a new chase.
  apart(5);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 60);

  // The engagement is held for 1800 frames at most, then runs down as the game has it.
  q.cpu.setU16(m + 0x514, 7);
  for (let k = 0; k < 1800; k++) q.frame();
  q.cpu.setU16(m + 0x514, 7);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x514), 7);
  // A hunter in a high stage ID (the table has 268) is still followed.
  q.cpu.setU16(HUNTER + 0x29a, 267);
  apart(5);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 60);
});

test("a hunter who walks in while the elite waits on its way keeps it there", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.frame();
  const hunterIn = (area: number) => q.cpu.setU16(HUNTER + 0x29a, area);
  hunterIn(3);
  q.cpu.setU16(m + 0x29a, 4);
  q.cpu.setU8(m + 0x503, 1);
  q.cpu.setU16(m + 0x550, 5000);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 60, "cut while they're apart");
  // The hunter walks in as it's about to leave: held in the fight.
  q.cpu.setU16(m + 0x550, 30);
  hunterIn(4);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 90, "held");
  // Already on its way out (0): left to go.
  q.cpu.setU16(m + 0x550, 0);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 0, "already leaving");
  // Together, then the hunter goes back the way they came: cut again, so it follows.
  q.cpu.setU16(m + 0x550, 5000);
  q.frame();
  hunterIn(3);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 60, "follows back the way they came");
});

test("an elite's area time doesn't run out while it fights the hunter in its area", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.frame();
  q.cpu.setU16(HUNTER + 0x29a, 3);
  q.cpu.setU16(m + 0x29a, 3);
  q.cpu.setU8(m + 0x503, 1);
  const stay = (frames: number) => {
    q.cpu.setU16(m + 0x550, frames);
    q.frame();
    return q.cpu.u16(m + 0x550);
  };
  assert.equal(stay(5000), 5000, "plenty left: the game's own");
  assert.equal(stay(90), 90, "at the hold");
  assert.equal(stay(89), 90, "under it: held");
  assert.equal(stay(1), 90, "about to run out: held");
  assert.equal(stay(0), 0, "at 0 it's already leaving: left to go");
  // Not engaged with the hunter: it runs out as the game has it.
  q.cpu.setU8(m + 0x503, 2);
  assert.equal(stay(1), 1, "engaged with another hunter only");
  q.cpu.setU8(m + 0x503, 0);
  assert.equal(stay(1), 1, "not engaged");
  // The hunter leaves: the chase's cut stands instead.
  q.cpu.setU8(m + 0x503, 1);
  q.frame();
  q.cpu.setU16(HUNTER + 0x29a, 4);
  assert.equal(stay(5000), 60, "the hunter left: cut");
});

test("a limping elite is left to the game: not followed, cut, held or sped up", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.cpu.setU16(EXTERNS.rf_em_chunks + LARGE * 0x1d0 + 0x146, 1800);
  q.frame();
  // In `area`, engaged, the game naming area 5 to walk on to, with 5000 frames there.
  const at = (area: number) => {
    q.cpu.setU16(m + 0x29a, area);
    q.cpu.setU8(m + 0x503, 1);
    q.cpu.setU16(m + 0x506, 3);
    q.cpu.setU16(m + 0x504, 5);
    q.cpu.setU16(m + 0x514, 100);
    q.cpu.setU16(m + 0x550, 5000);
    q.cpu.setU8(m + 0x769, 0);
    q.cpu.setU8(m + 0x298, 1);
  };
  q.cpu.setU16(HUNTER + 0x29a, 3);
  q.cpu.setU8(m + 0x546, 1);
  at(4);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x504), 5, "not sent to the hunter");
  assert.equal(q.cpu.u16(m + 0x514), 100, "not held engaged");
  assert.equal(q.cpu.u16(m + 0x550), 5000, "not cut");
  assert.equal(q.cpu.u8(m + 0x769), 10, "not sped up");
  // With the hunter in its area, its area time runs out as the game has it.
  at(3);
  q.cpu.setU16(m + 0x550, 1);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 1, "not held in the fight");
  // No longer limping: followed again.
  q.cpu.setU8(m + 0x546, 0);
  at(4);
  q.callRoute(m, [3, 0, 0, 5]);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x504), 3, "followed");
  assert.equal(q.cpu.u16(m + 0x550), 300, "cut, to wait for the hunter it walked off from");
});

/** Gives monster `m` an AI root whose state 0 (root dispatcher) script is `script`. */
const giveRoot = (q: ReturnType<typeof quest>, m: number, script: number) => {
  const root = 0x09f00000;
  const states = root + 0x10;
  q.cpu.setU32(m + 0x4c8, root);
  q.cpu.setU32(root, states);
  q.cpu.setU32(states, script);
};

test("an elite actively on its way out when the hunter walks in is reset to state 0", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.frame();
  const STATE0_SCRIPT = 0x09f00100;
  giveRoot(q, m, STATE0_SCRIPT);
  // Actively walking/flying out via op 06 mode 3; the hunter comes into its area 4 meanwhile.
  const leavingRoute = () => {
    q.cpu.setU16(m + 0x29a, 4);
    q.cpu.setU8(m + 0x503, 1);
    q.cpu.setU16(m + 0x506, 3);
    q.cpu.setU16(m + 0x50a, 3);
    q.cpu.setU16(m + 0x504, 3);
    q.cpu.setU16(m + 0x508, 3);
    q.cpu.setU16(m + 0x2e0, 3);
    q.cpu.setU16(m + 0x540, 0x0007);
    q.cpu.setU16(m + 0x550, 0);
    q.cpu.setU16(m + 0x500, 5);
    q.cpu.setU32(m + 0x4cc, 0);
    q.cpu.setU8(m + 0x4c1, 0x04);
    q.cpu.setU8(m + 0x520, 2);
  };
  q.cpu.setU16(HUNTER + 0x29a, 4);
  leavingRoute();
  q.frame();
  assert.equal(q.cpu.u16(m + 0x500), 0, "resets to state 0 (root dispatcher, not hardcoded 2)");
  assert.equal(q.cpu.u32(m + 0x4cc), STATE0_SCRIPT, "from state 0's script");
  assert.equal(q.cpu.u8(m + 0x4c1), 0);
  assert.equal(q.cpu.u8(m + 0x520), 0, "sub-script depth cleared");
  assert.equal(q.cpu.u16(m + 0x506), 0, "route mode cleared");
  assert.equal(q.cpu.u16(m + 0x50a), 0, "route mode2 cleared");
  assert.equal(q.cpu.u16(m + 0x2e0), 4, "going nowhere");
  assert.equal(q.cpu.u16(m + 0x540), 0xffff);
  assert.equal(q.cpu.u16(m + 0x550), 90, "with time to fight");

  // Once a meeting: off again of its own accord, it's let go.
  leavingRoute();
  q.frame();
  assert.equal(q.cpu.u16(m + 0x500), 5, "let go");
  assert.equal(q.cpu.u16(m + 0x2e0), 3);
  assert.equal(q.cpu.u16(m + 0x550), 0);

  // Apart and together again, actively following an op 3F exit path (mode 9 + 0x4fc != 0): called back.
  q.cpu.setU16(HUNTER + 0x29a, 3);
  q.frame();
  q.cpu.setU16(HUNTER + 0x29a, 4);
  q.cpu.setU16(m + 0x29a, 4);
  q.cpu.setU16(m + 0x506, 9);
  q.cpu.setU16(m + 0x50a, 9);
  q.cpu.setU32(m + 0x4fc, 0x09be0580);
  q.cpu.setU16(m + 0x2e0, 0xffff);
  q.cpu.setU16(m + 0x500, 3);
  q.cpu.setU8(m + 0x4c1, 0);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x500), 0, "active op 3F exit recalled to state 0");
  assert.equal(q.cpu.u32(m + 0x4fc), 0, "3F resume cleared");
  assert.equal(q.cpu.u16(m + 0x506), 0, "mode 9 cleared");

  // Stale DEST_AREA (0xFFFF from a finished `3f ff ff` or 0 from spawn) does NOT trigger recall.
  q.cpu.setU16(HUNTER + 0x29a, 3);
  q.frame();
  q.cpu.setU16(HUNTER + 0x29a, 4);
  for (const stale of [0xffff, 0]) {
    q.cpu.setU16(m + 0x29a, 4);
    q.cpu.setU16(m + 0x506, 0);
    q.cpu.setU32(m + 0x4fc, 0);
    q.cpu.setU16(m + 0x2e0, stale);
    q.cpu.setU16(m + 0x500, 5);
    q.cpu.setU32(m + 0x4cc, 0x09be05b8);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x500), 5, `stale DEST_AREA ${stale} does not recall`);
    assert.equal(q.cpu.u32(m + 0x4cc), 0x09be05b8);
  }

  // In a reaction (flinch, roar...): waited out, then called back.
  q.cpu.setU16(HUNTER + 0x29a, 3);
  q.frame();
  q.cpu.setU16(HUNTER + 0x29a, 4);
  leavingRoute();
  q.cpu.setU8(m + 0x4c1, 0x10);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x500), 5, "not over a reaction");
  q.cpu.setU8(m + 0x4c1, 0);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x500), 0, "after it");
});

/** What a monster's script has to see the end of: [what, field, value]. */
const BUSY: [string, number, number][] = [
  ["in the air", 0x280, 2],
  ["taking off or landing", 0x298, 2],
  ["asleep or paralysed", 0x521, 1],
  ["in a pit", 0x5f0, 1],
  ["in a shock trap", 0x5f2, 1],
];

test("a recall leaves alone a limping elite, one not engaged, and one with no AI root", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.frame();
  q.cpu.setU16(HUNTER + 0x29a, 4);
  const leaving = () => {
    q.cpu.setU16(m + 0x29a, 4);
    q.cpu.setU8(m + 0x503, 1);
    q.cpu.setU16(m + 0x506, 3);
    q.cpu.setU16(m + 0x2e0, 3);
    q.cpu.setU16(m + 0x500, 5);
    q.cpu.setU8(m + 0x4c1, 0);
    q.cpu.setU8(m + 0x546, 0);
  };
  // No AI root found: nothing to send it back to.
  leaving();
  q.frame();
  assert.equal(q.cpu.u16(m + 0x500), 5, "no root");
  assert.equal(q.cpu.u16(m + 0x2e0), 3);
  giveRoot(q, m, 0);
  leaving();
  q.frame();
  assert.equal(q.cpu.u16(m + 0x500), 5, "no state 0 script");
  giveRoot(q, m, 0x09f00100);
  leaving();
  q.cpu.setU8(m + 0x546, 1);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x500), 5, "limping");
  // The script that sends it to its nest clears the limp flag as it sets off.
  leaving();
  q.frame();
  assert.equal(q.cpu.u16(m + 0x500), 5, "limping off, its flag cleared");
  q.cpu.setU16(m + 0x2e4, q.cpu.u16(m + 0x2e4) + 1);
  leaving();
  q.cpu.setU8(m + 0x503, 2);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x500), 5, "engaged with another hunter only");
  // Not on its way anywhere: its AI is its own.
  leaving();
  q.cpu.setU16(m + 0x2e0, 4);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x500), 5, "staying");
  // Held down: its route out waits with it.
  for (const [what, at, value] of BUSY.slice(2)) {
    leaving();
    const was = q.cpu.u8(m + at);
    q.cpu.setU8(m + at, value);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x500), 5, what);
    assert.equal(q.cpu.u16(m + 0x2e0), 3, what);
    q.cpu.setU8(m + at, was);
  }
  leaving();
  q.frame();
  assert.equal(q.cpu.u16(m + 0x500), 0, "else called back");
});

test("an elite flying out as the hunter walks in is turned back by its route", () => {
  for (const [what, at, value] of BUSY.slice(0, 2)) {
    const q = quest(100);
    const m = q.monster(0);
    q.frame();
    giveRoot(q, m, 0x09f00100);
    q.cpu.setU16(HUNTER + 0x29a, 4);
    q.cpu.setU16(m + 0x29a, 4);
    q.cpu.setU8(m + 0x503, 1);
    q.cpu.setU16(m + 0x506, 3);
    for (const area of [0x504, 0x508, 0x2e0, 0x540]) q.cpu.setU16(m + area, 3);
    q.cpu.setU16(m + 0x500, 5);
    q.cpu.setU8(m + at, value);
    q.frame();
    // Without its route one in the air never comes down.
    assert.equal(q.cpu.u16(m + 0x500), 5, `${what}: its script goes on`);
    assert.equal(q.cpu.u16(m + 0x506), 3, what);
    for (const area of [0x504, 0x508, 0x2e0]) assert.equal(q.cpu.u16(m + area), 4, what);
    assert.equal(q.cpu.u16(m + 0x540), 4, what);
    for (const to of [5, 6]) {
      q.cpu.setU16(HUNTER + 0x29a, to);
      q.frame();
      assert.equal(q.cpu.u16(m + 0x540), to, `${what}: the hunter gone again`);
      if (to === 5)
        for (const area of [0x504, 0x508, 0x2e0]) assert.equal(q.cpu.u16(m + area), 5, what);
    }
  }
});

test("an elite turned back in the air, then brought down, is one on the ground again", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.frame();
  giveRoot(q, m, 0x09f00100);
  q.cpu.setU16(HUNTER + 0x29a, 4);
  q.cpu.setU16(m + 0x29a, 4);
  q.cpu.setU8(m + 0x503, 1);
  q.cpu.setU16(m + 0x506, 3);
  for (const area of [0x504, 0x508, 0x2e0, 0x540]) q.cpu.setU16(m + area, 3);
  q.cpu.setU8(m + 0x280, 2);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x2e0), 4, "turned back");
  q.cpu.setU8(m + 0x280, 0);
  q.cpu.setU8(m + 0x298, 3);
  q.cpu.setU16(HUNTER + 0x29a, 5);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x2e0), 4, "sent nowhere: it has no flight under way");
  assert.equal(q.cpu.u16(m + 0x540), 4, "still known as turned");
  q.cpu.setU16(HUNTER + 0x29a, 4);
  q.cpu.setU16(m + 0x500, 5);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x500), 0, "the hunter back: into the fight");
  // The hunter there as it's brought down: into the fight, not off on that route again.
  q.cpu.setU16(HUNTER + 0x29a, 4);
  q.frame();
  q.cpu.setU8(m + 0x280, 2);
  q.cpu.setU16(m + 0x506, 3);
  q.cpu.setU16(m + 0x2e0, 3);
  q.frame();
  q.cpu.setU16(HUNTER + 0x29a, 5);
  q.frame();
  q.cpu.setU16(HUNTER + 0x29a, 4);
  q.cpu.setU16(m + 0x500, 5);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x2e0), 4, "turned back once more");
  assert.equal(q.cpu.u16(m + 0x500), 5);
  q.cpu.setU8(m + 0x280, 0);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x500), 0, "down");
  assert.equal(q.cpu.u16(m + 0x540), 0xffff);
});

test("an elite another console runs has its flight left alone", () => {
  for (const goal of [4, 3]) {
    const q = quest(100);
    const m = q.monster(0);
    q.frame();
    q.cpu.setU16(HUNTER + 0x29a, 5);
    q.cpu.setU16(m + 0x29a, 4);
    q.cpu.setU8(m + 0x503, 1);
    q.cpu.setU8(m + 0x280, 2);
    q.cpu.setU16(m + 0x506, 3);
    q.cpu.setU16(m + 0x2e0, goal);
    q.cpu.setU16(m + 0x540, goal);
    q.cpu.setU8(m + 0x6db, 0);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x540), goal);
    q.cpu.setU8(m + 0x6db, 1);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x540), 5, "ours");
  }
});

/** An elite in the air with its hunter in area 4, run by this console or not. */
function flyer(runs: number) {
  const q = quest(100);
  const m = q.monster(0);
  q.frame();
  q.cpu.setU16(HUNTER + 0x29a, 4);
  q.cpu.setU16(m + 0x29a, 4);
  q.cpu.setU8(m + 0x503, 1);
  q.cpu.setU8(m + 0x280, 2);
  q.cpu.setU8(m + 0x6db, runs);
  /** It's told to fly to area 3: where it's bound a frame later, and the goal. */
  const leaves = () => {
    q.cpu.setU16(m + 0x506, 3);
    for (const at of [0x504, 0x508, 0x2e0, 0x540]) q.cpu.setU16(m + at, 3);
    q.frame();
    return [q.cpu.u16(m + 0x2e0), q.cpu.u16(m + 0x540)];
  };
  const comesIn = () => {
    q.cpu.setU16(m + 0x506, 2);
    q.frame();
  };
  const hunterTo = (area: number) => {
    q.cpu.setU16(HUNTER + 0x29a, area);
    q.frame();
  };
  return { q, m, leaves, comesIn, hunterTo };
}

test("another console's elite is given the hunter's area to fly to, on one flight a meeting", () => {
  const { leaves, comesIn, hunterTo } = flyer(0);
  comesIn(); // in the fight first, as well as on its way out as they meet
  assert.deepEqual(leaves(), [4, 0xffff]);
  assert.deepEqual(leaves(), [4, 0xffff], "told of its old route again");
  comesIn();
  assert.deepEqual(leaves(), [3, 3], "let go");
  hunterTo(3);
  hunterTo(4);
  assert.deepEqual(leaves(), [4, 0xffff], "another meeting");
});

test("an elite that comes in with its hunter lost has used the meeting's flight back", () => {
  const { q, m, leaves, comesIn } = flyer(1);
  assert.deepEqual(leaves(), [4, 4]);
  q.cpu.setU8(m + 0x503, 0);
  comesIn();
  q.cpu.setU8(m + 0x503, 1);
  assert.deepEqual(leaves(), [3, 3]);
});

test("an elite handed over as it's turned back is turned by the new console, and let go after", () => {
  const { q, m, leaves, comesIn } = flyer(0);
  leaves();
  q.cpu.setU8(m + 0x6db, 1);
  q.cpu.setU16(m + 0x550, 0);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x540), 4, "marked as turned");
  assert.ok(q.cpu.u16(m + 0x550) > 0, "its time here held");
  comesIn();
  assert.deepEqual(leaves(), [3, 3]);
  // And the other way.
  const other = flyer(1);
  assert.deepEqual(other.leaves(), [4, 4]);
  other.q.cpu.setU8(other.m + 0x6db, 0);
  other.comesIn();
  assert.deepEqual(other.leaves(), [3, 3]);
});

test("an elite a Dung Bomb drives out isn't turned back", () => {
  for (const mode of [3, 9]) {
    const q = quest(100);
    const m = q.monster(0);
    q.frame();
    giveRoot(q, m, 0x09f00100);
    q.cpu.setU16(HUNTER + 0x29a, 4);
    q.cpu.setU16(m + 0x29a, 4);
    q.cpu.setU8(m + 0x503, 1); // as Hunted has it each frame
    q.cpu.setU16(m + 0x506, mode);
    q.cpu.setU32(m + 0x4fc, 0x09f00200);
    q.cpu.setU16(m + 0x2e0, 3);
    q.cpu.native.set(DUNG, () => 1);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x2e0), 3, `mode ${mode}`);
    q.cpu.native.set(DUNG, () => 0);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x2e0), 4, "over: turned back");
  }
});

test("an elite that walked off from the hunter waits 10 s for them; one the hunter left goes after them in 2 s", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.frame();
  const at = (monster: number, hunter: number, stay = 5000) => {
    q.cpu.setU16(m + 0x29a, monster);
    q.cpu.setU16(HUNTER + 0x29a, hunter);
    q.cpu.setU8(m + 0x503, 1);
    q.cpu.setU16(m + 0x550, stay);
    q.frame();
    return q.cpu.u16(m + 0x550);
  };
  assert.equal(at(3, 3), 5000, "together in 3");
  assert.equal(at(4, 3), 300, "it walked off to 4: waits");
  assert.equal(at(4, 4), 5000, "the hunter came: together in 4");
  assert.equal(at(4, 5), 60, "the hunter left for 5: after them");
  assert.equal(at(5, 4), 300, "in 5, the hunter back in 4 where they fought: waits");
  assert.equal(at(5, 6), 60, "the hunter off to 6 instead: after them");
});

test("an area time the game sets after the elite arrives is still cut", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.frame();
  q.cpu.setU16(HUNTER + 0x29a, 3);
  q.cpu.setU16(m + 0x29a, 4);
  q.cpu.setU8(m + 0x503, 1);
  q.cpu.setU16(m + 0x550, 0);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 0, "nothing to cut yet");
  q.cpu.setU16(m + 0x550, 5000);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 60, "cut once the game sets it");
  q.cpu.setU16(m + 0x550, 5000);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 5000, "once only");
});

test("stepping in and out of the elite's area doesn't renew how long it's held engaged", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.cpu.setU16(EXTERNS.rf_em_chunks + LARGE * 0x1d0 + 0x146, 1800);
  q.frame();
  q.cpu.setU16(HUNTER + 0x29a, 4);
  q.cpu.setU16(m + 0x29a, 3);
  q.cpu.setU8(m + 0x503, 1);
  for (let k = 0; k < 1800; k++) q.frame();
  // In, and out again the same way: its time is cut so it follows, but the hold has run out.
  q.cpu.setU16(HUNTER + 0x29a, 3);
  q.frame();
  q.cpu.setU16(HUNTER + 0x29a, 4);
  q.cpu.setU16(m + 0x514, 7);
  q.cpu.setU16(m + 0x550, 5000);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x514), 7, "not held again");
  assert.equal(q.cpu.u16(m + 0x550), 60, "but it follows");
});

test("an elite doesn't follow the hunter into Base Camp, but stays after them and follows them out", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.cpu.setU16(EXTERNS.rf_em_chunks + LARGE * 0x1d0 + 0x146, 1800);
  q.frame();
  // In area 2, engaged with hunter 0, the route op names area 4.
  const route = () => {
    q.cpu.setU16(m + 0x29a, 2);
    q.cpu.setU8(m + 0x503, 1);
    q.cpu.setU16(m + 0x506, 3);
    q.cpu.setU16(m + 0x504, 4);
    q.cpu.setU16(m + 0x508, 4);
    q.cpu.setU16(m + 0x514, 100);
    q.cpu.setU16(m + 0x550, 5000);
    q.cpu.setU8(m + 0x769, 0);
    q.cpu.setU8(m + 0x298, 1);
  };
  const notSent = (why: string, engage: number) => {
    q.callRoute(m, [3, 0, 0, 4]);
    q.frame();
    for (const at of [0x504, 0x508]) assert.equal(q.cpu.u16(m + at), 4, why);
    assert.equal(q.cpu.u16(m + 0x514), engage, why);
    assert.equal(q.cpu.u16(m + 0x550), 5000, why);
    assert.equal(q.cpu.u8(m + 0x769), 10, why);
  };

  // The hunter in area 3: it leaves in 2 s; the game then sets its area time again.
  route();
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 60);

  // The hunter in Base Camp: not sent there, nor its area time run out, but still engaged.
  q.cpu.setU16(HUNTER + 0x29a, CAMP);
  route();
  notSent("the hunter in Base Camp", 1800);

  // Back out into area 3, where they were before: a new change of area, so it leaves in 2 s.
  q.cpu.setU16(HUNTER + 0x29a, 3);
  route();
  q.callRoute(m, [3, 0, 0, 4]);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x504), 3);
  assert.equal(q.cpu.u16(m + 0x514), 1800);
  assert.equal(q.cpu.u16(m + 0x550), 60, "out of camp: it leaves in 2 s");

  // A long stay in camp: engaged for 1800 frames, however often it changes area meanwhile.
  q.cpu.setU16(HUNTER + 0x29a, CAMP);
  for (let k = 0; k < 1800; k++) {
    if (k % 600 === 0) q.cpu.setU16(m + 0x29a, 2 + k / 600);
    q.cpu.setU16(m + 0x514, 100);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x514), 1800, `held at frame ${k}`);
  }
  // Then it's left to run down as the game has it, wherever it goes.
  for (const area of [2, 5]) {
    route();
    q.cpu.setU16(m + 0x29a, area);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x514), 100, `not held in area ${area}`);
  }

  // Out of camp, still after the hunter (the game's engagement not run down): it follows.
  q.cpu.setU16(HUNTER + 0x29a, 3);
  route();
  q.callRoute(m, [3, 0, 0, 4]);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x504), 3);
  assert.equal(q.cpu.u16(m + 0x550), 60);

  // Out of camp after the game's engagement ran down (its bit cleared): it doesn't.
  q.cpu.setU16(HUNTER + 0x29a, CAMP);
  q.frame();
  route();
  q.cpu.setU8(m + 0x503, 0);
  q.cpu.setU16(HUNTER + 0x29a, 3);
  q.callRoute(m, [3, 0, 0, 4]);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x504), 4);
  assert.equal(q.cpu.u16(m + 0x550), 5000);
});

test("the chase stops while Base Camp can't be told", () => {
  const q = quest(100);
  const m = q.monster(0);
  q.cpu.setU16(EXTERNS.rf_em_chunks + LARGE * 0x1d0 + 0x146, 1800);
  q.frame();
  const route = () => {
    q.cpu.setU16(m + 0x29a, 2);
    q.cpu.setU8(m + 0x503, 1);
    q.cpu.setU16(m + 0x506, 3);
    q.cpu.setU16(m + 0x504, 4);
    q.cpu.setU16(m + 0x514, 100);
    q.cpu.setU16(m + 0x550, 5000);
  };
  const untouched = (why: string) => {
    route();
    q.callRoute(m, [3, 0, 0, 4]);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x504), 4, why);
    assert.equal(q.cpu.u16(m + 0x514), 100, why);
    assert.equal(q.cpu.u16(m + 0x550), 5000, why);
  };
  const LIST = EXTERNS.rf_chase_stage_lists + MAP * 8;

  q.cpu.setU32(EXTERNS.rf_chase_stage_manager, 0);
  untouched("no stage manager");
  q.cpu.setU32(EXTERNS.rf_chase_stage_manager, STAGE_MANAGER + 2);
  untouched("a stage manager out of line");
  q.cpu.setU32(EXTERNS.rf_chase_stage_manager, STAGE_MANAGER);
  for (const map of [0, 64]) {
    q.cpu.setU32(STAGE_MANAGER + 0x284, map);
    untouched(`map ${map}`);
  }
  q.cpu.setU32(STAGE_MANAGER + 0x284, MAP);
  for (const [stages, count, why] of [
    [0, 5, "no stage list"],
    [STAGES + 1, 5, "a stage list out of line"],
    [STAGES, 0, "no stages"],
    [STAGES, 33, "more stages than a map has"],
  ] as const) {
    q.cpu.setU32(LIST, stages);
    q.cpu.setU32(LIST - 4, count);
    untouched(why);
  }
  q.cpu.setU32(LIST, STAGES);
  q.cpu.setU32(LIST - 4, 32);

  // The most stages a map has: followed.
  route();
  q.callRoute(m, [3, 0, 0, 4]);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x504), 3);
  assert.equal(q.cpu.u16(m + 0x550), 60);
});

/** Writes an op 3F movement table (`data+0x18`) for `em`: `edges` maps each area to its 1-hop exits. */
function writeMovesGraph(
  q: ReturnType<typeof quest>,
  em: number,
  edges: Record<number, number[]>,
  base = 0x09f20000,
) {
  const data = base;
  const records = base + 0x40;
  let entries = base + 0x200;
  q.cpu.setU32(EXTERNS.rf_em_chunks + em * 0x1d0 + 0x158, data);
  q.cpu.setU32(data + 0x18, records);
  let k = 0;
  for (const [areaStr, tos] of Object.entries(edges)) {
    q.cpu.setU16(records + k * 8, Number(areaStr));
    q.cpu.setU16(records + k * 8 + 2, tos.length);
    q.cpu.setU32(records + k * 8 + 4, entries);
    for (const to of tos) {
      q.cpu.setU16(entries, to);
      entries += 24;
    }
    k++;
  }
  q.cpu.setU16(records + k * 8, 0xffff);
}

/** Writes a `walks` neighbour table (`emChunk+0x15c`) for `em` on `MAP`. */
function writeWalksGraph(
  q: ReturnType<typeof quest>,
  em: number,
  edges: Record<number, number[]>,
  base = 0x09f30000,
) {
  const mapPtrs = base;
  const variants = base + 0x100;
  const records = base + 0x140;
  let nbrs = base + 0x240;
  q.cpu.setU32(EXTERNS.rf_em_chunks + em * 0x1d0 + 0x15c, mapPtrs);
  q.cpu.setU32(mapPtrs + MAP * 4, variants);
  q.cpu.setU32(variants, 0xffffffff);
  q.cpu.setU32(variants + 4, records);
  let k = 0;
  for (const [areaStr, tos] of Object.entries(edges)) {
    q.cpu.setU16(records + k * 8, Number(areaStr));
    q.cpu.setU32(records + k * 8 + 4, nbrs);
    for (const to of tos) {
      q.cpu.setU16(nbrs, to);
      nbrs += 2;
    }
    q.cpu.setU16(nbrs, 0xffff);
    nbrs += 2;
    k++;
  }
  q.cpu.setU16(records + k * 8, 0xffff);
}

test("op 3F monsters (dromes, Diablos, crabs...) chase via BFS shortest path and speed up in mode 9", () => {
  const q = quest(100);
  const m = q.monster(0);
  // Velocidrome's Forest & Hills graph: 33 <-> 34, 33 <-> 38 (night twins: 186 <-> 33, 187 <-> 34, 191 <-> 38).
  writeMovesGraph(q, LARGE, { 33: [34, 38], 34: [33], 38: [33] });
  q.cpu.setU16(STAGE_TWINS + 33 * 2, 186);
  q.cpu.setU16(STAGE_TWINS + 186 * 2, 33);
  q.cpu.setU16(STAGE_TWINS + 38 * 2, 191);
  q.cpu.setU16(STAGE_TWINS + 191 * 2, 38);
  q.frame();

  // 1-hop chase: monster in 33, hunter in 38, script runs `3f ff ff 0a` (nearest exit).
  q.cpu.setU16(m + 0x29a, 33);
  q.cpu.setU16(HUNTER + 0x29a, 38);
  q.cpu.setU8(m + 0x503, 1);
  q.cpu.setU16(m + 0x550, 5000);
  q.cpu.setU8(m + 0x298, 1);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 60, "reachable in moves: area timer cut");
  q.callMove(m, 0xffff, 0x0a);
  assert.equal(q.cpu.u16(m + 0x2e0), 38, "rewrote 0xFFFF to hunter's area 38");
  assert.equal(
    q.cpu.u32(m + 0x4fc),
    0x09f10103,
    "3F resume mapped back from stack copy to real pc+3",
  );
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 60, "mode 9 gets chase speed");

  // 2-hop chase: monster in 34, hunter in 38 -> shortest first hop is 33 (not 38, which 34 has no edge to).
  q.cpu.setU16(m + 0x29a, 34);
  q.cpu.setU16(HUNTER + 0x29a, 38);
  q.callMove(m, 0xffff, 0x0a);
  assert.equal(q.cpu.u16(m + 0x2e0), 33, "2-hop BFS picks first hop 33");

  // Night twin match: monster in 186 (night 33), hunter in 191 (night 38) -> picks hop 38.
  q.cpu.setU16(m + 0x29a, 186);
  q.cpu.setU16(HUNTER + 0x29a, 191);
  q.callMove(m, 0xffff, 0x0a);
  assert.equal(q.cpu.u16(m + 0x2e0), 38, "night stages match via stage_twins");

  // Unreachable area (e.g. Forest & Hills Area 1 = 32): area timer NOT cut, op 3F NOT redirected, engagement held.
  q.cpu.setU16(EXTERNS.rf_em_chunks + LARGE * 0x1d0 + 0x146, 1800);
  q.cpu.setU16(m + 0x29a, 33);
  q.cpu.setU16(HUNTER + 0x29a, 32);
  q.cpu.setU16(m + 0x514, 100);
  q.cpu.setU16(m + 0x550, 5000);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 5000, "unreachable area doesn't cut area timer");
  assert.equal(q.cpu.u16(m + 0x514), 1800, "engagement still held while hunter is unreachable");
  q.callMove(m, 0xffff, 0x0a);
  assert.equal(q.cpu.u16(m + 0x2e0), 0xffff, "unreachable area doesn't redirect op 3F");
});

/** An elite of a species that leaves an area only when called (set 4), in 33, engaged with the hunter in 38. */
function calledElite(set = 4, walks = 0) {
  const q = quest(100);
  const m = q.monster(0);
  const STATE0 = 0x09f00100;
  giveRoot(q, m, STATE0);
  writeMovesGraph(q, LARGE, { 33: [34, 38], 34: [33], 38: [33] });
  const chunk = EXTERNS.rf_em_chunks + LARGE * 0x1d0;
  q.cpu.setU8(chunk + 0x152, set);
  q.cpu.setU32(chunk + 0x15c, walks);
  q.cpu.setU16(chunk + 0x146, 1800);
  q.frame();
  q.cpu.setU16(m + 0x29a, 33);
  q.cpu.setU16(HUNTER + 0x29a, 38);
  q.cpu.setU8(m + 0x503, 1);
  q.cpu.setU16(m + 0x550, 0);
  q.cpu.setU16(m + 0x54e, 600);
  q.cpu.setU32(m + 0x4cc, 0x09f00200);
  const call = () => [0x544, 0x545, 0x53d].map((at) => q.cpu.u8(m + at));
  const frames = (n: number) => {
    for (let k = 0; k < n; k++) q.frame();
  };
  return { q, m, call, frames, afresh: () => q.cpu.u32(m + 0x4cc) === STATE0 };
}
const NO_CALL = [0, 0, 0];
const CALLED = [1, 1, 0xfd];

test("an elite that only leaves when called is, once it has lingered", () => {
  const { q, m, call, frames, afresh } = calledElite();
  frames(60);
  assert.deepEqual(call(), NO_CALL, "lingering");
  assert.ok(!afresh());
  frames(1);
  assert.deepEqual(call(), CALLED);
  assert.equal(q.cpu.u16(m + 0x54e), 0, "answered at once");
  assert.ok(afresh(), "cut short to hear it");
  q.cpu.setU32(m + 0x4cc, 0x09f00200);
  frames(1);
  assert.ok(!afresh(), "once");
  // With the hunter again: taken back.
  q.cpu.setU16(m + 0x29a, 38);
  frames(1);
  assert.deepEqual(call(), NO_CALL);
});

test("an elite isn't called while its area time runs, or before the wait for a hunter it walked off from", () => {
  const { q, m, call, frames } = calledElite();
  q.cpu.setU16(m + 0x550, 30);
  frames(100);
  assert.deepEqual(call(), NO_CALL, "its time isn't out");
  q.cpu.setU16(m + 0x550, 0);
  frames(1);
  assert.deepEqual(call(), CALLED);
  // Together in 38, then it goes to 33 by itself.
  q.cpu.setU16(m + 0x29a, 38);
  frames(1);
  q.cpu.setU16(m + 0x29a, 33);
  frames(300);
  assert.deepEqual(call(), NO_CALL, "waiting for them");
  frames(1);
  assert.deepEqual(call(), CALLED);
});

test("an elite's call is taken back once it's let go, limping, out of reach or dead", () => {
  const undo: [string, (q: ReturnType<typeof quest>, m: number) => void][] = [
    ["not engaged", (q, m) => q.cpu.setU8(m + 0x503, 0)],
    ["limping", (q, m) => q.cpu.setU8(m + 0x546, 1)],
    ["out of reach", (q) => q.cpu.setU16(HUNTER + 0x29a, 32)],
    ["the hunter between areas", (q) => q.cpu.setU16(HUNTER + 0x29a, 0xffff)],
    ["dead", (q, m) => q.cpu.setU16(m + 0x2e4, 0)],
    ["captured", (q, m) => q.capture(m)],
  ];
  for (const [why, change] of undo) {
    const { q, m, call, frames } = calledElite();
    frames(61);
    assert.deepEqual(call(), CALLED);
    change(q, m);
    frames(1);
    assert.deepEqual(call(), NO_CALL, why);
  }
});

test("an elite whose hunter is out of reach isn't held where it stands", () => {
  const { q, m, frames } = calledElite();
  frames(1);
  assert.equal(q.cpu.u8(m + 0x747), 2, "following");
  q.cpu.setU16(HUNTER + 0x29a, 32);
  q.cpu.setU8(m + 0x747, 0);
  frames(1);
  assert.equal(q.cpu.u8(m + 0x747), 3);
});

test("an elite another console runs isn't sent anywhere from here", () => {
  const { q, m, call, frames, afresh } = calledElite();
  q.cpu.setU8(m + 0x6db, 0);
  frames(70);
  assert.deepEqual(call(), NO_CALL);
  assert.ok(!afresh());
  // Handed over once it's called: the call goes, and it isn't made to notice this hunter where it gets to.
  q.cpu.setU8(m + 0x6db, 1);
  frames(70);
  assert.deepEqual(call(), CALLED);
  q.cpu.setU8(m + 0x6db, 0);
  frames(1);
  assert.deepEqual(call(), NO_CALL);
  q.cpu.setU16(m + 0x29a, 38);
  q.cpu.setU8(m + 0x503, 0);
  q.cpu.setU8(m + 0x6db, 1);
  frames(1);
  assert.equal(q.cpu.u8(m + 0x503), 0);
});

test("an elite whose hunter goes from the fight to where it can't isn't held", () => {
  const { q, m, frames } = calledElite();
  q.cpu.setU16(HUNTER + 0x29a, 33);
  frames(1);
  q.cpu.setU16(HUNTER + 0x29a, 32);
  frames(1);
  assert.equal(q.cpu.u8(m + 0x747), 3);
});

test("an elite another feature holds isn't made to decide by its own chase", () => {
  const { q, m, frames, afresh } = calledElite();
  q.cpu.setU8(m + 0x53d, 0xff);
  frames(70);
  assert.ok(!afresh());
});

test("a console handed an elite knows it has limped into its nest", () => {
  const { q, m, call, frames } = calledElite();
  const nest = 0x09f38000;
  q.cpu.load(nest, [(0xffff << 16) | 33]);
  q.cpu.setU32(EXTERNS.rf_em_chunks + LARGE * 0x1d0 + 0x1a8, nest);
  q.cpu.setU8(m + 0x6db, 0);
  q.cpu.setU8(m + 0x546, 1);
  frames(2);
  q.cpu.setU8(m + 0x546, 0);
  q.cpu.setU8(m + 0x6db, 1);
  frames(70);
  assert.deepEqual(call(), NO_CALL);
});

test("an elite that no longer follows walks free until it isn't aware", () => {
  const { q, m, frames } = calledElite();
  frames(1);
  const mark = () => q.cpu.u8(m + 0x747);
  assert.equal(mark(), 2);
  q.cpu.setU8(m + 0x546, 1);
  frames(1);
  assert.equal(mark(), 3, "limping off");
  q.cpu.setU8(m + 0x546, 0);
  q.cpu.setU8(m + 0x503, 0);
  frames(1);
  assert.equal(mark(), 3, "aware, not engaged");
  q.cpu.setU8(m + 0x4b9, 0);
  frames(1);
  assert.equal(mark(), 0);
});

test("a captured elite lies where it is, its hunter in the next area", () => {
  const { q, m, frames, afresh } = calledElite();
  frames(1);
  q.capture(m);
  frames(70);
  assert.ok(!afresh());
  assert.notEqual(q.cpu.u8(m + 0x747), 2, "not after them");
});

test("an elite's call is over the game's own, and leaves Hunted's and Bulldrome Stand's holds be", () => {
  for (const [held, after] of [
    [0x90, CALLED],
    [0xfe, [0, 0, 0xfe]],
    [0xff, [0, 0, 0xff]],
  ] as const) {
    const { q, m, call, frames } = calledElite();
    frames(60);
    q.cpu.setU8(m + 0x53d, held);
    frames(1);
    assert.deepEqual(call(), after, held.toString(16));
  }
  // A call of the game's own stands while the elite makes none.
  const { q, m, call, frames } = calledElite();
  q.cpu.setU8(m + 0x544, 1);
  q.cpu.setU8(m + 0x545, 3);
  q.cpu.setU8(m + 0x53d, 0x90);
  frames(2);
  assert.deepEqual(call(), [1, 3, 0x90]);
});

test("an elite called to the next area still knows the hunter there, and decides afresh", () => {
  const forgets = (q: ReturnType<typeof quest>, m: number) => {
    for (const at of [0x4b9, 0x503]) q.cpu.setU8(m + at, 0);
    q.cpu.setU32(m + 0x4cc, 0x09f00200);
  };
  const known = (q: ReturnType<typeof quest>, m: number) =>
    [0x4b9, 0x503].map((at) => q.cpu.u8(m + at));
  for (const late of [0, 50]) {
    const { q, m, frames, afresh } = calledElite();
    frames(61);
    q.cpu.setU16(m + 0x29a, 38);
    frames(late);
    forgets(q, m);
    frames(1);
    assert.deepEqual(known(q, m), [1, 1], `forgot ${late} frames after it arrived`);
    assert.equal(q.cpu.u16(m + 0x514), 1800);
    assert.ok(afresh());
    // Only as it arrives: losing them later is the game's.
    forgets(q, m);
    frames(1);
    assert.deepEqual(known(q, m), [0, 0], "once");
    assert.ok(!afresh());
  }
  const later = calledElite();
  later.frames(61);
  later.q.cpu.setU16(later.m + 0x29a, 38);
  later.frames(70);
  forgets(later.q, later.m);
  later.frames(1);
  assert.deepEqual(known(later.q, later.m), [0, 0], "long after it arrived");
  // Lost before it's out, as to a Dung Bomb: lost.
  const lost = calledElite();
  lost.frames(61);
  forgets(lost.q, lost.m);
  lost.frames(1);
  lost.q.cpu.setU16(lost.m + 0x29a, 38);
  lost.frames(1);
  assert.deepEqual(known(lost.q, lost.m), [0, 0]);
  // The hunter back in Base Camp by then, or where it can't go: not noticed. Between areas: once they're out.
  for (const [goal, noticed] of [
    [32, 0],
    [40, 0],
    [0xffff, 1],
    [34, 1],
  ] as const) {
    const gone = calledElite();
    gone.frames(61);
    gone.q.cpu.setU16(gone.m + 0x29a, 38);
    forgets(gone.q, gone.m);
    gone.q.cpu.setU16(HUNTER + 0x29a, goal);
    gone.frames(1);
    if (goal === 0xffff) {
      assert.deepEqual(known(gone.q, gone.m), [0, 0], "between areas");
      gone.q.cpu.setU16(HUNTER + 0x29a, 38);
    }
    gone.frames(1);
    assert.deepEqual(known(gone.q, gone.m), [noticed, noticed], `the hunter in ${goal}`);
  }
  // One in the air decides once it's down.
  const air = calledElite();
  air.frames(61);
  air.q.cpu.setU16(air.m + 0x29a, 38);
  forgets(air.q, air.m);
  air.q.cpu.setU8(air.m + 0x280, 2);
  air.frames(1);
  assert.ok(!air.afresh());
  air.q.cpu.setU8(air.m + 0x280, 0);
  air.frames(1);
  assert.ok(air.afresh());
});

test("an elite called in vain leaves its area later as any other", () => {
  const forgets = (q: ReturnType<typeof quest>, m: number) => {
    for (const at of [0x4b9, 0x503]) q.cpu.setU8(m + at, 0);
  };
  // [why, what happens before it has left, what's undone after it]
  const cases: [string, (q: ReturnType<typeof quest>, m: number) => void][] = [
    ["the hunter came back", (q) => q.cpu.setU16(HUNTER + 0x29a, 33)],
    ["the hunter out of reach", (q) => q.cpu.setU16(HUNTER + 0x29a, 32)],
    ["limping", (q, m) => q.cpu.setU8(m + 0x546, 1)],
  ];
  for (const [why, change] of cases) {
    const { q, m, frames } = calledElite();
    frames(61);
    change(q, m);
    frames(1);
    q.cpu.setU16(m + 0x29a, 34);
    q.cpu.setU8(m + 0x546, 0);
    forgets(q, m);
    frames(1);
    assert.deepEqual(
      [0x4b9, 0x503].map((at) => q.cpu.u8(m + at)),
      [0, 0],
      why,
    );
  }
});

test("an elite another feature holds isn't taken for a called one", () => {
  const { q, m, frames } = calledElite();
  q.cpu.setU8(m + 0x53d, 0xff); // Hunted's
  frames(70);
  q.cpu.setU8(m + 0x53d, 0);
  q.cpu.setU16(HUNTER + 0x29a, 32); // out of reach: not called now
  for (const at of [0x4b9, 0x503]) q.cpu.setU8(m + at, 0);
  frames(1);
  assert.equal(q.cpu.u8(m + 0x503), 0, "it doesn't notice them again");
});

test("a called elite in a reaction as it arrives notices the hunter once it's over", () => {
  const { q, m, frames, afresh } = calledElite();
  frames(61);
  q.cpu.setU16(m + 0x29a, 38);
  for (const at of [0x4b9, 0x503]) q.cpu.setU8(m + at, 0);
  q.cpu.setU32(m + 0x4cc, 0x09f00200);
  q.cpu.setU8(m + 0x4c1, 0x30);
  frames(1);
  assert.equal(q.cpu.u8(m + 0x503), 0);
  q.cpu.setU8(m + 0x4c1, 0);
  frames(1);
  assert.deepEqual([q.cpu.u8(m + 0x4b9), q.cpu.u8(m + 0x503)], [1, 1]);
  assert.ok(afresh());
});

test("a called elite yet to decide as a Dung Bomb gets it is left to go", () => {
  for (const bomb of [0, 1]) {
    const { q, m, frames, afresh } = calledElite();
    frames(61);
    q.cpu.setU16(m + 0x29a, 38);
    for (const at of [0x4b9, 0x503]) q.cpu.setU8(m + at, 0);
    q.cpu.setU32(m + 0x4cc, 0x09f00200);
    q.cpu.setU8(m + 0x280, 2); // still in the air
    frames(1);
    assert.ok(!afresh());
    q.cpu.native.set(DUNG, () => bomb);
    frames(1);
    q.cpu.setU8(m + 0x280, 0);
    frames(1);
    assert.equal(afresh(), !bomb);
  }
});

test("an elite that leaves by itself, or answers no call, isn't called or cut short", () => {
  for (const [set, walks] of [
    [7, 0x09f30000],
    [0, 0],
  ] as const) {
    const { call, frames, afresh } = calledElite(set, walks);
    frames(70);
    assert.deepEqual(call(), NO_CALL, `set ${set}`);
    assert.ok(!afresh());
  }
  const walker = calledElite(4, 0x09f30000);
  walker.frames(61);
  assert.deepEqual(walker.call(), CALLED, "the dromes' script needs it, walks or not");
});

test("walks monsters don't chase into areas outside their walks graph", () => {
  const q = quest(100);
  const m = q.monster(0);
  // Kut-Ku's Forest & Hills walks graph: Area 1 (32) is absent.
  writeWalksGraph(q, LARGE, { 33: [34, 37], 34: [33], 37: [33, 40], 40: [37] });
  q.cpu.setU16(EXTERNS.rf_em_chunks + LARGE * 0x1d0 + 0x146, 1800);
  q.frame();

  // Hunter in Area 1 (32, not in walks): doesn't cut timer or redirect op 06.
  q.cpu.setU16(m + 0x29a, 33);
  q.cpu.setU16(HUNTER + 0x29a, 32);
  q.cpu.setU8(m + 0x503, 1);
  q.cpu.setU16(m + 0x550, 5000);
  q.cpu.setU16(m + 0x514, 100);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 5000, "unreachable area keeps area timer");
  assert.equal(q.cpu.u16(m + 0x514), 1800, "engagement held");
  q.callRoute(m, [3, 0, 0, 34]);
  assert.equal(q.cpu.u16(m + 0x504), 34, "op 06 left alone for unreachable hunter");

  // Hunter moves into Area 5 (40, reachable in 2 hops): chased immediately.
  q.cpu.setU16(HUNTER + 0x29a, 40);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 60, "reachable area cuts timer");
  q.callRoute(m, [3, 0, 0, 34]);
  assert.equal(q.cpu.u16(m + 0x504), 40, "op 06 redirected to hunter's reachable area");
});

test("an elite in flight takes the shortest way to a hunter next door, not right round the map", () => {
  const TWINS: Record<number, number> = { 156: 70, 157: 71, 158: 72, 159: 73, 160: 75, 153: 67 };
  for (const night of [false, true]) {
    const q = quest(100);
    const m = q.monster(0);
    const here = (area: number) => (night ? TWINS[area]! : area);
    // Congalala's in the Jungle: a ring with a spur, by day whatever the time.
    writeWalksGraph(q, LARGE, {
      153: [160],
      156: [157, 159],
      157: [156, 158],
      158: [157, 160],
      159: [156, 160],
      160: [153, 158, 159],
    });
    for (const [day, dark] of Object.entries(TWINS)) {
      q.cpu.setU16(STAGE_TWINS + Number(day) * 2, dark);
      q.cpu.setU16(STAGE_TWINS + dark * 2, Number(day));
    }
    const list = EXTERNS.rf_chase_stage_lists + MAP * 8;
    const stages = 0x09f50000;
    const all = [151, ...Object.keys(TWINS).map((a) => here(Number(a)))];
    q.cpu.setU32(list - 4, all.length);
    q.cpu.setU32(list, stages);
    all.forEach((area, k) => q.cpu.setU16(stages + k * 2, area));
    q.cpu.setU16(EXTERNS.rf_em_chunks + LARGE * 0x1d0 + 0x146, 1800);
    q.frame();

    const fly = (from: number, to: number, goal: number, hunter: number) => {
      q.cpu.setU16(m + 0x29a, here(from));
      q.cpu.setU16(HUNTER + 0x29a, here(hunter));
      q.cpu.setU8(m + 0x503, 1);
      q.cpu.setU8(m + 0x298, 2);
      q.cpu.setU8(m + 0x280, 2);
      q.cpu.setU16(m + 0x506, 3);
      for (const at of [0x504, 0x2e0]) q.cpu.setU16(m + at, here(to));
      for (const at of [0x508, 0x540]) q.cpu.setU16(m + at, here(goal));
      q.frame();
      assert.equal(q.cpu.u16(m + 0x504), q.cpu.u16(m + 0x2e0));
      assert.equal(q.cpu.u16(m + 0x508), q.cpu.u16(m + 0x540));
      return [q.cpu.u16(m + 0x2e0), q.cpu.u16(m + 0x540)];
    };
    const ways = (...areas: number[]) => areas.map(here);
    const when = night ? "by night" : "by day";
    // The hunter is where it came from: it lands there, as its next area is its goal.
    assert.deepEqual(fly(157, 158, 158, 156), ways(156, 156), when);
    // Its goal is the hunter's area already, but it's going the long way.
    assert.deepEqual(fly(157, 158, 156, 156), ways(156, 156), when);
    // Two areas off: by the nearer side of the ring.
    assert.deepEqual(fly(156, 157, 157, 160), ways(159, 160), when);
    // On the right way: as it was.
    assert.deepEqual(fly(158, 160, 153, 153), ways(160, 153), when);
  }
});

test("a nest-limping elite stays in its nest while still wounded, and chases again if it heals", () => {
  const q = quest(100);
  const m = q.monster(0);
  const LIMP_AREAS = 0x09f40000;
  q.cpu.setU32(EXTERNS.rf_em_chunks + LARGE * 0x1d0 + 0x1a8, LIMP_AREAS);
  q.cpu.setU16(LIMP_AREAS, 40);
  q.cpu.setU16(LIMP_AREAS + 2, 0xffff);
  q.frame();

  // Monster limps at 120 HP in area 37.
  q.cpu.setU16(m + 0x2e4, 120);
  q.cpu.setU16(m + 0x29a, 37);
  q.cpu.setU16(HUNTER + 0x29a, 37);
  q.cpu.setU8(m + 0x503, 1);
  q.cpu.setU8(m + 0x546, 1);
  q.frame();

  // Arrives in its nest (area 40): game clears MONSTER_LIMP = 0, hunter leaves for area 37.
  q.cpu.setU8(m + 0x546, 0);
  q.cpu.setU16(m + 0x29a, 40);
  q.cpu.setU16(HUNTER + 0x29a, 37);
  q.cpu.setU16(m + 0x550, 5000);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 5000, "stays in nest while still at/below limp HP");
  q.callRoute(m, [3, 0, 0, 33]);
  assert.equal(q.cpu.u16(m + 0x504), 33, "op 06 not redirected out of nest");

  // After sleeping and healing above limp HP: chases again (waits 10 s since it left area 37).
  q.cpu.setU16(m + 0x2e4, 200);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 300, "healed above limp HP: chases again");
  q.callRoute(m, [3, 0, 0, 33]);
  assert.equal(q.cpu.u16(m + 0x504), 37);
});

test("Velocidrome scenario: limps away via 3f ff ff, fights without false recall, then chases across hops", () => {
  const q = quest(100);
  const m = q.monster(0);
  const STATE0_SCRIPT = 0x09be04f0;
  giveRoot(q, m, STATE0_SCRIPT);
  // Velocidrome's Forest & Hills movement graph (no limp_areas).
  writeMovesGraph(q, LARGE, { 33: [34, 38], 34: [33], 38: [33] });
  q.frame();

  // Fighting in 33, then drops to low HP and limps away via `3f ff ff 0a`.
  q.cpu.setU16(m + 0x29a, 33);
  q.cpu.setU16(HUNTER + 0x29a, 33);
  q.cpu.setU8(m + 0x503, 1);
  q.cpu.setU8(m + 0x546, 1);
  q.frame();
  q.callMove(m, 0xffff, 0x0a);
  assert.equal(q.cpu.u16(m + 0x2e0), 0xffff, "limping flee left to the game");

  // Arrives in 34: game clears MONSTER_LIMP, mode 9 and 0x4fc, leaving stale DEST_AREA = 0xFFFF.
  q.cpu.setU16(m + 0x29a, 34);
  q.cpu.setU8(m + 0x546, 0);
  q.cpu.setU16(m + 0x506, 0);
  q.cpu.setU32(m + 0x4fc, 0);
  q.cpu.setU16(m + 0x500, 5); // combat state
  q.cpu.setU32(m + 0x4cc, 0x09be05b8);
  q.cpu.setU16(m + 0x550, 5000);

  // Hunter follows to 34 and fights it: stale 0xFFFF must NOT trigger recall!
  q.cpu.setU16(HUNTER + 0x29a, 34);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x500), 5, "stays in combat, never recalled into state 2 roam");
  assert.equal(q.cpu.u32(m + 0x4cc), 0x09be05b8);

  // Hunter leaves 34 for 38 (2 hops away): Velocidrome cuts timer and follows 34 -> 33 -> 38.
  q.cpu.setU16(HUNTER + 0x29a, 38);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 60, "cuts area timer to follow");
  q.callMove(m, 0xffff, 0x0a);
  assert.equal(q.cpu.u16(m + 0x2e0), 33, "hop 1: 34 -> 33");

  // Arrives in 33, still chasing hunter in 38: hop 2 goes straight to 38.
  q.cpu.setU16(m + 0x29a, 33);
  q.cpu.setU16(m + 0x506, 0);
  q.cpu.setU32(m + 0x4fc, 0);
  q.cpu.setU16(m + 0x550, 5000);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 60, "cuts area timer in intermediate area");
  q.callMove(m, 0xffff, 0x0a);
  assert.equal(q.cpu.u16(m + 0x2e0), 38, "hop 2: 33 -> 38");
});

test("elites follow only where the renderer was found, on the stage lists and AI ops of the disc", () => {
  const stages = { manager: 0x09a4f060, lists: 0x09ce470c };
  const ops = { calls: [], opRoute: OP_ROUTE, opMove: OP_MOVE, stageTwins: STAGE_TWINS };
  assert.deepEqual(chaseExterns(stages, ops), {
    rf_chase_stage_manager: 0x09a4f060,
    rf_chase_stage_lists: 0x09ce470c,
    rf_chase_op_route: OP_ROUTE,
    rf_chase_op_move: OP_MOVE,
    rf_chase_stage_twins: STAGE_TWINS,
  });
  assert.deepEqual(rendererExterns(0x089cbbe4, 7), {
    rf_elite_renderer: 0x089cbbe4,
    rf_elite_chase: 2,
  });
  assert.deepEqual(rendererExterns("no renderer", 7), { rf_elite_renderer: 7, rf_elite_chase: 1 });
});

/* The card's town HUD and layout, on each disc: JP's loads the HUD earlier in the card. */
const CARD_HUDS = { EU: 0x089cbbec, US: 0x089cbd0c, JP: 0x089c6cbc, FUC: 0x089c6cbc };
/* The Quest Board's page of a posted quest. */
const BOARD_PAGES = { EU: 0x09a90858, US: 0x09a90958, JP: 0x09a8b8d8, FUC: 0x09a8b8d8 };
for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(
    `${region}: the quest card's band and chase AI ops are found`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const { ovl } = game.lobbyTask;
      const card = findEliteCard(ovl.reader.buf, ovl.loadBase, game.eboot!);
      assert.ok(typeof card !== "string", String(card));
      assert.equal(card.externs.rf_card_hud, CARD_HUDS[region]);
      const { rf_elite_band_x: x, rf_elite_band_y: y, rf_elite_band_w: w } = card.externs;
      assert.deepEqual([x, y, w], [236, 59, 232]);
      const find = (externs: Record<string, number>) =>
        findBoardPage(ovl.reader.buf, ovl.loadBase, externs);
      const page = find(card.externs);
      assert.ok(typeof page !== "string", String(page));
      assert.equal(page.target, BOARD_PAGES[region]);
      assert.equal(
        typeof find({ ...card.externs, rf_elite_band_y: 60 }),
        "string",
        "laid out alike",
      );
      const ops = findChaseOps(game.gameTask);
      assert.ok(typeof ops !== "string", String(ops));
      assert.equal(ops.calls.length, 2);
      // Aggression alone tells a captured monster from the next in its body too.
      const settings = { ...defaultWhetstoneSettings(), "elites.enabled": false };
      const base = findMonsterBase({
        context: { game, settings },
        sites: { segment: codeSegment(game.eboot!) },
      } as unknown as LoaderPlan);
      assert.ok(base && typeof base !== "string", String(base));
      assert.ok(base.rf_quest && base.rf_spawn_record);
    },
  );
}

/** `rf_elite_is(m, roll)`: 0 unknown, 1 no, 2 yes. */
const eliteIs = (q: ReturnType<typeof quest>, m: number, roll = 1) =>
  q.cpu.call(q.g.symbol("rf_elite_is"), [m, roll]);
const leave = (q: { cpu: ReturnType<typeof quest>["cpu"] }, m: number) =>
  q.cpu.setU8(m + 4, q.cpu.u8(m + 4) & ~1);

test("one the hunter hasn't met is told an elite by the roll meeting it makes", () => {
  for (const chance of [0, 50, 100]) {
    const q = quest(chance);
    const slots = [0, 1, 2, 3].map((k) => q.monster(k));
    slots.forEach((m) => leave(q, m));
    q.frame();
    const told = slots.map((m) => eliteIs(q, m));
    for (const m of slots) q.cpu.setU8(m + 4, 3);
    q.frame();
    const met = slots.map((m) => (q.cpu.u16(m + 0x41e) > 480 ? 2 : 1));
    assert.deepEqual(told, met, `${chance}%`);
    assert.deepEqual(
      slots.map((m) => eliteIs(q, m)),
      met,
      `${chance}%, once met`,
    );
    assert.deepEqual(
      slots.map((m) => eliteIs(q, m, 0)),
      [1, 1, 1, 1],
      "no emergency's",
    );
    q.cpu.setU8(QUEST, 1);
    assert.deepEqual(
      slots.map((m) => eliteIs(q, m)),
      [0, 0, 0, 0],
      "the hunt is over",
    );
  }
});

test("online, whether one is an elite waits for the poster's round, which no other settles", () => {
  const rounds = byRound(20);
  for (const [k, elite] of rounds.entries()) {
    const q = party();
    q.takes(MAC.host);
    q.task("lobby_task");
    q.frame();
    q.task("game_task");
    q.clock(200000);
    q.header(ONE_MONSTER);
    const m = q.monster(0);
    leave(q, m);
    // One that rolls for nothing: its record isn't in the quest's table.
    q.monster(3);
    q.frame();
    assert.equal(eliteIs(q, m), 0);
    q.hears(MAC.host, k + 1);
    q.frame();
    q.frame();
    assert.equal(eliteIs(q, m), elite ? 2 : 1, `the host's round ${k + 1}`);
    q.cpu.setU8(m + 4, 3);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x41e), elite ? 720 : 480);
  }
});
