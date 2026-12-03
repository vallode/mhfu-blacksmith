"use client";

import { cn } from "@/lib/cn";
import { useT } from "@/context/LanguageContext";

interface Props {
  onExpandAll: () => void;
  onCollapseAll: () => void;
  /** The "matches only" toggle, offered while a filter rules rows out. */
  matchesOnly?: { on: boolean; toggle: () => void };
}

const button = cn(
  "cursor-pointer px-3 py-1 text-white/60 hover:text-white",
  "focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-solid",
);

/** The row over a weapon or armor tree: open or close every branch, hide the faded rows. */
export default function TreeToolbar({ onExpandAll, onCollapseAll, matchesOnly }: Props) {
  const tt = useT().equipment.tree;
  return (
    <div className="flex flex-none flex-wrap items-center gap-x-2 px-3 pt-2 text-fine mobile:pt-0">
      <button type="button" className={button} onClick={onExpandAll}>
        <span aria-hidden="true">[+] </span>
        {tt.expandAll}
      </button>
      <button type="button" className={button} onClick={onCollapseAll}>
        <span aria-hidden="true">[-] </span>
        {tt.collapseAll}
      </button>
      {matchesOnly && (
        <button
          type="button"
          aria-pressed={matchesOnly.on}
          className={cn(button, "ml-auto", matchesOnly.on && "text-stat hover:text-stat")}
          onClick={matchesOnly.toggle}
        >
          {tt.matchesOnly}
          <span aria-hidden="true"> {matchesOnly.on ? "[x]" : "[ ]"}</span>
        </button>
      )}
    </div>
  );
}
