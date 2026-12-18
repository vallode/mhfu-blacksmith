/**
 * What the viewer loads for a model, decided from its props before any of
 * it loads: the hunter's body, the pieces it wears, the look's pieces, and
 * where the motions come from. No three.js.
 */
import { HUNTER_BARE_FEMALE_MODEL, HUNTER_BARE_MODEL, HUNTER_MODEL } from "@/lib/hunter";
import type { DressSlot, HunterOutfit, HunterSlot } from "@/lib/hunter-armor";
import {
  CLOTHING_SLOTS,
  faceUrl,
  hairstyleUrl,
  type HunterLook,
  type LookOptions,
  type LookSex,
} from "@/lib/hunter-look";
import { armorModelSlot, armorSlotModelUrl } from "@/lib/models";

/**
 * The hunter's model, or null for a model shown alone: armor goes on the
 * bare hunter of its sex, and a weapon (`hunter`, its type) is held by the
 * hunter in the default set.
 */
export function bodyModelUrl(
  wear: Pick<HunterOutfit, "sex"> | undefined,
  hunter: string | undefined,
): string | null {
  if (wear) return wear.sex === "female" ? HUNTER_BARE_FEMALE_MODEL : HUNTER_BARE_MODEL;
  return hunter ? HUNTER_MODEL : null;
}

/**
 * The pieces the hunter wears: `src` in the slot its file is for (`wearSlot`
 * if its URL names none), then each loaded part in its file's slot, one a
 * slot (a set's first file needn't be the page's piece). A part that didn't
 * load, or whose URL names no slot, is left out.
 */
export function wornPieces<M>(
  src: string,
  wearSlot: HunterSlot,
  own: M,
  partUrls: readonly string[],
  parts: readonly (M | null)[],
): { slot: HunterSlot; model: M; url: string }[] {
  const worn = [
    { slot: (armorModelSlot(src) as HunterSlot | undefined) ?? wearSlot, model: own, url: src },
  ];
  parts.forEach((part, i) => {
    const url = partUrls[i] ?? "";
    const slot = armorModelSlot(url) as HunterSlot | undefined;
    if (part && slot && !worn.some((piece) => piece.slot === slot))
      worn.push({ slot, model: part, url });
  });
  return worn;
}

/**
 * The pieces that dress the hunter in `look` around the armor it wears: its
 * face, its hairstyle under no helmet, and its clothes in the slots it wears
 * no armor in, in the face's skin tone (`tone`).
 */
export function lookPieces(
  sex: LookSex,
  look: HunterLook,
  options: Pick<LookOptions, "clothing">,
  tone: number,
  wornSlots: ReadonlySet<DressSlot>,
): [DressSlot, string][] {
  const wanted: [DressSlot, string][] = [["face", faceUrl(sex, look.face)]];
  if (!wornSlots.has("helmet")) wanted.push(["helmet", hairstyleUrl(sex, look.hair)]);
  for (const slot of CLOTHING_SLOTS)
    if (!wornSlots.has(slot))
      wanted.push([
        slot,
        armorSlotModelUrl(slot, sex, options.clothing[slot][look.clothing]?.[tone] ?? 0),
      ]);
  return wanted;
}

/** Where a model's motions come from. */
export type MotionSource =
  /** The hunter holding a weapon of this type plays its motions. */
  | { kind: "weapon"; type: string }
  /** The hunter wearing armor stands idle. */
  | { kind: "idle" }
  /** A monster's own motions, and its turns (which its motions don't hold). */
  | { kind: "monster"; motions: string; turns: string }
  | { kind: "none" };

/**
 * Where the motions of a model come from: the hunter's, when it holds a
 * weapon or wears armor; a monster's, from the file its GLB names
 * (`motionsFile`, relative to `src`); none for anything else, or a pair.
 */
export function motionSource({
  holding,
  wearing,
  motionsFile,
  pair,
  src,
  base,
}: {
  /** The type of the weapon the hunter holds, if it does. */
  holding: string | undefined;
  /** Whether the hunter wears the model. */
  wearing: boolean;
  /** The GLB's `asset.extras.motions`. */
  motionsFile: unknown;
  pair: boolean;
  src: string;
  /** The page's URL, which `src` is relative to. */
  base: string;
}): MotionSource {
  if (holding) return { kind: "weapon", type: holding };
  if (wearing) return { kind: "idle" };
  if (typeof motionsFile !== "string" || pair) return { kind: "none" };
  return {
    kind: "monster",
    motions: new URL(motionsFile, new URL(src, base)).href,
    // emNN.turns.json, beside the model.
    turns: new URL(src.replace(/\.glb$/, ".turns.json"), base).href,
  };
}
