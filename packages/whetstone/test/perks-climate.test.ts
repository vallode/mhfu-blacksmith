import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FileSource } from "mhfu-extract/src/container/source.js";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { codeSegment, findUnique, maskImmediates, type Segment } from "../src/patches/mips.js";
import { HAS_SKILL_SIGNATURE } from "../src/patches/perks-bare-isle.js";
import {
  COLD_CANCEL_SKILL,
  COLD_RES_TREE,
  HEAT_CANCEL_SKILL,
  HEAT_RES_TREE,
  findStage,
  prepareClimate,
} from "../src/patches/perks-climate.js";
import { AMBIENT_SET_SIGNATURE } from "../src/patches/photo.js";
import { perksObjects } from "../src/patches/perks.js";
import { HUNTER, SAVE, VADDR, bootBlob, elfWith, overlayOf } from "./game.js";
import { PERKS_OFF } from "./perks-externs.js";
import { realDisc, type Region } from "./real-discs.js";
import { saved } from "./save-data.js";
import { perkSaveBit } from "./perks-route.js";

const STAGE = 0x09a4f060;
const MANAGER = 0x09c10f20;
const HAS_SKILL = 0x088d6a1c;
const CALL_EBOOT = 0x08810000;
const CALL_TASK = 0x09aa0000;
const CALL_SUB = 0x09c40000;
/** The hunter's player slot, and the save's local hunter (`blob/game.h`). */
const HUNTER_INDEX = 0x1e6;
const SAVE_HUNTER = 0x28;

/** Every extern the blob's perks code needs besides the climate track's. */
const EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: 0x8000,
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
};

const jal = (target: number) => (0x03 << 26) | ((target >>> 2) & 0x03ffffff);
const addiuA1 = (imm: number) => (0x09 << 26) | (5 << 16) | (imm & 0xffff);
const oriA1 = (imm: number) => (0x0d << 26) | (5 << 16) | (imm & 0xffff);
const lui = (rt: number, imm: number) => (0x0f << 26) | (rt << 16) | (imm & 0xffff);
const sw = (rt: number, base: number, off: number) =>
  (0x2b << 26) | (base << 21) | (rt << 16) | (off & 0xffff);

function writeWords(buf: Buffer, at: number, words: readonly number[]) {
  for (let i = 0; i < words.length; i++) buf.writeUInt32LE(words[i]! >>> 0, at + i * 4);
}

/** `skill_of_tree` as the EU EBOOT has it (EU 0x088D6AC8). */
const SKILL_OF_TREE_WORDS = [
  0x30a500ff, 0x00003021, 0x00861821, 0x90620634, 0x54450003, 0x24c60001, 0x10000005, 0x90620676,
  0x28c20006, 0x5440fff9, 0x00861821, 0x00001021, 0x03e00008, 0x00000000,
];
const SKILL_OF_TREE = VADDR + 0x2000;
const CALL_TREE = VADDR + 0x3000;

/**
 * An EBOOT with the stage set-up, `skill_of_tree` and its calls for `trees`
 * (each part left out on request), and a has_skill call for each of `skills`.
 */
function fakeEboot({
  stage = true,
  tree = true,
  trees = [HEAT_RES_TREE, COLD_RES_TREE, 0x0b],
  skills = [] as number[],
} = {}): { eboot: Buffer; segment: Segment } {
  const codeOff = 0x100;
  const size = 0x20000;
  const parts: [number, readonly number[]][] = [];
  if (stage) {
    const hi = (STAGE >>> 16) + (STAGE & 0x8000 ? 1 : 0);
    parts.push([
      VADDR + 0x1000,
      [lui(2, hi), sw(4, 2, STAGE & 0xffff), ...AMBIENT_SET_SIGNATURE.slice(2)],
    ]);
  }
  if (tree) parts.push([SKILL_OF_TREE, SKILL_OF_TREE_WORDS]);
  trees.forEach((t, k) => parts.push([CALL_TREE + k * 8, [jal(SKILL_OF_TREE), addiuA1(t)]]));
  skills.forEach((skill, k) => parts.push([CALL_EBOOT + k * 8, [jal(HAS_SKILL), addiuA1(skill)]]));
  const eboot = elfWith(parts, { offset: codeOff, size });
  return { eboot, segment: { offset: codeOff, vaddr: VADDR, size } };
}

/** game_task with a heat check, game_sub with a cold check, and checks that don't count. */
function overlays({ heat = true, cold = true } = {}) {
  const task = Buffer.alloc(0x1000);
  if (heat) writeWords(task, 0x100, [jal(HAS_SKILL), addiuA1(HEAT_CANCEL_SKILL)]);
  writeWords(task, 0x200, [jal(HAS_SKILL), addiuA1(0x7a)]); // Heat Cancel [Lo]
  writeWords(task, 0x300, [jal(HAS_SKILL), oriA1(HEAT_CANCEL_SKILL)]); // not the game's form
  writeWords(task, 0x400, [jal(0x088d0000), addiuA1(HEAT_CANCEL_SKILL)]); // another function
  writeWords(task, 0x500, [jal(HAS_SKILL), addiuA1(HEAT_RES_TREE)]); // a tree asked of has_skill
  const sub = Buffer.alloc(0x1000);
  if (cold) writeWords(sub, 0x200, [jal(HAS_SKILL), addiuA1(COLD_CANCEL_SKILL)]);
  writeWords(sub, 0x300, [jal(HAS_SKILL), addiuA1(0x7e)]); // Cold Elimination [Lo]
  return { task: overlayOf(task, CALL_TASK), sub: overlayOf(sub, CALL_SUB) };
}

test("prepareClimate finds the heat and cold skill checks and the gauges' tree checks", () => {
  const { eboot, segment } = fakeEboot({ skills: [HEAT_CANCEL_SKILL, 0x0b] });
  const { task, sub } = overlays();
  const prep = prepareClimate(eboot, task, sub, segment, HAS_SKILL);
  assert.ok(typeof prep !== "string", String(prep));
  assert.deepEqual(
    prep.calls.map((c) => [c.call, c.target, c.overlay]),
    [
      [CALL_EBOOT, HAS_SKILL, undefined],
      [CALL_TASK + 0x100, HAS_SKILL, task],
      [CALL_SUB + 0x200, HAS_SKILL, sub],
      [CALL_TREE, SKILL_OF_TREE, undefined],
      [CALL_TREE + 8, SKILL_OF_TREE, undefined],
    ],
  );
  assert.deepEqual(prep.externs, {
    rf_perks_climate: 1,
    rf_perks_climate_calls: 5,
    rf_stage: STAGE,
  });
});

test("prepareClimate says why when the stage manager or any of the checks is missing", () => {
  const { task, sub } = overlays();
  const noStage = fakeEboot({ stage: false });
  assert.equal(
    prepareClimate(noStage.eboot, task, sub, noStage.segment, HAS_SKILL),
    "this EBOOT's stage manager doesn't match",
  );
  const noTree = fakeEboot({ tree: false });
  assert.equal(
    prepareClimate(noTree.eboot, task, sub, noTree.segment, HAS_SKILL),
    "this game's skill tree check doesn't match",
  );
  const { eboot, segment } = fakeEboot();
  const noHeat = overlays({ heat: false });
  assert.equal(
    prepareClimate(eboot, noHeat.task, noHeat.sub, segment, HAS_SKILL),
    "this game's heat and cold skill checks don't match",
  );
  const noCold = overlays({ cold: false });
  assert.equal(
    prepareClimate(eboot, noCold.task, noCold.sub, segment, HAS_SKILL),
    "this game's heat and cold skill checks don't match",
  );
  for (const trees of [[COLD_RES_TREE], [HEAT_RES_TREE]]) {
    const one = fakeEboot({ trees });
    assert.equal(
      prepareClimate(one.eboot, task, sub, one.segment, HAS_SKILL),
      "this game's heat and cold gauges don't match",
      `only tree ${trees[0]}`,
    );
  }
  assert.equal(findStage(Buffer.alloc(0x100)), "the EBOOT isn't an ELF");
  assert.equal(findStage(eboot), STAGE);
});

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

/**
 * A quest on `map` with two hooked has_skill calls (sites 0 and 1), the game's
 * answering 0, and a hooked skill_of_tree call (site 2), the game's answering
 * `activation`.
 */
function quest({ map = 3, built = 1, activation = 0 } = {}) {
  const g = bootBlob({
    objects: perksObjects(),
    externs: {
      ...EXTERNS,
      rf_perks_climate: built,
      rf_perks_climate_site: FIRST_CALL_SITE,
      rf_perks_climate_calls: 3,
      rf_stage: STAGE,
    },
    hooks: {
      calls: [
        { call: CALL_TASK, target: HAS_SKILL },
        { call: CALL_SUB, target: HAS_SKILL },
        { call: CALL_TREE, target: SKILL_OF_TREE },
      ],
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  let gameCalls = 0;
  cpu.native.set(HAS_SKILL, () => {
    gameCalls++;
    return 0;
  });
  cpu.native.set(SKILL_OF_TREE, () => {
    gameCalls++;
    return activation;
  });
  cpu.setU32(STAGE, MANAGER);
  cpu.setU32(MANAGER + 0x284, map);
  g.init();

  const own = (...names: string[]) => {
    for (const name of names) {
      const k = at(name);
      const b = perkSaveBit(k);
      cpu.setU32(b.at, (cpu.u32(b.at) | b.mask) >>> 0);
    }
  };
  return {
    cpu,
    own,
    setMap: (m: number) => cpu.setU32(MANAGER + 0x284, m),
    /** has_skill(hunter, skill) through hooked call `site`. */
    check: (skill: number, site = 0, hunter = HUNTER) =>
      cpu.call(hooks.calls[site]!, [hunter, skill]) >>> 0,
    /** skill_of_tree(hunter, tree) through the hooked call. */
    tree: (tree: number, hunter = HUNTER) => cpu.call(hooks.calls[2]!, [hunter, tree]) >>> 0,
    gameCalls: () => gameCalls,
  };
}

test("each Native answers Heat Cancel and Cold Elimination on every map of its area", () => {
  const areas: [string, number[]][] = [
    ["Desert Native", [3, 17, 27]],
    ["Volcano Native", [5, 19, 29]],
    ["Snowy Mountains Native", [11, 21, 23]],
  ];
  for (const [name, maps] of areas) {
    const q = quest();
    q.own(name);
    for (const map of maps) {
      q.setMap(map);
      assert.equal(q.check(HEAT_CANCEL_SKILL, 0), 1, `${name}, map ${map}, heat`);
      assert.equal(q.check(COLD_CANCEL_SKILL, 1), 1, `${name}, map ${map}, cold`);
      assert.equal(q.tree(HEAT_RES_TREE), HEAT_CANCEL_SKILL, `${name}, map ${map}, health gauge`);
      assert.equal(q.tree(COLD_RES_TREE), COLD_CANCEL_SKILL, `${name}, map ${map}, stamina gauge`);
    }
    assert.equal(q.gameCalls(), 0, `${name}: the game's functions aren't asked`);
  }
});

test("without the Native for the map, the game's own has_skill answers", () => {
  const q = quest({ map: 3 });
  assert.equal(q.check(HEAT_CANCEL_SKILL), 0, "nothing owned");
  q.own("Volcano Native", "Snowy Mountains Native");
  assert.equal(q.check(HEAT_CANCEL_SKILL), 0, "Desert with the other Natives");
  q.own("Desert Acclimation");
  assert.equal(q.check(HEAT_CANCEL_SKILL), 0, "an Acclimation isn't a Native");
  q.own("Desert Native");
  for (const map of [0, 2, 4, 12, 26, 28]) {
    q.setMap(map);
    assert.equal(q.check(HEAT_CANCEL_SKILL), 0, `map ${map} has no Native`);
  }
  assert.equal(q.gameCalls(), 9);
});

test("off a Native's map, the gauges get the hunter's own Heat and Cold Res", () => {
  const q = quest({ map: 5, activation: 0x7a });
  assert.equal(q.tree(HEAT_RES_TREE), 0x7a, "Heat Cancel [Lo] from armor, no Native");
  q.own("Desert Native");
  assert.equal(q.tree(COLD_RES_TREE), 0x7a, "the Desert's Native in the Volcano");
  q.own("Volcano Native");
  assert.equal(q.tree(HEAT_RES_TREE), HEAT_CANCEL_SKILL, "the Volcano's own");
  assert.equal(q.tree(0x0b), 0x7a, "another tree");
  assert.equal(q.gameCalls(), 3);
});

test("a Native answers only the [Hi] skills, for the local hunter, inside its calls", () => {
  const q = quest({ map: 5 });
  q.own("Volcano Native");
  assert.equal(q.check(0x7a), 0, "Heat Cancel [Lo]");
  assert.equal(q.check(0x0b), 0, "another skill");
  assert.equal(q.gameCalls(), 2);

  const other = 0x090c0000;
  q.cpu.setU16(other + HUNTER_INDEX, 1);
  q.cpu.setU8(SAVE + SAVE_HUNTER, 0);
  assert.equal(q.check(HEAT_CANCEL_SKILL, 0, other), 0, "another hunter");
  q.cpu.setU8(SAVE + SAVE_HUNTER, 1);
  assert.equal(q.check(HEAT_CANCEL_SKILL, 0, other), 1, "that hunter when it's ours");
  assert.equal(q.check(HEAT_CANCEL_SKILL, 0, 0), 0, "no hunter");
  assert.equal(q.gameCalls(), 4);
});

test("with no stage manager, or the track not found, no Native answers", () => {
  const noManager = quest({ map: 3 });
  noManager.own("Desert Native");
  noManager.cpu.setU32(STAGE, 0);
  assert.equal(noManager.check(HEAT_CANCEL_SKILL), 0);
  assert.equal(noManager.gameCalls(), 1);

  const unbuilt = quest({ map: 3, built: 0 });
  unbuilt.own("Desert Native");
  assert.equal(unbuilt.check(HEAT_CANCEL_SKILL), 0);
  assert.equal(unbuilt.gameCalls(), 1);
});

// The same 22 calls on every disc: 11 Heat Cancel and 9 Cold Elimination checks in
// game_task, then the two gauges' tree checks in the EBOOT.
const REAL: Record<Region, { hasSkill: number; stage: number; first: number }> = {
  EU: { hasSkill: 0x088d6a1c, stage: 0x09a4f060, first: 0x09a67ac4 },
  US: { hasSkill: 0x088d6a1c, stage: 0x09a4f1a0, first: 0x09a67bc4 },
  JP: { hasSkill: 0x088d9364, stage: 0x09a4ada0, first: 0x09a62dc4 },
  FUC: { hasSkill: 0x088d9364, stage: 0x09a4ada0, first: 0x09a62dc4 },
};
for (const region of Object.keys(REAL) as Region[]) {
  const disc = realDisc(region);
  test(
    `prepareClimate finds the heat and cold checks on the ${region} disc`,
    { skip: disc.skip },
    async () => {
      const source = new OverlaySource(new FileSource(disc.path));
      const game = await loadGame(source, new PatchableImage(source).iso);
      const eboot = game.eboot!;
      const segment = codeSegment(eboot)!;
      const [hasSkill] = findUnique(eboot, segment, [HAS_SKILL_SIGNATURE], maskImmediates);
      assert.equal(hasSkill, REAL[region].hasSkill);
      const prep = prepareClimate(eboot, game.gameTask, game.gameSub, segment, hasSkill!);
      assert.ok(typeof prep !== "string", String(prep));
      assert.equal(prep.calls.length, 22);
      assert.equal(prep.calls[0]!.call, REAL[region].first);
      const skills = prep.calls.slice(0, 20);
      assert.ok(skills.every((c) => c.overlay === game.gameTask && c.target === hasSkill));
      const gauges = prep.calls.slice(20);
      // skill_of_tree follows has_skill in the EBOOT.
      assert.ok(gauges.every((c) => c.overlay === undefined && c.target === hasSkill! + 0xac));
      assert.equal(prep.externs.rf_stage, REAL[region].stage);
    },
  );
}
