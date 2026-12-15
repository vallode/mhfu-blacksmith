import assert from "node:assert/strict";
import { test } from "node:test";
import { CREATABLE_CODE, findSmithyCheck } from "../src/patches/weapon-tree.js";
import { jalTo, jTo } from "../src/patches/mips.js";
import { elfWith } from "./game.js";
import { CROSS, EXTERNS, GS, SAVE, smithy, type Weapon } from "./weapon-tree-smithy.js";

/*
 * blob/smithy-check.h, through the weapon tree: a weapon that isn't in the box
 * or seen is in the tree only while the game would list its create entry.
 */
const ONLY: Weapon[] = [{ id: 1, name: "Only", type: GS, rarity: 0, create: [[101, 2]] }];
const RECORD = EXTERNS.rf_tree_create; // its entry, the first
const shown = (
  record: { always?: number; key?: number; amount?: number },
  options: { found?: boolean; held?: number; gate?: boolean } = {},
  more: (s: ReturnType<typeof smithy>) => void = () => {},
) => {
  const s = smithy({
    melee: ONLY,
    seen: [],
    unfound: (item) => item === 101 && options.found === false,
    gate: options.gate,
  });
  s.cpu.setU8(SAVE + 0x548, 0); // the box's Iron Sword (ID 1) out
  s.cpu.setU8(RECORD + 1, record.always ?? 0);
  s.cpu.setU8(RECORD + 20, record.key ?? 1);
  s.cpu.setU16(RECORD + 6, record.amount ?? 2);
  s.cpu.setU16(SAVE + 0x342c, 101);
  s.cpu.setU16(SAVE + 0x342e, options.held ?? 0);
  more(s);
  return s.frame(CROSS).prints.includes("Only");
};

test("smithy check: a key material found lists it, one not found doesn't, unless it can be made", () => {
  assert.ok(shown({}));
  assert.ok(!shown({}, { found: false }));
  assert.ok(!shown({}, { found: false, held: 1 }), "not enough");
  assert.ok(shown({}, { found: false, held: 2 }));
});

test("smithy check: a key not found falls back to its always byte", () => {
  assert.ok(shown({ always: 1 }, { found: false }));
  assert.ok(!shown({ always: 0 }, { found: false }));
});

test("smithy check: with no key, its always byte lists it, else only once it can be made", () => {
  assert.ok(shown({ key: 0, always: 1 }, { found: false }));
  assert.ok(!shown({ key: 0 }));
  assert.ok(shown({ key: 0 }, { held: 2 }));
});

test("smithy check: a key material with no amount isn't a key", () => {
  // With another material, not a key, that the hunter hasn't enough of.
  const other = (s: ReturnType<typeof smithy>) => {
    s.cpu.setU16(RECORD + 8, 102);
    s.cpu.setU16(RECORD + 10, 1);
  };
  assert.ok(shown({ amount: 0, always: 1 }, { found: false }, other));
  assert.ok(!shown({ amount: 0 }, { found: false }, other), "nor always listed");
  assert.ok(shown({ amount: 0 }, { found: false }), "and enough");
});

test("smithy check: G rank's needs the gate open, even when it can be made", () => {
  assert.ok(!shown({ always: 2 }, { held: 2 }));
  assert.ok(!shown({ always: 2, key: 0 }));
  assert.ok(shown({ always: 2, key: 0 }, { gate: true }));
  assert.ok(shown({ always: 2 }, { gate: true, held: 2, found: false }));
  assert.ok(shown({ always: 2 }, { gate: true, found: false }), "its key not found: always listed");
  assert.ok(!shown({ always: 2 }, { found: false }), "nor with the gate shut");
});

test("smithy check's finder: creatable's code, found's, and the gate's argument", () => {
  const CREATABLE = 0x0885dfa0;
  const FOUND = 0x0885c5cc;
  const code = (patch: (words: number[]) => void = () => {}, found = FOUND) => {
    const words = [...CREATABLE_CODE];
    patch(words);
    return elfWith(
      [
        [CREATABLE, words],
        [found, [0x3c02089d, 0x8c42c438, jTo(0x08857c98), 0x244404a0]],
      ],
      { size: 0x60000 },
    );
  };
  // The calls as the disc has them (EU's, with VADDR 0x08804000).
  assert.deepEqual(findSmithyCheck(code(), CREATABLE), {
    externs: { rf_tree_found: FOUND, rf_tree_gate: 0x08857a80, rf_tree_gate_save: 0x089cc438 },
    armor: 0x0893b818,
    weapons: 0x0894932c,
  });
  const fails = (elf: Buffer, why: string) =>
    assert.equal(findSmithyCheck(elf, CREATABLE), "this game's smithy check doesn't match", why);
  for (const k of [0, 27, 100, CREATABLE_CODE.length - 1]) {
    fails(
      code((w) => (w[k] = 0x03e00008)),
      `word ${k}`,
    );
  }
  fails(
    code((w) => (w[134] = 0x2405000f)),
    "another gate",
  );
  // Constants the copy relies on, whose immediates are no address: the key bytes' offset, G rank's 2.
  fails(
    code((w) => (w[112] = 0x90420015)),
    "key bytes at +21",
  );
  fails(
    code((w) => (w[128] = 0x24020003)),
    "G rank's byte 3",
  );
  // An address may move.
  assert.equal(
    typeof findSmithyCheck(
      code((w) => (w[28] = 0x2442b81c)),
      CREATABLE,
    ),
    "object",
  );
  // found going elsewhere, to code that isn't found's.
  fails(
    code((w) => (w[66] = jalTo(0x0885d000))),
    "found's code",
  );
  // Moved with it: found where creatable calls it.
  assert.equal(
    (
      findSmithyCheck(
        code((w) => (w[66] = jalTo(0x0885d000)), 0x0885d000),
        CREATABLE,
      ) as { externs: Record<string, number> }
    ).externs.rf_tree_found,
    0x0885d000,
  );
  assert.equal(findSmithyCheck(Buffer.alloc(16), CREATABLE), "the EBOOT isn't an ELF");
});
