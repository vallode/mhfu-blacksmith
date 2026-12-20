/**
 * The bot's Worker: Discord's interactions endpoint. Every request is
 * checked against the application's public key, then answered:
 *
 * - autocomplete keystrokes with the best matching names;
 * - /monster, /item, /weapon, /quest and /settings at once, from the bundled index
 *   and randomfu's settings module;
 * - "Look up in Blacksmith" on a message, and its Post buttons
 *   (message-lookup.ts);
 * - a press of a monster reply's tab buttons, or a pick from its rank menu,
 *   by editing that reply (or, for someone other than who asked, with a
 *   copy only they see);
 * - /playtest and /color by giving or taking a role, in a deferred reply
 *   (roles.ts), /color a few times an hour for each user (COLOR_LIMITER);
 * - /link, the status message's Link my hunter button and /unlink, through
 *   the ad hoc server's signed API (link.ts);
 * - /leaderboard, /stats and its name button, through the same API
 *   (leaderboard.ts), and /ping (ping.ts);
 * - /shortcut, Save as shortcut, and the shortcuts moderators make with them
 *   (shortcuts.ts);
 * - /close, locking a bug report or suggestion thread as resolved or
 *   rejected (close-thread.ts);
 * - /sets with a deferred reply ("thinking…"), since the model can take
 *   longer than the 3 seconds Discord waits, edited into the answer once
 *   the request is translated. Each user gets a few per minute (SET_LIMITER).
 */
import { BUG_COMMAND, bugModal, bugModalSubmit } from "./bug-report.js";
import { claudeTranslator } from "./claude.js";
import type { ColorLimiterNamespace } from "./color-limit.js";
import { DEEPSEEK_MODEL, deepseekTranslator } from "./deepseek.js";
import {
  clip,
  editOriginal,
  EPHEMERAL,
  LIMITS,
  focusedOption,
  InteractionType,
  optionValue,
  ResponseType,
  userOf,
  verbatim,
  verifySignature,
  type Embed,
  type Interaction,
  type InteractionResponse,
  type MessageData,
} from "./discord.js";
import {
  autocomplete,
  EMBED_COLOR,
  lookupReply,
  monsterView,
  parseMonsterComponent,
  type LookupKind,
} from "./lookup.js";
import { boardInteraction } from "./leaderboard.js";
import { linkInteraction } from "./link.js";
import {
  liveRolesInteraction,
  stateStore,
  syncLiveRoles,
  type LiveRolesEnv,
} from "./live-roles.js";
import { markInteraction } from "./marks.js";
import { pingInteraction } from "./ping.js";
import { messageLookup } from "./message-lookup.js";
import { roleCommand } from "./roles.js";
import {
  keywordTranslator,
  resolveSetRequest,
  TranslateError,
  type ResolvedRequest,
  type Translator,
} from "./set-request.js";
import { ONLINE_COMMAND, postStatus, statusReply, type StatusNamespace } from "./adhoc-status.js";
import { settingsReply } from "./settings.js";
import { COMMANDS } from "./commands.js";
import { shortcutInteraction, shortcutReply } from "./shortcuts.js";
import { closeInteraction } from "./close-thread.js";
import type { BotIndex } from "./types.js";

export interface Env extends LiveRolesEnv {
  /** The application's public key (Developer Portal > General Information), hex. */
  DISCORD_PUBLIC_KEY: string;
  /** The bot's token, a secret: /playtest, /color, /bug, the status message and live roles need it. */
  DISCORD_BOT_TOKEN?: string;
  /**
   * The /sets model: deepseek-v4.1-flash (the default) or a claude-* model. Its
   * key is a secret; without it /sets matches names as written
   * (keywordTranslator).
   */
  NL_MODEL?: string;
  /** OpenCode pay-as-you-go API key, for the DeepSeek model. */
  OPENCODE_API_KEY?: string;
  /** Another host serving the DeepSeek model through the same API. */
  NL_API_URL?: string;
  ANTHROPIC_API_KEY?: string;
  SITE_URL?: string;
  /** Where embed images come from, if not SITE_URL: a local test's tunnel. */
  ASSET_URL?: string;
  /** Workers rate limiting binding (wrangler.jsonc), keyed by Discord user. */
  SET_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  /** Durable Objects counting each user's /color changes (color-limit.ts). */
  COLOR_LIMITER?: ColorLimiterNamespace;
  /** Discord channel or forum ID where /bug posts reports. */
  BUG_REPORT_CHANNEL_ID?: string;
  /** GitHub token (issues:write) for /bug to open issues on GITHUB_REPO. */
  GITHUB_TOKEN?: string;
  /** Repository for /bug GitHub issues (owner/name); defaults to vallode/mhfu-blacksmith. */
  GITHUB_REPO?: string;
  /** The ad hoc server's public status page (adhoc-status.ts). */
  ADHOC_STATUS_URL?: string;
  /** Channel ID the cron keeps the server's status in; without it, none. */
  STATUS_CHANNEL_ID?: string;
  /** The Durable Object remembering the status message. */
  STATUS_MESSAGE?: StatusNamespace;
}

export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

const SITE_URL = "https://mhfu.vallode.com";
const STATUS_URL = "http://adhoc.vallode.com:27314/status";

/** How far a request's signed timestamp may be from now, in seconds. */
const MAX_AGE_S = 5 * 60;

const siteUrlOf = (env: Env) => env.SITE_URL ?? SITE_URL;
const assetUrlOf = (env: Env) => env.ASSET_URL ?? siteUrlOf(env);

/** The bot's own commands' names, which no shortcut can take. */
const BUILT_IN: ReadonlySet<string> = new Set(COMMANDS.map((c) => c.name));

const LOOKUPS: readonly LookupKind[] = ["monster", "item", "weapon", "quest"];

const RANK_LABEL = {
  "low-rank": "Low Rank",
  "high-rank": "High Rank",
  "g-rank": "G Rank",
} as const;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const message = (data: MessageData): InteractionResponse => ({
  type: ResponseType.ChannelMessage,
  data: { allowed_mentions: { parse: [] }, ...data },
});

const onlyYou = (content: string): InteractionResponse => message({ content, flags: EPHEMERAL });

/** The /sets reply for a resolved request. */
export function setsMessage(request: string, r: ResolvedRequest, siteUrl: string): MessageData {
  // The request and the model's words are the user's length, not ours.
  const words = r.unmatched.filter((w) => w.trim());
  const unmatched = words.length ? verbatim(words.join(", "), 300) : "";
  if (r.link.skills.length === 0) {
    const missed = unmatched ? ` (couldn't match: ${unmatched})` : "";
    return {
      content: `I couldn't find a skill to search for in ${verbatim(request, 300)}${missed}. Name at least one, like Evade +2 or Attack Up (Large).`,
    };
  }
  const lines = [`**Skills:** ${r.link.skills.join(", ")}`];
  if (r.link.hunterType) lines.push(`**Hunter:** ${r.link.hunterType}`);
  if (r.link.rank) lines.push(`**Armor up to:** ${RANK_LABEL[r.link.rank]}`);
  if (r.link.weaponSlots) lines.push(`**Weapon slots:** ${r.link.weaponSlots}`);
  if (r.locked.length) {
    const name = (p: ResolvedRequest["locked"][number]) =>
      p.sex === "Both" ? p.name : `${p.name} (${p.sex.toLowerCase()})`;
    lines.push(`**Always:** ${r.locked.map(name).join(", ")}`);
  }
  if (r.link.never.length) {
    lines.push(`**Leaving out:** ${r.link.never.join(", ")} armor (${r.excluded.length} pieces)`);
  }
  if (r.monster) lines.push(`**For:** [${r.monster.name}](${siteUrl}${r.monster.path})`);
  if (unmatched) lines.push(`**Couldn't match:** ${unmatched}`);
  const embed: Embed = {
    title: "Open this search in the set builder",
    url: `${siteUrl}${r.path}`,
    description: clip(lines.join("\n"), LIMITS.embedDescription),
    color: EMBED_COLOR,
  };
  return { embeds: [embed], allowed_mentions: { parse: [] } };
}

/** The /sets translator NL_MODEL names, if its key is set; keywords if not. */
export function modelFor(
  index: BotIndex,
  env: Env,
  fetcher?: typeof fetch,
): { translate: Translator; reader: "claude" | "deepseek" | "keywords" } {
  const model = env.NL_MODEL || DEEPSEEK_MODEL;
  if (model.startsWith("claude-") && env.ANTHROPIC_API_KEY)
    return {
      translate: claudeTranslator(index, { apiKey: env.ANTHROPIC_API_KEY, model }),
      reader: "claude",
    };
  if (!model.startsWith("claude-") && env.OPENCODE_API_KEY)
    return {
      translate: deepseekTranslator(index, {
        apiKey: env.OPENCODE_API_KEY,
        model,
        baseUrl: env.NL_API_URL,
        fetcher,
      }),
      reader: "deepseek",
    };
  return { translate: keywordTranslator(index), reader: "keywords" };
}

export interface BotOptions {
  /** The translator for an Env; by default the NL_MODEL with its key, keywords without. */
  translator?: (env: Env) => Translator;
  fetcher?: typeof fetch;
}

export function createBot(index: BotIndex, options: BotOptions = {}) {
  const translatorFor =
    options.translator ?? ((env: Env) => modelFor(index, env, options.fetcher).translate);

  async function answerSets(interaction: Interaction, request: string, env: Env): Promise<void> {
    const siteUrl = env.SITE_URL ?? SITE_URL;
    const translate = translatorFor(env);
    let reply: MessageData;
    try {
      reply = setsMessage(request, resolveSetRequest(index, await translate(request)), siteUrl);
    } catch (e) {
      const why = e instanceof TranslateError ? e.message : "Something went wrong reading that";
      reply = {
        content: `${why}. Try again, or build the search yourself: ${siteUrl}/set-builder/`,
      };
    }
    try {
      await editOriginal(interaction, reply, options.fetcher);
    } catch {
      // Discord refused the reply (too long, say): don't leave "thinking…" up.
      await editOriginal(
        interaction,
        {
          content: `I couldn't send that answer. Build the search yourself: ${siteUrl}/set-builder/`,
        },
        options.fetcher,
      ).catch(() => {});
    }
  }

  async function handle(
    interaction: Interaction,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<InteractionResponse> {
    if (interaction.type === InteractionType.Ping) return { type: ResponseType.Pong };
    const name = interaction.data?.name;

    const shortcut = await shortcutInteraction(
      interaction,
      env,
      BUILT_IN,
      (work) => ctx.waitUntil(work),
      options.fetcher,
    );
    if (shortcut) return shortcut;

    if (interaction.type === InteractionType.Autocomplete) {
      const kind = LOOKUPS.find((k) => k === name);
      const typed = String(focusedOption(interaction)?.value ?? "");
      return {
        type: ResponseType.AutocompleteResult,
        data: { choices: kind ? autocomplete(index, kind, typed) : [] },
      };
    }

    const looked = messageLookup(index, interaction, siteUrlOf(env), assetUrlOf(env));
    if (looked) return looked;

    const bugSubmitted = bugModalSubmit(
      interaction,
      env,
      (work) => ctx.waitUntil(work),
      options.fetcher,
    );
    if (bugSubmitted) return bugSubmitted;

    const linked = await linkInteraction(
      interaction,
      env,
      (work) => ctx.waitUntil(work),
      options.fetcher,
    );
    if (linked) return linked;

    const live = await liveRolesInteraction(
      interaction,
      env,
      (work) => ctx.waitUntil(work),
      options.fetcher,
    );
    if (live) return live;

    const marked = await markInteraction(
      interaction,
      env,
      (work) => ctx.waitUntil(work),
      options.fetcher,
    );
    if (marked) return marked;

    const pinged = await pingInteraction(
      interaction,
      env,
      (work) => ctx.waitUntil(work),
      options.fetcher,
    );
    if (pinged) return pinged;

    const boards = await boardInteraction(
      interaction,
      env,
      (work) => ctx.waitUntil(work),
      options.fetcher,
    );
    if (boards) return boards;

    if (interaction.type === InteractionType.MessageComponent) {
      const asked = parseMonsterComponent(
        interaction.data?.custom_id ?? "",
        interaction.data?.values,
      );
      const m = asked && index.monsters.find((e) => e.id === asked.id);
      if (!asked || !m) return onlyYou("That button is from an older reply. Ask again.");
      const view = monsterView(m, asked.tab, asked.rank, {
        site: siteUrlOf(env),
        assets: assetUrlOf(env),
      });
      // The reply is the asker's: anyone else gets the tab to themselves.
      const owner = interaction.message?.interaction_metadata?.user.id;
      if (owner && owner !== userOf(interaction)?.id) return message({ ...view, flags: EPHEMERAL });
      return {
        type: ResponseType.UpdateMessage,
        data: { allowed_mentions: { parse: [] }, ...view },
      };
    }

    if (interaction.type !== InteractionType.ApplicationCommand)
      return onlyYou("I don't know that one.");

    const kind = LOOKUPS.find((k) => k === name);
    if (kind) {
      const value = optionValue(interaction, "name") ?? "";
      const siteUrl = env.SITE_URL ?? SITE_URL;
      const reply = lookupReply(index, kind, value, siteUrl, env.ASSET_URL ?? siteUrl);
      return reply ? message(reply) : onlyYou(`No ${kind} matches “${value}”.`);
    }

    if (name === "settings") {
      const r = settingsReply(optionValue(interaction, "string") ?? "");
      return "error" in r ? onlyYou(r.error) : message({ embeds: [r.embed] });
    }

    const role = roleCommand(
      interaction,
      env.DISCORD_BOT_TOKEN,
      env.COLOR_LIMITER,
      (work) => ctx.waitUntil(work),
      options.fetcher,
    );
    if (role) return role;

    if (name === ONLINE_COMMAND) {
      const url = env.ADHOC_STATUS_URL ?? STATUS_URL;
      // The server may take longer than Discord waits.
      ctx.waitUntil(
        statusReply(url, options.fetcher, Boolean(env.ADHOC_API_SECRET)).then((reply) =>
          editOriginal(interaction, reply, options.fetcher),
        ),
      );
      return { type: ResponseType.DeferredChannelMessage };
    }

    if (name === BUG_COMMAND) {
      return bugModal();
    }

    const closed = closeInteraction(
      interaction,
      env,
      (work) => ctx.waitUntil(work),
      options.fetcher,
    );
    if (closed) return closed;

    if (name === "sets") {
      const request = (optionValue(interaction, "request") ?? "").trim();
      if (!request) return onlyYou("Describe the set you want.");
      const user = userOf(interaction)?.id ?? "anonymous";
      if (env.SET_LIMITER && !(await env.SET_LIMITER.limit({ key: user })).success) {
        return onlyYou("That's a lot of set searches at once. Try again in a minute.");
      }
      ctx.waitUntil(answerSets(interaction, request, env));
      return { type: ResponseType.DeferredChannelMessage };
    }

    // Last: a moderator's shortcut, which can't take a built-in command's name.
    const answer = await shortcutReply(interaction, env).catch(() => undefined);
    if (answer) return answer;

    return onlyYou("I don't know that one.");
  }

  return {
    /** The cron (wrangler.jsonc), every minute. */
    async scheduled(_event: unknown, env: Env): Promise<void> {
      const { STATUS_CHANNEL_ID: channel, DISCORD_BOT_TOKEN: token, STATUS_MESSAGE: store } = env;
      if (!store) return;
      const url = env.ADHOC_STATUS_URL ?? STATUS_URL;
      // Each job on its own: one failing doesn't stop the other.
      const jobs = [
        channel && token
          ? postStatus(
              { url, channel, token, store, linkButton: Boolean(env.ADHOC_API_SECRET) },
              options.fetcher,
            )
          : undefined,
        syncLiveRoles(env, stateStore(store), options.fetcher),
      ];
      const failed = (await Promise.allSettled(jobs)).find((r) => r.status === "rejected");
      if (failed) throw failed.reason;
    },

    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
      if (request.method !== "POST") {
        return new Response(
          "Mossie, the MHFU Blacksmith's Discord bot. Discord posts its interactions here.",
        );
      }
      const body = await request.text();
      const ok = await verifySignature(
        env.DISCORD_PUBLIC_KEY,
        request.headers.get("x-signature-ed25519"),
        request.headers.get("x-signature-timestamp"),
        body,
      );
      if (!ok) return new Response("Bad request signature", { status: 401 });
      // The signature covers the timestamp: an old one is a replay.
      const sent = Number(request.headers.get("x-signature-timestamp"));
      if (!(Math.abs(Date.now() / 1000 - sent) <= MAX_AGE_S)) {
        return new Response("Stale request", { status: 401 });
      }
      let interaction: Interaction;
      try {
        interaction = JSON.parse(body) as Interaction;
      } catch {
        return new Response("Not JSON", { status: 400 });
      }
      return json(await handle(interaction, env, ctx));
    },
  };
}
