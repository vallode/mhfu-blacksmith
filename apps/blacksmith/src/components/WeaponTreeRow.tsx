"use client";

import { memo, useEffect, useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import Icon from "./Icon";
import { cn } from "@/lib/cn";
import { filterFade, filteredOut, TREE_ROW_HEIGHT } from "@/styles/list";
import { prefetchBundle } from "@/lib/client-data";
import { isNodeCollapsed, onNodeCollapsed, setNodeCollapsed } from "@/lib/tree-collapse-store";
import { useActiveRowBelow, useIsActiveRow } from "@/context/ActiveRowContext";
import { useHunterProgress } from "@/context/HunterProgressContext";
import { useTreeFilterResult, useWeaponTree } from "@/context/TreeFilterContext";
import { usePreferences } from "@/context/PreferencesContext";
import { useLocale } from "@/context/LanguageContext";
import type { MaterialCheck } from "@/lib/hunter-progress";
import { rowStatus, treeRowKey } from "@/lib/tree-filter";
import { rowsAbove } from "@/lib/tree-visibility";
import { isAvailable } from "@/lib/min-rank";
import type { WeaponTreeNode } from "@/lib/types";
import type { GameTextKind } from "@/lib/i18n/game-text";

interface WeaponTreeRowProps {
  node: WeaponTreeNode;
  sectionType: string;
  basePath: string;
  /** Same key TreeScroll uses for this tree; persists collapse state across navigation. */
  treeKey: string;
  /** The enclosing row's page, if any: the weapon this one is upgraded from. */
  parentHref?: string;
  /** Rendered inside another row's branch (draws the connector lines). */
  nested?: boolean;
  /** A later sibling follows, so the vertical connector runs on past this row. */
  hasNextSibling?: boolean;
  /**
   * Let the router scroll the page to the new page on click (the default).
   * Pages that stack the detail card below the tree on phones (decorations)
   * turn it off, or the page would jump down to it.
   */
  scroll?: boolean;
  /**
   * The weapon has a row higher up the same list (a dual-element weapon in
   * the by-element view): that one gets the id TreeScroll looks up.
   */
  listedAgain?: boolean;
}

// Each row is a full-width line with a highlight strip drawn by ::before.
// On desktop the strip spans the whole tree card regardless of indentation:
// it is anchored to the row's right edge and is as wide as the card
// (half the viewport, minus the page gutter and the gap between cards).
// Rows a tree filter (WeaponTreePanel) rules out fade in place, so the
// connector lines and indentation never move.
const rowBase = [
  "relative flex w-full min-w-max flex-row items-center pr-[0.9rem] text-white",
  filterFade,
  "before:absolute before:top-0 before:left-[calc(100%-50vw+2.3rem+0.65rem)] before:z-0 before:block before:h-full before:w-[calc(50vw-2.3rem-0.65rem)] before:bg-transparent",
  "mobile:before:left-0 mobile:before:w-full",
  "hover:before:hover-glow focus:before:hover-glow",
].join(" ");

// Tree connectors from the parent's toggle down to this row: a vertical line
// (::before) and a horizontal stub (::after) in the card's line colour.
const connector = [
  "relative",
  "before:absolute before:top-0 before:-left-4 before:-z-1 before:block before:h-[19px] before:w-[3px] before:bg-line",
  "after:absolute after:top-[19px] after:-left-4 after:-z-1 after:block after:h-[3px] after:w-4 after:bg-line",
].join(" ");

/** The game text kind of a tree's names: the tree is weapons, armor or decorations. */
function gameTextKind(basePath: string): GameTextKind {
  if (basePath.startsWith("/armorsmith/")) return "armor";
  if (basePath.startsWith("/decorations/")) return "decoration";
  return "weapon";
}

/** Map a tree-row href to its data bundle, so we can warm the cache on hover. */
function bundleForHref(node: WeaponTreeNode, basePath: string): string | null {
  if (basePath.startsWith("/blacksmith/")) return `weapon-${node.type}`;
  if (basePath.startsWith("/armorsmith/")) {
    // basePath is /armorsmith/<slot>/<rank>/ — the tree stays within one
    // bundle — or /armorsmith/<slot>/ in the all-rank views, whose slugs are
    // <rank>/<slug>.
    const rank = node.slug.includes("/") ? node.slug.split("/")[0] : basePath.split("/")[3];
    return `armor-${node.type}-${rank}`;
  }
  if (basePath.startsWith("/decorations/")) return "decorations";
  return null;
}

/**
 * Materials for the hunter's best way to make a weapon (its create recipe, or
 * its improve recipe from an owned parent): one square each, filled when the item box has enough and hollow
 * when short. Pushed to the row's right edge.
 */
function MaterialPips({
  materials,
  className,
}: {
  materials: MaterialCheck[];
  className?: string;
}) {
  const have = materials.filter((m) => m.have >= m.need).length;
  const { t, game } = useLocale();
  return (
    <span
      className={cn(
        "relative z-10 ml-auto flex flex-[0_0_auto] items-center gap-[3px] pl-4 opacity-60",
        className,
      )}
      role="img"
      aria-label={t.equipment.tree.materialsOwned(have, materials.length)}
      title={materials
        .map(
          (m) =>
            `${game.name("item", m.name)}: ${Number.isFinite(m.have) ? m.have : "∞"}/${m.need}`,
        )
        .join("\n")}
    >
      {materials.map((m, i) => (
        <span
          key={i}
          className={cn(
            "size-[8px] border border-rarity-9",
            m.have >= m.need && "border-positive bg-positive",
          )}
        />
      ))}
    </span>
  );
}

/**
 * A dim bracketed control after a row's name ([-], [+], [↑]). Rows are links,
 * so activating it (click, Enter or Space) never also follows the link.
 */
function RowButton({
  label,
  title,
  onActivate,
  children,
}: {
  label: string;
  title?: string;
  onActivate: () => void;
  children: React.ReactNode;
}) {
  const activate = (event: { preventDefault(): void; stopPropagation(): void }) => {
    event.preventDefault();
    event.stopPropagation();
    onActivate();
  };
  return (
    <p
      className="cursor-pointer px-[3px] opacity-20"
      role="button"
      tabIndex={0}
      aria-label={label}
      title={title}
      onClick={activate}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") activate(event);
      }}
    >
      {children}
    </p>
  );
}

/**
 * One row of a tree, and its branch. Memoised, and told which row is open by
 * the enclosing TreeScroll (ActiveRowContext) rather than a prop, so opening
 * an item re-renders the rows whose highlight changes, not the whole tree.
 */
const WeaponTreeRow = memo(function WeaponTreeRow({
  node,
  sectionType,
  basePath,
  treeKey,
  parentHref,
  nested = false,
  hasNextSibling = false,
  scroll = true,
  listedAgain = false,
}: WeaponTreeRowProps) {
  // A branch holding the active row opens, so arriving at a weapon (from the
  // global search, say) shows it even if its branch was collapsed earlier:
  // open from the start when it mounts, and stored as open before paint,
  // whether the row is new or was already on the page.
  const activeBelow = useActiveRowBelow(node);
  const [collapsed, setCollapsed] = useState(
    () => !activeBelow && isNodeCollapsed(treeKey, node.slug),
  );
  useLayoutEffect(() => {
    if (!activeBelow) return;
    setCollapsed(false);
    if (isNodeCollapsed(treeKey, node.slug)) setNodeCollapsed(treeKey, node.slug, false);
  }, [activeBelow, treeKey, node.slug]);
  // Another row (an alias revealing its weapon) can open this branch.
  useEffect(() => onNodeCollapsed(treeKey, node.slug, setCollapsed), [treeKey, node.slug]);
  const tree = useWeaponTree();

  const isActive = useIsActiveRow(node.slug);
  // Cross-type rows in a weapon tree are weapons too.
  const nameKind = gameTextKind(basePath);

  // Markers for the loaded hunter: owned pieces, and weapons they can forge
  // or upgrade with what's in their item box right now. In a
  // filtered weapon tree the panel has already worked this out for every row.
  // The Options page can turn either marker off; the tree filter still works.
  const progress = useHunterProgress();
  const { t, game, formatNumber } = useLocale();
  const tt = t.equipment.tree;
  const { markOwned, showCraftProgress, questProgress, hideOutOfReach } = usePreferences().prefs;
  const from = node.parentHref ?? parentHref;
  const filtered = useTreeFilterResult()?.rows.get(treeRowKey(node, from));
  const status = filtered ?? rowStatus(node, sectionType, basePath, from, progress);
  const { href, external: isExternal } = status;
  const owned = markOwned && status.owned;
  const craft = showCraftProgress ? status.craft : null;
  // The page's own row stays bright, whatever the filter.
  const dimmed = filtered ? !filtered.match : !!node.dimmed && !isActive;
  // Past the hunter's quest progress: faded in place, unless the Options
  // page has those rows hidden instead (useVisibleTree).
  const outOfReach = !hideOutOfReach && !isActive && !isAvailable(node.min_rank, questProgress);
  const showPips = craft != null && craft.status !== "unknown";
  const ready = craft?.status === "ready" ? craft : null;
  // Weapons are forged; jewels are made.
  const jewel = sectionType === "decoration";

  // Subscribed above, so this also updates `collapsed`.
  const onToggle = () => setNodeCollapsed(treeKey, node.slug, !collapsed);

  // An alias row's upgrades are listed at the weapon's first row, further up:
  // open any collapsed branches above that row (rendered before we look for
  // it), bring it into view and focus it, which highlights it.
  const onAliasActivate = () => {
    flushSync(() => {
      for (const row of rowsAbove(tree ?? [], node.slug) ?? []) {
        if (isNodeCollapsed(treeKey, row.slug)) setNodeCollapsed(treeKey, row.slug, false);
      }
    });
    const first = document.getElementById(node.slug);
    first?.scrollIntoView({ block: "center" });
    first?.focus({ preventScroll: true });
  };

  const onPointerEnter = href
    ? () => {
        const file = bundleForHref(node, isExternal ? `/blacksmith/${node.type}/` : basePath);
        if (file) prefetchBundle(file);
      }
    : undefined;

  const rowClass = cn(
    rowBase,
    // Weapons from another tree (e.g. a cross-type upgrade) are dimmed.
    isExternal && "text-muted",
    // The current page's row keeps a steady (non-pulsing) highlight.
    isActive && "before:animate-none before:[background:var(--gradient-hover-glow)]",
    // Ruled out by the tree filter, or by the hunter's quest progress.
    (dimmed || outOfReach) && filteredOut,
  );

  const inner = (
    <>
      {node.rarity && (
        <Icon
          type={node.type}
          size="mini"
          rarity={node.rarity}
          color={node.color}
          element={node.element}
        />
      )}
      {/* Owned pieces get gold names, as in the game's lists. */}
      <p className={cn("truncate", owned && "text-gold")}>{game.name(nameKind, node.name)}</p>
      {owned && <span className="sr-only">{tt.ownedNote}</span>}
      {outOfReach && <span className="sr-only">{tt.outOfReachNote}</span>}
      {ready && (
        <span className="sr-only">
          {ready.via === "upgrade" ? tt.canUpgradeNote : jewel ? tt.canMakeNote : tt.canForgeNote}
        </span>
      )}
      {node.children && (
        <RowButton label={collapsed ? tt.expand : tt.collapse} onActivate={onToggle}>
          {collapsed ? "[+]" : "[-]"}
        </RowButton>
      )}
      {/* No marker when the weapon's first row has been filtered out of the list. */}
      {node.alias && (!tree || rowsAbove(tree, node.slug)) && (
        <RowButton label={tt.aliasLabel} title={tt.aliasTitle} onActivate={onAliasActivate}>
          [↑]
        </RowButton>
      )}
      {/* Armor: max defence, right-aligned, unless the craft pips take its place. */}
      {node.max_defence !== undefined && !showPips && (
        <span
          className="relative z-10 ml-auto pl-4 text-muted"
          title={tt.maxDefenceTitle(node.max_defence)}
        >
          <span className="sr-only">{tt.maxDefence} </span>
          {node.max_defence}
        </span>
      )}
      {showPips && <MaterialPips materials={craft.materials} />}
    </>
  );

  return (
    <li className={nested ? cn(connector, hasNextSibling && "before:h-full") : undefined}>
      {href ? (
        <Link
          // An alias row repeats a weapon listed above: only the first gets the
          // id that TreeScroll and the alias marker look up.
          id={node.alias || listedAgain ? undefined : node.slug}
          className={rowClass}
          style={{ height: TREE_ROW_HEIGHT }}
          href={href}
          prefetch={false}
          scroll={scroll}
          title={
            ready
              ? (ready.via === "upgrade"
                  ? tt.canUpgradeTitle
                  : jewel
                    ? tt.canMakeTitle
                    : tt.canForgeTitle)(formatNumber(ready.cost))
              : owned
                ? jewel
                  ? tt.ownedJewelTitle
                  : tt.ownedTitle
                : undefined
          }
          onPointerEnter={onPointerEnter}
          onFocus={onPointerEnter}
        >
          {inner}
        </Link>
      ) : (
        <span
          id={node.alias || listedAgain ? undefined : node.slug}
          className={rowClass}
          style={{ height: TREE_ROW_HEIGHT }}
        >
          {inner}
        </span>
      )}

      {node.children && !collapsed && (
        <ul>
          {node.children.map((child, i) => (
            <WeaponTreeRow
              key={child.slug}
              node={child}
              sectionType={sectionType}
              basePath={basePath}
              treeKey={treeKey}
              parentHref={href}
              nested
              hasNextSibling={i < node.children!.length - 1}
              scroll={scroll}
            />
          ))}
        </ul>
      )}
    </li>
  );
});

export default WeaponTreeRow;
