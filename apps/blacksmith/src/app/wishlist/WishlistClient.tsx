"use client";

/**
 * The wishlist page: the weapons, armor, decorations and items the player
 * starred, each piece of gear with the recipe to make it by (for an upgrade,
 * the weapon to start from; for a decoration or item, how many to have); every
 * material they add up to, with what the loaded hunter already has and the
 * best ways to get the rest; and the monsters and maps that give the most of
 * what's missing. The list lives in localStorage (wishlist-store.ts); the
 * sums and rankings are wishlist.ts.
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSectionHref } from "@/app/MenuLink";
import Card from "@/components/Card";
import CardBox from "@/components/CardBox";
import Icon from "@/components/Icon";
import Loading from "@/components/Loading";
import MapIcon from "@/components/MapIcon";
import { useGameText, useLocale, useT } from "@/context/LanguageContext";
import { usePreferences } from "@/context/PreferencesContext";
import { useSave } from "@/context/SaveContext";
import {
  getBundle,
  getDictionaries,
  peekBundle,
  peekDictionaries,
  useCombinations,
  useItemPlaces,
  useItems,
  useItemSources,
  useQuests,
  decodeWeaponBundle,
  type ItemLookup,
  type ResolvedItem,
} from "@/lib/client-data";
import { rewardConditionText } from "@/lib/quests";
import { cn } from "@/lib/cn";
import { WEAPON_TYPES } from "@/lib/constants";
import { useEquipmentIds } from "@/lib/equipment";
import { ownedHrefs, ownedItemCounts } from "@/lib/hunter-progress";
import type { GameText } from "@/lib/i18n/game-text";
import type { Messages } from "@/lib/i18n/messages";
import {
  decodeArmor,
  decodeDecoration,
  decodeTree,
  type ArmorBundle,
  type Bundle,
  type DecorationBundle,
  type Dictionaries,
  type WeaponBundle,
} from "@/lib/schema";
import type { ArmorPiece, Decoration, Weapon } from "@/lib/types";
import {
  armorSteps,
  bestDestinations,
  decorationNeed,
  decorationSteps,
  defaultRecipe,
  entryCount,
  entryHref,
  entryKey,
  itemWays,
  MAX_ENTRY_COUNT,
  stepsDone,
  untickedMade,
  recipesOf,
  totalCost,
  totalMaterials,
  treeParents,
  upgradeAncestors,
  weaponSteps,
  type Ancestor,
  type CraftStep,
  type Destination,
  type Gear,
  type GearEntry,
  type ItemEntry,
  type MaterialNeed,
  type Recipe,
  type Way,
} from "@/lib/wishlist";
import { useWishlist, type Wishlist } from "@/lib/wishlist-store";
import * as ui from "@/styles/settings";
import {
  dropSourceLabel,
  farmLabel,
  farmPointName,
  groundName,
  groupLabel,
} from "../items/source-labels";

// ---------------------------------------------------------------------------
// Loading the gear
// ---------------------------------------------------------------------------

const bundleFile = (e: GearEntry) =>
  e.kind === "weapon"
    ? `weapon-${e.type}`
    : e.kind === "armor"
      ? `armor-${e.slot}-${e.rank}`
      : "decorations";

/** Each armor and decoration bundle's gear, decoded once. */
const decoded = new WeakMap<ArmorBundle | DecorationBundle, Gear[]>();

function decodeBundle(bundle: Bundle, dict: Dictionaries): Gear[] {
  if (bundle.kind === "weapon") return decodeWeaponBundle(bundle, dict);
  const b = bundle as ArmorBundle | DecorationBundle;
  let list = decoded.get(b);
  if (!list) {
    list =
      b.kind === "decoration"
        ? b.items.map((d) => decodeDecoration(dict, d))
        : b.items.map((a) => decodeArmor(dict, a, b.slot));
    decoded.set(b, list);
  }
  return list;
}

/** Every weapon by name, with its tree parent as `improve_from`, once every type has loaded. */
let allWeaponsByName: Map<string, Weapon> | null = null;

/**
 * Every loaded weapon by name, each a copy with its tree parent as
 * `improve_from` (the bundles leave it out). Built from whichever weapon
 * bundles have loaded; kept once all of them have.
 */
function weaponsByName(dict: Dictionaries): Map<string, Weapon> {
  if (allWeaponsByName) return allWeaponsByName;
  const bundles = WEAPON_TYPES.flatMap((t) => {
    const b = peekBundle(`weapon-${t}`) as WeaponBundle | null;
    return b ? [b] : [];
  });
  const parents = treeParents(bundles.map((b) => decodeTree(b.tree, b.type)));
  const byName = new Map<string, Weapon>();
  for (const b of bundles) {
    for (const w of decodeWeaponBundle(b, dict)) {
      byName.set(w.name, { ...w, improve_from: parents.get(w.name) ?? null });
    }
  }
  if (bundles.length === WEAPON_TYPES.length) allWeaponsByName = byName;
  return byName;
}

interface LoadedGear {
  /** Each needed bundle's gear, by bundle file */
  bundles: Map<string, Gear[]>;
  /** Every loaded weapon by name (empty when the wishlist has none) */
  byName: Map<string, Weapon>;
}

/** The decoded gear of the entries' own bundles, or null while any is loading. */
function loadedGear(filesKey: string, weapons: boolean): LoadedGear | null {
  const dict = peekDictionaries();
  if (!dict) return null;
  const bundles = new Map<string, Gear[]>();
  for (const f of filesKey ? filesKey.split(",") : []) {
    const b = peekBundle(f);
    if (!b) return null;
    bundles.set(f, decodeBundle(b, dict));
  }
  return { bundles, byName: weapons ? weaponsByName(dict) : new Map() };
}

function useGearBundles(entries: GearEntry[]): {
  gear: LoadedGear | null;
  error: boolean;
  retry: () => void;
} {
  const weapons = entries.some((e) => e.kind === "weapon");
  const filesKey = [...new Set(entries.map(bundleFile))].sort().join(",");
  const [loads, setLoads] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setError(false);
    const list = filesKey ? filesKey.split(",") : [];
    Promise.all([getDictionaries(), ...list.map(getBundle)]).then(
      () => !cancelled && setLoads((n) => n + 1),
      () => !cancelled && setError(true),
    );
    // Every other weapon type too, for upgrade paths that cross types (Dual
    // Blades from Sword and Shield); one that fails only shortens those paths.
    if (weapons) {
      for (const t of WEAPON_TYPES) {
        getBundle(`weapon-${t}`).then(
          () => !cancelled && setLoads((n) => n + 1),
          () => {},
        );
      }
    }
    return () => {
      cancelled = true;
    };
  }, [filesKey, weapons, attempt]);

  // `loads` re-reads the cache once a fetch lands.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const gear = useMemo(() => loadedGear(filesKey, weapons), [filesKey, weapons, loads]);
  return { gear, error: error && !gear, retry: () => setAttempt((n) => n + 1) };
}

// ---------------------------------------------------------------------------
// Resolving entries
// ---------------------------------------------------------------------------

interface GearRow {
  kind: "gear";
  entry: GearEntry;
  key: string;
  href: string;
  /** null when the data no longer has it */
  gear: Gear | null;
  recipes: Recipe[];
  recipe: Recipe | undefined;
  /** Upgrades: the weapons up its tree, nearest first */
  ancestors: Ancestor[];
  /** Upgrades: where the path starts (see `WeaponEntry.from`) */
  from: string | null | undefined;
  steps: CraftStep[];
  /** How many of `steps`, from the first, are made: ticked off, or up to one the hunter owns */
  done: number;
  /** How many of `steps`, from the first, the loaded hunter is past (`stepsDone`) */
  fromSave: number;
  /** How many the entry wants (decorations; one for the rest) */
  count: number;
  /** Decorations: how many the loaded hunter has free, in their item box and pouch (null without a save) */
  have: number | null;
  /** The loaded hunter has it already (for a decoration, `count` of it) */
  owned: boolean;
}

interface ItemRow {
  kind: "item";
  entry: ItemEntry;
  key: string;
  href: string;
  /** null when the item data is unavailable or no longer has it */
  item: ResolvedItem | null;
  count: number;
}

type WishlistRow = GearRow | ItemRow;

function resolveRows(
  entries: GearEntry[],
  { bundles, byName }: LoadedGear,
  owned: Set<string> | null,
  /** The loaded hunter's item box and pouch, by item ID */
  items: Map<number, number> | null,
): GearRow[] {
  return entries.map((entry) => {
    const key = entryKey(entry);
    const href = entryHref(entry);
    const list = bundles.get(bundleFile(entry)) ?? [];
    const listed = list.find((g) => g.slug === entry.slug) ?? null;
    // A weapon as `byName` has it: with its tree parent.
    const found = (listed && entry.kind === "weapon" && byName.get(listed.name)) || listed;
    const row: GearRow = {
      kind: "gear",
      entry,
      key,
      href,
      gear: found,
      recipes: [],
      recipe: undefined,
      ancestors: [],
      from: undefined,
      steps: [],
      done: 0,
      fromSave: 0,
      count: entryCount(entry),
      have: null,
      owned: owned?.has(href) ?? false,
    };
    if (!found) return row;
    row.recipes = recipesOf(found);
    if (entry.kind === "decoration") {
      const deco = found as Decoration;
      const id = deco.item_id;
      row.have = items && id !== undefined ? (items.get(id) ?? 0) : null;
      const { toMake, owned: enough } = decorationNeed(row.count, row.have);
      row.owned = enough;
      row.recipe =
        entry.recipe && row.recipes.includes(entry.recipe) ? entry.recipe : defaultRecipe(found);
      if (row.recipe) row.steps = decorationSteps(deco, href, row.recipe, toMake);
      return row;
    }
    if (entry.kind === "armor") {
      row.recipe =
        entry.recipe && row.recipes.includes(entry.recipe) ? entry.recipe : defaultRecipe(found);
      if (row.recipe) row.steps = armorSteps(found as ArmorPiece, href, row.recipe);
      return row;
    }
    const weapon = found as Weapon;
    row.ancestors = upgradeAncestors(weapon, byName);
    // Unless chosen: upgrade when the hunter has a weapon up the tree, else create where it can.
    const ownsAncestor = row.ancestors.some((a) => owned?.has(a.href));
    row.recipe =
      entry.recipe && row.recipes.includes(entry.recipe)
        ? entry.recipe
        : ownsAncestor && row.recipes.includes("improve")
          ? "improve"
          : defaultRecipe(found);
    if (!row.recipe) return row;
    if (row.recipe === "improve") {
      // Unless chosen: the nearest weapon up the tree the hunter owns, else the one just before.
      const chosen =
        entry.from === null || row.ancestors.some((a) => a.slug === entry.from)
          ? entry.from
          : undefined;
      row.from =
        chosen !== undefined
          ? chosen
          : (row.ancestors.find((a) => owned?.has(a.href))?.slug ?? row.ancestors[0]?.slug);
    }
    row.steps = weaponSteps(weapon, row.recipe, row.from, byName);
    ({ done: row.done, fromSave: row.fromSave } = stepsDone(row.steps, entry.made, owned));
    return row;
  });
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function WishlistClient() {
  const wishlist = useWishlist();
  const entries = wishlist.entries;
  const gearEntries = useMemo(
    () => (entries ?? []).filter((e): e is GearEntry => e.kind !== "item"),
    [entries],
  );
  const { gear, error: gearError, retry } = useGearBundles(gearEntries);
  const { items, error: itemsError } = useItems();
  const { sources } = useItemSources();
  const { places } = useItemPlaces();
  const { combinations } = useCombinations();
  const { quests } = useQuests();
  const questById = useMemo(() => new Map(quests?.map((q) => [q.id, q])), [quests]);
  const { save } = useSave();
  const { showMaterialCounts } = usePreferences().prefs;
  // The last weapon type viewed, not /blacksmith/, which would show the default type first.
  const weaponsHref = useSectionHref("weapons");
  const { ids } = useEquipmentIds(!!save);
  const t = useT();
  const tw = t.items.wishlist;
  const game = useGameText();

  const owned = useMemo(
    () => (showMaterialCounts ? ownedItemCounts(save) : null),
    [showMaterialCounts, save],
  );
  const ownedGear = useMemo(() => (ids && save ? ownedHrefs(ids, save) : null), [ids, save]);

  // Jewels are items: counted from the item box only when material counts are on.
  const gearRows = useMemo(
    () => (gear ? resolveRows(gearEntries, gear, ownedGear, owned) : null),
    [gearEntries, gear, ownedGear, owned],
  );
  const rows = useMemo((): WishlistRow[] | null => {
    if (!entries || !gearRows) return null;
    const byKey = new Map(gearRows.map((r) => [r.key, r]));
    return entries.map((entry) => {
      if (entry.kind !== "item") return byKey.get(entryKey(entry))!;
      return {
        kind: "item",
        entry,
        key: entryKey(entry),
        href: entryHref(entry),
        item: items?.bySlug(entry.slug) ?? null,
        count: entryCount(entry),
      };
    });
  }, [entries, gearRows, items]);

  const plan = useMemo(() => {
    if (!rows || !items) return null;
    const crafts = rows
      .filter((r): r is GearRow => r.kind === "gear")
      .filter((r) => r.gear && !r.owned && r.steps.length > 0)
      .map((r) => ({ gear: r.gear!.name, steps: r.steps.slice(r.done) }));
    const wantedItems = rows.flatMap((r) =>
      r.kind === "item" && r.item ? [{ ...r.item, amount: r.count }] : [],
    );
    const needs = totalMaterials(crafts, items.idOf, wantedItems).map((need) => {
      const id = need.itemId;
      const ways =
        id === undefined
          ? []
          : itemWays(
              sources?.get(id),
              places?.get(id),
              combinations?.byItem.get(id)?.madeFrom,
              items,
              questById,
            );
      const have = owned && id !== undefined ? (owned.get(id) ?? 0) : null;
      const short = have === null ? need.amount : Math.max(0, need.amount - have);
      return { need, ways, have, short };
    });
    // Still to get first, then the ones already in hand; each in the order first needed.
    needs.sort((a, b) => Number(a.short === 0) - Number(b.short === 0));
    const missing = needs.filter((n) => n.short > 0);
    return {
      cost: totalCost(crafts),
      needs,
      missing: missing.length,
      destinations: sources || places ? bestDestinations(missing) : [],
    };
  }, [rows, items, sources, places, combinations, questById, owned]);

  // The gear's names in the site's language, by English name, as a material's `for` lists them.
  const gearNames = useMemo(
    () =>
      new Map(
        (rows ?? []).flatMap((r) =>
          r.kind === "gear" && r.gear
            ? [[r.gear.name, game.name(r.entry.kind, r.gear.name)] as const]
            : [],
        ),
      ),
    [rows, game],
  );

  return (
    <div className="flex w-full max-w-[120rem] flex-col gap-[1.3rem]">
      {entries === null ||
      (entries.length > 0 &&
        (!rows || (entries.some((e) => e.kind === "item") && !items && !itemsError)) &&
        !gearError) ? (
        <WishCard title={tw.title}>
          <Loading>{t.common.loading}</Loading>
        </WishCard>
      ) : entries.length === 0 ? (
        <WishCard title={tw.title}>
          <p className={ui.note}>{tw.empty}</p>
          <div className={ui.actions}>
            <Link href={weaponsHref} className={ui.button}>
              {t.common.sections.weapons}
            </Link>
            <Link href="/armorsmith/" className={ui.button}>
              {t.common.sections.armor}
            </Link>
            <Link href="/decorations/" className={ui.button}>
              {t.common.sections.decorations}
            </Link>
            <Link href="/items/" className={ui.button}>
              {t.site.nav.items}
            </Link>
          </div>
        </WishCard>
      ) : gearError ? (
        <WishCard title={tw.title}>
          <p className={ui.error}>{tw.loadError}</p>
          <div className={ui.actions}>
            <button type="button" className={ui.button} onClick={retry}>
              {tw.retry}
            </button>
          </div>
        </WishCard>
      ) : (
        // Gear, then Where to go under it, with Materials beside both; one
        // column (gear, materials, where to go) where the page is narrow.
        <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] grid-rows-[auto_1fr] items-start gap-[1.3rem] mobile:grid-cols-1 mobile:grid-rows-none compact:grid-cols-1 compact:grid-rows-none">
          <WishCard title={tw.title}>
            <EntryList
              rows={rows!}
              wishlist={wishlist}
              ownedGear={ownedGear}
              itemsError={itemsError}
            />
          </WishCard>
          <WishCard
            title={tw.materials}
            className="col-start-2 row-span-2 row-start-1 mobile:col-start-auto mobile:row-span-1 mobile:row-start-auto compact:col-start-auto compact:row-span-1 compact:row-start-auto"
          >
            {!plan ? (
              itemsError ? (
                <p className={ui.error}>{t.items.list.loadError}</p>
              ) : (
                <Loading>{t.common.loading}</Loading>
              )
            ) : (
              <Materials
                needs={plan.needs}
                cost={plan.cost}
                missing={plan.missing}
                zenny={owned ? save?.zenny : undefined}
                sourcesLoaded={!!sources && !!places}
                gearNames={gearNames}
              />
            )}
          </WishCard>
          {plan && plan.destinations.length > 0 && (
            <WishCard title={tw.whereToGo}>
              <p className={ui.note}>{tw.whereToGoNote}</p>
              <Destinations destinations={plan.destinations} />
            </WishCard>
          )}
        </div>
      )}
    </div>
  );
}

function WishCard({
  title,
  className,
  children,
}: {
  title: string;
  /** Its place in the page's grid */
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <CardBox className={cn("flex-none", className)}>
      <Card frame="teal" className="text-small" bodyClassName={ui.sectionBody}>
        <div className={ui.menuHeader}>
          <h2 className={ui.menuTitle}>{title}</h2>
        </div>
        {children}
      </Card>
    </CardBox>
  );
}

// ---------------------------------------------------------------------------
// Gear
// ---------------------------------------------------------------------------

const select =
  "max-w-full min-w-0 cursor-pointer border border-hr bg-black/45 px-[0.6rem] py-[0.3rem] font-[inherit] text-fine text-white focus-visible:border-white focus-visible:outline-none";

/** The tick box beside each craft of an upgrade path. */
const stepBox =
  "flex size-[2rem] flex-none items-center justify-center border border-hr bg-black/45 p-0 text-fine leading-none text-positive";

/** "4,500z", in the site's language. */
function useZenny(): (n: number) => string {
  const t = useT();
  const { formatNumber } = useLocale();
  return (n) => t.common.zenny(formatNumber(n));
}

function entryName(row: WishlistRow, game: GameText): string {
  if (row.kind === "item") {
    return row.item ? game.name("item", row.item.name) : row.entry.slug;
  }
  return row.gear ? game.name(row.entry.kind, row.gear.name) : row.entry.slug;
}

function EntryList({
  rows,
  wishlist,
  ownedGear,
  itemsError,
}: {
  rows: WishlistRow[];
  wishlist: Wishlist;
  /** Hrefs of the gear the loaded hunter owns */
  ownedGear: Set<string> | null;
  itemsError: boolean;
}) {
  const t = useT();
  const tw = t.items.wishlist;
  const game = useGameText();
  const { formatNumber } = useLocale();
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {rows.map((r) => {
        const name = entryName(r, game);
        const counter = (r.entry.kind === "decoration" || r.entry.kind === "item") && (
          <EntryCount row={r} wishlist={wishlist} />
        );
        return (
          <li
            key={r.key}
            className="flex flex-col gap-[0.6rem] border-b border-white/15 py-[0.8rem] last:border-b-0"
          >
            <div className="flex min-w-0 items-center gap-[0.6rem]">
              <EntryIcon row={r} />
              <Link
                href={r.href}
                prefetch={false}
                className="min-w-0 flex-1 truncate text-sub text-white underline-offset-4 hover:underline"
              >
                {name}
              </Link>
              {r.kind === "gear" && r.owned && (
                <span className="flex-none text-fine text-positive">{tw.owned}</span>
              )}
              <button
                type="button"
                aria-label={tw.removeLabel(name)}
                title={tw.remove}
                className="size-[3rem] flex-none cursor-pointer border-none bg-transparent p-0 text-[2.4rem] leading-none text-white/50 hover:text-negative focus-visible:text-negative"
                onClick={() => wishlist.remove(r.key)}
              >
                ×
              </button>
            </div>

            {r.kind === "item" ? (
              !r.item ? (
                <p className={ui.error}>{itemsError ? t.items.list.loadError : tw.missingGear}</p>
              ) : (
                <div className="flex flex-wrap items-center gap-x-[1.2rem] gap-y-[0.6rem]">
                  {counter}
                  <p className={ui.note}>{tw.itemNote}</p>
                </div>
              )
            ) : !r.gear ? (
              <p className={ui.error}>{tw.missingGear}</p>
            ) : r.owned ? (
              <>
                {counter}
                <p className={ui.note}>
                  {r.have !== null ? tw.enoughNote(formatNumber(r.have)) : tw.ownedNote}
                </p>
              </>
            ) : (
              <GearRecipe row={r} wishlist={wishlist} ownedGear={ownedGear} counter={counter} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

const stepButton =
  "size-[2.6rem] flex-none cursor-pointer border border-hr bg-black/45 p-0 font-[inherit] text-sub leading-none text-white hover:hover-glow focus-visible:hover-glow disabled:cursor-default disabled:opacity-40";

/** How many of a decoration or item to have: − 3 +. */
function EntryCount({ row, wishlist }: { row: WishlistRow; wishlist: Wishlist }) {
  const tw = useT().items.wishlist;
  const game = useGameText();
  const { formatNumber } = useLocale();
  const { count } = row;
  const set = (n: number) => wishlist.update(row.key, { count: n });
  return (
    <div
      role="group"
      aria-label={tw.countLabel(entryName(row, game))}
      className="flex flex-none items-center gap-[0.4rem]"
    >
      <button
        type="button"
        aria-label={tw.oneFewer}
        title={tw.oneFewer}
        className={stepButton}
        disabled={count <= 1}
        onClick={() => set(count - 1)}
      >
        −
      </button>
      <span className="w-cells-4 text-center text-sub text-white tabular-nums" aria-live="polite">
        {tw.countValue(formatNumber(count))}
      </span>
      <button
        type="button"
        aria-label={tw.oneMore}
        title={tw.oneMore}
        className={stepButton}
        disabled={count >= MAX_ENTRY_COUNT}
        onClick={() => set(count + 1)}
      >
        +
      </button>
    </div>
  );
}

function EntryIcon({ row }: { row: WishlistRow }) {
  if (row.kind === "item") {
    return <Icon type={row.item?.type ?? "ukwn"} color={row.item?.color} alt="" />;
  }
  const g = row.gear;
  if (row.entry.kind === "decoration") {
    return <Icon type="decoration" color={(g as Decoration | null)?.color} alt="" />;
  }
  if (row.entry.kind === "weapon") {
    const w = g as Weapon | null;
    return <Icon type={row.entry.type} rarity={w?.rarity} color={w?.color} alt="" />;
  }
  return (
    <Icon
      type={row.entry.slot}
      rarity={Number((g as ArmorPiece | null)?.rarity) || undefined}
      alt=""
    />
  );
}

function GearRecipe({
  row,
  wishlist,
  ownedGear,
  counter,
}: {
  row: GearRow;
  wishlist: Wishlist;
  /** Hrefs of the gear the loaded hunter owns */
  ownedGear: Set<string> | null;
  /** Decorations: how many to have, first on the recipe line */
  counter?: React.ReactNode;
}) {
  const tw = useT().items.wishlist;
  const game = useGameText();
  const zenny = useZenny();
  const { formatNumber } = useLocale();
  const { recipes, recipe, ancestors, from, steps, have, done, fromSave } = row;
  if (!recipe) return <p className={ui.note}>{tw.noRecipe}</p>;
  // What's left to pay: the crafts not yet ticked off.
  const cost = totalCost([{ steps: steps.slice(done) }]);
  return (
    <div className="flex flex-col gap-[0.6rem] text-fine text-white/60">
      <div className="flex flex-wrap items-center gap-x-[1.2rem] gap-y-[0.6rem]">
        {counter}
        {recipes.length > 1 ? (
          <label className="flex items-center gap-[0.6rem]">
            <span className="text-stat">{tw.recipe}</span>
            <select
              className={select}
              value={recipe}
              onChange={(e) => wishlist.update(row.key, { recipe: e.target.value as Recipe })}
            >
              {recipes.map((r) => (
                <option key={r} value={r}>
                  {tw.recipes[r]}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="text-stat">{tw.recipes[recipe]}</span>
        )}
        {recipe === "improve" && ancestors.length > 0 && (
          <label className="flex min-w-0 items-center gap-[0.6rem]">
            <span className="flex-none text-stat">{tw.from}</span>
            <select
              className={select}
              value={from === null ? "" : (from ?? "")}
              onChange={(e) =>
                wishlist.update(row.key, { from: e.target.value === "" ? null : e.target.value })
              }
            >
              {ancestors.map((a) => (
                <option key={a.slug} value={a.slug}>
                  {ownedGear?.has(a.href)
                    ? tw.ownedOption(game.name("weapon", a.name))
                    : game.name("weapon", a.name)}
                </option>
              ))}
              <option value="">{tw.wholePath}</option>
            </select>
          </label>
        )}
        {have !== null && have > 0 && (
          <span>
            {tw.inBox(formatNumber(have), formatNumber(decorationNeed(row.count, have).toMake))}
          </span>
        )}
        <span className="ml-auto text-white">{zenny(cost)}</span>
      </div>
      {steps.length > 1 && (
        // On phones the tick boxes' hit areas reach past them (`stepHit`), so
        // the rows are spaced to keep them off the links around them.
        <ol className="m-0 flex list-none flex-wrap items-center gap-x-[0.6rem] gap-y-[0.4rem] p-0 whitespace-normal mobile:gap-y-[1.2rem] mobile:py-[0.4rem]">
          {steps.map((s, i) => {
            const made = i < done;
            const name = game.name(row.entry.kind, s.name);
            return (
              <li key={i} className="flex min-w-0 items-center gap-[0.6rem] mobile:gap-[1.2rem]">
                {i > 0 && <span className="text-muted">→</span>}
                {i < fromSave ? (
                  // Ticked by the save: it can't be unticked here, so it isn't a box.
                  <span
                    role="img"
                    aria-label={tw.ownedStepLabel(name)}
                    title={tw.ownedStep}
                    className={cn(stepBox, "border-transparent bg-transparent text-white/50")}
                  >
                    ✓
                  </span>
                ) : (
                  i < steps.length - 1 && (
                    // The last craft makes the gear itself: made, it's owned, not ticked off.
                    <button
                      type="button"
                      aria-pressed={made}
                      aria-label={tw.madeLabel(name)}
                      title={made ? tw.unmarkMade : tw.markMade}
                      className="group -m-[0.6rem] flex-none cursor-pointer border-none bg-transparent p-[0.6rem] focus-visible:outline-none mobile:-m-[1rem] mobile:p-[1rem]"
                      // Ticking a craft ticks every one before it; unticking it unticks the ones after.
                      onClick={() =>
                        wishlist.update(row.key, {
                          made: made ? untickedMade(steps, i, fromSave) : s.slug,
                        })
                      }
                    >
                      <span
                        className={cn(
                          stepBox,
                          "group-hover:border-white group-focus-visible:border-white",
                        )}
                      >
                        {made && "✓"}
                      </span>
                    </button>
                  )
                )}
                <span className={cn("min-w-0", made && "opacity-50")}>
                  <Link
                    href={s.href}
                    prefetch={false}
                    className={cn(
                      "text-white/80 underline-offset-4 hover:underline",
                      made && "line-through",
                    )}
                  >
                    {name}
                  </Link>
                  {s.recipe !== "improve" && (
                    <span className="text-white/50"> {tw.stepRecipes[s.recipe]}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {fromSave > 0 && <p className="m-0 whitespace-normal text-white/50">{tw.fromSaveNote}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

interface NeedRow {
  need: MaterialNeed;
  ways: Way[];
  have: number | null;
  short: number;
}

/** How many ways to show under each material before the link to the item's page. */
const WAYS_SHOWN = 3;

function Materials({
  needs,
  cost,
  missing,
  zenny: have,
  sourcesLoaded,
  gearNames,
}: {
  needs: NeedRow[];
  cost: number;
  missing: number;
  zenny: number | undefined;
  sourcesLoaded: boolean;
  /** The gear's names in the site's language, by English name */
  gearNames: ReadonlyMap<string, string>;
}) {
  const tw = useT().items.wishlist;
  const { formatNumber } = useLocale();
  const zenny = useZenny();
  if (needs.length === 0) {
    return <p className={ui.note}>{tw.nothingLeft}</p>;
  }
  const counted = needs.some((n) => n.have !== null);
  return (
    <>
      <p className="flex flex-wrap gap-x-[1.6rem] gap-y-[0.4rem] whitespace-normal text-white">
        <span>
          <span className="text-stat">{tw.cost} </span>
          {zenny(cost)}
          {have !== undefined && (
            <span className={cn("text-fine", have < cost ? "text-negative" : "text-white/60")}>
              {" "}
              {tw.youHave(zenny(have))}
            </span>
          )}
        </span>
        <span>
          <span className="text-stat">{tw.materialsCount} </span>
          {counted
            ? tw.stillToGet(missing, formatNumber(missing), formatNumber(needs.length))
            : formatNumber(needs.length)}
        </span>
      </p>
      {!counted && <p className={ui.note}>{tw.loadSave}</p>}
      <ul className="m-0 flex list-none flex-col p-0">
        {needs.map((n) => (
          <MaterialItem
            key={n.need.href}
            row={n}
            sourcesLoaded={sourcesLoaded}
            gearNames={gearNames}
          />
        ))}
      </ul>
    </>
  );
}

/** Amounts padded to keep the column steady, as on the recipe lists. */
const pad = (n: number | string) => String(n).padStart(2, " ");

function MaterialItem({
  row,
  sourcesLoaded,
  gearNames,
}: {
  row: NeedRow;
  sourcesLoaded: boolean;
  gearNames: ReadonlyMap<string, string>;
}) {
  const tw = useT().items.wishlist;
  const game = useGameText();
  const { formatNumber } = useLocale();
  const { need, ways, have, short } = row;
  const done = have !== null && short === 0;
  const shown = ways.slice(0, WAYS_SHOWN);
  return (
    <li
      className={cn(
        "flex flex-col gap-[0.4rem] border-b border-white/15 py-[0.8rem] last:border-b-0",
        done && "opacity-50",
      )}
    >
      <div
        className="flex min-w-0 items-center"
        title={
          need.for.length > 0
            ? tw.forGear(need.for.map((g) => gearNames.get(g) ?? g).join(", "))
            : undefined
        }
      >
        <Icon type={need.type} color={need.color} />
        <Link
          href={need.href}
          prefetch={false}
          className="min-w-0 flex-1 truncate text-main text-white underline-offset-4 hover:underline mobile:whitespace-normal"
        >
          {game.name("item", need.name)}
        </Link>
        <span className="flex-none text-main whitespace-pre text-white">
          {have === null ? (
            `:${pad(need.amount)}`
          ) : (
            <>
              :
              <span className={short > 0 ? "text-negative" : "text-positive"}>
                {pad(have === Infinity ? "∞" : have)}
              </span>
              /{pad(need.amount)}
            </>
          )}
        </span>
      </div>
      {!done &&
        (shown.length > 0 ? (
          <ul className="m-0 flex list-none flex-col gap-[0.3rem] p-0 pl-[3.6rem] mobile:pl-0">
            {shown.map((w, i) => (
              <WayLine key={i} way={w} />
            ))}
            {ways.length > shown.length && (
              <li className="text-fine">
                <Link
                  href={need.href}
                  prefetch={false}
                  className="text-white/50 underline-offset-4 hover:underline"
                >
                  {tw.more(ways.length - shown.length, formatNumber(ways.length - shown.length))}
                </Link>
              </li>
            )}
          </ul>
        ) : (
          sourcesLoaded && (
            <p className="pl-[3.6rem] text-fine text-white/50 mobile:pl-0">{tw.noSource}</p>
          )
        ))}
    </li>
  );
}

/** The monster, map, quest, shop or ingredients, in the site's language. */
function wayName(t: Messages, game: GameText, items: ItemLookup | null, way: Way): string {
  switch (way.kind) {
    case "monster":
      return game.name("monster", way.name);
    case "gather":
      return way.map ? groundName(game, way.map) : way.name;
    case "quest":
      return way.questId !== undefined ? game.quest(way.questId, "title", way.name) : way.name;
    case "shop":
      return t.items.shops.names[way.name] ?? way.name;
    case "farm":
      return t.items.farm.title;
    case "combine":
      if (!way.ingredients || !items) return way.name;
      return way.ingredients
        .map((id) => {
          const it = items.get(id);
          return it.known ? game.name("item", it.name) : t.quests.rewards.unknownItem(id);
        })
        .join(" + ");
  }
}

/** How: the drop table, the kinds of gathering point, the reward or the shop's stock. */
function wayDetail(t: Messages, formatNumber: (n: number) => string, way: Way): string | null {
  const tw = t.items.wishlist.ways;
  switch (way.kind) {
    case "monster":
      return way.source ? dropSourceLabel(t, way.source) : way.detail;
    case "gather": {
      if (!way.gatherKinds) return way.detail;
      return [
        way.gatherKinds.map((k) => tw.gatherKinds[k]).join(", "),
        way.unlimited && tw.unlimitedPoints,
        way.quests && tw.onlyOnQuests(way.quests.length, formatNumber(way.quests.length)),
      ]
        .filter(Boolean)
        .join(" · ");
    }
    case "quest":
      return [
        way.stars ? tw.questReward(way.stars) : way.detail,
        way.condition && rewardConditionText(way.condition, t.quests.rewards, formatNumber),
      ]
        .filter(Boolean)
        .join(" · ");
    case "shop":
      return [
        way.currency === "pokke-points" ? t.items.shops.pokkePoints : tw.shop,
        way.stage !== undefined && tw.stageStock(way.stage),
      ]
        .filter(Boolean)
        .join(" · ");
    case "farm":
      return way.farm
        ? `${farmPointName(t, way.farm.point)} · ${farmLabel(t, way.farm)}`
        : way.detail;
    case "combine":
      return null;
  }
}

/** One way to get a material: what to do, where, how, and the odds or price. */
function WayLine({ way }: { way: Way }) {
  const t = useT();
  const game = useGameText();
  const { items } = useItems();
  const { formatNumber } = useLocale();
  const zenny = useZenny();
  const value =
    way.kind === "shop"
      ? way.price === null || way.price === undefined
        ? "—"
        : way.currency === "pokke-points"
          ? t.common.points(formatNumber(way.price))
          : zenny(way.price)
      : `${formatNumber(way.chance ?? 0)}%`;
  const meta = [way.group && groupLabel(t, way.group), wayDetail(t, formatNumber, way)]
    .filter(Boolean)
    .join(" · ");
  return (
    <li className="flex min-w-0 items-baseline gap-[0.8rem] text-fine leading-[1.3]">
      <span className="w-cells-8 flex-none text-stat">{t.items.wishlist.ways.kinds[way.kind]}</span>
      <span className="min-w-0 flex-1 whitespace-normal text-white/60">
        {way.href ? (
          <Link
            href={way.href}
            prefetch={false}
            className="text-white underline-offset-4 hover:underline"
          >
            {wayName(t, game, items, way)}
          </Link>
        ) : (
          <span className="text-white">{wayName(t, game, items, way)}</span>
        )}
        {meta && <span> · {meta}</span>}
      </span>
      <span
        className={cn(
          "flex-none text-right tabular-nums",
          way.chance !== null && way.chance >= 100 ? "text-positive" : "text-white",
        )}
      >
        {value}
      </span>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Where to go
// ---------------------------------------------------------------------------

function Destinations({ destinations }: { destinations: Destination[] }) {
  const t = useT();
  const tw = t.items.wishlist;
  const game = useGameText();
  const { formatNumber } = useLocale();
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {destinations.map((d) => {
        const name =
          d.kind === "gather"
            ? d.map
              ? groundName(game, d.map)
              : d.name
            : game.name("monster", d.name);
        const group = groupLabel(t, d.group);
        return (
          <li
            key={`${d.kind}|${d.name}|${d.group}`}
            className="flex flex-col gap-[0.4rem] border-b border-white/15 py-[0.8rem] last:border-b-0"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-x-[0.8rem] gap-y-[0.2rem]">
              {d.map && <MapIcon map={d.map} className="size-[2.8rem] flex-none" />}
              {d.href ? (
                <Link
                  href={d.href}
                  prefetch={false}
                  className="min-w-0 truncate text-sub text-white underline-offset-4 hover:underline"
                >
                  {name}
                </Link>
              ) : (
                <span className="min-w-0 truncate text-sub text-white">{name}</span>
              )}
              <span className="flex-none text-fine text-white/60">
                {d.kind === "gather" ? tw.gatheringIn(group) : group}
              </span>
              <span className="ml-auto flex-none text-fine text-stat">
                {tw.materialCount(d.materials.length, formatNumber(d.materials.length))}
              </span>
            </div>
            <p className="m-0 text-fine leading-[1.4] whitespace-normal text-white/60">
              {d.materials.map((m, i) => (
                <span key={m.need.href}>
                  {i > 0 && ", "}
                  <span className="text-white/85">{game.name("item", m.need.name)}</span>{" "}
                  {formatNumber(m.way.chance ?? 0)}%
                </span>
              ))}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
