/**
 * The lists the motion controls step through: all of a model's motions, or
 * with attacks, the motions that attack and the rest, each stepped through
 * on its own (only when both have motions in them). No three.js or React.
 */
import type { MotionList } from "@/components/MotionControls";
import type { MotionGroup, MotionState } from "./types";

export interface MotionLists {
  lists: MotionList[];
  /** The list of the motion shown, or "all" when not split. */
  active: MotionList["kind"];
  /**
   * Where going to `position` of list `kind` leads: the motion to select,
   * and the motion shown, to `remember` as the last of its group when
   * moving to the other.
   */
  go: (
    kind: MotionList["kind"],
    position: number,
  ) => { index: number; remember?: { group: MotionGroup; index: number } } | null;
}

export function motionLists(
  motion: MotionState | null,
  attackSlots: ReadonlySet<number>,
  /** The motion last shown in each group, to come back to it. */
  lastInGroup: Partial<Record<MotionGroup, number>>,
): MotionLists {
  const split =
    motion && !motion.motions
      ? {
          moves: motion.slots.flatMap((slot, i) => (attackSlots.has(slot) ? [] : [i])),
          attacks: motion.slots.flatMap((slot, i) => (attackSlots.has(slot) ? [i] : [])),
        }
      : null;
  const groups = split && split.moves.length > 0 && split.attacks.length > 0 ? split : null;
  const group: MotionGroup | null =
    groups && motion ? (attackSlots.has(motion.slot) ? "attacks" : "moves") : null;
  /** Where list `kind` stands: at the motion shown, or the one it last showed. */
  const positionIn = (kind: MotionGroup) => {
    const list = groups![kind];
    const at = list.indexOf(kind === group ? motion!.index : (lastInGroup[kind] ?? -1));
    return Math.max(0, at);
  };
  const lists: MotionList[] = !motion
    ? []
    : groups
      ? (["moves", "attacks"] as const).map((kind) => ({
          kind,
          position: positionIn(kind),
          count: groups[kind].length,
        }))
      : [{ kind: "all", position: motion.index, count: motion.count }];
  return {
    lists,
    active: group ?? "all",
    go: (kind, position) => {
      if (!motion) return null;
      if (kind === "all" || !groups) return { index: position };
      const list = groups[kind];
      const index = list[(position + list.length) % list.length]!;
      return group && kind !== group
        ? { index, remember: { group, index: motion.index } }
        : { index };
    },
  };
}
