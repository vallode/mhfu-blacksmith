/** The Overview's table: each server's figures, the last 24 hours of each as a line, and their tips. */
import { around, byId } from "./page.js";
import { fold, one, pinged, sumOf, weighed } from "./samples.js";
import {
  lately,
  serverColor,
  serverTag,
  servers,
  several,
  state,
  storeOf,
  total,
} from "./state.js";
import { bytes, clock, duration, esc, int, ms, or, pct, rate, skelBar, skelText } from "./text.js";
import { DAY, HOUR, MINUTE, minuteOf } from "./time.js";
import type { Sample } from "../monitor.js";
import type { Returning, UniqueView } from "../unique.js";
import type { ServerView } from "../servers.js";
import type { Slot, Store } from "./state.js";

/** A server's figures, now and over the last 10 minutes, or all of them together. */
export interface Figures {
  list: Sample[];
  hunters: number | undefined;
  conns: number;
  refused: number;
  ping: number | undefined;
  pinged: number;
  pingMean: number | undefined;
  logins: number;
  logouts: number;
  errors: number;
  cpu: number;
  cpuMean: number;
  rss: number;
  lag: number;
  lagWorst: number;
  lagP99: number | undefined;
  lagP99Mean: number | undefined;
  lagMean: number | undefined;
  lagUsual: number | undefined;
  inn: number;
  innMean: number;
  out: number;
  outMean: number;
  pdp: number;
  pdpMean: number;
  unique?: (number | null)[];
  returning?: Returning | null;
}
export interface Row {
  name: string;
  about: string;
  value: (f: Figures) => string;
  note?: (f: Figures) => string;
  bad?: (f: Figures) => boolean;
  k?: keyof Sample;
  of?: "most" | "mean" | "total";
  fmt?: (n: number) => string;
  all?: "own" | "sum" | "max" | "ping" | "hunter";
  tip?: (f: Figures) => [name: string, value: string][];
  more?: boolean;
}

/** A row with a line under its figures. */
type LineRow = Row & Required<Pick<Row, "k" | "of" | "fmt" | "all">>;
/** A column of the table: a server, or all of them. */
export interface Column {
  f: Figures | null;
  name: string;
  color: string;
  hunters?: number;
  /** Not there in the one for all. */
  slots?: (Slot | null)[];
}

/** The table as drawn, for the tips. */
export interface Drawn {
  rows: Row[];
  columns: Column[];
  lines: ((number | undefined)[][] | false)[];
  end: number;
}

/** One server's figures, now and over the last 10 minutes. */
function figuresOf(st: Store): Figures | null {
  const list = lately(st);
  const s = list[list.length - 1];
  if (!s) return null;
  function mean(k: keyof Sample) {
    return weighed(list, (x) => x[k], one);
  }
  return {
    list,
    hunters: s.ownHunters,
    conns: s.connections,
    refused: sumOf(list, (x) => x.refused),
    ping: s.ping,
    pinged: pinged(s),
    pingMean: weighed(list, (x) => x.ping, pinged),
    logins: total(st, "logins", HOUR),
    logouts: total(st, "logouts", HOUR),
    errors: total(st, "errors", DAY),
    cpu: s.cpu,
    cpuMean: mean("cpu")!,
    rss: s.rss,
    lag: s.lag || 0,
    lagWorst: Math.max.apply(
      null,
      list.map((x) => x.lag || 0),
    ),
    lagP99: s.lagP99,
    lagP99Mean: mean("lagP99"),
    lagMean: s.lagMean,
    lagUsual: mean("lagMean"),
    inn: s.bytesIn,
    innMean: mean("bytesIn")!,
    out: s.bytesOut,
    outMean: mean("bytesOut")!,
    pdp: s.pdpIn,
    pdpMean: mean("pdpIn")!,
  };
}

/** All of them: added up; for what a mean would hide, the worst; and what players feel, by player. */
function together(all: Figures[]): Figures {
  const list = all.flatMap((f) => f.list);
  const out = { list } as Figures;
  const summed = [
    "hunters",
    "conns",
    "refused",
    "logins",
    "logouts",
    "errors",
    "rss",
    "inn",
    "innMean",
    "out",
    "outMean",
    "pdp",
    "pdpMean",
  ] as const;
  summed.forEach((k) => {
    out[k] = sumOf(all, (f) => f[k]);
  });
  (["cpu", "cpuMean", "lag", "lagWorst"] as const).forEach((k) => {
    out[k] = Math.max.apply(
      null,
      all.map((f) => f[k]!),
    );
  });
  (["lagP99", "lagP99Mean"] as const).forEach((k) => {
    const known = all.map((f) => f[k]).filter((n) => n !== undefined);
    out[k] = known.length ? Math.max.apply(null, known) : undefined;
  });
  out.ping = weighed(
    all,
    (f) => f.ping,
    (f) => f.pinged,
  );
  out.pingMean = weighed(list, (s) => s.ping, pinged);
  const on = (f: Figures) => f.hunters;
  const onThen = (s: Sample) => s.ownHunters;
  out.lagMean = weighed(all, (f) => f.lagMean, sumOf(all, on) ? on : one);
  out.lagUsual = weighed(list, (s) => s.lagMean, sumOf(list, onThen) ? onThen : one);
  return out;
}

/** The different players over each of unique.ts's PERIODS; the server counts them, as a player of several days or servers is one. */
const UNIQUE =
  "Different players by MAC address, over whole UTC days, today so far included. All counts one who was on several servers once. A dash: a server hasn't said yet, or can't of a day in it: over 1,000 players (made-up addresses), or its file is unreadable";
function uniqueOf(k: number): (f: Figures) => string {
  return (f) => (f.unique && f.unique[k] !== null ? int(f.unique[k]!) : "\u2013");
}
/** How many of a week's new players came back the week after, on all the servers together. */
const RETURNING =
  "How many of the players who first joined 8 to 14 days ago have played again in the last 7 days, not counting today. Players are told apart by MAC address, and are new if they weren't on earlier in the 30 days kept. Only counted for all servers together. A dash: nobody new joined, a server has under 3 weeks of records, or one, even since taken away, can't say who was on";

/**
 * The rows: their name, what they are (about), the figure now (value), what's under it only when there's
 * something to say (note), and whether that's bad. k: the sample's field its line is of, shown by fmt, and how
 * All has it (all), and what fold makes of it (of); in its tip too are the figures around it (tip). more: shown only when asked for.
 */
const AVG = "Average, 10 min";
const ROWS: Row[] = [
  {
    name: "Hunters",
    about: "Logged in now",
    value: (f) => int(f.hunters!),
    k: "ownHunters",
    of: "most",
    fmt: int,
    all: "own",
  },
  { name: "Unique players, today", about: UNIQUE, value: uniqueOf(0) },
  { name: "Unique players, 7 days", about: UNIQUE, value: uniqueOf(1), more: true },
  { name: "Unique players, 30 days", about: UNIQUE, value: uniqueOf(2) },
  {
    name: "Returning players",
    about: RETURNING,
    value: (f) => (f.returning?.came ? pct(f.returning.back / f.returning.came) : "\u2013"),
    note: (f) => (f.returning?.came ? `${int(f.returning.back)} of ${int(f.returning.came)}` : ""),
  },
  {
    name: "Average ping",
    about:
      "Each hunter's round trip to their own server, the lowest of the last few minutes. All counts each hunter once, not each server",
    value: (f) => or(f.ping, ms),
    k: "ping",
    of: "mean",
    fmt: ms,
    all: "ping",
    tip: (f) => [[AVG, or(f.pingMean, ms)]],
  },
  {
    name: "Connections",
    about: "Open now",
    value: (f) => int(f.conns),
    note: (f) => (f.refused ? int(f.refused) + " refused" : ""),
    k: "connections",
    of: "most",
    fmt: int,
    all: "sum",
    more: true,
  },
  {
    name: "Logins, 1 hour",
    about: "In the last hour. The line is of each half hour's",
    value: (f) => int(f.logins),
    k: "logins",
    of: "total",
    fmt: int,
    all: "sum",
    tip: (f) => [["Logouts, 1 hour", int(f.logouts)]],
  },
  {
    name: "Errors, 24 hours",
    about: "Caught in the last 24 hours",
    value: (f) => int(f.errors),
    bad: (f) => f.errors > 0,
  },
  {
    name: "CPU",
    about: "Share of one core. All is the highest",
    value: (f) => pct(f.cpu),
    k: "cpu",
    of: "mean",
    fmt: pct,
    all: "max",
    tip: (f) => [[AVG, pct(f.cpuMean)]],
  },
  {
    name: "Memory",
    about: "Resident",
    value: (f) => bytes(f.rss),
    k: "rss",
    of: "most",
    fmt: bytes,
    all: "sum",
    more: true,
  },
  {
    name: "Delay, worst",
    about:
      "Event loop: the longest a packet waited to be read, in the last second. All is the highest",
    value: (f) => ms(f.lag),
    k: "lag",
    of: "most",
    fmt: ms,
    all: "max",
    tip: (f) => [["Highest, 10 min", ms(f.lagWorst)]],
    more: true,
  },
  {
    name: "Delay, 99%",
    about:
      "Event loop: a packet waited no longer than this to be read 99% of the time, over the last minute. All is the highest",
    value: (f) => or(f.lagP99, ms),
    k: "lagP99",
    of: "mean",
    fmt: ms,
    all: "max",
    tip: (f) => [[AVG, or(f.lagP99Mean, ms)]],
  },
  {
    name: "Delay, average",
    about: "Event loop: how long a packet waits to be read. All is by hunter",
    value: (f) => or(f.lagMean, ms),
    k: "lagMean",
    of: "mean",
    fmt: ms,
    all: "hunter",
    tip: (f) => [[AVG, or(f.lagUsual, ms)]],
    more: true,
  },
  {
    name: "Traffic in",
    about: "Bytes a second",
    value: (f) => rate(f.inn),
    k: "bytesIn",
    of: "mean",
    fmt: rate,
    all: "sum",
    tip: (f) => [[AVG, rate(f.innMean)]],
  },
  {
    name: "Traffic out",
    about: "Bytes a second",
    value: (f) => rate(f.out),
    k: "bytesOut",
    of: "mean",
    fmt: rate,
    all: "sum",
    tip: (f) => [[AVG, rate(f.outMean)]],
  },
  {
    name: "Datagrams in",
    about: "PDP, a second",
    value: (f) => int(f.pdp),
    k: "pdpIn",
    of: "mean",
    fmt: int,
    all: "sum",
    tip: (f) => [[AVG, int(f.pdpMean)]],
    more: true,
  },
];
/** A row with something to say is there unasked. */
function rowsShown(told: Figures[]): Row[] {
  return ROWS.filter((r) => state.more || !r.more || (r.note && told.some(r.note)));
}

function hasLine(r: Row): r is LineRow {
  return r.k !== undefined;
}

/** The lines under the figures: the last 24 hours by the half hour, back from the last whole minute. */
const SLOT = 30 * MINUTE;
const SLOTS = 48;
function slotsEnd(): number {
  return minuteOf(state.recent[state.recent.length - 1]!.at) * MINUTE;
}

/**
 * Since when a server is known, for the lines from start. An hour's stamp can be from before the server's first
 * minute, so an hour tells only if all of it is before start.
 */
function knownSince(st: Store, start: number): number {
  const [hour] = st.hours;
  if (hour && hour.at + HOUR <= start) return hour.at;
  return st.minutes[0]?.at ?? Infinity;
}

/**
 * A server's half hours, folded again only when a minute ends. One without nearly all its minutes is a gap: its
 * logins would be a false dip.
 */
function slotsOf(st: Store, end: number): (Slot | null)[] {
  const was = st.slots;
  const newest = st.minutes[st.minutes.length - 1]?.at ?? 0;
  if (was && was.of === st.minutes && was.end === end && was.newest === newest) return was.list;
  const parts: Sample[][] = [];
  const start = end - SLOTS * SLOT;
  for (let i = 0; i < SLOTS; i++) parts.push([]);
  st.minutes.forEach((m) => {
    const part = parts[Math.floor((m.at - start) / SLOT)];
    if (part) part.push(m);
  });
  const list = parts.map((part) => {
    if (part.length * MINUTE < SLOT * 0.9) return null;
    return { ...fold(part), minutes: part };
  });
  st.slots = { of: st.minutes, end, newest, list };
  return list;
}

/**
 * All of them in one half hour, as together() has them now. partial: one that was known by then isn't there, so
 * a total would be a false dip.
 */
function allIn(
  r: LineRow,
  own: Slot | null | undefined,
  slots: (Slot | null | undefined)[],
  partial: boolean | undefined,
): number | undefined {
  if (partial && (r.all === "own" || r.all === "sum")) return undefined;
  if (r.all === "own") return own ? own.hunters : undefined;
  const list = slots.filter((s): s is Slot => !!s && s[r.k] !== undefined);
  if (!list.length) return undefined;
  const of = (s: Slot) => s[r.k];
  const on = (s: Slot) => s.ownHunters;
  if (r.all === "sum" && r.of === "most") {
    // The most at one time: each server's own most may be of different minutes.
    const totals: Record<string, number> = {};
    list.forEach((s) => {
      s.minutes.forEach((m) => {
        totals[m.at] = (totals[m.at] || 0) + m[r.k]!;
      });
    });
    return Math.max.apply(null, Object.values(totals));
  }
  if (r.all === "sum") return sumOf(list, of);
  if (r.all === "max")
    return Math.max.apply(
      null,
      list.map((s) => of(s)!),
    );
  return weighed(list, of, r.all === "ping" ? pinged : sumOf(list, on) ? on : one);
}

/** One line, from 0 to the row's highest, so a row's lines compare. */
function spark(values: (number | undefined)[], top: number, c: string): string {
  let path = "";
  let area = "";
  let run: string[] = [];
  function flush() {
    if (!run.length) return;
    path += "M" + run.join("L") + (run.length === 1 ? "h.01" : "");
    area +=
      "M" +
      run[0]!.split(" ")[0] +
      " 16L" +
      run.join("L") +
      "L" +
      run[run.length - 1]!.split(" ")[0] +
      " 16Z";
    run = [];
  }
  values.forEach((v, i) => {
    if (v === undefined) flush();
    else run.push(i + " " + (15 - (top ? v / top : 0) * 14).toFixed(1));
  });
  flush();
  return (
    '<span class="spark" aria-hidden="true">' +
    (path
      ? '<svg viewBox="0 0 ' +
        (SLOTS - 1) +
        ' 16" preserveAspectRatio="none" style="color:var(' +
        c +
        ')"><path class="area" d="' +
        area +
        '"/><path class="line" d="' +
        path +
        '"/></svg>'
      : "") +
    "</span>"
  );
}

/** The time on a server's clock, with the day where it isn't the viewer's. */
const zones: Record<string, Intl.DateTimeFormat> = {};
function zoneFormat(zone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = zone + Object.keys(options)[0];
  options.timeZone = zone;
  return zones[key] || (zones[key] = new Intl.DateTimeFormat("en-GB", options));
}

function timeAt(zone: string | undefined, t: number): string {
  if (!zone) return "";
  const d = new Date(t);
  let there: string;
  // The server knows the zone; an older browser may not.
  try {
    there = zoneFormat(zone, { weekday: "short" }).format(d);
  } catch {
    return "";
  }
  return (
    (there === d.toLocaleDateString("en-GB", { weekday: "short" }) ? "" : there + " ") +
    zoneFormat(zone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d)
  );
}

/** What's wrong with a server's link, for its column's head. */
function standing(v: ServerView): ["bad" | "warn", string] | null {
  if (v.self) return null;
  if (!v.connected) return ["bad", "no link"];
  if (v.older) return ["warn", "older release"];
  if (!v.fresh) return ["warn", "no figures"];
  return null;
}

/** A column for the names and one for each of the figures', and with several servers their heads. told: how many say how they are. */
function tableHead(told: number): string {
  const all = servers();
  const many = all.length > 1;
  const columns = all.length + (many && told ? 1 : 0);
  const now = Date.now();
  const cols = "<colgroup><col>" + "<col>".repeat(columns) + "</colgroup>";
  const head = many
    ? '<thead><tr><th><span class="sub">Lines: 24 hours</span></th>' +
      (told
        ? '<th title="Every server that says how it is">All' +
          (told < all.length
            ? '<span class="sub warn">' + told + " of " + all.length + "</span>"
            : "") +
          "</th>"
        : "") +
      all
        .map((v) => {
          const st = standing(v);
          const time = timeAt(v.zone, now);
          const more =
            v.name +
            (v.rttMs === undefined ? "" : ", " + int(v.rttMs) + " ms away") +
            (v.release ? ", release " + v.release.slice(0, 7) : "") +
            (v.startedAt ? ", up " + duration(now - v.startedAt) : "");
          return (
            '<th title="' +
            esc(more) +
            '">' +
            serverTag({ id: v.id, short: v.short, name: more }) +
            (time ? '<span class="sub">' + esc(time) + "</span>" : "") +
            (st ? '<span class="sub ' + st[0] + '">' + esc(st[1]) + "</span>" : "") +
            "</th>"
          );
        })
        .join("") +
      "</tr></thead>"
    : "";
  return ' style="--columns:' + columns + '">' + cols + head;
}

export function drawFigures(): void {
  const all = servers();
  const many = all.length > 1;
  // Hunters on a server that says nothing of itself are known all the same, while it's linked.
  const on: Record<number, number> = {};
  Object.values(state.live ? state.live.clients : {}).forEach((c) => {
    if (c.server !== undefined && c.name !== undefined) on[c.server] = (on[c.server] || 0) + 1;
  });
  const unique: Partial<UniqueView> = (state.live && state.live.unique) || {};
  const end = slotsEnd();
  const start = end - SLOTS * SLOT;
  const columns = all.map((v) => {
    const f = v.fresh ? figuresOf(storeOf(v)) : null;
    if (f) f.unique = unique.servers?.[v.id];
    if (f && !many) f.returning = unique.returning;
    return {
      f,
      hunters: f ? f.hunters : v.connected ? on[v.id] || 0 : undefined,
      name: v.short,
      color: many ? serverColor(v.id) : "--color-gem-cyan",
      slots: slotsOf(storeOf(v), end),
      since: knownSince(storeOf(v), start),
    };
  });
  const told = columns.flatMap((c) => (c.f ? [c.f] : []));
  const sum = many && told.length ? together(told) : null;
  if (sum) {
    sum.hunters = state.recent[state.recent.length - 1]!.hunters;
    sum.unique = unique.all;
    sum.returning = unique.returning;
  }
  const shown: Column[] = sum
    ? [{ f: sum, name: "All", color: "--color-gem-white" }, ...columns]
    : columns;
  const own = slotsOf(state, end);
  const rows = rowsShown(told);
  // One with nothing in all the 24 hours makes no dip in them.
  const there = columns.filter((c) => c.slots.some(Boolean));
  const partial = own.map((_, i) => there.some((c) => !c.slots[i] && c.since <= start + i * SLOT));
  const lines = rows.map(
    (r) =>
      hasLine(r) &&
      shown.map((c) => {
        const values: (number | undefined)[] = [];
        for (let i = 0; i < SLOTS; i++)
          values.push(
            !c.slots
              ? allIn(
                  r,
                  own[i],
                  columns.map((o) => o.slots[i]),
                  partial[i],
                )
              : c.slots[i]?.[r.k],
          );
        return values;
      }),
  );
  state.figures = { rows, columns: shown, lines, end };
  byId("figures").innerHTML =
    '<table class="figures"' +
    tableHead(told.length) +
    "<tbody>" +
    rows
      .map((r, i) => {
        const line = lines[i];
        const top = line ? Math.max(0, ...line.flat().filter((n) => n !== undefined)) : 0;
        return (
          '<tr><td data-cell="' +
          i +
          '" aria-description="' +
          esc(r.about) +
          '">' +
          r.name +
          "</td>" +
          shown
            .map((c, j) => {
              const value = c.f
                ? r.value(c.f)
                : r === ROWS[0] && c.hunters !== undefined
                  ? int(c.hunters)
                  : "\u2013";
              // Nothing to see is dimmed, so what there is stands out.
              const kind =
                c.f && r.bad && r.bad(c.f)
                  ? "bad"
                  : /^(\u2013|0(\.0)?( .*|%)?)$/.test(value)
                    ? "gone"
                    : "";
              const note = c.f && r.note ? r.note(c.f) : "";
              // The tip needs a pointer; this is for a screen reader.
              const around =
                c.f && r.tip
                  ? r
                      .tip(c.f)
                      .map((x) => x.join(" "))
                      .join(", ")
                  : "";
              return (
                '<td data-cell="' +
                i +
                ":" +
                j +
                '"' +
                (kind ? ' class="' + kind + '"' : "") +
                ">" +
                esc(value) +
                (note ? '<span class="sub">' + esc(note) + "</span>" : "") +
                (around ? '<span class="unseen">' + esc(around) + "</span>" : "") +
                (line ? spark(line[j]!, top, c.color) : "") +
                "</td>"
              );
            })
            .join("") +
          "</tr>"
        );
      })
      .join("") +
    "</tbody></table>";
  if (state.cell) showCell();
}

/** The tip of the figure or name under the pointer: the half hour it's at, and the figures around it. */
function showCell(): void {
  const tip = byId("figure-tip");
  const at = state.cell;
  const figures = state.figures;
  const td = at && byId("figures").querySelector('[data-cell="' + at.cell + '"]');
  if (!at || !td || !figures) {
    tip.style.display = "none";
    return;
  }
  const ids = at.cell.split(":");
  const r = figures.rows[+ids[0]!]!;
  const c = figures.columns[+ids[1]!];
  let html: string;
  if (!c || !hasLine(r)) html = '<div class="about-row">' + esc(r.about) + ".</div>";
  else {
    const values = (figures.lines[+ids[0]!] || [])[+ids[1]!]!;
    const box = td.querySelector(".spark")!;
    const rect = box.getBoundingClientRect();
    const i = Math.max(
      0,
      Math.min(SLOTS - 1, Math.round(((at.x - rect.left) / rect.width) * (SLOTS - 1))),
    );
    const from = figures.end - (SLOTS - i) * SLOT;
    const known = values.filter((n) => n !== undefined);
    const line = (name: string, text: string) =>
      '<div class="r">' + esc(name) + "<b>" + esc(text) + "</b></div>";
    html = known.length
      ? '<div class="t">' +
        esc(figures.columns.length > 1 ? c.name + ", " : "") +
        clock(from) +
        "\u2013" +
        clock(from + SLOT) +
        " (" +
        r.of +
        ")</div>" +
        line(r.name.replace(/, 1 hour$/, ""), or(values[i], r.fmt)) +
        line("Highest half hour", r.fmt(Math.max.apply(null, known)))
      : "";
    if (c.f && r.tip)
      html += r
        .tip(c.f)
        .map((x) => line(x[0], x[1]))
        .join("");
    let mark = box.querySelector("i");
    if (known.length) {
      if (!mark) mark = box.appendChild(document.createElement("i"));
      mark.style.left = (i / (SLOTS - 1)) * 100 + "%";
    }
    if (!html) html = '<div class="about-row">Nothing kept of the last 24 hours yet.</div>';
  }
  tip.innerHTML = html;
  tip.style.display = "block";
  // Measured with the whole window's room, not what's right of where it was.
  tip.style.left = tip.style.top = "0";
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  tip.style.left = Math.max(4, at.x + 14 + w > innerWidth ? at.x - 14 - w : at.x + 14) + "px";
  tip.style.top = Math.max(4, at.y + 18 + h > innerHeight ? at.y - 14 - h : at.y + 18) + "px";
}

function unmark(): void {
  const i = byId("figures").querySelector(".spark i");
  if (i) i.remove();
}

byId("figures").addEventListener("mousemove", (e) => {
  const td = around(e, "[data-cell]");
  if (!td || !state.cell || state.cell.cell !== td.dataset.cell) unmark();
  state.cell = td ? { cell: td.dataset.cell!, x: e.clientX, y: e.clientY } : null;
  showCell();
});
export function closeCell(): void {
  if (state.cell) {
    unmark();
    state.cell = null;
    showCell();
  }
}

byId("figures").addEventListener("mouseleave", closeCell);
// A tap has no mouseleave.
addEventListener("scroll", closeCell, true);
addEventListener("pointerdown", (e) => {
  if (!around(e, "#figures")) closeCell();
});
/** The rest of the rows, as the viewer last had it. */
function setMore(on: boolean): void {
  state.more = on;
  const b = byId("more-figures");
  b.textContent = on ? "Fewer figures" : "More figures";
  b.setAttribute("aria-expanded", String(on));
}
try {
  setMore(localStorage.getItem("moreFigures") === "1");
} catch {
  setMore(false);
}

byId("more-figures").addEventListener("click", () => {
  setMore(!state.more);
  try {
    localStorage.setItem("moreFigures", state.more ? "1" : "0");
  } catch {
    /* Private browsing: for now only. */
  }
  if (state.recent.length) drawFigures();
  else figuresConnecting();
});

export function figuresConnecting(): void {
  const told = servers().filter((v) => v.fresh).length;
  const columns = servers().length + (several() && told ? 1 : 0);
  // Of what's under a figure, only this is known before the samples.
  const known = { returning: state.live?.unique?.returning } as Figures;
  byId("figures").innerHTML =
    '<table class="figures"' +
    tableHead(told) +
    '<tbody aria-hidden="true">' +
    rowsShown([])
      .map((r) => {
        const note = r.note ? r.note(known) : "";
        let cells = "";
        for (let i = 0; i < columns; i++)
          cells +=
            "<td>" +
            skelBar("5rem") +
            (note && !i ? '<span class="sub">' + skelText(note) + "</span>" : "") +
            (r.k ? '<span class="spark"></span>' : "") +
            "</td>";
        return "<tr><td>" + r.name + "</td>" + cells + "</tr>";
      })
      .join("") +
    "</tbody></table>";
}
