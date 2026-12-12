/**
 * Breaks set by a species' own code rather than the break table
 * (`monsters/breaks.ts`), read by hand from the EU disc; see the JSON's
 * `$comment`.
 */
import overlay from "./breaks.json" with { type: "json" };

/** "unidentified": a damage flag on the part whose damage isn't identified yet. */
export type BreakDamage = "cut" | "fire" | "dragon" | "unidentified";

export interface CodeBreak {
  /** `capbreakindex` break type. */
  break: number;
  /** Body parts (hitbox capsule part numbers). */
  parts: number[];
  /** Flinch count that triggers it, or null when an event counter does. */
  flinches: number | null;
  /** Other parts that must have flinched once as well (Khezu's head). */
  also_flinched?: number[];
  /** Every part must reach the count (else any one). */
  all_parts?: boolean;
  /** Fraction of max HP the monster must be under. */
  below_hp?: number;
  /** Damage the part must have taken. */
  damage?: BreakDamage;
  /** Limits the entry to these emIDs. */
  only?: number[];
  source: string;
}

/** What a monster's tail cut needs besides its damage. */
export interface TailCut {
  /** Fraction of max HP the monster must be under. */
  below_hp?: number;
  source: string;
}

/** A call that sets a break, read and found to add none the entries leave out. */
export interface ReviewedCall {
  /** "em01.ovl 0x09D2F370". */
  call: string;
  reason: string;
}

const OVERLAY = overlay as unknown as {
  species: Record<string, CodeBreak[]>;
  tail_cuts: Record<string, TailCut>;
  names: Record<string, Record<string, string>>;
  reviewed_calls: ReviewedCall[];
};
const SPECIES = OVERLAY.species;

/** The tail cut's extra condition for an emID, if it has one. */
export const tailCut = (emId: number): TailCut | undefined => OVERLAY.tail_cuts[String(emId)];

/** The code-set breaks of a monster: its species' entries that apply to its emID. */
export function codeBreaks(species: number, emId: number): CodeBreak[] {
  return (SPECIES[String(species)] ?? []).filter((b) => !b.only || b.only.includes(emId));
}

/** The name `breaks.json` gives a species' break type, for drop groups no label names. */
export const breakName = (species: number, type: number): string | undefined =>
  OVERLAY.names[String(species)]?.[String(type)];

/** Every call `breaks.json` cites: the code-set breaks' sources and the reviewed calls. */
export function breakCitations(): Set<string> {
  return new Set([
    ...Object.values(SPECIES).flatMap((entries) => entries.map((e) => e.source)),
    ...OVERLAY.reviewed_calls.map((r) => r.call),
  ]);
}
