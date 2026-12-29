import assert from "node:assert/strict";
import { test } from "node:test";
import { HEADER } from "../src/blob/link.js";
import { HOOK } from "../src/patches/game-hooks.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { codeSegment } from "../src/patches/mips.js";
import { MODE, findPlateExterns, monsterHpObjects } from "../src/patches/monster-hp.js";
import { BLOB, GAME_TASK, HUD, HUNTER, bootBlob, spawnRecords } from "./game.js";
import {
  RED,
  YELLOW,
  crowns,
  fills,
  gauge,
  recordGauges,
  rows,
  type Draw,
} from "./monster-gauge.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";
import { saved } from "./save-data.js";

const HUD_UPDATE = 0x0883f270;
const GAUGES = 0x088405e4;
const STATUS_BUILDUP = 0x09c44f08;
const MANAGER = 0x09c10f20;
const EXTERNS = {
  rf_game_task: GAME_TASK,
  rf_monsters: 0x09c121b0,
  rf_em_chunks: 0x09bb89b0,
  rf_hud_frame: 0x0882ac18,
  rf_hud_fill: 0x0882d6f0,
  rf_map_shows: 0x08844578,
  rf_hud_sprite: 0x0882af70,
  rf_hud_sprites: 0x089391a8,
  rf_crowns: 0x08930bdc,
  rf_crown_groups: 0x0899bf40,
  rf_quest: 0x08a62c7c,
  rf_spawn_record: 0x0886dd3c,
  rf_party_save: 0x089cc438,
  rf_party_players: 0x09a4f0c4,
  rf_party_unit: 0x088dcebc,
};
/** The game's save struct and players object, behind rf_party_save and rf_party_players. */
const PARTY_SAVE = 0x09300000;
const PLAYERS = 0x09310000;
/** Other units: a hunter or Comrade a place, 0x2000 apart. */
const UNITS = 0x09320000;
/** Hit records, as the hit function's registers hold them. */
const ATTACK = 0x090c0000;
const HITBOX = 0x090c1000;
const ZONE = 0x090c2000;
const HIT = 0x090c3000;
/** Other hunters' units, and the extern stubs the Guild perks and the pact would define. */
const OTHER_HUNTER = 0x090b8000;
const COMRADE = 0x090b9000;
const PACT_CLOAKED = 0x09f00000;
const VITALS_SHOWS = 0x09f00100;
const AREA = 0x64;
const LARGE = 77;
const SMALL = 35;
const GREAT_THUNDERBUG = 56;
const MINER = 74;
/** Yian Kut-Ku and its subspecies share one crown entry; Rajang (a large monster) has an empty one. */
const SIEGE = 7; // Lao-Shan Lung
const KUT_KU = 6;
const BLUE_KUT_KU = 38;
const RAJANG = 11;

/** The blob, the hooks and a quest in a CPU: the HUD routines record what they draw. */
function quest(
  mode: keyof typeof MODE,
  { crownCode = true, captureCode = true, plateCode = true, hooked = true, guests = true } = {},
) {
  const {
    rf_crowns,
    rf_crown_groups,
    rf_quest,
    rf_spawn_record,
    rf_party_save,
    rf_party_players,
    rf_party_unit,
    ...gauge
  } = EXTERNS;
  const g = bootBlob({
    objects: monsterHpObjects(),
    externs: {
      ...gauge,
      ...(crownCode ? { rf_crowns, rf_crown_groups } : {}),
      ...(captureCode ? { rf_quest, rf_spawn_record } : {}),
      ...(plateCode ? { rf_party_save, rf_party_players, rf_party_unit } : {}),
      rf_monster_hp_mode: MODE[mode],
      ...(guests && { rf_pact_cloaked: PACT_CLOAKED, rf_vitals_shows: VITALS_SHOWS }),
    },
    hooks: {
      originals: [
        { hook: HOOK.questFrame, target: HUD_UPDATE },
        { hook: HOOK.hud, target: GAUGES },
      ],
      ...(hooked && { hit: STATUS_BUILDUP }),
    },
    stubs: new Map([
      [HUD_UPDATE, 0x1234],
      [GAUGES, 0x5678],
    ]),
  });
  const { cpu, blob } = g;
  const hooks = g.hooks!;

  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  const draws: Draw[] = [];
  const { rf_hud_frame, rf_hud_fill, rf_hud_sprite, rf_hud_sprites } = EXTERNS;
  recordGauges(
    cpu,
    { frame: rf_hud_frame, fill: rf_hud_fill, sprite: rf_hud_sprite, sprites: rf_hud_sprites },
    draws,
  );
  const painted = new Set<number>();
  cpu.native.set(EXTERNS.rf_map_shows, () => (painted.has(arg(1)) ? 1 : 0));
  // The pact's Cloaked and the Guild's Vitals perks, as other features answer for a monster.
  const cloaked = new Set<number>();
  const vitals = new Set<number>();
  cpu.native.set(PACT_CLOAKED, () => (cloaked.has(arg(0)) ? 1 : 0));
  cpu.native.set(VITALS_SHOWS, () => (vitals.has(arg(0)) ? 1 : 0));
  cpu.native.set(STATUS_BUILDUP, () => 0x77);
  const record = spawnRecords(cpu, EXTERNS);

  // The party: the hunter in place 0, and unit(players, place) gives each place's unit.
  const units = new Map<number, number>([[0, HUNTER]]);
  cpu.setU32(EXTERNS.rf_party_save, PARTY_SAVE);
  cpu.setU32(EXTERNS.rf_party_players, PLAYERS);
  cpu.native.set(EXTERNS.rf_party_unit, () => {
    assert.equal(arg(0), PLAYERS, "the players object");
    return units.get(arg(1)) ?? 0;
  });
  /** A unit in `place`: a player (its record in the save set) or a Comrade, active or not. */
  const member = (
    place: number,
    { comrade = false, player = !comrade, active = true }: Partial<Record<string, boolean>> = {},
  ) => {
    const at = UNITS + place * 0x2000;
    units.set(place, at);
    cpu.setU32(at + 4, active ? 1 : 0);
    cpu.setU8(at + 0x1e8, comrade ? 12 : 0);
    cpu.setU8(PARTY_SAVE + 0x30 + place * 0x8c, player ? 1 : 0);
    return at;
  };

  // game_task is loaded, the HUD shows the hunter, and the manager holds no one yet.
  cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU16(HUNTER + 0x29a, AREA);
  cpu.setU32(EXTERNS.rf_monsters, MANAGER);
  cpu.setU8(EXTERNS.rf_em_chunks + LARGE * 0x1d0 + 0x14f, 1);
  cpu.setU8(EXTERNS.rf_em_chunks + SMALL * 0x1d0 + 0x14f, 0);
  for (const em of [KUT_KU, BLUE_KUT_KU, RAJANG]) {
    cpu.setU8(EXTERNS.rf_em_chunks + em * 0x1d0 + 0x14f, 1);
  }
  // The HUD's gold crown sprite, and the crown table as the EU disc has these entries.
  cpu.write(EXTERNS.rf_hud_sprites + 32 * 12, sprite(232, 52, 16, 12));
  const groups = 0x0899c000;
  const crownEntry = (i: number, em: number, members: number[], [silver, gold, mini]: number[]) => {
    const at = EXTERNS.rf_crowns + i * 14;
    cpu.setU8(at, i);
    cpu.setU8(at + 3, em);
    cpu.setU16(at + 4, silver!);
    cpu.setU16(at + 6, gold!);
    cpu.setU16(at + 8, mini!);
    const list = groups + em * 8;
    cpu.write(list, Buffer.from([...members, 0xff]));
    for (const member of members) cpu.setU32(EXTERNS.rf_crown_groups + member * 4, list);
  };
  crownEntry(15, LARGE, [LARGE], [119, 123, 90]);
  crownEntry(22, KUT_KU, [KUT_KU, BLUE_KUT_KU], [114, 122, 90]);
  crownEntry(40, RAJANG, [RAJANG], [0, 0, 0]);

  /** A monster in `slot`, `x` along the ground from the hunter, engaged with the hunter unless `engaged` is 0. */
  const monster = (
    slot: number,
    em: number,
    hp: number,
    max: number,
    size = 100,
    { engaged = 1, x = 0 } = {},
  ) => {
    const at = 0x090bd2e0 + slot * 0x53b0;
    cpu.setU8(at + 0x503, engaged);
    cpu.setU32(at + 0x200, f32(x));
    cpu.setU32(MANAGER + 0x1220 + slot * 4, at);
    cpu.setU32(at + 4, 3);
    cpu.setU16(at + 0x29a, AREA);
    cpu.setU8(at + 0x1e8, em);
    cpu.setU16(at + 0x2e4, hp);
    cpu.setU16(at + 0x41e, max);
    cpu.setU16(at + 0x274, size);
    return at;
  };
  // A frame: game_task's HUD update, then the gauge call inside it.
  const frame = () => {
    draws.length = 0;
    cpu.call(hooks.stubs[0]!, [HUD]);
    assert.equal(cpu.call(hooks.stubs[1]!, [HUD]), 0x5678, "the gauges' result is passed back");
    return draws.map((d) => ({ ...d }));
  };
  /**
   * A hit as the game's hit function makes it, from `by` (the hunter's unit unless said otherwise): the
   * registers it holds, and the hook around the status buildup call. `owner` is a barrel bomb's: no
   * attacker, and the unit that set the attack.
   */
  const hit = (target: number, { by = HUNTER, owner = 0 } = {}) => {
    cpu.setU8(ATTACK + 0x0e, owner ? 0xff : 0);
    cpu.setU32(ATTACK + 0x10, owner);
    const regs: [number, number][] = [
      [16, ZONE],
      [17, 40],
      [18, HITBOX],
      [19, target],
      [20, by],
      [21, ATTACK],
      [22, 1],
    ];
    for (const [r, v] of regs) cpu.reg[r] = v;
    assert.equal(cpu.call(hooks.hit!, [target, ATTACK]), 0x77, "the call's result is passed back");
    for (const [r, v] of regs) assert.equal(cpu.reg[r], v, "saved registers are kept");
  };
  g.init();
  return {
    cpu,
    blob,
    hooks,
    hook16: g.symbol("rf_hook16"),
    frame,
    monster,
    painted,
    draws,
    record,
    member,
    units,
    hit,
    cloaked,
    vitals,
  };
}

const f32 = (value: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(value);
  return b.readUInt32LE();
};

/** A record of the HUD's sprite table: u, v, w, h, texture 0x8001, set 0. */
function sprite(u: number, v: number, w: number, h: number) {
  const record = Buffer.alloc(12);
  [u, v, w, h].forEach((n, k) => record.writeInt16LE(n, k * 2));
  record.writeUInt16LE(0x8001, 8);
  return record;
}

test("a large monster gets a slim boss gauge along the bottom edge, with mirrored eye caps on both ends", () => {
  const q = quest("always");
  q.monster(0, LARGE, 300, 480);
  assert.deepEqual(q.frame(), gauge(259, 180));
});

test("the largest and the smallest monsters get the gold crown in the cap's place, as the Guild Card decides", () => {
  const q = quest("always");
  const m = q.monster(0, LARGE, 300, 480);
  // Giadrome: a mini crown at 90 or less, silver from 119, gold from 123.
  const at = (size: number) => {
    q.cpu.setU16(m + 0x274, size);
    return q.frame();
  };
  for (const size of [123, 125, 90, 75]) {
    assert.deepEqual(at(size), gauge(259, 180, { crown: true }), `size ${size}`);
  }
  // Silver is no extreme, and 0 is no size yet, not a tiny monster.
  for (const size of [122, 119, 118, 100, 91, 0]) {
    assert.deepEqual(at(size), gauge(259, 180), `size ${size}`);
  }
});

test("without the disc's crown code the gauge still shows, with no crowns", () => {
  const q = quest("always", { crownCode: false });
  q.monster(0, LARGE, 300, 480, 125);
  const draws = q.frame();
  assert.equal(fills(draws)[0]!.w, 180);
  assert.deepEqual(crowns(draws), []);
});

test("a subspecies takes its group's crown entry, and a monster without thresholds gets none", () => {
  const q = quest("always");
  q.monster(0, BLUE_KUT_KU, 100, 100, 122);
  q.monster(1, KUT_KU, 100, 100, 121);
  q.monster(2, RAJANG, 100, 100, 50);
  assert.deepEqual(crowns(q.frame()), [259]);
});

test("the crown goes with the gauge: none for a monster whose gauge isn't drawn", () => {
  const q = quest("painted");
  const m = q.monster(0, LARGE, 480, 480, 125);
  assert.deepEqual(q.frame(), []);
  q.painted.add(m);
  assert.equal(crowns(q.frame()).length, 1);
  q.cpu.setU32(HUD + 0x1194, 2);
  assert.deepEqual(q.frame(), []);
});

test("small monsters, dead ones, inactive ones and ones in other areas get none", () => {
  const q = quest("always");
  q.monster(0, SMALL, 50, 50);
  q.monster(1, LARGE, 0, 480);
  const inactive = q.monster(2, LARGE, 100, 480);
  q.cpu.setU32(inactive + 4, 2);
  const away = q.monster(3, LARGE, 100, 480);
  q.cpu.setU16(away + 0x29a, AREA + 1);
  assert.deepEqual(q.frame(), []);
});

test("the miner Wyverian gets none, though its species has a stat set", () => {
  const q = quest("always");
  q.cpu.setU8(EXTERNS.rf_em_chunks + MINER * 0x1d0 + 0x14f, 1);
  const miner = q.monster(0, MINER, 3000, 3000);
  q.hit(miner);
  assert.deepEqual(q.frame(), []);
});

test("Great Thunderbug gets none, though its species has a stat set", () => {
  const q = quest("always");
  q.cpu.setU8(EXTERNS.rf_em_chunks + GREAT_THUNDERBUG * 0x1d0 + 0x14f, 1);
  q.monster(0, GREAT_THUNDERBUG, 40, 40);
  assert.deepEqual(q.frame(), []);
});

test("a captured monster's gauge goes, though it has health left", () => {
  const q = quest("always");
  const captured = q.monster(0, LARGE, 300, 480);
  q.record(captured, 0);
  assert.equal(fills(q.frame())[0]!.w, 180);
  // The capture code sets 8 in the record's state; a monster with no record keeps its gauge.
  q.record(captured, 8);
  assert.deepEqual(q.frame(), []);
  // The gauge goes on to another that has spotted the hunter.
  q.monster(1, LARGE, 120, 480);
  assert.deepEqual(rows(q.frame()), [259]);
  assert.equal(fills(q.frame())[0]!.w, 72);
});

test("without the disc's capture code, or outside a quest, a captured monster keeps its gauge", () => {
  const q = quest("always", { captureCode: false });
  q.record(q.monster(0, LARGE, 300, 480), 8);
  assert.equal(fills(q.frame())[0]!.w, 180);
  const r = quest("always");
  r.record(r.monster(0, LARGE, 300, 480), 8);
  r.cpu.setU32(EXTERNS.rf_quest, 0);
  assert.equal(fills(r.frame())[0]!.w, 180);
});

test("the gauge shows only while the map shows the monster, in the painted mode", () => {
  const q = quest("painted");
  const m = q.monster(0, LARGE, 480, 480);
  assert.deepEqual(q.frame(), []);
  q.painted.add(m);
  assert.equal(fills(q.frame())[0]!.w, 288);
});

test("off draws nothing, and a mode chosen in game wins over the disc's", () => {
  const q = quest("off");
  const m = q.monster(0, LARGE, 300, 480);
  assert.deepEqual(q.frame(), []);
  // `struct rf_save_data`'s monster_hp (`blob/rf.h`): the menu's choice + 1.
  const setting = saved("monster_hp");
  q.cpu.setU8(setting, 3); // always
  assert.equal(fills(q.frame())[0]!.w, 180);
  q.cpu.setU8(setting, 2); // on the map
  assert.deepEqual(q.frame(), []);
  q.painted.add(m);
  assert.equal(fills(q.frame())[0]!.w, 180);
});

test("damage leaves a yellow trail that drains three pixels a frame", () => {
  const q = quest("always");
  const m = q.monster(0, LARGE, 480, 480);
  q.frame();
  q.cpu.setU16(m + 0x2e4, 300); // 180 of 288 px
  assert.deepEqual(fills(q.frame()), [
    { what: "fill", x: 276, y: 264, w: 108, h: 3, colour: YELLOW },
    { what: "fill", x: 96, y: 264, w: 180, h: 3, colour: RED },
  ]);
  assert.equal(fills(q.frame())[0]!.w, 105);
  for (let k = 0; k < 34; k++) q.frame();
  assert.deepEqual(
    fills(q.frame()).map((d) => d.colour),
    [RED],
  );
});

test("one gauge, however many large monsters are out", () => {
  const q = quest("always");
  for (let slot = 0; slot < 10; slot++) q.monster(slot, LARGE, 100, 100, 100, { x: slot });
  assert.deepEqual(rows(q.frame()), [259]);
});

test("a hit by the hunter puts the gauge on the monster it hit, nearer ones or not", () => {
  const q = quest("always");
  const near = q.monster(0, LARGE, 100, 100, 100, { x: 10 });
  const far = q.monster(1, LARGE, 60, 100, 100, { x: 900 });
  const farthest = q.monster(2, LARGE, 30, 100, 100, { x: 5000 });
  assert.equal(fills(q.frame())[0]!.w, 288, "the nearest, before a hit");
  q.hit(farthest);
  assert.equal(fills(q.frame())[0]!.w, 87, "the one hit");
  q.hit(far);
  assert.equal(fills(q.frame())[0]!.w, 173);
  q.hit(near);
  assert.equal(fills(q.frame())[0]!.w, 288);
  // One that hasn't spotted the hunter is on a gauge once it's hit.
  const unaware = q.monster(3, LARGE, 50, 100, 100, { engaged: 0 });
  q.hit(unaware);
  assert.deepEqual(rows(q.frame()), [259]);
  assert.equal(fills(q.frame())[0]!.w, 144);
});

test("the gauge stays on the one hit while others come and go, and its trail starts again on another", () => {
  const q = quest("always");
  const a = q.monster(0, LARGE, 480, 480);
  const b = q.monster(1, LARGE, 480, 480);
  q.frame();
  q.hit(b);
  q.frame();
  q.cpu.setU16(a + 0x2e4, 100); // hurt, not by the hunter: not where the gauge goes
  q.cpu.setU16(b + 0x2e4, 300);
  assert.deepEqual(
    fills(q.frame()).map((d) => d.w),
    [108, 180],
    "b's trail",
  );
  q.hit(a);
  assert.deepEqual(
    fills(q.frame()).map((d) => d.colour),
    [RED],
    "no trail from before it was shown",
  );
  assert.equal(fills(q.frame())[0]!.w, 60);
});

test("hits that aren't the hunter's own leave the gauge where it is", () => {
  const q = quest("always");
  const first = q.monster(0, LARGE, 100, 100, 100, { x: 1 });
  const second = q.monster(1, LARGE, 50, 100, 100, { x: 2 });
  q.frame();
  q.hit(second);
  q.frame();
  q.cpu.setU8(COMRADE + 0x1e8, 12);
  q.hit(first, { by: COMRADE });
  q.hit(first, { by: OTHER_HUNTER });
  assert.equal(fills(q.frame())[0]!.w, 144, "a Comrade's and another hunter's");
  // A hit with no attacker (a barrel bomb's blast) is its owner's: the hunter's, or not.
  q.hit(first, { by: 0, owner: COMRADE });
  assert.equal(fills(q.frame())[0]!.w, 144, "a Comrade's bomb");
  q.hit(first, { by: 0, owner: HUNTER });
  assert.equal(fills(q.frame())[0]!.w, 288, "the hunter's bomb");
  // A hit with neither attacker nor owner isn't anyone's.
  q.hit(second, { by: 0 });
  assert.equal(fills(q.frame())[0]!.w, 288, "no one's");
});

test("online, the hunter's hit on a monster another console runs puts the gauge on it, another hunter's doesn't", () => {
  const q = quest("always");
  const near = q.monster(0, LARGE, 100, 100, 100, { x: 1 });
  const far = q.monster(1, LARGE, 50, 100, 100, { x: 5 });
  q.hit(near);
  q.frame();
  q.hit(near);
  const elsewhere = (by: number) => {
    q.cpu.setU8(ATTACK + 0x1e, 40);
    q.cpu.setU8(ATTACK + 0x0e, 0);
    const one = 0x3f800000;
    [far, ATTACK, by, HITBOX, ZONE, 0, 0, 1, 0, one, one, 0].forEach((v, k) =>
      q.cpu.setU32(HIT + k * 4, v),
    );
    const before = Buffer.from(q.cpu.bytes(far, 0x800));
    q.cpu.call(q.hook16, [HIT]);
    assert.deepEqual(q.cpu.bytes(far, 0x800), before, "the monster is only read");
  };
  elsewhere(OTHER_HUNTER);
  assert.equal(fills(q.frame())[0]!.w, 288);
  elsewhere(HUNTER);
  assert.equal(fills(q.frame())[0]!.w, 144);
});

test("hits on small monsters, rocks, the Great Thunderbug, dead or captured monsters, and none, leave the gauge", () => {
  const q = quest("always");
  q.cpu.setU8(EXTERNS.rf_em_chunks + GREAT_THUNDERBUG * 0x1d0 + 0x14f, 1);
  const kept = q.monster(0, LARGE, 100, 100);
  q.frame();
  const small = q.monster(1, SMALL, 50, 50);
  const bug = q.monster(2, GREAT_THUNDERBUG, 40, 40);
  const dead = q.monster(3, LARGE, 0, 100);
  const captured = q.monster(4, LARGE, 80, 100);
  q.record(captured, 8);
  for (const target of [small, bug, dead, captured, 0]) q.hit(target);
  assert.equal(fills(q.frame()).length, 1);
  assert.equal(fills(q.frame())[0]!.w, 288, "still the monster it was on");
  q.hit(kept);
  assert.equal(fills(q.frame())[0]!.w, 288);
});

test("a hit before the HUD has drawn a frame, or with the game's hit hook not linked, changes nothing", () => {
  const q = quest("always");
  const a = q.monster(0, LARGE, 100, 100, 100, { x: 1 });
  const b = q.monster(1, LARGE, 50, 100, 100, { x: 2 });
  q.hit(b); // no frame yet: the hunter isn't known
  assert.equal(fills(q.frame())[0]!.w, 288, "the nearest");
  q.hit(b);
  assert.equal(fills(q.frame())[0]!.w, 144);
  // Without a hit site the hook doesn't exist, and the gauge is the nearest that has spotted the hunter.
  const r = quest("always", { hooked: false });
  r.monster(0, LARGE, 100, 100, 100, { x: 1 });
  r.monster(1, LARGE, 50, 100, 100, { x: 2 });
  assert.equal(r.hooks.hit, undefined);
  assert.equal(fills(r.frame())[0]!.w, 288);
  void a;
});

test("before a hit it's the nearest monster that has spotted the hunter, which it stays on", () => {
  const q = quest("always");
  q.monster(0, LARGE, 100, 100, 100, { x: 100, engaged: 0 });
  const far = q.monster(1, LARGE, 80, 100, 100, { x: 3000 });
  const near = q.monster(2, LARGE, 60, 100, 100, { x: -500 });
  assert.equal(fills(q.frame())[0]!.w, 173, "the nearest of those that have spotted the hunter");
  // Nearer ground doesn't take the gauge off the one it's on.
  q.cpu.setU32(far + 0x200, f32(0));
  q.cpu.setU32(near + 0x200, f32(1000));
  assert.equal(fills(q.frame())[0]!.w, 173);
  // Distance is on the ground: the height counts for nothing.
  const q2 = quest("always");
  q2.monster(0, LARGE, 100, 100);
  const high = q2.monster(1, LARGE, 50, 100);
  q2.cpu.setU32(high + 0x204, f32(9000));
  q2.cpu.setU32(q2.cpu.u32(MANAGER + 0x1220) + 0x208, f32(5));
  assert.equal(fills(q2.frame())[0]!.w, 144);
});

test("a faraway monster is still compared: distances are capped, and the first keeps a tie", () => {
  const q = quest("always");
  q.monster(0, LARGE, 100, 100, 100, { x: -40000 });
  q.monster(1, LARGE, 50, 100, 100, { x: 30000 });
  assert.equal(fills(q.frame())[0]!.w, 288, "both as far as the cap");
  const r = quest("always");
  r.monster(0, LARGE, 100, 100, 100, { x: -40000 });
  r.monster(1, LARGE, 50, 100, 100, { x: 29000 });
  assert.equal(fills(r.frame())[0]!.w, 144, "29000 is nearer");
});

test("no gauge before a hit while no large monster has spotted the hunter, but a siege monster always has", () => {
  const q = quest("always");
  q.cpu.setU8(EXTERNS.rf_em_chunks + SIEGE * 0x1d0 + 0x14f, 1);
  q.monster(0, LARGE, 100, 100, 100, { engaged: 0 });
  assert.deepEqual(q.frame(), []);
  // Another hunter's bit, not the hunter's own, says nothing of this one.
  q.monster(1, LARGE, 100, 100, 100, { engaged: 0b0010 });
  assert.deepEqual(q.frame(), []);
  q.monster(2, LARGE, 100, 100, 100, { engaged: 0b0001 });
  assert.deepEqual(rows(q.frame()), [259]);
  const s = quest("always");
  s.cpu.setU8(EXTERNS.rf_em_chunks + SIEGE * 0x1d0 + 0x14f, 1);
  s.monster(0, SIEGE, 100, 100, 100, { engaged: 0 });
  assert.deepEqual(rows(s.frame()), [259]);
  // The hunter in another player slot has that slot's bit.
  const t = quest("always");
  t.cpu.setU16(HUNTER + 0x1e6, 2);
  t.monster(0, LARGE, 100, 100, 100, { engaged: 0b0001 });
  assert.deepEqual(t.frame(), [], "slot 0's bit");
  t.monster(1, LARGE, 100, 100, 100, { engaged: 0b0100 });
  assert.deepEqual(rows(t.frame()), [259]);
});

test("once the monster it was on dies, leaves, is captured or goes inactive, the gauge goes to the nearest that has spotted the hunter, or none", () => {
  const q = quest("always");
  const hit = q.monster(0, LARGE, 100, 100, 100, { x: 1 });
  const other = q.monster(1, LARGE, 40, 100, 100, { x: 5, engaged: 1 });
  const unaware = q.monster(2, LARGE, 20, 100, 100, { x: 2, engaged: 0 });
  q.hit(hit);
  assert.equal(fills(q.frame())[0]!.w, 288);
  q.cpu.setU16(hit + 0x2e4, 0); // dies
  assert.equal(
    fills(q.frame())[0]!.w,
    116,
    "to the one that has spotted the hunter, not the nearer",
  );
  q.cpu.setU16(hit + 0x2e4, 100); // alive again, new memory: not remembered
  assert.equal(fills(q.frame())[0]!.w, 116);
  q.hit(hit);
  q.cpu.setU16(hit + 0x29a, AREA + 1); // leaves the area
  assert.equal(fills(q.frame())[0]!.w, 116);
  q.cpu.setU16(hit + 0x29a, AREA);
  q.hit(hit);
  q.cpu.setU32(hit + 4, 2); // inactive
  assert.equal(fills(q.frame())[0]!.w, 116);
  q.cpu.setU32(hit + 4, 3);
  q.hit(hit);
  q.record(hit, 8); // captured
  assert.equal(fills(q.frame())[0]!.w, 116);
  q.record(other, 8);
  assert.deepEqual(q.frame(), [], "none has spotted the hunter");
  void unaware;
});

test("a quest's end forgets the monster: the next one's, in the same memory, isn't on a gauge before a hit", () => {
  const q = quest("always");
  const m = q.monster(0, LARGE, 100, 100, 100, { engaged: 0 });
  q.frame();
  q.hit(m);
  assert.equal(fills(q.frame())[0]!.w, 288);
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task\0"));
  assert.deepEqual(q.frame(), []);
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  assert.deepEqual(q.frame(), [], "not hit in this quest, and has not spotted the hunter");
  // Nor a hunter's hit in the village: it has no unit to be.
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task\0"));
  q.frame();
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  q.hit(m);
  assert.deepEqual(q.frame(), [], "the hunter isn't known until the HUD has drawn");
  // Without a hunter or monsters, the same.
  q.cpu.setU32(HUD + 0x530, 0);
  assert.deepEqual(q.frame(), []);
  q.cpu.setU32(HUD + 0x530, HUNTER);
  q.cpu.setU32(EXTERNS.rf_monsters, 0);
  assert.deepEqual(q.frame(), []);
});

test("the mode still decides: on the map the monster hit shows only while painted, else another painted one", () => {
  const q = quest("painted");
  const a = q.monster(0, LARGE, 100, 100, 100, { x: 1 });
  const b = q.monster(1, LARGE, 50, 100, 100, { x: 2 });
  q.hit(a);
  assert.deepEqual(q.frame(), [], "unpainted");
  q.painted.add(b);
  assert.equal(fills(q.frame())[0]!.w, 144, "the painted one that has spotted the hunter");
  q.painted.add(a);
  q.hit(a);
  assert.equal(fills(q.frame())[0]!.w, 288);
  // Hit but not painted any more: gone, then back once painted, on the fallback's choice.
  q.painted.delete(a);
  assert.equal(fills(q.frame())[0]!.w, 144);
  q.painted.add(a);
  assert.equal(fills(q.frame())[0]!.w, 144, "it stays on the one it moved to");
});

test("a Vitals perk shows its monster in any mode, and the pact's Cloaked hides one whatever shows it", () => {
  const q = quest("off");
  const a = q.monster(0, LARGE, 100, 100, 100, { x: 1 });
  const b = q.monster(1, LARGE, 50, 100, 100, { x: 2 });
  assert.deepEqual(q.frame(), [], "off, and no perk shows one");
  q.vitals.add(b);
  assert.equal(fills(q.frame())[0]!.w, 144);
  q.hit(a);
  assert.equal(fills(q.frame())[0]!.w, 144, "a hit on a monster no perk shows");
  q.vitals.add(a);
  q.hit(a);
  assert.equal(fills(q.frame())[0]!.w, 288);
  q.cloaked.add(a);
  assert.equal(fills(q.frame())[0]!.w, 144, "cloaked: not shown, whatever perk or hit");
  const r = quest("always");
  const c = r.monster(0, LARGE, 100, 100);
  r.cloaked.add(c);
  r.hit(c);
  assert.deepEqual(r.frame(), []);
  // A monster a perk shows needn't have spotted the hunter to have the gauge before a hit.
  const p = quest("off");
  const unaware = p.monster(0, LARGE, 100, 100, 100, { engaged: 0 });
  assert.deepEqual(p.frame(), []);
  p.vitals.add(unaware);
  assert.deepEqual(rows(p.frame()), [259]);
  // Without the perks or the pact in the blob, nothing is asked of them.
  const s = quest("off", { guests: false });
  s.monster(0, LARGE, 100, 100);
  assert.deepEqual(s.frame(), []);
  const t = quest("always", { guests: false });
  t.monster(0, LARGE, 100, 100);
  assert.equal(fills(t.frame()).length, 1);
});

test("nothing is drawn while the HUD hides the gauges or outside game_task", () => {
  const q = quest("always");
  q.monster(0, LARGE, 100, 100);
  q.cpu.setU32(HUD + 0x1194, 2);
  assert.deepEqual(q.frame(), []);
  q.cpu.setU32(HUD + 0x1194, 0);
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task\0"));
  assert.deepEqual(q.frame(), []);
});

test("the gauges only read the game: monsters and the HUD are left as they were", () => {
  const q = quest("always");
  const m = q.monster(0, LARGE, 200, 480);
  const before = [q.cpu.bytes(m, 0x500), q.cpu.bytes(HUD, 0x1200), q.cpu.bytes(MANAGER, 0x1280)];
  q.frame();
  q.cpu.setU16(m + 0x2e4, 100);
  const after = () => [
    q.cpu.bytes(m, 0x500),
    q.cpu.bytes(HUD, 0x1200),
    q.cpu.bytes(MANAGER, 0x1280),
  ];
  before[0]!.writeUInt16LE(100, 0x2e4);
  q.frame();
  assert.deepEqual(after(), before);
});

test("the hooks keep the caller's registers, and do nothing when the blob doesn't define them", () => {
  const q = quest("always");
  q.monster(0, LARGE, 100, 100);
  for (const r of [16, 17, 18, 19, 20, 21, 22, 23, 30]) q.cpu.reg[r] = 0x1000 + r;
  q.cpu.reg[29] = 0x09fff000;
  assert.deepEqual(q.frame(), gauge(259, 288));
  for (const r of [16, 17, 18, 19, 20, 21, 22, 23, 30]) assert.equal(q.cpu.reg[r], 0x1000 + r);
  assert.equal(q.cpu.reg[29], 0x09fff000);

  q.cpu.setU32(BLOB + HEADER.hooks + 4 * HOOK.hud, 0);
  assert.deepEqual(q.frame(), [], "no rf_hook1");
});

test("the runtime links without features: their inits are weak", () => {
  const g = bootBlob({ objects: [] });
  g.init();
  g.hook(1, HUD);
  assert.deepEqual(g.cpu.calls, []);
});

test("the gauge stays along the bottom edge, unaffected by online name plates or Comrades", () => {
  const q = quest("always");
  q.monster(0, LARGE, 300, 480);
  assert.deepEqual(rows(q.frame()), [259], "alone");
  q.member(1);
  q.member(2);
  q.member(3);
  assert.deepEqual(q.frame(), gauge(259, 180), "4 hunters");
  const c = quest("always");
  c.monster(0, LARGE, 100, 100);
  c.member(1, { comrade: true });
  c.member(2, { comrade: true });
  assert.deepEqual(rows(c.frame()), [259], "two Comrades");
  const noPlates = quest("always", { plateCode: false });
  noPlates.monster(0, LARGE, 100, 100);
  assert.deepEqual(rows(noPlates.frame()), [259], "no plate code");
});

for (const region of ["EU", "US", "JP", "FUC"] as Region[]) {
  const disc = realDisc(region);
  test(
    `${region}: the name plates' globals and lookup are found`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const found = findPlateExterns(game.eboot!, codeSegment(game.eboot!)!);
      assert.deepEqual(Object.keys(found).sort(), [
        "rf_party_players",
        "rf_party_save",
        "rf_party_unit",
      ]);
      if (region === "EU") {
        const { rf_party_save, rf_party_players, rf_party_unit } = EXTERNS;
        assert.deepEqual(found, { rf_party_save, rf_party_players, rf_party_unit });
      }
    },
  );
}
