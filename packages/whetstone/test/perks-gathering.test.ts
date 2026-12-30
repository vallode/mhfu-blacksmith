import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import {
  HAND_GATHER_SIGNATURE,
  ZONE_TEST_SIGNATURE,
  prepareGathering,
} from "../src/patches/perks-gathering.js";
import { USE_AT_SPOT_SIGNATURE } from "../src/patches/perks-kits.js";
import { HUD, bootBlob, overlayOf } from "./game.js";
import { perkSaveBit } from "./perks-route.js";
import { saved } from "./save-data.js";

const HUNTER = 0x09b30000;
const QUEST_GLOBAL = 0x09b90000;
const QUEST = 0x09b91000;
const NODES = 0x09b50000;
const NODES_B = 0x09b58000;
const TABLES = 0x09b60000;
const NODES_FN = 0x0890f000;
const TABLE_FN = 0x0890f100;
const ROLL = 0x0890f200;
const FRAME_FN = 0x0890e000;
const HUD_FN = 0x0890e100;
const PAD_FN = 0x0890e120;
const REWARDS_FN = 0x0890e200;
const GATHER_CALL = 0x09a6d100;
const TALK_CALL = 0x09a7af38;
const MAP_CALL = 0x08843260;
const HAS_MAP = 0x08844654;
const HAS_SKILL = 0x088d6a1c;
const NERVE_CALLS = [
  0x09a6c1fc, 0x09a6c250, 0x09a6bf30, 0x09a6bec4, 0x09a6bee0, 0x09a6bf64, 0x09a6c3d0,
];
const GATHER_SITE = FIRST_CALL_SITE + 2 + NERVE_CALLS.length;
const AREA = 36;
const KIND_HAND = 0;
const KIND_MINE = 3;
const GAME_TASK = 0x09b70000;
const CAMERA_GLOBAL = 0x09b71000;
const CAMERA = 0x09b72000;
const PROJECT = 0x0890f300;
const VITALS_SPRITE = 0x0890f400;
const RGBA_SPRITE = 0x0890f480;
const ADD_SETTING = 0x0890f580;
const CARVE_KIND = 0x0890f500;
const CARVE_SPOTS_GLOBAL = 0x09b73000;
const CARVE_SPOTS = 0x09b74000;
/** The game task's name, where the cue looks for it, and a camera and projection for the head. */
const CUE_EXTERNS = {
  rf_gathering_game_task: GAME_TASK,
  rf_camera: CAMERA_GLOBAL,
  rf_project: PROJECT,
};

/** The EU addresses `src/patches/perks.ts` and `perks-gathering.ts` find. */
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
  rf_perks_gathering: 1,
  rf_perks_gathering_site: GATHER_SITE,
  rf_gathering_nodes: NODES_FN,
  rf_gathering_table: TABLE_FN,
  rf_gathering_quest: QUEST_GLOBAL,
};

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

type Entry = [chance: number, item: number];

/** The gathering hooks on a small MIPS CPU: the quest frame, the hand roll and rewards. */
function gathering({
  found = true,
  owned = [] as string[],
  site = undefined as number | undefined,
  externs = {} as Record<string, number>,
} = {}) {
  const g = bootBlob({
    objects: perksObjects(),
    externs: {
      ...EXTERNS,
      rf_perks_gathering: found ? 1 : 0,
      rf_perks_gathering_site: site ?? (found ? GATHER_SITE : 0xffff),
      ...externs,
    },
    hooks: {
      originals: [
        { hook: HOOK.questFrame, target: FRAME_FN },
        { hook: HOOK.hud, target: HUD_FN },
        { hook: HOOK.pad, target: PAD_FN },
        { hook: HOOK.rewards, target: REWARDS_FN },
      ],
      calls: [
        { call: TALK_CALL, target: EXTERNS.rf_chat_talk },
        { call: MAP_CALL, target: HAS_MAP },
        ...NERVE_CALLS.map((call) => ({ call, target: HAS_SKILL })),
        { call: GATHER_CALL, target: ROLL },
      ],
    },
    stubs: [FRAME_FN, HUD_FN, PAD_FN, REWARDS_FN],
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const arg = (k: number) => cpu.reg[k]! >>> 0;

  let nodes = NODES;
  cpu.native.set(NODES_FN, () => {
    assert.equal(arg(4), QUEST);
    assert.equal(arg(5), AREA);
    return nodes;
  });
  cpu.native.set(TABLE_FN, () => TABLES + (arg(5) & 0xff) * 0x100);
  let seen: number[] = [];
  cpu.native.set(ROLL, () => {
    const table = TABLES + (arg(5) & 0xff) * 0x100;
    seen = [];
    for (let e = 0; cpu.u16(table + e * 4) !== 0xffff && e < 24; e++) {
      seen.push(cpu.u16(table + e * 4));
    }
    return 100;
  });

  cpu.setU32(QUEST_GLOBAL, QUEST);
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU16(HUNTER + 0x29a, AREA);
  const added: number[] = [];
  if (externs.rf_add_setting) {
    cpu.native.set(externs.rf_add_setting, () => (added.push(arg(4)), 0));
  }
  g.init();

  const own = (...names: string[]) => {
    for (const n of names) {
      const k = at(n);
      {
        const b = perkSaveBit(k);
        cpu.setU32(b.at, (cpu.u32(b.at) | b.mask) >>> 0);
      }
    }
  };
  own(...owned);

  /** A node list of `n` nodes; each gets 24 bytes, then the x == -1 end. */
  const setNodes = (list: { count: number; kind: number; index: number }[], base = NODES) => {
    nodes = base;
    list.forEach((node, k) => {
      const at = base + k * 24;
      cpu.fill(at, 24, 0);
      cpu.setU32(at, 0x41200000); // x
      cpu.setU16(at + 0x10, node.index);
      cpu.setU16(at + 0x12, node.count);
      cpu.setU16(at + 0x14, node.kind);
      cpu.setU16(at + 0x16, 1);
    });
    cpu.setU32(base + list.length * 24, 0xbf800000); // x == -1.0
  };
  const count = (k = 0, base = NODES) => cpu.u16(base + k * 24 + 0x12);
  const setCount = (value: number, k = 0, base = NODES) => cpu.setU16(base + k * 24 + 0x12, value);

  const setTable = (index: number, entries: Entry[]) => {
    const base = TABLES + index * 0x100;
    entries.forEach(([chance, item], k) => {
      cpu.setU16(base + k * 4, chance);
      cpu.setU16(base + k * 4 + 2, item);
    });
    cpu.setU16(base + entries.length * 4, 0xffff);
  };
  const chances = (index: number, n: number) =>
    Array.from({ length: n }, (_, k) => cpu.u16(TABLES + index * 0x100 + k * 4));

  return {
    cpu,
    added,
    own,
    setNodes,
    count,
    setCount,
    setTable,
    chances,
    seen: () => seen,
    frame: () => cpu.call(hooks.stubs[0]!, [HUD]),
    hud: () => cpu.call(hooks.stubs[1]!, [HUD]),
    rewards: () => cpu.call(hooks.stubs[3]!, [0]),
    load: () => g.hook(3, 0),
    roll: (index = 0) => cpu.call(hooks.calls[9]!, [QUEST, index]) >>> 0,
    /** A grab: the node drops to 0, then the next frame. */
    gather: (k = 0, base = NODES) => {
      setCount(0, k, base);
      return cpu.call(hooks.stubs[0]!, [HUD]);
    },
  };
}

/** The hunter standing in a hand point, the HUD ready to draw the cue, and a projection. */
function standingInAHandPoint(g: ReturnType<typeof gathering>) {
  const { cpu } = g;
  cpu.setU32(GAME_TASK + 0x20, 0x656d6167); // "game"
  cpu.setU32(GAME_TASK + 0x24, 0x7361745f); // "tas_"
  cpu.setU32(CAMERA_GLOBAL, CAMERA);
  cpu.native.set(PROJECT, () => {
    const screen = cpu.reg[5]! >>> 0;
    cpu.setU32(screen, 0x42c80000); // 100.0
    cpu.setU32(screen + 4, 0x42c80000);
    cpu.setU32(screen + 8, 0);
    cpu.setU32(screen + 12, 0x3f800000); // 1.0, in front
    return 0;
  });
  cpu.setU32(HUD + 0x1194, 0);
  cpu.setU32(HUNTER + 0x200, 0x41200000); // x: the node's 10.0
  cpu.setU32(HUNTER + 0x204, 0);
  cpu.setU32(HUNTER + 0x208, 0);
  cpu.setU16(HUNTER + 0x298, 0); // sheathed
  cpu.setU8(HUNTER + 0x299, 0); // standing: the game starts a gather
  cpu.setU32(HUNTER + 0x48c, 0); // no hand-gather block
}

test("Master Surveyor refills a point once a quest, mining included", () => {
  const g = gathering({ owned: ["Master Surveyor"] });
  g.setNodes([
    { count: 3, kind: KIND_HAND, index: 0 },
    { count: 2, kind: KIND_MINE, index: 1 },
  ]);
  g.frame();
  g.gather(0);
  assert.equal(g.count(0), 3, "the hand point is back");
  g.gather(0);
  assert.equal(g.count(0), 0, "once only");
  g.gather(1);
  assert.equal(g.count(1), 2, "the mining point is back too");
  g.gather(1);
  assert.equal(g.count(1), 0, "once only");

  // The next quest's counts are fresh: the refill is available again.
  g.rewards();
  g.setCount(3, 0);
  g.frame();
  g.gather(0);
  assert.equal(g.count(0), 3);
});

test("Master Surveyor doesn't refill a point again in an emergency's second hunt", () => {
  const EMERGENCY_HOLDING = 0x09d40000;
  const g = gathering({
    owned: ["Master Surveyor"],
    externs: { rf_emergency_holding: EMERGENCY_HOLDING },
  });
  let holding = 1;
  g.cpu.native.set(EMERGENCY_HOLDING, () => holding);
  g.setNodes([{ count: 2, kind: KIND_HAND, index: 0 }]);
  g.frame();
  g.gather(0);
  assert.equal(g.count(0), 2, "refilled in the first hunt");
  g.rewards(); // rolled to be held
  g.setCount(1, 0);
  g.frame();
  g.gather(0);
  assert.equal(g.count(0), 0, "once a quest");
  holding = 0;
  g.rewards();
  g.setCount(2, 0);
  g.frame();
  g.gather(0);
  assert.equal(g.count(0), 2, "the next quest");
});

test("a failed or abandoned quest's stale refill is cleared by the next quest load", () => {
  const g = gathering({ owned: ["Master Surveyor"] });
  g.setNodes([{ count: 2, kind: KIND_HAND, index: 0 }]);
  g.frame();
  g.gather(0);
  assert.equal(g.count(0), 2, "refilled once");

  // The abandoned quest never reached rewards; the next quest loads the same node with the same
  // start count, not above the last seen count.
  g.load();
  g.setCount(2, 0);
  g.frame();
  g.gather(0);
  assert.equal(g.count(0), 2, "the new quest gets its refill");
});

test("a failed or abandoned quest's stale extra gather is cleared by the next quest load", () => {
  const g = gathering({ owned: ["Green Thumb"] });
  g.setNodes([{ count: 1, kind: KIND_HAND, index: 0 }]);
  g.frame();
  g.gather(0);
  assert.equal(g.count(0), 1, "the extra gather");

  g.load();
  g.setCount(1, 0);
  g.frame();
  g.gather(0);
  assert.equal(g.count(0), 1, "the new quest gets its extra gather");
});

test("the tracked node table is cleared by a quest load even when it was full", () => {
  const g = gathering({ owned: ["Master Surveyor"] });
  const nodes = Array.from({ length: 96 }, () => ({ count: 1, kind: KIND_HAND, index: 0 }));
  g.setNodes(nodes);
  g.frame(); // tracks all 96 without rewards ever firing

  g.load();
  g.setNodes([{ count: 1, kind: KIND_HAND, index: 0 }], NODES_B);
  g.frame();
  g.gather(0, NODES_B);
  assert.equal(g.count(0, NODES_B), 1, "a fresh node is tracked after the load");
});

test("Green Thumb gives one more hand gather, once a point; not mining", () => {
  const g = gathering({ owned: ["Green Thumb"] });
  g.setNodes([
    { count: 1, kind: KIND_HAND, index: 0 },
    { count: 1, kind: KIND_MINE, index: 1 },
  ]);
  g.frame();
  g.gather(0);
  assert.equal(g.count(0), 1, "the extra gather");
  g.gather(0);
  assert.equal(g.count(0), 0, "only one more");
  g.gather(1);
  assert.equal(g.count(1), 0, "mining is not hand gathering");
});

test("Bone Picker and Honey Hands read the point's table, and only theirs", () => {
  const g = gathering({ owned: ["Bone Picker"] });
  g.setNodes([
    { count: 1, kind: KIND_HAND, index: 0 },
    { count: 1, kind: KIND_HAND, index: 1 },
  ]);
  g.setTable(0, [
    [60, 94], // Sm Bone Husk
    [40, 292], // Bone
  ]);
  g.setTable(1, [
    [60, 163], // Herb
    [40, 161], // Honey
  ]);
  g.frame();
  g.gather(0);
  assert.equal(g.count(0), 1, "a bone pile gives one more");
  g.gather(1);
  assert.equal(g.count(1), 0, "a herb point doesn't");

  const h = gathering({ owned: ["Honey Hands"] });
  h.setNodes([
    { count: 1, kind: KIND_HAND, index: 0 },
    { count: 1, kind: KIND_HAND, index: 1 },
  ]);
  h.setTable(0, [[60, 161]]); // Honey
  h.setTable(1, [[60, 290]]); // Unknown Skull
  h.frame();
  h.gather(0);
  assert.equal(h.count(0), 1, "a honey point gives one more");
  h.gather(1);
  assert.equal(h.count(1), 0, "a bone point doesn't");
});

test("Truffle Snout gives one more gather at a point whose likeliest item is a mushroom", () => {
  const g = gathering({ owned: ["Truffle Snout"] });
  g.setNodes([
    { count: 1, kind: KIND_HAND, index: 0 },
    { count: 1, kind: KIND_HAND, index: 1 },
    { count: 1, kind: KIND_HAND, index: 2 },
    { count: 1, kind: KIND_MINE, index: 3 },
  ]);
  g.setTable(0, [
    [30, 163], // Herb
    [70, 177], // Blue Mushroom
  ]);
  g.setTable(1, [
    [70, 163], // Herb
    [30, 175], // Special Mushroom: there, but not the point's likeliest
  ]);
  g.setTable(2, [[100, 1200]]); // Wyvernshroom
  g.setTable(3, [[100, 177]]);
  g.frame();
  g.gather(0);
  assert.equal(g.count(0), 1, "a mushroom point gives one more");
  g.gather(0);
  assert.equal(g.count(0), 0, "only one more");
  g.gather(1);
  assert.equal(g.count(1), 0, "a herb point with a mushroom in it doesn't");
  g.gather(2);
  assert.equal(g.count(2), 1, "G Rank's mushrooms count");
  g.gather(3);
  assert.equal(g.count(3), 0, "not a hand point");

  const unowned = gathering({ owned: ["Bone Picker"] });
  unowned.setNodes([{ count: 1, kind: KIND_HAND, index: 0 }]);
  unowned.setTable(0, [[100, 177]]);
  unowned.frame();
  unowned.gather(0);
  assert.equal(unowned.count(0), 0, "unowned");
});

test("Keen Eye doubles rare herbs and mushrooms only, and puts the table back", () => {
  const g = gathering({ owned: ["Keen Eye"] });
  g.setNodes([{ count: 3, kind: KIND_HAND, index: 0 }]);
  g.setTable(0, [
    [10, 167], // Sleep Herb (rare)
    [5, 382], // Kut-Ku Scale (rare, not a herb)
    [45, 163], // Herb (not rare)
    [40, 292], // Bone
  ]);
  assert.equal(g.roll(), 100);
  assert.deepEqual(g.seen(), [20, 5, 45, 40], "only the rare herb doubled");
  assert.deepEqual(g.chances(0, 4), [10, 5, 45, 40], "the table is as it was");

  const plain = gathering();
  plain.setNodes([{ count: 3, kind: KIND_HAND, index: 0 }]);
  plain.setTable(0, [[10, 167]]);
  assert.equal(plain.roll(), 100);
  assert.deepEqual(plain.seen(), [10], "not owned: the game's own roll");
});

test("Forager's Luck doubles every rare find, and puts the table back", () => {
  const g = gathering({ owned: ["Forager's Luck"] });
  g.setNodes([{ count: 3, kind: KIND_HAND, index: 0 }]);
  g.setTable(0, [
    [5, 382], // Kut-Ku Scale
    [10, 94], // Sm Bone Husk
    [25, 163], // Herb
    [60, 161], // Honey
  ]);
  assert.equal(g.roll(), 100);
  assert.deepEqual(g.seen(), [10, 20, 25, 60]);
  assert.deepEqual(g.chances(0, 4), [5, 10, 25, 60]);
});

test("without the disc's code the gathering perks do nothing", () => {
  const g = gathering({ found: false });
  g.setNodes([{ count: 1, kind: KIND_HAND, index: 0 }]);
  g.setTable(0, [[5, 382]]);
  g.frame();
  g.gather(0);
  assert.equal(g.count(0), 0, "no refill");
  assert.equal(g.roll(), 100);
  assert.deepEqual(g.seen(), [5], "the game's own roll");
});

/** A made-up game_task and EBOOT holding just what `prepareGathering` looks for. */
function findGathering(zoneWords: readonly number[], { carveTest = true } = {}) {
  const base = 0x09a00000;
  const eboot = 0x08800000;
  const jal = (to: number) => (0x0c000000 | ((to >>> 2) & 0x3ffffff)) >>> 0;
  const game = Buffer.alloc(0x400);
  const put = (buf: Buffer, at: number, words: readonly number[]) =>
    words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at + k * 4));
  put(game, 0x40, HAND_GATHER_SIGNATURE);
  put(game, 0x40 + 0x1c, [0x3c0208a6]);
  put(game, 0x40 + 0x24, [jal(NODES_FN)]);
  put(game, 0x40 + 0x28, [0x8c442c7c]);
  put(game, 0x40 + 0xe8, [jal(eboot + 0x100), 0x30657fff]);
  put(game, 0x200, zoneWords);
  // use_at_spot and its carve test (src/patches/carve.ts).
  put(game, 0x300, USE_AT_SPOT_SIGNATURE);
  if (carveTest)
    put(game, 0x380, [0x3c0208a6, 0x8c442c7c, jal(CARVE_KIND), 0x02402821, 0x3044ffff]);
  const boot = Buffer.alloc(0x200);
  put(boot, 0x100, [0x27bdffe0, 0, jal(TABLE_FN), 0x30a5ffff]);
  const found = prepareGathering(boot, overlayOf(game, base), {
    offset: 0,
    vaddr: eboot,
    size: boot.length,
  });
  assert.ok(typeof found !== "string", String(found));
  return { ...found, zone: base + 0x200 };
}

test("the fishing zone test is found by its signature, whatever its immediates", () => {
  const words = [...ZONE_TEST_SIGNATURE];
  words[7] = (words[7]! | 0x09a5) >>> 0; // lui
  words[8] = (words[8]! | 0xf060) >>> 0; // lw, a negative offset
  const found = findGathering(words);
  assert.equal(found.externs.rf_fishing_zone, found.zone);
  assert.equal(found.externs.rf_fishing_stage, 0x09a4f060);
  assert.equal(found.externs.rf_carve_kind, CARVE_KIND);
  assert.equal(found.externs.rf_carve_spots, 0x08a62c7c);
  assert.deepEqual(found.notes, []);
});

test("without the fishing zone test the track is in, and a note says what isn't", () => {
  const found = findGathering([]);
  assert.equal(found.externs.rf_fishing_zone, undefined);
  assert.equal(found.notes.length, 1);
  assert.match(found.notes[0]!, /fishing spots/);
});

test("without the carve test the track is in, and a note says what isn't", () => {
  const found = findGathering(ZONE_TEST_SIGNATURE, { carveTest: false });
  assert.equal(found.externs.rf_carve_kind, undefined);
  assert.equal(found.externs.rf_carve_spots, undefined);
  assert.equal(found.notes.length, 1);
  assert.match(found.notes[0]!, /carve isn't in: this game's carve test doesn't match/);
});

test("without the disc's code Master Surveyor doesn't refill a point", () => {
  const g = gathering({ found: false, owned: ["Master Surveyor"] });
  g.setNodes([{ count: 3, kind: KIND_HAND, index: 0 }]);
  g.frame();
  g.gather(0);
  assert.equal(g.count(0), 0, "no refill");
});

test("without the disc's code Keen Eye doesn't bias the hand roll", () => {
  const g = gathering({ found: false, site: GATHER_SITE, owned: ["Keen Eye"] });
  g.setNodes([{ count: 3, kind: KIND_HAND, index: 0 }]);
  g.setTable(0, [
    [10, 167], // Sleep Herb (rare)
    [45, 163], // Herb
  ]);
  g.roll();
  assert.deepEqual(g.seen(), [10, 45], "the game's own roll");
});

test("without the disc's code the gather cue isn't drawn", () => {
  const g = gathering({
    found: false,
    externs: { ...CUE_EXTERNS, rf_perks_vitals_hud_sprite: VITALS_SPRITE },
  });
  g.setNodes([{ count: 1, kind: KIND_HAND, index: 0 }]);
  standingInAHandPoint(g);
  g.cpu.native.set(VITALS_SPRITE, () => 0);
  let icons = 0;
  g.cpu.native.set(EXTERNS.rf_item_icon, () => (icons++, 0));
  g.hud();
  assert.equal(icons, 0, "nothing is drawn");
});

/** Icons drawn over one HUD frame at a hand point, by the disc's mode and the save's choice. */
function cueIcons(g: ReturnType<typeof gathering>) {
  g.setNodes([{ count: 1, kind: KIND_HAND, index: 0 }]);
  standingInAHandPoint(g);
  let icons = 0;
  g.cpu.native.set(EXTERNS.rf_item_icon, () => (icons++, 0));
  return () => {
    icons = 0;
    g.hud();
    return icons;
  };
}

test("the gathering icon goes by the save's choice, then by the disc's", () => {
  for (const [mode, choice, icons] of [
    [2, 0, 1],
    [1, 0, 0],
    [2, 1, 0],
    [1, 2, 1],
    [1, 3, 0], // not a choice: the disc's
    [2, 3, 1],
  ] as const) {
    const g = gathering({ externs: { ...CUE_EXTERNS, rf_gathering_cue_mode: mode } });
    const draw = cueIcons(g);
    g.cpu.setU8(saved("gather_icon"), choice);
    assert.equal(draw(), icons, `mode ${mode}, choice ${choice}`);
  }
});

test("the gathering icon's setting is added where its code was found, and switches it", () => {
  const nameOf = (cpu: ReturnType<typeof gathering>["cpu"], setting: number) =>
    cpu.bytes(cpu.u32(setting), 15).toString("latin1");
  const settings = (found: boolean, externs: Record<string, number> = CUE_EXTERNS) => {
    const g = gathering({ found, externs: { ...externs, rf_add_setting: ADD_SETTING } });
    return { g, added: g.added.filter((at) => nameOf(g.cpu, at) === "Gathering icon\0") };
  };
  assert.equal(settings(false).added.length, 0);
  const { rf_camera, rf_project, ...bare } = CUE_EXTERNS;
  assert.equal(settings(true, { ...bare, rf_project }).added.length, 0, "no camera: no cue");
  assert.equal(settings(true, { ...bare, rf_camera }).added.length, 0, "no projection: no cue");
  const { g, added } = settings(true);
  assert.equal(added.length, 1);
  const [get, set] = [16, 20].map((at) => g.cpu.u32(added[0]! + at)) as [number, number];
  const draw = cueIcons(g);
  assert.equal(g.cpu.call(get, []), 1, "on by default");
  g.cpu.call(set, [0]);
  assert.equal(g.cpu.u8(saved("gather_icon")), 1);
  assert.equal(g.cpu.call(get, []), 0);
  assert.equal(draw(), 0);
  g.cpu.call(set, [2]);
  assert.equal(g.cpu.u8(saved("gather_icon")), 1, "no such choice");
  g.cpu.call(set, [1]);
  assert.equal(draw(), 1);
});

test("the cue leaves out the hexagon when the Vitals sprite wasn't found", () => {
  const g = gathering({ externs: CUE_EXTERNS });
  g.setNodes([{ count: 1, kind: KIND_HAND, index: 0 }]);
  standingInAHandPoint(g);
  g.cpu.native.set(0, () => {
    throw new Error("called 0");
  });
  let icons = 0;
  g.cpu.native.set(EXTERNS.rf_item_icon, () => (icons++, 0));
  g.hud();
  assert.equal(icons, 1, "the bare icon is drawn");
});

test("the cue is see-through where the coloured sprite routine was found, else opaque", () => {
  for (const rgba of [true, false]) {
    const g = gathering({
      externs: {
        ...CUE_EXTERNS,
        rf_perks_vitals_hud_sprite: VITALS_SPRITE,
        ...(rgba && { rf_hud_sprite_rgba: RGBA_SPRITE }),
      },
    });
    g.setNodes([{ count: 1, kind: KIND_HAND, index: 0 }]);
    standingInAHandPoint(g);
    const opaque: number[] = [];
    const faded: { colour: number[]; alpha: number; sprite: number }[] = [];
    g.cpu.native.set(VITALS_SPRITE, () => (opaque.push(g.cpu.reg[9]! >>> 0), 0));
    g.cpu.native.set(RGBA_SPRITE, () => {
      const sp = g.cpu.reg[29]! >>> 0;
      const colour = [9, 10, 11].map((r) => g.cpu.reg[r]! >>> 0);
      faded.push({ colour, alpha: g.cpu.u32(sp), sprite: g.cpu.u32(sp + 4) });
      return 0;
    });
    const iconAlpha: number[] = [];
    g.cpu.native.set(EXTERNS.rf_item_icon, () => {
      iconAlpha.push(g.cpu.reg[11]! >>> 0);
      return 0;
    });
    g.hud();
    assert.equal(iconAlpha.length, 1);
    assert.ok(iconAlpha[0]! < 0xff, "the icon is faded");
    if (rgba) {
      assert.deepEqual(opaque, [], "nothing opaque");
      assert.ok(
        faded.some((f) => f.sprite === 50),
        "the ○ button, faded",
      );
      for (const f of faded) {
        assert.deepEqual(f.colour, [255, 255, 255], "untinted");
        assert.equal(f.alpha, iconAlpha[0], "the icon's alpha");
      }
    } else {
      assert.deepEqual(faded, []);
      assert.ok(opaque.includes(50), "the ○ button, opaque");
    }
  }
});

/** The cue at a hand or mining point, with the carve test linked and a carve of `carve` in reach. */
function cueBy(
  kind: number,
  carve: number,
  { carveTest = true, noGather = false, easy = false } = {},
) {
  const g = gathering({
    externs: {
      ...CUE_EXTERNS,
      // Easier gathering's first ○ call: ○ mines there.
      ...(easy && { rf_gather_site: 0x09a6d200 }),
      rf_perks_vitals_hud_sprite: VITALS_SPRITE,
      ...(carveTest && { rf_carve_kind: CARVE_KIND, rf_carve_spots: CARVE_SPOTS_GLOBAL }),
    },
  });
  g.setNodes([{ count: 1, kind, index: 0 }]);
  standingInAHandPoint(g);
  if (noGather) g.cpu.setU32(HUNTER + 0x48c, 0x100);
  g.cpu.setU32(CARVE_SPOTS_GLOBAL, CARVE_SPOTS);
  const asked: number[][] = [];
  g.cpu.native.set(CARVE_KIND, () => {
    asked.push([g.cpu.reg[4]! >>> 0, g.cpu.reg[5]! >>> 0]);
    return carve;
  });
  const sprites: number[] = [];
  g.cpu.native.set(VITALS_SPRITE, () => (sprites.push(g.cpu.reg[9]! >>> 0), 0));
  let icons = 0;
  g.cpu.native.set(EXTERNS.rf_item_icon, () => (icons++, 0));
  g.hud();
  return { icons, sprites, asked };
}

test("the ○ cue isn't shown while a carve is in reach, as ○ carves there", () => {
  const hidden = cueBy(KIND_HAND, 0);
  assert.equal(hidden.icons, 0, "nothing is drawn");
  assert.deepEqual(hidden.asked, [[CARVE_SPOTS, HUNTER]]);
  const shown = cueBy(KIND_HAND, 0xffff);
  assert.equal(shown.icons, 1, "no carve: the cue");
  assert.ok(shown.sprites.includes(50), "with ○");
  assert.equal(cueBy(KIND_HAND, 0, { carveTest: false }).icons, 1, "no carve test: the cue");
});

test("the □ cue stays by a carve, and the carve test is asked only for ○", () => {
  // At a mining point without Easier gathering, □ mines with the pickaxe in hand: a carve doesn't
  // take □. (Without the pouch's offset the cue counts a pickaxe as carried.)
  const mine = cueBy(KIND_MINE, 0);
  assert.equal(mine.icons, 1);
  assert.ok(mine.sprites.includes(53) && !mine.sprites.includes(50), "with □");
  assert.deepEqual(mine.asked, []);
});

test("with Easier gathering the ○ cue at a mining point goes by the carve, as ○ does", () => {
  const hidden = cueBy(KIND_MINE, 0, { easy: true });
  assert.equal(hidden.icons, 0);
  assert.equal(cueBy(KIND_MINE, 0xffff, { easy: true }).icons, 1);
  // Where the game wouldn't carve (bit 0x100), ○ mines: the cue shows, and no carve is asked for.
  const free = cueBy(KIND_MINE, 0, { easy: true, noGather: true });
  assert.equal(free.icons, 1);
  assert.ok(free.sprites.includes(50), "with ○");
  assert.deepEqual(free.asked, []);
});
