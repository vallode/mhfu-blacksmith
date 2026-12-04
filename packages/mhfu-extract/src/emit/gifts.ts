/**
 * Maps the gifts (`tables/gifts.ts`) onto `data/gifts.json` (schema:
 * `data/schemas/gifts.schema.json`). Items and quests are IDs in the named
 * view too, so there are no names to resolve.
 */
import { COMRADE_TICKET, MHF2_ONLY, type Gift } from "../tables/gifts.js";

export interface EmittedGifts {
  gifts: Gift[];
  comrade_ticket: { item: number; tiers: { quests: number; amount: number }[] };
  mhf2_only: number[];
}

/** `mhf2Items` is the transfer's table (`readMhf2Items`). */
export function emitGifts(gifts: readonly Gift[], mhf2Items: readonly number[]): EmittedGifts {
  return {
    gifts: gifts.map(({ npc, item, amount, quests }) => ({ npc, item, amount, quests })),
    comrade_ticket: {
      item: COMRADE_TICKET.item,
      tiers: COMRADE_TICKET.tiers.map((t) => ({ ...t })),
    },
    mhf2_only: MHF2_ONLY.filter((id) => mhf2Items.includes(id)),
  };
}
