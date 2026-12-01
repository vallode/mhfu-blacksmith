"use client";

import WeaponTreeListClient from "@/app/blacksmith/[type]/WeaponTreeListClient";
import WeaponDetailClient from "@/app/blacksmith/[type]/[slug]/WeaponDetailClient";
import ArmorTreeListClient from "@/app/armorsmith/[slot]/[rank]/ArmorTreeListClient";
import ArmorDetailClient from "@/app/armorsmith/[slot]/[rank]/[slug]/ArmorDetailClient";
import MonsterListClient from "@/app/monsters/[category]/MonsterListClient";
import MonsterDetailClient from "@/app/monsters/[category]/[slug]/MonsterDetailClient";
import DecorationsListClient from "@/app/decorations/DecorationsListClient";
import DecorationDetailClient from "@/app/decorations/[slug]/DecorationDetailClient";
import { ItemShell } from "@/app/items/ItemShell";
import ItemsListClient from "@/app/items/ItemsListClient";
import ItemDetailClient from "@/app/items/[slug]/ItemDetailClient";
import { DefaultWeaponPage } from "@/app/blacksmith/LastWeaponRedirect";
import { WeaponShell } from "@/app/blacksmith/WeaponShell";
import ArmorRedirect from "@/app/armorsmith/ArmorRedirect";
import { ArmorShell } from "@/app/armorsmith/ArmorShell";
import { DecorationShell } from "@/app/decorations/DecorationShell";
import MonsterRedirect from "@/app/monsters/MonsterRedirect";
import { MonsterShell } from "@/app/monsters/MonsterShell";
import QuestHubShell, { QuestBoardsShell } from "@/app/quests/[hub]/QuestHubShell";
import QuestListClient from "@/app/quests/[hub]/QuestListClient";
import QuestDetailClient from "@/app/quests/[hub]/[id]/QuestDetailClient";
import SetBuilderClient from "@/app/set-builder/SetBuilderClient";
import { matchOfflineRoute, type RouteMatch } from "./offline-match";

export { matchOfflineRoute, type RouteMatch };

/** Renders the same content the real statically-exported route would. */
export function renderOfflineRoute(match: RouteMatch): React.ReactNode {
  switch (match.kind) {
    case "home":
    case "weapon-list":
      return <DefaultWeaponPage />;
    case "weapon-tree":
      return (
        <WeaponShell type={match.type}>
          <WeaponTreeListClient type={match.type} />
        </WeaponShell>
      );
    case "weapon-detail":
      return (
        <WeaponShell type={match.type} slug={match.slug}>
          <WeaponDetailClient type={match.type} slug={match.slug} />
        </WeaponShell>
      );
    case "armor-list":
      return (
        <ArmorShell>
          <ArmorRedirect />
        </ArmorShell>
      );
    case "armor-tree":
      return (
        <ArmorShell slot={match.slot} rank={match.rank}>
          <ArmorTreeListClient slot={match.slot} rank={match.rank} />
        </ArmorShell>
      );
    case "armor-detail":
      return (
        <ArmorShell slot={match.slot} rank={match.rank} slug={match.slug}>
          <ArmorDetailClient slot={match.slot} rank={match.rank} slug={match.slug} />
        </ArmorShell>
      );
    case "monster-list":
      return (
        <MonsterShell>
          <MonsterRedirect />
        </MonsterShell>
      );
    case "monster-tree":
      return (
        <MonsterShell category={match.category}>
          <MonsterListClient />
        </MonsterShell>
      );
    case "monster-detail":
      return (
        <MonsterShell category={match.category} slug={match.slug}>
          <MonsterDetailClient category={match.category} slug={match.slug} />
        </MonsterShell>
      );
    case "decoration-list":
      return (
        <DecorationShell>
          <DecorationsListClient />
        </DecorationShell>
      );
    case "decoration-detail":
      return (
        <DecorationShell slug={match.slug}>
          <DecorationDetailClient slug={match.slug} />
        </DecorationShell>
      );
    case "quest-list":
      return (
        <QuestBoardsShell>
          <QuestListClient boards />
        </QuestBoardsShell>
      );
    case "quest-hub":
      return (
        <QuestHubShell key={match.hub} hub={match.hub}>
          <QuestListClient />
        </QuestHubShell>
      );
    case "quest-detail":
      return (
        <QuestHubShell key={match.hub} hub={match.hub}>
          <QuestDetailClient hub={match.hub} id={match.id} />
        </QuestHubShell>
      );
    case "item-list":
      return (
        <ItemShell>
          <ItemsListClient />
        </ItemShell>
      );
    case "item-detail":
      return (
        <ItemShell slug={match.slug}>
          <ItemDetailClient slug={match.slug} />
        </ItemShell>
      );
    case "set-builder":
      return <SetBuilderClient />;
    case "unknown":
      return null;
  }
}
