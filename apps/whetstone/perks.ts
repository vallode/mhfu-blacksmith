/**
 * The perks page (perks.html): every Guild perk, island by island as the
 * Guild Hall's chart has them, with what it does, its price and what it
 * waits on, which build.mjs writes in place of its <!--PERKS--> mark.
 *
 * It reads the chart the game's code is built from (`blob/perks-chart.h`,
 * with the perks editor's reader), so the page lists what a disc sells.
 * What the game keeps from the hunter is kept behind a spoiler: a secret
 * perk (??? on the chart until its conditions are met), and the uncharted
 * perks out at sea, which only show once the cursor passes over them.
 *
 * It runs at build time, so the page is plain HTML, with no script: a
 * spoiler is a <details>, whose summary stays as Hide once it's open, so
 * focus stays on it and the perk can be hidden again.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Chart, type Gate, type Perk, readChart } from "whetstone/scripts/editor/tables.js";
import { escape } from "./html.js";

/** The game's button icons in text (~B00), as the EU disc's text draws them. */
const BUTTONS: Record<string, string> = {
  "00": "○",
  "01": "×",
  "02": "△",
  "03": "□",
  "04": "L",
  "05": "R",
};

/** A perk's text with the game's codes written out: its button icons. */
export function gameText(text: string): string {
  return text.replace(/~([A-Z])(\d\d)/g, (code, kind: string, n: string) => {
    const button = kind === "B" ? BUTTONS[n] : undefined;
    if (!button) throw new Error(`perks.ts can't write ${code} out: add it to BUTTONS`);
    return button;
  });
}

const numbers = new Intl.NumberFormat("en-GB");

/** A gate as the chart's panel says it: "HR 4", "Village ★6", "Hunted 50", "Deposit 99 Bomberry". */
export function gateText(gate: Gate): string {
  switch (gate.kind) {
    case "G_HR":
      return `HR ${gate.n}`;
    case "G_VILLAGE":
      return `Village ${gate.n}★`;
    case "G_DEPOSIT":
      return `Deposit ${gate.n} ${gate.label ?? "items"}`;
    case "G_MILESTONE":
      if (!gate.label) throw new Error(`a milestone of ${gate.what} has no label`);
      return `${gate.label} ${numbers.format(gate.n)}`;
    default:
      throw new Error(`perks.ts can't say what ${gate.kind} waits on`);
  }
}

const gates = (perk: Perk) => perk.gates.filter((g) => g.kind !== "G_NONE");

/** The chart in perks-chart.h. */
export function readPerkChart(): Chart {
  const file = fileURLToPath(import.meta.resolve("whetstone/blob/perks-chart.h"));
  return readChart(readFileSync(file, "utf8"));
}

/** The perks sold: not the Guild Hall at the root, nor the retired places old saves keep. */
function sold(chart: Chart): number[] {
  const retired = (i: number) =>
    i >= chart.retiredFirst && i < chart.retiredFirst + chart.retiredPerks;
  return chart.perks.flatMap((p, i) => (i === 0 || retired(i) || !p.cost ? [] : [i]));
}

const KINDS: Record<string, string> = { SMALL: "", NOTABLE: "Notable", KEYSTONE: "Keystone" };

function perkBody(perk: Perk): string {
  const kind = KINDS[perk.kind];
  if (kind === undefined) throw new Error(`perk ${perk.name} is of kind ${perk.kind}`);
  const needs = gates(perk).map((g) => `<li>${escape(gameText(gateText(g)))}</li>`);
  return (
    `<div class="perk-head">` +
    `<b class="perk-name">${escape(perk.name)}</b>` +
    (kind ? `<span class="perk-kind kind-${perk.kind.toLowerCase()}">${kind}</span>` : "") +
    `<span class="perk-cost">${numbers.format(perk.cost)} GP</span>` +
    `</div>` +
    `<p class="perk-effect">${escape(gameText(perk.effect))}</p>` +
    (needs.length ? `<ul class="perk-gates" aria-label="Needs">${needs.join("")}</ul>` : "")
  );
}

function perkHtml(perk: Perk, spoiler: string | undefined): string {
  if (!spoiler) return `<li class="perk">${perkBody(perk)}</li>`;
  return (
    `<li class="perk spoiler"><details>` +
    `<summary><b class="perk-name spoiler-closed">???</b>` +
    `<span class="spoiler-hint spoiler-closed">${escape(spoiler)}</span>` +
    `<span class="spoiler-hint spoiler-open">Hide</span></summary>` +
    perkBody(perk) +
    `</details></li>`
  );
}

/** The page's sections as HTML: an island each, in the chart's island list's order, then the uncharted perks. */
export function perksHtml(chart: Chart = readPerkChart()): string {
  const perks = sold(chart);
  const uncharted = (i: number) =>
    i >= chart.unchartedFirst && i < chart.unchartedFirst + chart.unchartedPerks;

  const islands = chart.regions.flatMap((region, r) => {
    const own = perks.filter((i) => chart.perkRegion[i] === r && !uncharted(i));
    if (!own.length) return [];
    const id = `island-${r}`;
    return [
      `<section class="list-section island" aria-labelledby="${id}">` +
        `<h3 class="subheading" id="${id}">${escape(region.name)}<span class="island-count">${own.length}</span></h3>` +
        `<ul class="perks">${own
          .map((i) => {
            const p = chart.perks[i]!;
            return perkHtml(p, p.secret ? "Secret. Show" : undefined);
          })
          .join("")}</ul>` +
        `</section>`,
    ];
  });

  const sea = perks.filter(uncharted);
  const uncharteds = sea.length
    ? `<section class="list-section island" aria-labelledby="island-uncharted">` +
      `<h3 class="subheading" id="island-uncharted">Uncharted<span class="island-count">${sea.length}</span></h3>` +
      `<ul class="perks">${sea.map((i) => perkHtml(chart.perks[i]!, "Uncharted. Show")).join("")}</ul>` +
      `</section>`
    : "";

  return [
    `<p class="answer">${perks.length} perks, bought with Guild Points from the Felyne in the Guild Hall.</p>`,
    ...islands,
    uncharteds,
  ].join("\n");
}
