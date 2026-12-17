import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { Cpu, Memory } from "mhfu-extract/src/monsters/mips.js";
import type { Edits } from "../src/edits.js";
import {
  ARROW_ELEMENT,
  ARROW_ELEMENT_BOOST,
  BASE_MV_WORD,
  ELEMENT_READS,
  GS_CHARGE_FROM,
  GS_LEVEL_1,
  GS_LEVEL_2,
  GS_LEVEL_2_FROM,
  GS_LEVEL_3_FROM,
  GS_WORDS,
  STATUS_BUILDUP,
  assembleElementReads,
  assembleStatusBuildup,
  findArrowElement,
  findElementReads,
  findStatusBuildup,
  gsBlockWord,
  patchElementMotion,
} from "../src/patches/element-motion.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { Rng } from "../src/rng.js";
import { openDisc, realDisc } from "./real-discs.js";

/** EU addresses of game_sub's element reads, status buildup, and callers. */
const READS = 0x09c4383c;
const READS_END = READS + ELEMENT_READS.length * 4;
const BASE_MV = READS + BASE_MV_WORD * 4;
const STATUS = 0x09c44f08;
const STATUS_RET = 0x09c44c3c;
/** Where the Great Sword's charges go, in words from the reads: the end of the status room. */
const GS_WORD = gsBlockWord(READS, STATUS);
const GS = READS + GS_WORD * 4;
/** `move a0,s5`, the word after the element reads. */
const READS_NEXT = 0x02a02021;
const OWNER = 0x090b3440;
const TARGET = 0x090c0000;
const ATTACK = 0x09c00000;

/** The element registers, fire, water, ice, thunder and dragon, and their flags. */
const ELEMENT_REGS = [
  [0x10, 24],
  [0x20, 22],
  [0x80, 20],
  [0x40, 23],
  [0x100, 21],
] as const;

interface Hit {
  kinds: number;
  element: number;
  mv: number;
  /** Whether the attack has an owner (`$s4`). */
  owned: boolean;
  /** The attack's `+0xF`: 0 a hunter's. */
  ownerKind: number;
  /** The owner's `+0x4E9`: 5 a Blademaster weapon. */
  weapon: number;
  /** The owner's `+0x1E8`: the weapon class, 0 a Great Sword. */
  weaponClass: number;
  /** What `$t9` held before (a plain hit leaves it as it was). */
  t9: number;
  /** What the element registers held before. */
  before: number;
  /** The motion row's type, `+0x1F`: 0 to 3 a weapon's, 0xB fixed damage. */
  type: number;
  /** `+0x2B`: 0x80 a critical hit, 0x40 a negative one. */
  crit: number;
  /** Whether the builder multiplied the motion value by 1.35 (`+0x31` 0, `+0x32` 0x12). */
  demon: boolean;
}

interface StatusHit extends Hit {
  /** Target's `+0x1E9`: 0 a hunter, non-zero a monster. */
  targetKind: number;
  /** Attack's `+0x2D`: bit 0x80 triggers hunter-specific paralysis value in low 7 bits. */
  specialPara: number;
}

interface StatusCounters {
  poison: number;
  ko: number;
  para: number;
  sleep: number;
  h10fc: number;
  h1100: number;
  h110c: number;
  h1110: number;
  h1118: number;
}

const f32 = (bits: number) => new DataView(new Uint32Array([bits]).buffer).getFloat32(0, true);
const bits = (value: number) => new Uint32Array(new Float32Array([value]).buffer)[0]!;

/** The motion value before a critical hit and Demon Mode, as the patch works it back. */
function base({ mv, crit, demon }: Pick<Hit, "mv" | "crit" | "demon">): number {
  const m = demon ? Math.floor((20 * mv + 26) / 27) : mv;
  return crit & 0x80 ? Math.floor((4 * m + 4) / 5) : crit & 0x40 ? Math.floor((4 * m + 2) / 3) : m;
}

/** `value × min(4, f × √f)`, `f = mv / threshold`, in the patch's float steps. */
const curve = (value: number, mv: number, threshold: number) => {
  const f = Math.fround(mv / threshold);
  return Math.fround(value * Math.min(4.0, Math.fround(f * Math.fround(Math.sqrt(f)))));
};

interface Code {
  reads: readonly number[];
  gs: readonly number[];
}

/** The game's own code: nothing in the Great Sword block's room is run. */
const VANILLA: Code = { reads: ELEMENT_READS, gs: [] };

/** `assembleElementReads` with the block where it goes on EU. */
const reads = (threshold: number): Code => assembleElementReads(threshold, GS_WORD);

function load(memory: Memory, at: number, words: readonly number[]): void {
  if (!words.length) return;
  const code = new Uint8Array(words.length * 4);
  const view = new DataView(code.buffer);
  words.forEach((w, k) => view.setUint32(k * 4, w >>> 0, true));
  memory.add(at, code);
}

/** Runs `code` on one hit; the element registers' bits after. */
function runReads(code: Code, hit: Hit): number[] {
  const memory = new Memory();
  load(memory, READS, [...code.reads, READS_NEXT]);
  load(memory, GS, code.gs);
  const attack = new Uint8Array(0x100);
  new DataView(attack.buffer).setUint16(0x28, hit.kinds, true);
  attack[0x2a] = hit.element;
  attack[0x1f] = hit.type;
  attack[0x2b] = hit.crit;
  attack[0x31] = hit.demon ? 0 : 2;
  attack[0x32] = hit.demon ? 0x12 : 0x12 - (hit.mv & 1) * 2;
  attack[0x1e] = hit.mv;
  attack[0x0f] = hit.ownerKind;
  memory.add(ATTACK, attack);
  const owner = new Uint8Array(0x800);
  owner[0x4e9] = hit.weapon;
  owner[0x1e8] = hit.weaponClass;
  memory.add(OWNER, owner);
  const cpu = new Cpu(memory);
  cpu.r[20] = hit.owned ? OWNER : 0;
  cpu.r[21] = ATTACK;
  cpu.r[25] = hit.t9;
  for (const [, reg] of ELEMENT_REGS) cpu.f[reg] = hit.before;
  // The game skips `move a0,s5`, doing it in a delay slot: stop after it.
  cpu.run(READS, READS_END + 4);
  return ELEMENT_REGS.map(([, reg]) => cpu.f[reg]! >>> 0);
}

/** Runs `statusWords` (with `readsWords` loaded at `READS` for `baseMv`) on one hit. */
function runStatus(
  statusWords: readonly number[],
  readsWords: readonly number[],
  hit: StatusHit,
): StatusCounters {
  const memory = new Memory();
  const readsCode = new Uint8Array(readsWords.length * 4);
  const readsView = new DataView(readsCode.buffer);
  readsWords.forEach((w, k) => readsView.setUint32(k * 4, w >>> 0, true));
  memory.add(READS, readsCode);

  const statusCode = new Uint8Array(statusWords.length * 4);
  const statusView = new DataView(statusCode.buffer);
  statusWords.forEach((w, k) => statusView.setUint32(k * 4, w >>> 0, true));
  memory.add(STATUS, statusCode);

  const attack = new Uint8Array(0x100);
  new DataView(attack.buffer).setUint16(0x28, hit.kinds, true);
  attack[0x2a] = hit.element;
  attack[0x2d] = hit.specialPara;
  attack[0x1f] = hit.type;
  attack[0x2b] = hit.crit;
  attack[0x31] = hit.demon ? 0 : 2;
  attack[0x32] = hit.demon ? 0x12 : 0x12 - (hit.mv & 1) * 2;
  attack[0x1e] = hit.mv;
  attack[0x0f] = hit.ownerKind;
  memory.add(ATTACK, attack);

  const owner = new Uint8Array(0x800);
  owner[0x4e9] = hit.weapon;
  memory.add(OWNER, owner);

  const target = new Uint8Array(0x1200);
  target[0x1e9] = hit.targetKind;
  const tv = new DataView(target.buffer);
  tv.setInt16(0x38c, 10, true);
  tv.setInt16(0x38e, 20, true);
  tv.setInt16(0x390, 30, true);
  tv.setInt16(0x392, 40, true);
  tv.setInt16(0x10fc, 50, true);
  tv.setInt16(0x1100, 60, true);
  tv.setInt16(0x110c, 70, true);
  tv.setInt16(0x1110, 80, true);
  tv.setInt16(0x1118, 90, true);
  memory.add(TARGET, target);

  const cpu = new Cpu(memory);
  cpu.r[4] = TARGET;
  cpu.r[5] = ATTACK;
  cpu.r[20] = hit.owned ? OWNER : 0; // $s4 = owner in game_sub's hit function
  cpu.r[31] = STATUS_RET;
  cpu.run(STATUS, STATUS_RET);
  assert.equal(cpu.r[20], hit.owned ? OWNER : 0, "$s4 is preserved");

  const s16 = (off: number) => tv.getInt16(off, true);
  return {
    poison: s16(0x38c),
    ko: s16(0x38e),
    para: s16(0x390),
    sleep: s16(0x392),
    h10fc: s16(0x10fc),
    h1100: s16(0x1100),
    h110c: s16(0x110c),
    h1110: s16(0x1110),
    h1118: s16(0x1118),
  };
}

function hits(count: number): Hit[] {
  const rng = new Rng("element-reads");
  const pick = <T>(values: readonly T[]) => values[rng.int(values.length)]!;
  return Array.from({ length: count }, () => ({
    kinds: pick([0, 1, 0x10, 0x20, 0x40, 0x80, 0x100, 0x1f0, rng.int(0x10000)]),
    element: pick([0, 1, 41, 60, 255, rng.int(256)]),
    mv: pick([0, 7, 21, 22, 23, 48, 59, 60, 65, 74, 75, 80, 99, 100, 110, 255, rng.int(256)]),
    owned: rng.int(8) !== 0,
    ownerKind: pick([0, 0, 0, 1]),
    weapon: pick([5, 5, 5, 0, 6]),
    weaponClass: pick([0, 0, 2, 3, 7, rng.int(256)]),
    t9: pick([0, 0, 1, rng.int(0x10000)]),
    before: pick([0, 0x3f800000, rng.int(0x40000000)]),
    type: pick([0, 1, 2, 3, 0, 1, 0xa, 0xb, rng.int(256)]),
    crit: pick([0, 0, 0x40, 0x80, rng.int(256)]),
    demon: rng.int(4) === 0,
  }));
}

function statusHits(count: number): StatusHit[] {
  const rng = new Rng("status-buildup");
  const pick = <T>(values: readonly T[]) => values[rng.int(values.length)]!;
  return Array.from({ length: count }, () => ({
    kinds: pick([0, 1, 2, 4, 8, 7, 0x200, 0x400, 0x800, 0x1000, 0x1e0f, rng.int(0x2000)]),
    element: pick([0, 1, 28, 41, 60, 128, 255, rng.int(256)]),
    mv: pick([0, 7, 21, 22, 23, 48, 110, 255, rng.int(256)]),
    owned: rng.int(8) !== 0,
    ownerKind: pick([0, 0, 0, 1]),
    weapon: pick([5, 5, 5, 0, 6]),
    weaponClass: pick([0, 2, rng.int(256)]),
    t9: pick([0, rng.int(0x10000)]),
    before: 0,
    type: pick([0, 1, 2, 3, 0, 1, 0xa, 0xb, rng.int(256)]),
    crit: pick([0, 0, 0x40, 0x80, rng.int(256)]),
    demon: rng.int(4) === 0,
    targetKind: pick([1, 1, 1, 0]),
    specialPara: pick([0, 0x15, 0x80, 0x95, rng.int(256)]),
  }));
}

test("element by motion value: game_sub's element reads do what the game's did", () => {
  for (const hit of hits(3000)) {
    assert.deepEqual(
      runReads(reads(400), hit), // no motion value, worked back from a negative critical (at most 341), passes 400
      runReads(VANILLA, hit),
      JSON.stringify(hit),
    );
  }
});

test("element by motion value: game_sub's status buildup does what the game's did", () => {
  const code = reads(400);
  const status = assembleStatusBuildup(400, BASE_MV);
  for (const hit of statusHits(3000)) {
    assert.deepEqual(
      runStatus(status, code.reads, hit),
      runStatus(STATUS_BUILDUP, ELEMENT_READS, hit),
      JSON.stringify(hit),
    );
  }
});

test("element by motion value: status scales linearly in game_sub with no 255 cap, leaving KO and hunter statuses alone", () => {
  for (const threshold of [10, 22, 40]) {
    const code = reads(threshold);
    const status = assembleStatusBuildup(threshold, BASE_MV);
    for (const hit of statusHits(1500)) {
      const game = runStatus(STATUS_BUILDUP, ELEMENT_READS, hit);
      const bm =
        hit.owned &&
        hit.ownerKind === 0 &&
        hit.weapon === 5 &&
        hit.type < 4 &&
        base(hit) > threshold;
      const scaled = bm
        ? Math.floor((hit.element * base(hit) + (threshold >> 1)) / threshold)
        : hit.element;
      const delta = scaled - hit.element;
      const hunterSpecialPara = (hit.specialPara & 0x80) !== 0 && hit.targetKind === 0;
      const want: StatusCounters = {
        ...game,
        poison: hit.kinds & 1 ? game.poison + delta : game.poison,
        para: hit.kinds & 2 && !hunterSpecialPara ? game.para + delta : game.para,
        sleep: hit.kinds & 4 ? game.sleep + delta : game.sleep,
      };
      assert.deepEqual(
        runStatus(status, code.reads, hit),
        want,
        JSON.stringify({ threshold, hit }),
      );
    }
  }

  // Concrete swings at threshold 22: level 3 GS charge scales past the old u8 255 cap.
  const reads22 = reads(22).reads;
  const status22 = assembleStatusBuildup(22, BASE_MV);
  const swing: StatusHit = {
    kinds: 1,
    element: 60,
    mv: 110,
    owned: true,
    ownerKind: 0,
    weapon: 5,
    weaponClass: 0,
    t9: 0,
    before: 0,
    type: 0,
    crit: 0,
    demon: false,
    targetKind: 1,
    specialPara: 0,
  };
  assert.equal(runStatus(status22, reads22, swing).poison, 10 + 300, "uncapped past 255");
  // Status Atk Up (+12.5%, 60 -> 67) scales cleanly without clamping.
  assert.equal(runStatus(status22, reads22, { ...swing, element: 67 }).poison, 10 + 335);
  // Dual Blades low-MV hit stays unscaled.
  assert.equal(runStatus(status22, reads22, { ...swing, mv: 7, element: 28 }).poison, 10 + 28);
  // KO (0x08) stays unscaled even on a huge Blademaster hit.
  assert.equal(runStatus(status22, reads22, { ...swing, kinds: 8, element: 48 }).ko, 20 + 48);
  // Fixed damage (type 0x0B) stays unscaled even if $s4 is unmapped/bogus.
  assert.equal(runStatus(status22, reads22, { ...swing, type: 0xb, owned: false }).poison, 10 + 60);
});

/** The patch's multiplier for a scaled hit: the curve, or a Great Sword charge's. */
function scale(value: number, mv: number, threshold: number, weaponClass: number): number {
  if (weaponClass === 0 && mv >= Math.max(GS_CHARGE_FROM, threshold + 1)) {
    if (mv >= GS_LEVEL_3_FROM) return curve(value, mv, threshold);
    return Math.fround(value * (mv >= GS_LEVEL_2_FROM ? GS_LEVEL_2 : GS_LEVEL_1));
  }
  return curve(value, mv, threshold);
}

test("element by motion value: a Blademaster's element grows on a curve capped at 4×, a Great Sword's charges by level", () => {
  for (const threshold of [10, 26, 40]) {
    for (const hit of hits(1500)) {
      const game = runReads(VANILLA, hit);
      const scaled =
        hit.owned &&
        hit.ownerKind === 0 &&
        hit.weapon === 5 &&
        hit.type < 4 &&
        base(hit) > threshold
          ? bits(scale(hit.element, base(hit), threshold, hit.weaponClass))
          : bits(hit.element);
      const want = ELEMENT_REGS.map(([flag], k) => (hit.kinds & flag ? scaled : game[k]!));
      assert.deepEqual(runReads(reads(threshold), hit), want, JSON.stringify({ threshold, hit }));
    }
  }
  // 600 fire at 26, a Hammer (class 2) and a Great Sword (class 0).
  const hammer: Hit = {
    kinds: 0x10,
    element: 60,
    mv: 110,
    owned: true,
    ownerKind: 0,
    weapon: 5,
    weaponClass: 2,
    t9: 0,
    before: 0,
    type: 0,
    crit: 0,
    demon: false,
  };
  const gs: Hit = { ...hammer, weaponClass: 0 };
  const at26 = (hit: Hit) => f32(runReads(reads(26), hit)[0]!).toFixed(1);
  // Anything but a Great Sword is capped at 4× (2400 -> 240.0); 65 is just under it (3.95×).
  assert.equal(at26(hammer), "240.0");
  assert.equal(at26({ ...hammer, mv: 65 }), "237.2");
  assert.equal(at26({ ...hammer, mv: 80 }), "240.0");
  // A Great Sword's level 1, 2 and 3 charges: 2.5×, 3.25× and the curve at its cap (4×).
  assert.equal(at26({ ...gs, mv: 65 }), "150.0");
  assert.equal(at26({ ...gs, mv: 80 }), "195.0");
  assert.equal(at26(gs), "240.0");
  // Each bound: under GS_CHARGE_FROM the curve, then level 1 to 2 to 3.
  assert.equal(at26({ ...gs, mv: 59 }), "205.1");
  assert.equal(at26({ ...gs, mv: 60 }), "150.0");
  assert.equal(at26({ ...gs, mv: 74 }), "150.0");
  assert.equal(at26({ ...gs, mv: 75 }), "195.0");
  assert.equal(at26({ ...gs, mv: 99 }), "195.0");
  assert.equal(at26({ ...gs, mv: 100 }), "240.0");
  // At threshold 40 the curve is under its cap at 100 (3.95×): level 3 follows it.
  assert.equal(f32(runReads(reads(40), { ...gs, mv: 100 })[0]!).toFixed(1), "237.2");
  // A critical level 3 charge (137) and a negative one (82) carry what a plain one does.
  assert.equal(at26({ ...gs, mv: 137, crit: 0x80 }), "240.0");
  assert.equal(at26({ ...gs, mv: 82, crit: 0x40 }), "240.0");
  // A negative level 1 charge (48) works back to 64: still level 1.
  assert.equal(at26({ ...gs, mv: 48, crit: 0x40 }), "150.0");
  // A side slash (36) 1.6 times, a Great Sword's as anyone's.
  assert.equal(at26({ ...gs, mv: 36 }), "97.8");
  assert.equal(at26({ ...hammer, mv: 36 }), "97.8");
  // A bowgun's shot and fixed damage (type 0xB, +0x1E the damage) keep their element,
  // whatever $t9 held; so does a hit at or under the threshold.
  assert.equal(f32(runReads(reads(26), { ...gs, weapon: 6 })[0]!), 60);
  assert.equal(f32(runReads(reads(26), { ...gs, type: 0xb })[0]!), 60);
  assert.equal(f32(runReads(reads(26), { ...gs, mv: 26 })[0]!), 60);
  // A plain hit whose threshold is past GS_CHARGE_FROM isn't taken for a charge.
  assert.equal(f32(runReads(reads(100), { ...gs, weapon: 6, t9: 0 })[0]!), 60);
});

test("element by motion value: baseMv works back crits and Demon Mode's 1.35× multiplier", () => {
  for (const threshold of [10, 26]) {
    const code = reads(threshold);
    for (let m = 1; m <= 150; m++) {
      const modes = [
        { crit: 0, mv: m, neg: false },
        { crit: 0x80, mv: Math.floor((m * 5) / 4), neg: false },
        { crit: 0x40, mv: Math.floor((m * 3) / 4), neg: true },
      ];
      for (const { crit, mv: afterCrit, neg } of modes) {
        for (const demon of [false, true]) {
          const mv = demon
            ? Math.trunc(Math.fround(Math.fround(afterCrit) * Math.fround(1.35))) & 0xff
            : afterCrit;
          if (mv > 255) continue;
          const hit: Hit = {
            kinds: 0x10,
            element: 40,
            mv,
            owned: true,
            ownerKind: 0,
            weapon: 5,
            weaponClass: 2,
            t9: 0,
            before: 0,
            type: 1,
            crit,
            demon,
          };
          const got = runReads(code, hit)[0]!;
          const want = (n: number) => bits(n > threshold ? curve(40, n, threshold) : 40);
          const ok = neg ? [want(m), want(m - 1)] : [want(m)];
          assert.ok(
            ok.includes(got),
            JSON.stringify({ threshold, m, crit, demon, mv, got: f32(got) }),
          );
        }
      }
    }
  }
});

/** A synthetic overlay with multiple word blocks placed at offsets. */
function overlay(
  name: string,
  baseAddr: number,
  blocks: readonly { at: number; words: readonly number[] }[],
): Buffer {
  const size = Math.max(...blocks.map((b) => b.at + b.words.length * 4)) + 0x40;
  const buf = Buffer.alloc(size);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(baseAddr, 0x08);
  buf.write(name, 0x20, "latin1");
  for (const { at, words } of blocks) {
    words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at + k * 4));
  }
  return buf;
}

const TASK_BASE = 0x09a5f200;
const floatWord = (v: number) => bits(Math.fround(v));

/** game_task's arrow element code at `at`, pointing at a table at file offset `table`. */
function arrowCode(table: number): number[] {
  const address = TASK_BASE + table;
  const hi = (address + 0x8000) >>> 16;
  return [
    0x9204000d,
    0x3c030000 | hi,
    0x24630000 | (address & 0xffff),
    0x00042080,
    0x00641821,
    0x9222002a,
  ];
}

test("element by motion value: finds the Bow's arrow element table only where the game's code and table are", () => {
  const table = 0x900;
  const vanilla = ARROW_ELEMENT.map(floatWord);
  const find = (blocks: { at: number; words: readonly number[] }[]) =>
    findArrowElement(parseOvl(overlay("game_task.ovl", TASK_BASE, blocks)));
  // The code once, its table the game's.
  assert.equal(
    find([
      { at: 0x400, words: arrowCode(table) },
      { at: table, words: vanilla },
    ]),
    table,
  );
  // A table past 0x8000 in the low half (the addiu's sign).
  assert.equal(
    find([
      { at: 0x400, words: arrowCode(0x8100) },
      { at: 0x8100, words: vanilla },
    ]),
    0x8100,
  );
  // No code.
  assert.equal(find([{ at: table, words: vanilla }]), null);
  // The code twice.
  assert.equal(
    find([
      { at: 0x400, words: arrowCode(table) },
      { at: 0x500, words: arrowCode(table) },
      { at: table, words: vanilla },
    ]),
    null,
  );
  // A table that isn't the game's (already patched, say).
  assert.equal(
    find([
      { at: 0x400, words: arrowCode(table) },
      { at: table, words: [...vanilla.slice(0, 3), floatWord(1.2)] },
    ]),
    null,
  );
  // A table that would run off the end.
  assert.equal(find([{ at: 0x400, words: arrowCode(0x10000) }]), null);
});

test("element by motion value: patches both sites and the Great Sword block in game_sub, and the arrow table in game_task", () => {
  const readsAt = 0x408;
  const statusAt = 0x800;
  const tableAt = 0x900;
  const task = overlay("game_task.ovl", TASK_BASE, [
    { at: 0x400, words: arrowCode(tableAt) },
    { at: tableAt, words: ARROW_ELEMENT.map(floatWord) },
  ]);
  const plainTask = overlay("game_task.ovl", TASK_BASE, [{ at: 0x400, words: [0x12345678] }]);
  const sub = overlay("game_sub.ovl", 0x09c19000, [
    { at: readsAt, words: ELEMENT_READS },
    { at: statusAt, words: STATUS_BUILDUP },
  ]);
  const subOvl = parseOvl(sub);
  assert.equal(findElementReads(subOvl), readsAt);
  assert.equal(findStatusBuildup(subOvl), statusAt);

  const run = (taskBuf: Buffer, subBuf: Buffer) => {
    const taskOut = Buffer.from(taskBuf);
    const subOut = Buffer.from(subBuf);
    const edits = {
      overlay: (o: { index: number }) => (o.index === 0 ? taskOut : subOut),
    } as unknown as Edits;
    const report = patchElementMotion(
      { index: 0, ovl: parseOvl(taskBuf) },
      { index: 1, ovl: parseOvl(subBuf) },
      22,
      edits,
    );
    return { report, taskOut, subOut };
  };

  const { report, taskOut, subOut } = run(task, sub);
  assert.equal(report.summary, "Element by motion value: from motion value 22");
  assert.match(report.notes.join(" "), /Bow's arrows carry 1\.5 times/);
  // game_task: only the table, each level × ARROW_ELEMENT_BOOST.
  for (let k = 0; k < ARROW_ELEMENT.length; k++) {
    assert.equal(
      taskOut.readFloatLE(tableAt + k * 4),
      Math.fround(ARROW_ELEMENT[k]! * ARROW_ELEMENT_BOOST),
    );
  }
  assert.ok(taskOut.subarray(0, tableAt).equals(task.subarray(0, tableAt)));
  assert.ok(taskOut.subarray(tableAt + 16).equals(task.subarray(tableAt + 16)));

  // game_sub: the reads, the status buildup and the Great Sword block at its room's end.
  const gsWord = gsBlockWord(readsAt, statusAt);
  const code = assembleElementReads(22, gsWord);
  const readsEnd = readsAt + ELEMENT_READS.length * 4;
  const statusEnd = statusAt + STATUS_BUILDUP.length * 4;
  const gsAt = readsAt + gsWord * 4;
  assert.equal(gsAt, statusEnd - GS_WORDS * 4);
  const words = (from: number, count: number) =>
    Array.from({ length: count }, (_, k) => subOut.readUInt32LE(from + k * 4));
  assert.deepEqual(words(readsAt, ELEMENT_READS.length), code.reads);
  assert.deepEqual(words(gsAt, GS_WORDS), code.gs);
  assert.deepEqual(
    words(statusAt, STATUS_BUILDUP.length - GS_WORDS),
    assembleStatusBuildup(22, 0x09c19000 + readsAt + BASE_MV_WORD * 4),
  );
  assert.ok(subOut.subarray(0, readsAt).equals(sub.subarray(0, readsAt)));
  assert.ok(subOut.subarray(readsEnd, statusAt).equals(sub.subarray(readsEnd, statusAt)));
  assert.ok(subOut.subarray(statusEnd).equals(sub.subarray(statusEnd)));

  // No arrow code: game_sub patched, game_task untouched, and the report says so.
  const noBow = run(plainTask, sub);
  assert.ok(noBow.taskOut.equals(plainTask));
  assert.ok(!noBow.subOut.equals(sub));
  assert.match(noBow.report.notes.join(" "), /Bow's arrows are unchanged/);

  // Missing status buildup refuses cleanly without touching either overlay.
  const broken = Buffer.from(sub);
  broken.writeUInt32LE(0, statusAt + 12);
  const unmatched = run(task, broken);
  assert.match(unmatched.report.summary ?? "", /not applied \(game_sub's status/);
  assert.ok(unmatched.taskOut.equals(task));
  assert.ok(unmatched.subOut.equals(broken));
  // And missing element reads.
  const noReads = Buffer.from(sub);
  noReads.writeUInt32LE(0, readsAt + 12);
  assert.match(run(task, noReads).report.summary ?? "", /not applied \(game_sub's element/);
});

test("element by motion value: the Great Sword block must sit after the reads", () => {
  assert.throws(() => gsBlockWord(0x800, 0x408), /isn't after the element reads/);
  assert.throws(() => assembleElementReads(26, ELEMENT_READS.length - 1), /inside the reads/);
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(
    `${region}: element by motion value finds its game_sub sites and the Bow's arrow table`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const reads = findElementReads(game.gameSub.ovl);
      const status = findStatusBuildup(game.gameSub.ovl);
      assert.ok(reads !== null && status !== null);
      assert.equal(status - reads, 0x16cc, "the status room after the reads, as on EU");
      gsBlockWord(reads, status);
      assert.ok(findArrowElement(game.gameTask.ovl) !== null);
    },
  );
}
