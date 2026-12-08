import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE, HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const HUD_UPDATE = 0x0890e120;
const HAS_SKILL = 0x088d6a1c;
const SET_MOTION = 0x088d5c74;
const FIND_SPOT = 0x0886cea8;
const HUD = 0x09a04ba0;
const HUNTER = 0x09b30000;
const SPOT = 0x09b60000;
const CAMERA_GLOBAL = 0x08a631b0;
const CAMERA = 0x09b70000;
const RUN_A = 0x09b71000;
const RUN_B = 0x09b71004;
const DCACHE = 0x0890e070;
const ICACHE = 0x0890e080;
/** The run's two original 5.0 `lui` words, and the 6.25 Sprinter writes. */
const RUN_STEP_OFF = 0x3c0340a0;
const RUN_STEP_ON = 0x3c0340c8;
/** Our three calls, at the start of the calls array: the two motion starts, then the skill check. */
const MOTION_SITE = FIRST_CALL_SITE;
const TAIL = 0;
const BODY = 1;
const SKILL = 2;
const CALLS = [0x09b90000, 0x09b90004, 0x09b90008];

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
  rf_perks_motion: 1,
  rf_perks_motion_site: MOTION_SITE,
  rf_perks_motion_find_spot: FIND_SPOT,
  rf_perks_motion_run_a: RUN_A,
  rf_perks_motion_run_b: RUN_B,
  rf_perks_motion_camera: CAMERA_GLOBAL,
  rf_perks_motion_hunter: 0xa84,
  sceKernelDcacheWritebackAll: DCACHE,
  sceKernelIcacheInvalidateAll: ICACHE,
};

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
/** `struct rf_save_data`'s perks (`blob/rf.h`): a bit per perk owned. */
const PERKS = SAVE + 0x666e0 + 0x7c4;

const f32 = (value: number): number => {
  const bytes = Buffer.alloc(4);
  bytes.writeFloatLE(value);
  return bytes.readUInt32LE(0);
};
const readF32 = (cpu: Cpu, address: number): number => cpu.bytes(address, 4).readFloatLE(0);

/** A pointer number to species table: Kirin, Bulldrome and Rathian, the rest none. */
function speciesTable() {
  const table = Buffer.alloc(1088);
  table[100] = 33; // Kirin
  table[101] = 68; // Bulldrome
  table[102] = 1; // Rathian
  return table;
}

/** The blob and its hooks, the spot array and the hunter set up. */
function world(extra: Record<string, number> = {}) {
  const blob = linkBlob(
    [...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()],
    BLOB,
    { ...EXTERNS, ...extra },
    Infinity,
    { rf_perks_motion_species: speciesTable() },
  );
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [{ hook: HOOK.questFrame, target: HUD_UPDATE }],
    undefined,
    undefined,
    [],
    CALLS.map((call, k) => ({
      call,
      target: k === SKILL ? HAS_SKILL : SET_MOTION,
    })),
  );
  cpu.load(HOOKS, hooks.code);
  cpu.native.set(HUD_UPDATE, () => 0);
  let motions = 0;
  let skills = 0;
  cpu.native.set(SET_MOTION, () => {
    motions++;
    return 0;
  });
  cpu.native.set(HAS_SKILL, () => {
    skills++;
    return 0;
  });
  let found = false;
  cpu.native.set(FIND_SPOT, () => (found ? SPOT : 0));
  let invalidations = 0;
  cpu.native.set(DCACHE, () => 0);
  cpu.native.set(ICACHE, () => {
    invalidations++;
    return 0;
  });

  cpu.setU32(CAMERA_GLOBAL, CAMERA);
  cpu.setU32(CAMERA + 0xa84, HUNTER);
  cpu.setU32(RUN_A, RUN_STEP_OFF);
  cpu.setU32(RUN_B, RUN_STEP_OFF);
  cpu.setU32(HUNTER + 0x94, f32(2.0));
  cpu.setU32(HUNTER + 0xd4, f32(2.0));
  cpu.setU32(HUNTER + 0x414, 60);

  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  const own = (...names: string[]) => {
    for (const name of names) {
      const k = at(name);
      cpu.setU32(PERKS + (k >> 5) * 4, cpu.u32(PERKS + (k >> 5) * 4) | (1 << (k & 31)));
    }
  };
  const disown = (...names: string[]) => {
    for (const name of names) {
      const k = at(name);
      cpu.setU32(PERKS + (k >> 5) * 4, cpu.u32(PERKS + (k >> 5) * 4) & ~(1 << (k & 31)));
    }
  };
  /** The spot find_spot returns: its pointer number, and whether it's a carve. */
  const spot = ({ pointer = 100, kind = 2 } = {}) => {
    found = true;
    cpu.setU16(SPOT + 0x10, pointer);
    cpu.setU16(SPOT + 0x12, 2);
    cpu.setU16(SPOT + 0x14, kind);
  };
  const action = (id: number) => cpu.setU8(HUNTER + 0x299, id);
  const timer = () => cpu.u32(HUNTER + 0x414);
  const rateA = () => readF32(cpu, HUNTER + 0x94);
  const rateB = () => readF32(cpu, HUNTER + 0xd4);
  const motionStart = (site: number) => {
    cpu.call(hooks.calls[site]!, [HUNTER, 0x1a3, -6, 0]);
    return motions;
  };
  const skillCheck = () => cpu.call(hooks.calls[SKILL]!, [HUNTER, 0x8b]) >>> 0;
  const frame = () => cpu.call(hooks.stubs[0]!, [HUD]);
  return {
    cpu,
    blob,
    own,
    disown,
    spot,
    noSpot: () => {
      found = false;
    },
    action,
    timer,
    rateA,
    rateB,
    motionStart,
    skillCheck,
    frame,
    motions: () => motions,
    skills: () => skills,
    invalidations: () => invalidations,
    runA: () => cpu.u32(RUN_A),
    runB: () => cpu.u32(RUN_B),
  };
}

test("unowned leaves the game's calls, timer and rates", () => {
  const w = world();
  w.spot();
  w.action(74);
  assert.equal(w.motionStart(BODY), 1, "the game's set-motion still runs");
  assert.equal(w.timer(), 60);
  w.frame();
  assert.equal(w.rateA(), 2.0);
  assert.equal(w.rateB(), 2.0);

  w.action(71);
  assert.equal(w.skillCheck(), 0, "the game's has_skill still runs");
  assert.equal(w.skills(), 1);
});

test("Kirin Lore speeds a Kirin carve: rates and timer together", () => {
  const w = world();
  w.spot({ pointer: 100 });
  w.own("Kirin Lore");
  w.action(74);
  assert.equal(w.motionStart(BODY), 1);
  assert.equal(w.timer(), 46, "60 / 1.3");
  w.frame();
  assert.ok(Math.abs(w.rateA() - 2.6) < 1e-6);
  assert.ok(Math.abs(w.rateB() - 2.6) < 1e-6);
});

test("a Field Guide is half as much faster as a Lore", () => {
  const w = world();
  w.spot({ pointer: 101 });
  w.own("Field Guide: 1 Star");
  w.action(124);
  assert.equal(w.motionStart(TAIL), 1);
  assert.equal(w.timer(), 52, "60 / 1.15");
  w.frame();
  assert.ok(Math.abs(w.rateA() - 2.3) < 1e-6);
  assert.ok(Math.abs(w.rateB() - 2.3) < 1e-6);
});

test("a guide's Sighting row names the monster, not the Lore that hangs off it", () => {
  const w = world();
  w.spot({ pointer: 102 });
  w.own("Field Guide: 2 Stars");
  w.action(74);
  w.motionStart(BODY);
  assert.equal(w.timer(), 52, "Rathian is a 2-star island");
  w.frame();
  assert.ok(Math.abs(w.rateA() - 2.3) < 1e-6);

  // Kirin is only a Lore, not an island on the 3-to-5-star row.
  w.spot({ pointer: 100 });
  w.action(74);
  w.cpu.setU32(HUNTER + 0x414, 60);
  w.motionStart(BODY);
  assert.equal(w.timer(), 60, "the guide doesn't cover Kirin");
  w.cpu.setU32(HUNTER + 0x94, f32(2.0));
  w.cpu.setU32(HUNTER + 0xd4, f32(2.0));
  w.frame();
  assert.equal(w.rateA(), 2.0);
});

test("a guide the monster isn't on leaves its Lore alone", () => {
  const w = world();
  w.spot({ pointer: 100 });
  w.own("Kirin Lore", "Field Guide: G Rank");
  w.action(74);
  w.motionStart(BODY);
  assert.equal(w.timer(), 46);
  w.frame();
  assert.ok(Math.abs(w.rateA() - 2.6) < 1e-6);
});

test("a faster rate the game set is never lowered", () => {
  const w = world();
  w.spot({ pointer: 100 });
  w.own("Field Guide: G Rank");
  w.cpu.setU32(HUNTER + 0x94, f32(2.8));
  w.cpu.setU32(HUNTER + 0xd4, f32(2.8));
  w.action(74);
  w.motionStart(BODY);
  w.frame();
  assert.ok(Math.abs(w.rateA() - 2.8) < 1e-6);
  assert.ok(Math.abs(w.rateB() - 2.8) < 1e-6);
});

test("Forager answers High Speed Gathering for a hand gather only", () => {
  const w = world();
  w.own("Forager");
  w.action(71);
  assert.equal(w.skillCheck(), 1, "the hunter has the skill");
  assert.equal(w.skills(), 0, "the game's own check didn't run");

  w.action(74);
  assert.equal(w.skillCheck(), 0);
  assert.equal(w.skills(), 1, "a carve is the game's check");
});

test("other areas, kinds, pointers and actions are left alone", () => {
  const w = world();
  w.own("Kirin Lore");

  w.noSpot();
  w.action(74);
  w.motionStart(BODY);
  assert.equal(w.timer(), 60, "no spot where the hunter is");

  w.spot({ pointer: 100, kind: 3 });
  w.action(74);
  w.motionStart(BODY);
  assert.equal(w.timer(), 60, "a mine");

  w.spot({ pointer: 500 });
  w.action(74);
  w.motionStart(BODY);
  assert.equal(w.timer(), 60, "a monster with no perk");

  w.spot({ pointer: 100 });
  w.action(71);
  w.motionStart(TAIL);
  assert.equal(w.timer(), 60, "a hand gather");
  w.frame();
  assert.equal(w.rateA(), 2.0);
});

test("a quest load forgets the carve being played", () => {
  const w = world();
  w.spot({ pointer: 100 });
  w.own("Kirin Lore");
  w.action(74);
  w.motionStart(BODY);
  w.frame();
  assert.ok(Math.abs(w.rateA() - 2.6) < 1e-6);

  w.cpu.setU32(HUNTER + 0x94, f32(2.0));
  w.cpu.setU32(HUNTER + 0xd4, f32(2.0));
  w.cpu.call(w.blob.symbols.get("rf_hook3")!, [0]);
  w.frame();
  assert.equal(w.rateA(), 2.0);
});

test("Quick Sheathe raises the sheathe's rates, never lowering a faster one", () => {
  const w = world();
  w.action(5);
  w.frame();
  assert.equal(w.rateA(), 2.0, "not owned");

  w.own("Quick Sheathe");
  w.frame();
  assert.ok(Math.abs(w.rateA() - 2.6) < 1e-6);
  assert.ok(Math.abs(w.rateB() - 2.6) < 1e-6);

  w.cpu.setU32(HUNTER + 0x94, f32(2.8));
  w.cpu.setU32(HUNTER + 0xd4, f32(2.8));
  w.frame();
  assert.ok(Math.abs(w.rateA() - 2.8) < 1e-6);
});

test("Sprinter rewrites the run's step and raises its rates only when owned", () => {
  const w = world();
  w.action(31);
  w.frame();
  assert.equal(w.runA(), RUN_STEP_OFF);
  assert.equal(w.runB(), RUN_STEP_OFF);
  assert.equal(w.invalidations(), 0, "nothing written");
  assert.equal(w.rateA(), 2.0);

  w.own("Sprinter");
  w.frame();
  assert.equal(w.runA(), RUN_STEP_ON);
  assert.equal(w.runB(), RUN_STEP_ON);
  assert.equal(w.invalidations(), 1, "the I-cache is dropped once");
  assert.ok(Math.abs(w.rateA() - 3.125) < 1e-6);
  assert.ok(Math.abs(w.rateB() - 3.125) < 1e-6);

  w.frame();
  assert.equal(w.invalidations(), 1, "already 6.25: no write");

  w.disown("Sprinter");
  w.frame();
  assert.equal(w.runA(), RUN_STEP_OFF);
  assert.equal(w.runB(), RUN_STEP_OFF);
  assert.equal(w.invalidations(), 2);
});

test("Sprinter puts its step back after the run code loads again", () => {
  const w = world();
  w.action(31);
  w.own("Sprinter");
  w.frame();
  assert.equal(w.runA(), RUN_STEP_ON);

  // A reloaded game_task has the game's 5.0 words again.
  w.cpu.setU32(RUN_A, RUN_STEP_OFF);
  w.cpu.setU32(RUN_B, RUN_STEP_OFF);
  w.frame();
  assert.equal(w.runA(), RUN_STEP_ON);
  assert.equal(w.runB(), RUN_STEP_ON);
  assert.equal(w.invalidations(), 2);
});

test("Sprinter with no first run word writes nothing and raises no rate", () => {
  const w = world({ rf_perks_motion_run_a: 0 });
  w.own("Sprinter");
  w.cpu.setU32(0, 0x12345678);
  w.cpu.native.set(0, () => {
    throw new Error("called 0");
  });
  w.action(31);
  w.frame();
  assert.equal(w.cpu.u32(0), 0x12345678, "nothing written through 0");
  assert.equal(w.runB(), RUN_STEP_OFF, "the other word stays");
  assert.equal(w.invalidations(), 0, "no cache dropped");
  assert.equal(w.rateA(), 2.0, "no rate raised");
  assert.equal(w.rateB(), 2.0);
});
