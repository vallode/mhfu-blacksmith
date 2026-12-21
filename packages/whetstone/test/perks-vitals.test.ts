import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { HOOK } from "../src/patches/game-hooks.js";
import { MODE, monsterHpObjects } from "../src/patches/monster-hp.js";
import { perksObjects } from "../src/patches/perks.js";
import { GAME_TASK, HUD, bootBlob, spawnRecords } from "./game.js";
import { RED, fills, gauge, recordGauges, rows, type Draw } from "./monster-gauge.js";
import { PERKS_OFF } from "./perks-externs.js";
import { perkSaveBit } from "./perks-route.js";
import { saved } from "./save-data.js";

const HUNTER = 0x09b30000;
const MANAGER = 0x09b60000;
const MANAGER_GLOBAL = 0x08a62c80;
const UNITS = 0x09b90000;
const UNITS_GLOBAL = 0x08a62c84;
const EM_CHUNKS = 0x09b80000;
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
  rf_perks_vitals_hud_fill: 0x0882d6f0,
  rf_perks_vitals_hud_sprite: 0x0882af70,
  rf_perks_vitals_hud_sprites: 0x089391a8,
  rf_quest: QUEST_GLOBAL,
  rf_spawn_record: 0x0886dd3c,
  rf_felyne_units: UNITS_GLOBAL,
  rf_party_save: 0x089cc438,
  rf_party_players: 0x09a4f0c4,
  rf_party_unit: 0x088dcebc,
};

/** Monster health's own names for the same routines and tables, and the map's test. */
const MAP_SHOWS = 0x08844578;
const MONSTER_HP_EXTERNS = {
  rf_game_task: GAME_TASK,
  rf_monsters: MANAGER_GLOBAL,
  rf_em_chunks: EM_CHUNKS,
  rf_hud_frame: EXTERNS.rf_perks_vitals_hud_frame,
  rf_hud_fill: EXTERNS.rf_perks_vitals_hud_fill,
  rf_hud_sprite: EXTERNS.rf_perks_vitals_hud_sprite,
  rf_hud_sprites: EXTERNS.rf_perks_vitals_hud_sprites,
  rf_map_shows: MAP_SHOWS,
};

interface QuestOptions {
  found?: boolean;
  units?: boolean;
  /** Links monster health too, in this mode. */
  monsterHp?: keyof typeof MODE;
}

/** The blob, the HUD hook and a quest: the gauge routines record what they draw. */
function quest({ found = true, units = true, monsterHp }: QuestOptions = {}) {
  const g = bootBlob({
    objects: [...perksObjects(), ...(monsterHp ? monsterHpObjects() : [])],
    externs: {
      ...EXTERNS,
      ...(found ? {} : { rf_perks_vitals: 0 }),
      ...(units ? {} : { rf_felyne_units: 0 }),
      ...(monsterHp ? { ...MONSTER_HP_EXTERNS, rf_monster_hp_mode: MODE[monsterHp] } : {}),
    },
    hooks: { originals: [{ hook: HOOK.hud, target: GAUGES }] },
    stubs: new Map([
      [GAUGES, 0x5678],
      [MAP_SHOWS, 0],
    ]),
  });
  const { cpu } = g;
  const hooks = g.hooks!;

  const draws: Draw[] = [];
  recordGauges(
    cpu,
    {
      frame: EXTERNS.rf_perks_vitals_hud_frame,
      fill: EXTERNS.rf_perks_vitals_hud_fill,
      sprite: EXTERNS.rf_perks_vitals_hud_sprite,
      sprites: EXTERNS.rf_perks_vitals_hud_sprites,
    },
    draws,
  );
  const record = spawnRecords(cpu, EXTERNS);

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
  /** The comrade in the units table's `slot` (1, or 2 with Second Comrade): a Felyne, active, with health. */
  const comrade = ({
    hp = 65,
    max = 130,
    species = 0x0c,
    active = true,
    present = true,
    slot = 1,
  } = {}) => {
    const c = 0x09b50000 + (slot - 1) * 0x1000;
    cpu.setU32(UNITS + 0xc + 4 * slot, present ? c : 0);
    cpu.setU8(c + 0x1e8, species);
    cpu.setU8(c + 0x4, active ? 1 : 0);
    cpu.setU16(c + 0x2e4, hp);
    cpu.setU16(c + 0x41e, max);
    return c;
  };
  const own = (...names: string[]) => {
    for (const n of names) {
      const k = at(n);
      {
        const b = perkSaveBit(k);
        cpu.setU32(b.at, (cpu.u32(b.at) | b.mask) >>> 0);
      }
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
  // A HUD frame: the game's gauges, then the blob's hook 1.
  const frame = () => {
    draws.length = 0;
    assert.equal(cpu.call(hooks.stubs[0]!, [HUD]), 0x5678, "the gauges' result is passed back");
    return draws.map((d) => ({ ...d }));
  };
  /**
   * The game's name plates: the party's places are the units table's slots, the hunter's own
   * place 0, and `hunters` online players' units in the places after it (before the comrades').
   */
  const plates = () => {
    const save = 0x09300000;
    const players = 0x09310000;
    cpu.setU32(EXTERNS.rf_party_save, save);
    cpu.setU32(EXTERNS.rf_party_players, players);
    cpu.native.set(EXTERNS.rf_party_unit, () => cpu.u32(UNITS + 0xc + 4 * cpu.reg[5]!));
  };
  return { cpu, own, watchful, comrade, monster, record, frame, draws, plates };
}

test("an owned Vitals draws its monster's gauge under the name plate", () => {
  const q = quest();
  q.own("Rathian Vitals");
  q.monster(0, RATHIAN, { hp: 300, max: 480 });
  assert.deepEqual(q.frame(), gauge(91, 60));
});

test("with monster health in, it draws the Vitals gauge with its own: one gauge, whatever its mode", () => {
  for (const mode of ["off", "painted"] as const) {
    const q = quest({ monsterHp: mode });
    q.monster(0, RATHALOS);
    q.monster(1, RATHIAN, { hp: 300, max: 480 });
    assert.deepEqual(q.frame(), [], `${mode}: neither Vitals is owned, nor the map marked`);
    q.own("Rathian Vitals");
    assert.deepEqual(q.frame(), gauge(91, 60), mode);
  }
  // The owned monster has a gauge before a hit, spotted or not; one that isn't owned or spotted has none.
  const q = quest({ monsterHp: "always" });
  q.own("Rathian Vitals");
  q.monster(0, RATHALOS, { hp: 120, max: 480 });
  q.monster(1, RATHIAN, { hp: 300, max: 480 });
  assert.deepEqual(q.frame(), gauge(91, 60));
});

test("a Vitals covers its monster, its subspecies and its rare species, and no other", () => {
  const q = quest();
  q.own("Rathian Vitals");
  for (const species of [RATHIAN, PINK_RATHIAN, GOLD_RATHIAN]) {
    q.monster(0, species);
    assert.equal(rows(q.frame()).length, 1, `${species} has a gauge`);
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
  assert.deepEqual(rows(q.frame()), [91, 103]);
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
  assert.deepEqual(q.frame(), gauge(91, 96));
  q.monster(0, RATHIAN, { hp: 600, max: 480 });
  assert.equal(fills(q.frame())[0]!.w, 96);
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

const GREEN = [0x10, 0xc0, 0x10];
const line = (w: number, colour: number[]) => ({ what: "fill", x: 8, y: 92, w, h: 2, colour });

test("Watchful Eye draws a green line the width of the comrade's plate, and monster rows start below it", () => {
  const q = quest();
  q.comrade({ hp: 65, max: 130 });
  assert.deepEqual(q.frame(), [], "not owned: nothing");
  q.watchful();
  assert.deepEqual(q.frame(), [line(48, GREEN)]);
  q.own("Rathian Vitals");
  q.monster(0, RATHIAN);
  assert.deepEqual(rows(q.frame()), [95], "the monster's gauge 4 pixels lower");
});

test("Watchful Eye gives each of two comrades a line under its own name plate", () => {
  for (const withPlates of [false, true]) {
    const q = quest();
    if (withPlates) q.plates();
    q.watchful();
    q.comrade({ hp: 96, max: 96 });
    q.comrade({ hp: 96, max: 96, slot: 2 });
    q.frame();
    q.comrade({ hp: 48, max: 96, slot: 2 });
    const second = (w: number, colour: number[]) => ({ ...line(w, colour), y: 112 });
    assert.deepEqual(
      q.frame(),
      [line(96, GREEN), second(96, RED), second(95, GREEN)],
      `${withPlates ? "the game's plates" : "no plate code"}: the second is the third plate's`,
    );
    q.own("Rathian Vitals");
    q.monster(0, RATHIAN);
    const frame = q.frame();
    assert.deepEqual(rows(frame), [115], "the monster's gauge under the lowest line");
    q.comrade({ present: false, slot: 2 });
    q.frame();
    assert.deepEqual(rows(q.frame()), [95], "back under the one line when the second goes home");
  }
});

test("Watchful Eye puts a second comrade's line under the plate it has, by the plates the game draws", () => {
  const q = quest();
  q.plates();
  q.watchful();
  q.comrade({ hp: 96, max: 96, slot: 2 });
  assert.deepEqual(
    q.frame(),
    [{ ...line(96, GREEN), y: 92 }],
    "no first comrade: the second plate",
  );
  // Another hunter in place 1 takes the second plate, so the comrade in slot 2 is the third.
  const other = 0x09320000;
  q.cpu.setU32(UNITS + 0xc + 4, other);
  q.cpu.setU32(other + 4, 1);
  q.cpu.setU8(0x09300000 + 0x30 + 0x8c, 1);
  assert.deepEqual(q.frame(), [{ ...line(96, GREEN), y: 112 }]);
});

test("Watchful Eye tracks each comrade's health on its own", () => {
  const q = quest();
  q.watchful();
  q.comrade({ hp: 96, max: 96 });
  q.comrade({ hp: 96, max: 96, slot: 2 });
  q.frame();
  q.comrade({ hp: 48, max: 96, slot: 2 });
  const f = q.frame();
  assert.deepEqual(
    f.filter((d) => d.y === 92),
    [line(96, GREEN)],
    "the first's is untouched",
  );
  assert.deepEqual(
    f.filter((d) => d.y === 112),
    [
      { ...line(96, RED), y: 112 },
      { ...line(95, GREEN), y: 112 },
    ],
    "the second's slides",
  );
});

test("online, the Vitals gauges go under the other hunters' name plates, a plate lower for each", () => {
  const q = quest();
  q.own("Rathian Vitals");
  q.monster(0, RATHIAN);
  const save = 0x09300000;
  const players = 0x09310000;
  q.cpu.setU32(EXTERNS.rf_party_save, save);
  q.cpu.setU32(EXTERNS.rf_party_players, players);
  const units = new Map<number, number>();
  q.cpu.native.set(EXTERNS.rf_party_unit, () => units.get(q.cpu.reg[5]!) ?? 0);
  const hunters = [91, 95, 115, 135];
  for (let place = 1; place < 4; place++) {
    const unit = 0x09320000 + place * 0x2000;
    units.set(place, unit);
    q.cpu.setU32(unit + 4, 1);
    q.cpu.setU8(save + 0x30 + place * 0x8c, 1);
    assert.deepEqual(rows(q.frame()), [hunters[place]], `${place + 1} hunters`);
  }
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
