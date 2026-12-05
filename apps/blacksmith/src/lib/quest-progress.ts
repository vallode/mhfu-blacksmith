/**
 * The hunter's quest progress, on the Village's board and the Guild's apart,
 * and whether gear is within it.
 *
 * Gear's availability (lib/availability) says when it can be made on each
 * track: from the Village's quests alone, from the Guild's alone, from both
 * together, or with the Event Quests too. A hunter far along one board and
 * not the other can make what either board alone gives them, so each track
 * is checked against its own board's progress. Both together, and the Event
 * Quests, need both boards: they're checked against the less advanced one.
 */
import { TRACKS, type Availability, type AvailabilityTrack } from "./availability";
import { compareTiers, GUILD_RANKS, STAGES, type GuildRank, type Tier } from "./min-rank";

/** When gear can first be made on each track; tracks it can't be made on are absent. */
export type Reach = Partial<Record<AvailabilityTrack, Tier>>;

/** The tiers of an availability, without what decides them. */
export function reachOf(a: Availability<unknown> | undefined): Reach | undefined {
  if (!a) return undefined;
  const out: Reach = {};
  for (const track of TRACKS) {
    const at = a[track];
    if (at) out[track] = at.tier;
  }
  return out;
}

/**
 * How far the hunter is on each board: the latest stage they can take
 * (one of `VILLAGE_STAGES` or `GUILD_STAGES`), null for no limit there.
 */
export interface QuestProgress {
  village: Tier | null;
  guild: Tier | null;
}

/** The Guild's stages: Low Rank ★1 to G-Rank ★3. */
export const GUILD_STAGES = STAGES;

/**
 * The Village's stages, ★1 to ★9, as tiers of its quests (min-rank.ts): ★1-★5
 * are low rank, ★6 has a high rank quest after its Urgent, ★7-★8 are high
 * rank, and ★9 ends in G-Rank quests, so it takes everything the Village gives.
 */
export const VILLAGE_STAGES: readonly Tier[] = [
  ...[1, 2, 3, 4, 5].map((stars): Tier => ({ rank: "low-rank", stars })),
  ...[6, 7, 8].map((stars): Tier => ({ rank: "high-rank", stars })),
  { rank: "g-rank", stars: 11 },
];

/** The Village board's star for one of `VILLAGE_STAGES`. */
export const villageStars = (stage: Tier): number => VILLAGE_STAGES.indexOf(stage) + 1;

/** No limit on either board: everything shows. */
export const NO_LIMIT: QuestProgress = { village: null, guild: null };

/** The progress as a filter: null when neither board is limited. */
export const progressLimit = (p: QuestProgress): QuestProgress | null =>
  p.village || p.guild ? p : null;

const within = (t: Tier, limit: Tier | null) => !limit || compareTiers(t, limit) <= 0;

/**
 * Can a hunter this far make gear that `reach` describes? No progress (null)
 * means no filter. Gear with no known route (Training School gear) is out of
 * reach whatever the progress.
 */
export function canMake(reach: Reach | undefined, progress: QuestProgress | null): boolean {
  if (!progress) return true;
  if (!reach) return false;
  const { village, guild } = progress;
  if (reach.village && within(reach.village, village)) return true;
  if (reach.guild && within(reach.guild, guild)) return true;
  // Both boards: as far as the less advanced one goes (no limit on one: the other's).
  const both = !village
    ? guild
    : !guild
      ? village
      : compareTiers(village, guild) <= 0
        ? village
        : guild;
  if (reach.both && within(reach.both, both)) return true;
  // The Event Quests count only for gear the game's own quests can't make.
  return !reach.village && !reach.guild && !reach.both && !!reach.dlc && within(reach.dlc, both);
}

/**
 * Gear that knows only its earliest point on any track (`min_rank`): a weapon
 * row of another type in a tree. It counts as made on both boards together.
 */
export const reachOfTier = (tier: Tier | undefined): Reach | undefined => tier && { both: tier };

/**
 * The old single Quest progress (one tier on a ladder of both boards, where
 * Village quests counted as Low Rank): the Guild at that tier, and the
 * Village at the same board stars, ★9 only for G Rank.
 */
export function fromSingleTier(tier: Tier | null): QuestProgress {
  if (!tier) return NO_LIMIT;
  const stars = tier.rank === "g-rank" ? 9 : Math.min(tier.stars, tier.rank === "low-rank" ? 6 : 8);
  return { village: VILLAGE_STAGES[stars - 1], guild: stageOf(GUILD_STAGES, tier) };
}

/** One of `stages` equal to a stored tier (so a selector finds it among its choices), or null. */
export function stageOf(stages: readonly Tier[], value: unknown): Tier | null {
  const t = value as Partial<Tier> | null;
  return stages.find((s) => s.rank === t?.rank && s.stars === t?.stars) ?? null;
}

/**
 * The quest rows of a stored set search form. A form from before the rows
 * starts from the Options page's Quest progress, or no limit if it ignored it.
 */
export function savedProgress(
  saved: { villageProgress?: unknown; guildProgress?: unknown; ignoreQuestProgress?: unknown },
  optionsProgress: Tier | null,
): QuestProgress {
  if (!("villageProgress" in saved) && !("guildProgress" in saved)) {
    return saved.ignoreQuestProgress ? NO_LIMIT : fromSingleTier(optionsProgress);
  }
  return {
    village: stageOf(VILLAGE_STAGES, saved.villageProgress),
    guild: stageOf(GUILD_STAGES, saved.guildProgress),
  };
}

/**
 * Where gear is first made, as a hunter short of it would want to hear: its
 * earliest point on the Village, the Guild or both together, and on the
 * Event Quests only when nothing else makes it.
 */
export function firstRoute(
  reach: Reach | undefined,
): { track: AvailabilityTrack; tier: Tier } | undefined {
  let best: { track: AvailabilityTrack; tier: Tier } | undefined;
  for (const track of ["village", "guild", "both"] as const) {
    const tier = reach?.[track];
    if (tier && (!best || compareTiers(tier, best.tier) < 0)) best = { track, tier };
  }
  return best ?? (reach?.dlc && { track: "dlc", tier: reach.dlc });
}

/** The highest armor rank a progress reaches: where the piece picker starts. */
export function topRank(p: QuestProgress | null): GuildRank {
  if (!p?.village || !p.guild) return "g-rank";
  const i = Math.max(GUILD_RANKS.indexOf(p.village.rank), GUILD_RANKS.indexOf(p.guild.rank));
  return GUILD_RANKS[i];
}
