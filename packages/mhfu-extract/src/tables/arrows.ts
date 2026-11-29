/**
 * The Bow's arrows: what each charge shot fires and the multipliers on its
 * power, from `game_task.ovl` (a static read of the EU disc's code, not
 * checked in game).
 *
 * How the game uses them (EU `game_task`):
 *
 * - Loosing an arrow (0x09B8C3D0) looks up the bow's `BowChargeID` for the
 *   charge level held (hunter `+0x60E` & 3, 0 for Lv1) in its
 *   `BowChargeTable` row (EBOOT, `tables/gunner.ts`), then (0x09B8C468,
 *   `VOLLEY_CODE`) a 5-byte volley by charge ID: each byte an arrow, 0x10
 *   none. It spawns one arrow object per arrow (0x09B8C5F8), all sharing one
 *   affinity roll.
 * - Each arrow has a 32-byte entry (`ARROW_INIT_CODE`): the u16 at 0 its
 *   kind (`ARROW_KIND`: 0 rapid, 1 scatter, 2 pierce, which the S Up skills
 *   go by), the u16 at 2 its flight's distance stages, byte 30 how it flies
 *   (2 pierces) and, for a piercing arrow, byte 31 how many times it can hit
 *   (0x09B8D9D8, `PIERCE_HITS_CODE`). Its attack is row `arrow + 1` of a
 *   24-byte table laid out like the Blademaster's (`tables/motion-values.ts`):
 *   byte 2 is its motion value. Its flags send its hits down the shot path
 *   (0x08), onto the part's shot hitzone; the bowgun multiplier is for
 *   weapon classes 1 and 5 only, so a bow's hit is trunc(power × shot
 *   hitzone / 100) (EU game_sub 0x09C441A8).
 * - Its power (0x09B8E1C0, `ARROW_POWER_CODE`) is trunc(MV × factor), held
 *   to 1–255, the factor a float32 product of true attack / 100 (hunter
 *   `+0x380`), × 1.05 with Felyne Temper (Kitchen skill 36), × 1.5 with a
 *   Power Coating loaded (hunter `+0x55C` = 1), × the charge level's
 *   multiplier (Lv1's is raised with Kitchen skill 18), × 1.25 or 0.75 on a
 *   critical or negative one, × 1.1 Normal S Up on rapid arrows, × 1.1
 *   Pierce S Up on piercing ones and × 1.3 Pellet S Up on scatter ones
 *   (activations 55, 56, 57, or 210 for all three; the flags are set at
 *   0x09B8C7D8).
 * - Its element is the bow's, from the hunter's element getter (EBOOT
 *   0x088DA398 kinds 0–3 and 7, which applies Element Attack Up), × the
 *   charge level's element multiplier (`ARROW_ELEMENT_CODE`), truncated
 *   and held to 1–255. A Poison, Paralysis, Sleep or Paint Coating
 *   (0x09B67BF8) puts its status in the element's place, so the arrow
 *   carries no element.
 * - As it flies, the arrow passes through distance stages (0x09B8EE50, by
 *   frames in flight), and on each change (0x09B8E628, `DISTANCE_CODE`) its
 *   power becomes trunc(power × the stage's multiplier), held to 1–255; the
 *   element stays. Stage 1 is the critical distance. A Close Range Coating
 *   (`+0x55C` = 5) starts the arrow in stage 1. A piercing arrow re-arms
 *   after each hit and works its power out again the same way.
 *
 * The tables are found from the code, not their addresses.
 */
import type { OvlFile } from "../container/ovl.js";
import { findCode, MOTION_ROW_SIZE, MotionTableError } from "./motion-values.js";

type Code = readonly { word: number; mask: number }[];

const ALL = 0xffffffff;
const ANY_HI = 0xffff0000;
const JAL = 0xfc000000;
const exact = (...words: number[]) => words.map((word) => ({ word, mask: ALL }));

/**
 * `andi v1,s0,0xffff; sll a0,v1,1; seh v1,s4; sll a1,v1,2; lui v1,HI;
 * addiu v1,v1,LO; addu v1,v1,a1; lw s2,0(v1); …; addiu s1,zero,4; …;
 * lbu a3,0(s2); addiu v1,zero,0x10`: the volley for the charge ID (`s4`),
 * through a table of pointers, read 5 arrows at a time (0x10 none). Words 4
 * and 5 give the table.
 */
export const VOLLEY_CODE: Code = [
  ...exact(0x3203ffff, 0x00032040, 0x7c141e20, 0x00032880),
  { word: 0x3c030000, mask: ANY_HI },
  { word: 0x24630000, mask: ANY_HI },
  ...exact(0x00651821, 0x8c720000),
  { word: 0x3c100000, mask: ANY_HI },
  ...exact(0x24110004),
  { word: 0x3c030000, mask: ANY_HI },
  { word: 0x24630000, mask: ANY_HI },
  { word: 0x26100000, mask: ANY_HI },
  ...exact(0x0064b821, 0x92470000, 0x24030010),
];
const VOLLEY_WORDS = [4, 5] as const;
export const VOLLEY_SIZE = 5;
export const NO_ARROW = 0x10;

/**
 * The arrow object's init (EU 0x09B8D00C): `lbu v1,0xd(a0); lui v0,HI;
 * move s3,a0; addiu v0,v0,LO; sll v1,v1,5; addu s1,v0,v1` (its 32-byte
 * entry), …, `lbu v0,0xd(s3); lui a3,HI; move a0,s3; move a1,s2;
 * addiu a2,v0,1; jal <copier>; addiu a3,a3,LO` (attack row `arrow + 1`,
 * through the rows' pointer). Words 1 and 3 give the entries, 13 and 18
 * the pointer.
 */
export const ARROW_INIT_CODE: Code = [
  ...exact(0x9083000d),
  { word: 0x3c020000, mask: ANY_HI },
  ...exact(0x00809821),
  { word: 0x24420000, mask: ANY_HI },
  ...exact(0x00031940, 0x00438821, 0x90850015),
  { word: 0x3c020000, mask: ANY_HI },
  { word: 0x8c440000, mask: ANY_HI },
  { word: 0x0c000000, mask: JAL },
  ...exact(0x267000e0, 0x00409021, 0x9262000d),
  { word: 0x3c070000, mask: ANY_HI },
  ...exact(0x02602021, 0x02402821, 0x24460001),
  { word: 0x0c000000, mask: JAL },
  { word: 0x24e70000, mask: ANY_HI },
];
const ENTRY_WORDS = [1, 3] as const;
const ROWS_WORDS = [13, 18] as const;
export const ARROW_ENTRY_SIZE = 32;
/** Arrow IDs a volley can name: below `NO_ARROW`. */
export const ARROW_COUNT = NO_ARROW;

/**
 * A piercing arrow's hit (EU 0x09B8D9D8): `lbu v0,0x8a(s0); addiu v0,v0,1;
 * sb v0,0x8a(s0); andi v1,v0,0xff; lbu v0,0x1f(a1); slt at,v1,v0`: its hits
 * counted against its entry's byte 31, after which it stops hitting.
 */
export const PIERCE_HITS_CODE: Code = exact(
  0x9202008a,
  0x24420001,
  0xa202008a,
  0x304300ff,
  0x90a2001f,
  0x0062082a,
);

/**
 * The arrow's element (EU 0x09B8E21C): `addiu v0,zero,0x23; sb v0,0x2b(s1);
 * lbu a0,0xd(s0); lui v1,HI; addiu v1,v1,LO; sll a0,a0,2; addu v1,v1,a0;
 * lbu v0,0x2a(s1)`: a float by charge level scales it. Words 3 and 4 give
 * the table.
 */
export const ARROW_ELEMENT_CODE: Code = [
  ...exact(0x24020023, 0xa222002b, 0x9204000d),
  { word: 0x3c030000, mask: ANY_HI },
  { word: 0x24630000, mask: ANY_HI },
  ...exact(0x00042080, 0x00641821, 0x9222002a),
];
const ELEMENT_WORDS = [3, 4] as const;

/** A `lui v1,HI` whose immediate is a float's high half, and its `ori v1,v1,LO`. */
const FLOAT_HI = { word: 0x3c030000, mask: ANY_HI };
const FLOAT_LO = { word: 0x34630000, mask: ANY_HI };

/**
 * The arrow's power (EU 0x09B8E44C to 0x09B8E588): Felyne Temper (Kitchen
 * skill 36), the Power Coating (coating 1), the charge level's multiplier
 * (with Kitchen skill 18's flag 0x80, Lv1 reads entry 4), the critical
 * multipliers (byte 0x17: 1 critical, 2 negative), then the S Up flags 0x08,
 * 0x10 and 0x20, each a float multiply of the factor. Masked: the `jal`,
 * the table's `lui`/`addiu` and the floats' immediates, which `readArrows`
 * reads.
 */
export const ARROW_POWER_CODE: Code = [
  ...exact(0xc6140008),
  { word: 0x0c000000, mask: JAL },
  ...exact(0x24050024, 0x304400ff, 0x24030001, 0x54830006, 0x9204000c),
  FLOAT_HI,
  FLOAT_LO,
  ...exact(0x44830000, 0x4600a502, 0x9204000c, 0x24030001, 0x54830005, 0x9223001e),
  FLOAT_HI,
  ...exact(0x44830000, 0x4600a502, 0x9223001e, 0x5060005d, 0x8fbf001c, 0x96030012),
  ...exact(0x30630080, 0x10600005, 0x00003021, 0x9203000d, 0x54600003, 0x9205000d),
  { word: 0x24060000, mask: ANY_HI },
  ...exact(0x9205000d),
  { word: 0x3c030000, mask: ANY_HI },
  { word: 0x24630000, mask: ANY_HI },
  ...exact(0x00a62821, 0x00052880, 0x00651821, 0xc4600000, 0x92040017, 0x24030001),
  ...exact(0x14830008, 0x4600a502),
  FLOAT_HI,
  ...exact(0x44830000, 0x9223002b, 0x4600a502, 0x34630080, 0x1000000a, 0xa223002b),
  ...exact(0x24030002, 0x54830008, 0x96040012),
  FLOAT_HI,
  ...exact(0x44830000, 0x9223002b, 0x4600a502, 0x34630040, 0xa223002b, 0x96040012),
  ...exact(0x30830008, 0x50600006, 0x30830010),
  FLOAT_HI,
  FLOAT_LO,
  ...exact(0x44830000, 0x4600a502, 0x30830010, 0x50600006, 0x30830020),
  FLOAT_HI,
  FLOAT_LO,
  ...exact(0x44830000, 0x4600a502, 0x30830020, 0x50600006, 0x9223001e),
  FLOAT_HI,
  FLOAT_LO,
  ...exact(0x44830000, 0x4600a502, 0x9223001e),
];
/** `ARROW_POWER_CODE`'s floats: the `lui` word, and the `ori` word or null for a low half of 0. */
const POWER_FLOATS = {
  temper: [7, 8],
  powerCoating: [15, null],
  critical: [40, null],
  negativeCritical: [50, null],
  normalUp: [60, 61],
  pierceUp: [67, 68],
  pelletUp: [74, 75],
} as const;
/** The `addiu a2,zero,N`: the charge table's entry Kitchen skill 18 gives Lv1. */
const AIM_ENTRY_WORD = 28;
const CHARGE_WORDS = [30, 31] as const;
/** Charge levels Lv1–Lv4 (hunter `+0x60E` & 3). */
export const CHARGE_LEVELS = 4;

/**
 * A change of distance stage (EU 0x09B8E734): the stage's hit effect into
 * the attack's byte 0x27, `lwc1 f2,4(v1)` (the power as a float) and a
 * skip if it is 0, then `lbu a2,1(v1); lui a1,HI;
 * addiu a1,a1,LO; sll a2,a2,2; addu a1,a1,a2; lwc1 f1,0(a1); lui v1,0x437f`
 * (255.0): the stage's multiplier on the arrow's power. Words 12 and 13
 * give the table, read for the stages below 5 (0x09B8E638).
 */
export const DISTANCE_CODE: Code = [
  { word: 0x3c050000, mask: ANY_HI },
  { word: 0x24a50000, mask: ANY_HI },
  ...exact(0x00a62821, 0x90a50000, 0x44800000, 0xa0850027, 0xc4620004, 0x46020032),
  ...exact(0x00000000, 0x45010029, 0x00000000, 0x90660001),
  { word: 0x3c050000, mask: ANY_HI },
  { word: 0x24a50000, mask: ANY_HI },
  ...exact(0x00063080, 0x00a62821, 0xc4a10000, 0x3c03437f),
];
const DISTANCE_WORDS = [12, 13] as const;
export const DISTANCE_STAGES = 5;

/** An arrow entry's u16 at 0: the kind the S Up skills go by. */
export const ARROW_KIND = { rapid: 0, scatter: 1, pierce: 2 } as const;
export type ArrowKind = keyof typeof ARROW_KIND;
/** An arrow entry's byte 30 for an arrow that pierces, its byte 31 then its hits. */
const PIERCING_FLIGHT = 2;

export interface Arrow {
  motionValue: number;
  /** How many times it can hit: more than 1 for a piercing arrow. */
  hits: number;
}

/** What a charge ID fires: its arrows, all of one kind. */
export interface Volley {
  kind: ArrowKind;
  arrows: Arrow[];
}

export interface ArrowTables {
  /** By `BowChargeID` (0–14). */
  volleys: Volley[];
  /** By charge level (0 Lv1). */
  chargeMultipliers: number[];
  /** Lv1's charge multiplier with Kitchen skill 18. */
  aimChargeMultiplier: number;
  /** The element's multiplier, by charge level. */
  elementMultipliers: number[];
  /** The power's multiplier, by distance stage. */
  distanceMultipliers: number[];
  /** The other multipliers on the power's factor. */
  multipliers: Record<keyof typeof POWER_FLOATS, number>;
}

/** `BowChargeID`s: Rapd, Sctr, Prce, each level 1–5. */
export const BOW_CHARGE_IDS = 15;

function address(ovl: OvlFile, at: number, [hiWord, loWord]: readonly [number, number]) {
  const hi = ovl.reader.u32(at + hiWord * 4) & 0xffff;
  const lo = (ovl.reader.u32(at + loWord * 4) << 16) >> 16;
  return ((hi << 16) + lo) >>> 0;
}

const toFloat = (bits: number) => {
  const view = new DataView(new ArrayBuffer(4));
  view.setUint32(0, bits >>> 0);
  return view.getFloat32(0);
};

/** `count` float32s at a vaddr, each above 0. */
function readFloats(ovl: OvlFile, table: number, count: number, what: string) {
  if (!ovl.isOwnVaddr(table) || !ovl.isOwnVaddr(table + count * 4 - 1))
    throw new MotionTableError(`${what} at 0x${table.toString(16)} are outside the overlay`);
  const at = ovl.vaddrToOffset(table);
  const values = Array.from({ length: count }, (_, i) => toFloat(ovl.reader.u32(at + i * 4)));
  if (values.some((v) => !(v > 0 && v < 10)))
    throw new MotionTableError(`${what} don't look like multipliers: ${values.join(", ")}`);
  return values;
}

export function readArrows(ovl: OvlFile): ArrowTables {
  const { reader } = ovl;
  const init = findCode(ovl, ARROW_INIT_CODE, "arrow init");
  findCode(ovl, PIERCE_HITS_CODE, "piercing arrow's hit count");
  const entries = address(ovl, init, ENTRY_WORDS);
  if (!ovl.isOwnVaddr(entries) || !ovl.isOwnVaddr(entries + ARROW_COUNT * ARROW_ENTRY_SIZE - 1))
    throw new MotionTableError(
      `arrow entries at 0x${entries.toString(16)} are outside the overlay`,
    );
  const pointer = address(ovl, init, ROWS_WORDS);
  if (!ovl.isOwnVaddr(pointer))
    throw new MotionTableError(
      `arrow rows' pointer 0x${pointer.toString(16)} is outside the overlay`,
    );
  const rows = reader.u32(ovl.vaddrToOffset(pointer));
  const rowCount = (pointer - rows) / MOTION_ROW_SIZE;
  if (!ovl.isOwnVaddr(rows) || !Number.isInteger(rowCount) || rowCount < ARROW_COUNT + 1)
    throw new MotionTableError(`arrow rows at 0x${rows.toString(16)} don't end at their pointer`);

  const arrowAt = (id: number) => {
    const entry = ovl.vaddrToOffset(entries) + id * ARROW_ENTRY_SIZE;
    const kind = reader.u16(entry);
    const name = (Object.keys(ARROW_KIND) as ArrowKind[]).find((k) => ARROW_KIND[k] === kind);
    if (!name) throw new MotionTableError(`arrow ${id} has an unknown kind ${kind}`);
    const piercing = reader.u8(entry + 30) === PIERCING_FLIGHT;
    if (piercing !== (name === "pierce"))
      throw new MotionTableError(`arrow ${id} is ${name} but its flight doesn't match`);
    const row = ovl.vaddrToOffset(rows) + (id + 1) * MOTION_ROW_SIZE;
    if (reader.u16(row + 12) !== 0)
      throw new MotionTableError(`arrow ${id}'s attack row carries an element`);
    const hits = piercing ? reader.u8(entry + 31) : 1;
    const motionValue = reader.u8(row + 2);
    if (motionValue === 0 || hits === 0)
      throw new MotionTableError(`arrow ${id} has no motion value or hits`);
    return { kind: name, arrow: { motionValue, hits } };
  };

  const volleyCode = findCode(ovl, VOLLEY_CODE, "bow volley read");
  const table = address(ovl, volleyCode, VOLLEY_WORDS);
  if (!ovl.isOwnVaddr(table) || !ovl.isOwnVaddr(table + BOW_CHARGE_IDS * 4 - 1))
    throw new MotionTableError(`bow volleys at 0x${table.toString(16)} are outside the overlay`);
  const volleys = Array.from({ length: BOW_CHARGE_IDS }, (_, id): Volley => {
    const list = reader.u32(ovl.vaddrToOffset(table) + id * 4);
    if (!ovl.isOwnVaddr(list) || !ovl.isOwnVaddr(list + VOLLEY_SIZE - 1))
      throw new MotionTableError(`charge ${id}'s volley is outside the overlay`);
    // The game spawns them from the last byte back.
    const ids = Array.from({ length: VOLLEY_SIZE }, (_, k) =>
      reader.u8(ovl.vaddrToOffset(list) + VOLLEY_SIZE - 1 - k),
    ).filter((a) => a !== NO_ARROW);
    if (ids.length === 0 || ids.some((a) => a >= ARROW_COUNT))
      throw new MotionTableError(`charge ${id}'s volley names no arrow, or a bad one`);
    const arrows = ids.map(arrowAt);
    const kind = arrows[0]!.kind;
    if (arrows.some((a) => a.kind !== kind))
      throw new MotionTableError(`charge ${id}'s volley mixes arrow kinds`);
    return { kind, arrows: arrows.map((a) => a.arrow) };
  });

  const power = findCode(ovl, ARROW_POWER_CODE, "arrow power");
  const word = (k: number) => reader.u32(power + k * 4);
  const multipliers = Object.fromEntries(
    Object.entries(POWER_FLOATS).map(([name, [hi, lo]]) => [
      name,
      toFloat(((word(hi) & 0xffff) << 16) | (lo === null ? 0 : word(lo) & 0xffff)),
    ]),
  ) as ArrowTables["multipliers"];
  const charges = address(ovl, power, CHARGE_WORDS);
  const aimEntry = word(AIM_ENTRY_WORD) & 0xffff;
  if (aimEntry < CHARGE_LEVELS)
    throw new MotionTableError(`Kitchen skill 18's charge entry ${aimEntry} is a charge level`);
  const chargeTable = readFloats(ovl, charges, aimEntry + 1, "charge multipliers");

  const element = findCode(ovl, ARROW_ELEMENT_CODE, "arrow element");
  const distance = findCode(ovl, DISTANCE_CODE, "arrow distance stage");
  return {
    volleys,
    chargeMultipliers: chargeTable.slice(0, CHARGE_LEVELS),
    aimChargeMultiplier: chargeTable[aimEntry]!,
    elementMultipliers: readFloats(
      ovl,
      address(ovl, element, ELEMENT_WORDS),
      CHARGE_LEVELS,
      "arrow element multipliers",
    ),
    distanceMultipliers: readFloats(
      ovl,
      address(ovl, distance, DISTANCE_WORDS),
      DISTANCE_STAGES,
      "distance multipliers",
    ),
    multipliers,
  };
}
