/**
 * Quest rewards: each `RewardItem` (u16 chance, u16 item, u16 amount) in a
 * quest's `RewardTBL` lists. A list's chances add up to 100.
 */
import { classifyRewardTable } from "mhfu-extract/src/emit/quests.js";
import { parseQuest } from "mhfu-extract/src/quests/parser.js";
import type { LoadedQuest } from "./load.js";
import { questTier, type Tier } from "./tiers.js";

/** Bytes in a `RewardItem`. */
export const REWARD_ITEM_SIZE = 6;

/** Which of a quest's reward tables a list is (`classifyRewardTable`). */
export type RewardKind = "main" | "extra" | "conditional";

/** One `RewardItem[]` in a quest, which one or more reward tables point at. */
export interface QuestRewardList {
  quest: LoadedQuest;
  tier: Tier;
  kind: RewardKind;
  /** Offset of the first `RewardItem` in the quest's plaintext payload. */
  itemsPtr: number;
  /** Indexes of the quest's reward tables that use this list. */
  tables: number[];
  /** True if the list has empty (item 0) entries, which are left alone. */
  hasEmpty: boolean;
  slots: QuestRewardSlot[];
}

/** One reward a list can give. */
export interface QuestRewardSlot {
  quest: LoadedQuest;
  tier: Tier;
  list: QuestRewardList;
  /** Offset of the `RewardItem` in the quest's plaintext payload. */
  offset: number;
  chance: number;
  itemId: number;
  amount: number;
}

/**
 * Every used reward slot in quests a player can take. With `payloadOf`, the
 * lists are read from that payload instead of the quest as it was on the
 * disc (the quest as shuffles left it).
 */
export function collectQuestRewardSlots(
  quests: readonly LoadedQuest[],
  payloadOf?: (quest: LoadedQuest) => Buffer,
): QuestRewardSlot[] {
  const slots: QuestRewardSlot[] = [];
  for (const quest of quests) {
    const tier = questTier(quest.parsed);
    if (!tier) continue;
    const parsed = payloadOf ? parseQuest(payloadOf(quest)) : quest.parsed;
    const lists = new Map<number, QuestRewardList>(); // two tables can share one item list
    parsed.rewards.forEach((table, index) => {
      const known = lists.get(table.itemsPtr);
      if (known) {
        known.tables.push(index);
        return;
      }
      const list: QuestRewardList = {
        quest,
        tier,
        kind: classifyRewardTable(table).kind,
        itemsPtr: table.itemsPtr,
        tables: [index],
        hasEmpty: false,
        slots: [],
      };
      lists.set(table.itemsPtr, list);
      table.items.forEach((item, i) => {
        if (item.itemId === 0) {
          list.hasEmpty = true;
          return;
        }
        const slot = { quest, tier, list, offset: table.itemsPtr + i * REWARD_ITEM_SIZE, ...item };
        list.slots.push(slot);
        slots.push(slot);
      });
    });
  }
  return slots;
}
