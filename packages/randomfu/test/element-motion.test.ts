import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { Cpu, Memory } from "mhfu-extract/src/monsters/mips.js";
import type { Edits } from "whetstone/src/edits.js";
import {
  BASE_MV_WORD,
  ELEMENT_READS,
  STATUS_BUILDUP,
  assembleElementReads,
  assembleStatusBuildup,
  findElementReads,
  findStatusBuildup,
  patchElementMotion,
} from "whetstone/src/patches/element-motion.js";
import { Rng } from "../src/rng.js";

/** EU addresses of game_sub's element reads, status buildup, and callers. */
const READS = 0x09c4383c;
const READS_END = READS + ELEMENT_READS.length * 4;
const BASE_MV = READS + BASE_MV_WORD * 4;
const STATUS = 0x09c44f08;
const STATUS_RET = 0x09c44c3c;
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

/** Runs `words` on one hit; the element registers' bits after. */
function runReads(words: readonly number[], hit: Hit): number[] {
  const memory = new Memory();
  const code = new Uint8Array(words.length * 4 + 4);
  const view = new DataView(code.buffer);
  [...words, READS_NEXT].forEach((w, k) => view.setUint32(k * 4, w >>> 0, true));
  memory.add(READS, code);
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
  memory.add(OWNER, owner);
  const cpu = new Cpu(memory);
  cpu.r[20] = hit.owned ? OWNER : 0;
  cpu.r[21] = ATTACK;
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
    mv: pick([0, 7, 21, 22, 23, 48, 110, 255, rng.int(256)]),
    owned: rng.int(8) !== 0,
    ownerKind: pick([0, 0, 0, 1]),
    weapon: pick([5, 5, 5, 0, 6]),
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
      runReads(assembleElementReads(400), hit), // no motion value, worked back from a negative critical (at most 341), passes 400
      runReads(ELEMENT_READS, hit),
      JSON.stringify(hit),
    );
  }
});

test("element by motion value: game_sub's status buildup does what the game's did", () => {
  const reads = assembleElementReads(400);
  const status = assembleStatusBuildup(400, BASE_MV);
  for (const hit of statusHits(3000)) {
    assert.deepEqual(
      runStatus(status, reads, hit),
      runStatus(STATUS_BUILDUP, ELEMENT_READS, hit),
      JSON.stringify(hit),
    );
  }
});

test("element by motion value: status scales linearly in game_sub with no 255 cap, leaving KO and hunter statuses alone", () => {
  for (const threshold of [10, 22, 40]) {
    const reads = assembleElementReads(threshold);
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
      assert.deepEqual(runStatus(status, reads, hit), want, JSON.stringify({ threshold, hit }));
    }
  }

  // Concrete swings at threshold 22: level 3 GS charge scales past the old u8 255 cap.
  const reads22 = assembleElementReads(22);
  const status22 = assembleStatusBuildup(22, BASE_MV);
  const swing: StatusHit = {
    kinds: 1,
    element: 60,
    mv: 110,
    owned: true,
    ownerKind: 0,
    weapon: 5,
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

test("element by motion value: a Blademaster's element grows on a curve capped at 4× with the motion value", () => {
  for (const threshold of [10, 26, 40]) {
    for (const hit of hits(1500)) {
      const game = runReads(ELEMENT_READS, hit);
      const scaled =
        hit.owned &&
        hit.ownerKind === 0 &&
        hit.weapon === 5 &&
        hit.type < 4 &&
        base(hit) > threshold
          ? bits(curve(hit.element, base(hit), threshold))
          : bits(hit.element);
      const want = ELEMENT_REGS.map(([flag], k) => (hit.kinds & flag ? scaled : game[k]!));
      assert.deepEqual(
        runReads(assembleElementReads(threshold), hit),
        want,
        JSON.stringify({ threshold, hit }),
      );
    }
  }
  // A level 3 charge with 600 fire at 26: capped at 4× (2400 -> 240.0).
  const charge: Hit = {
    kinds: 0x10,
    element: 60,
    mv: 110,
    owned: true,
    ownerKind: 0,
    weapon: 5,
    before: 0,
    type: 0,
    crit: 0,
    demon: false,
  };
  assert.equal(f32(runReads(assembleElementReads(26), charge)[0]!).toFixed(1), "240.0");
  // Hammer superpound (65) is just under the 4× cap (3.95×); GS Lv2 (80) hits the 4× cap.
  assert.equal(
    f32(runReads(assembleElementReads(26), { ...charge, mv: 65 })[0]!).toFixed(1),
    "237.2",
  );
  assert.equal(
    f32(runReads(assembleElementReads(26), { ...charge, mv: 80 })[0]!).toFixed(1),
    "240.0",
  );
  // A side slash (36) 1.6 times; a bowgun's shot keeps its element.
  assert.equal(
    f32(runReads(assembleElementReads(26), { ...charge, mv: 36 })[0]!).toFixed(1),
    "97.8",
  );
  assert.equal(f32(runReads(assembleElementReads(26), { ...charge, weapon: 6 })[0]!), 60);
  // A critical level 3 charge (137) carries what a plain one does; fixed
  // damage (type 0xB, +0x1E the damage) keeps its element.
  assert.equal(
    f32(runReads(assembleElementReads(26), { ...charge, mv: 137, crit: 0x80 })[0]!).toFixed(1),
    "240.0",
  );
  assert.equal(f32(runReads(assembleElementReads(26), { ...charge, type: 0xb })[0]!), 60);
});

test("element by motion value: baseMv works back crits and Demon Mode's 1.35× multiplier", () => {
  for (const threshold of [10, 26]) {
    const reads = assembleElementReads(threshold);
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
            before: 0,
            type: 1,
            crit,
            demon,
          };
          const got = runReads(reads, hit)[0]!;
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

test("element by motion value: finds and patches both sites in game_sub, leaving game_task untouched", () => {
  const readsAt = 0x408;
  const statusAt = 0x800;
  const task = overlay("game_task.ovl", 0x09a5f200, [{ at: 0x400, words: [0x12345678] }]);
  const sub = overlay("game_sub.ovl", 0x09c19000, [
    { at: readsAt, words: ELEMENT_READS },
    { at: statusAt, words: STATUS_BUILDUP },
  ]);
  const taskOvl = parseOvl(task);
  const subOvl = parseOvl(sub);
  assert.equal(findElementReads(subOvl), readsAt);
  assert.equal(findStatusBuildup(subOvl), statusAt);

  const taskOut = Buffer.from(task);
  const subOut = Buffer.from(sub);
  let taskTouched = false;
  const edits = {
    overlay: (o: { index: number }) => {
      if (o.index === 0) {
        taskTouched = true;
        return taskOut;
      }
      return subOut;
    },
  } as unknown as Edits;
  const report = patchElementMotion(
    { index: 0, ovl: taskOvl },
    { index: 1, ovl: subOvl },
    22,
    edits,
  );
  assert.equal(report.summary, "Element by motion value: from motion value 22");
  assert.equal(taskTouched, false, "game_task is untouched");
  assert.ok(taskOut.equals(task));
  const readsEnd = readsAt + ELEMENT_READS.length * 4;
  const statusEnd = statusAt + STATUS_BUILDUP.length * 4;
  assert.ok(subOut.subarray(0, readsAt).equals(sub.subarray(0, readsAt)));
  assert.ok(!subOut.subarray(readsAt, readsEnd).equals(sub.subarray(readsAt, readsEnd)));
  assert.ok(subOut.subarray(readsEnd, statusAt).equals(sub.subarray(readsEnd, statusAt)));
  assert.ok(!subOut.subarray(statusAt, statusEnd).equals(sub.subarray(statusAt, statusEnd)));
  assert.ok(subOut.subarray(statusEnd).equals(sub.subarray(statusEnd)));

  // Missing status buildup refuses cleanly without modifying game_sub.
  const broken = Buffer.from(sub);
  broken.writeUInt32LE(0, statusAt + 12);
  const unmatched = patchElementMotion(
    { index: 0, ovl: taskOvl },
    { index: 1, ovl: parseOvl(broken) },
    22,
    edits,
  );
  assert.match(unmatched.summary ?? "", /not applied \(game_sub/);
});
