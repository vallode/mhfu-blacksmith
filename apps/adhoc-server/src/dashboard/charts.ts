/** The Overview's charts, drawn as SVG. */
import { MEMORY_GUIDE } from "../memory.js";
import { byId, color, refreshColors } from "./page.js";
import { fold, group, groupLine } from "./samples.js";
import { RECENT, currentMinute, serverColor, servers, state, storeOf } from "./state.js";
import { bytes, clock, compact, day, esc, int, ms, pct, rate, skelText } from "./text.js";
import { DAY, HOUR, MINUTE, hourOf, shiftDays, timeTicks } from "./time.js";
import type { Sample } from "../monitor.js";
import type { ServerView } from "../servers.js";
import type { Point } from "./samples.js";
import type { Store } from "./state.js";

export interface Series {
  k: string;
  label: string;
  /** Its colour's token. */
  c: string;
  /** Its bars hang below 0. */
  down?: boolean;
}
interface Margins {
  l: number;
  r: number;
  t: number;
  b: number;
}

/** Where a chart's points are, for the pointer over it. */
interface Geometry {
  list: Point[];
  x: (t: number) => number;
  y: (v: number) => number;
  start: number;
  end: number;
  span: number;
  m: Margins;
  pw: number;
  unit: number;
  grouped: boolean;
  half: number;
  series: Series[];
  many: boolean;
}
interface ChartSpec {
  id: string;
  title: string;
  allTitle?: string;
  sub: string;
  int?: boolean;
  /** A fold has the most of its samples, not their mean. */
  most?: boolean;
  /** Its series say themselves what a fold has of them. */
  named?: boolean;
  minTop: number;
  fmt: (n: number) => string;
  /** A usual figure, for the legend's width until there are any. */
  usual: number;
  axis?: (n: number) => string;
  bars?: boolean;
  area?: boolean;
  guide?: { at: number; label: string };
  /** With several servers: the field each has a line of, and the one line for all. */
  each?: keyof Sample;
  all?: Series;
  series: Series[];
}

/** A chart on the page. */
interface Chart extends ChartSpec {
  idx: number;
  plot: HTMLElement;
  svg: HTMLElement;
  tip: HTMLElement;
  name: HTMLElement;
  legend: HTMLElement;
  /** The pointer over it, in px from its left. */
  mouse: number | null;
  geo?: Geometry | null;
}

if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
  const scheme = window.matchMedia("(prefers-color-scheme: dark)");
  const onScheme = () => {
    refreshColors();
    if (state.tab === "overview" && state.startedAt) drawCharts();
  };
  // An older Safari has only addListener.
  if (scheme.addEventListener) scheme.addEventListener("change", onScheme);
  else if (scheme.addListener) scheme.addListener(onScheme);
}

/** Charts: each with its series in the sites' gem colours, and in its legend the latest values. */
const SPECS: ChartSpec[] = [
  {
    id: "hunters",
    title: "Hunters",
    sub: "Online, and in each place",
    int: true,
    most: true,
    minTop: 4,
    fmt: int,
    usual: 10,
    each: "ownHunters",
    all: { k: "hunters", label: "All", c: "--color-gem-white" },
    series: [
      { k: "ownHunters", label: "Online", c: "--color-gem-cyan" },
      { k: "ownVillage", label: "Pokke", c: "--color-gem-orange" },
      { k: "ownHalls", label: "Halls", c: "--color-gem-green" },
    ],
  },
  {
    id: "traffic",
    title: "Traffic",
    allTitle: "Traffic, all",
    sub: "Bytes a second, all players",
    minTop: 1000,
    fmt: rate,
    usual: 50e3,
    axis: (n) => bytes(n),
    series: [
      { k: "bytesIn", label: "In", c: "--color-gem-cyan" },
      { k: "bytesOut", label: "Out", c: "--color-gem-orange" },
    ],
  },
  {
    id: "churn",
    title: "Logins",
    allTitle: "Logins, all",
    sub: "Logins and errors up, logouts down. The figures are totals for the whole chart",
    int: true,
    minTop: 4,
    fmt: int,
    usual: 10,
    bars: true,
    series: [
      { k: "logins", label: "In", c: "--color-gem-cyan" },
      { k: "logouts", label: "Out", c: "--color-gem-orange", down: true },
      { k: "errors", label: "Errors", c: "--color-negative" },
    ],
  },
  {
    id: "cpu",
    title: "CPU",
    sub: "Share of one core",
    minTop: 0.1,
    fmt: pct,
    usual: 0.05,
    axis: (n) => Math.round(n * 100) + "%",
    area: true,
    each: "cpu",
    series: [{ k: "cpu", label: "CPU", c: "--color-gem-orange" }],
  },
  {
    id: "rss",
    title: "Memory",
    sub: "Resident set size. Past the dashed line, a deploy may push the server into swap, slow for everyone on it",
    minTop: MEMORY_GUIDE,
    guide: { at: MEMORY_GUIDE, label: "Too much for a reload" },
    fmt: bytes,
    usual: 120e6,
    axis: bytes,
    area: true,
    most: true,
    each: "rss",
    series: [{ k: "rss", label: "Memory", c: "--color-gem-slate" }],
  },
  // The guide is an estimate: 100 ms is three of the game's frames, longer than the 67 ms between a moving
  // hunter's updates (village-ghosts.c, SEND_EVERY), and enough to cost a signal bar (signal-bars.c).
  {
    id: "lag",
    title: "Loop delay",
    allTitle: "Loop delay, worst",
    sub: "Event loop delay: how long a packet waited to be read: at worst, all but 1% of the time (99%), and on average. Past the dashed line, players may notice",
    minTop: 100,
    guide: { at: 100, label: "Players may notice" },
    fmt: ms,
    usual: 1,
    axis: (n) => Math.round(n) + " ms",
    area: true,
    named: true,
    each: "lag",
    series: [
      { k: "lag", label: "Worst", c: "--color-gem-yellow" },
      { k: "lagP99", label: "99%", c: "--color-gem-pink" },
      { k: "lagMean", label: "Average", c: "--color-gem-cyan" },
    ],
  },
];
export const root = byId("charts");

function legendSkeleton(ch: ChartSpec, series: Series[]): string {
  return series
    .map(
      (se) =>
        '<span><span class="key" style="background:var(' +
        se.c +
        ')"></span>' +
        (series.length > 1 ? esc(se.label) + " " : "") +
        "<b>" +
        skelText(ch.fmt(ch.usual)) +
        "</b></span>",
    )
    .join("");
}

const CHARTS = SPECS.map((spec, idx): Chart => {
  const card = document.createElement("div");
  card.className = "chart";
  card.innerHTML =
    '<div class="chart-head" title="' +
    esc(spec.sub) +
    '"><h3 class="title">' +
    spec.title +
    "</h3>" +
    '<div class="legend">' +
    legendSkeleton(spec, spec.series) +
    '</div></div><div class="plot"><div class="svg"></div><div class="tip"></div></div>';
  root.appendChild(card);
  const part = (name: string) => card.querySelector<HTMLElement>("." + name)!;
  const ch: Chart = {
    ...spec,
    idx,
    plot: part("plot"),
    svg: part("svg"),
    tip: part("tip"),
    name: part("title"),
    legend: part("legend"),
    mouse: null,
  };
  ch.plot.addEventListener("mousemove", (e) => {
    ch.mouse = e.clientX - ch.plot.getBoundingClientRect().left;
    hover(ch);
  });
  ch.plot.addEventListener("mouseleave", () => {
    ch.mouse = null;
    hover(ch);
  });
  return ch;
});

/** The servers charted: all, or the one picked. This server's own while it's the only one. */
function charted(): ServerView[] {
  const picked = servers().filter((v) => String(v.id) === state.pick);
  return picked.length ? picked : servers();
}

function seriesOf(ch: Chart, shown: ServerView[]): Series[] {
  if (shown.length < 2 || !ch.each) return ch.series;
  return (ch.all ? [ch.all] : []).concat(
    shown.map((v) => ({ k: ch.each + "@" + v.id, label: v.short, c: serverColor(v.id) })),
  );
}

const SUMMED: (keyof Sample)[] = ["bytesIn", "bytesOut", "logins", "logouts", "errors"];
/**
 * The servers' lists as one, a row for each of this server's samples: what happened is added up, and what's
 * each server's own is named with its number. A server's nearest sample counts, up to slack off, as the
 * servers don't sample at one moment. One with none there has nothing in that row: a gap.
 */
function combine(base: Sample[], shown: ServerView[], lists: Sample[][], slack: number): Point[] {
  if (shown.length === 1 && shown[0]!.self) return base as unknown as Point[];
  const at = lists.map(() => 0);
  return base.map((b) => {
    const row: Point = { at: b.at, hunters: b.hunters };
    shown.forEach((v, i) => {
      const list = lists[i]!;
      const near = (k: number) => Math.abs(list[k]!.at - b.at);
      let k = at[i]!;
      while (k + 1 < list.length && near(k + 1) <= near(k)) k++;
      at[i] = k;
      const s = list[k];
      if (!s || Math.abs(s.at - b.at) > slack) return;
      if (shown.length === 1) {
        Object.assign(row, s, { at: b.at });
        return;
      }
      SUMMED.forEach((k) => {
        row[k] = (row[k] || 0) + (s[k] || 0);
      });
      CHARTS.forEach((ch) => {
        if (ch.each) row[ch.each + "@" + v.id] = s[ch.each];
      });
    });
    return row;
  });
}

function data(st: Store): { list: Sample[]; step: number; span: number } {
  if (state.range === "recent")
    return { list: st.recent, step: state.step, span: RECENT * state.step };
  const part = currentMinute(st);
  const minutes = st.minutes.concat(part.length ? [fold(part)] : []);
  if (state.range === "minutes") return { list: minutes, step: MINUTE, span: 86400000 };
  const last = minutes[minutes.length - 1];
  const hour = last ? minutes.filter((m) => hourOf(m.at) === hourOf(last.at)) : [];
  return {
    list: st.hours.concat(hour.length ? [fold(hour, HOUR)] : []),
    step: HOUR,
    span: 30 * 86400000,
  };
}

/**
 * Spans to group samples by, so that each point or bar gets some width: a day's 1,440 minutes on a chart
 * 250px wide would otherwise be several to a pixel.
 */
const GROUPS = [
  1e3, 2e3, 5e3, 10e3, 15e3, 20e3, 30e3, 60e3, 120e3, 300e3, 600e3, 900e3, 1800e3, 3600e3, 7200e3,
  10800e3, 21600e3, 43200e3, 86400e3,
];
const LINE_PX = 2;
const BAR_PX = 8;
function groupUnit(d: { step: number; span: number }, pw: number, px: number): number {
  // 30 days go by the day: finer, each day's rise and fall is a zigzag that hides the trend.
  if (d.step === HOUR) return DAY;
  if ((d.span / d.step) * px <= pw) return d.step;
  return (
    GROUPS.filter((u) => u >= d.step && (d.span / u) * px <= pw)[0] || GROUPS[GROUPS.length - 1]!
  );
}

function niceStep(raw: number, isInt?: boolean): number {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  return isInt ? Math.max(1, Math.round(step)) : step;
}

const SKEL_WAVE = [0.28, 0.36, 0.31, 0.48, 0.44, 0.62, 0.55, 0.39, 0.46, 0.68, 0.58, 0.42];

function drawChartSkeleton(
  ch: Chart,
  w: number,
  h: number,
  m: Margins,
  pw: number,
  ph: number,
): void {
  const rule = color("--rule");
  const hr = color("--color-hr");
  const lines = ph < 90 ? 2 : ph < 150 ? 3 : 4;
  const out: string[] = [];
  const anim: string[] = [];
  for (let i = 0; i <= lines; i++) {
    const yy = Math.round(m.t + ph - (i / lines) * ph) + 0.5;
    out.push(
      '<line x1="' +
        m.l +
        '" x2="' +
        (w - m.r) +
        '" y1="' +
        yy +
        '" y2="' +
        yy +
        '" stroke="' +
        (i === 0 ? hr : rule) +
        '"' +
        (i === 0 ? ' stroke-width="2"' : "") +
        "/>",
    );
    anim.push(
      '<rect x="14" y="' +
        Math.round(yy - 5) +
        '" width="36" height="10" fill="rgb(255 255 255 / .12)"/>',
    );
  }
  const ticks = pw < 260 ? 3 : 5;
  for (let j = 0; j < ticks; j++) {
    const tx = Math.max(
      m.l,
      Math.min(w - m.r - 38, Math.round(m.l + ((j + 0.5) / ticks) * pw - 19)),
    );
    anim.push(
      '<rect x="' +
        tx +
        '" y="' +
        (h - 14) +
        '" width="38" height="10" fill="rgb(255 255 255 / .12)"/>',
    );
  }
  const pts = SKEL_WAVE.map((_, k) => {
    const val = SKEL_WAVE[(k + ch.idx * 2) % SKEL_WAVE.length]!;
    return [(m.l + (k / (SKEL_WAVE.length - 1)) * pw).toFixed(1), (m.t + ph - val * ph).toFixed(1)];
  });
  const path = pts.map((p, k) => (k ? "L" : "M") + p[0] + " " + p[1]).join("");
  const area =
    "M" +
    pts[0]![0] +
    " " +
    (m.t + ph) +
    pts.map((p) => "L" + p[0] + " " + p[1]).join("") +
    "L" +
    pts[pts.length - 1]![0] +
    " " +
    (m.t + ph) +
    "Z";
  anim.push('<path d="' + area + '" fill="rgb(255 255 255 / .06)"/>');
  anim.push(
    '<path d="' +
      path +
      '" fill="none" stroke="rgb(255 255 255 / .16)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>',
  );
  out.push('<g class="skel-anim">' + anim.join("") + "</g>");
  ch.svg.innerHTML =
    '<svg viewBox="0 0 ' + w + " " + h + '" aria-hidden="true">' + out.join("") + "</svg>";
}

function draw(ch: Chart): void {
  const w = ch.plot.clientWidth;
  const h = ch.plot.clientHeight;
  const m = { l: 58, r: 8, t: 8, b: 24 };
  const shown = charted();
  const many = shown.length > 1;
  const series = seriesOf(ch, shown);
  ch.name.textContent = (many && ch.allTitle) || ch.title;
  if (!state.startedAt) {
    ch.legend.innerHTML = legendSkeleton(ch, series);
    ch.plot.classList.add("loading");
    ch.geo = null;
    ch.tip.style.display = "none";
    if (w - m.l - m.r > 0 && h - m.t - m.b > 0)
      drawChartSkeleton(ch, w, h, m, w - m.l - m.r, h - m.t - m.b);
    return;
  }
  ch.plot.classList.remove("loading");
  if (!w || !h) return;
  const pw = w - m.l - m.r;
  const ph = h - m.t - m.b;
  const d = data(state);
  const unit = groupUnit(d, pw, ch.bars ? BAR_PX : LINE_PX);
  const grouped = !ch.bars && unit > d.step;
  const prepare = (l: Sample[]) => (ch.bars ? group(l, unit) : grouped ? groupLine(l, unit) : l);
  let list = combine(
    prepare(d.list),
    shown,
    shown.map((v) => prepare(data(storeOf(v)).list)),
    ch.bars ? 0 : unit * 1.5,
  );
  const now = list[list.length - 1];
  const newest = now ? now.at : Date.now();
  // The oldest group of a line is cut short by where the samples start, a false dip: leave it out.
  // A bar covers its whole span, so the chart ends where the last bar does.
  let start: number;
  let end: number;
  if (unit === DAY) {
    end = shiftDays(newest, ch.bars ? 1 : 0);
    start = shiftDays(newest, 1 - Math.round(d.span / DAY));
  } else {
    end = newest + (ch.bars ? unit : 0);
    start = end - d.span + (grouped ? unit : 0);
  }
  const span = end - start;
  list = list.filter((s) => s.at >= start);
  // The highest value, and for bars the lowest: a series marked down hangs below 0.
  let up = 0;
  let down = 0;
  list.forEach((s) => {
    let sum = 0;
    series.forEach((se) => {
      const n = s[se.k] || 0;
      if (se.down) down = Math.max(down, n);
      else if (ch.bars) sum += n;
      else sum = Math.max(sum, n);
    });
    up = Math.max(up, sum);
  });
  const max = Math.max(up + down, ch.minTop);
  // Fewer lines on a short chart.
  const lines = ph < 90 ? 2 : ph < 150 ? 3 : 4;
  const step = niceStep(max / lines, ch.int);
  const top = Math.ceil((ch.bars ? Math.max(up, 1) : max) / step) * step;
  const bottom = ch.bars ? Math.ceil(Math.max(down, 1) / step) * step : 0;
  const x = (t: number) => m.l + ((t - start) / span) * pw;
  const y = (v: number) => m.t + ((top - v) / (top + bottom)) * ph;
  ch.geo = {
    ...{ list, x, y, start, end, span, m, pw, unit, grouped, series, many },
    half: ch.bars ? unit / 2 : 0,
  };
  const out: string[] = [];
  const rule = color("--rule");
  const sheet = color("--color-sheet");
  for (let n = Math.round(-bottom / step); n <= Math.round(top / step); n++) {
    const v = n * step;
    const yy = Math.round(y(v)) + 0.5;
    out.push(
      '<line x1="' +
        m.l +
        '" x2="' +
        (w - m.r) +
        '" y1="' +
        yy +
        '" y2="' +
        yy +
        '" stroke="' +
        (v === 0 ? color("--color-hr") : rule) +
        '"' +
        (v === 0 ? ' stroke-width="2"' : "") +
        "/>",
    );
    out.push(
      '<text x="' +
        (m.l - 8) +
        '" y="' +
        (yy + 5) +
        '" text-anchor="end">' +
        esc((ch.axis || compact)(Math.abs(v))) +
        "</text>",
    );
  }
  const ticks = pw < 260 ? 3 : 5;
  const axis = timeTicks(start, ch.bars ? end - 1 : end, ticks);
  axis.at.forEach((t) => {
    out.push(
      '<text x="' +
        x(ch.bars && unit === DAY ? t + unit / 2 : t) +
        '" y="' +
        (h - 4) +
        '" text-anchor="middle">' +
        (axis.step >= DAY ? day(t) : clock(t)) +
        "</text>",
    );
  });
  if (ch.bars)
    list.forEach((s) => {
      const slot = (unit / span) * pw;
      const left = x(s.at) + 1;
      const width = Math.max(slot - 2, 1);
      let base = y(0);
      series.forEach((se) => {
        const n = s[se.k] || 0;
        if (!n) return;
        // At least 2px, so one error shows beside a hundred logins.
        const tall = Math.max(y(0) - y(n), 2);
        const from = se.down ? y(0) : base - tall;
        if (!se.down) base -= tall;
        out.push(
          '<rect class="bar" x="' +
            left.toFixed(1) +
            '" y="' +
            from.toFixed(1) +
            '" width="' +
            width.toFixed(1) +
            '" height="' +
            tall.toFixed(1) +
            '" fill="' +
            color(se.c) +
            '"/>',
        );
      });
    });
  else
    series
      .slice()
      .reverse()
      .forEach((se) => {
        const c = color(se.c);
        let path = "";
        let areaPath = "";
        let dots = "";
        let run: [x: number, y: number][] = [];
        function flush() {
          if (!run.length) return;
          // A point with a gap on each side has no line to be on.
          if (run.length === 1)
            dots +=
              '<rect class="dot" x="' +
              (run[0]![0] - 2).toFixed(1) +
              '" y="' +
              (run[0]![1] - 2).toFixed(1) +
              '" width="4" height="4" fill="' +
              c +
              '"/>';
          path += run
            .map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1))
            .join("");
          if (ch.area && !many && se === series[0])
            areaPath +=
              "M" +
              run[0]![0].toFixed(1) +
              " " +
              y(0) +
              run.map((p) => "L" + p[0].toFixed(1) + " " + p[1].toFixed(1)).join("") +
              "L" +
              run[run.length - 1]![0].toFixed(1) +
              " " +
              y(0) +
              "Z";
          run = [];
        }
        list.forEach((s, i) => {
          // A gap of more than a few samples (a restart), or a whole group without one, breaks the line.
          if (i && s.at - list[i - 1]!.at > (unit > d.step ? unit * 1.5 : d.step * 3)) flush();
          // A sample from before this was kept: a gap, not 0.
          if (s[se.k] === undefined) {
            flush();
            return;
          }
          run.push([x(s.at), y(s[se.k] || 0)]);
        });
        flush();
        if (areaPath) out.push('<path d="' + areaPath + '" fill="' + c + '" fill-opacity="0.14"/>');
        out.push(
          '<path d="' +
            path +
            '" fill="none" stroke="' +
            c +
            '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
            dots,
        );
        const last = now;
        if (last && last[se.k] !== undefined)
          out.push(
            '<rect x="' +
              (x(last.at) - 3.5) +
              '" y="' +
              (y(last[se.k] || 0) - 3.5) +
              '" width="7" height="7" fill="' +
              c +
              '" stroke="' +
              sheet +
              '" stroke-width="1.5"/>',
          );
      });
  if (ch.guide) {
    const gy = Math.round(y(ch.guide.at)) + 0.5;
    out.push(
      '<line class="guide" x1="' +
        m.l +
        '" x2="' +
        (w - m.r) +
        '" y1="' +
        gy +
        '" y2="' +
        gy +
        '" stroke="' +
        color("--color-negative") +
        '" stroke-width="2" stroke-dasharray="6 4"/>',
    );
    out.push(
      '<text x="' +
        (w - m.r) +
        '" y="' +
        (gy + 16) +
        '" text-anchor="end">' +
        esc(ch.guide.label) +
        "</text>",
    );
  }
  out.push('<g class="hover"></g>');
  if (!list.length)
    out.push(
      '<text x="' +
        (m.l + pw / 2) +
        '" y="' +
        (m.t + ph / 2) +
        '" text-anchor="middle">Waiting for the first sample</text>',
    );
  ch.svg.innerHTML =
    '<svg viewBox="0 0 ' +
    w +
    " " +
    h +
    '" role="img" aria-label="' +
    ch.title +
    ' chart">' +
    out.join("") +
    "</svg>";
  // The legend: each series' newest point, as the marker shows it, or for bars its total.
  ch.legend.innerHTML = series
    .map((se) => {
      const value =
        !now || (!ch.bars && now[se.k] === undefined)
          ? "–"
          : ch.fmt(ch.bars ? list.reduce((n, s) => n + (s[se.k] || 0), 0) : now[se.k] || 0);
      return (
        '<span><span class="key" style="background:var(' +
        se.c +
        ')"></span>' +
        (series.length > 1 ? esc(se.label) + " " : "") +
        "<b>" +
        value +
        "</b></span>"
      );
    })
    .join("");
  hover(ch);
}

function hover(ch: Chart): void {
  const g = ch.svg.querySelector(".hover");
  const geo = ch.geo;
  if (!g || !geo) return;
  if (ch.mouse === null || !geo.list.length) {
    g.innerHTML = "";
    ch.tip.style.display = "none";
    return;
  }
  const t = geo.start + ((ch.mouse - geo.m.l) / geo.pw) * geo.span - geo.half;
  const list = geo.list;
  let lo = 0;
  let hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]!.at < t) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(list[lo - 1]!.at - t) < Math.abs(list[lo]!.at - t)) lo--;
  const s = list[lo]!;
  if (s.at < geo.start) {
    g.innerHTML = "";
    ch.tip.style.display = "none";
    return;
  }
  const xx = geo.x(s.at + geo.half);
  const sheet = color("--color-sheet");
  const parts = [
    '<line x1="' +
      xx +
      '" x2="' +
      xx +
      '" y1="' +
      geo.m.t +
      '" y2="' +
      (ch.plot.clientHeight - geo.m.b) +
      '" stroke="' +
      color("--color-parchment") +
      '" stroke-dasharray="3 3"/>',
  ];
  const rows = geo.series.map((se) => {
    const c = color(se.c);
    if (!ch.bars && s[se.k] !== undefined)
      parts.push(
        '<rect x="' +
          (xx - 3.5) +
          '" y="' +
          (geo.y(s[se.k] || 0) - 3.5) +
          '" width="7" height="7" fill="' +
          c +
          '" stroke="' +
          sheet +
          '" stroke-width="1.5"/>',
      );
    return (
      '<div class="r"><span class="sw" style="background:' +
      c +
      '"></span>' +
      esc(se.label) +
      "<b>" +
      (!ch.bars && s[se.k] === undefined ? "–" : ch.fmt(s[se.k] || 0)) +
      "</b></div>"
    );
  });
  g.innerHTML = parts.join("");
  const kind = ch.bars ? "total" : ch.most || ch.named ? "most" : "mean";
  const secs = geo.unit < MINUTE;
  const newest = s === list[list.length - 1];
  let when: string;
  if (!ch.bars && !geo.grouped && secs) when = clock(s.at, true);
  else {
    // The span the point covers: a line's newest is the unit up to now, a bar's is still filling.
    if (geo.grouped && newest)
      when =
        "Last " +
        (geo.unit >= HOUR
          ? geo.unit / HOUR + " h"
          : secs
            ? geo.unit / 1000 + " s"
            : geo.unit / MINUTE + " min");
    else if (geo.unit === DAY) when = day(s.at);
    else when = clock(s.at, secs) + "\u2013" + (newest ? "now" : clock(s.at + geo.unit, secs));
    if (!ch.named || geo.many) when += " (" + kind + ")";
  }
  ch.tip.innerHTML = '<div class="t">' + when + "</div>" + rows.join("");
  ch.tip.style.display = "block";
  const tw = ch.tip.offsetWidth;
  let left = xx + 12;
  if (left + tw > ch.plot.clientWidth) left = xx - 12 - tw;
  ch.tip.style.left = Math.max(0, left) + "px";
}

export function drawCharts(): void {
  if (state.tab !== "overview") return;
  CHARTS.forEach(draw);
}
