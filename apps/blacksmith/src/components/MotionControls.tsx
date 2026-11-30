"use client";

import { useT } from "@/context/LanguageContext";
import { cn } from "@/lib/cn";
import { modelPanel, modelPanelButton } from "@/styles/model";

/** A list of motions to step through: a monster's moves or attacks, or all of a model's. */
export interface MotionList {
  kind: "all" | "moves" | "attacks";
  /** The motion shown in it (or last shown, for a list not shown), from 0. */
  position: number;
  count: number;
}

interface Props {
  /** One list ("all"), or a monster's moves and attacks in that order. */
  lists: MotionList[];
  /** The list being stepped through. */
  active: MotionList["kind"];
  /** Shows motion `position` (wrapping) of list `kind`. */
  onGo: (kind: MotionList["kind"], position: number) => void;
  playing: boolean;
  onPlayingChange: (playing: boolean) => void;
  /** Whether nothing in the game plays the motion shown. */
  unused: boolean;
  /** Whether the motion shown can hit. */
  attacking: boolean;
  /** The hunter's motions, named: picked from a list instead of counted. */
  named?: { labels: string[]; index: number; onSelect: (index: number) => void };
}

const panelButton = cn(modelPanelButton, "text-parchment");

/**
 * The motion controls over an animated model: previous, the motion shown,
 * next, and play/pause. A monster with attacks has two lists, its moves and
 * its attacks, each with its own stepper, one above the other: the one not
 * shown dims, and stepping it shows it.
 */
export default function MotionControls({
  lists,
  active,
  onGo,
  playing,
  onPlayingChange,
  unused,
  attacking,
  named,
}: Props) {
  const m = useT().equipment.model;
  const playWidth = Math.max(m.play.length, m.pause.length);
  const shown = lists.find((list) => list.kind === active) ?? lists[0]!;
  const split = lists.length > 1;
  const name = (kind: MotionList["kind"]) =>
    kind === "attacks" ? m.attacks : kind === "moves" ? m.moves : m.motions;

  /** Each list's arrows say which list they step. */
  const arrowLabel = (kind: MotionList["kind"], by: -1 | 1) =>
    kind === "attacks"
      ? by < 0
        ? m.previousAttack
        : m.nextAttack
      : kind === "moves"
        ? by < 0
          ? m.previousMove
          : m.nextMove
        : by < 0
          ? m.previousMotion
          : m.nextMotion;

  // An arrow of the list not shown first comes back to the motion it last
  // showed, then steps on from there.
  const arrow = (list: MotionList, by: -1 | 1) => (
    <button
      type="button"
      className={panelButton}
      aria-label={arrowLabel(list.kind, by)}
      onClick={() => onGo(list.kind, list.kind === active ? list.position + by : list.position)}
    >
      {by < 0 ? "‹" : "›"}
    </button>
  );

  /** "3/62", with `word` before it ("Move 3/62") where nothing else names the list. */
  const counter = (list: MotionList, word?: string) => {
    const current = list.kind === active;
    return (
      <span
        className="tabular-nums"
        // Split, the panel's own live region reads the list shown instead.
        aria-live={current && !split ? "polite" : undefined}
        title={current && unused ? m.unusedMotionHint : undefined}
      >
        {word && `${word} `}
        {/* As wide as the largest number, so the panel keeps its size. */}
        <span
          className={cn(
            "inline-block text-right",
            // An unused motion greys out, whether or not it would hit.
            current && (unused ? "text-unavailable" : attacking && "text-negative"),
          )}
          style={{ width: `calc(var(--cell) * ${String(list.count).length})` }}
        >
          {list.position + 1}
        </span>
        /{list.count}
        {current && !split && attacking && <span className="sr-only"> {m.attackMotion}</span>}
        {current && !split && unused && <span className="sr-only"> {m.unusedMotion}</span>}
      </span>
    );
  };

  const stepper = (list: MotionList, word?: string) => (
    <>
      {arrow(list, -1)}
      {named ? (
        <select
          aria-label={m.motion}
          className="cursor-pointer bg-transparent tracking-game"
          value={named.index}
          onChange={(event) => named.onSelect(Number(event.target.value))}
        >
          {named.labels.map((label, index) => (
            <option key={index} value={index} className="bg-black">
              {label}
            </option>
          ))}
        </select>
      ) : (
        counter(list, word)
      )}
      {arrow(list, 1)}
    </>
  );

  const play = (
    <button
      type="button"
      className={cn(panelButton, "text-left")}
      // As wide as the longer word, so the panel keeps its size.
      style={{ width: `calc(var(--cell) * ${playWidth})` }}
      onClick={() => onPlayingChange(!playing)}
    >
      {playing ? m.pause : m.play}
    </button>
  );

  const corner = "absolute right-2 bottom-2 z-10";

  if (!split)
    return (
      <div
        role="group"
        aria-label={m.motions}
        className={cn(modelPanel, corner, "flex items-center gap-[0.8rem]")}
      >
        {stepper(shown, m.motion)}
        {play}
      </div>
    );

  // On phones, Pause goes under the steppers, so the panel fits beside the
  // switches on the left.
  return (
    <div
      role="group"
      aria-label={m.motions}
      className={cn(
        modelPanel,
        corner,
        "flex items-center gap-[1.2rem] mobile:flex-col mobile:items-end mobile:gap-0",
      )}
    >
      {/* Always there, so a switch between the lists is read out too. */}
      <span className="sr-only" aria-live="polite">
        {m.listPosition(name(shown.kind), shown.position + 1, shown.count)}
        {unused && ` ${m.unusedMotion}`}
      </span>
      <div className="grid grid-cols-[auto_auto_auto_auto] items-center gap-x-[0.8rem]">
        {lists.map((list) => (
          <div
            key={list.kind}
            role="group"
            aria-label={name(list.kind)}
            className={cn(
              "col-span-4 grid grid-cols-subgrid items-center",
              list.kind !== active && "opacity-55",
            )}
          >
            <button
              type="button"
              aria-pressed={list.kind === active}
              onClick={() => onGo(list.kind, list.position)}
              className={cn(
                modelPanelButton,
                "text-left",
                list.kind === active ? "text-stat" : "text-parchment",
              )}
            >
              {name(list.kind)}
            </button>
            {stepper(list)}
          </div>
        ))}
      </div>
      {play}
    </div>
  );
}
