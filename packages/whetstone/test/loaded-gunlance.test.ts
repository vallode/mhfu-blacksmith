import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { PatchableImage } from "../src/disc/image.js";
import { Edits } from "../src/edits.js";
import { loadGame } from "../src/game/load.js";
import {
  GUNLANCE,
  loadedGunlanceReport,
  patchLoadedGunlance,
  READ_BACK,
  WITHOUT_SKILL,
} from "../src/patches/loaded-gunlance.js";
import { ADDIU, jalTo, JR_RA, NOP, SP } from "../src/patches/mips.js";
import { GAME_TASK } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { openDisc, realDisc } from "./real-discs.js";

const AT = 0x400;
const HAS_SKILL = 0x088d6a1c;
const HUNTER = 0x09b00000;
const SHELLING = 0x5f5;
const LOADED = 0x67c;
const HOLDS = 0x67d;
const CAPACITY_UP = 0xaa;
/** Its call's place in `GUNLANCE`, and where the part's last branch lands, both in words from its start. */
const CALL = 15;
const END = 40;

/** A synthetic `game_task` with a Gunlance's setup `copies` times. */
function gameTask(copies = 1): Buffer {
  const buf = Buffer.alloc(0x1000);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(GAME_TASK, 0x08);
  buf.write("game_task.ovl", 0x20, "latin1");
  for (let c = 0; c < copies; c++) {
    GUNLANCE.forEach((w, k) =>
      buf.writeUInt32LE(k === CALL ? jalTo(HAS_SKILL) : w, AT + c * 0x200 + k * 4),
    );
  }
  return buf;
}

function patched(file: Buffer): { out: Buffer; problem: string | null } {
  const out = Buffer.from(file);
  const edits = { overlay: () => out } as unknown as Edits;
  return { out, problem: patchLoadedGunlance({ index: 0, ovl: parseOvl(file) }, edits) };
}

/** Runs the setup in `file` on a Gunlance: its shells, and how many it holds. */
function starts(
  file: Buffer,
  shelling: number,
  capacityUp: boolean,
): [loaded: number, holds: number] {
  const cpu = new Cpu();
  const code = GAME_TASK + AT;
  // The caller: the hunter in $s0 and the shelling in $a0, as vfunc_40 has them; and its return.
  const enter = code - 8 * 4;
  cpu.load(enter, [
    0x00808021, // move s0,a0
    ((ADDIU << 26) | (SP << 21) | (SP << 16) | 0xfff0) >>> 0,
    0xafbf0000, // sw ra,0(sp)
    0x92040000 | SHELLING, // lbu a0,0x5f5(s0)
    NOP,
    NOP,
    NOP,
    NOP,
  ]);
  cpu.write(code, file.subarray(AT, AT + GUNLANCE.length * 4));
  cpu.load(code + END * 4, [0x8fbf0000, 0x27bd0010, JR_RA, NOP]);
  cpu.native.set(HAS_SKILL, (c) => {
    assert.deepEqual([c.reg[4], c.reg[5]], [HUNTER, CAPACITY_UP]);
    return capacityUp ? 1 : 0;
  });
  cpu.load(HUNTER + (LOADED & ~3), [0]);
  cpu.write(HUNTER + SHELLING, Buffer.from([shelling]));
  cpu.call(enter, [HUNTER]);
  return [cpu.u8(HUNTER + LOADED), cpu.u8(HUNTER + HOLDS)];
}

test("loaded gunlance: every shelling type and level starts full, with Capacity Up and without", () => {
  const file = gameTask();
  const { out, problem } = patched(file);
  assert.equal(problem, null);
  for (let shelling = 0; shelling < 15; shelling++) {
    for (const capacityUp of [false, true]) {
      const holds = [5, 2, 3][shelling % 3]! + (capacityUp ? 1 : 0);
      const name = `shelling ${shelling}, Capacity Up ${capacityUp}`;
      assert.deepEqual(starts(file, shelling, capacityUp), [0, holds], `the game's, ${name}`);
      assert.deepEqual(starts(out, shelling, capacityUp), [holds, holds], name);
    }
  }
  const changed = GUNLANCE.flatMap((_, k) =>
    out.readUInt32LE(AT + k * 4) === file.readUInt32LE(AT + k * 4) ? [] : [k],
  );
  assert.deepEqual(changed, [WITHOUT_SKILL, READ_BACK]);
  assert.equal(loadedGunlanceReport(problem).summary, "Loaded Gunlance: on");
});

test("loaded gunlance: nothing is patched where the setup isn't there once", () => {
  for (const [copies, why] of [
    [0, /doesn't match/],
    [2, /is there twice/],
  ] as const) {
    const file = gameTask(copies);
    const { out, problem } = patched(file);
    assert.match(problem ?? "", why);
    assert.ok(out.equals(file));
    assert.match(loadedGunlanceReport(problem).summary ?? "", /not applied/);
  }
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: a Gunlance's setup is found and patched`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    assert.equal(patchLoadedGunlance(game.gameTask, new Edits(game)), null);
  });
}
