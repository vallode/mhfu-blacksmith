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
 * It looks like the MHFU Blacksmith and Whetstone sites: their tokens,
 * in-game frame, font and background (look.ts, inlined in place of the LOOK
 * mark in the style), with few sprites: the panels' titles. Its text
 * follows the Whetstone site's: only the four sizes of the type scale, none
 * under 14px, on the game's character pitch; white for what's read, 70%
 * white for what's beside it.
 * Three tabs, each the whole window with no page scroll on a screen big
 * enough: Overview (the figures and the charts), Hunters (the players and
 * the places) and Log. The tab is kept in the address (#hunters, #log).
 * The page's title carries the errors of the last 10 minutes and who's
 * online, so a background tab shows how things stand.
 *
 * Kept as a String.raw string so the bundle stays one file and the page's
 * backslashes stay as written; the page itself must use no backtick or
 * dollar-brace (test/dashboard.test.ts checks that it parses).
 */
import { LOOK } from "./look.js";

const PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ad hoc server</title>
<link rel="icon" id="favicon">
<style>
/*LOOK*/
:root{color-scheme:dark;--rule:rgb(255 255 255 / .1);--dim:rgb(255 255 255 / .7);--shadow:.15rem .15rem 0 #000}
*,*::before,*::after{box-sizing:border-box}
html{font-size:62.5%;line-height:1.5;color:#fff;background:#1b2016}
body{margin:0;height:100vh;height:100dvh;display:flex;flex-direction:column;gap:1rem;padding:1rem 1.4rem 1.4rem;overflow:hidden;
  font-family:"BIZ UDGothic",ui-monospace,monospace;font-size:var(--text-small);letter-spacing:.14em}
@supports (letter-spacing:1%){body{letter-spacing:var(--tracking-game)}}
body::before{content:"";position:fixed;inset:0;z-index:-1;background:center/cover no-repeat var(--sprite-bg);image-rendering:pixelated}
button,input{font:inherit;letter-spacing:inherit;color:inherit}
h1,h2,h3{margin:0;font-weight:normal}

/* A game sprite (--icon), tinted like the sites' icons: a mask in its shape, multiplied over it in --tint. */
.icon{position:relative;display:inline-block;flex:none;width:2.4rem;height:2.4rem;background:var(--icon) center/contain no-repeat;image-rendering:pixelated}
.icon::before{content:"";position:absolute;inset:0;background:var(--tint,transparent);-webkit-mask:var(--icon) center/contain no-repeat;mask:var(--icon) center/contain no-repeat;mix-blend-mode:multiply}

/* The masthead: the tabs and the connection. */
.masthead{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:.8rem 1.4rem;padding:.2rem .4rem .8rem;border-bottom:2px solid var(--color-hr)}
.meta{margin-left:auto;display:flex;align-items:center;gap:.6rem 2rem;flex-wrap:wrap;justify-content:flex-end;font-size:var(--text-fine);color:var(--dim);text-shadow:var(--shadow)}
.live{display:inline-flex;align-items:center;gap:.8rem;color:#fff}
.live i{width:.9rem;height:.9rem;background:var(--color-positive);box-shadow:.2rem .2rem 0 #000}
.live.off i{width:1.6rem;height:2rem;background:var(--sprite-loading) center/contain no-repeat;box-shadow:none;image-rendering:pixelated}

/* Skeleton loading: pixel bars matching the text line-height so connecting causes no layout shift. */
.skel,.skel-anim{animation:skel 1s ease-in-out infinite alternate}
.skel{display:inline-block;vertical-align:baseline;height:.72em;max-width:100%;background:rgb(255 255 255 / .12)}
@keyframes skel{from{opacity:.45}to{opacity:1}}
@media (prefers-reduced-motion:reduce){.skel,.skel-anim{animation:none;opacity:.75}}
.plot.loading{cursor:default}

/* Choices as the game's menus: the chosen one gold, after the game's cursor (which points left as drawn). */
.tabs{display:flex;gap:.4rem 2.6rem}
.ranges{margin-left:auto;display:flex;gap:.4rem 1.6rem;font-size:var(--text-fine)}
.tabs button,.ranges button{display:inline-flex;align-items:center;gap:.6rem;padding:.2rem 0;border:0;background:none;cursor:pointer;color:rgb(255 255 255 / .8);text-shadow:var(--shadow)}
.tabs button{font-size:var(--text-main)}
.tabs button::before,.ranges button::before{content:"";width:1rem;height:1.4rem;background:var(--sprite-arrow) center/contain no-repeat;image-rendering:pixelated;transform:scaleX(-1);visibility:hidden}
.tabs button[aria-selected=true],.ranges button[aria-pressed=true]{color:var(--color-gold)}
.tabs button[aria-selected=true]::before,.ranges button[aria-pressed=true]::before{visibility:visible}
.tabs button:focus-visible,.ranges button:focus-visible{outline:2px solid #fff;outline-offset:2px}
@media (hover:hover){.tabs button:hover,.ranges button:hover{color:#fff}}
.tabs b{font-weight:normal;font-size:var(--text-small);color:var(--dim)}
.tabs b.bad{color:var(--color-negative)}

/* Warnings: a dark bar with a red or yellow edge, shown only while there's something to say. */
.alerts{flex:none;display:flex;flex-direction:column;gap:.6rem}
.alerts:not(:has(.on)){display:none}
.alert{display:none;padding:.8rem 1.4rem;background:rgb(0 0 0 / .72);border-left:.6rem solid var(--color-gem-yellow);font-size:var(--text-small)}
.alert.on{display:block}
.alert.crit{border-left-color:var(--color-negative)}
.alert strong{font-weight:normal;color:var(--color-gem-yellow)}
.alert.crit strong{color:var(--color-negative)}
.alert span{color:var(--dim)}

/* A tab's page: the rest of the window. */
.page{flex:1;min-height:0;display:grid;gap:1rem;grid-template-rows:minmax(0,1fr)}
.page[hidden]{display:none}
#page-overview{grid-template-columns:minmax(36rem,44rem) minmax(0,1fr)}
#page-hunters{grid-template-columns:minmax(0,1fr) minmax(32rem,44rem)}
#page-log{grid-template-columns:minmax(0,1fr)}

/* A panel in the sites' teal in-game frame (card-frame-teal). Longhands: Safari doesn't
   reliably draw a border-image shorthand built from var()s. */
.panel{position:relative;display:flex;flex-direction:column;min-width:0;min-height:0;padding:2rem 2.2rem 1.8rem;
  border:3px solid;border-image-source:var(--image-card-frame-teal);border-image-slice:24 fill;border-image-width:18px;border-image-repeat:round;image-rendering:pixelated}
.panel>*{image-rendering:auto}
/* Its title: the yellow words on the game's flat grey selector bar, after the panel's one sprite. */
.head{flex:none;display:flex;align-items:center;gap:1rem;margin:-.4rem -1rem 1rem;padding:.4rem 1.2rem;min-height:3.8rem;border-bottom:3px solid rgb(255 255 255 / .45);background:var(--color-selector)}
.head h2{font-size:var(--text-sub);letter-spacing:.2em;text-transform:uppercase;color:var(--color-stat);text-shadow:var(--shadow)}
.head .icon{width:2.8rem;height:2.8rem}
.head .aside{margin-left:auto;font-size:var(--text-fine);color:var(--dim)}
.fill{flex:1;min-height:0;overflow:auto;scrollbar-width:thin;scrollbar-color:var(--color-hr) transparent}
.sub{font-size:var(--text-fine);color:var(--dim)}
.empty{padding:1.2rem .4rem;font-size:var(--text-fine);color:var(--dim)}

/* The figures: hunters online, where they are, and the server's as rows of the game's status screen. */
.hero{flex:none;padding:0 .4rem}
.hero .label{font-size:var(--text-sub);color:#fff}
.hero .value{font-size:7.2rem;line-height:1.05;color:var(--color-stat);text-shadow:.3rem .3rem 0 #000;font-variant-numeric:tabular-nums}
.peak{margin-top:.2rem}
.where{flex:none;display:grid;grid-template-columns:1fr 1fr;gap:.8rem;margin:1.4rem 0 1rem}
.where div{padding:.6rem 1rem;background:rgb(0 0 0 / .35);border:1px solid var(--color-line)}
.where b{display:block;font-weight:normal;font-size:var(--text-main);line-height:1.2;font-variant-numeric:tabular-nums}
.where span{font-size:var(--text-fine);white-space:nowrap;color:var(--dim)}
.stats{list-style:none;margin:0;padding:0}
.stats li{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:1rem;align-items:baseline;padding:.8rem .4rem;border-bottom:1px solid var(--rule)}
.stats li:last-child{border-bottom:0}
.stats .name{font-size:var(--text-small);color:#fff}
.stats b{font-weight:normal;font-size:var(--text-sub);text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.stats .sub{grid-column:1 / -1;line-height:1.3}
.stats li.bad b{color:var(--color-negative)}

/* The charts. */
.charts{flex:1;min-height:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));grid-auto-rows:minmax(0,1fr);gap:1.6rem 2.4rem}
.chart{display:flex;flex-direction:column;min-height:0;min-width:0}
.chart-head{flex:none;display:flex;align-items:center;gap:.8rem;min-height:2.6rem;padding-bottom:.2rem;border-bottom:1px solid var(--rule);cursor:help}
.chart-head h3{font-size:var(--text-small);color:#fff;white-space:nowrap}
.legend{margin-left:auto;display:flex;flex-wrap:wrap;justify-content:flex-end;gap:0 1.4rem;font-size:var(--text-fine);color:var(--dim);min-width:0}
.legend span{white-space:nowrap}
.legend b{font-weight:normal;color:#fff;font-variant-numeric:tabular-nums}
.key{display:inline-block;width:.8rem;height:.8rem;margin-right:.5rem;vertical-align:.05em;box-shadow:.15rem .15rem 0 #000}
.plot{position:relative;flex:1;min-height:6rem;margin-top:.6rem;cursor:crosshair}
.plot .svg{position:absolute;inset:0}
.plot svg{display:block;width:100%;height:100%;overflow:visible}
.plot text{fill:var(--dim);font-size:var(--text-fine);letter-spacing:.04em;font-variant-numeric:tabular-nums}
.tip{position:absolute;top:0;z-index:2;display:none;pointer-events:none;padding:.8rem 1rem;white-space:nowrap;font-size:var(--text-fine);
  background:var(--color-sheet);border:1px solid var(--color-hr);box-shadow:.3rem .3rem 0 rgb(0 0 0 / .6)}
.tip .t{color:var(--dim);margin-bottom:.4rem}
.tip .r{display:flex;align-items:center;gap:.6rem}
.tip .r b{margin-left:auto;padding-left:1.4rem;font-weight:normal;font-variant-numeric:tabular-nums}
.sw{width:.8rem;height:.8rem;flex:none}

/* Tables, as the sites': gold first heading, orange the rest. */
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th{position:sticky;top:0;z-index:1;padding:.4rem .8rem .5rem;text-align:left;font-weight:normal;font-size:var(--text-fine);color:var(--color-warm);white-space:nowrap;background:var(--color-sheet);border-bottom:2px solid var(--color-hr)}
th:first-child{color:var(--color-gold)}
td{padding:.5rem .8rem;border-bottom:1px solid var(--rule);white-space:nowrap;vertical-align:middle;font-size:var(--text-small)}
tr:last-child td{border-bottom:0}
.n{text-align:right}
.as{color:var(--dim)}
td .sub{display:block;line-height:1.3;font-size:var(--text-fine)}
.mono{font-size:var(--text-fine);color:var(--dim)}
tbody tr.who{cursor:pointer}
@media (hover:hover){tbody tr.who:hover{background:var(--gradient-hover-glow)}}
/* A player's flags, under their name and MAC. */
.flags{display:flex;flex-wrap:wrap;gap:.3rem .4rem;margin:.3rem 0 .1rem;max-width:40rem;white-space:normal}
.flag{display:inline-block;padding:0 .5rem;border:1px solid currentColor;font-size:var(--text-fine);line-height:1.5;white-space:nowrap;cursor:help;color:var(--color-muted)}
.flag.crit{color:var(--color-negative)}
.flag.warn{color:var(--color-gem-yellow)}
.flag.good{color:var(--color-positive)}
.flag.info{color:var(--color-gem-cyan)}

/* The log. */
.logbar{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:.6rem 1.4rem;margin-bottom:.8rem;font-size:var(--text-fine)}
.logbar input[type=search]{flex:0 1 48rem;min-width:0;padding:.5rem .9rem;border:1px solid var(--color-hr);background:rgb(0 0 0 / .5);font-size:var(--text-fine)}
.logbar input[type=search]::placeholder{color:rgb(255 255 255 / .4)}
.logbar input[type=search]:focus-visible{outline:2px solid var(--color-hr);outline-offset:0}
.logbar label{display:inline-flex;align-items:center;gap:.6rem;color:var(--dim);cursor:pointer}
.logbar input[type=checkbox]{accent-color:var(--color-accent);margin:0}
.log{padding:.6rem .8rem;background:rgb(0 0 0 / .5);border:1px solid var(--color-line);font-size:var(--text-fine);line-height:1.5;letter-spacing:.02em}
.log div{white-space:pre-wrap;overflow-wrap:anywhere;padding-left:.8rem;border-left:3px solid transparent;color:rgb(255 255 255 / .85)}
.log time{margin-right:.8rem;color:rgb(255 255 255 / .5)}
.log .warn{border-left-color:var(--color-gem-yellow)}
.log .error{border-left-color:var(--color-negative);color:var(--color-negative)}

/* Narrower screens: two charts across. */
@media (max-width:1499px){.charts{grid-template-columns:repeat(2,minmax(0,1fr))}}
/* Too small for a page to fit: its panels stack and the page scrolls. */
@media (max-width:1099px),(max-height:619px){
  body{height:auto;min-height:100vh;overflow:visible}
  #page-overview,#page-hunters{grid-template-columns:minmax(0,1fr);grid-template-rows:none}
  .history{height:80rem}
  .hunters,.places,.logs{height:80vh}
  .side .fill{overflow:visible}
}
@media (max-width:820px){
  .tabs{order:3;width:100%;margin-left:0}
}
@media (max-width:640px){
  body{padding:.6rem}
  .ranges button::before{display:none}
  .tabs button{font-size:var(--text-sub)}
  .tabs{gap:.4rem 1.6rem}
  .charts{grid-template-columns:minmax(0,1fr)}
  .history{height:130rem}
}
</style>
</head>
<body>
<header class="masthead">
  <nav class="tabs" role="tablist" aria-label="Pages">
    <button type="button" role="tab" id="tab-overview" aria-controls="page-overview" aria-selected="true">Overview</button>
    <button type="button" role="tab" id="tab-hunters" aria-controls="page-hunters" aria-selected="false" tabindex="-1">Hunters <b id="tab-hunters-n"><span class="skel" style="width:1.4rem" aria-hidden="true"></span></b></button>
    <button type="button" role="tab" id="tab-log" aria-controls="page-log" aria-selected="false" tabindex="-1">Log <b class="bad" id="tab-log-n" title="Errors in the last 10 minutes"></b></button>
  </nav>
  <div class="meta">
    <span id="release"><span class="skel" style="width:13.5rem" aria-hidden="true"></span></span>
    <span id="uptime"><span class="skel" style="width:8.5rem" aria-hidden="true"></span></span>
    <span class="live off" id="live"><i></i><span>Connecting</span></span>
  </div>
</header>

<div class="alerts">
  <div class="alert crit" id="errs" role="status"><strong id="errs-title"></strong> <span>Each was a throw the server caught, and the player it came from was dropped. Their stacks are in the log.</span></div>
  <div class="alert" id="dupes" role="status"><strong>Shared MAC address.</strong> <span id="dupes-text"></span></div>
</div>

<main class="page" id="page-overview" role="tabpanel" aria-labelledby="tab-overview">
  <section class="panel side" aria-label="Now">
    <div class="hero">
      <div class="label">Hunters online</div>
      <div class="value" id="hunters"><span class="skel" style="width:9rem" aria-hidden="true"></span></div>
      <div class="sub peak" id="peak"><span class="skel" style="width:32rem" aria-hidden="true"></span></div>
    </div>
    <div class="where">
      <div><b id="t-village"><span class="skel" style="width:3.6rem" aria-hidden="true"></span></b><span>Pokke Village</span></div>
      <div><b id="t-halls"><span class="skel" style="width:3.6rem" aria-hidden="true"></span></b><span id="t-halls-sub">Gathering Halls</span></div>
    </div>
    <div class="fill">
      <ul class="stats">
        <li><span class="name">Connections</span><b id="t-conns"><span class="skel" style="width:3.6rem" aria-hidden="true"></span></b><span class="sub" id="t-conns-sub"><span class="skel" style="width:22rem" aria-hidden="true"></span></span></li>
        <li><span class="name">Average ping</span><b id="t-ping"><span class="skel" style="width:4.8rem" aria-hidden="true"></span></b><span class="sub" id="t-ping-sub"><span class="skel" style="width:18rem" aria-hidden="true"></span></span></li>
        <li><span class="name">Logins, last hour</span><b id="t-logins"><span class="skel" style="width:3.6rem" aria-hidden="true"></span></b><span class="sub" id="t-logins-sub"><span class="skel" style="width:10rem" aria-hidden="true"></span></span></li>
        <li id="row-errors"><span class="name">Errors, 24 hours</span><b id="t-errors"><span class="skel" style="width:3.6rem" aria-hidden="true"></span></b><span class="sub" id="t-errors-sub"><span class="skel" style="width:15rem" aria-hidden="true"></span></span></li>
        <li><span class="name">CPU, of one core</span><b id="t-cpu"><span class="skel" style="width:4.8rem" aria-hidden="true"></span></b><span class="sub" id="t-cpu-sub"><span class="skel" style="width:18rem" aria-hidden="true"></span></span></li>
        <li><span class="name">Memory</span><b id="t-mem"><span class="skel" style="width:6.4rem" aria-hidden="true"></span></b><span class="sub">resident</span></li>
        <li><span class="name">Event loop delay</span><b id="t-lag"><span class="skel" style="width:4.8rem" aria-hidden="true"></span></b><span class="sub" id="t-lag-sub"><span class="skel" style="width:19rem" aria-hidden="true"></span></span></li>
        <li><span class="name">Traffic in</span><b id="t-in"><span class="skel" style="width:6.8rem" aria-hidden="true"></span></b><span class="sub" id="t-in-sub"><span class="skel" style="width:16rem" aria-hidden="true"></span></span></li>
        <li><span class="name">Traffic out</span><b id="t-out"><span class="skel" style="width:6.8rem" aria-hidden="true"></span></b><span class="sub" id="t-out-sub"><span class="skel" style="width:19rem" aria-hidden="true"></span></span></li>
        <li><span class="name">Datagrams relayed</span><b id="t-pdp"><span class="skel" style="width:3.6rem" aria-hidden="true"></span></b><span class="sub">PDP in, per second</span></li>
      </ul>
    </div>
  </section>

  <section class="panel history" aria-label="History">
    <div class="head">
      <span class="icon" style="--icon:var(--sprite-star);--tint:var(--color-gem-yellow)" aria-hidden="true"></span>
      <h2>History</h2>
      <div class="ranges" role="group" aria-label="Time range">
        <button type="button" data-range="recent" aria-pressed="true">10 min</button>
        <button type="button" data-range="minutes" aria-pressed="false">24 hours</button>
        <button type="button" data-range="hours" aria-pressed="false">30 days</button>
      </div>
    </div>
    <div class="charts" id="charts"></div>
  </section>
</main>

<main class="page" id="page-hunters" role="tabpanel" aria-labelledby="tab-hunters" hidden>
  <section class="panel hunters" aria-label="Hunters">
    <div class="head"><span class="icon" style="--icon:var(--sprite-helmet);--tint:var(--color-gem-pink)" aria-hidden="true"></span><h2>Hunters</h2><span class="aside" id="clients-count"><span class="skel" style="width:7rem" aria-hidden="true"></span></span></div>
    <div class="fill" id="clients"></div>
  </section>
  <section class="panel places" aria-label="Places">
    <div class="head"><span class="icon" style="--icon:var(--sprite-ticket);--tint:var(--color-gem-green)" aria-hidden="true"></span><h2>Places</h2><span class="aside" id="places-count"><span class="skel" style="width:6rem" aria-hidden="true"></span></span></div>
    <div class="fill" id="places"></div>
  </section>
</main>

<main class="page" id="page-log" role="tabpanel" aria-labelledby="tab-log" hidden>
  <section class="panel logs" aria-label="Log">
    <div class="head"><span class="icon" style="--icon:var(--sprite-note);--tint:var(--color-gem-slate)" aria-hidden="true"></span><h2>Log</h2><span class="aside" id="log-count"><span class="skel" style="width:7rem" aria-hidden="true"></span></span></div>
    <div class="logbar">
      <input type="search" id="log-q" placeholder="Find words or a MAC (click a hunter)" aria-label="Find in the log">
      <label><input type="checkbox" id="log-bad"> Warnings and errors only</label>
      <label><input type="checkbox" id="log-follow" checked> Follow</label>
    </div>
    <div class="fill log" id="log" aria-live="off"></div>
  </section>
</main>

<script>
(function () {
  "use strict";
  var RECENT = 600, MINUTES = 1440, HOURS = 720, MINUTE = 60000, HOUR = 3600000, DAY = 86400000;
  var state = { step: 1000, recent: [], minutes: [], hours: [], live: null, prev: null, prevAt: 0, range: "recent", startedAt: 0, on: false };

  // The tab's icon: the logomark, from the look.
  var logo = /url\(\s*["']?([^"')]+)/.exec(getComputedStyle(document.documentElement).getPropertyValue("--sprite-whetstone"));
  if (logo) document.getElementById("favicon").href = logo[1];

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
  function ms(n) { n = n || 0; return (n < 10 ? n.toFixed(1) : Math.round(n)) + " ms"; }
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
    var timed = list.filter(function (s) { return s.lagMean !== undefined; });
    return {
      at: Math.floor(list[0].at / unit) * unit,
      hunters: max("hunters"), village: max("village"), halls: max("halls"), connections: max("connections"),
      msgsIn: mean("msgsIn"), bytesIn: mean("bytesIn"), bytesOut: mean("bytesOut"), pdpIn: mean("pdpIn"),
      refused: sum("refused"), cpu: mean("cpu"), rss: max("rss"),
      lag: max("lag"), lagMean: timed.length ? timed.reduce(function (n, s) { return n + s.lagMean; }, 0) / timed.length : undefined,
      errors: sum("errors"), logins: sum("logins"), logouts: sum("logouts")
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

  // Charts: each with its series in the sites' gem colours, and in its legend the latest values.
  var CHARTS = [
    { id: "hunters", title: "Hunters", sub: "Online, and in each place", int: true, most: true, minTop: 4, fmt: int,
      series: [{ k: "hunters", label: "Online", c: "--color-gem-cyan" }, { k: "village", label: "Pokke", c: "--color-gem-orange" }, { k: "halls", label: "Halls", c: "--color-gem-green" }] },
    { id: "traffic", title: "Traffic", sub: "Bytes a second, all players", minTop: 1000, fmt: rate, axis: function (n) { return bytes(n); },
      series: [{ k: "bytesIn", label: "In", c: "--color-gem-cyan" }, { k: "bytesOut", label: "Out", c: "--color-gem-orange" }] },
    { id: "churn", title: "Logins", sub: "Logins and errors up, logouts down. The figures are totals for the whole chart", int: true, minTop: 4, fmt: int, bars: true,
      series: [{ k: "logins", label: "In", c: "--color-gem-cyan" }, { k: "logouts", label: "Out", c: "--color-gem-orange", down: true }, { k: "errors", label: "Errors", c: "--color-negative" }] },
    { id: "cpu", title: "CPU", sub: "Share of one core", minTop: 0.1, fmt: pct, axis: function (n) { return Math.round(n * 100) + "%"; }, area: true,
      series: [{ k: "cpu", label: "CPU", c: "--color-gem-orange" }] },
    { id: "rss", title: "Memory", sub: "Resident set size", minTop: 1e7, fmt: bytes, axis: bytes, area: true, most: true,
      series: [{ k: "rss", label: "Memory", c: "--color-gem-slate" }] },
    // The guide is an estimate: 100 ms is three of the game's frames, longer than the 67 ms between a moving
    // hunter's updates (village-ghosts.c, SEND_EVERY), and enough to cost a signal bar (signal-bars.c).
    { id: "lag", title: "Loop delay", sub: "Event loop delay: how long a packet waited to be read, at worst and on average. Past the dashed line, players may notice", minTop: 100, guide: { at: 100, label: "Players may notice" }, fmt: ms, axis: function (n) { return Math.round(n) + " ms"; }, area: true, named: true,
      series: [{ k: "lag", label: "Worst", c: "--color-gem-yellow" }, { k: "lagMean", label: "Average", c: "--color-gem-cyan" }] }
  ];
  var root = document.getElementById("charts");
  function skelBar(w, extra) { return "<span class=\"skel\" style=\"width:" + w + (extra ? ";" + extra : "") + "\" aria-hidden=\"true\"></span>"; }
  function legendSkeleton(ch) {
    return ch.series.map(function (se) {
      return "<span><span class=\"key\" style=\"background:var(" + se.c + ")\"></span>" +
        (ch.series.length > 1 ? se.label + " " : "") + "<b>" + skelBar("3.2rem") + "</b></span>";
    }).join("");
  }
  CHARTS.forEach(function (ch, idx) {
    ch.idx = idx;
    var card = document.createElement("div");
    card.className = "chart";
    card.innerHTML = "<div class=\"chart-head\" title=\"" + esc(ch.sub) + "\"><h3>" + ch.title + "</h3>" +
      "<div class=\"legend\">" + legendSkeleton(ch) + "</div></div><div class=\"plot\"><div class=\"svg\"></div><div class=\"tip\"></div></div>";
    root.appendChild(card);
    ch.plot = card.querySelector(".plot");
    ch.svg = card.querySelector(".svg");
    ch.tip = card.querySelector(".tip");
    ch.legend = card.querySelector(".legend");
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
  // Spans to group samples by, so that each point or bar gets some width: a day's 1,440 minutes on a chart
  // 250px wide would otherwise be several to a pixel.
  var GROUPS = [1e3, 2e3, 5e3, 10e3, 15e3, 20e3, 30e3, 60e3, 120e3, 300e3, 600e3, 900e3, 1800e3, 3600e3, 7200e3, 10800e3, 21600e3, 43200e3, 86400e3];
  var LINE_PX = 2, BAR_PX = 8;
  function groupUnit(d, pw, px) {
    // 30 days go by the day: finer, each day's rise and fall is a zigzag that hides the trend.
    if (d.step === HOUR) return DAY;
    if (d.span / d.step * px <= pw) return d.step;
    return GROUPS.filter(function (u) { return u >= d.step && d.span / u * px <= pw; })[0] || GROUPS[GROUPS.length - 1];
  }
  // Local time, by the clock as it stood then: days are 23 or 25 hours long where the clocks change.
  function shiftDays(t, n) { var d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime(); }
  function floorTo(t, unit) {
    var d = new Date(t);
    if (unit > HOUR) {
      var ms = d.getHours() * HOUR + d.getMinutes() * MINUTE + d.getSeconds() * 1000;
      return new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(ms / unit) * unit / HOUR).getTime();
    }
    var off = -d.getTimezoneOffset() * MINUTE;
    return Math.floor((t + off) / unit) * unit - off;
  }
  // The samples folded by unit, each group stamped with its start in local time, so a day is the viewer's.
  function group(list, unit) {
    var out = [], part = [], at = null;
    function flush() { if (part.length) { var f = fold(part); f.at = at; out.push(f); } part = []; }
    list.forEach(function (s) {
      var a = floorTo(s.at, unit);
      if (a !== at) { flush(); at = a; }
      part.push(s);
    });
    flush();
    return out;
  }
  // For a line, the newest group is the whole unit up to now: a day just begun would be a false dip.
  function groupLine(list, unit) {
    var out = group(list, unit), last = list[list.length - 1];
    if (!last) return out;
    var f = fold(list.filter(function (s) { return s.at > last.at - unit; }));
    f.at = out[out.length - 1].at;
    out[out.length - 1] = f;
    return out;
  }
  // Where the time axis has its labels, from start to end; days count back from the newest.
  function timeTicks(start, end, count) {
    var ts = TIME_STEPS.filter(function (s) { return (end - start) / s <= count; })[0] || TIME_STEPS[TIME_STEPS.length - 1], out = [], t;
    if (ts >= DAY) for (t = shiftDays(end, 0); t >= start; t = shiftDays(t, -ts / DAY)) out.unshift(t);
    // Half a step over, then back, so an hour lost or gained on the way doesn't matter.
    else for (t = floorTo(start, ts); t <= end; t = floorTo(t + ts * 1.5, ts)) if (t >= start) out.push(t);
    return { step: ts, at: out };
  }
  function niceStep(raw, isInt) {
    var p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    var step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
    return isInt ? Math.max(1, Math.round(step)) : step;
  }
  var TIME_STEPS = [60e3, 120e3, 300e3, 600e3, 900e3, 1800e3, 3600e3, 7200e3, 10800e3, 21600e3, 43200e3, 86400e3, 172800e3, 432000e3, 604800e3, 864000e3];
  var SKEL_WAVE = [0.28, 0.36, 0.31, 0.48, 0.44, 0.62, 0.55, 0.39, 0.46, 0.68, 0.58, 0.42];

  function drawChartSkeleton(ch, w, h, m, pw, ph) {
    var rule = color("--rule"), hr = color("--color-hr"), lines = ph < 90 ? 2 : ph < 150 ? 3 : 4;
    var out = [], anim = [];
    for (var i = 0; i <= lines; i++) {
      var yy = Math.round(m.t + ph - i / lines * ph) + 0.5;
      out.push("<line x1=\"" + m.l + "\" x2=\"" + (w - m.r) + "\" y1=\"" + yy + "\" y2=\"" + yy + "\" stroke=\"" + (i === 0 ? hr : rule) + "\"" + (i === 0 ? " stroke-width=\"2\"" : "") + "/>");
      anim.push("<rect x=\"14\" y=\"" + Math.round(yy - 5) + "\" width=\"36\" height=\"10\" fill=\"rgb(255 255 255 / .12)\"/>");
    }
    var ticks = pw < 260 ? 3 : 5;
    for (var j = 0; j < ticks; j++) {
      var tx = Math.max(m.l, Math.min(w - m.r - 38, Math.round(m.l + (j + 0.5) / ticks * pw - 19)));
      anim.push("<rect x=\"" + tx + "\" y=\"" + (h - 14) + "\" width=\"38\" height=\"10\" fill=\"rgb(255 255 255 / .12)\"/>");
    }
    var pts = SKEL_WAVE.map(function (_, k) {
      var val = SKEL_WAVE[(k + ch.idx * 2) % SKEL_WAVE.length];
      return [(m.l + k / (SKEL_WAVE.length - 1) * pw).toFixed(1), (m.t + ph - val * ph).toFixed(1)];
    });
    var path = pts.map(function (p, k) { return (k ? "L" : "M") + p[0] + " " + p[1]; }).join("");
    var area = "M" + pts[0][0] + " " + (m.t + ph) + pts.map(function (p) { return "L" + p[0] + " " + p[1]; }).join("") + "L" + pts[pts.length - 1][0] + " " + (m.t + ph) + "Z";
    anim.push("<path d=\"" + area + "\" fill=\"rgb(255 255 255 / .06)\"/>");
    anim.push("<path d=\"" + path + "\" fill=\"none\" stroke=\"rgb(255 255 255 / .16)\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>");
    out.push("<g class=\"skel-anim\">" + anim.join("") + "</g>");
    ch.svg.innerHTML = "<svg viewBox=\"0 0 " + w + " " + h + "\" aria-hidden=\"true\">" + out.join("") + "</svg>";
  }

  function draw(ch) {
    var w = ch.plot.clientWidth, h = ch.plot.clientHeight, m = { l: 58, r: 8, t: 8, b: 24 };
    if (!state.startedAt) {
      ch.legend.innerHTML = legendSkeleton(ch);
      ch.plot.classList.add("loading");
      ch.geo = null;
      ch.tip.style.display = "none";
      if (w - m.l - m.r > 0 && h - m.t - m.b > 0) drawChartSkeleton(ch, w, h, m, w - m.l - m.r, h - m.t - m.b);
      return;
    }
    ch.plot.classList.remove("loading");
    if (!w || !h) return;
    var pw = w - m.l - m.r, ph = h - m.t - m.b;
    var d = data(), unit = groupUnit(d, pw, ch.bars ? BAR_PX : LINE_PX);
    var grouped = !ch.bars && unit > d.step;
    var list = ch.bars ? group(d.list, unit) : grouped ? groupLine(d.list, unit) : d.list;
    var now = list[list.length - 1], newest = now ? now.at : Date.now();
    // The oldest group of a line is cut short by where the samples start, a false dip: leave it out.
    // A bar covers its whole span, so the chart ends where the last bar does.
    var start, end;
    if (unit === DAY) { end = shiftDays(newest, ch.bars ? 1 : 0); start = shiftDays(newest, 1 - Math.round(d.span / DAY)); }
    else { end = newest + (ch.bars ? unit : 0); start = end - d.span + (grouped ? unit : 0); }
    var span = end - start;
    list = list.filter(function (s) { return s.at >= start; });
    // The highest value, and for bars the lowest: a series marked down hangs below 0.
    var up = 0, down = 0;
    list.forEach(function (s) {
      var sum = 0;
      ch.series.forEach(function (se) {
        var n = s[se.k] || 0;
        if (se.down) down = Math.max(down, n);
        else if (ch.bars) sum += n;
        else sum = Math.max(sum, n);
      });
      up = Math.max(up, sum);
    });
    var max = Math.max(up + down, ch.minTop);
    // Fewer lines on a short chart.
    var lines = ph < 90 ? 2 : ph < 150 ? 3 : 4;
    var step = niceStep(max / lines, ch.int), top = Math.ceil((ch.bars ? Math.max(up, 1) : max) / step) * step;
    var bottom = ch.bars ? Math.ceil(Math.max(down, 1) / step) * step : 0;
    var x = function (t) { return m.l + (t - start) / span * pw; };
    var y = function (v) { return m.t + (top - v) / (top + bottom) * ph; };
    ch.geo = { list: list, x: x, y: y, start: start, end: end, span: span, m: m, pw: pw, unit: unit, grouped: grouped, half: ch.bars ? unit / 2 : 0 };
    var out = [], rule = color("--rule"), sheet = color("--color-sheet");
    for (var n = Math.round(-bottom / step); n <= Math.round(top / step); n++) {
      var v = n * step;
      var yy = Math.round(y(v)) + 0.5;
      out.push("<line x1=\"" + m.l + "\" x2=\"" + (w - m.r) + "\" y1=\"" + yy + "\" y2=\"" + yy + "\" stroke=\"" + (v === 0 ? color("--color-hr") : rule) + "\"" + (v === 0 ? " stroke-width=\"2\"" : "") + "/>");
      out.push("<text x=\"" + (m.l - 8) + "\" y=\"" + (yy + 5) + "\" text-anchor=\"end\">" + esc((ch.axis || compact)(Math.abs(v))) + "</text>");
    }
    var ticks = pw < 260 ? 3 : 5;
    var axis = timeTicks(start, ch.bars ? end - 1 : end, ticks);
    axis.at.forEach(function (t) {
      out.push("<text x=\"" + x(ch.bars && unit === DAY ? t + unit / 2 : t) + "\" y=\"" + (h - 4) + "\" text-anchor=\"middle\">" + (axis.step >= DAY ? day(t) : clock(t)) + "</text>");
    });
    if (ch.bars) list.forEach(function (s) {
      var slot = unit / span * pw, left = x(s.at) + 1, width = Math.max(slot - 2, 1), base = y(0);
      ch.series.forEach(function (se) {
        var n = s[se.k] || 0;
        if (!n) return;
        // At least 2px, so one error shows beside a hundred logins.
        var tall = Math.max(y(0) - y(n), 2), from = se.down ? y(0) : base - tall;
        if (!se.down) base -= tall;
        out.push("<rect class=\"bar\" x=\"" + left.toFixed(1) + "\" y=\"" + from.toFixed(1) + "\" width=\"" + width.toFixed(1) + "\" height=\"" + tall.toFixed(1) + "\" fill=\"" + color(se.c) + "\"/>");
      });
    });
    else ch.series.slice().reverse().forEach(function (se) {
      var c = color(se.c), path = "", areaPath = "", dots = "", run = [];
      function flush() {
        if (!run.length) return;
        // A point with a gap on each side has no line to be on.
        if (run.length === 1) dots += "<rect class=\"dot\" x=\"" + (run[0][0] - 2).toFixed(1) + "\" y=\"" + (run[0][1] - 2).toFixed(1) + "\" width=\"4\" height=\"4\" fill=\"" + c + "\"/>";
        path += run.map(function (p, i) { return (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1); }).join("");
        if (ch.area && se === ch.series[0]) areaPath += "M" + run[0][0].toFixed(1) + " " + y(0) + run.map(function (p) { return "L" + p[0].toFixed(1) + " " + p[1].toFixed(1); }).join("") + "L" + run[run.length - 1][0].toFixed(1) + " " + y(0) + "Z";
        run = [];
      }
      list.forEach(function (s, i) {
        // A gap of more than a few samples (a restart), or a whole group without one, breaks the line.
        if (i && s.at - list[i - 1].at > (unit > d.step ? unit * 1.5 : d.step * 3)) flush();
        // A sample from before this was kept: a gap, not 0.
        if (s[se.k] === undefined) { flush(); return; }
        run.push([x(s.at), y(s[se.k] || 0)]);
      });
      flush();
      if (areaPath) out.push("<path d=\"" + areaPath + "\" fill=\"" + c + "\" fill-opacity=\"0.14\"/>");
      out.push("<path d=\"" + path + "\" fill=\"none\" stroke=\"" + c + "\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>" + dots);
      var last = now;
      if (last && last[se.k] !== undefined) out.push("<rect x=\"" + (x(last.at) - 3.5) + "\" y=\"" + (y(last[se.k] || 0) - 3.5) + "\" width=\"7\" height=\"7\" fill=\"" + c + "\" stroke=\"" + sheet + "\" stroke-width=\"1.5\"/>");
    });
    if (ch.guide) {
      var gy = Math.round(y(ch.guide.at)) + 0.5;
      out.push("<line class=\"guide\" x1=\"" + m.l + "\" x2=\"" + (w - m.r) + "\" y1=\"" + gy + "\" y2=\"" + gy + "\" stroke=\"" + color("--color-negative") + "\" stroke-width=\"2\" stroke-dasharray=\"6 4\"/>");
      out.push("<text x=\"" + (w - m.r) + "\" y=\"" + (gy + 16) + "\" text-anchor=\"end\">" + esc(ch.guide.label) + "</text>");
    }
    out.push("<g class=\"hover\"></g>");
    if (!list.length) out.push("<text x=\"" + (m.l + pw / 2) + "\" y=\"" + (m.t + ph / 2) + "\" text-anchor=\"middle\">Waiting for the first sample</text>");
    ch.svg.innerHTML = "<svg viewBox=\"0 0 " + w + " " + h + "\" role=\"img\" aria-label=\"" + ch.title + " chart\">" + out.join("") + "</svg>";
    // The legend: each series' newest point, as the marker shows it, or for bars its total.
    ch.legend.innerHTML = ch.series.map(function (se) {
      var value = !now || (!ch.bars && now[se.k] === undefined) ? "–" : ch.fmt(ch.bars ? list.reduce(function (n, s) { return n + (s[se.k] || 0); }, 0) : now[se.k] || 0);
      return "<span><span class=\"key\" style=\"background:var(" + se.c + ")\"></span>" + (ch.series.length > 1 ? se.label + " " : "") + "<b>" + value + "</b></span>";
    }).join("");
    hover(ch);
  }

  function hover(ch) {
    var g = ch.svg.querySelector(".hover"), geo = ch.geo;
    if (!g || !geo) return;
    if (ch.mouse === null || !geo.list.length) { g.innerHTML = ""; ch.tip.style.display = "none"; return; }
    var t = geo.start + (ch.mouse - geo.m.l) / geo.pw * geo.span - geo.half, list = geo.list;
    var lo = 0, hi = list.length - 1;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (list[mid].at < t) lo = mid + 1; else hi = mid; }
    if (lo > 0 && Math.abs(list[lo - 1].at - t) < Math.abs(list[lo].at - t)) lo--;
    var s = list[lo];
    if (s.at < geo.start) { g.innerHTML = ""; ch.tip.style.display = "none"; return; }
    var xx = geo.x(s.at + geo.half), sheet = color("--color-sheet"), parts = ["<line x1=\"" + xx + "\" x2=\"" + xx + "\" y1=\"" + geo.m.t + "\" y2=\"" + (ch.plot.clientHeight - geo.m.b) + "\" stroke=\"" + color("--color-parchment") + "\" stroke-dasharray=\"3 3\"/>"];
    var rows = ch.series.map(function (se) {
      var c = color(se.c);
      if (!ch.bars && s[se.k] !== undefined) parts.push("<rect x=\"" + (xx - 3.5) + "\" y=\"" + (geo.y(s[se.k] || 0) - 3.5) + "\" width=\"7\" height=\"7\" fill=\"" + c + "\" stroke=\"" + sheet + "\" stroke-width=\"1.5\"/>");
      return "<div class=\"r\"><span class=\"sw\" style=\"background:" + c + "\"></span>" + se.label + "<b>" + (!ch.bars && s[se.k] === undefined ? "–" : ch.fmt(s[se.k] || 0)) + "</b></div>";
    });
    g.innerHTML = parts.join("");
    var kind = ch.bars ? "total" : ch.most ? "most" : "mean", secs = geo.unit < MINUTE, newest = s === list[list.length - 1];
    var when;
    if (!ch.bars && !geo.grouped && secs) when = clock(s.at, true);
    else {
      // The span the point covers: a line's newest is the unit up to now, a bar's is still filling.
      if (geo.grouped && newest) when = "Last " + (geo.unit >= HOUR ? geo.unit / HOUR + " h" : secs ? geo.unit / 1000 + " s" : geo.unit / MINUTE + " min");
      else if (geo.unit === DAY) when = day(s.at);
      else when = clock(s.at, secs) + "\u2013" + (newest ? "now" : clock(s.at + geo.unit, secs));
      if (!ch.named) when += " (" + kind + ")";
    }
    ch.tip.innerHTML = "<div class=\"t\">" + when + "</div>" + rows.join("");
    ch.tip.style.display = "block";
    var tw = ch.tip.offsetWidth, left = xx + 12;
    if (left + tw > ch.plot.clientWidth) left = xx - 12 - tw;
    ch.tip.style.left = Math.max(0, left) + "px";
  }

  function drawCharts() { CHARTS.forEach(draw); }

  // The side and the tables.
  function set(id, text) { document.getElementById(id).textContent = text; }
  function render() {
    var s = state.recent[state.recent.length - 1], live = state.live;
    if (s) {
      set("hunters", int(s.hunters));
      var peak = 0, peakMonth = 0;
      state.minutes.concat(state.recent).forEach(function (x) { if (x.hunters > peak) peak = x.hunters; });
      state.hours.forEach(function (x) { if (x.hunters > peakMonth) peakMonth = x.hunters; });
      peakMonth = Math.max(peak, peakMonth);
      set("peak", "Most at once: " + int(peak) + " in 24 h, " + int(peakMonth) + " in 30 days");
      set("t-village", int(s.village));
      set("t-halls", int(s.halls));
      set("t-conns", int(s.connections));
      var refused = state.recent.reduce(function (n, x) { return n + x.refused; }, 0);
      set("t-conns-sub", refused ? int(refused) + " refused in 10 minutes" : "none refused in 10 minutes");
      var mean = function (k) { return state.recent.reduce(function (n, x) { return n + x[k]; }, 0) / state.recent.length; };
      // Not known with nobody online, or before the server's first reading.
      var pings = state.recent.filter(function (x) { return x.ping !== undefined; });
      set("t-ping", s.ping === undefined ? "\u2013" : ms(s.ping));
      set("t-ping-sub", pings.length ? "10-minute mean " + ms(pings.reduce(function (n, x) { return n + x.ping; }, 0) / pings.length) : "no readings in 10 minutes");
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
      var usual = fold(state.recent).lagMean;
      set("t-lag-sub", "10-minute worst " + ms(worst) + (usual === undefined ? "" : ", average " + ms(usual)));
      var logins = total("logins", HOUR), logouts = total("logouts", HOUR), errors = total("errors", 86400000);
      set("t-logins", int(logins));
      set("t-logins-sub", int(logouts) + " logouts");
      set("t-errors", int(errors));
      document.getElementById("row-errors").classList.toggle("bad", errors > 0);
      var lastErr = null;
      logState.all.forEach(function (l) { if (l.level === "error") lastErr = l; });
      set("t-errors-sub", errors ? (lastErr ? "latest at " + clock(lastErr.at) : "see the log") : "none in 24 hours");
      var recentErrors = state.recent.reduce(function (n, x) { return n + (x.errors || 0); }, 0);
      document.getElementById("errs").classList.toggle("on", recentErrors > 0);
      set("errs-title", recentErrors === 1 ? "1 error in the last 10 minutes." : recentErrors + " errors in the last 10 minutes.");
      set("tab-log-n", recentErrors ? String(recentErrors) : "");
    }
    retitle();
    if (state.startedAt) set("uptime", "up " + duration(Date.now() - state.startedAt));
    if (!live) return;
    set("t-halls-sub", live.halls.length === 1 ? "Halls, 1 open" : "Halls, " + live.halls.length + " open");

    var members = live.groups.reduce(function (n, g) { return n + g.members; }, 0);
    document.getElementById("dupes").classList.toggle("on", members > live.users);
    if (members > live.users) {
      set("dupes-text", members + " group places are held by " + live.users + " logged-in hunters. Two PPSSPPs share a MAC address (a copied config), so one replaces the other and nobody sees it.");
    }

    var groups = live.groups.slice().sort(function (a, b) { return b.members - a.members || (a.name < b.name ? -1 : 1); });
    set("places-count", groups.length ? groups.length + (groups.length === 1 ? " group" : " groups") : "");
    document.getElementById("places").innerHTML = groups.length ? "<table><thead><tr><th>Place</th><th>Game</th><th class=\"n\">Hunters</th></tr></thead><tbody>" +
      groups.map(function (g) {
        var cut = g.name.indexOf("/"), game = g.name.slice(0, cut), text = g.name.slice(cut + 1);
        return "<tr><td>" + esc(place(text)) + "</td><td class=\"mono\">" + esc(game) + "</td><td class=\"n\">" + g.members + "</td></tr>";
      }).join("") + "</tbody></table>" : "<div class=\"empty\">Nobody is in a group.</div>";

    var prev = state.prev ? state.prev.clients : {}, secs = Math.max((state.liveAt - state.prevAt) / 1000, 1);
    var macs = Object.keys(live.clients).sort(function (a, b) {
      return (live.clients[a].name || "").localeCompare(live.clients[b].name || "", undefined, { numeric: true, sensitivity: "base" }) ||
        (live.clients[a].character || "").localeCompare(live.clients[b].character || "", undefined, { numeric: true, sensitivity: "base" }) || (a < b ? -1 : 1);
    });
    var at = live.at || state.liveAt;
    set("clients-count", macs.length ? macs.length + (macs.length === 1 ? " player" : " players") : "");
    set("tab-hunters-n", String(macs.length));
    document.getElementById("clients").innerHTML = macs.length ? "<table><thead><tr><th>Name</th><th>Place</th><th>Online</th><th class=\"n\" title=\"Now, and in all\">In</th><th class=\"n\" title=\"Now, and in all\">Out</th><th class=\"n\" title=\"Connections open: logins and relay sockets\">Conns</th></tr></thead><tbody>" +
      macs.map(function (mac) {
        var c = live.clients[mac], p = prev[mac];
        var inRate = p ? Math.max(c.bytesIn - p.bytesIn, 0) / secs : 0, outRate = p ? Math.max(c.bytesOut - p.bytesOut, 0) / secs : 0;
        return "<tr class=\"who\" data-mac=\"" + esc(macText(mac)) + "\" title=\"Show this player's lines in the log\"><td>" + (c.name ? esc(c.name) : "<span class=\"sub\">(relay only)</span>") + character(c) + "<span class=\"mono sub\">" + esc(macText(mac)) + "</span>" + flags(c, at) + "</td><td>" +
          (c.group ? esc(place(c.group)) : "<span class=\"sub\">none</span>") + "</td><td>" + (c.since !== undefined ? duration(at - c.since) : "") + "</td>" +
          "<td class=\"n\">" + rate(inRate) + "<span class=\"sub\">" + bytes(c.bytesIn) + "</span></td><td class=\"n\">" + rate(outRate) + "<span class=\"sub\">" + bytes(c.bytesOut) + "</span></td>" +
          "<td class=\"n\">" + c.conns + "</td></tr>";
      }).join("") + "</tbody></table>" : "<div class=\"empty\">Nobody is online.</div>";
  }

  // The tab's title, so a background tab shows how things stand: errors in the last 10 minutes first, then who's on.
  function retitle() {
    var s = state.recent[state.recent.length - 1], parts = [];
    if (!state.on) parts.push(state.startedAt ? "Reconnecting" : "Connecting");
    else if (s) {
      var errs = state.recent.reduce(function (n, x) { return n + (x.errors || 0); }, 0);
      if (errs) parts.push(errs === 1 ? "1 error" : int(errs) + " errors");
      parts.push(int(s.hunters) + " online" + (s.halls ? ", " + int(s.halls) + " in halls" : ""));
    }
    parts.push("Ad hoc server");
    document.title = parts.join(" \u00b7 ");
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

  // The hunter's name in the game, where PPSSPP's nickname (often left as "PPSSPP") isn't it.
  function character(c) {
    return c.character && c.character !== c.name ? " <span class=\"as\" title=\"Their hunter's name in the game\">(" + esc(c.character) + ")</span>" : "";
  }

  // What's wrong with a player, as far as the server can tell.
  function flags(c, at) {
    var out = [];
    function flag(kind, text, title) { out.push("<span class=\"flag " + kind + "\" title=\"" + esc(title) + "\">" + esc(text) + "</span>"); }
    if (c.logins > 1) flag("crit", "Shared MAC", c.logins + " logins are open on this MAC: two PPSSPPs share it (a copied config), so only the newest is reachable, or an old login hasn't closed yet.");
    if (c.noRelay) flag("crit", "No relay", "In a group but no relay socket: PPSSPP's relay is off (Settings, Networking), or the relay port is blocked, so no ghost, hall or link packet reaches the server.");
    if (c.loginsHour >= 3) flag("warn", c.loginsHour + " logins in an hour", "Logged in " + c.loginsHour + " times in the last hour: a connection that keeps dropping (Wi-Fi, a phone sending PPSSPP to the background).");
    if (at - c.heardAt > 30000) flag("warn", "Quiet " + Math.round((at - c.heardAt) / 1000) + " s", "Nothing heard from this player for " + duration(at - c.heardAt) + ": PPSSPP paused or frozen, or the connection is gone and the server hasn't been told.");
    if (c.offset) flag("info", "Offset " + c.offset, "PPSSPP adds " + c.offset + " to its ports; the server translates between players whose offsets differ.");
    if (c.hunter) flag("good", "Linked", "Proved to be a linked hunter this session.");
    return out.length ? "<span class=\"flags\">" + out.join("") + "</span>" : "";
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
  function logSkeleton() {
    var widths = ["58%", "74%", "46%", "66%", "52%", "78%", "61%", "49%", "71%", "55%"];
    return widths.map(function (w) {
      return "<div aria-hidden=\"true\"><time>" + skelBar("6.5rem") + "</time>" + skelBar(w, "max-width:calc(100% - 8rem)") + "</div>";
    }).join("");
  }
  function drawLog() {
    logState.queued = false;
    if (!state.startedAt && !logState.found) {
      logEl.innerHTML = logSkeleton();
      return;
    }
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
    location.hash = "log";
  });

  // The tabs: one page at a time, named in the address.
  var TABS = ["overview", "hunters", "log"];
  function show(name) {
    if (TABS.indexOf(name) < 0) name = "overview";
    TABS.forEach(function (t) {
      var tab = document.getElementById("tab-" + t);
      document.getElementById("page-" + t).hidden = t !== name;
      tab.setAttribute("aria-selected", String(t === name));
      tab.tabIndex = t === name ? 0 : -1;
    });
    if (name === "log") queueLog();
    if (name === "overview") drawCharts();
  }
  TABS.forEach(function (t, i) {
    var tab = document.getElementById("tab-" + t);
    tab.addEventListener("click", function () { location.hash = t; });
    tab.addEventListener("keydown", function (e) {
      var step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      var next = TABS[(i + step + TABS.length) % TABS.length];
      location.hash = next;
      document.getElementById("tab-" + next).focus();
    });
  });
  addEventListener("hashchange", function () { show(location.hash.slice(1)); });

  // The stream.
  var badge = document.getElementById("live");
  function connected(on, text) { badge.classList.toggle("off", !on); badge.lastChild.textContent = text; state.on = on; retitle(); }
  var source = new EventSource("events");
  // The history comes in pieces before the hello, kept aside till then: a reconnecting page shows what it had.
  var LISTS = ["recent", "minutes", "hours", "log"], coming = {};
  source.addEventListener("history", function (e) {
    var piece = JSON.parse(e.data);
    LISTS.forEach(function (k) { if (piece[k]) coming[k] = (coming[k] || []).concat(piece[k]); });
  });
  source.addEventListener("hello", function (e) {
    var h = JSON.parse(e.data);
    LISTS.forEach(function (k) { h[k] = coming[k] || []; });
    coming = {};
    state.step = h.everyMs || 1000; state.recent = h.recent; state.minutes = h.minutes; state.hours = h.hours; state.startedAt = h.startedAt;
    state.prev = null; state.live = null;
    setLive(h.live, Date.now());
    logState.all = h.log.slice(-LOG_KEEP);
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
  source.onerror = function () { coming = {}; connected(false, "Reconnecting"); };

  document.querySelectorAll(".ranges button").forEach(function (b) {
    b.addEventListener("click", function () {
      state.range = b.dataset.range;
      document.querySelectorAll(".ranges button").forEach(function (o) { o.setAttribute("aria-pressed", String(o === b)); });
      drawCharts();
    });
  });
  function renderConnecting() {
    var clientRows = ["10rem", "13rem", "8rem", "12rem", "9rem"].map(function (w, i) {
      var pw = ["11rem", "9rem", "13rem", "10rem", "11rem"][i];
      return "<tr><td>" + skelBar(w) + "<span class=\"mono sub\">" + skelBar("14rem") + "</span></td><td>" +
        skelBar(pw) + "</td><td>" + skelBar("5rem") + "</td><td class=\"n\">" + skelBar("6rem") +
        "<span class=\"sub\">" + skelBar("5rem") + "</span></td><td class=\"n\">" + skelBar("6rem") +
        "<span class=\"sub\">" + skelBar("5rem") + "</span></td><td class=\"n\">" + skelBar("2rem") + "</td></tr>";
    }).join("");
    document.getElementById("clients").innerHTML = "<table aria-hidden=\"true\"><thead><tr><th>Name</th><th>Place</th><th>Online</th><th class=\"n\">In</th><th class=\"n\">Out</th><th class=\"n\">Conns</th></tr></thead><tbody>" + clientRows + "</tbody></table>";
    var placeRows = ["11rem", "13rem", "10rem", "12rem"].map(function (w) {
      return "<tr><td>" + skelBar(w) + "</td><td class=\"mono\">" + skelBar("8rem") + "</td><td class=\"n\">" + skelBar("2rem") + "</td></tr>";
    }).join("");
    document.getElementById("places").innerHTML = "<table aria-hidden=\"true\"><thead><tr><th>Place</th><th>Game</th><th class=\"n\">Hunters</th></tr></thead><tbody>" + placeRows + "</tbody></table>";
    logEl.innerHTML = logSkeleton();
  }
  renderConnecting();
  // The charts follow their boxes, which the grid sizes.
  if (window.ResizeObserver) new ResizeObserver(drawCharts).observe(root);
  else addEventListener("resize", drawCharts);
  show(location.hash.slice(1));
})();
</script>
</body>
</html>
`;

/** The page, in the sites' look. */
export const DASHBOARD_HTML = PAGE.replace("/*LOOK*/", () => LOOK);
