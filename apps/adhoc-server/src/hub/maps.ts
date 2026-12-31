/**
 * Counting and remembering in Maps.
 */
import { REMEMBERED_MAX } from "./constants.js";

/**
 * Keeps a value under a player's key as the newest, and lets go of the oldest: those that `old` says
 * have had their time, and any past REMEMBERED_MAX. A Map goes by when a key was last put in, so
 * it only ever looks at the front. `lost` is told of each let go.
 */
export function remember<T>(
  map: Map<string, T>,
  key: string,
  value: T,
  old: (value: T) => boolean = () => false,
  lost?: (key: string, value: T) => void,
): void {
  map.delete(key);
  map.set(key, value);
  for (const [first, kept] of map) {
    if (map.size <= REMEMBERED_MAX && !old(kept)) return;
    map.delete(first);
    lost?.(first, kept);
  }
}

/** Counts one more under `key`. */
export function increment(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

/** Counts one fewer under `key`, forgetting it at none. */
export function decrement(map: Map<string, number>, key: string): void {
  const n = (map.get(key) ?? 1) - 1;
  if (n > 0) map.set(key, n);
  else map.delete(key);
}
