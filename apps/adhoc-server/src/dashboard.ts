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
 * With linked servers (servers.ts) the figures have a column for each and one for all of them,
 * and the charts a line for each, or one server's alone. The others' samples come as this one's do:
 * lists of the history named with their number ("recent:1"), then an "other" event each. A server
 * that isn't heard from has dashes, not zeros. The log is this server's alone. Most figures have their last
 * 24 hours as a small line under it, and each server its local time over them; the figures seldom
 * needed are behind a button.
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
.ranges{display:flex;gap:.4rem 1.6rem;font-size:var(--text-fine)}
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
#page-overview.linked{grid-template-columns:minmax(46rem,56rem) minmax(0,1fr)}
#page-overview.many{grid-template-columns:minmax(56rem,68rem) minmax(0,1fr)}
#page-overview.linked .charts{grid-template-columns:repeat(2,minmax(0,1fr))}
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
.head>.ranges:first-of-type{margin-left:auto}
.head .ranges+.ranges{margin-left:1.4rem}
.head{flex-wrap:wrap}
.head .aside{margin-left:auto;font-size:var(--text-fine);color:var(--dim)}
.fill{flex:1;min-height:0;overflow:auto;scrollbar-width:thin;scrollbar-color:var(--color-hr) transparent}
.sub{font-size:var(--text-fine);color:var(--dim)}
.empty{padding:1.2rem .4rem;font-size:var(--text-fine);color:var(--dim)}

/* The figures: hunters online, where they are, and the server's as rows of the game's status screen. */
.hero{flex:none;padding:0 .4rem}
.hero .label{font-size:var(--text-sub);color:#fff}
.hero .value{font-size:7.2rem;line-height:1.05;color:var(--color-stat);text-shadow:.3rem .3rem 0 #000;font-variant-numeric:tabular-nums}
.peak{margin-top:.2rem}
.where{flex:none;display:grid;grid-template-columns:repeat(3,auto);gap:.8rem;margin:1.4rem 0 1rem}
.where div{padding:.6rem 1rem;background:rgb(0 0 0 / .35);border:1px solid var(--color-line)}
.where b{display:block;font-weight:normal;font-size:var(--text-main);line-height:1.2;font-variant-numeric:tabular-nums}
.where span{font-size:var(--text-fine);white-space:nowrap;color:var(--dim)}
/* Each figure's row, a column a server. */
.linked .top{flex:none;display:grid;grid-template-columns:auto minmax(0,1fr);gap:0 2.4rem;align-items:end;margin-bottom:.8rem}
.linked .top .hero{display:contents}
.linked .hero .label,.linked .peak{grid-column:1 / -1}
.linked .where{grid-column:2;grid-row:2;margin:0}
.linked .peak{grid-row:3}
.figures td,.figures th{padding:.35rem .6rem;letter-spacing:.02em;vertical-align:top;text-align:right}
.figures td:first-child,.figures th:first-child{padding-left:.4rem;text-align:left}
.figures th{color:#fff}
.figures th .sub,.figures td .sub{display:block;line-height:1.2}
.figures .warn{color:var(--color-gem-yellow)}
.figures .bad{color:var(--color-negative)}
.figures .gone{color:rgb(255 255 255 / .4)}
/* A figure's last 24 hours, in its server's colour. */
.spark{position:relative;display:block;height:1.6rem;margin:.1rem 0 .2rem}
.spark svg{display:block;width:100%;height:100%;overflow:visible}
.spark path{vector-effect:non-scaling-stroke}
.spark .line{fill:none;stroke:currentColor;stroke-width:1.5;stroke-linejoin:round;stroke-linecap:round}
.spark .area{fill:currentColor;fill-opacity:.14}
.spark i{position:absolute;top:0;bottom:0;width:1px;background:var(--color-parchment)}
#figure-tip{position:fixed;z-index:3}
.figures td{position:relative}
.unseen{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.about-row{max-width:36rem;white-space:normal}
.foot{flex:none;display:flex;flex-wrap:wrap;align-items:baseline;gap:.4rem 1.6rem;padding:.8rem .4rem 0}
#far-links{display:flex;flex-wrap:wrap;gap:.2rem 1.6rem;letter-spacing:.02em}
#more-figures{margin-left:auto;padding:0;border:0;background:none;cursor:pointer;color:rgb(255 255 255 / .8);text-shadow:var(--shadow)}
#more-figures:focus-visible{outline:2px solid #fff;outline-offset:2px}
@media (hover:hover){#more-figures:hover{color:#fff}}
#far-links .bad{color:var(--color-negative)}
#links{display:contents}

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
/* The hunters and the places keep their columns' widths whatever is in them: the first takes what's left. */
.fixed{table-layout:fixed}
.fixed td,.fixed th{overflow:hidden;text-overflow:ellipsis}
#clients .fixed{min-width:92rem}
#places .fixed{min-width:37.8rem}
/* What's wrong with a player, after their MAC on a line of one height, so a flag that comes or goes moves nothing.
   Short of room, the MAC gives way first, then the flags; both are whole in the row the arrow opens. */
.id{display:flex;align-items:center;gap:.8rem;height:2rem}
.id .mono{flex:0 1000 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
.flags{display:flex;gap:.4rem;min-width:0}
.id .flag{min-width:0;overflow:hidden;text-overflow:ellipsis}
.flag{display:inline-block;padding:0 .5rem;border:1px solid currentColor;font-size:var(--text-fine);line-height:1.2;white-space:nowrap;cursor:help}
.flag.crit{color:var(--color-negative)}
.flag.warn{color:var(--color-gem-yellow)}
/* The button that opens the rest of what's known of a player, in a row under theirs: the game's cursor, turned down while it's open. */
.more{display:block;width:2.4rem;height:2.4rem;margin:0 auto;padding:0;border:0;background:none;opacity:.5;cursor:pointer}
.more::before{content:"";display:block;width:100%;height:100%;background:var(--sprite-arrow) center/1rem 1.4rem no-repeat;image-rendering:pixelated;transform:scaleX(-1)}
.more[aria-expanded=true]::before{transform:rotate(-90deg)}
/* Yellow for a player who keeps logging in. */
.more.warn::before{background:var(--color-gem-yellow);-webkit-mask:var(--sprite-arrow) center/1rem 1.4rem no-repeat;mask:var(--sprite-arrow) center/1rem 1.4rem no-repeat}
.more.warn,.more[aria-expanded=true]{opacity:1}
.more:focus-visible{outline:2px solid #fff;outline-offset:-2px;opacity:1}
@media (hover:hover){.more:hover{opacity:1}}
tr.who.open td{border-bottom-color:transparent}
/* As wide as what's in sight, and there however far the table is scrolled sideways. */
#clients{container-type:inline-size}
#clients td.rest{overflow:visible}
.about{position:sticky;left:.8rem;max-width:calc(100cqw - 1.6rem);white-space:normal}
.about .flags{flex-wrap:wrap;margin-bottom:.4rem}
.about dl{display:flex;flex-wrap:wrap;gap:.4rem 2.8rem;margin:0 0 .4rem;font-size:var(--text-fine)}
.about dl div{display:flex;gap:.8rem;min-width:0;cursor:help}
.about dt{color:var(--dim)}
.about dd{margin:0;min-width:0;overflow-wrap:anywhere}
.about .warn{color:var(--color-gem-yellow)}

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

/* Where the hunters scroll sideways, the arrow stays in sight. */
@media (max-width:1459px){
  #clients th:last-child,#clients .who td:last-child{position:sticky;right:0;padding:0;background:var(--color-sheet)}
}
/* Narrower screens: two charts across. */
@media (max-width:1499px){.charts{grid-template-columns:repeat(2,minmax(0,1fr))}}
/* Too small for a page to fit: its panels stack and the page scrolls. */
@media (max-width:1099px),(max-height:619px){
  body{height:auto;min-height:100vh;overflow:visible}
  #page-overview,#page-overview.linked,#page-overview.many,#page-hunters{grid-template-columns:minmax(0,1fr);grid-template-rows:none}
  .history{height:80rem}
  .hunters,.places,.logs{height:80vh}
  .side .fill{overflow:auto visible}
}
@media (max-width:820px){
  .tabs{order:3;width:100%;margin-left:0}
}
@media (max-width:640px){
  body{padding:.6rem}
  .ranges button::before{display:none}
  .tabs button{font-size:var(--text-sub)}
  .tabs{gap:.4rem 1.6rem}
  .charts,#page-overview.linked .charts{grid-template-columns:minmax(0,1fr)}
  .history{height:130rem}
  /* The number over its tiles, and room for three columns before the table scrolls sideways. */
  .linked .where{grid-column:1 / -1;grid-row:3;margin:.4rem 0}
  .linked .peak{grid-row:4}
  .figures td,.figures th{padding:.35rem .3rem;letter-spacing:0}
  .figures td .sub{font-size:1.2rem}
  .figures td:first-child{white-space:normal}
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
  <div id="links" role="status"></div>
  <div class="alert crit" id="errs" role="status"><strong id="errs-title"></strong> <span id="errs-text"></span></div>
  <div class="alert" id="dupes" role="status"><strong>Shared MAC address.</strong> <span id="dupes-text"></span></div>
</div>

<main class="page" id="page-overview" role="tabpanel" aria-labelledby="tab-overview">
  <section class="panel side" aria-label="Now">
    <div class="top">
    <div class="hero">
      <div class="label">Hunters online</div>
      <div class="value" id="hunters"><span class="skel" style="width:9rem" aria-hidden="true"></span></div>
      <div class="sub peak" id="peak"><span class="skel" style="width:32rem" aria-hidden="true"></span></div>
    </div>
    <div class="where">
      <div><b id="t-village"><span class="skel" style="width:3.6rem" aria-hidden="true"></span></b><span>Village</span></div>
      <div><b id="t-halls"><span class="skel" style="width:3.6rem" aria-hidden="true"></span></b><span id="t-halls-sub">Gathering Halls</span></div>
      <div><b id="t-training"><span class="skel" style="width:3.6rem" aria-hidden="true"></span></b><span title="The Training School's Group Training">Training</span></div>
    </div>
    </div>
    <div class="fill">
      <div id="figures"><span class="skel" style="width:100%" aria-hidden="true"></span></div>
    </div>
    <div class="foot sub">
      <div id="far-links" title="The round trip between each two servers"></div>
      <button type="button" id="more-figures" aria-expanded="false" aria-controls="figures">More figures</button>
    </div>
  </section>

  <section class="panel history" aria-label="History">
    <div class="head">
      <span class="icon" style="--icon:var(--sprite-star);--tint:var(--color-gem-yellow)" aria-hidden="true"></span>
      <h2>History</h2>
      <div class="ranges" role="group" aria-label="Servers" id="pick"></div>
      <div class="ranges" role="group" aria-label="Time range">
        <button type="button" data-range="recent" aria-pressed="true">10 min</button>
        <button type="button" data-range="minutes" aria-pressed="false">24 hours</button>
        <button type="button" data-range="hours" aria-pressed="false">30 days</button>
      </div>
    </div>
    <div class="charts" id="charts"></div>
  </section>
</main>
<div class="tip" id="figure-tip"></div>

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
  // recent, minutes and hours are this server's samples; others, by number, each other server's.
  var state = { step: 1000, recent: [], minutes: [], hours: [], others: {}, pick: "all", live: null, prev: null, prevAt: 0, range: "recent", startedAt: 0, on: false };
  var activeTab = "overview";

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
  // The Training School's Group Training rooms, as hall.ts's isTraining.
  function inTraining(text) {
    var room = /^MHP2A0(\d\d)$/.exec(text);
    return !!room && +room[1] < 24;
  }
  function place(text) {
    if (text === "POKKE") return "Pokke Village";
    var hall = /^MHP2Q0(\d\d)$/.exec(text);
    if (hall && +hall[1] < 24) return "Gathering Hall " + (+hall[1] + 1);
    if (inTraining(text)) return "Training School " + (+text.slice(6) + 1);
    return text;
  }
  function macText(mac) { return /^[0-9a-f]{12}$/i.test(mac) ? mac.match(/../g).join(":") : mac; }
  // The resolved tokens don't change as charts redraw: read each one once, and again only if the scheme does.
  var colors = Object.create(null);
  function color(name) {
    if (!(name in colors)) colors[name] = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return colors[name];
  }
  function refreshColors() { colors = Object.create(null); }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    var scheme = window.matchMedia("(prefers-color-scheme: dark)");
    var onScheme = function () { refreshColors(); if (activeTab === "overview" && state.startedAt) drawCharts(); };
    if (scheme.addEventListener) scheme.addEventListener("change", onScheme);
    else if (scheme.addListener) scheme.addListener(onScheme);
  }

  // A span's samples as one, as monitor.ts folds them.
  function fold(list, unit) {
    unit = unit || MINUTE;
    function max(k) { return Math.max.apply(null, list.map(function (s) { return s[k] || 0; })); }
    function sum(k) { return list.reduce(function (n, s) { return n + (s[k] || 0); }, 0); }
    function mean(k) { return list.reduce(function (n, s) { return n + s[k]; }, 0) / list.length; }
    var counted = list.filter(function (s) { return s.ownHunters !== undefined; });
    function own(k) { return counted.length ? Math.max.apply(null, counted.map(function (s) { return s[k]; })) : undefined; }
    var timed = list.filter(function (s) { return s.lagMean !== undefined; });
    // Each minute's last is of all of it (lag.ts).
    var p99s = {};
    list.forEach(function (s) { if (s.lagP99 !== undefined) p99s[minuteOf(s.at)] = s.lagP99; });
    var tails = Object.keys(p99s);
    var measured = list.filter(function (s) { return s.ping !== undefined && pinged(s); });
    return {
      at: Math.floor(list[0].at / unit) * unit,
      hunters: max("hunters"), village: max("village"), halls: max("halls"), connections: max("connections"),
      ownHunters: own("ownHunters"), ownVillage: own("ownVillage"), ownHalls: own("ownHalls"),
      msgsIn: mean("msgsIn"), bytesIn: mean("bytesIn"), bytesOut: mean("bytesOut"), pdpIn: mean("pdpIn"),
      refused: sum("refused"), cpu: mean("cpu"), rss: max("rss"),
      lag: max("lag"), lagMean: timed.length ? timed.reduce(function (n, s) { return n + s.lagMean; }, 0) / timed.length : undefined,
      lagP99: tails.length ? tails.reduce(function (n, m) { return n + p99s[m]; }, 0) / tails.length : undefined,
      ping: weighed(measured, function (s) { return s.ping; }, pinged),
      pinged: measured.length ? sumOf(measured, pinged) / list.length : undefined,
      errors: sum("errors"), logins: sum("logins"), logouts: sum("logouts")
    };
  }
  function minuteOf(t) { return Math.floor(t / MINUTE); }
  function hourOf(t) { return Math.floor(t / HOUR); }
  function day(t) { return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" }); }
  function addMinute(st, f) {
    var prev = st.minutes[st.minutes.length - 1];
    if (prev && f.at <= prev.at) return;
    if (prev && hourOf(f.at) !== hourOf(prev.at)) {
      var h = hourOf(prev.at);
      push(st.hours, fold(st.minutes.filter(function (m) { return hourOf(m.at) === h; }), HOUR), HOURS);
    }
    push(st.minutes, f, MINUTES);
  }
  function push(list, item, max) { list.push(item); if (list.length > max) list.shift(); }
  // A sample from before each server counted its own: everyone's, on one that's alone. With others, there's no telling.
  function withOwn(s) {
    if (!several() && s.ownHunters === undefined) { s.ownHunters = s.hunters; s.ownVillage = s.village; s.ownHalls = s.halls; }
    return s;
  }
  function addSample(st, s) {
    var last = st.recent[st.recent.length - 1];
    if (last && minuteOf(last.at) !== minuteOf(s.at)) addMinute(st, fold(currentMinute(st)));
    push(st.recent, withOwn(s), RECENT);
  }
  function currentMinute(st) {
    var last = st.recent[st.recent.length - 1];
    if (!last) return [];
    var m = minuteOf(last.at);
    return st.recent.filter(function (s) { return minuteOf(s.at) === m; });
  }

  // The servers: this one alone, or all that are linked.
  function servers() { return (state.live && state.live.servers) || [{ id: 0, short: "", name: "", self: true, connected: true, fresh: true }]; }
  function several() { return servers().length > 1; }
  function serverOf(id) { return servers().filter(function (v) { return v.id === id; })[0] || { id: id, short: "#" + id, name: "Server " + id }; }
  function me() { return servers().filter(function (v) { return v.self; })[0]; }
  function storeOf(v) { return v.self ? state : state.others[v.id] || { recent: [], minutes: [], hours: [] }; }
  // A colour a server, by its number, so one that goes doesn't change the others'.
  var SERVER_COLORS = ["--color-gem-cyan", "--color-gem-orange", "--color-gem-slate", "--color-gem-green", "--color-gem-pink"];
  function serverColor(id) { return SERVER_COLORS[id % SERVER_COLORS.length]; }
  function serverTag(v) { return "<span title=\"" + esc(v.name) + "\"><span class=\"key\" style=\"background:var(" + serverColor(v.id) + ")\"></span>" + esc(v.short) + "</span>"; }

  // Charts: each with its series in the sites' gem colours, and in its legend the latest values.
  var CHARTS = [
    { id: "hunters", title: "Hunters", sub: "Online, and in each place", int: true, most: true, minTop: 4, fmt: int,
      each: "ownHunters", all: { k: "hunters", label: "All", c: "--color-gem-white" },
      series: [{ k: "ownHunters", label: "Online", c: "--color-gem-cyan" }, { k: "ownVillage", label: "Pokke", c: "--color-gem-orange" }, { k: "ownHalls", label: "Halls", c: "--color-gem-green" }] },
    { id: "traffic", title: "Traffic", allTitle: "Traffic, all", sub: "Bytes a second, all players", minTop: 1000, fmt: rate, axis: function (n) { return bytes(n); },
      series: [{ k: "bytesIn", label: "In", c: "--color-gem-cyan" }, { k: "bytesOut", label: "Out", c: "--color-gem-orange" }] },
    { id: "churn", title: "Logins", allTitle: "Logins, all", sub: "Logins and errors up, logouts down. The figures are totals for the whole chart", int: true, minTop: 4, fmt: int, bars: true,
      series: [{ k: "logins", label: "In", c: "--color-gem-cyan" }, { k: "logouts", label: "Out", c: "--color-gem-orange", down: true }, { k: "errors", label: "Errors", c: "--color-negative" }] },
    { id: "cpu", title: "CPU", sub: "Share of one core", minTop: 0.1, fmt: pct, axis: function (n) { return Math.round(n * 100) + "%"; }, area: true,
      each: "cpu", series: [{ k: "cpu", label: "CPU", c: "--color-gem-orange" }] },
    { id: "rss", title: "Memory", sub: "Resident set size", minTop: 1e7, fmt: bytes, axis: bytes, area: true, most: true,
      each: "rss", series: [{ k: "rss", label: "Memory", c: "--color-gem-slate" }] },
    // The guide is an estimate: 100 ms is three of the game's frames, longer than the 67 ms between a moving
    // hunter's updates (village-ghosts.c, SEND_EVERY), and enough to cost a signal bar (signal-bars.c).
    { id: "lag", title: "Loop delay", allTitle: "Loop delay, worst", sub: "Event loop delay: how long a packet waited to be read: at worst, all but 1% of the time (99%), and on average. Past the dashed line, players may notice", minTop: 100, guide: { at: 100, label: "Players may notice" }, fmt: ms, axis: function (n) { return Math.round(n) + " ms"; }, area: true, named: true,
      each: "lag", series: [{ k: "lag", label: "Worst", c: "--color-gem-yellow" }, { k: "lagP99", label: "99%", c: "--color-gem-pink" }, { k: "lagMean", label: "Average", c: "--color-gem-cyan" }] }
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
    card.innerHTML = "<div class=\"chart-head\" title=\"" + esc(ch.sub) + "\"><h3 class=\"title\">" + ch.title + "</h3>" +
      "<div class=\"legend\">" + legendSkeleton(ch) + "</div></div><div class=\"plot\"><div class=\"svg\"></div><div class=\"tip\"></div></div>";
    root.appendChild(card);
    ch.plot = card.querySelector(".plot");
    ch.svg = card.querySelector(".svg");
    ch.tip = card.querySelector(".tip");
    ch.name = card.querySelector(".title");
    ch.legend = card.querySelector(".legend");
    ch.mouse = null;
    ch.plot.addEventListener("mousemove", function (e) { ch.mouse = e.clientX - ch.plot.getBoundingClientRect().left; hover(ch); });
    ch.plot.addEventListener("mouseleave", function () { ch.mouse = null; hover(ch); });
  });

  // The servers charted: all, or the one picked. This server's own while it's the only one.
  function charted() {
    var picked = servers().filter(function (v) { return String(v.id) === state.pick; });
    return picked.length ? picked : servers();
  }
  function seriesOf(ch, shown) {
    if (shown.length < 2 || !ch.each) return ch.series;
    return (ch.all ? [ch.all] : []).concat(shown.map(function (v) { return { k: ch.each + "@" + v.id, label: v.short, c: serverColor(v.id) }; }));
  }
  var SUMMED = ["bytesIn", "bytesOut", "logins", "logouts", "errors"];
  // The servers' lists as one, a row for each of this server's samples: what happened is added up, and what's
  // each server's own is named with its number. A server's nearest sample counts, up to slack off, as the
  // servers don't sample at one moment. One with none there has nothing in that row: a gap.
  function combine(base, shown, lists, slack) {
    if (shown.length === 1 && shown[0].self) return base;
    var at = lists.map(function () { return 0; });
    return base.map(function (b) {
      var row = { at: b.at, hunters: b.hunters };
      shown.forEach(function (v, i) {
        var list = lists[i];
        while (at[i] + 1 < list.length && Math.abs(list[at[i] + 1].at - b.at) <= Math.abs(list[at[i]].at - b.at)) at[i]++;
        var s = list[at[i]];
        if (!s || Math.abs(s.at - b.at) > slack) return;
        if (shown.length === 1) { for (var k in s) if (k !== "at") row[k] = s[k]; return; }
        SUMMED.forEach(function (k) { row[k] = (row[k] || 0) + (s[k] || 0); });
        CHARTS.forEach(function (ch) { if (ch.each) row[ch.each + "@" + v.id] = s[ch.each]; });
      });
      return row;
    });
  }

  function data(st) {
    if (state.range === "recent") return { list: st.recent, step: state.step, span: RECENT * state.step };
    var part = currentMinute(st), minutes = st.minutes.concat(part.length ? [fold(part)] : []);
    if (state.range === "minutes") return { list: minutes, step: MINUTE, span: 86400000 };
    var last = minutes[minutes.length - 1], hour = last ? minutes.filter(function (m) { return hourOf(m.at) === hourOf(last.at); }) : [];
    return { list: st.hours.concat(hour.length ? [fold(hour, HOUR)] : []), step: HOUR, span: 30 * 86400000 };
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
    var d = data(state), unit = groupUnit(d, pw, ch.bars ? BAR_PX : LINE_PX);
    var grouped = !ch.bars && unit > d.step;
    var prepare = function (l) { return ch.bars ? group(l, unit) : grouped ? groupLine(l, unit) : l; };
    var shown = charted(), many = shown.length > 1, series = seriesOf(ch, shown);
    var list = combine(prepare(d.list), shown, shown.map(function (v) { return prepare(data(storeOf(v)).list); }), ch.bars ? 0 : unit * 1.5);
    ch.name.textContent = (many && ch.allTitle) || ch.title;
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
      series.forEach(function (se) {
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
    ch.geo = { list: list, x: x, y: y, start: start, end: end, span: span, m: m, pw: pw, unit: unit, grouped: grouped, half: ch.bars ? unit / 2 : 0, series: series, many: many };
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
      series.forEach(function (se) {
        var n = s[se.k] || 0;
        if (!n) return;
        // At least 2px, so one error shows beside a hundred logins.
        var tall = Math.max(y(0) - y(n), 2), from = se.down ? y(0) : base - tall;
        if (!se.down) base -= tall;
        out.push("<rect class=\"bar\" x=\"" + left.toFixed(1) + "\" y=\"" + from.toFixed(1) + "\" width=\"" + width.toFixed(1) + "\" height=\"" + tall.toFixed(1) + "\" fill=\"" + color(se.c) + "\"/>");
      });
    });
    else series.slice().reverse().forEach(function (se) {
      var c = color(se.c), path = "", areaPath = "", dots = "", run = [];
      function flush() {
        if (!run.length) return;
        // A point with a gap on each side has no line to be on.
        if (run.length === 1) dots += "<rect class=\"dot\" x=\"" + (run[0][0] - 2).toFixed(1) + "\" y=\"" + (run[0][1] - 2).toFixed(1) + "\" width=\"4\" height=\"4\" fill=\"" + c + "\"/>";
        path += run.map(function (p, i) { return (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1); }).join("");
        if (ch.area && !many && se === series[0]) areaPath += "M" + run[0][0].toFixed(1) + " " + y(0) + run.map(function (p) { return "L" + p[0].toFixed(1) + " " + p[1].toFixed(1); }).join("") + "L" + run[run.length - 1][0].toFixed(1) + " " + y(0) + "Z";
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
    ch.legend.innerHTML = series.map(function (se) {
      var value = !now || (!ch.bars && now[se.k] === undefined) ? "–" : ch.fmt(ch.bars ? list.reduce(function (n, s) { return n + (s[se.k] || 0); }, 0) : now[se.k] || 0);
      return "<span><span class=\"key\" style=\"background:var(" + se.c + ")\"></span>" + (series.length > 1 ? esc(se.label) + " " : "") + "<b>" + value + "</b></span>";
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
    var rows = geo.series.map(function (se) {
      var c = color(se.c);
      if (!ch.bars && s[se.k] !== undefined) parts.push("<rect x=\"" + (xx - 3.5) + "\" y=\"" + (geo.y(s[se.k] || 0) - 3.5) + "\" width=\"7\" height=\"7\" fill=\"" + c + "\" stroke=\"" + sheet + "\" stroke-width=\"1.5\"/>");
      return "<div class=\"r\"><span class=\"sw\" style=\"background:" + c + "\"></span>" + esc(se.label) + "<b>" + (!ch.bars && s[se.k] === undefined ? "–" : ch.fmt(s[se.k] || 0)) + "</b></div>";
    });
    g.innerHTML = parts.join("");
    var kind = ch.bars ? "total" : ch.most || ch.named ? "most" : "mean", secs = geo.unit < MINUTE, newest = s === list[list.length - 1];
    var when;
    if (!ch.bars && !geo.grouped && secs) when = clock(s.at, true);
    else {
      // The span the point covers: a line's newest is the unit up to now, a bar's is still filling.
      if (geo.grouped && newest) when = "Last " + (geo.unit >= HOUR ? geo.unit / HOUR + " h" : secs ? geo.unit / 1000 + " s" : geo.unit / MINUTE + " min");
      else if (geo.unit === DAY) when = day(s.at);
      else when = clock(s.at, secs) + "\u2013" + (newest ? "now" : clock(s.at + geo.unit, secs));
      if (!ch.named || geo.many) when += " (" + kind + ")";
    }
    ch.tip.innerHTML = "<div class=\"t\">" + when + "</div>" + rows.join("");
    ch.tip.style.display = "block";
    var tw = ch.tip.offsetWidth, left = xx + 12;
    if (left + tw > ch.plot.clientWidth) left = xx - 12 - tw;
    ch.tip.style.left = Math.max(0, left) + "px";
  }

  function drawCharts() { if (activeTab !== "overview") return; CHARTS.forEach(draw); }

  // The side and the tables.
  function set(id, text) { document.getElementById(id).textContent = text; }
  // A server's samples of the last 10 minutes; another's may have a gap in them.
  function lately(st) {
    var now = state.recent[state.recent.length - 1];
    return st.recent.filter(function (s) { return s.at > now.at - RECENT * state.step; });
  }
  function sumOf(list, f) { return list.reduce(function (n, x) { return n + (f(x) || 0); }, 0); }
  // A mean in which each x counts f(x) for w(x); undefined if none counts.
  function weighed(list, f, w) {
    list = list.filter(function (x) { return f(x) !== undefined; });
    var n = sumOf(list, w);
    return n ? sumOf(list, function (x) { return f(x) * (w(x) || 0); }) / n : undefined;
  }
  function one() { return 1; }
  function pinged(s) { return s.pinged === undefined ? 1 : s.pinged; }
  // One server's figures, now and over the last 10 minutes.
  function figuresOf(st) {
    var list = lately(st), s = list[list.length - 1];
    if (!s) return null;
    function mean(k) { return weighed(list, function (x) { return x[k]; }, one); }
    return {
      list: list, hunters: s.ownHunters, conns: s.connections, refused: sumOf(list, function (x) { return x.refused; }),
      ping: s.ping, pinged: pinged(s), pingMean: weighed(list, function (x) { return x.ping; }, pinged),
      logins: total(st, "logins", HOUR), logouts: total(st, "logouts", HOUR), errors: total(st, "errors", DAY),
      cpu: s.cpu, cpuMean: mean("cpu"), rss: s.rss,
      lag: s.lag || 0, lagWorst: Math.max.apply(null, list.map(function (x) { return x.lag || 0; })),
      lagP99: s.lagP99, lagP99Mean: mean("lagP99"), lagMean: s.lagMean, lagUsual: mean("lagMean"),
      inn: s.bytesIn, innMean: mean("bytesIn"), out: s.bytesOut, outMean: mean("bytesOut"), pdp: s.pdpIn, pdpMean: mean("pdpIn")
    };
  }
  // All of them: added up; for what a mean would hide, the worst; and what players feel, by player.
  function together(all) {
    var list = [].concat.apply([], all.map(function (f) { return f.list; })), out = { list: list };
    ["hunters", "conns", "refused", "logins", "logouts", "errors", "rss", "inn", "innMean", "out", "outMean", "pdp", "pdpMean"].forEach(function (k) { out[k] = sumOf(all, function (f) { return f[k]; }); });
    ["cpu", "cpuMean", "lag", "lagWorst"].forEach(function (k) { out[k] = Math.max.apply(null, all.map(function (f) { return f[k]; })); });
    ["lagP99", "lagP99Mean"].forEach(function (k) {
      var known = all.map(function (f) { return f[k]; }).filter(function (n) { return n !== undefined; });
      out[k] = known.length ? Math.max.apply(null, known) : undefined;
    });
    out.ping = weighed(all, function (f) { return f.ping; }, function (f) { return f.pinged; });
    out.pingMean = weighed(list, function (s) { return s.ping; }, pinged);
    var on = function (f) { return f.hunters; }, onThen = function (s) { return s.ownHunters; };
    out.lagMean = weighed(all, function (f) { return f.lagMean; }, sumOf(all, on) ? on : one);
    out.lagUsual = weighed(list, function (s) { return s.lagMean; }, sumOf(list, onThen) ? onThen : one);
    return out;
  }
  function or(n, fmt) { return n === undefined ? "\u2013" : fmt(n); }
  // The different players over each of unique.ts's PERIODS; the server counts them, as a player of several days or servers is one.
  var UNIQUE = "Different players by MAC address, over whole UTC days, today so far included. All counts one who was on several servers once. A dash: a server hasn't said yet, or can't of a day in it: over 1,000 players (made-up addresses), or its file is unreadable";
  function uniqueOf(k) { return function (f) { return f.unique && f.unique[k] !== null ? int(f.unique[k]) : "\u2013"; }; }
  // How many of a week's new players came back the week after, on all the servers together.
  var RETURNING = "How many of the players who first joined 8 to 14 days ago have played again in the last 7 days, not counting today. Players are told apart by MAC address, and are new if they weren't on earlier in the 30 days kept. Only counted for all servers together. A dash: nobody new joined, a server has under 3 weeks of records, or one, even since taken away, can't say who was on";
  function returned(f) { return f.returning && f.returning.came ? pct(f.returning.back / f.returning.came) : "\u2013"; }
  // The rows: their name, what they are (about), the figure now (value), what's under it only when there's
  // something to say (note), and whether that's bad. k: the sample's field its line is of, shown by fmt, and how
  // All has it (all), and what fold makes of it (of); in its tip too are the figures around it (tip). more: shown only when asked for.
  var AVG = "Average, 10 min";
  var ROWS = [
    { name: "Hunters", about: "Logged in now", value: function (f) { return int(f.hunters); }, k: "ownHunters", of: "most", fmt: int, all: "own" },
    { name: "Unique players, today", about: UNIQUE, value: uniqueOf(0) },
    { name: "Unique players, 7 days", about: UNIQUE, value: uniqueOf(1), more: true },
    { name: "Unique players, 30 days", about: UNIQUE, value: uniqueOf(2) },
    { name: "Returning players", about: RETURNING, value: returned, note: function (f) { return f.returning && f.returning.came ? int(f.returning.back) + " of " + int(f.returning.came) : ""; } },
    { name: "Average ping", about: "Each hunter's round trip to their own server, the lowest of the last few minutes. All counts each hunter once, not each server", value: function (f) { return or(f.ping, ms); }, k: "ping", of: "mean", fmt: ms, all: "ping", tip: function (f) { return [[AVG, or(f.pingMean, ms)]]; } },
    { name: "Connections", about: "Open now", value: function (f) { return int(f.conns); }, note: function (f) { return f.refused ? int(f.refused) + " refused" : ""; }, k: "connections", of: "most", fmt: int, all: "sum", more: true },
    { name: "Logins, 1 hour", about: "In the last hour. The line is of each half hour's", value: function (f) { return int(f.logins); }, k: "logins", of: "total", fmt: int, all: "sum", tip: function (f) { return [["Logouts, 1 hour", int(f.logouts)]]; } },
    { name: "Errors, 24 hours", about: "Caught in the last 24 hours", value: function (f) { return int(f.errors); }, bad: function (f) { return f.errors > 0; } },
    { name: "CPU", about: "Share of one core. All is the highest", value: function (f) { return pct(f.cpu); }, k: "cpu", of: "mean", fmt: pct, all: "max", tip: function (f) { return [[AVG, pct(f.cpuMean)]]; } },
    { name: "Memory", about: "Resident", value: function (f) { return bytes(f.rss); }, k: "rss", of: "most", fmt: bytes, all: "sum", more: true },
    { name: "Delay, worst", about: "Event loop: the longest a packet waited to be read, in the last second. All is the highest", value: function (f) { return ms(f.lag); }, k: "lag", of: "most", fmt: ms, all: "max", tip: function (f) { return [["Highest, 10 min", ms(f.lagWorst)]]; }, more: true },
    { name: "Delay, 99%", about: "Event loop: a packet waited no longer than this to be read 99% of the time, over the last minute. All is the highest", value: function (f) { return or(f.lagP99, ms); }, k: "lagP99", of: "mean", fmt: ms, all: "max", tip: function (f) { return [[AVG, or(f.lagP99Mean, ms)]]; } },
    { name: "Delay, average", about: "Event loop: how long a packet waits to be read. All is by hunter", value: function (f) { return or(f.lagMean, ms); }, k: "lagMean", of: "mean", fmt: ms, all: "hunter", tip: function (f) { return [[AVG, or(f.lagUsual, ms)]]; }, more: true },
    { name: "Traffic in", about: "Bytes a second", value: function (f) { return rate(f.inn); }, k: "bytesIn", of: "mean", fmt: rate, all: "sum", tip: function (f) { return [[AVG, rate(f.innMean)]]; } },
    { name: "Traffic out", about: "Bytes a second", value: function (f) { return rate(f.out); }, k: "bytesOut", of: "mean", fmt: rate, all: "sum", tip: function (f) { return [[AVG, rate(f.outMean)]]; } },
    { name: "Datagrams in", about: "PDP, a second", value: function (f) { return int(f.pdp); }, k: "pdpIn", of: "mean", fmt: int, all: "sum", tip: function (f) { return [[AVG, int(f.pdpMean)]]; }, more: true }
  ];
  // A row with something to say is there unasked.
  function rowsShown(columns) {
    return ROWS.filter(function (r) { return state.more || !r.more || (r.note && columns.some(function (c) { return r.note(c.f); })); });
  }

  // The lines under the figures: the last 24 hours by the half hour, back from the last whole minute.
  var SLOT = 30 * MINUTE, SLOTS = 48;
  function slotsEnd() { return minuteOf(state.recent[state.recent.length - 1].at) * MINUTE; }
  // Since when a server is known, for the lines from start. An hour's stamp can be from before the server's first
  // minute, so an hour tells only if all of it is before start.
  function knownSince(st, start) {
    if (st.hours.length && st.hours[0].at + HOUR <= start) return st.hours[0].at;
    return st.minutes.length ? st.minutes[0].at : Infinity;
  }
  // A server's half hours, folded again only when a minute ends. One without nearly all its minutes is a gap: its
  // logins would be a false dip.
  function slotsOf(st, end) {
    var was = st.slots, n = st.minutes.length, newest = n ? st.minutes[n - 1].at : 0;
    if (was && was.of === st.minutes && was.end === end && was.newest === newest) return was.list;
    var parts = [], start = end - SLOTS * SLOT;
    for (var i = 0; i < SLOTS; i++) parts.push([]);
    st.minutes.forEach(function (m) { var part = parts[Math.floor((m.at - start) / SLOT)]; if (part) part.push(m); });
    var list = parts.map(function (part) {
      if (part.length * MINUTE < SLOT * 0.9) return null;
      var f = fold(part);
      f.minutes = part;
      return f;
    });
    st.slots = { of: st.minutes, end: end, newest: newest, list: list };
    return list;
  }
  // All of them in one half hour, as together() has them now. partial: one that was known by then isn't there, so
  // a total would be a false dip.
  function allIn(r, own, list, partial) {
    if (partial && (r.all === "own" || r.all === "sum")) return undefined;
    if (r.all === "own") return own ? own.hunters : undefined;
    list = list.filter(function (s) { return s && s[r.k] !== undefined; });
    if (!list.length) return undefined;
    var of = function (s) { return s[r.k]; }, on = function (s) { return s.ownHunters; };
    if (r.all === "sum" && r.of === "most") {
      // The most at one time: each server's own most may be of different minutes.
      var totals = {};
      list.forEach(function (s) { s.minutes.forEach(function (m) { totals[m.at] = (totals[m.at] || 0) + m[r.k]; }); });
      return Math.max.apply(null, Object.keys(totals).map(function (at) { return totals[at]; }));
    }
    if (r.all === "sum") return sumOf(list, of);
    if (r.all === "max") return Math.max.apply(null, list.map(of));
    return weighed(list, of, r.all === "ping" ? pinged : sumOf(list, on) ? on : one);
  }
  // One line, from 0 to the row's highest, so a row's lines compare.
  function spark(values, top, c) {
    var path = "", area = "", run = [];
    function flush() {
      if (!run.length) return;
      path += "M" + run.join("L") + (run.length === 1 ? "h.01" : "");
      area += "M" + run[0].split(" ")[0] + " 16L" + run.join("L") + "L" + run[run.length - 1].split(" ")[0] + " 16Z";
      run = [];
    }
    values.forEach(function (v, i) {
      if (v === undefined) flush();
      else run.push(i + " " + (15 - (top ? v / top : 0) * 14).toFixed(1));
    });
    flush();
    return "<span class=\"spark\" aria-hidden=\"true\">" + (path ? "<svg viewBox=\"0 0 " + (SLOTS - 1) + " 16\" preserveAspectRatio=\"none\" style=\"color:var(" + c + ")\"><path class=\"area\" d=\"" + area + "\"/><path class=\"line\" d=\"" + path + "\"/></svg>" : "") + "</span>";
  }

  // The time on a server's clock, with the day where it isn't the viewer's.
  var zones = {};
  function zoneFormat(zone, options) {
    var key = zone + Object.keys(options)[0];
    options.timeZone = zone;
    return zones[key] || (zones[key] = new Intl.DateTimeFormat("en-GB", options));
  }
  function timeAt(zone, t) {
    if (!zone) return "";
    var d = new Date(t), there;
    // The server knows the zone; an older browser may not.
    try { there = zoneFormat(zone, { weekday: "short" }).format(d); } catch (e) { return ""; }
    return (there === d.toLocaleDateString("en-GB", { weekday: "short" }) ? "" : there + " ") + zoneFormat(zone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  }
  // What's wrong with a server's link, for its column's head.
  function standing(v) {
    if (v.self) return null;
    if (!v.connected) return ["bad", "no link"];
    if (v.older) return ["warn", "older release"];
    if (!v.fresh) return ["warn", "no figures"];
    return null;
  }
  function drawFigures() {
    var all = servers(), many = all.length > 1;
    // Hunters on a server that says nothing of itself are known all the same, while it's linked.
    var on = {}, clients = state.live ? state.live.clients : {};
    Object.keys(clients).forEach(function (mac) { var c = clients[mac]; if (c.server !== undefined && c.name !== undefined) on[c.server] = (on[c.server] || 0) + 1; });
    var unique = (state.live && state.live.unique) || { servers: {} };
    var columns = all.map(function (v) {
      var f = v.fresh ? figuresOf(storeOf(v)) : null;
      if (f) f.unique = unique.servers[v.id];
      if (f && !many) f.returning = unique.returning;
      return { v: v, f: f, hunters: f ? f.hunters : v.connected ? on[v.id] || 0 : undefined };
    });
    var told = columns.filter(function (c) { return c.f; });
    var sum = many && told.length ? together(told.map(function (c) { return c.f; })) : null;
    if (sum) { sum.hunters = state.recent[state.recent.length - 1].hunters; sum.unique = unique.all; sum.returning = unique.returning; }
    var end = slotsEnd();
    columns.forEach(function (c) { c.name = c.v.short; c.color = many ? serverColor(c.v.id) : "--color-gem-cyan"; c.slots = slotsOf(storeOf(c.v), end); });
    var shown = sum ? [{ f: sum, name: "All", color: "--color-gem-white", all: true }].concat(columns) : columns, own = slotsOf(state, end);
    var rows = rowsShown(told), start = end - SLOTS * SLOT;
    // One with nothing in all the 24 hours makes no dip in them.
    var there = columns.filter(function (c) { c.since = knownSince(storeOf(c.v), start); return c.slots.some(Boolean); });
    var partial = own.map(function (_, i) { return there.some(function (c) { return !c.slots[i] && c.since <= start + i * SLOT; }); });
    var lines = rows.map(function (r) {
      return r.k && shown.map(function (c) {
        var values = [];
        for (var i = 0; i < SLOTS; i++) values.push(c.all ? allIn(r, own[i], columns.map(function (o) { return o.slots[i]; }), partial[i]) : c.slots[i] ? c.slots[i][r.k] : undefined);
        return values;
      });
    });
    state.figures = { rows: rows, columns: shown, lines: lines, end: end };
    var now = Date.now();
    var head = many ? "<thead><tr><th><span class=\"sub\">Lines: 24 hours</span></th>" + (sum ? "<th title=\"Every server that says how it is\">All" + (told.length < all.length ? "<span class=\"sub warn\">" + told.length + " of " + all.length + "</span>" : "") + "</th>" : "") +
      all.map(function (v) {
        var st = standing(v), time = timeAt(v.zone, now);
        var more = v.name + (v.rttMs === undefined ? "" : ", " + int(v.rttMs) + " ms away") + (v.release ? ", release " + v.release.slice(0, 7) : "") + (v.startedAt ? ", up " + duration(now - v.startedAt) : "");
        return "<th title=\"" + esc(more) + "\">" + serverTag({ id: v.id, short: v.short, name: more }) + (time ? "<span class=\"sub\">" + esc(time) + "</span>" : "") + (st ? "<span class=\"sub " + st[0] + "\">" + esc(st[1]) + "</span>" : "") + "</th>";
      }).join("") + "</tr></thead>" : "";
    document.getElementById("figures").innerHTML = "<table class=\"figures\">" + head + "<tbody>" + rows.map(function (r, i) {
      var top = r.k ? Math.max.apply(null, [].concat.apply([0], lines[i]).filter(function (n) { return n !== undefined; })) : 0;
      return "<tr><td data-cell=\"" + i + "\" aria-description=\"" + esc(r.about) + "\">" + r.name + "</td>" + shown.map(function (c, j) {
        var value = c.f ? r.value(c.f) : r === ROWS[0] && c.hunters !== undefined ? int(c.hunters) : "\u2013";
        // Nothing to see is dimmed, so what there is stands out.
        var kind = c.f && r.bad && r.bad(c.f) ? "bad" : /^(\u2013|0(\.0)?( .*|%)?)$/.test(value) ? "gone" : "";
        var note = c.f && r.note ? r.note(c.f) : "";
        // The tip needs a pointer; this is for a screen reader.
        var around = c.f && r.tip ? r.tip(c.f).map(function (x) { return x.join(" "); }).join(", ") : "";
        return "<td data-cell=\"" + i + ":" + j + "\"" + (kind ? " class=\"" + kind + "\"" : "") + ">" + esc(value) + (note ? "<span class=\"sub\">" + esc(note) + "</span>" : "") + (around ? "<span class=\"unseen\">" + esc(around) + "</span>" : "") + (r.k ? spark(lines[i][j], top, c.color) : "") + "</td>";
      }).join("") + "</tr>";
    }).join("") + "</tbody></table>";
    if (state.cell) showCell();
  }

  // The tip of the figure or name under the pointer: the half hour it's at, and the figures around it.
  function showCell() {
    var tip = document.getElementById("figure-tip"), at = state.cell, figures = state.figures;
    var td = at && document.getElementById("figures").querySelector("[data-cell=\"" + at.cell + "\"]");
    if (!td || !figures) { tip.style.display = "none"; return; }
    var ids = at.cell.split(":"), r = figures.rows[+ids[0]], c = figures.columns[+ids[1]], html;
    if (!c || !r.k) html = "<div class=\"about-row\">" + esc(r.about) + ".</div>";
    else {
      var values = figures.lines[+ids[0]][+ids[1]], box = td.querySelector(".spark"), rect = box.getBoundingClientRect();
      var i = Math.max(0, Math.min(SLOTS - 1, Math.round((at.x - rect.left) / rect.width * (SLOTS - 1)))), from = figures.end - (SLOTS - i) * SLOT;
      var known = values.filter(function (n) { return n !== undefined; });
      var line = function (name, text) { return "<div class=\"r\">" + esc(name) + "<b>" + esc(text) + "</b></div>"; };
      html = known.length ? "<div class=\"t\">" + esc(figures.columns.length > 1 ? c.name + ", " : "") + clock(from) + "\u2013" + clock(from + SLOT) + " (" + r.of + ")</div>" + line(r.name.replace(/, 1 hour$/, ""), or(values[i], r.fmt)) + line("Highest half hour", r.fmt(Math.max.apply(null, known))) : "";
      if (c.f && r.tip) html += r.tip(c.f).map(function (x) { return line(x[0], x[1]); }).join("");
      var mark = box.querySelector("i");
      if (known.length) {
        if (!mark) mark = box.appendChild(document.createElement("i"));
        mark.style.left = i / (SLOTS - 1) * 100 + "%";
      }
      if (!html) html = "<div class=\"about-row\">Nothing kept of the last 24 hours yet.</div>";
    }
    tip.innerHTML = html;
    tip.style.display = "block";
    // Measured with the whole window's room, not what's right of where it was.
    tip.style.left = tip.style.top = "0";
    var w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(4, at.x + 14 + w > innerWidth ? at.x - 14 - w : at.x + 14) + "px";
    tip.style.top = Math.max(4, at.y + 18 + h > innerHeight ? at.y - 14 - h : at.y + 18) + "px";
  }
  function unmark() { var i = document.getElementById("figures").querySelector(".spark i"); if (i) i.remove(); }
  document.getElementById("figures").addEventListener("mousemove", function (e) {
    var td = e.target.closest("[data-cell]");
    if (!td || !state.cell || state.cell.cell !== td.dataset.cell) unmark();
    state.cell = td ? { cell: td.dataset.cell, x: e.clientX, y: e.clientY } : null;
    showCell();
  });
  function closeCell() { if (state.cell) { unmark(); state.cell = null; showCell(); } }
  document.getElementById("figures").addEventListener("mouseleave", closeCell);
  // A tap has no mouseleave.
  addEventListener("scroll", closeCell, true);
  addEventListener("pointerdown", function (e) { if (!e.target.closest("#figures")) closeCell(); });
  // The rest of the rows, as the viewer last had it.
  function setMore(on) {
    state.more = on;
    var b = document.getElementById("more-figures");
    b.textContent = on ? "Fewer figures" : "More figures";
    b.setAttribute("aria-expanded", String(on));
  }
  try { setMore(localStorage.getItem("moreFigures") === "1"); } catch (e) { setMore(false); }
  document.getElementById("more-figures").addEventListener("click", function () {
    setMore(!state.more);
    try { localStorage.setItem("moreFigures", state.more ? "1" : "0"); } catch (e) { /* Private browsing: for now only. */ }
    if (state.recent.length) drawFigures(); else figuresConnecting();
  });

  // The links that are down, as warnings: not for the moment a deploy takes. And those between two other servers.
  var DOWN_MS = 5000;
  function drawLinks() {
    var links = (state.live && state.live.links) || [], self = me().id, page = document.getElementById("page-overview").classList;
    page.toggle("linked", several());
    page.toggle("many", servers().length > 2);
    document.getElementById("links").innerHTML = links.filter(function (l) { return !l.connected && !(l.downMs < DOWN_MS); }).map(function (l) {
      var a = serverOf(l.a), b = serverOf(l.b), mine = l.a === self || l.b === self, other = l.a === self ? b : a;
      return "<div class=\"alert crit on\"><strong>No link " + (mine ? "to " + esc(other.name) : "between " + esc(a.name) + " and " + esc(b.name)) + (l.downMs === undefined ? "" : " for " + duration(l.downMs)) + ".</strong> <span>" +
        "Hunters on one don't see those on the other" + (mine ? ", and " + esc(other.short) + "'s aren't counted here" : "") + ".</span></div>";
    }).join("");
  }
  function drawPick() {
    // Drawn again only when it changes, so a press on a button isn't lost.
    var pick = document.getElementById("pick"), buttons = several() ? [["all", "All", "All servers"]].concat(servers().map(function (v) { return [String(v.id), v.short, v.name]; })) : [];
    var html = buttons.map(function (b) { return "<button type=\"button\" data-server=\"" + b[0] + "\" title=\"" + esc(b[2]) + "\" aria-pressed=\"" + (b[0] === state.pick) + "\">" + esc(b[1]) + "</button>"; }).join("");
    if (state.picks !== html) pick.innerHTML = state.picks = html;
  }
  function drawOverviewLinks() {
    var links = (state.live && state.live.links) || [];
    document.getElementById("far-links").innerHTML = links.map(function (l) {
      return "<span>" + esc(serverOf(l.a).short) + "\u2013" + esc(serverOf(l.b).short) + " " + (l.connected ? l.rttMs === undefined ? "linked" : int(l.rttMs) + " ms" : "<span class=\"bad\">no link</span>") + "</span>";
    }).join("");
    drawPick();
  }
  document.getElementById("pick").addEventListener("click", function (e) {
    var b = e.target.closest("button");
    if (!b) return;
    state.pick = b.dataset.server;
    drawPick(); drawCharts();
  });

  // The servers with errors in the last 10 minutes.
  function recentErrors() {
    return servers().map(function (v) {
      return { short: v.short, self: v.self, n: sumOf(lately(storeOf(v)), function (x) { return x.errors; }) };
    }).filter(function (x) { return x.n; });
  }

  // Only the tab in sight is drawn on each update; switching tabs draws it from the current state.
  function drawOverview() {
    var s = state.recent[state.recent.length - 1], live = state.live;
    if (s) {
      set("hunters", int(s.hunters));
      var peak = 0, peakMonth = 0;
      state.minutes.concat(state.recent).forEach(function (x) { if (x.hunters > peak) peak = x.hunters; });
      state.hours.forEach(function (x) { if (x.hunters > peakMonth) peakMonth = x.hunters; });
      peakMonth = Math.max(peak, peakMonth);
      var away = servers().filter(function (v) { return !v.connected; }).map(function (v) { return v.short; });
      set("peak", (away.length ? "Without " + away.join(" and ") + ": no link. " : "") + "Most at once: " + int(peak) + " in 24 h, " + int(peakMonth) + " in 30 days");
      set("t-village", int(s.village));
      set("t-halls", int(s.halls));
      drawFigures();
    }
    drawOverviewLinks();
    if (live) {
      set("t-halls-sub", live.halls.length === 1 ? "Halls, 1 open" : "Halls, " + live.halls.length + " open");
      set("t-training", int(live.groups.reduce(function (n, g) { return n + (inTraining(g.name.slice(g.name.indexOf("/") + 1)) ? g.members : 0); }, 0)));
    }
  }
  function drawHunters() {
    var live = state.live;
    if (!live) return;
    var groups = live.groups.slice().sort(function (a, b) { return b.members - a.members || (a.name < b.name ? -1 : 1); });
    set("places-count", groups.length ? groups.length + (groups.length === 1 ? " group" : " groups") : "");
    document.getElementById("places").innerHTML = groups.length ? "<table class=\"fixed\">" + placesHead() + "<tbody>" +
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
    var many = several();
    set("clients-count", !macs.length ? "" : many ? servers().map(function (v) {
      return v.short + " " + macs.filter(function (mac) { return v.self ? live.clients[mac].server === undefined : live.clients[mac].server === v.id; }).length;
    }).join(", ") : macs.length + (macs.length === 1 ? " player" : " players"));
    drawRows(document.getElementById("clients"), macs.length ? "<table class=\"fixed\">" + clientsHead(many) + "<tbody>" +
      macs.map(function (mac) {
        var c = live.clients[mac], p = prev[mac];
        // Only its own server knows a player's traffic, and that may not say.
        var known = c.server === undefined || c.heardAt !== undefined, on = c.server === undefined ? me() : serverOf(c.server);
        if (c.inRate !== undefined) p = null;
        var inRate = c.inRate !== undefined ? c.inRate : p ? Math.max(c.bytesIn - p.bytesIn, 0) / secs : 0, outRate = c.outRate !== undefined ? c.outRate : p ? Math.max(c.bytesOut - p.bytesOut, 0) / secs : 0;
        var logins = loginsOf(c), often = logins >= OFTEN;
        var more = "More about this hunter" + (often ? ": " + loginsText(logins) + " logins in the last hour" : "");
        return "<tr class=\"who" + (opened[mac] ? " open" : "") + "\" data-key=\"" + esc(mac) + "\" data-mac=\"" + esc(macText(mac)) + "\" title=\"Show this player's lines in the log\"><td>" + (c.name ? esc(c.name) : "<span class=\"sub\">(relay only)</span>") + character(c) + "<div class=\"id\"><span class=\"mono sub\">" + esc(macText(mac)) + "</span>" + flags(c, at) + "</div></td>" + (many ? "<td>" + serverTag(on) + "</td>" : "") + "<td>" +
          (c.group ? esc(place(c.group)) : "<span class=\"sub\">none</span>") + "</td><td>" + (c.since !== undefined ? duration(at - c.since) : "") + "</td>" +
          (known ? "<td class=\"n\">" + rate(inRate) + "<span class=\"sub\">" + bytes(c.bytesIn) + "</span></td><td class=\"n\">" + rate(outRate) + "<span class=\"sub\">" + bytes(c.bytesOut) + "</span></td>" :
            "<td class=\"n as\">\u2013</td><td class=\"n as\">\u2013</td>") +
          "<td class=\"n\">" + c.conns + "</td><td><button type=\"button\" class=\"more" + (often ? " warn" : "") + "\" data-more=\"" + esc(mac) + "\" aria-expanded=\"" + !!opened[mac] + "\" aria-label=\"" + more + "\" title=\"" + more + "\"></button></td></tr>" +
          (opened[mac] ? "<tr data-key=\"" + esc(mac) + "-rest\"><td class=\"rest\" colspan=\"" + (many ? 8 : 7) + "\">" + about(mac, c, at) + "</td></tr>" : "");
      }).join("") + "</tbody></table>" : "<div class=\"empty\">Nobody is online.</div>");
  }
  function render() {
    var s = state.recent[state.recent.length - 1], live = state.live;
    if (s) {
      var broke = recentErrors(), all = broke.reduce(function (n, x) { return n + x.n; }, 0), own = broke.filter(function (x) { return x.self; })[0];
      document.getElementById("errs").classList.toggle("on", all > 0);
      set("errs-title", (all === 1 ? "1 error in the last 10 minutes" : all + " errors in the last 10 minutes") +
        (several() ? ": " + broke.map(function (x) { return x.n + " on " + x.short; }).join(", ") : "") + ".");
      set("errs-text", "Each was a throw the server caught, and the player it came from was dropped. Their stacks are in " + (several() ? "that server's log." : "the log."));
      set("tab-log-n", own ? String(own.n) : "");
    }
    drawLinks();
    if (activeTab === "overview") drawOverview();
    retitle();
    if (state.startedAt) set("uptime", "up " + duration(Date.now() - state.startedAt));
    if (!live) return;
    var members = live.groups.reduce(function (n, g) { return n + g.members; }, 0);
    document.getElementById("dupes").classList.toggle("on", members > live.users);
    if (members > live.users) {
      set("dupes-text", members + " group places are held by " + live.users + " logged-in hunters. Two PPSSPPs share a MAC address (a copied config), so one replaces the other and nobody sees it" + (several() ? ", or one is moving from one server to another." : "."));
    }
    set("tab-hunters-n", String(Object.keys(live.clients).length));
    if (activeTab === "hunters") drawHunters();
  }

  // Draws a table over the one that's there, changing only what differs: a press, the keyboard's place and
  // selected text outlive the redraw each second. Its rows are told apart by their data-key.
  function drawRows(box, html) {
    var was = box.querySelector("tbody");
    if (!was) { box.innerHTML = html; return; }
    var made = document.createElement("template");
    made.innerHTML = html;
    var now = made.content.querySelector("tbody");
    // Nobody left, the skeleton, or other columns: all of it anew.
    function shell(body) { return body.parentNode.cloneNode(false).outerHTML + body.previousElementSibling.innerHTML; }
    if (!now || shell(was) !== shell(now)) { box.innerHTML = html; return; }
    var rows = {}, kept = {};
    Array.from(now.children).forEach(function (tr) { kept[tr.dataset.key] = true; });
    Array.from(was.children).forEach(function (tr) {
      if (kept[tr.dataset.key]) rows[tr.dataset.key] = tr;
      else tr.remove();
    });
    Array.from(now.children).forEach(function (tr, i) {
      var old = rows[tr.dataset.key], there = was.children[i] || null;
      if (!old) was.insertBefore(tr, there);
      else {
        if (old !== there) was.insertBefore(old, there);
        change(old, tr);
      }
    });
  }
  // Makes one node like another, as deep as they have the same shape.
  function change(was, now) {
    if (was.isEqualNode(now)) return;
    if (was.nodeName !== now.nodeName || was.childNodes.length !== now.childNodes.length) { was.replaceWith(now); return; }
    if (was.nodeType !== 1) { was.data = now.data; return; }
    Array.from(was.attributes).forEach(function (a) { if (!now.hasAttribute(a.name)) was.removeAttribute(a.name); });
    Array.from(now.attributes).forEach(function (a) { if (was.getAttribute(a.name) !== a.value) was.setAttribute(a.name, a.value); });
    var next = Array.from(now.childNodes);
    Array.from(was.childNodes).forEach(function (n, i) { change(n, next[i]); });
  }

  // The tab's title, so a background tab shows how things stand: errors in the last 10 minutes first, then who's on.
  function retitle() {
    var s = state.recent[state.recent.length - 1], parts = [];
    if (!state.on) parts.push(state.startedAt ? "Reconnecting" : "Connecting");
    else if (s) {
      if (servers().some(function (v) { return !v.connected && !(v.downMs < DOWN_MS); })) parts.push("No link");
      var errs = sumOf(recentErrors(), function (x) { return x.n; });
      if (errs) parts.push(errs === 1 ? "1 error" : int(errs) + " errors");
      parts.push(int(s.hunters) + " online" + (s.halls ? ", " + int(s.halls) + " in halls" : ""));
    }
    parts.push("Ad hoc server");
    document.title = parts.join(" \u00b7 ");
  }

  // What a key of a server's adds up to over the last span ms: the minutes', and the minute under way's seconds.
  function total(st, k, span) {
    var last = state.recent[state.recent.length - 1];
    if (!last) return 0;
    var from = last.at - span, n = 0;
    st.minutes.forEach(function (m) { if (m.at >= from) n += m[k] || 0; });
    currentMinute(st).forEach(function (x) { if (x.at >= from) n += x[k] || 0; });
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
    if (c.logins > 1) flag("crit", "Shared MAC", c.logins + " logins are open on this MAC: two PPSSPPs share it (a copied config), so only the newest is reachable, or they have just moved to another server, or an old login hasn't closed yet.");
    if (c.noRelay) flag("crit", "No relay", "In a group but no relay socket: PPSSPP's relay is off (Settings, Networking), or the relay port is blocked, so no ghost, hall or link packet reaches the server.");
    // Not known of a player on another server that doesn't say.
    if (c.heardAt !== undefined && at - c.heardAt > 30000) flag("warn", "Quiet " + Math.round((at - c.heardAt) / 1000) + " s", "Nothing heard from this player for " + duration(at - c.heardAt) + ": PPSSPP paused or frozen, or the connection is gone and the server hasn't been told.");
    return out.length ? "<span class=\"flags\">" + out.join("") + "</span>" : "";
  }

  // The rest of what's known of a player, shown on asking.
  var opened = {};
  // Logins an hour that mark a connection that keeps dropping, and how many the hub counts at most (hub.ts's LOGINS_KEPT).
  var OFTEN = 3, LOGINS_KEPT = 20;
  // Another server's player has only the logins here until it says; one with only relay sockets has none to go by.
  function loginsOf(c) { return c.logins && (c.server === undefined || c.heardAt !== undefined) ? c.loginsHour : undefined; }
  function loginsText(n) { return n === undefined ? "\u2013" : n + (n >= LOGINS_KEPT ? "+" : ""); }
  function about(mac, c, at) {
    var logins = loginsOf(c);
    function item(name, value, title, kind) { return "<div title=\"" + esc(title) + "\"><dt>" + name + "</dt><dd" + (kind ? " class=\"" + kind + "\"" : "") + ">" + esc(value) + "</dd></div>"; }
    return "<div class=\"about\">" + flags(c, at) + "<dl>" +
      (c.name ? item("Name", c.name, "Their PPSSPP nickname.") : "") +
      (c.character ? item("Hunter", c.character, "Their hunter's name in the game.") : "") +
      item("MAC", macText(mac), "The address their PPSSPP goes by.") +
      item("Logins in the last hour", loginsText(logins), "Many are a connection that keeps dropping (Wi-Fi, a phone sending PPSSPP to the background).", logins >= OFTEN ? "warn" : "") +
      item("Port offset", c.offset === undefined ? "\u2013" : c.offset, "What PPSSPP adds to its ports; the server translates between players whose offsets differ.") +
      item("Linked", c.hunter === undefined ? "\u2013" : c.hunter ? "Yes" : "No", "Whether they proved to be a linked hunter this session.") + "</dl></div>";
  }

  // The tables' headings and columns. The widths hold the longest of each: "Training School 24", "23h 59m", "999 KB/s".
  function cols(widths) { return "<colgroup><col>" + widths.map(function (w) { return "<col style=\"width:" + w + "rem\">"; }).join("") + "</colgroup>"; }
  function clientsHead(many) {
    return cols((many ? [7.6] : []).concat([20.6, 9.4, 10.4, 10.4, 7, 4])) + "<thead><tr><th>Name</th>" + (many ? "<th>Server</th>" : "") + "<th>Place</th><th>Online</th><th class=\"n\" title=\"Now, and in all\">In</th><th class=\"n\" title=\"Now, and in all\">Out</th><th class=\"n\" title=\"Connections open: logins and relay sockets\">Conns</th><th></th></tr></thead>";
  }
  function placesHead() { return cols([9.8, 8]) + "<thead><tr><th>Place</th><th>Game</th><th class=\"n\">Hunters</th></tr></thead>"; }

  function setLive(live, at) {
    state.prev = state.live; state.prevAt = state.liveAt;
    state.live = live; state.liveAt = at;
  }

  // The log: the stream's lines, or, while searching, the whole book's matches (/log) and the stream's after.
  var LOG_KEEP = 2000, MAC_COLONS = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i;
  var logState = { all: [], found: null, q: "", bad: false, asked: 0, queued: false };
  // What is in the log's DOM now, so new lines can be appended and old ones pruned in place.
  var logView = null;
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
  // Why a player's lines aren't here: they're on another server, and so is its log.
  function elsewhere() {
    var c = state.live && state.live.clients[logWords().join("")];
    if (!c || c.server === undefined) return "";
    var v = serverOf(c.server);
    return " This hunter is on " + v.short + " (" + v.name + "), and what happens there is in that server's log.";
  }
  function logLineEl(l) {
    var div = document.createElement("div");
    div.className = l.level;
    div.innerHTML = "<time>" + logTime(l.at) + "</time>" + esc(l.text);
    return div;
  }
  function rebuildLog(lines) {
    logEl.innerHTML = "";
    if (!lines.length) {
      logEl.innerHTML = "<div class=\"sub\">" + (logState.found ? "No line matches." + esc(elsewhere()) : "Nothing logged yet.") + "</div>";
      return;
    }
    for (var i = 0; i < lines.length; i++) logEl.appendChild(logLineEl(lines[i]));
  }
  function drawLog() {
    logState.queued = false;
    if (activeTab !== "log") return;
    if (!state.startedAt && !logState.found) {
      logEl.innerHTML = logSkeleton();
      logView = null;
      return;
    }
    var lines = logState.found || logState.all;
    var source = logState.found ? "found" : "all";
    var view = logView;
    var same = !!(view && view.source === source && view.q === logState.q && view.bad === logState.bad && view.list === lines && view.count > 0);
    var tail = -1;
    if (same) {
      for (var k = lines.length - 1; k >= 0; k--) if (lines[k] === view.last) { tail = k; break; }
      same = tail >= 0 && tail + 1 <= view.count;
    }
    if (!same) {
      rebuildLog(lines);
      logView = { source: source, q: logState.q, bad: logState.bad, list: lines, count: lines.length, last: lines.length ? lines[lines.length - 1] : null };
    } else {
      var drop = view.count - (tail + 1);
      for (var d = 0; d < drop; d++) { if (logEl.firstChild) logEl.removeChild(logEl.firstChild); }
      for (var a = tail + 1; a < lines.length; a++) logEl.appendChild(logLineEl(lines[a]));
      view.count = lines.length;
      view.last = lines[lines.length - 1] || null;
    }
    set("log-count", (several() ? me().short + "'s own log, " : "") + (logState.found ? lines.length + " found" : lines.length + " lines") + (logState.found && lines.length >= LOG_KEEP ? ", the newest shown" : ""));
    if (logFollow.checked) logEl.scrollTop = logEl.scrollHeight;
  }
  function queueLog() {
    if (activeTab !== "log") return;
    if (!logState.queued) { logState.queued = true; requestAnimationFrame(drawLog); }
  }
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
    var more = e.target.closest && e.target.closest(".more");
    if (more) {
      var mac = more.dataset.more;
      if (opened[mac]) delete opened[mac];
      else opened[mac] = true;
      render();
      return;
    }
    var who = e.target.closest && e.target.closest(".who");
    if (!who) return;
    logQ.value = who.dataset.mac;
    searchLog();
    location.hash = "log";
  });

  // The tabs: one page at a time, named in the address.
  var TABS = ["overview", "hunters", "log"];
  function show(name) {
    closeCell();
    if (TABS.indexOf(name) < 0) name = "overview";
    activeTab = name;
    TABS.forEach(function (t) {
      var tab = document.getElementById("tab-" + t);
      document.getElementById("page-" + t).hidden = t !== name;
      tab.setAttribute("aria-selected", String(t === name));
      tab.tabIndex = t === name ? 0 : -1;
    });
    if (name === "log") drawLog();
    if (name === "hunters") drawHunters();
    if (name === "overview") { drawOverview(); drawCharts(); }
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
  function otherStore(id) { return state.others[id] || (state.others[id] = { recent: [], minutes: [], hours: [] }); }
  var LISTS = ["recent", "minutes", "hours", "log"], coming = {};
  source.addEventListener("history", function (e) {
    var piece = JSON.parse(e.data);
    Object.keys(piece).forEach(function (k) { if (piece[k]) coming[k] = (coming[k] || []).concat(piece[k]); });
  });
  source.addEventListener("hello", function (e) {
    var h = JSON.parse(e.data);
    LISTS.forEach(function (k) { h[k] = coming[k] || []; });
    state.prev = null; state.live = null;
    setLive(h.live, Date.now());
    state.others = {};
    Object.keys(coming).forEach(function (k) {
      var of = /^(recent|minutes|hours):(\d+)$/.exec(k);
      if (of) { otherStore(of[2])[of[1]] = coming[k].map(withOwn); }
    });
    coming = {};
    state.step = h.everyMs || 1000; state.recent = h.recent.map(withOwn); state.minutes = h.minutes.map(withOwn); state.hours = h.hours.map(withOwn); state.startedAt = h.startedAt;
    logState.all = h.log.slice(-LOG_KEEP);
    if (logState.q || logState.bad) searchLog(); else queueLog();
    set("release", (several() ? me().short + ", " : "") + (h.release ? "release " + h.release.slice(0, 7) : ""));
    connected(true, "Live");
    render(); drawCharts();
  });
  source.addEventListener("sample", function (e) {
    var msg = JSON.parse(e.data);
    addSample(state, msg.sample);
    setLive(msg.live, msg.sample.at);
    render(); drawCharts();
  });
  // Another server's: drawn with this one's next.
  source.addEventListener("other", function (e) { var o = JSON.parse(e.data); addSample(otherStore(o.id), o.sample); });
  source.addEventListener("log", function (e) { addLine(JSON.parse(e.data)); });
  source.onerror = function () { coming = {}; connected(false, "Reconnecting"); };

  document.querySelectorAll("[data-range]").forEach(function (b) {
    b.addEventListener("click", function () {
      state.range = b.dataset.range;
      document.querySelectorAll("[data-range]").forEach(function (o) { o.setAttribute("aria-pressed", String(o === b)); });
      drawCharts();
    });
  });
  function figuresConnecting() {
    document.getElementById("figures").innerHTML = "<table class=\"figures\" aria-hidden=\"true\"><tbody>" + rowsShown([]).map(function (r) {
      return "<tr><td>" + r.name + "</td><td>" + skelBar("6rem") + (r.k ? "<span class=\"spark\"></span>" : "") + "</td></tr>";
    }).join("") + "</tbody></table>";
  }
  function renderConnecting() {
    figuresConnecting();
    var clientRows = ["10rem", "13rem", "8rem", "12rem", "9rem"].map(function (w, i) {
      var pw = ["11rem", "9rem", "13rem", "10rem", "11rem"][i];
      return "<tr><td>" + skelBar(w) + "<span class=\"mono sub\">" + skelBar("14rem") + "</span></td><td>" +
        skelBar(pw) + "</td><td>" + skelBar("5rem") + "</td><td class=\"n\">" + skelBar("6rem") +
        "<span class=\"sub\">" + skelBar("5rem") + "</span></td><td class=\"n\">" + skelBar("6rem") +
        "<span class=\"sub\">" + skelBar("5rem") + "</span></td><td class=\"n\">" + skelBar("2rem") + "</td><td></td></tr>";
    }).join("");
    document.getElementById("clients").innerHTML = "<table class=\"fixed\" aria-hidden=\"true\">" + clientsHead(false) + "<tbody>" + clientRows + "</tbody></table>";
    var placeRows = ["11rem", "13rem", "10rem", "12rem"].map(function (w) {
      return "<tr><td>" + skelBar(w) + "</td><td class=\"mono\">" + skelBar("8rem") + "</td><td class=\"n\">" + skelBar("2rem") + "</td></tr>";
    }).join("");
    document.getElementById("places").innerHTML = "<table class=\"fixed\" aria-hidden=\"true\">" + placesHead() + "<tbody>" + placeRows + "</tbody></table>";
    logEl.innerHTML = logSkeleton();
  }
  renderConnecting();
  // With no samples to draw them on, the servers' clocks go on.
  setInterval(function () { if (!state.on && activeTab === "overview" && state.recent.length) drawFigures(); }, 10000);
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
