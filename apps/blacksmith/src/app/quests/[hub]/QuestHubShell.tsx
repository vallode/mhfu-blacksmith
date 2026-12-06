"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import Card from "@/components/Card";
import CardBox from "@/components/CardBox";
import PageBar, { PageTabs } from "@/components/PageBar";
import Icon from "@/components/Icon";
import MapIcon from "@/components/MapIcon";
import { SELECTOR_BAR_HEIGHT } from "@/components/SelectorBar";
import SplitPage from "@/components/SplitPage";
import TreeSortBar, { type SortSection } from "@/components/TreeSortBar";
import TypeBar, { TypeBarSpace, typeBarScrollPadding } from "@/components/TypeBar";
import { usePreferences } from "@/context/PreferencesContext";
import { useGameText, useT } from "@/context/LanguageContext";
import { useSave } from "@/context/SaveContext";
import { cn } from "@/lib/cn";
import { writeLastQuestHub } from "@/lib/last-quest-hub";
import { useQuests } from "@/lib/client-data";
import { groundName } from "@/app/items/source-labels";
import { mapGround } from "@/lib/maps";
import {
  activeQuestFilters,
  filtersShowing,
  matchesQuestFilters,
  questFilterOptions,
  type QuestFilters,
  type QuestTypeFilter,
} from "@/lib/quest-filter";
import { readQuestChoices, writeQuestChoices } from "@/lib/quest-filter-store";
import {
  clearedQuestIds,
  questHref,
  QUEST_HUBS,
  questsOnHub,
  questStarLevel,
  questStarLevels,
  DOWNLOADED_QUEST_HUBS,
  type QuestHubSlug,
} from "@/lib/quests";

/** The quest ID in /quests/<hub>/<id>/, if the path has one. */
function activeQuestId(pathname: string, hub: string): number | null {
  const rest = pathname.split("/").filter(Boolean);
  if (rest[0] !== "quests" || rest[1] !== hub || !rest[2]) return null;
  const id = Number(rest[2]);
  return Number.isInteger(id) ? id : null;
}

/** A star level's tab, or the one that lists every level. */
type StarChoice = number | "all";

/** One star level's tab in the page bar: its stars' count (or "All") and a star, green when shown. */
function StarTab({
  hub,
  stars,
  active,
  onSelect,
}: {
  hub: QuestHubSlug;
  stars: StarChoice;
  active: boolean;
  onSelect: () => void;
}) {
  const t = useT().quests;
  const level = stars === "all" ? null : questStarLevel(hub, stars);
  const label = level ? t.board.starLevel(level.stars, level.g) : t.board.allStars;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-label={label}
      title={label}
      aria-current={active ? "true" : undefined}
      className={cn(
        "group flex h-[52px] flex-none cursor-pointer items-center gap-[0.4rem] border-none bg-transparent px-[1rem] text-main leading-none text-white/60 hover:text-white",
        active && "text-positive hover:text-positive",
      )}
    >
      <span aria-hidden="true">
        {level ? `${level.g ? "G" : ""}${level.stars}` : t.board.allStarsTab}
      </span>
      <img
        src="/images/star.png"
        alt=""
        className={cn(
          "aspect-[13/14] w-[26px] pixelated",
          !active && "opacity-60 grayscale group-hover:opacity-100 group-hover:grayscale-0",
        )}
      />
    </button>
  );
}

/**
 * Heads a star level's quests in a list of every level, like the weapon
 * tree's rarity headers. Sticks to the top of the card while they scroll by,
 * except on phones, where the star bar is there. Opaque and above the titles
 * (Card's paragraphs are z-10), so rows scroll out of sight under it; out to
 * the card's edge, past the list's 13px inset. Always positioned, so its
 * screen-reader text stays inside the scrolling card instead of stretching the
 * page.
 */
function StarHeading({ hub, stars }: { hub: QuestHubSlug; stars: number }) {
  const t = useT().quests;
  const level = questStarLevel(hub, stars);
  return (
    <h2 className="sticky top-0 z-20 -ml-[13px] flex h-[34px] flex-none items-center gap-[0.4rem] border-b-2 border-black/40 px-5 text-sub font-normal text-parchment [background:linear-gradient(var(--color-selector),var(--color-selector)),var(--color-sheet)] mobile:relative">
      <span aria-hidden="true">
        {level.g && "G"}
        {level.stars}
      </span>
      <img src="/images/star.png" alt="" className="aspect-[13/14] w-[20px] pixelated" />
      <span className="sr-only">{t.board.starLevel(level.stars, level.g)}</span>
    </h2>
  );
}

/**
 * /quests/: the same frame as a board's page (without its bar of star
 * levels), with the quest boards in the list card and a prompt on the right.
 * The sidebar's Quests entry skips it, opening the board last viewed, whose
 * sort bar leads to the others.
 */
export function QuestBoardsShell({ children }: { children: React.ReactNode }) {
  const t = useT().quests;
  return (
    <div className="split-page">
      <CardBox data-tree-panel>
        <Card variant="weapon-tree">
          {/* Inset 13px, like the lists in TreeScroll (items, decorations). */}
          <nav aria-label={t.board.boards} className="flex flex-col pl-[13px]">
            {QUEST_HUBS.map((h) => (
              <Link key={h.slug} href={`/quests/${h.slug}/`} prefetch={false} className="list-row">
                <Icon type="ticket" alt="" />
                <p className="truncate">{t.hubs[h.slug]}</p>
                {DOWNLOADED_QUEST_HUBS.has(h.slug) && (
                  <span className="ml-auto flex-none pl-[0.8rem] text-small text-white/60">
                    {t.downloadable}
                  </span>
                )}
              </Link>
            ))}
          </nav>
        </Card>
      </CardBox>
      {children}
    </div>
  );
}

/**
 * A quest board: the board's star levels as tabs in the page bar, with one
 * for every level together; the quests down the left, under them a sort bar
 * (as under the weapon tree) whose menu picks the board and the filters (rank,
 * type, location and, with a hunter loaded, cleared or not); and the selected
 * quest, or a prompt to pick one, on the right.
 *
 * On phones the star levels move from the page bar to a TypeBar over the top
 * of the list card, which fills the screen, and a quest slides up over it
 * (SplitPage). A board of downloaded quests (`DOWNLOADED_QUEST_HUBS`), with
 * few quests, has no tabs: it always lists every level, each under a heading.
 * With a hunter loaded, the quests they have cleared are marked CLEAR!!, like
 * the game's quest sheet. Lives in the hub's layout so the list stays mounted,
 * keeping its scroll position, when a quest is selected.
 */
export default function QuestHubShell({
  hub,
  children,
}: {
  hub: QuestHubSlug;
  children: React.ReactNode;
}) {
  const all = useT();
  const t = all.quests;
  const game = useGameText();
  const { quests, error } = useQuests();
  const single = DOWNLOADED_QUEST_HUBS.has(hub);
  const onHub = useMemo(() => (quests ? questsOnHub(quests, hub) : []), [quests, hub]);
  const id = activeQuestId(usePathname(), hub);
  const active = onHub.find((q) => q.id === id);
  const listRef = useRef<HTMLDivElement>(null);
  const { save } = useSave();
  const { markCleared } = usePreferences().prefs;
  const cleared = useMemo(() => (markCleared ? clearedQuestIds(save) : null), [markCleared, save]);
  const revealed = useRef(false);

  // Remember the board so the main menu's "Quests" entry reopens it.
  useEffect(() => writeLastQuestHub(hub), [hub]);

  // A save has no cleared bit for downloaded quests.
  const clearedHere = single ? null : cleared;

  // The star level (null: the first) and filters. Opening a quest switches to
  // its level, and drops the filters that hide it; the tabs and the sort bar
  // change them without leaving the quest. The choices are read on
  // mount: nothing renders from them until the quests have loaded, which is
  // never the case on the first (hydrating) render.
  const [stars, setStars] = useState<number | null>(null);
  const [choices, setChoices] = useState(readQuestChoices);
  const board = questFilterOptions(onHub, clearedHere);
  // Closing the quest (no ID) forgets it, so opening it again counts.
  const [syncedTo, setSyncedTo] = useState<number | null>(null);
  if (id !== syncedTo && (active || id === null)) {
    setSyncedTo(id);
    if (active) {
      setStars(active.stars);
      setChoices({
        ...choices,
        filters: filtersShowing(active, choices.filters, board, clearedHere),
      });
    }
  }
  useEffect(() => writeQuestChoices(choices), [choices]);

  const filters = activeQuestFilters(choices.filters, board);
  // The rank filter leaves out the star levels it has no quests at.
  const inRank = onHub.filter((q) => filters.rank === "all" || q.rank === filters.rank);
  const levels = questStarLevels(inRank);
  const allStars = single || choices.allStars;
  const current: StarChoice | undefined = allStars
    ? "all"
    : stars !== null && levels.includes(stars)
      ? stars
      : levels[0];
  const tabs: StarChoice[] = ["all", ...levels];
  const atLevel = allStars ? inRank : inRank.filter((q) => q.stars === current);
  const shown = atLevel.filter((q) => matchesQuestFilters(q, filters, clearedHere));

  // On the first load of a quest page, bring its row into view.
  const ready = onHub.length > 0;
  useEffect(() => {
    if (!ready || revealed.current) return;
    revealed.current = true;
    if (id !== null) {
      listRef.current
        ?.querySelector<HTMLElement>(`[data-quest="${id}"]`)
        ?.scrollIntoView({ block: "center" });
    }
  }, [ready, id]);

  // The list's scroll container is the card's body around it.
  const scrollToTop = () => listRef.current?.parentElement?.scrollTo({ top: 0 });

  const showLevel = (s: StarChoice) => {
    setChoices({ ...choices, allStars: s === "all" });
    if (s !== "all") setStars(s);
    scrollToTop();
  };

  const levelName = (s: StarChoice) => {
    if (s === "all") return t.board.allStars;
    const level = questStarLevel(hub, s);
    return t.board.starLevel(level.stars, level.g);
  };

  const typeLabel = (type: QuestTypeFilter) =>
    type === "urgent" ? t.filters.urgent : type === "key" ? t.filters.key : t.types[type];
  /** A map of the ground, whose name in the site's language the ground goes by. */
  const groundMap = (ground: string) =>
    onHub.find((q) => q.map !== null && mapGround(q.map) === ground)?.map ?? ground;

  // Every value the board has is listed, whatever the star level and the other
  // filters leave of it, so the menu keeps its size as they change. The counts
  // are what each choice would list with the other filters as they are.
  const filterSection = <K extends keyof QuestFilters>(
    key: K,
    title: string,
    label: (value: QuestFilters[K]) => string,
    glyph?: (value: QuestFilters[K]) => React.ReactNode,
  ): SortSection | false =>
    board[key].length > 1 && {
      title,
      options: (["all", ...board[key]] as QuestFilters[K][]).map((value) => ({
        key: value,
        label: label(value),
        glyph: glyph?.(value),
        // A rank changes the star levels too, so its count here would mislead.
        count:
          key === "rank"
            ? undefined
            : atLevel.filter((q) =>
                matchesQuestFilters(q, { ...filters, [key]: value }, clearedHere),
              ).length,
        selected: value === filters[key],
        choose: () => {
          setChoices({ ...choices, filters: { ...choices.filters, [key]: value } });
          scrollToTop();
        },
      })),
    };

  const rankLabel = (rank: QuestFilters["rank"]) =>
    rank === "all" ? t.filters.allRanks : all.common.ranks[rank];
  const groundLabel = (ground: string) =>
    ground === "all" ? t.filters.allLocations : groundName(game, groundMap(ground));

  const sections = [
    {
      title: t.filters.board,
      options: QUEST_HUBS.map((h) => ({
        key: h.slug,
        label: t.hubs[h.slug],
        selected: h.slug === hub,
        href: `/quests/${h.slug}/`,
      })),
    },
    filterSection("rank", t.filters.rank, rankLabel),
    filterSection("type", t.filters.type, (type) =>
      type === "all" ? t.filters.allTypes : typeLabel(type),
    ),
    filterSection("hunter", t.filters.hunter, (hunter) => t.filters.hunterFilters[hunter]),
    filterSection("ground", t.filters.location, groundLabel, (ground) =>
      ground === "all" ? null : <MapIcon map={ground} title="" className="size-[2.4rem]" />,
    ),
  ].filter((section): section is SortSection => !!section);

  // With filters set, a Guild board goes by its rank alone, to leave them room.
  const guildRank = QUEST_HUBS.find((h) => h.slug === hub)?.rank;
  const filtered = Object.values(filters).some((value) => value !== "all");
  const summary = t.filters.summary(
    [
      filtered && guildRank ? all.common.ranks[guildRank] : t.hubs[hub],
      filters.rank !== "all" && rankLabel(filters.rank),
      filters.type !== "all" && typeLabel(filters.type),
      filters.hunter !== "all" && t.filters.hunterFilters[filters.hunter],
      filters.ground !== "all" && groundLabel(filters.ground),
    ].filter((part): part is string => !!part),
  );

  return (
    <>
      {/* Phones leave it off: a board's star levels are in the list card's
          TypeBar, and a board of downloaded quests has no tabs to show. */}
      <PageBar
        hideOnPhone
        title={t.board.title(t.hubs[hub])}
        tabs={
          !single &&
          levels.length > 0 && (
            <PageTabs label={t.board.starLevels}>
              {tabs.map((s) => (
                <StarTab
                  key={s}
                  hub={hub}
                  stars={s}
                  active={s === current}
                  onSelect={() => showLevel(s)}
                />
              ))}
            </PageTabs>
          )
        }
      />

      <SplitPage
        closeHref={id === null ? undefined : `/quests/${hub}/`}
        list={
          // Above the card (z-1) so the bar and its arrows draw over the frame.
          <CardBox data-tree-panel>
            <Card variant="weapon-tree" bodyClassName={single ? undefined : typeBarScrollPadding}>
              {!single && <TypeBarSpace />}
              {/* Inset 13px, like the lists in TreeScroll (items, decorations). */}
              <div ref={listRef} className="flex flex-col pl-[13px]">
                {error && <p className="px-[16px] text-negative">{t.loadError}</p>}
                {ready && shown.length === 0 && (
                  <p className="px-[16px] text-muted">{t.board.noMatches}</p>
                )}
                {questStarLevels(shown).map((level) => (
                  <section key={level} className="flex flex-col">
                    {allStars && <StarHeading hub={hub} stars={level} />}
                    {shown
                      .filter((q) => q.stars === level)
                      .map((q) => (
                        <Link
                          key={q.id}
                          data-quest={q.id}
                          href={questHref(q)}
                          prefetch={false}
                          aria-current={q.id === id ? "page" : undefined}
                          className={cn(
                            "list-row",
                            q.id === id && "bg-(image:--gradient-hover-glow)",
                          )}
                        >
                          <p className={cn("truncate", q.urgent && "text-negative")}>
                            {game.quest(q.id, "title", q.title)}
                            {q.urgent && <span className="sr-only">{t.board.urgent}</span>}
                            {q.key && (
                              <>
                                {" "}
                                <span aria-hidden className="text-stat">
                                  ★
                                </span>
                                <span className="sr-only">{t.board.key}</span>
                              </>
                            )}
                          </p>
                          {q.japanOnly && (
                            <span
                              title={t.japanOnly}
                              className="relative ml-auto flex-none pl-[0.8rem] text-small text-stat"
                            >
                              <span aria-hidden="true">{t.board.japanOnlyTag}</span>
                              <span className="sr-only">{t.japanOnly}</span>
                            </span>
                          )}
                          {cleared?.has(q.id) && (
                            <span
                              className={cn(
                                "flex-none pl-[0.8rem] text-stat",
                                !q.japanOnly && "ml-auto",
                              )}
                            >
                              {t.cleared}
                            </span>
                          )}
                        </Link>
                      ))}
                  </section>
                ))}
              </div>
              {/* Room to scroll the last rows clear of the sort bar. */}
              <div
                className="flex-none"
                style={{ height: SELECTOR_BAR_HEIGHT }}
                aria-hidden="true"
              />
            </Card>
            {!single && ready && current !== undefined && (
              <TypeBar
                types={tabs}
                current={current}
                onSelect={showLevel}
                name={levelName}
                icon={(_, place) =>
                  place === "bar" ? (
                    <img
                      src="/images/star.png"
                      alt=""
                      className="mr-[1rem] aspect-[13/14] w-[26px] flex-none pixelated"
                    />
                  ) : (
                    // The grid's 52px icon slot, with the star at three times
                    // its pixels.
                    <span className="flex size-[52px] items-center justify-center">
                      <img
                        src="/images/star.png"
                        alt=""
                        className="aspect-[13/14] w-[39px] pixelated"
                      />
                    </span>
                  )
                }
                labels={{
                  group: t.board.starLevelGroup,
                  previous: t.board.previousStarLevel,
                  next: t.board.nextStarLevel,
                  choose: t.board.chooseStarLevel,
                  grid: t.board.starLevels,
                }}
              />
            )}
            <TreeSortBar
              sections={sections}
              summary={summary}
              count={ready ? `${shown.length}/${atLevel.length}` : undefined}
              label={
                ready
                  ? t.filters.barLabelCount(summary, shown.length, atLevel.length)
                  : t.filters.barLabel(summary)
              }
              menuLabel={t.filters.menu}
            />
          </CardBox>
        }
      >
        {children}
      </SplitPage>
    </>
  );
}
