/**
 * The pacts page (pacts.html): every penalty the Hunter's Pact can offer,
 * the jackpots and Cursed's skills, which build.mjs writes in place of its
 * <!--PACTS--> mark.
 *
 * It reads the tables the game's code is built from (`blob/pact.c`, with the
 * perks editor's reader), so the page lists what a disc offers. Only what a
 * player reads is written here: a penalty's name where the card's is filled
 * in as the quest loads (PENALTY_NAMES), and what each of the code's
 * conditions means (WHEN). A penalty or condition with neither stops the
 * build, so a new one can't be left off the page.
 *
 * It runs at build time, so the page is plain HTML, with no script.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Pact, readCurses, readPact } from "whetstone/scripts/editor/tables.js";
import { escape } from "./html.js";

/** The names of the penalties whose card fills in its numbers or names as the quest loads. */
const PENALTY_NAMES: Record<string, string> = {
  THIRD_TIME: "Time limit: cut to a third",
  FIFTH_TIME: "Time limit: cut to a fifth",
  BREAK: "Break a part, or fail",
  QUOTA: "Quota: a number of gathers, or no pay",
  CURSE: "Cursed: a negative armor skill",
  CURSE2: "Cursed: a negative armor skill",
  ADDED: "Added monster: another to hunt",
  ADDED2: "Added monster: another to hunt",
};

/**
 * When the code offers a penalty (its NEEDS_ flags), for players; "" for a
 * condition that's only the code's own (its hooks found) or said by another.
 */
const WHEN: Record<string, string> = {
  NEEDS_LARGE: "A large monster",
  NEEDS_DELIVERY: "A delivery",
  NEEDS_FAINTS: "A quest that allows more than one faint",
  NEEDS_PARTY: "Online, with two hunters or more",
  NEEDS_CAPTURE: "Every target can be captured",
  NEEDS_BLADE: "Blademasters",
  NEEDS_BOUNCE: "Blademasters without Mind's Eye",
  NEEDS_TOP: "",
  NEEDS_SUPPLIES: "Low Rank, with a supply box",
  NEEDS_POUCH: "",
  NEEDS_ROAM: "A monster that can follow you",
  NEEDS_SNEAK: "A large monster",
  NEEDS_BREAK: "One monster, with a part to break",
  NEEDS_GATHER: "Gathering points",
  NEEDS_FIELD: "A large monster or gathering points",
  NEEDS_QUOTA: "Gathering points",
  NEEDS_RAGE: "A monster that enrages",
  NEEDS_BAG: "Healing items to be had",
  NEEDS_FLASH: "A Flash Bomb in your pouch, and a time limit; not a siege",
  NEEDS_TRAPS: "A trap in your pouch, and a time limit; not a siege",
  NEEDS_CLIP: "Gunners",
  NEEDS_AMMO: "Gunners",
  NEEDS_SHOTS: "Gunners with rapid fire, Crag or Clust",
  NEEDS_COMRADE: "A Felyne Comrade along",
  NEEDS_MENU: "",
  NEEDS_CURSE1: "",
  NEEDS_CURSE2: "",
  NEEDS_CLOAK1: "A large monster; harder ones, more stars",
  NEEDS_CLOAK2: "A large monster; harder ones, more stars",
  NEEDS_CLOAK3: "A large monster; harder ones, more stars",
  NEEDS_CLOCK: "A time limit that can fail the quest; not a siege",
  NEEDS_ADDED2: "A large monster",
  NEEDS_ADDED3: "A large monster",
  NEEDS_THIRST: "A large monster",
  NEEDS_INFEST: "Offline, small monsters on the map",
  NEEDS_HIT: "A large monster",
  NEEDS_OFFLINE: "Offline",
  NEEDS_MEAL: "Offline, after a meal that raised health, stamina, attack or defense",
};

const source = (file: string) =>
  readFileSync(fileURLToPath(import.meta.resolve(`whetstone/blob/${file}`)), "utf8");

/** pact.c's tables. */
export function readPactTables() {
  const src = source("pact.c");
  return { pact: readPact(src), curses: readCurses(src) };
}

/** A tier as the cards show it: 1 to 3 stars. */
const stars = (weight: number) =>
  `<span class="pact-stars" aria-label="${weight} ${weight === 1 ? "star" : "stars"}">${"★".repeat(weight)}</span>`;

function whenOffered(needs: readonly string[]): string {
  const said = new Set<string>();
  for (const flag of needs) {
    const text = WHEN[flag];
    if (text === undefined) throw new Error(`pacts.ts says nothing of ${flag}: add it to WHEN`);
    if (text) said.add(text);
  }
  return [...said].join("; ") || "Any quest";
}

/** One row a name: a penalty offered at several tiers is one row with each. */
interface Row {
  name: string;
  weights: number[];
  when: string;
}

function penaltyRows(pact: Pact): Row[] {
  const jackpots = new Set(pact.jackpots.map((j) => j.id));
  const rows = new Map<string, Row>();
  for (const p of pact.penalties) {
    if (jackpots.has(p.id)) continue;
    const name = PENALTY_NAMES[p.id] ?? p.name;
    if (!name) throw new Error(`penalty ${p.id} has no name: add it to PENALTY_NAMES`);
    if (typeof p.weight !== "number") throw new Error(`penalty ${p.id}'s weight is ${p.weight}`);
    const when = whenOffered(p.needs);
    const row = rows.get(name);
    if (row) {
      row.weights.push(p.weight);
      if (row.when !== when) row.when = [...new Set([row.when, when])].join("; ");
    } else rows.set(name, { name, weights: [p.weight], when });
  }
  return [...rows.values()];
}

/** "Monsters' attack +30%" as a name and its rule: what's before the colon, and after. */
function nameParts(name: string): [string, string] {
  const colon = name.indexOf(": ");
  return colon < 0 ? [name, ""] : [name.slice(0, colon), name.slice(colon + 2)];
}

const nameHtml = (name: string) => {
  const [title, rule] = nameParts(name);
  return `<b>${escape(title)}</b>${rule ? `<span class="pact-rule">${escape(rule)}</span>` : ""}`;
};

/** The page's sections as HTML. */
export function pactsHtml({ pact, curses } = readPactTables()): string {
  const penalties = penaltyRows(pact).map(
    (row) =>
      `<tr><th scope="row">${nameHtml(row.name)}</th>` +
      `<td class="pact-tier">${row.weights.map(stars).join(" ")}</td>` +
      `<td>${escape(row.when)}</td></tr>`,
  );

  const names = new Map(pact.penalties.map((p) => [p.id, p.name]));
  const jackpotOdds = pact.tuning.find((t) => t.name === "JACKPOT_ODDS")?.value;
  if (!jackpotOdds) throw new Error("pact.c has no JACKPOT_ODDS");
  const jackpots = pact.jackpots.map((j) => {
    const name = names.get(j.id);
    if (!name) throw new Error(`jackpot ${j.id} has no penalty`);
    return (
      `<tr><th scope="row">${nameHtml(name)}</th>` +
      `<td>${j.percent / 100}×</td><td>${j.amount}×</td></tr>`
    );
  });

  const cursed = [1, 2].map((weight) => {
    const skills = curses.filter((c) => c.weight === weight).map((c) => escape(c.name));
    return `<li>${stars(weight)} ${skills.join(", ")}</li>`;
  });

  return [
    `<section class="list-section" aria-labelledby="pacts-penalties">`,
    `<h3 class="subheading" id="pacts-penalties">Penalties</h3>`,
    `<p class="answer">Three are drawn each quest, from those that fit it. More stars, a bigger reward.</p>`,
    `<div class="list-table-wrap"><table class="list-table pact-table pact-penalties">`,
    `<thead><tr><th scope="col">Penalty</th><th scope="col">Tier</th><th scope="col">Offered with</th></tr></thead>`,
    `<tbody>${penalties.join("")}</tbody></table></div>`,
    `</section>`,

    `<section class="list-section" aria-labelledby="pacts-cursed">`,
    `<h3 class="subheading" id="pacts-cursed">Cursed's skills</h3>`,
    `<p class="answer">One of these, for the quest.</p>`,
    `<ul class="pact-curses">${cursed.join("")}</ul>`,
    `</section>`,

    `<section class="list-section" aria-labelledby="pacts-jackpots">`,
    `<h3 class="subheading" id="pacts-jackpots">Jackpots</h3>`,
    `<p class="answer">About one quest in ${jackpotOdds}, the last card is a jackpot: a harsh penalty for many times a normal card's reward. Faint and it's lost.</p>`,
    `<div class="list-table-wrap"><table class="list-table pact-table">`,
    `<thead><tr><th scope="col">Jackpot</th><th scope="col">Zenny</th><th scope="col">Rare item</th></tr></thead>`,
    `<tbody>${jackpots.join("")}</tbody></table></div>`,
    `</section>`,
  ].join("\n");
}
