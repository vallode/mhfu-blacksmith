/** The stats port, for whoever runs the server: the dashboard, its events, /stats and the records. */
import http from "node:http";
import { DASHBOARD_HTML } from "../dashboard.js";
import { handleRecords, RECORDS_PATHS } from "../records-api.js";
import type { Context } from "./context.js";
import { Access } from "./access.js";
import { DashboardStream } from "./dashboard-stream.js";
import { guarded } from "./http.js";
import type { Monitoring } from "./monitoring.js";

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
      if (RECORDS_PATHS.has(url.pathname)) {
        handleRecords(url, res, book, kept).catch((error) => {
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
        res.end(DASHBOARD_HTML);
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
