/**
 * The roadmap page (roadmap.html): what's being built, what's decided and
 * what's still being found out, which build.mjs writes in place of its
 * <!--ROADMAP--> mark, and the day it was updated in place of its
 * <!--UPDATED--> one. Edit ROADMAP below to change it.
 *
 * Items are a flat list so that moving one is a change to its `column`. Each
 * is a row of its column, in list order. There are no dates on purpose:
 * things ship when they're ready, and the patch notes say when.
 *
 * It runs at build time, so the page is plain HTML, with no script.
 */
import { escape, longDate, sprite } from "./html.js";

export type Column = "now" | "next" | "exploring";

export interface RoadmapItem {
  column: Column;
  /** What changes for players, in a line. */
  text: string;
  /** The column it was in at the last update, if it moved since: shown as a tag. */
  was?: Column;
  /** The #suggestions thread it came from, and how many asked for it there. */
  suggestion?: { url: string; asks: number };
}

export interface Roadmap {
  /** The day it was last brought up to date, "2026-12-15". */
  updated: string;
  items: RoadmapItem[];
}

export const ROADMAP: Roadmap = {
  updated: "2026-12-16",
  items: [
    { column: "now", text: "Guild perk rework" },
    { column: "now", text: "Hunter's Pacts changes/adjustments" },
    { column: "now", text: "Bug fixes" },
    { column: "now", text: "Post-hunt statistics" },

    { column: "next", text: "A bigger Bombs tree of Guild perks" },
    { column: "next", text: "A smoother online experience" },
    { column: "next", text: "Less crashes lol" },
    { column: "next", text: "A Felyne mini-game" },
    { column: "next", text: "Online cosmetic badges" },

    { column: "exploring", text: "Elemental damage balancing" },
    { column: "exploring", text: "Hunting Horn adjustements" },
    { column: "exploring", text: "More than four hunters in a quest" },
    { column: "exploring", text: "Sharing decorations between gear" },
    { column: "exploring", text: "Pity for rare drops" },
    { column: "exploring", text: "Weapon mastery Guild perks" },
    { column: "exploring", text: "Stun indicators" },
    { column: "exploring", text: "Sharing meals in the Gathering Hall" },
    { column: "exploring", text: "Kitchen skills" },
  ],
};

/** Each column's heading and its sprite from images/, tinted in its colour (--kind, style.css). */
const COLUMNS: Record<Column, { title: string; icon: string }> = {
  now: { title: "Now", icon: "cog" },
  next: { title: "Next", icon: "ticket" },
  exploring: { title: "Exploring", icon: "binoculars" },
};

function itemHtml(item: RoadmapItem): string {
  const was =
    item.was && item.was !== item.column
      ? `<span class="roadmap-was">was ${COLUMNS[item.was].title}</span>`
      : "";
  const asks = item.suggestion
    ? `<a class="roadmap-asks" href="${escape(item.suggestion.url)}">${item.suggestion.asks} ${item.suggestion.asks === 1 ? "ask" : "asks"}</a>`
    : "";
  return `<li class="roadmap-item">${escape(item.text)}${was}${asks}</li>`;
}

/** The day it was last updated, for the right of the page's title bar. */
export function roadmapUpdatedHtml(roadmap: Roadmap = ROADMAP): string {
  return `<p class="page-date">Updated <time datetime="${roadmap.updated}">${longDate(roadmap.updated)}</time></p>`;
}

/** The page's columns as HTML. */
export function roadmapHtml(roadmap: Roadmap = ROADMAP): string {
  const columns = (Object.keys(COLUMNS) as Column[]).map((column) => {
    const { title, icon } = COLUMNS[column];
    const items = roadmap.items.filter((i) => i.column === column);
    return (
      `<section class="roadmap-column column-${column}" aria-labelledby="roadmap-${column}">` +
      `<h3 class="roadmap-column-title" id="roadmap-${column}">${sprite(icon)}${title}</h3>` +
      `<ul class="roadmap-items">` +
      (items.map(itemHtml).join("") ||
        `<li class="roadmap-item empty">Nothing here right now.</li>`) +
      `</ul>` +
      `</section>`
    );
  });
  return `<div class="roadmap">${columns.join("")}</div>`;
}
