import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  numberRows,
  perkRow,
  readChart,
  readPact,
  writeChart,
  writePact,
  type Chart,
} from "../scripts/editor/tables.js";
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

const define = (src: string, name: string) =>
  Number(new RegExp(`#define ${name} (\\d+)`).exec(src)![1]);
const copy = (c: Chart): Chart => JSON.parse(JSON.stringify(c));
/** Deletes perk `i` as the page does: its perks link from its `from`, every index past it moves down. */
function remove(c: Chart, i: number) {
  const gone = c.perks[i]!;
  c.perks.forEach((q, k) => {
    if (k && q.from === i) q.from = gone.from;
  });
  c.perks.splice(i, 1);
  c.perkRegion.splice(i, 1);
  const shift = (k: number) => (k > i ? k - 1 : k);
  c.perks.forEach((q, k) => {
    if (k) q.from = shift(q.from);
  });
  for (const r of c.regions) {
    r.entry = shift(r.entry);
    if (r.perk >= 0) r.perk = shift(r.perk);
  }
  c.areaSurveys = c.areaSurveys.map(shift);
}
/** A new perk, as the page adds one, linked from `from`. */
function add(c: Chart, from: number, bit: number) {
  c.perks.push({ ...copy(c).perks[from]!, name: "Brand New", effect: "Does a thing.", from, bit });
  c.perkRegion.push(c.perkRegion[from]!);
}
const named = (c: Chart) => (i: number) => c.perks[i]?.name;

test("the perks' tables, written anew, are the file's own text", () => {
  const chart = readChart(chartSrc);
  assert.ok(chartSrc.includes(`{\n${chart.perks.map(perkRow).join("\n")}\n}`));
  assert.ok(chartSrc.includes(`{\n${numberRows(chart.perkRegion, { per: 32 })}\n}`));
  const bits = chart.perks.map((p) => p.bit);
  assert.ok(chartSrc.includes(`{\n${numberRows(bits, { width: 100 })}\n}`));
  assert.equal(chart.perkBits, define(chartSrc, "PERK_BITS"));
  assert.ok(chart.perkBitsMax > chart.perkBits);
});

test("a deleted perk takes its save bit along; the rest keep theirs, their links and places", () => {
  const before = readChart(chartSrc);
  const fixed = (k: number) =>
    k === 0 ||
    (k >= before.pactFirst && k < before.pactFirst + before.pactPerks) ||
    (k >= before.unchartedFirst && k < before.unchartedFirst + before.unchartedPerks) ||
    (k >= before.retiredFirst && k < before.retiredFirst + before.retiredPerks) ||
    before.regions.some((r) => r.entry === k || r.perk === k) ||
    before.areaSurveys.includes(k);
  const i = before.perks.findIndex((_, k) => !fixed(k) && before.perks.some((q) => q.from === k));
  const children = before.perks.filter((p) => p.from === i).map((p) => p.name);
  assert.ok(children.length, "a perk others link from");
  const chart = copy(before);
  remove(chart, i);
  const out = writeChart(chartSrc, chart);
  const after = readChart(out);
  assert.equal(define(out, "PERKS"), before.perks.length - 1);
  assert.equal(define(out, "PACT_FIRST"), before.pactFirst - 1);
  assert.equal(define(out, "UNCHARTED_FIRST"), before.unchartedFirst - 1);
  assert.equal(define(out, "PERK_BITS"), before.perkBits, "a bit is never given back");
  assert.ok(!after.perks.some((p) => p.bit === before.perks[i]!.bit));
  const was = new Map(before.perks.map((p) => [p.name, p]));
  for (const p of after.perks) {
    const o = was.get(p.name)!;
    assert.equal(p.bit, o.bit, `${p.name}'s bit`);
    const from = children.includes(p.name) ? before.perks[i]!.from : o.from;
    assert.equal(named(after)(p.from), named(before)(from), `${p.name} links from`);
  }
  assert.deepEqual(
    after.regions.map((r) => [named(after)(r.entry), named(after)(r.perk)]),
    before.regions.map((r) => [named(before)(r.entry), named(before)(r.perk)]),
  );
  assert.deepEqual(after.areaSurveys.map(named(after)), before.areaSurveys.map(named(before)));
  assert.deepEqual(after.perkRegion, chart.perkRegion);
  assert.equal(writeChart(out, copy(after)), out, "and it reads back as written");
});

test("a new perk takes the next save bit, after the uncharted perks", () => {
  const before = readChart(chartSrc);
  const chart = copy(before);
  add(chart, 1, before.perkBits);
  const out = writeChart(chartSrc, chart);
  const after = readChart(out);
  assert.equal(define(out, "PERKS"), before.perks.length + 1);
  assert.equal(define(out, "PERK_BITS"), before.perkBits + 1);
  assert.equal(define(out, "PACT_FIRST"), before.pactFirst);
  assert.equal(define(out, "UNCHARTED_FIRST"), before.unchartedFirst);
  assert.deepEqual(after.perks.at(-1), chart.perks.at(-1));
  assert.equal(after.perkRegion.at(-1), before.perkRegion[1]);
  assert.deepEqual(after.perks.slice(0, -1), before.perks);
});

test("the writer refuses a list of perks the code can't follow", () => {
  const base = readChart(chartSrc);
  const refuses = (why: RegExp, edit: (c: Chart) => void, src = chartSrc) => {
    const c = copy(base);
    edit(c);
    assert.throws(() => writeChart(src, c), why);
  };
  refuses(/Guild Hall must stay first/, (c) => {
    c.perks.push(c.perks.shift()!);
    c.perkRegion.push(c.perkRegion.shift()!);
  });
  refuses(/no save bit/, (c) => add(c, 1, -1));
  refuses(/another perk's too/, (c) => add(c, 1, c.perks[5]!.bit));
  // A bit deleted in an earlier save, given to a new perk.
  const gone = copy(base);
  const goneBit = gone.perks[1]!.bit;
  remove(gone, 1);
  const saved = writeChart(chartSrc, gone);
  const reused = readChart(saved);
  add(reused, 1, goneBit);
  assert.throws(() => writeChart(saved, reused), /was used before/);
  refuses(/no save bits left/, (c) => add(c, 1, base.perkBitsMax));
  refuses(/Hunter's Pact' perks must all stay/, (c) => remove(c, base.pactFirst));
  refuses(/retired' perks must all stay/, (c) => remove(c, base.retiredFirst));
  refuses(/uncharted' perks must all stay/, (c) => {
    const u = base.unchartedFirst;
    [c.perks[u], c.perks[u + 1]] = [c.perks[u + 1]!, c.perks[u]!];
  });
  refuses(/perk_region: \d+ entries/, (c) => {
    add(c, 1, base.perkBits);
    c.perkRegion.pop();
  });
  refuses(
    /only in a chart with perk_bit/,
    (c) => add(c, 1, base.perkBits),
    chartSrc.replace("static const u16 perk_bit[PERKS]", "static const u16 perk_bits_gone[PERKS]"),
  );
  // Within what the code follows, a list that came and went is written.
  const ok = copy(base);
  add(ok, 1, base.perkBitsMax - 1);
  assert.doesNotThrow(() => writeChart(chartSrc, ok));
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
  assert.match(out, /\{1000, 5, 50, PBIT\(ONE_CART\)\}, \/\* Glass/);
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
