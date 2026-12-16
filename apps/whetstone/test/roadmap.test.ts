import assert from "node:assert/strict";
import { test } from "node:test";
import { longDate } from "../html.js";
import { ROADMAP, roadmapHtml, roadmapUpdatedHtml, type Roadmap } from "../roadmap.js";

const roadmap: Roadmap = {
  updated: "2026-12-15",
  items: [
    { column: "now", text: "first" },
    { column: "next", text: "elsewhere" },
    { column: "now", text: "second" },
    { column: "now", text: "third <&>" },
  ],
};

test("a column lists its own items as rows, in list order", () => {
  const html = roadmapHtml(roadmap);
  const now = html.slice(html.indexOf("column-now"), html.indexOf("column-next"));
  assert.deepEqual(
    [...now.matchAll(/<li class="roadmap-item">([^<]*)/g)].map((m) => m[1]),
    ["first", "second", "third &lt;&amp;&gt;"],
  );
  assert.doesNotMatch(now, /elsewhere/);
});

test("the page escapes text, says when it was updated and fills an empty column", () => {
  const html = roadmapHtml(roadmap);
  assert.match(html, /third &lt;&amp;&gt;/);
  assert.match(
    roadmapUpdatedHtml(roadmap),
    /Updated <time datetime="2026-12-15">15 December 2026<\/time>/,
  );
  assert.match(html, /column-exploring[\s\S]*Nothing here right now/);
  assert.throws(() => longDate("15 Dec"));
  assert.throws(() => longDate("2026-13-40"));
  assert.throws(() => roadmapUpdatedHtml({ ...roadmap, updated: "15 Dec" }));
});

test("an item shows the column it moved from, but not its own", () => {
  const moved = roadmapHtml({
    ...roadmap,
    items: [{ column: "now", text: "x", was: "next" }],
  });
  assert.match(moved, /was Next/);
  const same = roadmapHtml({
    ...roadmap,
    items: [{ column: "now", text: "x", was: "now" }],
  });
  assert.doesNotMatch(same, /roadmap-was/);
});

test("an item from #suggestions links its thread with its asks", () => {
  const item = { column: "now" as const, text: "x" };
  const one = roadmapHtml({
    ...roadmap,
    items: [{ ...item, suggestion: { url: "https://d/1?a&b", asks: 1 } }],
  });
  assert.match(one, /<a class="roadmap-asks" href="https:\/\/d\/1\?a&amp;b">1 ask<\/a>/);
  const many = roadmapHtml({ ...roadmap, items: [{ ...item, suggestion: { url: "u", asks: 3 } }] });
  assert.match(many, />3 asks</);
  assert.doesNotMatch(roadmapHtml(roadmap), /roadmap-asks/);
});

test("the real roadmap renders", () => {
  assert.match(roadmapHtml(ROADMAP), /roadmap-column column-now/);
});
