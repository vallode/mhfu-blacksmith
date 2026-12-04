/**
 * Where an item comes from, in the site's language: lib/item-places names
 * its groups and points in English, keyed by the English rank or board.
 */
import type { GatherPlace } from "../item-places";
import { QUEST_HUBS } from "../quests";
import { isRank } from "./labels";
import type { Messages } from "./messages";

/**
 * A drop table rank or a gathering group, as lib/ names them in English
 * ("Low Rank", "1-2 Star Guild", "Training School"), in the site's language.
 */
export function groupLabel(t: Messages, group: string): string {
  const hub = QUEST_HUBS.find((h) => h.label === group);
  if (hub) return t.quests.hubs[hub.slug];
  const id = group.trim().toLowerCase().replace(/\s+/g, "-");
  if (isRank(id)) return t.common.ranks[id];
  return t.monsters.drops.ranks[id] ?? group;
}

/**
 * "Mining: areas 2, 5 (3 points, 2–8 gathers each) · Gathering: area 6
 * (unlimited)", in the site's language.
 */
export function gatherPointsLabel(
  t: Messages["items"]["gathering"],
  points: GatherPlace["points"],
  formatNumber?: (n: number) => string,
): string {
  return gatherPointLabels(t, points, formatNumber).join(" · ");
}

/** The parts of `gatherPointsLabel`, one per kind of point. */
export function gatherPointLabels(
  t: Messages["items"]["gathering"],
  points: GatherPlace["points"],
  formatNumber: (n: number) => string = String,
): string[] {
  return points.map(({ kind, areas, spots, gathers, chance }) => {
    const numbered = areas.filter((a) => a > 0);
    const places = [
      ...(areas.includes(0) ? [t.baseCamp] : []),
      ...(numbered.length > 0 ? [t.areas(numbered)] : []),
      ...(areas.some((a) => a < 0) ? [t.secretArea] : []),
    ];
    const label = t.points(t.kinds[kind], places.join(", "));
    const notes: string[] = [];
    if (gathers === null) notes.push(t.unlimited);
    else if (gathers) {
      const [low, high] = gathers;
      notes.push(t.gathers(spots!, low === high ? `${low}` : `${low}–${high}`, high));
    }
    if (chance !== undefined) notes.push(`${formatNumber(chance)}%`);
    return notes.length > 0 ? `${label} (${notes.join(", ")})` : label;
  });
}
