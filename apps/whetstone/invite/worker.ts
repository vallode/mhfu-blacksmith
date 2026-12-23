/**
 * Whetstone's Cloudflare Worker (wrangler.jsonc). About and FAQ are served as
 * free static assets; only the builder page, its scripts, `/invite` and
 * `/online.json` and `/e` run this script (`run_worker_first`): the invite gate
 * in gate.ts, the online count in online.ts, and the builder's events in
 * ../analytics/worker.ts.
 */
import { EVENT_PATH } from "../analytics/events.js";
import { handleEvent } from "../analytics/worker.js";
import { handleInviteRequest, type InviteEnv } from "./gate.js";
import { handleOnline, ONLINE_PATH, type OnlineEnv } from "./online.js";

export default {
  fetch(request: Request, env: InviteEnv & OnlineEnv): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === ONLINE_PATH) return handleOnline(env);
    if (pathname === EVENT_PATH) return handleEvent(request, env);
    return handleInviteRequest(request, env);
  },
};
