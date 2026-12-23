/**
 * The load arena running out. A load then carries on with a block at 0, which
 * froze or crashed the game entering areas (the Hunter's Pact's Added
 * monster) and the Gathering Hall.
 */
import type { Check } from "../types.js";

/**
 * Full, not merely low. The least seen in play was 1,865 KB (leaving the village) and
 * 2,619 KB (quest areas), and the Gathering Hall's quest counter runs at about
 * 334 KB, so under 64 KB is no scene's ordinary state.
 */
const FULL = 0x10000;

export function memory(): Check {
  return {
    name: "memory",
    look({ arenaFree }) {
      if (arenaFree === undefined || arenaFree >= FULL) return null;
      if (arenaFree < 0) return "the load arena had no room for a block the game asked for";
      return `the load arena is full: ${Math.floor(arenaFree / 1024)} KB free`;
    },
  };
}
