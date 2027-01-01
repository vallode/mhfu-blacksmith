/**
 * The hunter's file, beside the list on the Hunters tab: what's known of the picked player now, from
 * the stream, and their last 24 hours and 30 days, asked for when they're picked and each minute
 * after (GET /hunter, hunter-file.ts). One who leaves stays there as they were.
 */
import { dropsOften, dropsText, loginsText, nameHtml, troubles } from "./players.js";
import { byId } from "./page.js";
import { drawOver } from "./redraw.js";
import { me, serverOf, serverTag, servers, several, state } from "./state.js";
import { story } from "./story.js";
import {
  bytes,
  clock,
  day as dayText,
  duration,
  esc,
  macText,
  ms,
  or,
  pct,
  place,
  rate,
  skelBar,
} from "./text.js";
import { DAY } from "./time.js";
import type { ClientStats } from "../hub.js";
import type { FileDay, HunterFile, PingSpan } from "../hunter-file.js";

const AGAIN_MS = 60000;
/** Every server reads two days of its records for an ask, so not for those only passed by. */
const SETTLED_MS = 250;
/** hunter-file.ts's SPAN_MS. */
const SPAN = 600000;
/** A ping at which a hunt is no longer smooth: two signal bars end here (signal-bars.c). */
const HIGH_PING = 180;
/** The weapons' sprites, by the class's number in the game (labels.ts). */
const WEAPONS = [
  "--sprite-great-sword",
  "--sprite-heavy-bowgun",
  "--sprite-hammer",
  "--sprite-lance",
  "--sprite-sword-and-shield",
  "--sprite-light-bowgun",
  "--sprite-dual-blades",
  "--sprite-long-sword",
  "--sprite-hunting-horn",
  "--sprite-gunlance",
  "--sprite-bow",
];

interface Picked {
  mac: string;
  /** As last seen. */
  c: ClientStats;
  /** They're on now. */
  on: boolean;
  file?: HunterFile;
  failed?: boolean;
  askedAt: number;
}
let picked: Picked | undefined;
/** Asks so far: only the newest's answer counts. */
let asks = 0;

export function pickedMac(): string | undefined {
  return picked && picked.mac;
}

export function pick(mac: string): void {
  const c = state.live && state.live.clients[mac];
  if (!c || (picked && picked.mac === mac)) return;
  const p: Picked = { mac, c, on: true, askedAt: Date.now() };
  picked = p;
  byId("file-body").scrollTop = 0;
  setTimeout(() => {
    if (picked === p) ask(p);
  }, SETTLED_MS);
  drawFile();
}

function ask(p: Picked): void {
  const n = ++asks;
  p.askedAt = Date.now();
  const done = (file?: HunterFile) => {
    if (n !== asks || picked !== p) return;
    // What came before stands, should this one fail.
    if (file) p.file = file;
    p.failed = !file;
    drawFile();
  };
  fetch("hunter?mac=" + p.mac)
    .then((r) => (r.ok ? (r.json() as Promise<HunterFile>) : undefined))
    .then(done, () => done());
}

export function drawFile(): void {
  const p = picked;
  if (!p) {
    put("file-now", '<div class="empty">Nobody is picked.</div>');
    put("file-past", "");
    return;
  }
  const live = state.live;
  const now = live && live.clients[p.mac];
  if (now) p.c = now;
  p.on = !!now;
  if (Date.now() - p.askedAt >= AGAIN_MS) ask(p);
  put("file-now", nowHtml(p, (live && live.at) || state.liveAt));
  put(
    "file-past",
    p.file ? pastHtml(p.file, (live && live.at) || state.liveAt) : p.failed ? FAILED : SKELETON,
  );
}

const drawn: Record<string, string> = {};
function put(id: string, html: string): void {
  if (drawn[id] === html) return;
  drawn[id] = html;
  drawOver(byId(id), html);
}

const FAILED =
  '<div class="empty">Their records couldn\'t be read. Trying again in a minute.</div>';
const SKELETON =
  part("Ping, 24 hours", "") +
  skelBar("100%", "height:10rem") +
  part("Hours a day, 30 days", "") +
  skelBar("100%", "height:7rem") +
  part("Latest", "") +
  ["58%", "74%", "46%", "66%"].map((w) => '<div class="lines">' + skelBar(w) + "</div>").join("");

function part(title: string, aside: string, hint = ""): string {
  return (
    "<h3" +
    (hint ? ' title="' + esc(hint) + '"' : "") +
    ">" +
    title +
    (aside ? "<span>" + aside + "</span>" : "") +
    "</h3>"
  );
}

function nowHtml(p: Picked, at: number): string {
  const { c, mac } = p;
  const weapon = p.on ? c.weapon : undefined;
  const sprite = weapon && WEAPONS[weapon.kind];
  const wrong = p.on ? troubles(c, at) : [];
  const on = c.server === undefined ? me() : serverOf(c.server);
  // Only its own server knows a player's traffic, and that may not say.
  const known = c.server === undefined || c.heardAt !== undefined;
  const { inRate, outRate } = rates(mac, c);
  const item = (name: string, value: string | number, hint: string, warn?: boolean) =>
    '<div title="' +
    esc(hint) +
    '"><dt>' +
    name +
    "</dt><dd" +
    (warn ? ' class="warn"' : "") +
    ">" +
    esc(value) +
    "</dd></div>";
  const tile = (name: string, value: string, hint: string, warn?: boolean) =>
    '<div title="' +
    esc(hint) +
    '"><b' +
    (warn ? ' class="warn"' : "") +
    ">" +
    esc(value) +
    "</b>" +
    name +
    "</div>";
  const resent = p.file && p.file.resent;
  return (
    '<div class="who-top"><span class="icon" style="--icon:var(' +
    (sprite || "--sprite-helmet") +
    ')"' +
    (weapon ? ' title="' + esc(weapon.name) + '"' : "") +
    ' aria-hidden="true"></span><div><div class="name">' +
    nameHtml(c) +
    '</div><div class="sub">' +
    esc(macText(mac)) +
    "</div></div>" +
    (several() ? serverTag(on) : "") +
    "</div><div>" +
    wrong
      .map(
        (t) =>
          '<div class="alert on ' +
          t.kind +
          '"><strong>' +
          esc(t.text) +
          "</strong> " +
          "<span>" +
          esc(t.title) +
          "</span></div>",
      )
      .join("") +
    '</div><div class="tiles">' +
    (p.on
      ? tile(
          "Online",
          c.since === undefined ? "\u2013" : duration(at - c.since),
          "Since their newest login.",
        )
      : tile("Now", "Offline", "They have left since you picked them.")) +
    tile(
      "Ping",
      p.on && c.ping ? ms(c.ping.lowMs) : "\u2013",
      "The round trip to their server, the lowest of the last few minutes, read once a minute.",
      !!c.ping && p.on && c.ping.lowMs >= HIGH_PING,
    ) +
    tile(
      "Sent again",
      resent === undefined ? "\u2013" : pct(resent),
      "The share of what was sent to them in the last hour that had to be sent again: packets lost on the way.",
      resent !== undefined && resent >= 0.02,
    ) +
    tile(
      "Drops, 1 h",
      dropsText(c),
      "How often they were cut off in the last hour: the connection was lost, or PPSSPP closed while they were in the village, a hall or a quest.",
      dropsOften(c),
    ) +
    "</div><dl>" +
    (p.on
      ? item("Place", c.group ? place(c.group) : "none", "Where they are.") +
        (c.quest !== undefined
          ? item("Quest", c.quest || "not known", "The quest they're out on.")
          : "") +
        (weapon ? item("Weapon", weapon.name, "What they hunt with, as their disc says.") : "")
      : "") +
    (p.on && known
      ? item("In", or(inRate, rate) + ", " + bytes(c.bytesIn) + " in all", "What they send.") +
        item("Out", or(outRate, rate) + ", " + bytes(c.bytesOut) + " in all", "What they're sent.")
      : "") +
    (p.on ? item("Connections", c.conns, "Logins and relay sockets.") : "") +
    item(
      "Logins, 1 h",
      loginsText(c),
      "Logins in the last hour. The game makes one for each hall, list of halls and quest, so many are nothing wrong.",
    ) +
    (c.product
      ? item("Game", c.product, "The disc's code. Only players of one game meet in a place.")
      : "") +
    item(
      "Linked",
      c.hunter === undefined ? "\u2013" : c.hunter ? "Yes" : "No",
      "Whether they proved to be a linked hunter this session.",
    ) +
    item(
      "Port offset",
      c.offset === undefined ? "\u2013" : c.offset,
      "What PPSSPP adds to its ports; the server translates between players whose offsets differ.",
    ) +
    "</dl>"
  );
}

/** Bytes a second now: as their own server says, or since the picture before. With none before there's no telling yet, which isn't 0. */
function rates(mac: string, c: ClientStats): { inRate?: number; outRate?: number } {
  if (c.inRate !== undefined) return { inRate: c.inRate, outRate: c.outRate };
  const was = state.prev && state.prev.clients[mac];
  if (!was) return {};
  const secs = Math.max((state.liveAt - state.prevAt) / 1000, 1);
  return {
    inRate: Math.max(c.bytesIn - was.bytesIn, 0) / secs,
    outRate: Math.max(c.bytesOut - was.bytesOut, 0) / secs,
  };
}

function pastHtml(f: HunterFile, at: number): string {
  const without = servers()
    .filter((v) => f.missing.indexOf(v.id) >= 0)
    .map((v) => v.short || "this server");
  return (
    (without.length
      ? '<div class="sub without">Without the records of ' + esc(without.join(" and ")) + ".</div>"
      : "") +
    pingHtml(f.pings, at) +
    daysHtml(f.days) +
    part("Latest", "") +
    (f.lines.length
      ? '<div class="lines">' +
        f.lines
          .map(
            (l) =>
              '<div class="' +
              esc(l.level) +
              '"><time>' +
              when(l.at) +
              "</time><span>" +
              esc(story(l.text)) +
              "</span></div>",
          )
          .join("") +
        "</div>"
      : '<div class="empty">Nothing in the log since yesterday.</div>')
  );
}

function when(t: number): string {
  const today = new Date(t).toDateString() === new Date().toDateString();
  return (today ? "" : dayText(t) + " ") + clock(t);
}

/** Both charts are 1000 wide, stretched to the panel; their words are beside them, unstretched. */
const WIDE = 1000;

export function pingHtml(all: PingSpan[], now: number): string {
  const end = (Math.floor(now / SPAN) + 1) * SPAN;
  // The oldest may have begun before the chart does.
  const pings = all.filter((p) => p.at >= end - DAY);
  if (!pings.length)
    return part("Ping, 24 hours", "") + '<div class="empty">None was read in this time.</div>';
  const high = 100;
  const worst = Math.max.apply(
    null,
    pings.map((p) => p.worst),
  );
  const least = Math.min.apply(
    null,
    pings.map((p) => p.ms),
  );
  const top = Math.max(HIGH_PING * 1.1, worst * 1.05);
  const x = (at: number) => (((at - (end - DAY)) / DAY) * WIDE).toFixed(1);
  const y = (v: number) => (high - (v / top) * high).toFixed(1);
  // A gap where they weren't on; a span alone is a short line.
  const runs: PingSpan[][] = [];
  pings.forEach((p, i) => {
    const before = pings[i - 1];
    if (before && p.at - before.at === SPAN) runs[runs.length - 1]!.push(p);
    else runs.push([p]);
  });
  const path = (of: (p: PingSpan) => number) =>
    runs
      .map((run) => {
        const points = run.map((p) => x(p.at + SPAN / 2) + " " + y(of(p)));
        return "M" + (run.length > 1 ? points.join("L") : points[0] + "h3");
      })
      .join("");
  return (
    part(
      "Ping, 24 hours",
      Math.round(least) + " to " + Math.round(worst) + " ms",
      "Every 10 minutes: the middle ping (bright), and the highest (dim). A gap is when they weren't on.",
    ) +
    '<div class="graph"><svg viewBox="0 0 ' +
    WIDE +
    " " +
    high +
    '" preserveAspectRatio="none" role="img" aria-label="Ping over the last 24 hours">' +
    '<path class="high" d="M0 ' +
    y(HIGH_PING) +
    "H" +
    WIDE +
    '"/><path class="worst" d="' +
    path((p) => p.worst) +
    '"/><path class="ping" d="' +
    path((p) => p.ms) +
    '"/>' +
    pings
      .map(
        (p) =>
          '<rect x="' +
          x(p.at) +
          '" y="0" width="' +
          ((SPAN / DAY) * WIDE).toFixed(1) +
          '" height="' +
          high +
          '"><title>' +
          when(p.at) +
          ": " +
          Math.round(p.ms) +
          " ms, at most " +
          Math.round(p.worst) +
          " ms</title></rect>",
      )
      .join("") +
    '</svg><span class="high" style="top:' +
    y(HIGH_PING) +
    '%">' +
    HIGH_PING +
    " ms</span></div>" +
    '<div class="ends"><span>' +
    clock(end - DAY) +
    "</span><span>" +
    clock(end - DAY / 2) +
    "</span><span>Now</span></div>"
  );
}

export function daysHtml(days: FileDay[]): string {
  const hours = (s: number) =>
    s < 3600
      ? Math.ceil(s / 60) + " min"
      : (s >= 36000 ? Math.round(s / 3600) : +(s / 3600).toFixed(1)) + " h";
  const all = days.reduce((n, d) => n + d.seconds, 0);
  const on = days.filter((d) => d.logins || d.seconds).length;
  const most = Math.max.apply(null, days.map((d) => d.seconds).concat(3600));
  const wide = WIDE / days.length;
  const date = (d: FileDay) => {
    const [y, m, n] = d.day.split("-").map(Number);
    return dayText(new Date(y!, m! - 1, n!).getTime());
  };
  return (
    part(
      "Hours a day, 30 days",
      hours(all) + " on " + on + (on === 1 ? " day" : " days"),
      "Days are UTC's. Time is added up over the servers.",
    ) +
    '<div class="graph days"><svg viewBox="0 0 ' +
    WIDE +
    ' 100" preserveAspectRatio="none" role="img" aria-label="Hours online a day over the last 30 days">' +
    days
      .map((d, i) => {
        // Any time at all shows.
        const h = d.logins || d.seconds ? Math.max((d.seconds / most) * 100, 2) : 0;
        const box = (top: number, height: number) =>
          ' x="' +
          (i * wide + 2).toFixed(1) +
          '" y="' +
          top.toFixed(1) +
          '" width="' +
          (wide - 4).toFixed(1) +
          '" height="' +
          height.toFixed(1) +
          '"';
        return (
          "<g" +
          (i === days.length - 1 ? ' class="today"' : "") +
          '><rect class="bar"' +
          box(100 - h, h) +
          "/><rect" +
          box(0, 100) +
          "><title>" +
          date(d) +
          ": " +
          (h
            ? hours(d.seconds) + ", " + d.logins + (d.logins === 1 ? " login" : " logins")
            : "not on") +
          "</title></rect></g>"
        );
      })
      .join("") +
    "</svg></div>" +
    '<div class="ends"><span>' +
    (days[0] ? date(days[0]) : "") +
    "</span><span>Today</span></div>"
  );
}
