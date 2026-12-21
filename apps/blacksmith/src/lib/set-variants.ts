/**
 * Near-duplicate results, for stepping through a search's sets: a set that
 * differs from a better one in only one armor piece is one of its variants,
 * listed under it rather than as a set of its own. This only groups the list
 * the search returned (lib/set-search.ts), best first: it changes neither the
 * sets nor their order, and the best of each group leads it.
 *
 * Pure and language-free, like set-search.ts.
 */
import type { ArmorSet } from "./set-search";

/** A leading set and its variants, by index into the results. */
export interface SetGroup {
  leader: number;
  /** Sets that differ from the leader in one armor piece, best first. */
  variants: number[];
}

/** The armor slots (indices into `pieces`) in which two sets use different pieces. */
export function differingPieces(
  a: Pick<ArmorSet, "pieces">,
  b: Pick<ArmorSet, "pieces">,
): number[] {
  const slots: number[] = [];
  const n = Math.max(a.pieces.length, b.pieces.length);
  for (let i = 0; i < n; i++) if (a.pieces[i]?.id !== b.pieces[i]?.id) slots.push(i);
  return slots;
}

/**
 * Group `sets` (best first): each set joins the first, best group whose
 * leader it differs from in exactly one piece, or else leads a group of its
 * own. Only leaders gather variants, so every variant is one piece away from
 * the set listed above it, and groups keep the order of their leaders.
 */
export function groupVariants(sets: Pick<ArmorSet, "pieces">[]): SetGroup[] {
  const groups: SetGroup[] = [];
  sets.forEach((set, i) => {
    const group = groups.find((g) => differingPieces(sets[g.leader], set).length === 1);
    if (group) group.variants.push(i);
    else groups.push({ leader: i, variants: [] });
  });
  return groups;
}

/**
 * Where result `index` is in `groups`: its group's position, and its place
 * in the group (0 for the leader, then its variants). Null when no group
 * holds it.
 */
export function placeOf(
  groups: SetGroup[],
  index: number,
): { group: number; member: number } | null {
  for (const [group, g] of groups.entries()) {
    if (g.leader === index) return { group, member: 0 };
    const v = g.variants.indexOf(index);
    if (v >= 0) return { group, member: v + 1 };
  }
  return null;
}

/** A group's sets, by index into the results: the leader, then its variants. */
export const membersOf = (group: SetGroup): number[] => [group.leader, ...group.variants];
