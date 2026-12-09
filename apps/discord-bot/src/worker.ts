/**
 * The Worker's entry (wrangler.jsonc): the bot over the index built from
 * data/ (scripts/build-index.ts, run before every build and check), and the
 * Durable Object classes of its COLOR_LIMITER and STATUS_MESSAGE bindings.
 */
import { createBot } from "./bot.js";
import index from "./generated/index.json" with { type: "json" };
import type { BotIndex } from "./types.js";

export { StatusMessage } from "./adhoc-status.js";
export { ColorLimiter } from "./color-limit.js";

export default createBot(index as BotIndex);
