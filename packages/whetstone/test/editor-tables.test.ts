import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readChart, readPact, writeChart, writePact } from "../scripts/editor/tables.js";
import { penaltyIds } from "../scripts/editor/simulate.js";

const chartSrc = readFileSync(new URL("../blob/perks-chart.h", import.meta.url), "utf8");
const pactSrc = readFileSync(new URL("../blob/pact.c", import.meta.url), "utf8");

test("the editor reads the chart and writes it back unchanged", () => {
  const chart = readChart(chartSrc);
  assert.equal(chart.perks.length, Number(/#define PERKS (\d+)/.exec(chartSrc)![1]));
  assert.equal(chart.perks[0]!.name, "Guild Hall");
  assert.ok(chart.blobs.length > chart.pactBlobsFirst);
  assert.ok(chart.marks.length > chart.pactMarksFirst);
  assert.equal(chart.sprites.length, chart.sprites.filter((s) => s.name.startsWith("M_")).length);
  assert.equal(writeChart(chartSrc, JSON.parse(JSON.stringify(chart))), chartSrc);
});

test("the editor changes only the values it's given", () => {
  const chart = readChart(chartSrc);
  const p = chart.perks.findIndex((q) => q.gates[0]!.kind === "G_MILESTONE");
  const perk = chart.perks[p]!;
  const before = { name: perk.name, x: perk.x };
  perk.name = 'Quote "this"';
  perk.x += 3;
  perk.gates[0]!.label = null;
  perk.gates[1] = { kind: "G_HR", n: 3, what: 0, label: null };
  chart.blobs[0]!.w += 1;
  chart.marks[0]!.sprite = "M_TREE";
  const out = writeChart(chartSrc, chart);
  const again = readChart(out);
  assert.equal(again.perks[p]!.name, 'Quote "this"');
  assert.equal(again.perks[p]!.x, before.x + 3);
  assert.equal(again.perks[p]!.gates[0]!.label, null);
  assert.deepEqual(again.perks[p]!.gates[1], { kind: "G_HR", n: 3, what: 0, label: null });
  assert.equal(again.blobs[0]!.w, chart.blobs[0]!.w);
  assert.equal(again.marks[0]!.sprite, "M_TREE");
  // Everything else as it was: the same number of lines, and the other perks' text.
  assert.equal(out.split("\n").length, chartSrc.split("\n").length);
  assert.deepEqual(again.perks.slice(p + 1), readChart(chartSrc).perks.slice(p + 1));
});

test("the editor reads each region's fog reveal and writes a changed one", () => {
  const chart = readChart(chartSrc);
  const by = (name: string) => chart.regions.find((r) => r.name === name)!;
  assert.equal(by("Guild Hall").reveal.kind, "G_NONE");
  assert.equal(by("Guild Hall").perk, -1);
  assert.deepEqual(by("Chart Room").reveal, { kind: "G_HR", n: 2, what: 0, label: null });
  assert.equal(by("Tactician").perk, 2);
  assert.equal(by("Bestiary").reveal.what, "CT_HUNTS");
  by("Quest Rewards").reveal = { kind: "G_MILESTONE", n: 5, what: "CT_HUNTS", label: "Hunts" };
  by("Quest Rewards").perk = 7;
  by("Chart Room").reveal = { kind: "G_NONE", n: 0, what: 0, label: null };
  const again = readChart(writeChart(chartSrc, chart));
  assert.deepEqual(again.regions, chart.regions);
});

test("the editor reads pact.c's tables and writes them back", () => {
  const pact = readPact(pactSrc);
  assert.equal(pact.penalties[0]!.id, "ATK_UP");
  assert.equal(pact.jackpots[0]!.id, "GLASS");
  assert.ok(pact.needs.some((n) => n.name === "NEEDS_LARGE"));
  assert.equal(writePact(pactSrc, JSON.parse(JSON.stringify(pact))), pactSrc);

  const glass = pact.jackpots[0]!;
  glass.leavesOut = ["ONE_CART"];
  pact.penalties[0]!.needs = ["NEEDS_LARGE", "NEEDS_TIME"];
  (pact.tables.bonus_percent as number[])[1] = 55;
  pact.tuning.find((d) => d.name === "JACKPOT_ODDS")!.value = 12;
  const out = writePact(pactSrc, pact);
  assert.match(out, /\{1000, 5, PBIT\(ONE_CART\)\}, \/\* Glass/);
  assert.match(out, /\{"Monsters' attack \+30%", 1, 1, NEEDS_LARGE \| NEEDS_TIME\},/);
  assert.match(out, /bonus_percent\[4\] = \{0, 55, 100, 200\}/);
  assert.match(out, /^#define JACKPOT_ODDS 12$/m);
  assert.deepEqual(readPact(out).jackpots[0]!.leavesOut, ["ONE_CART"]);
});

test("the pact odds name a Cursed card's pact by its skill's weight", () => {
  const { idOf } = penaltyIds(pactSrc);
  assert.equal(idOf("Cursed: Defense -40"), "CURSE");
  assert.equal(idOf("Cursed: Worry"), "CURSE2");
  assert.equal(idOf("Solo: your Comrade stays home"), "SOLO");
  assert.equal(idOf("Time limit: 16 minutes"), "THIRD_TIME");
  assert.equal(idOf("Time limit: 10 minutes"), "FIFTH_TIME");
});
