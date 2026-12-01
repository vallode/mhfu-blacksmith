"use client";

/**
 * The weapons picked for /compare/, up to four, kept in localStorage as
 * `type/slug` keys in order (the first is the baseline). Read through
 * useSyncExternalStore, as the wishlist is, so the weapon pages' Compare
 * buttons and the compare page see each change at once.
 */
import { useCallback, useSyncExternalStore } from "react";
import { parseWeaponKey, weaponKey, type WeaponRef } from "./damage-store";

export const MAX_PICKS = 4;
const KEY = "compare";
/** Sent on this window when the picks change here (other tabs get `storage`). */
const CHANGE = "compare-change";

/** The picks in a stored or linked list: known weapon types, each once, at most four. */
export function parsePicks(raw: string | null | undefined): WeaponRef[] {
  const seen = new Set<string>();
  const out: WeaponRef[] = [];
  for (const key of (raw ?? "").split(",")) {
    const ref = parseWeaponKey(key);
    if (!ref || seen.has(key) || out.length >= MAX_PICKS) continue;
    seen.add(key);
    out.push(ref);
  }
  return out;
}

export const picksKey = (picks: WeaponRef[]) => picks.map(weaponKey).join(",");

function readRaw(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Saves the picks; false if storage refused the write. */
export function writePicks(picks: WeaponRef[]): boolean {
  try {
    localStorage.setItem(KEY, picksKey(picks));
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(CHANGE));
  return true;
}

let cachedRaw: string | null | undefined;
let cached: WeaponRef[] = [];
const EMPTY: WeaponRef[] = [];

function snapshot(): WeaponRef[] {
  const raw = readRaw();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = parsePicks(raw);
  }
  return cached;
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => (e.key === KEY || e.key === null) && onChange();
  window.addEventListener(CHANGE, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

const same = (a: WeaponRef) => (b: WeaponRef) => a.type === b.type && a.slug === b.slug;

export interface ComparePicks {
  /** null while prerendering (no storage to read). */
  picks: WeaponRef[] | null;
  has(ref: WeaponRef): boolean;
  /** Adds the weapon last; false when it's there already, four are picked, or storage refused. */
  add(ref: WeaponRef): boolean;
  remove(ref: WeaponRef): void;
  /** Moves the weapon first, as the baseline. */
  makeBaseline(ref: WeaponRef): void;
  /** Replaces every pick (a shared link). */
  replace(picks: WeaponRef[]): void;
  clear(): void;
}

export function useComparePicks(): ComparePicks {
  const picks = useSyncExternalStore(subscribe, snapshot, () => null);
  const list = picks ?? EMPTY;
  const has = useCallback((ref: WeaponRef) => list.some(same(ref)), [list]);
  const add = useCallback((ref: WeaponRef) => {
    const now = snapshot();
    if (now.some(same(ref)) || now.length >= MAX_PICKS) return false;
    return writePicks([...now, ref]);
  }, []);
  const remove = useCallback(
    (ref: WeaponRef) => void writePicks(snapshot().filter((r) => !same(ref)(r))),
    [],
  );
  const makeBaseline = useCallback(
    (ref: WeaponRef) => void writePicks([ref, ...snapshot().filter((r) => !same(ref)(r))]),
    [],
  );
  const replace = useCallback((next: WeaponRef[]) => void writePicks(next), []);
  const clear = useCallback(() => void writePicks([]), []);
  return { picks, has, add, remove, makeBaseline, replace, clear };
}
