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
 * enough: Overview (the figures and the charts), Hunters (the players, and
 * the picked one's file: dashboard/file.ts) and Log. The tab is kept in the address (#hunters, #log).
 * The page's title carries the errors of the last 10 minutes and who's
 * online, so a background tab shows how things stand.
 *
 * What the stream's hello says is in the page as it's served too, so while the history is on its way the
 * skeleton already has the servers' columns, legends and buttons, and nothing moves once it's in.
 *
 * Here is its markup and style; its script is TypeScript in dashboard/
 * (client.ts), inlined with the look (dashboard/script.ts), so the server
 * stays one file and the page asks for nothing else.
 */
import type { Hello } from "./dashboard/events.js";
import { SCRIPT } from "./dashboard/script.js";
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

/* Not seen before the script has drawn the skeleton: the page may come in pieces. */
html:not(.drawn) .page{visibility:hidden}
/* Skeleton loading: pixel bars matching the text line-height so connecting causes no layout shift.
   One with a text in it is as wide as that text, and wraps with what's around it as the text would. */
.skel,.skel-anim{animation:skel 1s ease-in-out infinite alternate}
.skel{display:inline-block;vertical-align:baseline;height:.72em;max-width:100%;background:rgb(255 255 255 / .12)}
.skel:not(:empty){display:inline;color:transparent;text-shadow:none;-webkit-user-select:none;user-select:none;background:linear-gradient(rgb(255 255 255 / .12) 0 0) center/100% .72em no-repeat}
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
#page-hunters{grid-template-columns:minmax(0,1fr) minmax(46rem,58rem)}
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
/* Each figure's row, a column a server, of widths that don't go by what's in them. */
.figures{--name:20.4rem;--column:7.6rem;table-layout:fixed;min-width:calc(var(--name) + var(--columns) * var(--column))}
.figures col:first-child{width:var(--name)}
.linked .top{flex:none;display:grid;grid-template-columns:auto minmax(0,1fr);gap:0 2.4rem;align-items:end;margin-bottom:.8rem}
.linked .top .hero{display:contents}
.linked .hero .label,.linked .peak{grid-column:1 / -1}
.linked .where{grid-column:2;grid-row:2;margin:0}
.linked .peak{grid-row:3}
.figures td,.figures th{padding:.35rem .6rem;letter-spacing:.02em;vertical-align:top;text-align:right}
.figures td:first-child,.figures th:first-child{padding-left:.4rem;text-align:left}
.figures th{color:#fff}
.figures th .sub,.figures td .sub{display:block;line-height:1.2}
.figures th .bad,.figures th .warn{white-space:normal}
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
/* The hunters keep their columns' widths whatever is in them: the first takes what's left. */
.fixed{table-layout:fixed}
.fixed td,.fixed th{overflow:hidden;text-overflow:ellipsis}
/* They hold the longest of each: "Training School 24", "23h 59m", "999 ms". */
col.server{width:7.6rem}
col.place{width:29rem}
col.online{width:9.4rem}
col.ping{width:8.6rem}
col.bars{width:4.6rem}
.who.picked td{background:rgb(255 255 255 / .1)}
.who .name{display:block;max-width:100%;padding:0;border:0;background:none;text-align:left;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
.who .name:focus-visible{outline:2px solid #fff;outline-offset:-2px}
.who .quest{display:block;overflow:hidden;text-overflow:ellipsis;line-height:1.3;font-size:var(--text-fine);color:var(--color-gem-orange)}
/* The game's signal bars. */
.signal{display:flex;align-items:flex-end;gap:.2rem;height:1.5rem}
.signal i{width:.5rem;height:33%;background:rgb(255 255 255 / .2)}
.signal i:nth-child(2){height:66%}
.signal i:nth-child(3){height:100%}
.signal .lit{background:currentColor}
.finder{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:.6rem 2.4rem;margin-bottom:.8rem}
.finder input{flex:0 1 30rem;min-width:0;margin-left:auto}
#trouble-n{font-weight:normal;color:var(--color-gem-yellow)}
#trouble-n:empty{display:none}
/* What's wrong with a player, after their MAC on a line of one height, so a flag that comes or goes moves nothing.
   Short of room, the MAC gives way first, then the flags; both are whole in their file. */
.id{display:flex;align-items:center;gap:.8rem;height:2rem}
.id .mono{flex:0 1000 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
.flags{display:flex;gap:.4rem;min-width:0}
.id .flag{min-width:0;overflow:hidden;text-overflow:ellipsis}
.flag{display:inline-block;padding:0 .5rem;border:1px solid currentColor;font-size:var(--text-fine);line-height:1.2;white-space:nowrap;cursor:help}
.flag.crit{color:var(--color-negative)}
.flag.warn{color:var(--color-gem-yellow)}
/* A hunter's file. */
#file .fill{padding:0 .4rem}
.who-top{display:flex;align-items:center;gap:1.2rem;margin-bottom:1.2rem}
.who-top>div{flex:1;min-width:0}
.who-top .name{font-size:var(--text-main);line-height:1.2;overflow-wrap:anywhere;color:var(--color-stat);text-shadow:var(--shadow)}
#file .alert{margin-bottom:1rem;font-size:var(--text-fine)}
.tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.8rem}
.tiles div{padding:.6rem 1rem;background:rgb(0 0 0 / .35);border:1px solid var(--color-line);font-size:var(--text-fine);letter-spacing:.04em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--dim);cursor:help}
.tiles b{display:block;font-weight:normal;font-size:var(--text-sub);line-height:1.3;color:#fff;font-variant-numeric:tabular-nums}
#file .warn b,#file b.warn,#file dd.warn{color:var(--color-gem-yellow)}
#file dl{display:flex;flex-wrap:wrap;gap:.4rem 2.4rem;margin:1.2rem 0 0;font-size:var(--text-fine)}
#file dl div{display:flex;gap:.8rem;min-width:0;cursor:help}
#file dt{color:var(--dim)}
#file dd{margin:0;min-width:0;overflow-wrap:anywhere}
#file h3{display:flex;align-items:baseline;gap:1rem;margin:2.2rem 0 1rem;padding-bottom:.3rem;border-bottom:1px solid var(--rule);font-size:var(--text-small);color:var(--color-warm)}
#file h3[title]{cursor:help}
#file h3 span{margin-left:auto;font-size:var(--text-fine);color:var(--dim)}
.without{margin-top:1.6rem}
.graph{position:relative;height:10rem;border-bottom:1px solid var(--color-hr)}
.graph.days{height:7rem}
.graph svg{display:block;width:100%;height:100%}
.graph path{fill:none;vector-effect:non-scaling-stroke;stroke-linejoin:round}
.graph .ping{stroke:var(--color-gem-cyan);stroke-width:2}
.graph .worst{stroke:var(--color-gem-cyan);stroke-width:1;stroke-opacity:.4}
.graph path.high{stroke:var(--color-gem-yellow);stroke-opacity:.5;stroke-dasharray:4 4}
.graph span.high{position:absolute;left:0;transform:translateY(-100%);font-size:var(--text-fine);letter-spacing:.04em;color:var(--color-gem-yellow);pointer-events:none;text-shadow:0 0 .3rem #000}
.graph rect{fill:transparent}
.graph .bar{fill:var(--color-gem-green)}
.graph .today .bar{fill:var(--color-gem-yellow)}
@media (hover:hover){.graph rect:hover{fill:rgb(255 255 255 / .12)}}
.ends{display:flex;justify-content:space-between;padding-top:.3rem;font-size:var(--text-fine);letter-spacing:.04em;color:var(--dim)}
.lines{font-size:var(--text-fine);letter-spacing:.02em}
.lines div{display:flex;gap:1.2rem;padding:.4rem 0;border-bottom:1px solid var(--rule)}
.lines time{flex:none;color:var(--dim)}
.lines span{min-width:0;overflow-wrap:anywhere}
.lines .warn span{color:var(--color-gem-yellow)}
.lines .error span{color:var(--color-negative)}
.head .link{margin-left:auto;padding:0;border:0;background:none;cursor:pointer;font-size:var(--text-fine);color:rgb(255 255 255 / .8);text-shadow:var(--shadow)}
.head .link:focus-visible{outline:2px solid #fff;outline-offset:2px}
@media (hover:hover){.head .link:hover{color:#fff}}

/* The log. */
.logbar{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:.6rem 1.4rem;margin-bottom:.8rem;font-size:var(--text-fine)}
.logbar input[type=search]{flex:0 1 48rem;min-width:0}
input[type=search]{padding:.5rem .9rem;border:1px solid var(--color-hr);background:rgb(0 0 0 / .5);font-size:var(--text-fine)}
input[type=search]::placeholder{color:rgb(255 255 255 / .4)}
input[type=search]:focus-visible{outline:2px solid var(--color-hr);outline-offset:0}
.logbar label{display:inline-flex;align-items:center;gap:.6rem;color:var(--dim);cursor:pointer}
.logbar input[type=checkbox]{accent-color:var(--color-accent);margin:0}
.log{padding:.6rem .8rem;background:rgb(0 0 0 / .5);border:1px solid var(--color-line);font-size:var(--text-fine);line-height:1.5;letter-spacing:.02em}
.log div{white-space:pre-wrap;overflow-wrap:anywhere;padding-left:.8rem;border-left:3px solid transparent;color:rgb(255 255 255 / .85)}
.log time{margin-right:.8rem;color:rgb(255 255 255 / .5)}
.log .warn{border-left-color:var(--color-gem-yellow)}
.log .error{border-left-color:var(--color-negative);color:var(--color-negative)}

/* Narrower screens: two charts across. */
@media (max-width:1499px){.charts{grid-template-columns:repeat(2,minmax(0,1fr))} #page-hunters{grid-template-columns:minmax(0,1fr) 50rem} col.place{width:21.6rem} .tiles div{padding-inline:.8rem;letter-spacing:0}}
/* A hunter's time online is in their file too. */
@media (min-width:1100px) and (max-width:1299px),(max-width:820px){.online{display:none}}
@media (min-width:1100px) and (max-width:1199px){#page-hunters{grid-template-columns:minmax(0,1fr) 42rem} #clients .bars,col.bars{display:none} .tiles{grid-template-columns:repeat(2,minmax(0,1fr))}}
/* Too small for a page to fit: its panels stack and the page scrolls. */
@media (max-width:1099px),(max-height:619px){
  body{height:auto;min-height:100vh;overflow:visible}
  #page-overview,#page-overview.linked,#page-overview.many,#page-hunters{grid-template-columns:minmax(0,1fr);grid-template-rows:none}
  .history{height:80rem}
  .hunters,.logs{height:80vh}
  .side .fill{overflow:auto visible}
}
@media (max-width:820px){
  .tabs{order:3;width:100%;margin-left:0}
  #clients .server,col.server{display:none}
}
@media (max-width:640px){
  body{padding:.6rem}
  /* The hourglass says it: the words would wrap the masthead. */
  .live.opening span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .ranges button::before{display:none}
  .tabs button{font-size:var(--text-sub)}
  .tabs{gap:.4rem 1.6rem}
  .charts,#page-overview.linked .charts{grid-template-columns:minmax(0,1fr)}
  .history{height:130rem}
  /* The number over its tiles, and room for three columns before the table scrolls sideways. */
  .linked .where{grid-column:1 / -1;grid-row:3;margin:.4rem 0}
  .linked .peak{grid-row:4}
  .figures{--name:9.4rem;--column:7.2rem}
  .figures td,.figures th{padding:.35rem .3rem;letter-spacing:0}
  .figures td .sub{font-size:1.2rem}
  .figures td:first-child{white-space:normal}
  /* The list keeps who, where and the ping; the rest is in the file under it. */
  #clients .bars,col.bars{display:none}
  #clients td,#clients th{padding-inline:.5rem;letter-spacing:0}
  #clients .place{white-space:normal}
  col.place{width:15rem}
  col.ping{width:6.4rem}
  .id{height:auto;flex-wrap:wrap;gap:.2rem .8rem}
  .finder .ranges{flex-wrap:wrap;gap:.4rem 1.4rem}
  .finder button{white-space:nowrap}
  .finder input{flex:1 1 100%}
  .tiles{grid-template-columns:repeat(2,minmax(0,1fr))}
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
    <span class="live off opening" id="live"><i></i><span>Connecting</span></span>
    <span id="release"><span class="skel" style="width:13.5rem" aria-hidden="true"></span></span>
    <span id="uptime"><span class="skel" style="width:8.5rem" aria-hidden="true"></span></span>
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
      <div class="value" id="hunters"><span class="skel" aria-hidden="true">00</span></div>
      <div class="sub peak" id="peak"><span class="skel" aria-hidden="true">Most at once: 00 in 24 h, 00 in 30 days</span></div>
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
    <div class="finder">
      <div class="ranges" role="group" aria-label="Show">
        <button type="button" data-shown="all" aria-pressed="true">All</button>
        <button type="button" data-shown="village" aria-pressed="false">Village</button>
        <button type="button" data-shown="halls" aria-pressed="false">Halls</button>
        <button type="button" data-shown="quest" aria-pressed="false">On a quest</button>
        <button type="button" data-shown="trouble" aria-pressed="false">Trouble <b id="trouble-n"></b></button>
      </div>
      <input type="search" id="hunter-q" placeholder="Name, MAC or place" aria-label="Find a hunter">
    </div>
    <div class="fill" id="clients"></div>
  </section>
  <section class="panel" id="file" aria-label="Hunter file">
    <div class="head"><span class="icon" style="--icon:var(--sprite-note);--tint:var(--color-gem-slate)" aria-hidden="true"></span><h2>Hunter file</h2><button type="button" class="link" id="file-log" title="Their lines in this server's log, of its last 5,000">In the log</button></div>
    <div class="fill" id="file-body"><div id="file-now"></div><div id="file-past"></div></div>
  </section>
</main>

<main class="page" id="page-log" role="tabpanel" aria-labelledby="tab-log" hidden>
  <section class="panel logs" aria-label="Log">
    <div class="head"><span class="icon" style="--icon:var(--sprite-note);--tint:var(--color-gem-slate)" aria-hidden="true"></span><h2>Log</h2><span class="aside" id="log-count"><span class="skel" style="width:7rem" aria-hidden="true"></span></span></div>
    <div class="logbar">
      <input type="search" id="log-q" placeholder="Find words or a MAC" aria-label="Find in the log">
      <label><input type="checkbox" id="log-bad"> Warnings and errors only</label>
      <label><input type="checkbox" id="log-follow" checked> Follow</label>
    </div>
    <div class="fill log" id="log" aria-live="off"></div>
  </section>
</main>

<script type="application/json" id="first">null</script>
<script>
/*SCRIPT*/
</script>
</body>
</html>
`;

/** The page, in the sites' look and with its script. */
export const DASHBOARD_HTML = PAGE.replace("/*LOOK*/", () => LOOK).replace(
  "/*SCRIPT*/",
  () => SCRIPT,
);

/** The page with what the hello will say, for its skeleton. */
export function dashboardPage(first: Hello): string {
  // No "<", so a hunter's name can't end the element.
  const json = JSON.stringify(first).replace(/</g, "\\u003c");
  return DASHBOARD_HTML.replace('id="first">null<', () => `id="first">${json}<`);
}
