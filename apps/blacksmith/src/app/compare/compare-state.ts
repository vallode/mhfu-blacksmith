"use client";

import { useEffect, useState } from "react";
import { decodeWeaponBundle, getBundle, getDictionaries } from "@/lib/client-data";
import type { WeaponRef } from "@/lib/damage-store";
import type { WeaponBundle } from "@/lib/schema";
import type { Weapon } from "@/lib/types";

/**
 * The picked weapons, from their types' bundles: undefined while a bundle
 * loads, null when it has no such weapon (a stale or mistyped link) or the
 * bundle didn't load. Each type loads on its own, so one failure leaves the
 * other columns.
 */
export function usePickedWeapons(picks: WeaponRef[]): (Weapon | null | undefined)[] {
  // A type's weapons, or null when its bundle failed to load.
  const [lists, setLists] = useState<Record<string, Weapon[] | null>>({});
  const types = [...new Set(picks.map((p) => p.type))].sort().join(",");

  useEffect(() => {
    if (!types) return;
    let cancelled = false;
    for (const t of types.split(",")) {
      Promise.all([getDictionaries(), getBundle(`weapon-${t}`)]).then(
        ([dict, b]) => {
          if (!cancelled)
            setLists((l) => ({ ...l, [t]: decodeWeaponBundle(b as WeaponBundle, dict) }));
        },
        () => {
          if (!cancelled) setLists((l) => ({ ...l, [t]: null }));
        },
      );
    }
    return () => {
      cancelled = true;
    };
  }, [types]);

  return picks.map((p) => {
    const list = lists[p.type];
    if (list === undefined) return undefined;
    return list?.find((w) => w.slug === p.slug) ?? null;
  });
}
