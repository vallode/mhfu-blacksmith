/**
 * The live dashboard, served at / on the stats port (local only: it shows
 * player names and MACs; Cloudflare Access guards it from outside, see the
 * README). One page with no dependencies: it opens /events, gets the
 * monitor's history (monitor.ts: seconds, minutes and hours), the hub's
 * picture and the log's last lines (logbook.ts), then a sample a second and
 * each new line, and draws the charts and tables itself, folding minutes and
 * hours as the monitor does. A search of the log asks /log for the whole
 * book.
 *
 * Kept as a String.raw string so the bundle stays one file and the page's
 * backslashes stay as written; the page itself must use no backtick or
 * dollar-brace (test/dashboard.test.ts checks that it parses).
 */

export const DASHBOARD_HTML = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ad hoc server</title>
<style>
:root{color-scheme:light;--plane:#f9f9f9;--surface:#fff;--ink:#191919;--ink2:#666;--grid:#e7e7e7;--axis:#c2c2c2;--ring:rgba(11,11,11,.10);--s1:#257de0;--s2:#f47230;--s3:#00b894;--good:#0aac23;--warn:#fbb315;--crit:#dc3c3d}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--plane:#0b0b0b;--surface:#191919;--ink:#efefef;--ink2:#9c9c9c;--grid:#303030;--axis:#474747;--ring:rgba(255,255,255,.10);--s1:#338ced;--s2:#e76624;--s3:#00a888}}
*{box-sizing:border-box}
body{margin:0;background:var(--plane);color:var(--ink);font:14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1240px;margin:0 auto;padding:24px 20px 48px}
header{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 18px;margin-bottom:18px}
h1{font-size:20px;font-weight:600;margin:0}
h2{font-size:15px;font-weight:600;margin:0}
h3{font-size:14px;font-weight:600;margin:0}
.meta{color:var(--ink2);display:flex;gap:16px;flex-wrap:wrap}
.live{display:inline-flex;align-items:center;gap:6px}
.live i{width:8px;height:8px;border-radius:50%;background:var(--good)}
.live.off i{background:var(--crit)}
.card{background:var(--surface);border:1px solid var(--ring);border-radius:12px;padding:16px}
.banner{display:none;align-items:flex-start;gap:10px;margin-bottom:12px;border-left:4px solid var(--warn)}
.banner.on{display:flex}
.banner .icon{flex:none;width:20px;height:20px;border-radius:50%;background:var(--warn);color:#0b0b0b;font-weight:700;display:grid;place-items:center;font-size:13px}
.banner p{margin:2px 0 0;color:var(--ink2)}
.top{display:grid;grid-template-columns:minmax(220px,1fr) 3fr;gap:12px}
.label{color:var(--ink2);font-size:13px}
.hero .value{font-size:56px;font-weight:600;line-height:1.1;margin:6px 0 4px}
.sub{color:var(--ink2);font-size:12px}
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:12px}
.tile .value{font-size:22px;font-weight:600;margin:4px 0 2px}
.bar{display:flex;justify-content:space-between;align-items:center;margin:22px 0 12px;gap:12px}
.seg{display:inline-flex;border:1px solid var(--ring);border-radius:8px;padding:2px;background:var(--plane)}
.seg button{font:inherit;font-size:13px;border:0;border-radius:6px;background:transparent;color:var(--ink2);padding:5px 12px;cursor:pointer}
.seg button[aria-pressed=true]{background:var(--surface);color:var(--ink);font-weight:600;box-shadow:0 0 0 1px var(--ring)}
.charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.chart .sub{margin:2px 0 8px}
.legend{display:flex;flex-wrap:wrap;gap:4px 14px;color:var(--ink2);font-size:12px;margin-bottom:4px;min-height:17px}
.key{display:inline-block;width:12px;height:2px;border-radius:1px;vertical-align:middle;margin-right:6px}
.plot{position:relative;height:190px;cursor:crosshair}
.plot svg{display:block;width:100%;height:100%;overflow:visible}
.plot text{fill:var(--ink2);font-size:11px;font-variant-numeric:tabular-nums}
.tip{position:absolute;top:0;pointer-events:none;background:var(--surface);border:1px solid var(--ring);border-radius:8px;padding:8px 10px;font-size:12px;box-shadow:0 4px 16px rgba(0,0,0,.14);white-space:nowrap;display:none;z-index:2}
.tip .t{color:var(--ink2);margin-bottom:4px}
.tip .r{display:flex;align-items:center;gap:6px}
.tip .r b{margin-left:auto;padding-left:14px;font-weight:600;font-variant-numeric:tabular-nums}
.sw{width:8px;height:8px;border-radius:50%;flex:none}
.tables{display:grid;grid-template-columns:minmax(260px,1fr) 2.3fr;gap:12px;margin-top:12px}
.tables h2{margin-bottom:8px}
.scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th{text-align:left;color:var(--ink2);font-weight:500;font-size:12px;padding:6px 8px;border-bottom:1px solid var(--grid);white-space:nowrap}
td{padding:7px 8px;border-bottom:1px solid var(--grid);white-space:nowrap}
tr:last-child td{border-bottom:0}
.n{text-align:right}
.empty{color:var(--ink2);padding:14px 8px}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:var(--ink2)}
.banner.crit{border-left-color:var(--crit)}
.banner.crit .icon{background:var(--crit);color:#fff}
.flag{display:inline-block;font-size:11px;font-weight:600;line-height:16px;padding:0 6px;border-radius:8px;margin-right:4px;background:var(--grid);color:var(--ink2);cursor:help}
.flag.crit{background:var(--crit);color:#fff}
.flag.warn{background:var(--warn);color:#0b0b0b}
.flag.good{background:var(--good);color:#fff}
.who{cursor:pointer;text-decoration:underline dotted var(--axis);text-underline-offset:3px}
.logbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;margin-bottom:8px}
.logbar input[type=search]{font:inherit;font-size:13px;flex:1 1 240px;min-width:0;padding:5px 10px;border:1px solid var(--ring);border-radius:8px;background:var(--plane);color:var(--ink)}
.logbar label{color:var(--ink2);font-size:13px;display:inline-flex;align-items:center;gap:6px}
.log{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.5;max-height:420px;overflow:auto;background:var(--plane);border-radius:8px;padding:8px 10px}
.log div{white-space:pre-wrap;word-break:break-word;border-left:3px solid transparent;padding-left:8px}
.log time{color:var(--ink2);margin-right:8px}
.log .warn{border-left-color:var(--warn)}
.log .error{border-left-color:var(--crit);color:var(--crit)}
@media (max-width:820px){.top,.tables,.charts{grid-template-columns:1fr}}
</style>
</head>
<body>
<main>
<header>
  <h1>Ad hoc server</h1>
  <div class="meta">
    <span class="live off" id="live"><i></i><span>Connecting</span></span>
    <span id="release"></span>
    <span id="uptime"></span>
  </div>
</header>

<div class="card banner crit" id="errs" role="status">
  <span class="icon" aria-hidden="true">!</span>
  <div><strong id="errs-title"></strong><p>Each was a throw the server caught, and the player it came from was dropped. Their stacks are in the log below.</p></div>
</div>

<div class="card banner" id="dupes" role="status">
  <span class="icon" aria-hidden="true">!</span>
  <div><strong>Warning: shared MAC address</strong><p id="dupes-text"></p></div>
</div>

<section class="top">
  <div class="card hero">
    <div class="label">Hunters online</div>
    <div class="value" id="hunters">–</div>
    <div class="sub" id="peak"></div>
  </div>
  <div class="tiles">
    <div class="card tile"><div class="label">In Pokke Village</div><div class="value" id="t-village">–</div><div class="sub">village ghosts</div></div>
    <div class="card tile"><div class="label">In Gathering Halls</div><div class="value" id="t-halls">–</div><div class="sub" id="t-halls-sub"></div></div>
    <div class="card tile"><div class="label">Connections</div><div class="value" id="t-conns">–</div><div class="sub" id="t-conns-sub"></div></div>
    <div class="card tile"><div class="label">CPU, of one core</div><div class="value" id="t-cpu">–</div><div class="sub" id="t-cpu-sub"></div></div>
    <div class="card tile"><div class="label">Memory</div><div class="value" id="t-mem">–</div><div class="sub">resident</div></div>
    <div class="card tile"><div class="label">Traffic in</div><div class="value" id="t-in">–</div><div class="sub" id="t-in-sub"></div></div>
    <div class="card tile"><div class="label">Traffic out</div><div class="value" id="t-out">–</div><div class="sub" id="t-out-sub"></div></div>
    <div class="card tile"><div class="label">Datagrams relayed</div><div class="value" id="t-pdp">–</div><div class="sub">PDP in, per second</div></div>
    <div class="card tile"><div class="label">Event loop delay</div><div class="value" id="t-lag">–</div><div class="sub" id="t-lag-sub"></div></div>
    <div class="card tile"><div class="label">Logins, last hour</div><div class="value" id="t-logins">–</div><div class="sub" id="t-logins-sub"></div></div>
    <div class="card tile"><div class="label">Errors, 24 hours</div><div class="value" id="t-errors">–</div><div class="sub" id="t-errors-sub"></div></div>
  </div>
</section>

<div class="bar">
  <h2>History</h2>
  <div class="seg" role="group" aria-label="Time range">
    <button type="button" data-range="recent" aria-pressed="true">10 minutes</button>
    <button type="button" data-range="minutes" aria-pressed="false">24 hours</button>
    <button type="button" data-range="hours" aria-pressed="false">30 days</button>
  </div>
</div>

<section class="charts" id="charts"></section>

<section class="tables">
  <div class="card"><h2>Places</h2><div class="scroll" id="places"></div></div>
  <div class="card"><h2>Hunters</h2><div class="scroll" id="clients"></div></div>
</section>

<section class="card" style="margin-top:12px">
  <div class="logbar">
    <h2>Log</h2>
    <input type="search" id="log-q" placeholder="Words to find, or a MAC (click a hunter's name)" aria-label="Find in the log">
    <label><input type="checkbox" id="log-bad"> Warnings and errors only</label>
    <label><input type="checkbox" id="log-follow" checked> Follow</label>
    <span class="sub" id="log-count"></span>
  </div>
  <div class="log" id="log" aria-live="off"></div>
</section>
</main>

<script>
(function () {
  "use strict";
  var RECENT = 600, MINUTES = 1440, HOURS = 720, MINUTE = 60000, HOUR = 3600000;
  var state = { step: 1000, recent: [], minutes: [], hours: [], live: null, prev: null, prevAt: 0, range: "recent", startedAt: 0 };

  // Formatting.
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function int(n) { return Math.round(n).toLocaleString(); }
  function bytes(n) {
    var u = ["B", "KB", "MB", "GB", "TB"], i = 0;
    while (n >= 1000 && i < u.length - 1) { n /= 1000; i++; }
    return (i && n < 10 ? n.toFixed(1) : Math.round(n)) + " " + u[i];
  }
  function rate(n) { return bytes(n) + "/s"; }
  function ms(n) { return Math.round(n || 0) + " ms"; }
  function pct(n) { var p = n * 100; return (p < 10 ? p.toFixed(1) : Math.round(p)) + "%"; }
  function compact(n) {
    if (n >= 1e6) return +(n / 1e6).toFixed(1) + "M";
    if (n >= 1e4) return +(n / 1e3).toFixed(1) + "K";
    return n.toLocaleString();
  }
  function clock(t, seconds) {
    var d = new Date(t), p = function (n) { return (n < 10 ? "0" : "") + n; };
    return p(d.getHours()) + ":" + p(d.getMinutes()) + (seconds ? ":" + p(d.getSeconds()) : "");
  }
  function duration(ms) {
    var s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
    return d ? d + "d " + h + "h" : h ? h + "h " + m + "m" : m + "m " + (s % 60) + "s";
  }
  function place(text) {
    if (text === "POKKE") return "Pokke Village";
    var hall = /^MHP2Q0(\d\d)$/.exec(text);
    if (hall && +hall[1] < 24) return "Gathering Hall " + (+hall[1] + 1);
    return text;
  }
  function macText(mac) { return /^[0-9a-f]{12}$/i.test(mac) ? mac.match(/../g).join(":") : mac; }
  function color(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  // A span's samples as one, as monitor.ts folds them.
  function fold(list, unit) {
    unit = unit || MINUTE;
    function max(k) { return Math.max.apply(null, list.map(function (s) { return s[k] || 0; })); }
    function sum(k) { return list.reduce(function (n, s) { return n + (s[k] || 0); }, 0); }
    function mean(k) { return list.reduce(function (n, s) { return n + s[k]; }, 0) / list.length; }
    return {
      at: Math.floor(list[0].at / unit) * unit,
      hunters: max("hunters"), village: max("village"), halls: max("halls"), connections: max("connections"),
      msgsIn: mean("msgsIn"), bytesIn: mean("bytesIn"), bytesOut: mean("bytesOut"), pdpIn: mean("pdpIn"),
      refused: sum("refused"), cpu: mean("cpu"), rss: max("rss"),
      lag: max("lag"), errors: sum("errors"), logins: sum("logins"), logouts: sum("logouts")
    };
  }
  function minuteOf(t) { return Math.floor(t / MINUTE); }
  function hourOf(t) { return Math.floor(t / HOUR); }
  function day(t) { return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" }); }
  function addMinute(f) {
    var prev = state.minutes[state.minutes.length - 1];
    if (prev && f.at <= prev.at) return;
    if (prev && hourOf(f.at) !== hourOf(prev.at)) {
      var h = hourOf(prev.at);
      push(state.hours, fold(state.minutes.filter(function (m) { return hourOf(m.at) === h; }), HOUR), HOURS);
    }
    push(state.minutes, f, MINUTES);
  }
  function push(list, item, max) { list.push(item); if (list.length > max) list.shift(); }
  function currentMinute() {
    var last = state.recent[state.recent.length - 1];
    if (!last) return [];
    var m = minuteOf(last.at);
    return state.recent.filter(function (s) { return minuteOf(s.at) === m; });
  }

  // Charts.
  var CHARTS = [
    { id: "hunters", title: "Hunters", sub: "Online, and in each place", int: true, minTop: 4, fmt: int,
      series: [{ k: "hunters", label: "Online", c: "--s1" }, { k: "village", label: "Pokke Village", c: "--s2" }, { k: "halls", label: "Gathering Halls", c: "--s3" }] },
    { id: "traffic", title: "Traffic", sub: "Bytes a second, all players", minTop: 1000, fmt: rate, axis: function (n) { return bytes(n); },
      series: [{ k: "bytesIn", label: "In", c: "--s1" }, { k: "bytesOut", label: "Out", c: "--s2" }] },
    { id: "cpu", title: "CPU", sub: "Share of one core", minTop: 0.1, fmt: pct, axis: function (n) { return Math.round(n * 100) + "%"; }, area: true,
      series: [{ k: "cpu", label: "CPU", c: "--s1" }] },
    { id: "rss", title: "Memory", sub: "Resident set size", minTop: 1e7, fmt: bytes, axis: bytes, area: true,
      series: [{ k: "rss", label: "Memory", c: "--s1" }] },
    { id: "lag", title: "Event loop delay", sub: "The longest a packet waited to be read, in ms", minTop: 50, fmt: ms, axis: function (n) { return Math.round(n) + " ms"; }, area: true, most: true,
      series: [{ k: "lag", label: "Delay", c: "--s1" }] },
    { id: "churn", title: "Logins and errors", sub: "In each second, minute or hour", int: true, minTop: 4, fmt: int, sums: true,
      series: [{ k: "logins", label: "Logins", c: "--s1" }, { k: "logouts", label: "Logouts", c: "--s2" }, { k: "errors", label: "Errors", c: "--crit" }] }
  ];
  var root = document.getElementById("charts");
  CHARTS.forEach(function (ch) {
    var card = document.createElement("div");
    card.className = "card chart";
    card.innerHTML = "<h3>" + ch.title + "</h3><div class=\"sub\">" + ch.sub + "</div>" +
      "<div class=\"legend\">" + (ch.series.length > 1 ? ch.series.map(function (s) {
        return "<span><span class=\"key\" style=\"background:var(" + s.c + ")\"></span>" + s.label + "</span>";
      }).join("") : "") + "</div><div class=\"plot\"><div class=\"svg\"></div><div class=\"tip\"></div></div>";
    root.appendChild(card);
    ch.plot = card.querySelector(".plot");
    ch.svg = card.querySelector(".svg");
    ch.tip = card.querySelector(".tip");
    ch.mouse = null;
    ch.plot.addEventListener("mousemove", function (e) { ch.mouse = e.clientX - ch.plot.getBoundingClientRect().left; hover(ch); });
    ch.plot.addEventListener("mouseleave", function () { ch.mouse = null; hover(ch); });
  });

  function data() {
    if (state.range === "recent") return { list: state.recent, step: state.step, span: RECENT * state.step };
    var part = currentMinute(), minutes = state.minutes.concat(part.length ? [fold(part)] : []);
    if (state.range === "minutes") return { list: minutes, step: MINUTE, span: 86400000 };
    var last = minutes[minutes.length - 1], hour = last ? minutes.filter(function (m) { return hourOf(m.at) === hourOf(last.at); }) : [];
    return { list: state.hours.concat(hour.length ? [fold(hour, HOUR)] : []), step: HOUR, span: 30 * 86400000 };
  }
  function niceStep(raw, isInt) {
    var p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    var step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
    return isInt ? Math.max(1, Math.round(step)) : step;
  }
  var TIME_STEPS = [60e3, 120e3, 300e3, 600e3, 900e3, 1800e3, 3600e3, 7200e3, 10800e3, 21600e3, 43200e3, 86400e3, 172800e3, 432000e3];

  function draw(ch) {
    var d = data(), list = d.list;
    var w = ch.plot.clientWidth, h = ch.plot.clientHeight, m = { l: 48, r: 10, t: 6, b: 22 };
    var pw = w - m.l - m.r, ph = h - m.t - m.b;
    var end = list.length ? list[list.length - 1].at : Date.now(), start = end - d.span;
    var max = ch.minTop;
    list.forEach(function (s) { ch.series.forEach(function (se) { if ((s[se.k] || 0) > max) max = s[se.k]; }); });
    var step = niceStep(max / 4, ch.int), top = Math.ceil(max / step) * step;
    var x = function (t) { return m.l + (t - start) / d.span * pw; };
    var y = function (v) { return m.t + ph - v / top * ph; };
    ch.geo = { list: list, x: x, y: y, start: start, end: end, span: d.span, m: m, pw: pw, step: d.step };
    var out = [];
    for (var v = 0; v <= top + step / 2; v += step) {
      var yy = Math.round(y(v)) + 0.5;
      out.push("<line x1=\"" + m.l + "\" x2=\"" + (w - m.r) + "\" y1=\"" + yy + "\" y2=\"" + yy + "\" stroke=\"" + color(v === 0 ? "--axis" : "--grid") + "\"/>");
      out.push("<text x=\"" + (m.l - 8) + "\" y=\"" + (yy + 4) + "\" text-anchor=\"end\">" + esc((ch.axis || compact)(v)) + "</text>");
    }
    var ts = TIME_STEPS.filter(function (s) { return d.span / s <= 6; })[0] || TIME_STEPS[TIME_STEPS.length - 1];
    var off = -new Date().getTimezoneOffset() * 60000;
    for (var t = Math.ceil((start + off) / ts) * ts - off; t <= end; t += ts) {
      out.push("<text x=\"" + x(t) + "\" y=\"" + (h - 6) + "\" text-anchor=\"middle\">" + (ts >= 86400e3 ? day(t) : clock(t)) + "</text>");
    }
    ch.series.slice().reverse().forEach(function (se) {
      var c = color(se.c), path = "", areaPath = "", run = [];
      function flush() {
        if (!run.length) return;
        path += run.map(function (p, i) { return (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1); }).join("");
        if (ch.area) areaPath += "M" + run[0][0].toFixed(1) + " " + y(0) + run.map(function (p) { return "L" + p[0].toFixed(1) + " " + p[1].toFixed(1); }).join("") + "L" + run[run.length - 1][0].toFixed(1) + " " + y(0) + "Z";
        run = [];
      }
      list.forEach(function (s, i) {
        if (s.at < start) return;
        // A gap of more than a few samples (a restart) breaks the line.
        if (i && s.at - list[i - 1].at > d.step * 3) flush();
        run.push([x(s.at), y(s[se.k] || 0)]);
      });
      flush();
      if (areaPath) out.push("<path d=\"" + areaPath + "\" fill=\"" + c + "\" fill-opacity=\"0.1\"/>");
      out.push("<path d=\"" + path + "\" fill=\"none\" stroke=\"" + c + "\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>");
      var last = list[list.length - 1];
      if (last) out.push("<circle cx=\"" + x(last.at) + "\" cy=\"" + y(last[se.k] || 0) + "\" r=\"4\" fill=\"" + c + "\" stroke=\"" + color("--surface") + "\" stroke-width=\"2\"/>");
    });
    out.push("<g class=\"hover\"></g>");
    if (!list.length) out.push("<text x=\"" + (m.l + pw / 2) + "\" y=\"" + (m.t + ph / 2) + "\" text-anchor=\"middle\">Waiting for the first sample</text>");
    ch.svg.innerHTML = "<svg viewBox=\"0 0 " + w + " " + h + "\" role=\"img\" aria-label=\"" + ch.title + " chart\">" + out.join("") + "</svg>";
    hover(ch);
  }

  function hover(ch) {
    var g = ch.svg.querySelector(".hover"), geo = ch.geo;
    if (!g || !geo) return;
    if (ch.mouse === null || !geo.list.length) { g.innerHTML = ""; ch.tip.style.display = "none"; return; }
    var t = geo.start + (ch.mouse - geo.m.l) / geo.pw * geo.span, list = geo.list;
    var lo = 0, hi = list.length - 1;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (list[mid].at < t) lo = mid + 1; else hi = mid; }
    if (lo > 0 && Math.abs(list[lo - 1].at - t) < Math.abs(list[lo].at - t)) lo--;
    var s = list[lo];
    if (s.at < geo.start) { g.innerHTML = ""; ch.tip.style.display = "none"; return; }
    var xx = geo.x(s.at), parts = ["<line x1=\"" + xx + "\" x2=\"" + xx + "\" y1=\"" + geo.m.t + "\" y2=\"" + geo.y(0) + "\" stroke=\"" + color("--axis") + "\"/>"];
    var rows = ch.series.map(function (se) {
      var c = color(se.c);
      parts.push("<circle cx=\"" + xx + "\" cy=\"" + geo.y(s[se.k] || 0) + "\" r=\"4\" fill=\"" + c + "\" stroke=\"" + color("--surface") + "\" stroke-width=\"2\"/>");
      return "<div class=\"r\"><span class=\"sw\" style=\"background:" + c + "\"></span>" + se.label + "<b>" + ch.fmt(s[se.k] || 0) + "</b></div>";
    });
    g.innerHTML = parts.join("");
    var most = ch.sums ? "'s total" : ch.id === "hunters" || ch.most ? "'s most" : "'s mean";
    // An hour is the server's (a UTC hour), so it's shown as the local span it covers.
    var when = geo.step < MINUTE ? clock(s.at, true) : geo.step === MINUTE ? clock(s.at) + " (the minute" + most + ")" : day(s.at) + ", " + clock(s.at) + "\u2013" + clock(s.at + HOUR) + " (the hour" + most + ")";
    ch.tip.innerHTML = "<div class=\"t\">" + when + "</div>" + rows.join("");
    ch.tip.style.display = "block";
    var tw = ch.tip.offsetWidth, left = xx + 12;
    if (left + tw > ch.plot.clientWidth) left = xx - 12 - tw;
    ch.tip.style.left = Math.max(0, left) + "px";
  }

  function drawCharts() { CHARTS.forEach(draw); }

  // Tiles and tables.
  function set(id, text) { document.getElementById(id).textContent = text; }
  function render() {
    var s = state.recent[state.recent.length - 1], live = state.live;
    if (s) {
      set("hunters", int(s.hunters));
      var peak = 0, peakMonth = 0;
      state.minutes.concat(state.recent).forEach(function (x) { if (x.hunters > peak) peak = x.hunters; });
      state.hours.forEach(function (x) { if (x.hunters > peakMonth) peakMonth = x.hunters; });
      peakMonth = Math.max(peak, peakMonth);
      set("peak", "Most at once: " + int(peak) + " in 24 hours, " + int(peakMonth) + " in 30 days");
      set("t-village", int(s.village));
      set("t-halls", int(s.halls));
      set("t-conns", int(s.connections));
      var refused = state.recent.reduce(function (n, x) { return n + x.refused; }, 0);
      set("t-conns-sub", refused ? int(refused) + " refused in 10 minutes" : "none refused in 10 minutes");
      var mean = function (k) { return state.recent.reduce(function (n, x) { return n + x[k]; }, 0) / state.recent.length; };
      set("t-cpu", pct(s.cpu));
      set("t-cpu-sub", "10-minute mean " + pct(mean("cpu")));
      set("t-mem", bytes(s.rss));
      set("t-in", rate(s.bytesIn));
      set("t-in-sub", int(s.msgsIn) + " reads a second");
      set("t-out", rate(s.bytesOut));
      set("t-out-sub", "10-minute mean " + rate(mean("bytesOut")));
      set("t-pdp", int(s.pdpIn));
      var worst = Math.max.apply(null, state.recent.map(function (x) { return x.lag || 0; }));
      set("t-lag", ms(s.lag));
      set("t-lag-sub", "10-minute worst " + ms(worst));
      var logins = total("logins", HOUR), logouts = total("logouts", HOUR), errors = total("errors", 86400000);
      set("t-logins", int(logins));
      set("t-logins-sub", int(logouts) + " logouts");
      set("t-errors", int(errors));
      var lastErr = null;
      logState.all.forEach(function (l) { if (l.level === "error") lastErr = l; });
      set("t-errors-sub", errors ? (lastErr ? "latest at " + clock(lastErr.at) : "see the log") : "none in 24 hours");
      var recentErrors = state.recent.reduce(function (n, x) { return n + (x.errors || 0); }, 0);
      document.getElementById("errs").classList.toggle("on", recentErrors > 0);
      set("errs-title", recentErrors === 1 ? "1 error in the last 10 minutes" : recentErrors + " errors in the last 10 minutes");
    }
    if (state.startedAt) set("uptime", "up " + duration(Date.now() - state.startedAt));
    if (!live) return;
    set("t-halls-sub", live.halls.length === 1 ? "1 hall open" : live.halls.length + " halls open");

    var members = live.groups.reduce(function (n, g) { return n + g.members; }, 0);
    var dupes = document.getElementById("dupes");
    dupes.classList.toggle("on", members > live.users);
    if (members > live.users) {
      set("dupes-text", members + " group places are held by " + live.users + " logged-in hunters. Two PPSSPPs share a MAC address (a copied config), so one replaces the other and nobody sees it.");
    }

    var groups = live.groups.slice().sort(function (a, b) { return b.members - a.members || (a.name < b.name ? -1 : 1); });
    document.getElementById("places").innerHTML = groups.length ? "<table><thead><tr><th>Place</th><th>Game</th><th class=\"n\">Hunters</th></tr></thead><tbody>" +
      groups.map(function (g) {
        var cut = g.name.indexOf("/"), game = g.name.slice(0, cut), text = g.name.slice(cut + 1);
        return "<tr><td>" + esc(place(text)) + "</td><td class=\"mono\">" + esc(game) + "</td><td class=\"n\">" + g.members + "</td></tr>";
      }).join("") + "</tbody></table>" : "<div class=\"empty\">Nobody is in a group.</div>";

    var prev = state.prev ? state.prev.clients : {}, secs = Math.max((state.liveAt - state.prevAt) / 1000, 1);
    var macs = Object.keys(live.clients).sort(function (a, b) {
      return (live.clients[a].name || "").localeCompare(live.clients[b].name || "", undefined, { numeric: true, sensitivity: "base" }) || (a < b ? -1 : 1);
    });
    var at = live.at || state.liveAt;
    document.getElementById("clients").innerHTML = macs.length ? "<table><thead><tr><th>Name</th><th>MAC</th><th>Place</th><th>Online</th><th></th><th class=\"n\">Sockets</th><th class=\"n\">In</th><th class=\"n\">Out</th><th class=\"n\">Total in</th><th class=\"n\">Total out</th></tr></thead><tbody>" +
      macs.map(function (mac) {
        var c = live.clients[mac], p = prev[mac];
        var inRate = p ? Math.max(c.bytesIn - p.bytesIn, 0) / secs : 0, outRate = p ? Math.max(c.bytesOut - p.bytesOut, 0) / secs : 0;
        return "<tr><td><span class=\"who\" data-mac=\"" + esc(macText(mac)) + "\" title=\"Show this player's lines in the log\">" + (c.name ? esc(c.name) : "(relay only)") + "</span></td><td class=\"mono\">" + esc(macText(mac)) + "</td><td>" +
          (c.group ? esc(place(c.group)) : "<span class=\"sub\">none</span>") + "</td><td>" + (c.since !== undefined ? duration(at - c.since) : "") + "</td><td>" + flags(c, at) + "</td><td class=\"n\">" + c.conns + "</td><td class=\"n\">" + rate(inRate) +
          "</td><td class=\"n\">" + rate(outRate) + "</td><td class=\"n\">" + bytes(c.bytesIn) + "</td><td class=\"n\">" + bytes(c.bytesOut) + "</td></tr>";
      }).join("") + "</tbody></table>" : "<div class=\"empty\">Nobody is online.</div>";
  }

  // What a key adds up to over the last span ms: the minutes', and the minute under way's seconds.
  function total(k, span) {
    var last = state.recent[state.recent.length - 1];
    if (!last) return 0;
    var from = last.at - span, n = 0;
    state.minutes.forEach(function (m) { if (m.at >= from) n += m[k] || 0; });
    currentMinute().forEach(function (x) { n += x[k] || 0; });
    return n;
  }

  // What's wrong with a player, as far as the server can tell.
  function flags(c, at) {
    var out = [];
    function flag(kind, text, title) { out.push("<span class=\"flag " + kind + "\" title=\"" + esc(title) + "\">" + esc(text) + "</span>"); }
    if (c.logins > 1) flag("crit", "Shared MAC", c.logins + " logins are open on this MAC: two PPSSPPs share it (a copied config), so only the newest is reachable, or an old login hasn't closed yet.");
    if (c.name && !c.relays && c.since !== undefined && at - c.since > 10000) flag("crit", "No relay", "Logged in but no relay socket: PPSSPP's relay is off (Settings, Networking), so no ghost, hall or link packet reaches the server.");
    if (c.loginsHour >= 3) flag("warn", c.loginsHour + " logins in an hour", "Logged in " + c.loginsHour + " times in the last hour: a connection that keeps dropping (Wi-Fi, a phone sending PPSSPP to the background).");
    if (at - c.heardAt > 30000) flag("warn", "Quiet " + Math.round((at - c.heardAt) / 1000) + " s", "Nothing heard from this player for " + duration(at - c.heardAt) + ": PPSSPP paused or frozen, or the connection is gone and the server hasn't been told.");
    if (c.offset) flag("", "Offset " + c.offset, "PPSSPP adds " + c.offset + " to its ports; the server translates between players whose offsets differ.");
    if (c.hunter) flag("good", "Linked", "Proved to be a linked hunter this session.");
    return out.join("");
  }

  function setLive(live, at) {
    state.prev = state.live; state.prevAt = state.liveAt;
    state.live = live; state.liveAt = at;
  }

  // The log: the stream's lines, or, while searching, the whole book's matches (/log) and the stream's after.
  var LOG_KEEP = 2000, MAC_COLONS = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i;
  var logState = { all: [], found: null, q: "", bad: false, asked: 0, queued: false };
  var logEl = document.getElementById("log"), logQ = document.getElementById("log-q"), logBad = document.getElementById("log-bad"), logFollow = document.getElementById("log-follow");
  function logWords() {
    return logState.q.split(/\s+/).filter(Boolean).map(function (w) { return (MAC_COLONS.test(w) ? w.replace(/:/g, "") : w).toLowerCase(); });
  }
  function logMatch(l) {
    if (logState.bad && l.level === "info") return false;
    var t = l.text.toLowerCase();
    return logWords().every(function (w) { return t.indexOf(w) >= 0; });
  }
  function logTime(t) {
    var d = new Date(t);
    return (d.toDateString() === new Date().toDateString() ? "" : day(t) + " ") + clock(t, true);
  }
  function drawLog() {
    logState.queued = false;
    var lines = logState.found || logState.all;
    logEl.innerHTML = lines.length ? lines.map(function (l) {
      return "<div class=\"" + l.level + "\"><time>" + logTime(l.at) + "</time>" + esc(l.text) + "</div>";
    }).join("") : "<div class=\"sub\">" + (logState.found ? "No line matches." : "Nothing logged yet.") + "</div>";
    set("log-count", (logState.found ? lines.length + " found" : lines.length + " lines") + (logState.found && lines.length >= LOG_KEEP ? ", the newest shown" : ""));
    if (logFollow.checked) logEl.scrollTop = logEl.scrollHeight;
  }
  function queueLog() { if (!logState.queued) { logState.queued = true; requestAnimationFrame(drawLog); } }
  function addLine(l) {
    push(logState.all, l, LOG_KEEP);
    if (logState.found && logMatch(l)) push(logState.found, l, LOG_KEEP);
    queueLog();
  }
  function searchLog() {
    logState.q = logQ.value.trim(); logState.bad = logBad.checked;
    if (!logState.q && !logState.bad) { logState.found = null; queueLog(); return; }
    var asked = ++logState.asked;
    fetch("log?format=json&limit=" + LOG_KEEP + "&q=" + encodeURIComponent(logState.q) + (logState.bad ? "&level=warn" : ""))
      .then(function (r) { return r.json(); })
      .then(function (lines) { if (asked === logState.asked) { logState.found = lines; queueLog(); } })
      .catch(function () {});
  }
  var searchTimer = 0;
  logQ.addEventListener("input", function () { clearTimeout(searchTimer); searchTimer = setTimeout(searchLog, 250); });
  logBad.addEventListener("change", searchLog);
  logFollow.addEventListener("change", queueLog);
  document.getElementById("clients").addEventListener("click", function (e) {
    var who = e.target.closest && e.target.closest(".who");
    if (!who) return;
    logQ.value = who.dataset.mac;
    searchLog();
    logEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });

  // The stream.
  var badge = document.getElementById("live");
  function connected(on, text) { badge.classList.toggle("off", !on); badge.lastChild.textContent = text; }
  var source = new EventSource("events");
  source.addEventListener("hello", function (e) {
    var h = JSON.parse(e.data);
    state.step = h.everyMs || 1000; state.recent = h.recent; state.minutes = h.minutes; state.hours = h.hours || []; state.startedAt = h.startedAt;
    state.prev = null; state.live = null;
    setLive(h.live, Date.now());
    logState.all = (h.log || []).slice(-LOG_KEEP);
    if (logState.q || logState.bad) searchLog(); else queueLog();
    set("release", h.release ? "release " + h.release.slice(0, 7) : "");
    connected(true, "Live");
    render(); drawCharts();
  });
  source.addEventListener("sample", function (e) {
    var msg = JSON.parse(e.data), s = msg.sample, last = state.recent[state.recent.length - 1];
    if (last && minuteOf(last.at) !== minuteOf(s.at)) addMinute(fold(currentMinute()));
    push(state.recent, s, RECENT);
    setLive(msg.live, s.at);
    render(); drawCharts();
  });
  source.addEventListener("log", function (e) { addLine(JSON.parse(e.data)); });
  source.onerror = function () { connected(false, "Reconnecting"); };

  document.querySelectorAll(".seg button").forEach(function (b) {
    b.addEventListener("click", function () {
      state.range = b.dataset.range;
      document.querySelectorAll(".seg button").forEach(function (o) { o.setAttribute("aria-pressed", String(o === b)); });
      drawCharts();
    });
  });
  addEventListener("resize", drawCharts);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", drawCharts);
  drawCharts();
})();
</script>
</body>
</html>
`;
