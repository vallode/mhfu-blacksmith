/**
 * Externs that are 0 on a disc where their code wasn't found, and that the
 * blob tests for 0 before using them. Clang takes a plain extern's address as
 * never 0 and drops such a test, so these are weak (`blob/rf.h`); here each
 * object must still compare the symbol's address with 0 at least as often as
 * its C does. A weak extern nothing gives a value links as 0 without an
 * error, so each must also be set by name somewhere in `src/`.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { AGGRESSION_OBJECTS } from "../src/blob/aggression-object.js";
import { decodeObjects } from "../src/blob/link.js";
import { HARVEST_OBJECTS } from "../src/blob/harvest-object.js";
import { PERKS_OBJECTS } from "../src/blob/perks-object.js";
import { POOGIE_OBJECTS } from "../src/blob/poogie-object.js";
import { WARDROBE_OBJECTS } from "../src/blob/wardrobe-object.js";
import { HALL_EQUIPMENT_OBJECTS } from "../src/blob/hall-equipment-object.js";

const CHECKS: {
  objects: readonly { name: string; base64: string }[];
  tests: Record<string, number>;
}[] = [
  // booster(): rf_boost_idle's `frames &&`
  { objects: AGGRESSION_OBJECTS, tests: { rf_aggression_idle: 1 } },
  // replant()
  { objects: HARVEST_OBJECTS, tests: { rf_box_count: 1, rf_box_take: 1 } },
  // gentle_found(), in rf_poogie_can() and gentle()
  { objects: POOGIE_OBJECTS, tests: { rf_poogie_pet_site: 2 } },
  // rf_wardrobe_init(): the net's pad callback only with the net's calls
  { objects: WARDROBE_OBJECTS, tests: { rf_wardrobe_pdp_create: 1 } },
  { objects: HALL_EQUIPMENT_OBJECTS, tests: { rf_hall_sync_pdp_create: 1 } },
  {
    objects: PERKS_OBJECTS,
    tests: {
      rf_perks_gathering: 5,
      rf_perks_vitals_hud_sprite: 1,
      rf_perks_kits_pouch: 2,
      rf_perks_fortune_carve_pointers: 2,
      rf_perks_fortune_cap_pointers: 1,
      rf_perks_fortune_cap_index: 1,
      rf_perks_fortune_quest: 1,
      rf_perks_tactician_items: 1,
      rf_perks_tactician_items_tactician: 1,
      rf_perks_tactician_items_bombs: 1,
      rf_perks_tactician_gear_knives: 1,
      rf_perks_tactician_gear_quick: 1,
      rf_perks_tactician_gear_bombs: 1,
      rf_perks_motion_run_a: 3,
      rf_perks_motion_run_b: 1,
      rf_perks_motion_camera: 3,
      rf_perks_spoils_spots: 3,
    },
  },
];

const SHT_SYMTAB = 2;
const SHT_REL = 9;
const STB_WEAK = 2;
const R_MIPS_HI16 = 5;
const R_MIPS_LO16 = 6;

/** Each symbol's binding, and how often code compares its address with 0. */
function zeroTests(data: Buffer): { weak: Set<string>; tests: Map<string, number> } {
  const shoff = data.readUInt32LE(0x20);
  const shnum = data.readUInt16LE(0x30);
  const sections = Array.from({ length: shnum }, (_, k) => {
    const at = shoff + k * data.readUInt16LE(0x2e);
    return {
      type: data.readUInt32LE(at + 4),
      offset: data.readUInt32LE(at + 16),
      size: data.readUInt32LE(at + 20),
      link: data.readUInt32LE(at + 24),
      info: data.readUInt32LE(at + 28),
    };
  });
  const symtab = sections.find((s) => s.type === SHT_SYMTAB)!;
  const strtab = sections[symtab.link]!;
  const names: string[] = [];
  const weak = new Set<string>();
  for (let at = symtab.offset; at < symtab.offset + symtab.size; at += 16) {
    const start = strtab.offset + data.readUInt32LE(at);
    const name = data.toString("latin1", start, data.indexOf(0, start));
    names.push(name);
    if (data[at + 12]! >>> 4 === STB_WEAK) weak.add(name);
  }
  const tests = new Map<string, number>();
  for (const rel of sections.filter((s) => s.type === SHT_REL)) {
    const code = sections[rel.info]!;
    const word = (offset: number) => data.readUInt32LE(code.offset + offset);
    for (let at = rel.offset; at < rel.offset + rel.size; at += 8) {
      const info = data.readUInt32LE(at + 4);
      if ((info & 0xff) !== R_MIPS_HI16) continue;
      const name = names[info >>> 8]!;
      // Its LO16: the address's `addiu`, whose register then holds it.
      let lo = -1;
      for (let next = at + 8; next < rel.offset + rel.size; next += 8) {
        const i = data.readUInt32LE(next + 4);
        if ((i & 0xff) === R_MIPS_LO16 && i >>> 8 === info >>> 8) {
          lo = data.readUInt32LE(next);
          break;
        }
      }
      if (lo < 0 || word(lo) >>> 26 !== 0x09) continue;
      const reg = (word(lo) >>> 16) & 31;
      for (let k = 1; k <= 3 && lo + k * 4 < code.size; k++) {
        const w = word(lo + k * 4);
        const op = w >>> 26;
        const rs = (w >>> 21) & 31;
        const rt = (w >>> 16) & 31;
        const funct = w & 0x3f;
        const zero =
          // beq/bne/beql/bnel against $zero
          ([0x04, 0x05, 0x14, 0x15].includes(op) &&
            ((rs === reg && rt === 0) || (rt === reg && rs === 0))) ||
          // sltiu rd, reg, 1
          (op === 0x0b && rs === reg && (w & 0xffff) === 1) ||
          // sltu rd, $zero, reg; movz/movn on reg
          (op === 0 && funct === 0x2b && rs === 0 && rt === reg) ||
          (op === 0 && (funct === 0x0a || funct === 0x0b) && rt === reg);
        if (zero) {
          tests.set(name, (tests.get(name) ?? 0) + 1);
          break;
        }
        // Past an instruction that writes the register, it no longer holds the address.
        const loads = op >= 0x20 && op <= 0x27;
        const immediate = op >= 0x08 && op <= 0x0f;
        const special = op === 0 && ![0x08, 0x18, 0x19, 0x1a, 0x1b].includes(funct); // not jr, mult, div
        if (((loads || immediate) && rt === reg) || (special && ((w >>> 11) & 31) === reg)) break;
        if (op === 0x03 && reg === 31) break; // jal
      }
    }
  }
  return { weak, tests };
}

for (const { objects, tests } of CHECKS) {
  for (const { name, data } of decodeObjects(objects)) {
    test(`${name} keeps its tests of externs that can be 0`, () => {
      const found = zeroTests(data);
      for (const [symbol, least] of Object.entries(tests)) {
        assert.ok(found.weak.has(symbol), `${symbol} is weak`);
        assert.ok(
          (found.tests.get(symbol) ?? 0) >= least,
          `${symbol}: ${found.tests.get(symbol) ?? 0} tests against 0, the C has ${least}`,
        );
      }
    });
  }
}

/** The TypeScript that links the blob, where each extern's value is given by name. */
const SOURCES = readdirSync(new URL("../src", import.meta.url), { recursive: true })
  .map(String)
  .filter((file) => file.endsWith(".ts") && !file.endsWith("-object.ts"))
  .map((file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8"))
  .join("\n");

test("each extern that can be 0 is given a value by name", () => {
  for (const { tests } of CHECKS) {
    for (const symbol of Object.keys(tests)) {
      assert.match(SOURCES, new RegExp(`\\b${symbol}\\s*:`), `${symbol} is set in src/`);
    }
  }
});
