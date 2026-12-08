// Fog lab: five ways of drawing the Guild perks chart's fog, on the chart's own data, at the PSP's
// resolution and only with the blob's tool, translucent rectangle fills, so a fill count says what
// a way costs against the frame's budget (blob/perks.c, FILL_BUDGET). The shape every way draws is
// blob/perks.c's: each cell of the view takes its nearest land from a coarse grid; clear near
// revealed land, thickening over a ramp to a bank over hidden land and the open sea.

// The screen, as blob/perks.c lays it out.
const W = 480;
const H = 272;
const CX0 = 9;
const CY0 = 32;
const CX1 = 471;
const CY1 = 265;
const MID_X = 240;
const MID_Y = 138;
const FILL_BUDGET = 2500;
const SEA = [0x1b, 0x36, 0x48];
const RULED = [0x82, 0xc3, 0xdc];
const SEA_LAND = [
  [
    [0x9e, 0x7c, 0x44],
    [0xe2, 0xcb, 0x8c],
    [0xd2, 0xb6, 0x72],
  ],
  [
    [0x3d, 0x6e, 0x34],
    [0x6e, 0xa8, 0x4e],
    [0x55, 0x8c, 0x3c],
  ],
  [
    [0x20, 0x52, 0x3c],
    [0x38, 0x84, 0x5c],
    [0x2a, 0x6a, 0x48],
  ],
  [
    [0x3e, 0x48, 0x3c],
    [0x64, 0x72, 0x5a],
    [0x50, 0x5d, 0x48],
  ],
  [
    [0xa8, 0x70, 0x30],
    [0xe6, 0xb4, 0x5c],
    [0xd4, 0x9a, 0x42],
  ],
  [
    [0x64, 0x8c, 0xa8],
    [0xe4, 0xf2, 0xfc],
    [0xc4, 0xde, 0xf0],
  ],
  [
    [0x3a, 0x28, 0x26],
    [0x5c, 0x46, 0x44],
    [0x46, 0x34, 0x34],
  ],
  [
    [0x6a, 0x24, 0x20],
    [0xa8, 0x44, 0x3a],
    [0x8a, 0x32, 0x2a],
  ],
];

// ---------------------------------------------------------------------------------------------
// Settings: the fog's shape, shared, and each way's own.

const FIELD = [
  ["clear", "Clear sea", 0, 160, 2, 48, "Chart pixels of clear sea round revealed land."],
  ["ramp", "Ramp", 20, 400, 5, 50, "How far the fog thickens to a full bank."],
  ["cell", "Cell", 8, 64, 4, 32, "The view's cells, in chart pixels at full size."],
  [
    "cellMin",
    "Smallest cell",
    8,
    48,
    1,
    22,
    "Zoomed out, cells double till this many screen pixels.",
  ],
  [
    "coastCell",
    "Coast ⅝ cell",
    0,
    1,
    1,
    1,
    "Zoomed out, keep at least 5/8 of a cell clear by the coast.",
  ],
  ["blur", "Blur", 0, 1, 1, 1, "Blur each cell with the eight round it."],
  [
    "coarse",
    "Coarse grid",
    0,
    1,
    1,
    1,
    "Read distances from the 64-pixel grid (as the blob does), or exactly.",
  ],
];

const VARIANTS = {
  bands: {
    name: "Contour bands",
    hint: "Layered contours",
    note: "Banks one inside the next, each a strip a few pixels tall from where the fog crosses its threshold to where it crosses back; the ends billow on waves.",
    controls: [
      ["layers", "Layers", 1, 8, 1, 4],
      ["tMin", "First threshold", 0, 250, 1, 48],
      ["tMax", "Last threshold", 0, 255, 1, 240],
      ["strip", "Strip height", 1, 12, 1, 4],
      ["alpha", "Layer alpha", 4, 255, 1, 60],
      ["amp1", "Billow, big", 0, 30, 1, 8],
      ["amp2", "Billow, small", 0, 30, 1, 6],
      ["freq", "Billow size", 1, 12, 1, 3, "Waves per 128 chart pixels ÷ 3."],
      ["speed", "Billow speed", 0, 8, 1, 2],
      ["dark", "Outer darkness", 0, 100, 1, 50],
      ["wisps", "Wisps", 0, 1, 1, 1],
    ],
  },
  puffs: {
    name: "Cloud puffs",
    hint: "In the game now",
    note: "Round clouds on a scattered lattice (full jitter, rows staggered), sized and thickened by the fog under each, with a flat bank behind them.",
    controls: [
      ["spacing", "Spacing", 0.4, 2, 0.05, 0.7, "× cell"],
      ["jitter", "Jitter", 0, 1, 0.05, 0.9],
      ["stagger", "Stagger rows", 0, 1, 1, 1],
      ["sizeMin", "Size, thin fog", 0.2, 3, 0.05, 0.25, "× spacing"],
      ["sizeMax", "Size, bank", 0.2, 3, 0.05, 2.55, "× spacing"],
      ["vary", "Size spread", 0, 1, 0.05, 0.35],
      ["steps", "Roundness", 1, 8, 1, 4, "Fills a cloud, each half"],
      ["alpha", "Cloud alpha", 4, 255, 1, 70],
      ["minA", "Least fog", 0, 255, 1, 40],
      ["highlight", "Light top", 0, 1, 1, 1],
      ["bank", "Bank behind", 0, 255, 1, 200, "Threshold, 0 off"],
      ["bankAlpha", "Bank alpha", 0, 255, 1, 120],
      ["drift", "Drift", 0, 20, 1, 5],
      [
        "deepShare",
        "Deep puffs kept",
        0,
        1,
        0.05,
        1,
        "Share of the clouds wholly inside the bank still drawn",
      ],
      [
        "deepBank",
        "Deep bank alpha",
        0,
        255,
        1,
        0,
        "A lighter bank under the full fog, for the clouds left out",
      ],
      ["bankStrip", "Bank strip", 1, 8, 1, 4, "Screen pixels"],
      [
        "deepSteps",
        "Deep roundness",
        1,
        8,
        1,
        3,
        "Fills a cloud, each half, wholly inside the bank",
      ],
      [
        "lod",
        "Rounder when big",
        0,
        40,
        1,
        10,
        "Screen radius a step of roundness: small clouds take fewer fills (0 off)",
      ],
    ],
  },
  scallop: {
    name: "Scalloped banks",
    hint: "Old-map cloud edges",
    note: "A solid bank with round puffs all along its edge, outlined in ink and lit on top: the clouds of an old sea chart.",
    controls: [
      ["threshold", "Edge at", 10, 250, 1, 120],
      ["alpha", "Bank alpha", 30, 255, 1, 235],
      ["radius", "Puff size", 0.2, 1.5, 0.05, 0.6, "× cell"],
      ["vary", "Size spread", 0, 1, 0.05, 0.4],
      ["density", "Puffs an edge", 1, 4, 1, 1],
      ["steps", "Roundness", 2, 8, 1, 4],
      ["outline", "Ink outline", 0, 1, 1, 1],
      ["highlight", "Light top", 0, 1, 1, 1],
      ["shade", "Shade under", 0, 1, 1, 1],
      ["inner", "Inner puffs", 0, 1, 0.05, 0.25, "Share of deep cells with a puff"],
      ["drift", "Drift", 0, 10, 1, 2],
    ],
  },
  dither: {
    name: "Dithered",
    hint: "Pixel stipple",
    note: "Square blocks on or off by an ordered dither of the fog under them, solid colour: pixel-art fog with no translucency.",
    controls: [
      ["block", "Block", 1, 8, 1, 4, "Screen pixels"],
      ["matrix", "Pattern", 0, 3, 1, 1, "0 Bayer 2, 1 Bayer 4, 2 Bayer 8, 3 noise"],
      ["alpha", "Alpha", 30, 255, 1, 200],
      ["bias", "Bias", -128, 128, 1, 0],
      ["twoTone", "Light core", 0, 1, 1, 1],
      ["core", "Core from", 0, 255, 1, 230],
      ["crawl", "Crawl", 0, 1, 1, 0, "Noise moves with time"],
    ],
  },
  hatch: {
    name: "Engraved hatching",
    hint: "Sea-chart lines",
    note: "Horizontal engraved lines, more of them where the fog is thicker, wavy, over a light wash: how old charts shaded the unknown.",
    controls: [
      ["spacing", "Line spacing", 2, 10, 1, 3, "Screen pixels"],
      ["levels", "Levels", 2, 8, 1, 4],
      ["segment", "Segment", 4, 64, 1, 16, "Screen pixels"],
      ["wavy", "Waviness", 0, 4, 1, 1],
      ["thick", "Line height", 1, 3, 1, 1],
      ["lineAlpha", "Line alpha", 20, 255, 1, 150],
      ["ink", "Ink lines", 0, 1, 1, 0, "Dark ink, or pale"],
      ["wash", "Wash from", 0, 255, 1, 60, "Threshold, 0 off"],
      ["washAlpha", "Wash alpha", 0, 255, 1, 90],
      ["cross", "Cross hatch", 0, 1, 1, 1],
    ],
  },
};
const ORDER = Object.keys(VARIANTS);

const defaults = () => ({
  variant: "puffs",
  field: Object.fromEntries(FIELD.map((c) => [c[0], c[5]])),
  ...Object.fromEntries(
    ORDER.map((v) => [v, Object.fromEntries(VARIANTS[v].controls.map((c) => [c[0], c[5]]))]),
  ),
});
let S = defaults();
try {
  const saved = JSON.parse(localStorage.getItem("fog-lab") ?? "null");
  if (saved) {
    for (const k of Object.keys(S)) if (typeof S[k] === "object") Object.assign(S[k], saved[k]);
    if (VARIANTS[saved.variant]) S.variant = saved.variant;
  }
} catch {}
const store = () => localStorage.setItem("fog-lab", JSON.stringify(S));

// ---------------------------------------------------------------------------------------------
// The chart.

let chart;
let blobRegion = [];
let hidden = []; // regions that start hidden
let fog = []; // each region's fog: 255 hidden, 0 clear, between while lifting
let pact = false;
let world = null; // the coarse grid
const view = { x: 0, y: 0, z: 1 };
let now = 0;

function hasReveal(r) {
  const g = chart.regions[r];
  return (g.reveal && g.reveal.kind !== "G_NONE") || g.perk >= 0;
}

function prepare() {
  const { perks, blobs, perkRegion } = chart;
  blobRegion = blobs.map((b) => {
    let best = 0;
    let bd = Infinity;
    perks.forEach((p, q) => {
      const d = (p.x - b.x) ** 2 + (p.y - b.y) ** 2;
      if (d < bd) ((bd = d), (best = q));
    });
    return perkRegion[best];
  });
  hidden = chart.regions.map((_, r) => hasReveal(r) && r !== perkRegion[0]);
  fog = hidden.map((h) => (h ? 255 : 0));
  world = null;
}
const styleIndex = (name) =>
  Math.max(
    0,
    chart.styles.findIndex((s) => s.name === name),
  );
const landBlobs = () => chart.blobs.slice(0, pact ? chart.blobs.length : chart.pactBlobsFirst);

// The coarse grid (blob/perks.c world_fill): half the distance to the nearest land, and its region.
function buildWorld() {
  const blobs = landBlobs();
  const REACH = 288;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const b of blobs) {
    x0 = Math.min(x0, b.x - (b.w >> 1));
    y0 = Math.min(y0, b.y - (b.h >> 1));
    x1 = Math.max(x1, b.x + (b.w >> 1));
    y1 = Math.max(y1, b.y + (b.h >> 1));
  }
  ((x0 -= REACH), (y0 -= REACH), (x1 += REACH), (y1 += REACH));
  const s = 64;
  const cols = Math.trunc((x1 - x0) / s) + 2;
  const rows = Math.trunc((y1 - y0) / s) + 2;
  const d = new Uint8Array(cols * rows).fill(255);
  const r = new Uint8Array(cols * rows).fill(255);
  blobs.forEach((b, k) => {
    const hw = b.w >> 1;
    const hh = b.h >> 1;
    const i0 = Math.max(0, Math.trunc((b.x - hw - REACH - x0) / s));
    const i1 = Math.min(cols, Math.trunc((b.x + hw + REACH - x0) / s) + 1);
    const j0 = Math.max(0, Math.trunc((b.y - hh - REACH - y0) / s));
    const j1 = Math.min(rows, Math.trunc((b.y + hh + REACH - y0) / s) + 1);
    for (let j = j0; j < j1; j++) {
      const dy = Math.max(0, Math.abs(b.y - (y0 + j * s)) - hh);
      for (let i = i0; i < i1; i++) {
        const dx = Math.max(0, Math.abs(b.x - (x0 + i * s)) - hw);
        const n = j * cols + i;
        const dd = dx * dx + dy * dy;
        if (dd >= (2 * d[n]) ** 2) continue;
        d[n] = Math.min(254, Math.trunc(Math.sqrt(dd) / 2));
        r[n] = blobRegion[k];
      }
    }
  });
  world = { x0, y0, s, cols, rows, d, r };
}
function worldAt(x, y) {
  const { x0, y0, s, cols, rows, d, r } = world;
  const fx = x - x0;
  const fy = y - y0;
  const i = Math.floor(fx / s);
  const j = Math.floor(fy / s);
  if (fx < 0 || fy < 0 || i + 1 >= cols || j + 1 >= rows) return [510, 255];
  const n = j * cols + i;
  const tx = (fx - i * s) / s;
  const ty = (fy - j * s) / s;
  const q = [n, n + 1, n + cols, n + cols + 1];
  let at = q[0];
  for (const m of q) if (d[m] < d[at]) at = m;
  const top = d[q[0]] * (1 - tx) + d[q[1]] * tx;
  const bottom = d[q[2]] * (1 - tx) + d[q[3]] * tx;
  return [2 * (top * (1 - ty) + bottom * ty), r[at]];
}
function exactAt(x, y) {
  let best = 520 * 520;
  let region = 255;
  landBlobs().forEach((b, k) => {
    const dx = Math.max(0, Math.abs(b.x - x) - (b.w >> 1));
    const dy = Math.max(0, Math.abs(b.y - y) - (b.h >> 1));
    const dd = dx * dx + dy * dy;
    if (dd < best) ((best = dd), (region = blobRegion[k]));
  });
  return [Math.sqrt(best), region];
}

// ---------------------------------------------------------------------------------------------
// The view and its fog field.

const sx = (x) => MID_X + (x - view.x) * view.z;
const sy = (y) => MID_Y + (y - view.y) * view.z;
const wx = (x) => view.x + (x - MID_X) / view.z;
const wy = (y) => view.y + (y - MID_Y) / view.z;
const detail = () => (view.z >= 240 / 256 ? "FULL" : view.z >= 96 / 256 ? "MID" : "LOW");

// The fog field over the view: cells of g chart pixels, a margin of one all round.
function field() {
  const F = S.field;
  if (!world) buildWorld();
  let g = F.cell;
  while (g * view.z < F.cellMin) g *= 2;
  const ix = Math.floor(wx(CX0) / g) - 1;
  const iy = Math.floor(wy(CY0) / g) - 1;
  const cols = Math.floor(wx(CX1) / g) + 2 - ix;
  const rows = Math.floor(wy(CY1) / g) + 2 - iy;
  const clear = F.coastCell ? Math.max(F.clear, (g * 5) / 8) : F.clear;
  const own = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const [dist, r] = (F.coarse ? worldAt : exactAt)((ix + i) * g + g / 2, (iy + j) * g + g / 2);
      const d = dist - clear;
      const far = r === 255 || d >= F.ramp ? 255 : d <= 0 ? 0 : (d * 255) / F.ramp;
      own[j * cols + i] = r === 255 ? 255 : far + ((255 - far) * fog[r]) / 255;
    }
  const at = (i, j) =>
    own[Math.min(rows - 1, Math.max(0, j)) * cols + Math.min(cols - 1, Math.max(0, i))];
  const a = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const o = at(i, j);
      if (!F.blur) {
        a[j * cols + i] = o;
        continue;
      }
      let sum = 0;
      for (let v = -1; v <= 1; v++)
        for (let u = -1; u <= 1; u++) sum += at(i + u, j + v) * (u ? 1 : 2) * (v ? 1 : 2);
      a[j * cols + i] = o ? Math.min(sum / 16, o + 0x50) : 0;
    }
  // The fog at a chart point: between the cells' middles, both ways.
  const sample = (x, y) => {
    const fx = (x - (ix * g + g / 2)) / g;
    const fy = (y - (iy * g + g / 2)) / g;
    const i = Math.min(cols - 2, Math.max(0, Math.floor(fx)));
    const j = Math.min(rows - 2, Math.max(0, Math.floor(fy)));
    const tx = Math.min(1, Math.max(0, fx - i));
    const ty = Math.min(1, Math.max(0, fy - j));
    const n = j * cols + i;
    const top = a[n] * (1 - tx) + a[n + 1] * tx;
    const bottom = a[n + cols] * (1 - tx) + a[n + cols + 1] * tx;
    return top * (1 - ty) + bottom * ty;
  };
  return { g, ix, iy, cols, rows, own, a, at, sample };
}

// ---------------------------------------------------------------------------------------------
// Drawing: fills only, clipped to the chart and counted.

function painter(ctx) {
  const p = {
    count: 0,
    fill(x, y, w, h, c, alpha = 255) {
      x = Math.round(x);
      y = Math.round(y);
      w = Math.round(w);
      h = Math.round(h);
      if (x < CX0) ((w -= CX0 - x), (x = CX0));
      if (y < CY0) ((h -= CY0 - y), (y = CY0));
      if (x + w > CX1) w = CX1 - x;
      if (y + h > CY1) h = CY1 - y;
      if (w <= 0 || h <= 0) return;
      p.count++;
      ctx.globalAlpha = Math.max(0, Math.min(255, alpha)) / 255;
      ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
      ctx.fillRect(x, y, w, h);
    },
    // A round shape of non-overlapping bands, `steps` each half, so it's one even alpha.
    disc(cx, cy, rx, ry, steps, c, alpha) {
      if (rx < 1 || ry < 1) return;
      const n = 2 * steps - 1;
      const bh = (2 * ry) / n;
      for (let k = 0; k < n; k++) {
        const y0 = cy - ry + k * bh;
        const y1 = cy - ry + (k + 1) * bh;
        const t = ((y0 + y1) / 2 - cy) / ry;
        const half = rx * Math.sqrt(Math.max(0, 1 - t * t));
        const ya = Math.round(y0);
        const yb = Math.round(y1);
        if (yb > ya) p.fill(cx - half, ya, 2 * half, yb - ya, c, alpha);
      }
    },
  };
  return p;
}
const mix = (a) => {
  a ^= a >>> 15;
  a = Math.imul(a, 0x2c1b3c6d);
  a ^= a >>> 12;
  a = Math.imul(a, 0x297a2d39);
  a ^= a >>> 15;
  return a >>> 0;
};
const hash = (i, j, salt = 0) => mix(((i * 131) ^ (j * 977) ^ (salt * 7919)) >>> 0);
// A smooth wave about 0, `amp` either way, over 128 ticks (blob/perks.c, wave).
const wave = (t, amp) => {
  t = ((Math.trunc(t) % 128) + 128) % 128;
  const x = t < 64 ? t - 32 : 96 - t;
  return (((x * (64 - Math.abs(x))) / 32) * amp) / 32;
};
const lerp = (a, b, t) => a.map((v, k) => Math.round(v + (b[k] - v) * t));

function drawChart(p, ctx) {
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  p.fill(CX0, CY0, CX1 - CX0, CY1 - CY0, SEA);
  // The ruled lines.
  const ox = (((sx(0) - CX0) % 24) + 24) % 24;
  const oy = (((sy(0) - CY0) % 24) + 24) % 24;
  for (let x = CX0 + ox; x < CX1; x += 24) p.fill(x, CY0, 1, CY1 - CY0, RULED, 0x22);
  for (let y = CY0 + oy; y < CY1; y += 24) p.fill(CX0, y, CX1 - CX0, 1, RULED, 0x22);
  // The land: shoals, coast, land and inland, as blob/perks.c's land().
  const d = detail();
  const rings = [8, 4, 1, 0, -7];
  const shoal = [
    [0x38, 0x86, 0x98],
    [0x5c, 0xb6, 0xbc],
  ];
  const blobs = landBlobs();
  for (let r = 0; r < 5; r++) {
    if (d !== "FULL" && (r === 1 || r === 4)) continue;
    const e = d === "FULL" ? rings[r] : r === 0 ? 3 : rings[r];
    const a = r === 0 ? 0x88 : r === 1 ? 0xb8 : 0xff;
    blobs.forEach((b, k) => {
      const reg = blobRegion[k];
      if (fog[reg] === 255) return;
      const c = r < 2 ? shoal[r] : SEA_LAND[styleIndex(b.style)][r - 2];
      const x = sx(b.x);
      const y = sy(b.y);
      const w = b.w * view.z;
      const h = b.h * view.z;
      if (
        x + w / 2 + 10 < CX0 ||
        x - w / 2 - 10 > CX1 ||
        y + h / 2 + 10 < CY0 ||
        y - h / 2 - 10 > CY1
      )
        return;
      if (r === 4 && (w < 21 || h < 21)) return;
      const cc = Math.trunc(Math.min(w, h) / 4);
      const X = x - w / 2 - e;
      const Y = y - h / 2 - e;
      const WW = w + 2 * e;
      const HH = h + 2 * e;
      if (d === "LOW") return p.fill(X, Y, WW, HH, c, a);
      p.fill(X + cc, Y, WW - 2 * cc, HH, c, a);
      p.fill(X, Y + cc, WW, HH - 2 * cc, c, a);
      p.fill(X + cc / 2, Y + cc / 2, WW - cc, HH - cc, c, a);
    });
  }
  // The seals, as dots.
  chart.perks.forEach((q, k) => {
    if (fog[chart.perkRegion[k]] === 255) return;
    if (!pact && k >= chart.pactFirst && k < chart.pactFirst + chart.pactPerks) return;
    const s = d === "FULL" ? 12 : d === "MID" ? 8 : 3;
    const x = sx(q.x);
    const y = sy(q.y);
    if (x < CX0 - 8 || x > CX1 + 8 || y < CY0 - 8 || y > CY1 + 8) return;
    p.fill(x - s / 2, y - s / 2, s, s, [0xf0, 0xe2, 0xc0]);
    if (d !== "LOW") p.fill(x - s / 2 + 2, y - s / 2 + 2, s - 4, s - 4, [0x9a, 0x34, 0x24]);
  });
}

// The runs along one row of samples where they're at or past `t`: [from, to] in screen pixels.
function runs(v, xs, t, end) {
  const out = [];
  let inside = v[0] >= t;
  let from = xs[0];
  for (let i = 1; i <= v.length; i++) {
    const now = i < v.length && v[i] >= t;
    if (now && !inside) {
      inside = true;
      from = xs[i - 1] + ((xs[i] - xs[i - 1]) * (t - v[i - 1])) / (v[i] - v[i - 1]);
    } else if (!now && inside) {
      inside = false;
      out.push([
        from,
        i === v.length
          ? end
          : xs[i - 1] + ((xs[i] - xs[i - 1]) * (v[i - 1] - t)) / (v[i - 1] - v[i]),
      ]);
    }
  }
  return out;
}
// A row of samples across the view at screen row `y`, one a cell.
function rowSamples(f, y) {
  const v = [];
  const xs = [];
  const yy = wy(y);
  for (let i = 0; i < f.cols; i++) {
    const x = (f.ix + i) * f.g + f.g / 2;
    xs.push(sx(x));
    v.push(f.sample(x, yy));
  }
  return { v, xs, end: CX1 + 40 };
}
// A flat bank where the fog is past `t`, in strips `strip` tall.
function bank(p, f, t, strip, c, alpha) {
  for (let y = CY0; y < CY1; y += strip) {
    const { v, xs, end } = rowSamples(f, y + strip / 2);
    for (const [a, b] of runs(v, xs, t, end)) p.fill(a, y, b - a, strip, c, alpha);
  }
}

const FOG = [0x9c, 0xc2, 0xd4];
const FOG_DARK = [0x6c, 0x92, 0xa8];
const FOG_LIGHT = [0xd4, 0xea, 0xf4];
const PALE = [0xe4, 0xf2, 0xf8];
const INK = [0x14, 0x24, 0x30];

const DRAW = {
  bands(p, f, o) {
    const n = o.layers;
    for (let y = CY0; y < CY1; y += o.strip) {
      const { v, xs, end } = rowSamples(f, y + o.strip / 2);
      const yy = wy(y + o.strip / 2);
      const h = yy * o.freq;
      const h2 = (yy * o.freq * 5) / 12;
      for (let l = 0; l < n; l++) {
        const t = n === 1 ? o.tMin : o.tMin + ((o.tMax - o.tMin) * l) / (n - 1);
        const base = lerp(FOG_DARK, FOG, 1 - o.dark / 100);
        const c = n === 1 ? FOG : lerp(base, FOG_LIGHT, l / (n - 1));
        const sp = (now * o.speed) / 4;
        const w0 = (wave(h + sp + l * 40, o.amp1) + wave(h2 - sp + l * 17, o.amp2)) * view.z;
        const w1 =
          (wave(h + sp + l * 40 + 64, o.amp1) + wave(h2 - sp + l * 17 + 50, o.amp2)) * view.z;
        for (const [a, b] of runs(v, xs, t, end))
          p.fill(a - w0, y, b - a + w0 + w1, o.strip, c, o.alpha);
      }
    }
    if (o.wisps && detail() !== "LOW") wisps(p, f);
  },
  puffs(p, f, o) {
    const strip = o.bankStrip ?? 2;
    if (o.bank) bank(p, f, o.bank, strip, FOG, o.bankAlpha);
    if (o.deepBank) bank(p, f, 250, strip, FOG_LIGHT, o.deepBank);
    const s = f.g * o.spacing;
    const i0 = Math.floor(wx(CX0) / s) - 2;
    const i1 = Math.floor(wx(CX1) / s) + 2;
    const j0 = Math.floor(wy(CY0) / s) - 2;
    const j1 = Math.floor(wy(CY1) / s) + 2;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const k = hash(i, j, 1);
        const jx = (((k & 255) / 255 - 0.5) * o.jitter + (o.stagger && j & 1 ? 0.5 : 0)) * s;
        const jy = (((k >>> 8) & 255) / 255 - 0.5) * o.jitter * s;
        const x = i * s + jx;
        const y = j * s + jy;
        const a = f.sample(x, y);
        if (a < o.minA) continue;
        const t = a / 255;
        const size =
          s *
          (o.sizeMin + (o.sizeMax - o.sizeMin) * t) *
          (1 + (((k >>> 16) & 255) / 255 - 0.5) * o.vary);
        const r = (size * view.z) / 2;
        const dx = wave(now / 3 + (k >>> 4), o.drift) * view.z;
        const dy = wave(now / 4 + (k >>> 9) + 40, o.drift * 0.6) * view.z;
        const cx = sx(x) + dx;
        const cy = sy(y) + dy;
        if (cx + r < CX0 || cx - r > CX1 || cy + r < CY0 || cy - r > CY1) continue;
        const reach = size / 2;
        const deep =
          a >= 250 &&
          Math.min(
            f.sample(x - reach, y),
            f.sample(x + reach, y),
            f.sample(x, y - reach),
            f.sample(x, y + reach),
          ) >= 250;
        if (deep && ((k >>> 24) & 255) / 256 >= (o.deepShare ?? 1)) continue;
        let steps = deep ? (o.deepSteps ?? o.steps) : o.steps;
        if (o.lod) steps = Math.max(1, Math.min(steps, Math.ceil(r / o.lod)));
        p.disc(cx, cy, r, r * 0.8, steps, FOG, o.alpha * t);
        if (o.highlight && t > 0.4 && detail() !== "LOW")
          p.disc(
            cx - r * 0.2,
            cy - r * 0.25,
            r * 0.6,
            r * 0.45,
            Math.max(1, steps - 1),
            FOG_LIGHT,
            o.alpha * 0.6 * t,
          );
      }
  },
  scallop(p, f, o) {
    // The puffs: where the fog crosses the edge between two cells' middles, across and down, and
    // a few deep inside.
    const T = o.threshold;
    const puffs = [];
    for (let j = 0; j < f.rows; j++)
      for (let i = 0; i < f.cols; i++) {
        const a = f.a[j * f.cols + i];
        const cx = (f.ix + i) * f.g + f.g / 2;
        const cy = (f.iy + j) * f.g + f.g / 2;
        for (const [di, dj] of [
          [1, 0],
          [0, 1],
        ]) {
          if (i + di >= f.cols || j + dj >= f.rows) continue;
          const b = f.a[(j + dj) * f.cols + i + di];
          if ((a - T) * (b - T) >= 0) continue;
          const t = (T - a) / (b - a);
          for (let m = 0; m < o.density; m++) {
            const k = hash(i * 2 + di, j * 2 + dj, m + 3);
            const along = (((k & 255) / 255 - 0.5) * f.g) / (o.density > 1 ? 1 : 2);
            puffs.push({
              x: cx + di * t * f.g + (dj ? along : 0),
              y: cy + dj * t * f.g + (di ? along : 0),
              k,
            });
          }
        }
        if (a >= 250 && (hash(i, j, 9) & 1023) / 1023 < o.inner)
          puffs.push({ x: cx, y: cy, k: hash(i, j, 11), inner: true });
      }
    const r0 = f.g * o.radius * view.z;
    const at = puffs
      .map((q) => {
        const r = r0 * (1 + (((q.k >>> 12) & 255) / 255 - 0.5) * o.vary);
        return {
          x: sx(q.x) + wave(now / 3 + (q.k >>> 4), o.drift) * view.z,
          y: sy(q.y) + wave(now / 4 + (q.k >>> 9), o.drift * 0.6) * view.z,
          r,
          inner: q.inner,
        };
      })
      .filter((q) => q.x + q.r > CX0 && q.x - q.r < CX1 && q.y + q.r > CY0 && q.y - q.r < CY1);
    const steps = detail() === "LOW" ? Math.min(o.steps, 3) : o.steps;
    if (o.outline)
      for (const q of at)
        if (!q.inner) p.disc(q.x, q.y, q.r + 1, q.r * 0.8 + 1, steps, INK, o.alpha);
    bank(p, f, T, 2, FOG, o.alpha);
    for (const q of at) {
      if (o.shade && !q.inner)
        p.disc(q.x + 1, q.y + q.r * 0.25, q.r * 0.9, q.r * 0.6, steps, FOG_DARK, o.alpha);
      p.disc(q.x, q.y, q.r, q.r * 0.8, steps, FOG, o.alpha);
      if (o.highlight && detail() !== "LOW")
        p.disc(
          q.x - q.r * 0.25,
          q.y - q.r * 0.3,
          q.r * 0.55,
          q.r * 0.4,
          Math.max(2, steps - 2),
          FOG_LIGHT,
          o.alpha,
        );
    }
  },
  dither(p, f, o) {
    const b = o.block;
    const B2 = [0, 2, 3, 1];
    const bayer = (n) => {
      let m = [[0]];
      while (m.length < n) {
        const s = m.length;
        const next = Array.from({ length: 2 * s }, () => new Array(2 * s));
        for (let y = 0; y < s; y++)
          for (let x = 0; x < s; x++)
            for (let q = 0; q < 4; q++)
              next[y + (q >> 1) * s][x + (q & 1) * s] = 4 * m[y][x] + B2[q];
        m = next;
      }
      return m;
    };
    const n = [2, 4, 8, 8][o.matrix];
    const M = bayer(n);
    // Blocks anchored to the chart, so the pattern moves with it.
    const ox = ((Math.round(sx(0)) % b) + b) % b;
    const oy = ((Math.round(sy(0)) % b) + b) % b;
    const t0 = o.crawl ? Math.trunc(now / 8) : 0;
    for (let y = CY0 - b + oy; y < CY1; y += b) {
      const by = Math.round((y - sy(0)) / b);
      let run = null;
      let runCore = null;
      const flush = (x) => {
        if (run !== null) p.fill(run, y, x - run, b, FOG, o.alpha);
        if (runCore !== null) p.fill(runCore, y, x - runCore, b, FOG_LIGHT, o.alpha);
        run = runCore = null;
      };
      for (let x = CX0 - b + ox; x < CX1 + b; x += b) {
        const bx = Math.round((x - sx(0)) / b);
        const a = f.sample(wx(x + b / 2), wy(y + b / 2));
        const th =
          o.matrix === 3
            ? hash(bx, by, t0) & 255
            : ((M[((by % n) + n) % n][((bx % n) + n) % n] + 0.5) * 256) / (n * n);
        const on = a + o.bias > th && a > 4;
        const core = o.twoTone && on && a >= o.core && ((bx + by) & 1) === 0;
        if (core) {
          if (run !== null) (p.fill(run, y, x - run, b, FOG, o.alpha), (run = null));
          if (runCore === null) runCore = x;
        } else if (on) {
          if (runCore !== null)
            (p.fill(runCore, y, x - runCore, b, FOG_LIGHT, o.alpha), (runCore = null));
          if (run === null) run = x;
        } else flush(x);
      }
      flush(CX1 + b);
    }
  },
  hatch(p, f, o) {
    if (o.wash) bank(p, f, o.wash, 2, FOG, o.washAlpha);
    const c = o.ink ? INK : PALE;
    const sp = o.spacing;
    const oy = ((Math.round(sy(0)) % sp) + sp) % sp;
    const order = (k, n) => {
      // An even spread of which lines show first: a bit-reversed count.
      let r = 0;
      let bits = Math.ceil(Math.log2(n));
      for (let b = 0; b < bits; b++) r |= ((k >> b) & 1) << (bits - 1 - b);
      return r % n;
    };
    for (let y = CY0 - sp + oy; y < CY1; y += sp) {
      const k = Math.round((y - sy(0)) / sp);
      const level = order(((k % o.levels) + o.levels) % o.levels, o.levels);
      const th = ((level + 0.5) * 255) / o.levels;
      const seg = o.segment;
      const ox = ((Math.round(sx(0)) % seg) + seg) % seg;
      for (let x = CX0 - seg + ox; x < CX1; x += seg) {
        const a = f.sample(wx(x + seg / 2), wy(y));
        if (a < th) continue;
        const sx0 = Math.round((x - sx(0)) / seg);
        const dy = o.wavy ? Math.round(wave(sx0 * 23 + k * 11 + now / 4, o.wavy)) : 0;
        p.fill(x, y + dy, seg, o.thick, c, o.lineAlpha);
      }
    }
    if (o.cross) {
      const vs = sp * 2;
      const ox = ((Math.round(sx(0)) % vs) + vs) % vs;
      for (let x = CX0 - vs + ox; x < CX1; x += vs) {
        let from = null;
        for (let y = CY0; y <= CY1; y += 4) {
          const on = y < CY1 && f.sample(wx(x), wy(y)) >= 250;
          if (on && from === null) from = y;
          if (!on && from !== null)
            (p.fill(x, from, 1, y - from, c, o.lineAlpha * 0.6), (from = null));
        }
      }
    }
  },
};

// Pale drifting wisps deep in the bank, each anywhere in its cell (blob/perks.c).
function wisps(p, f) {
  const cell = f.g * view.z;
  for (let j = 1; j + 1 < f.rows; j++)
    for (let i = 1; i + 1 < f.cols; i++) {
      if (
        Math.min(f.at(i, j), f.at(i - 1, j), f.at(i + 1, j), f.at(i, j - 1), f.at(i, j + 1)) < 255
      )
        continue;
      const k = mix((((f.ix + i) * 131) >>> 0) + (((f.iy + j) * 977) >>> 0));
      if (!(k & 1)) continue;
      const x = sx((f.ix + i) * f.g + f.g / 2) + ((((k >>> 4) & 63) - 32) * cell) / 64;
      const y = sy((f.iy + j) * f.g + f.g / 2) + ((((k >>> 10) & 63) - 32) * cell) / 64;
      const len = (cell * (8 + ((k >>> 16) & 7))) / 10;
      const dx = wave(now / 2 + k, 10) * view.z;
      p.fill(x + dx - len / 2, y - 1, len, 3, PALE, 0x26);
      p.fill(x + dx - len / 3, y - 3, (len * 2) / 3, 2, PALE, 0x1c);
      p.fill(x + dx - len / 4 + 3, y + 2, len / 2, 2, PALE, 0x1c);
    }
}

function render(canvas, variant) {
  const ctx = canvas.getContext("2d");
  const p = painter(ctx);
  drawChart(p, ctx);
  const land = p.count;
  const f = field();
  DRAW[variant](p, f, S[variant]);
  // The card border's edge, so the chart's frame reads.
  ctx.globalAlpha = 1;
  ctx.strokeStyle = "#a88446";
  ctx.strokeRect(CX0 - 0.5, CY0 - 0.5, CX1 - CX0 + 1, CY1 - CY0 + 1);
  return { land, fog: p.count - land };
}

// ---------------------------------------------------------------------------------------------
// The page.

const $ = (id) => document.getElementById(id);
const canvas = $("view");
let playing = true;
let dirty = true;

function slider(host, [key, label, min, max, step, , hint], obj) {
  const row = document.createElement("label");
  if (min === 0 && max === 1 && step === 1) {
    row.className = "check";
    row.innerHTML = `<input type="checkbox"> ${label}`;
    const input = row.querySelector("input");
    input.checked = !!obj[key];
    input.oninput = () => ((obj[key] = input.checked ? 1 : 0), changed());
  } else {
    row.className = "slider";
    row.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="${step}"><output></output>`;
    const input = row.querySelector("input");
    const out = row.querySelector("output");
    input.value = obj[key];
    out.textContent = obj[key];
    input.oninput = () => {
      obj[key] = Number(input.value);
      out.textContent = input.value;
      changed();
    };
  }
  if (hint) row.title = hint;
  host.append(row);
}
function controls() {
  const v = VARIANTS[S.variant];
  $("variantNote").textContent = v.note;
  const host = $("variantControls");
  host.replaceChildren();
  for (const c of v.controls) slider(host, c, S[S.variant]);
  for (const b of $("variants").children) b.classList.toggle("on", b.dataset.v === S.variant);
}
function changed() {
  store();
  dirty = true;
  $("dump").value = JSON.stringify({
    field: S.field,
    [S.variant]: S[S.variant],
    variant: S.variant,
  });
}

function regionsRow() {
  const host = $("regions");
  host.replaceChildren();
  const pactBox = document.createElement("label");
  pactBox.className = "check";
  pactBox.innerHTML = `<input type="checkbox"${pact ? " checked" : ""}> Hunter's Pact`;
  pactBox.querySelector("input").oninput = (e) => (
    (pact = e.target.checked),
    (world = null),
    (dirty = true)
  );
  host.append(pactBox);
  chart.regions.forEach((g, r) => {
    if (!hidden[r]) return;
    const b = document.createElement("button");
    const label = () =>
      (b.textContent = `${g.name}: ${fog[r] === 255 ? "hidden" : fog[r] === 0 ? "revealed" : "lifting"}`);
    label();
    b.title = "Hidden → lift (as the game does, over about a second) → hidden again";
    b.onclick = () => {
      if (fog[r] === 255) fog[r] = 254;
      else fog[r] = 255;
      label();
      dirty = true;
    };
    b.dataset.region = r;
    host.append(b);
  });
}

let compareCanvases = [];
function compareView() {
  const host = $("compare");
  host.hidden = !$("compareOn").checked;
  host.replaceChildren();
  compareCanvases = [];
  if (host.hidden) return;
  for (const v of ORDER) {
    const fig = document.createElement("figure");
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    c.onclick = () => ((S.variant = v), controls(), changed());
    const cap = document.createElement("figcaption");
    fig.append(c, cap);
    host.append(fig);
    compareCanvases.push({ v, c, cap });
  }
}

function frame() {
  let lifting = false;
  fog.forEach((v, r) => {
    if (v && v !== 255) {
      fog[r] = Math.max(0, v - 6);
      lifting = true;
    }
  });
  if (lifting) {
    dirty = true;
    for (const b of $("regions").querySelectorAll("button")) {
      const r = Number(b.dataset.region);
      b.textContent = `${chart.regions[r].name}: ${fog[r] === 255 ? "hidden" : fog[r] === 0 ? "revealed" : "lifting"}`;
    }
  }
  if (!dirty && !playing) return;
  dirty = false;
  const { land, fog: fills } = render(canvas, S.variant);
  const total = land + fills;
  $("stats").innerHTML =
    `zoom <b>${(view.z * 256).toFixed(0)}/256</b> · fills: land <b>${land}</b> + fog <b>${fills}</b> = <b class="${total > FILL_BUDGET ? "over" : ""}">${total}</b> of ${FILL_BUDGET}`;
  for (const { v, c, cap } of compareCanvases) {
    const s = render(c, v);
    const all = s.land + s.fog;
    cap.textContent = `${VARIANTS[v].name}: ${s.fog} fog fills, ${all} in all${all > FILL_BUDGET ? " (over the budget)" : ""}`;
  }
}

// The clock: 30 ticks a second, as the game's frames.
let last = performance.now();
let acc = 0;
function tick(t) {
  if (playing) {
    acc += t - last;
    while (acc > 1000 / 30) ((acc -= 1000 / 30), now++);
  }
  last = t;
  frame();
  requestAnimationFrame(tick);
}

function wire() {
  const vhost = $("variants");
  for (const v of ORDER) {
    const b = document.createElement("button");
    b.dataset.v = v;
    b.innerHTML = `${VARIANTS[v].name}<small>${VARIANTS[v].hint}</small>`;
    b.onclick = () => ((S.variant = v), controls(), changed());
    vhost.append(b);
  }
  for (const c of FIELD) slider($("fieldControls"), c, S.field);
  for (const b of document.querySelectorAll("[data-zoom]"))
    b.onclick = () => ((view.z = Number(b.dataset.zoom)), (dirty = true));
  $("home").onclick = () => ((view.x = 0), (view.y = 0), (dirty = true));
  $("play").onclick = () => {
    playing = !playing;
    $("play").textContent = playing ? "Pause" : "Play";
    $("play").classList.toggle("on", playing);
  };
  $("compareOn").oninput = () => ((dirty = true), compareView());
  $("copy").onclick = () => navigator.clipboard?.writeText($("dump").value);
  $("reset").onclick = () => {
    const d = defaults();
    S[S.variant] = d[S.variant];
    S.field = d.field;
    $("fieldControls").replaceChildren();
    for (const c of FIELD) slider($("fieldControls"), c, S.field);
    controls();
    changed();
  };
  let drag = null;
  canvas.onpointerdown = (e) => {
    drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    const k = W / canvas.getBoundingClientRect().width;
    view.x = drag.vx - ((e.clientX - drag.x) * k) / view.z;
    view.y = drag.vy - ((e.clientY - drag.y) * k) / view.z;
    dirty = true;
  };
  canvas.onpointerup = () => (drag = null);
  canvas.onwheel = (e) => {
    e.preventDefault();
    view.z = Math.min(1, Math.max(1 / 8, view.z * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    dirty = true;
  };
}

async function start() {
  const res = await fetch("/api/data");
  chart = (await res.json()).chart;
  prepare();
  wire();
  regionsRow();
  controls();
  changed();
  // Exposed for checking from the console.
  window.fogLab = { S, view, render, VARIANTS };
  requestAnimationFrame(tick);
}
start();
