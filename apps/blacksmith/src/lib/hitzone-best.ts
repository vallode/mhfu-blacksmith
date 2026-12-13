/**
 * Which hitzone cells the monster page's table highlights. Pure, for client
 * components.
 *
 * Most columns highlight the part hit best in that column. The elements
 * (fire, water, thunder, ice, dragon) highlight the other way round: in each
 * part's row, the element it is weakest to.
 */
import type { HitzoneValues } from "./types";

/** The element columns, highlighted per row. */
export const ELEMENT_COLUMNS = ["fir", "wtr", "thn", "ice", "drg"] as const;

const ELEMENT_SET: ReadonlySet<string> = new Set(ELEMENT_COLUMNS);

/** Whether a hitzone column is an element, highlighted per row rather than per column. */
export function isElementColumn(col: string): boolean {
  return ELEMENT_SET.has(col);
}

/**
 * The highest element value in a part's row, to highlight every cell that has
 * it (a tie highlights both), or `undefined` for no highlight: every element
 * is 0, or every element is hit equally, where marking them all says nothing.
 * Missing and non-numeric values count as 0. It does not depend on how many
 * parts the monster has: the best element of a lone part is still worth marking.
 */
export function bestElement(values: HitzoneValues): number | undefined {
  const ns = ELEMENT_COLUMNS.map((col) => Number(values[col]) || 0);
  const max = Math.max(...ns);
  return max > 0 && ns.some((n) => n !== max) ? max : undefined;
}
