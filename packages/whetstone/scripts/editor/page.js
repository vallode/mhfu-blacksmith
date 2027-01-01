// The Guild perks and Hunter's Pact editor's page (server.ts serves it). Plain
// browser JavaScript, no build: the models are tables.ts's Chart and Pact.

const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const clone = (v) => JSON.parse(JSON.stringify(v));

// ---------------------------------------------------------------------------
// State.

let data; // the server's: chart (with its read-only parts), pact, versions, items
let orig; // the editable parts as saved
let cur; // the editable parts now
let undo = [];
let redo = [];
let lastKey = null;
let lastTime = 0;
let tab = "perks";
let sel = new Set(); // "p:12" a perk, "i:3" an island, "b:3" a piece of land, "m:40" a mark
let pactSel = -1;
let picking = false;
let tool = "select";
const layers = { land: true, marks: true, routes: true, labels: true, costs: false, fog: false };
const opts = { snap: true, gaps: false };
/** The island generator's settings, and the island it reshapes (a region), if any. */
const gen = {
  shape: "round",
  w: 320,
  h: 240,
  lobes: 4,
  rough: 3,
  style: "S_GRASS",
  seed: 4821,
  at: null,
  target: null,
};
/** Decoration's counts. */
const deco = { trees: 8, hills: 3, tufts: 10, rocks: 4, huts: 1, waves: true, seed: 917 };
/** The Mark stamp's sprite. */
let stamp = "M_TREE";
let view = { x: -700, y: -1300, w: 1400, h: 1500 };
let itemsById = new Map();
let saveResult = null;
let checkResult = null;
let drawerOpen = false;

const editable = (d) => ({
  chart: {
    perks: d.chart.perks,
    blobs: d.chart.blobs,
    marks: d.chart.marks,
    perkRegion: d.chart.perkRegion,
    regions: d.chart.regions,
    areaSurveys: d.chart.areaSurveys,
  },
  pact: {
    penalties: d.pact.penalties,
    jackpots: d.pact.jackpots,
    tables: d.pact.tables,
    tuning: d.pact.tuning,
  },
});
// A draft is kept by the files' versions, with the values it was made from (its
// base), so edits made before the files changed on disk can go back on top of them.
const draftKey = (v = data.versions) => `whetstone-editor:${v.chart}:${v.pact}`;
const baseKey = (v = data.versions) => `whetstone-editor:base:${v.chart}:${v.pact}`;
const DRAFT = /^whetstone-editor:([0-9a-f]+):([0-9a-f]+)$/;
function dropDraft(v = data.versions) {
  localStorage.removeItem(draftKey(v));
  localStorage.removeItem(baseKey(v));
}
/**
 * Sets in `target` what `mine` changed from `base`, value by value; how many.
 * Not a list or object where there's now a number, or the other way round: the code's table changed shape. Those go in `lost`.
 */
function reapply(base, mine, target, lost) {
  let n = 0;
  for (const k of Object.keys(mine)) {
    if (!(k in target) || JSON.stringify(base?.[k]) === JSON.stringify(mine[k])) continue;
    if (mine[k] !== null && target[k] !== null && typeof mine[k] !== typeof target[k]) {
      lost.push(k);
      continue;
    }
    const deeper =
      mine[k] &&
      typeof mine[k] === "object" &&
      base?.[k] &&
      typeof base[k] === "object" &&
      target[k] &&
      typeof target[k] === "object" &&
      Array.isArray(mine[k]) === Array.isArray(target[k]) &&
      (!Array.isArray(mine[k]) ||
        (mine[k].length === base[k].length && mine[k].length === target[k].length));
    if (deeper) n += reapply(base[k], mine[k], target[k], lost);
    else ((target[k] = clone(mine[k])), n++);
  }
  return n;
}
// orig's JSON, worked out once each time orig changes.
const origJson = (() => {
  let of = null;
  let json = "";
  return () => (of === orig ? json : ((of = orig), (json = JSON.stringify(orig))));
})();
const dirty = () => JSON.stringify(cur) !== origJson();

function mutate(fn, key = null, o = {}) {
  const now = Date.now();
  if (!(key && key === lastKey && now - lastTime < 1500)) {
    undo.push(JSON.stringify(cur));
    if (undo.length > 200) undo.shift();
    redo = [];
  }
  lastKey = key;
  lastTime = now;
  fn();
  changed(o);
}
function changed(o = {}) {
  if (!localStorage.getItem(baseKey())) localStorage.setItem(baseKey(), origJson());
  localStorage.setItem(draftKey(), JSON.stringify(cur));
  render(o);
}
function doUndo() {
  if (!undo.length) return;
  redo.push(JSON.stringify(cur));
  cur = JSON.parse(undo.pop());
  lastKey = null;
  changed();
}
function doRedo() {
  if (!redo.length) return;
  undo.push(JSON.stringify(cur));
  cur = JSON.parse(redo.pop());
  lastKey = null;
  changed();
}

// ---------------------------------------------------------------------------
// The chart's rules.

const ROOT = 0;
// A perk is known by its save bit (p.bit): its index moves when perks come or go.
const memo = (of, fn) => {
  let key = null;
  let value;
  return () => (of() === key ? value : ((key = of()), (value = fn())));
};
const groupBits = (first, count) =>
  new Set(data.chart.perks.slice(first, first + count).map((p) => p.bit));
const pactBits = memo(
  () => data,
  () => groupBits(data.chart.pactFirst, data.chart.pactPerks),
);
const unchartedBits = memo(
  () => data,
  () => groupBits(data.chart.unchartedFirst, data.chart.unchartedPerks),
);
const retiredBits = memo(
  () => data,
  () => groupBits(data.chart.retiredFirst, data.chart.retiredPerks),
);
const isPactPerk = (p) => pactBits().has(p?.bit);
const isPact = (i) => isPactPerk(cur.chart.perks[i]);
/** An uncharted perk: alone at sea, no route drawn, unseen in the game until the cursor finds it. */
const isUncharted = (i) => unchartedBits().has(cur.chart.perks[i]?.bit);
const origByBit = memo(
  () => orig,
  () => new Map(orig.chart.perks.map((p, i) => [p.bit, i])),
);
/** The saved perk `p` was, or undefined for a new one. */
const origOf = (p) => orig.chart.perks[origByBit().get(p?.bit)];
/** A perk as JSON with its `from` as a save bit, to compare across lists that came and went. */
const norm = (p, perks) => p && JSON.stringify({ ...p, from: perks[p.from]?.bit ?? p.from });
const perkChanged = (p) => norm(p, cur.chart.perks) !== norm(origOf(p), orig.chart.perks);
/** The perk a save bit is now, by index, or -1. */
const indexOfBit = (bit) => cur.chart.perks.findIndex((p) => p.bit === bit);
/** A retired place: an old save's bit, not in the game's chart, so not drawn here. */
const isRetired = (i) => retiredBits().has(cur.chart.perks[i]?.bit);
const sealSize = (p, i) =>
  i === ROOT ? 36 : data.chart.designs[p.kind === "KEYSTONE" ? 0 : p.kind === "SMALL" ? 1 : 2].size;
const KINDS = { SMALL: "Small", NOTABLE: "Notable", KEYSTONE: "Keystone" };
const GATES = {
  G_NONE: "None",
  G_HR: "Hunter Rank",
  G_VILLAGE: "Village key quests (stars)",
  G_DEPOSIT: "Deposit from the Item Box",
  G_MILESTONE: "Milestone",
};
const counterName = (c) => {
  const words = (s) =>
    s
      .toLowerCase()
      .replace(/_/g, " ")
      .replace(/\b\w/g, (m) => m.toUpperCase());
  if (c.startsWith("CT_HUNT_")) return `Hunts: ${words(c.slice(8))}`;
  if (c.startsWith("CT_AREA_")) return `Area: ${words(c.slice(8))}`;
  return words(c.slice(3));
};
const itemName = (id) => itemsById.get(id)?.name ?? `Item ${id}`;
const gateText = (g) =>
  g.kind === "G_HR"
    ? `HR ${g.n}`
    : g.kind === "G_VILLAGE"
      ? `Village ${g.n}★`
      : g.kind === "G_DEPOSIT"
        ? `Deposit ${g.n} × ${itemName(g.what)}`
        : g.kind === "G_MILESTONE"
          ? `${g.label ?? counterName(String(g.what))} ${g.n}`
          : "";

/** Every issue on the chart: { key, level, msg }. */
/** The detail panel's one line of effect, in 7-pixel columns (`tree` in blob/perks.c). */
const EFFECT_COLUMNS = 64;

function chartIssues() {
  const perks = cur.chart.perks;
  const blobs = cur.chart.blobs;
  const out = [];
  const add = (i, level, msg) => out.push({ key: `p:${i}`, level, msg });
  const maxName = Math.max(...orig.chart.perks.map((p) => p.name.length));
  const names = new Map();
  perks.forEach((p, i) => {
    if (!p.name.trim()) add(i, "error", "No name.");
    if (names.has(p.name))
      add(i, "error", `Same name as #${names.get(p.name)}: tests and notes find perks by name.`);
    else names.set(p.name, i);
    if (p.name.length > maxName)
      add(i, "warn", `Name longer than any now (${maxName}): may not fit the panel.`);
    if (p.effect.length > EFFECT_COLUMNS)
      add(
        i,
        "error",
        `Effect is ${p.effect.length} characters: the panel prints one line of ${EFFECT_COLUMNS}.`,
      );
    if (i !== ROOT) {
      if (!Number.isInteger(p.from) || p.from < 0 || p.from >= perks.length || p.from === i) {
        add(i, "error", `Links from #${p.from}, which isn't another perk.`);
      } else {
        const seen = new Set([i]);
        let q = p.from;
        while (q !== ROOT && q >= 0 && q < perks.length && !seen.has(q)) {
          seen.add(q);
          q = perks[q].from;
        }
        if (q !== ROOT)
          add(i, "error", "Its route never reaches the Guild Hall: it can't be bought.");
      }
      if (!p.cost) add(i, "warn", "Costs nothing.");
    }
    for (const g of p.gates) {
      if (g.kind === "G_MILESTONE" && !String(g.what).startsWith("CT_"))
        add(i, "error", "A milestone gate needs a counter.");
      if (g.kind === "G_MILESTONE" && !g.label)
        add(i, "warn", "A milestone gate without a label shows no text.");
      if (g.kind === "G_DEPOSIT" && !itemsById.has(g.what))
        add(i, "error", "A deposit gate needs an item.");
      if (g.kind !== "G_NONE" && g.n <= 0) add(i, "warn", "A gate of 0 is always met.");
    }
    // Land: a seal at sea is hard to find (an uncharted perk's meant to be), and land drawn only
    // with the pact on hides its perks without it.
    if (i !== ROOT && !isUncharted(i)) {
      const on = blobs.findIndex(
        (b, k) =>
          Math.abs(p.x - b.x) <= b.w / 2 &&
          Math.abs(p.y - b.y) <= b.h / 2 &&
          (isPact(i) || !b.pact),
      );
      if (on < 0)
        add(
          i,
          "warn",
          isPact(i) ? "At sea: on no land." : "At sea: on no land drawn without the pact.",
        );
    }
  });
  // Regions: each list entry in its own region, and the pact's perks in the pact's.
  cur.chart.regions.forEach((r, k) => {
    if (regionOf(r.entry) !== k)
      add(r.entry, "error", `The island list goes here for ${r.name}, but it's in another region.`);
  });
  // Fog: the Guild Hall is never under it, and a perk a reveal wants can't be in its own region.
  cur.chart.regions.forEach((r, k) => {
    if (!hasReveal(k)) return;
    if (k === regionOf(ROOT))
      add(r.entry, "error", `${r.name} holds the Guild Hall and can't be under fog.`);
    if (r.perk >= 0 && regionOf(r.perk) === k)
      add(r.entry, "error", `${r.name}'s reveal wants a perk in ${r.name}, which is under fog.`);
    if (r.reveal.kind === "G_MILESTONE" && !String(r.reveal.what).startsWith("CT_"))
      add(r.entry, "error", `${r.name}'s reveal needs a counter.`);
    if (r.reveal.kind === "G_DEPOSIT")
      add(r.entry, "error", `${r.name}'s reveal can't be a deposit.`);
  });
  // Islands: one with no perks gives its land to another; the list has only so many rows.
  cur.chart.regions.forEach((r, k) => {
    if (!perks.some((_, i) => regionOf(i) === k && !isRetired(i)))
      out.push({
        key: `i:${k}`,
        level: "error",
        msg: "No perks: its land goes to its neighbours.",
      });
    if (!r.name.trim()) out.push({ key: `i:${k}`, level: "error", msg: "No name." });
  });
  if (cur.chart.regions.length > data.chart.regionsMax)
    out.push({
      key: "i:0",
      level: "error",
      msg: `${cur.chart.regions.length} islands: the save has room for ${data.chart.regionsMax}.`,
    });
  const pactRegion = regionOf(perks.findIndex((p) => isPactPerk(p)));
  perks.forEach((p, i) => {
    if (isPact(i) !== (regionOf(i) === pactRegion))
      add(i, "error", "The Hunter's Pact's perks, and only they, belong in its region.");
  });
  // Seals overlapping.
  for (let i = 0; i < perks.length; i++) {
    for (let j = i + 1; j < perks.length; j++) {
      if (isRetired(i) || isRetired(j)) continue;
      const a = perks[i];
      const b = perks[j];
      const room = (sealSize(a, i) + sealSize(b, j)) / 2 + 2;
      if (
        Math.abs(a.x - b.x) < room &&
        Math.abs(a.y - b.y) < room &&
        Math.hypot(a.x - b.x, a.y - b.y) < room
      ) {
        add(i, "warn", `Overlaps #${j} ${b.name}.`);
        add(j, "warn", `Overlaps #${i} ${a.name}.`);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Islands. An island is a region (regions in perks-chart.h): its perks, and the land and marks
// the game gives it as the chart opens (fog_assign in blob/perks.c): a piece of land is its
// nearest perk's region's, a mark too if that perk is within MARK_REACH, else it's at sea.

const MARK_REACH = 120;
/** The room kept round an island's land, for the Gaps view. */
const GAP = 40;
/** The pieces decoration scatters and replaces. */
const DECOR = new Set([
  "M_HILL",
  "M_TUFT",
  "M_RANGE",
  "M_TREE",
  "M_PINE",
  "M_PALM",
  "M_ROCKS",
  "M_HUT",
  "M_WAVES",
]);
const NO_GATE = () => ({ kind: "G_NONE", n: 0, what: 0, label: null });
const snap = (v) => (opts.snap ? Math.round(v / 4) * 4 : Math.round(v));

let ownersMemo = { key: null };
/** Each piece of land's and mark's island, as the game works them out. */
function owners() {
  const c = cur.chart;
  const key = JSON.stringify([c.perks.map((p) => [p.x, p.y]), c.perkRegion, c.blobs, c.marks]);
  if (ownersMemo.key === key) return ownersMemo;
  const pts = [];
  c.perks.forEach((p, q) => {
    if (!isUncharted(q)) pts.push([p.x, p.y, q]); // alone at sea: no land or marks are its
  });
  const nearest = (x, y) => {
    let best = 0;
    let bd = Infinity;
    for (const [px, py, q] of pts) {
      const d = (px - x) ** 2 + (py - y) ** 2;
      if (d < bd) ((best = q), (bd = d));
    }
    return [best, bd];
  };
  const blobRegion = c.blobs.map((b) => c.perkRegion[nearest(b.x, b.y)[0]]);
  const markNear = c.marks.map((m) => {
    const [q, d] = nearest(m.x, m.y);
    return [c.perkRegion[q], d];
  });
  const markRegion = markNear.map(([r, d]) => (d <= MARK_REACH * MARK_REACH ? r : null));
  ownersMemo = { key, nearest, blobRegion, markNear, markRegion };
  return ownersMemo;
}
/** The island at a point: its nearest perk's. */
const islandAt = (x, y) => cur.chart.perkRegion[owners().nearest(x, y)[0]];
/** An island's perks, by index (not the retired places, which aren't on the chart). */
const islandPerks = (k) =>
  cur.chart.perkRegion.flatMap((r, i) => (r === k && !isRetired(i) ? [i] : []));
const islandBlobs = (k) => owners().blobRegion.flatMap((r, i) => (r === k ? [i] : []));
/** The box round an island's land (or its perks, if it has none), `pad` wider all round, or null. */
function islandBox(k, pad = 0) {
  const c = cur.chart;
  let box = null;
  const grow = (x0, y0, x1, y1) => {
    if (!box) box = { x0, y0, x1, y1 };
    else
      box = {
        x0: Math.min(box.x0, x0),
        y0: Math.min(box.y0, y0),
        x1: Math.max(box.x1, x1),
        y1: Math.max(box.y1, y1),
      };
  };
  for (const i of islandBlobs(k)) {
    const b = c.blobs[i];
    grow(b.x - b.w / 2, b.y - b.h / 2, b.x + b.w / 2, b.y + b.h / 2);
  }
  if (!box)
    for (const i of islandPerks(k)) {
      const p = c.perks[i];
      if (!isUncharted(i)) grow(p.x - 20, p.y - 20, p.x + 20, p.y + 20);
    }
  return box && { x0: box.x0 - pad, y0: box.y0 - pad, x1: box.x1 + pad, y1: box.y1 + pad };
}
const boxCentre = (b) => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
/** An island's marks: the game's (near its perks), and its decoration's waves just off its coast. */
function islandMarks(k) {
  const o = owners();
  const box = islandBox(k, 90);
  return cur.chart.marks.flatMap((m, i) =>
    o.markRegion[i] === k ||
    (o.markNear[i][0] === k &&
      box &&
      m.x >= box.x0 &&
      m.x <= box.x1 &&
      m.y >= box.y0 &&
      m.y <= box.y1)
      ? [i]
      : [],
  );
}
/** An island's land styles, each once. */
const islandStyles = (k) => new Set(islandBlobs(k).map((i) => cur.chart.blobs[i].style));
/** An island's land style: most of its land's. */
function islandStyle(k) {
  const n = new Map();
  for (const i of islandBlobs(k)) {
    const s = cur.chart.blobs[i].style;
    n.set(s, (n.get(s) ?? 0) + 1);
  }
  let best = k === regionOf(ROOT) ? "S_HOME" : "S_GRASS";
  let most = 0;
  for (const [s, c] of n) if (c > most) ((best = s), (most = c));
  return best;
}
const pactIsland = () => regionOf(cur.chart.perks.findIndex((p) => isPactPerk(p)));
const styleColours = (name) => {
  const st = data.chart.styles.find((s) => s.name === name) ?? data.chart.styles[0];
  return st ? st.colours.map(hex) : ["#9c8058", "#e6d6ac", "#dcca9a"];
};
const STYLE_NAMES = {
  S_HOME: "Parchment",
  S_GRASS: "Meadow",
  S_JUNGLE: "Jungle",
  S_SWAMP: "Swamp",
  S_SAND: "Desert",
  S_SNOW: "Snow",
  S_ASH: "Volcanic",
  S_PACT: "The pact's",
};
const styleName = (s) => STYLE_NAMES[s] ?? s;

/** The next save bit never used, or -1 with none left. */
function nextBit() {
  const bit = Math.max(data.chart.perkBits, ...cur.chart.perks.map((p) => p.bit + 1));
  return bit < data.chart.perkBitsMax ? bit : -1;
}
const NO_BITS = () =>
  alert(
    `No save bits left: room for ${data.chart.perkBitsMax} (RF_PERKS_MORE in blob/rf.h). Raise it to add more.`,
  );
function uniqueName(base, taken) {
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
  return name;
}
const perkName = (base = "New perk") =>
  uniqueName(base, new Set(cur.chart.perks.map((p) => p.name)));
const islandName = (base = "New island") =>
  uniqueName(base, new Set(cur.chart.regions.map((r) => r.name)));
/** A new perk's fields, like `like`'s (its icon, its gates' count). */
function newPerk(fields, like = cur.chart.perks[ROOT]) {
  return {
    name: perkName(),
    effect: "",
    icon: like.icon || 1,
    x: 0,
    y: 0,
    from: ROOT,
    kind: "SMALL",
    soon: 1,
    cost: 500,
    gates: like.gates.map(NO_GATE),
    secret: 0,
    bit: nextBit(),
    ...fields,
  };
}

/**
 * Takes perk `i` out of the lists: what links from it links from its own `from`, and every index
 * past it moves down. The caller sees to a region whose list goes to it.
 */
function removePerk(c, i) {
  const gone = c.perks[i];
  c.perks.forEach((q, k) => {
    if (k !== ROOT && q.from === i) q.from = gone.from;
  });
  c.perks.splice(i, 1);
  c.perkRegion.splice(i, 1);
  const shift = (k) => (k > i ? k - 1 : k);
  c.perks.forEach((q, k) => {
    if (k !== ROOT) q.from = shift(q.from);
  });
  for (const r of c.regions) {
    r.entry = shift(r.entry);
    if (r.perk >= 0) r.perk = r.perk === i ? -1 : shift(r.perk);
  }
  if (c.areaSurveys) c.areaSurveys = c.areaSurveys.map(shift);
}

/** A new island: a region, its first perk at `at` (the one its list goes to), and its land. */
function createIsland(pieces, style, at, name = islandName()) {
  const c = cur.chart;
  if (c.regions.length >= data.chart.regionsMax)
    return alert(`The save has room for ${data.chart.regionsMax} islands.`);
  if (nextBit() < 0) return NO_BITS();
  const k = c.regions.length;
  // Its first perk on its land: the piece nearest `at`, if `at` is at sea.
  const on = pieces.some((b) => Math.abs(at.x - b.x) < b.w / 2 && Math.abs(at.y - b.y) < b.h / 2);
  if (!on && pieces.length) {
    const b = pieces.reduce((m, q) =>
      Math.hypot(q.x - at.x, q.y - at.y) < Math.hypot(m.x - at.x, m.y - at.y) ? q : m,
    );
    at = { x: b.x, y: b.y };
  }
  mutate(() => {
    const i = c.perks.length;
    c.perks.push(newPerk({ name: perkName(name), x: snap(at.x), y: snap(at.y) }));
    c.perkRegion.push(k);
    c.regions.push({ id: "", name, entry: i, reveal: NO_GATE(), perk: -1 });
    for (const b of pieces) c.blobs.push({ ...b, style, pact: false });
    sel = new Set([`i:${k}`]);
    tool = "select";
  });
}
/** Why island `k` can't be deleted, or null. */
function islandDeleteBlock(k) {
  const c = cur.chart;
  if (k === regionOf(ROOT)) return "it holds the Guild Hall.";
  const perks = islandPerks(k);
  if (perks.some(isPact)) return "the Hunter's Pact's perks are known by their place.";
  if (perks.some(isUncharted)) return "it holds uncharted perks, known by their place.";
  const survey = perks.find((i) => c.areaSurveys?.includes(i));
  if (survey !== undefined)
    return `the area Charts count ${c.perks[survey].name} as a Survey perk (area_surveys).`;
  const fog = c.regions.find((r, q) => q !== k && perks.includes(r.perk));
  if (fog) return `${fog.name}'s fog lifts once one of its perks is owned.`;
  return null;
}
function deleteIsland(k) {
  const c = cur.chart;
  const why = islandDeleteBlock(k);
  if (why) return alert(`${c.regions[k].name} can't be deleted: ${why}`);
  const perks = islandPerks(k);
  if (!confirm(`Delete ${c.regions[k].name}, its ${perks.length} perks, its land and its marks?`))
    return;
  const blobs = new Set(islandBlobs(k));
  const marks = new Set(islandMarks(k));
  mutate(() => {
    // The retired places it holds go to the Guild Hall's region: they're never drawn.
    c.perkRegion.forEach((r, i) => {
      if (r === k && isRetired(i)) c.perkRegion[i] = regionOf(ROOT);
    });
    for (const i of [...perks].sort((a, b) => b - a)) removePerk(c, i);
    c.blobs = c.blobs.filter((_, i) => !blobs.has(i));
    c.marks = c.marks.filter((_, i) => !marks.has(i));
    c.regions.splice(k, 1);
    c.perkRegion = c.perkRegion.map((r) => (r > k ? r - 1 : r));
    sel = new Set();
  });
}
/** A copy of island `k` beside it: new perks (new save bits), its land and marks. */
function duplicateIsland(k) {
  const c = cur.chart;
  if (k === regionOf(ROOT) || k === pactIsland())
    return alert("The Guild Hall's and the Hunter's Pact's islands are one of a kind.");
  if (c.regions.length >= data.chart.regionsMax)
    return alert(`The save has room for ${data.chart.regionsMax} islands.`);
  const perks = islandPerks(k).filter((i) => !isUncharted(i));
  const first = nextBit();
  if (first < 0 || first + perks.length > data.chart.perkBitsMax) return NO_BITS();
  const box = islandBox(k);
  const dx = snap(box.x1 - box.x0 + 2 * GAP + 40);
  const blobs = islandBlobs(k);
  const marks = islandMarks(k);
  const n = c.regions.length;
  mutate(() => {
    const map = new Map(perks.map((i, j) => [i, c.perks.length + j]));
    const taken = new Set(c.perks.map((p) => p.name));
    perks.forEach((i, j) => {
      const p = c.perks[i];
      const name = uniqueName(`${p.name} copy`, taken);
      taken.add(name);
      c.perks.push({
        ...clone(p),
        name,
        x: p.x + dx,
        from: map.get(p.from) ?? p.from,
        bit: first + j,
      });
      c.perkRegion.push(n);
    });
    const r = c.regions[k];
    c.regions.push({
      id: "",
      name: islandName(`${r.name} copy`),
      entry: map.get(r.entry) ?? c.perks.length - perks.length,
      reveal: clone(r.reveal),
      perk: -1,
    });
    for (const i of blobs) c.blobs.push({ ...c.blobs[i], x: c.blobs[i].x + dx, pact: false });
    for (const i of marks) c.marks.push({ ...c.marks[i], x: c.marks[i].x + dx, pact: false });
    sel = new Set([`i:${n}`]);
  });
}
/** Lays island `k`'s perks out as a tree, a row a step from where they join it. */
function arrangeIsland(k) {
  const c = cur.chart;
  const perks = islandPerks(k).filter((i) => !isUncharted(i) && i !== ROOT);
  if (!perks.length) return;
  const mine = new Set(perks);
  const kids = new Map();
  const roots = [];
  for (const i of perks) {
    const f = c.perks[i].from;
    if (mine.has(f)) kids.set(f, [...(kids.get(f) ?? []), i]);
    else roots.push(i);
  }
  // Each perk's column: leaves one each, a parent centred over its children.
  const STEP_X = 64;
  const STEP_Y = 56;
  const at = new Map();
  let next = 0;
  const place = (i, depth) => {
    const ks = kids.get(i) ?? [];
    for (const q of ks) place(q, depth + 1);
    const col = ks.length ? (at.get(ks[0]).col + at.get(ks.at(-1)).col) / 2 : next++;
    at.set(i, { col, depth });
  };
  for (const r of roots) place(r, 0);
  const cols = Math.max(...[...at.values()].map((a) => a.col));
  const depth = Math.max(...[...at.values()].map((a) => a.depth));
  const centre = boxCentre(islandBox(k));
  mutate(() => {
    for (const [i, a] of at) {
      c.perks[i].x = snap(centre.x + (a.col - cols / 2) * STEP_X);
      c.perks[i].y = snap(centre.y + (a.depth - depth / 2) * STEP_Y);
    }
  });
}
/** Land hugging island `k`'s perks and the routes between them, in place of its land. */
function fitLand(k) {
  const c = cur.chart;
  const perks = islandPerks(k).filter((i) => !isUncharted(i));
  if (!perks.length) return;
  const n = noise2(gen.seed);
  const rough = gen.rough / 6;
  const dots = perks.map((i) => [c.perks[i].x, c.perks[i].y, sealSize(c.perks[i], i) / 2 + 24]);
  const lines = perks.flatMap((i) => {
    const p = c.perks[i];
    const f = c.perks[p.from];
    return i !== ROOT && f && perks.includes(p.from) ? [[f.x, f.y, p.x, p.y]] : [];
  });
  const toLine = (x, y, [ax, ay, bx, by]) => {
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - ax - t * dx, y - ay - t * dy);
  };
  const inside = (x, y) => {
    const wobble = (n(x / 40, y / 40) - 0.5) * 40 * (0.4 + rough);
    return (
      dots.some(([px, py, r]) => Math.hypot(x - px, y - py) < r + wobble) ||
      lines.some((l) => toLine(x, y, l) < 20 + wobble / 2)
    );
  };
  const xs = dots.map((d) => d[0]);
  const ys = dots.map((d) => d[1]);
  setLand(
    k,
    landFrom(
      inside,
      Math.min(...xs) - 80,
      Math.min(...ys) - 80,
      Math.max(...xs) + 80,
      Math.max(...ys) + 80,
    ),
  );
}
/** Island `k`'s land replaced by `pieces`, in its style. */
function setLand(k, pieces) {
  const c = cur.chart;
  const style = islandStyle(k);
  const pact = k === pactIsland();
  const gone = new Set(islandBlobs(k));
  mutate(() => {
    c.blobs = c.blobs.filter((_, i) => !gone.has(i));
    for (const b of pieces) c.blobs.push({ ...b, style, pact });
  });
}
/** Moves island `k` whole: its perks, land and marks. The items, to move from where they are now. */
function islandItems(k) {
  const c = cur.chart;
  return [
    ...islandPerks(k).map((i) => c.perks[i]),
    ...islandBlobs(k).map((i) => c.blobs[i]),
    ...islandMarks(k).map((i) => c.marks[i]),
  ].map((o) => ({ o, x: o.x, y: o.y }));
}

// The island generator. A shape is a field: soft discs laid out by the shape, bent by noise; land
// is where it's past a half. The land is then cells of CELL, merged into as few rects as runs allow.
function rng(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const nextSeed = (s) => (Math.imul(s, 48271) + 11) >>> 0;
/** Smooth value noise from 0 to 1, a bump each unit. */
function noise2(seed) {
  const hash = (i, j) => {
    let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(seed, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const ease = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const i = Math.floor(x);
    const j = Math.floor(y);
    const u = ease(x - i);
    const v = ease(y - j);
    const a = hash(i, j);
    const b = hash(i + 1, j);
    const c = hash(i, j + 1);
    const d = hash(i + 1, j + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}
/** A rect, centred at (x, y), in pieces no bigger than `max` across. */
function tiles(x, y, w, h, max = 240) {
  const nx = Math.ceil(w / max);
  const ny = Math.ceil(h / max);
  const out = [];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const tw = w / nx;
      const th = h / ny;
      out.push({
        x: snap(x - w / 2 + tw * (i + 0.5)),
        y: snap(y - h / 2 + th * (j + 0.5)),
        w: Math.min(255, snap(tw + (nx > 1 ? 8 : 0))),
        h: Math.min(255, snap(th + (ny > 1 ? 8 : 0))),
      });
    }
  return out;
}
const CELL = 12;
/** The most cells a piece spans, so it stays within 255 with its overlap. */
const CELLS_MAX = Math.floor((255 - 8) / CELL);
/**
 * Land where `inside(x, y)` holds in the box: cells of CELL, the coast smoothed once (a cell
 * takes most of its neighbours'), specks and pinholes dropped, then each row's runs merged down
 * into rects. Each piece is 8 bigger than its cells, so stepped corners meet their neighbours'.
 */
function landFrom(inside, x0, y0, x1, y1) {
  const cols = Math.ceil((x1 - x0) / CELL);
  const rows = Math.ceil((y1 - y0) / CELL);
  let on = [];
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) on.push(inside(x0 + (i + 0.5) * CELL, y0 + (j + 0.5) * CELL));
  const at = (g, i, j) => i >= 0 && j >= 0 && i < cols && j < rows && g[j * cols + i];
  on = on.map((v, n) => {
    const i = n % cols;
    const j = Math.floor(n / cols);
    let k = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) k += at(on, i + a, j + b) ? 1 : 0;
    return k >= 5 || (v && k >= 4);
  });
  // Specks under 5 cells go.
  const seen = new Uint8Array(on.length);
  for (let n = 0; n < on.length; n++) {
    if (!on[n] || seen[n]) continue;
    const group = [n];
    seen[n] = 1;
    for (let q = 0; q < group.length; q++) {
      const i = group[q] % cols;
      const j = Math.floor(group[q] / cols);
      for (const [a, b] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const m = (j + b) * cols + i + a;
        if (at(on, i + a, j + b) && !seen[m]) ((seen[m] = 1), group.push(m));
      }
    }
    if (group.length < 5) for (const m of group) on[m] = false;
  }
  // Rows' runs (no longer than CELLS_MAX), each carried down while the next row has the same run.
  const out = [];
  let open = new Map();
  for (let j = 0; j <= rows; j++) {
    const runs = new Map();
    if (j < rows)
      for (let i = 0; i < cols;) {
        if (!at(on, i, j)) {
          i++;
          continue;
        }
        let e = i;
        while (e < cols && at(on, e, j) && e - i < CELLS_MAX) e++;
        runs.set(`${i}:${e}`, [i, e]);
        i = e;
      }
    const next = new Map();
    for (const [key, r] of open) {
      if (runs.has(key) && r.j1 - r.j0 < CELLS_MAX) {
        r.j1 = j + 1;
        next.set(key, r);
        runs.delete(key);
      } else out.push(r);
    }
    for (const [key, [i0, i1]] of runs) next.set(key, { i0, i1, j0: j, j1: j + 1 });
    open = next;
  }
  return out.map((r) => ({
    x: snap(x0 + ((r.i0 + r.i1) / 2) * CELL),
    y: snap(y0 + ((r.j0 + r.j1) / 2) * CELL),
    w: Math.min(255, (r.i1 - r.i0) * CELL + 8),
    h: Math.min(255, (r.j1 - r.j0) * CELL + 8),
  }));
}
/** The generator's shapes: where their discs go, in a box from -1 to 1 each way. */
const SHAPES = {
  round: [
    "Round",
    (g, r) => {
      const out = [{ u: 0, v: 0, s: 0.62 }];
      for (let k = 0; k < g.lobes; k++) {
        const a = (2 * Math.PI * k) / g.lobes + r() * 1.2;
        const d = 0.4 + 0.3 * r();
        out.push({ u: Math.cos(a) * d, v: Math.sin(a) * d, s: 0.22 + 0.2 * r() });
      }
      return out;
    },
  ],
  long: [
    "Long",
    (g, r) => {
      const n = g.lobes + 3;
      const bend = (r() - 0.5) * 0.8;
      return Array.from({ length: n }, (_, k) => {
        const t = (k / (n - 1)) * 1.6 - 0.8;
        return { u: t, v: bend * (1 - t * t * 1.5) + (r() - 0.5) * 0.25, s: 0.2 + 0.18 * r() };
      });
    },
  ],
  crescent: [
    "Crescent",
    (g, r) => {
      const n = g.lobes + 4;
      const turn = r() * 2 * Math.PI;
      return Array.from({ length: n }, (_, k) => {
        const a = turn + Math.PI * (0.15 + (1.3 * k) / (n - 1));
        const end = Math.min(k, n - 1 - k);
        return {
          u: Math.cos(a) * 0.62,
          v: Math.sin(a) * 0.62,
          s: 0.14 + Math.min(0.14, end * 0.05) + 0.06 * r(),
        };
      });
    },
  ],
  islets: [
    "Islets",
    (g, r) => {
      const out = [{ u: 0, v: 0, s: 0.3 }];
      for (let tries = 0; out.length < g.lobes + 2 && tries < 300; tries++) {
        const p = { u: (r() - 0.5) * 1.6, v: (r() - 0.5) * 1.6, s: 0.12 + 0.16 * r() };
        if (out.every((q) => Math.hypot(q.u - p.u, q.v - p.v) > (q.s + p.s) * 1.5)) out.push(p);
      }
      return out;
    },
  ],
  jagged: [
    "Jagged",
    (g, r) => {
      // A body with headlands: spokes of shrinking discs reaching for the box's edge.
      const out = [{ u: 0, v: 0, s: 0.4 }];
      const spokes = g.lobes + 2;
      for (let k = 0; k < spokes; k++) {
        const a = (2 * Math.PI * k) / spokes + (r() - 0.5) * 0.9;
        const reach = 0.55 + 0.4 * r();
        const steps = 4;
        let wob = 0;
        for (let t = 1; t <= steps; t++) {
          wob += (r() - 0.5) * 0.35;
          const d = (reach * t) / steps;
          out.push({
            u: Math.cos(a + wob) * d,
            v: Math.sin(a + wob) * d,
            s: 0.17 - t * 0.025 + 0.04 * r(),
          });
        }
      }
      return out;
    },
  ],
  atoll: [
    "Atoll",
    (g, r) => {
      // A ring round a lagoon, broken by a channel or two.
      const n = 14 + g.lobes * 2;
      const gaps = 1 + Math.floor(r() * 2);
      const cut = Array.from({ length: gaps }, () => Math.floor(r() * n));
      const out = [];
      for (let k = 0; k < n; k++) {
        if (cut.some((c) => Math.min(Math.abs(k - c), n - Math.abs(k - c)) < 2)) continue;
        const a = (2 * Math.PI * k) / n;
        const d = 0.62 + (r() - 0.5) * 0.12;
        out.push({ u: Math.cos(a) * d, v: Math.sin(a) * d, s: 0.13 + 0.08 * r() });
      }
      return out;
    },
  ],
  chain: [
    "Chain",
    (g, r) => {
      // Islands strung along an arc, big to small.
      const n = g.lobes + 2;
      const bend = (r() - 0.5) * 1.2;
      const tilt = (r() - 0.5) * 0.8;
      return Array.from({ length: n }, (_, k) => {
        const t = (k / (n - 1)) * 1.7 - 0.85;
        return {
          u: t,
          v: bend * (1 - t * t * 1.4) + tilt * t,
          s: 0.15 - (k / n) * 0.05 + 0.03 * r(),
        };
      });
    },
  ],
};
function generate(g, cx, cy) {
  const r = rng(g.seed);
  const n = noise2(g.seed);
  const discs = (SHAPES[g.shape] ?? SHAPES.round)[1](g, r);
  const rough = (g.rough / 6) * (g.shape === "jagged" ? 1.6 : 1);
  const rx = g.w / 2;
  const ry = g.h / 2;
  const inside = (x, y) => {
    const u = (x - cx) / rx;
    const v = (y - cy) / ry;
    let f = 0;
    for (const d of discs) f += Math.exp(-((u - d.u) ** 2 + (v - d.v) ** 2) / (d.s * d.s));
    // Bays and headlands, then a rougher coast, both fading in from the middle.
    const coast = Math.min(1, Math.hypot(u, v) * 1.3);
    f += (n(x / 56, y / 56) - 0.5) * 1.1 * rough * coast;
    f += (n(x / 18 + 71, y / 18 - 13) - 0.5) * 0.6 * rough * coast;
    // Nothing past the box.
    f -= Math.max(0, u * u + v * v - 0.9) * 4;
    return f > 0.5;
  };
  return landFrom(inside, cx - rx - CELL, cy - ry - CELL, cx + rx + CELL, cy + ry + CELL);
}
/** Where the generator's island goes: where it was clicked, else the view's middle. */
function genCentre() {
  if (gen.target !== null) {
    const b = islandBox(gen.target);
    if (b) return boxCentre(b);
  }
  return gen.at ?? { x: view.x + view.w / 2, y: view.y + view.h / 2 };
}
const genPieces = () => {
  const at = genCentre();
  return generate(gen, at.x, at.y);
};

// Decoration: marks scattered on an island's land, clear of its seals, and waves off its coast.
const TREES = { S_SNOW: "M_PINE", S_SAND: "M_PALM", S_JUNGLE: "M_PALM", S_ASH: "M_ROCKS" };
const DECO_KINDS = [
  ["trees", "Trees", (st) => TREES[st] ?? "M_TREE"],
  ["hills", "Hills", (st, n) => (st === "S_ASH" ? "M_VOLCANO" : n % 3 ? "M_HILL" : "M_RANGE")],
  ["tufts", "Tufts", () => "M_TUFT"],
  ["rocks", "Rocks", () => "M_ROCKS"],
  ["huts", "Huts", () => "M_HUT"],
];
function scatter(k) {
  const c = cur.chart;
  const r = rng(deco.seed);
  const box = islandBox(k);
  if (!box) return [];
  const land = islandBlobs(k).map((i) => c.blobs[i]);
  const onLand = (x, y, m = 0) =>
    land.some((b) => Math.abs(x - b.x) <= b.w / 2 - m && Math.abs(y - b.y) <= b.h / 2 - m);
  const anyLand = (x, y) =>
    c.blobs.some((b) => Math.abs(x - b.x) <= b.w / 2 + 6 && Math.abs(y - b.y) <= b.h / 2 + 6);
  const seals = islandPerks(k).map((i) => c.perks[i]);
  const out = [];
  const style = islandStyle(k);
  const pact = k === pactIsland();
  for (const [key, , sprite] of DECO_KINDS) {
    let n = 0;
    for (let tries = 0; n < deco[key] && tries < 400; tries++) {
      const x = Math.round(box.x0 + r() * (box.x1 - box.x0));
      const y = Math.round(box.y0 + r() * (box.y1 - box.y0));
      if (!onLand(x, y, 8)) continue;
      if (seals.some((p) => Math.hypot(p.x - x, p.y - y) < 26)) continue;
      if (out.some((m) => Math.hypot(m.x - x, m.y - y) < 14)) continue;
      out.push({ x, y, sprite: sprite(style, n), pact });
      n++;
    }
  }
  if (deco.waves) {
    const edge = 34;
    const w = box.x1 - box.x0 + 2 * edge;
    const h = box.y1 - box.y0 + 2 * edge;
    for (let t = r() * 40; t < 2 * (w + h); t += 64 + r() * 30) {
      const [x, y] =
        t < w
          ? [box.x0 - edge + t, box.y0 - edge]
          : t < w + h
            ? [box.x1 + edge, box.y0 - edge + t - w]
            : t < 2 * w + h
              ? [box.x1 + edge - (t - w - h), box.y1 + edge]
              : [box.x0 - edge, box.y1 + edge - (t - 2 * w - h)];
      const px = Math.round(x + (r() - 0.5) * 12);
      const py = Math.round(y + (r() - 0.5) * 12);
      if (!anyLand(px, py)) out.push({ x: px, y: py, sprite: "M_WAVES", pact });
    }
  }
  return out;
}
/** The marks decoration takes off island `k`: its own of the kinds it scatters. */
const decorGone = (k) => islandMarks(k).filter((i) => DECOR.has(cur.chart.marks[i].sprite));
function applyDecoration(k) {
  const add = scatter(k);
  const gone = new Set(decorGone(k));
  mutate(() => {
    cur.chart.marks = cur.chart.marks.filter((_, i) => !gone.has(i));
    cur.chart.marks.push(...add);
    deco.seed = nextSeed(deco.seed);
    tool = "select";
    sel = new Set([`i:${k}`]);
  });
}

// ---------------------------------------------------------------------------
// The chart: land and marks in a pixel canvas (drawn once, moved by a
// transform when the view moves), routes and seals in SVG layers, each
// redrawn only when what it shows changes.

const svg = $("#chart");
const ground = $("#ground");
/** The land's rings, as land() in perks.c draws them: the shore's colour is the sea's, the
 * others the piece's style's (coast, land, inland). */
const LAND_RINGS = [5, 1, 0, -7];
const SHORE = "#c4ac80";
const ringColour = (style, r) => {
  if (r === 0) return SHORE;
  const st = data.chart.styles.find((s) => s.name === style) ?? data.chart.styles[0];
  return st ? hex(st.colours[r - 1]) : "#e6d6ac";
};
/** A perk's region, by index. */
const regionOf = (i) => cur.chart.perkRegion?.[i] ?? 0;
/** Whether a region starts under fog: it has a reveal. */
const hasReveal = (r) => {
  const g = cur.chart.regions?.[r];
  return !!g && (g.reveal.kind !== "G_NONE" || g.perk >= 0);
};
const SEAL_COLOURS = {
  KEYSTONE: { rim: "#6a1810", face: "#a0281c" },
  NOTABLE: { rim: "#5a3a18", face: "#e8c878" },
  SMALL: { rim: "#5a3a18", face: "#efe0bc" },
  ROOT: { rim: "#34507a", face: "#d8e4f2" },
};
const hex = (c) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
const octagon = (s) => {
  const h = s / 2;
  const c = s / 4;
  return `M${-h + c},${-h}H${h - c}L${h},${-h + c}V${h - c}L${h - c},${h}H${-h + c}L${-h},${h - c}V${-h + c}Z`;
};
/** The rects of a shape `w` by `h` with stepped corners, `e` wider all round, as blob() in perks.c draws. */
function stepped(x, y, w, h, e) {
  const c = Math.floor(Math.min(w, h) / 4);
  x -= w / 2 + e;
  y -= h / 2 + e;
  w += 2 * e;
  h += 2 * e;
  if (w <= 0 || h <= 0) return [];
  return [
    [x + c, y, w - 2 * c, h],
    [x, y + c, w, h - 2 * c],
    [x + c / 2, y + c / 2, w - c, h - c],
  ];
}

const layer = {};
function initChart() {
  const ids = ["hits", "gaps", "routes", "seals", "ghost", "sel"];
  svg.innerHTML = `${ids.map((id) => `<g id="L-${id}"></g>`).join("")}<g id="L-draw"></g>`;
  for (const id of ids) layer[id] = { el: $(`#L-${id}`), key: null };
}
/** Sets a layer's content when its key changes. */
function paint(id, key, html) {
  const l = layer[id];
  if (l.key === key) return;
  l.key = key;
  l.el.innerHTML = typeof html === "function" ? html() : html;
}

// The ground: land and marks, one canvas pixel a chart pixel, as the game draws them at full size.
let groundBox = { x: 0, y: 0, w: 0, h: 0 };
let groundKey = null;
let groundQueued = false;
function drawGround(force = false) {
  const key = `${layers.land}${layers.marks}${layers.fog}${layers.fog ? JSON.stringify([cur.chart.regions, cur.chart.perkRegion, cur.chart.perks.map((p) => [p.x, p.y])]) : ""}${JSON.stringify(cur.chart.blobs)}${JSON.stringify(cur.chart.marks)}`;
  if (!force && key === groundKey) return;
  groundKey = key;
  const { blobs, marks } = cur.chart;
  const sprites = new Map(data.chart.sprites.map((s) => [s.name, s]));
  const pad = 64;
  const xs = [
    ...blobs.map((b) => b.x),
    ...marks.map((m) => m.x),
    ...cur.chart.perks.map((p) => p.x),
  ];
  const ys = [
    ...blobs.map((b) => b.y),
    ...marks.map((m) => m.y),
    ...cur.chart.perks.map((p) => p.y),
  ];
  const x0 = Math.floor(Math.min(...xs) - 140 - pad);
  const y0 = Math.floor(Math.min(...ys) - 140 - pad);
  const w = Math.ceil(Math.max(...xs) + 140 + pad - x0);
  const h = Math.ceil(Math.max(...ys) + 140 + pad - y0);
  if (ground.width !== w || ground.height !== h) {
    ground.width = w;
    ground.height = h;
  }
  groundBox = { x: x0, y: y0, w, h };
  const g = ground.getContext("2d");
  g.clearRect(0, 0, w, h);
  const fog = layers.fog ? fogPlan() : null;
  if (layers.land) {
    for (const [r, e] of LAND_RINGS.entries()) {
      for (const [bi, b] of blobs.entries()) {
        if (fog?.hidden(fog.blobRegion[bi])) continue;
        if (e < 0 && (b.w < 21 || b.h < 21)) continue;
        g.fillStyle = ringColour(b.style, r);
        for (const [x, y, rw, rh] of stepped(b.x - x0, b.y - y0, b.w, b.h, e))
          g.fillRect(x, y, rw, rh);
      }
    }
  }
  if (layers.marks) {
    const { pieces, markColours } = data.chart;
    const colours = markColours.map((c) => hex(c));
    for (const [mi, m] of marks.entries()) {
      if (fog?.hidden(fog.markRegion[mi])) continue;
      const s = sprites.get(m.sprite);
      if (!s) continue;
      for (let k = 0; k < s.count; k++) {
        const q = pieces[s.first + k];
        g.fillStyle = colours[q.c] ?? "#000";
        g.fillRect(m.x - x0 + q.x, m.y - y0 + q.y, q.w, q.h);
      }
    }
  }
  if (fog) drawFog(g, fog, x0, y0);
  placeGround();
}
/** The fog's plan, as blob/perks.c works it out: each piece of land's region by its nearest perk, and a mark's too within 120. */
function fogPlan() {
  const { blobRegion, markRegion } = owners();
  return {
    hidden: (r) => r !== null && r !== undefined && hasReveal(r) && r !== regionOf(ROOT),
    blobRegion,
    markRegion,
  };
}
/** The fog, as the game draws it at full size standing still (blob/perks.c, and the fog lab's "Cloud puffs"): a bank from the chart's edges in to the revealed islands, over the hidden ones, with round clouds over it. */
function drawFog(g, fog, x0, y0) {
  const mix = (a) => {
    a ^= a >>> 15;
    a = Math.imul(a, 0x2c1b3c6d);
    a ^= a >>> 12;
    a = Math.imul(a, 0x297a2d39);
    a ^= a >>> 15;
    return a >>> 0;
  };
  // A cell every 32 chart pixels takes its nearest land: clear within 48 of revealed land,
  // thickening over 50 to the bank, which covers land under fog and the sea out of reach;
  // blurred with its neighbours.
  const { blobs } = cur.chart;
  const G = 32;
  const cols = Math.ceil(g.canvas.width / G);
  const rows = Math.ceil(g.canvas.height / G);
  const own = [];
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const cx = x0 + i * G + G / 2;
      const cy = y0 + j * G + G / 2;
      let best = 98 * 98;
      let region = null;
      blobs.forEach((b, k) => {
        const dx = Math.max(0, Math.abs(b.x - cx) - Math.trunc(b.w / 2));
        const dy = Math.max(0, Math.abs(b.y - cy) - Math.trunc(b.h / 2));
        const d = dx * dx + dy * dy;
        if (d < best) ((best = d), (region = fog.blobRegion[k]));
      });
      const far = Math.min(255, Math.max(0, ((Math.sqrt(best) - 48) * 255) / 50));
      own.push(region === null || fog.hidden(region) ? 255 : far);
    }
  const at = (i, j) =>
    own[Math.min(rows - 1, Math.max(0, j)) * cols + Math.min(cols - 1, Math.max(0, i))];
  const blurred = own.map((o, n) => {
    const i = n % cols;
    const j = Math.floor(n / cols);
    let a = 0;
    for (let v = -1; v <= 1; v++)
      for (let u = -1; u <= 1; u++) a += at(i + u, j + v) * (u ? 1 : 2) * (v ? 1 : 2);
    return o ? Math.min(a / 16, o + 0x50) : 0;
  });
  // The fog at a canvas point, between the cells' middles.
  const sample = (x, y) => {
    const fx = (x - G / 2) / G;
    const fy = (y - G / 2) / G;
    const i = Math.min(cols - 2, Math.max(0, Math.floor(fx)));
    const j = Math.min(rows - 2, Math.max(0, Math.floor(fy)));
    const tx = Math.min(1, Math.max(0, fx - i));
    const ty = Math.min(1, Math.max(0, fy - j));
    const n = j * cols + i;
    const top = blurred[n] * (1 - tx) + blurred[n + 1] * tx;
    const bottom = blurred[n + cols] * (1 - tx) + blurred[n + cols + 1] * tx;
    return top * (1 - ty) + bottom * ty;
  };
  // The bank: past 200, in strips 4 tall.
  g.fillStyle = "#9cc2d4";
  g.globalAlpha = 120 / 255;
  for (let y = 0; y < g.canvas.height; y += 4) {
    let from = null;
    for (let x = 0; x <= g.canvas.width; x += 2) {
      const on = x < g.canvas.width && sample(x, y + 2) >= 200;
      if (on && from === null) from = x;
      if (!on && from !== null) (g.fillRect(from, y, x - from, 4), (from = null));
    }
  }
  // The clouds: a staggered lattice 0.7 of a cell apart, each point anywhere in nine tenths of its
  // place; size and thickness the fog's under it, lit on top past 40%.
  const disc = (cx, cy, rx, ry, steps, colour, alpha) => {
    g.fillStyle = colour;
    g.globalAlpha = alpha;
    const n = 2 * steps - 1;
    for (let k = 0; k < n; k++) {
      const ya = Math.round(cy - ry + (2 * ry * k) / n);
      const yb = Math.round(cy - ry + (2 * ry * (k + 1)) / n);
      const t = ((k + 0.5) * 2) / n - 1;
      const half = rx * Math.sqrt(1 - t * t);
      if (yb > ya) g.fillRect(cx - half, ya, 2 * half, yb - ya);
    }
  };
  const s = G * 0.7;
  for (let j = Math.floor(y0 / s) - 1; j <= Math.floor((y0 + g.canvas.height) / s) + 1; j++)
    for (let i = Math.floor(x0 / s) - 1; i <= Math.floor((x0 + g.canvas.width) / s) + 1; i++) {
      const k = mix(((i * 131) ^ (j * 977) ^ 7919) >>> 0);
      const x = i * s + (((k & 255) - 128) * 0.9 * s) / 256 + (j & 1 ? s / 2 : 0) - x0;
      const y = j * s + ((((k >>> 8) & 255) - 128) * 0.9 * s) / 256 - y0;
      const a = sample(x, y);
      if (a < 40) continue;
      const r =
        (s * (0.25 + (2.3 * a) / 255) * (1 + ((((k >>> 16) & 255) - 128) * 0.35) / 256)) / 2;
      disc(x, y, r, r * 0.8, 4, "#9cc2d4", (70 * a) / 255 / 255);
      if (a > 102)
        disc(x - r / 5, y - r / 4, r * 0.6, r * 0.45, 3, "#d4eaf4", (42 * a) / 255 / 255);
    }
  g.globalAlpha = 1;
}
/** Redraws the ground at the next frame (while land or marks are dragged). */
function queueGround() {
  if (groundQueued) return;
  groundQueued = true;
  requestAnimationFrame(() => {
    groundQueued = false;
    drawGround();
  });
}
/** Puts the canvas where the SVG's view has the chart. */
function placeGround() {
  const m = svg.getScreenCTM();
  if (!m) return;
  const r = svg.getBoundingClientRect();
  ground.style.transform = `matrix(${m.a},0,0,${m.d},${m.e - r.left + groundBox.x * m.a},${m.f - r.top + groundBox.y * m.d})`;
}
let viewQueued = false;
function applyView() {
  svg.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`);
  svg.classList.toggle("far", view.w > 2600);
  placeGround();
}
function queueView() {
  if (viewQueued) return;
  viewQueued = true;
  requestAnimationFrame(() => {
    viewQueued = false;
    applyView();
  });
}
new ResizeObserver(() => {
  // Keep the view's shape the stage's, so the canvas and the SVG agree.
  const aspect = svg.clientWidth / Math.max(1, svg.clientHeight);
  if (cur && aspect) view.h = view.w / aspect;
  if (cur) applyView();
}).observe(svg);

// Item icons, tinted once each (the pouch's grey icon multiplied by its colour), for the seals.
const tinted = new Map();
let iconsLoaded = 0;
function tintedIcon(item) {
  const colour = data.items.colors[item.color] ?? "#ffffff";
  const key = `${item.icon}:${colour}`;
  if (tinted.has(key)) return tinted.get(key);
  tinted.set(key, null);
  const img = new Image();
  img.onload = () => {
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    g.globalCompositeOperation = "multiply";
    g.fillStyle = colour;
    g.fillRect(0, 0, c.width, c.height);
    g.globalCompositeOperation = "destination-in";
    g.drawImage(img, 0, 0);
    tinted.set(key, c.toDataURL());
    iconsLoaded++;
    queueRender();
  };
  img.src = `/images/item-${item.icon}.png`;
  return null;
}
let renderQueued = false;
function queueRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    if (tab === "perks") renderChart();
  });
}

// Land and marks drawn in SVG, for what isn't on the ground yet (the generator's island, the
// decoration about to go on): the same rings and pieces drawGround paints.
function landSvg(pieces, style, opacity = 0.85) {
  let out = `<g opacity="${opacity}">`;
  for (const [r, e] of LAND_RINGS.entries()) {
    const colour = ringColour(style, r);
    for (const b of pieces) {
      if (e < 0 && (b.w < 21 || b.h < 21)) continue;
      for (let [x, y, w, h] of stepped(b.x, b.y, b.w, b.h, e)) {
        // As the canvas fills it: a rect of negative size reaches back from its corner.
        if (w < 0) ((x += w), (w = -w));
        if (h < 0) ((y += h), (h = -h));
        out += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${colour}"/>`;
      }
    }
  }
  return `${out}</g>`;
}
function marksSvg(marks) {
  const sprites = new Map(data.chart.sprites.map((s) => [s.name, s]));
  const colours = data.chart.markColours.map((c) => hex(c));
  let out = "";
  for (const m of marks) {
    const s = sprites.get(m.sprite);
    if (!s) continue;
    for (let k = 0; k < s.count; k++) {
      const q = data.chart.pieces[s.first + k];
      out += `<rect x="${m.x + q.x}" y="${m.y + q.y}" width="${q.w}" height="${q.h}" fill="${colours[q.c] ?? "#000"}"/>`;
    }
  }
  return out;
}

function hitsHtml() {
  let out = "";
  cur.chart.blobs.forEach((b, k) => {
    out += `<rect class="landhit" data-k="b:${k}" x="${b.x - b.w / 2}" y="${b.y - b.h / 2}" width="${b.w}" height="${b.h}"/>`;
  });
  if (tool === "mark") {
    const r = new Map(data.chart.sprites.map((s) => [s.name, s.r]));
    cur.chart.marks.forEach((m, k) => {
      const s = (r.get(m.sprite) ?? 4) + 1;
      out += `<rect class="markhit" data-k="m:${k}" x="${m.x - s}" y="${m.y - s}" width="${2 * s}" height="${2 * s}"/>`;
    });
  }
  return out;
}
/** The land in pieces that touch: each islet's box and its island (several islets can be one). */
function islets() {
  const { blobs } = cur.chart;
  const o = owners();
  const up = blobs.map((_, i) => i);
  const find = (i) => (up[i] === i ? i : (up[i] = find(up[i])));
  const touch = (a, b) =>
    Math.abs(a.x - b.x) <= (a.w + b.w) / 2 + 6 && Math.abs(a.y - b.y) <= (a.h + b.h) / 2 + 6;
  for (let i = 0; i < blobs.length; i++)
    for (let j = i + 1; j < blobs.length; j++) if (touch(blobs[i], blobs[j])) up[find(i)] = find(j);
  const out = new Map();
  blobs.forEach((b, i) => {
    const r = find(i);
    const box = out.get(r) ?? {
      x0: Infinity,
      y0: Infinity,
      x1: -Infinity,
      y1: -Infinity,
      k: o.blobRegion[i],
    };
    box.x0 = Math.min(box.x0, b.x - b.w / 2);
    box.y0 = Math.min(box.y0, b.y - b.h / 2);
    box.x1 = Math.max(box.x1, b.x + b.w / 2);
    box.y1 = Math.max(box.y1, b.y + b.h / 2);
    out.set(r, box);
  });
  return [...out.values()];
}
function gapsHtml() {
  if (!opts.gaps) return "";
  const h = GAP / 2;
  const boxes = islets().map((b) => ({
    ...b,
    x0: b.x0 - h,
    y0: b.y0 - h,
    x1: b.x1 + h,
    y1: b.y1 + h,
  }));
  const near = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  return boxes
    .map((b) => {
      // Too close to another island's land; islets of one island may sit as close as they like.
      const bad = boxes.some((o) => o !== b && o.k !== b.k && near(b, o));
      return `<rect class="gap${bad ? " bad" : ""}" x="${b.x0}" y="${b.y0}" width="${b.x1 - b.x0}" height="${b.y1 - b.y0}" rx="16"/>`;
    })
    .join("");
}
function ghostHtml() {
  if (tool === "shape") {
    const style = gen.target !== null ? islandStyle(gen.target) : gen.style;
    const pieces = genPieces();
    // Its room, red where it comes too close to another island's land.
    const h = GAP / 2;
    const b = {
      x0: Math.min(...pieces.map((q) => q.x - q.w / 2)) - h,
      y0: Math.min(...pieces.map((q) => q.y - q.h / 2)) - h,
      x1: Math.max(...pieces.map((q) => q.x + q.w / 2)) + h,
      y1: Math.max(...pieces.map((q) => q.y + q.h / 2)) + h,
    };
    const bad = islets().some(
      (o) =>
        o.k !== gen.target &&
        o.x0 - h < b.x1 &&
        b.x0 < o.x1 + h &&
        o.y0 - h < b.y1 &&
        b.y0 < o.y1 + h,
    );
    return `${landSvg(pieces, style, 0.75)}<rect class="gap${bad ? " bad" : ""}" x="${b.x0}" y="${b.y0}" width="${b.x1 - b.x0}" height="${b.y1 - b.y0}" rx="16"/>`;
  }
  if (tool === "scatter" && decoIsland() !== null) return marksSvg(scatter(decoIsland()));
  return "";
}
function routesHtml() {
  const perks = cur.chart.perks;
  const isl = selIsland();
  return perks
    .map((p, i) => {
      if (i === ROOT || isUncharted(i) || isRetired(i)) return ""; // the game draws none to these
      const f = perks[p.from];
      if (!f) return "";
      const on =
        sel.has(`p:${i}`) || sel.has(`p:${p.from}`) || (isl !== null && regionOf(i) === isl);
      const bad = issueLevels.get(`p:${i}`) === "error";
      // To another region: the game draws none.
      const cross = regionOf(i) !== regionOf(p.from);
      return `<line class="route${on ? " sel" : ""}${bad ? " bad" : ""}${cross ? " cross" : ""}" data-a="${p.from}" data-b="${i}" x1="${f.x}" y1="${f.y}" x2="${p.x}" y2="${p.y}"/>`;
    })
    .join("");
}
function sealsHtml() {
  return cur.chart.perks
    .map((p, i) => {
      if (isRetired(i)) return "";
      const s = sealSize(p, i);
      const c = SEAL_COLOURS[i === ROOT ? "ROOT" : p.kind];
      const item = itemsById.get(p.icon);
      const level = issueLevels.get(`p:${i}`);
      const fogged = layers.fog && hasReveal(regionOf(i)) && regionOf(i) !== regionOf(ROOT);
      let g = `<g class="seal" data-k="p:${i}" data-perk="${i}" transform="translate(${p.x},${p.y})"${fogged ? ' opacity="0.3"' : ""}>`;
      if (isPact(i)) g += `<path d="${octagon(s + 6)}" fill="#c8983a"/>`;
      if (isUncharted(i))
        g += `<path d="${octagon(s + 6)}" fill="none" stroke="#34507a" stroke-dasharray="3 3"/>`;
      g += `<path d="${octagon(s)}" fill="${c.rim}"/><path d="${octagon(s - 4)}" fill="${c.face}"/>`;
      if (item && i !== ROOT) {
        const url = tintedIcon(item);
        if (url) g += `<image href="${url}" x="-8" y="-8" width="16" height="16"/>`;
      } else if (i === ROOT) {
        g +=
          '<path d="M-6,-9V9M-6,-9L8,-4L-6,1" stroke="#34507a" stroke-width="2" fill="#a0281c"/>';
      }
      if (p.secret) g += `<circle cx="${s / 2 - 2}" cy="${-s / 2 + 2}" r="5" fill="#34507a"/>`;
      if (level) g += `<circle class="issue ${level}" r="${s / 2 + 5}"/>`;
      if (layers.labels) g += `<text y="${s / 2 + 10}" text-anchor="middle">${esc(p.name)}</text>`;
      if (layers.costs && i !== ROOT)
        g += `<text class="cost" y="${s / 2 + (layers.labels ? 20 : 10)}" text-anchor="middle">${p.cost} GP${p.gates
          .filter((q) => q.kind !== "G_NONE")
          .map((q) => ` · ${esc(gateText(q))}`)
          .join("")}</text>`;
      return `${g}</g>`;
    })
    .join("");
}
function selectionHtml() {
  let out = "";
  for (const k of sel) {
    const [t, n] = k.split(":");
    if (t === "p") {
      const p = cur.chart.perks[n];
      if (!p) continue;
      const s = sealSize(p, Number(n)) + 8;
      out += `<rect class="selmark" data-sel="${k}" x="${p.x - s / 2}" y="${p.y - s / 2}" width="${s}" height="${s}"/>`;
    } else if (t === "b") {
      const b = cur.chart.blobs[n];
      if (!b) continue;
      out += `<rect class="selmark" data-sel="${k}" x="${b.x - b.w / 2}" y="${b.y - b.h / 2}" width="${b.w}" height="${b.h}"/>`;
      if (sel.size === 1 && tool === "land")
        out += `<rect class="handle" data-resize="${n}" x="${b.x + b.w / 2 - 4}" y="${b.y + b.h / 2 - 4}" width="8" height="8"/>`;
    } else if (t === "m") {
      const m = cur.chart.marks[n];
      if (!m) continue;
      out += `<rect class="selmark" data-sel="${k}" x="${m.x - 8}" y="${m.y - 8}" width="16" height="16"/>`;
    } else if (t === "i") {
      const b = islandBox(Number(n), 14);
      if (b)
        out += `<rect class="islandmark" x="${b.x0}" y="${b.y0}" width="${b.x1 - b.x0}" height="${b.y1 - b.y0}" rx="22"/>`;
    }
  }
  const d = decoIsland();
  if (tool === "scatter" && d !== null && !sel.has(`i:${d}`)) {
    const b = islandBox(d, 14);
    if (b)
      out += `<rect class="islandmark" x="${b.x0}" y="${b.y0}" width="${b.x1 - b.x0}" height="${b.y1 - b.y0}" rx="22"/>`;
  }
  return out;
}

// The issues, worked out again only when the perks or the land change.
let issueLevels = new Map();
let issuesMemo = { key: null, issues: [] };
function currentIssues() {
  const key =
    JSON.stringify(cur.chart.perks) +
    JSON.stringify(cur.chart.blobs) +
    JSON.stringify(cur.chart.perkRegion) +
    JSON.stringify(cur.chart.regions);
  if (key !== issuesMemo.key) {
    const issues = chartIssues();
    issueLevels = new Map();
    for (const it of issues) {
      if (it.level === "error" || !issueLevels.has(it.key)) issueLevels.set(it.key, it.level);
    }
    issuesMemo = { key, issues };
  }
  return issuesMemo.issues;
}

function renderChart() {
  const issues = currentIssues();
  const perksKey = JSON.stringify(cur.chart.perks) + JSON.stringify(cur.chart.perkRegion);
  const selKey = [...sel].join();
  svg.classList.toggle("picking", picking);
  svg.dataset.tool = tool;
  drawGround();
  paint("hits", `${tool === "mark"}${groundKey}`, hitsHtml);
  paint("gaps", `${opts.gaps}${groundKey}${perksKey}`, gapsHtml);
  paint("routes", `${layers.routes}${perksKey}${selKey}${issuesMemo.key}`, () =>
    layers.routes ? routesHtml() : "",
  );
  paint(
    "seals",
    `${layers.labels}${layers.costs}${layers.fog}${JSON.stringify(cur.chart.regions)}${iconsLoaded}${perksKey}${issuesMemo.key}`,
    sealsHtml,
  );
  paint(
    "ghost",
    `${tool}${JSON.stringify(gen)}${JSON.stringify(deco)}${selKey}${tool === "shape" || tool === "scatter" ? `${groundKey}${perksKey}${tool === "shape" && !gen.at ? JSON.stringify(view) : ""}` : ""}`,
    ghostHtml,
  );
  paint("sel", `${selKey}${perksKey}${groundKey}${tool}`, selectionHtml);
  applyView();
  return issues;
}

/** Moves the drawn perks in `keys` to their place in `cur`, without redrawing the chart. */
function moveDom(keys) {
  const perks = cur.chart.perks;
  let ground = false;
  for (const k of keys) {
    const [t, n] = k.split(":");
    if (t === "p") {
      const p = perks[n];
      svg
        .querySelector(`[data-perk="${n}"]`)
        ?.setAttribute("transform", `translate(${p.x},${p.y})`);
      for (const l of svg.querySelectorAll(`line[data-a="${n}"]`))
        (l.setAttribute("x1", p.x), l.setAttribute("y1", p.y));
      for (const l of svg.querySelectorAll(`line[data-b="${n}"]`))
        (l.setAttribute("x2", p.x), l.setAttribute("y2", p.y));
      const s = sealSize(p, Number(n)) + 8;
      const m = svg.querySelector(`[data-sel="${k}"]`);
      if (m) (m.setAttribute("x", p.x - s / 2), m.setAttribute("y", p.y - s / 2));
    } else {
      ground = true;
      const o = itemOf(k);
      const hit = svg.querySelector(`[data-k="${k}"]`);
      const m = svg.querySelector(`[data-sel="${k}"]`);
      for (const el of [hit, m]) {
        if (!el) continue;
        const w = Number(el.getAttribute("width"));
        const h = Number(el.getAttribute("height"));
        el.setAttribute("x", o.x - w / 2);
        el.setAttribute("y", o.y - h / 2);
      }
    }
  }
  if (ground) queueGround();
}

const itemOf = (k) => {
  const [t, n] = k.split(":");
  if (t === "i") {
    const b = islandBox(Number(n));
    return b ? boxCentre(b) : cur.chart.perks[ROOT];
  }
  return t === "p" ? cur.chart.perks[n] : t === "b" ? cur.chart.blobs[n] : cur.chart.marks[n];
};
function toChart(e) {
  const pt = svg.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  return pt.matrixTransform(svg.getScreenCTM().inverse());
}
/** The island selected, or the selected perk's, piece's or mark's; or null. */
function selIsland() {
  if (sel.size !== 1) return null;
  const [t, n] = [...sel][0].split(":");
  const i = Number(n);
  if (t === "i") return i;
  if (t === "p") return regionOf(i);
  if (t === "b") return owners().blobRegion[i] ?? null;
  if (t === "m") return owners().markNear[i]?.[0] ?? null;
  return null;
}
/** The island the Decorate tool works on. */
const decoIsland = () => {
  const k = selIsland();
  return k !== null && islandBox(k) ? k : null;
};

// ---------------------------------------------------------------------------
// The tools, and the pointer on the chart.

const TOOLS = [
  ["select", "Select", "V", '<path d="M5 3l14 8-6 2-2 6z"/>'],
  ["island", "New island", "I", '<path d="M4 15c2-5 5-7 8-7s6 2 8 7z"/><path d="M2 19h20"/>'],
  [
    "land",
    "Land brush",
    "B",
    '<rect x="4" y="6" width="16" height="12" rx="3"/><path d="M12 9v6M9 12h6"/>',
  ],
  ["mark", "Mark stamp", "M", '<path d="M12 3 6 13h12z"/><path d="M12 13v7"/>'],
  [
    "route",
    "Route",
    "R",
    '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M7.5 16.5 16.5 7.5"/>',
  ],
  ["perk", "New perk", "P", '<path d="M9 3h6l6 6v6l-6 6H9l-6-6V9z"/><path d="M12 9v6M9 12h6"/>'],
  null,
  [
    "shape",
    "Island generator",
    "G",
    '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.2"/><circle cx="16" cy="16" r="1.2"/><circle cx="12" cy="12" r="1.2"/>',
  ],
  [
    "scatter",
    "Decorate",
    "D",
    '<path d="M4 20l7-7"/><path d="M11 13l3-3 4 4-3 3z"/><path d="M17 4v2M20 7h-2M19.5 4.5 18 6"/>',
  ],
];
const TOOL_HINTS = {
  select: "Click a perk or an island · drag a selected island to move it · Shift-drag a box",
  island: "Drag a box on the sea for a new island",
  land: "Drag to draw land · drag a piece to move it · Delete removes it",
  mark: "Click to stamp · drag a mark to move it · Alt-click removes it",
  route: "Drag from a perk to the perk it leads to",
  perk: "Click where the new perk goes",
  shape: "Click the sea where the island goes",
  scatter: "Click an island to decorate",
};
const ICONS = {
  plus: '<path d="M9 3h6l6 6v6l-6 6H9l-6-6V9z"/><path d="M12 9v6M9 12h6"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/>',
  arrange: '<path d="M4 6h16M4 12h10M4 18h16"/>',
  dice: TOOLS[7][3],
  brush: TOOLS[8][3],
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><circle cx="12" cy="12" r="2"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  pick: '<circle cx="12" cy="12" r="8"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
};
const iconSvg = (paths) => `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
const iconBtn = (id, icon, title, cls = "", attrs = "") =>
  `<button ${id ? `id="${id}"` : ""} class="icon-btn ${cls}" title="${esc(title)}" aria-label="${esc(title)}" ${attrs}>${iconSvg(ICONS[icon] ?? icon)}</button>`;

function setTool(t) {
  tool = t;
  if (t === "shape" && gen.target !== null && selIsland() !== gen.target) gen.target = null;
  if (t !== "land") sel = new Set([...sel].filter((k) => !k.startsWith("b:")));
  if (t !== "mark") sel = new Set([...sel].filter((k) => !k.startsWith("m:")));
  render();
}
function renderTools() {
  $("#tools").innerHTML = TOOLS.map((t) =>
    t
      ? `<button class="tool${t[0] === tool ? " on" : ""}" data-tool="${t[0]}" title="${t[1]} (${t[2]})" aria-label="${t[1]}">${iconSvg(t[3])}</button>`
      : '<span class="rule"></span>',
  ).join("");
  const t = TOOLS.find((x) => x?.[0] === tool);
  $("#tool-name").innerHTML = `${t[1]} <span class="muted">· ${esc(TOOL_HINTS[tool])}</span>`;
}
$("#tools").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tool]");
  if (b) setTool(b.dataset.tool);
});

let drag = null;
let spaceDown = false;
function startPan(e, click = null) {
  drag = {
    type: "pan",
    client: { x: e.clientX, y: e.clientY },
    view: { ...view },
    moved: false,
    click,
  };
  svg.classList.add("panning");
  svg.setPointerCapture(e.pointerId);
}
const drawLayer = () => $("#L-draw");
svg.addEventListener("pointerdown", (e) => {
  if (e.button === 1 || (e.button === 0 && spaceDown)) return startPan(e);
  if (e.button !== 0) return;
  const at = toChart(e);
  const resize = e.target.closest("[data-resize]");
  const hit = e.target.closest("[data-k]");
  const key = hit?.dataset.k;
  const kind = key?.[0];
  const capture = () => svg.setPointerCapture(e.pointerId);
  if (picking) {
    if (kind === "p") setFrom(Number(key.slice(2)));
    return;
  }
  const startMove = (keys) => {
    const start = new Map(keys.map((k) => [k, { x: itemOf(k).x, y: itemOf(k).y }]));
    drag = { type: "move", at, start, snap: JSON.stringify(cur), moved: false };
    capture();
  };
  const pick = (k) => {
    if (e.shiftKey || e.metaKey) {
      if (sel.has(k)) sel.delete(k);
      else sel.add(k);
    } else if (!sel.has(k)) sel = new Set([k]);
  };
  if (tool === "select") {
    if (kind === "p") {
      pick(key);
      return startMove([...sel].filter((k) => k[0] !== "i"));
    }
    if (kind === "b") {
      const k = owners().blobRegion[Number(key.slice(2))];
      // A selected island moves when dragged; one not selected yet is chosen by a click.
      if (sel.has(`i:${k}`)) {
        drag = { type: "island", at, items: islandItems(k), snap: JSON.stringify(cur) };
        return capture();
      }
      return startPan(e, () => select(`i:${k}`));
    }
    if (e.shiftKey) {
      drag = { type: "box", at, moved: false };
      return capture();
    }
    return startPan(e, () => {
      sel = new Set();
      render();
    });
  }
  if (tool === "land") {
    if (resize) {
      const n = Number(resize.dataset.resize);
      drag = { type: "resize", n, at, snap: JSON.stringify(cur), start: { ...cur.chart.blobs[n] } };
      return capture();
    }
    if (kind === "b") {
      if (e.altKey) return removeItems([key]);
      pick(key);
      return startMove([...sel].filter((k) => k[0] === "b"));
    }
    drag = { type: "draw", at, moved: false };
    return capture();
  }
  if (tool === "island") {
    drag = { type: "draw", at, moved: false };
    return capture();
  }
  if (tool === "mark") {
    if (kind === "m") {
      if (e.altKey) return removeItems([key]);
      pick(key);
      return startMove([...sel].filter((k) => k[0] === "m"));
    }
    return startPan(e, () => {
      const k = cur.chart.marks.length;
      const isl = islandAt(at.x, at.y);
      mutate(() => {
        cur.chart.marks.push({
          x: snap(at.x),
          y: snap(at.y),
          sprite: stamp,
          pact: isl === pactIsland(),
        });
        sel = new Set([`m:${k}`]);
      });
    });
  }
  if (tool === "route") {
    if (kind !== "p") return startPan(e);
    drag = { type: "route", a: Number(key.slice(2)), at };
    return capture();
  }
  if (tool === "perk") return startPan(e, () => addPerkAt(at));
  if (tool === "shape")
    return startPan(e, () => {
      gen.at = { x: snap(at.x), y: snap(at.y) };
      render();
    });
  if (tool === "scatter")
    return startPan(e, () => {
      if (kind === "b" || kind === "p")
        sel = new Set([
          `i:${kind === "b" ? owners().blobRegion[Number(key.slice(2))] : regionOf(Number(key.slice(2)))}`,
        ]);
      render();
    });
});
svg.addEventListener("pointermove", (e) => {
  if (!drag) return;
  if (drag.type === "pan") {
    const m = svg.getScreenCTM();
    const dx = e.clientX - drag.client.x;
    const dy = e.clientY - drag.client.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    view.x = drag.view.x - dx / m.a;
    view.y = drag.view.y - dy / m.d;
    drag.moved = true;
    queueView();
    return;
  }
  const at = toChart(e);
  const dx = snap(at.x - drag.at.x);
  const dy = snap(at.y - drag.at.y);
  if (!drag.moved && Math.abs(at.x - drag.at.x) + Math.abs(at.y - drag.at.y) < 3) return;
  drag.moved = true;
  if (drag.type === "move") {
    for (const [k, p] of drag.start) Object.assign(itemOf(k), { x: p.x + dx, y: p.y + dy });
    moveDom(drag.start.keys());
  } else if (drag.type === "island") {
    for (const it of drag.items) Object.assign(it.o, { x: it.x + dx, y: it.y + dy });
    queueRender();
  } else if (drag.type === "resize") {
    const b = cur.chart.blobs[drag.n];
    b.w = Math.max(4, Math.min(255, drag.start.w + dx * 2));
    b.h = Math.max(4, Math.min(255, drag.start.h + dy * 2));
    queueRender();
  } else if (drag.type === "box" || drag.type === "draw") {
    const x0 = Math.min(at.x, drag.at.x);
    const y0 = Math.min(at.y, drag.at.y);
    drawLayer().innerHTML = `<rect class="${drag.type === "box" ? "selbox" : "drawbox"}" x="${x0}" y="${y0}" width="${Math.abs(at.x - drag.at.x)}" height="${Math.abs(at.y - drag.at.y)}"/>`;
    drag.to = at;
  } else if (drag.type === "route") {
    const a = cur.chart.perks[drag.a];
    drawLayer().innerHTML = `<line class="drawline" x1="${a.x}" y1="${a.y}" x2="${at.x}" y2="${at.y}"/>`;
  }
});
svg.addEventListener("pointerup", (e) => {
  if (!drag) return;
  const d = drag;
  drag = null;
  svg.classList.remove("panning");
  drawLayer().innerHTML = "";
  if (d.type === "pan") {
    if (!d.moved && d.click) d.click();
    return;
  }
  if (d.type === "box" && d.to) {
    const x0 = Math.min(d.at.x, d.to.x);
    const x1 = Math.max(d.at.x, d.to.x);
    const y0 = Math.min(d.at.y, d.to.y);
    const y1 = Math.max(d.at.y, d.to.y);
    sel = new Set();
    cur.chart.perks.forEach(
      (p, i) =>
        !isRetired(i) && p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && sel.add(`p:${i}`),
    );
    return render();
  }
  if (d.type === "draw") {
    const to = d.to ?? d.at;
    const w = Math.abs(to.x - d.at.x);
    const h = Math.abs(to.y - d.at.y);
    const cx = (to.x + d.at.x) / 2;
    const cy = (to.y + d.at.y) / 2;
    if (tool === "island") {
      if (w < 24 || h < 24) return render();
      return createIsland(tiles(cx, cy, snap(w), snap(h)), gen.style, { x: cx, y: cy });
    }
    if (w < 8 || h < 8) {
      sel = new Set();
      return render();
    }
    // A piece of the island it's drawn on (or the selected one), in its style.
    const k = selIsland() ?? islandAt(cx, cy);
    const n = cur.chart.blobs.length;
    return mutate(() => {
      for (const b of tiles(cx, cy, snap(w), snap(h), 255))
        cur.chart.blobs.push({ ...b, style: islandStyle(k), pact: k === pactIsland() });
      sel = new Set([`b:${n}`]);
    });
  }
  if (d.type === "route") {
    const b = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-perk]");
    const to = b ? Number(b.dataset.perk) : -1;
    if (to < 0 || to === d.a || to === ROOT) return render();
    return mutate(() => {
      cur.chart.perks[to].from = d.a;
      sel = new Set([`p:${to}`]);
    });
  }
  if ((d.type === "move" || d.type === "resize" || d.type === "island") && d.moved) {
    undo.push(d.snap);
    redo = [];
    lastKey = null;
    return changed();
  }
  render();
});
svg.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const at = toChart(e);
    const f = Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
    const w = Math.min(8000, Math.max(120, view.w * f));
    const k = w / view.w;
    view = { x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k, w, h: view.h * k };
    queueView();
  },
  { passive: false },
);
function fit(points = cur.chart.perks.filter((_, i) => !isRetired(i))) {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const pad = 80;
  const x0 = Math.min(...xs) - pad;
  const y0 = Math.min(...ys) - pad;
  const x1 = Math.max(...xs) + pad;
  const y1 = Math.max(...ys) + pad;
  let w = x1 - x0;
  let h = y1 - y0;
  const aspect = svg.clientWidth / Math.max(1, svg.clientHeight);
  if (w / h > aspect) h = w / aspect;
  else w = h * aspect;
  view = { x: x0 - (w - (x1 - x0)) / 2, y: y0 - (h - (y1 - y0)) / 2, w, h };
}
function centreOn(p) {
  const w = Math.min(view.w, 900);
  const h = (view.h / view.w) * w;
  view = { x: p.x - w / 2, y: p.y - h / 2, w, h };
}
/** Takes land pieces and marks off the chart. */
function removeItems(keys) {
  const gone = { b: new Set(), m: new Set() };
  for (const k of keys) if (k[0] in gone) gone[k[0]].add(Number(k.slice(2)));
  if (!gone.b.size && !gone.m.size) return;
  mutate(() => {
    cur.chart.blobs = cur.chart.blobs.filter((_, i) => !gone.b.has(i));
    cur.chart.marks = cur.chart.marks.filter((_, i) => !gone.m.has(i));
    sel = new Set();
  });
}

// ---------------------------------------------------------------------------
// The island list, the budgets and the inspector.

let listKey = null;
let listOrig = null;
function renderList() {
  const q = $("#search").value.trim().toLowerCase();
  const onlyIssues = $("#only-issues").checked;
  const onlyChanged = $("#only-changed").checked;
  const open = selIsland();
  const key = `${q}${onlyIssues}${onlyChanged}${[...sel].join()}${issuesMemo.key}${ownersMemo.key?.length}${origJson() === listOrig ? "" : ((listOrig = origJson()), Math.random())}`;
  if (key === listKey) return;
  listKey = key;
  const c = cur.chart;
  const filtering = q || onlyIssues || onlyChanged;
  $("#island-list").innerHTML = c.regions
    .map((r, k) => {
      const [coast, land] = styleColours(islandStyle(k));
      const perks = islandPerks(k).filter((i) => {
        const p = c.perks[i];
        if (q && !`#${i} ${p.name} ${p.effect} ${r.name}`.toLowerCase().includes(q)) return false;
        if (onlyIssues && !issueLevels.get(`p:${i}`)) return false;
        if (onlyChanged && !perkChanged(p)) return false;
        return true;
      });
      if (filtering && !perks.length && !(q && r.name.toLowerCase().includes(q))) return "";
      const level = issueLevels.get(`i:${k}`);
      const rows =
        open === k || filtering
          ? `<ol>${perks
              .map((i) => {
                const p = c.perks[i];
                const lv = issueLevels.get(`p:${i}`);
                const ch = perkChanged(p);
                return `<li data-goto="p:${i}" class="${sel.has(`p:${i}`) ? "sel" : ""} ${ch ? "changed" : ""} ${origOf(p) ? "" : "new"}"><span class="kind ${i === ROOT ? "ROOT" : p.kind}"></span><span class="name">${esc(p.name)}</span>${lv ? `<span class="dot ${lv}"></span>` : ""}</li>`;
              })
              .join("")}</ol>`
          : "";
      return `<div class="island${sel.has(`i:${k}`) ? " sel" : ""}"><button data-goto="i:${k}"><span class="swatch" style="border-color:${coast};background:${land}"></span><b>${esc(r.name)}</b>${level ? `<span class="dot ${level}"></span>` : ""}<span class="n">${islandPerks(k).length}</span></button>${rows}</div>`;
    })
    .join("");
}
$("#island-list").addEventListener("click", (e) => {
  const a = e.target.closest("[data-goto]");
  if (a) select(a.dataset.goto, true);
});
$("#new-island").addEventListener("click", () => {
  gen.target = null;
  setTool("shape");
});

function renderBudgets() {
  const c = cur.chart;
  const used = Math.max(data.chart.perkBits, ...c.perks.map((p) => p.bit + 1));
  const bar = (n, max) =>
    `<span class="bar"><span style="width:${Math.min(100, (100 * n) / max)}%"></span></span>`;
  const delta = (n, was) =>
    n === was ? "" : ` <span class="muted">(${n > was ? "+" : ""}${n - was})</span>`;
  $("#budgets").innerHTML = [
    `<span title="Save bits: a perk's own, never given to another (PERK_BITS, RF_PERKS_MORE)">Save bits ${bar(used, data.chart.perkBitsMax)} <b>${used} / ${data.chart.perkBitsMax}</b></span>`,
    `<span title="Islands: the island list's rows">Islands ${bar(c.regions.length, data.chart.regionsMax)} <b>${c.regions.length} / ${data.chart.regionsMax}</b></span>`,
    `<span>Perks <b>${c.perks.length - data.chart.retiredPerks}</b>${delta(c.perks.length, orig.chart.perks.length)}</span>`,
    `<span title="Every piece is drawn each frame on a PSP">Land pieces <b>${c.blobs.length.toLocaleString("en-US")}</b>${delta(c.blobs.length, orig.chart.blobs.length)}</span>`,
    `<span>Marks <b>${c.marks.length.toLocaleString("en-US")}</b>${delta(c.marks.length, orig.chart.marks.length)}</span>`,
  ].join("");
}

function iconHtml(itemId) {
  const it = itemsById.get(itemId);
  if (!it) return '<span class="icon"></span>';
  const url = `/images/item-${it.icon}.png`;
  return `<span class="icon" style="background-image:url(${url});--mask:url(${url});--tint:${data.items.colors[it.color]}"></span>`;
}
const field = (label, html) =>
  `<label class="field"><span>${label}</span><span class="row">${html}</span></label>`;
const count = (s, max) =>
  `<span class="count ${s.length > max ? "over" : ""}">${s.length}/${max}</span>`;
const swatches = (current, attr, list = data.chart.styles.map((s) => s.name)) =>
  `<div class="swatches">${list
    .map((s) => {
      const [coast, land] = styleColours(s);
      return `<button class="swatch-btn${s === current ? " on" : ""}" ${attr}="${s}" title="${styleName(s)}" aria-label="${styleName(s)}" style="border-color:${coast};background:${land}"></button>`;
    })
    .join("")}</div>`;
const issueLabel = (key) => {
  const [t, n] = key.split(":");
  return t === "i"
    ? (cur.chart.regions[n]?.name ?? key)
    : `#${n} ${cur.chart.perks[n]?.name ?? ""}`;
};

/** An island's fog: with a gate and/or a perk to own it starts hidden, and lifts, for good, once both are met. */
function fogHtml(k) {
  const kinds = {
    G_NONE: "Never fogged",
    G_HR: "Hunter Rank reached",
    G_VILLAGE: "Village key quests (stars)",
    G_MILESTONE: "A milestone is counted",
  };
  const r = cur.chart.regions[k];
  const g = r.reveal;
  const perk = cur.chart.perks[r.perk];
  if (k === regionOf(ROOT)) return '<p class="muted">Holds the Guild Hall: never fogged.</p>';
  return (
    field(
      "Fog",
      `<select data-region="${k}" data-rf="kind">${Object.entries(kinds)
        .map(([v, l]) => `<option value="${v}" ${v === g.kind ? "selected" : ""}>${l}</option>`)
        .join("")}</select>`,
    ) +
    (g.kind !== "G_NONE"
      ? field(
          "Amount",
          `<input type="number" min="1" data-region="${k}" data-rf="n" value="${g.n}">`,
        )
      : "") +
    (g.kind === "G_MILESTONE"
      ? field(
          "Counts",
          `<select data-region="${k}" data-rf="counter">${data.chart.counters
            .map(
              (c) =>
                `<option value="${c}" ${c === g.what ? "selected" : ""}>${counterName(c)}</option>`,
            )
            .join("")}</select>`,
        ) +
        field(
          "Label",
          `<input type="text" data-region="${k}" data-rf="label" value="${esc(g.label ?? "")}" placeholder="what the chip says">`,
        )
      : "") +
    field(
      "Owns perk",
      `<input list="perk-names" data-region="${k}" data-rf="perk" value="${esc(perk ? `#${r.perk} ${perk.name}` : "")}" placeholder="none" style="flex:1">`,
    )
  );
}
function regionChange(t) {
  const k = Number(t.dataset.region);
  const r = cur.chart.regions[k];
  const g = r.reveal;
  const f = t.dataset.rf;
  if (f === "name") return render();
  if (f === "entry") {
    const id = parseId(t.value);
    return Number.isInteger(id) ? mutate(() => (r.entry = id)) : render();
  }
  if (f === "kind")
    return mutate(() => {
      g.kind = t.value;
      if (t.value === "G_NONE") Object.assign(g, { n: 0, what: 0, label: null });
      if (t.value === "G_HR" || t.value === "G_VILLAGE")
        Object.assign(g, { what: 0, label: null, n: g.n || 1 });
      if (t.value === "G_MILESTONE" && !String(g.what).startsWith("CT_"))
        Object.assign(g, { what: data.chart.counters[0], label: "Count", n: g.n || 1 });
    });
  if (f === "n") return mutate(() => (g.n = Math.max(1, Math.round(Number(t.value) || 1))));
  if (f === "counter") return mutate(() => (g.what = t.value));
  if (f === "label") return mutate(() => (g.label = t.value || null));
  if (f === "perk") {
    const id = t.value.trim() === "" ? -1 : parseId(t.value);
    return Number.isInteger(id) ? mutate(() => (r.perk = id)) : render();
  }
}

function generatorHtml() {
  const reshape = gen.target !== null;
  const sliders = [
    ["Width", "w", 80, 640, 8],
    ["Height", "h", 80, 640, 8],
    ["Lobes", "lobes", 1, 9, 1],
    ["Rugged", "rough", 0, 6, 1],
  ];
  return (
    `<h2 class="with-icon">${iconSvg(ICONS.dice)}${reshape ? `Reshape ${esc(cur.chart.regions[gen.target].name)}` : "New island"}</h2>` +
    sliders
      .map(
        ([label, k, min, max, step]) =>
          `<label class="slider">${label}<input type="range" min="${min}" max="${max}" step="${step}" value="${gen[k]}" data-gen="${k}"><b>${gen[k]}</b></label>`,
      )
      .join("") +
    `<div class="segmented shapes">${Object.entries(SHAPES)
      .map(
        ([k, [label]]) =>
          `<button class="${k === gen.shape ? "on" : ""}" data-gen-shape="${k}">${label}</button>`,
      )
      .join("")}</div>` +
    (reshape ? "" : swatches(gen.style, "data-gen-style")) +
    `<div class="actions">${iconBtn("reroll", "dice", "Reroll")}<span class="muted mono">#${gen.seed} · ${genPieces().length} pieces</span><span class="grow"></span><button id="apply-gen" class="primary">${reshape ? "Replace land" : "Add island"}</button></div>` +
    `<p class="muted">${reshape ? "Its perks stay; its land is drawn anew round them." : "Click the sea to place it."}</p>`
  );
}
function decorateHtml() {
  const k = decoIsland();
  if (k === null)
    return `<h2 class="with-icon">${iconSvg(ICONS.brush)}Decorate</h2><p class="muted">Click an island.</p>`;
  const add = scatter(k);
  const st = islandStyle(k);
  return (
    `<h2 class="with-icon">${iconSvg(ICONS.brush)}Decorate ${esc(cur.chart.regions[k].name)}</h2>` +
    DECO_KINDS.map(
      ([key, label, sprite]) =>
        `<label class="slider"><span class="with-mark"><svg viewBox="-8 -8 16 16">${marksSvg([{ x: 0, y: 0, sprite: sprite(st, 1) }])}</svg>${label}</span><input type="range" min="0" max="24" value="${deco[key]}" data-deco="${key}"><b>${deco[key]}</b></label>`,
    ).join("") +
    `<label class="check"><input type="checkbox" data-deco="waves" ${deco.waves ? "checked" : ""}> Waves round the coast</label>` +
    `<div class="actions">${iconBtn("reroll", "dice", "Reroll")}<span class="muted">${add.length} marks, ${decorGone(k).length} replaced</span><span class="grow"></span><button id="apply-deco" class="primary">Apply</button></div>`
  );
}
function stampHtml() {
  const sprites = data.chart.sprites.filter(
    (s) => !/^M_G[0-9A-Z]+$|^M_GSLASH$|^M_GQ$/.test(s.name),
  );
  return `<h3>Stamp</h3><div class="stamps">${sprites
    .map(
      (s) =>
        `<button class="stamp${s.name === stamp ? " on" : ""}" data-stamp="${s.name}" title="${s.name.slice(2).toLowerCase().replace(/_/g, " ")}"><svg viewBox="${-s.r - 2} ${-s.r - 2} ${2 * s.r + 4} ${2 * s.r + 4}">${marksSvg([{ x: 0, y: 0, sprite: s.name }])}</svg></button>`,
    )
    .join("")}</div>`;
}
function islandHtml(k) {
  const c = cur.chart;
  const r = c.regions[k];
  const st = islandStyle(k);
  const [coast, land] = styleColours(st);
  const why = islandDeleteBlock(k);
  const fixed = k === regionOf(ROOT) ? "Root" : k === pactIsland() ? "Pact" : null;
  const perks = islandPerks(k);
  const mine = currentIssues().filter(
    (x) => x.key === `i:${k}` || (x.key[0] === "p" && perks.includes(Number(x.key.slice(2)))),
  );
  const entry = c.perks[r.entry];
  return (
    `<h2 class="with-icon"><span class="swatch big" style="border-color:${coast};background:${land}"></span>${esc(r.name)}</h2>` +
    `<p class="muted">${perks.length} perks · ${islandBlobs(k).length} pieces of land · ${islandMarks(k).length} marks</p>` +
    (mine.length
      ? `<ul class="issues">${mine
          .slice(0, 12)
          .map(
            (x) =>
              `<li class="${x.level}">${x.key[0] === "p" ? `<a data-goto="${x.key}">${esc(issueLabel(x.key))}</a>: ` : ""}${esc(x.msg)}</li>`,
          )
          .join("")}</ul>`
      : "") +
    field(
      "Name",
      `<input type="text" data-region="${k}" data-rf="name" value="${esc(r.name)}" style="flex:1">`,
    ) +
    field(
      '<span title="The perk the island list goes to">Entry</span>',
      `<input list="perk-names" data-region="${k}" data-rf="entry" value="${esc(entry ? `#${r.entry} ${entry.name}` : "")}" style="flex:1">`,
    ) +
    `<div class="field"><span title="${islandStyles(k).size > 1 ? "Its land has several styles: one picked here is all of its land's" : "Its land's style"}">Land${islandStyles(k).size > 1 ? " (mixed)" : ""}</span>${swatches(islandStyles(k).size > 1 ? null : st, "data-island-style")}</div>` +
    fogHtml(k) +
    `<div class="actions">` +
    iconBtn("island-perk", "plus", "New perk here") +
    iconBtn("island-copy", "copy", "Duplicate island", "", fixed ? "disabled" : "") +
    iconBtn("island-arrange", "arrange", "Arrange perks as a tree") +
    iconBtn("island-reshape", "dice", "Reshape: new random land (G)") +
    iconBtn("island-decorate", "brush", "Scatter marks and waves (D)") +
    iconBtn("island-fit", "fit", "Fit land to perks") +
    '<span class="grow"></span>' +
    (fixed
      ? `<span class="locked" title="${esc(why ?? "")}">${iconSvg(ICONS.lock)}${fixed}</span>`
      : iconBtn(
          "island-delete",
          "trash",
          why ? `Can't be deleted: ${why}` : "Delete island and its perks",
          "danger",
          why ? "disabled" : "",
        )) +
    "</div>"
  );
}
function issuesHtml(issues) {
  const errors = issues.filter((i) => i.level === "error").length;
  const warns = issues.length - errors;
  return (
    `<h2>Issues</h2><p class="muted">${errors} errors, ${warns} warnings</p>` +
    `<ul class="issues">${issues
      .slice(0, 80)
      .map(
        (i) =>
          `<li class="${i.level}"><a data-goto="${i.key}">${esc(issueLabel(i.key))}</a>: ${esc(i.msg)}</li>`,
      )
      .join("")}</ul>`
  );
}
function renderInspector(issues) {
  const el = $("#inspector");
  if (tool === "shape") return (el.innerHTML = generatorHtml());
  if (tool === "scatter") return (el.innerHTML = decorateHtml());
  const keys = [...sel];
  const perkKeys = keys.filter((k) => k.startsWith("p:"));
  const stampPanel = tool === "mark" ? stampHtml() : "";
  if (sel.size === 0) return (el.innerHTML = stampPanel + issuesHtml(issues));
  if (sel.size === 1) {
    const [t, n] = keys[0].split(":");
    if (t === "i") return (el.innerHTML = islandHtml(Number(n)));
    if (t === "b") {
      const b = cur.chart.blobs[n];
      const k = owners().blobRegion[n];
      return (el.innerHTML =
        `<h2>Land</h2><p class="muted">A piece of <a class="links" data-goto="i:${k}">${esc(cur.chart.regions[k]?.name ?? "?")}</a>${b.pact ? ", drawn only with the Hunter's Pact on" : ""}.</p>` +
        ["x", "y", "w", "h"]
          .map((f) =>
            field(
              f,
              `<input type="number" data-blob-f="${f}" value="${b[f]}" ${f === "w" || f === "h" ? 'min="1" max="255"' : ""}>`,
            ),
          )
          .join("") +
        `<div class="field"><span>Style</span>${swatches(b.style, "data-blob-style")}</div>` +
        `<div class="actions"><span class="grow"></span>${iconBtn("remove-items", "trash", "Delete (Delete)", "danger")}</div>`);
    }
    if (t === "m") {
      const m = cur.chart.marks[n];
      return (el.innerHTML =
        `<h2>Mark</h2>` +
        field("x", `<input type="number" data-mark-f="x" value="${m.x}">`) +
        field("y", `<input type="number" data-mark-f="y" value="${m.y}">`) +
        field(
          "Sprite",
          `<select data-mark-f="sprite">${data.chart.sprites.map((s) => `<option ${s.name === m.sprite ? "selected" : ""}>${s.name}</option>`).join("")}</select>`,
        ) +
        `<div class="actions"><span class="grow"></span>${iconBtn("remove-items", "trash", "Delete (Delete)", "danger")}</div>` +
        stampPanel);
    }
  }
  if (sel.size > 1 || !perkKeys.length) {
    const counts = { p: 0, b: 0, m: 0, i: 0 };
    for (const k of sel) counts[k[0]]++;
    el.innerHTML =
      `<h2>${sel.size} selected</h2><p class="muted">${counts.p} perks, ${counts.b} land, ${counts.m} marks.</p>` +
      (counts.b || counts.m
        ? `<div class="actions"><span class="grow"></span>${iconBtn("remove-items", "trash", "Delete the land and marks (Delete)", "danger")}</div>`
        : "") +
      (counts.p
        ? `<h3>Perks</h3><p class="links">${perkKeys.map((k) => `<a data-goto="${k}">${esc(cur.chart.perks[k.slice(2)].name)}</a>`).join(" ")}</p>`
        : "") +
      (counts.p > 1
        ? `<h3>Set for all ${counts.p} perks</h3>` +
          field(
            "Cost ×",
            '<input type="number" id="bulk-scale" value="1" step="0.05" min="0"><button id="bulk-scale-go">Scale costs</button>',
          )
        : "") +
      stampPanel;
    return;
  }
  const i = Number(perkKeys[0].slice(2));
  el.innerHTML = perkHtml(i, issues);
}
function perkHtml(i, issues) {
  const p = cur.chart.perks[i];
  const o = origOf(p);
  const c = SEAL_COLOURS[i === ROOT ? "ROOT" : p.kind];
  const maxName = Math.max(...orig.chart.perks.map((q) => q.name.length));
  const maxEffect = Math.max(...orig.chart.perks.map((q) => q.effect.length));
  const children = cur.chart.perks
    .map((q, k) => [q, k])
    .filter(([q, k]) => q.from === i && k !== ROOT);
  const mine = issues.filter((x) => x.key === `p:${i}`);
  const why = deleteBlock(i);
  const gate = (g, k) => {
    let html = `<select data-gate="${k}" data-gate-f="kind">${Object.entries(GATES)
      .map(([v, l]) => `<option value="${v}" ${v === g.kind ? "selected" : ""}>${l}</option>`)
      .join("")}</select>`;
    if (g.kind !== "G_NONE")
      html += field(
        "Amount",
        `<input type="number" min="0" data-gate="${k}" data-gate-f="n" value="${g.n}">`,
      );
    if (g.kind === "G_DEPOSIT")
      html += field(
        "Item",
        `${iconHtml(g.what)}<input list="items" data-gate="${k}" data-gate-f="item" value="${esc(itemsById.has(g.what) ? `${itemName(g.what)} #${g.what}` : "")}" placeholder="Find an item">`,
      );
    if (g.kind === "G_MILESTONE") {
      html += field(
        "Counts",
        `<select data-gate="${k}" data-gate-f="counter">${data.chart.counters
          .map(
            (c2, ci) =>
              `<option value="${c2}" ${c2 === g.what ? "selected" : ""}>${counterName(c2)} (board ${data.chart.boardCounters[ci]})</option>`,
          )
          .join("")}</select>`,
      );
    }
    if (g.kind === "G_DEPOSIT" || g.kind === "G_MILESTONE")
      html += field(
        "Label",
        `<input type="text" data-gate="${k}" data-gate-f="label" value="${esc(g.label ?? "")}" placeholder="what the chip says">`,
      );
    return `<div class="gate">${html}</div>`;
  };
  return (
    `<h2 class="with-icon"><svg viewBox="-12 -12 24 24" class="seal-icon"><path d="${octagon(22)}" fill="${c.rim}"/><path d="${octagon(18)}" fill="${c.face}"/></svg>${esc(p.name) || "<i>no name</i>"}</h2>` +
    `<p class="muted">${i === ROOT ? "The root" : KINDS[p.kind]} · <a class="links" data-goto="i:${regionOf(i)}">${esc(cur.chart.regions[regionOf(i)]?.name ?? "?")}</a> · save bit ${p.bit}${isPact(i) ? " · Pact" : ""}${isUncharted(i) ? " · Uncharted" : ""}${!o ? ' · <span class="wax">new</span>' : perkChanged(p) ? ' · <span class="wax">changed</span>' : ""}</p>` +
    (mine.length
      ? `<ul class="issues">${mine.map((x) => `<li class="${x.level}">${esc(x.msg)}</li>`).join("")}</ul>`
      : "") +
    field(
      "Name",
      `<input type="text" data-f="name" value="${esc(p.name)}" style="flex:1">${count(p.name, maxName)}`,
    ) +
    `<label class="field"><span>Effect</span><span><textarea data-f="effect" rows="2">${esc(p.effect)}</textarea>${count(p.effect, maxEffect)}</span></label>` +
    field(
      "Icon",
      `${iconHtml(p.icon)}<input list="items" data-f="icon" value="${esc(itemsById.has(p.icon) ? `${itemName(p.icon)} #${p.icon}` : `#${p.icon}`)}" style="flex:1">`,
    ) +
    field(
      "Kind",
      `<select data-f="kind">${Object.entries(KINDS)
        .map(([v, l]) => `<option value="${v}" ${v === p.kind ? "selected" : ""}>${l}</option>`)
        .join("")}</select>`,
    ) +
    field(
      "Cost",
      `<input type="number" min="0" step="50" data-f="cost" value="${p.cost}"> GP${o && o.cost !== p.cost ? ` <span class="muted">(was ${o.cost})</span>` : ""}`,
    ) +
    field(
      "Flags",
      `<label><input type="checkbox" data-f="secret" ${p.secret ? "checked" : ""}> Secret</label>`,
    ) +
    (i === ROOT
      ? ""
      : field(
          "From",
          `<input list="perk-names" data-f="from" value="${esc(cur.chart.perks[p.from] ? `#${p.from} ${cur.chart.perks[p.from].name}` : `#${p.from}`)}" style="flex:1">${iconBtn("pick-from", "pick", "Click the perk on the chart", "small")}`,
        )) +
    field(
      "Island",
      `<select data-f="region">${cur.chart.regions.map((r, k) => `<option value="${k}" ${k === regionOf(i) ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select>`,
    ) +
    (children.length
      ? `<p class="links muted">Leads to: ${children.map(([q, k]) => `<a data-goto="p:${k}">${esc(q.name)}</a>`).join("")}</p>`
      : "") +
    field(
      "x, y",
      `<input type="number" data-f="x" value="${p.x}"><input type="number" data-f="y" value="${p.y}">`,
    ) +
    "<h3>Gates</h3>" +
    p.gates.map(gate).join("") +
    `<div class="actions">${iconBtn("add-perk-here", "plus", "New perk from here (A)")}${o && perkChanged(p) ? iconBtn("reset-perk", "reset", "Reset this perk") : ""}<span class="grow"></span>${iconBtn("delete-perk", "trash", why ? `Can't be deleted: ${why}` : "Delete perk (Delete)", "danger", why ? "disabled" : "")}</div>` +
    (why
      ? `<p class="muted">Can't be deleted: ${esc(why)}</p>`
      : children.length
        ? `<p class="muted">Deleted, what links from it links from ${esc(cur.chart.perks[p.from]?.name ?? "?")}.</p>`
        : "")
  );
}

/** Why perk `i` can't be deleted, or null. */
function deleteBlock(i) {
  const c = cur.chart;
  if (i === ROOT) return "the Guild Hall is where every route starts.";
  if (isPact(i))
    return "the Hunter's Pact's perks are known by their place on its island (rf_pact_perks).";
  if (isUncharted(i)) return "the uncharted perks are known by their place (uncharted_perks).";
  if (isRetired(i)) return "a retired place, kept for old saves (RETIRED_FIRST).";
  if (c.areaSurveys?.includes(i))
    return "the area Charts count it as a Survey perk (area_surveys in perks-chart.h).";
  const fog = c.regions.find((r) => r.perk === i);
  if (fog) return `${fog.name}'s fog lifts once it's owned: change that on its island first.`;
  const entry = c.regions.find((r) => r.entry === i);
  if (entry && !c.perks.some((_, k) => k !== i && c.perkRegion[k] === c.perkRegion[i]))
    return `it's the last perk of ${entry.name}: delete the island instead.`;
  return null;
}
/** Deletes perk `i`: what links from it links from its own `from`, and every index past it moves down. */
function deletePerk(i) {
  if (deleteBlock(i)) return;
  const c = cur.chart;
  const gone = c.perks[i];
  mutate(() => {
    for (const r of c.regions) {
      if (r.entry !== i) continue;
      // The island list goes to another perk of the region: the one it links from, if there, else
      // one that links from it, else the first.
      const same = (k) => k !== i && c.perkRegion[k] === c.perkRegion[i];
      const child = c.perks.findIndex((q, k) => same(k) && q.from === i);
      r.entry = same(gone.from)
        ? gone.from
        : child >= 0
          ? child
          : c.perks.findIndex((_, k) => same(k));
    }
    removePerk(c, i);
    sel = new Set();
  });
}
/** A new perk linked from perk `from`, beside it, in its island, with the next unused save bit. */
function addPerk(from = ROOT) {
  const f = cur.chart.perks[from] ?? cur.chart.perks[ROOT];
  addPerkAt({ x: f.x + 40, y: f.y + 40 }, from);
}
/** A new perk at `at`: on the island there, linked from `from` or its nearest perk there. */
function addPerkAt(at, from = null) {
  const c = cur.chart;
  if (nextBit() < 0) return NO_BITS();
  const k = from !== null ? regionOf(from) : islandAt(at.x, at.y);
  if (from === null) {
    let bd = Infinity;
    from = ROOT;
    c.perks.forEach((p, q) => {
      if (regionOf(q) !== k || isRetired(q) || isUncharted(q)) return;
      const d = (p.x - at.x) ** 2 + (p.y - at.y) ** 2;
      if (d < bd) ((bd = d), (from = q));
    });
  }
  const f = c.perks[from];
  const i = c.perks.length;
  mutate(() => {
    c.perks.push(
      newPerk(
        {
          x: snap(at.x),
          y: snap(at.y),
          from,
          cost: from === ROOT ? 500 : Math.max(50, f.cost),
        },
        f,
      ),
    );
    c.perkRegion.push(k);
    sel = new Set([`p:${i}`]);
  });
}

function setFrom(f) {
  const i = Number([...sel][0].slice(2));
  picking = false;
  $("#pick-banner").hidden = true;
  if (f === i) return render();
  mutate(() => (cur.chart.perks[i].from = f));
}
const parseId = (s) => {
  const m = /#(\d+)\s*/.exec(s);
  return m ? Number(m[1]) : NaN;
};

$("#inspector").addEventListener("input", (e) => {
  const t = e.target;
  if (t.dataset.gen) {
    gen[t.dataset.gen] = Number(t.value);
    t.nextElementSibling.textContent = t.value;
    return queueRender();
  }
  if (t.dataset.deco && t.type === "range") {
    deco[t.dataset.deco] = Number(t.value);
    t.nextElementSibling.textContent = t.value;
    return queueRender();
  }
  if (t.dataset.rf === "name") {
    const k = Number(t.dataset.region);
    return mutate(() => (cur.chart.regions[k].name = t.value), `r:${k}:name`, {
      inspector: false,
    });
  }
  const i = Number([...sel][0]?.slice(2));
  if (t.dataset.f && ["name", "effect"].includes(t.dataset.f)) {
    mutate(() => (cur.chart.perks[i][t.dataset.f] = t.value), `p:${i}:${t.dataset.f}`, {
      inspector: false,
    });
    const max = Math.max(...orig.chart.perks.map((q) => q[t.dataset.f].length));
    const c = t.parentElement.querySelector(".count");
    if (c) {
      c.textContent = `${t.value.length}/${max}`;
      c.classList.toggle("over", t.value.length > max);
    }
  } else if (t.dataset.gateF === "label") {
    mutate(
      () => (cur.chart.perks[i].gates[t.dataset.gate].label = t.value || null),
      `p:${i}:g${t.dataset.gate}l`,
      {
        inspector: false,
      },
    );
  }
});
$("#inspector").addEventListener("change", (e) => {
  const t = e.target;
  if (t.dataset.gen || (t.dataset.deco && t.type === "range")) return render();
  if (t.dataset.deco === "waves") {
    deco.waves = t.checked;
    return render();
  }
  if (t.dataset.region !== undefined) return regionChange(t);
  const [kind, n] = ([...sel][0] ?? "").split(":");
  const i = Number(n);
  if (t.id === "bulk-scale") return;
  if (kind === "b" && t.dataset.blobF)
    return mutate(() => {
      const v = Math.round(Number(t.value) || 0);
      cur.chart.blobs[i][t.dataset.blobF] =
        t.dataset.blobF === "w" || t.dataset.blobF === "h" ? Math.max(1, Math.min(255, v)) : v;
    });
  if (kind === "m" && t.dataset.markF)
    return mutate(
      () =>
        (cur.chart.marks[i][t.dataset.markF] =
          t.dataset.markF === "sprite" ? t.value : Math.round(Number(t.value) || 0)),
    );
  if (kind !== "p") return;
  const p = cur.chart.perks[i];
  const f = t.dataset.f;
  if (f === "name" || f === "effect") return render();
  if (f === "secret") return mutate(() => (p[f] = t.checked ? 1 : 0));
  if (f === "kind") return mutate(() => (p.kind = t.value));
  if (f === "region") return mutate(() => (cur.chart.perkRegion[i] = Number(t.value)));
  if (f === "cost" || f === "x" || f === "y")
    return mutate(() => (p[f] = Math.round(Number(t.value) || 0)));
  if (f === "icon") {
    const id = parseId(t.value);
    return Number.isInteger(id) ? mutate(() => (p.icon = id)) : render();
  }
  if (f === "from") {
    const id = parseId(t.value);
    return Number.isInteger(id) ? mutate(() => (p.from = id)) : render();
  }
  const k = t.dataset.gate;
  if (k === undefined) return;
  const g = p.gates[k];
  const gf = t.dataset.gateF;
  if (gf === "kind") {
    return mutate(() => {
      g.kind = t.value;
      if (t.value === "G_NONE") Object.assign(g, { n: 0, what: 0, label: null });
      if (t.value === "G_HR" || t.value === "G_VILLAGE")
        Object.assign(g, { what: 0, label: null, n: g.n || 1 });
      if (t.value === "G_MILESTONE" && !String(g.what).startsWith("CT_"))
        Object.assign(g, { what: data.chart.counters[0], label: "Count" });
      if (t.value === "G_DEPOSIT") Object.assign(g, { what: 0, label: null, n: g.n || 1 });
    });
  }
  if (gf === "n") return mutate(() => (g.n = Math.max(0, Math.round(Number(t.value) || 0))));
  if (gf === "counter") return mutate(() => (g.what = t.value));
  if (gf === "item") {
    const id = parseId(t.value);
    return Number.isInteger(id)
      ? mutate(() => Object.assign(g, { what: id, label: g.label ?? itemName(id) }))
      : render();
  }
  if (gf === "label") return render();
});
$("#inspector").addEventListener("click", (e) => {
  const t = e.target.closest("button, a");
  if (!t) return;
  if (t.dataset.goto) return select(t.dataset.goto, true);
  const k = selIsland();
  const i = Number([...sel][0]?.slice(2));
  if (t.dataset.genShape) {
    gen.shape = t.dataset.genShape;
    return render();
  }
  if (t.dataset.genStyle) {
    gen.style = t.dataset.genStyle;
    return render();
  }
  if (t.dataset.stamp) {
    stamp = t.dataset.stamp;
    return render();
  }
  if (t.dataset.islandStyle) {
    const blobs = islandBlobs(k);
    return mutate(() => {
      for (const b of blobs) cur.chart.blobs[b].style = t.dataset.islandStyle;
    });
  }
  if (t.dataset.blobStyle) return mutate(() => (cur.chart.blobs[i].style = t.dataset.blobStyle));
  switch (t.id) {
    case "reroll":
      if (tool === "shape") gen.seed = nextSeed(gen.seed);
      else deco.seed = nextSeed(deco.seed);
      return render();
    case "apply-gen": {
      const pieces = genPieces();
      if (gen.target !== null) {
        const target = gen.target;
        gen.target = null;
        gen.seed = nextSeed(gen.seed);
        tool = "select";
        sel = new Set([`i:${target}`]);
        return setLand(target, pieces);
      }
      const at = genCentre();
      gen.seed = nextSeed(gen.seed);
      gen.at = null;
      return createIsland(pieces, gen.style, at);
    }
    case "apply-deco":
      return applyDecoration(decoIsland());
    case "island-perk": {
      const b = islandBox(k);
      return addPerkAt(b ? boxCentre(b) : cur.chart.perks[ROOT], cur.chart.regions[k].entry);
    }
    case "island-copy":
      return duplicateIsland(k);
    case "island-arrange":
      return arrangeIsland(k);
    case "island-reshape":
      gen.target = k;
      tool = "shape";
      return render();
    case "island-decorate":
      return setTool("scatter");
    case "island-fit":
      return fitLand(k);
    case "island-delete":
      return deleteIsland(k);
    case "remove-items":
      return removeItems([...sel]);
    case "pick-from":
      picking = true;
      $("#pick-banner").hidden = false;
      return render();
    case "reset-perk": {
      const o = origOf(cur.chart.perks[i]);
      if (!o) return;
      // Its `from` as it was, by save bit; where that perk's gone, the one it links from now.
      const from = indexOfBit(orig.chart.perks[o.from]?.bit);
      return mutate(
        () =>
          (cur.chart.perks[i] = {
            ...clone(o),
            from: i === ROOT ? o.from : from >= 0 ? from : cur.chart.perks[i].from,
          }),
      );
    }
    case "add-perk-here":
      return addPerk(i);
    case "delete-perk":
      return deletePerk(i);
    case "bulk-scale-go": {
      const f = Number($("#bulk-scale").value);
      if (!(f >= 0)) return;
      return mutate(() => {
        for (const key of sel) {
          if (!key.startsWith("p:")) continue;
          const p = cur.chart.perks[key.slice(2)];
          p.cost = Math.round((p.cost * f) / 50) * 50;
        }
      });
    }
  }
});
function select(key, centre = false) {
  sel = new Set([key]);
  if (tool === "shape" || (key[0] === "i" && tool !== "scatter")) tool = "select";
  if (centre) {
    if (key[0] === "i") {
      const b = islandBox(Number(key.slice(2)), 60);
      if (b)
        fit([
          { x: b.x0, y: b.y0 },
          { x: b.x1, y: b.y1 },
        ]);
    } else centreOn(itemOf(key));
  }
  render();
}
for (const id of ["#search", "#only-issues", "#only-changed"])
  $(id).addEventListener("input", () => render());
for (const box of document.querySelectorAll("[data-layer]")) {
  box.addEventListener("change", () => {
    layers[box.dataset.layer] = box.checked;
    render();
  });
}
for (const box of document.querySelectorAll("[data-opt]")) {
  box.addEventListener("change", () => {
    opts[box.dataset.opt] = box.checked;
    render();
  });
}
$("#fit").addEventListener("click", () => {
  fit();
  render();
});

// ---------------------------------------------------------------------------
// The Hunter's Pact.

const pactView = $("#pact-view");
const WEIGHTS = { 1: "Light", 2: "Medium", 3: "Heavy" };
const weightOf = (p) => (typeof p.weight === "number" ? p.weight : data.pact.jackpotWeight);
const isJackpot = (i) => i >= cur.pact.penalties.length - cur.pact.jackpots.length;
const SNEAKY = "NEEDS_SNEAK";
const MONSTER_NEEDS = ["NEEDS_LARGE", "NEEDS_CAPTURE", "NEEDS_ROAM", "NEEDS_BREAK"];
/** The groups a penalty keeps out of its window, as bars() in pact.c. */
function bars(i) {
  const p = cur.pact.penalties[i];
  const out = new Set([p.group]);
  if (p.id === "UNSEEN") out.add(0).add(1);
  if (p.id === "BREAK") out.add(0);
  return out;
}
/** Why two penalties never share a window, or "". */
function clash(i, j) {
  const P = cur.pact.penalties;
  const a = P[i];
  const b = P[j];
  if (i === j) return "self";
  if (isJackpot(i) && isJackpot(j)) return "self";
  if (isJackpot(i) || isJackpot(j)) {
    const [jp, other] = isJackpot(i) ? [i, j] : [j, i];
    const jk = cur.pact.jackpots[jp - (P.length - cur.pact.jackpots.length)];
    if (jk.leavesOut.includes(P[other].id)) return "leaves";
  }
  if (a.group === b.group) return "group";
  if (bars(i).has(b.group) || bars(j).has(a.group)) return "bars";
  const sneak = (p) => p.needs.includes(SNEAKY);
  const monster = (p) => p.needs.some((n) => MONSTER_NEEDS.includes(n));
  if ((sneak(a) && monster(b)) || (sneak(b) && monster(a))) return "quest";
  return "";
}
function wrapLines(text, cols) {
  const lines = [];
  let line = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (line && (line + " " + w).length > cols) {
      lines.push(line);
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  return lines;
}
function pactIssues() {
  const out = [];
  const cols = data.pact.cardColumns;
  cur.pact.penalties.forEach((p, i) => {
    if (p.id !== "BREAK" && !p.name.trim()) out.push({ i, msg: "No name." });
    const lines = wrapLines(p.name, cols);
    if (lines.length > 2)
      out.push({
        i,
        msg: `Takes ${lines.length} lines on the card; it has room for 2 of ${cols} columns.`,
      });
    if (p.group < 0 || p.group > 31) out.push({ i, msg: "Group must be 0 to 31 (a bit each)." });
    if (!isJackpot(i) && !(weightOf(p) >= 1 && weightOf(p) <= 3))
      out.push({ i, msg: "Weight must be 1 to 3." });
  });
  return out;
}

function renderPact() {
  const P = cur.pact.penalties;
  const issues = pactIssues();
  const groups = [...new Set(P.map((p) => p.group))].sort((a, b) => a - b);
  const card = (p, i) =>
    `<div class="pcard ${isJackpot(i) ? "jackpot" : `w${weightOf(p)}`} ${i === pactSel ? "sel" : ""}" draggable="true" data-pen="${i}"><span class="w">${isJackpot(i) ? "★" : weightOf(p)}</span>${esc(p.name || `(${p.id})`)}</div>`;
  const lanes =
    groups
      .map(
        (g) =>
          `<div class="lane" data-lane="${g}"><h4><span>Group ${g}</span><span>${P.filter((p) => p.group === g).length}</span></h4>${P.map((p, i) => (p.group === g ? card(p, i) : "")).join("")}</div>`,
      )
      .join("") + '<div class="lane new" data-lane="new">Drop here for a new group</div>';

  const needsFlags = (vals, i) =>
    `<div class="flags">${data.pact.needs
      .map(
        (n) =>
          `<span class="flag ${vals.includes(n.name) ? "on" : ""}" data-pen="${i}" data-need="${n.name}" title="${esc(n.comment)}">${n.name.slice(6).toLowerCase()}</span>`,
      )
      .join("")}</div>`;
  const rows = P.map((p, i) => {
    const lines = wrapLines(p.name, data.pact.cardColumns);
    const bad = issues.filter((x) => x.i === i);
    const changedRow = JSON.stringify(p) !== JSON.stringify(orig.pact.penalties[i]);
    return `<tr class="${i === pactSel ? "sel" : ""}" data-row="${i}">
      <td class="mono">${i}</td><td class="mono">${p.id}${changedRow ? ' <span style="color:var(--wax)">•</span>' : ""}</td>
      <td><input type="text" data-pen="${i}" data-pf="name" value="${esc(p.name)}" ${p.id === "BREAK" ? 'placeholder="named for its part"' : ""}>
        <span class="count ${lines.length > 2 ? "over" : ""}" title="${esc(lines.join(" / "))}">${lines.length} line${lines.length === 1 ? "" : "s"}</span>
        ${bad.map((x) => `<div class="bad">${esc(x.msg)}</div>`).join("")}</td>
      <td>${
        isJackpot(i)
          ? `<span class="muted">${esc(String(p.weight))}</span>`
          : `<select data-pen="${i}" data-pf="weight">${[1, 2, 3].map((w) => `<option value="${w}" ${w === p.weight ? "selected" : ""}>${w} ${WEIGHTS[w]}</option>`).join("")}</select>`
      }</td>
      <td><input type="number" min="0" max="31" data-pen="${i}" data-pf="group" value="${p.group}" style="width:4em"></td>
      <td>${needsFlags(p.needs, i)}</td></tr>`;
  }).join("");

  const first = P.length - cur.pact.jackpots.length;
  const jackRows = cur.pact.jackpots
    .map((j, k) => {
      const i = first + k;
      return `<tr><td>${esc(P[i].name)}</td>
        <td><input type="number" data-jack="${k}" data-jf="percent" value="${j.percent}"> ‰</td>
        <td><input type="number" data-jack="${k}" data-jf="amount" value="${j.amount}"> ×</td>
        <td><input type="number" data-jack="${k}" data-jf="piece" value="${j.piece}"> %</td>
        <td><div class="flags">${P.slice(0, first)
          .map(
            (p) =>
              `<span class="flag ${j.leavesOut.includes(p.id) ? "on" : ""}" data-jack="${k}" data-leave="${p.id}" title="${esc(p.name)}">${p.id.toLowerCase()}</span>`,
          )
          .join("")}</div></td></tr>`;
    })
    .join("");

  // The matrix: which pacts never meet in one window.
  const order = P.map((_, i) => i);
  const matrix = `<table class="matrix"><thead><tr><th></th>${order.map((i) => `<th data-col="${i}">${esc(P[i].id.toLowerCase())}</th>`).join("")}</tr></thead><tbody>${order
    .map(
      (i) =>
        `<tr data-mrow="${i}"><th>${esc(P[i].id.toLowerCase())}</th>${order
          .map((j) => {
            const c = clash(i, j);
            const jack = isJackpot(i) !== isJackpot(j);
            const reason = {
              group: "Same group: never in one window",
              bars: "Kept out by bars() (Unseen, Break)",
              quest: "Never on the same quest (needs)",
              leaves: "The jackpot leaves it out",
              self: "",
              "": "Can share a window",
            }[c];
            return `<td class="${c} ${jack ? "click" : ""}" data-mi="${i}" data-mj="${j}" title="${esc(`${P[i].id} × ${P[j].id}: ${reason}${jack ? " (click to toggle)" : ""}`)}"></td>`;
          })
          .join("")}</tr>`,
    )
    .join("")}</tbody></table>`;

  const T = cur.pact.tables;
  const numGrid = (name, rowLabels, colLabels) => {
    const v = T[name];
    const rowsV = Array.isArray(v[0]) ? v : [v];
    return `<table class="grid"><tr><th></th>${colLabels.map((c) => `<th>${c}</th>`).join("")}</tr>${rowsV
      .map(
        (r, ri) =>
          `<tr><th>${rowLabels[ri]}</th>${r
            .map(
              (x, ci) =>
                `<td><input type="number" data-table="${name}" data-r="${Array.isArray(v[0]) ? ri : -1}" data-c="${ci}" value="${x}"></td>`,
            )
            .join("")}</tr>`,
      )
      .join("")}</table>`;
  };

  pactView.innerHTML = `
    <h2>Groups</h2>
    <p class="lede">An offer draws one pact per group, so pacts in one lane never share a window. Drag a card to another lane to move it; the bar on its left is its weight (green light, gold medium, red heavy, purple jackpot). Click a card to find it in the table.</p>
    <div class="lanes">${lanes}</div>
    <h2>Odds, from the code</h2>
    <div id="odds">${oddsHtml()}</div>
    <h2>Pacts</h2>
    <p class="lede">The penalty table in <span class="mono">blob/pact.c</span>, in enum order (the order is the code's: it can't change here). A card prints the name in two lines of ${data.pact.cardColumns} columns. Needs: what a quest must have for the pact to be offered (hover a chip for its meaning).</p>
    <table class="grid"><tr><th>#</th><th>Id</th><th>Name</th><th>Weight</th><th>Group</th><th>Needs</th></tr>${rows}</table>
    <h2>Jackpots</h2>
    <p class="lede">Zenny is a percent of the rank's pay for the quest's stars (rank_pay; 1000 is ten times); the amount is how many times a heavy pact's amount of its rare item; piece is how often it pays a piece one or two rarities above the quest's stars instead. Leaves out: pacts a window with this jackpot never offers beside it.</p>
    <table class="grid"><tr><th>Jackpot</th><th>Zenny</th><th>Amount</th><th>Piece</th><th>Leaves out</th></tr>${jackRows}</table>
    <h2>Who meets whom</h2>
    <p class="lede">Each cell is a pair of pacts. Click a jackpot's cell to toggle whether it leaves that pact out.</p>
    <div class="legend"><span><i style="background:var(--faded)"></i>same group</span><span><i style="background:#b89870"></i>kept out by bars()</span><span><i style="background:repeating-linear-gradient(45deg,#d9c49a 0 3px,transparent 3px 6px)"></i>never the same quest</span><span><i style="background:#6a3a9a"></i>jackpot leaves out</span><span><i></i>can meet</span></div>
    ${matrix}
    <h2>Rewards and odds</h2>
    <p class="lede">Zenny: a percent of the rank's pay for the quest's stars (rank_pay), by weight; a quest of no rank (Training School, Treasure Hunting, Subjugation, Challenge) pays a share of its own. Pieces: heavy pacts in 100 that pay a piece of equipment (no other does, jackpots aside), without and with the Armory perk.</p>
    <h3>bonus_percent (by weight)</h3>${numGrid("bonus_percent", [""], ["0", "1", "2", "3"])}
    <h3>rank_pay (by stars)</h3>${numGrid(
      "rank_pay",
      ["Low", "High", "G"],
      Array.from({ length: 12 }, (_, i) => `${i}★`),
    )}
    <h3>piece_percent</h3>${numGrid("piece_percent", [""], ["Without Armory", "With Armory"])}
    <h3>Tuning</h3>
    <table class="grid">${cur.pact.tuning
      .map(
        (d, k) =>
          `<tr><th class="mono">${d.name}</th><td><input type="number" data-tune="${k}" value="${d.value}"></td><td class="muted">${esc(d.comment)}</td></tr>`,
      )
      .join("")}</table>`;
}

pactView.addEventListener("input", (e) => {
  const t = e.target;
  if (t.dataset.pf === "name") {
    mutate(() => (cur.pact.penalties[t.dataset.pen].name = t.value), `pen:${t.dataset.pen}:name`, {
      pact: false,
    });
  }
});
pactView.addEventListener("change", (e) => {
  const t = e.target;
  const n = (v) => Math.round(Number(v) || 0);
  if (t.dataset.pf === "name") return render();
  if (t.dataset.pf === "weight")
    return mutate(() => (cur.pact.penalties[t.dataset.pen].weight = n(t.value)));
  if (t.dataset.pf === "group")
    return mutate(() => (cur.pact.penalties[t.dataset.pen].group = n(t.value)));
  if (t.dataset.jf)
    return mutate(() => (cur.pact.jackpots[t.dataset.jack][t.dataset.jf] = n(t.value)));
  if (t.dataset.table) {
    return mutate(() => {
      const v = cur.pact.tables[t.dataset.table];
      if (Number(t.dataset.r) < 0) v[t.dataset.c] = n(t.value);
      else v[t.dataset.r][t.dataset.c] = n(t.value);
    });
  }
  if (t.dataset.tune) return mutate(() => (cur.pact.tuning[t.dataset.tune].value = n(t.value)));
});
pactView.addEventListener("click", (e) => {
  const t = e.target;
  if (t.dataset.need) {
    return mutate(() => {
      const p = cur.pact.penalties[t.dataset.pen];
      p.needs = p.needs.includes(t.dataset.need)
        ? p.needs.filter((x) => x !== t.dataset.need)
        : [...p.needs, t.dataset.need];
    });
  }
  if (t.dataset.leave) {
    return mutate(() => {
      const j = cur.pact.jackpots[t.dataset.jack];
      j.leavesOut = j.leavesOut.includes(t.dataset.leave)
        ? j.leavesOut.filter((x) => x !== t.dataset.leave)
        : [...j.leavesOut, t.dataset.leave];
    });
  }
  if (t.matches("td.click")) {
    const P = cur.pact.penalties;
    const first = P.length - cur.pact.jackpots.length;
    let [i, j] = [Number(t.dataset.mi), Number(t.dataset.mj)];
    if (!isJackpot(i)) [i, j] = [j, i];
    const jk = cur.pact.jackpots[i - first];
    const id = P[j].id;
    return mutate(() => {
      jk.leavesOut = jk.leavesOut.includes(id)
        ? jk.leavesOut.filter((x) => x !== id)
        : [...jk.leavesOut, id];
    });
  }
  const c = t.closest(".pcard");
  if (c) {
    pactSel = Number(c.dataset.pen);
    render();
    pactView
      .querySelector(`tr[data-row="${pactSel}"]`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
  }
});
pactView.addEventListener("mouseover", (e) => {
  const td = e.target.closest("td[data-mi]");
  for (const el of pactView.querySelectorAll(".hl")) el.classList.remove("hl");
  if (!td) return;
  pactView.querySelector(`tr[data-mrow="${td.dataset.mi}"]`)?.classList.add("hl");
  pactView.querySelector(`th[data-col="${td.dataset.mj}"]`)?.classList.add("hl");
});
pactView.addEventListener("dragstart", (e) => {
  const c = e.target.closest(".pcard");
  if (c) e.dataTransfer.setData("text/plain", c.dataset.pen);
});
pactView.addEventListener("dragover", (e) => {
  const lane = e.target.closest(".lane");
  if (!lane) return;
  e.preventDefault();
  for (const l of pactView.querySelectorAll(".lane.over"))
    if (l !== lane) l.classList.remove("over");
  lane.classList.add("over");
});
pactView.addEventListener("drop", (e) => {
  const lane = e.target.closest(".lane");
  if (!lane) return;
  e.preventDefault();
  const i = Number(e.dataTransfer.getData("text/plain"));
  const used = new Set(cur.pact.penalties.map((p) => p.group));
  let g = lane.dataset.lane === "new" ? 0 : Number(lane.dataset.lane);
  if (lane.dataset.lane === "new") while (used.has(g)) g++;
  if (cur.pact.penalties[i].group !== g) mutate(() => (cur.pact.penalties[i].group = g));
  else render();
});

// ---------------------------------------------------------------------------
// The economy: what the tree costs, island by island, and how many quests it
// takes to buy, against what quests pay in Guild Points.

const econView = $("#economy-view");
const NOW_COLOUR = "#2a6ab0";
const SAVED_COLOUR = "#c06a1a";
const RANKS = { "low-rank": "Low Rank", "high-rank": "High Rank", "g-rank": "G Rank" };
let econIncome = "guild:high-rank";
let econPact = true;
let econOpen = new Set();
const fmt = (n) => Math.round(n).toLocaleString("en-US");

/** The income choices: a rank's average, then each hub, rank and star level. */
function incomeOptions() {
  const rows = data.income;
  const out = [];
  for (const hub of ["guild", "village"]) {
    for (const rank of Object.keys(RANKS)) {
      const r = rows.filter((x) => x.hub === hub && x.rank === rank);
      if (!r.length) continue;
      const quests = r.reduce((n, x) => n + x.quests, 0);
      const points = r.reduce((n, x) => n + x.points * x.quests, 0) / quests;
      out.push({
        key: `${hub}:${rank}`,
        label: `${hub === "guild" ? "Guild" : "Village"} ${RANKS[rank]}, every star (${fmt(points)} GP)`,
        points,
      });
    }
  }
  for (const x of rows) {
    out.push({
      key: `${x.hub}:${x.rank}:${x.stars}`,
      label: `${x.hub === "guild" ? "Guild" : "Village"} ${RANKS[x.rank] ?? x.rank} ${x.stars}★ (${fmt(x.points)} GP, ${x.quests} quests)`,
      points: x.points,
    });
  }
  return out;
}
const incomeNow = () => incomeOptions().find((o) => o.key === econIncome) ?? incomeOptions()[0];

/** A perk's steps from the Guild Hall. */
function depths(perks) {
  const out = new Array(perks.length).fill(-1);
  const depth = (i, seen = 0) => {
    if (i === ROOT) return 0;
    if (out[i] >= 0) return out[i];
    const f = perks[i]?.from;
    if (f === undefined || f < 0 || f >= perks.length || seen > perks.length) return 0;
    return (out[i] = depth(f, seen + 1) + 1);
  };
  perks.forEach((_, i) => (out[i] = depth(i)));
  return out;
}

/**
 * The islands: land pieces that touch, with the perks on them; an islet of a
 * perk or two reached from one island (a keystone's) counts as that island's.
 */
let islandsMemo = { key: null, list: [] };
function islands() {
  const { blobs, perks } = cur.chart;
  const key = JSON.stringify(blobs) + JSON.stringify(perks.map((p) => [p.x, p.y, p.from]));
  if (key === islandsMemo.key) return islandsMemo.list;
  const parent = blobs.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let a = 0; a < blobs.length; a++) {
    for (let b = a + 1; b < blobs.length; b++) {
      const A = blobs[a];
      const B = blobs[b];
      if (
        Math.abs(A.x - B.x) <= (A.w + B.w) / 2 + 10 &&
        Math.abs(A.y - B.y) <= (A.h + B.h) / 2 + 10
      ) {
        parent[find(a)] = find(b);
      }
    }
  }
  const groupOf = perks.map((p) => {
    let best = -1;
    let bestD = 60;
    blobs.forEach((b, k) => {
      const inside = Math.abs(p.x - b.x) <= b.w / 2 + 4 && Math.abs(p.y - b.y) <= b.h / 2 + 4;
      const d = inside ? 0 : Math.hypot(p.x - b.x, p.y - b.y);
      if (d < bestD) ((bestD = d), (best = k));
    });
    return best < 0 ? -1 : find(best);
  });
  // Islets reached from one other island join it.
  for (let pass = 0; pass < 3; pass++) {
    const members = new Map();
    groupOf.forEach((g, i) => members.set(g, [...(members.get(g) ?? []), i]));
    for (const [g, list] of members) {
      if (list.length > 2 || list.includes(ROOT)) continue;
      const from = new Set(
        list.map((i) => groupOf[perks[i].from]).filter((x) => x !== g && x !== undefined),
      );
      if (from.size === 1) {
        const to = [...from][0];
        for (const i of list) groupOf[i] = to;
      }
    }
  }
  const depth = depths(perks);
  const groups = new Map();
  groupOf.forEach((g, i) => groups.set(g, [...(groups.get(g) ?? []), i]));
  const list = [...groups.entries()].map(([g, ids]) => {
    const first = ids.reduce((a, b) => (depth[a] <= depth[b] ? a : b));
    const name = g === -1 ? "At sea" : ids.includes(ROOT) ? "Guild Hall" : perks[first].name;
    return {
      id: g,
      name,
      perks: ids.sort((a, b) => depth[a] - depth[b] || a - b),
      pact: ids.some(isPact),
    };
  });
  islandsMemo = { key, list };
  return list;
}

/** The cheapest perk open to buy each time, from the Guild Hall: GP spent after each buy. */
function progression(perks, include) {
  const owned = new Set([ROOT]);
  const cum = [0];
  const order = [];
  for (;;) {
    let best = -1;
    perks.forEach((p, i) => {
      if (owned.has(i) || !include(p) || !owned.has(p.from)) return;
      if (best < 0 || p.cost < perks[best].cost) best = i;
    });
    if (best < 0) break;
    owned.add(best);
    order.push(best);
    cum.push(cum.at(-1) + perks[best].cost);
  }
  return { cum, order };
}

function progressChart(income) {
  const include = (p) => econPact || !isPactPerk(p);
  const now = progression(cur.chart.perks, include);
  const saved = progression(orig.chart.perks, include);
  const W = Math.max(480, econView.clientWidth - 60);
  const H = 300;
  const m = { l: 48, r: 90, t: 12, b: 34 };
  const maxQ = Math.max(now.cum.at(-1), saved.cum.at(-1)) / income;
  const maxK = Math.max(now.order.length, saved.order.length);
  const x = (q) => m.l + (q / maxQ) * (W - m.l - m.r);
  const y = (k) => H - m.b - (k / maxK) * (H - m.t - m.b);
  const step = (cum) => {
    let d = `M${x(0)},${y(0)}`;
    cum.forEach((c, k) => {
      if (k === 0) return;
      d += `H${x(c / income).toFixed(1)}V${y(k).toFixed(1)}`;
    });
    return d;
  };
  const nice = (max) => {
    const raw = max / 5;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const n = [1, 2, 5, 10].find((f) => f * mag >= raw) * mag;
    return Array.from({ length: Math.floor(max / n) + 1 }, (_, i) => i * n);
  };
  let g = "";
  for (const t of nice(maxQ)) {
    g += `<line x1="${x(t)}" x2="${x(t)}" y1="${m.t}" y2="${H - m.b}" class="grid"/><text x="${x(t)}" y="${H - m.b + 16}" text-anchor="middle" class="tick">${fmt(t)}</text>`;
  }
  for (const t of nice(maxK)) {
    g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" class="grid"/><text x="${m.l - 6}" y="${y(t) + 4}" text-anchor="end" class="tick">${t}</text>`;
  }
  g += `<text x="${(m.l + W - m.r) / 2}" y="${H - 4}" text-anchor="middle" class="axis">Quests at ${fmt(income)} GP each</text>`;
  g += `<text x="12" y="${(m.t + H - m.b) / 2}" transform="rotate(-90 12 ${(m.t + H - m.b) / 2})" text-anchor="middle" class="axis">Perks owned</text>`;
  const changedCurve = JSON.stringify(now.cum) !== JSON.stringify(saved.cum);
  if (changedCurve)
    g += `<path d="${step(saved.cum)}" fill="none" stroke="${SAVED_COLOUR}" stroke-width="2" stroke-dasharray="6 4"/>`;
  g += `<path d="${step(now.cum)}" fill="none" stroke="${NOW_COLOUR}" stroke-width="2"/>`;
  const endLabel = (cum, k, colour, text, dy) =>
    `<text x="${x(cum.at(-1) / income) + 6}" y="${y(k) + dy}" class="direct" fill="var(--ink)"><tspan fill="${colour}">●</tspan> ${text} ${fmt(cum.at(-1) / income)}</text>`;
  g += endLabel(now.cum, now.order.length, NOW_COLOUR, "Now", changedCurve ? -6 : 4);
  if (changedCurve) g += endLabel(saved.cum, saved.order.length, SAVED_COLOUR, "Saved", 12);
  g += `<line id="econ-hair" y1="${m.t}" y2="${H - m.b}" class="hair" visibility="hidden"/>`;
  g += `<rect id="econ-hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent"/>`;
  econChart = { now, saved, income, x, maxQ, m, W, changedCurve };
  return `<div class="legend">${changedCurve ? `<span><i class="key" style="border-color:${NOW_COLOUR}"></i>Now</span><span><i class="key dashed" style="border-color:${SAVED_COLOUR}"></i>Saved</span>` : `<span><i class="key" style="border-color:${NOW_COLOUR}"></i>Buying the cheapest open perk each time</span>`}</div>
    <div class="chart-box"><svg id="econ-chart" width="${W}" height="${H}">${g}</svg><div id="econ-tip" class="tip" hidden></div></div>`;
}
let econChart = null;
/** Perks owned after spending `gp`. */
const ownedAt = (cum, gp) => {
  let k = 0;
  while (k + 1 < cum.length && cum[k + 1] <= gp) k++;
  return k;
};

function renderEconomy() {
  const income = incomeNow().points;
  const list = islands();
  const P = cur.chart.perks;
  const O = orig.chart.perks;
  const total = (perks, ids) => ids.reduce((n, i) => n + (i === ROOT ? 0 : perks[i].cost), 0);
  // What the saved tree cost: the saved perks the ids are now (a new perk none), or all the saved
  // perks of a kind.
  const was = (ids) => ids.reduce((n, i) => n + (i === ROOT ? 0 : (origOf(P[i])?.cost ?? 0)), 0);
  const savedAll = O.map((_, i) => i);
  const all = P.map((_, i) => i);
  const noPact = all.filter((i) => !isPact(i));
  const tile = (label, now, was) =>
    `<div class="tile"><div class="tile-label">${label}</div><div class="tile-value">${fmt(now)} GP</div><div class="tile-sub">${fmt(now / income)} quests${now !== was ? ` · <span class="${now > was ? "up" : "down"}">${now > was ? "+" : "−"}${fmt(Math.abs(now - was))} GP</span> vs saved` : ""}</div></div>`;
  const rows = list
    .map((isl) => ({ ...isl, now: total(P, isl.perks), was: was(isl.perks) }))
    .sort((a, b) => b.now - a.now);
  const maxNow = Math.max(...rows.map((r) => r.now), 1);
  const depth = depths(P);
  const islandRows = rows
    .map((r) => {
      const open = econOpen.has(r.id);
      const route = Math.max(
        ...r.perks.map((i) => {
          let n = 0;
          for (let q = i, k = 0; q !== ROOT && q >= 0 && k < P.length; q = P[q].from, k++)
            n += P[q].cost;
          return n;
        }),
      );
      let html = `<tr class="island ${open ? "open" : ""}" data-island="${r.id}">
        <td><button class="disclose" data-toggle-island="${r.id}" aria-expanded="${open}">${open ? "▾" : "▸"}</button> ${esc(r.name)}${r.pact ? ' <span class="badge pact">Pact</span>' : ""}</td>
        <td class="num">${r.perks.length}</td>
        <td class="barcell"><span class="bar" style="width:${(r.now / maxNow) * 100}%"></span><span class="barval">${fmt(r.now)}</span></td>
        <td class="num">${r.now !== r.was ? `<span class="${r.now > r.was ? "up" : "down"}">${r.now > r.was ? "+" : "−"}${fmt(Math.abs(r.now - r.was))}</span>` : ""}</td>
        <td class="num">${fmt(r.now / income)}</td>
        <td class="num">${fmt(route)}</td>
        <td><button data-show-island="${r.id}">Show on chart</button></td></tr>`;
      if (open) {
        html += `<tr class="perks-of"><td colspan="7"><div class="scale-row">Scale this island's costs × <input type="number" step="0.05" min="0" value="1" id="scale-${r.id}"> <button data-scale-island="${r.id}">Apply</button> <span class="muted">(rounded to 50)</span></div>
          <table class="grid inner"><tr><th>#</th><th>Perk</th><th>Kind</th><th>Steps</th><th>Cost</th><th>Quests</th><th>Gates</th></tr>${r.perks
            .filter((i) => i !== ROOT)
            .map(
              (
                i,
              ) => `<tr><td class="mono">${i}</td><td><a class="links" data-goto="p:${i}">${esc(P[i].name)}</a></td><td>${KINDS[P[i].kind]}</td><td class="num">${depth[i]}</td>
                <td><input type="number" min="0" step="50" data-econ-cost="${i}" value="${P[i].cost}">${origOf(P[i]) && P[i].cost !== origOf(P[i]).cost ? ` <span class="muted">was ${fmt(origOf(P[i]).cost)}</span>` : ""}</td>
                <td class="num">${(P[i].cost / income).toFixed(1)}</td><td class="muted">${P[
                  i
                ].gates
                  .filter((q) => q.kind !== "G_NONE")
                  .map((q) => esc(gateText(q)))
                  .join(" · ")}</td></tr>`,
            )
            .join("")}</table></td></tr>`;
      }
      return html;
    })
    .join("");
  econView.innerHTML = `
    <div class="econ-controls">
      <label>Income per quest <select id="econ-income">${incomeOptions()
        .map(
          (o) =>
            `<option value="${o.key}" ${o.key === econIncome ? "selected" : ""}>${esc(o.label)}</option>`,
        )
        .join("")}</select></label>
      <label><input type="checkbox" id="econ-pact" ${econPact ? "checked" : ""}> Hunter's Pact island</label>
      <span class="muted">Guild Points a cleared quest pays: a Guild quest's clear points, a Village quest's half (data/quests).</span>
    </div>
    <div class="tiles">
      ${tile("Whole tree", total(P, all), total(O, savedAll))}
      ${tile(
        "Without the Pact island",
        total(P, noPact),
        total(
          O,
          savedAll.filter((i) => !isPactPerk(O[i])),
        ),
      )}
      ${tile(
        "Pact island",
        total(P, all.filter(isPact)),
        total(
          O,
          savedAll.filter((i) => isPactPerk(O[i])),
        ),
      )}
    </div>
    <h2>Perks bought over quests</h2>
    <p class="lede">Buying the cheapest perk open to buy each time, gates aside: how many perks the quests buy. Edits show against the saved tree.</p>
    ${progressChart(income)}
    <h2>Islands</h2>
    <p class="lede">Land that touches is one island; an islet reached only from one island (a keystone's) counts as that island's. Route: the most Guild Points a single route from the Guild Hall costs. Open an island to edit its costs.</p>
    <table class="grid islands"><tr><th>Island</th><th>Perks</th><th>Guild Points</th><th>vs saved</th><th>Quests</th><th>Longest route</th><th></th></tr>${islandRows}</table>`;
}

econView.addEventListener("change", (e) => {
  const t = e.target;
  if (t.id === "econ-income") return ((econIncome = t.value), renderEconomy());
  if (t.id === "econ-pact") return ((econPact = t.checked), renderEconomy());
  if (t.dataset.econCost) return commitCost(t);
});
/** A cost typed into an island's list; the view is drawn again if it changed. */
function commitCost(t) {
  const i = Number(t.dataset.econCost);
  const v = Math.max(0, Math.round(Number(t.value) || 0));
  if (cur.chart.perks[i].cost !== v) mutate(() => (cur.chart.perks[i].cost = v));
}
// Tab and Enter in a cost: drawing the view again replaces the inputs, so move the focus here.
econView.addEventListener("keydown", (e) => {
  const t = e.target;
  if (!t.dataset?.econCost || (e.key !== "Tab" && e.key !== "Enter")) return;
  const inputs = [...econView.querySelectorAll("[data-econ-cost]")];
  const to = inputs[inputs.indexOf(t) + (e.key === "Enter" ? 0 : e.shiftKey ? -1 : 1)];
  if (!to) return;
  e.preventDefault();
  const next = to.dataset.econCost;
  commitCost(t);
  const el = econView.querySelector(`[data-econ-cost="${next}"]`);
  el?.focus();
  el?.select();
});
econView.addEventListener("click", (e) => {
  const t = e.target.closest("button, a");
  if (!t) return;
  if (t.dataset.toggleIsland !== undefined) {
    const id = Number(t.dataset.toggleIsland);
    if (econOpen.has(id)) econOpen.delete(id);
    else econOpen.add(id);
    return renderEconomy();
  }
  const isl = islands().find(
    (x) => String(x.id) === (t.dataset.showIsland ?? t.dataset.scaleIsland),
  );
  if (t.dataset.showIsland !== undefined && isl) {
    sel = new Set(isl.perks.map((i) => `p:${i}`));
    showTab("perks");
    fit(isl.perks.map((i) => cur.chart.perks[i]));
    return render();
  }
  if (t.dataset.scaleIsland !== undefined && isl) {
    const k = Number($(`#scale-${isl.id}`).value);
    if (!(k >= 0)) return;
    return mutate(() => {
      for (const i of isl.perks) {
        if (i === ROOT) continue;
        const p = cur.chart.perks[i];
        p.cost = Math.round((p.cost * k) / 50) * 50;
      }
    });
  }
  if (t.dataset.goto) {
    showTab("perks");
    select(t.dataset.goto, true);
  }
});
econView.addEventListener("pointermove", (e) => {
  if (e.target.id !== "econ-hit" || !econChart) return;
  const svgEl = $("#econ-chart");
  const r = svgEl.getBoundingClientRect();
  const px = e.clientX - r.left;
  const { m, W, maxQ, now, saved, income, changedCurve } = econChart;
  const q = Math.max(0, ((px - m.l) / (W - m.l - m.r)) * maxQ);
  const hair = $("#econ-hair");
  hair.setAttribute("x1", px);
  hair.setAttribute("x2", px);
  hair.setAttribute("visibility", "visible");
  const tip = $("#econ-tip");
  const kNow = ownedAt(now.cum, q * income);
  const kSaved = ownedAt(saved.cum, q * income);
  tip.hidden = false;
  tip.style.left = `${Math.min(px + 12, W - 220)}px`;
  tip.style.top = "16px";
  tip.replaceChildren();
  const line = (strong, label, colour) => {
    const d = document.createElement("div");
    const key = document.createElement("i");
    key.className = "key";
    key.style.borderColor = colour;
    const b = document.createElement("b");
    b.textContent = strong;
    d.append(key, b, document.createTextNode(` ${label}`));
    return d;
  };
  const head = document.createElement("div");
  head.className = "tip-head";
  head.textContent = `After ${fmt(q)} quests (${fmt(q * income)} GP)`;
  tip.append(head);
  const last = now.order[kNow - 1];
  tip.append(
    line(
      `${kNow} perks`,
      last !== undefined ? `· last ${cur.chart.perks[last].name}` : "",
      NOW_COLOUR,
    ),
  );
  if (changedCurve) tip.append(line(`${kSaved} perks`, "saved", SAVED_COLOUR));
});
econView.addEventListener("pointerleave", () => {
  $("#econ-hair")?.setAttribute("visibility", "hidden");
  const tip = $("#econ-tip");
  if (tip) tip.hidden = true;
});

// ---------------------------------------------------------------------------
// The odds: pact.c as edited, run on the test CPU for many quests (simulate.ts).

const PACT_PERKS = [
  "Hunter's Pact",
  "Lucky Star",
  "Four-Leaf",
  "Second Wind",
  "Fate's Favor",
  "Heavy Haul",
  "Deep Pockets",
  "Armory",
  "Master's Due",
  "Second Look",
  "Gambler's Eye",
  "Your Terms",
];
const WEIGHT_COLOURS = { 1: "#e0a48e", 2: "#c05a44", 3: "#8a2418", 4: "#5a3a8a" };
let sim = {
  quests: 1000,
  perks: 0,
  running: false,
  result: null,
  baseline: null,
  error: null,
  ranFor: null,
};

async function runSim() {
  sim.running = true;
  sim.error = null;
  renderPact();
  const ranFor = JSON.stringify(cur.pact);
  const ranPerks = sim.perks;
  const ranQuests = sim.quests;
  try {
    const res = await fetch("/api/simulate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        pact: { ...data.pact, ...cur.pact },
        quests: sim.quests,
        perks: sim.perks,
      }),
    });
    const json = await res.json();
    if (json.error) sim.error = json.error;
    else Object.assign(sim, { result: json.results, ranFor, ranPerks, ranQuests });
  } catch (e) {
    sim.error = String(e);
  }
  sim.running = false;
  renderPact();
}

/** Why the run shown isn't for the settings now, or "". */
function staleNote() {
  const why = [
    sim.ranFor !== JSON.stringify(cur.pact) && "the pacts changed",
    sim.ranPerks !== sim.perks && "the perks owned changed",
    sim.ranQuests !== sim.quests && "the quest count changed",
  ].filter(Boolean);
  return why.length
    ? `<span class="bad">Out of date: ${why.join(", ")} since this run.</span>`
    : "";
}

function oddsHtml() {
  const P = cur.pact.penalties;
  const controls = `<div class="odds-controls">
      <label>Quests per scenario <select id="sim-quests">${[250, 1000, 3000]
        .map((n) => `<option ${n === sim.quests ? "selected" : ""}>${n}</option>`)
        .join("")}</select></label>
      <details><summary>Pact perks owned (${PACT_PERKS.filter((_, k) => sim.perks & (1 << k)).length})</summary><div class="flags">${PACT_PERKS.map(
        (n, k) =>
          `<span class="flag ${sim.perks & (1 << k) ? "on" : ""}" data-sim-perk="${k}">${esc(n)}</span>`,
      ).join("")}</div></details>
      <button id="sim-run" class="primary" ${sim.running ? "disabled" : ""}>${sim.running ? "Running…" : "Run"}</button>
      ${sim.result ? `<button id="sim-pin" title="Keep this run to compare the next ones against">Pin as baseline</button>` : ""}
      ${sim.baseline ? `<button id="sim-unpin">Clear baseline</button>` : ""}
      ${sim.result ? staleNote() : ""}
    </div>`;
  if (sim.error) return `${controls}<pre class="sim-error">${esc(sim.error)}</pre>`;
  if (!sim.result)
    return `${controls}<p class="muted">Compiles <span class="mono">blob/pact.c</span> with your edits and draws a window for each quest, as the game does. About a second per thousand quests.</p>`;
  const R = sim.result;
  const base = sim.baseline ? new Map(sim.baseline.map((s) => [s.id, s])) : null;
  const share = (s, id) => (s?.penalties[id]?.offered ?? 0) / (s?.quests || 1);
  const max = Math.max(...R.flatMap((s) => P.map((p) => share(s, p.id))), 0.01);
  const cell = (s, p) => {
    const v = share(s, p.id);
    const b = base ? share(base.get(s.id), p.id) : null;
    const d = b === null ? "" : (v - b) * 100;
    const st = s.penalties[p.id];
    const tip = st
      ? `${p.id} in ${s.label}: offered in ${(v * 100).toFixed(1)}% of windows. Rewards: ${Object.entries(
          st.kinds,
        )
          .map(([k, n]) => `${k} ${Math.round((n / st.offered) * 100)}%`)
          .join(", ")}${st.zennyCount ? `; zenny ${fmt(st.zenny / st.zennyCount)} on average` : ""}`
      : `${p.id} never offered in ${s.label}: its needs aren't met there, or its odds are nil.`;
    return `<td class="barcell" title="${esc(tip)}"><span class="bar" style="width:${(v / max) * 100}%;background:${WEIGHT_COLOURS[weightOf(p)]}"></span><span class="barval">${v ? (v * 100).toFixed(1) + "%" : "–"}${d !== "" && Math.abs(d) >= 0.05 ? ` <span class="${d > 0 ? "up" : "down"}">${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}</span>` : ""}</span></td>`;
  };
  const rate = (s, n) => `${((n / s.quests) * 100).toFixed(1)}%`;
  const rows = P.map(
    (p) =>
      `<tr><td class="mono">${p.id}</td><td>${esc(p.name || "(named for its part)")}</td><td class="num">${isJackpot(P.indexOf(p)) ? "★" : weightOf(p)}</td>${R.map((s) => cell(s, p)).join("")}</tr>`,
  ).join("");
  // Cards whose penalty text matched no pact's name (simulate.ts gives them a "? " id).
  const known = new Set(P.map((p) => p.id));
  const unmatched = [...new Set(R.flatMap((s) => Object.keys(s.penalties)))].filter(
    (id) => !known.has(id),
  );
  const unmatchedRows = unmatched
    .map(
      (id) =>
        `<tr class="bad-row" title="A card whose penalty matched no pact's name"><td class="mono bad">?</td><td>${esc(id.replace(/^\? /, ""))}</td><td></td>${R.map((s) => `<td class="num">${rate(s, s.penalties[id]?.offered ?? 0)}</td>`).join("")}</tr>`,
    )
    .join("");
  // Zenny by weight: what a zenny reward pays, on average, on each scenario's test quest.
  const byWeight = [1, 2, 3, 4]
    .map((w) => {
      const ids = P.filter((p) => weightOf(p) === w).map((p) => p.id);
      return `<tr><th>${w === 4 ? "Jackpot" : `${w} ${WEIGHTS[w]}`}</th>${R.map((s) => {
        let z = 0;
        let n = 0;
        let pieces = 0;
        let all = 0;
        for (const id of ids) {
          const st = s.penalties[id];
          if (!st) continue;
          z += st.zenny;
          n += st.zennyCount;
          pieces += st.kinds.equipment ?? 0;
          all += st.offered;
        }
        return `<td class="num">${n ? fmt(z / n) + "z" : "–"}<span class="muted">${all && w < 4 ? ` · ${Math.round((pieces / all) * 100)}% pieces` : ""}</span></td>`;
      }).join("")}</tr>`;
    })
    .join("");
  return `${controls}
    <p class="lede">Share of windows offering each pact (a window holds three). Bars are coloured by weight, light to heavy, purple for jackpots. Hover a cell for its rewards.${sim.baseline ? " Numbers after a bar are points against the pinned baseline." : ""} Rewards come from the tests' small pool, so their kinds and zenny are the code's but their items aren't the game's.</p>
    <div class="scroll-x"><table class="grid odds"><tr><th>Id</th><th>Pact</th><th>Weight</th>${R.map((s) => `<th>${esc(s.label)}</th>`).join("")}</tr>${rows}${unmatchedRows}
      <tr class="sum"><th colspan="3">Windows with a jackpot</th>${R.map((s) => `<td class="num">${rate(s, s.jackpots)}</td>`).join("")}</tr>
      <tr class="sum"><th colspan="3">Windows with no pact</th>${R.map((s) => `<td class="num">${rate(s, s.empty)}</td>`).join("")}</tr>
    </table></div>
    <h3>A zenny reward, by weight</h3>
    <p class="lede">Its average on each scenario's test quest (High and G Rank quests pay more, so their zenny is higher), and how many of that weight's cards pay a piece of equipment. A jackpot's zenny counts only its zenny cards, not the zenny on top of an item.</p>
    <div class="scroll-x"><table class="grid odds"><tr><th></th>${R.map((s) => `<th>${esc(s.label)}</th>`).join("")}</tr>${byWeight}</table></div>`;
}
pactView.addEventListener("click", (e) => {
  const t = e.target;
  if (t.id === "sim-run") return runSim();
  if (t.id === "sim-pin") return ((sim.baseline = sim.result), renderPact());
  if (t.id === "sim-unpin") return ((sim.baseline = null), renderPact());
  if (t.dataset.simPerk !== undefined) {
    sim.perks ^= 1 << Number(t.dataset.simPerk);
    return renderPact();
  }
});
pactView.addEventListener("change", (e) => {
  if (e.target.id === "sim-quests") {
    sim.quests = Number(e.target.value);
    renderPact();
  }
});

// ---------------------------------------------------------------------------
// Changes, notes, saving and checking.

function changes() {
  const out = [];
  const notes = [];
  let moved = 0;
  const kept = new Set(cur.chart.perks.map((p) => p.bit));
  orig.chart.perks.forEach((o, i) => {
    if (kept.has(o.bit)) return;
    out.push({ text: `Deleted #${i} ${o.name} (save bit ${o.bit}, never used again)` });
    notes.push(`change: Guild perk: ${o.name} is no longer on the chart.`);
  });
  cur.chart.perks.forEach((p, i) => {
    const o = origOf(p);
    const name = p.name;
    const d = [];
    if (!o) {
      out.push({
        key: `p:${i}`,
        text: `#${i} ${name}: new, links from ${cur.chart.perks[p.from]?.name ?? "?"}, save bit ${p.bit}`,
      });
      notes.push(`feature: New guild perk: ${name}: ${p.effect}`);
      return;
    }
    if (p.name !== o.name) {
      d.push(`renamed from “${o.name}”`);
      notes.push(`change: Guild perk: ${name}: renamed from ${o.name}.`);
    }
    if (p.effect !== o.effect) {
      d.push(`effect “${p.effect}”`);
      notes.push(
        `change: Guild perk: ${name} ${p.effect.charAt(0).toLowerCase()}${p.effect.slice(1)}`,
      );
    }
    if (p.cost !== o.cost) {
      d.push(`cost ${o.cost} → ${p.cost}`);
      notes.push(`change: Guild perk: ${name} costs from ${o.cost} to ${p.cost} Guild Points.`);
    }
    if (p.kind !== o.kind) d.push(`${KINDS[o.kind]} → ${KINDS[p.kind]}`);
    if (p.icon !== o.icon) d.push(`icon ${itemName(o.icon)} → ${itemName(p.icon)}`);
    if (cur.chart.perks[p.from]?.bit !== orig.chart.perks[o.from]?.bit) {
      d.push(
        `links from #${p.from} ${cur.chart.perks[p.from]?.name ?? "?"} (was ${orig.chart.perks[o.from]?.name ?? `#${o.from}`})`,
      );
      notes.push(
        `change: Guild perk: ${name} now follows ${cur.chart.perks[p.from]?.name ?? "?"}.`,
      );
    }
    if (p.x !== o.x || p.y !== o.y) {
      d.push(`moved (${o.x}, ${o.y}) → (${p.x}, ${p.y})`);
      moved++;
    }
    if (p.secret !== o.secret) d.push(p.secret ? "now secret" : "no longer secret");
    p.gates.forEach((g, k) => {
      if (JSON.stringify(g) !== JSON.stringify(o.gates[k])) {
        d.push(`gate ${k + 1}: ${gateText(o.gates[k]) || "none"} → ${gateText(g) || "none"}`);
        notes.push(
          g.kind === "G_NONE"
            ? `change: Guild perk: ${name} no longer needs ${gateText(o.gates[k])}.`
            : `change: Guild perk: ${name} now needs ${gateText(g)}${o.gates[k].kind !== "G_NONE" ? `, from ${gateText(o.gates[k])}` : ""}.`,
        );
      }
    });
    if (d.length) out.push({ key: `p:${i}`, text: `#${i} ${name}: ${d.join("; ")}` });
  });
  // Land and marks: as many as differ, either way.
  const differ = (a, b) => {
    const n = new Map();
    for (const x of b) n.set(JSON.stringify(x), (n.get(JSON.stringify(x)) ?? 0) + 1);
    let more = 0;
    for (const x of a) {
      const k = JSON.stringify(x);
      if (n.get(k)) n.set(k, n.get(k) - 1);
      else more++;
    }
    return more;
  };
  const landNew = differ(cur.chart.blobs, orig.chart.blobs);
  const landGone = differ(orig.chart.blobs, cur.chart.blobs);
  const marksNew = differ(cur.chart.marks, orig.chart.marks);
  const marksGone = differ(orig.chart.marks, cur.chart.marks);
  if (landNew || landGone)
    out.push({ text: `Land: ${landNew} pieces new or changed, ${landGone} gone or changed` });
  if (marksNew || marksGone)
    out.push({ text: `Marks: ${marksNew} new or changed, ${marksGone} gone or changed` });
  // Islands, by their enum name (a new one has none yet).
  const was = new Map(orig.chart.regions.map((r) => [r.id, r]));
  const now = new Set(cur.chart.regions.map((r) => r.id));
  for (const r of orig.chart.regions)
    if (!now.has(r.id)) {
      out.push({ text: `Island ${r.name}: deleted` });
      notes.push(`change: Guild perks: ${r.name} is no longer on the chart.`);
    }
  cur.chart.regions.forEach((r, k) => {
    const o = was.get(r.id);
    if (!o) {
      out.push({ key: `i:${k}`, text: `Island ${r.name}: new` });
      notes.push(`feature: Guild perks: a new island, ${r.name}.`);
    } else if (o.name !== r.name) {
      out.push({ key: `i:${k}`, text: `Island ${r.name}: renamed from ${o.name}` });
      notes.push(`change: Guild perks: ${o.name} is now ${r.name}.`);
    }
  });
  if (moved || landNew || landGone || marksNew || marksGone)
    notes.push("change: Guild perks: the chart is laid out anew.");
  cur.pact.penalties.forEach((p, i) => {
    const o = orig.pact.penalties[i];
    const d = [];
    if (p.name !== o.name) {
      d.push(`renamed from “${o.name}”`);
      notes.push(`change: Pact: ${p.name}: renamed from ${o.name}.`);
    }
    if (p.weight !== o.weight) {
      d.push(`weight ${o.weight} → ${p.weight}`);
      notes.push(
        `change: Pact: ${p.name} now pays as a ${WEIGHTS[p.weight]?.toLowerCase()} pact, from ${WEIGHTS[o.weight]?.toLowerCase()}.`,
      );
    }
    if (p.group !== o.group) d.push(`group ${o.group} → ${p.group}`);
    if (JSON.stringify(p.needs) !== JSON.stringify(o.needs))
      d.push(`needs ${p.needs.join(" | ") || "nothing"}`);
    if (d.length) out.push({ text: `Pact ${p.id}: ${d.join("; ")}` });
  });
  cur.pact.jackpots.forEach((j, k) => {
    const o = orig.pact.jackpots[k];
    const name = cur.pact.penalties[cur.pact.penalties.length - cur.pact.jackpots.length + k].name;
    if (JSON.stringify(j) !== JSON.stringify(o)) {
      out.push({
        text: `Jackpot ${j.id}: ${o.percent}‰/${o.amount}×, piece ${o.piece}% → ${j.percent}‰/${j.amount}×, piece ${j.piece}%; leaves out ${j.leavesOut.join(", ") || "nothing"}`,
      });
      if (j.percent !== o.percent)
        notes.push(
          `change: Pact: ${name} pays from ${o.percent / 10}% to ${j.percent / 10}% of the quest's zenny.`,
        );
      if (j.piece !== o.piece)
        notes.push(
          `change: Pact: ${name} pays a piece of equipment from ${o.piece}% to ${j.piece}% of the time.`,
        );
    }
  });
  for (const t of Object.keys(cur.pact.tables)) {
    if (JSON.stringify(cur.pact.tables[t]) !== JSON.stringify(orig.pact.tables[t]))
      out.push({
        text: `${t}: ${JSON.stringify(orig.pact.tables[t])} → ${JSON.stringify(cur.pact.tables[t])}`,
      });
  }
  cur.pact.tuning.forEach((d, k) => {
    if (d.value !== orig.pact.tuning[k].value)
      out.push({ text: `${d.name}: ${orig.pact.tuning[k].value} → ${d.value}` });
  });
  return { out, notes };
}

function renderDrawer() {
  const { out, notes } = changes();
  $("#drawer-summary").textContent = out.length
    ? `${out.length} unsaved change${out.length === 1 ? "" : "s"}`
    : "No unsaved changes";
  $("#drawer-body").hidden = !drawerOpen;
  if (!drawerOpen) return;
  let html = "";
  if (out.length) {
    html += `<h3>Unsaved</h3><ul>${out.map((c) => `<li>${c.key ? `<a class="links" data-goto="${c.key}">${esc(c.text)}</a>` : esc(c.text)}</li>`).join("")}</ul>`;
    html += `<h3>Change note drafts</h3><p class="muted">For <span class="mono">changes/&lt;name&gt;.md</span>; reword them for players before committing (<span class="mono">test/changes.test.ts</span> checks them).</p><textarea rows="${Math.min(10, notes.length + 1)}" readonly>${esc(notes.join("\n"))}</textarea>`;
  }
  if (saveResult) {
    html += `<h3>Saved</h3><p>${saveResult.written.length ? `Wrote ${saveResult.written.map((w) => `<span class="mono">${w}</span>`).join(" and ")}.` : "Nothing to write."} Press <b>Check</b> to rebuild the blob objects and run the tests.</p>`;
    const removed = Object.entries(saveResult.removed ?? {});
    if (removed.length) {
      html += `<p>Deleted: their names still turn up here (code that finds a perk by name, tests, docs):</p><ul>${removed
        .map(
          ([n, at]) =>
            `<li><b>${esc(n)}</b>: ${at.length ? at.map((a) => `<span class="mono">${esc(a)}</span>`).join(", ") : "nowhere"}</li>`,
        )
        .join("")}</ul>`;
    }
    const renamed = Object.entries(saveResult.renamed ?? {});
    if (renamed.length) {
      html += `<p>Renamed: the old names still turn up here (tests, docs, code):</p><ul>${renamed
        .map(
          ([n, at]) =>
            `<li><b>${esc(n)}</b>: ${at.length ? at.map((a) => `<span class="mono">${esc(a)}</span>`).join(", ") : "nowhere"}</li>`,
        )
        .join("")}</ul>`;
    }
  }
  if (checkResult) {
    html += `<h3>Check: ${checkResult.running ? "running…" : checkResult.ok ? '<span class="ok">passed</span>' : '<span class="bad">failed</span>'}</h3>`;
    if (checkResult.output) html += `<pre>${esc(checkResult.output)}</pre>`;
  }
  $("#drawer-body").innerHTML = html || '<p class="muted">Nothing changed yet.</p>';
}
$("#drawer-toggle").addEventListener("click", () => {
  drawerOpen = !drawerOpen;
  renderDrawer();
});
$("#drawer-body").addEventListener("click", (e) => {
  const a = e.target.closest("[data-goto]");
  if (a) {
    showTab("perks");
    select(a.dataset.goto, true);
  }
});

async function save() {
  const res = await fetch("/api/save", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chart: { ...data.chart, ...cur.chart },
      pact: { ...data.pact, ...cur.pact },
      versions: data.versions,
    }),
  });
  const json = await res.json();
  if (!res.ok) {
    alert(
      res.status === 409
        ? `${json.error}\nYour unsaved edits are kept: after a reload you can put them back on top of the files as they are now.`
        : (json.error ?? "Saving failed."),
    );
    return;
  }
  dropDraft();
  data = { ...data, chart: json.chart, pact: json.pact, versions: json.versions };
  orig = clone(editable(data));
  cur = clone(orig);
  saveResult = json;
  drawerDirty = true;
  drawerOpen = true;
  render();
}
async function check() {
  checkResult = { running: true };
  drawerDirty = true;
  drawerOpen = true;
  $("#check").disabled = true;
  render();
  try {
    const res = await fetch("/api/check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    checkResult = await res.json();
    drawerDirty = true;
  } catch (e) {
    checkResult = { ok: false, output: String(e) };
    drawerDirty = true;
  }
  $("#check").disabled = false;
  render();
}
$("#save").addEventListener("click", save);
$("#check").addEventListener("click", check);
$("#undo").addEventListener("click", doUndo);
$("#redo").addEventListener("click", doRedo);
$("#revert").addEventListener("click", () => {
  if (!dirty() || !confirm("Drop every unsaved change?")) return;
  mutate(() => (cur = clone(orig)));
});

function showTab(t) {
  tab = t;
  for (const b of document.querySelectorAll("#tabs button"))
    b.classList.toggle("on", b.dataset.tab === t);
  $("#perks-view").hidden = t !== "perks";
  $("#pact-view").hidden = t !== "pact";
  $("#economy-view").hidden = t !== "economy";
  if (t === "perks") requestAnimationFrame(applyView);
  render();
}
for (const b of document.querySelectorAll("#tabs button"))
  b.addEventListener("click", () => showTab(b.dataset.tab));

document.addEventListener("keydown", (e) => {
  const el = document.activeElement;
  const typing =
    /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName ?? "") &&
    !/^(checkbox|range|radio|button)$/.test(el.type);
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === "s") {
    e.preventDefault();
    return save();
  }
  if (mod && e.key.toLowerCase() === "z" && !typing) {
    e.preventDefault();
    return e.shiftKey ? doRedo() : doUndo();
  }
  if (typing || tab !== "perks") return;
  if (e.key === " ") {
    e.preventDefault();
    spaceDown = true;
    svg.classList.add("pan-ready");
    return;
  }
  if (e.key === "Escape") {
    picking = false;
    $("#pick-banner").hidden = true;
    if (tool !== "select") return setTool("select");
    sel = new Set();
    return render();
  }
  const keys = [...sel];
  const perkSel = sel.size === 1 && keys[0].startsWith("p:") ? Number(keys[0].slice(2)) : -1;
  if (e.key === "Delete" || e.key === "Backspace") {
    e.preventDefault();
    if (perkSel >= 0) return deletePerk(perkSel);
    if (keys.some((k) => k[0] === "b" || k[0] === "m")) return removeItems(keys);
    if (sel.size === 1 && keys[0][0] === "i") return deleteIsland(Number(keys[0].slice(2)));
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === "a") {
    e.preventDefault();
    return addPerk(perkSel >= 0 ? perkSel : ROOT);
  }
  if (key === "f") {
    fit();
    return render();
  }
  const t = TOOLS.find((x) => x && x[2].toLowerCase() === key);
  if (t) {
    if (t[0] === "shape") gen.target = null;
    return setTool(t[0]);
  }
  const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (dirs[e.key] && sel.size) {
    e.preventDefault();
    const [dx, dy] = dirs[e.key].map((v) => v * (e.shiftKey ? 10 : 1));
    mutate(() => {
      const items = new Set();
      for (const k of sel) {
        if (k[0] === "i") for (const it of islandItems(Number(k.slice(2)))) items.add(it.o);
        else items.add(itemOf(k));
      }
      for (const o of items) {
        o.x += dx;
        o.y += dy;
      }
    }, `nudge:${keys.join()}`);
  }
});
document.addEventListener("keyup", (e) => {
  if (e.key === " ") {
    spaceDown = false;
    svg.classList.remove("pan-ready");
  }
});
window.addEventListener("beforeunload", (e) => {
  if (dirty()) e.preventDefault();
});

// ---------------------------------------------------------------------------

let renderedNames = "";
let renderedDrawer = "";
let drawerDirty = false;
function render(o = {}) {
  const curJson = JSON.stringify(cur);
  const isDirty = curJson !== origJson();
  $("#status").textContent = isDirty ? "Unsaved changes" : "All saved";
  $("#status").classList.toggle("dirty", isDirty);
  $("#save").disabled = !isDirty;
  $("#revert").disabled = !isDirty;
  $("#undo").disabled = !undo.length;
  $("#redo").disabled = !redo.length;
  const names = cur.chart.perks.map((p) => p.name).join("\n");
  if (names !== renderedNames) {
    renderedNames = names;
    $("#perk-names").innerHTML = cur.chart.perks
      .map((p, i) => `<option value="#${i} ${esc(p.name)}">`)
      .join("");
  }
  if (tab === "perks") {
    const issues = renderChart();
    renderTools();
    renderList();
    renderBudgets();
    if (o.inspector !== false) renderInspector(issues);
  } else if (tab === "pact" && o.pact !== false) renderPact();
  else if (tab === "economy") renderEconomy();
  const drawerKey = `${curJson}${drawerOpen}`;
  if (drawerKey !== renderedDrawer || drawerDirty) {
    renderedDrawer = drawerKey;
    drawerDirty = false;
    renderDrawer();
  }
}

async function start() {
  const res = await fetch("/api/data");
  data = await res.json();
  itemsById = new Map(data.items.items.map((i) => [i.id, i]));
  orig = clone(editable(data));
  cur = clone(orig);
  const lists = document.createElement("div");
  lists.innerHTML = `<datalist id="items">${data.items.items.map((i) => `<option value="${esc(i.name)} #${i.id}">`).join("")}</datalist><datalist id="perk-names"></datalist>`;
  document.body.append(lists);
  const draft = localStorage.getItem(draftKey());
  if (
    draft &&
    draft !== JSON.stringify(cur) &&
    confirm("Restore the unsaved edits from your last visit?")
  ) {
    undo.push(JSON.stringify(cur));
    cur = JSON.parse(draft);
  } else if (!draft) {
    // Drafts made on files that have changed on disk since: their edits, on top of the files now.
    for (const key of Object.keys(localStorage)) {
      const m = DRAFT.exec(key);
      if (!m || key === draftKey()) continue;
      const v = { chart: m[1], pact: m[2] };
      const base = localStorage.getItem(baseKey(v));
      const old = localStorage.getItem(key);
      if (base && old && base !== old) {
        const next = clone(cur);
        const lost = [];
        const n = reapply(JSON.parse(base), JSON.parse(old), next, lost);
        const gone = lost.length
          ? ` ${lost.length} more no longer fit${lost.length === 1 ? "s" : ""} the code's tables and can't be put back.`
          : "";
        if (!n && gone) alert(`The files changed on disk since your last visit.${gone}`);
        if (
          n &&
          confirm(
            `The files changed on disk since your last visit. Put your ${n} unsaved edit${n === 1 ? "" : "s"} back on top of them?${gone}`,
          )
        ) {
          undo.push(JSON.stringify(cur));
          cur = next;
          localStorage.setItem(baseKey(), origJson());
          localStorage.setItem(draftKey(), JSON.stringify(cur));
        }
      }
      dropDraft(v);
    }
  }
  initChart();
  fit();
  render();
}
start();
