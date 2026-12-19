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
let sel = new Set(); // "p:12", "b:3", "m:40"
let pactSel = -1;
let picking = false;
const layers = { land: true, marks: true, routes: true, labels: true, costs: false, fog: false };
const unlocked = { land: false, marks: false };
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
/** Sets in `target` what `mine` changed from `base`, value by value; how many. */
function reapply(base, mine, target) {
  let n = 0;
  for (const k of Object.keys(mine)) {
    if (!(k in target) || JSON.stringify(base?.[k]) === JSON.stringify(mine[k])) continue;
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
    if (deeper) n += reapply(base[k], mine[k], target[k]);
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

function mutate(fn, key = null, opts = {}) {
  const now = Date.now();
  if (!(key && key === lastKey && now - lastTime < 1500)) {
    undo.push(JSON.stringify(cur));
    if (undo.length > 200) undo.shift();
    redo = [];
  }
  lastKey = key;
  lastTime = now;
  fn();
  changed(opts);
}
function changed(opts = {}) {
  if (!localStorage.getItem(baseKey())) localStorage.setItem(baseKey(), origJson());
  localStorage.setItem(draftKey(), JSON.stringify(cur));
  render(opts);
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
          (isPact(i) || k < data.chart.pactBlobsFirst),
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
  svg.innerHTML =
    '<g id="L-hits"></g><g id="L-routes"></g><g id="L-seals"></g><g id="L-sel"></g>' +
    '<rect class="selbox" id="selbox" width="0" height="0" visibility="hidden"/>';
  for (const id of ["hits", "routes", "seals", "sel"]) layer[id] = { el: $(`#L-${id}`), key: null };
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
  const { blobs, marks, perks, perkRegion } = cur.chart;
  const nearest = (x, y) => {
    let best = 0;
    let bd = Infinity;
    perks.forEach((p, q) => {
      if (isUncharted(q)) return; // alone at sea: no land or marks are its
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < bd) ((best = q), (bd = d));
    });
    return [best, bd];
  };
  const blobRegion = blobs.map((b) => perkRegion[nearest(b.x, b.y)[0]]);
  const markRegion = marks.map((m) => {
    const [q, d] = nearest(m.x, m.y);
    return d <= 120 * 120 ? perkRegion[q] : null;
  });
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

function hitsHtml() {
  let out = "";
  if (unlocked.land) {
    cur.chart.blobs.forEach((b, k) => {
      out += `<rect class="landhit" data-k="b:${k}" data-blob="${k}" x="${b.x - b.w / 2}" y="${b.y - b.h / 2}" width="${b.w}" height="${b.h}" fill="transparent"/>`;
    });
  }
  if (unlocked.marks) {
    const r = new Map(data.chart.sprites.map((s) => [s.name, s.r]));
    cur.chart.marks.forEach((m, k) => {
      const s = (r.get(m.sprite) ?? 4) + 1;
      out += `<rect class="markhit" data-k="m:${k}" data-mark="${k}" x="${m.x - s}" y="${m.y - s}" width="${2 * s}" height="${2 * s}" fill="transparent"/>`;
    });
  }
  return out;
}
function routesHtml() {
  const perks = cur.chart.perks;
  return perks
    .map((p, i) => {
      if (i === ROOT || isUncharted(i) || isRetired(i)) return ""; // the game draws none to these
      const f = perks[p.from];
      if (!f) return "";
      const on = sel.has(`p:${i}`) || sel.has(`p:${p.from}`);
      const bad = issueLevels.get(`p:${i}`) === "error";
      // To another region: the game draws only its ends, off each island.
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
      const s = sealSize(p, Number(n)) + 8;
      out += `<rect class="selmark" data-sel="${k}" x="${p.x - s / 2}" y="${p.y - s / 2}" width="${s}" height="${s}"/>`;
    } else if (t === "b") {
      const b = cur.chart.blobs[n];
      out += `<rect class="selmark" data-sel="${k}" x="${b.x - b.w / 2}" y="${b.y - b.h / 2}" width="${b.w}" height="${b.h}"/>`;
      if (sel.size === 1 && unlocked.land)
        out += `<rect class="handle" data-resize="${n}" x="${b.x + b.w / 2 - 4}" y="${b.y + b.h / 2 - 4}" width="8" height="8"/>`;
    } else if (t === "m") {
      const m = cur.chart.marks[n];
      out += `<rect class="selmark" data-sel="${k}" x="${m.x - 8}" y="${m.y - 8}" width="16" height="16"/>`;
    }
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
    JSON.stringify(cur.chart.perkRegion);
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
  drawGround();
  paint("hits", `${unlocked.land}${unlocked.marks}${groundKey}`, hitsHtml);
  layer.hits.el.style.pointerEvents = unlocked.land || unlocked.marks ? "auto" : "none";
  paint("routes", `${layers.routes}${perksKey}${selKey}${issuesMemo.key}`, () =>
    layers.routes ? routesHtml() : "",
  );
  paint(
    "seals",
    `${layers.labels}${layers.costs}${layers.fog}${JSON.stringify(cur.chart.regions)}${iconsLoaded}${perksKey}${issuesMemo.key}`,
    sealsHtml,
  );
  paint("sel", `${selKey}${perksKey}${groundKey}${unlocked.land}`, selectionHtml);
  applyView();
  return issues;
}

/** Moves the drawn items in `keys` to their place in `cur`, without redrawing the chart. */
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
  return t === "p" ? cur.chart.perks[n] : t === "b" ? cur.chart.blobs[n] : cur.chart.marks[n];
};
function toChart(e) {
  const pt = svg.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  return pt.matrixTransform(svg.getScreenCTM().inverse());
}

let drag = null;
svg.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  const at = toChart(e);
  const resize = e.target.closest("[data-resize]");
  if (resize) {
    const n = Number(resize.dataset.resize);
    drag = {
      type: "resize",
      n,
      at,
      snap: JSON.stringify(cur),
      start: { ...cur.chart.blobs[n] },
      moved: false,
    };
    svg.setPointerCapture(e.pointerId);
    return;
  }
  const hit = e.target.closest("[data-k]");
  const key = hit?.dataset.k;
  if (picking) {
    if (key?.startsWith("p:")) setFrom(Number(key.slice(2)));
    return;
  }
  if (key) {
    if (e.shiftKey || e.metaKey) {
      if (sel.has(key)) sel.delete(key);
      else sel.add(key);
    } else if (!sel.has(key)) sel = new Set([key]);
    const start = new Map([...sel].map((k) => [k, { x: itemOf(k).x, y: itemOf(k).y }]));
    drag = { type: "move", at, start, snap: JSON.stringify(cur), moved: false };
  } else if (e.shiftKey) {
    drag = { type: "box", at, moved: false };
  } else {
    drag = { type: "pan", client: { x: e.clientX, y: e.clientY }, view: { ...view }, moved: false };
    svg.classList.add("panning");
  }
  svg.setPointerCapture(e.pointerId);
});
svg.addEventListener("pointermove", (e) => {
  if (!drag) return;
  if (drag.type === "pan") {
    const m = svg.getScreenCTM();
    view.x = drag.view.x - (e.clientX - drag.client.x) / m.a;
    view.y = drag.view.y - (e.clientY - drag.client.y) / m.d;
    drag.moved = true;
    queueView();
    return;
  }
  const at = toChart(e);
  const dx = Math.round(at.x - drag.at.x);
  const dy = Math.round(at.y - drag.at.y);
  if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 2) return;
  drag.moved = true;
  if (drag.type === "move") {
    for (const [k, p] of drag.start) Object.assign(itemOf(k), { x: p.x + dx, y: p.y + dy });
    moveDom(drag.start.keys());
  } else if (drag.type === "resize") {
    const b = cur.chart.blobs[drag.n];
    b.w = Math.max(4, Math.min(255, drag.start.w + dx * 2));
    b.h = Math.max(4, Math.min(255, drag.start.h + dy * 2));
    queueRender();
  } else if (drag.type === "box") {
    const box = $("#selbox");
    box.setAttribute("visibility", "visible");
    box.setAttribute("x", Math.min(at.x, drag.at.x));
    box.setAttribute("y", Math.min(at.y, drag.at.y));
    box.setAttribute("width", Math.abs(at.x - drag.at.x));
    box.setAttribute("height", Math.abs(at.y - drag.at.y));
    drag.to = at;
  }
});
svg.addEventListener("pointerup", () => {
  if (!drag) return;
  const d = drag;
  drag = null;
  svg.classList.remove("panning");
  $("#selbox").setAttribute("visibility", "hidden");
  if (d.type === "pan") {
    if (d.moved) return;
    sel = new Set();
    render();
  } else if (d.type === "box" && d.to) {
    const x0 = Math.min(d.at.x, d.to.x);
    const x1 = Math.max(d.at.x, d.to.x);
    const y0 = Math.min(d.at.y, d.to.y);
    const y1 = Math.max(d.at.y, d.to.y);
    const inBox = (o) => o.x >= x0 && o.x <= x1 && o.y >= y0 && o.y <= y1;
    sel = new Set();
    cur.chart.perks.forEach((p, i) => inBox(p) && sel.add(`p:${i}`));
    if (unlocked.land) cur.chart.blobs.forEach((b, i) => inBox(b) && sel.add(`b:${i}`));
    if (unlocked.marks) cur.chart.marks.forEach((m, i) => inBox(m) && sel.add(`m:${i}`));
    render();
  } else if ((d.type === "move" || d.type === "resize") && d.moved) {
    undo.push(d.snap);
    redo = [];
    lastKey = null;
    changed();
  } else render();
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
function fit(points = cur.chart.perks) {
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

// ---------------------------------------------------------------------------
// The list and the inspector.

let listKey = null;
let listOrig = null;
function renderList() {
  const q = $("#search").value.trim().toLowerCase();
  const onlyIssues = $("#only-issues").checked;
  const onlyChanged = $("#only-changed").checked;
  const key = `${q}${onlyIssues}${onlyChanged}${[...sel].join()}${issuesMemo.key}${origJson() === listOrig ? "" : ((listOrig = origJson()), Math.random())}`;
  if (key === listKey) return;
  listKey = key;
  const ol = $("#perk-list");
  ol.innerHTML = cur.chart.perks
    .map((p, i) => {
      const key = `p:${i}`;
      const level = issueLevels.get(key);
      const ch = perkChanged(p);
      if (q && !`#${i} ${p.name} ${p.effect}`.toLowerCase().includes(q)) return "";
      if (onlyIssues && !level) return "";
      if (onlyChanged && !ch) return "";
      return `<li data-perk="${i}" class="${sel.has(key) ? "sel" : ""} ${ch ? "changed" : ""} ${origOf(p) ? "" : "new"}"><span class="idx">${i}</span><span class="kind ${p.kind}"></span><span class="name">${esc(p.name)}</span>${level ? `<span class="dot ${level}"></span>` : ""}</li>`;
    })
    .join("");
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

/** The regions' fog: a region with a gate and/or a perk to own starts hidden, and its fog lifts, for good, once both are met. */
function fogHtml() {
  const kinds = {
    G_NONE: "None",
    G_HR: "Hunter Rank",
    G_VILLAGE: "Village key quests (stars)",
    G_MILESTONE: "Milestone",
  };
  const rows = cur.chart.regions
    .map((r, k) => {
      const g = r.reveal;
      const perk = cur.chart.perks[r.perk];
      return (
        `<div class="gate"><b>${esc(r.name)}</b>${k === regionOf(ROOT) ? ' <span class="muted">(the Guild Hall: always clear)</span>' : ""}` +
        field(
          "Reveal",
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
        ) +
        "</div>"
      );
    })
    .join("");
  return `<h3>Fog of war</h3><p class="muted">A region with a reveal starts hidden under fog (turn on Fog above to preview it); its islands and perks aren't shown until the hunter meets it, once, for good. A save that already owns a perk there skips the fog.</p>${rows}`;
}
function regionChange(t) {
  const r = cur.chart.regions[Number(t.dataset.region)];
  const g = r.reveal;
  const f = t.dataset.rf;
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
function renderInspector(issues) {
  const el = $("#inspector");
  const perkKeys = [...sel].filter((k) => k.startsWith("p:"));
  if (sel.size === 0) {
    const errors = issues.filter((i) => i.level === "error").length;
    const warns = issues.length - errors;
    el.innerHTML =
      `<h2>Guild perks chart</h2><p class="muted">${cur.chart.perks.length} perks, ${cur.chart.blobs.length} pieces of land, ${cur.chart.marks.length} marks. Click a perk to edit it; Shift-drag a box round an island to move it whole (turn on Edit Land and Marks to take them along).</p>` +
      `<h3>Issues</h3><p>${errors} errors, ${warns} warnings</p><ul class="issues">${issues
        .slice(0, 80)
        .map(
          (i) =>
            `<li class="${i.level}"><a data-goto="${i.key}">#${i.key.slice(2)} ${esc(cur.chart.perks[i.key.slice(2)].name)}</a>: ${esc(i.msg)}</li>`,
        )
        .join("")}</ul>` +
      fogHtml();
    return;
  }
  if (sel.size > 1 || !perkKeys.length) {
    if (sel.size === 1) {
      const [t, n] = [...sel][0].split(":");
      if (t === "b") {
        const b = cur.chart.blobs[n];
        el.innerHTML =
          `<h2>Land #${n}</h2><p class="muted">${Number(n) >= data.chart.pactBlobsFirst ? "Pact island: drawn only with the Hunter's Pact on." : "A piece of an island."}</p>` +
          ["x", "y", "w", "h"]
            .map((f) =>
              field(
                f,
                `<input type="number" data-blob-f="${f}" value="${b[f]}" ${f === "w" || f === "h" ? 'min="1" max="255"' : ""}>`,
              ),
            )
            .join("") +
          field(
            "Style",
            `<select data-blob-f="style">${data.chart.styles.map((s) => `<option ${s.name === b.style ? "selected" : ""}>${s.name}</option>`).join("")}</select>`,
          );
        return;
      }
      if (t === "m") {
        const m = cur.chart.marks[n];
        el.innerHTML =
          `<h2>Mark #${n}</h2>` +
          field("x", `<input type="number" data-mark-f="x" value="${m.x}">`) +
          field("y", `<input type="number" data-mark-f="y" value="${m.y}">`) +
          field(
            "Sprite",
            `<select data-mark-f="sprite">${data.chart.sprites.map((s) => `<option ${s.name === m.sprite ? "selected" : ""}>${s.name}</option>`).join("")}</select>`,
          );
        return;
      }
    }
    const counts = { p: 0, b: 0, m: 0 };
    for (const k of sel) counts[k[0]]++;
    el.innerHTML =
      `<h2>${sel.size} selected</h2><p class="muted">${counts.p} perks, ${counts.b} land, ${counts.m} marks. Drag any of them, or use the arrow keys, to move them together.</p>` +
      (counts.p
        ? `<h3>Perks</h3><p class="links">${perkKeys.map((k) => `<a data-goto="${k}">${esc(cur.chart.perks[k.slice(2)].name)}</a>`).join(" ")}</p>`
        : "") +
      (counts.p > 1
        ? `<h3>Set for all ${counts.p} perks</h3>` +
          field(
            "Cost ×",
            '<input type="number" id="bulk-scale" value="1" step="0.05" min="0"><button id="bulk-scale-go">Scale costs</button>',
          )
        : "");
    return;
  }
  const i = Number(perkKeys[0].slice(2));
  const p = cur.chart.perks[i];
  const o = origOf(p);
  const maxName = Math.max(...orig.chart.perks.map((q) => q.name.length));
  const maxEffect = Math.max(...orig.chart.perks.map((q) => q.effect.length));
  const children = cur.chart.perks
    .map((q, k) => [q, k])
    .filter(([q, k]) => q.from === i && k !== ROOT);
  const mine = issues.filter((x) => x.key === `p:${i}`);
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
            (c, ci) =>
              `<option value="${c}" ${c === g.what ? "selected" : ""}>${counterName(c)} (board ${data.chart.boardCounters[ci]})</option>`,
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
  el.innerHTML =
    `<h2>${esc(p.name) || "<i>no name</i>"}</h2><div><span class="badge">#${i}</span>${isPact(i) ? '<span class="badge pact">Pact island</span>' : ""}${isUncharted(i) ? '<span class="badge">Uncharted</span>' : ""}${i === ROOT ? '<span class="badge">Root</span>' : ""}${!o ? '<span class="badge" style="color:var(--wax)">new</span>' : perkChanged(p) ? '<span class="badge" style="color:var(--wax)">changed</span>' : ""}</div>` +
    (mine.length
      ? `<ul class="issues">${mine.map((x) => `<li class="${x.level}">${esc(x.msg)}</li>`).join("")}</ul>`
      : "") +
    "<h3>Perk</h3>" +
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
      `<input type="number" min="0" step="50" data-f="cost" value="${p.cost}"> Guild Points${o && o.cost !== p.cost ? ` <span class="muted">(was ${o.cost})</span>` : ""}`,
    ) +
    field(
      "Flags",
      `<label><input type="checkbox" data-f="secret" ${p.secret ? "checked" : ""}> Secret</label>`,
    ) +
    "<h3>Route</h3>" +
    (i === ROOT
      ? '<p class="muted">The Guild Hall: every route starts here.</p>'
      : field(
          "From",
          `<input list="perk-names" data-f="from" value="${esc(cur.chart.perks[p.from] ? `#${p.from} ${cur.chart.perks[p.from].name}` : `#${p.from}`)}" style="flex:1"><button id="pick-from" title="Click the perk on the chart">Pick</button>`,
        )) +
    field(
      "Region",
      `<select data-f="region">${data.chart.regions.map((r, k) => `<option value="${k}" ${k === regionOf(i) ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select>`,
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
    (o && perkChanged(p) ? '<p><button id="reset-perk">Reset this perk</button></p>' : "") +
    "<h3>Add or delete</h3>" +
    `<p><button id="add-perk-here" title="A new perk linked from this one (A)">Add a perk from here</button> ` +
    `<button id="delete-perk" class="danger" ${deleteBlock(i) ? "disabled" : ""} title="${esc(deleteBlock(i) ?? "Delete this perk (Delete)")}">Delete perk</button></p>` +
    (deleteBlock(i)
      ? `<p class="muted">Can't be deleted: ${esc(deleteBlock(i))}</p>`
      : `<p class="muted">${children.length ? `What links from it will link from ${esc(cur.chart.perks[p.from]?.name ?? "?")} instead. ` : ""}${o ? `Its save bit (${p.bit}) is never given to another perk, so a save that owns it keeps nothing it shouldn't.` : "New: not saved yet."}</p>`);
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
  if (fog) return `${fog.name}'s fog lifts once it's owned: change that under Fog of war first.`;
  const entry = c.regions.find((r) => r.entry === i);
  if (entry && !c.perks.some((_, k) => k !== i && c.perkRegion[k] === c.perkRegion[i]))
    return `it's the last perk of ${entry.name}.`;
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
      if (r.perk >= 0) r.perk = shift(r.perk);
    }
    if (c.areaSurveys) c.areaSurveys = c.areaSurveys.map(shift);
    sel = new Set();
  });
}
/** A new perk linked from perk `from`, beside it, in its region, with the next unused save bit. */
function addPerk(from = ROOT) {
  const c = cur.chart;
  const f = c.perks[from] ?? c.perks[ROOT];
  const bit = Math.max(data.chart.perkBits, ...c.perks.map((p) => p.bit + 1));
  if (bit >= data.chart.perkBitsMax) {
    alert(
      `No save bits left: room for ${data.chart.perkBitsMax} (RF_PERKS_MORE in blob/rf.h). Raise it to add more.`,
    );
    return;
  }
  const names = new Set(c.perks.map((p) => p.name));
  let name = "New perk";
  for (let n = 2; names.has(name); n++) name = `New perk ${n}`;
  const i = c.perks.length;
  mutate(() => {
    c.perks.push({
      name,
      effect: "",
      icon: f.icon || 1,
      x: f.x + 40,
      y: f.y + 40,
      from,
      kind: "SMALL",
      soon: 1,
      cost: from === ROOT ? 500 : Math.max(50, f.cost),
      gates: f.gates.map(() => ({ kind: "G_NONE", n: 0, what: 0, label: null })),
      secret: 0,
      bit,
    });
    c.perkRegion.push(c.perkRegion[from] ?? 0);
    sel = new Set([`p:${i}`]);
  });
  centreOn(c.perks[i]);
  render();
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
  if (t.dataset.region !== undefined) return regionChange(t);
  const [kind, n] = ([...sel][0] ?? "").split(":");
  const i = Number(n);
  if (t.id === "bulk-scale") return;
  if (kind === "b" && t.dataset.blobF)
    return mutate(
      () =>
        (cur.chart.blobs[i][t.dataset.blobF] =
          t.dataset.blobF === "style" ? t.value : Number(t.value)),
    );
  if (kind === "m" && t.dataset.markF)
    return mutate(
      () =>
        (cur.chart.marks[i][t.dataset.markF] =
          t.dataset.markF === "sprite" ? t.value : Number(t.value)),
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
  const t = e.target;
  if (t.dataset.goto) return select(t.dataset.goto, true);
  if (t.id === "pick-from") {
    picking = true;
    $("#pick-banner").hidden = false;
    return render();
  }
  if (t.id === "reset-perk") {
    const i = Number([...sel][0].slice(2));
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
  if (t.id === "add-perk-here") return addPerk(Number([...sel][0].slice(2)));
  if (t.id === "delete-perk") return deletePerk(Number([...sel][0].slice(2)));
  if (t.id === "bulk-scale-go") {
    const k = Number($("#bulk-scale").value);
    if (!(k >= 0)) return;
    return mutate(() => {
      for (const key of sel) {
        if (!key.startsWith("p:")) continue;
        const p = cur.chart.perks[key.slice(2)];
        p.cost = Math.round((p.cost * k) / 50) * 50;
      }
    });
  }
});
function select(key, centre = false) {
  sel = new Set([key]);
  if (centre) centreOn(itemOf(key));
  render();
}
$("#perk-list").addEventListener("click", (e) => {
  const li = e.target.closest("li");
  if (li) select(`p:${li.dataset.perk}`, true);
});
$("#add-perk").addEventListener("click", () => {
  const k = [...sel][0];
  addPerk(sel.size === 1 && k.startsWith("p:") ? Number(k.slice(2)) : ROOT);
});
for (const id of ["#search", "#only-issues", "#only-changed"])
  $(id).addEventListener("input", () => render());
for (const box of document.querySelectorAll("[data-layer]")) {
  box.addEventListener("change", () => {
    layers[box.dataset.layer] = box.checked;
    render();
  });
}
for (const box of document.querySelectorAll("[data-unlock]")) {
  box.addEventListener("change", () => {
    unlocked[box.dataset.unlock] = box.checked;
    if (!box.checked) sel = new Set([...sel].filter((k) => k[0] !== box.dataset.unlock[0]));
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
    <p class="lede">Zenny: a percent of the rank's pay for the quest's stars (rank_pay), by weight; a quest of no rank (Training School, Treasure Hunting, Subjugation, Challenge) pays a share of its own. Pieces: cards in 100 that pay a piece of equipment, without and with the Armory perk.</p>
    <h3>bonus_percent (by weight)</h3>${numGrid("bonus_percent", [""], ["0", "1", "2", "3"])}
    <h3>rank_pay (by stars)</h3>${numGrid(
      "rank_pay",
      ["Low", "High", "G"],
      Array.from({ length: 12 }, (_, i) => `${i}★`),
    )}
    <h3>piece_percent</h3>${numGrid("piece_percent", ["Without Armory", "With Armory"], ["Light", "Medium", "Heavy"])}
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
  const landMoved = cur.chart.blobs.filter(
    (b, i) => JSON.stringify(b) !== JSON.stringify(orig.chart.blobs[i]),
  ).length;
  const marksMoved = cur.chart.marks.filter(
    (m, i) => JSON.stringify(m) !== JSON.stringify(orig.chart.marks[i]),
  ).length;
  if (landMoved) out.push({ text: `${landMoved} pieces of land changed` });
  if (marksMoved) out.push({ text: `${marksMoved} marks changed` });
  if (moved || landMoved || marksMoved)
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
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? "");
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
  if (e.key === "Escape") {
    picking = false;
    $("#pick-banner").hidden = true;
    sel = new Set();
    return render();
  }
  const perkSel =
    sel.size === 1 && [...sel][0].startsWith("p:") ? Number([...sel][0].slice(2)) : -1;
  if (tab === "perks" && perkSel >= 0 && (e.key === "Delete" || e.key === "Backspace")) {
    e.preventDefault();
    return deletePerk(perkSel);
  }
  if (tab === "perks" && (e.key === "a" || e.key === "A") && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    return addPerk(perkSel >= 0 ? perkSel : ROOT);
  }
  const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (dirs[e.key] && sel.size) {
    e.preventDefault();
    const [dx, dy] = dirs[e.key].map((v) => v * (e.shiftKey ? 10 : 1));
    mutate(
      () => {
        for (const k of sel) {
          const o = itemOf(k);
          o.x += dx;
          o.y += dy;
        }
      },
      `nudge:${[...sel].join()}`,
    );
  }
});
window.addEventListener("beforeunload", (e) => {
  if (dirty()) e.preventDefault();
});

// ---------------------------------------------------------------------------

let renderedNames = "";
let renderedDrawer = "";
let drawerDirty = false;
function render(opts = {}) {
  const curJson = JSON.stringify(cur);
  const isDirty = curJson !== origJson();
  $("#status").textContent = isDirty ? "Unsaved changes" : "Saved";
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
    renderList();
    if (opts.inspector !== false) renderInspector(issues);
  } else if (tab === "pact" && opts.pact !== false) renderPact();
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
        const n = reapply(JSON.parse(base), JSON.parse(old), next);
        if (
          n &&
          confirm(
            `The files changed on disk since your last visit. Put your ${n} unsaved edit${n === 1 ? "" : "s"} back on top of them?`,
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
