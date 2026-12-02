/**
 * Whetstone's Cloudflare Worker (wrangler.jsonc). About and FAQ are served as
 * free static assets; only the builder page, its scripts and `/invite` run this
 * script (`run_worker_first`), enforcing the invite gate in gate.ts.
 */
import { handleInviteRequest, type InviteEnv } from "./gate.js";

export default {
  fetch(request: Request, env: InviteEnv): Promise<Response> {
    return handleInviteRequest(request, env);
  },
};
