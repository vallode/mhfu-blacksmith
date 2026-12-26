import assert from "node:assert/strict";
import { test } from "node:test";
import { BESTIARY_ART } from "../src/bestiary-art.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame, type GameData } from "../src/game/load.js";
import { FUCOMPLETE_LOAD_WRITES } from "../src/patches/fucomplete.js";
import { hi16, jalTo } from "../src/patches/mips.js";
import {
  EM_SPECIES,
  REQUEST_ENTRY_SIZE,
  buildRequestDiscTable,
  findHallQuestBoard,
  type HallQuestBoard,
} from "../src/request-data.js";
import { GAME_TASK, VADDR, elfWith, overlayOf } from "./game.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";

/* --- A synthetic hall and EBOOT, as the discs' code looks (EU's words). --- */

const LOBBY = GAME_TASK;
const SWITCH = LOBBY + 0x400;
const TABLE = LOBBY + 0x800;
const OUT = LOBBY + 0xa00; // the function's way out: both the case's branches reach it
const CASE9 = LOBBY + 0xb00;
const OPEN = LOBBY + 0xb80;
/** EU's net state base (test/game.ts's `rf_net_state`) and online offset. */
const NET_STATE = 0x08a631a0;
const ONLINE_OFF = 0xf7a57c;
/** The EBOOT's prompt gate: its check starts here, its `bne` at word 8. */
const GATE = VADDR + 0x600;
/** The word the gates' second `lw` takes: `lw $v1, at(0xf80000 + signed imm)`. */
const onlineWord = (imm: number) => 0x8c630000 | ((ONLINE_OFF - 0xf80000 + imm) & 0xffff);

const branch = (from: number, to: number) =>
  (0x10000000 | (((to - (from + 4)) >> 2) & 0xffff)) >>> 0;
/** `bne $v1, $a0, to`: opcode 5, rs 3 ($v1), rt 4 ($a0). */
const bne = (from: number, to: number) => (0x14640000 | (((to - (from + 4)) >> 2) & 0xffff)) >>> 0;
const words = (buf: Buffer, at: number, list: readonly number[]) =>
  list.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at - LOBBY + k * 4));

/** `lw $s2, 0x554($s1); lhu $v1, 2($s2); sltiu $at, $v1, 0x10`, then the jump table read. */
const SWITCH_WORDS = [
  0x8e320554,
  0x96430002,
  0x2c610010,
  branch(SWITCH + 0xc, OUT),
  0,
  0x3c040000 | hi16(TABLE),
  0x00031880,
  0x24840000 | (TABLE & 0xffff),
  0x00641821,
  0x8c630000,
  0x00600008,
  0,
];

/** The type 9 case: the online check, its gate, and the board's opening. */
function boardCase(): number[] {
  return [
    0x3c030000 | hi16(NET_STATE), // lui $v1, hi
    0x8c650000 | (NET_STATE & 0xffff), // lw $a1, lo($v1)
    0x24040001, // li $a0, 1
    0x3c0300f8, // lui $v1, 0xf8
    0x00a31821, // addu $v1, $a1, $v1
    onlineWord(0), // lw $v1: the online word
    0x30630001, // andi $v1, $v1, 1
    0x0003182b, // sltu $v1, $zero, $v1
    bne(CASE9 + 8 * 4, OUT),
    0,
    0xa2040008, // sb $a0, 8($s0)
    jalTo(OPEN),
    0x02002021, // move $a0, $s0
    branch(CASE9 + 13 * 4, OUT),
    0,
  ];
}

/** A synthetic `lobby_task` with the interaction switch and its type 9 case. */
function lobbyTask(): Buffer {
  const buf = Buffer.alloc(0x1000);
  words(buf, SWITCH, SWITCH_WORDS);
  for (let k = 0; k < 0x10; k++) words(buf, TABLE + k * 4, [OUT]);
  words(buf, TABLE + 9 * 4, [CASE9]);
  words(buf, CASE9, boardCase());
  // open(town) first marks the town's object up: li $v0, 1; sb $v0, 8($a0); sw $v0, 0($a0).
  words(buf, OPEN, [0x24020001, 0xa0820008, 0xac820000]);
  // The switch's epilogue.
  words(buf, OUT, [0x8fbf002c, 0x03e00008, 0]);
  return buf;
}

/** The EBOOT's prompt gate (EU's words), some of them changed: [word, value]. */
function eboot(...changes: (readonly [number, number])[]): Buffer {
  const gate = [
    0x3c030000 | hi16(NET_STATE), // lui $v1, hi
    0x8c650000 | (NET_STATE & 0xffff), // lw $a1, lo($v1)
    0x24040001, // li $a0, 1
    0x3c0300f8, // lui $v1, 0xf8
    0x00a31821, // addu $v1, $a1, $v1
    onlineWord(0), // lw $v1: the online word
    0x30630001, // andi $v1, $v1, 1
    0x0003182b, // sltu $v1, $zero, $v1
    bne(GATE + 8 * 4, GATE + 0x28), // to the code the gate skips to
    0,
    0x3c020000 | hi16(0x09a00000), // lui $v0: the code the gate skips to
  ];
  for (const [k, w] of changes) gate[k] = w;
  return elfWith([[GATE, gate]]);
}

/** The monster at `em`'s name in the table. */
const nameAt = (table: Buffer, em: number) => {
  const at = table.readUInt32LE(em * REQUEST_ENTRY_SIZE);
  return table.subarray(at, table.indexOf(0, at)).toString("utf8");
};

/* --- The per-disc table. --- */

test("request board: the table names every emID, deduplicated, emID 0 empty", () => {
  const names: (string | null)[] = [];
  names[1] = "Rath~ian"; // the printer's code character, cleaned
  names[2] = "Fatalis";
  names[14] = "Diab\x01blos"; // a control character, cleaned
  names[36] = "Fatalis"; // shared with 2
  names[71] = null; // the built-in fallback
  const game = { monsterNames: names } as unknown as GameData;
  // Not an ELF: no monster icons.
  const table = buildRequestDiscTable(game, Buffer.alloc(16));
  const unique = new Set<string>();
  for (let em = 1; em < EM_SPECIES; em++) {
    unique.add(
      em === 1
        ? "Rath-ian"
        : em === 2 || em === 36
          ? "Fatalis"
          : em === 14
            ? "Diab blos"
            : `Monster ${em}`,
    );
  }
  const strings = [...unique].reduce((n, s) => n + Buffer.byteLength(`${s}\0`, "utf8"), 0);
  assert.equal(table.length, EM_SPECIES * REQUEST_ENTRY_SIZE + strings);
  // emID 0 is no monster: its entry stays 0.
  assert.deepEqual([...table.subarray(0, REQUEST_ENTRY_SIZE)], new Array(8).fill(0));
  assert.equal(nameAt(table, 1), "Rath-ian");
  assert.equal(nameAt(table, 14), "Diab blos");
  assert.equal(nameAt(table, 71), "Monster 71");
  // A shared name is one string: both entries point at it.
  assert.equal(
    table.readUInt32LE(2 * REQUEST_ENTRY_SIZE),
    table.readUInt32LE(36 * REQUEST_ENTRY_SIZE),
  );
  assert.equal(nameAt(table, 2), "Fatalis");
  assert.equal(nameAt(table, 36), "Fatalis");
  // No EBOOT tables, no icons.
  for (let em = 0; em < EM_SPECIES; em++) {
    assert.equal(table.readUInt8(em * REQUEST_ENTRY_SIZE + 6), 0, `icon of ${em}`);
  }
  // The built-in English names, when the disc's can't be read (JP's).
  const builtIn = buildRequestDiscTable({ monsterNames: null } as GameData, Buffer.alloc(16));
  assert.equal(nameAt(builtIn, 1), "Rathian");
  assert.equal(nameAt(builtIn, EM_SPECIES - 1), "Furious Rajang");
});

test("request board: the table takes each monster's icon cell from the EBOOT", () => {
  // The crown group lookup and the Guild Card's crown check, their tables under them.
  const GROUPS = VADDR + 0x100;
  const CHECK = VADDR + 0x200;
  const GROUPS_TBL = VADDR + 0x800;
  const CROWN_TBL = VADDR + 0xc00;
  const [first, second] = [BESTIARY_ART[0]!, BESTIARY_ART[1]!];
  const LIST = VADDR + 0xe00;
  const LIST2 = LIST + 0x10;
  const ebootWithCrowns = elfWith([
    [
      GROUPS,
      [
        0x30a200ff,
        0x00021880,
        0x3c020000 | hi16(GROUPS_TBL),
        0x24420000 | (GROUPS_TBL & 0xffff),
        0x00431021,
        0x8c420000,
        0x03e00008,
        0x90420000,
        0x30a200ff,
        0x00021880,
        0x3c020000 | hi16(GROUPS_TBL),
        0x24420000 | (GROUPS_TBL & 0xffff),
        0x00431021,
        0x03e00008,
      ],
    ],
    [
      CHECK,
      [
        0x92250000,
        0x3c020000 | hi16(CROWN_TBL),
        0x24420000 | (CROWN_TBL & 0xffff),
        0x000520c0,
        0x00852023,
        0x00042040,
        0x00442021,
        0x84820008,
        0x3203ffff,
        0x0043082a,
        0x5420000b,
        0x84820006,
      ],
    ],
    // Each art monster's crown group points at a list whose first byte is its primary.
    [GROUPS_TBL + first.id * 4, LIST],
    [GROUPS_TBL + second.id * 4, LIST2],
    [LIST, Buffer.from([42])],
    [LIST2, Buffer.from([43])],
    // The crown table: an entry's bytes are [_, u, v, primary].
    [CROWN_TBL, Buffer.from([0, 5, 9, 42])],
    [CROWN_TBL + 14, Buffer.from([0, 7, 3, 43])],
  ]);
  const table = buildRequestDiscTable({ monsterNames: null } as GameData, ebootWithCrowns);
  const icon = (em: number) => [
    table.readUInt8(em * REQUEST_ENTRY_SIZE + 4),
    table.readUInt8(em * REQUEST_ENTRY_SIZE + 5),
    table.readUInt8(em * REQUEST_ENTRY_SIZE + 6),
  ];
  assert.deepEqual(icon(first.id), [5, 9, 1]);
  assert.deepEqual(icon(second.id), [7, 3, 1]);
  const without = Array.from({ length: EM_SPECIES - 1 }, (_, k) => k + 1).find(
    (em) => !BESTIARY_ART.some(({ id }) => id === em),
  )!;
  assert.deepEqual(icon(without), [0, 0, 0]);
});

/* --- The hall's type 9 case and the EBOOT's prompt gate. --- */

test("request board: finds the gates and the opening, word for word", () => {
  const found = findHallQuestBoard(eboot(), overlayOf(lobbyTask(), LOBBY));
  assert.ok(typeof found !== "string");
  assert.deepEqual(found, {
    lobbyGate: CASE9 + 8 * 4,
    ebootGate: GATE + 8 * 4,
    openCall: CASE9 + 11 * 4,
    openTarget: OPEN,
    netStateGlobal: NET_STATE,
    onlineOffset: ONLINE_OFF,
  });
});

test("request board: says why not, for each way the game's code can differ", () => {
  const why = "this game's hall quest board doesn't match";
  const found = (file: Buffer, elf: Buffer = eboot()) =>
    findHallQuestBoard(elf, overlayOf(file, LOBBY));
  const broken = (edit: (file: Buffer) => void) => {
    const file = lobbyTask();
    edit(file);
    return found(file);
  };
  assert.equal(found(Buffer.alloc(0x1000)), why, "no interaction switch");
  // A second switch: the table is ambiguous.
  const twice = lobbyTask();
  words(twice, SWITCH - 0x100, SWITCH_WORDS);
  assert.equal(found(twice), why);
  // The switch bounds out the board's type.
  assert.equal(
    broken((f) => words(f, SWITCH + 2 * 4, [0x2c610009])),
    why,
  );
  // Each word of the case, as it has to be.
  assert.equal(
    broken((f) => words(f, CASE9 + 2 * 4, [0x24040002])),
    why,
    "li $a0, 1",
  );
  assert.equal(
    broken((f) => words(f, CASE9 + 3 * 4, [0x3c0300f9])),
    why,
    "lui $v1, 0xf8",
  );
  assert.equal(
    broken((f) => words(f, CASE9 + 10 * 4, [0xa2040009])),
    why,
    "sb $a0, 8($s0)",
  );
  // The gate skips somewhere else than the case's way out.
  assert.equal(
    broken((f) => words(f, CASE9 + 8 * 4, [bne(CASE9 + 8 * 4, OUT + 0x10)])),
    why,
  );
  assert.equal(
    broken((f) => words(f, CASE9 + 13 * 4, [branch(CASE9 + 13 * 4, OUT + 0x10)])),
    why,
  );
  // open(town)'s prologue, word for word.
  assert.equal(
    broken((f) => words(f, OPEN + 4, [0xa0820009])),
    why,
  );

  assert.equal(
    findHallQuestBoard(Buffer.alloc(64), overlayOf(lobbyTask(), LOBBY)),
    "the EBOOT isn't an ELF",
  );
  const prompt = "this EBOOT's quest board prompt doesn't match";
  assert.equal(found(lobbyTask(), elfWith([])), prompt, "no gate");
  assert.equal(found(lobbyTask(), eboot([2, 0x24040002])), prompt, "li $a0, 1");
  assert.equal(
    found(lobbyTask(), eboot([1, 0x8c6532a0])),
    "the EBOOT's prompt reads another online word than the hall's board",
    "another net state base",
  );
  assert.equal(
    found(lobbyTask(), eboot([5, onlineWord(4)])),
    "the EBOOT's prompt reads another online word than the hall's board",
    "another online offset",
  );
});

/* --- The real discs. --- */

/** What `findHallQuestBoard` finds on each disc, as Phase 0A verified. */
const ON_DISC: Record<Region, HallQuestBoard> = {
  EU: {
    lobbyGate: 0x09aade10,
    ebootGate: 0x08836d20,
    openCall: 0x09aade1c,
    openTarget: 0x09a7b8d8,
    netStateGlobal: 0x08a631a0,
    onlineOffset: 0xf7a57c,
  },
  US: {
    lobbyGate: 0x09aadf10,
    ebootGate: 0x08836d20,
    openCall: 0x09aadf1c,
    openTarget: 0x09a7b9d8,
    netStateGlobal: 0x08a632c0,
    onlineOffset: 0xf7a57c,
  },
  JP: {
    lobbyGate: 0x09aa8da8,
    ebootGate: 0x08836d48,
    openCall: 0x09aa8db4,
    openTarget: 0x09a76b10,
    netStateGlobal: 0x08a5e270,
    onlineOffset: 0xf7a3bc,
  },
  FUC: {
    lobbyGate: 0x09aa8da8,
    ebootGate: 0x08836d48,
    openCall: 0x09aa8db4,
    openTarget: 0x09a76b10,
    netStateGlobal: 0x08a5e270,
    onlineOffset: 0xf7a3bc,
  },
};

for (const name of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(name);
  test(
    `request board: ${name} finds the board's gates, clear of FUComplete's writes`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const found = findHallQuestBoard(game.eboot, game.lobbyTask);
      if (typeof found === "string") assert.fail(`${name}: ${found}`);
      assert.deepEqual(found, ON_DISC[name]);
      // The one word the patch changes in lobby_task, FUComplete's loader must leave alone.
      assert.ok(!FUCOMPLETE_LOAD_WRITES.get(50)!.includes(found.lobbyGate));
      // The table the blob reads: every emID a name, every art monster an icon.
      const table = buildRequestDiscTable(game, game.eboot);
      assert.ok(table.length > EM_SPECIES * REQUEST_ENTRY_SIZE && table.length < 0x800);
      assert.equal(nameAt(table, 1), "Rathian");
      assert.equal(nameAt(table, EM_SPECIES - 1), "Furious Rajang");
      let icons = 0;
      for (let em = 1; em < EM_SPECIES; em++) {
        if (table.readUInt8(em * REQUEST_ENTRY_SIZE + 6)) icons++;
      }
      assert.equal(icons, 60);
    },
  );
}
