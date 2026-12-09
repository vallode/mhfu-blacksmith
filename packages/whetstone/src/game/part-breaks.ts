/**
 * The part breaks the Hunter's Pact can ask for: those that give a break
 * reward and come from flinching a part often enough (mhfu-extract's
 * `monsters/breaks.ts` and `overlay/breaks.json`). Left out: breaks that
 * need a damage type, low health or an event, and Shogun Ceanataur's shells,
 * which depend on the skull it wears.
 */
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import {
  locateBreakTable,
  readBreakTable,
  readSpeciesTable,
} from "mhfu-extract/src/monsters/breaks.js";
import { locateMonsterChunks } from "mhfu-extract/src/monsters/hitzones.js";
import { codeBreaks } from "mhfu-extract/src/overlay/breaks.js";
import { MONSTER_OVERLAY, parseDropSlot } from "mhfu-extract/src/overlay/monsters.js";
import type { GameData } from "./load.js";

export interface PartBreak {
  emId: number;
  /** The break reward's number: its bit in the monster's and the quest's broken parts. */
  bit: number;
  /** Flinches of a part that break it. */
  flinches: number;
  /** Every part must flinch that often, else any one. */
  all: boolean;
  parts: number[];
  /** "head", "left shoulder". */
  name: string;
}

/** Where the EBOOT's file offset 0 loads. */
const EBOOT_BASE = 0x08804000;
/** The game keeps one byte of broken parts a species. */
const BREAK_BITS = 8;

export function partBreaks(
  table: readonly { emId: number; part: number; flinches: number; breakType: number | null }[],
  species: readonly number[] | null,
): PartBreak[] {
  const out: PartBreak[] = [];
  for (const monster of MONSTER_OVERLAY) {
    const kin = species?.[monster.id] ?? monster.id;
    const names = new Map<number, string>();
    for (const groups of Object.values(monster.drops ?? {}))
      for (const [label, slot] of Object.entries(groups)) {
        const { kind, breakType } = parseDropSlot(slot);
        if (kind === "break" && breakType !== undefined && !names.has(breakType))
          names.set(breakType, label.replace(/^break\s+/i, ""));
      }
    for (const [bit, name] of names) {
      if (bit >= BREAK_BITS || name.includes(" - ")) continue;
      const records = table.filter((r) => r.emId === kin && r.breakType === bit);
      const first = records[0];
      if (first) {
        const same = records.filter((r) => r.flinches === first.flinches);
        out.push({
          emId: monster.id,
          bit,
          name,
          all: false,
          flinches: first.flinches,
          parts: same.map((r) => r.part),
        });
        continue;
      }
      const code = codeBreaks(kin, monster.id).find((c) => c.break === bit);
      if (!code || code.flinches === null || code.damage || code.below_hp !== undefined) continue;
      out.push({
        emId: monster.id,
        bit,
        name,
        // Parts that must also have flinched are asked for with the rest: the
        // part's own flinches overstate theirs, which only makes room safer.
        all: !!code.all_parts || !!code.also_flinched?.length,
        flinches: code.flinches,
        parts: [...code.parts, ...(code.also_flinched ?? [])],
      });
    }
  }
  return out.filter((b) => b.flinches > 0);
}

export function readPartBreaks(game: GameData): PartBreak[] {
  const { ovl } = game.gameTask;
  const chunks = locateMonsterChunks(ovl);
  const at = chunks && locateBreakTable(ovl, chunks.offset);
  const table = at === null ? null : readBreakTable(ovl, at);
  if (!table) return [];
  return partBreaks(table, readSpeciesTable(new BinaryReader(game.eboot!), EBOOT_BASE));
}

/**
 * As `blob/pact.c` reads them (`rf_pact_breaks`): { u8 emID, u8 bit,
 * u8 flinches, u8 all, u16 parts mask, u16 name offset } up to an emID of 0,
 * then the names.
 */
export function encodePartBreaks(breaks: readonly PartBreak[]): Buffer {
  const head = Buffer.alloc((breaks.length + 1) * 8);
  const names: Buffer[] = [];
  let at = head.length;
  breaks.forEach((b, i) => {
    head.set([b.emId, b.bit, b.flinches, b.all ? 1 : 0], i * 8);
    head.writeUInt16LE(
      b.parts.reduce((m, p) => m | (1 << p), 0),
      i * 8 + 4,
    );
    head.writeUInt16LE(at, i * 8 + 6);
    const name = Buffer.from(`${b.name}\0`, "ascii");
    names.push(name);
    at += name.length;
  });
  return Buffer.concat([head, ...names]);
}
