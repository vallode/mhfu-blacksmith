/** The Overview: what's on now, and the links between the servers. */
import { drawCharts } from "./charts.js";
import { drawFigures } from "./figures.js";
import { around, byId, set } from "./page.js";
import { me, serverOf, servers, several, state } from "./state.js";
import { duration, esc, inTraining, int, skelText } from "./text.js";

/** The links that are down, as warnings: not for the moment a deploy takes. And those between two other servers. */
const DOWN_MS = 5000;
export function isBlip({ downMs }: { downMs?: number }): boolean {
  return downMs !== undefined && downMs < DOWN_MS;
}

export function drawLinks(): void {
  const links = (state.live && state.live.links) || [];
  const self = me().id;
  const page = byId("page-overview").classList;
  page.toggle("linked", several());
  page.toggle("many", servers().length > 2);
  byId("links").innerHTML = links
    .filter((l) => !l.connected && !isBlip(l))
    .map((l) => {
      const a = serverOf(l.a);
      const b = serverOf(l.b);
      const mine = l.a === self || l.b === self;
      const other = l.a === self ? b : a;
      return (
        '<div class="alert crit on"><strong>No link ' +
        (mine ? "to " + esc(other.name) : "between " + esc(a.name) + " and " + esc(b.name)) +
        (l.downMs === undefined ? "" : " for " + duration(l.downMs)) +
        ".</strong> <span>" +
        "Hunters on one don't see those on the other" +
        (mine ? ", and " + esc(other.short) + "'s aren't counted here" : "") +
        ".</span></div>"
      );
    })
    .join("");
}

function drawPick(): void {
  // Drawn again only when it changes, so a press on a button isn't lost.
  const pick = byId("pick");
  const buttons = several()
    ? [
        { pick: "all", short: "All", name: "All servers" },
        ...servers().map((v) => ({ pick: String(v.id), short: v.short, name: v.name })),
      ]
    : [];
  const html = buttons
    .map(
      (b) =>
        '<button type="button" data-server="' +
        b.pick +
        '" title="' +
        esc(b.name) +
        '" aria-pressed="' +
        (b.pick === state.pick) +
        '">' +
        esc(b.short) +
        "</button>",
    )
    .join("");
  if (state.picks !== html) pick.innerHTML = state.picks = html;
}

function drawOverviewLinks(): void {
  const links = (state.live && state.live.links) || [];
  byId("far-links").innerHTML = links
    .map(
      (l) =>
        "<span>" +
        esc(serverOf(l.a).short) +
        "\u2013" +
        esc(serverOf(l.b).short) +
        " " +
        (l.connected
          ? l.rttMs === undefined
            ? "linked"
            : int(l.rttMs) + " ms"
          : '<span class="bad">no link</span>') +
        "</span>",
    )
    .join("");
  drawPick();
}

byId("pick").addEventListener("click", (e) => {
  const b = around(e, "button");
  if (!b) return;
  state.pick = b.dataset.server!;
  drawPick();
  drawCharts();
});

/** The servers not counted, before the most at once. */
function without(): string {
  const away = servers()
    .filter((v) => !v.connected)
    .map((v) => v.short);
  return away.length ? "Without " + away.join(" and ") + ": no link. " : "";
}

/** Only the tab in sight is drawn on each update; switching tabs draws it from the current state. */
export function drawOverview(): void {
  const s = state.recent[state.recent.length - 1];
  const live = state.live;
  if (s) {
    set("hunters", int(s.hunters));
    let peak = 0;
    let peakMonth = 0;
    state.minutes.concat(state.recent).forEach((x) => {
      if (x.hunters > peak) peak = x.hunters;
    });
    state.hours.forEach((x) => {
      if (x.hunters > peakMonth) peakMonth = x.hunters;
    });
    peakMonth = Math.max(peak, peakMonth);
    set(
      "peak",
      without() + "Most at once: " + int(peak) + " in 24 h, " + int(peakMonth) + " in 30 days",
    );
    set("t-village", int(s.village));
    set("t-halls", int(s.halls));
    drawFigures();
  } else if (live?.hunters !== undefined && live.village !== undefined) {
    // What the page was served with has these before the samples come.
    set("hunters", int(live.hunters));
    set("t-village", int(live.village));
    set("t-halls", int(live.halls.reduce((n, h) => n + h.hunters, 0)));
    byId("peak").innerHTML = esc(without()) + skelText("Most at once: 00 in 24 h, 00 in 30 days");
  }
  drawOverviewLinks();
  if (live) {
    set(
      "t-halls-sub",
      live.halls.length === 1 ? "Halls, 1 open" : "Halls, " + live.halls.length + " open",
    );
    set(
      "t-training",
      int(
        live.groups.reduce(
          (n, g) => n + (inTraining(g.name.slice(g.name.indexOf("/") + 1)) ? g.members : 0),
          0,
        ),
      ),
    );
  }
}
