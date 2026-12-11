import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { Edits } from "../src/edits.js";
import { questRecords, readBoardRecords, readRecordText, recordBase } from "../src/game/board.js";
import { GOALS_NEEDED, GOAL_OFFSETS, HUNT_FLAGS, readGoals } from "../src/game/goals.js";
import { addBoardRecord, usedEnd } from "../src/game/board-add.js";
import { loadGame } from "../src/game/load.js";
import { readQuestText, type QuestText } from "../src/game/quest-text.js";
import {
  ALTERNATIVES,
  CLEAR_CHECK,
  GOALS_ANY,
  GOAL_ANY,
  GOAL_CHECK,
  TIGREX,
  addAlternativeGoals,
  blockLanguage,
  checkQuest,
  addToBoard,
  findGoalSites,
  fitsQuest,
  grownSize,
  goalChanges,
  padGoalLines,
  patchGoalChecks,
} from "../src/patches/alternative-goals.js";
import { memorySource } from "./fixtures.js";
import { elfWith } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { realDisc } from "./real-discs.js";

const VADDR = 0x08804000;
const CLEAR_AT = VADDR + 0x1000;
const GOAL_AT = VADDR + 0x2000;
const JR_RA = 0x03e00008;

/**
 * The clear check's test as the game has it, with what its branches reach:
 * `both` (mask 3), `test` (v0 == 1, else `no`), `no` (0) and `end`.
 */
function clearCode(at: number): [number, number[]][] {
  return [
    [at, [...CLEAR_CHECK]],
    [at + 0x2c, [JR_RA, 0x24020001]], // past test: cleared, v0 = 1
    [at + 0x48, [0x24020003, 0x14620008, 0, JR_RA, 0x24020001]], // both: v1 == 3
    [at + 0x70, [0x00001021, JR_RA, 0]], // no: v0 = 0; end
  ];
}

function eboot(): Buffer {
  return elfWith([...clearCode(CLEAR_AT), [GOAL_AT, [...GOAL_CHECK]], [GOAL_AT + 0x40, JR_RA]]);
}

/** Runs the clear test from `elf` with goals needed and the met goals' mask. */
function cleared(elf: Buffer, needed: number, mask: number): number {
  const cpu = new Cpu();
  const at = CLEAR_AT - VADDR + 0x100;
  const words = Array.from({ length: 0x80 / 4 }, (_, k) => elf.readUInt32LE(at + k * 4));
  cpu.load(CLEAR_AT, words);
  const quest = 0x09000000;
  cpu.setU8(quest + 0x67c, needed);
  cpu.reg[9] = mask;
  return cpu.call(CLEAR_AT, [quest]);
}

test("both sites are found once, and a game without them says why", () => {
  assert.deepEqual(findGoalSites(eboot()), {
    clear: CLEAR_AT - VADDR + 0x100,
    goal: GOAL_AT - VADDR + 0x100,
  });
  assert.match(String(findGoalSites(Buffer.alloc(8))), /isn't an ELF/);
  assert.match(String(findGoalSites(elfWith([[GOAL_AT, [...GOAL_CHECK]]]))), /clear check/);
  assert.match(String(findGoalSites(elfWith(clearCode(CLEAR_AT)))), /goal check/);
});

test("goals needed 3 clears on any goal met; 1 and 2 stay the game's", () => {
  const elf = eboot();
  const before = (needed: number) => [0, 1, 2, 3].map((m) => cleared(elf, needed, m));
  assert.deepEqual(before(1), [0, 1, 0, 1]);
  assert.deepEqual(before(2), [0, 0, 0, 1]);
  assert.deepEqual(before(GOALS_ANY), [0, 0, 0, 0]);

  patchGoalChecks(elf, findGoalSites(elf) as { clear: number; goal: number });
  const after = (needed: number) => [0, 1, 2, 3].map((m) => cleared(elf, needed, m));
  assert.deepEqual(after(1), [0, 1, 0, 1]);
  assert.deepEqual(after(2), [0, 0, 0, 1]);
  assert.deepEqual(after(GOALS_ANY), [0, 1, 1, 1]);
});

test("is_goal's other branch goes to its return with v0 still 1", () => {
  const elf = eboot();
  const sites = findGoalSites(elf) as { clear: number; goal: number };
  patchGoalChecks(elf, sites);
  const at = sites.goal + 5 * 4;
  assert.equal(elf.readUInt32LE(at), GOAL_ANY);
  const target = at + 4 + (GOAL_ANY & 0xffff) * 4;
  assert.equal(elf.readUInt32LE(target), JR_RA);
});

test("each block's language: EU slots, Japanese by its text, English otherwise", () => {
  assert.equal(blockLanguage("eu", [2], "3 Pepe-Zungen abliefern"), "de");
  assert.equal(blockLanguage("eu", [5], "Consegna"), "it");
  assert.equal(blockLanguage("eu", [0, 1, 6], "Deliver"), "en");
  // Accents on EU are the slot's language, never Japanese.
  assert.equal(blockLanguage("eu", [2], "Liefere 3 Kräuter"), "de");
  assert.equal(blockLanguage("eu", [3], "Livrer 3 œufs à Popo"), "fr");
  assert.equal(blockLanguage("eu", [4], "Entrega 3 piñas"), "es");
  assert.equal(blockLanguage("us", [2], "Deliver"), "en");
  assert.equal(blockLanguage("us", [1], "Deliver 3 ★ Eggs"), "en");
  assert.equal(blockLanguage("jp", [0], "ポポノタン"), "ja");
  assert.equal(blockLanguage("jp", [0], "ポポノタン３個の納品"), "ja");
  // FUComplete is a JP disc in English, symbols and all.
  assert.equal(blockLanguage("jp", [1], "Deliver 3 Popo Tongues"), "en");
  assert.equal(blockLanguage("jp", [1], "Hunt 2 × Tigrex ★"), "en");
});

test("appended lines must fit the quest's sectors and the loader's buffer", () => {
  const lines = new Map([[0x80, "abc"]]); // 4 bytes with its NUL
  const payload = Buffer.alloc(101); // aligned up to 104
  assert.equal(grownSize(payload, new Map()), 101);
  assert.equal(grownSize(payload, lines), 108);
  assert.equal(fitsQuest(108, 108), true);
  assert.equal(fitsQuest(108, 107), false, "past its sectors");
  assert.equal(fitsQuest(0x6800, 0x7000), true);
  assert.equal(fitsQuest(0x6804, 0x7000), false, "past the loader's buffer");
});

/** `is_goal(quest, emID)` (EU 0x08870264) as the EBOOT has it. */
const IS_GOAL = [
  0x30a9ffff,
  0x248b0728,
  0x00005021,
  0x24050002,
  0x24020001,
  0x24060014,
  0x24070011,
  0x8d680000,
  0x31030011,
  0x50670005,
  0x95630004,
  0x31030014,
  0x54660010,
  0x254a0001,
  0x95630004,
  0x1469000c,
  0x00000000,
  ...GOAL_CHECK,
  0x254a0001,
  0x29430002,
  0x1460ffe8,
  0x256b0008,
  0x00001021,
  0x03e00008,
  0x00000000,
];

test("is_goal takes only the goals' own monsters, the second one too once any goal counts", () => {
  const isGoal = (patched: boolean, needed: number, em: number) => {
    const words = [...IS_GOAL];
    if (patched) words[17 + 5] = GOAL_ANY;
    const cpu = new Cpu();
    cpu.load(GOAL_AT, words);
    const quest = 0x09000000;
    cpu.setU8(quest + 0x67c, needed);
    // A delivery first, then a hunt of the Tigrex, both in use.
    cpu.setU32(quest + 0x728, 0x12);
    cpu.setU16(quest + 0x72c, 1);
    cpu.setU32(quest + 0x730, 0x11);
    cpu.setU16(quest + 0x734, TIGREX);
    return cpu.call(GOAL_AT, [quest, em]);
  };
  // As the game has it: 2 takes the Tigrex, 1 and 3 don't (it's the second goal).
  assert.deepEqual(
    [1, 2, 3].map((n) => isGoal(false, n, TIGREX)),
    [0, 1, 0],
  );
  assert.deepEqual(
    [1, 2, 3].map((n) => isGoal(true, n, TIGREX)),
    [0, 1, 1],
  );
  // Another monster, or the delivery's item number as an emID, is never a goal.
  for (const em of [1, 6, 27]) {
    assert.deepEqual(
      [1, 2, 3].map((n) => isGoal(true, n, em)),
      [0, 0, 0],
      `em ${em}`,
    );
  }
});

const sinking = ALTERNATIVES.find((a) => a.monster === TIGREX)!;
const text = (lines: string[], locked: string | null = null): QuestText => ({
  blocks: lines.map((line, k) => ({
    offset: 0x100 + k * 0x20,
    slots: [k + 1],
    pointers: [0, 0x200 + k * 0x40, 0, 0, 0, 0],
    texts: ["", line, "", "", "", ""],
  })),
  locked,
  unmovable: null,
  runs: [],
  align: 4,
});

test("goal lines get the alternative on a second line; locked or two-line text says why", () => {
  const changes = goalChanges(
    text(["Deliver 3 Popo Tongues", "3 Pepe-Zungen abliefern"]),
    "eu",
    sinking,
  );
  assert.deepEqual(
    [...(changes as Map<number, string>).values()],
    [
      "Deliver 3 Popo Tongues or\nHunt the Tigrex",
      "3 Pepe-Zungen abliefern\noder den Tigrex erjagen",
    ],
  );
  assert.equal(goalChanges(text(["x"], "locked"), "eu", sinking), "locked");
  assert.match(String(goalChanges(text(["a\nb"]), "eu", sinking)), /two lines/);
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(
    `${region}: Sinking Feeling clears by its delivery or its Tigrex`,
    { skip: disc.skip },
    async () => {
      const source = new OverlaySource(memorySource(readFileSync(disc.path)));
      const game = await loadGame(source, new PatchableImage(source).iso);
      const edits = new Edits(game);
      const report = addAlternativeGoals(game, edits);
      assert.equal(report.summary, "Alternative goals: applied", report.notes.join(" "));
      const quest = game.quests.find((q) => q.parsed.header.questId === sinking.quest)!;
      const payload = edits.questNow(quest);
      assert.equal(payload[GOALS_NEEDED], GOALS_ANY);
      assert.deepEqual(readGoals(payload)[1], { flags: HUNT_FLAGS, id: TIGREX, count: 1 });
      const lines = readQuestText(payload, quest.parsed.header).blocks.map((b) => b.texts[1]!);
      assert.ok(
        lines.every((l) => l.split("\n").length === 2),
        lines.join(" | "),
      );
      const records = questRecords(game.boards, sinking.quest);
      assert.ok(records.length > 0);
      for (const { board, record } of records) {
        const data = edits.dataFileNow(board.index);
        assert.equal(data[recordBase(record) + GOALS_NEEDED], GOALS_ANY);
        const { text: t } = readRecordText(data, board, record);
        assert.ok(t.blocks.every((b) => b.texts[1]!.includes("\n")));
      }
    },
  );
}

const eu = realDisc("EU");
test(
  "a quest that isn't as the disc has it is left alone, each guard saying why",
  { skip: eu.skip },
  async () => {
    const source = new OverlaySource(memorySource(readFileSync(eu.path)));
    const game = await loadGame(source, new PatchableImage(source).iso);
    const quest = game.quests.find((q) => q.parsed.header.questId === sinking.quest)!;
    const payload = () => Buffer.from(quest.file.payload);
    assert.equal(checkQuest(payload(), quest, sinking), null);
    const both = payload();
    both[GOALS_NEEDED] = 2;
    assert.match(String(checkQuest(both, quest, sinking)), /just the one goal/);
    const hunt = payload();
    hunt.writeUInt32LE(HUNT_FLAGS, GOAL_OFFSETS[0]);
    assert.match(String(checkQuest(hunt, quest, sinking)), /isn't a delivery/);
    const second = payload();
    second.writeUInt32LE(HUNT_FLAGS, GOAL_OFFSETS[1]);
    assert.match(String(checkQuest(second, quest, sinking)), /second goal/);
    assert.match(String(checkQuest(payload(), quest, { ...sinking, monster: 1 })), /isn't on it/);

    // The board's padding: none left, or another record pointing at the same text.
    const { board, record } = questRecords(game.boards, sinking.quest)[0]!;
    const lines = (data: Buffer) => {
      const { text } = readRecordText(data, board, record);
      return { text, changes: goalChanges(text, game.region, sinking) as Map<number, string> };
    };
    const data = Buffer.from(board.data);
    const { text, changes } = lines(data);
    const end = usedEnd(data, board.records) as { end: number };
    const full = data.subarray(0, end.end + 4);
    assert.match(String(padGoalLines(full, board.records, record, text, changes)), /no room/);
    const other = board.records.find((r) => r !== record)!;
    const shared = [
      ...board.records.filter((r) => r !== other),
      { ...other, stringPtrTbl: record.stringPtrTbl },
    ];
    assert.match(String(padGoalLines(data, shared, record, text, changes)), /shares its text/);
    const copy = Buffer.from(data);
    assert.equal(padGoalLines(copy, board.records, record, text, changes), null);

    // A board an earlier patch laid out again: its records are read from the file as it is now.
    const goal = { flags: HUNT_FLAGS, id: TIGREX, count: 1 };
    const added = addBoardRecord(Buffer.from(board.data), {
      header: Buffer.from(board.data.subarray(other.offset, other.offset + 0x34)),
      strings: ["Added", "Its goal", "Fail", "Details", "Monsters", "Client"],
    });
    assert.ok(Buffer.isBuffer(added), String(added));
    const grown = added as Buffer;
    const newest = () => readBoardRecords(grown)!.at(-1)!;
    const before = readRecordText(
      grown,
      { ...board, data: grown, records: readBoardRecords(grown)! },
      newest(),
    );
    assert.equal(addToBoard(grown, board, sinking, goal, game.region), null);
    const now = readBoardRecords(grown)!;
    const after = readRecordText(grown, { ...board, data: grown, records: now }, newest());
    assert.deepEqual(
      after.text.blocks.map((b) => b.texts),
      before.text.blocks.map((b) => b.texts),
    );
    const mine = now.find((r) => r.questId === sinking.quest)!;
    assert.equal(grown[recordBase(mine) + GOALS_NEEDED], GOALS_ANY);
    const mineText = readRecordText(grown, { ...board, data: grown, records: now }, mine).text;
    assert.ok(mineText.blocks.every((b) => b.texts[1]!.includes("\n")));

    // Guards: the quest gone from the board, or its record with other goals.
    const gone = Buffer.from(board.data);
    gone.writeUInt16LE(1, record.offset + 0x18);
    assert.match(String(addToBoard(gone, board, sinking, goal, game.region)), /no longer reads/);
    const twoGoals = Buffer.from(board.data);
    twoGoals.writeUInt32LE(HUNT_FLAGS, recordBase(record) + GOAL_OFFSETS[1]);
    assert.match(String(addToBoard(twoGoals, board, sinking, goal, game.region)), /other goals/);
    assert.ok(
      lines(copy).text.blocks.every(
        (b) => b.texts[1]!.includes("\nHunt") || b.texts[1]!.includes("\no"),
      ),
    );
  },
);
