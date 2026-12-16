"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";

/** Where a damage table shows its moves' inputs: their own column before the names, or under them. */
export type InputPlace = "column" | "under";

/** Where a damage table shows a combo's hits: after its motion value, or under its name. */
export type ComboPlace = "inline" | "under";

/**
 * Whether the damage table fits its box with the inputs in a column of their
 * own, every name on one line: the table's widest layout with the column
 * against the box's width, measured again on every render, whenever either
 * changes size, and once the web font loads. The column's room depends on the weapon's columns,
 * names and inputs, so it's measured rather than set by a breakpoint.
 * When even the inputs under the names leave the table too wide (Dual
 * Blades' Demon Mode combos on a phone), a combo's hits leave the motion
 * value's column for a line under the move's name, which can wrap.
 * `ready`: the table is rendered (its data is in).
 */
export function useInputColumn(ready: boolean) {
  const box = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const [place, setPlace] = useState<InputPlace>("column");
  const [combos, setCombos] = useState<ComboPlace>("inline");

  const measure = useCallback(() => {
    const b = box.current;
    const t = table.current;
    if (!b || !t) return;
    // Laid out with the column at its widest, then at its narrowest with the
    // inputs under the names, each with the hits inline; put back before paint.
    const shown = { inputs: t.dataset.inputs, combos: t.dataset.combos };
    t.dataset.combos = "inline";
    t.dataset.inputs = "column";
    t.style.width = "max-content";
    const widest = t.offsetWidth;
    t.dataset.inputs = "under";
    t.style.width = "min-content";
    const narrowest = t.offsetWidth;
    t.style.width = "";
    for (const [key, value] of Object.entries(shown)) {
      if (value === undefined) delete t.dataset[key];
      else t.dataset[key] = value;
    }
    setPlace(widest <= b.clientWidth ? "column" : "under");
    setCombos(narrowest <= b.clientWidth ? "inline" : "under");
  }, []);

  // Every render: the table's content (weapon, settings, language) can
  // change what it needs without changing its size.
  useLayoutEffect(measure);

  // Its box resizing, and the web font's metrics once it loads.
  useLayoutEffect(() => {
    const b = box.current;
    const t = table.current;
    if (!b || !t) return;
    let live = true;
    const observer = new ResizeObserver(measure);
    observer.observe(b);
    observer.observe(t);
    void document.fonts?.ready.then(() => live && measure());
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [ready, measure]);

  return { box, table, place, combos };
}
