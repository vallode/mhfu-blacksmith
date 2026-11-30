"use client";

/**
 * The weapon row's sheet on a search result: weapons with room for the
 * jewels the search put in the weapon (at least its weapon slots), that the
 * hunter can make at the search's rank and quest progress, strongest first,
 * one weapon class at a time, each linking to its page. A search finds any
 * weapon of the class by name, with why the ones that don't fit weren't
 * suggested.
 */
import { useCallback } from "react";
import Icon from "@/components/Icon";
import WeaponPicker, { type WeaponList } from "@/components/WeaponPicker";
import { useT } from "@/context/LanguageContext";
import type { ArmorRank, WeaponType } from "@/lib/constants";
import type { Tier } from "@/lib/min-rank";
import { findWeapons, suggestWeapons, weaponTypesFor } from "@/lib/weapon-suggest";
import Sheet from "./Sheet";

export default function WeaponSuggestions({
  open,
  onClose,
  type,
  onType,
  hunterType,
  slots,
  rank,
  progress,
}: {
  open: boolean;
  onClose: () => void;
  /** The weapon class shown. */
  type: WeaponType;
  onType: (type: WeaponType) => void;
  hunterType: string;
  /** The slots the result's weapon jewels take, and the search's rank and quest progress. */
  slots: number;
  rank: ArmorRank;
  progress: Tier | null;
}) {
  const t = useT();
  // Kept stable, so the picker sorts its rows again only when these change.
  const list = useCallback<WeaponList>(
    (weapons, matches) => {
      const fit = { slots, rank, progress };
      return matches
        ? findWeapons(weapons, fit, matches)
        : suggestWeapons(weapons, fit).map((weapon) => ({ weapon }));
    },
    [slots, rank, progress],
  );
  return (
    <Sheet
      open={open}
      onClose={onClose}
      tall
      title={
        <span className="flex items-center gap-[0.8rem]">
          <Icon type={type} size="mini" className="mr-0" />
          <span className="truncate">{t.common.weaponTypes[type]}</span>
        </span>
      }
    >
      <WeaponPicker
        types={weaponTypesFor(hunterType)}
        type={type}
        onType={onType}
        list={list}
        note={t.setBuilder.weapons.note(
          slots,
          t.common.ranks[rank],
          progress && t.equipment.tierLabel(progress),
        )}
        empty={t.setBuilder.weapons.none}
      />
    </Sheet>
  );
}
