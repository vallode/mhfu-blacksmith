"use client";

import Link from "next/link";
import { Fragment, useState } from "react";
import { Stat, StatList } from "@/components/DetailPanel";
import Icon from "@/components/Icon";
import Loading from "@/components/Loading";
import MapIcon from "@/components/MapIcon";
import StepSelector from "@/components/StepSelector";
import { useLocale, useT } from "@/context/LanguageContext";
import {
  AREA_MAP_SIZE,
  areaMapSrc,
  nextSelection,
  type AreaMap as Data,
  type SecretPoint,
} from "@/lib/area-maps";
import { areaNumber, SECRET_AREA } from "@/lib/area-numbers";
import { useMapZoom } from "@/hooks/useMapZoom";
import { useAreaMap, useItems } from "@/lib/client-data";
import { cn } from "@/lib/cn";
import { mapPoint } from "@/lib/map-zoom";
import type { GatherKind, GatherPlace } from "@/lib/item-places";
import { gatherPointsLabel, groupLabel } from "@/lib/i18n/place-labels";
import type { GameText } from "@/lib/i18n/game-text";
import type { Messages } from "@/lib/i18n/messages";
import { groupBy, itemHref } from "@/lib/item-sources";
import { type Quest, type QuestSpawn, questHref } from "@/lib/quests";
import { spawnAreas, type SpawnArea } from "@/lib/quest-spawns";
import { button as buttonClass } from "@/styles/settings";

/** The mining and bug nodes' tools; other points show their likeliest item's icon. */
const NODE_SPRITES: Partial<Record<GatherKind, string>> = {
  mine: "/images/map-points/pickaxe.png",
  bug: "/images/map-points/net.png",
};

/** The monster-spawn marker: one claw for all of an area's monsters. */
const SPAWN_SPRITE = "/images/claw.png";

/** A map point's place in its box, following the zoom (`useMapZoom`). */
const zoomed = (pixels: number, offset: string) =>
  `calc(var(${offset}, 0%) + ${(pixels / AREA_MAP_SIZE) * 100}% * var(--zoom, 1))`;

/**
 * Marker art: the 16px sprites at 20px, or at their own 16px on a map under
 * 400px wide (phones), where 20px covers too much of it.
 */
const markerArt = "size-[2rem] @max-[40rem]:scale-80";

/**
 * An area's monsters as one marker: the white claw. The selected marker's
 * details carry each species and quantity.
 */
function MonsterAreaMarker({ selected }: { selected: boolean }) {
  return (
    <span className="grid size-full place-items-center">
      <img
        src={SPAWN_SPRITE}
        alt=""
        decoding="sync"
        className={cn(markerArt, "pixelated", selected && "outline-2 outline-white")}
      />
    </span>
  );
}

/** A quest's Map tab; its data loads when the tab opens. */
export default function QuestAreaMap({
  questId,
  spawns,
}: {
  questId: number;
  spawns?: QuestSpawn[];
}) {
  return <LoadedAreaMap questId={questId} spawns={spawns} />;
}

export function LoadedAreaMap({
  questId,
  gives,
  spawns,
}: {
  questId: number;
  gives?: (item: string) => boolean;
  spawns?: QuestSpawn[];
}) {
  const t = useT().quests.areaMap;
  const { map, loading } = useAreaMap(questId);
  if (map) return <AreaMap key={questId} map={map} gives={gives} spawns={spawns} />;
  if (loading) return <Loading>{t.loading}</Loading>;
  return <p className="text-negative">{t.loadError}</p>;
}

/** A quest's title in the site's language, or "Quest 123" for one the list doesn't have. */
function questTitle(t: Messages, game: GameText, quests: ReadonlyMap<number, Quest>, id: number) {
  const quest = quests.get(id);
  return quest ? game.quest(id, "title", quest.title) : t.items.detail.unknownQuest(id);
}

/** "Snowy Mountains (Day)", or the quest whose own points these are ("Pokke Farm Tour +2"). */
function placeName(
  t: Messages,
  game: GameText,
  place: GatherPlace,
  quests: ReadonlyMap<number, Quest>,
): string {
  if (!place.quests) return game.name("map", place.map);
  const [first, ...rest] = place.quests.map((id) => questTitle(t, game, quests, id));
  return rest.length > 0 ? t.quests.areaMap.andMore(first!, rest.length) : first!;
}

/**
 * An item's Map tab: a rank (or quest board) and a map where its points are,
 * then that map with the points that give it lit. The rank's usual points
 * come first; a quest with its own points has its own entry. Changing the
 * rank keeps the map when the new rank has it.
 */
export function ItemAreaMap({
  places,
  quests,
  gives,
}: {
  /** The item's gathering places; those without a `mapQuest` are left out. */
  places: GatherPlace[];
  quests: ReadonlyMap<number, Quest>;
  /** Whether an item name on a point is this item. */
  gives: (item: string) => boolean;
}) {
  const { t: messages, game, formatNumber } = useLocale();
  const t = messages.quests.areaMap;
  const groups = groupBy(
    places.filter((p) => p.mapQuest !== undefined),
    (p) => p.group,
  );
  const [choice, setChoice] = useState({ group: 0, place: 0 });
  const groupIndex = Math.min(choice.group, groups.length - 1);
  const [group, rows] = groups[groupIndex] ?? [];
  if (!group || !rows) return null;
  const placeIndex = Math.min(choice.place, rows.length - 1);
  const place = rows[placeIndex]!;

  const pickGroup = (next: number) => {
    const nextRows = groups[next]![1];
    const same = nextRows.findIndex((p) => p.map === place.map && !p.quests);
    setChoice({ group: next, place: Math.max(0, same) });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="mx-auto flex w-full max-w-[48rem] flex-col gap-2">
        <StepSelector
          groupLabel={t.rank}
          previousLabel={t.previousRank}
          nextLabel={t.nextRank}
          label={<span className="truncate">{groupLabel(messages, group)}</span>}
          index={groupIndex}
          count={groups.length}
          countLabel={t.position(groupIndex + 1, groups.length)}
          onChange={pickGroup}
        />
        <StepSelector
          groupLabel={t.map}
          previousLabel={t.previousMap}
          nextLabel={t.nextMap}
          label={
            <>
              <MapIcon map={place.map} className="size-[2.4rem]" />
              <span className="truncate">{placeName(messages, game, place, quests)}</span>
            </>
          }
          index={placeIndex}
          count={rows.length}
          countLabel={t.position(placeIndex + 1, rows.length)}
          onChange={(next) => setChoice({ group: groupIndex, place: next })}
        />
        <p className="m-0 text-fine whitespace-normal text-white/60">
          {place.quests && (
            <>
              {t.onlyIn(
                game.name("map", place.map),
                place.quests.map((id, i) => {
                  const quest = quests.get(id);
                  const title = questTitle(messages, game, quests, id);
                  return (
                    <span key={id}>
                      {i > 0 && ", "}
                      {quest ? (
                        <Link
                          href={questHref(quest)}
                          prefetch={false}
                          className="underline-offset-4 hover:underline"
                        >
                          {title}
                        </Link>
                      ) : (
                        title
                      )}
                    </span>
                  );
                }),
              )}{" "}
              ·{" "}
            </>
          )}
          {gatherPointsLabel(messages.items.gathering, place.points, formatNumber)} ·{" "}
          {t.upTo(formatNumber(place.chance))}
        </p>
      </div>
      <LoadedAreaMap questId={place.mapQuest!} gives={gives} />
    </div>
  );
}

/** A gathering point or an area's monsters, as one selectable marker. */
interface Marker {
  key: string;
  area: number;
  x: number;
  y: number;
  point?: Data["points"][number];
  monsterArea?: SpawnArea;
}

/**
 * The game's map of a quest, with its gathering points and monster spawns on
 * it. With `gives`, the points that give that item are lit and the rest dimmed.
 */
function AreaMap({
  map,
  gives,
  spawns,
}: {
  map: Data;
  gives?: (item: string) => boolean;
  /** The quest's monster spawn markers; none on an item's map. */
  spawns?: QuestSpawn[];
}) {
  const { t: messages, game, formatNumber } = useLocale();
  const t = messages.quests.areaMap;
  const { items } = useItems();
  /** A marker's index, or the secret area's button under the map. */
  const [selected, setSelected] = useState<number | "secret" | null>(null);
  const zoom = useMapZoom();
  const markers: Marker[] = [
    ...map.points.map((point, i) => ({
      key: `point-${i}`,
      area: point.area,
      x: point.x,
      y: point.y,
      point,
    })),
    ...spawnAreas(spawns ?? []).map((area, i) => ({
      key: `monsters-${i}`,
      // Spawns carry the stage index, as gathering.json does; the points are already numbered.
      area: areaNumber(map.texture, area.area),
      x: area.x,
      y: area.y,
      monsterArea: area,
    })),
  ];
  // The item icon for a name, or the herb's before the items load.
  const iconOf = (name: string) => {
    const id = items?.idOf(name);
    const item = id === undefined ? undefined : items?.get(id);
    return item?.known ? { type: item.type, color: item.color } : { type: "herb", color: "green" };
  };
  /** A gathering point shows its likeliest item. */
  const nodeItem = (p: Data["points"][number]) =>
    p.items.reduce((best, it) => (it.chance > best.chance ? it : best), p.items[0]!).item;
  const givesItem = (p: SecretPoint) =>
    !gives || p.items.some(({ item, chance }) => chance > 0 && gives(item));
  const lit = (m: Marker) => !m.point || givesItem(m.point);
  const secretLit = map.secret.some(givesItem);
  const marker = typeof selected === "number" ? markers[selected] : undefined;
  const shown = marker;
  const label = (kind: GatherKind) => t.kinds[kind];
  const markerLabel = (m: Marker) =>
    m.monsterArea
      ? t.monsterAreaLabel(t.area(m.area), t.species(formatNumber(m.monsterArea.monsters.length)))
      : t.pointLabel(t.area(m.area), label(m.point!.kind));
  const gatherCount = (fewest: number | null, most: number | null) => {
    if (fewest === null || most === null) return t.neverRunsOut;
    return fewest === most
      ? formatNumber(fewest)
      : t.gatherRange(formatNumber(fewest), formatNumber(most));
  };

  /** A gathering point's area, kind, gathers and items, lighting the item whose page this is. */
  const pointDetails = (area: number, point: SecretPoint) => (
    <>
      <StatList>
        <Stat label={t.areaHeading(t.area(area))}>
          <span className="whitespace-normal text-white">{label(point.kind)}</span>
        </Stat>
        {/* Fishing is per area, not a node with a gather count. */}
        {point.kind !== "fish" && (
          <Stat label={t.gathers}>
            <span className="text-white tabular-nums">
              {gatherCount(point.gathers, point.mostGathers)}
            </span>
          </Stat>
        )}
      </StatList>
      <div className="flex flex-col gap-y-[13px]">
        {point.items.map(({ item, chance }) => {
          // The item whose page this is, in the item list's selected green.
          const own = gives?.(item);
          const icon = iconOf(item);
          return (
            <div key={item} className="flex items-center">
              <Icon {...icon} />
              <Link
                href={itemHref(item)}
                prefetch={false}
                className={cn(
                  "w-cells-16 min-w-0 wrap-anywhere whitespace-normal underline-offset-4 hover:underline mobile:leading-[1.25]",
                  own ? "text-positive" : "text-white",
                )}
              >
                {game.name("item", item)}
              </Link>
              <span
                className={cn(
                  "flex-none whitespace-pre text-white tabular-nums",
                  own && "text-positive",
                )}
              >
                {`:${t.chance(formatNumber(chance)).padStart(5, " ")}`}
              </span>
            </div>
          );
        })}
      </div>
    </>
  );

  const pick = (event: React.MouseEvent<HTMLButtonElement>, i: number) => {
    // A key press (detail 0) has no position, and means its own marker.
    if (event.detail === 0) {
      setSelected(selected === i ? null : i);
      return;
    }
    const button = event.currentTarget.getBoundingClientRect();
    const box = event.currentTarget.parentElement!.getBoundingClientRect();
    const view = zoom.view.current;
    const [u, v] = mapPoint(
      view,
      (event.clientX - box.left) / box.width,
      (event.clientY - box.top) / box.height,
    );
    const visible = markers.map(({ x, y }, index) => ({ x, y, index }));
    setSelected(
      nextSelection(
        visible,
        u * AREA_MAP_SIZE,
        v * AREA_MAP_SIZE,
        (button.width / 2 / box.width / view.scale) * AREA_MAP_SIZE,
        typeof selected === "number" ? selected : null,
      ),
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div
        {...zoom.boxProps}
        className="@container relative mx-auto aspect-square w-full max-w-[48rem] touch-pan-y select-none"
      >
        <img
          src={areaMapSrc(map.texture)}
          alt=""
          draggable={false}
          className="size-full origin-top-left [transform:translate(var(--zoom-x,0%),var(--zoom-y,0%))_scale(var(--zoom,1))] pixelated"
        />
        {markers.map((m, i) => (
          <button
            key={m.key}
            type="button"
            aria-label={markerLabel(m)}
            aria-pressed={selected === i}
            onClick={(event) => pick(event, i)}
            style={{ left: zoomed(m.x, "--zoom-x"), top: zoomed(m.y, "--zoom-y") }}
            className={cn(
              // 16–20px art in a 44px touch target on phones (32px elsewhere,
              // where overlapping points are easier to aim at).
              "absolute grid size-[3.2rem] -translate-1/2 cursor-pointer place-items-center border-0 bg-transparent p-0 mobile:size-[4.4rem]",
              m.point && gives && lit(m) && "z-1",
              selected === i && "z-10",
            )}
          >
            {m.monsterArea ? (
              <MonsterAreaMarker selected={selected === i} />
            ) : (
              <span
                className={cn(
                  markerArt,
                  "flex items-center justify-center",
                  !lit(m) && "opacity-35",
                  selected === i && "opacity-100 outline-2 outline-white",
                )}
              >
                {NODE_SPRITES[m.point!.kind] || m.point!.items.length === 0 ? (
                  <img
                    src={NODE_SPRITES[m.point!.kind] ?? NODE_SPRITES.mine}
                    alt=""
                    className="size-[2rem] pixelated"
                  />
                ) : (
                  <Icon {...iconOf(nodeItem(m.point!))} size="small" className="mr-0" />
                )}
              </span>
            )}
          </button>
        ))}
      </div>
      {/* Most secret areas aren't drawn on the game's map, so they get a button of their own. */}
      {map.secret.length > 0 && (
        <button
          type="button"
          aria-pressed={selected === "secret"}
          onClick={() => setSelected(selected === "secret" ? null : "secret")}
          className={cn(
            buttonClass,
            "mx-auto",
            !secretLit && "opacity-35",
            selected === "secret" && "text-white opacity-100 outline-2 outline-white",
          )}
        >
          {t.area(SECRET_AREA)}
        </button>
      )}

      {shown?.monsterArea ? (
        <StatList>
          <Stat label={t.areaHeading(t.area(shown.area))}>
            <span className="text-white">
              {t.species(formatNumber(shown.monsterArea.monsters.length))}
            </span>
          </Stat>
          {shown.monsterArea.monsters.map(({ spawn, quantity, endless }) => (
            <Stat
              key={`${spawn.kind}:${spawn.monster.name}`}
              label={
                spawn.monster.href ? (
                  <Link
                    href={spawn.monster.href}
                    prefetch={false}
                    className="whitespace-normal text-white underline-offset-4 hover:underline"
                  >
                    {game.name("monster", spawn.monster.name)}
                  </Link>
                ) : (
                  <span className="whitespace-normal text-white">
                    {game.name("monster", spawn.monster.name)}
                  </span>
                )
              }
            >
              <span className="text-white tabular-nums">
                {endless ? t.keepsSpawning : `×${formatNumber(quantity)}`}
              </span>
            </Stat>
          ))}
        </StatList>
      ) : shown?.point ? (
        pointDetails(shown.area, shown.point)
      ) : selected === "secret" ? (
        <>
          <p className="m-0 text-fine whitespace-normal text-white/60">{t.secretOffMap}</p>
          {map.secret.map((point, i) => (
            <Fragment key={i}>{pointDetails(SECRET_AREA, point)}</Fragment>
          ))}
        </>
      ) : markers.length === 0 && map.secret.length === 0 ? (
        <p className="text-center text-fine whitespace-normal text-white/60">{t.empty}</p>
      ) : (
        <p className="text-center text-fine whitespace-normal text-white/60">
          {gives && `${t.litHint} `}
          {t.hint} {t.zoomHint}
        </p>
      )}
    </div>
  );
}
