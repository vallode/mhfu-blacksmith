/** The Hunters tab: who's on, what's wrong with them and where they are, beside the picked one's file (file.ts). */
import { drawFile, pick, pickedMac } from "./file.js";
import { byId, set } from "./page.js";
import { nameHtml, signal, troubles } from "./players.js";
import { drawRows } from "./redraw.js";
import { me, serverOf, serverTag, servers, several, state } from "./state.js";
import { duration, esc, macText, ms, place } from "./text.js";
import type { ClientStats } from "../hub.js";

/** Which hunters are listed: those of a kind, with this in their names, MAC, place or quest. */
export type Shown = "all" | "village" | "halls" | "quest" | "trouble";
export const view: { shown: Shown; words: string } = { shown: "all", words: "" };

function isShown(mac: string, c: ClientStats, at: number): boolean {
  const group = c.group || "";
  const kind =
    view.shown === "all" ||
    (view.shown === "village" && group === "POKKE") ||
    (view.shown === "halls" && /^MHP2Q0/.test(group)) ||
    (view.shown === "quest" && c.quest !== undefined) ||
    (view.shown === "trouble" && troubles(c, at).length > 0);
  if (!kind) return false;
  const text = [c.name, c.character, mac, macText(mac), group && place(group), c.quest]
    .join(" ")
    .replace(/\s+/g, " ")
    .toLowerCase();
  return text.indexOf(view.words.trim().toLowerCase().replace(/\s+/g, " ")) >= 0;
}

export function drawHunters(): void {
  const live = state.live;
  if (!live) return;
  const client = (mac: string) => live.clients[mac]!;
  const names = { numeric: true, sensitivity: "base" } as const;
  const all = Object.keys(live.clients).sort(
    (a, b) =>
      (client(a).name || "").localeCompare(client(b).name || "", undefined, names) ||
      (client(a).character || "").localeCompare(client(b).character || "", undefined, names) ||
      (a < b ? -1 : 1),
  );
  const at = live.at || state.liveAt;
  const many = several();
  set(
    "clients-count",
    !all.length
      ? ""
      : many
        ? servers()
            .map(
              (v) =>
                v.short +
                " " +
                all.filter((mac) =>
                  v.self ? client(mac).server === undefined : client(mac).server === v.id,
                ).length,
            )
            .join(", ")
        : all.length + (all.length === 1 ? " player" : " players"),
  );
  const wrong = all.filter((mac) => troubles(client(mac), at).length);
  set("trouble-n", wrong.length ? String(wrong.length) : "");
  // Someone's file is there from the start: one with something wrong, if there is.
  const first = wrong[0] || all[0];
  if (!pickedMac() && first) pick(first);
  const macs = all.filter((mac) => isShown(mac, client(mac), at));
  drawRows(
    byId("clients"),
    macs.length
      ? '<table class="fixed">' +
          clientsHead(many) +
          "<tbody>" +
          macs.map((mac) => row(mac, client(mac), at, many)).join("") +
          "</tbody></table>"
      : '<div class="empty">' + (all.length ? "Nobody matches." : "Nobody is online.") + "</div>",
  );
  drawFile();
}

function row(mac: string, c: ClientStats, at: number, many: boolean): string {
  const on = c.server === undefined ? me() : serverOf(c.server);
  const isPicked = mac === pickedMac();
  const flags = troubles(c, at)
    .map(
      (t) =>
        '<span class="flag ' + t.kind + '" title="' + esc(t.title) + '">' + esc(t.text) + "</span>",
    )
    .join("");
  return (
    '<tr class="who' +
    (isPicked ? " picked" : "") +
    '" data-key="' +
    esc(mac) +
    '" data-mac="' +
    esc(mac) +
    '"><td><button type="button" class="name" aria-pressed="' +
    isPicked +
    '">' +
    nameHtml(c) +
    '</button><div class="id"><span class="mono sub">' +
    esc(macText(mac)) +
    "</span>" +
    (flags ? '<span class="flags">' + flags + "</span>" : "") +
    "</div></td>" +
    (many ? '<td class="server">' + serverTag(on) + "</td>" : "") +
    '<td class="place">' +
    (c.group ? esc(place(c.group)) : '<span class="sub">none</span>') +
    (c.quest !== undefined
      ? '<span class="quest">' + esc(c.quest || "On a quest") + "</span>"
      : "") +
    '</td><td class="n online">' +
    (c.since !== undefined ? duration(at - c.since) : "") +
    '</td><td class="n">' +
    (c.ping ? ms(c.ping.lowMs) : "\u2013") +
    '</td><td class="bars">' +
    signal(c.ping && c.ping.lowMs) +
    "</td></tr>"
  );
}

/** The table's heading and columns; their widths are the page's style. */
export function clientsHead(many: boolean): string {
  const cols = [...(many ? ["server"] : []), "place", "online", "ping", "bars"];
  return (
    "<colgroup><col>" +
    cols.map((c) => '<col class="' + c + '">').join("") +
    "</colgroup><thead><tr><th>Name</th>" +
    (many ? '<th class="server">Server</th>' : "") +
    '<th>Place</th><th class="n online">Online</th><th class="n" title="The round trip to their server, read once a minute">Ping</th><th class="bars"></th></tr></thead>'
  );
}
