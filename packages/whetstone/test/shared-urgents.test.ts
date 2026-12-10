import assert from "node:assert/strict";
import { test } from "node:test";
import { CLEARED_SIGNATURE } from "../src/patches/perks-gates.js";
import {
  URGENT_IDS,
  prepareSharedUrgents,
  sharedUrgents,
  sharedUrgentsObjects,
} from "../src/patches/shared-urgents.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { jalTo } from "../src/patches/mips.js";
import { SAVE, bootBlob, elfWith, overlayWith } from "./game.js";

// EU's addresses.
const CLEAR = 0x08875194;
const URGENT = 0x08874190;
const POSTED = 0x0887ca08;
const SET = 0x0884fe10;
const CLEARED = 0x0884fe80;
const LIST = 0x089a8564;
const GAME_SUB = 0x09c19000;
const KEYS_CLEARED = 0x09c1a828;
const KEYS = 0x089b1ee8;
const SAVE_QUEST = 0x6af12;

/** The clear's words (EU), its three `jal`s as given. */
function clearWords({ urgent = URGENT, posted = POSTED, set = SET } = {}) {
  return [
    jalTo(urgent),
    0x02002021,
    0x304300ff,
    0x24020001,
    0x14620005,
    0,
    jalTo(posted),
    0x02002021,
    0x1040001b,
    0,
    0x3c02089d,
    0x8c44c438,
    0x3c020007,
    0x00821021,
    jalTo(set),
    0x9445af12,
    // `b` to where the `beqz` lands, and its delay slot.
    0x10000013,
    0,
  ];
}

/** quest_cleared()'s words: the signature with EU's immediates. */
const CLEARED_WORDS = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x0e213f71, 0x00808021, 0x304300ff, 0x3402ffff, 0x50620011,
  0x00001021, 0x7c627940, 0x00021080, 0x00501021, 0x8c444428,
];

const KEYS_WORDS = [
  0x30a200ff, 0x14400008, 0xafb00008, 0x30c200ff, 0x00021880, 0x3c02089b, 0x24421ee8, 0x00431021,
  0x10000007, 0x8c500000, 0x30c200ff, 0x00021880, 0x3c02089b, 0x24421f14,
];

/** u16s packed into words, two to a word. */
const halves = (ids: readonly number[]) =>
  Array.from(
    { length: Math.ceil(ids.length / 2) },
    (_, k) => (ids[2 * k]! | ((ids[2 * k + 1] ?? 0) << 16)) >>> 0,
  );

type Edit = (words: Map<number, number | number[]>) => void;

function eboot(edit: Edit = () => {}): Buffer {
  const words = new Map<number, number | number[]>([
    [CLEAR, clearWords()],
    [URGENT, [0x3c02089b, 0x84448564]],
    [LIST, halves([...URGENT_IDS, 0xffff])],
    [SET + 0x54, [0x8c834428, 0x00651825, 0xac834428]],
    [CLEARED, CLEARED_WORDS],
  ]);
  edit(words);
  return elfWith(words as never, { size: 0x1b0000 });
}

const gameSub = (keys = KEYS_WORDS) =>
  overlayWith(GAME_SUB, [[KEYS_CLEARED, keys]], { size: 0x4000 });

test("shared urgents: the signature is perks-gates'", () => {
  assert.equal(CLEARED_WORDS.length, CLEARED_SIGNATURE.length);
});

test("shared urgents: the finder takes the clear's posted() call and the Guild's key lists", () => {
  const found = prepareSharedUrgents(eboot(), gameSub());
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(found.externs, { rf_urgent_cleared: CLEARED, rf_urgent_keys: KEYS });
  assert.deepEqual(found.calls, [{ call: CLEAR + 24, target: POSTED, site: "rf_urgent_site" }]);
});

test("shared urgents: the finder says why not", () => {
  const clear = "this game's quest clear doesn't match";
  assert.equal(prepareSharedUrgents(Buffer.alloc(0x40), gameSub()), "the EBOOT isn't an ELF");
  // No clear, or two.
  assert.equal(
    prepareSharedUrgents(
      eboot((w) => w.delete(CLEAR)),
      gameSub(),
    ),
    clear,
  );
  assert.equal(
    prepareSharedUrgents(
      eboot((w) => w.set(CLEAR + 0x100, clearWords())),
      gameSub(),
    ),
    clear,
  );
  // A word of the clear changed; a call that isn't a jal; an empty `null` word.
  const changed = (k: number, v: number) =>
    eboot((w) =>
      w.set(
        CLEAR,
        clearWords().map((x, n) => (n === k ? v : x)),
      ),
    );
  assert.equal(prepareSharedUrgents(changed(15, 0x9445af14), gameSub()), clear);
  assert.equal(prepareSharedUrgents(changed(6, 0), gameSub()), clear);
  assert.equal(prepareSharedUrgents(changed(10, 0), gameSub()), clear);
  // The `beqz` skipping more, or other than, set_cleared(): another branch, the
  // `b` after it landing elsewhere, no `b`, or a word in its delay slot.
  assert.equal(prepareSharedUrgents(changed(8, 0x1440001b), gameSub()), clear);
  assert.equal(prepareSharedUrgents(changed(16, 0x10000014), gameSub()), clear);
  assert.equal(prepareSharedUrgents(changed(16, 0x14400013), gameSub()), clear);
  assert.equal(prepareSharedUrgents(changed(17, 0x24020001), gameSub()), clear);
  // set_cleared() without the bit's write.
  assert.equal(
    prepareSharedUrgents(
      eboot((w) => w.delete(SET + 0x54)),
      gameSub(),
    ),
    clear,
  );
  // urgent() not reading a list, or a list that isn't the Urgent Quests'.
  assert.equal(
    prepareSharedUrgents(
      eboot((w) => w.set(URGENT, [0x3c03089b, 0x84448564])),
      gameSub(),
    ),
    clear,
  );
  assert.equal(
    prepareSharedUrgents(
      eboot((w) => w.set(URGENT, [0x3c02089b, 0x8c448564])),
      gameSub(),
    ),
    clear,
  );
  assert.equal(
    prepareSharedUrgents(
      eboot((w) => w.set(LIST, [1201, 0xffff])),
      gameSub(),
    ),
    clear,
  );
  // The list in another order, one short, or one longer than the blob's table.
  const list = (ids: number[]) =>
    prepareSharedUrgents(
      eboot((w) => w.set(LIST, halves(ids))),
      gameSub(),
    );
  const swapped = [...URGENT_IDS];
  [swapped[5], swapped[8]] = [swapped[8]!, swapped[5]!];
  assert.equal(list([...swapped, 0xffff]), clear);
  assert.equal(list([...URGENT_IDS.slice(0, -1), 0xffff]), clear);
  assert.equal(list([...URGENT_IDS, 3234, 0xffff]), clear);
  // No quest_cleared().
  assert.equal(
    prepareSharedUrgents(
      eboot((w) => w.delete(CLEARED)),
      gameSub(),
    ),
    "this EBOOT's cleared-quest code doesn't match",
  );
  // keys_cleared() missing, or its table not read by lui/addiu $v0.
  const lists = "this game's key quest lists don't match";
  assert.equal(
    prepareSharedUrgents(eboot(), gameSub(KEYS_WORDS.map((w, k) => (k === 0 ? 0 : w)))),
    lists,
  );
  // Two of them.
  assert.equal(
    prepareSharedUrgents(
      eboot(),
      overlayWith(
        GAME_SUB,
        [
          [KEYS_CLEARED, KEYS_WORDS],
          [KEYS_CLEARED + 0x100, KEYS_WORDS],
        ],
        { size: 0x4000 },
      ),
    ),
    lists,
  );
  assert.equal(
    prepareSharedUrgents(eboot(), gameSub(KEYS_WORDS.map((w, k) => (k === 5 ? 0x3c03089b : w)))),
    lists,
  );
  assert.equal(
    prepareSharedUrgents(eboot(), gameSub(KEYS_WORDS.map((w, k) => (k === 6 ? 0x24631ee8 : w)))),
    lists,
  );
});

test("shared urgents: on with its option", () => {
  assert.equal(sharedUrgents.on?.({ "quests.sharedUrgents": true } as never), true);
  assert.equal(sharedUrgents.on?.({ "quests.sharedUrgents": false } as never), false);
});

/** The Guild's key lists, by board level (HR + 1); the rest empty. */
const KEY_LISTS: Record<number, number[]> = {
  2: [1004, 1015],
  3: [1109],
  4: [1203],
  6: [2104],
  7: [2206, 2210],
};
const LISTS_AT = 0x09400000;

/** The HR routine's urgent quests, lowest first: the game's HR index is the highest cleared + 1. */
const HR_URGENTS = [1104, 1201, 1218, 2120, 2201, 3009, 3103, 3228];
const SAVE_HR = 0x44bc;
const hrIndex = (cleared: readonly number[]) => {
  for (let k = HR_URGENTS.length; k > 0; k--) if (cleared.includes(HR_URGENTS[k - 1]!)) return k;
  return 0;
};

/**
 * The clear's posted() answer for `quest`, with `cleared` in the save, the game
 * saying `posted`, and the save's cached HR index `hr` (the game's, from
 * `cleared`, unless given).
 */
function answer(quest: number, cleared: readonly number[], posted = 0, hr = hrIndex(cleared)) {
  const found = prepareSharedUrgents(eboot(), gameSub());
  assert.ok(typeof found !== "string");
  const g = bootBlob({
    objects: sharedUrgentsObjects(),
    externs: { ...found.externs, rf_urgent_site: FIRST_CALL_SITE },
    hooks: { calls: found.calls },
  });
  const { cpu } = g;
  let at = LISTS_AT;
  for (let level = 0; level < 11; level++) {
    cpu.setU32(KEYS + level * 4, at);
    for (const id of [...(KEY_LISTS[level] ?? []), 0]) {
      cpu.setU16(at, id);
      at += 2;
    }
    at = (at + 3) & ~3;
  }
  const asked: number[] = [];
  cpu.native.set(CLEARED, (c) => {
    assert.equal(c.reg[4]! >>> 0, SAVE);
    asked.push(c.reg[5]!);
    return cleared.includes(c.reg[5]!) ? 1 : 0;
  });
  let games = 0;
  cpu.native.set(POSTED, () => {
    games++;
    return posted;
  });
  cpu.setU16(SAVE + SAVE_QUEST, quest);
  cpu.setU8(SAVE + SAVE_HR, hr);
  g.init();
  const result = cpu.call(g.hooks!.calls[0]!, [0x09500000]) >>> 0;
  return { result, games, asked };
}

const counts = (quest: number, cleared: readonly number[]) => answer(quest, cleared).result === 1;

test("shared urgents: the game's answer stands when it's 1", () => {
  const { result, games, asked } = answer(2201, [], 1);
  assert.equal(result, 1);
  assert.equal(games, 1);
  assert.deepEqual(asked, [], "nothing else asked");
});

test("shared urgents: a guest's Urgent Quest counts once their own board shows it", () => {
  // HR 1 (level 2): 1104, its key quests cleared.
  assert.ok(counts(1104, [1004, 1015]));
  // HR 2: 1201; HR 3: 1218; HR 5: 2201.
  assert.ok(counts(1201, [1104, 1109]));
  assert.ok(counts(1218, [1104, 1201, 1203]));
  assert.ok(counts(2201, [2120, 2104]));
  // HR 6 (level 7) shows 2225, then 2226, then 3009.
  assert.ok(counts(2225, [2201, 2206, 2210]));
  assert.ok(counts(2226, [2201, 2225, 2206, 2210]));
  assert.ok(counts(3009, [2201, 2225, 2226, 2206, 2210]));
  // A guest past the level skips nothing.
  assert.ok(counts(1218, [2201, 1203]));
});

test("shared urgents: not before the guest's own board shows it", () => {
  // A key quest left.
  assert.ok(!counts(1104, [1004]));
  assert.ok(!counts(2201, [2120]));
  // HR 2 can't take 1218 (HR 3's) past 1201: no HR step skipped.
  assert.ok(!counts(1218, [1104, 1203]));
  // HR 4 can't take HR 5's 2201, its key quests cleared as a guest or not.
  assert.ok(!counts(2201, [1218, 2104]));
  // HR 5 can't take HR 6's 2225 or 2226.
  assert.ok(!counts(2225, [2120, 2206, 2210]));
  assert.ok(!counts(2226, [2120, 2225, 2206, 2210]));
  // At HR 6, 2226 waits for 2225, and 3009 for both.
  assert.ok(!counts(2226, [2201, 2206, 2210]));
  assert.ok(!counts(3009, [2201, 2225, 2206, 2210]));
  assert.ok(!counts(3009, [2201, 2226, 2206, 2210]));
});

test("shared urgents: the board's level is the save's cached HR, as the board reads it", () => {
  // The cache behind the cleared bits: the board the guest saw is the lower one.
  assert.ok(!answer(2201, [2120, 2104], 0, 3).result);
  // The cache ahead of the bits: the board shows that level.
  assert.ok(answer(2201, [2104], 0, 4).result);
  // HR 9 (index 8) is level 10, 3233's; past it the board shows none.
  assert.ok(answer(3233, [3228], 0, 8).result);
  assert.ok(!answer(3233, [3228], 0, 9).result);
});

test("shared urgents: a quest that isn't one of the 11 is the game's", () => {
  assert.ok(!counts(1101, [1004, 1015]));
  assert.ok(!counts(2210, [2201, 2206, 2210]));
});
