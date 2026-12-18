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
const AREA = 0x64;
const LARGE = 77;
const SMALL = 35;
const GREAT_THUNDERBUG = 56;
/** Yian Kut-Ku and its subspecies share one crown entry; Rajang (a large monster) has an empty one. */
const KUT_KU = 6;
const BLUE_KUT_KU = 38;
const RAJANG = 11;

/** The blob, the hooks and a quest in a CPU: the HUD routines record what they draw. */
function quest(
  mode: keyof typeof MODE,
  { crownCode = true, captureCode = true, plateCode = true } = {},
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
    },
    hooks: {
      originals: [
        { hook: HOOK.questFrame, target: HUD_UPDATE },
        { hook: HOOK.hud, target: GAUGES },
      ],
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

  const monster = (slot: number, em: number, hp: number, max: number, size = 100) => {
    const at = 0x090bd2e0 + slot * 0x53b0;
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
  g.init();
  return { cpu, blob, hooks, frame, monster, painted, draws, record, member, units };
}

/** A record of the HUD's sprite table: u, v, w, h, texture 0x8001, set 0. */
function sprite(u: number, v: number, w: number, h: number) {
  const record = Buffer.alloc(12);
  [u, v, w, h].forEach((n, k) => record.writeInt16LE(n, k * 2));
  record.writeUInt16LE(0x8001, 8);
  return record;
}

test("a large monster gets a short gauge, from a post like the clock's to the stamina bar's cap", () => {
  const q = quest("always");
  q.monster(0, LARGE, 300, 480);
  assert.deepEqual(q.frame(), gauge(91, 60));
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
    assert.deepEqual(at(size), gauge(91, 60, { crown: true }), `size ${size}`);
  }
  // Silver is no extreme, and 0 is no size yet, not a tiny monster.
  for (const size of [122, 119, 118, 100, 91, 0]) {
    assert.deepEqual(at(size), gauge(91, 60), `size ${size}`);
  }
});

test("without the disc's crown code the gauge still shows, with no crowns", () => {
  const q = quest("always", { crownCode: false });
  q.monster(0, LARGE, 300, 480, 125);
  const draws = q.frame();
  assert.equal(fills(draws)[0]!.w, 60);
  assert.deepEqual(crowns(draws), []);
});

test("a subspecies takes its group's crown entry, and a monster without thresholds gets none", () => {
  const q = quest("always");
  q.monster(0, BLUE_KUT_KU, 100, 100, 122);
  q.monster(1, KUT_KU, 100, 100, 121);
  q.monster(2, RAJANG, 100, 100, 50);
  assert.deepEqual(crowns(q.frame()), [91]);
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

test("Great Thunderbug gets none, though its species has a stat set", () => {
  const q = quest("always");
  q.cpu.setU8(EXTERNS.rf_em_chunks + GREAT_THUNDERBUG * 0x1d0 + 0x14f, 1);
  q.monster(0, GREAT_THUNDERBUG, 40, 40);
  assert.deepEqual(q.frame(), []);
});

test("a captured monster's gauge goes, though it has health left", () => {
  const q = quest("always");
  const captured = q.monster(0, LARGE, 300, 480);
  q.monster(1, LARGE, 120, 480);
  q.record(captured, 0);
  assert.equal(fills(q.frame()).length, 2);
  // The capture code sets 8 in the record's state; a monster with no record keeps its gauge.
  q.record(captured, 8);
  assert.deepEqual(rows(q.frame()), [91]);
  assert.equal(fills(q.frame())[0]!.w, 24);
});

test("without the disc's capture code, or outside a quest, a captured monster keeps its gauge", () => {
  const q = quest("always", { captureCode: false });
  q.record(q.monster(0, LARGE, 300, 480), 8);
  assert.equal(fills(q.frame())[0]!.w, 60);
  const r = quest("always");
  r.record(r.monster(0, LARGE, 300, 480), 8);
  r.cpu.setU32(EXTERNS.rf_quest, 0);
  assert.equal(fills(r.frame())[0]!.w, 60);
});

test("the gauge shows only while the map shows the monster, in the painted mode", () => {
  const q = quest("painted");
  const m = q.monster(0, LARGE, 480, 480);
  assert.deepEqual(q.frame(), []);
  q.painted.add(m);
  assert.equal(fills(q.frame())[0]!.w, 96);
});

test("off draws nothing, and a mode chosen in game wins over the disc's", () => {
  const q = quest("off");
  const m = q.monster(0, LARGE, 300, 480);
  assert.deepEqual(q.frame(), []);
  // `struct rf_save_data`'s monster_hp (`blob/rf.h`): the menu's choice + 1.
  const setting = saved("monster_hp");
  q.cpu.setU8(setting, 3); // always
  assert.equal(fills(q.frame())[0]!.w, 60);
  q.cpu.setU8(setting, 2); // on the map
  assert.deepEqual(q.frame(), []);
  q.painted.add(m);
  assert.equal(fills(q.frame())[0]!.w, 60);
});

test("damage leaves a yellow trail that drains a pixel a frame", () => {
  const q = quest("always");
  const m = q.monster(0, LARGE, 480, 480);
  q.frame();
  q.cpu.setU16(m + 0x2e4, 300); // 60 of 96 px
  assert.deepEqual(fills(q.frame()), [
    { what: "fill", x: 73, y: 95, w: 36, h: 3, colour: YELLOW },
    { what: "fill", x: 13, y: 95, w: 60, h: 3, colour: RED },
  ]);
  assert.equal(fills(q.frame())[0]!.w, 35);
  for (let k = 0; k < 34; k++) q.frame();
  assert.deepEqual(
    fills(q.frame()).map((d) => d.colour),
    [RED],
  );
});

test("at most three gauges, stacked a row apart", () => {
  const q = quest("always");
  for (let slot = 0; slot < 5; slot++) q.monster(slot, LARGE, 100, 100);
  assert.deepEqual(rows(q.frame()), [91, 103, 115]);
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
  assert.deepEqual(q.frame(), gauge(91, 96));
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

test("the gauges go under the other hunters' name plates online, a plate lower for each", () => {
  const q = quest("always");
  q.monster(0, LARGE, 300, 480);
  q.monster(1, LARGE, 100, 100);
  // The game's plates: 56, 76, 96 and 116, 16 pixels tall. Alone, where the second would end.
  assert.deepEqual(rows(q.frame()), [91, 103], "alone");
  q.member(1);
  assert.deepEqual(rows(q.frame()), [95, 107], "2 hunters: 4 pixels under the second plate");
  q.member(2);
  assert.deepEqual(rows(q.frame()), [115, 127], "3 hunters");
  q.member(3);
  assert.deepEqual(q.frame().slice(0, gauge(135, 60).length), gauge(135, 60), "4 hunters");
  assert.deepEqual(rows(q.frame()), [135, 147]);
});

test("a Comrade's plate counts as a hunter's, two Comrades' too", () => {
  const q = quest("always");
  q.monster(0, LARGE, 100, 100);
  q.member(1, { comrade: true });
  assert.deepEqual(rows(q.frame()), [95]);
  q.member(2, { comrade: true });
  assert.deepEqual(rows(q.frame()), [115]);
});

test("only the places the game draws a plate for count: the hunter's own once, active units, players or Comrades", () => {
  const q = quest("always");
  q.monster(0, LARGE, 100, 100);
  q.member(1);
  q.member(2);
  q.member(3);
  assert.deepEqual(rows(q.frame()), [135]);
  // The own place is the hunter's plate, wherever it is in the party, and isn't counted again.
  q.member(0);
  q.cpu.setU8(PARTY_SAVE + 0x28, 2);
  assert.deepEqual(rows(q.frame()), [135], "own place 2, place 0 a player");
  q.cpu.setU8(PARTY_SAVE + 0x30, 0);
  assert.deepEqual(rows(q.frame()), [115], "place 0 not a player any more");
  q.cpu.setU8(PARTY_SAVE + 0x28, 0);
  // A unit that isn't active in the area, or a place with no unit, has no plate.
  q.member(3, { active: false });
  assert.deepEqual(rows(q.frame()), [115], "place 3 inactive");
  q.units.delete(2);
  assert.deepEqual(rows(q.frame()), [95], "no unit in place 2");
  // An active unit that's neither a player nor a Comrade has none either: the hunter's alone.
  q.member(1, { player: false });
  assert.deepEqual(rows(q.frame()), [91], "place 1 neither");
});

test("with the plates hidden, without the disc's plate code or before the party is set up, the gauges stay where the second plate ends", () => {
  const full = (options = {}) => {
    const q = quest("always", options);
    q.monster(0, LARGE, 100, 100);
    for (const place of [1, 2, 3]) q.member(place);
    return q;
  };
  const hidden = full();
  hidden.cpu.setU32(HUD + 0x1194, 0x20);
  assert.deepEqual(rows(hidden.frame()), [91], "plates hidden");
  assert.deepEqual(rows(full({ plateCode: false }).frame()), [91], "no plate code");
  const noSave = full();
  noSave.cpu.setU32(EXTERNS.rf_party_save, 0);
  assert.deepEqual(rows(noSave.frame()), [91], "no save");
  const noPlayers = full();
  noPlayers.cpu.setU32(EXTERNS.rf_party_players, 0);
  assert.deepEqual(rows(noPlayers.frame()), [91], "no players");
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
