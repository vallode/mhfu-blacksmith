import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { GAME_TASK_JP, MONSTER_CHUNK_SIZE } from "mhfu-extract/src/monsters/hitzones.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import {
  CHOOSE_START,
  ROLL_AT,
  ROLL_SIGNATURE,
  calmCephalosNote,
  calmChoiceTable,
  calmSmallsObjects,
  findCalmSites,
  keepReachInCalm,
  linkCalmSmalls,
} from "../src/patches/calm-smalls.js";
import {
  BAND_SET_SIZE,
  BANDS_OFFSET,
  CEPHALOS_BANDS,
  NEW_BANDS,
} from "../src/patches/liver-of-legend.js";
import { hi16, jalTo } from "../src/patches/mips.js";
import { findChoices, weightHash } from "../src/patches/monster-ai.js";
import { MANAGER_SIGNATURE } from "../src/patches/monster-hp.js";
import { Edits } from "../src/edits.js";
import { loadGame, type GameData } from "../src/game/load.js";
import { applyMods } from "../src/mods.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { TASK_LOAD, buildFixtureDisc, buildGameTask, patchInMemory } from "./fixtures.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const ARG = 0x09900000;
const HUD = 0x09910000;
const HUNTER = 0x09920000;
const MANAGER = 0x09c10f20;
const SMALL = 0x090bd2e0;
const LARGE = 0x090c0000;
const EXTERNS = {
  rf_game_task: 0x09a5f200,
  rf_monsters: 0x09c121b0,
  rf_em_chunks: 0x09bb89b0,
  rf_calm_choose: 0x09ab89e0,
};
const CEPHALOS = 34;
const CEPHADROME = 8;
const AREA = 0x9a;
/** A choice in the loaded game_task, and its two weights. */
const CHOICE = 0x1000;
const WEIGHTS = [0x1005, 0x100a];
const RAISED = [28, 4];
const OLD = [16, 16];

const table = Buffer.alloc(16);
[CHOICE | (2 << 24), WEIGHTS[0]! | (OLD[0]! << 24), WEIGHTS[1]! | (OLD[1]! << 24), 0].forEach(
  (w, k) => table.writeUInt32LE(w >>> 0, k * 4),
);

/** A quest with a Cephalos and a Cephadrome in the hunter's area. */
function quest({ aggression = true, liver = true } = {}) {
  const externs: Record<string, number> = { ...EXTERNS };
  if (!aggression) delete externs.rf_calm_choose;
  if (liver) externs.rf_calm_cephalos = 1;
  const objects = [...decodeObjects(RUNTIME_OBJECTS), ...calmSmallsObjects()];
  const data: Record<string, Buffer> = aggression ? { rf_calm_choices: table } : {};
  const blob = linkBlob(objects, BLOB, externs, Infinity, data);
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  cpu.setU32(EXTERNS.rf_monsters, MANAGER);
  cpu.setU8(EXTERNS.rf_em_chunks + CEPHADROME * MONSTER_CHUNK_SIZE + 0x14f, 1);
  const monster = (at: number, slot: number, em: number) => {
    cpu.setU32(MANAGER + 0x1220 + slot * 4, at);
    cpu.setU32(at + 4, 1);
    cpu.setU8(at + 0x1e8, em);
    cpu.setU16(at + 0x29a, AREA);
    cpu.setU16(at + 0x2e4, 300);
  };
  monster(SMALL, 0, CEPHALOS);
  monster(LARGE, 1, CEPHADROME);
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU16(HUNTER + 0x29a, AREA);
  WEIGHTS.forEach((at, k) => cpu.setU8(EXTERNS.rf_game_task + at, RAISED[k]!));
  const seen: number[][] = [];
  cpu.native.set(EXTERNS.rf_calm_choose, () => {
    seen.push(WEIGHTS.map((at) => cpu.u8(EXTERNS.rf_game_task + at)));
    return 0x1234;
  });
  cpu.call(blob.symbols.get("rf_init")!, [0, 0x09999c60, BLOB]);

  /** The AI's call for `monster`'s choice: whether the blob made it, and with what. */
  const choose = ({
    monster: m = SMALL,
    at = CHOICE,
    op = 0,
    game = EXTERNS.rf_calm_choose,
  } = {}) => {
    const pc = EXTERNS.rf_game_task + at + 1;
    cpu.setU8(pc, op);
    cpu.setU32(ARG, m);
    cpu.setU32(ARG + 4, pc);
    cpu.setU32(ARG + 28, game);
    cpu.setU32(ARG + 32, 0);
    cpu.setU32(ARG + 36, 0);
    seen.length = 0;
    cpu.call(blob.symbols.get("rf_hook8")!, [ARG]);
    const handled = cpu.u32(ARG + 32) === 1;
    if (handled) assert.equal(cpu.u32(ARG + 36), 0x1234, "the game's answer is passed on");
    assert.deepEqual(
      WEIGHTS.map((w) => cpu.u8(EXTERNS.rf_game_task + w)),
      RAISED,
      "the raised weights are back after the pick",
    );
    return handled ? seen[0]! : null;
  };
  const sets = EXTERNS.rf_em_chunks + CEPHALOS * MONSTER_CHUNK_SIZE + 0xa0;
  const f32 = (at: number) => cpu.bytes(at, 4).readFloatLE(0);
  const frame = () => {
    cpu.call(blob.symbols.get("rf_hook0")!, [HUD]);
    return [0, 1].map((s) => [0, 1, 2, 3].map((k) => f32(sets + s * 0x20 + k * 4)));
  };
  return { cpu, choose, frame };
}

test("a small monster near a large one picks with the old weights", () => {
  assert.deepEqual(quest().choose(), OLD);
});

test("any other pick is left to the game", () => {
  const gone: [string, (q: ReturnType<typeof quest>) => void][] = [
    ["no large monster", (q) => q.cpu.setU32(MANAGER + 0x1224, 0)],
    ["no monster list", (q) => q.cpu.setU32(EXTERNS.rf_monsters, 0)],
    ["it isn't active", (q) => q.cpu.setU32(LARGE + 4, 0)],
    ["it's in another area", (q) => q.cpu.setU16(LARGE + 0x29a, AREA + 1)],
    ["it's dead", (q) => q.cpu.setU16(LARGE + 0x2e4, 0)],
  ];
  for (const [why, change] of gone) {
    const q = quest();
    change(q);
    assert.equal(q.choose(), null, why);
  }
  const q = quest();
  assert.equal(q.choose({ monster: LARGE }), null, "the large monster itself");
  assert.equal(q.choose({ op: 1 }), null, "an entry's end");
  assert.equal(q.choose({ at: CHOICE + 0x40 }), null, "a choice not in the table");
  assert.equal(q.choose({ game: 0x08801234 }), null, "another feature's call");
  assert.equal(quest({ aggression: false }).choose(), null, "without Aggression");
});

test("Cephalos's distances are the game's only while a large monster is there", () => {
  const q = quest();
  assert.deepEqual(
    q.frame(),
    CEPHALOS_BANDS.map((s) => [...s]),
  );
  q.cpu.setU16(LARGE + 0x2e4, 0);
  assert.deepEqual(q.frame(), [[...NEW_BANDS], [...NEW_BANDS]]);
});

test("the distances are left alone without Liver of Legend!, a hunter or game_task", () => {
  const untouched = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  assert.deepEqual(quest({ liver: false }).frame(), untouched);
  const noHunter = quest();
  noHunter.cpu.setU32(HUD + 0x530, 0);
  assert.deepEqual(noHunter.frame(), untouched);
  const village = quest();
  village.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task\0"));
  assert.deepEqual(village.frame(), untouched);
});

const AT = {
  choose: TASK_LOAD + 0x1000,
  call: TASK_LOAD + 0x2000,
  manager: TASK_LOAD + 0x5000,
};

/** `game_task` with the code `findCalmSites` looks for, at made-up addresses. */
function gameTask(
  change: (put: (at: number, words: readonly number[]) => void) => void = () => {},
) {
  const buf = buildGameTask();
  const put = (at: number, words: readonly number[]) =>
    words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at - TASK_LOAD + k * 4));
  put(AT.choose, CHOOSE_START);
  put(AT.choose + ROLL_AT, ROLL_SIGNATURE);
  put(AT.call, [jalTo(AT.choose)]);
  put(AT.manager, MANAGER_SIGNATURE);
  put(AT.manager + 8, [
    0x3c020000 | hi16(EXTERNS.rf_monsters),
    0x8c420000 | (EXTERNS.rf_monsters & 0xffff),
  ]);
  put(AT.manager + 20, [0x8c421220]);
  change(put);
  return { index: 0, ovl: parseOvl(buf) };
}

test("the choice's call and the blob's addresses are found by their code", () => {
  const task = gameTask();
  const found = findCalmSites(task);
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(found.calls, [{ call: AT.call, target: AT.choose, overlay: task }]);
  assert.deepEqual(found.externs, {
    rf_game_task: TASK_LOAD,
    rf_monsters: EXTERNS.rf_monsters,
    rf_em_chunks: GAME_TASK_JP.monsterChunks - GAME_TASK_JP.loadBase + TASK_LOAD,
    rf_calm_choose: AT.choose,
  });
});

test("where the code differs, it says so", () => {
  const cases: [RegExp, Parameters<typeof gameTask>[0]][] = [
    [/AI choices/, (put) => put(AT.choose + ROLL_AT, [0])],
    [/AI choices/, (put) => put(AT.choose, [0])],
    [/monster AI doesn't/, (put) => put(AT.call, [0])],
    [/monster AI doesn't/, (put) => put(AT.call + 8, [jalTo(AT.choose)])],
    [/monster list/, (put) => put(AT.manager, [0])],
  ];
  for (const [why, change] of cases) assert.match(String(findCalmSites(gameTask(change))), why);
});

test("the table has the small monsters' choices that Aggression changed", () => {
  // A script of two choices and the root that lists it, for one species.
  const script = TASK_LOAD + 0x6000;
  const list = TASK_LOAD + 0x6100;
  const root = TASK_LOAD + 0x6200;
  const choice = [0x80, 0, 2, 0x80, 1, 16, 0x80, 2, 16, 0x80, 0xff];
  const task = gameTask();
  const buf = task.ovl.reader.buf;
  buf.set([...choice, ...choice], script - TASK_LOAD);
  buf.writeUInt32LE(script, list - TASK_LOAD);
  buf.writeUInt32LE(list, root - TASK_LOAD);
  const tableAt = GAME_TASK_JP.monsterChunks - GAME_TASK_JP.loadBase;
  const stats = (em: number) => tableAt + em * MONSTER_CHUNK_SIZE + 0x14f;
  buf[stats(CEPHALOS)] = 0;
  buf[stats(CEPHADROME)] = 1;
  const choices = findChoices(task.ovl, [root]);
  assert.equal(choices.length, 2);
  const [first] = choices;
  const raised = Buffer.from(buf);
  first!.weightAt.forEach((at, k) => (raised[at] = RAISED[k]!));
  const files = (emIds: number[]) => [
    {
      file: task,
      name: "game_task.ovl",
      roots: [root],
      emIds,
      rootsBy: new Map(emIds.map((em) => [em, [root]])),
      choices,
    },
  ];
  const out = calmChoiceTable(files([CEPHADROME, CEPHALOS]), task, tableAt, buf, raised)!;
  assert.deepEqual(
    Array.from({ length: out.length / 4 }, (_, k) => out.readUInt32LE(k * 4)),
    [first!.offset | (2 << 24), ...first!.weightAt.map((at) => (at | (16 << 24)) >>> 0), 0].map(
      (w) => w >>> 0,
    ),
  );
  assert.equal(calmChoiceTable(files([CEPHADROME]), task, tableAt, buf, raised), null);
  assert.equal(calmChoiceTable(files([CEPHALOS]), task, tableAt, buf, buf), null);
  assert.equal(calmChoiceTable([], task, tableAt, buf, raised), null);
});

const SITES = {
  calls: [{ call: AT.call, target: AT.choose }],
  externs: { ...EXTERNS },
};

test("the choice's call and table link with Aggression, the distances with Liver of Legend!", () => {
  const { rf_calm_choose, ...monsters } = EXTERNS;
  assert.deepEqual(linkCalmSmalls(SITES, table, false), {
    externs: EXTERNS,
    data: { rf_calm_choices: table },
    calls: SITES.calls,
  });
  assert.deepEqual(linkCalmSmalls(SITES, null, true), {
    externs: { ...monsters, rf_calm_cephalos: 1 },
    data: {},
    calls: [],
  });
  assert.deepEqual(linkCalmSmalls(SITES, table, true), {
    externs: { ...monsters, rf_calm_choose, rf_calm_cephalos: 1 },
    data: { rf_calm_choices: table },
    calls: SITES.calls,
  });
});

test("Monster reach's lean stays in the weights small monsters go back to", () => {
  const task = gameTask();
  const choice = { offset: 0x6000, weightAt: [0x6005, 0x6008], weights: [16, 16] };
  const files = [
    {
      file: task,
      name: "game_task.ovl",
      roots: [],
      emIds: [],
      rootsBy: new Map(),
      choices: [choice],
    },
  ];
  const data = { "game_task.ovl": { choices: 1, hash: weightHash([choice]), mixed: "0:L-" } };
  const lean = (reach: "off" | "less", from = data, scripts = files) => {
    const calm = Buffer.alloc(0x7000);
    choice.weightAt.forEach((at) => (calm[at] = 16));
    keepReachInCalm(scripts, task, calm, reach, from);
    return choice.weightAt.map((at) => calm[at]);
  };
  assert.deepEqual(lean("less"), [8, 24]);
  assert.deepEqual(lean("off"), [16, 16]);
  assert.deepEqual(
    lean("less", { "game_task.ovl": { ...data["game_task.ovl"], hash: "0" } }),
    [16, 16],
  );
  assert.deepEqual(lean("less", {} as typeof data), [16, 16]);
  assert.deepEqual(lean("less", data, []), [16, 16]);
});

/** The fixture's game, with Cephalos's distances as the game has them but none of its code. */
async function cephalosGame(): Promise<GameData> {
  const image = patchInMemory(buildFixtureDisc());
  const game = await loadGame(image.source, image.iso);
  const buf = Buffer.from(game.gameTask.ovl.reader.buf);
  const base =
    GAME_TASK_JP.monsterChunks -
    GAME_TASK_JP.loadBase +
    CEPHALOS * MONSTER_CHUNK_SIZE +
    BANDS_OFFSET;
  CEPHALOS_BANDS.forEach((set, s) =>
    set.forEach((v, i) => buf.writeFloatLE(v, base + s * BAND_SET_SIZE + i * 4)),
  );
  const gameTask = { ...game.gameTask, ovl: parseOvl(buf) };
  const dataBin = Object.create(game.dataBin, {
    read: { value: (index: number) => (index === gameTask.index ? buf : game.dataBin.read(index)) },
  }) as GameData["dataBin"];
  return { ...game, gameTask, dataBin };
}

test("Liver of Legend!'s report says when its Cephalos can't go back near a large monster", async () => {
  const game = await cephalosGame();
  const { reports } = applyMods(game, new Edits(game), defaultWhetstoneSettings());
  const notes = reports.find((r) => r.title === "Liver of Legend!")!.notes;
  assert.ok(
    notes.some((n) => n.startsWith("Cephalos still come at you while a large monster is there: ")),
    notes.join("\n"),
  );
  assert.match(calmCephalosNote(null), /swim off as in the game/);
});
