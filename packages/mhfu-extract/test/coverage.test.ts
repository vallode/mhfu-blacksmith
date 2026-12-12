import assert from "node:assert/strict";
import { test } from "node:test";
import { OVL_HEADER_SIZE, parseOvl } from "../src/container/ovl.js";
import type { BreakRecord } from "../src/monsters/breaks.js";
import {
  BREAK_FUNCTIONS,
  citeCall,
  findBreakCalls,
  huntedSlots,
  isFillerList,
  missingDropGroups,
  uncitedBreakCalls,
  unplacedBreaks,
  type CoverageTables,
} from "../src/monsters/coverage.js";
import { MONSTER_CHUNK_COUNT } from "../src/monsters/hitzones.js";
import {
  CAPTURE_TYPE,
  type CapBreakTable,
  type CarveTables,
  type RankLists,
  type RewardEntry,
  type RewardRank,
} from "../src/monsters/rewards.js";
import type { ParsedQuest } from "../src/quests/parser.js";

const quest = (
  rank: number,
  {
    title = "A quest",
    targetId = 0,
    large = [],
    small = [],
  }: { title?: string; targetId?: number; large?: number[]; small?: number[][] } = {},
): ParsedQuest =>
  ({
    header: { rank, targetId },
    largeMonsters: large.map((monsterId) => ({ monsterId })),
    smallMonsters: small.map((monsters) => ({
      monsters: monsters.map((monsterId) => ({ monsterId })),
    })),
    strings: { title },
  }) as unknown as ParsedQuest;

const reward = (itemId: number): RewardEntry[] => [{ chance: 100, itemId }];

const carveTable = (
  emId: number,
  lists: Partial<Record<"body" | "tail" | "shiny", RankLists>>,
): CarveTables => ({
  emId,
  body: lists.body ?? {},
  tail: lists.tail ?? {},
  shiny: lists.shiny ?? {},
});

const capTable = (emId: number, type: number, ranks: RankLists): CapBreakTable => ({
  emId,
  type,
  ranks,
});

const huntedIn = (emId: number, ...ranks: RewardRank[]): Map<number, Set<RewardRank>> =>
  new Map([[emId, new Set(ranks)]]);

type Extra = Partial<CoverageTables> & { breaks?: BreakRecord[]; species?: number[] | null };
const coverageTables = (extra: Extra = {}): CoverageTables & Extra => ({
  carves: [],
  capBreak: [],
  ...extra,
});

const breakRecord = (emId: number, part: number, breakType: number | null): BreakRecord => ({
  emId,
  part,
  flinches: 1,
  brokenHitzones: false,
  joint: null,
  breakType,
});

test("huntedSlots maps every monster in a quest to its rank, skipping placeholders and empty slots", () => {
  const quests = [
    quest(0, { title: "none", targetId: 3 }), // placeholder: skipped
    quest(7, { targetId: 2 }), // rank past REWARD_RANKS: skipped
    quest(0, { targetId: 5, large: [11], small: [[1, 0]] }),
    quest(1, { large: [11] }),
  ];
  const slots = huntedSlots(quests);
  assert.deepEqual(
    [...slots.keys()].sort((a, b) => a - b),
    [1, 5, 11],
  );
  assert.deepEqual([...slots.get(5)!], ["unranked"]);
  assert.deepEqual([...slots.get(1)!], ["unranked"]);
  // A second quest adds to the slot's set.
  assert.deepEqual([...slots.get(11)!], ["unranked", "low"]);
  assert.equal(slots.has(0), false);
  assert.equal(slots.has(2), false);
  assert.equal(slots.has(3), false);
});

test("isFillerList finds the disc's fillers", () => {
  assert.equal(isFillerList(undefined), true);
  assert.equal(isFillerList([]), true);
  assert.equal(isFillerList([{ chance: 100, itemId: 0 }]), true);
  assert.equal(isFillerList([{ chance: 100, itemId: 67 }]), true); // Dung
  assert.equal(isFillerList([{ chance: 100, itemId: 1 }]), false);
  assert.equal(
    isFillerList([
      { chance: 100, itemId: 67 },
      { chance: 100, itemId: 1 },
    ]),
    false,
  );
});

test("missingDropGroups is empty without a hunted slot", () => {
  const noMap = coverageTables({ carves: [carveTable(1, { body: { low: reward(2) } })] });
  assert.deepEqual(missingDropGroups(noMap, 1, undefined), []);
  const other = coverageTables({
    carves: [carveTable(1, { body: { low: reward(2) } })],
    hunted: huntedIn(2, "low"),
  });
  assert.deepEqual(missingDropGroups(other, 1, undefined), []);
});

test("missingDropGroups reports each real list in a hunted slot no group shows", () => {
  const tables = coverageTables({
    carves: [
      carveTable(1, {
        body: { low: reward(2), high: reward(3) },
        tail: { low: [{ chance: 100, itemId: 0 }] },
        shiny: { low: reward(4) },
      }),
    ],
    hunted: huntedIn(1, "low"),
  });
  assert.deepEqual(missingDropGroups(tables, 1, undefined), [
    { kind: "body", rank: "low" },
    { kind: "shiny", rank: "low" },
  ]);
});

test("missingDropGroups skips lists a drop group already shows", () => {
  const tables = coverageTables({
    carves: [carveTable(1, { body: { low: reward(2) }, shiny: { low: reward(4) } })],
    hunted: huntedIn(1, "low"),
  });
  const drops = {
    "low rank": { "body carves (x3)": "body/low", "shiny drop": "shiny/low" },
  };
  assert.deepEqual(missingDropGroups(tables, 1, drops), []);
});

test("missingDropGroups leaves the body to a carve: group but still reports the tail", () => {
  const tables = coverageTables({
    carves: [carveTable(1, { body: { high: reward(2) }, tail: { high: reward(3) } })],
    hunted: huntedIn(1, "high"),
  });
  const drops = { "high rank": { "live carving (x3)": "carve:1028" } };
  assert.deepEqual(missingDropGroups(tables, 1, drops), [{ kind: "tail", rank: "high" }]);
});

test("missingDropGroups reports the capture first, then breaks by type", () => {
  const tables = coverageTables({
    capBreak: [
      capTable(1, 2, { low: reward(5) }),
      capTable(1, CAPTURE_TYPE, { low: reward(6) }),
      capTable(1, 0, { low: reward(7) }),
      capTable(99, 9, { low: reward(8) }), // another monster
    ],
    hunted: huntedIn(1, "low"),
  });
  assert.deepEqual(missingDropGroups(tables, 1, undefined), [
    { kind: "capture", rank: "low" },
    { kind: "break:0", rank: "low" },
    { kind: "break:2", rank: "low" },
  ]);
});

test("unplacedBreaks is empty when the monster isn't hunted", () => {
  assert.deepEqual(unplacedBreaks(coverageTables(), 1), []);
  assert.deepEqual(
    unplacedBreaks(coverageTables({ capBreak: [capTable(1, 1, { low: reward(2) })] }), 1),
    [],
  );
});

test("unplacedBreaks skips captures and filler-only ranks, and sorts the rest", () => {
  const tables = coverageTables({
    capBreak: [
      capTable(1, CAPTURE_TYPE, { low: reward(2) }),
      capTable(1, 5, { low: [{ chance: 100, itemId: 0 }], high: reward(2) }),
      capTable(1, 3, { low: reward(2) }),
      capTable(1, 1, { low: reward(2) }),
    ],
    hunted: huntedIn(1, "low"),
  });
  assert.deepEqual(unplacedBreaks(tables, 1), [1, 3]);
});

test("unplacedBreaks counts a break the species' break table places", () => {
  const species = Array.from({ length: MONSTER_CHUNK_COUNT }, (_, i) => (i === 37 ? 1 : i));
  const tables = coverageTables({
    capBreak: [capTable(37, 2, { low: reward(2) }), capTable(37, 4, { low: reward(3) })],
    hunted: huntedIn(37, "low"),
    breaks: [breakRecord(1, 6, 2), breakRecord(11, 6, 3)],
    species,
  });
  assert.deepEqual(unplacedBreaks(tables, 37), [4]);
});

test("unplacedBreaks counts a code-set break from overlay/breaks.json", () => {
  const tables = coverageTables({
    capBreak: [capTable(88, 1, { low: reward(2) }), capTable(88, 3, { low: reward(3) })],
    hunted: huntedIn(88, "low"),
  });
  assert.deepEqual(unplacedBreaks(tables, 88), [3]);
});

test("findBreakCalls finds the jals to setBroken and queueBreak", () => {
  const loadBase = 0x09a5a580;
  const buf = Buffer.alloc(OVL_HEADER_SIZE + 0x10);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(loadBase, 0x08);
  buf.writeUInt32LE(loadBase + buf.length, 0x1c);
  const jal = (target: number) => ((3 << 26) | ((target >>> 2) & 0x03ffffff)) >>> 0;
  const at = OVL_HEADER_SIZE;
  buf.writeUInt32LE(jal(BREAK_FUNCTIONS.setBroken), at);
  buf.writeUInt32LE(jal(BREAK_FUNCTIONS.queueBreak), at + 4);
  buf.writeUInt32LE(jal(0x09ad0000), at + 8); // a jal elsewhere
  buf.writeUInt32LE(0x27bdfff0, at + 12); // not a jal

  assert.deepEqual(findBreakCalls([{ file: "em20.ovl", ovl: parseOvl(buf) }]), [
    { file: "em20.ovl", vaddr: loadBase + at },
    { file: "em20.ovl", vaddr: loadBase + at + 4 },
  ]);
});

test("citeCall writes the file and an eight-digit upper-case vaddr", () => {
  assert.equal(citeCall({ file: "em20.ovl", vaddr: 0x09d1b148 }), "em20.ovl 0x09D1B148");
});

test("uncitedBreakCalls leaves out sources and reviewed calls", () => {
  const calls = [
    { file: "em75.ovl", vaddr: 0x09d3f4f0 }, // a code-set break's source
    { file: "em01.ovl", vaddr: 0x09d2f370 }, // a reviewed call
    { file: "em20.ovl", vaddr: 0x00000000 }, // uncited
  ];
  assert.deepEqual(uncitedBreakCalls(calls), ["em20.ovl 0x00000000"]);
});
