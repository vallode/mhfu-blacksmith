/**
 * Whetstone's Cloudflare Worker (wrangler.jsonc). About and FAQ are served as
 * free static assets; only the builder page, its scripts, `/invite` and
 * `/online.json` run this script (`run_worker_first`): the invite gate in
 * gate.ts, and the online count in online.ts.
 */
import { handleInviteRequest, type InviteEnv } from "./gate.js";
import { handleOnline, ONLINE_PATH, type OnlineEnv } from "./online.js";

export default {
  fetch(request: Request, env: InviteEnv & OnlineEnv): Promise<Response> {
    if (new URL(request.url).pathname === ONLINE_PATH) return handleOnline(env);
    return handleInviteRequest(request, env);
  },
};
