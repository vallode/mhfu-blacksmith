/**
 * The public status port: how many hunters are where, for anyone, and the
 * bot's signed API (api.ts, boards.ts, ping.ts). Anyone may ask, so it says
 * little and holds few connections, briefly.
 */
import http from "node:http";
import {
  API_PATHS,
  MAX_BODY,
  Replays,
  SIGNATURE_HEADER,
  handleApi,
  verify,
  type ApiReply,
} from "../api.js";
import { BOARD_PATHS, handleBoards } from "../boards.js";
import { Live } from "../live.js";
import { handlePing, PING_PATH, publicPing, type PingParts } from "../ping.js";
import type { Context } from "./context.js";
import {
  REFUSED_LOG_MS,
  STATUS_CHECK_MS,
  STATUS_HEADERS_MS,
  STATUS_MAX,
  STATUS_PER_IP,
  STATUS_REQUEST_MS,
  capPerAddress,
  guarded,
  readBody,
  sparingLog,
} from "./http.js";
import type { Linking } from "./linking.js";

/** Whether a request came from this machine, as the tunnel's do. */
const isLocal = ({ remoteAddress = "" }: http.IncomingMessage["socket"]) =>
  /^(127\.|::1$|::ffff:127\.)/.test(remoteAddress);

const isApi = (path: string) => API_PATHS.has(path) || BOARD_PATHS.has(path) || path === PING_PATH;

/** The bot's API: answers a POST to one of its paths. */
function apiHandler(context: Context, linking: Linking): http.RequestListener {
  const { hub, log, options, pings, sockets } = context;
  const { linker, marks, stats, store } = linking;
  const live = new Live(store, () => hub.linkedOnline());
  /** /ping (ping.ts): the linked hunters' connections, as their far ends, and `ss` on both ports. */
  const pingParts: PingParts = {
    hunters: (discordId) => linker.hunters(discordId),
    online: (hunters) =>
      hub.linkedLinks(hunters).map(({ links, ...login }) => ({
        ...login,
        peers: sockets.peersOf(links),
      })),
    tcpInfo: () => pings.tcpInfo(),
    measureFar: (player) => hub.measureFar(player),
  };
  const replays = new Replays();
  const refused = sparingLog((line) => log(line), REFUSED_LOG_MS);

  const answerTo = (body: string | undefined): http.RequestListener =>
    guarded(hub, (req, res) => {
      const path = req.url!;
      if (body === undefined) return void res.writeHead(413).end();
      const given = req.headers[SIGNATURE_HEADER];
      const header = typeof given === "string" ? given : "";
      const nowS = Math.floor(Date.now() / 1000);
      const signed = verify(options.linkSecret!, header, "POST", path, body, nowS);
      // Only /link carries a unique Discord interaction token per request; other bot
      // endpoints have no nonce, so two genuine calls in the same second share a signature.
      const once = path === "/link";
      if (!signed || (once && !replays.take(header, nowS))) {
        // The bot shows any failure as the server not answering: a wrong secret or a clock off.
        refused(`api ${path}: refused, ${signed ? "replayed" : "bad"} signature`);
        return void res.writeHead(401).end();
      }
      const answer = (reply: ApiReply) => {
        if (once && reply.status >= 500) replays.forget(header);
        if (reply.status >= 400) log(`api ${path}: ${reply.status}`);
        res.writeHead(reply.status, { "Content-Type": "application/json" });
        res.end(reply.json === undefined ? "" : JSON.stringify(reply.json));
      };
      if (path === PING_PATH)
        return void handlePing(pingParts, body).then(answer, (error) => {
          hub.failed(error, undefined, `http ${path}`);
          answer({ status: 500 });
        });
      try {
        answer(
          BOARD_PATHS.has(path)
            ? handleBoards(stats, store, path, body, Date.now())
            : handleApi(linker, path, body, live, marks),
        );
      } catch (error) {
        if (once) replays.forget(header);
        throw error;
      }
    });

  return (req, res) => {
    readBody(req, MAX_BODY).then(
      (body) => answerTo(body)(req, res),
      () => res.writeHead(400).end(),
    );
  };
}

/** What /status says. */
function statusJson({ hub, peers, pings, servers }: Context) {
  const { all: counts, own: ownCounts } = hub.countsBoth();
  const own = pings.now(Date.now(), ownCounts.hunters);
  const others = servers?.pings(peers!.stats()) ?? [];
  const pingMs = publicPing([...(own ? [own] : []), ...others], counts.hunters);
  return { ...counts, pingMs };
}

export function statusPort(context: Context): http.Server {
  const api = context.linking && apiHandler(context, context.linking);
  const { apiLocal } = context.options;
  const status = http.createServer(
    { connectionsCheckingInterval: STATUS_CHECK_MS },
    guarded(context.hub, (req, res) => {
      res.shouldKeepAlive = false;
      if (
        req.method === "POST" &&
        api &&
        isApi(req.url ?? "") &&
        (!apiLocal || isLocal(req.socket))
      ) {
        api(req, res);
        return;
      }
      if (req.method !== "GET" || req.url !== "/status") {
        res.writeHead(404).end();
        return;
      }
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(statusJson(context)));
    }),
  );
  status.maxConnections = STATUS_MAX;
  status.headersTimeout = STATUS_HEADERS_MS;
  status.requestTimeout = STATUS_REQUEST_MS;
  capPerAddress(status, STATUS_PER_IP);
  status.setTimeout(5000, (socket) => socket.destroy());
  return status;
}
