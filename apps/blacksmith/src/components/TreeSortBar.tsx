"use client";

/**
 * The sort bar of the weapon tree and the quest boards: a grey bar over the
 * bottom of the list card that reads out the choices ("Upgrade tree · Fire",
 * "Village · Gathering") and the match count. The whole bar is the button: it
 * opens a menu above it, in the blue in-game frame, with a section per setting
 * (view, element, board, type) like the item box's sort menu. A green arrow
 * cursor follows the pointer and the arrow keys; each section's choice is
 * yellow. Choosing doesn't close the menu, even when it leads to another page
 * with a bar of its own (another board), so several settings can change at
 * once; the bar, Escape or a click outside closes it.
 */
import { Fragment, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import Card from "./Card";
import { barText, SELECTOR_BAR_HEIGHT } from "./SelectorBar";
import { cn } from "@/lib/cn";

export interface SortOption {
  key: string;
  label: string;
  /** Drawn before the label (an element badge, a map icon). */
  glyph?: React.ReactNode;
  /** How many weapons or quests it matches, at the right; an option with none is dimmed. */
  count?: number;
  selected: boolean;
  /** What choosing it does, unless it is a link. */
  choose?: () => void;
  /** The page it leads to (another quest board), whose bar opens its menu in turn. */
  href?: string;
}

export interface SortSection {
  title: string;
  options: SortOption[];
}

/** The page a menu's link is leading to: the bar there starts with its menu open. */
let openingOn: string | null = null;

const samePage = (a: string, b: string) => a.replace(/\/$/, "") === b.replace(/\/$/, "");

interface Props {
  sections: SortSection[];
  /** The choices, as read out on the bar. */
  summary: string;
  /** "12/134"; left out while the list loads. */
  count?: string;
  /** The button's accessible name. */
  label: string;
  /** The menu's accessible name. */
  menuLabel: string;
}

/** The game's green arrow (it points left), turned to point up or down. */
function Caret({ down, className }: { down: boolean; className?: string }) {
  return (
    <img
      src="/images/arrow.png"
      alt=""
      aria-hidden="true"
      className={cn(
        "h-[22px] w-auto flex-none transition-transform duration-150 pixelated motion-reduce:transition-none",
        down ? "-rotate-90" : "rotate-90",
        className,
      )}
    />
  );
}

function MenuCursor({ show }: { show: boolean }) {
  return (
    <img
      src="/images/arrow.png"
      alt=""
      aria-hidden="true"
      className={cn("h-[20px] w-auto flex-none -scale-x-100 pixelated", !show && "invisible")}
    />
  );
}

function SortMenu({
  sections,
  label,
  onClose,
}: {
  sections: SortSection[];
  label: string;
  onClose: () => void;
}) {
  const options = sections.flatMap((s) => s.options);
  // Start on the first section's choice (the view or board).
  const [cursor, setCursor] = useState(() =>
    Math.max(
      0,
      options.findIndex((o) => o.selected),
    ),
  );
  const ref = useRef<HTMLDivElement>(null);
  const item = (i: number) => ref.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]")[i];

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);

  let index = -1;
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="menu"
      aria-label={label}
      className="text-sub outline-none"
      onKeyDown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const by = event.key === "ArrowDown" ? 1 : -1;
          const next = (cursor + by + options.length) % options.length;
          setCursor(next);
          item(next)?.scrollIntoView({ block: "nearest" });
        } else if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          item(cursor)?.click();
        } else if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
    >
      {sections.map((section) => (
        <Fragment key={section.title}>
          <div
            className="my-1 bg-selector px-5 py-[3px] text-fine tracking-[0.2em] text-parchment uppercase"
            aria-hidden="true"
          >
            {section.title}
          </div>
          <div role="group" aria-label={section.title}>
            {section.options.map((option) => {
              const i = ++index;
              const { href } = option;
              const props = {
                role: "menuitemradio",
                "aria-checked": option.selected,
                tabIndex: -1,
                // Only a pointer that moves: the arrow keys scroll the options
                // under one at rest, which must not take the cursor back.
                onPointerMove: (event: React.PointerEvent) => {
                  if (event.movementX || event.movementY) setCursor(i);
                },
                className: cn(
                  "flex h-[32px] w-full cursor-pointer items-center gap-3 pr-5 pl-2 text-left",
                  option.selected
                    ? "text-stat"
                    : option.count === 0
                      ? "text-white/40"
                      : "text-white",
                ),
              };
              const content = (
                <>
                  <MenuCursor show={cursor === i} />
                  {option.glyph}
                  <span className="min-w-0 flex-auto truncate">{option.label}</span>
                  {option.count !== undefined && (
                    <span
                      className={cn(
                        "flex-none",
                        option.count === 0 ? "text-white/40" : "text-white/60",
                      )}
                    >
                      {option.count}
                    </span>
                  )}
                </>
              );
              return href ? (
                <Link
                  key={option.key}
                  {...props}
                  href={href}
                  prefetch={false}
                  onClick={(event: React.MouseEvent<HTMLAnchorElement>) => {
                    // Opening it in a new tab leaves this page as it is.
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    setCursor(i);
                    // Already chosen: stay, with what is open on the page.
                    if (option.selected) event.preventDefault();
                    else openingOn = href;
                  }}
                >
                  {content}
                </Link>
              ) : (
                <button
                  key={option.key}
                  {...props}
                  type="button"
                  onClick={() => {
                    setCursor(i);
                    option.choose?.();
                  }}
                >
                  {content}
                </button>
              );
            })}
          </div>
        </Fragment>
      ))}
    </div>
  );
}

export default function TreeSortBar({ sections, summary, count, label, menuLabel }: Props) {
  const pathname = usePathname();
  // Null on the first (hydrating) render, as nothing has been clicked yet.
  const [open, setOpen] = useState(() => openingOn !== null && samePage(openingOn, pathname));
  useEffect(() => {
    openingOn = null;
  }, [pathname]);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };

  // A click anywhere else closes the menu.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  return (
    <div ref={rootRef}>
      {open && (
        <div
          className="absolute inset-x-[10px] z-3 flex max-h-[calc(100%-80px)] flex-col"
          style={
            {
              bottom: SELECTOR_BAR_HEIGHT + 8,
              "--card-fill": "var(--color-sheet)",
            } as React.CSSProperties
          }
        >
          <Card scroll frame="blue" className="flex-auto" bodyClassName="card-py-[1.4rem]">
            <SortMenu sections={sections} label={menuLabel} onClose={() => close(true)} />
          </Card>
        </div>
      )}
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "group absolute right-[4px] bottom-[4px] left-[4px] z-2 flex h-[56px] cursor-pointer items-center gap-[1.6rem] px-[2rem] text-left transition-[background-color] duration-100",
          "focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-white focus-visible:outline-solid",
          open ? "bg-selector-lit" : "bg-selector hover:bg-selector-lit",
        )}
      >
        <span className={cn(barText, "min-w-0 flex-auto truncate text-stat")}>{summary}</span>
        {count && <span className={cn(barText, "flex-none text-white")}>{count}</span>}
        <Caret
          down={open}
          className={cn(
            "group-hover:brightness-125",
            open ? "group-hover:translate-y-[2px]" : "group-hover:-translate-y-[2px]",
          )}
        />
      </button>
    </div>
  );
}
