import assert from "node:assert/strict";
import { test } from "node:test";
import { MONSTER_CHUNK_SIZE } from "mhfu-extract/src/monsters/hitzones.js";
import type { CarveCounts } from "mhfu-extract/src/monsters/rewards.js";
import {
  BAND_SET_SIZE,
  BANDS_OFFSET,
  CEPHALOS,
  CEPHALOS_BANDS,
  NEVER_FAR,
  VILLAGE_2_KEYS,
  bringCephalosCloser,
  carveCephalosTwice,
  dropKeyQuest,
} from "../src/patches/liver-of-legend.js";

/** An EBOOT with the Village 1★ to 3★ key quest lists as the game lays them out. */
function eboot(): Buffer {
  const ids = [10003, 10004, 10005, 0, ...VILLAGE_2_KEYS, 0, 10205, 10210, 10213, 10218, 0, 0];
  const buf = Buffer.alloc(0x40 + ids.length * 2);
  ids.forEach((id, i) => buf.writeUInt16LE(id, 0x40 + i * 2));
  return buf;
}
const list = (buf: Buffer, at: number) =>
  Array.from({ length: VILLAGE_2_KEYS.length }, (_, i) => buf.readUInt16LE(at + i * 2));

test("Liver of Legend! leaves the Village 2★ key quests and the other lists stay", () => {
  const buf = eboot();
  const before = Buffer.from(buf);
  const at = dropKeyQuest(buf);
  assert.equal(typeof at, "number");
  assert.deepEqual(list(buf, at as number), [10105, 10110, 10111, 0, 0]);
  const changed = [...buf.keys()].filter((i) => buf[i] !== before[i]);
  assert.deepEqual(changed, [(at as number) + 6, (at as number) + 7]);
});

test("a key list that isn't there, or is there twice, changes nothing", () => {
  const missing = Buffer.alloc(0x40);
  assert.match(String(dropKeyQuest(missing)), /don't match/);
  const twice = Buffer.concat([eboot(), eboot()]);
  const copy = Buffer.from(twice);
  assert.match(String(dropKeyQuest(twice)), /twice/);
  assert.deepEqual(twice, copy);
});

test("the key list is found on a u16 boundary past a stray match at an odd offset", () => {
  const list = eboot();
  const stray = Buffer.concat([Buffer.alloc(1), list.subarray(0x40 + 8, 0x40 + 18)]);
  const buf = Buffer.concat([stray, Buffer.alloc(1), list]);
  const at = dropKeyQuest(buf);
  assert.equal(at, stray.length + 1 + 0x40 + 8);
  assert.equal(buf.readUInt16LE((at as number) + 6), 0);
  assert.equal(buf.readUInt16LE(1 + 6), 10117, "the stray copy stays");
});

/** A monster table with Cephalos's distance bands as the game has them. */
function gameTask(tableAt = 0x80): Buffer {
  const buf = Buffer.alloc(tableAt + 90 * MONSTER_CHUNK_SIZE);
  const base = tableAt + CEPHALOS * MONSTER_CHUNK_SIZE + BANDS_OFFSET;
  CEPHALOS_BANDS.forEach((set, s) =>
    set.forEach((v, i) => buf.writeFloatLE(v, base + s * BAND_SET_SIZE + i * 4)),
  );
  // The rest of set 0 (sight distances), which stays.
  buf.writeFloatLE(300, base + 0x10);
  buf.writeFloatLE(700, base + 0x14);
  return buf;
}

test("Cephalos's two far distances become never, in both band sets, and nothing else changes", () => {
  const buf = gameTask();
  const before = Buffer.from(buf);
  assert.equal(bringCephalosCloser(buf, 0x80), null);
  const base = 0x80 + CEPHALOS * MONSTER_CHUNK_SIZE + BANDS_OFFSET;
  for (let s = 0; s < 2; s++) {
    const set = [0, 1, 2, 3].map((i) => buf.readFloatLE(base + s * BAND_SET_SIZE + i * 4));
    assert.deepEqual(set, [300, 700, NEVER_FAR, NEVER_FAR]);
  }
  const changed = [...buf.keys()].filter((i) => buf[i] !== before[i]);
  assert.ok(changed.every((i) => i >= base && i < base + 2 * BAND_SET_SIZE));
  assert.equal(buf.readFloatLE(base + 0x10), 300);
});

test("Cephalos's distances that aren't the game's are left alone", () => {
  const buf = gameTask();
  buf.writeFloatLE(2600, 0x80 + CEPHALOS * MONSTER_CHUNK_SIZE + BANDS_OFFSET + 8);
  const copy = Buffer.from(buf);
  assert.match(String(bringCephalosCloser(buf, 0x80)), /don't match/);
  assert.deepEqual(buf, copy);
});

test("Cephalos carves twice, or more if a randomizer gave it more", () => {
  const counts = (body: number): CarveCounts[] => [
    { emId: 8, offset: 4, body: 3, tail: 0 },
    { emId: CEPHALOS, offset: 10, body, tail: 0 },
  ];
  const sub = Buffer.alloc(16);
  sub[4] = 3;
  sub[10] = 1;
  assert.deepEqual(carveCephalosTwice(sub, counts(1)), { before: 1, after: 2 });
  assert.equal(sub[10], 2);
  assert.equal(sub[4], 3);
  sub[10] = 4;
  assert.deepEqual(carveCephalosTwice(sub, counts(4)), { before: 4, after: 4 });
  sub[10] = 0;
  assert.match(String(carveCephalosTwice(sub, counts(0))), /no body carves/);
});
