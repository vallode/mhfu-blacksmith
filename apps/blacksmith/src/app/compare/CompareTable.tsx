"use client";

/**
 * The picked weapons in columns, a row per stat. The first is the baseline:
 * every other column shows how far it is from it, green where better and red
 * where worse (as the game's stat arrows for stats that go in steps), and the
 * best of a row is gold. Rows that none of the picks has (a bowgun's reload
 * beside swords) are left out.
 */
import Link from "next/link";
import DamageButton from "@/components/DamageButton";
import { StatArrows } from "@/components/DetailPanel";
import Icon from "@/components/Icon";
import Loading from "@/components/Loading";
import SharpnessBar from "@/components/SharpnessBar";
import SlotMark from "@/components/SlotMark";
import { useGameText, useLocale, useT } from "@/context/LanguageContext";
import { cn } from "@/lib/cn";
import { MAX_PICKS, type ComparePicks } from "@/lib/compare-store";
import type { WeaponRef } from "@/lib/damage-store";
import type { Weapon } from "@/lib/types";
import {
  arrowCount,
  bestOf,
  comparable,
  COMPARE_ROWS,
  type CompareRow,
  difference,
  ELEMENT_COLOURS,
  figures,
  rowShown,
  rowValue,
  STEP_ROWS,
  shownValue,
  type WeaponFigures,
} from "@/lib/weapon-compare";
import { RECOIL_LEVELS, RELOAD_LEVELS } from "game-data/gunner";
import { pressable, textButton } from "@/styles/set-builder";

const cell =
  "isolate flex min-h-[4.4rem] flex-col justify-center gap-[0.2rem] border-b border-white/10 px-[0.8rem] py-[0.4rem]";
const labelCell = cn(
  cell,
  "sticky left-0 z-2 bg-sheet text-small text-parchment mobile:max-w-[11rem] mobile:text-fine",
);

/** Rows every weapon has, shown even when they tie. */
const ALWAYS: ReadonlySet<CompareRow> = new Set(["attack", "affinity", "slots", "rarity"]);

export default function CompareTable({
  picks,
  refs,
  weapons,
  onAdd,
}: {
  picks: ComparePicks;
  refs: WeaponRef[];
  weapons: (Weapon | null | undefined)[];
  onAdd: () => void;
}) {
  const t = useT();
  const tc = t.compare;
  const tw = t.equipment.weapon;
  const game = useGameText();
  const { formatNumber } = useLocale();
  const figs = weapons.map((w) => (w ? figures(w) : null));
  const canAdd = refs.length < MAX_PICKS;
  const columns = refs.length + (canAdd ? 1 : 0);
  const lookup = (table: Record<string, string>, value: string) => table[value] ?? value;
  const loaded = figs.filter((f): f is WeaponFigures => !!f);
  const rows = COMPARE_ROWS.filter((row) => ALWAYS.has(row) || rowShown(row, loaded));
  // The baseline: the first pick, or the first that loaded when it's missing.
  const baseIndex = figs.findIndex((f) => f);
  const base = baseIndex < 0 ? null : figs[baseIndex]!;
  const nameOf = (i: number) => {
    const w = weapons[i];
    return w ? game.name("weapon", w.name) : refs[i]!.slug;
  };

  const show = (row: CompareRow, f: WeaponFigures, v: number | null): React.ReactNode => {
    if (v === null) return tc.none;
    switch (row) {
      case "affinity":
        return `${v > 0 ? "+" : ""}${formatNumber(v)}%`;
      case "cost":
        return t.common.zenny(formatNumber(v));
      case "defenseBonus":
        return `+${formatNumber(v)}`;
      case "reload":
        return lookup(tw.reloadValues, RELOAD_LEVELS[v]!);
      case "recoil":
        return lookup(tw.recoilValues, RECOIL_LEVELS[v]!);
      case "slots":
        return (
          <span
            className="inline-flex h-[1lh] items-center"
            aria-label={t.setBuilder.form.slotCount(v)}
          >
            {Array.from({ length: 3 }, (_, i) =>
              i < v ? (
                <SlotMark key={i} />
              ) : (
                <span
                  key={i}
                  aria-hidden="true"
                  className="inline-flex w-[0.9em] justify-center opacity-50"
                >
                  -
                </span>
              ),
            )}
          </span>
        );
      case "element":
        return (
          <span className="flex flex-col">
            {f.elements.map((e) => (
              <span key={e.name} style={{ color: ELEMENT_COLOURS[e.name] }}>
                {t.common.elements[e.name] ?? e.name} {formatNumber(e.shown)}
              </span>
            ))}
          </span>
        );
      case "elementHit":
        return f.elements
          .filter((e) => e.hit !== null)
          .map((e) => formatNumber(shownValue(row, e.hit!)))
          .join(" / ");
      default:
        return formatNumber(shownValue(row, v));
    }
  };

  const diff = (row: CompareRow, i: number): React.ReactNode => {
    const f = figs[i];
    if (i === baseIndex || !f || !base) return null;
    if (!comparable(row, base, f)) return null;
    const baseValue = rowValue(base, row);
    const d = difference(row, rowValue(f, row), baseValue);
    if (!d) return null;
    // The game's stat arrows, up when better, as many as the difference is large.
    const arrows = (
      <StatArrows steps={(d.better ? 1 : -1) * arrowCount(row, d.by, baseValue ?? 0)} />
    );
    const by = `${d.by > 0 ? "+" : ""}${formatNumber(d.by)}${row === "affinity" ? "%" : ""}`;
    const label = d.better ? tc.better(by) : tc.worse(by);
    // Rows of steps show only the arrows; amounts show the difference beside them.
    if (STEP_ROWS.has(row))
      return (
        <span title={label} aria-label={label} role="img" className="flex">
          {arrows}
        </span>
      );
    return (
      <span
        title={label}
        className={cn("flex items-center text-fine", d.better ? "text-positive" : "text-negative")}
      >
        {arrows}
        {by}
      </span>
    );
  };

  return (
    <div className="-mx-[0.8rem] flex-none overflow-x-auto overflow-y-hidden">
      <div
        role="table"
        aria-label={tc.title}
        className="grid text-sub mobile:text-small"
        style={{
          gridTemplateColumns: `auto repeat(${columns}, minmax(21.2rem, 1fr))`,
        }}
      >
        {/* The weapons. */}
        <div role="row" className="contents">
          <div role="columnheader" className={labelCell} />
          {refs.map((ref, i) => {
            const w = weapons[i];
            return (
              <div
                key={`${ref.type}/${ref.slug}`}
                role="columnheader"
                className={cn(
                  cell,
                  "relative justify-start pr-[3.2rem]",
                  i === baseIndex && "bg-white/5",
                )}
              >
                {w ? (
                  <span className="flex min-w-0 items-center gap-[0.8rem]">
                    <Icon type={w.type} rarity={w.rarity} color={w.color} alt="" className="mr-0" />
                    <span className="flex min-w-0 flex-col">
                      <Link
                        href={`/blacksmith/${ref.type}/${ref.slug}/`}
                        className="truncate text-white hover:text-stat focus-visible:text-stat"
                      >
                        {game.name("weapon", w.name)}
                      </Link>
                      <span className="truncate text-fine text-parchment">
                        {i === baseIndex ? tc.baseline : t.common.weaponTypes[ref.type]}
                      </span>
                    </span>
                  </span>
                ) : w === null ? (
                  <span className="text-negative">{tc.notFound}</span>
                ) : (
                  <Loading>{t.common.loading}</Loading>
                )}
                <span className="flex items-center gap-[0.4rem]">
                  {w && <DamageButton weapon={ref} className="-ml-[0.8rem]" />}
                  {i > 0 && (
                    <button
                      type="button"
                      className={textButton}
                      aria-label={tc.makeBaselineLabel(nameOf(i))}
                      onClick={() => picks.makeBaseline(ref)}
                    >
                      {tc.makeBaseline}
                    </button>
                  )}
                </span>
                <button
                  type="button"
                  aria-label={tc.removeWeapon(nameOf(i))}
                  title={tc.removeWeapon(nameOf(i))}
                  className={cn(
                    textButton,
                    "absolute top-[0.4rem] right-[0.6rem] text-[2.4rem] leading-none",
                  )}
                  onClick={() => picks.remove(ref)}
                >
                  ×
                </button>
              </div>
            );
          })}
          {canAdd && (
            <div role="columnheader" className={cn(cell, "justify-start")}>
              <button
                type="button"
                className={cn(
                  pressable,
                  "flex min-h-[4.4rem] items-center justify-center border-2 border-dashed border-white/30 px-[1rem] text-small text-white/80",
                )}
                onClick={onAdd}
              >
                + {tc.addWeapon}
              </button>
            </div>
          )}
        </div>

        {rows.map((row) => {
          const values = figs.map((f) => (f ? rowValue(f, row) : null));
          // The best among the weapons that compare with the baseline on this row.
          const best = bestOf(
            values.map((v, i) => (base && figs[i] && comparable(row, base, figs[i]!) ? v : null)),
            row,
          );
          return (
            <div key={row} role="row" className="contents">
              <div role="rowheader" className={labelCell}>
                {tc.rows[row]}
              </div>
              {refs.map((ref, i) => {
                const f = figs[i];
                const v = values[i] ?? null;
                const w = weapons[i];
                // Unlike the baseline (another type's attack, a gunner's raw): greyed, not ranked.
                const unlike = !!base && !!f && i !== baseIndex && !comparable(row, base, f);
                const isBest =
                  !unlike && v !== null && best !== null && shownValue(row, v) === best;
                return (
                  <div
                    key={`${ref.type}/${ref.slug}`}
                    role="cell"
                    className={cn(cell, i === baseIndex && "bg-white/5")}
                  >
                    {!f || !w ? null : row === "sharpness" && v !== null ? (
                      // The bars set the column's narrowest width; arrows wrap under them.
                      <span className="flex flex-wrap items-center gap-[0.4rem]">
                        <span className="flex flex-col items-start gap-[0.4rem]">
                          {w.sharpness && <SharpnessBar values={w.sharpness} />}
                          {w.sharpness_plus && <SharpnessBar values={w.sharpness_plus} plus />}
                        </span>
                        {diff(row, i)}
                      </span>
                    ) : (
                      <span className="flex flex-wrap items-center gap-x-[0.8rem]">
                        <span
                          className={cn(
                            isBest ? "text-gold" : unlike ? "text-white/50" : "text-white",
                          )}
                          title={isBest ? tc.best : undefined}
                        >
                          {show(row, f, v)}
                          {isBest && " ★"}
                        </span>
                        {diff(row, i)}
                      </span>
                    )}
                  </div>
                );
              })}
              {canAdd && <div role="cell" className={cell} />}
            </div>
          );
        })}

        {/* Rows that aren't numbers: a gunlance's shelling, a horn's notes. */}
        {weapons.some((w) => w?.shelling) && (
          <div role="row" className="contents">
            <div role="rowheader" className={labelCell}>
              {tc.shelling}
            </div>
            {refs.map((ref, i) => {
              const s = weapons[i]?.shelling;
              return (
                <div
                  key={`${ref.type}/${ref.slug}`}
                  role="cell"
                  className={cn(cell, "text-white", i === baseIndex && "bg-white/5")}
                >
                  {s
                    ? tc.shellingValue(
                        lookup(tw.shellingTypes, s.type),
                        formatNumber(Number(s.level)),
                      )
                    : tc.none}
                </div>
              );
            })}
            {canAdd && <div role="cell" className={cell} />}
          </div>
        )}
        {weapons.some((w) => w?.notes?.length) && (
          <div role="row" className="contents">
            <div role="rowheader" className={labelCell}>
              {tc.notes}
            </div>
            {refs.map((ref, i) => {
              const notes = weapons[i]?.notes;
              return (
                <div
                  key={`${ref.type}/${ref.slug}`}
                  role="cell"
                  className={cn(cell, "text-white", i === baseIndex && "bg-white/5")}
                >
                  {notes?.length ? (
                    <span className="flex">
                      {notes.map((note, n) => (
                        <Icon
                          key={n}
                          type="note"
                          color={`note-${note}`}
                          alt={lookup(tw.notes, note)}
                        />
                      ))}
                    </span>
                  ) : (
                    tc.none
                  )}
                </div>
              );
            })}
            {canAdd && <div role="cell" className={cell} />}
          </div>
        )}
      </div>
    </div>
  );
}
