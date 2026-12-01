import { QUEST_HUB_SLUGS, type QuestHubSlug } from "./quests";
import { codeFromPath } from "./set-link";
import {
  WEAPON_TYPES,
  ARMOR_SLOTS,
  ARMOR_RANKS,
  MONSTER_CATEGORIES,
  type WeaponType,
  type ArmorSlot,
  type ArmorRank,
  type MonsterCategory,
} from "./constants";

export type RouteMatch =
  | { kind: "home" }
  | { kind: "weapon-list" }
  | { kind: "weapon-tree"; type: WeaponType }
  | { kind: "weapon-detail"; type: WeaponType; slug: string }
  | { kind: "armor-list" }
  | { kind: "armor-tree"; slot: ArmorSlot; rank: ArmorRank }
  | { kind: "armor-detail"; slot: ArmorSlot; rank: ArmorRank; slug: string }
  | { kind: "monster-list" }
  | { kind: "monster-tree"; category: MonsterCategory }
  | { kind: "monster-detail"; category: MonsterCategory; slug: string }
  | { kind: "decoration-list" }
  | { kind: "decoration-detail"; slug: string }
  | { kind: "quest-list" }
  | { kind: "quest-hub"; hub: QuestHubSlug }
  | { kind: "quest-detail"; hub: QuestHubSlug; id: number }
  | { kind: "item-list" }
  | { kind: "item-detail"; slug: string }
  | { kind: "set-builder" }
  | { kind: "unknown" };

/**
 * Matches a pathname against every route this app can fully render from
 * client-side cached data (see src/lib/client-data.ts) — i.e. everything
 * except the hunter/options pages, which aren't worth reconstructing this way.
 * Kept separate from src/lib/offline-routes.tsx so RootLayout's OfflineNavGuard
 * doesn't pull every page component into the root JS bundle for online visits.
 */
export function matchOfflineRoute(pathname: string): RouteMatch {
  // A share link opens in the set builder, which reads the code from the
  // address itself.
  if (codeFromPath(pathname)) return { kind: "set-builder" };

  const parts = pathname.split("/").filter(Boolean);

  if (parts.length === 0) return { kind: "home" };

  if (parts[0] === "blacksmith") {
    if (parts.length === 1) return { kind: "weapon-list" };
    const type = parts[1];
    if (!WEAPON_TYPES.includes(type as WeaponType)) return { kind: "unknown" };
    if (parts.length === 2) return { kind: "weapon-tree", type: type as WeaponType };
    if (parts.length === 3) {
      return { kind: "weapon-detail", type: type as WeaponType, slug: parts[2] };
    }
  }

  if (parts[0] === "armorsmith") {
    if (parts.length === 1) return { kind: "armor-list" };
    const [, slot, rank, slug] = parts;
    if (!ARMOR_SLOTS.includes(slot as ArmorSlot)) return { kind: "unknown" };
    if (parts.length >= 2 && !rank) return { kind: "unknown" };
    if (rank && !ARMOR_RANKS.includes(rank as ArmorRank)) return { kind: "unknown" };
    if (parts.length === 3) {
      return { kind: "armor-tree", slot: slot as ArmorSlot, rank: rank as ArmorRank };
    }
    if (parts.length === 4) {
      return { kind: "armor-detail", slot: slot as ArmorSlot, rank: rank as ArmorRank, slug };
    }
  }

  if (parts[0] === "monsters") {
    if (parts.length === 1) return { kind: "monster-list" };
    const category = parts[1];
    if (!MONSTER_CATEGORIES.includes(category as MonsterCategory)) return { kind: "unknown" };
    if (parts.length === 2) return { kind: "monster-tree", category: category as MonsterCategory };
    if (parts.length === 3) {
      return { kind: "monster-detail", category: category as MonsterCategory, slug: parts[2] };
    }
  }

  if (parts[0] === "decorations") {
    if (parts.length === 1) return { kind: "decoration-list" };
    if (parts.length === 2) return { kind: "decoration-detail", slug: parts[1] };
  }

  if (parts[0] === "quests") {
    if (parts.length === 1) return { kind: "quest-list" };
    const hub = parts[1] as QuestHubSlug;
    if (!QUEST_HUB_SLUGS.includes(hub)) return { kind: "unknown" };
    if (parts.length === 2) return { kind: "quest-hub", hub };
    const id = Number(parts[2]);
    if (parts.length === 3 && Number.isInteger(id)) return { kind: "quest-detail", hub, id };
  }

  if (parts[0] === "items") {
    if (parts.length === 1) return { kind: "item-list" };
    if (parts.length === 2) return { kind: "item-detail", slug: parts[1] };
  }

  if (parts[0] === "set-builder" && parts.length === 1) return { kind: "set-builder" };

  return { kind: "unknown" };
}
