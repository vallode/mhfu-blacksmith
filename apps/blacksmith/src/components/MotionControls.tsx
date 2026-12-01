"use client";

import { type RefObject, useEffect, useRef } from "react";

import { useLocale } from "@/context/LanguageContext";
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
  /** The motion shown's last frame (60 fps). */
  frames: number;
  /** The latest last frame of any motion: the frame counter's width. */
  longestFrames: number;
  /**
   * Set here to show a frame on the counter: the viewer calls it each frame,
   * as the motion plays, rather than rendering it.
   */
  showFrameRef: RefObject<((frame: number) => void) | null>;
  /** Pauses the motion and moves it `by` frames. */
  onStep: (by: -1 | 1) => void;
}

const panelButton = cn(modelPanelButton, "text-parchment");

/**
 * The motion controls over an animated model: previous, the motion shown,
 * next, and play/pause. A monster with attacks has two lists, its moves and
 * its attacks, each with its own stepper, one above the other: the one not
 * shown dims, and stepping it shows it. Under them, a frame stepper pauses
 * the motion and moves it a frame (of 60 a second) at a time, the frames an
 * attack's hitboxes are given in.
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
  frames,
  longestFrames,
  showFrameRef,
  onStep,
}: Props) {
  const { t, formatNumber } = useLocale();
  const m = t.equipment.model;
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

  /** "‹ Frame 12/90 ›": the frame shown, from 0, of the motion's last. */
  /** "12/90", or "Frame 12/90" where nothing beside it names it. */
  const frameText = (frame: number, last = frames) =>
    (split ? m.frameValue : m.frameNamed)(formatNumber(frame), formatNumber(last));
  const counterRef = useRef<HTMLSpanElement>(null);
  const announceRef = useRef<HTMLSpanElement>(null);
  /** Set by a step, so the frame it lands on is read out once it shows. */
  const stepped = useRef(false);
  // The counter and the announcement are written here, not rendered, since
  // the counter changes 60 times a second as the motion plays.
  useEffect(() => {
    showFrameRef.current = (frame) => {
      const counter = counterRef.current;
      const text = frameText(frame);
      if (counter && counter.textContent !== text) counter.textContent = text;
      if (stepped.current && announceRef.current) {
        stepped.current = false;
        announceRef.current.textContent = m.framePosition(
          formatNumber(frame),
          formatNumber(frames),
        );
      }
    };
    return () => {
      showFrameRef.current = null;
    };
  });
  const step = (by: -1 | 1) => {
    stepped.current = true;
    onStep(by);
  };

  /** "‹ Frame 12/90 ›": the frame shown, from 0, of the motion's last. */
  const frameStepper = () => (
    <>
      <button
        type="button"
        className={panelButton}
        aria-label={m.previousFrame}
        onClick={() => step(-1)}
      >
        ‹
      </button>
      <span
        ref={counterRef}
        // As wide as the longest motion's, so the panel keeps its size.
        className="inline-block text-right tabular-nums"
        style={{
          minWidth: `calc(var(--cell) * ${frameText(longestFrames, longestFrames).length})`,
        }}
      />
      <button
        type="button"
        className={panelButton}
        aria-label={m.nextFrame}
        onClick={() => step(1)}
      >
        ›
      </button>
      {/* Always there, so a step is read out, though not the frames played. */}
      <span ref={announceRef} className="sr-only" aria-live="polite" />
    </>
  );

  /** The frame stepper's row; Play/Pause ends it. */
  const frameRow = (span: string) => (
    <div
      role="group"
      aria-label={m.frame}
      className={cn(span, "grid grid-cols-subgrid items-center")}
    >
      {split && <span>{m.frame}</span>}
      {frameStepper()}
    </div>
  );

  if (!split)
    return (
      <div
        role="group"
        aria-label={m.motions}
        className={cn(
          modelPanel,
          "grid grid-cols-[auto_auto_auto_auto] items-center gap-x-[0.8rem]",
        )}
      >
        {stepper(shown, m.motion)}
        {frameRow("col-span-3 col-start-1")}
        {play}
      </div>
    );

  // In a narrow viewer (phones, and the compact layout's detail pane), Pause
  // goes on a row of its own, so the panel fits beside the switches on the
  // left.
  return (
    <div
      role="group"
      aria-label={m.motions}
      className={cn(
        modelPanel,
        "grid grid-cols-[auto_auto_auto_auto_auto] items-center gap-x-[0.8rem] mobile:grid-cols-[auto_auto_auto_auto] compact:grid-cols-[auto_auto_auto_auto]",
      )}
    >
      {/* Always there, so a switch between the lists is read out too. */}
      <span className="sr-only" aria-live="polite">
        {m.listPosition(name(shown.kind), shown.position + 1, shown.count)}
        {unused && ` ${m.unusedMotion}`}
      </span>
      {lists.map((list) => (
        <div
          key={list.kind}
          role="group"
          aria-label={name(list.kind)}
          className={cn(
            "col-span-4 col-start-1 grid grid-cols-subgrid items-center",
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
      {frameRow("col-span-4 col-start-1")}
      <div className="mobile:col-span-4 mobile:justify-self-end compact:col-span-4 compact:justify-self-end">
        {play}
      </div>
    </div>
  );
}
