/**
 * Whetstone's Cloudflare Worker (wrangler.jsonc). Every page, script and image
 * is a free static asset; only `/online.json` and `/e` (`run_worker_first`), and
 * addresses no asset answers, run this script: the online count in online.ts
 * and the builder's events in ../analytics/worker.ts.
 */
import { EVENT_PATH } from "../analytics/events.js";
import { handleEvent, type EventEnv } from "../analytics/worker.js";
import { handleOnline, ONLINE_PATH, type OnlineEnv } from "./online.js";

interface Env extends EventEnv, OnlineEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === ONLINE_PATH) return handleOnline(request, env);
    if (pathname === EVENT_PATH) return handleEvent(request, env);
    return env.ASSETS.fetch(request);
  },
};
