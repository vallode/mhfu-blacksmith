/** The Hunters tab: who's on, what's wrong with them, and the places they are in. */
import { byId, set } from "./page.js";
import { me, serverOf, serverTag, servers, several, state } from "./state.js";
import { bytes, duration, esc, macText, place, rate, or } from "./text.js";
import type { ClientStats } from "../hub.js";

export function drawHunters(): void {
  const live = state.live;
  if (!live) return;
  const groups = live.groups
    .slice()
    .sort((a, b) => b.members - a.members || (a.name < b.name ? -1 : 1));
  set(
    "places-count",
    groups.length ? groups.length + (groups.length === 1 ? " group" : " groups") : "",
  );
  byId("places").innerHTML = groups.length
    ? '<table class="fixed">' +
      placesHead() +
      "<tbody>" +
      groups
        .map((g) => {
          const cut = g.name.indexOf("/");
          const game = g.name.slice(0, cut);
          const text = g.name.slice(cut + 1);
          return (
            "<tr><td>" +
            esc(place(text)) +
            '</td><td class="mono">' +
            esc(game) +
            '</td><td class="n">' +
            g.members +
            "</td></tr>"
          );
        })
        .join("") +
      "</tbody></table>"
    : '<div class="empty">Nobody is in a group.</div>';

  const prev: Record<string, ClientStats | undefined> = state.prev ? state.prev.clients : {};
  const secs = Math.max((state.liveAt - state.prevAt) / 1000, 1);
  const client = (mac: string) => live.clients[mac]!;
  const macs = Object.keys(live.clients).sort(
    (a, b) =>
      (client(a).name || "").localeCompare(client(b).name || "", undefined, {
        numeric: true,
        sensitivity: "base",
      }) ||
      (client(a).character || "").localeCompare(client(b).character || "", undefined, {
        numeric: true,
        sensitivity: "base",
      }) ||
      (a < b ? -1 : 1),
  );
  const at = live.at || state.liveAt;
  const many = several();
  set(
    "clients-count",
    !macs.length
      ? ""
      : many
        ? servers()
            .map(
              (v) =>
                v.short +
                " " +
                macs.filter((mac) =>
                  v.self ? client(mac).server === undefined : client(mac).server === v.id,
                ).length,
            )
            .join(", ")
        : macs.length + (macs.length === 1 ? " player" : " players"),
  );
  drawRows(
    byId("clients"),
    macs.length
      ? '<table class="fixed">' +
          clientsHead(many) +
          "<tbody>" +
          macs
            .map((mac) => {
              const c = client(mac);
              const p = c.inRate !== undefined ? undefined : prev[mac];
              // Only its own server knows a player's traffic, and that may not say.
              const known = c.server === undefined || c.heardAt !== undefined;
              const on = c.server === undefined ? me() : serverOf(c.server);
              // With no picture before this one there's no telling yet, which isn't 0.
              const inRate =
                c.inRate !== undefined
                  ? c.inRate
                  : p
                    ? Math.max(c.bytesIn - p.bytesIn, 0) / secs
                    : undefined;
              const outRate =
                c.outRate !== undefined
                  ? c.outRate
                  : p
                    ? Math.max(c.bytesOut - p.bytesOut, 0) / secs
                    : undefined;
              const logins = loginsOf(c);
              const often = dropsOften(logins);
              const more =
                "More about this hunter" +
                (often ? ": " + loginsText(logins) + " logins in the last hour" : "");
              return (
                '<tr class="who' +
                (opened[mac] ? " open" : "") +
                '" data-key="' +
                esc(mac) +
                '" data-mac="' +
                esc(macText(mac)) +
                '" title="Show this player\'s lines in the log"><td>' +
                (c.name ? esc(c.name) : '<span class="sub">(relay only)</span>') +
                character(c) +
                '<div class="id"><span class="mono sub">' +
                esc(macText(mac)) +
                "</span>" +
                flags(c, at) +
                "</div></td>" +
                (many ? "<td>" + serverTag(on) + "</td>" : "") +
                "<td>" +
                (c.group ? esc(place(c.group)) : '<span class="sub">none</span>') +
                "</td><td>" +
                (c.since !== undefined ? duration(at - c.since) : "") +
                "</td>" +
                (known
                  ? '<td class="n">' +
                    or(inRate, rate) +
                    '<span class="sub">' +
                    bytes(c.bytesIn) +
                    '</span></td><td class="n">' +
                    or(outRate, rate) +
                    '<span class="sub">' +
                    bytes(c.bytesOut) +
                    "</span></td>"
                  : '<td class="n as">\u2013</td><td class="n as">\u2013</td>') +
                '<td class="n">' +
                c.conns +
                '</td><td><button type="button" class="more' +
                (often ? " warn" : "") +
                '" data-more="' +
                esc(mac) +
                '" aria-expanded="' +
                !!opened[mac] +
                '" aria-label="' +
                more +
                '" title="' +
                more +
                '"></button></td></tr>' +
                (opened[mac]
                  ? '<tr data-key="' +
                    esc(mac) +
                    '-rest"><td class="rest" colspan="' +
                    (many ? 8 : 7) +
                    '">' +
                    about(mac, c, at) +
                    "</td></tr>"
                  : "")
              );
            })
            .join("") +
          "</tbody></table>"
      : '<div class="empty">Nobody is online.</div>',
  );
}

/**
 * Draws a table over the one that's there, changing only what differs: a press, the keyboard's place and
 * selected text outlive the redraw each second. Its rows are told apart by their data-key.
 */
function drawRows(box: HTMLElement, html: string): void {
  const was = box.querySelector("tbody");
  if (!was) {
    box.innerHTML = html;
    return;
  }
  const made = document.createElement("template");
  made.innerHTML = html;
  const now = made.content.querySelector("tbody");
  // Nobody left, the skeleton, or other columns: all of it anew.
  function shell(body: Element): string {
    return (
      (body.parentNode!.cloneNode(false) as Element).outerHTML +
      body.previousElementSibling!.innerHTML
    );
  }
  if (!now || shell(was) !== shell(now)) {
    box.innerHTML = html;
    return;
  }
  const rows: Record<string, HTMLElement> = {};
  const kept: Record<string, boolean> = {};
  const rowsOf = (body: Element) => Array.from(body.children) as HTMLElement[];
  rowsOf(now).forEach((tr) => {
    kept[tr.dataset.key!] = true;
  });
  rowsOf(was).forEach((tr) => {
    if (kept[tr.dataset.key!]) rows[tr.dataset.key!] = tr;
    else tr.remove();
  });
  rowsOf(now).forEach((tr, i) => {
    const old = rows[tr.dataset.key!];
    const there = was.children[i] || null;
    if (!old) was.insertBefore(tr, there);
    else {
      if (old !== there) was.insertBefore(old, there);
      change(old, tr);
    }
  });
}

function isElement(node: Node): node is Element {
  return node.nodeType === 1;
}

/** Makes one node like another, as deep as they have the same shape. */
function change(was: ChildNode, now: ChildNode): void {
  if (was.isEqualNode(now)) return;
  if (was.nodeName !== now.nodeName || was.childNodes.length !== now.childNodes.length) {
    was.replaceWith(now);
    return;
  }
  if (!isElement(was) || !isElement(now)) {
    (was as CharacterData).data = (now as CharacterData).data;
    return;
  }
  Array.from(was.attributes).forEach((a) => {
    if (!now.hasAttribute(a.name)) was.removeAttribute(a.name);
  });
  Array.from(now.attributes).forEach((a) => {
    if (was.getAttribute(a.name) !== a.value) was.setAttribute(a.name, a.value);
  });
  const next = Array.from(now.childNodes);
  Array.from(was.childNodes).forEach((n, i) => {
    change(n, next[i]!);
  });
}

/** The hunter's name in the game, where PPSSPP's nickname (often left as "PPSSPP") isn't it. */
function character(c: ClientStats): string {
  return c.character && c.character !== c.name
    ? ' <span class="as" title="Their hunter\'s name in the game">(' + esc(c.character) + ")</span>"
    : "";
}

/** What's wrong with a player, as far as the server can tell. */
function flags(c: ClientStats, at: number): string {
  const out: string[] = [];
  function flag(kind: "crit" | "warn", text: string, title: string) {
    out.push('<span class="flag ' + kind + '" title="' + esc(title) + '">' + esc(text) + "</span>");
  }
  if (c.logins > 1)
    flag(
      "crit",
      "Shared MAC",
      c.logins +
        " logins are open on this MAC: two PPSSPPs share it (a copied config), so only the newest is reachable, or they have just moved to another server, or an old login hasn't closed yet.",
    );
  if (c.noRelay)
    flag(
      "crit",
      "No relay",
      "In a group but no relay socket: PPSSPP's relay is off (Settings, Networking), or the relay port is blocked, so no ghost, hall or link packet reaches the server.",
    );
  // Not known of a player on another server that doesn't say.
  if (c.heardAt !== undefined && at - c.heardAt > 30000)
    flag(
      "warn",
      "Quiet " + Math.round((at - c.heardAt) / 1000) + " s",
      "Nothing heard from this player for " +
        duration(at - c.heardAt) +
        ": PPSSPP paused or frozen, or the connection is gone and the server hasn't been told.",
    );
  return out.length ? '<span class="flags">' + out.join("") + "</span>" : "";
}

/** The rest of what's known of a player, shown on asking. */
export const opened: Record<string, boolean> = {};
/** Logins an hour that mark a connection that keeps dropping, and how many the hub counts at most (hub/sessions.ts's LOGINS_KEPT). */
const OFTEN = 3;
const LOGINS_KEPT = 20;
/** Another server's player has only the logins here until it says; one with only relay sockets has none to go by. */
function loginsOf(c: ClientStats): number | undefined {
  return c.logins && (c.server === undefined || c.heardAt !== undefined) ? c.loginsHour : undefined;
}

function dropsOften(logins: number | undefined): boolean {
  return logins !== undefined && logins >= OFTEN;
}

function loginsText(n: number | undefined): string {
  return n === undefined ? "\u2013" : n + (n >= LOGINS_KEPT ? "+" : "");
}

function about(mac: string, c: ClientStats, at: number): string {
  const logins = loginsOf(c);
  function item(name: string, value: string | number, title: string, kind?: string) {
    return (
      '<div title="' +
      esc(title) +
      '"><dt>' +
      name +
      "</dt><dd" +
      (kind ? ' class="' + kind + '"' : "") +
      ">" +
      esc(value) +
      "</dd></div>"
    );
  }
  return (
    '<div class="about">' +
    flags(c, at) +
    "<dl>" +
    (c.name ? item("Name", c.name, "Their PPSSPP nickname.") : "") +
    (c.character ? item("Hunter", c.character, "Their hunter's name in the game.") : "") +
    item("MAC", macText(mac), "The address their PPSSPP goes by.") +
    item(
      "Logins in the last hour",
      loginsText(logins),
      "Many are a connection that keeps dropping (Wi-Fi, a phone sending PPSSPP to the background).",
      dropsOften(logins) ? "warn" : "",
    ) +
    item(
      "Port offset",
      c.offset === undefined ? "\u2013" : c.offset,
      "What PPSSPP adds to its ports; the server translates between players whose offsets differ.",
    ) +
    item(
      "Linked",
      c.hunter === undefined ? "\u2013" : c.hunter ? "Yes" : "No",
      "Whether they proved to be a linked hunter this session.",
    ) +
    "</dl></div>"
  );
}

/** The tables' headings and columns. The widths hold the longest of each: "Training School 24", "23h 59m", "999 KB/s". */
function cols(widths: number[]): string {
  return (
    "<colgroup><col>" +
    widths.map((w) => '<col style="width:' + w + 'rem">').join("") +
    "</colgroup>"
  );
}

export function clientsHead(many: boolean): string {
  return (
    cols([...(many ? [7.6] : []), 20.6, 9.4, 10.4, 10.4, 7, 4]) +
    "<thead><tr><th>Name</th>" +
    (many ? "<th>Server</th>" : "") +
    '<th>Place</th><th>Online</th><th class="n" title="Now, and in all">In</th><th class="n" title="Now, and in all">Out</th><th class="n" title="Connections open: logins and relay sockets">Conns</th><th></th></tr></thead>'
  );
}

export function placesHead(): string {
  return (
    cols([9.8, 8]) + '<thead><tr><th>Place</th><th>Game</th><th class="n">Hunters</th></tr></thead>'
  );
}
