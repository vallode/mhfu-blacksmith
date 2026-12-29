/**
 * Prints how patching is going: the builder's funnel, discs,
 * run times and failures, from the whetstone_events Analytics Engine dataset
 * (worker.ts writes it) over Cloudflare's SQL API.
 *
 *   CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… pnpm analytics [--days 7] [--host <host>] [--testing]
 *
 * The token needs Account > Account Analytics > Read. --host is the address
 * counted, production by default. Visits with the address's testing options
 * (?pact-test, …) are left out unless --testing.
 *
 * Counts are of events, weighted by Analytics Engine's sampling
 * (`_sample_interval`); "sessions" are distinct browser-tab visits.
 */
import { parseArgs } from "node:util";
import { column, type BlobName, type DoubleName, type EventName } from "./events.js";

const DATASET = "whetstone_events";

const { values: args } = parseArgs({
  options: {
    days: { type: "string", default: "7" },
    host: { type: "string", default: "whetstone.vallode.com" },
    testing: { type: "boolean", default: false },
  },
});
const days = Number(args.days);
if (!Number.isInteger(days) || days < 1 || days > 90) {
  throw new Error("--days is a whole number from 1 to 90 (Analytics Engine keeps 3 months)");
}
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
if (!account || !token) {
  console.error("Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (Account Analytics: Read).");
  process.exit(1);
}
if (!/^[a-z0-9.-]+(:\d+)?$/i.test(args.host)) throw new Error("--host is a host name");

/** A column by its name in events.ts. */
const c = (name: BlobName | DoubleName) => column(name);
const n = "SUM(_sample_interval)";
const sessions = "COUNT(DISTINCT index1)";
const scope = [
  `timestamp > NOW() - INTERVAL '${days}' DAY`,
  `${c("host")} = '${args.host}'`,
  ...(args.testing ? [] : [`${c("testing")} = ''`]),
].join(" AND ");

/** Events of some kinds, in scope. */
function from(events: EventName[], extra = ""): string {
  const kinds = events.map((event) => `'${event}'`).join(", ");
  return `FROM ${DATASET} WHERE ${scope} AND ${c("event")} IN (${kinds})${extra ? ` AND ${extra}` : ""}`;
}

type Row = Record<string, string | number>;

async function sql(query: string): Promise<Row[]> {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: `${query} FORMAT JSON`,
    },
  );
  const text = await response.text();
  if (!response.ok) throw new Error(`Analytics Engine said ${response.status}: ${text}\n${query}`);
  return (JSON.parse(text) as { data: Row[] }).data;
}

/** Prints a table; a query Analytics Engine refuses is reported, and the rest still print. */
async function table(title: string, query: () => Promise<Row[]>): Promise<void> {
  console.log(`\n${title}`);
  try {
    const rows = await query();
    if (rows.length === 0) console.log("  (nothing yet)");
    else console.table(rows);
  } catch (error) {
    console.log(`  (failed: ${(error as Error).message})`);
  }
}

console.log(`Whetstone patching, the last ${days} days on ${args.host}`);

await table("Funnel (sessions)", async () => {
  const stages: [string, EventName, string?][] = [
    ["opened the builder", "builder"],
    ["checked a disc", "disc"],
    ["disc accepted", "disc", `${c("ok")} = 1`],
    ["started patching", "run_start"],
    ["patched", "run_done", `${c("ok")} = 1`],
    ["downloaded the ISO", "download", `${c("detail")} = 'iso'`],
    ["updated their own file", "run_done", `${c("detail")} = 'in-place'`],
  ];
  const rows = [];
  for (const [stage, event, extra] of stages) {
    const found = await sql(`SELECT ${sessions} AS sessions ${from([event], extra)}`);
    rows.push({ stage, sessions: Number(found[0]?.sessions ?? 0) });
  }
  const top = rows[0]?.sessions || 1;
  return rows.map((r) => ({ ...r, "of builder": `${Math.round((r.sessions / top) * 100)}%` }));
});

await table("Discs checked", () =>
  sql(
    `SELECT ${c("region")} AS region, ${c("discId")} AS disc, ${c("detail")} AS outcome, ${sessions} AS sessions ${from(["disc"])} GROUP BY region, disc, outcome ORDER BY sessions DESC`,
  ),
);
await table("Discs that can't be updated", () =>
  sql(
    `SELECT ${c("error")} AS reason, ${sessions} AS sessions ${from(["disc"], `${c("error")} != ''`)} GROUP BY reason ORDER BY sessions DESC`,
  ),
);
await table("Updated from", () =>
  sql(
    `SELECT ${c("from")} AS version, ${sessions} AS sessions ${from(["disc"], `${c("from")} != ''`)} GROUP BY version ORDER BY sessions DESC`,
  ),
);
await table("By day", () =>
  sql(
    `SELECT toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, ${n} AS patched, ${sessions} AS sessions ${from(["run_done"], `${c("ok")} = 1`)} GROUP BY day ORDER BY day`,
  ),
);
await table("Countries (patched)", () =>
  sql(
    `SELECT ${c("country")} AS country, ${sessions} AS sessions ${from(["run_done"])} GROUP BY country ORDER BY sessions DESC LIMIT 15`,
  ),
);
await table("Run times", () =>
  sql(
    `SELECT ${c("device")} AS device, ${c("os")} AS os, ${n} AS runs, ` +
      `quantileWeighted(0.5, ${c("ms")}, _sample_interval) / 1000 AS median_s, ` +
      `quantileWeighted(0.9, ${c("ms")}, _sample_interval) / 1000 AS p90_s ` +
      `${from(["run_done"])} GROUP BY device, os ORDER BY runs DESC`,
  ),
);
// A run that started and never ended: the tab was closed, or the browser ran out of memory.
await table("Runs by how they ended", () =>
  sql(
    `SELECT ${c("device")} AS device, ${c("event")} AS event, ${n} AS runs ${from(["run_start", "run_done", "run_error"])} GROUP BY device, event ORDER BY device, event`,
  ),
);
await table("Failures", () =>
  sql(
    `SELECT ${c("event")} AS event, ${c("error")} AS error, ${c("os")} AS os, ${c("browser")} AS browser, ${n} AS times ${from(["disc_error", "run_error", "update_error", "js_error"])} GROUP BY event, error, os, browser ORDER BY times DESC LIMIT 25`,
  ),
);
