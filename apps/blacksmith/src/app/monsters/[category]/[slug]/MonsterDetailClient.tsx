"use client";

import { useMemo, useState } from "react";
import { DetailBody, DetailCard, DetailRule } from "@/components/DetailPanel";
import { cn } from "@/lib/cn";
import { hitzoneBest, hitzoneTable, hitzoneZero } from "@/styles/tables";
import type { MonsterCategory } from "@/lib/constants";
import { useMonster, useQuests } from "@/lib/client-data";
import { bestElement, isElementColumn } from "@/lib/hitzone-best";
import ModelFrame from "@/components/ModelFrame";
import ModelViewer, { type ModelAttack, type ModelCapsule } from "@/components/ModelViewer";
import { HitzoneLegend, type HitzonePart, HitzoneSwitches } from "@/components/HitzoneControls";
import MonsterBreaks from "@/components/MonsterBreaks";
import ModelPopover, { ModelButton } from "@/components/ModelPopover";
import MonsterAttacks from "@/components/MonsterAttacks";
import MonsterDrops from "@/components/MonsterDrops";
import MonsterQuests from "@/components/MonsterQuests";
import MonsterStatus from "@/components/MonsterStatus";
import SmallMonsterQuests from "@/components/SmallMonsterQuests";
import type { Tab } from "@/components/Tabs";
import MonsterTabs, { type MonsterTab } from "@/components/MonsterTabs";
import { breakIndex, breakKey, breakOnCapsule } from "@/lib/monster-breaks";
import { canCapture, formatRank } from "@/lib/monster-drops";
import { monsterRecordFor } from "@/lib/monster-ids";
import {
  bestCrownQuests,
  clearedQuestIds,
  questsWithMonster,
  smallMonsterStages,
} from "@/lib/quests";
import { crownCutoff, crownFor, cardSize, type Crown } from "@/lib/crowns";
import { monsterEffects } from "@/lib/monster-effects";
import CrownIcon from "@/components/CrownIcon";
import CrownCutoffs from "@/components/CrownCutoffs";
import { usePreferences } from "@/context/PreferencesContext";
import { useSave } from "@/context/SaveContext";
import {
  ATTACK_KINDS,
  attackColor,
  attackKind,
  useMonsterAttackMotions,
  useMonsterAttacks,
  useMonsterHitboxes,
  useMonsterModel,
  useMonsterUnusedMotions,
  type HitboxCapsule,
} from "@/lib/models";
import type { Monster, MonsterBreak } from "@/lib/types";
import { useLocale } from "@/context/LanguageContext";
import type { Messages } from "@/lib/i18n/messages";
import { breakLabel, partLabel } from "@/lib/i18n/monster-labels";
import Loading from "@/components/Loading";

interface Props {
  category: MonsterCategory;
  slug: string;
}

const HITZONE_COLS = ["cut", "bash", "shot", "fir", "wtr", "thn", "ice", "drg", "ko"] as const;

/**
 * A drop table rank's tab label: one of the common ranks ("low rank",
 * "g-rank"), else the bestiary's own ("1-2 star guild"), else as the data has it.
 */
function rankLabel(t: Messages, rank: string): string {
  const id = rank.trim().toLowerCase().replace(/\s+/g, "-");
  if (id in t.common.ranks) return t.common.ranks[id as keyof Messages["common"]["ranks"]];
  return t.monsters.drops.ranks[id] ?? formatRank(rank);
}

/** A hitzone part's colour on the model, by its place in the hitzone table. */
const hitboxColor = (index: number) => `var(--color-hitbox-${(index % 8) + 1})`;

/**
 * The flinch column is wider than the value columns: it can hold a range
 * ("100–160"). A phone has no room for it; there the value goes under the
 * part name (`flinchBelow`).
 */
const flinchColumn = "w-cells-8 mobile:hidden";
const flinchBelow = "hidden text-fine text-muted mobile:block";

/** Hitbox opacity: all shown, a highlighted part, and the rest while one is highlighted. */
const HITBOX_OPACITY = { shown: 0.35, highlighted: 0.6, dimmed: 0.08 };

/** Whether a capsule belongs to a highlight key: a hitzone part name, or a break's `breakKey`. */
function capsuleMatches(capsule: HitboxCapsule, key: string, breaks: MonsterBreak[]): boolean {
  const index = breakIndex(key);
  if (index === null) return capsule.parts.includes(key);
  const b = breaks[index];
  return !!b && (breakOnCapsule(b, capsule) || !!b.also_flinched?.includes(capsule.part));
}

const NO_BREAKS: MonsterBreak[] = [];

// Some monsters have no art; keep the layout and hide the broken-image glyph.
const hideBroken: React.ReactEventHandler<HTMLImageElement> = (e) => {
  e.currentTarget.style.visibility = "hidden";
};

/**
 * A Guild Card size record (percent) as the card shows it, with the crown it earns
 * after the size.
 */
function SizeRecord({
  size,
  monster,
  kind,
}: {
  size: number;
  monster: Monster;
  kind: "largest" | "smallest";
}) {
  const { t, formatNumber } = useLocale();
  const crown = monster.crowns ? crownFor(size, monster.crowns) : null;
  return (
    <StatRow
      label={t.monsters.detail[kind]}
      value={formatNumber(Math.round(cardSize(size, monster.base_size ?? 0)))}
      crown={crown && <CrownIcon crown={crown} className="max-w-none" />}
    />
  );
}

/**
 * A row of the stats table beside the portrait: label, value, then a crown
 * in a column of its own, so crowns line up. A `note` (the skill that stops
 * a roar) follows the value instead and runs on over the crown column, the
 * one cell that wraps. Rows are at least a crown high, so a row with one
 * sits in step. `spaced` sets the row a gap below the one before.
 */
function StatRow({
  label,
  value,
  crown,
  note,
  spaced,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  crown?: React.ReactNode;
  note?: React.ReactNode;
  spaced?: boolean;
}) {
  // m-0 clears the dd default margin first, so `spaced` can set the top one.
  const cell = cn("m-0 flex min-h-crown items-center", spaced && "mt-[0.6rem]");
  const valueCell = cn(cell, "text-white");
  return (
    <div className="contents">
      <dt className={cn(cell, "whitespace-nowrap text-stat")}>{label}</dt>
      {note ? (
        <dd className={cn(valueCell, "col-span-2 flex-wrap gap-x-(--cell) whitespace-normal")}>
          <span>{value}</span>
          {note}
        </dd>
      ) : (
        <>
          <dd className={cn(valueCell, "whitespace-nowrap tabular-nums")}>{value}</dd>
          <dd className={valueCell}>{crown}</dd>
        </>
      )}
    </div>
  );
}

export default function MonsterDetailClient({ category, slug }: Props) {
  const { t, game, formatNumber } = useLocale();
  const { item: monster, loading } = useMonster(category, slug);
  const modelUrl = useMonsterModel(monster?.name);
  const { quests } = useQuests();
  const { save } = useSave();
  const { markCleared, showHuntRecords } = usePreferences().prefs;
  // Open state is tied to the model, so navigating to another monster closes it.
  const [openModel, setOpenModel] = useState<string | null>(null);
  const modelOpen = modelUrl !== null && openModel === modelUrl;
  const hitboxes = useMonsterHitboxes(modelUrl);
  const [showHitzones, setShowHitzones] = useState(false);
  const attacks = useMonsterAttacks(modelUrl);
  const attackMotions = useMonsterAttackMotions(modelUrl);
  const unusedMotions = useMonsterUnusedMotions(modelOpen ? modelUrl : null);
  /** Whether the attack hitboxes show while an attack can hit (the motion lists split either way). */
  const [showAttacks, setShowAttacks] = useState(true);
  // Each attack in its element's colour (`attacks` stays undefined while loading, null if none).
  const coloredAttacks = useMemo(
    () =>
      attacks &&
      attacks.map((a): ModelAttack => {
        const kind = attackKind(a);
        return { ...a, color: attackColor(kind), harmless: kind === "harmless" };
      }),
    [attacks],
  );
  // The attack colours this monster uses, in the legend's order. Built from
  // the whole file: an attack whose joints are all missing from the model
  // would list a colour no box draws.
  const attackKinds = useMemo(() => {
    if (!attacks) return [];
    const present = new Set(attacks.map(attackKind));
    return ATTACK_KINDS.filter((kind) => present.has(kind)).map((kind) => ({
      color: attackColor(kind),
      label: t.monsters.hitzones.attackKinds[kind],
    }));
  }, [attacks, t]);
  /** The hunter beside the model, to scale. */
  const [showHunter, setShowHunter] = useState(true);
  // A part or break hovered in the hitzone tab or the legend, and one picked
  // in the legend (which only shows with the hitboxes, so a pick ends with
  // them). Hitzone parts go by name, breaks by `breakKey`.
  const [hoveredPart, setHoveredPart] = useState<string | null>(null);
  const [pinnedPart, setPinnedPart] = useState<string | null>(null);
  const highlight = hoveredPart ?? (showHitzones ? pinnedPart : null);

  const breaks = monster?.breaks ?? NO_BREAKS;

  // Hitzone parts that have hitboxes, coloured by their place in the table.
  const hitboxParts = useMemo<HitzonePart[]>(() => {
    if (!hitboxes || !monster?.hitzones) return [];
    return Object.keys(monster.hitzones)
      .map((name, i) => ({ name, label: partLabel(t, name), color: hitboxColor(i) }))
      .filter(({ name }) => hitboxes.some((capsule) => capsule.parts.includes(name)));
  }, [hitboxes, monster?.hitzones, t]);

  const capsules = useMemo<ModelCapsule[]>(() => {
    if (!hitboxes || (!showHitzones && !highlight)) return [];
    return hitboxes.map((capsule) => {
      const part = hitboxParts.find(({ name }) => capsule.parts.includes(name));
      const opacity = !highlight
        ? HITBOX_OPACITY.shown
        : capsuleMatches(capsule, highlight, breaks)
          ? HITBOX_OPACITY.highlighted
          : showHitzones
            ? HITBOX_OPACITY.dimmed
            : 0;
      return { ...capsule, color: part?.color ?? "var(--color-unavailable)", opacity };
    });
  }, [hitboxes, hitboxParts, showHitzones, highlight, breaks]);

  // The hitzone parts each break's hitboxes belong to, in table order.
  const breakHitzones = useMemo<string[][]>(() => {
    if (!hitboxes || !monster?.hitzones) return [];
    const order = Object.keys(monster.hitzones);
    return breaks.map((b) =>
      order.filter((name) => hitboxes.some((c) => breakOnCapsule(b, c) && c.parts.includes(name))),
    );
  }, [hitboxes, monster?.hitzones, breaks]);

  // Likewise for the parts a break needs flinched besides its own.
  const alsoHitzones = useMemo<string[][]>(() => {
    if (!hitboxes || !monster?.hitzones) return [];
    const order = Object.keys(monster.hitzones);
    return breaks.map((b) =>
      order.filter((name) =>
        hitboxes.some((c) => b.also_flinched?.includes(c.part) && c.parts.includes(name)),
      ),
    );
  }, [hitboxes, monster?.hitzones, breaks]);

  // The nav and the list of monsters on the left come from the monsters
  // layout (MonsterShell), which stays mounted; this is only the detail panel.
  if (loading || !monster) {
    return (
      <DetailCard>
        {loading ? <Loading>{t.common.loading}</Loading> : <p>{t.monsters.detail.notFound}</p>}
      </DetailCard>
    );
  }

  const name = game.name("monster", monster.name);
  /** Sizes are stored to two decimals; whole numbers are enough here. */
  const formatSize = (size: number) => formatNumber(Math.round(size));

  const hitzoneEntries = monster.hitzones ? Object.entries(monster.hitzones) : [];
  // Each hitzone row's flinch threshold, worked out by the data build; no
  // column for a monster without hitboxes or thresholds.
  const flinchByRow = monster.hitzone_flinch;
  // The most effective part per column, to highlight it. Elements are the
  // exception: there the best element in each part's row is highlighted (see
  // `bestElement`, which unlike this needs no second part to compare with).
  const bestHitzone: Partial<Record<(typeof HITZONE_COLS)[number], number>> = {};
  for (const col of HITZONE_COLS) {
    if (isElementColumn(col)) continue;
    const values = hitzoneEntries.map(([, v]) => Number(v[col])).filter((n) => n > 0);
    if (values.length > 1) bestHitzone[col] = Math.max(...values);
  }

  const breakable = new Set(breakHitzones.flat());

  // While the model shows hitboxes, part names take their hitbox colour as a legend.
  const partColor = (part: string) =>
    modelOpen && (showHitzones || highlight)
      ? hitboxParts.find(({ name }) => name === part)?.color
      : undefined;

  const hitzoneTab: Tab[] =
    hitzoneEntries.length > 0
      ? [
          {
            id: "hitzones",
            label: t.monsters.detail.tabs.hitzones,
            content: (
              <>
                <table className={hitzoneTable}>
                  <thead>
                    <tr>
                      <th>
                        {t.monsters.hitzones.part}
                        {flinchByRow && (
                          <span className={flinchBelow}>{t.monsters.hitzones.flinch}</span>
                        )}
                      </th>
                      {HITZONE_COLS.map((col) => (
                        <th key={col}>{t.monsters.hitzones.columns[col]}</th>
                      ))}
                      {flinchByRow && (
                        <th className={flinchColumn}>{t.monsters.hitzones.flinch}</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {hitzoneEntries.map(([part, values]) => {
                      const rowBestElement = bestElement(values);
                      return (
                        <tr
                          key={part}
                          // With the model open, hovering a part highlights its hitboxes.
                          onPointerEnter={(e) =>
                            modelOpen && e.pointerType === "mouse" && setHoveredPart(part)
                          }
                          onPointerLeave={() => setHoveredPart(null)}
                          className={cn(modelOpen && hoveredPart === part && "bg-white/10")}
                        >
                          <td style={{ color: partColor(part) }}>
                            {/* The table capitalises each word of a part id; the
                                label is already cased as the language writes it. */}
                            <span className="normal-case">{partLabel(t, part)}</span>
                            {breakable.has(part) && (
                              <span
                                className="ml-[0.4rem] text-fine text-gold"
                                title={t.monsters.breaks.breakable}
                              >
                                ◆<span className="sr-only">{t.monsters.breaks.breakableSr}</span>
                              </span>
                            )}
                            {flinchByRow?.[part] && (
                              <span className={flinchBelow}>{flinchByRow[part]}</span>
                            )}
                          </td>
                          {HITZONE_COLS.map((col) => {
                            const value = values[col];
                            const n = Number(value);
                            return (
                              <td
                                key={col}
                                className={cn(
                                  value !== undefined && n === 0 && hitzoneZero,
                                  value !== undefined &&
                                    (isElementColumn(col)
                                      ? n === rowBestElement
                                      : n === bestHitzone[col]) &&
                                    hitzoneBest,
                                  // On a phone KO ends the row (the flinch column is hidden).
                                  col === "ko" && flinchByRow && "mobile:after:hidden",
                                )}
                              >
                                {value ?? "—"}
                              </td>
                            );
                          })}
                          {flinchByRow && (
                            <td className={flinchColumn}>{flinchByRow[part] ?? "—"}</td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="text-fine leading-[1.4] whitespace-normal text-white/60">
                  {t.monsters.hitzones.highlights}
                </p>
                {monster.flinch_shared && hitzoneEntries.length > 1 && (
                  <p className="text-fine leading-[1.4] whitespace-normal text-white/60">
                    {t.monsters.hitzones.flinchShared}
                  </p>
                )}
                {breaks.length > 0 && (
                  <MonsterBreaks
                    breaks={breaks}
                    hitzones={breakHitzones}
                    alsoHitzones={alsoHitzones}
                    highlight={modelOpen ? hoveredPart : null}
                    onHover={modelOpen ? setHoveredPart : undefined}
                  />
                )}
              </>
            ),
          },
        ]
      : [];
  const attackTab: Tab[] = attacks?.length
    ? [
        {
          id: "attacks",
          label: t.monsters.detail.tabs.attacks,
          content: <MonsterAttacks attacks={attacks} motions={attackMotions} />,
        },
      ]
    : [];
  const statusTab: Tab[] = monster.tolerances
    ? [
        {
          id: "status",
          label: t.monsters.detail.tabs.status,
          content: (
            <MonsterStatus tolerances={monster.tolerances} itemEffects={monster.item_effects} />
          ),
        },
      ]
    : [];
  // One tab per rank's drop tables; the page groups them under Drops.
  const dropTabs: MonsterTab[] = Object.entries(monster.drops ?? {}).map(([rank, sources]) => ({
    id: rank,
    label: rankLabel(t, rank),
    content: <MonsterDrops sources={sources} />,
    group: { id: "drops", label: t.monsters.detail.tabs.drops },
  }));
  // Crown cutoffs as the Guild Card shows sizes, to a tenth the safe way.
  const crowns =
    monster.crowns && monster.base_size !== undefined
      ? {
          mini: crownCutoff("mini", monster.crowns, monster.base_size),
          silver: crownCutoff("silver", monster.crowns, monster.base_size),
          gold: crownCutoff("gold", monster.crowns, monster.base_size),
        }
      : null;
  const monsterQuests = quests ? questsWithMonster(quests, monster.name) : [];
  // The quests with the best chance of each crown, and that chance.
  const bestCrowns = bestCrownQuests(monsterQuests, monster.name);
  // The sizes its quests can roll, as the Guild Card shows them.
  const sizeRange =
    monster.size_range && monster.base_size !== undefined
      ? {
          min: cardSize(monster.size_range.min, monster.base_size),
          max: cardSize(monster.size_range.max, monster.base_size),
        }
      : null;
  const bestChance: Partial<Record<Crown, number>> = {};
  for (const list of bestCrowns.values())
    for (const { crown, chance } of list) bestChance[crown] = chance;
  const cleared = markCleared ? clearedQuestIds(save) : null;
  const questTab: Tab[] =
    monsterQuests.length > 0
      ? [
          {
            id: "quests",
            label: t.monsters.detail.tabs.quests,
            content: (
              <MonsterQuests
                quests={monsterQuests}
                cleared={cleared}
                bestCrowns={bestCrowns}
                // The crown cutoffs, as the key to the crowns marking the
                // best quest for each.
                legend={crowns && <CrownCutoffs cutoffs={crowns} best={bestChance} />}
              />
            ),
          },
        ]
      : [];
  const stages = quests ? smallMonsterStages(quests, monster.name) : [];
  const spawnTab: Tab[] =
    stages.length > 0
      ? [
          {
            id: "spawns",
            label: t.monsters.detail.tabs.spawns,
            content: <SmallMonsterQuests stages={stages} />,
          },
        ]
      : [];
  // The loaded hunter's Guild Card counts. Captures only for monsters the
  // game gives capture rewards for.
  const record = showHuntRecords ? monsterRecordFor(save?.monsters, monster.name) : null;
  const effects = monsterEffects(monster);
  const tabs: MonsterTab[] = [
    ...hitzoneTab,
    ...statusTab,
    ...attackTab,
    ...dropTabs,
    ...questTab,
    ...spawnTab,
  ];

  return (
    <>
      {/* Detail panel */}
      <DetailCard>
        {/* Name and description left of the portrait scroll (stacked on phones) */}
        <div className="flex flex-row items-start gap-4 mobile:flex-col-reverse mobile:items-stretch">
          <div className="flex min-w-0 flex-1 flex-col gap-2 text-main text-gold">
            <div className="flex items-center">
              <p className="min-w-0 leading-[1.25] whitespace-normal">{name}</p>
              {modelUrl && (
                <ModelButton
                  open={modelOpen}
                  onClick={() => setOpenModel(modelOpen ? null : modelUrl)}
                  className="ml-[0.4rem]"
                />
              )}
            </div>
            {monster.description && (
              <p className="text-small leading-[1.4] whitespace-normal text-white">
                {monster.description}
              </p>
            )}
            {(sizeRange || monster.base_hp !== undefined || effects.length > 0 || record) && (
              // One table for the monster's stats and the loaded hunter's
              // records of it, so labels, values and crowns line up.
              <dl className="m-0 grid grid-cols-[auto_auto_minmax(0,1fr)] items-start gap-x-[1.2rem] gap-y-[0.2rem] text-small">
                {sizeRange && (
                  <StatRow
                    label={t.monsters.detail.size}
                    value={t.monsters.detail.sizeRange(
                      formatSize(sizeRange.min),
                      formatSize(sizeRange.max),
                    )}
                  />
                )}
                {monster.base_hp !== undefined && (
                  <StatRow label={t.monsters.detail.baseHp} value={formatNumber(monster.base_hp)} />
                )}
                {effects.map(({ effect, level, skill }) => (
                  <StatRow
                    key={effect}
                    label={t.monsters.detail.effects[effect]}
                    value={t.monsters.detail.effects.levels[level]}
                    note={
                      <>
                        <span
                          aria-hidden
                          title={t.monsters.detail.effects.stoppedByTitle(
                            game.name("skill", skill),
                          )}
                        >
                          {t.monsters.detail.effects.stoppedBy(game.name("skill", skill))}
                        </span>
                        <span className="sr-only">
                          {t.monsters.detail.effects.stoppedByTitle(game.name("skill", skill))}
                        </span>
                      </>
                    }
                  />
                ))}
                {record && save && (
                  <>
                    {/* The loaded save's records, a gap below the monster's
                        own stats; screen readers hear whose they are. */}
                    <StatRow
                      spaced
                      label={
                        <>
                          <span className="sr-only">
                            {t.monsters.detail.guildCard(save.name)}:{" "}
                          </span>
                          {t.monsters.detail.hunted}
                        </>
                      }
                      value={formatNumber(record.kills)}
                    />
                    {canCapture(monster) && (
                      <StatRow
                        label={t.monsters.detail.captured}
                        value={formatNumber(record.captures)}
                      />
                    )}
                    {monster.base_size !== undefined && record.largest > 0 && (
                      <SizeRecord size={record.largest} monster={monster} kind="largest" />
                    )}
                    {monster.base_size !== undefined && record.smallest > 0 && (
                      <SizeRecord size={record.smallest} monster={monster} kind="smallest" />
                    )}
                  </>
                )}
              </dl>
            )}
          </div>
          <div className="flex shrink-0 flex-col items-center gap-[0.8rem] mobile:mx-auto">
            <div className="flex h-[11.2rem] w-[16.8rem] shrink-0 items-center justify-center bg-[url(/images/scroll.png)] bg-contain bg-center bg-no-repeat pixelated">
              <img
                className="h-[9rem] w-[9rem] object-contain pixelated"
                src={`/images/monsters/${slug}.png`}
                alt={name}
                decoding="sync"
                onError={hideBroken}
              />
            </div>
          </div>
        </div>

        <DetailBody>
          <DetailRule />
          {/* Keyed on the monster so the selected tab resets when navigating */}
          {tabs.length > 0 && (
            <MonsterTabs key={slug} label={t.monsters.detail.tabsLabel(name)} tabs={tabs} />
          )}
        </DetailBody>
      </DetailCard>
      {modelOpen && (
        <ModelPopover title={name} onClose={() => setOpenModel(null)}>
          <ModelFrame>
            <ModelViewer
              src={modelUrl}
              label={name}
              capsules={capsules}
              attacks={coloredAttacks ?? undefined}
              showAttacks={showAttacks}
              awaitAttacks={attacks === undefined}
              unusedMotions={unusedMotions ?? undefined}
              sizeHunter={monster.base_scale}
              showSizeHunter={showHunter}
              controls={
                hitboxParts.length > 0 || attacks || monster.base_scale ? (
                  <HitzoneSwitches
                    parts={hitboxParts}
                    show={showHitzones}
                    onShowChange={setShowHitzones}
                    attacks={
                      attacks
                        ? { show: showAttacks, onShowChange: setShowAttacks, kinds: attackKinds }
                        : undefined
                    }
                    hunter={
                      monster.base_scale
                        ? { show: showHunter, onShowChange: setShowHunter }
                        : undefined
                    }
                  />
                ) : undefined
              }
            />
            <HitzoneLegend
              parts={hitboxParts}
              breaks={breaks
                .map((b, i) => ({ key: breakKey(i), name: breakLabel(t, b.name) }))
                .filter((_, i) => (breakHitzones[i]?.length ?? 0) > 0)}
              show={showHitzones}
              pinned={pinnedPart}
              onPin={setPinnedPart}
              onHover={setHoveredPart}
            />
          </ModelFrame>
        </ModelPopover>
      )}
    </>
  );
}
