/**
 * The dashboard's page (dashboard.ts), in the browser: its tabs, its stream of
 * figures from /events (events.ts), and what each tab draws of them. Bundled
 * into the page by script.ts.
 */
import { drawCharts, root } from "./charts.js";
import { closeCell, drawFigures, figuresConnecting } from "./figures.js";
import { clientsHead, drawHunters, opened, placesHead } from "./hunters.js";
import {
  LOG_KEEP,
  addLine,
  drawLog,
  logEl,
  logQ,
  logSkeleton,
  logState,
  queueLog,
  searchLog,
} from "./log.js";
import { drawLinks, drawOverview, isBlip } from "./overview.js";
import { around, byId, set } from "./page.js";
import { sumOf } from "./samples.js";
import {
  addSample,
  me,
  otherStore,
  recentErrors,
  servers,
  setLive,
  several,
  state,
  withOwn,
} from "./state.js";
import { duration, int, skelBar } from "./text.js";
import type { LogLine } from "../logbook.js";
import type { Sample } from "../monitor.js";
import type { DashboardEvents, Hello, SampleList } from "./events.js";
import type { Range, Tab } from "./state.js";

// Nothing is painted before the script ends, with the skeleton drawn.
document.documentElement.classList.add("drawn");

/** The tab's icon: the logomark, from the look. */
const logo = /url\(\s*["']?([^"')]+)/.exec(
  getComputedStyle(document.documentElement).getPropertyValue("--sprite-whetstone"),
);
if (logo) byId<HTMLLinkElement>("favicon").href = logo[1]!;

function render(): void {
  const s = state.recent[state.recent.length - 1];
  const live = state.live;
  if (s) {
    const broke = recentErrors();
    const all = broke.reduce((n, x) => n + x.n, 0);
    const own = broke.filter((x) => x.self)[0];
    byId("errs").classList.toggle("on", all > 0);
    set(
      "errs-title",
      (all === 1 ? "1 error in the last 10 minutes" : all + " errors in the last 10 minutes") +
        (several() ? ": " + broke.map((x) => x.n + " on " + x.short).join(", ") : "") +
        ".",
    );
    set(
      "errs-text",
      "Each was a throw the server caught, and the player it came from, if any, was dropped. Their stacks are in " +
        (several() ? "that server's log." : "the log."),
    );
    set("tab-log-n", own ? String(own.n) : "");
  }
  drawLinks();
  if (state.tab === "overview") drawOverview();
  retitle();
  if (state.startedAt) set("uptime", "up " + duration(Date.now() - state.startedAt));
  if (!live) return;
  const members = live.groups.reduce((n, g) => n + g.members, 0);
  byId("dupes").classList.toggle("on", members > live.users);
  if (members > live.users) {
    set(
      "dupes-text",
      members +
        " group places are held by " +
        live.users +
        " logged-in hunters. Two PPSSPPs share a MAC address (a copied config), so one replaces the other and nobody sees it" +
        (several() ? ", or one is moving from one server to another." : "."),
    );
  }
  set("tab-hunters-n", String(Object.keys(live.clients).length));
  if (state.tab === "hunters") drawHunters();
}

/** The tab's title, so a background tab shows how things stand: errors in the last 10 minutes first, then who's on. */
function retitle(): void {
  const s = state.recent[state.recent.length - 1];
  const parts: string[] = [];
  if (!state.on) parts.push(state.startedAt ? "Reconnecting" : "Connecting");
  else if (s) {
    if (servers().some((v) => !v.connected && !isBlip(v))) parts.push("No link");
    const errs = sumOf(recentErrors(), (x) => x.n);
    if (errs) parts.push(errs === 1 ? "1 error" : int(errs) + " errors");
    parts.push(int(s.hunters) + " online" + (s.halls ? ", " + int(s.halls) + " in halls" : ""));
  }
  parts.push("Ad hoc server");
  document.title = parts.join(" \u00b7 ");
}

byId("clients").addEventListener("click", (e) => {
  const more = around(e, ".more");
  if (more) {
    const mac = more.dataset.more!;
    if (opened[mac]) delete opened[mac];
    else opened[mac] = true;
    render();
    return;
  }
  const who = around(e, ".who");
  if (!who) return;
  logQ.value = who.dataset.mac!;
  searchLog();
  location.hash = "log";
});

/** The tabs: one page at a time, named in the address. */
const TABS: Tab[] = ["overview", "hunters", "log"];
function show(name: string): void {
  closeCell();
  const shown = TABS.find((t) => t === name) || "overview";
  state.tab = shown;
  TABS.forEach((t) => {
    const tab = byId("tab-" + t);
    byId("page-" + t).hidden = t !== shown;
    tab.setAttribute("aria-selected", String(t === shown));
    tab.tabIndex = t === shown ? 0 : -1;
  });
  if (shown === "log") drawLog();
  if (shown === "hunters") drawHunters();
  if (shown === "overview") {
    drawOverview();
    drawCharts();
  }
}
TABS.forEach((t, i) => {
  const tab = byId("tab-" + t);
  tab.addEventListener("click", () => {
    location.hash = t;
  });
  tab.addEventListener("keydown", (e) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const next = TABS[(i + step + TABS.length) % TABS.length]!;
    location.hash = next;
    byId("tab-" + next).focus();
  });
});
addEventListener("hashchange", () => {
  show(location.hash.slice(1));
});

/** The stream. */
const badge = byId("live");
function connected(on: boolean, text: string): void {
  badge.classList.toggle("off", !on);
  badge.classList.remove("opening");
  badge.lastChild!.textContent = text;
  state.on = on;
  retitle();
}

const source = new EventSource("events");
/** Has `take` get the stream's events of a kind. */
function on<K extends keyof DashboardEvents>(kind: K, take: (data: DashboardEvents[K]) => void) {
  source.addEventListener(kind, (e: MessageEvent<string>) => take(JSON.parse(e.data)));
}

function setRelease(h: Hello): void {
  set(
    "release",
    (several() ? me().short + ", " : "") + (h.release ? "release " + h.release.slice(0, 7) : ""),
  );
}

/** The history comes in pieces before the hello, kept aside till then: a reconnecting page shows what it had. */
let comingLog: LogLine[] = [];
let coming: Record<string, Sample[]> = {};
on("history", ({ log, ...lists }) => {
  if (log) comingLog = comingLog.concat(log);
  Object.entries(lists).forEach(([k, list]) => {
    if (list) coming[k] = (coming[k] || []).concat(list);
  });
});
on("hello", (h) => {
  state.prev = null;
  state.live = null;
  setLive(h.live, Date.now());
  state.others = {};
  Object.entries(coming).forEach(([k, list]) => {
    const of = /^(recent|minutes|hours):(\d+)$/.exec(k);
    if (of) otherStore(of[2]!)[of[1] as SampleList] = list.map(withOwn);
  });
  state.step = h.everyMs || 1000;
  state.recent = (coming.recent || []).map(withOwn);
  state.minutes = (coming.minutes || []).map(withOwn);
  state.hours = (coming.hours || []).map(withOwn);
  state.startedAt = h.startedAt;
  logState.all = comingLog.slice(-LOG_KEEP);
  coming = {};
  comingLog = [];
  if (logState.q || logState.bad) searchLog();
  else queueLog();
  setRelease(h);
  connected(true, "Live");
  render();
  drawCharts();
});
on("sample", (msg) => {
  addSample(state, msg.sample);
  setLive(msg.live, msg.sample.at);
  render();
  drawCharts();
});
// Another server's: drawn with this one's next.
on("other", (o) => {
  addSample(otherStore(o.id), o.sample);
});
on("log", addLine);
source.onerror = () => {
  coming = {};
  comingLog = [];
  connected(false, "Reconnecting");
};

document.querySelectorAll<HTMLElement>("[data-range]").forEach((b) => {
  b.addEventListener("click", () => {
    state.range = b.dataset.range as Range;
    document.querySelectorAll("[data-range]").forEach((o) => {
      o.setAttribute("aria-pressed", String(o === b));
    });
    drawCharts();
  });
});

function renderConnecting(): void {
  figuresConnecting();
  const clientRows = ["10rem", "13rem", "8rem", "12rem", "9rem"]
    .map((w, i) => {
      const pw = ["11rem", "9rem", "13rem", "10rem", "11rem"][i]!;
      return (
        "<tr><td>" +
        skelBar(w) +
        '<span class="mono sub">' +
        skelBar("14rem") +
        "</span></td><td>" +
        skelBar(pw) +
        "</td><td>" +
        skelBar("5rem") +
        '</td><td class="n">' +
        skelBar("6rem") +
        '<span class="sub">' +
        skelBar("5rem") +
        '</span></td><td class="n">' +
        skelBar("6rem") +
        '<span class="sub">' +
        skelBar("5rem") +
        '</span></td><td class="n">' +
        skelBar("2rem") +
        "</td><td></td></tr>"
      );
    })
    .join("");
  byId("clients").innerHTML =
    '<table class="fixed" aria-hidden="true">' +
    clientsHead(false) +
    "<tbody>" +
    clientRows +
    "</tbody></table>";
  const placeRows = ["11rem", "13rem", "10rem", "12rem"]
    .map(
      (w) =>
        "<tr><td>" +
        skelBar(w) +
        '</td><td class="mono">' +
        skelBar("8rem") +
        '</td><td class="n">' +
        skelBar("2rem") +
        "</td></tr>",
    )
    .join("");
  byId("places").innerHTML =
    '<table class="fixed" aria-hidden="true">' +
    placesHead() +
    "<tbody>" +
    placeRows +
    "</tbody></table>";
  logEl.innerHTML = logSkeleton();
}
/** What the page was served with (dashboardPage): all but the samples and the log, so only those have skeletons. */
const first = JSON.parse(byId("first").textContent || "null") as Hello | null;
if (first) {
  setLive(first.live, first.live.at);
  setRelease(first);
  set("uptime", "up " + duration(Date.now() - first.startedAt));
}
renderConnecting();
// With no samples to draw them on, the servers' clocks go on. The uptime doesn't: the server may be down.
setInterval(() => {
  if (state.on || state.tab !== "overview") return;
  if (state.recent.length) drawFigures();
  else figuresConnecting();
}, 10000);
// The charts follow their boxes, which the grid sizes.
if (window.ResizeObserver) new ResizeObserver(drawCharts).observe(root);
else addEventListener("resize", drawCharts);
// The panels' widths go by the servers, and the charts by the panels.
render();
show(location.hash.slice(1));
