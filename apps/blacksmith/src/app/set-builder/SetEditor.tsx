"use client";

/**
 * The set editor: the equipment set screen (ArmorSetView) with every piece
 * and decoration editable, and the stats worked out live as the set changes.
 * Tapping a row opens the piece picker; "+ Jewel" opens the decoration
 * picker for that bin's free slots; the weapon row opens the weapon sheet
 * (WeaponSuggestions), as on a search result.
 */
import { useCallback, useMemo, useState } from "react";
import { useT } from "@/context/LanguageContext";
import type { ArmorRank, ArmorSlot, WeaponType } from "@/lib/constants";
import { weaponHref } from "@/lib/equipment-ref";
import { readLastWeapon } from "@/lib/last-weapon";
import type { Tier } from "@/lib/min-rank";
import {
  binSlots,
  evaluateBuild,
  freeSlotsIn,
  pieceIn,
  usedSlots,
  validateBuild,
  withDecoration,
  withoutDecoration,
  withPiece,
  withWeapon,
  withWeaponSlots,
  type BuildSet,
} from "@/lib/set-build";
import type { DecoBin, Piece, SearchData } from "@/lib/set-search";
import { weaponTypesFor } from "@/lib/weapon-suggest";
import ArmorSetView, { PanelTitle, SetStatus } from "./ArmorSetView";
import { DecorationPicker, PiecePicker } from "./Pickers";
import type { OwnedArmorMode } from "./SearchOptions";
import SetWishlistButton from "./SetWishlistButton";
import WeaponSuggestions from "./WeaponSuggestions";

type Picking = { kind: "piece"; slot: ArmorSlot } | { kind: "decoration"; bin: DecoBin } | null;

export default function SetEditor({
  data,
  set,
  onChange,
  wanted,
  rank,
  questLimit,
  ownedArmor,
  isOwned,
  weaponIcon,
  weaponClass,
  title,
  extraWarnings,
}: {
  data: SearchData;
  set: BuildSet;
  onChange: (set: BuildSet) => void;
  /** Wanted skill trees (the form's skills). */
  wanted: string[];
  rank: ArmorRank;
  questLimit: Tier | null;
  ownedArmor: OwnedArmorMode;
  isOwned?: (p: Piece) => boolean;
  weaponIcon: string;
  /** The search results' weapon class, where the weapon sheet starts without a weapon. */
  weaponClass: WeaponType | null;
  /** Above the set: its name and actions. */
  title: React.ReactNode;
  /** Problems found opening the set (e.g. a shared link's unknown IDs). */
  extraWarnings?: string[];
}) {
  const t = useT();
  const [picking, setPicking] = useState<Picking>(null);
  const [weaponsOpen, setWeaponsOpen] = useState(false);
  const closeWeapons = useCallback(() => setWeaponsOpen(false), []);
  /** The class browsed in the sheet; null until one is. Its own: the results' choice stays. */
  const [sheetClass, setSheetClass] = useState<WeaponType | null>(null);
  const classes = weaponTypesFor(set.hunterType);
  const usable = (type: WeaponType | null | undefined) =>
    type && classes.includes(type) ? type : null;
  // Storage is the browser's: only read with the sheet open.
  const weaponType =
    usable(sheetClass) ??
    usable(weaponClass) ??
    (weaponsOpen ? usable(readLastWeapon()) : null) ??
    classes[0];
  const evaluated = useMemo(() => evaluateBuild(data, set, wanted), [data, set, wanted]);
  const warnings = useMemo(() => validateBuild(set), [set]);
  // What the wishlist gets: the jewels in an empty slot don't count, as above.
  const wishlistSet = useMemo(
    () => ({
      pieces: set.pieces,
      decorations: set.decorations.filter((d) => binSlots(set, d.bin) > 0),
    }),
    [set],
  );

  if (picking?.kind === "piece") {
    return (
      <PiecePicker
        slot={picking.slot}
        pieces={data.pieces}
        current={pieceIn(set, picking.slot)}
        hunter={set}
        rank={rank}
        wanted={wanted}
        questLimit={questLimit}
        ownedArmor={ownedArmor}
        isOwned={isOwned}
        onPick={(p) => {
          onChange(withPiece(set, picking.slot, p));
          setPicking(null);
        }}
        onClose={() => setPicking(null)}
      />
    );
  }
  if (picking?.kind === "decoration") {
    const free = freeSlotsIn(set, picking.bin);
    return (
      <DecorationPicker
        bin={picking.bin}
        free={free}
        decorations={data.decorations}
        wanted={wanted}
        questLimit={questLimit}
        onPick={(d) => {
          const next = withDecoration(set, picking.bin, d);
          onChange(next);
          // Stay open while slots are left, to fill a piece in one go.
          if (freeSlotsIn(next, picking.bin) === 0) setPicking(null);
        }}
        onClose={() => setPicking(null)}
      />
    );
  }

  return (
    <div className="flex flex-col gap-[1.3rem]">
      {title}
      {extraWarnings?.map((w, i) => (
        <p key={i} role="alert" className="m-0 text-fine whitespace-normal text-negative">
          {w}
        </p>
      ))}
      <ArmorSetView
        set={{ ...evaluated, decorations: set.decorations }}
        weaponSlots={set.weaponSlots}
        weaponIcon={weaponIcon}
        weapon={set.weapon && { ...set.weapon, icon: set.weapon.type }}
        status={
          <>
            <PanelTitle>{t.setBuilder.results.status}</PanelTitle>
            <SetStatus set={evaluated} />
          </>
        }
        edit={{
          onPickWeapon: () => {
            setSheetClass(usable(set.weapon?.type));
            setWeaponsOpen(true);
          },
          onPickPiece: (slot) => setPicking({ kind: "piece", slot }),
          onAddDecoration: (bin) => setPicking({ kind: "decoration", bin }),
          onRemoveDecoration: (i) => onChange(withoutDecoration(set, i)),
          onWeaponSlots: (n) => onChange(withWeaponSlots(set, n)),
          freeSlots: (bin) => freeSlotsIn(set, bin),
          warnings,
          isOwned,
        }}
      />
      <SetWishlistButton set={wishlistSet} />
      <WeaponSuggestions
        open={weaponsOpen}
        onClose={closeWeapons}
        type={weaponType}
        onType={setSheetClass}
        hunterType={set.hunterType}
        slots={usedSlots(set, "weapon")}
        rank={rank}
        progress={questLimit}
        current={set.weapon}
        onPick={(w, type) => {
          onChange(
            withWeapon(
              set,
              w && {
                name: w.name,
                type,
                href: weaponHref(type, w.slug),
                rarity: w.rarity ?? null,
                slots: w.slots ?? 0,
                defence: Number(w.bonus ?? 0),
              },
            ),
          );
          closeWeapons();
        }}
      />
    </div>
  );
}
