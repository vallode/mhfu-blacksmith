/**
 * Items people give the hunter (data/gifts.json): for clearing quests, for a
 * Felyne Comrade someone else raised, or brought along from a Monster Hunter
 * Freedom 2 save. generate-data copies the file to public/data, and the item
 * pages index it by in-game item ID.
 */

export const GIFT_GIVERS = ["village-chief", "guild-manager", "nekoht"] as const;
export type GiftGiver = (typeof GIFT_GIVERS)[number];

/** data/gifts.json (data/schemas/gifts.schema.json). */
export interface GiftsFile {
  gifts: { npc: GiftGiver; item: number; amount: number; quests: number[] }[];
  comrade_ticket: { item: number; tiers: ComradeTier[] };
  mhf2_only: number[];
}

/** One gift: given once, when every one of `quests` is cleared. */
export interface Gift {
  npc: GiftGiver;
  amount: number;
  quests: number[];
}

/** What a Comrade gives once a copy of it has gone on `quests` quests with another hunter. */
export interface ComradeTier {
  quests: number;
  amount: number;
}

export interface ItemGifts {
  gifts: Gift[];
  /** Empty for every item but the Comrade Ticket. */
  comrade: ComradeTier[];
  /** Nothing in this game gives it: it only comes along from a Freedom 2 save. */
  mhf2Only: boolean;
}

/** Every given item's gifts, by item ID. */
export function buildItemGifts(file: GiftsFile): Map<number, ItemGifts> {
  const out = new Map<number, ItemGifts>();
  const entry = (id: number) => {
    let e = out.get(id);
    if (!e) out.set(id, (e = { gifts: [], comrade: [], mhf2Only: false }));
    return e;
  };
  for (const { item, npc, amount, quests } of file.gifts) {
    entry(item).gifts.push({ npc, amount, quests });
  }
  // In the order a hunter clears them: by giver, then quest.
  for (const { gifts } of out.values()) {
    gifts.sort(
      (a, b) =>
        GIFT_GIVERS.indexOf(a.npc) - GIFT_GIVERS.indexOf(b.npc) ||
        Math.max(...a.quests) - Math.max(...b.quests),
    );
  }
  entry(file.comrade_ticket.item).comrade = file.comrade_ticket.tiers;
  for (const id of file.mhf2_only) entry(id).mhf2Only = true;
  return out;
}
