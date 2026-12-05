/**
 * Items people give the hunter (data/gifts.json): for clearing quests and a
 * few other feats, for a Felyne Comrade someone else raised, or brought along
 * from a Monster Hunter Freedom 2 save. generate-data copies the file to public/data, and the item
 * pages index it by in-game item ID.
 */

export const GIFT_GIVERS = [
  "village-chief",
  "smithy",
  "peddler",
  "guild-manager",
  "nekoht",
] as const;
export type GiftGiver = (typeof GIFT_GIVERS)[number];

/** What a gift is for. */
export type GiftCondition =
  /** Every one of `quests` cleared, or with `any` one of them. */
  | { quests: number[]; any?: true }
  /** A monster slain or captured once, by the game's ID. */
  | { hunted: number }
  /** This many of the combinations that need Alchemy tried, which is all of them. */
  | { alchemy_recipes: number };

/** data/gifts.json (data/schemas/gifts.schema.json). */
export interface GiftsFile {
  gifts: ({ npc: GiftGiver; item: number; amount: number } & GiftCondition)[];
  comrade_ticket: { item: number; tiers: ComradeTier[] };
  mhf2_only: number[];
}

/** One gift, given once. */
export type Gift = { npc: GiftGiver; amount: number } & GiftCondition;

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

/** The quest a gift first comes with, to sort by; 0 for one that isn't for a quest. */
function firstQuest(gift: Gift): number {
  if (!("quests" in gift)) return 0;
  return gift.any ? Math.min(...gift.quests) : Math.max(...gift.quests);
}

/** Every given item's gifts, by item ID. */
export function buildItemGifts(file: GiftsFile): Map<number, ItemGifts> {
  const out = new Map<number, ItemGifts>();
  const entry = (id: number) => {
    let e = out.get(id);
    if (!e) out.set(id, (e = { gifts: [], comrade: [], mhf2Only: false }));
    return e;
  };
  for (const { item, ...gift } of file.gifts) entry(item).gifts.push(gift);
  // In the order a hunter clears them: by giver, then quest.
  for (const { gifts } of out.values()) {
    gifts.sort(
      (a, b) =>
        GIFT_GIVERS.indexOf(a.npc) - GIFT_GIVERS.indexOf(b.npc) || firstQuest(a) - firstQuest(b),
    );
  }
  entry(file.comrade_ticket.item).comrade = file.comrade_ticket.tiers;
  for (const id of file.mhf2_only) entry(id).mhf2Only = true;
  return out;
}
