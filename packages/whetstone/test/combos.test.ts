import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import {
  COMBO_SHARE,
  TIGREX,
  TIGREX_COMBOS,
  bandPicker,
  combosObjects,
  scaleWeights,
} from "../src/patches/combos.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const HUD_UPDATE = 0x0883f270;
const PAD_READ = 0x08868f50;
const HUD = 0x09a04ba0;
const PAD = 0x08a62c00;
const MANAGER = 0x09c10f20;
const EXTERNS = { rf_game_task: 0x09a5f200, rf_monsters: 0x09c121b0, rf_em_chunks: 0x09bb89b0 };
/** Tigrex's root, its op 81 table, and the disc's words there. */
const ROOT = 0x09d56448;
const CALLS = 0x09d56278;
const ENRAGED = 0x09d55060;
const NORMAL = 0x09d55450;
const GROUP5 = 0x09d62f08;
const OTHER = 77;

const f32 = (x: number) => new Uint32Array(new Float32Array([x]).buffer)[0]!;

/**
 * `rf_combo_data` by hand: the header, two made-up combat scripts, two
 * pickers in the combos' bytes, the pickers' table, Tigrex's spin and slide
 * as cancels and its spin's wind-up.
 */
function comboData() {
  const scripts = Buffer.from([0xff, 0x01, 0xff, 0x01]);
  const combos = Buffer.from([
    0x05, 0x03, 0x00, 0x00, 0xff, 0x02, 0x05, 0x01, 0x04, 0x00, 0xff, 0x02,
  ]);
  const header = 14 * 4;
  const enragedAt = header;
  const normalAt = header + 2;
  const combosAt = header + scripts.length;
  const combosEnd = combosAt + combos.length;
  const tableAt = combosEnd;
  const table = Buffer.from([
    2,
    0,
    combosAt & 0xff,
    combosAt >> 8,
    (combosAt + 6) & 0xff,
    (combosAt + 6) >> 8,
  ]);
  const cancelsAt = tableAt + table.length;
  const cancels = Buffer.from([2, 43, 192, 9, 90]);
  const windupsAt = cancelsAt + cancels.length;
  const windups = Buffer.from([1, 43, 114]);
  const fields = [
    ROOT,
    CALLS,
    ENRAGED,
    NORMAL,
    GROUP5,
    enragedAt,
    normalAt,
    combosAt,
    combosEnd,
    tableAt,
    cancelsAt,
    windupsAt,
    TIGREX,
    25,
  ];
  const head = Buffer.alloc(header);
  fields.forEach((v, k) => head.writeUInt32LE(v >>> 0, k * 4));
  return {
    data: Buffer.concat([head, scripts, combos, table, cancels, windups]),
    enragedAt,
    normalAt,
    combosAt,
  };
}

function quest() {
  const { data, ...at } = comboData();
  const objects = [...decodeObjects(RUNTIME_OBJECTS), ...combosObjects()];
  const blob = linkBlob(
    objects.filter((o, k) => objects.findIndex((x) => x.name === o.name) === k),
    BLOB,
    EXTERNS,
    Infinity,
    { rf_combo_data: data },
  );
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(HOOKS, BLOB, [
    { hook: HOOK.questFrame, target: HUD_UPDATE },
    { hook: HOOK.pad, target: PAD_READ },
  ]);
  cpu.load(HOOKS, hooks.code);
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.native.set(PAD_READ, () => 0);
  cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  cpu.setU32(EXTERNS.rf_monsters, MANAGER);
  for (const em of [TIGREX, OTHER]) cpu.setU8(EXTERNS.rf_em_chunks + em * 0x1d0 + 0x14f, 1);
  cpu.setU32(HUD + 0x1230, 90000);

  // Tigrex's overlay as the disc has it.
  const overlay = () => {
    cpu.setU32(ROOT + 4, CALLS);
    cpu.setU32(ROOT + 0x50, GROUP5);
    cpu.setU32(CALLS + 12, ENRAGED);
    cpu.setU32(CALLS + 16, NORMAL);
  };
  overlay();

  const monster = (slot: number, em = TIGREX) => {
    const m = 0x090bd2e0 + slot * 0x53b0;
    cpu.setU32(MANAGER + 0x1220 + slot * 4, m);
    cpu.setU32(m + 4, 3);
    cpu.setU8(m + 0x1e8, em);
    cpu.setU16(m + 0x2e4, 4000);
    cpu.setU16(m + 0x41e, 4000);
    cpu.setU32(m + 0x380, f32(1));
    return m;
  };
  /** Its move: group, motion record, and frame. */
  const move = (m: number, group: number, record: number, frame: number) => {
    cpu.setU8(m + 0x298, group);
    cpu.setU16(m + 0x324, 1000 + record);
    cpu.setU32(m + 0x90, f32(frame));
  };
  const frame = () => {
    cpu.call(hooks.stubs[1]!, [PAD]);
    cpu.call(hooks.stubs[0]!, [HUD]);
  };
  cpu.call(blob.symbols.get("rf_init")!, [0, 0x09999c60, BLOB]);
  const dataAt = blob.symbols.get("rf_combo_data")!;
  return { cpu, frame, monster, move, overlay, dataAt, at };
}

test("with a Tigrex out, its combat scripts and op 82 group 5 point at the blob's", () => {
  const q = quest();
  q.monster(0);
  q.frame();
  assert.equal(q.cpu.u32(CALLS + 12), q.dataAt + q.at.enragedAt);
  assert.equal(q.cpu.u32(CALLS + 16), q.dataAt + q.at.normalAt);
  const table = q.cpu.u32(ROOT + 0x50);
  assert.notEqual(table, GROUP5);
  assert.equal(q.cpu.u32(table), 0);
  assert.equal(q.cpu.u32(table + 4), q.dataAt + q.at.combosAt);
  assert.equal(q.cpu.u32(table + 8), q.dataAt + q.at.combosAt + 6);
  assert.equal(q.cpu.u32(table + 12), 0, "only the pickers there are");
  // The next quest loads the overlay anew: written again.
  q.overlay();
  q.frame();
  assert.equal(q.cpu.u32(CALLS + 16), q.dataAt + q.at.normalAt);
});

test("nothing is written over another overlay, words that aren't the disc's, or for another monster", () => {
  const other = quest();
  other.cpu.setU32(ROOT + 4, 0x09d50000);
  other.monster(0);
  other.frame();
  assert.equal(other.cpu.u32(CALLS + 16), NORMAL);
  assert.equal(other.cpu.u32(ROOT + 0x50), GROUP5);

  const changed = quest();
  changed.cpu.setU32(CALLS + 12, 0x09d55100);
  changed.monster(0);
  changed.frame();
  assert.equal(changed.cpu.u32(CALLS + 16), NORMAL);
  assert.equal(changed.cpu.u32(ROOT + 0x50), GROUP5);

  const notTigrex = quest();
  notTigrex.monster(0, OTHER);
  notTigrex.frame();
  assert.equal(notTigrex.cpu.u32(CALLS + 16), NORMAL);
});

test("in a combo, a move past its cancel frame ends there, once", () => {
  const q = quest();
  const m = q.monster(0);
  const inCombo = q.dataAt + q.at.combosAt + 4;
  q.cpu.setU32(m + 0x4cc, inCombo);
  q.move(m, 3, 43, 190);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x4b5), 0);
  q.move(m, 3, 43, 192);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x4b5), 1);
  // The game's AI clears the flag; until the next move starts, it isn't set again.
  q.cpu.setU8(m + 0x4b5, 0);
  q.move(m, 3, 43, 194);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x4b5), 0);
  // The next move (the combo goes on) gets its own.
  q.cpu.setU32(m + 0x4cc, inCombo + 4);
  q.move(m, 1, 9, 91);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x4b5), 1);
});

test("outside a combo, in a reaction, or in a move with no cancel, moves run as the game has them", () => {
  const q = quest();
  const m = q.monster(0);
  q.cpu.setU32(m + 0x4cc, NORMAL + 0x40);
  q.move(m, 3, 43, 200);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x4b5), 0, "the game's own scripts");
  q.cpu.setU32(m + 0x4cc, q.dataAt + q.at.combosAt + 4);
  q.move(m, 4, 43, 200);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x4b5), 0, "flinching");
  q.move(m, 3, 40, 200);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x4b5), 0, "no cancel for the bite here");
  // The AI's place by its flags: +0x4D0 here, outside the combo.
  q.cpu.setU8(m + 0x4c1, 0x20);
  q.cpu.setU32(m + 0x4d0, NORMAL);
  q.move(m, 3, 43, 200);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x4b5), 0);
});

test("a wind-up plays faster up to its first hit, then the game's speed is back", () => {
  const q = quest();
  const m = q.monster(0);
  q.move(m, 3, 43, 100);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 25);
  q.move(m, 3, 43, 114);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 0);
  // A move's own bonus (a charge's 20) is left as it is.
  q.move(m, 1, 17, 10);
  q.cpu.setU8(m + 0x769, 20);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x769), 20);
});

test("a band's choice keeps the game's moves in their proportions, at least 1 each", () => {
  assert.deepEqual(
    scaleWeights([8, 2, 6, 4, 2, 2, 4, 1, 1], 32 - COMBO_SHARE.normal),
    [6, 1, 4, 3, 1, 1, 3, 1, 1],
  );
  assert.deepEqual(scaleWeights([9, 3, 5, 5, 3, 3, 2, 2], 16), [5, 2, 3, 2, 1, 1, 1, 1]);
  assert.deepEqual(scaleWeights([1, 1, 30], 21), [1, 1, 19]);
  assert.equal(scaleWeights([0, 31, 1], 16)[0], 0, "a move it never picks stays that way");
});

test("each band's picker is an even choice of that band's combos, then a return", () => {
  for (let band = 1; band <= 5; band++) {
    const p = bandPicker(band);
    const combos = TIGREX_COMBOS.filter((c) => c.bands.includes(band));
    assert.deepEqual([...p.subarray(0, 3)], [0x80, 0x00, combos.length]);
    assert.deepEqual([...p.subarray(-4)], [0x80, 0xff, 0xff, 0x02]);
    let at = 3;
    let total = 0;
    for (const [k, c] of combos.entries()) {
      assert.deepEqual([...p.subarray(at, at + 2)], [0x80, k + 1]);
      total += p[at + 2]!;
      assert.deepEqual([...p.subarray(at + 3, at + 3 + c.bytes.length)], [...c.bytes]);
      at += 3 + c.bytes.length;
    }
    assert.equal(total, 32);
    assert.equal(at, p.length - 4);
  }
  // No 0x80 inside a combo: the game finds entries by their markers.
  for (const c of TIGREX_COMBOS) assert.ok(!c.bytes.includes(0x80), c.name);
});
