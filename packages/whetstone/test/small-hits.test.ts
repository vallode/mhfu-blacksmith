import assert from "node:assert/strict";
import { test } from "node:test";
import { SMALL_HITS_OBJECTS } from "../src/blob/small-hits-object.js";
import { decodeObjects } from "../src/blob/link.js";
import { HUNTER, bootBlob } from "./game.js";

const CHUNKS = 0x09bb89b0;
const HIT = 0x09a12100;
const BOX = HIT + 0x40;
const LARGE = 0x090bdfd0; // a Yian Kut-Ku
const SMALL = 0x090c5940; // a Velociprey
const OTHER = 0x090c9000; // another unit, its type set per test
const KUTKU = 6;
const VELOCIPREY = 16;
const ROCKS = 0x1d;
const VEGGIE_ELDER = 10;
const MINER = 74;
const PART = 0x3b8;
const PRIORITY = 0x53d;
const CALL = 0x544;
const REASON = 0x545;
const FLAGS = 0x638;

function setup() {
  const g = bootBlob({
    objects: decodeObjects(SMALL_HITS_OBJECTS),
    externs: { rf_em_chunks: CHUNKS },
  });
  const { cpu } = g;
  g.init();
  // Kut-Ku has a stat set (large); Velociprey, rocks and the rest none.
  cpu.setU8(CHUNKS + KUTKU * 0x1d0 + 0x14f, 3);
  const unit = (at: number, type: number, kind = 1) => {
    cpu.setU8(at + 0x1e8, type);
    cpu.setU8(at + 0x1e9, kind);
  };
  unit(LARGE, KUTKU);
  unit(SMALL, VELOCIPREY);
  unit(HUNTER, 0, 0);
  /** A hit on `m`'s part 1 by `by`, of `damage` (as the game has quartered it). */
  const hit = (m: number, by: number, damage: number, box = BOX) => {
    cpu.setU16(BOX + 6, 1);
    [m, 0, by, box, 0, damage, 0, 0].forEach((v, k) => cpu.setU32(HIT + k * 4, v));
    cpu.call(g.symbol("rf_hook7"), [HIT]);
  };
  const part = (m: number) => (cpu.u16(m + PART + 2) << 16) >> 16;
  return { cpu, unit, hit, part };
}

test("a large monster's hit on a small one does full damage and calls it to move on", () => {
  const { cpu, hit, part } = setup();
  cpu.setU16(SMALL + PART + 2, 11);
  hit(SMALL, LARGE, 11);
  assert.equal(part(SMALL), 44);
  assert.equal(cpu.u8(SMALL + CALL), 1);
  assert.equal(cpu.u8(SMALL + REASON), 1);
  assert.equal(cpu.u8(SMALL + PRIORITY), 0x90);
  assert.equal(cpu.u32(SMALL + FLAGS) & 0x10, 0x10);
});

test("the part's damage stops at the most an s16 holds", () => {
  const { cpu, hit, part } = setup();
  cpu.setU16(SMALL + PART + 2, 30000);
  hit(SMALL, LARGE, 2000);
  assert.equal(part(SMALL), 0x7fff);
});

test("a hit of no damage, or with no hitbox, still sends it off but adds nothing", () => {
  const { cpu, hit, part } = setup();
  hit(SMALL, LARGE, 0);
  assert.equal(part(SMALL), 0);
  assert.equal(cpu.u8(SMALL + CALL), 1);
  const other = setup();
  other.cpu.setU16(SMALL + PART + 2, 5);
  other.hit(SMALL, LARGE, 5, 0);
  assert.equal(other.part(SMALL), 5);
  assert.equal(other.cpu.u8(SMALL + CALL), 1);
});

test("a call to move on of higher priority is kept", () => {
  const { cpu, hit, part } = setup();
  cpu.setU8(SMALL + PRIORITY, 0xa0);
  cpu.setU8(SMALL + REASON, 7);
  hit(SMALL, LARGE, 10);
  assert.equal(part(SMALL), 30, "the damage still lands");
  assert.equal(cpu.u8(SMALL + REASON), 7);
  assert.equal(cpu.u8(SMALL + PRIORITY), 0xa0);
  assert.equal(cpu.u8(SMALL + CALL), 0);
});

test("only a large monster's hits on a small monster change", () => {
  const cases: [string, (s: ReturnType<typeof setup>) => [number, number]][] = [
    ["a hunter's hit", () => [SMALL, HUNTER]],
    ["a small monster's hit", (s) => (s.unit(OTHER, VELOCIPREY), [SMALL, OTHER])],
    ["a hit on a large monster", (s) => (s.unit(OTHER, KUTKU), [OTHER, LARGE])],
    ["a hit on breakable rocks", (s) => (s.unit(OTHER, ROCKS), [OTHER, LARGE])],
    ["a hit on the Veggie Elder", (s) => (s.unit(OTHER, VEGGIE_ELDER), [OTHER, LARGE])],
    ["a hit on the miner Wyverian", (s) => (s.unit(OTHER, MINER), [OTHER, LARGE])],
    ["a hit with no attacker", () => [SMALL, 0]],
  ];
  for (const [name, make] of cases) {
    const s = setup();
    const [m, by] = make(s);
    s.cpu.setU16(m + PART + 2, 10);
    s.hit(m, by, 10);
    assert.equal(s.part(m), 10, name);
    assert.equal(s.cpu.u8(m + CALL), 0, name);
  }
});
