import assert from "node:assert/strict";
import { test } from "node:test";
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { DATA_CIPHER_DECODE_TABLE } from "mhfu-extract/src/container/data-cipher-tables.js";
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import { readArmorModelIds } from "mhfu-extract/src/tables/armor-models.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame, type GameData } from "../src/game/load.js";
import {
  buildGhostGear,
  GearFitError,
  layoutOrReason,
  FILE_BITS,
  fileWord,
  GEAR_ARMOR_KINDS,
  GEAR_KINDS,
  GEAR_KINDS_AT,
  GEAR_MASKS_WORD,
  GEAR_SEX_FILES,
  type GearLook,
  type GhostGear,
  ghostGear,
  layoutGhostGear,
  MOST_SECTORS,
  NO_FILE,
  NO_TYPE,
} from "../src/patches/ghost-gear.js";
import { openDisc, realDisc } from "./real-discs.js";

const EU = realDisc("EU");

type Pair = readonly [number, number];

const look = (base: number): GearLook => ({
  hair: base + 1,
  face: base + 2,
  skin: base + 3,
  clothes: [base + 4, base + 5, base + 6, base + 7],
});

/** A hand-made file's size in sectors: 1 to 16, by its number. */
const size = (file: number) => (file % MOST_SECTORS) + 1;
/** A hand-made file as the table writes it. */
const enc = (file: number) => (file === NO_FILE ? file : file | ((size(file) - 1) << FILE_BITS));
/** Every file `gear` names, but NO_FILE. */
const filesOf = (gear: Omit<GhostGear, "sectors">) =>
  [
    ...gear.looks.flatMap((l) => [l.hair, l.face, l.skin, ...l.clothes]),
    ...gear.armor.flat(2),
    ...gear.weapons.flat().map(([file]) => file),
  ].filter((file) => file !== NO_FILE);
/** `gear`'s table, its files given their hand-made sizes unless it has sizes of its own. */
const lay = (gear: Omit<GhostGear, "sectors"> & { sectors?: GhostGear["sectors"] }) =>
  layoutGhostGear({
    ...gear,
    sectors: gear.sectors ?? new Map(filesOf(gear).map((file) => [file, size(file)])),
  });

/** A valid hand-made table but for its sizes: pieces of every kind, three helmets, masks for four. */
function makeGear(over: Partial<GhostGear> = {}): Omit<GhostGear, "sectors"> {
  return {
    encrypted: true,
    looks: [look(100), look(200)],
    armor: [
      [
        [10, 11],
        [12, 13],
      ],
      [
        [20, 21],
        [22, 23],
        [24, 25],
      ],
      [[30, 31]],
      [
        [40, 41],
        [42, NO_FILE],
      ],
      [
        [0, 0],
        [50, 51],
        [NO_FILE, 53],
      ],
    ],
    weapons: [
      [
        [60, 0],
        [61, 10],
        [NO_FILE, NO_TYPE],
      ],
      [
        [70, 1],
        [71, 5],
      ],
    ],
    masks: [
      [0, 0],
      [8, 2],
      [0x1f, 0x13],
      [4, 4],
    ],
    ...over,
  };
}

const word = (t: Buffer, w: number) => t.readUInt32LE(w * 4);
const kindAt = (t: Buffer, kind: number) => ({
  count: t.readUInt32LE(GEAR_KINDS_AT + kind * 8),
  offset: t.readUInt32LE(GEAR_KINDS_AT + kind * 8 + 4),
});

test("the layout's constants fit together", () => {
  assert.equal(GEAR_KINDS, 7);
  assert.equal(GEAR_ARMOR_KINDS.length + 2, GEAR_KINDS);
  assert.equal(GEAR_KINDS_AT, 8 + 2 * GEAR_SEX_FILES * 2);
  assert.equal(GEAR_MASKS_WORD * 4, GEAR_KINDS_AT + GEAR_KINDS * 8);
});

test("layoutGhostGear writes the flag and the cipher table when encrypted", () => {
  const t = lay(makeGear({ encrypted: true }));
  assert.equal(word(t, 0), 1);
  const at = word(t, 1);
  assert.notEqual(at, 0);
  assert.equal(at % 4, 0);
  assert.ok(at + 256 <= t.length);
  assert.deepEqual(t.subarray(at, at + 256), Buffer.from(DATA_CIPHER_DECODE_TABLE));
});

test("layoutGhostGear writes neither flag nor cipher table when not encrypted", () => {
  const t = lay(makeGear({ encrypted: false }));
  assert.equal(word(t, 0), 0);
  assert.equal(word(t, 1), 0);
  assert.ok(t.length < lay(makeGear({ encrypted: true })).length);
});

test("layoutGhostGear writes each sex's files, padded with NO_FILE", () => {
  const gear = makeGear();
  const t = lay(gear);
  for (const [sex, l] of gear.looks.entries()) {
    const files = Array.from({ length: GEAR_SEX_FILES }, (_, k) =>
      t.readUInt16LE(8 + (sex * GEAR_SEX_FILES + k) * 2),
    );
    assert.deepEqual(files, [l.hair, l.face, l.skin, ...l.clothes, NO_FILE].map(enc));
  }
});

test("layoutGhostGear writes every armor kind's count and rows", () => {
  const gear = makeGear();
  const t = lay(gear);
  for (const [kind, pieces] of gear.armor.entries()) {
    const { count, offset } = kindAt(t, kind);
    assert.equal(count, pieces.length);
    for (const [id, [male, female]] of pieces.entries()) {
      assert.equal(t.readUInt16LE(offset + id * 4), enc(male));
      assert.equal(t.readUInt16LE(offset + id * 4 + 2), enc(female));
    }
  }
});

test("layoutGhostGear writes each weapon kind's count, files and types", () => {
  const gear = makeGear();
  const t = lay(gear);
  for (const [k, pieces] of gear.weapons.entries()) {
    const { count, offset } = kindAt(t, GEAR_ARMOR_KINDS.length + k);
    assert.equal(count, pieces.length);
    for (const [id, [file, type]] of pieces.entries()) {
      assert.equal(t.readUInt16LE(offset + id * 4), enc(file));
      assert.equal(t.readUInt8(offset + id * 4 + 2), type);
    }
  }
});

test("layoutGhostGear writes a mask byte a helmet and ignores extra masks", () => {
  const t = lay(makeGear());
  const at = word(t, GEAR_MASKS_WORD);
  assert.equal(at % 4, 0);
  assert.equal(t[at], 0);
  assert.equal(t[at + 1], 8 | (2 << 4));
  assert.equal(t[at + 2], 0xf | (3 << 4)); // each sex keeps its low nibble
  // The fourth mask has no helmet: three bytes were written, and the padding is zero.
  assert.equal(t[at + 3], 0);
  const extra = lay(makeGear({ masks: [...makeGear().masks, [1, 1], [2, 2]] }));
  assert.deepEqual(extra, t);
});

test("layoutGhostGear leaves a missing mask 0", () => {
  const t = lay(makeGear({ masks: [[5, 6]] }));
  const at = word(t, GEAR_MASKS_WORD);
  assert.equal(t[at], 5 | (6 << 4));
  assert.equal(t[at + 1], 0);
  assert.equal(t[at + 2], 0);
  const none = lay(makeGear({ masks: [] }));
  assert.equal(none[word(none, GEAR_MASKS_WORD)], 0);
});

test("layoutGhostGear's offsets are aligned and inside the buffer", () => {
  for (const encrypted of [true, false]) {
    const t = lay(makeGear({ encrypted }));
    assert.equal(t.length % 4, 0);
    const offsets = [word(t, GEAR_MASKS_WORD)];
    if (encrypted) offsets.push(word(t, 1));
    for (let kind = 0; kind < GEAR_KINDS; kind++) {
      const { count, offset } = kindAt(t, kind);
      assert.ok(count > 0);
      assert.ok(offset + count * 4 <= t.length);
      offsets.push(offset);
    }
    for (const offset of offsets) {
      assert.equal(offset % 4, 0);
      assert.ok(offset >= (GEAR_MASKS_WORD + 1) * 4 && offset < t.length);
    }
  }
});

test("layoutGhostGear lays out a kind with no pieces", () => {
  const t = lay(makeGear({ weapons: [[], []] }));
  for (const kind of [5, 6]) {
    const { count, offset } = kindAt(t, kind);
    assert.equal(count, 0);
    assert.equal(offset % 4, 0);
    assert.ok(offset <= t.length);
  }
  assert.equal(t.length % 4, 0);
});

/** `gear` with `file` as the armor piece at kind 1, id 0, in `side`. */
const armorFile = (file: number, side: 0 | 1) => {
  const gear = makeGear();
  const piece: [number, number] = [...gear.armor[1]![0]!];
  piece[side] = file;
  return { ...gear, armor: gear.armor.map((k, i) => (i === 1 ? [piece, ...k.slice(1)] : k)) };
};
const weaponFile = (file: number, kind: 0 | 1) => {
  const gear = makeGear();
  const lists = gear.weapons.map((list, k) =>
    k === kind ? [[file, list[0]![1]] as Pair, ...list.slice(1)] : list,
  ) as unknown as GhostGear["weapons"];
  return { ...gear, weapons: lists };
};
const weaponType = (type: number, kind: 0 | 1) => {
  const gear = makeGear();
  const lists = gear.weapons.map((list, k) =>
    k === kind ? [[list[0]![0], type] as Pair, ...list.slice(1)] : list,
  ) as unknown as GhostGear["weapons"];
  return { ...gear, weapons: lists };
};

const BAD_FILES = [
  ["negative", -1],
  ["non-integer", 1.5],
  ["above NO_FILE", NO_FILE + 1],
  ["NaN", Number.NaN],
] as const;
const FILE_MESSAGE = /a file number .* doesn't fit 16 bits/;
const TYPE_MESSAGE = /a weapon type .* doesn't fit a byte/;

for (const side of [0, 1] as const) {
  const sex = side === 0 ? "male" : "female";
  test(`layoutGhostGear refuses a bad ${sex} armor file number`, () => {
    for (const [, file] of BAD_FILES)
      assert.throws(() => lay(armorFile(file, side)), FILE_MESSAGE, String(file));
  });
  test(`layoutGhostGear accepts 0 and NO_FILE as a ${sex} armor file number`, () => {
    for (const file of [0, NO_FILE]) {
      const t = lay(armorFile(file, side));
      assert.equal(t.readUInt16LE(kindAt(t, 1).offset + side * 2), enc(file));
    }
  });
}

for (const kind of [0, 1] as const) {
  const name = kind === 0 ? "Blademaster" : "Gunner";
  test(`layoutGhostGear refuses a bad ${name} weapon file number`, () => {
    for (const [, file] of BAD_FILES)
      assert.throws(() => lay(weaponFile(file, kind)), FILE_MESSAGE, String(file));
  });
  test(`layoutGhostGear accepts 0 and NO_FILE as a ${name} weapon file number`, () => {
    for (const file of [0, NO_FILE]) {
      const t = lay(weaponFile(file, kind));
      assert.equal(t.readUInt16LE(kindAt(t, 5 + kind).offset), enc(file));
    }
  });
  test(`layoutGhostGear refuses a bad ${name} weapon type`, () => {
    for (const type of [-1, 1.5, NO_TYPE + 1, Number.NaN])
      assert.throws(() => lay(weaponType(type, kind)), TYPE_MESSAGE, String(type));
  });
  test(`layoutGhostGear accepts 0 and NO_TYPE as a ${name} weapon type`, () => {
    for (const type of [0, NO_TYPE]) {
      const t = lay(weaponType(type, kind));
      assert.equal(t.readUInt8(kindAt(t, 5 + kind).offset + 2), type);
    }
  });
}

test("fileWord leaves NO_FILE as it is, whatever the sizes", () => {
  assert.equal(fileWord(NO_FILE, new Map()), NO_FILE);
});

test("fileWord puts a file's sectors less one above its number", () => {
  const sizes = new Map([
    [0, 1],
    [7, 16],
    [0xffe, 9],
  ]);
  assert.equal(fileWord(0, sizes), 0);
  assert.equal(fileWord(7, sizes), 7 | (15 << FILE_BITS));
  assert.equal(fileWord(0xffe, sizes), 0xffe | (8 << FILE_BITS));
  assert.notEqual(fileWord(0xffe, new Map([[0xffe, MOST_SECTORS]])), NO_FILE);
});

test("fileWord makes a file whose number reaches the top of its bits NO_FILE", () => {
  for (const file of [0xfff, 0x1000, 6000])
    assert.equal(fileWord(file, new Map([[file, 1]])), NO_FILE, String(file));
});

test("fileWord makes a file without a size, or with one that isn't 1 to 16 whole sectors, NO_FILE", () => {
  assert.equal(fileWord(5, new Map()), NO_FILE);
  for (const sectors of [0, -1, 1.5, MOST_SECTORS + 1, Number.NaN])
    assert.equal(fileWord(5, new Map([[5, sectors]])), NO_FILE, String(sectors));
});

/** `gear`'s hand-made sizes, less `file`'s. */
const sizesWithout = (gear: Omit<GhostGear, "sectors">, file: number) =>
  new Map(
    filesOf(gear)
      .filter((f) => f !== file)
      .map((f) => [f, size(f)]),
  );

for (const [sex, base] of [
  ["m", 100],
  ["f", 200],
] as const) {
  const gear = makeGear();
  for (const [name, file] of [
    ["hair", base + 1],
    ["face", base + 2],
    ["skin", base + 3],
    ["legs", base + 7],
  ] as const) {
    test(`layoutGhostGear refuses a ${sex} hunter's ${name} file the table can't hold`, () => {
      assert.throws(
        () => layoutGhostGear({ ...gear, sectors: sizesWithout(gear, file) }),
        new RegExp(`the ${sex} hunter's file ${file} doesn't fit the table`),
      );
    });
  }
  test(`layoutGhostGear writes a ${sex} hunter's plate under no armor it can't hold as NO_FILE`, () => {
    const t = layoutGhostGear({ ...gear, sectors: sizesWithout(gear, base + 4) });
    assert.equal(t.readUInt16LE(8 + (sex === "m" ? 0 : 8) * 2 + 3 * 2), NO_FILE);
    assert.equal(t.readUInt16LE(8 + (sex === "m" ? 0 : 8) * 2), enc(base + 1));
  });
}

test("layoutGhostGear writes an armor piece or weapon it can't hold as NO_FILE, the rest as they are", () => {
  const gear = makeGear();
  const armor = layoutGhostGear({ ...gear, sectors: sizesWithout(gear, 22) });
  assert.equal(armor.readUInt16LE(kindAt(armor, 1).offset + 4), NO_FILE);
  assert.equal(armor.readUInt16LE(kindAt(armor, 1).offset + 6), enc(23));
  const weapon = layoutGhostGear({ ...gear, sectors: sizesWithout(gear, 61) });
  assert.equal(weapon.readUInt16LE(kindAt(weapon, 5).offset + 4), NO_FILE);
  assert.equal(weapon.readUInt8(kindAt(weapon, 5).offset + 6), 10);
  assert.equal(weapon.readUInt16LE(kindAt(weapon, 5).offset), enc(60));
});

test("layoutGhostGear refuses too few or too many armor kinds", () => {
  const gear = makeGear();
  assert.throws(() => lay({ ...gear, armor: [] }), /0 kinds of armor, not 5/);
  assert.throws(() => lay({ ...gear, armor: gear.armor.slice(0, 4) }), /4 kinds of armor, not 5/);
  assert.throws(
    () => lay({ ...gear, armor: [...gear.armor, [[1, 2]]] }),
    /6 kinds of armor, not 5/,
  );
  assert.doesNotThrow(() => lay(gear));
});

// ---- ghostGear on stubs -------------------------------------------------------------------

const BM_AT = 0x100000;
const GUN_AT = 0x200000;
const TYPES_AT = 0x300000;
const HEAD_AT = 0x10000;
const CHEST_AT = 0x20000;
const BM_ROW = 24;
const GUN_ROW = 28;
const ARMOR_ROW = 40;

/** Where the stub's tables are; the armor tables not named here are zeros at 0. */
const TABLES: Record<string, number> = {
  armorValuesHead: HEAD_AT,
  armorValuesChest: CHEST_AT,
  weaponsBlademaster: BM_AT,
  weaponsGunner: GUN_AT,
  modelToWeaponType: TYPES_AT,
};

/**
 * A JP-listed game whose EBOOT is zeros but for a few rows: every armor model 0
 * and every weapon model 0 (a great sword), except
 * - helmet 1: models 0 and 7777, helmet 2: male 3 and female 9 (both hide the whole face);
 * - chest 1: male model 9999, which no file has;
 * - Blademaster weapon 1: model 5 with type byte 0xff, 2: model 600 (past the type table),
 *   3: model 6 (a hammer); Gunner weapon 1: model 6.
 */
function stubGame(
  over: Partial<GameData> = {},
  dataBinFiles = 7000,
  lengthOf = (file: number) => size(file) * 2048,
): GameData {
  const eboot = Buffer.alloc(0x400000);
  eboot.writeUInt16LE(0, HEAD_AT + ARMOR_ROW);
  eboot.writeUInt16LE(7777, HEAD_AT + ARMOR_ROW + 2);
  eboot.writeUInt16LE(3, HEAD_AT + 2 * ARMOR_ROW);
  eboot.writeUInt16LE(9, HEAD_AT + 2 * ARMOR_ROW + 2);
  eboot.writeUInt16LE(9999, CHEST_AT + ARMOR_ROW);
  eboot.writeUInt16LE(5, BM_AT + BM_ROW);
  eboot.writeUInt16LE(600, BM_AT + 2 * BM_ROW);
  eboot.writeUInt16LE(6, BM_AT + 3 * BM_ROW);
  eboot.writeUInt16LE(6, GUN_AT + GUN_ROW);
  eboot.writeUInt8(NO_TYPE, TYPES_AT + 5);
  eboot.writeUInt8(2, TYPES_AT + 6);
  return {
    region: "jp",
    eboot,
    dataBin: { fileCount: dataBinFiles, encrypted: false, lengthOf },
    resolver: { resolve: (table: string) => TABLES[table] ?? 0 },
    ...over,
  } as unknown as GameData;
}

const JP_INDEX = new Map([...loadFileList("jp")].map(([index, name]) => [name, index]));
const jp = (path: string): number => {
  const index = JP_INDEX.get(path);
  assert.notEqual(index, undefined, path);
  return index!;
};

test("ghostGear says when the EBOOT isn't readable", () => {
  assert.equal(ghostGear(stubGame({ eboot: undefined })), "the EBOOT isn't readable");
  assert.equal(
    ghostGear(stubGame({ eboot: null as unknown as Buffer })),
    "the EBOOT isn't readable",
  );
});

test("buildGhostGear returns ghostGear's reason as it is", () => {
  assert.equal(buildGhostGear(stubGame({ eboot: undefined }), false), "the EBOOT isn't readable");
  const small = stubGame({ eboot: Buffer.alloc(16) });
  assert.equal(buildGhostGear(small, false), ghostGear(small));
  assert.equal(typeof buildGhostGear(small, false), "string");
});

test("buildGhostGear lays out what ghostGear found", () => {
  const game = stubGame();
  const gear = ghostGear(game);
  assert.equal(typeof gear, "object");
  assert.deepEqual(
    buildGhostGear(game, game.dataBin.encrypted),
    layoutGhostGear(gear as GhostGear),
  );
});

test("buildGhostGear's cipher flag is the made disc's, not the original's", () => {
  const plain = stubGame();
  const encrypted = { ...plain, dataBin: { ...plain.dataBin, encrypted: true } } as GameData;
  const flag = (table: Buffer | string) => (table as Buffer).readUInt32LE(0);
  assert.equal(flag(buildGhostGear(encrypted, true)), 1);
  assert.equal(flag(buildGhostGear(encrypted, false)), 0, "Faster loading took the cipher off");
});

test("layoutOrReason gives the reason a hunter's own file doesn't fit the table", () => {
  const gear = makeGear();
  assert.match(
    layoutOrReason({ ...gear, sectors: sizesWithout(gear, 103) }) as string,
    /the m hunter's file 103 doesn't fit the table/,
  );
  assert.throws(() => layoutGhostGear({ ...gear, sectors: sizesWithout(gear, 103) }), GearFitError);
});

test("layoutOrReason throws a table made wrong, as a bug, not a reason", () => {
  const gear = makeGear();
  const sectors = new Map(filesOf(gear).map((file) => [file, size(file)]));
  assert.throws(() => layoutOrReason({ ...gear, armor: [], sectors }), /0 kinds of armor, not 5/);
  assert.throws(
    () => layoutOrReason({ ...gear, sectors, weapons: [[[60, NO_TYPE + 1]], []] }),
    /a weapon type 256 doesn't fit a byte/,
  );
});

test("layoutOrReason lays out a table that fits", () => {
  const gear = makeGear();
  const sectors = new Map(filesOf(gear).map((file) => [file, size(file)]));
  assert.deepEqual(layoutOrReason({ ...gear, sectors }), layoutGhostGear({ ...gear, sectors }));
});

test("buildGhostGear returns the layout's reason when a hunter's own file doesn't fit the table", () => {
  const big = stubGame({}, 7000, () => (MOST_SECTORS + 1) * 2048);
  assert.equal(typeof ghostGear(big), "object");
  assert.match(
    buildGhostGear(big, false) as string,
    /the m hunter's file \d+ doesn't fit the table/,
  );
});

test("ghostGear sizes each file it names once, in whole sectors, and never NO_FILE", () => {
  const asked: number[] = [];
  const gear = ghostGear(
    stubGame({}, 7000, (file) => {
      asked.push(file);
      return 3 * 2048 + 1;
    }),
  ) as GhostGear;
  const files = new Set(filesOf(gear));
  assert.deepEqual(new Set(asked), files);
  assert.equal(asked.length, files.size);
  assert.ok(!gear.sectors.has(NO_FILE));
  assert.deepEqual([...gear.sectors.keys()].sort(), [...files].sort());
  for (const sectors of gear.sectors.values()) assert.equal(sectors, 4);
});

test("ghostGear returns a reader failure as a string", () => {
  const result = ghostGear(stubGame({ eboot: Buffer.alloc(16) }));
  assert.equal(typeof result, "string");
  assert.match(result as string, /out of bounds/);
});

test("ghostGear returns a resolver's error as its message, or a thrown value as a string", () => {
  const throws = (value: unknown) =>
    stubGame({
      resolver: {
        resolve: () => {
          throw value;
        },
      },
    });
  assert.equal(ghostGear(throws(new Error("no such table"))), "no such table");
  assert.equal(ghostGear(throws("plain text")), "plain text");
  assert.equal(ghostGear(throws(42)), "42");
});

test("ghostGear gives NO_FILE to a file the disc's DATA.BIN has too few files for", () => {
  // The male skin has the highest index of the four the hunter needs.
  const skin = jp("player/m/skin/m_skin000.tmh");
  assert.equal(typeof ghostGear(stubGame({}, skin + 1)), "object");
  assert.match(ghostGear(stubGame({}, skin)) as string, /no m hunter's hair, face, skin or legs/);
  assert.match(ghostGear(stubGame({}, 0)) as string, /no m hunter's hair, face, skin or legs/);
});

test("ghostGear reads a stub's armor, weapons and masks", () => {
  const gear = ghostGear(stubGame()) as GhostGear;
  assert.equal(typeof gear, "object");
  assert.equal(gear.encrypted, false);
  const hair = [jp("player/m/head/m_head000.pac"), jp("player/f/head/f_head000.pac")];
  assert.deepEqual(
    gear.looks.map((l) => [l.hair, l.face, l.skin, ...l.clothes]),
    [
      [
        hair[0],
        jp("player/m/face/m_face000.pac"),
        jp("player/m/skin/m_skin000.tmh"),
        jp("player/m/body/m_body000.pac"),
        jp("player/m/arm/m_arm000.pac"),
        NO_FILE,
        jp("player/m/reg/m_reg000.pac"),
      ],
      [
        hair[1],
        jp("player/f/face/f_face000.pac"),
        jp("player/f/skin/f_skin000.tmh"),
        jp("player/f/body/f_body000.pac"),
        jp("player/f/arm/f_arm000.pac"),
        NO_FILE,
        jp("player/f/reg/f_reg000.pac"),
      ],
    ],
  );
  assert.deepEqual(
    gear.armor.map((k) => k.length > 0),
    [true, true, true, true, true],
  );
  const [plate, , waist, , helmet] = gear.armor as [Pair[], Pair[], Pair[], Pair[], Pair[]];
  // Model 0 of every slot but the helmet is that slot's file 0; the helmet's is the hairstyle.
  assert.deepEqual(plate[0], [
    jp("player/m/body/m_body000.pac"),
    jp("player/f/body/f_body000.pac"),
  ]);
  assert.deepEqual(waist[0], [jp("player/m/wst/m_wst000.pac"), jp("player/f/wst/f_wst000.pac")]);
  assert.deepEqual(helmet[0], hair); // model 0 shows the hunter's own hair
  assert.deepEqual(helmet[1], [hair[0], NO_FILE]); // 0 is the hairstyle, 7777 has no file
  assert.deepEqual(helmet[2], [
    jp("player/m/hair/m_hair003.pac"),
    jp("player/f/hair/f_hair009.pac"),
  ]);
  assert.deepEqual(plate[1], [NO_FILE, jp("player/f/body/f_body000.pac")]); // 9999 has no file
  assert.deepEqual(gear.masks[0], [0, 0]);
  assert.deepEqual(gear.masks[1], [0, 0]);
  assert.deepEqual(gear.masks[2], [8, 8]);
  assert.equal(gear.masks.length, helmet.length);
  // Weapons: model 0 is type 0, a model whose type byte is unknown or past the table has none.
  const [blademaster, gunner] = gear.weapons;
  assert.deepEqual(blademaster[0], [jp("weapon/we000.pac"), 0]);
  assert.deepEqual(blademaster[1], [jp("weapon/we005.pac"), NO_TYPE]);
  assert.deepEqual(blademaster[2], [NO_FILE, NO_TYPE]); // we600 isn't a file, and the table ends at 553
  assert.deepEqual(blademaster[3], [jp("weapon/we006.pac"), 2]);
  assert.deepEqual(gunner[0], [jp("weapon/we000.pac"), 0]);
  assert.deepEqual(gunner[1], [jp("weapon/we006.pac"), 2]);
});

// ---- a real disc --------------------------------------------------------------------------

let loading: Promise<GameData> | undefined;
const eu = () =>
  (loading ??= (async () => {
    const overlay = openDisc(EU.path);
    return loadGame(overlay, new PatchableImage(overlay).iso);
  })());

test("the EU disc's gear table", { skip: EU.skip }, async (t) => {
  const game = await eu();
  const gear = ghostGear(game);
  assert.equal(typeof gear, "object");
  const g = gear as GhostGear;

  await t.test("is encrypted as DATA.BIN is", () => {
    assert.equal(g.encrypted, game.dataBin.encrypted);
  });

  await t.test("has pieces of every armor kind", () => {
    assert.equal(g.armor.length, 5);
    for (const pieces of g.armor) assert.ok(pieces.length > 0);
  });

  await t.test("has real files for each hunter's look, and no waist clothes", () => {
    for (const l of g.looks) {
      for (const file of [l.hair, l.face, l.skin, l.clothes[0], l.clothes[1], l.clothes[3]])
        assert.ok(file < game.dataBin.fileCount, String(file));
      assert.equal(l.clothes[2], NO_FILE);
    }
  });

  await t.test("names only files DATA.BIN has", () => {
    const files = [
      ...g.looks.flatMap((l) => [l.hair, l.face, l.skin, ...l.clothes]),
      ...g.armor.flat(2),
      ...g.weapons.flat().map(([file]) => file),
    ];
    for (const file of files) assert.ok(file === NO_FILE || file < game.dataBin.fileCount);
  });

  await t.test("maps a helmet with model 0 to the hunter's hair", () => {
    const helmets = readArmorModelIds(new BinaryReader(game.eboot), game.resolver).helmet;
    const male = helmets.filter((h) => h.maleId === 0);
    const female = helmets.filter((h) => h.femaleId === 0);
    assert.ok(male.length > 0 && female.length > 0);
    for (const h of male) assert.equal(g.armor[4]![h.index]![0], g.looks[0].hair);
    for (const h of female) assert.equal(g.armor[4]![h.index]![1], g.looks[1].hair);
    assert.equal(g.masks.length, helmets.length);
  });

  await t.test("has weapon types 0 to 10, or none, and all eleven occur", () => {
    const types = g.weapons.flat().map(([, type]) => type);
    for (const type of types) assert.ok((type >= 0 && type <= 10) || type === NO_TYPE, `${type}`);
    assert.deepEqual(
      [...new Set(types.filter((type) => type !== NO_TYPE))].sort((a, b) => a - b),
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    );
  });

  await t.test("sizes every file it names, as DATA.BIN has them", () => {
    for (const file of filesOf(g)) {
      const sectors = g.sectors.get(file)!;
      assert.equal(sectors, game.dataBin.lengthOf(file) / 2048, String(file));
      assert.ok(sectors >= 1 && sectors <= MOST_SECTORS, `${file}: ${sectors}`);
    }
  });

  await t.test("builds the table from what it found, within the blob's room", () => {
    const table = buildGhostGear(game, game.dataBin.encrypted);
    assert.ok(Buffer.isBuffer(table));
    assert.deepEqual(table, layoutGhostGear(g));
    assert.ok((table as Buffer).length < 40 * 1024, `${(table as Buffer).length} bytes`);
    assert.equal((table as Buffer).length % 4, 0);
  });
});
