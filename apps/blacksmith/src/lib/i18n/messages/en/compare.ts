import type { CompareRow } from "@/lib/weapon-compare";

/** /compare/: weapons side by side, and the weapon pages' Compare button. */
export const compare = {
  title: "Compare Weapons",
  addWeapon: "Add a weapon",
  removeWeapon: (name: string) => `Remove ${name}`,
  makeBaseline: "Compare to this",
  makeBaselineLabel: (name: string) => `Compare the others to ${name}`,
  baseline: "Baseline",
  clear: "Clear",
  share: "Share",
  linkCopied: "Link copied",
  linkCopiedNote: "Paste it anywhere to share this comparison.",
  copyLink: "Copy this link",
  empty: "Pick two or more weapons to set them side by side.",
  emptyHint: "Each weapon's page has a Compare button too.",
  full: "Four weapons are picked: remove one to add another.",
  notFound: "No such weapon",
  rows: {
    attack: "Attack",
    effectiveRaw: "Effective raw",
    effectiveRawPlus: "Eff. raw (Sharp +1)",
    affinity: "Affinity",
    element: "Element",
    elementHit: "Element per hit",
    sharpness: "Sharpness",
    slots: "Slots",
    defenseBonus: "Defense bonus",
    reload: "Reload",
    recoil: "Recoil",
    rarity: "Rarity",
    cost: "Cost",
  } satisfies Record<CompareRow, string>,
  /** Rows that aren't numbers. */
  shelling: "Shelling",
  notes: "Notes",
  /** "Normal Lv3" */
  shellingValue: (type: string, level: string) => `${type} Lv${level}`,
  none: "—",
  best: "Best of these",
  better: (by: string) => `${by} better than the baseline`,
  worse: (by: string) => `${by} worse than the baseline`,
  /** The weapon pages' button. */
  button: {
    add: "Add to comparison",
    remove: "Remove from comparison",
    added: (name: string) => `${name} added to the comparison.`,
    removed: (name: string) => `${name} removed from the comparison.`,
    full: "Four weapons are already picked.",
    saveFailed: "Couldn't save the comparison in this browser.",
    view: "Compare",
  },
};
