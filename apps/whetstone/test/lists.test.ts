import assert from "node:assert/strict";
import { test } from "node:test";
import { escape } from "../html.js";
import { pactsHtml, readPactTables } from "../pacts.js";
import { gameText, gateText, perksHtml, readPerkChart } from "../perks.js";

const chart = readPerkChart();
const perks = perksHtml(chart);
const tables = readPactTables();
const pacts = pactsHtml(tables);

test("the perks page lists every perk sold, and no retired place or the Guild Hall's root", () => {
  const names = [...perks.matchAll(/<b class="perk-name">([^<]*)<\/b>/g)].map((m) => m[1]);
  const retired = chart.perks.slice(chart.retiredFirst, chart.retiredFirst + chart.retiredPerks);
  assert.ok(retired.length > 0);
  for (const p of retired) assert.ok(!names.includes(p.name), p.name);
  assert.ok(!names.includes(chart.perks[0]!.name));
  const sold = chart.perks.filter((p, i) => i > 0 && p.cost > 0 && !retired.includes(p));
  for (const p of sold) assert.ok(names.includes(escape(p.name)), p.name);
});

test("secret and uncharted perks are behind a spoiler, the rest aren't", () => {
  const spoilers = [
    ...perks.matchAll(/<li class="perk spoiler"><details>.*?<\/details><\/li>/g),
  ].map((m) => m[0]);
  const hidden = chart.perks.filter(
    (p, i) =>
      p.secret || (i >= chart.unchartedFirst && i < chart.unchartedFirst + chart.unchartedPerks),
  );
  assert.ok(hidden.length > 0);
  assert.equal(spoilers.length, hidden.length);
  for (const p of hidden) {
    assert.ok(
      spoilers.some((s) => s.includes(`>${escape(p.name)}<`)),
      `${p.name} isn't behind a spoiler`,
    );
  }
  const open = chart.perks.find(
    (p) => !hidden.includes(p) && p.cost > 0 && !p.name.startsWith("Retired"),
  )!;
  assert.ok(!spoilers.some((s) => s.includes(`>${escape(open.name)}<`)));
});

test("a perk's text writes the game's button icons out, and stops at one it doesn't know", () => {
  assert.equal(gameText("Mine with ~B00."), "Mine with ○.");
  assert.equal(gameText("~B03 draws, ~B05 turns"), "□ draws, R turns");
  assert.throws(() => gameText("~B99"));
  assert.throws(() => gameText("~C01 red"));
  assert.doesNotMatch(perks, /~[A-Z]\d\d/);
});

test("each gate says what it waits on", () => {
  assert.equal(gateText({ kind: "G_HR", n: 4, what: 0, label: null }), "HR 4");
  assert.equal(gateText({ kind: "G_VILLAGE", n: 6, what: 0, label: null }), "Village 6★");
  assert.equal(
    gateText({ kind: "G_DEPOSIT", n: 99, what: 191, label: "Bomberry" }),
    "Deposit 99 Bomberry",
  );
  assert.equal(gateText({ kind: "G_DEPOSIT", n: 5, what: 1, label: null }), "Deposit 5 items");
  assert.equal(
    gateText({ kind: "G_MILESTONE", n: 1500, what: "CT_MEALS", label: "Meals eaten" }),
    "Meals eaten 1,500",
  );
  assert.throws(() => gateText({ kind: "G_MILESTONE", n: 3, what: "CT_MEALS", label: null }));
  assert.throws(() => gateText({ kind: "G_NONE", n: 0, what: 0, label: null }));
});

test("the pacts page lists every penalty, each name once, and the jackpots apart", () => {
  const jackpots = new Set(tables.pact.jackpots.map((j) => j.id));
  const rows = [...pacts.matchAll(/<tr><th scope="row"><b>([^<]*)<\/b>/g)].map((m) => m[1]!);
  const names = [...pacts.matchAll(/<tr><th scope="row">(.*?)<\/th>/g)].map((m) => m[1]!);
  assert.equal(new Set(names).size, names.length);
  for (const p of tables.pact.penalties) {
    const title = p.name.split(": ")[0]!;
    if (!title) continue; // Break, named for its part
    assert.ok(rows.includes(escape(title)), `${p.id} isn't listed`);
  }
  assert.ok(rows.includes("Break a part, or fail"));
  assert.equal(
    pacts.slice(pacts.indexOf('id="pacts-jackpots"')).match(/<tr><th scope="row">/g)?.length,
    jackpots.size,
  );
  for (const c of tables.curses) assert.ok(pacts.includes(c.name), c.name);
});

test("a penalty offered at several tiers is one row with each tier's stars", () => {
  const cloaked = pacts.match(/<tr><th scope="row"><b>Cloaked<\/b>.*?<\/tr>/)?.[0];
  assert.ok(cloaked);
  assert.equal(cloaked.match(/class="pact-stars"/g)?.length, 3);
});

test("One cart says it isn't for a quest one faint fails", () => {
  assert.match(pacts, /<b>One cart<\/b>.*?<td>A quest that allows more than one faint<\/td>/);
});

test("a penalty or condition the page can't name stops the build", () => {
  const unnamed = structuredClone(tables);
  unnamed.pact.penalties.push({ id: "NEW", name: "", weight: 2, group: 30, needs: [] });
  assert.throws(() => pactsHtml(unnamed), /NEW has no name/);
  const unsaid = structuredClone(tables);
  unsaid.pact.penalties.push({
    id: "NEW",
    name: "New: a rule",
    weight: 2,
    group: 30,
    needs: ["NEEDS_NEW"],
  });
  assert.throws(() => pactsHtml(unsaid), /NEEDS_NEW/);
  const any = structuredClone(tables);
  any.pact.penalties.push({
    id: "NEW",
    name: "New: a rule",
    weight: 2,
    group: 30,
    needs: ["NEEDS_MENU"],
  });
  assert.match(
    pactsHtml(any),
    /<b>New<\/b><span class="pact-rule">a rule<\/span><\/th><td class="pact-tier">.*?<\/td><td>Any quest<\/td>/,
  );
});
