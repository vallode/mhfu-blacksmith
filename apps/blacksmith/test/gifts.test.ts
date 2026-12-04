/** Gifts (lib/gifts.ts): the index by item, and what data/gifts.json says of the tickets. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readData } from "game-data";
import { buildItemGifts, type GiftsFile } from "../src/lib/gifts";
import { DATA_DIR } from "../src/lib/paths";

test("gifts are listed by giver, then by quest", () => {
  const gifts = buildItemGifts({
    gifts: [
      { npc: "guild-manager", item: 1, amount: 5, quests: [2226] },
      { npc: "guild-manager", item: 1, amount: 1, quests: [2120] },
      { npc: "village-chief", item: 1, amount: 2, quests: [10501, 10509] },
    ],
    comrade_ticket: { item: 2, tiers: [{ quests: 5, amount: 1 }] },
    mhf2_only: [3],
  });
  assert.deepEqual(gifts.get(1), {
    gifts: [
      { npc: "village-chief", amount: 2, quests: [10501, 10509] },
      { npc: "guild-manager", amount: 1, quests: [2120] },
      { npc: "guild-manager", amount: 5, quests: [2226] },
    ],
    comrade: [],
    mhf2Only: false,
  });
  assert.deepEqual(gifts.get(2)?.comrade, [{ quests: 5, amount: 1 }]);
  assert.equal(gifts.get(3)?.mhf2Only, true);
  assert.equal(gifts.get(4), undefined);
});

test("a gift for either of two quests sorts by the first, and one for both by the last", () => {
  const both = { npc: "smithy", amount: 5, quests: [2201, 11201] } as const;
  const gifts = buildItemGifts({
    gifts: [
      { ...both, item: 226, quests: [...both.quests] },
      { npc: "smithy", item: 226, amount: 10, quests: [3009] },
      { npc: "smithy", item: 226, amount: 3, quests: [2201, 11201], any: true },
      { npc: "peddler", item: 913, amount: 1, hunted: 64 },
    ],
    comrade_ticket: { item: 918, tiers: [] },
    mhf2_only: [],
  });
  assert.deepEqual(
    gifts.get(226)?.gifts.map((g) => g.amount),
    [3, 10, 5],
  );
  assert.deepEqual(gifts.get(913)?.gifts, [{ npc: "peddler", amount: 1, hunted: 64 }]);
});

test("data/gifts.json has every ticket's source", () => {
  const gifts = buildItemGifts(readData<GiftsFile>(DATA_DIR, "gifts.json"));
  const amounts = (id: number) =>
    gifts
      .get(id)
      ?.gifts.map((g) => `${g.npc} ${"quests" in g ? g.quests.join("+") : "?"} ×${g.amount}`);
  // Pokke Ticket and Pokke Ticket+
  assert.deepEqual(amounts(907), [
    "village-chief 10203 ×1",
    "village-chief 10302 ×2",
    "village-chief 10401 ×4",
    "village-chief 10501 ×8",
    "guild-manager 1201 ×10",
  ]);
  assert.deepEqual(amounts(908), [
    "village-chief 10510 ×2",
    "guild-manager 2120 ×1",
    "guild-manager 2201 ×2",
    "guild-manager 2226 ×5",
  ]);
  // Comrade Ticket
  assert.deepEqual(
    gifts.get(918)?.comrade.map((t) => [t.quests, t.amount]),
    [
      [5, 1],
      [15, 2],
      [30, 2],
      [50, 3],
    ],
  );
  // Normal Ticket, Hard Ticket and DemonKingTicket
  for (const id of [909, 910, 936]) assert.equal(gifts.get(id)?.mhf2Only, true);
});
