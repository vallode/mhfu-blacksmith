/** The stats port, for whoever runs the server: the dashboard, its events, /stats and the records. */
import http from "node:http";
import { dashboardPage } from "../dashboard.js";
import { hunterPart, joinParts, readMac, readPart } from "../hunter-file.js";
import { handleRecords, RECORDS_PATHS } from "../records-api.js";
import type { Context } from "./context.js";
import { Access } from "./access.js";
import { DashboardStream } from "./dashboard-stream.js";
import { guarded } from "./http.js";
import type { Monitoring } from "./monitoring.js";

/** A hunter's file, from every server's records. */
async function answerHunter(
  url: URL,
  res: http.ServerResponse,
  { hub, kept, peers, servers, options }: Context,
): Promise<void> {
  const mac = readMac(url.searchParams.get("mac"));
  if (!mac) return void res.writeHead(400).end("mac=<MAC>\n");
  const now = Date.now();
  const far = (servers?.view(peers!.stats(), { startedAt: 0 }) ?? []).filter((v) => !v.self);
  const [own, ...others] = await Promise.all([
    kept &&
      hunterPart(mac, kept, now).catch((error): undefined => {
        hub.failed(error, undefined, "http /hunter");
      }),
    ...far.map(async ({ id }) => [id, readPart(await peers!.askHunter(id, mac))] as const),
  ]);
  const self = options.linked?.self;
  const all = [[self ?? 0, own] as const, ...others];
  const file = joinParts(
    all.flatMap(([id, part]) => (part ? [[id, part] as const] : [])),
    all.flatMap(([id, part]) => (part ? [] : [id])),
    now,
  );
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(file));
}

export function statsPort(context: Context, monitoring: Monitoring): http.Server {
  const { hub, book, kept, log, options } = context;
  const stream = new DashboardStream(context, monitoring);
  const access =
    options.access &&
    new Access({ ...options.access, fetcher: options.fetcher, log: (line) => log(line, "warn") });
  const answer = guarded(hub, (req, res) => {
    if (req.method !== "GET") {
      res.writeHead(405).end();
      return;
    }
    const url = new URL(req.url ?? "/", "http://stats");
    if (url.pathname === "/stats") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(monitoring.statsJson()));
      return;
    }
    if (RECORDS_PATHS.has(url.pathname) || url.pathname === "/hunter") {
      const answered =
        url.pathname === "/hunter"
          ? answerHunter(url, res, context)
          : handleRecords(url, res, book, kept);
      answered.catch((error) => {
        // Whoever asked has gone away: no fault of the server's.
        if ((error as NodeJS.ErrnoException).code === "ERR_STREAM_PREMATURE_CLOSE") return;
        hub.failed(error, undefined, `http ${req.url}`);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      return;
    }
    if (req.url === "/") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(dashboardPage(stream.hello()));
      return;
    }
    if (req.url === "/events") {
      stream.open(res);
      return;
    }
    res.writeHead(404).end();
  });
  if (!access) return http.createServer(answer);
  return http.createServer((req, res) => {
    void access.allows(req).then((allowed) => {
      if (allowed) answer(req, res);
      else res.writeHead(403).end("Log in through Cloudflare Access.\n");
    });
  });
}
