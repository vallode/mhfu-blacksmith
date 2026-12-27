"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { useT } from "@/context/LanguageContext";
import { cn } from "@/lib/cn";
import { modelPanel, modelPanelButton } from "@/styles/model";

/*
 * Pixel icons in the style of the game's sprites, one character per pixel.
 * Fullscreen's corners point outwards, and inwards to leave it.
 */
const EXPAND = [
  "####...####",
  "#.........#",
  "#.........#",
  "#.........#",
  "...........",
  "...........",
  "...........",
  "#.........#",
  "#.........#",
  "#.........#",
  "####...####",
];

const SHRINK = [
  "...#...#...",
  "...#...#...",
  "...#...#...",
  "####...####",
  "...........",
  "...........",
  "...........",
  "####...####",
  "...#...#...",
  "...#...#...",
  "...#...#...",
];

const EYE = [
  "...........",
  "...........",
  "...#####...",
  ".##.....##.",
  "#...###...#",
  "#...###...#",
  "#...###...#",
  ".##.....##.",
  "...#####...",
  "...........",
  "...........",
];

const EYE_CROSSED = [
  "#..........",
  ".#.........",
  "..######...",
  ".###....##.",
  "#...#.#...#",
  "#...##....#",
  "#...###...#",
  ".##....###.",
  "...######..",
  ".........#.",
  "..........#",
];

function PixelIcon({ rows }: { rows: string[] }) {
  return (
    <svg
      viewBox={`0 0 ${rows[0]!.length} ${rows.length}`}
      className="size-[2.2rem] fill-current"
      shapeRendering="crispEdges"
      aria-hidden
    >
      {rows.flatMap((row, y) =>
        [...row.matchAll(/#+/g)].map((run) => (
          <rect key={`${run.index}-${y}`} x={run.index} y={y} width={run[0].length} height={1} />
        )),
      )}
    </svg>
  );
}

/**
 * The box around a ModelViewer and everything laid over it, with buttons in
 * its top-right corner that hide those overlays (whatever takes
 * `modelOverlay`) and fill the screen with it. It's outside the viewer, which
 * is replaced when its model changes, so both stay as they were set.
 */
export default function ModelFrame({ children }: { children: ReactNode }) {
  const m = useT().equipment.model;
  const ref = useRef<HTMLDivElement>(null);
  const [bare, setBare] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  /** iPhones only fill the screen with videos: no button there. */
  const [canFill, setCanFill] = useState(false);

  useEffect(() => {
    setCanFill(document.fullscreenEnabled === true);
    // Escape and the browser's own controls leave fullscreen too.
    const onChange = () => {
      const frame = ref.current;
      const filled = frame !== null && document.fullscreenElement === frame;
      setFullscreen(filled);
      // Keys go to what's on screen, not to the page behind it.
      if (filled && !frame.contains(document.activeElement)) frame.focus();
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // In fullscreen, Tab goes round the viewer's controls, not on to the page behind.
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      const frame = ref.current;
      if (event.key !== "Tab" || !frame) return;
      const controls = [...frame.querySelectorAll<HTMLElement>("button, select, input")].filter(
        // Not those `modelOverlay` hides.
        (control) => getComputedStyle(control).visibility !== "hidden",
      );
      const active = document.activeElement;
      const end = event.shiftKey ? controls[0] : controls.at(-1);
      if (active !== end && active !== frame && frame.contains(active)) return;
      event.preventDefault();
      (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  const toggleFullscreen = () => {
    const change = fullscreen ? document.exitFullscreen() : ref.current?.requestFullscreen();
    // Refused by the browser: the viewer stays as it is.
    change?.catch(() => {});
  };

  const button = (label: string, icon: string[], onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        modelPanel,
        modelPanelButton,
        "p-[0.7rem] text-parchment mobile:p-[0.9rem]",
        // Faint over a bare model, but there to bring the rest back.
        bare && "bg-transparent opacity-30 hover:opacity-100 focus-visible:opacity-100",
      )}
    >
      <PixelIcon rows={icon} />
    </button>
  );

  return (
    <div
      ref={ref}
      tabIndex={-1}
      data-bare={bare || undefined}
      className={cn(
        "group/model relative h-full w-full outline-none",
        // The popover's close button stays behind.
        fullscreen && "bg-sheet [--model-close-room:0rem]",
      )}
    >
      {children}
      {/* In a row with the popover's close button, to its left. */}
      <div className="absolute top-2 right-[calc(0.8rem+var(--model-close-room,0rem))] z-10 flex gap-2">
        {canFill &&
          button(
            fullscreen ? m.exitFullscreen : m.fullscreen,
            fullscreen ? SHRINK : EXPAND,
            toggleFullscreen,
          )}
        {button(bare ? m.showControls : m.hideControls, bare ? EYE : EYE_CROSSED, () =>
          setBare(!bare),
        )}
      </div>
    </div>
  );
}
