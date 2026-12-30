/**
 * Small HTML helpers the pages written at build time share (patch-notes.ts,
 * roadmap.ts), and the link-preview pictures.
 */

/** Text made safe to put in HTML, in an element or an attribute. */
export const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** A day ("2026-12-15"), long: "15 December 2026". */
export function longDate(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(date.getTime()))
    throw new Error(`not a day: ${day}`);
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * A game sprite from images/, in a site colour token's tint ("gem-cyan") if given (else the
 * --tint the page's CSS sets). Both are classes of style.css, which needs a `.sprite-` rule for
 * each image and a `.tint-` rule for each colour: the pages' Content-Security-Policy allows no
 * style attributes.
 */
export function sprite(icon: string, tint?: string): string {
  const classes = `icon sprite-${icon.replaceAll("/", "-")}${tint ? ` tint-${tint}` : ""}`;
  return `<span class="${classes}" aria-hidden="true"></span>`;
}
