/** The Log tab. */
import { byId, set } from "./page.js";
import { push } from "./samples.js";
import { me, serverOf, several, state } from "./state.js";
import { clock, day, esc, skelBar } from "./text.js";
import type { LogLine } from "../logbook.js";

/** The log: the stream's lines, or, while searching, the whole book's matches (/log) and the stream's after. */
export const LOG_KEEP = 2000;
const MAC_COLONS = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i;
interface LogState {
  all: LogLine[];
  /** A search's lines; null: none is on. */
  found: LogLine[] | null;
  q: string;
  /** Warnings and errors only. */
  bad: boolean;
  /** Searches asked for so far: only the newest's answer counts. */
  asked: number;
  queued: boolean;
}
export const logState: LogState = {
  all: [],
  found: null,
  q: "",
  bad: false,
  asked: 0,
  queued: false,
};
/** What is in the log's DOM now, so new lines can be appended and old ones pruned in place. */
let logView: {
  source: "found" | "all";
  q: string;
  bad: boolean;
  list: LogLine[];
  count: number;
  last: LogLine | null;
} | null = null;
export const logEl = byId("log");
export const logQ = byId<HTMLInputElement>("log-q");
export const logBad = byId<HTMLInputElement>("log-bad");
const logFollow = byId<HTMLInputElement>("log-follow");
function logWords(): string[] {
  return logState.q
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (MAC_COLONS.test(w) ? w.replace(/:/g, "") : w).toLowerCase());
}

function logMatch(l: LogLine): boolean {
  if (logState.bad && l.level === "info") return false;
  const t = l.text.toLowerCase();
  return logWords().every((w) => t.indexOf(w) >= 0);
}

function logTime(t: number): string {
  const d = new Date(t);
  return (d.toDateString() === new Date().toDateString() ? "" : day(t) + " ") + clock(t, true);
}

export function logSkeleton(): string {
  const widths = ["58%", "74%", "46%", "66%", "52%", "78%", "61%", "49%", "71%", "55%"];
  return widths
    .map(
      (w) =>
        '<div aria-hidden="true"><time>' +
        skelBar("6.5rem") +
        "</time>" +
        skelBar(w, "max-width:calc(100% - 8rem)") +
        "</div>",
    )
    .join("");
}

/** Why a player's lines aren't here: they're on another server, and so is its log. */
function elsewhere(): string {
  const c = state.live && state.live.clients[logWords().join("")];
  if (!c || c.server === undefined) return "";
  const v = serverOf(c.server);
  return (
    " This hunter is on " +
    v.short +
    " (" +
    v.name +
    "), and what happens there is in that server's log."
  );
}

function logLineEl(l: LogLine): HTMLElement {
  const div = document.createElement("div");
  div.className = l.level;
  div.innerHTML = "<time>" + logTime(l.at) + "</time>" + esc(l.text);
  return div;
}

function rebuildLog(lines: LogLine[]): void {
  logEl.innerHTML = "";
  if (!lines.length) {
    logEl.innerHTML =
      '<div class="sub">' +
      (logState.found ? "No line matches." + esc(elsewhere()) : "Nothing logged yet.") +
      "</div>";
    return;
  }
  for (let i = 0; i < lines.length; i++) logEl.appendChild(logLineEl(lines[i]!));
}

export function drawLog(): void {
  logState.queued = false;
  if (state.tab !== "log") return;
  if (!state.startedAt && !logState.found) {
    logEl.innerHTML = logSkeleton();
    logView = null;
    return;
  }
  const lines = logState.found || logState.all;
  const source = logState.found ? "found" : "all";
  const view = logView;
  let same = !!(
    view &&
    view.source === source &&
    view.q === logState.q &&
    view.bad === logState.bad &&
    view.list === lines &&
    view.count > 0
  );
  let tail = -1;
  if (view && same) {
    for (let k = lines.length - 1; k >= 0; k--)
      if (lines[k] === view.last) {
        tail = k;
        break;
      }
    same = tail >= 0 && tail + 1 <= view.count;
  }
  if (!view || !same) {
    rebuildLog(lines);
    logView = {
      source,
      q: logState.q,
      bad: logState.bad,
      list: lines,
      count: lines.length,
      last: lines[lines.length - 1] || null,
    };
  } else {
    const drop = view.count - (tail + 1);
    for (let d = 0; d < drop; d++) {
      if (logEl.firstChild) logEl.removeChild(logEl.firstChild);
    }
    for (let a = tail + 1; a < lines.length; a++) logEl.appendChild(logLineEl(lines[a]!));
    view.count = lines.length;
    view.last = lines[lines.length - 1] || null;
  }
  set(
    "log-count",
    (several() ? me().short + "'s own log, " : "") +
      (logState.found ? lines.length + " found" : lines.length + " lines") +
      (logState.found && lines.length >= LOG_KEEP ? ", the newest shown" : ""),
  );
  if (logFollow.checked) logEl.scrollTop = logEl.scrollHeight;
}

export function queueLog(): void {
  if (state.tab !== "log") return;
  if (!logState.queued) {
    logState.queued = true;
    requestAnimationFrame(drawLog);
  }
}

export function addLine(l: LogLine): void {
  push(logState.all, l, LOG_KEEP);
  if (logState.found && logMatch(l)) push(logState.found, l, LOG_KEEP);
  queueLog();
}

export function searchLog(): void {
  logState.q = logQ.value.trim();
  logState.bad = logBad.checked;
  // Counted when cleared too, so a search still under way isn't shown.
  const asked = ++logState.asked;
  if (!logState.q && !logState.bad) {
    logState.found = null;
    queueLog();
    return;
  }
  fetch(
    "log?format=json&limit=" +
      LOG_KEEP +
      "&q=" +
      encodeURIComponent(logState.q) +
      (logState.bad ? "&level=warn" : ""),
  )
    .then((r) => r.json())
    .then((lines: LogLine[]) => {
      if (asked === logState.asked) {
        logState.found = lines;
        queueLog();
      }
    })
    .catch(() => {});
}
let searchTimer: ReturnType<typeof setTimeout> | undefined;
logQ.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(searchLog, 250);
});
logBad.addEventListener("change", searchLog);
logFollow.addEventListener("change", queueLog);
