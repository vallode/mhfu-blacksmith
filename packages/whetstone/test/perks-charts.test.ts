import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE, assembleHooks } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const HUNTER = 0x09b30000;
/** The stage manager global, and the stage-list table's pointer field. */
const MGR_GLOBAL = 0x09b20000;
const MGR = 0x09b21000;
const LISTS = 0x09b23000;
const STAGES = 0x09b40000;
/** EU's addresses (src/patches/perks.ts on the EU disc); the chart ones point at the fakes. */
const EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: FIRST_CALL_SITE,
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
  rf_chart_stage_manager: MGR_GLOBAL,
  rf_chart_stage_lists: LISTS,
};
const TALK_CALL = 0x09a7af38;
const MAP_CALL = 0x08843260;
const HAS_MAP = 0x08844654;
/** The maps' Base Camps (the first stage of their lists; findings 01-quest-map). */
const CAMPS = new Map([
  [2, 21],
  [16, 184],
  [3, 140],
  [17, 45],
  [4, 151],
  [18, 16],
  [5, 161],
  [19, 58],
  [6, 110],
  [20, 1],
  [11, 98],
  [21, 107],
  [30, 247],
  [31, 257],
  [13, 900],
]);
/** `struct rf_save_data`'s perks (`blob/rf.h`): a bit per perk owned. */
const PERKS = SAVE + 0x666e0 + 0x7c4;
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

/** The map draw's check through hook 8, with the stage manager and the stage lists. */
function charts({ found = true } = {}) {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()], BLOB, {
    ...EXTERNS,
    rf_perks_charts: found ? 1 : 0,
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [],
    undefined,
    undefined,
    [],
    [
      { call: TALK_CALL, target: EXTERNS.rf_chat_talk },
      { call: MAP_CALL, target: HAS_MAP },
    ],
  );
  cpu.load(HOOKS, hooks.code);
  const arg = (k: number) => cpu.reg[k]! >>> 0;

  let carriesMap = 0;
  let mapChecks = 0;
  let expectedHunter = HUNTER;
  cpu.native.set(HAS_MAP, () => {
    mapChecks++;
    assert.equal(arg(5), expectedHunter);
    return carriesMap;
  });

  cpu.setU32(MGR_GLOBAL, MGR);
  for (const [map, camp] of CAMPS) {
    const ptr = STAGES + map * 16;
    cpu.setU32(LISTS + map * 8, ptr);
    cpu.setU16(ptr, camp);
  }
  cpu.setU32(SAVE + 0x696ec, 5000);
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);

  const own = (...names: string[]) => {
    for (const n of names) {
      const k = at(n);
      cpu.setU32(PERKS + (k >> 5) * 4, cpu.u32(PERKS + (k >> 5) * 4) | (1 << (k & 31)));
    }
  };
  const only = (name: string) => {
    for (let w = 0; w < 8; w++) cpu.setU32(PERKS + w * 4, 0);
    own(name);
  };
  return {
    cpu,
    own,
    only,
    /** The map draw's check: what it answered for a map, a stage and the game's answer. */
    map(mapId: number, stage: number, carries = 0, hunter = HUNTER) {
      cpu.setU32(MGR + 0x284, mapId);
      cpu.setU16(HUNTER + 0x29a, stage);
      carriesMap = carries;
      expectedHunter = hunter;
      return cpu.call(hooks.calls[1]!, [0, hunter]) >>> 0;
    },
    checks: () => mapChecks,
    clear: () => (mapChecks = 0),
    noManager: () => cpu.setU32(MGR_GLOBAL, 0),
  };
}

test("with no chart owned, the map draw is the game's own check", () => {
  const h = charts();
  assert.equal(h.map(2, 9, 0), 0);
  assert.equal(h.map(2, 9, 1), 1);
  assert.equal(h.checks(), 2, "the game's has_map ran each time");
});

test("an area Chart draws the minimap on its map, day and night, and nowhere else", () => {
  const areas: [string, number, number][] = [
    ["Forest and Hills Chart", 2, 16],
    ["Desert Chart", 3, 17],
    ["Swamp Chart", 4, 18],
    ["Volcano Chart", 5, 19],
    ["Jungle Chart", 6, 20],
    ["Snowy Mountains Chart", 11, 21],
    ["Great Forest Chart", 30, 31],
  ];
  const h = charts();
  for (const [name, day, night] of areas) {
    h.clear();
    h.only(name);
    assert.equal(h.map(day, 9, 0), 1, `${name}: day`);
    assert.equal(h.map(night, 9, 0), 1, `${name}: night`);
    assert.equal(h.checks(), 0, `${name}: the game's check didn't run`);
    // Another chart's map, and an uncharted one, are the game's check.
    const other = areas.find(([, d]) => d !== day)!;
    assert.equal(h.map(other[1], 9, 0), 0, `${name}: ${other[0]}'s map`);
    assert.equal(h.checks(), 1);
  }
});

test("the Chart Room draws the minimap in every Base Camp, and only there", () => {
  const h = charts();
  h.own("Chart Room");
  for (const [map, camp] of CAMPS) {
    assert.equal(h.map(map, camp, 0), 1, `map ${map}'s Base Camp`);
    assert.equal(h.map(map, camp + 1, 0), 0, `map ${map}'s area ${camp + 1}`);
  }
  assert.equal(h.checks(), CAMPS.size, "the game's check ran in the areas only");
});

test("an owned chart of either kind answers; a chart not owned leaves the game's check", () => {
  const h = charts();
  h.own("Forest and Hills Chart", "Chart Room");
  assert.equal(h.map(2, 21, 0), 1, "both answer at the Base Camp");
  assert.equal(h.checks(), 0);
  h.only("Chart Room");
  assert.equal(h.map(2, 9, 0), 0, "the Forest Chart isn't owned");
  assert.equal(h.checks(), 1);
  h.only("Forest and Hills Chart");
  assert.equal(h.map(2, 21, 0), 1, "the chart, in camp too");
  assert.equal(h.map(3, 140, 0), 0, "the Chart Room isn't owned");
});

test("the game's answer still goes through when the charts' code wasn't found", () => {
  const h = charts({ found: false });
  h.own("Forest and Hills Chart", "Chart Room");
  assert.equal(h.map(2, 21, 0), 0);
  assert.equal(h.map(2, 21, 1), 1);
  assert.equal(h.checks(), 2);
});

test("no stage manager: the map is unknown and the game's check runs", () => {
  const h = charts();
  h.own("Forest and Hills Chart", "Chart Room");
  h.noManager();
  assert.equal(h.map(2, 21, 0), 0);
  assert.equal(h.checks(), 1);
});

test("no hunter to read the stage from: the Chart Room leaves the game's check", () => {
  const h = charts();
  h.own("Chart Room");
  assert.equal(h.map(2, 21, 0, 0), 0);
  assert.equal(h.checks(), 1);
});
