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
 * - /color by giving or taking a role, in a deferred reply (roles.ts), a few
 *   times an hour for each user (COLOR_LIMITER);
 * - /pings by giving or taking the announcement and poll ping roles (pings.ts);
 * - /link, the status message's Link my hunter button and /unlink, through
 *   the ad hoc server's signed API (link.ts);
 * - /leaderboard, /stats and its name button, through the same API
 *   (leaderboard.ts), and /ping (ping.ts);
 * - /shortcut, Save as shortcut, and the shortcuts moderators make with them
 *   (shortcuts.ts);
 * - /close, locking a bug report or suggestion thread as resolved or
 *   rejected (close-thread.ts);
 * - /bughunter, a moderator giving the Bug Hunter mark (bug-hunter.ts).
 *
 * Beside those, the ad hoc server's backups come in at /backup/ (backups.ts),
 * and the cron watches the servers (watch.ts).
 */
import { BACKUP_PATH, pruneBackups, takeBackup } from "./backups.js";
import { bugHunterInteraction } from "./bug-hunter.js";
import { BUG_COMMAND, bugModal, bugModalSubmit } from "./bug-report.js";
import type { ColorLimiterNamespace } from "./color-limit.js";
import {
  editOriginal,
  EPHEMERAL,
  focusedOption,
  InteractionType,
  optionValue,
  ResponseType,
  userOf,
  verifySignature,
  type Interaction,
  type InteractionResponse,
  type MessageData,
  clip,
} from "./discord.js";
import {
  autocomplete,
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
import { pingsInteraction } from "./pings.js";
import { messageLookup } from "./message-lookup.js";
import { roleCommand } from "./roles.js";
import { ONLINE_COMMAND, statusReply, updateStatus, type StatusNamespace } from "./adhoc-status.js";
import { settingsReply } from "./settings.js";
import { COMMANDS } from "./commands.js";
import { shortcutInteraction, shortcutReply } from "./shortcuts.js";
import { closeInteraction } from "./close-thread.js";
import type { BotIndex } from "./types.js";
import { watch, type WatchEnv } from "./watch.js";

export interface Env extends LiveRolesEnv, WatchEnv {
  /** The application's public key (Developer Portal > General Information), hex. */
  DISCORD_PUBLIC_KEY: string;
  /** The bot's token, a secret: /color, /bug, the status message and live roles need it. */
  DISCORD_BOT_TOKEN?: string;
  SITE_URL?: string;
  /** Where embed images come from, if not SITE_URL: a local test's tunnel. */
  ASSET_URL?: string;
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
  /** Channel ID the cron keeps the server's status in, and names after the count; without it, none. */
  STATUS_CHANNEL_ID?: string;
  /** The Durable Object remembering the status message. */
  STATUS_MESSAGE?: StatusNamespace;
  /** Roles /pings gives for announcement and poll pings (pings.ts), each optional. */
  ANNOUNCEMENT_ROLE_ID?: string;
  POLL_ROLE_ID?: string;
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

const statusSource = (env: Env) => ({
  url: env.ADHOC_STATUS_URL ?? STATUS_URL,
  site: assetUrlOf(env),
});

/** The bot's own commands' names, which no shortcut can take. */
const BUILT_IN: ReadonlySet<string> = new Set(COMMANDS.map((c) => c.name));

const LOOKUPS: readonly LookupKind[] = ["monster", "item", "weapon", "quest"];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const message = (data: MessageData): InteractionResponse => ({
  type: ResponseType.ChannelMessage,
  data: { allowed_mentions: { parse: [] }, ...data },
});

const onlyYou = (content: string): InteractionResponse => message({ content, flags: EPHEMERAL });

export interface BotOptions {
  fetcher?: typeof fetch;
}

export function createBot(index: BotIndex, options: BotOptions = {}) {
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
      return reply ? message(reply) : onlyYou(`No ${kind} matches “${clip(value, 100)}”.`);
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

    const pings = await pingsInteraction(
      interaction,
      env,
      (work) => ctx.waitUntil(work),
      options.fetcher,
    );
    if (pings) return pings;

    if (name === ONLINE_COMMAND) {
      // The server may take longer than Discord waits.
      ctx.waitUntil(
        statusReply(statusSource(env), options.fetcher, Boolean(env.ADHOC_API_SECRET)).then(
          (reply) => editOriginal(interaction, reply, options.fetcher),
        ),
      );
      return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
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

    const hunted = bugHunterInteraction(
      interaction,
      env,
      (work) => ctx.waitUntil(work),
      options.fetcher,
    );
    if (hunted) return hunted;

    // Last: a moderator's shortcut, which can't take a built-in command's name.
    const answer = await shortcutReply(interaction, env).catch(() => undefined);
    if (answer) return answer;

    return onlyYou("I don't know that one.");
  }

  return {
    /** The cron (wrangler.jsonc), every minute. */
    async scheduled(event: { scheduledTime?: number } | undefined, env: Env): Promise<void> {
      const { STATUS_CHANNEL_ID: channel, DISCORD_BOT_TOKEN: token, STATUS_MESSAGE: store } = env;
      if (!store) return;
      const now = event?.scheduledTime ?? Date.now();
      // Each job on its own: one failing doesn't stop the others.
      const jobs = [
        channel && token
          ? updateStatus(
              statusSource(env),
              { channel, token, store, linkButton: Boolean(env.ADHOC_API_SECRET) },
              options.fetcher,
            )
          : undefined,
        syncLiveRoles(env, stateStore(store), options.fetcher),
        watch(env, now, options.fetcher),
        env.BACKUPS ? pruneBackups(env.BACKUPS, now) : undefined,
      ];
      const failed = (await Promise.allSettled(jobs)).find((r) => r.status === "rejected");
      if (failed) throw failed.reason;
    },

    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
      if (request.method === "PUT" && new URL(request.url).pathname.startsWith(BACKUP_PATH))
        return takeBackup(request, env);
      // Never a 200: a server sending its backups to the wrong path would take them for kept.
      if (!["GET", "HEAD", "POST"].includes(request.method))
        return new Response("Not here", { status: 405 });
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
