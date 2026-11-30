/**
 * List rows a filter rules out (the weapon tree's hunter filter, the monster
 * lists' Captured and Hunted) fade in place rather than leave the list.
 */
export const filterFade = "transition-opacity duration-150 ease-out motion-reduce:transition-none";

/** A row the filter rules out. */
export const filteredOut = "opacity-30";

/**
 * A tree row's height in px (WeaponTreeRow), which TreeBranch also sizes the
 * rows it skips by.
 */
export const TREE_ROW_HEIGHT = 38;

/**
 * A list's sticky section header (the Veggie Elder's and the kitchen's
 * categories), drawn over the rows as they scroll under it.
 */
export const listHeader = [
  "sticky top-0 z-20 -ml-[13px] flex h-[34px] w-[calc(100%+13px)] items-center border-b-2 border-black/40 px-5 text-sub tracking-[0.12em] text-parchment uppercase",
  "[background:linear-gradient(var(--color-selector),var(--color-selector)),var(--color-sheet)]",
].join(" ");
