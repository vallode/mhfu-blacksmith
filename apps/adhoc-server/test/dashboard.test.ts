import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { DASHBOARD_HTML } from "../src/dashboard.js";
import { parseLine } from "../src/history.js";
import { LOOK, SPRITES, themeTokens, utilityImage } from "../src/look.js";
import { eventSender, sendHistory, startServer } from "../src/server.js";

test("the dashboard's script parses", () => {
  const script = /<script>([\s\S]*)<\/script>/.exec(DASHBOARD_HTML)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new Function(script));
});

test("the look reads the site's tokens, not those of blocks inside its @theme, and its frames", () => {
  const css =
    "a { --not: 0; } @theme static { --spacing: 0.4rem; @keyframes k { from { --nested: 0; } }" +
    " --color-stat:\n  #ffff50; } @utility card-frame-teal { border-style: solid;" +
    ' border-image-source: url("data:image/png;base64,AAAA"); }';
  assert.deepEqual(Object.fromEntries(themeTokens(css)), {
    "--spacing": "0.4rem",
    "--color-stat": "#ffff50",
  });
  assert.equal(utilityImage(css, "card-frame-teal"), "data:image/png;base64,AAAA");
  // card-frame isn't card-frame-teal.
  assert.throws(() => utilityImage(css, "card-frame"), /card-frame/);
  assert.throws(() => themeTokens("@theme { --spacing: 1px; }"), /no colour tokens/);
});

test("every token, frame and sprite the dashboard names is in its look", () => {
  const page = DASHBOARD_HTML.replace(LOOK, "");
  assert.notEqual(page, DASHBOARD_HTML);
  // The look's properties, and the page's own (in its style and style attributes).
  const defined = new Set([...DASHBOARD_HTML.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  // What the page names: in var(), and as strings its script puts in var().
  const used = new Set([
    ...[...page.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]),
    ...[...page.matchAll(/"(--[\w-]+)"/g)].map((m) => m[1]),
  ]);
  assert.ok(
    used.has("--sprite-whetstone") && used.has("--color-gem-cyan") && used.has("--sprite-note"),
  );
  for (const name of used) assert.ok(defined.has(name), `${name} isn't defined`);
  // And each sprite the look carries is one the page shows.
  for (const name of Object.keys(SPRITES)) assert.ok(used.has(`--sprite-${name}`), name);
  for (const name of Object.keys(SPRITES)) {
    assert.match(LOOK, new RegExp(`--sprite-${name}:url\\("data:(image|font)/`));
  }
  assert.match(LOOK, /^@font-face\{font-family:"BIZ UDGothic";[^}]*url\("data:font\/woff2;base64,/);
  assert.match(LOOK, /--image-card-frame-teal:url\("data:image\/png;base64,/);
});

/** The page's script run on a stand-in for the browser, with its stream's listeners to feed. */
function openPage() {
  const script = /<script>([\s\S]*)<\/script>/.exec(DASHBOARD_HTML)?.[1];
  assert.ok(script);

  type El = {
    id: string;
    className: string;
    textContent: string;
    hidden: boolean;
    tabIndex: number;
    clientWidth: number;
    clientHeight: number;
    offsetWidth: number;
    scrollTop: number;
    scrollHeight: number;
    checked: boolean;
    value: string;
    dataset: Record<string, string>;
    style: Record<string, string>;
    children: El[];
    lastChild: { textContent: string };
    classList: {
      add: (...c: string[]) => void;
      remove: (...c: string[]) => void;
      toggle: (c: string, force?: boolean) => void;
      has: (c: string) => boolean;
    };
    setAttribute: (k: string, v: string) => void;
    addEventListener: (name: string, fn: (e: unknown) => void) => void;
    on: Map<string, (e: unknown) => void>;
    appendChild: (c: El) => El;
    querySelector: (s: string) => El | null;
    getBoundingClientRect: () => { left: number };
    focus: () => void;
    _innerHTML: string;
    innerHTML: string;
  };

  const byId = new Map<string, El>();
  function makeEl(id = "", initialClass = "", initialHtml = ""): El {
    const classes = new Set(initialClass.split(/\s+/).filter(Boolean));
    const el: El = {
      id,
      get className() {
        return [...classes].join(" ");
      },
      set className(v: string) {
        classes.clear();
        for (const c of v.split(/\s+/).filter(Boolean)) classes.add(c);
      },
      textContent: "",
      hidden: false,
      tabIndex: 0,
      clientWidth: 320,
      clientHeight: 180,
      offsetWidth: 80,
      scrollTop: 0,
      scrollHeight: 100,
      checked: false,
      value: "",
      dataset: { range: "recent" },
      style: {},
      children: [],
      lastChild: { textContent: "" },
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        toggle: (c, force) => {
          if (force === undefined) {
            if (classes.has(c)) classes.delete(c);
            else classes.add(c);
          } else if (force) classes.add(c);
          else classes.delete(c);
        },
        has: (c) => classes.has(c),
      },
      setAttribute: () => {},
      on: new Map(),
      addEventListener: (name, fn) => void el.on.set(name, fn),
      appendChild: (c) => {
        el.children.push(c);
        return c;
      },
      querySelector: (sel) => {
        if (sel === ".hover") return null;
        const name = sel.replace(/^\./, "");
        return (
          el.children.find((c) => c.classList.has(name)) ??
          el.children.flatMap((c) => c.children).find((c) => c.classList.has(name)) ??
          null
        );
      },
      getBoundingClientRect: () => ({ left: 0 }),
      focus: () => {},
      _innerHTML: initialHtml,
      get innerHTML() {
        return el._innerHTML;
      },
      set innerHTML(v: string) {
        el._innerHTML = v;
        if (id === "charts" || v.includes('class="plot"')) {
          // Build the chart card sub-elements expected by CHARTS.forEach.
          const plot = makeEl("", "plot");
          plot.appendChild(makeEl("", "svg"));
          plot.appendChild(makeEl("", "tip"));
          el.children = [makeEl("", "title"), makeEl("", "legend"), plot];
        }
      },
    };
    if (id) byId.set(id, el);
    return el;
  }

  for (const m of DASHBOARD_HTML.matchAll(/<(\w+)[^>]*\bid="([^"]+)"([^>]*)>/g)) {
    const cls = /class="([^"]+)"/.exec(m[0])?.[1] ?? "";
    makeEl(m[2]!, cls, `<span class="skel"></span>`);
  }
  byId.get("log-follow")!.checked = true;

  const listeners = new Map<string, (e: { data: string }) => void>();
  let source!: { onerror?: () => void };

  const winListeners = new Map<string, () => void>();
  const context: Record<string, unknown> = {
    window: {},
    document: {
      documentElement: {},
      title: "",
      getElementById: (id: string) => byId.get(id) ?? makeEl(id),
      createElement: () => makeEl(),
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    getComputedStyle: () => ({ getPropertyValue: () => "#ffffff" }),
    location: { hash: "#log" },
    addEventListener: (name: string, fn: () => void) => winListeners.set(name, fn),
    requestAnimationFrame: (fn: () => void) => fn(),
    setTimeout,
    clearTimeout,
    EventSource: function () {
      const es = {
        addEventListener: (name: string, fn: (e: { data: string }) => void) => {
          listeners.set(name, fn);
        },
        onerror: undefined as (() => void) | undefined,
      };
      source = es;
      return es;
    },
  };
  vm.runInNewContext(script, context);
  return { byId, listeners, winListeners, context, source };
}

test("connecting skeletons fill every dynamic slot before data arrives and clear on hello", () => {
  for (const id of [
    "tab-hunters-n",
    "release",
    "uptime",
    "hunters",
    "peak",
    "t-village",
    "t-halls",
    "t-training",
    "figures",
    "clients-count",
    "places-count",
    "log-count",
  ]) {
    assert.match(
      DASHBOARD_HTML,
      new RegExp(`id="${id}"[^>]*><span class="skel"`),
      `#${id} should start with a skeleton placeholder`,
    );
  }

  const { byId, listeners, winListeners, context, source } = openPage();

  // Connecting on #log preserves the log skeleton rather than "Nothing logged yet."
  assert.match(byId.get("log")!.innerHTML, /class="skel"/);
  // Switching to #overview while still connecting draws skeleton charts and legends.
  (context.location as { hash: string }).hash = "#overview";
  winListeners.get("hashchange")!();
  const charts = byId.get("charts")!;
  assert.equal(charts.children.length, 6);
  for (const card of charts.children) {
    const plot = card.querySelector(".plot")!;
    assert.equal(plot.classList.has("loading"), true);
    assert.match(plot.querySelector(".svg")!.innerHTML, /class="skel-anim"/);
    assert.match(card.querySelector(".legend")!.innerHTML, /class="skel"/);
  }
  assert.match(byId.get("clients")!.innerHTML, /<table[^>]*>[\s\S]*class="skel"/);
  assert.match(byId.get("places")!.innerHTML, /<table[^>]*>[\s\S]*class="skel"/);

  // First hello event clears skeletons and populates live views.
  const now = Date.now();
  const sample = {
    at: now,
    hunters: 3,
    village: 2,
    halls: 1,
    connections: 4,
    msgsIn: 10,
    bytesIn: 512,
    bytesOut: 1024,
    pdpIn: 2,
    refused: 0,
    cpu: 0.12,
    rss: 5e7,
    lag: 3,
    lagMean: 0.4,
    lagP99: 1.2,
    ping: 120,
    errors: 0,
    logins: 1,
    logouts: 0,
  };
  // Its history comes first, in pieces; nothing shows until the hello.
  const history = (piece: unknown) => listeners.get("history")!({ data: JSON.stringify(piece) });
  // Pieces of a stream that broke off are dropped, not added to the next one's.
  history({ recent: [{ ...sample, at: now - 5000, logins: 50 }] });
  source.onerror!();
  // The older sample is from before the mean delay was kept.
  history({
    recent: [
      { ...sample, at: now - 60_000, logins: 0, lagMean: undefined, lagP99: undefined, ping: 60 },
    ],
  });
  history({
    recent: [
      {
        ...sample,
        at: now - 30_000,
        logins: 0,
        lagMean: undefined,
        lagP99: undefined,
        ping: undefined,
      },
    ],
  });
  history({ recent: [sample] });
  history({ log: [{ at: now, level: "info", text: "booted" }] });
  assert.match(byId.get("log")!.innerHTML, /class="skel"/);
  listeners.get("hello")!({
    data: JSON.stringify({
      release: "abc1234",
      startedAt: now - 60_000,
      everyMs: 1000,
      recent: [],
      minutes: [],
      hours: [],
      live: {
        users: 1,
        halls: ["ULUS10391/MHP2Q000"],
        groups: [
          { name: "ULUS10391/MHP2Q000", members: 1 },
          { name: "WHST00002/MHP2A000", members: 2 },
          { name: "WHST00001/MHP2A023", members: 1 },
          { name: "WHST00001/MHP2A024", members: 4 }, // past the last training room
        ],
        clients: {
          "0200000000aa": {
            name: "Aly",
            group: "MHP2Q000",
            since: now - 10_000,
            bytesIn: 100,
            bytesOut: 200,
            conns: 1,
            logins: 1,
            loginsHour: 1,
            heardAt: now,
          },
          "0200000000bb": {
            name: "PPSSPP",
            character: "<Ellis>",
            conns: 1,
            logins: 1,
            loginsHour: 1,
            heardAt: now,
          },
          "0200000000cc": {
            name: "Bo",
            character: "Bo",
            conns: 1,
            logins: 1,
            loginsHour: 1,
            heardAt: now,
          },
        },
      },
      log: [],
    }),
  });

  assert.equal(byId.get("hunters")!.textContent, "3");
  assert.match(byId.get("peak")!.textContent, /Most at once:/);
  assert.equal(byId.get("tab-hunters-n")!.textContent, "3");
  assert.equal(byId.get("t-training")!.textContent, "3");
  const places = byId.get("places")!.innerHTML;
  for (const name of ["Gathering Hall 1", "Training School 1", "Training School 24", "MHP2A024"])
    assert.ok(places.includes(`<td>${name}</td>`), name);
  // The hunter's name only where the nickname isn't it.
  const names = byId.get("clients")!.innerHTML;
  assert.match(names, /PPSSPP <span class="as"[^>]*>\(&lt;Ellis&gt;\)<\/span>/);
  assert.equal(names.match(/class="as"/g)?.length, 1);
  assert.equal(byId.get("release")!.textContent, "release abc1234");
  assert.doesNotMatch(byId.get("clients")!.innerHTML, /class="skel"/);
  assert.doesNotMatch(byId.get("places")!.innerHTML, /class="skel"/);
  assert.doesNotMatch(byId.get("log")!.innerHTML, /class="skel"/);
  for (const card of charts.children) {
    assert.equal(card.querySelector(".plot")!.classList.has("loading"), false);
    assert.doesNotMatch(card.querySelector(".svg")!.innerHTML, /class="skel-anim"/);
    assert.doesNotMatch(card.querySelector(".legend")!.innerHTML, /class="skel"/);
  }

  // Logins are bars, with their total in the legend; the others are lines.
  const bars = charts.children.map(
    (card) => card.querySelector(".svg")!.innerHTML.match(/class="bar"/g)?.length ?? 0,
  );
  assert.deepEqual(bars, [0, 0, 1, 0, 0, 0]);
  assert.match(charts.children[2]!.querySelector(".legend")!.innerHTML, /In <b>1<\/b>/);

  assert.match(byId.get("log")!.innerHTML, /booted/);

  // The loop delay has its worst and its average, and the line past which players may notice.
  const lag = charts.children[5]!;
  assert.match(
    lag.querySelector(".legend")!.innerHTML,
    /Worst <b>3\.0 ms<\/b>.*99% <b>1\.2 ms<\/b>.*Average <b>0\.4 ms<\/b>/,
  );
  assert.match(lag.querySelector(".svg")!.innerHTML, /class="guide"[\s\S]*Players may notice/);
  const row = (name: string) =>
    new RegExp(`<td>${name}</td>(.*?)</tr>`)
      .exec(byId.get("figures")!.innerHTML)![1]!
      .replace(/<[^>]+>/g, "|");
  assert.equal(row("Delay, worst"), "|3.0 ms|max 3.0 ms||");
  assert.equal(row("Delay, 99%"), "|1.2 ms|avg 1.2 ms||");
  assert.equal(row("Delay, average"), "|0.4 ms|avg 0.4 ms||");
  // A server that doesn't say, as without records.
  assert.equal(row("Unique players, 7 days"), "|\u2013|");
  // The sample with no ping counts for nothing in the mean.
  assert.equal(row("Average ping"), "|120 ms|avg 90 ms||");
  // One server alone: no columns to tell apart, nor servers to pick from.
  assert.doesNotMatch(byId.get("figures")!.innerHTML, /<thead>/);
  assert.doesNotMatch(byId.get("clients")!.innerHTML, /<th>Server/);
  // Three worsts half a minute apart but one 99% and one average, each a point by itself: the older samples' are gaps, not 0.
  assert.equal(lag.querySelector(".svg")!.innerHTML.match(/class="dot"/g)?.length, 5);

  // Everyone gone: no ping now, though the 10 minutes still have some.
  listeners.get("sample")!({
    data: JSON.stringify({
      sample: { ...sample, at: now + 1000, hunters: 0, ping: undefined },
      live: { users: 0, halls: [], groups: [], clients: {} },
    }),
  });
  assert.equal(row("Average ping"), "|\u2013|avg 90 ms||");

  // Reconnecting after data arrived keeps live charts instead of reverting to skeletons.
  source.onerror!();
  assert.equal(byId.get("live")!.lastChild.textContent, "Reconnecting");
  for (const card of charts.children) {
    assert.equal(card.querySelector(".plot")!.classList.has("loading"), false);
  }
});

test("a hunter's row keeps to what's wrong, and its button opens the rest", () => {
  const { byId, listeners } = openPage();
  const now = Date.now();
  const player = { conns: 3, logins: 1, heardAt: now, since: now, bytesIn: 9, bytesOut: 9 };
  const live = {
    ...{ at: now, users: 2, halls: [], groups: [] },
    clients: {
      "0200000000aa": {
        ...player,
        name: "A",
        character: "<Ann>",
        loginsHour: 10,
        offset: 5000,
        hunter: true,
      },
      "0200000000bb": { ...player, name: "B", noRelay: true, loginsHour: 1, hunter: false },
      // Only relay sockets, and one on a server that says nothing of its players.
      "0200000000cc": { ...player, logins: 0, loginsHour: 0 },
      "0200000000dd": {
        ...{ ...player, heardAt: undefined, name: "D", server: 1 },
        ...{ loginsHour: 0, hunter: true },
      },
    },
  };
  const send = (event: string, data: unknown) =>
    listeners.get(event)!({ data: JSON.stringify(data) });
  send("hello", {
    ...{ release: "abc1234", startedAt: now, everyMs: 1000, live },
    ...{ recent: [], minutes: [], hours: [], log: [] },
  });
  const el = byId.get("clients")!;
  assert.match(el.innerHTML, /^<table class="fixed"><colgroup>/);
  assert.equal(el.innerHTML.match(/class="flag /g)?.length, 1);
  assert.match(el.innerHTML, />No relay</);
  assert.doesNotMatch(el.innerHTML, /Port offset|Linked/);

  const press = (mac: string) =>
    el.on.get("click")!({
      target: { closest: (s: string) => (s === ".more" ? { dataset: { more: mac } } : null) },
    });
  press("0200000000aa");
  const about = () => /<dl.*?<\/dl>/.exec(el.innerHTML)?.[0].replace(/<[^>]+>/g, "|") ?? "";
  assert.match(about(), /Name\|+A\|+Hunter\|+&lt;Ann&gt;\|+MAC\|+02:00:00:00:00:aa\|/);
  assert.match(about(), /last hour\|+10\|.*Port offset\|+5000\|.*Linked\|+Yes\|/);
  assert.match(el.innerHTML, /<dd class="warn">10</);

  // Its arrow is marked, open or not, and no one else's is.
  const marked = () => el.innerHTML.match(/class="more warn"[^>]*title="[^"]*"/g) ?? [];
  assert.equal(marked().length, 1);
  assert.match(marked()[0]!, /title="More about this hunter: 10 logins in the last hour"/);

  // It stays open as the table is drawn again. The hub counts 20 logins at most, so that's "or more".
  const redraw = (loginsHour: number) => {
    live.clients["0200000000aa"].loginsHour = loginsHour;
    send("sample", { sample: { at: now + 1000 }, live });
  };
  redraw(20);
  assert.match(about(), /last hour\|+20\+\|/);
  redraw(19);
  assert.match(about(), /last hour\|+19\|/);
  redraw(3);
  assert.equal(marked().length, 1);
  redraw(2);
  assert.match(about(), /last hour\|+2\|/);
  assert.equal(marked().length, 0);
  assert.doesNotMatch(el.innerHTML, /<dd class="warn">/);

  press("0200000000aa");
  assert.equal(about(), "");
  // Another's, with no offset known and not linked.
  press("0200000000bb");
  assert.match(about(), /Port offset\|+\u2013\|.*Linked\|+No\|/);
  press("0200000000bb");
  // What isn't known is a dash, not a 0 or a No.
  press("0200000000cc");
  assert.doesNotMatch(about(), /Name|Hunter/);
  assert.match(about(), /last hour\|+\u2013\|.*Linked\|+\u2013\|/);
  press("0200000000cc");
  press("0200000000dd");
  assert.match(about(), /last hour\|+\u2013\|.*Linked\|+Yes\|/);
});

test("linked servers: a column and a line each, all of them together, and what can't be known as a dash", () => {
  const { byId, listeners, context } = openPage();
  (context.location as { hash: string }).hash = "#overview";
  const now = Math.floor(Date.now() / 60_000) * 60_000 + 30_000;
  const base = {
    ...{ at: now, hunters: 5, village: 2, halls: 3, msgsIn: 1, pdpIn: 1, refused: 0 },
    ...{ errors: 0, logins: 1, logouts: 0, lag: 3, lagMean: 1 },
  };
  const eu = {
    ...{ ...base, ownHunters: 4, ownVillage: 2, ownHalls: 2, connections: 12, cpu: 0.04, rss: 1e8 },
    ...{ bytesIn: 1000, bytesOut: 2000, ping: 100, pinged: 3 },
  };
  const sg = {
    ...{ ...base, ownHunters: 1, ownVillage: 0, ownHalls: 1, connections: 3, cpu: 0.2, rss: 9e7 },
    ...{ at: now + 400, bytesIn: 500, bytesOut: 700, ping: 20, pinged: 1, errors: 2, lagP99: 2 },
  };
  const server = (id: number, short: string, name: string, more = {}) => ({
    ...{ id, short, name, connected: true, fresh: true, ...more },
  });
  const client = { name: "A", conns: 3, logins: 1, loginsHour: 1, bytesIn: 9, bytesOut: 9 };
  const live = (more: object, clients: object = {}) => ({
    ...{ at: now, users: 5, halls: [], groups: [], clients },
    servers: [
      server(0, "EU", "Germany", { self: true }),
      server(1, "SG", "Singapore", { rttMs: 173, ...more }),
      server(2, "US", "<US>", { fresh: false, older: true }),
    ],
    links: [
      { a: 0, b: 1, connected: true, ...more },
      { a: 0, b: 2, connected: true },
      { a: 1, b: 2, connected: true, rttMs: 210 },
    ],
    unique: { all: [5, 40, 1097], servers: { 0: [4, 30, 900], 1: [2, 15, null] } },
  });
  const send = (event: string, data: unknown) =>
    listeners.get(event)!({ data: JSON.stringify(data) });
  const table = () => byId.get("figures")!.innerHTML;
  const row = (name: string) =>
    [
      ...new RegExp(`<tr[^>]*><td>${name}[<].*?</tr>`)
        .exec(table())![0]
        .matchAll(/<td[^>]*>([^<]*)/g),
    ]
      .slice(1)
      .map((m) => m[1]);
  // From before each server counted its own: no telling whose the hunters were.
  send("history", { minutes: [{ ...base, at: now - 3_600_000, connections: 1, cpu: 0, rss: 1 }] });
  send("history", { recent: [eu], "recent:1": [sg], "minutes:1": [] });
  const elsewhere = { ...client, server: 1 };
  send("hello", {
    ...{ release: "abc1234", startedAt: now - 1000, everyMs: 1000 },
    ...{ recent: [], minutes: [], hours: [], log: [] },
    live: live(
      {},
      {
        "0200000000aa": { ...client, heardAt: now, since: now - 9000 },
        "0200000000bb": {
          ...elsewhere,
          heardAt: now - 41_000,
          since: now,
          inRate: 321,
          outRate: 0,
        },
        "0200000000cc": { ...elsewhere, server: 2 },
      },
    ),
  });

  assert.equal(byId.get("release")!.textContent, "EU, release abc1234");
  assert.deepEqual(row("Hunters"), ["5", "4", "1", "1"]);
  // As the server counted them: not the servers' added up.
  assert.deepEqual(row("Unique players, today"), ["5", "4", "2", "–"]);
  assert.deepEqual(row("Unique players, 30 days"), ["1,097", "900", "–", "–"]);
  // (3 × 100 + 1 × 20) / 4, not 60.
  assert.deepEqual(row("Average ping"), ["80 ms", "100 ms", "20 ms", "–"]);
  // One that doesn't say its own yet leaves the other's.
  assert.deepEqual(row("Delay, 99%"), ["2.0 ms", "–", "2.0 ms", "–"]);
  assert.deepEqual(row("Connections"), ["15", "12", "3", "–"]);
  assert.deepEqual(row("CPU"), ["20%", "4.0%", "20%", "–"]);
  assert.deepEqual(row("Traffic in"), ["1.5 KB/s", "1.0 KB/s", "500 B/s", "–"]);
  assert.match(table(), /2 of 3/);
  assert.match(table(), /173 ms away/);
  assert.match(table(), /older release/);
  assert.doesNotMatch(table(), /<US>/);
  assert.match(byId.get("far-links")!.innerHTML, /SG–US: linked, 210 ms/);
  assert.equal(byId.get("links")!.innerHTML, "");
  assert.equal(byId.get("errs-title")!.textContent, "2 errors in the last 10 minutes: 2 on SG.");
  assert.equal(byId.get("tab-log-n")!.textContent, "");

  // Each hunter's server. One whose server says nothing has no figures and no flag for it.
  const clients = byId.get("clients")!.innerHTML.split("<tr ").slice(1);
  assert.match(clients[0]!, /title="Germany"/);
  assert.doesNotMatch(clients[0]!, /Quiet/);
  assert.match(clients[1]!, /title="Singapore".*321 B\/s/);
  assert.match(clients[1]!, /Quiet 41 s/);
  assert.match(clients[2]!, /<td class="n as">–/);
  assert.doesNotMatch(clients[2]!, /Quiet/);
  assert.equal(byId.get("clients-count")!.textContent, "EU 1, SG 1, US 1");

  // The charts: everyone and each server's; one server's alone once it's picked.
  const legend = (k: number) =>
    byId
      .get("charts")!
      .children[k]!.querySelector(".legend")!
      .innerHTML.replace(/<[^>]+>/g, "");
  assert.equal(legend(0), "All 5EU 4SG 1US –");
  assert.equal(legend(1), "In 1.5 KB/sOut 2.7 KB/s");
  assert.equal(legend(3), "EU 4.0%SG 20%US –");
  assert.match(byId.get("pick")!.innerHTML, /data-server="all"[^>]*aria-pressed="true"/);

  // The link goes: dashes, not Singapore's last figures or zeros, and a warning once it's no blip.
  const down = (downMs: number) => {
    const live_ = live({ connected: false, fresh: false, rttMs: undefined, downMs });
    send("sample", { sample: { ...eu, at: now + 1000, hunters: 4 }, live: live_ });
  };
  down(1000);
  assert.equal(byId.get("links")!.innerHTML, "");
  down(134_000);
  assert.match(byId.get("links")!.innerHTML, /No link to Singapore for 2m 14s/);
  assert.deepEqual(row("Hunters"), ["4", "4", "–", "0"]);
  assert.deepEqual(row("Average ping"), ["100 ms", "100 ms", "–", "–"]);
  assert.match(table(), /no link</);
  assert.match(byId.get("peak")!.textContent, /^Without SG: no link\./);
  assert.match((context.document as { title: string }).title, /^No link/);
});

test("charts group by the local day across a clock change, and lines end on a whole unit", () => {
  const script = /<script>([\s\S]*)<\/script>/.exec(DASHBOARD_HTML)![1]!;
  const part = (from: string, to: string) => {
    const a = script.indexOf(from);
    const b = script.indexOf(to, a);
    assert.ok(a >= 0 && b > a, from);
    return script.slice(a, b);
  };
  const zone = process.env.TZ;
  process.env.TZ = "Europe/Warsaw";
  try {
    const { group, groupLine, timeTicks } = new Function(
      "var MINUTE = 60000, HOUR = 3600000, DAY = 86400000;" +
        part("function fold(", "function minuteOf(") +
        part("function shiftDays(", "function niceStep(") +
        part("var TIME_STEPS", "var SKEL_WAVE") +
        "return { group: group, groupLine: groupLine, timeTicks: timeTicks };",
    )();
    const HOUR = 3_600_000;
    const DAY = 24 * HOUR;
    const midnight = (t: number) => {
      const d = new Date(t);
      return d.getHours() === 0 && d.getMinutes() === 0;
    };
    // Clocks went forward on 29 March 2026 and back on 25 October 2026.
    for (const [now, change, hours] of [
      [new Date(2026, 3, 10, 0, 30), new Date(2026, 2, 29), 23],
      [new Date(2026, 10, 5, 0, 30), new Date(2026, 9, 25), 25],
    ] as const) {
      const end = Math.floor(now.getTime() / HOUR) * HOUR;
      const list = Array.from({ length: 720 }, (_, i) => ({
        at: end - (719 - i) * HOUR,
        hunters: i === 719 ? 3 : 40,
        logins: 1,
      }));
      const days = group(list, DAY);
      assert.ok(days.every((g: { at: number }) => midnight(g.at)));
      const changed = days.find((g: { at: number }) => g.at === change.getTime());
      assert.equal(changed.logins, hours);
      // Half an hour into the day, a line's last point is still the last 24 hours'.
      assert.equal(days.at(-1).hunters, 3);
      const line = groupLine(list, DAY);
      assert.equal(line.at(-1).hunters, 40);
      assert.equal(line.at(-1).logins, 24);
      assert.equal(line.at(-1).at, days.at(-1).at);

      const wide = timeTicks(days[1].at, days.at(-1).at, 5);
      assert.equal(wide.step, 7 * DAY);
      assert.equal(wide.at.length, 5);
      assert.ok(wide.at.every(midnight));
      assert.equal(timeTicks(days[1].at, days.at(-1).at, 3).step, 10 * DAY);
      // A day's labels stay on 00:00 and 12:00 over the change.
      const noon = change.getTime() + 15 * HOUR;
      const short = timeTicks(noon - DAY, noon, 3);
      assert.deepEqual(
        short.at.map((t: number) => new Date(t).getHours()),
        [0, 12],
      );
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

function get(port: number, path: string): Promise<{ status: number; type?: string; body: string }> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port, path }, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () =>
          resolve({ status: res.statusCode!, type: res.headers["content-type"], body }),
        );
      })
      .on("error", reject);
  });
}

/** Reads server-sent events from /events until the hello and `more` after it have come. */
function events(port: number, more: number): Promise<{ event: string; data: any }[]> {
  return new Promise((resolve, reject) => {
    const got: { event: string; data: any }[] = [];
    let done = false;
    const req = http.get({ host: "127.0.0.1", port, path: "/events" }, (res) => {
      assert.equal(res.headers["content-type"], "text/event-stream");
      let buf = "";
      res.on("data", (chunk) => {
        buf += chunk;
        let end;
        while ((end = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, end);
          buf = buf.slice(end + 2);
          const event = /^event: (.*)$/m.exec(block)![1]!;
          const data = JSON.parse(/^data: (.*)$/m.exec(block)![1]!);
          got.push({ event, data });
          const hello = got.findIndex((e) => e.event === "hello");
          if (hello >= 0 && got.length > hello + more) {
            done = true;
            req.destroy();
            resolve(got);
          }
        }
      });
    });
    req.on("error", (e) => (done ? undefined : reject(e)));
  });
}

/** An opening dashboard's stream: its history put together, then the hello and `more` events. */
async function opening(port: number, more = 0) {
  const got = await events(port, more);
  const at = got.findIndex((e) => e.event === "hello");
  const history: Record<string, any[]> = {};
  for (const { event, data } of got.slice(0, at)) {
    assert.equal(event, "history");
    for (const [k, list] of Object.entries(data)) (history[k] ??= []).push(...(list as any[]));
  }
  return { history, rest: got.slice(at) };
}

test("the stats port serves the dashboard, its events and the stats", async () => {
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statsPort: 0,
    flushMs: 0,
    release: "abc1234",
    sampleMs: 20,
  });
  try {
    const page = await get(server.statsPort, "/");
    assert.equal(page.status, 200);
    assert.equal(page.type, "text/html; charset=utf-8");
    assert.equal(page.body, DASHBOARD_HTML);

    const stats = await get(server.statsPort, "/stats");
    assert.equal(JSON.parse(stats.body).release, "abc1234");
    assert.equal((await get(server.statsPort, "/nothing")).status, 404);

    server.book.add("one line at least");
    const { history, rest } = await opening(server.statsPort, 1);
    const [hello, sample] = rest;
    assert.equal(hello!.event, "hello");
    assert.equal(history.log!.at(-1).text, "one line at least");
    assert.equal(hello!.data.release, "abc1234");
    assert.ok(Array.isArray(hello!.data.recent));
    assert.ok(Array.isArray(hello!.data.minutes));
    assert.deepEqual(hello!.data.live.groups, []);
    assert.equal(sample!.event, "sample");
    assert.equal(sample!.data.sample.hunters, 0);
    assert.equal(typeof sample!.data.sample.cpu, "number");
    assert.deepEqual(sample!.data.live.clients, {});
    assert.ok(Array.isArray(hello!.data.log));

    // The log: every line the server logs, found by words, a MAC with colons, or level.
    server.book.add('login 0200000000aa "Aly" WHST00002 from ::1');
    server.book.add("error from ctl 0200000000aa: Error: boom", "error");
    server.book.add('join 0200000000bb "Bo" POKKE');
    const all = await get(server.statsPort, "/log");
    assert.equal(all.type, "text/plain; charset=utf-8");
    assert.match(all.body, /Z login 0200000000aa "Aly"/);
    assert.match(all.body, /Z ERROR error from ctl/);
    const found = JSON.parse(
      (await get(server.statsPort, "/log?format=json&q=02:00:00:00:00:aa")).body,
    );
    assert.deepEqual(
      found.map((l: { text: string }) => l.text.split(" ")[0]),
      ["login", "error"],
    );
    const errors = JSON.parse((await get(server.statsPort, "/log?format=json&level=error")).body);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].level, "error");
    const last = JSON.parse((await get(server.statsPort, "/log?format=json&limit=1")).body);
    assert.equal(last[0].text, 'join 0200000000bb "Bo" POKKE');
  } finally {
    await server.close();
  }
});

test("close ends a dashboard that is still listening", async () => {
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statsPort: 0,
    flushMs: 0,
    sampleMs: 20,
  });
  const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port: server.statsPort, path: "/events" }, resolve)
      .on("error", reject);
  });
  const ended = new Promise<void>((resolve) => res.on("close", () => resolve()));
  res.resume();
  await server.close();
  await ended;
});

test("the dashboard starts from the saved history", async () => {
  const dir = mkdtempSync(join(tmpdir(), "adhoc-dashboard-"));
  const historyFile = join(dir, "history.jsonl");
  const at = Math.floor(Date.now() / 60_000) * 60_000 - 5 * 60_000;
  const saved = {
    at,
    hunters: 12,
    village: 8,
    halls: 4,
    connections: 30,
    msgsIn: 100,
    bytesIn: 2000,
    bytesOut: 5000,
    pdpIn: 90,
    refused: 0,
    cpu: 0.05,
    rss: 1e8,
  };
  // As an older release wrote it, before the health fields.
  writeFileSync(historyFile, JSON.stringify(saved) + "\n");
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statsPort: 0,
    flushMs: 0,
    sampleMs: 20,
    historyFile,
  });
  try {
    const { history } = await opening(server.statsPort);
    // A line from before the health fields reads them as 0.
    assert.deepEqual(history.minutes, [{ ...saved, lag: 0, errors: 0, logins: 0, logouts: 0 }]);
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an event stream sends while its reader keeps up, and is dropped once too much waits", () => {
  const written: string[] = [];
  let destroyed = 0;
  const res = {
    writableLength: 0,
    write(chunk: string) {
      written.push(chunk);
    },
    destroy() {
      destroyed++;
    },
  };
  const send = eventSender(res, 100);
  assert.equal(send("sample", { n: 1 }), true);
  assert.deepEqual(written, ['event: sample\ndata: {"n":1}\n\n']);
  res.writableLength = 100;
  assert.equal(send("sample", { n: 2 }), true, "at the limit, not past it");
  res.writableLength = 101;
  assert.equal(send("sample", { n: 3 }), false);
  assert.equal(written.length, 2);
  assert.equal(destroyed, 1);
});

test("history goes in pieces, with the loop free between them, and stops when its reader goes", async () => {
  const sizes: number[] = [];
  let turns = 0;
  const res = Object.assign(new EventEmitter(), { destroyed: false, writableNeedDrain: false });
  const sink = res as unknown as http.ServerResponse;
  const send = (_: string, data: unknown) => {
    sizes.push((data as { recent: unknown[] }).recent.length);
    setImmediate(() => turns++);
    return true;
  };
  const recent = Array.from({ length: 250 }, (_, k) => k);
  assert.equal(await sendHistory(sink, send, { recent, minutes: [] }), true);
  assert.deepEqual(sizes, [100, 100, 50]);
  assert.ok(turns >= 2, "other work ran between the pieces");

  // A reader that is behind is waited for.
  sizes.length = 0;
  res.writableNeedDrain = true;
  const behind = sendHistory(sink, send, { recent });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(sizes, [100]);
  res.writableNeedDrain = false;
  res.emit("drain");
  assert.equal(await behind, true);
  assert.deepEqual(sizes, [100, 100, 50]);

  // One that goes while it's waited for gets nothing more.
  sizes.length = 0;
  res.writableNeedDrain = true;
  const gone = sendHistory(sink, send, { recent });
  res.destroyed = true;
  res.emit("close");
  assert.equal(await gone, false);
  assert.deepEqual(sizes, [100]);
  assert.equal(res.listenerCount("drain") + res.listenerCount("close"), 0);

  // One the sender has dropped, too.
  res.destroyed = false;
  assert.equal(await sendHistory(sink, () => false, { recent }), false);
});

test("closing the server saves the minute under way", async () => {
  const dir = mkdtempSync(join(tmpdir(), "adhoc-dashboard-"));
  const historyFile = join(dir, "history.jsonl");
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statsPort: 0,
    flushMs: 0,
    sampleMs: 20,
    historyFile,
  });
  try {
    while (server.monitor!.history().recent.length < 3) await new Promise((r) => setTimeout(r, 10));
  } finally {
    await server.close();
  }
  const lines = readFileSync(historyFile, "utf8").trim().split("\n");
  rmSync(dir, { recursive: true, force: true });
  const last = parseLine(lines[lines.length - 1]!)!;
  assert.equal(last.at, Math.floor(Date.now() / 60_000) * 60_000);
  assert.equal(last.hunters, 0);
});
