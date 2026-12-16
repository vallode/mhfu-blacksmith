import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { HOOK } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { GAME_TASK, HUD, bootBlob } from "./game.js";
import { PERKS_OFF } from "./perks-externs.js";
import { saved } from "./save-data.js";

const HUNTER = 0x09b30000;
const MANAGER = 0x09b60000;
const MANAGER_GLOBAL = 0x08a62c80;
const UNITS = 0x09b90000;
const UNITS_GLOBAL = 0x08a62c84;
const EM_CHUNKS = 0x09b80000;
const QUEST = 0x09a05dc0;
const QUEST_GLOBAL = 0x08a62c7c;
const GAUGES = 0x088405e4;
const AREA = 100;
/** Species: Rathian and its subspecies/rare species, Yian Kut-Ku's, Rathalos, Bulldrome, a small one. */
const RATHIAN = 1;
const PINK_RATHIAN = 37;
const GOLD_RATHIAN = 42;
const KUT_KU = 6;
const RATHALOS = 11;
const BULLDROME = 68;
const SMALL = 35;
/** `struct rf_save_data`'s perks (`blob/rf.h`): a bit per perk owned. */
const PERKS = saved("perks");
/** The tree's perks by name, in their order (`blob/perks-chart.h`). */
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
  rf_perks_site: 0xffff,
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
  rf_perks_vitals: 1,
  rf_perks_vitals_site: 0xffff,
  rf_perks_vitals_game_task: GAME_TASK,
  rf_perks_vitals_monsters: MANAGER_GLOBAL,
  rf_perks_vitals_em_chunks: EM_CHUNKS,
  rf_perks_vitals_hud_frame: 0x0882ac18,
  rf_perks_vitals_hud_cap: 0x0882a9dc,
  rf_perks_vitals_hud_fill: 0x0882d6f0,
  rf_perks_vitals_hud_sprite: 0x0882af70,
  rf_perks_vitals_hud_sprites: 0x089391a8,
  rf_perks_vitals_quest: QUEST_GLOBAL,
  rf_perks_vitals_spawn_record: 0x0886dd3c,
  rf_felyne_units: UNITS_GLOBAL,
};

interface Draw {
  what: "frame" | "cap" | "fill" | "sprite";
  x: number;
  y: number;
  w?: number;
  h?: number;
  colour?: number[];
  sprite?: number[];
}

/** The blob, the HUD hook and a quest: the gauge routines record what they draw. */
function quest({ found = true, units = true } = {}) {
  const g = bootBlob({
    objects: perksObjects(),
    externs: found
      ? { ...EXTERNS, ...(units ? {} : { rf_felyne_units: 0 }) }
      : { ...EXTERNS, rf_perks_vitals: 0 },
    hooks: { originals: [{ hook: HOOK.hud, target: GAUGES }] },
    stubs: new Map([[GAUGES, 0x5678]]),
  });
  const { cpu } = g;
  const hooks = g.hooks!;

  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  const draws: Draw[] = [];
  cpu.native.set(EXTERNS.rf_perks_vitals_hud_frame, () => {
    assert.equal(arg(0), HUD);
    draws.push({ what: "frame", x: arg(1), y: arg(2), w: arg(3) });
    return 0;
  });
  cpu.native.set(
    EXTERNS.rf_perks_vitals_hud_cap,
    () => (draws.push({ what: "cap", x: arg(1), y: arg(2) }), 0),
  );
  cpu.native.set(EXTERNS.rf_perks_vitals_hud_fill, () => {
    draws.push({ what: "fill", x: arg(1), y: arg(2), w: arg(3), colour: [arg(5), arg(6), arg(7)] });
    return 0;
  });
  // The stretching sprite routine reads its record as the game does: table + index × 12.
  cpu.native.set(EXTERNS.rf_perks_vitals_hud_sprite, () => {
    const record = (EXTERNS.rf_perks_vitals_hud_sprites + Math.imul(cpu.reg[9]!, 12)) >>> 0;
    const sprite = [0, 2, 4, 6, 8, 10].map((k) => (cpu.u16(record + k) << 16) >> 16);
    draws.push({ what: "sprite", x: arg(1), y: arg(2), w: arg(3), h: cpu.reg[8]! >>> 0, sprite });
    return 0;
  });
  // The quest's spawn records, by monster: the lookup returns one or 0.
  const records = new Map<number, number>();
  cpu.native.set(EXTERNS.rf_perks_vitals_spawn_record, () => {
    assert.equal(arg(0), QUEST);
    return records.get(arg(1)) ?? 0;
  });
  cpu.setU32(QUEST_GLOBAL, QUEST);

  // game_task is loaded and the HUD shows the hunter.
  cpu.write(GAME_TASK + 0x20, Buffer.from("game_task\0"));
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU16(HUNTER + 0x29a, AREA);
  cpu.setU32(MANAGER_GLOBAL, MANAGER);
  cpu.setU32(UNITS_GLOBAL, UNITS);
  for (const em of [RATHIAN, PINK_RATHIAN, GOLD_RATHIAN, KUT_KU, RATHALOS, BULLDROME]) {
    cpu.setU8(EM_CHUNKS + em * 0x1d0 + 0x14f, 1);
  }
  cpu.setU8(EM_CHUNKS + SMALL * 0x1d0 + 0x14f, 0);

  g.init();
  /** Watchful Eye, by its bit in felyne_perks (`blob/perks-felyne.c`). */
  const watchful = () => cpu.setU32(saved("felyne_perks"), (1 << 25) >>> 0);
  /** The comrade in the units table's slot 1: a Felyne, active, with health. */
  const comrade = ({ hp = 65, max = 130, species = 0x0c, active = true, present = true } = {}) => {
    const c = 0x09b50000;
    cpu.setU32(UNITS + 0xc + 4, present ? c : 0);
    cpu.setU8(c + 0x1e8, species);
    cpu.setU8(c + 0x4, active ? 1 : 0);
    cpu.setU16(c + 0x2e4, hp);
    cpu.setU16(c + 0x41e, max);
    return c;
  };
  const own = (...names: string[]) => {
    for (const n of names) {
      const k = at(n);
      cpu.setU32(PERKS + (k >> 5) * 4, cpu.u32(PERKS + (k >> 5) * 4) | (1 << (k & 31)));
    }
  };
  /** A monster in `slot`: active and large, in the hunter's area, with health. */
  const monster = (
    slot: number,
    species: number,
    { hp = 300, max = 480, area = AREA, active = true } = {},
  ) => {
    const m = 0x09b40000 + slot * 0x1000;
    cpu.setU32(MANAGER + 0x1220 + slot * 4, m);
    cpu.setU8(m + 0x1e8, species);
    cpu.setU8(m + 0x4, active ? 1 : 0);
    cpu.setU16(m + 0x29a, area);
    cpu.setU16(m + 0x2e4, hp);
    cpu.setU16(m + 0x41e, max);
    return m;
  };
  /** The monster's spawn record, as the capture code leaves it (state 8) or not (0). */
  const record = (m: number, state: number) => {
    const r = 0x09a10000 + records.size * 60;
    cpu.setU16(r + 0x2e, state);
    records.set(m, r);
  };
  // A HUD frame: the game's gauges, then the blob's hook 1.
  const frame = () => {
    draws.length = 0;
    assert.equal(cpu.call(hooks.stubs[0]!, [HUD]), 0x5678, "the gauges' result is passed back");
    return draws.map((d) => ({ ...d }));
  };
  return { cpu, own, watchful, comrade, monster, record, frame, draws };
}

test("an owned Vitals draws its monster's gauge under the name plate", () => {
  const q = quest();
  q.own("Rathian Vitals");
  q.monster(0, RATHIAN, { hp: 300, max: 480 });
  assert.deepEqual(q.frame(), [
    { what: "frame", x: 28, y: 92, w: 80 },
    // The stamina gauge's cap (sprite 6 at 52, 44), read right to left.
    { what: "sprite", x: 4, y: 92, w: 24, h: 12, sprite: [76, 44, -24, 12, -0x7fff, 0] },
    { what: "cap", x: 108, y: 92 },
    { what: "fill", x: 28, y: 93, w: 50, colour: [0xc0, 0x10, 0x10] },
  ]);
});

test("a Vitals covers its monster, its subspecies and its rare species, and no other", () => {
  const q = quest();
  q.own("Rathian Vitals");
  for (const species of [RATHIAN, PINK_RATHIAN, GOLD_RATHIAN]) {
    q.monster(0, species);
    assert.equal(q.frame().length, 4, `${species} has a gauge`);
  }
  for (const species of [RATHALOS, KUT_KU, BULLDROME]) {
    q.monster(0, species);
    assert.deepEqual(q.frame(), [], `${species} has none`);
  }
});

test("nothing is drawn without an owned Vitals, and other tracks' gauges stay off", () => {
  const q = quest();
  q.monster(0, RATHIAN);
  q.own("Rathian Sighting", "Rathian Tracks", "Rathian Nerve", "Rathian Trophy");
  assert.deepEqual(q.frame(), []);
});

test("two owned monsters stack, and a third waits below the two rows", () => {
  const q = quest();
  q.own("Rathian Vitals", "Kut-Ku Vitals", "Rathalos Vitals");
  q.monster(0, RATHIAN);
  q.monster(1, KUT_KU);
  q.monster(2, RATHALOS);
  const frames = q.frame().filter((d) => d.what === "frame");
  assert.deepEqual(frames, [
    { what: "frame", x: 28, y: 92, w: 80 },
    { what: "frame", x: 28, y: 106, w: 80 },
  ]);
});

test("a dead, captured, inactive, elsewhere or small monster has no gauge", () => {
  const q = quest();
  q.own("Rathian Vitals");
  const m = q.monster(0, RATHIAN, { hp: 0 });
  assert.deepEqual(q.frame(), [], "dead");

  q.monster(0, RATHIAN);
  q.record(m, 8);
  assert.deepEqual(q.frame(), [], "captured");

  q.record(m, 1);
  q.monster(0, RATHIAN, { active: false });
  assert.deepEqual(q.frame(), [], "inactive");

  q.monster(0, RATHIAN, { area: AREA + 1 });
  assert.deepEqual(q.frame(), [], "another area");

  q.monster(0, SMALL);
  assert.deepEqual(q.frame(), [], "a small monster");
});

test("a full-health monster's fill is the whole bar, and more HP than max is clamped", () => {
  const q = quest();
  q.own("Rathian Vitals");
  q.monster(0, RATHIAN, { hp: 480, max: 480 });
  assert.deepEqual(
    q.frame().filter((d) => d.what === "fill"),
    [{ what: "fill", x: 28, y: 93, w: 80, colour: [0xc0, 0x10, 0x10] }],
  );
  q.monster(0, RATHIAN, { hp: 600, max: 480 });
  assert.equal(q.frame().filter((d) => d.what === "fill")[0]!.w, 80);
});

test("with the HUD hidden, or the track not found, nothing is drawn", () => {
  const q = quest();
  q.own("Rathian Vitals");
  q.monster(0, RATHIAN);
  q.cpu.setU32(HUD + 0x1194, 2);
  assert.deepEqual(q.frame(), [], "hidden");

  const missing = quest({ found: false });
  missing.own("Rathian Vitals");
  missing.monster(0, RATHIAN);
  assert.deepEqual(missing.frame(), [], "the track's code wasn't found");
});

const RED = [0xc0, 0x10, 0x10];
const GREEN = [0x10, 0xc0, 0x10];
const line = (w: number, colour: number[]) => ({ what: "fill", x: 8, y: 92, w, colour });

test("Watchful Eye draws a green line the width of the comrade's plate, and monster rows start below it", () => {
  const q = quest();
  q.comrade({ hp: 65, max: 130 });
  assert.deepEqual(q.frame(), [], "not owned: nothing");
  q.watchful();
  assert.deepEqual(q.frame(), [line(48, GREEN)]);
  q.own("Rathian Vitals");
  q.monster(0, RATHIAN);
  const frames = q.frame().filter((d) => d.what === "frame");
  assert.deepEqual(
    frames.map((d) => d.y),
    [96],
    "the monster's gauge 4 pixels lower",
  );
});

test("Watchful Eye's green slides to the health, over the health just lost in red", () => {
  const q = quest();
  q.watchful();
  q.comrade({ hp: 96, max: 96 });
  assert.deepEqual(q.frame(), [line(96, GREEN)], "full health is the plate's whole width");
  q.comrade({ hp: 48, max: 96 });
  assert.deepEqual(q.frame(), [line(96, RED), line(95, GREEN)], "a point a frame");
  for (let k = 0; k < 28; k++) q.frame();
  assert.deepEqual(q.frame(), [line(96, RED), line(66, GREEN)], "the red holds");
  for (let k = 0; k < 100; k++) q.frame();
  assert.deepEqual(q.frame(), [line(48, GREEN)], "then drains away");
  q.comrade({ hp: 50, max: 96 });
  assert.deepEqual(q.frame(), [line(49, GREEN)], "healing slides up");
});

test("Watchful Eye shows nothing for an empty slot, or an inactive comrade, or another species", () => {
  const q = quest();
  q.watchful();
  assert.deepEqual(q.frame(), [], "the slot is empty");
  q.comrade({ hp: 96, max: 96 });
  assert.deepEqual(q.frame(), [line(96, GREEN)], "the comrade is in the units slot");
  q.comrade({ present: false });
  assert.deepEqual(q.frame(), [], "the slot is emptied");
  q.comrade({ active: false });
  assert.deepEqual(q.frame(), []);
  q.comrade({ species: 6 });
  assert.deepEqual(q.frame(), []);
  q.comrade({ hp: 0, max: 130 });
  assert.deepEqual(q.frame(), [], "no fill at 0 HP");

  q.comrade({ hp: 96, max: 96 });
  q.cpu.setU32(UNITS_GLOBAL, 0);
  assert.deepEqual(q.frame(), [], "no unit manager");
  q.cpu.setU32(UNITS_GLOBAL, UNITS);
  q.cpu.setU32(HUD + 0x530, 0);
  assert.deepEqual(q.frame(), [], "no hunter in the HUD");
  q.cpu.setU32(HUD + 0x530, HUNTER);
  assert.deepEqual(q.frame(), [line(96, GREEN)], "back with its health");

  const noUnits = quest({ units: false });
  noUnits.watchful();
  noUnits.comrade({ hp: 96, max: 96 });
  assert.deepEqual(noUnits.frame(), [], "no unit manager extern");
});
