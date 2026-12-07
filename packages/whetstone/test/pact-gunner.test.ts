/** The gunner pacts: Light pack, Jammed, and No rapid fire, Crag or Clust. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HUD,
  QUEST,
  HUNTER,
  REWARD_BOX,
  POUCH,
  ITEM_BOX,
  HUNTER_POUCH,
  RAPID_FIRE,
  setRapidFound,
  quest,
  type Quest,
  take,
  next,
  questOffering,
  penalty,
} from "./pact-harness.js";

const LIGHT = /^Light pack/;
const JAMMED = /^Jammed/;
const SHOTS = /^No rapid fire/;
const GUN = /^(Light pack|Jammed|No rapid fire)/;
const BOWGUN = 6;
const CLIP = HUNTER + 0x67d;
const LOADED = HUNTER + 0x67c;
const SHOT = HUNTER + 0x55c;
const RESERVE = HUNTER + 0x646;
const NORMAL_1 = 96;
const PIERCE_1 = 99;
const CRAG_1 = 105;
const CLUST_3 = 110;
const FLAME = 111;
const stack = (item: number, n: number) => ((n << 16) | item) >>> 0;
const HUD_POUCH = HUD - 0x9a;

/**
 * A quest for a bowgunner: weapon kind 6, a clip of 6 loaded, a weapon with
 * rapid fire (ID 10), and a pouch of 10 Potions and 7 Normal S Lv1, the
 * hunter's copy the same.
 */
function gunQuest(
  own: { kind?: number; clip?: number; weapon?: number; pouch?: number[]; copy?: number[] } = {},
) {
  const q = quest();
  q.cpu.setU8(HUNTER + 0x4e9, own.kind ?? BOWGUN);
  q.cpu.setU8(CLIP, own.clip ?? 6);
  q.cpu.setU8(LOADED, own.clip ?? 6);
  q.cpu.setU16(HUNTER + 0x4ea, own.weapon ?? 10);
  const pouch = own.pouch ?? [stack(1, 10), stack(NORMAL_1, 7)];
  q.cpu.load(POUCH, pouch);
  q.cpu.load(HUNTER_POUCH, own.copy ?? pouch);
  return q;
}
/** Whether a window offers a pact like `re` within `windows` quests. */
const offersGun = (q: Quest, re: RegExp, windows = 120) => {
  for (let n = 1; n < windows; n++) if (next(q, n).some(penalty(re))) return true;
  return false;
};
const pouchOf = (at: number, slots = 6) => Array.from({ length: slots }, (_, k) => q32(at + k * 4));
let q32 = (_: number) => 0;
const readPouch = (q: Quest, at: number, slots = 6) => {
  q32 = (a) => q.cpu.u32(a);
  return pouchOf(at, slots);
};
const rapidFlags = (q: Quest) => [1, 3, 5].map((k) => q.cpu.u32(RAPID_FIRE + k * 4));

test("gunner pacts are for a bowgunner only, one a window", () => {
  for (const kind of [0, 5, 7]) {
    assert.ok(!offersGun(gunQuest({ kind }), GUN), `weapon kind ${kind}`);
  }
  const q = gunQuest();
  const found = new Set<string>();
  for (let n = 1; n < 600; n++) {
    const list = next(q, n);
    for (const o of list) if (GUN.test(o.penalty)) found.add(o.penalty);
    assert.ok(list.filter(penalty(GUN)).length <= 1, list.map((o) => o.penalty).join(", "));
  }
  assert.deepEqual([...found].sort(), [
    "Jammed: a shot less a clip",
    "Light pack: half the ammo",
    "No rapid fire, Crag or Clust",
  ]);
});

test("Jammed is offered where a clip holds more than one shot", () => {
  assert.ok(offersGun(gunQuest({ clip: 2 }), JAMMED));
  assert.ok(!offersGun(gunQuest({ clip: 1 }), JAMMED), "a clip of one: nothing to take");
  assert.ok(!offersGun(gunQuest({ clip: 0 }), JAMMED), "no clip read");
});

test("Light pack is offered where the pouch holds a stack of shots to halve, the hunter's copy found", () => {
  assert.ok(offersGun(gunQuest(), LIGHT));
  assert.ok(!offersGun(gunQuest({ pouch: [stack(1, 10)] }), LIGHT), "no shots");
  assert.ok(!offersGun(gunQuest({ pouch: [stack(1, 10), stack(NORMAL_1, 1)] }), LIGHT), "one shot");
  assert.ok(
    !offersGun(gunQuest({ pouch: [stack(NORMAL_1, 1), stack(PIERCE_1, 1), stack(1, 4)] }), LIGHT),
    "stacks of one each",
  );
  assert.ok(
    offersGun(gunQuest({ pouch: [stack(NORMAL_1, 1), stack(PIERCE_1, 2)] }), LIGHT),
    "one stack of two is enough",
  );
  assert.ok(
    !offersGun(gunQuest({ copy: [stack(1, 10), stack(NORMAL_1, 6)] }), LIGHT),
    "the copy the game uses isn't the save's",
  );
  // Items next to the shots' range aren't shots (95 Mega Dung Bomb-ish, 128 No Coating).
  assert.ok(!offersGun(gunQuest({ pouch: [stack(95, 9), stack(128, 9)] }), LIGHT));
});

test("No rapid fire, Crag or Clust is offered for a weapon with rapid fire, or with those shots in the pouch", () => {
  assert.ok(offersGun(gunQuest({ weapon: 10 }), SHOTS), "rapid fire");
  assert.ok(offersGun(gunQuest({ weapon: 12 }), SHOTS), "rapid fire, another weapon");
  assert.ok(!offersGun(gunQuest({ weapon: 11 }), SHOTS), "listed, but with no rapid fire");
  assert.ok(!offersGun(gunQuest({ weapon: 99 }), SHOTS), "not listed");
  for (const item of [CRAG_1, CLUST_3]) {
    const pouch = [stack(1, 10), stack(item, 3)];
    assert.ok(offersGun(gunQuest({ weapon: 99, pouch }), SHOTS), `item ${item} in the pouch`);
    assert.ok(
      !offersGun(gunQuest({ weapon: 99, pouch, copy: [stack(1, 10)] }), SHOTS),
      "the copy the game uses isn't the save's",
    );
  }
  assert.ok(
    !offersGun(gunQuest({ weapon: 99, pouch: [stack(1, 10), stack(FLAME, 9)] }), SHOTS),
    "Flame S",
  );
  setRapidFound(false);
  try {
    assert.ok(!offersGun(gunQuest({ weapon: 10 }), SHOTS), "no table found, no Crag or Clust");
    const pouch = [stack(1, 10), stack(CRAG_1, 3)];
    assert.ok(offersGun(gunQuest({ weapon: 10, pouch }), SHOTS), "no table, but Crag S to take");
  } finally {
    setRapidFound(true);
  }
});

test("a gunner pact on a hunter that is no bowgunner at the seal: no penalty, no reward", () => {
  for (const re of [LIGHT, JAMMED, SHOTS]) {
    const { q } = questOffering(penalty(re), 1, "hunt", gunQuest());
    q.cpu.setU8(HUNTER + 0x4e9, 5); // a weapon change before the seal
    const before = [readPouch(q, POUCH), readPouch(q, HUNTER_POUCH), rapidFlags(q)];
    take(q, penalty(re));
    q.frame();
    assert.deepEqual([readPouch(q, POUCH), readPouch(q, HUNTER_POUCH), rapidFlags(q)], before);
    assert.equal(q.cpu.u8(CLIP), 6, String(re));
    assert.equal(q.cpu.u32(QUEST + 0x14), 900, "the quest's own zenny");
    q.complete();
    assert.equal(q.cpu.u32(REWARD_BOX), 0, "and no item");
  }
});

test("Light pack and No rapid fire on a pouch whose copy changed before the seal: nothing moved, nothing paid", () => {
  for (const re of [LIGHT, SHOTS]) {
    const pouch = [stack(1, 10), stack(NORMAL_1, 7), stack(CRAG_1, 3)];
    const { q } = questOffering(penalty(re), 1, "hunt", gunQuest({ pouch }));
    q.cpu.load(HUNTER_POUCH, [stack(1, 9), stack(NORMAL_1, 7), stack(CRAG_1, 3)]); // a Potion used
    take(q, penalty(re));
    assert.deepEqual(readPouch(q, POUCH, 3), pouch);
    assert.deepEqual(readPouch(q, HUNTER_POUCH, 3), [
      stack(1, 9),
      stack(NORMAL_1, 7),
      stack(CRAG_1, 3),
    ]);
    assert.deepEqual(rapidFlags(q), [5, 0, 0x100]);
    assert.equal(q.cpu.u32(ITEM_BOX), 0);
    assert.equal(q.cpu.u32(QUEST + 0x14), 900);
  }
});

test("Light pack: each stack of shots keeps its upper half, the rest goes to the item box", () => {
  const pouch = [stack(1, 10), stack(NORMAL_1, 7), stack(PIERCE_1, 1), stack(FLAME, 4)];
  const { q } = questOffering(penalty(LIGHT), 1, "hunt", gunQuest({ pouch }));
  q.cpu.load(ITEM_BOX, [stack(NORMAL_1, 250)]); // a stack that's full for the box (99): the half goes on
  [1, 10, NORMAL_1, 7, PIERCE_1, 1, FLAME, 4].forEach((v, k) => q.cpu.setU16(HUD_POUCH + k * 2, v));
  take(q, penalty(LIGHT));
  const left = [stack(1, 10), stack(NORMAL_1, 4), stack(PIERCE_1, 1), stack(FLAME, 2), 0];
  assert.deepEqual(readPouch(q, POUCH, 5), left, "the save's pouch");
  assert.deepEqual(readPouch(q, HUNTER_POUCH, 5), left, "the hunter's copy");
  assert.deepEqual(
    Array.from({ length: 9 }, (_, k) => q.cpu.u16(HUD_POUCH + k * 2)),
    [1, 10, NORMAL_1, 4, PIERCE_1, 1, FLAME, 2, 0],
    "the item bar's",
  );
  // The box had a stack of 250 (over its 99): the halves go to free slots, none lost.
  const box = Array.from({ length: 4 }, (_, k) => [
    q.cpu.u16(ITEM_BOX + k * 4),
    q.cpu.u16(ITEM_BOX + k * 4 + 2),
  ]);
  assert.deepEqual(box.slice(0, 1), [[NORMAL_1, 250]]);
  assert.deepEqual(
    box.slice(1).filter(([i]) => i),
    [
      [NORMAL_1, 3],
      [FLAME, 2],
    ],
  );
});

test("Light pack keeps what the item box has no room for", () => {
  const pouch = [stack(1, 10), stack(NORMAL_1, 7)];
  const { q } = questOffering(penalty(LIGHT), 1, "hunt", gunQuest({ pouch }));
  q.cpu.load(
    ITEM_BOX,
    Array.from({ length: 1000 }, () => stack(2, 99)),
  );
  take(q, penalty(LIGHT));
  assert.deepEqual(readPouch(q, POUCH, 2), pouch, "all of it stays");
  assert.deepEqual(readPouch(q, HUNTER_POUCH, 2), pouch);
});

test("Jammed: a clip a shot short, down to one; the game's own writes lose a shot in turn", () => {
  const { q } = questOffering(penalty(JAMMED), 1, "hunt", gunQuest());
  take(q, penalty(JAMMED));
  q.frame();
  assert.deepEqual([q.cpu.u8(CLIP), q.cpu.u8(LOADED)], [5, 5], "the clip and what's loaded");
  q.frame();
  assert.equal(q.cpu.u8(CLIP), 5, "once");
  q.cpu.setU8(LOADED, 2); // fired
  q.frame();
  assert.deepEqual([q.cpu.u8(CLIP), q.cpu.u8(LOADED)], [5, 2]);
  q.cpu.setU8(CLIP, 9); // another shot: the game sets its clip
  q.frame();
  assert.equal(q.cpu.u8(CLIP), 8);
  q.cpu.setU8(CLIP, 2);
  q.frame();
  assert.equal(q.cpu.u8(CLIP), 1);
  q.cpu.setU8(CLIP, 1);
  q.frame();
  assert.equal(q.cpu.u8(CLIP), 1, "never below one");
  q.cpu.setU8(CLIP, 0);
  q.frame();
  assert.equal(q.cpu.u8(CLIP), 1, "nor nothing");
  // A hunter that is no bowgunner (a weapon change): left alone.
  q.cpu.setU8(HUNTER + 0x4e9, 5);
  q.cpu.setU8(CLIP, 6);
  q.frame();
  assert.equal(q.cpu.u8(CLIP), 6);

  // Without the pact, the clip is the game's.
  const other = questOffering((o) => !GUN.test(o.penalty), 1, "hunt", gunQuest());
  take(other.q, (o) => !GUN.test(o.penalty));
  other.q.frame();
  assert.deepEqual([other.q.cpu.u8(CLIP), other.q.cpu.u8(LOADED)], [6, 6]);
});

test("No rapid fire, Crag or Clust: the weapon's rapid fire off, those shots to the item box, all copies", () => {
  const pouch = [stack(1, 10), stack(CRAG_1, 3), stack(NORMAL_1, 5), stack(CLUST_3, 2)];
  const { q } = questOffering(penalty(SHOTS), 1, "hunt", gunQuest({ pouch }));
  [1, 10, CRAG_1, 3, NORMAL_1, 5, CLUST_3, 2].forEach((v, k) => q.cpu.setU16(HUD_POUCH + k * 2, v));
  take(q, penalty(SHOTS));
  assert.deepEqual(rapidFlags(q), [0, 0, 0x100], "weapon 10's flags only");
  assert.deepEqual(readPouch(q, POUCH, 4), [stack(1, 10), 0, stack(NORMAL_1, 5), 0]);
  assert.deepEqual(readPouch(q, HUNTER_POUCH, 4), [stack(1, 10), 0, stack(NORMAL_1, 5), 0]);
  assert.deepEqual(
    Array.from({ length: 8 }, (_, k) => q.cpu.u16(HUD_POUCH + k * 2)),
    [1, 10, 0, 0, NORMAL_1, 5, 0, 0],
  );
  assert.deepEqual(
    [0, 1].map((k) => [q.cpu.u16(ITEM_BOX + k * 4), q.cpu.u16(ITEM_BOX + k * 4 + 2)]),
    [
      [CRAG_1, 3],
      [CLUST_3, 2],
    ],
    "in the box",
  );
  // What's handed out or picked up later is gone as it arrives, from every copy.
  q.cpu.load(HUNTER_POUCH + 4 * 4, [stack(CLUST_3, 1)]);
  q.cpu.load(POUCH + 4 * 4, [stack(CLUST_3, 1)]);
  q.cpu.load(HUNTER_POUCH + 5 * 4, [stack(FLAME, 4)]);
  q.frame();
  assert.deepEqual(readPouch(q, HUNTER_POUCH, 6), [
    stack(1, 10),
    0,
    stack(NORMAL_1, 5),
    0,
    0,
    stack(FLAME, 4),
  ]);
  assert.equal(q.cpu.u32(POUCH + 4 * 4), 0);
  // Crag or Clust S loaded: emptied, and nothing to reload from.
  for (const shot of [9, 11, 12, 14]) {
    q.cpu.setU8(SHOT, shot);
    q.cpu.setU8(LOADED, 3);
    q.cpu.setU16(RESERVE, 8);
    q.frame();
    assert.deepEqual([q.cpu.u8(LOADED), q.cpu.u16(RESERVE)], [0, 0], `shot ${shot}`);
  }
  for (const shot of [0, 3, 8, 15]) {
    q.cpu.setU8(SHOT, shot);
    q.cpu.setU8(LOADED, 3);
    q.cpu.setU16(RESERVE, 8);
    q.frame();
    assert.deepEqual([q.cpu.u8(LOADED), q.cpu.u16(RESERVE)], [3, 8], `shot ${shot} stays`);
  }
  // The quest over (the game writes its pouch back): left as it is.
  q.cpu.setU8(QUEST, 1);
  q.cpu.load(HUNTER_POUCH + 4 * 4, [stack(CLUST_3, 1)]);
  q.frame();
  assert.equal(q.cpu.u32(HUNTER_POUCH + 4 * 4), stack(CLUST_3, 1));
  // A hunter that is no bowgunner (a weapon change): left alone.
  q.cpu.setU8(QUEST, 0);
  q.cpu.setU8(HUNTER + 0x4e9, 5);
  q.frame();
  assert.equal(q.cpu.u32(HUNTER_POUCH + 4 * 4), stack(CLUST_3, 1));
  // The next quest: the game's table is its own again, and a new pact's.
  next(q, 5000);
  assert.deepEqual(rapidFlags(q), [5, 0, 0x100]);
});

test("No rapid fire without a table found takes only the shots; with a weapon that has none, only those", () => {
  setRapidFound(false);
  try {
    const pouch = [stack(1, 10), stack(CRAG_1, 3)];
    const { q } = questOffering(penalty(SHOTS), 1, "hunt", gunQuest({ pouch }));
    take(q, penalty(SHOTS));
    assert.deepEqual(readPouch(q, POUCH, 2), [stack(1, 10), 0]);
    assert.deepEqual(rapidFlags(q), [5, 0, 0x100], "a table nobody told of");
  } finally {
    setRapidFound(true);
  }
  const pouch = [stack(1, 10), stack(CRAG_1, 3)];
  const { q } = questOffering(penalty(SHOTS), 1, "hunt", gunQuest({ pouch, weapon: 11 }));
  take(q, penalty(SHOTS));
  assert.deepEqual(readPouch(q, POUCH, 2), [stack(1, 10), 0]);
  assert.deepEqual(rapidFlags(q), [5, 0, 0x100], "weapon 11 had none to take");
});
