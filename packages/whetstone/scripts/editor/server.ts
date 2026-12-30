/**
 * The Guild perks and Hunter's Pact editor: a local page that draws the chart
 * from `blob/perks-chart.h` and the pacts from `blob/pact.c`, and saves your
 * changes back into them (tables.ts). Run it with
 *
 *   pnpm --filter whetstone editor [--port 4319]
 *
 * and open the address it prints. Saving writes the C only; "Check" then
 * rebuilds the blob objects (blob/build.mjs) and runs the perk and pact tests.
 * Perks can be added and deleted: they're paired across a save by their save
 * bit (`perk_bit`), not their place.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readData } from "game-data";
import { readChart, readPact, writeChart, writePact, type Chart, type Pact } from "./tables.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, "../..");
const ROOT = path.resolve(PKG, "../..");
const CHART = path.join(PKG, "blob/perks-chart.h");
const PACT = path.join(PKG, "blob/pact.c");
const IMAGES = path.join(ROOT, "apps/blacksmith/public/images");
const portArg = process.argv.indexOf("--port");
const PORT = portArg > 0 ? Number(process.argv[portArg + 1]) : 4319;

const hash = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 12);

interface ItemDoc {
  colors: string[];
  items: { id: number; icon: number; color: number; name?: { en?: string } | string }[];
}
function items() {
  const doc = readData<ItemDoc>(path.join(ROOT, "data"), "items.json");
  return {
    colors: doc.colors,
    items: doc.items.map((i) => ({
      id: i.id,
      icon: i.icon,
      color: i.color,
      name: typeof i.name === "string" ? i.name : (i.name?.en ?? `Item ${i.id}`),
    })),
  };
}

interface QuestDoc {
  quests: { id: number; hub: string; rank: string; stars: number; clear_points: number }[];
}
/**
 * Guild Points a cleared quest pays, by hub, rank and stars: a Guild quest its
 * clear points, a Village quest half of them (guild.perks pays them on top).
 */
function income() {
  const rows = new Map<
    string,
    { hub: string; rank: string; stars: number; quests: number; total: number }
  >();
  for (const hub of ["guild", "village"]) {
    const doc = readData<QuestDoc>(path.join(ROOT, "data"), "quests", `${hub}.json`);
    for (const q of doc.quests) {
      if (!q.clear_points) continue;
      const key = `${hub}:${q.rank}:${q.stars}`;
      const row = rows.get(key) ?? { hub, rank: q.rank, stars: q.stars, quests: 0, total: 0 };
      row.quests++;
      row.total += hub === "village" ? Math.floor(q.clear_points / 2) : q.clear_points;
      rows.set(key, row);
    }
  }
  return [...rows.values()]
    .map((r) => ({
      hub: r.hub,
      rank: r.rank,
      stars: r.stars,
      quests: r.quests,
      points: Math.round(r.total / r.quests),
    }))
    .sort((a, b) => a.hub.localeCompare(b.hub) || a.stars - b.stars);
}

/** tsx, run as the repo runs a dependency's binary. */
const TSX = ["pnpm", ["exec", "tsx"]] as const;

/**
 * What a run depends on besides pact.c's text: the C it includes (its
 * `pact-*.c` parts and the headers), the committed blob objects (Check
 * rebuilds them), the harness and the simulator. Their times, as a key.
 */
function simStamp() {
  const blob = path.join(PKG, "blob");
  const files = [
    ...readdirSync(blob)
      .filter((f) => /\.[ch]$/.test(f))
      .map((f) => path.join(blob, f)),
    ...readdirSync(path.join(PKG, "src/blob")).map((f) => path.join(PKG, "src/blob", f)),
    path.join(PKG, "test/pact-harness.ts"),
    path.join(HERE, "simulate.ts"),
  ];
  return files.map((f) => (existsSync(f) ? statSync(f).mtimeMs : 0)).join();
}

/** The odds, run once per source, settings and objects. */
const simCache = new Map<string, unknown>();
function simulate(body: { pact: Pact; quests: number; perks: number }): Promise<unknown> {
  const source = writePact(readFileSync(PACT, "utf8"), body.pact);
  const quests = Math.max(50, Math.min(5000, Math.round(body.quests) || 500));
  const req = { source, quests, perks: body.perks >>> 0 };
  const key = hash(JSON.stringify(req) + simStamp());
  if (simCache.has(key)) return Promise.resolve(simCache.get(key));
  return new Promise((resolve) => {
    const child = execFile(
      TSX[0],
      [...TSX[1], path.join(HERE, "simulate.ts")],
      { cwd: PKG, maxBuffer: 64 << 20, timeout: 600_000 },
      (err, stdout, stderr) => {
        let out: unknown;
        try {
          out = JSON.parse(stdout);
        } catch {
          out = { error: `${err?.message ?? ""}\n${stderr}`.trim() };
        }
        if (!(out as { error?: string }).error) {
          if (simCache.size >= 50) simCache.delete(simCache.keys().next().value!);
          simCache.set(key, out);
        }
        resolve(out);
      },
    );
    child.stdin?.end(JSON.stringify(req));
  });
}

function load() {
  const chartSrc = readFileSync(CHART, "utf8");
  const pactSrc = readFileSync(PACT, "utf8");
  return {
    chart: readChart(chartSrc),
    pact: readPact(pactSrc),
    versions: { chart: hash(chartSrc), pact: hash(pactSrc) },
  };
}

/** Where a name turns up in the code, tests and docs: what a rename leaves behind. */
const SEARCHED = ["packages/whetstone", "packages/randomfu", "apps/whetstone"];
const SKIP = new Set(["node_modules", ".cache", "assets", "perks-chart.h"]);
function mentions(names: string[]): Record<string, string[]> {
  const out: Record<string, string[]> = Object.fromEntries(names.map((n) => [n, []]));
  if (!names.length) return out;
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      if (SKIP.has(f) || f.startsWith(".")) continue;
      const p = path.join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|c|h|md|mjs|html)$/.test(f) && !/-object\.ts$/.test(f)) {
        const lines = readFileSync(p, "utf8").split("\n");
        lines.forEach((line, i) => {
          for (const n of names) {
            if (line.includes(n)) out[n]!.push(`${path.relative(ROOT, p)}:${i + 1}`);
          }
        });
      }
    }
  };
  for (const d of SEARCHED) if (existsSync(path.join(ROOT, d))) walk(path.join(ROOT, d));
  return out;
}

function save(body: { chart: Chart; pact: Pact; versions: { chart: string; pact: string } }) {
  const chartSrc = readFileSync(CHART, "utf8");
  const pactSrc = readFileSync(PACT, "utf8");
  if (hash(chartSrc) !== body.versions.chart || hash(pactSrc) !== body.versions.pact) {
    return {
      status: 409,
      json: { error: "The files changed on disk since you loaded them. Reload to see them." },
    };
  }
  const oldChart = readChart(chartSrc);
  const oldPact = readPact(pactSrc);
  const newChart = writeChart(chartSrc, body.chart);
  const newPact = writePact(pactSrc, body.pact);
  if (newChart !== chartSrc) writeFileSync(CHART, newChart);
  if (newPact !== pactSrc) writeFileSync(PACT, newPact);
  // Perks are paired by save bit: their places move when perks come or go.
  const byBit = new Map(body.chart.perks.map((p, i) => [p.bit ?? i, p]));
  const renamed = [
    ...oldChart.perks
      .filter((p) => p.name && byBit.has(p.bit) && p.name !== byBit.get(p.bit)!.name)
      .map((p) => p.name),
    ...oldPact.penalties
      .filter((p, i) => p.name && p.name !== body.pact.penalties[i]!.name)
      .map((p) => p.name),
  ];
  return {
    status: 200,
    json: {
      ...load(),
      written: [
        newChart !== chartSrc && "blob/perks-chart.h",
        newPact !== pactSrc && "blob/pact.c",
      ].filter(Boolean),
      renamed: mentions(renamed),
      removed: mentions(oldChart.perks.filter((p) => !byBit.has(p.bit)).map((p) => p.name)),
    },
  };
}

/** Rebuilds the blob objects and runs the perk and pact tests. */
function check(): Promise<{ ok: boolean; output: string }> {
  const run = (cmd: string, args: string[]) =>
    new Promise<{ ok: boolean; output: string }>((resolve) => {
      execFile(
        cmd,
        args,
        {
          cwd: PKG,
          maxBuffer: 64 << 20,
          timeout: 600_000,
          env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
        },
        (err, stdout, stderr) =>
          resolve({ ok: !err, output: `$ ${[cmd, ...args].join(" ")}\n${stdout}${stderr}` }),
      );
    });
  return (async () => {
    const build = await run("node", ["blob/build.mjs"]);
    if (!build.ok) return build;
    const tests = readdirSync(path.join(PKG, "test"))
      .filter((f) => /^(perks|pact|editor-tables).*\.test\.ts$/.test(f))
      .map((f) => `test/${f}`);
    simCache.clear();
    const test = await run(TSX[0], [...TSX[1], "--test", "--test-reporter=dot", ...tests]);
    // The dot reporter: a line of . and X per batch; count them, keep the failures.
    const lines = test.output.split("\n");
    const dots = lines.filter((l) => /^[.X]+$/.test(l)).join("");
    const passed = dots.replace(/X/g, "").length;
    const failed = dots.length - passed;
    const tail = [
      `${passed} passed, ${failed} failed`,
      ...lines.filter((l) => !/^[.X]*$/.test(l)),
    ].join("\n");
    return { ok: test.ok, output: `${build.output.split("\n").slice(-15).join("\n")}\n${tail}` };
  })();
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
};
const send = (
  res: ServerResponse,
  status: number,
  body: string | Buffer,
  type = "application/json",
) => {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
};
const readBody = (req: IncomingMessage) =>
  new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });

/**
 * Only this page may use the server: a request must name it as its host (no
 * DNS rebinding), come from its own origin if from any, and a POST must be
 * JSON (a form or another site's no-cors fetch can't send that).
 */
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
function allowed(req: IncomingMessage) {
  if (!HOSTS.has(req.headers.host ?? "")) return false;
  const origin = req.headers.origin;
  if (origin && !HOSTS.has(origin.replace(/^http:\/\//, ""))) return false;
  if (req.method === "POST" && !/^application\/json\b/.test(req.headers["content-type"] ?? ""))
    return false;
  return true;
}

const server = createServer((req, res) => {
  void (async () => {
    try {
      if (!allowed(req)) return send(res, 403, JSON.stringify({ error: "not this editor's page" }));
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method === "GET" && url.pathname === "/api/data") {
        return send(res, 200, JSON.stringify({ ...load(), items: items(), income: income() }));
      }
      if (req.method === "POST" && url.pathname === "/api/save") {
        const { status, json } = save(JSON.parse(await readBody(req)));
        return send(res, status, JSON.stringify(json));
      }
      if (req.method === "POST" && url.pathname === "/api/simulate") {
        return send(res, 200, JSON.stringify(await simulate(JSON.parse(await readBody(req)))));
      }
      if (req.method === "POST" && url.pathname === "/api/check") {
        return send(res, 200, JSON.stringify(await check()));
      }
      const icon = /^\/images\/(item-\d+\.png)$/.exec(url.pathname);
      if (icon) {
        const p = path.join(IMAGES, icon[1]!);
        return existsSync(p)
          ? send(res, 200, readFileSync(p), TYPES[".png"])
          : send(res, 404, "{}");
      }
      const file =
        url.pathname === "/"
          ? "page.html"
          : url.pathname === "/fog-lab"
            ? "fog-lab.html"
            : url.pathname.slice(1);
      if (/^(page|fog-lab)\.(html|js|css)$/.test(file)) {
        return send(res, 200, readFileSync(path.join(HERE, file)), TYPES[path.extname(file)]);
      }
      send(res, 404, JSON.stringify({ error: "not found" }));
    } catch (e) {
      send(res, 500, JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
    }
  })();
});
// Local only: the page writes into the repo.
server.listen(PORT, "127.0.0.1", () => {
  console.log(`Guild perks and Hunter's Pact editor: http://localhost:${PORT}/`);
});
