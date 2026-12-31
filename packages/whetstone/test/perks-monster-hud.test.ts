import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { HUD, SAVE, bootBlob } from "./game.js";
import { perkSaveBit } from "./perks-route.js";

const HUNTER = 0x09b30000;
const MONSTER = 0x09b40000;
/** `struct rf_load` (`blob/rf.h`), for the quest-load hook. */
const LOAD = 0x09b50000;
/** The game's pause: 1 its own, 2 stopped (the pact's window, photo mode), 4 unpausing. */
const PAUSE = SAVE + 0x6af1a;
const GUILD_POINTS = SAVE + 0x696ec;
/** `struct rf_save_data`'s perks (`blob/rf.h`): a bit per perk owned. */
/** The map's test (EU) and the Capture Guru skill getter (EU) the game would call. */
const MAP_SHOWS = 0x08844578;
const HAS_SKILL = 0x088d6ac8;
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

const PACT_OPEN = 0x08920000;
const EMERGENCY_ON = 0x08930000;
/** A quest: the map's three views and the capture icon's check through the blob's hook 8 calls. */
function quest({ found = true, pactOpen }: { found?: boolean; pactOpen?: () => boolean } = {}) {
  const calls = [
    { call: 0x08910000, target: MAP_SHOWS },
    { call: 0x08910004, target: MAP_SHOWS },
    { call: 0x08910008, target: MAP_SHOWS },
    { call: 0x0891000c, target: HAS_SKILL },
  ];
  const g = bootBlob({
    objects: perksObjects(),
    externs: {
      ...PERKS_OFF,
      // The monster HUD track's calls come first; the tree's own calls aren't exercised here.
      rf_perks_site: FIRST_CALL_SITE + 40,
      rf_perks_monster_hud_site: FIRST_CALL_SITE,
      rf_perks_monster_hud: found ? 1 : 0,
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
      rf_emergency_on: EMERGENCY_ON,
      ...(pactOpen ? { rf_pact_open: PACT_OPEN } : {}),
    },
    hooks: { calls },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  let emergencyOn = 0;
  cpu.native.set(EMERGENCY_ON, () => emergencyOn);
  if (pactOpen) cpu.native.set(PACT_OPEN, () => (pactOpen() ? 1 : 0));

  let gameMap = 0;
  let mapChecks = 0;
  cpu.native.set(MAP_SHOWS, () => {
    mapChecks++;
    return gameMap;
  });
  let gameSkill = 0;
  let skillChecks = 0;
  cpu.native.set(HAS_SKILL, () => {
    skillChecks++;
    return gameSkill;
  });

  cpu.setU32(GUILD_POINTS, 5000);
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU16(HUNTER + 0x29a, 100);
  g.init(0, SAVE);

  const own = (...names: string[]) => {
    for (const n of names) {
      const k = at(n);
      {
        const b = perkSaveBit(k);
        cpu.setU32(b.at, (cpu.u32(b.at) | b.mask) >>> 0);
      }
    }
  };
  const monster = (species: number, { active = true, area = 100 } = {}) => {
    cpu.setU32(MONSTER + 0x4, active ? 1 : 0);
    cpu.setU16(MONSTER + 0x29a, area);
    cpu.setU8(MONSTER + 0x1e8, species);
  };
  /** A quest frame: the clock, then the HUD's quest frame hook (the blob's hook 0). */
  const frame = (time = 100000) => {
    cpu.setU32(HUD + 0x1230, time);
    g.hook(0, HUD);
  };
  /** A quest load: the quest-load hook (the blob's hook 3). */
  const load = (phase = 1) => {
    cpu.setU32(LOAD + 16, phase); // RF_LOAD_DEPART
    g.hook(3, LOAD);
  };
  /** Each map view's answer for the monster. */
  const map = (species: number, opts = {}) => {
    monster(species, opts);
    gameMap = 0;
    return [0, 1, 2].map((k) => cpu.call(hooks.calls[k]!, [HUD, MONSTER]) >>> 0);
  };
  /** What the blob says of the monster as last set. */
  const onMap = () => cpu.call(g.blob.symbols.get("rf_perks_on_map")!, [HUD, MONSTER]) >>> 0;
  /** The capture icon's check: what it answers, and where the monster is. */
  const captor = (species: number, game = 0) => {
    cpu.setU8(MONSTER + 0x1e8, species);
    gameSkill = game;
    cpu.reg[16] = MONSTER;
    return cpu.call(hooks.calls[3]!, [HUNTER, 0x5a]) >>> 0;
  };
  return {
    onMap,
    cpu,
    own,
    frame,
    load,
    map,
    captor,
    mapChecks: () => mapChecks,
    skillChecks: () => skillChecks,
    emergency: (on: boolean) => (emergencyOn = on ? 1 : 0),
  };
}

test("Sighting shows its monster on every map view for the quest's first 10 seconds", () => {
  const q = quest();
  q.own("Rathian Sighting");
  q.frame();
  assert.deepEqual(q.map(1), [1, 1, 1], "Rathian");
  assert.deepEqual(q.map(37), [1, 1, 1], "Pink Rathian, its subspecies");
  assert.deepEqual(q.map(42), [1, 1, 1], "Gold Rathian, its rare species");
  assert.equal(q.mapChecks(), 0, "the game's test didn't run");

  // Another monster, an inactive one and one with no hunter in the HUD: the game's own test.
  assert.deepEqual(q.map(11), [0, 0, 0], "Rathalos");
  assert.deepEqual(q.map(1, { area: 101 }), [1, 1, 1], "in another area");
  assert.deepEqual(q.map(1, { active: false }), [0, 0, 0], "not active");
  q.cpu.setU32(HUD + 0x530, 0);
  assert.deepEqual(q.map(1), [0, 0, 0], "no hunter in the HUD");
  q.cpu.setU32(HUD + 0x530, HUNTER);
  assert.equal(q.mapChecks(), 9);

  // The 300th frame ends Sighting's 10 seconds.
  for (let k = 1; k < 300; k++) q.frame();
  assert.deepEqual(q.map(1), [0, 0, 0], "after 10 seconds");
  assert.equal(q.mapChecks(), 12);
});

test("Sighting's 10 seconds wait while the game is paused", () => {
  const q = quest();
  q.own("Rathian Sighting");
  q.frame();
  // The Hunter's Pact's window at the start of the quest, then the game's own pause.
  for (const byte of [2, 1, 4]) {
    q.cpu.setU8(PAUSE, byte);
    for (let k = 0; k < 400; k++) q.frame();
  }
  q.cpu.setU8(PAUSE, 0);
  for (let k = 1; k < 299; k++) q.frame();
  assert.deepEqual(q.map(1), [1, 1, 1], "the last of the 10 seconds");
  q.frame();
  assert.deepEqual(q.map(1), [0, 0, 0], "after 10 seconds");
});

test("Sighting's 10 seconds wait while the Hunter's Pact window is open, even unpaused", () => {
  let open = true;
  const q = quest({ pactOpen: () => open });
  q.own("Rathian Sighting");
  // Online when another hunter is out of the vote, the pause byte stays 0 while choosing pacts.
  for (let k = 0; k < 400; k++) q.frame();
  assert.deepEqual(q.map(1), [1, 1, 1], "still active while the pact window is open");
  open = false;
  for (let k = 0; k < 299; k++) q.frame();
  assert.deepEqual(q.map(1), [1, 1, 1], "full 10 seconds once the window closes");
  q.frame();
  assert.deepEqual(q.map(1), [0, 0, 0], "after 10 seconds");
});

test("Tracks shows its monster for the whole quest, and a new quest starts Sighting again", () => {
  const q = quest();
  q.own("Rathian Sighting");
  q.frame();
  for (let k = 1; k < 400; k++) q.frame();
  assert.deepEqual(q.map(1), [0, 0, 0], "Sighting ended");
  // A quest's clock jumps up: Sighting is back for the first frames of the next quest.
  q.frame(200000);
  assert.deepEqual(q.map(1), [1, 1, 1], "the next quest");
  assert.deepEqual(q.map(11), [0, 0, 0], "Rathalos isn't covered");

  const t = quest();
  t.own("Rathian Tracks");
  t.frame();
  for (let k = 1; k < 400; k++) t.frame();
  assert.deepEqual(t.map(1), [1, 1, 1], "Tracks after Sighting's time");
  assert.deepEqual(t.map(1, { area: 101 }), [1, 1, 1], "Tracks in another area");
  assert.equal(t.onMap(), 1, "as the HUD display's minimap asks");
  assert.deepEqual(t.map(1, { active: false }), [0, 0, 0], "inactive");
  assert.equal(t.onMap(), 0);
  assert.deepEqual(t.map(11), [0, 0, 0], "Rathalos isn't covered");
});

test("an emergency second hunt keeps Sighting's count going; a new quest starts it over", () => {
  const q = quest();
  q.own("Rathian Sighting");
  q.frame();
  for (let k = 1; k < 400; k++) q.frame();
  assert.deepEqual(q.map(1), [0, 0, 0], "Sighting ended");
  q.emergency(true);
  q.frame(200000);
  assert.deepEqual(q.map(1), [0, 0, 0], "the emergency second hunt's clock went up");
  q.emergency(false);
  q.frame(300000);
  assert.deepEqual(q.map(1), [1, 1, 1], "the next quest");
});

test("a quest load starts Sighting over, even when the new quest's clock is lower", () => {
  const q = quest();
  q.own("Rathian Sighting");
  q.frame(100000);
  for (let k = 1; k < 400; k++) q.frame(100000);
  assert.deepEqual(q.map(1), [0, 0, 0], "Sighting ended");
  q.load();
  q.frame(50000);
  assert.deepEqual(q.map(1), [1, 1, 1], "the next quest, with less time");
  assert.deepEqual(q.map(11), [0, 0, 0], "Rathalos isn't covered");
  for (let k = 1; k < 300; k++) q.frame(50000);
  assert.deepEqual(q.map(1), [0, 0, 0], "the next quest's 10 seconds end");
});

test("Captor shows when the game says the monster can be captured, for its species only", () => {
  const q = quest();
  // Unowned: the game's own skill check runs.
  assert.equal(q.captor(1, 0), 0);
  assert.equal(q.captor(1, 1), 1);
  assert.equal(q.skillChecks(), 2);

  q.own("Rathian Captor");
  assert.equal(q.captor(1), 1, "Rathian");
  assert.equal(q.captor(37), 1, "Pink Rathian");
  assert.equal(q.captor(42), 1, "Gold Rathian");
  assert.equal(q.skillChecks(), 2, "the game's check didn't run");

  assert.equal(q.captor(11), 0, "Rathalos: the game's answer");
  assert.equal(q.skillChecks(), 3);
  assert.equal(q.captor(11, 1), 1, "Rathalos: the game's answer");
  assert.equal(q.skillChecks(), 4);
});

test("a disc without the track's code leaves the game's calls alone", () => {
  // The extern is 0: `monster_hud_built` is false and the call handler does nothing.
  const q = quest({ found: false });
  q.own("Rathian Sighting", "Rathian Tracks", "Rathian Captor");
  assert.deepEqual(q.map(1), [0, 0, 0], "no reveal");
  assert.equal(q.mapChecks(), 3, "the game's map test ran");
  assert.equal(q.captor(1), 0, "no capture mark");
  assert.equal(q.skillChecks(), 1, "the game's skill check ran");
});
