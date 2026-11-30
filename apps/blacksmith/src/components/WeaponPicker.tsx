"use client";

/**
 * The site's weapon picker, for a sheet: a row of weapon classes, a search
 * by name, and the class's weapons with their attack, elements, affinity
 * and slots. Owned weapons have gold names, as in the weapon trees. The
 * caller says which weapons show (`list`) and what a row does: pick the
 * weapon (`onPick`), or open its page. The search starts empty each time the
 * picker mounts (a Sheet mounts its content as it opens).
 */
import { memo, useDeferredValue, useMemo, useState } from "react";
import Link from "next/link";
import Icon from "@/components/Icon";
import Loading from "@/components/Loading";
import { Slots } from "@/components/DetailPanel";
import { IconChoices } from "@/components/SettingRows";
import { useHunterProgress } from "@/context/HunterProgressContext";
import { useGameText, useLocale, useT } from "@/context/LanguageContext";
import { useWeaponList } from "@/lib/client-data";
import { cn } from "@/lib/cn";
import type { WeaponType } from "@/lib/constants";
import { weaponHref } from "@/lib/equipment-ref";
import type { Weapon } from "@/lib/types";
import type { WeaponMisfit } from "@/lib/weapon-suggest";
import { pressable, resultRow } from "@/styles/set-builder";
import * as ui from "@/styles/settings";

/** Rows shown at once; a search finds the rest. */
const MAX_ROWS = 100;

/** A row: the weapon, and why it doesn't fit, for one a search found anyway. */
export interface ListedWeapon {
  weapon: Weapon;
  misfit?: WeaponMisfit | null;
}

/**
 * The rows: from the class's weapons and, while searching, the name test.
 * Keep it stable (module-level or `useCallback`), as the rows are worked out
 * again when it changes.
 */
export type WeaponList = (
  weapons: Weapon[],
  matches: ((w: Weapon) => boolean) | null,
) => ListedWeapon[];

export default function WeaponPicker({
  types,
  type,
  onType,
  list,
  note,
  empty,
  current,
  onPick,
}: {
  /** The classes to choose from, and the one shown. */
  types: readonly WeaponType[];
  type: WeaponType;
  onType: (type: WeaponType) => void;
  list: WeaponList;
  /** Over the rows before a search. */
  note?: React.ReactNode;
  /** When no row shows before a search. */
  empty?: string;
  /** The slug of the weapon picked, outlined. */
  current?: string | null;
  /** A row picks its weapon; without, it links to the weapon's page. */
  onPick?: (weapon: Weapon) => void;
}) {
  const t = useT();
  const text = t.equipment.weaponPicker;
  const [query, setQuery] = useState("");
  // The rows follow the search a beat behind, so typing stays quick.
  const deferredQuery = useDeferredValue(query);
  return (
    <>
      <div className="-mx-[0.4rem] flex-none overflow-x-auto px-[0.4rem] pb-[0.4rem]">
        <IconChoices
          label={t.equipment.nav.weaponType}
          choices={types.map((w) => ({
            value: w,
            label: t.common.weaponTypes[w],
            icon: (checked) => <Icon type={w} size="mini" nav active={checked} className="mr-0" />,
          }))}
          value={type}
          onChange={onType}
        />
      </div>
      <input
        className={ui.searchInput}
        type="search"
        aria-label={text.search}
        placeholder={text.searchPlaceholder}
        value={query}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
      />
      {note && !deferredQuery.trim() && <p className={ui.note}>{note}</p>}
      <WeaponRows
        type={type}
        list={list}
        query={deferredQuery}
        empty={empty}
        current={current}
        onPick={onPick}
      />
    </>
  );
}

/** Memoised, so a keystroke renders the rows once, when the deferred search catches up. */
const WeaponRows = memo(function WeaponRows({
  type,
  list,
  query,
  empty,
  current,
  onPick,
}: {
  type: WeaponType;
  list: WeaponList;
  query: string;
  empty?: string;
  current?: string | null;
  onPick?: (weapon: Weapon) => void;
}) {
  const t = useT();
  const text = t.equipment.weaponPicker;
  const game = useGameText();
  const { item: weapons, loading } = useWeaponList(type);
  const hunter = useHunterProgress();
  const q = query.trim().toLowerCase();
  const found = useMemo(
    () =>
      weapons
        ? list(
            weapons,
            q
              ? (w) =>
                  w.name.toLowerCase().includes(q) ||
                  game.name("weapon", w.name).toLowerCase().includes(q)
              : null,
          )
        : [],
    [weapons, list, q, game],
  );
  if (loading || !weapons) return <Loading>{text.loading}</Loading>;
  if (found.length === 0) return <p className={ui.note}>{q ? text.noMatch : empty}</p>;
  return (
    <>
      {q && <p className={ui.note}>{text.matches(found.length)}</p>}
      <ul className="m-0 flex list-none flex-col p-0">
        {found.slice(0, MAX_ROWS).map(({ weapon: w, misfit }) => {
          const href = weaponHref(type, w.slug);
          const owned = hunter.active && hunter.isOwned(href);
          const picked = current === w.slug;
          const body = (
            <>
              <Icon type={type} size="mini" rarity={w.rarity} color={w.color} className="mr-0" />
              <span className="flex min-w-0 flex-col gap-[0.2rem]">
                <span
                  className={cn(
                    "truncate text-sub",
                    owned ? "text-gold" : misfit ? "text-white/60" : "text-white",
                  )}
                >
                  {game.name("weapon", w.name)}
                  {owned && <span className="sr-only">{t.equipment.tree.ownedNote}</span>}
                </span>
                <WeaponStats weapon={w} />
                {misfit && <MisfitNote misfit={misfit} />}
              </span>
              <span className="text-fine">
                <Slots count={w.slots ?? 0} />
              </span>
            </>
          );
          return (
            <li key={w.slug}>
              {onPick ? (
                <button
                  type="button"
                  aria-pressed={picked}
                  className={cn(pressable, resultRow, picked && "bg-accent")}
                  onClick={() => onPick(w)}
                >
                  {body}
                </button>
              ) : (
                <Link href={href} className={cn(pressable, resultRow)}>
                  {body}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      {found.length > MAX_ROWS && <p className={ui.note}>{text.more(MAX_ROWS, found.length)}</p>}
    </>
  );
});

/** Why a weapon found by name isn't among the suggestions. */
function MisfitNote({ misfit }: { misfit: WeaponMisfit }) {
  const t = useT();
  const text = t.equipment.weaponPicker;
  return (
    <span className="text-fine text-negative">
      {misfit.kind === "slots"
        ? text.fewerSlots(misfit.slots)
        : text.needs(t.equipment.tierLabel(misfit.needs))}
    </span>
  );
}

/**
 * "ATK 1296  [Dragon] 520  10%": attack, elements and affinity on one line.
 * A bow's coating bonuses are left out, as they carry no value.
 */
function WeaponStats({ weapon: w }: { weapon: Weapon }) {
  const t = useT();
  const { formatNumber } = useLocale();
  const affinity = w.affinity && w.affinity !== "0%" ? w.affinity : null;
  return (
    <span className="flex flex-wrap items-center gap-x-[1rem] text-fine text-white/65">
      <span>
        {t.equipment.weaponPicker.attack(w.attack == null ? "-" : formatNumber(w.attack))}
      </span>
      {w.elements
        // The bundle keeps a coating bonus's "Add" as null (NaN through JSON).
        ?.filter((e) => e.attack != null && Number.isFinite(e.attack))
        .map((e) => (
          <span key={e.name} className="flex items-center gap-[0.2rem]">
            <img
              src={`/images/${e.name.toLowerCase()}.png`}
              alt={t.common.elements[e.name] ?? e.name}
              className="size-[1.6rem] pixelated"
            />
            {formatNumber(e.attack)}
          </span>
        ))}
      {affinity && (
        <span className={affinity.startsWith("-") ? "text-negative" : "text-positive"}>
          {affinity}
        </span>
      )}
    </span>
  );
}
