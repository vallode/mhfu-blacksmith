import { HUNT_FLAGS, setGoals } from "./goals.js";
import type { LoadedQuest } from "./load.js";
import { readSpawns } from "./spawns.js";
import { questTier } from "./tiers.js";

/**
 * Large monsters the disc's Village and Guild quests hunt with flag 1
 * alone: the ones that can be captured (`goals.ts`). From the quests
 * as they are on the disc.
 */
export function capturableMonsters(quests: readonly LoadedQuest[]): Set<number> {
  const out = new Set<number>();
  for (const quest of quests) {
    if (!questTier(quest.parsed)) continue;
    const { payload } = quest.file;
    const large = new Set(readSpawns(payload, quest.parsed.header).large.map((s) => s.monsterId));
    for (const goal of setGoals(payload)) {
      if (goal.flags === HUNT_FLAGS && large.has(goal.id)) out.add(goal.id);
    }
  }
  return out;
}
