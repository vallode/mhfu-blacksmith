import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { build } from "esbuild";
import { BUNDLE } from "../scripts/build.js";
import { DASHBOARD_HTML, dashboardPage } from "../src/dashboard.js";
import { parseLine } from "../src/history.js";
import { LOOK, SPRITES, themeTokens, utilityImage } from "../src/look.js";
import { group, groupLine } from "../src/dashboard/samples.js";
import { timeTicks } from "../src/dashboard/time.js";
import type { ClientStats } from "../src/hub.js";
import type { Sample } from "../src/monitor.js";
import {
  eventSender,
  sendHistory,
  startServer,
  WAITING_LOGS,
  WAITING_SAMPLES,
  WaitingEvents,
} from "../src/server.js";

test("the dashboard's script parses", () => {
  const script = /<script>([\s\S]*)<\/script>/.exec(DASHBOARD_HTML)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new Function(script));
});

test("a release has the page's script written in, and what bundles it left out", async () => {
  const { outputFiles } = await build({ ...BUNDLE, write: false });
  const release = outputFiles[0]!.text;
  assert.ok(release.includes('new EventSource("events")'));
  assert.doesNotMatch(release, /buildSync|from "esbuild"|import\("/);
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
function openPage(first?: object) {
  const script = /<script>([\s\S]*)<\/script>/.exec(DASHBOARD_HTML)?.[1];
  assert.ok(script);

  type El = {
    id: string;
    tagName: string;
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
    readonly firstChild: El | null;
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
    removeChild: (c: El) => void;
    querySelector: (s: string) => El | null;
    getBoundingClientRect: () => { left: number };
    focus: () => void;
    scrollIntoView: () => void;
    _innerHTML: string;
    innerHTML: string;
  };

  const byId = new Map<string, El>();
  function outerHtml(el: El): string {
    const cls = el.className ? ` class="${el.className}"` : "";
    return `<${el.tagName}${cls}>${el.innerHTML}</${el.tagName}>`;
  }
  function makeEl(id = "", initialClass = "", initialHtml = "", tag = "div"): El {
    const classes = new Set(initialClass.split(/\s+/).filter(Boolean));
    const el: El = {
      id,
      tagName: tag,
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
      removeChild: (c) => {
        const i = el.children.indexOf(c);
        if (i >= 0) el.children.splice(i, 1);
      },
      get firstChild() {
        return el.children[0] ?? null;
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
      scrollIntoView: () => {},
      _innerHTML: initialHtml,
      get innerHTML() {
        if (el.children.length) return el.children.map(outerHtml).join("");
        return el._innerHTML;
      },
      set innerHTML(v: string) {
        el._innerHTML = v;
        el.children = [];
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
    makeEl(m[2]!, cls, `<span class="skel"></span>`, m[1]!);
  }
  byId.get("log-follow")!.checked = true;
  if (first) byId.get("first")!.textContent = JSON.stringify(first);

  const listeners = new Map<string, (e: { data: string }) => void>();
  let source!: { onerror?: () => void };

  const winListeners = new Map<string, () => void>();
  const intervals: (() => void)[] = [];
  let computedStyleCalls = 0;
  let propertyCalls = 0;
  const mediaListeners = new Map<string, Set<() => void>>();
  const windowMock: Record<string, unknown> = {
    matchMedia: (query: string) => {
      let set = mediaListeners.get(query);
      if (!set) mediaListeners.set(query, (set = new Set()));
      return {
        matches: false,
        addEventListener: (_name: string, fn: () => void) => void set!.add(fn),
      };
    },
  };
  const context: Record<string, unknown> = {
    window: windowMock,
    document: {
      documentElement: { classList: { add: () => {} } },
      title: "",
      getElementById: (id: string) => byId.get(id) ?? makeEl(id),
      createElement: (tag: string) => makeEl("", "", "", tag),
      createTextNode: (text: string) => ({ textContent: text }),
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    getComputedStyle: () => {
      computedStyleCalls++;
      return {
        getPropertyValue: () => {
          propertyCalls++;
          return "#ffffff";
        },
      };
    },
    fetch: () => Promise.resolve({ json: () => Promise.resolve([]) }),
    location: { hash: "#log" },
    addEventListener: (name: string, fn: () => void) => winListeners.set(name, fn),
    requestAnimationFrame: (fn: () => void) => fn(),
    setTimeout,
    clearTimeout,
    setInterval: (fn: () => void) => void intervals.push(fn),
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
  const showTab = (name: string) => {
    (context.location as { hash: string }).hash = `#${name}`;
    winListeners.get("hashchange")!();
  };
  return {
    byId,
    listeners,
    winListeners,
    context,
    source,
    showTab,
    intervals,
    mediaListeners,
    computedStyleCalls: () => computedStyleCalls,
    propertyCalls: () => propertyCalls,
  };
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
    "log-count",
  ]) {
    assert.match(
      DASHBOARD_HTML,
      new RegExp(`id="${id}"[^>]*><span class="skel"`),
      `#${id} should start with a skeleton placeholder`,
    );
  }

  const { byId, listeners, source, showTab } = openPage();

  // Connecting on #log preserves the log skeleton rather than "Nothing logged yet."
  assert.match(byId.get("log")!.innerHTML, /class="skel"/);
  // Switching to #overview while still connecting draws skeleton charts and legends.
  showTab("overview");
  const charts = byId.get("charts")!;
  assert.equal(charts.children.length, 6);
  for (const card of charts.children) {
    const plot = card.querySelector(".plot")!;
    assert.equal(plot.classList.has("loading"), true);
    assert.match(plot.querySelector(".svg")!.innerHTML, /class="skel-anim"/);
    assert.match(card.querySelector(".legend")!.innerHTML, /class="skel"/);
  }
  assert.match(byId.get("clients")!.innerHTML, /<table[^>]*>[\s\S]*class="skel"/);
  assert.match(byId.get("file-now")!.innerHTML, /class="skel"/);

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
            dropsHour: 0,
            heardAt: now,
          },
          "0200000000bb": {
            name: "PPSSPP",
            character: "<Ellis>",
            conns: 1,
            logins: 1,
            loginsHour: 1,
            dropsHour: 0,
            heardAt: now,
          },
          "0200000000cc": {
            name: "Bo",
            character: "Bo",
            conns: 1,
            logins: 1,
            loginsHour: 1,
            dropsHour: 0,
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
  assert.equal(byId.get("release")!.textContent, "release abc1234");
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

  // The loop delay has its worst and its average, and the line past which players may notice.
  const lag = charts.children[5]!;
  assert.match(
    lag.querySelector(".legend")!.innerHTML,
    /Worst <b>3\.0 ms<\/b>.*99% <b>1\.2 ms<\/b>.*Average <b>0\.4 ms<\/b>/,
  );
  assert.match(lag.querySelector(".svg")!.innerHTML, /class="guide"[\s\S]*Players may notice/);
  // So does memory, on the chart however little is in use.
  assert.match(
    charts.children[4]!.querySelector(".svg")!.innerHTML,
    />300 MB<[\s\S]*class="guide"[\s\S]*Too much for a reload/,
  );
  const figuresTable = () => byId.get("figures")!.innerHTML;
  const row = (name: string) =>
    new RegExp(`<td[^>]*>${name}</td>(.*?)</tr>`)
      .exec(figuresTable())![1]!
      .replace(/<[^>]+>/g, "|");
  assert.equal(row("Delay, 99%"), "|1.2 ms|Average, 10 min 1.2 ms||||");
  // A server that doesn't say, as without records.
  assert.equal(row("Unique players, 30 days"), "|\u2013|");
  assert.equal(row("Returning players"), "|\u2013|");
  // The sample with no ping counts for nothing in the mean.
  assert.equal(row("Average ping"), "|120 ms|Average, 10 min 90 ms||||");
  // What's seldom needed waits for its button.
  assert.doesNotMatch(figuresTable(), /Delay, worst|players, 7 days|Datagrams/);
  byId.get("more-figures")!.on.get("click")!({});
  assert.equal(byId.get("more-figures")!.textContent, "Fewer figures");
  assert.equal(row("Delay, worst"), "|3.0 ms|Highest, 10 min 3.0 ms||||");
  assert.equal(row("Delay, average"), "|0.4 ms|Average, 10 min 0.4 ms||||");
  assert.equal(row("Unique players, 7 days"), "|\u2013|");
  byId.get("more-figures")!.on.get("click")!({});
  assert.doesNotMatch(figuresTable(), /Delay, worst/);
  // One server alone: no columns to tell apart, nor servers to pick from.
  assert.doesNotMatch(figuresTable(), /<thead>/);
  // Three worsts half a minute apart but one 99% and one average, each a point by itself: the older samples' are gaps, not 0.
  assert.equal(lag.querySelector(".svg")!.innerHTML.match(/class="dot"/g)?.length, 5);

  // The Hunters tab was hidden: it draws from the current state when switched to.
  showTab("hunters");
  // The hunter's name only where the nickname isn't it.
  const names = byId.get("clients")!.innerHTML;
  assert.match(names, /PPSSPP <span class="as"[^>]*>\(&lt;Ellis&gt;\)<\/span>/);
  assert.equal(names.match(/class="as"/g)?.length, 1);
  assert.doesNotMatch(names, /class="skel"/);
  assert.doesNotMatch(names, /<th>Server/);

  // Everyone gone, while Overview is in sight: no ping now, though the 10 minutes still have some.
  showTab("overview");
  listeners.get("sample")!({
    data: JSON.stringify({
      sample: { ...sample, at: now + 1000, hunters: 0, ping: undefined },
      live: {
        ...{ users: 0, halls: [], groups: [], clients: {} },
        unique: { all: [], servers: {}, returning: { came: 40, back: 13 } },
      },
    }),
  });
  assert.equal(row("Average ping"), "|\u2013|Average, 10 min 90 ms||||");
  // One server alone has what is only of all together.
  assert.equal(row("Returning players"), "|33%|13 of 40||");

  // The hidden Log tab draws its lines when switched to.
  showTab("log");
  assert.doesNotMatch(byId.get("log")!.innerHTML, /class="skel"/);
  assert.match(byId.get("log")!.innerHTML, /booted/);

  // Reconnecting after data arrived keeps live charts instead of reverting to skeletons.
  source.onerror!();
  assert.equal(byId.get("live")!.lastChild.textContent, "Reconnecting");
  for (const card of charts.children) {
    assert.equal(card.querySelector(".plot")!.classList.has("loading"), false);
  }
});

/** What each of the file's details or tiles says, by its name. */
function fileOf(byId: ReturnType<typeof openPage>["byId"]): Record<string, string> {
  const html = byId.get("file-now")!.innerHTML;
  return Object.fromEntries([
    ...[...html.matchAll(/<dt>(.*?)<\/dt><dd[^>]*>(.*?)<\/dd>/g)].map((m) => [m[1], m[2]]),
    ...[...html.matchAll(/<b[^>]*>([^<]*)<\/b>([^<]*)<\/div>/g)].map((m) => [m[2], m[1]]),
  ]) as Record<string, string>;
}

/** Long enough for a pick to be asked for. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 300));

test("the list finds hunters by place, quest, trouble and words, and a press opens their file", async () => {
  const { byId, listeners, showTab, context } = openPage();
  const asked: string[] = [];
  const day = (n: number) => `2026-12-${String(n + 1).padStart(2, "0")}`;
  const file = {
    pings: [
      // From before the chart begins: not in its range either.
      {
        at: Math.floor(Date.now() / 600_000) * 600_000 - 86_400_000,
        ms: 900,
        worst: 900,
        sent: 1,
        again: 0,
      },
      { at: Date.now() - 1_200_000, ms: 42, worst: 230, sent: 100, again: 3 },
    ],
    days: Array.from({ length: 30 }, (_, n) => ({
      day: day(n),
      seconds: n === 29 ? 5400 : 0,
      logins: n === 29 ? 2 : 0,
    })),
    lines: [
      { at: Date.now(), level: "info", text: 'login 0200000000aa "A" from EU <x>, group none' },
    ],
    resent: 0.03,
    missing: [0],
  };
  let ok = true;
  context.fetch = (path: string) => {
    asked.push(path);
    return Promise.resolve({ ok, json: () => Promise.resolve(file) });
  };
  const now = Date.now();
  const player = { conns: 3, logins: 1, heardAt: now, since: now, bytesIn: 9, bytesOut: 9 };
  const clients: Record<string, object> = {
    "0200000000aa": {
      ...{
        ...player,
        name: "A",
        character: "<Ann>",
        group: "MHP2Q001",
        quest: "Sinking <Feeling>",
      },
      ...{ loginsHour: 1, dropsHour: 0, offset: 5000, hunter: true },
      ...{ ping: { lowMs: 42 }, weapon: { kind: 7, name: "Long Sword <x>" } },
    },
    "0200000000bb": {
      ...{
        ...player,
        name: "B",
        noRelay: true,
        loginsHour: 10,
        dropsHour: 3,
        hunter: false,
        group: "POKKE",
      },
      ping: { lowMs: 250 },
    },
    // Only relay sockets, and one on a server that says nothing of its players.
    "0200000000cc": { ...player, logins: 0, loginsHour: 0, dropsHour: 0 },
    "0200000000dd": {
      ...{ ...player, heardAt: undefined, name: "D", server: 1, loginsHour: 0, dropsHour: 0 },
      ...{ group: "MHP2A001", hunter: true },
    },
  };
  const live = { ...{ at: now, users: 4, halls: [], groups: [] }, clients };
  const send = (event: string, data: unknown) =>
    listeners.get(event)!({ data: JSON.stringify(data) });
  const redraw = () => send("sample", { sample: { at: now + 1000 }, live });
  send("hello", {
    ...{ release: "abc1234", startedAt: now, everyMs: 1000, live },
    ...{ recent: [], minutes: [], hours: [], log: [] },
  });
  showTab("hunters");
  const el = byId.get("clients")!;
  const listed = () => [...el.innerHTML.matchAll(/data-mac="\d+(\w\w)"/g)].map((m) => m[1]);
  const picked = () => /class="who picked" data-key="\d+(\w\w)"/.exec(el.innerHTML)?.[1];
  assert.match(el.innerHTML, /^<table class="fixed"><colgroup>/);
  assert.deepEqual(listed(), ["cc", "aa", "bb", "dd"]);
  assert.deepEqual(
    [...el.innerHTML.matchAll(/class="flag [^>]*>([^<]*)/g)].map((m) => m[1]),
    ["No relay", "Drops out"],
  );
  assert.match(el.innerHTML, /<span class="quest">Sinking &lt;Feeling&gt;</);
  assert.equal(byId.get("trouble-n")!.textContent, "1");

  // The one with something wrong is there from the start.
  assert.equal(picked(), "bb");
  assert.deepEqual(asked, []);
  assert.match(byId.get("file-past")!.innerHTML, /class="skel"/);
  assert.match(byId.get("file-now")!.innerHTML, /<strong>No relay<\/strong>.*<strong>Drops out</);
  let about = fileOf(byId);
  assert.equal(about["Logins, 1 h"], "10");
  assert.equal(about["Drops, 1 h"], "3");
  assert.equal(about.Ping, "250 ms");
  assert.equal(about["Port offset"], "\u2013");
  assert.equal(about.Linked, "No");
  assert.equal(about.Quest, undefined);

  // The hub counts 20 logins at most, so that's "or more".
  const set = (mac: string, more: object) => {
    clients[mac] = { ...clients[mac], ...more };
    redraw();
  };
  set("0200000000bb", { loginsHour: 20 });
  assert.equal(fileOf(byId)["Logins, 1 h"], "20+");
  // Nor are many logins a connection that drops.
  set("0200000000bb", { dropsHour: 2 });
  assert.doesNotMatch(byId.get("file-now")!.innerHTML, /Drops out/);

  const press = (mac: string) =>
    el.on.get("click")!({
      target: { closest: (s: string) => (s === ".who" ? { dataset: { mac } } : null) },
    });
  await settled();
  assert.deepEqual(asked, ["hunter?mac=0200000000bb"]);
  // One only passed by isn't asked for.
  press("0200000000cc");
  press("0200000000aa");
  assert.equal(picked(), "aa");
  // Not the last one's records, while these are on their way.
  assert.match(byId.get("file-past")!.innerHTML, /class="skel"/);
  await settled();
  about = fileOf(byId);
  assert.match(byId.get("file-now")!.innerHTML, /A <span class="as"[^>]*>\(&lt;Ann&gt;\)/);
  assert.match(byId.get("file-now")!.innerHTML, /02:00:00:00:00:aa[\s\S]*?class="tiles"/);
  assert.match(byId.get("file-now")!.innerHTML, /--sprite-long-sword/);
  assert.equal(about.Place, "Gathering Hall 2");
  assert.equal(about.Quest, "Sinking &lt;Feeling&gt;");
  assert.equal(about.Weapon, "Long Sword &lt;x&gt;");
  assert.equal(about["Sent again"], "3.0%");
  assert.equal(about["Port offset"], "5000");
  assert.equal(about.Linked, "Yes");
  const past = byId.get("file-past")!.innerHTML;
  assert.match(past, /42 to 230 ms/);
  assert.match(past, /1\.5 h on 1 day</);
  assert.match(past, /Without the records of this server\./);
  assert.match(past, />Logged in</);

  // Asked for again only once a minute, however often the list is drawn.
  redraw();
  assert.deepEqual(asked.slice(1), ["hunter?mac=0200000000aa"]);

  // What isn't known is a dash, not a 0 or a No.
  press("0200000000cc");
  about = fileOf(byId);
  assert.equal(about["Logins, 1 h"], "\u2013");
  assert.equal(about.Linked, "\u2013");
  press("0200000000dd");
  about = fileOf(byId);
  assert.equal(about["Logins, 1 h"], "\u2013");
  assert.equal(about.In, undefined);
  assert.equal(about.Ping, "\u2013");

  // One whose records can't be read says so; one who leaves stays, as they were.
  ok = false;
  press("0200000000aa");
  await settled();
  assert.match(byId.get("file-past")!.innerHTML, /couldn't be read/);
  delete clients["0200000000aa"];
  redraw();
  assert.deepEqual(listed(), ["cc", "bb", "dd"]);
  assert.equal(fileOf(byId).Now, "Offline");
  assert.match(byId.get("file-now")!.innerHTML, /&lt;Ann&gt;/);
});

test("the skeleton has the linked servers the page was served with", () => {
  const server = (id: number, short: string, more = {}) => ({
    ...{ id, short, name: "</script>" + short, connected: true, fresh: true, ...more },
  });
  const player: Partial<ClientStats> = { name: "A", conns: 3, logins: 1, bytesIn: 9, bytesOut: 9 };
  const first = {
    ...{ release: "abc1234", startedAt: Date.now() - 65_000, everyMs: 1000 },
    live: {
      ...{ at: Date.now(), users: 12, hunters: 12, village: 7, connections: 30 },
      clients: { "0200000000aa": player as ClientStats },
      ...{ groups: [], halls: [{ hall: 1, hunters: 2 }] },
      servers: [
        server(0, "EU", { self: true as const }),
        server(1, "SG"),
        server(2, "US", { connected: false }),
      ],
      links: [{ a: 0, b: 1, connected: true, rttMs: 171 }],
      unique: { all: [5, 40, 97], servers: {}, returning: { came: 40, back: 13 } },
    },
  };
  // A name can't end the element it's in.
  const text = /id="first">(.*?)<\/script>/.exec(dashboardPage(first))![1]!;
  assert.deepEqual(JSON.parse(text), first);

  const { byId, showTab, intervals, source } = openPage(first);
  showTab("overview");
  const page = byId.get("page-overview")!.classList;
  assert.ok(page.has("linked") && page.has("many"));
  const table = byId.get("figures")!.innerHTML;
  assert.equal(table.split("<th ").length - 1, 4);
  const hunters = /<tr><td>Hunters<.*?<\/tr>/.exec(table)![0];
  assert.equal(hunters.split('class="skel"').length - 1, 4);
  assert.match(table, />13 of 40</);
  assert.match(byId.get("pick")!.innerHTML, />All<.*>EU<.*>SG<.*>US</);
  assert.match(byId.get("far-links")!.innerHTML, /171 ms/);
  assert.equal(byId.get("release")!.textContent, "EU, release abc1234");
  assert.match(byId.get("uptime")!.textContent, /^up 1m/);
  assert.equal(byId.get("t-halls-sub")!.textContent, "Halls, 1 open");
  assert.equal(byId.get("hunters")!.textContent, "12");
  assert.equal(byId.get("t-village")!.textContent, "7");
  assert.equal(byId.get("t-halls")!.textContent, "2");
  assert.equal(byId.get("t-training")!.textContent, "0");
  const [chart, traffic] = byId.get("charts")!.children;
  assert.equal(chart!.querySelector(".legend")!.innerHTML.split('class="key"').length - 1, 4);
  assert.equal(traffic!.querySelector(".title")!.textContent, "Traffic, all");
  assert.match(byId.get("peak")!.innerHTML, /^Without US: no link\. <span class="skel"/);
  // The servers' clocks go on while it waits.
  byId.get("figures")!.innerHTML = "";
  for (const tick of intervals) tick();
  assert.match(byId.get("figures")!.innerHTML, /class="skel"/);
  // A player's rate takes two pictures: until then it isn't 0.
  showTab("hunters");
  assert.equal(fileOf(byId).In, "\u2013, 9 B in all");
  // Only the first connecting goes without words on a phone.
  assert.ok(byId.get("live")!.classList.has("opening"));
  source.onerror!();
  assert.ok(!byId.get("live")!.classList.has("opening"));
});

test("linked servers: a column and a line each, all of them together, and what can't be known as a dash", () => {
  const { byId, listeners, context, showTab } = openPage();
  showTab("overview");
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
  const client = {
    name: "A",
    conns: 3,
    logins: 1,
    loginsHour: 1,
    dropsHour: 0,
    bytesIn: 9,
    bytesOut: 9,
  };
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
    unique: {
      all: [5, 40, 1097],
      servers: { 0: [4, 30, 900], 1: [2, 15, null] },
      returning: { came: 40, back: 13 },
    },
  });
  const send = (event: string, data: unknown) =>
    listeners.get(event)!({ data: JSON.stringify(data) });
  const table = () => byId.get("figures")!.innerHTML;
  const row = (name: string) =>
    [
      ...new RegExp(`<tr[^>]*><td[^>]*>${name}[<].*?</tr>`)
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
  assert.deepEqual(row("Returning players"), ["33%", "–", "–", "–"]);
  assert.match(table(), /33%<span class="sub">13 of 40</);
  // (3 × 100 + 1 × 20) / 4, not 60.
  assert.deepEqual(row("Average ping"), ["80 ms", "100 ms", "20 ms", "–"]);
  // One that doesn't say its own yet leaves the other's.
  assert.deepEqual(row("Delay, 99%"), ["2.0 ms", "–", "2.0 ms", "–"]);
  byId.get("more-figures")!.on.get("click")!({});
  assert.deepEqual(row("Connections"), ["15", "12", "3", "–"]);
  assert.deepEqual(row("CPU"), ["20%", "4.0%", "20%", "–"]);
  assert.deepEqual(row("Traffic in"), ["1.5 KB/s", "1.0 KB/s", "500 B/s", "–"]);
  assert.match(table(), /2 of 3/);
  assert.match(table(), /Singapore, 173 ms away/);
  assert.match(table(), /older release/);
  assert.doesNotMatch(table(), /<US>/);
  assert.match(byId.get("far-links")!.innerHTML, /SG–US 210 ms/);
  assert.equal(byId.get("links")!.innerHTML, "");
  assert.equal(byId.get("errs-title")!.textContent, "2 errors in the last 10 minutes: 2 on SG.");
  assert.equal(byId.get("tab-log-n")!.textContent, "");

  // Each hunter's server. One whose server says nothing has no figures and no flag for it.
  showTab("hunters");
  const clients = byId.get("clients")!.innerHTML.split("<tr ").slice(1);
  assert.match(clients[0]!, /title="Germany"/);
  assert.doesNotMatch(clients[0]!, /Quiet/);
  assert.match(clients[1]!, /title="Singapore"/);
  assert.match(clients[1]!, /Quiet 41 s/);
  assert.doesNotMatch(clients[2]!, /Quiet/);
  assert.equal(byId.get("clients-count")!.textContent, "EU 1, SG 1, US 1");
  // The quiet one's file, with its own server's word for the traffic.
  assert.equal(fileOf(byId).In, "321 B/s, 9 B in all");
  showTab("overview");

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

  // Nobody new that week: a dash alone.
  const nobody = live({});
  nobody.unique.returning = { came: 0, back: 0 };
  send("sample", { sample: { ...eu, at: now + 2000, hunters: 4 }, live: nobody });
  assert.deepEqual(row("Returning players"), ["–", "–", "–", "–"]);
  assert.doesNotMatch(table(), /0 of 0/);
});

test("each server's local time, and each figure's last 24 hours as a line on the row's scale", () => {
  const { byId, listeners, showTab } = openPage();
  showTab("overview");
  const MINUTE = 60_000;
  const now = Math.floor(Date.now() / MINUTE) * MINUTE + 30_000;
  const newest = now - 30_000 - MINUTE;
  const minute = (at: number, more: object) => ({
    ...{ at, hunters: 6, village: 0, halls: 0, connections: 1, msgsIn: 0, bytesIn: 0, bytesOut: 0 },
    ...{ pdpIn: 0, refused: 0, cpu: 0.1, rss: 1, lag: 1, errors: 0, logins: 1, logouts: 0 },
    ...{ ownHunters: 3, ownVillage: 0, ownHalls: 0, ...more },
  });
  const send = (event: string, data: unknown) =>
    listeners.get(event)!({ data: JSON.stringify(data) });
  const minutes = (n: number, more: object) =>
    Array.from({ length: n }, (_, i) => minute(newest - (n - 1 - i) * MINUTE, more));
  // Germany: 24 hours, less one half hour. Singapore: the last hour, and 10 minutes that are no half hour.
  const gap = newest + MINUTE - 10 * 30 * MINUTE;
  send("history", {
    minutes: minutes(1440, { ping: 100, pinged: 3 }).filter(
      (m) => m.at < gap || m.at >= gap + 30 * MINUTE,
    ),
    "minutes:1": minutes(70, { ping: 20, pinged: 1, cpu: 0.2 }),
    recent: [minute(now, { ping: 100, pinged: 3 })],
    "recent:1": [minute(now, { ping: 20, pinged: 1 })],
  });
  const server = { connected: true, fresh: true };
  send("hello", {
    ...{ release: "abc1234", startedAt: now, everyMs: 1000 },
    live: {
      ...{ at: now, users: 0, halls: [], groups: [], clients: {} },
      servers: [
        { ...server, id: 0, short: "EU", name: "Germany", self: true, zone: "Europe/Berlin" },
        { ...server, id: 1, short: "SG", name: "Singapore", zone: "Asia/Singapore" },
        { ...server, id: 2, short: "XX", name: "Nowhere", fresh: false },
      ],
    },
  });
  const table = byId.get("figures")!.innerHTML;
  const heads = table.split("<th ").slice(2);
  assert.match(heads[0]!, /EU<\/span><span class="sub">(\w{3} )?\d\d:\d\d</);
  assert.match(heads[1]!, /SG<\/span><span class="sub">(\w{3} )?\d\d:\d\d</);
  assert.doesNotMatch(heads[2]!, /\d\d:\d\d/);

  // All, EU, SG, XX: each point's half hour and height, from 15 (nothing) to 1 (the row's highest).
  const lines = (name: string) =>
    new RegExp(`>${name}</td>(.*?)</tr>`)
      .exec(table)![1]!
      .split("<td ")
      .slice(1)
      .map((td) => /class="line" d="([^"]*)"/.exec(td)?.[1]);
  const cpu = lines("CPU");
  assert.equal(cpu[1]!.match(/M/g)!.length, 2);
  assert.match(cpu[1]!, /^M0 8\.0L.*L37 8\.0M39 8\.0L.*L47 8\.0$/);
  assert.equal(cpu[2], "M46 1.0L47 1.0");
  assert.equal(cpu[3], undefined);
  // All: the highest CPU, the logins added up, the ping by player ((3 × 100 + 20) / 4), everyone online.
  assert.match(cpu[0]!, /L45 8\.0L46 1\.0L47 1\.0$/);
  assert.match(lines("Logins, 1 hour")[0]!, /L45 8\.0L46 1\.0L47 1\.0$/);
  assert.match(lines("Average ping")[0]!, /L45 1\.0L46 3\.8L47 3\.8$/);
  assert.match(lines("Hunters")[0]!, /L47 1\.0$/);
  // Not kept by the half hour: no line.
  assert.deepEqual(lines("Errors, 24 hours"), [undefined, undefined, undefined, undefined]);
});

test("All's line: a gap where a server's is, the most at one time, and a zone the browser lacks", () => {
  const { byId, listeners, showTab, intervals, source } = openPage();
  showTab("overview");
  const MINUTE = 60_000;
  const send = (event: string, data: unknown) =>
    listeners.get(event)!({ data: JSON.stringify(data) });
  const hello = (zone: string) => {
    const server = { connected: true, fresh: true };
    send("hello", {
      ...{ release: "abc1234", startedAt: 1, everyMs: 1000 },
      live: {
        ...{ at: 1, users: 0, halls: [], groups: [], clients: {} },
        servers: [
          { ...server, id: 0, short: "EU", name: "Germany", self: true, zone },
          { ...server, id: 1, short: "SG", name: "Singapore" },
        ],
      },
    });
  };
  // Before there's a sample, the button leaves the log's lines alone.
  send("history", { log: [{ at: 1, level: "info", text: "booted" }] });
  hello("Europe/Berlin");
  showTab("log");
  byId.get("more-figures")!.on.get("click")!({});
  assert.match(byId.get("log")!.innerHTML, /booted/);
  showTab("overview");

  const now = Math.floor(Date.now() / MINUTE) * MINUTE;
  // Each half hour EU has 40 connections in its first minute and SG in its last, 10 otherwise.
  const minutes = (busy: number, down: (slot: number) => boolean) =>
    Array.from({ length: 1440 }, (_, i) => i)
      .filter((i) => !down(Math.floor(i / 30)))
      .map((i) => ({
        ...{ at: now - (1440 - i) * MINUTE, hunters: 2, village: 0, halls: 0, msgsIn: 0 },
        ...{ bytesIn: 1000, bytesOut: 0, pdpIn: 0, refused: 0, cpu: 0.1, rss: 1, lag: 1 },
        ...{ errors: 0, logins: 0, logouts: 0, ownHunters: 1, ownVillage: 0, ownHalls: 0 },
        connections: i % 30 === busy ? 40 : 10,
      }));
  const history = () => {
    const eu = minutes(0, () => false);
    // Not there for the first two half hours, then down for one.
    const sg = minutes(29, (slot) => slot < 2 || slot === 20);
    send("history", { minutes: eu, "minutes:1": sg });
    send("history", { recent: [{ ...eu[0]!, at: now }], "recent:1": [{ ...sg[0]!, at: now }] });
  };
  history();
  hello("Europe/Berlin");
  const table = () => byId.get("figures")!.innerHTML;
  const all = (name: string) =>
    new RegExp(`>${name}</td><td .*?class="line" d="([^"]*)"`).exec(table())![1]!;
  assert.match(all("Traffic in"), /^M0 8\.0L1 8\.0L2 1\.0L.*L19 1\.0M21 1\.0L.*L47 1\.0$/);
  assert.match(all("Hunters"), /L19 1\.0M21 1\.0L/);
  // The same outage at the start of the 24 hours: SG's hours tell it was there before it.
  const edge = (hours: object[]) => {
    const eu = minutes(0, () => false);
    const sg = minutes(29, (slot) => slot < 4);
    send("history", { minutes: eu, "minutes:1": sg, "hours:1": hours });
    send("history", { recent: [{ ...eu[0]!, at: now }] });
    hello("Europe/Berlin");
    return all("Traffic in");
  };
  assert.match(edge([{ ...minutes(0, () => false)[0]!, at: now - 1500 * MINUTE }]), /^M4 1\.0L/);
  assert.match(edge([]), /^M0 8\.0L.*L3 8\.0L4 1\.0L/);
  // An hour partly within them may be from before SG's first minute.
  const straddling = { ...minutes(0, () => false)[0]!, at: now - 1450 * MINUTE };
  assert.match(edge([straddling]), /^M0 8\.0L.*L3 8\.0L4 1\.0L/);
  // This server is just back, with nothing kept: the other's lines still end now.
  send("history", { "minutes:1": minutes(0, () => false) });
  send("history", { recent: [{ ...minutes(0, () => false)[0]!, at: now }] });
  hello("Europe/Berlin");
  assert.match(table(), /class="line" d="M0 [^"]*L47 /);
  // Refused connections show unasked.
  byId.get("more-figures")!.on.get("click")!({});
  assert.doesNotMatch(table(), />Connections</);
  send("sample", {
    sample: { ...minutes(0, () => false)[0]!, at: now + 1000, refused: 40 },
    live: null,
  });
  assert.match(table(), />Connections<.*?40 refused/);
  byId.get("more-figures")!.on.get("click")!({});
  history();
  hello("Europe/Berlin");
  // What isn't added up has no gap.
  assert.equal(all("CPU").match(/M/g)!.length, 1);
  // 50 at one time, not 80: EU's own 40 is four fifths of the way up.
  assert.match(table(), />Connections<.*?class="line" d="[^"]*L47 1\.0".*?d="[^"]*L47 3\.8"/);
  assert.match(table(), /EU<\/span><span class="sub">/);

  // The clocks go on while the stream is down.
  byId.get("figures")!.innerHTML = "";
  intervals.forEach((fn) => fn());
  assert.equal(table(), "");
  source.onerror!();
  intervals.forEach((fn) => fn());
  assert.match(table(), /EU<\/span><span class="sub">/);

  history();
  hello("Not/AZone");
  assert.match(table(), /EU<\/span><\/th>/);
  assert.match(all("CPU"), /^M0/);
});

test("hidden tabs are skipped on updates and drawn from current state when switched to", () => {
  const { byId, listeners, showTab } = openPage();
  showTab("overview");
  const now = Date.now();
  const sample = (at: number, hunters: number) => ({
    at,
    hunters,
    village: 1,
    halls: 1,
    connections: 2,
    msgsIn: 10,
    bytesIn: 100,
    bytesOut: 200,
    pdpIn: 2,
    refused: 0,
    cpu: 0.1,
    rss: 1e7,
    lag: 1,
    lagMean: 0.5,
    lagP99: 1,
    ping: 100,
    errors: 0,
    logins: 1,
    logouts: 0,
  });
  const player = (name: string, at: number) => ({
    name,
    conns: 1,
    logins: 1,
    loginsHour: 1,
    dropsHour: 0,
    heardAt: at,
    bytesIn: 1,
    bytesOut: 1,
  });
  const live = (at: number, name: string) => ({
    at,
    users: 1,
    halls: ["ULUS10391/MHP2Q000"],
    groups: [{ name: "ULUS10391/MHP2Q000", members: 1 }],
    clients: { "0200000000aa": player(name, at) },
  });
  const send = (event: string, data: unknown) =>
    listeners.get(event)!({ data: JSON.stringify(data) });
  send("history", { recent: [sample(now - 5000, 2)] });
  send("history", { log: [{ at: now, level: "info", text: "booted" }] });
  send("hello", {
    release: "abc1234",
    startedAt: now - 10_000,
    everyMs: 1000,
    recent: [],
    minutes: [],
    hours: [],
    live: live(now, "Aly"),
    log: [],
  });
  assert.equal(byId.get("hunters")!.textContent, "2");
  assert.match(byId.get("figures")!.innerHTML, /<table class="figures"[^>]*>/);
  assert.match(byId.get("charts")!.children[0]!.querySelector(".svg")!.innerHTML, /<svg/);
  assert.match(byId.get("clients")!.innerHTML, /class="skel"/);
  assert.match(byId.get("log")!.innerHTML, /class="skel"/);
  // A sample while Overview is in sight leaves the hidden tabs alone.
  send("sample", { sample: sample(now + 1000, 5), live: live(now + 1000, "Bo") });
  assert.equal(byId.get("hunters")!.textContent, "5");
  assert.match(byId.get("clients")!.innerHTML, /class="skel"/);
  assert.match(byId.get("log")!.innerHTML, /class="skel"/);

  // Switching to Hunters draws the current sample, not the one when it was hidden.
  showTab("hunters");
  assert.doesNotMatch(byId.get("clients")!.innerHTML, /class="skel"/);
  assert.match(byId.get("clients")!.innerHTML, /Bo<\/button><div class="id">/);
  const figuresBefore = byId.get("figures")!.innerHTML;
  // A sample while Hunters is in sight leaves the hidden Overview alone.
  send("sample", { sample: sample(now + 2000, 7), live: live(now + 2000, "Cid") });
  assert.match(byId.get("clients")!.innerHTML, /Cid<\/button><div class="id">/);
  assert.equal(byId.get("figures")!.innerHTML, figuresBefore);
  assert.equal(byId.get("hunters")!.textContent, "5");

  // Switching back draws Overview from the newest state.
  showTab("overview");
  assert.equal(byId.get("hunters")!.textContent, "7");
  assert.notEqual(byId.get("figures")!.innerHTML, figuresBefore);

  // A log line that arrived while Log was hidden is there when it's shown.
  send("log", { at: now + 3000, level: "warn", text: "while hidden" });
  showTab("log");
  assert.match(byId.get("log")!.innerHTML, /booted/);
  assert.match(byId.get("log")!.innerHTML, /while hidden/);
  assert.equal(byId.get("log")!.children.length, 2);
});

test("log lines append incrementally, prune at the cap, and rebuild on filter or reset", async () => {
  const { byId, listeners, context } = openPage();
  const now = Date.now();
  const send = (event: string, data: unknown) =>
    listeners.get(event)!({ data: JSON.stringify(data) });
  const line = (i: number, text: string, level = "info") => ({
    at: now + i * 1000,
    level,
    text,
  });
  send("history", { log: [line(0, "first"), line(1, "second")] });
  send("hello", {
    release: "abc1234",
    startedAt: now,
    everyMs: 1000,
    recent: [],
    minutes: [],
    hours: [],
    live: null,
    log: [],
  });
  const logEl = byId.get("log")!;
  assert.equal(logEl.children.length, 2);
  const first = logEl.children[0]!;
  assert.equal(first.className, "info");

  // Incremental appends keep the nodes already there and escape the text.
  send("log", line(2, "third <b>&"));
  assert.equal(logEl.children.length, 3);
  assert.equal(logEl.children[0], first);
  assert.match(logEl.children[2]!.innerHTML, /<time>.*<\/time>third &lt;b&gt;&amp;/);
  send("log", line(3, "fourth", "warn"));
  assert.equal(logEl.children.length, 4);
  assert.equal(logEl.children[3]!.className, "warn");

  // Past the display cap the oldest nodes are pruned from the top.
  for (let i = 0; i < 2005; i++) send("log", line(10 + i, `bulk ${i}`));
  assert.equal(logEl.children.length, 2000);
  assert.match(logEl.children[1999]!.innerHTML, /bulk 2004$/);
  assert.match(logEl.children[0]!.innerHTML, /bulk 5$/);

  // Filtering replaces the view wholesale, then matching new lines append to it.
  const logQ = byId.get("log-q")!;
  const logBad = byId.get("log-bad")!;
  logQ.value = "needle";
  logBad.checked = true;
  let asked = "";
  (context as { fetch: unknown }).fetch = (url: string) => {
    asked = url;
    return Promise.resolve({
      json: () =>
        Promise.resolve([line(9000, "found needle", "warn"), line(9001, "also needle", "error")]),
    });
  };
  logBad.on.get("change")!({});
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(asked, /q=needle/);
  assert.equal(logEl.children.length, 2);
  assert.notEqual(logEl.children[0], first);
  assert.match(logEl.innerHTML, /found needle/);
  send("log", line(9002, "needle again", "warn"));
  assert.equal(logEl.children.length, 3);
  assert.match(logEl.children[2]!.innerHTML, /needle again/);
  send("log", line(9003, "needle info", "info"));
  assert.equal(logEl.children.length, 3);

  // Clearing the filter rebuilds from the whole log again.
  logQ.value = "";
  logBad.checked = false;
  logBad.on.get("change")!({});
  assert.equal(logEl.children.length, 2000);
  assert.match(logEl.children[1999]!.innerHTML, /needle info/);

  // A search answered after it's cleared doesn't bring its lines back.
  logBad.checked = true;
  logBad.on.get("change")!({});
  logBad.checked = false;
  logBad.on.get("change")!({});
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(logEl.children.length, 2000);
});

test("chart colors are cached once and refreshed only when the color scheme changes", () => {
  const { byId, listeners, showTab, propertyCalls, mediaListeners } = openPage();
  showTab("overview");
  const now = Date.now();
  const sample = (at: number, hunters: number) => ({
    at,
    hunters,
    village: 1,
    halls: 0,
    connections: 1,
    msgsIn: 1,
    bytesIn: 100,
    bytesOut: 200,
    pdpIn: 1,
    refused: 0,
    cpu: 0.1,
    rss: 1e7,
    lag: 1,
    lagMean: 0.5,
    lagP99: 1,
    ping: 100,
    errors: 0,
    logins: 1,
    logouts: 0,
  });
  const live = (at: number) => ({ at, users: 0, halls: [], groups: [], clients: {} });
  const send = (event: string, data: unknown) =>
    listeners.get(event)!({ data: JSON.stringify(data) });
  send("history", { recent: [sample(now, 1)] });
  send("hello", {
    release: "abc1234",
    startedAt: now,
    everyMs: 1000,
    recent: [],
    minutes: [],
    hours: [],
    live: live(now),
    log: [],
  });
  const firstSvg = byId.get("charts")!.children[0]!.querySelector(".svg")!.innerHTML;
  const afterFirst = propertyCalls();
  assert.ok(afterFirst > 1);
  for (let i = 1; i <= 5; i++)
    send("sample", { sample: sample(now + i * 1000, i + 1), live: live(now + i * 1000) });
  assert.equal(propertyCalls(), afterFirst);
  assert.notEqual(byId.get("charts")!.children[0]!.querySelector(".svg")!.innerHTML, firstSvg);

  // A color-scheme change clears the cache and redraws; the next frames reuse it again.
  const scheme = mediaListeners.get("(prefers-color-scheme: dark)");
  assert.ok(scheme && scheme.size > 0);
  for (const fn of scheme!) fn();
  const afterRefresh = propertyCalls();
  assert.ok(afterRefresh > afterFirst);
  send("sample", { sample: sample(now + 6000, 7), live: live(now + 6000) });
  assert.equal(propertyCalls(), afterRefresh);
});

test("charts group by the local day across a clock change, and lines end on a whole unit", () => {
  const zone = process.env.TZ;
  process.env.TZ = "Europe/Warsaw";
  try {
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
      })) as Sample[];
      const days = group(list, DAY);
      assert.ok(days.every((g) => midnight(g.at)));
      const changed = days.find((g) => g.at === change.getTime())!;
      assert.equal(changed.logins, hours);
      // Half an hour into the day, a line's last point is still the last 24 hours'.
      assert.equal(days.at(-1)!.hunters, 3);
      const line = groupLine(list, DAY);
      assert.equal(line.at(-1)!.hunters, 40);
      assert.equal(line.at(-1)!.logins, 24);
      assert.equal(line.at(-1)!.at, days.at(-1)!.at);

      const wide = timeTicks(days[1]!.at, days.at(-1)!.at, 5);
      assert.equal(wide.step, 7 * DAY);
      assert.equal(wide.at.length, 5);
      assert.ok(wide.at.every(midnight));
      assert.equal(timeTicks(days[1]!.at, days.at(-1)!.at, 3).step, 10 * DAY);
      // A day's labels stay on 00:00 and 12:00 over the change.
      const noon = change.getTime() + 15 * HOUR;
      const short = timeTicks(noon - DAY, noon, 3);
      assert.deepEqual(
        short.at.map((t) => new Date(t).getHours()),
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

interface SseData {
  release?: string;
  recent?: unknown[];
  minutes?: unknown[];
  log?: unknown[];
  sample?: { hunters: number; cpu: number };
  live?: { groups: unknown[]; clients: Record<string, unknown> };
  [key: string]: unknown;
}

/** Reads server-sent events from /events until the hello and `more` after it have come. */
function events(port: number, more: number): Promise<{ event: string; data: SseData }[]> {
  return new Promise((resolve, reject) => {
    const got: { event: string; data: SseData }[] = [];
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
          const data = JSON.parse(/^data: (.*)$/m.exec(block)![1]!) as SseData;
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
  const history: Record<string, unknown[]> = {};
  for (const { event, data } of got.slice(0, at)) {
    assert.equal(event, "history");
    for (const [k, list] of Object.entries(data)) (history[k] ??= []).push(...(list as unknown[]));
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
    const first = /id="first">(.*?)<\/script>/.exec(page.body)![1]!;
    assert.equal(JSON.parse(first).release, "abc1234");
    assert.deepEqual(JSON.parse(first).live.groups, []);
    assert.equal(
      page.body.replace(first, () => "null"),
      DASHBOARD_HTML,
    );

    const stats = await get(server.statsPort, "/stats");
    assert.equal(JSON.parse(stats.body).release, "abc1234");
    assert.equal((await get(server.statsPort, "/nothing")).status, 404);

    server.book.add("one line at least");
    const { history, rest } = await opening(server.statsPort, 1);
    const [hello, sample] = rest;
    assert.equal(hello!.event, "hello");
    assert.equal((history.log!.at(-1) as { text: string }).text, "one line at least");
    assert.equal(hello!.data.release, "abc1234");
    assert.ok(Array.isArray(hello!.data.recent));
    assert.ok(Array.isArray(hello!.data.minutes));
    assert.deepEqual(hello!.data.live!.groups, []);
    assert.equal(sample!.event, "sample");
    assert.equal(sample!.data.sample!.hunters, 0);
    assert.equal(typeof sample!.data.sample!.cpu, "number");
    assert.deepEqual(sample!.data.live!.clients, {});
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

test("WaitingEvents bounds samples, peer updates, and logs while keeping recent samples intact", () => {
  const waiting = new WaitingEvents();
  for (let i = 0; i < WAITING_SAMPLES + 5; i++) waiting.push("sample", `s${i}`);
  for (let i = 0; i < WAITING_SAMPLES + 3; i++) waiting.push("other", `o1-${i}`, 1);
  waiting.push("other", "o2-0", 2);
  for (let i = 0; i < WAITING_LOGS + 25; i++) waiting.push("log", `l${i}`);
  const out: string[] = [];
  assert.equal(
    waiting.drain((frame) => {
      out.push(frame);
      return true;
    }),
    true,
  );
  assert.equal(out.length, WAITING_LOGS + WAITING_SAMPLES + WAITING_SAMPLES + 1);
  assert.equal(out[0], "l25");
  assert.equal(out[WAITING_LOGS - 1], `l${WAITING_LOGS + 24}`);
  assert.equal(out[WAITING_LOGS], "s5");
  assert.equal(out[WAITING_LOGS + WAITING_SAMPLES - 1], `s${WAITING_SAMPLES + 4}`);
  assert.equal(out[WAITING_LOGS + WAITING_SAMPLES], "o1-3");
  assert.equal(out.at(-2), `o1-${WAITING_SAMPLES + 2}`);
  assert.equal(out.at(-1), "o2-0");

  // Stops draining immediately once the sender returns false.
  let seen = 0;
  assert.equal(
    waiting.drain(() => {
      seen++;
      return seen < 2;
    }),
    false,
  );
  assert.equal(seen, 2);
});

test("multiple /events viewers all receive live broadcasts", async () => {
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statsPort: 0,
    flushMs: 0,
    sampleMs: 25,
  });
  try {
    const [a, b] = await Promise.all([opening(server.statsPort, 1), opening(server.statsPort, 1)]);
    assert.equal(a.rest[0]!.event, "hello");
    assert.equal(b.rest[0]!.event, "hello");
    assert.equal(a.rest[1]!.event, "sample");
    assert.equal(b.rest[1]!.event, "sample");
  } finally {
    await server.close();
  }
});
