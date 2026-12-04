"use client";

/**
 * The weapon tree sidebar card, with the sort bar (TreeSortBar) over its
 * bottom and, on phones, the weapon type bar (TypeBar) over its top. The
 * bar's menu picks the view (the upgrade tree, or the weapons
 * listed by element or by rarity) and the filters: element, and with a
 * hunter loaded the hunter filter. Rows that don't match the filters are
 * dimmed in place, so the tree's lines and indentation never move; the
 * toolbar's "matches only" leaves them out instead.
 */
import { startTransition, useMemo, useState } from "react";
import Card from "./Card";
import CardBox from "./CardBox";
import ElementGlyph from "./ElementGlyph";
import TreeScroll, { shownRows, TreeBranch } from "./TreeScroll";
import TreeToolbar from "./TreeToolbar";
import TreeSortBar, { type SortSection } from "./TreeSortBar";
import WeaponTreeGroups from "./WeaponTreeGroups";
import WeaponTreeRow from "./WeaponTreeRow";
import TypeBar, { TypeBarSpace, typeBarScrollPadding } from "./TypeBar";
import { SELECTOR_BAR_HEIGHT } from "./SelectorBar";
import { useKeepingActive, useVisibleTree } from "@/hooks/useVisibleTree";
import { branchSlugs, filterRows } from "@/lib/tree-visibility";
import { setNodesCollapsed } from "@/lib/tree-collapse-store";
import { useHunterProgress } from "@/context/HunterProgressContext";
import { TreeFilterContext, WeaponTreeContext } from "@/context/TreeFilterContext";
import {
  ELEMENT_FILTERS,
  filterTree,
  STAR_FILTERS,
  starFilterTier,
  treeRowHref,
  treeRowKey,
  type StarFilterId,
  TREE_FILTERS,
  TREE_VIEWS,
  type ElementFilterId,
  type TreeFilterId,
  type TreeViewId,
} from "@/lib/tree-filter";
import {
  elementFilterCounts,
  groupByElement,
  groupByRarity,
  groupMatchesElementFilter,
  starFilterCounts,
  treeWeapons,
} from "@/lib/tree-groups";
import {
  readElementFilter,
  readMatchesOnly,
  writeMatchesOnly,
  readStarFilter,
  readTreeFilter,
  readTreeView,
  writeElementFilter,
  writeStarFilter,
  writeTreeFilter,
  writeTreeView,
} from "@/lib/tree-filter-store";
import type { WeaponTreeNode } from "@/lib/types";
import { WEAPON_TYPES, type WeaponType } from "@/lib/constants";
import { useT } from "@/context/LanguageContext";

interface Props {
  type: WeaponType;
  /** Null/undefined while the tree loads. */
  tree: WeaponTreeNode[] | null | undefined;
  activeSlug?: string;
}

export default function WeaponTreePanel({ type, tree, activeSlug }: Props) {
  const progress = useHunterProgress();
  const t = useT();
  const tt = t.equipment.tree;
  const basePath = `/blacksmith/${type}/`;
  const starLabel = (f: StarFilterId) => {
    const tier = starFilterTier(f);
    return tier ? t.equipment.tierLabel(tier) : tt.starFilters.all;
  };
  const treeKey = `weapon-${type}`;
  // Read on mount: nothing renders from them until the tree's bundle has
  // loaded, which is never the case on the first (hydrating) render.
  const [view, setView] = useState<TreeViewId>(readTreeView);
  const [element, setElement] = useState<ElementFilterId>(readElementFilter);
  const [hunterFilter, setHunterFilter] = useState<TreeFilterId>(readTreeFilter);
  const [stars, setStars] = useState<StarFilterId>(readStarFilter);
  const [matchesOnly, setMatchesOnly] = useState(readMatchesOnly);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  // The hunter filter waits, unused, while no hunter is loaded.
  const hunter = progress.active ? hunterFilter : "all";

  // The rows the hunter's quest progress (a preference) leaves in.
  const visibleTree = useVisibleTree(tree, type, basePath, activeSlug);
  const weapons = useMemo(
    () => (visibleTree ? treeWeapons(visibleTree, type, basePath) : []),
    [visibleTree, type, basePath],
  );
  const counts = useMemo(() => elementFilterCounts(weapons), [weapons]);
  const starCounts = useMemo(() => starFilterCounts(weapons), [weapons]);

  // craftCheck answers null until a bundle has loaded; the provider hands us
  // a new `progress` when it arrives, which works this out again. Kept
  // otherwise, so opening a weapon leaves the rows (memoised) alone.
  const result = useMemo(
    () =>
      visibleTree
        ? filterTree(visibleTree, type, basePath, progress, { hunter, element, stars })
        : null,
    [visibleTree, type, basePath, progress, hunter, element, stars],
  );

  const groups = useMemo(
    () =>
      view === "element"
        ? groupByElement(weapons).filter((g) => groupMatchesElementFilter(g, element))
        : view === "rarity"
          ? groupByRarity(weapons)
          : null,
    [view, weapons, element],
  );

  // With "matches only" on, the rows the filters would fade are left out.
  const filtering = element !== "all" || stars !== "all" || hunter !== "all";
  const hiding = filtering && matchesOnly;
  const shownTree = useKeepingActive(
    (keepSlug) =>
      hiding && visibleTree && result
        ? filterRows(
            visibleTree,
            (node, from) => !!result.rows.get(treeRowKey(node, from))?.match,
            {
              keepSlug,
              hrefOf: (node) => treeRowHref(node, type, basePath),
            },
          )
        : visibleTree,
    [visibleTree, hiding, result, type, basePath],
    activeSlug,
  );
  const shownGroups = useMemo(
    () =>
      hiding && groups
        ? groups
            .map((group) => ({
              ...group,
              weapons: group.weapons.filter(
                ({ node }) => node.slug === activeSlug || result?.rows.get(node.slug)?.match,
              ),
            }))
            .filter((group) => group.weapons.length > 0)
        : groups,
    [groups, hiding, result, activeSlug],
  );
  const foldAll = (collapsed: boolean) =>
    startTransition(() => {
      if (groups) setFolded(new Set(collapsed ? groups.map((g) => g.key) : []));
      else setNodesCollapsed(treeKey, branchSlugs(shownTree ?? []), collapsed);
    });
  const toggleGroup = (key: string) =>
    setFolded((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const empty = hiding && (shownGroups ?? shownTree)?.length === 0;

  // A new view or filter re-renders the whole list: let the tap paint first,
  // and the list follow (a transition, which yields to the browser).
  const choose = (apply: () => void) => startTransition(apply);

  const sections: SortSection[] = [
    {
      title: tt.sortView,
      options: TREE_VIEWS.map((v) => ({
        key: v,
        label: t.equipment.treeViews[v],
        selected: v === view,
        choose: () => {
          writeTreeView(v);
          choose(() => setView(v));
        },
      })),
    },
    {
      title: tt.sortElement,
      // Elements this tree has none of are left out, unless chosen in another tree.
      options: ELEMENT_FILTERS.filter((f) => f === "all" || f === element || counts[f] > 0).map(
        (f) => ({
          key: f,
          label: t.equipment.treeElementFilters[f],
          glyph: <ElementGlyph filter={f} />,
          count: counts[f],
          selected: f === element,
          choose: () => {
            writeElementFilter(f);
            choose(() => setElement(f));
          },
        }),
      ),
    },
    {
      title: tt.sortStars,
      // Star ranks before any weapon here can be made are left out, unless chosen in another tree.
      options: STAR_FILTERS.filter((f) => f === stars || starCounts.get(f)).map((f) => ({
        key: f,
        label: starLabel(f),
        count: starCounts.get(f) ?? 0,
        selected: f === stars,
        choose: () => {
          writeStarFilter(f);
          choose(() => setStars(f));
        },
      })),
    },
  ];
  if (progress.active) {
    sections.push({
      title: tt.sortHunter,
      options: TREE_FILTERS.map((f) => ({
        key: f.id,
        label: t.equipment.treeFilters[f.id],
        selected: f.id === hunterFilter,
        choose: () => {
          writeTreeFilter(f.id);
          choose(() => setHunterFilter(f.id));
        },
      })),
    });
  }

  const summary = tt.sortSummary(
    [
      t.equipment.treeViews[view],
      element !== "all" && t.equipment.treeElementFilters[element],
      stars !== "all" && starLabel(stars),
      hunter !== "all" && t.equipment.treeFilters[hunter],
    ].filter((part): part is string => !!part),
  );

  return (
    // Takes the tree card's place in .split-page.
    <CardBox data-tree-panel>
      {/* On phones the rows start, and scroll into view, below the type bar. */}
      <Card variant="weapon-tree" bodyClassName={typeBarScrollPadding}>
        <TypeBarSpace />
        {visibleTree && (
          <TreeToolbar
            onExpandAll={() => foldAll(false)}
            onCollapseAll={() => foldAll(true)}
            matchesOnly={
              filtering
                ? {
                    on: matchesOnly,
                    toggle: () => {
                      writeMatchesOnly(!matchesOnly);
                      choose(() => setMatchesOnly(!matchesOnly));
                    },
                  }
                : undefined
            }
          />
        )}
        {/* Each view keeps its own scroll position. */}
        <TreeScroll
          key={view}
          treeKey={view === "tree" ? treeKey : `${treeKey}:${view}`}
          activeSlug={activeSlug}
        >
          <TreeFilterContext.Provider value={result}>
            <WeaponTreeContext.Provider value={shownTree}>
              {shownGroups ? (
                <WeaponTreeGroups
                  groups={shownGroups}
                  folded={folded}
                  toggle={toggleGroup}
                  sectionType={type}
                  basePath={basePath}
                  treeKey={treeKey}
                />
              ) : (
                shownTree?.map((node) => (
                  <TreeBranch key={node.slug} rows={shownRows(node, treeKey, activeSlug)}>
                    <WeaponTreeRow
                      node={node}
                      sectionType={type}
                      basePath={basePath}
                      treeKey={treeKey}
                    />
                  </TreeBranch>
                ))
              )}
              {empty && <p className="px-[16px] text-muted">{tt.noMatches}</p>}
            </WeaponTreeContext.Provider>
          </TreeFilterContext.Provider>
          {/* Room to scroll the last rows clear of the sort bar. */}
          {result && <div style={{ height: SELECTOR_BAR_HEIGHT }} aria-hidden="true" />}
        </TreeScroll>
      </Card>

      <TypeBar
        types={WEAPON_TYPES}
        current={type}
        href={(option) => `/blacksmith/${option}/`}
        name={(option) => t.common.weaponTypes[option]}
        labels={{
          group: t.equipment.nav.weaponType,
          previous: t.equipment.nav.previousWeaponType,
          next: t.equipment.nav.nextWeaponType,
          choose: t.equipment.nav.chooseWeaponType,
          grid: t.equipment.nav.weaponTypes,
        }}
      />

      {result && (
        <TreeSortBar
          sections={sections}
          summary={summary}
          count={`${result.matched}/${result.total}`}
          label={tt.sortBarLabel(summary, tt.filterCount(result.matched, result.total))}
          menuLabel={tt.sortMenu}
        />
      )}
    </CardBox>
  );
}
