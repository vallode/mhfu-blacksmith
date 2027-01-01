/**
 * /close: a moderator closes the bug report or suggestion thread they're in,
 * as resolved (fixed, added) or rejected (won't fix, declined), in one go,
 * posting nothing (the moderator says what they want to themselves):
 *
 * 1. in a forum, the forum's tag for that (a tag named Resolved, Fixed, Done,
 *    Implemented… or Rejected, Won't fix, Declined, Not planned…), in place
 *    of any status tag it had (Open, In progress, Planned…);
 * 2. the thread locked and archived, so only moderators can reopen it;
 * 3. for a /bug report with a GitHub issue, that issue closed as completed or
 *    not planned;
 * 4. resolved in the bug report channel (BUG_REPORT_CHANNEL_ID), the Bug Hunter
 *    mark given to whoever reported it (bug-hunter.ts).
 *
 * It needs DISCORD_BOT_TOKEN, and the bot needs Manage Threads there; GITHUB_TOKEN for the issue. Only members who
 * can Manage Threads see the command, and the bot checks that again.
 */
import { giveBugHunter, reporterOf } from "./bug-hunter.js";
import { DEFAULT_GITHUB_REPO, ISSUE_FIELD } from "./bug-report.js";
import {
  API,
  clip,
  editOriginal,
  EPHEMERAL,
  hasPermission,
  InteractionType,
  optionValue,
  OptionType,
  ResponseType,
  userOf,
  type DiscordMessage,
  type Interaction,
  type InteractionResponse,
} from "./discord.js";
import type { LinkEnv } from "./link.js";

export const CLOSE_COMMAND = "close";

const MANAGE_THREADS = 1n << 34n;

const PUBLIC_THREAD = 11;
const PRIVATE_THREAD = 12;
const GUILD_FORUM = 15;
const GUILD_MEDIA = 16;
/** Discord allows a thread five tags. */
const MAX_TAGS = 5;

export type Outcome = "resolved" | "rejected";

const OUTCOMES = {
  resolved: {
    label: "Resolved",
    tag: /\b(resolved|fixed|done|implemented|added|completed|shipped)\b/i,
    github: "completed",
  },
  rejected: {
    label: "Rejected",
    tag: /\b(rejected|declined|denied|won'?t|wontfix|not planned|not a bug|invalid|closed)\b/i,
    github: "not_planned",
  },
} as const;

/** Tags for a thread still being worked on, which closing takes off. */
const OPEN_TAG =
  /\b(open|new|in[- ]progress|investigating|pending|planned|under review|reviewing|needs? info|todo|to do|triage)\b/i;

export const CLOSE_COMMANDS = [
  {
    name: CLOSE_COMMAND,
    description: "Lock this bug report or suggestion thread as resolved or rejected (moderators)",
    contexts: [0],
    integration_types: [0],
    default_member_permissions: String(MANAGE_THREADS),
    options: [
      {
        type: OptionType.String,
        name: "as",
        description: "How it ends",
        required: true,
        choices: [
          { name: "Resolved: fixed, or added", value: "resolved" },
          { name: "Rejected: won't fix, not a bug, or declined", value: "rejected" },
        ],
      },
    ],
  },
] as const;

export interface CloseEnv extends LinkEnv {
  DISCORD_BOT_TOKEN?: string;
  GITHUB_TOKEN?: string;
  GITHUB_REPO?: string;
  BUG_REPORT_CHANNEL_ID?: string;
}

interface ForumTag {
  id: string;
  name: string;
}

interface Channel {
  id: string;
  type: number;
  parent_id?: string | null;
  applied_tags?: string[];
  available_tags?: ForumTag[];
}

/**
 * The thread's tags once closed: its status tags off, the outcome's tag on
 * (if the forum has one, returned as `tag`), at most five.
 */
export function closedTags(
  applied: readonly string[],
  available: readonly ForumTag[],
  outcome: Outcome,
): { tags: string[]; tag?: ForumTag } {
  const want = OUTCOMES[outcome].tag;
  const other = OUTCOMES[outcome === "resolved" ? "rejected" : "resolved"].tag;
  const tag = available.find((t) => want.test(t.name));
  const byId = new Map(available.map((t) => [t.id, t]));
  const kept = applied.filter((id) => {
    const name = byId.get(id)?.name;
    if (name === undefined) return true;
    // "Not planned" is a rejection, not an open thread.
    if (want.test(name) || other.test(name)) return false;
    return !OPEN_TAG.test(name);
  });
  if (!tag) return { tags: kept };
  return { tags: [...kept.slice(0, MAX_TAGS - 1), tag.id], tag };
}

/**
 * The GitHub issue a /bug report's post links to, if it's on `repo`. Only from
 * the bot's own field: the others hold what the reporter typed.
 */
export function linkedIssue(message: DiscordMessage | undefined, repo: string): number | undefined {
  for (const embed of message?.embeds ?? []) {
    for (const field of embed.fields ?? []) {
      if (field.name !== ISSUE_FIELD) continue;
      const m = /github\.com\/([^/\s]+\/[^/\s)]+)\/issues\/(\d+)/.exec(field.value);
      if (m && m[1]!.toLowerCase() === repo.toLowerCase()) return Number(m[2]);
    }
  }
  return undefined;
}

const onlyYou = (content: string): InteractionResponse => ({
  type: ResponseType.ChannelMessage,
  data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } },
});

const isThread = (type: number) => type === PUBLIC_THREAD || type === PRIVATE_THREAD;

/** Closes the GitHub issue; what to say about it. */
async function closeIssue(
  issue: number,
  outcome: Outcome,
  env: CloseEnv,
  fetcher: typeof fetch,
): Promise<string> {
  const repo = env.GITHUB_REPO || DEFAULT_GITHUB_REPO;
  const url = `https://api.github.com/repos/${repo}/issues/${issue}`;
  const headers = {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${env.GITHUB_TOKEN}`,
    "content-type": "application/json",
    "user-agent": "mossie",
  };
  try {
    const res = await fetcher(url, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ state: "closed", state_reason: OUTCOMES[outcome].github }),
    });
    if (!res.ok) return `couldn't close GitHub issue #${issue} (GitHub answered ${res.status})`;
    return `closed [#${issue}](https://github.com/${repo}/issues/${issue}) on GitHub`;
  } catch {
    return `couldn't close GitHub issue #${issue}`;
  }
}

/** Gives whoever reported the bug the Bug Hunter mark; what to say about it. */
async function rewardReporter(
  message: DiscordMessage | undefined,
  env: CloseEnv,
  fetcher: typeof fetch,
): Promise<string> {
  const reporter = reporterOf(message);
  if (!reporter)
    return "couldn't tell who reported this, so gave no Bug Hunter mark (`/bughunter` gives it)";
  try {
    await giveBugHunter(reporter, env, fetcher);
    // An account that shows another mark keeps showing it until it picks.
    return `gave <@${reporter}> the Bug Hunter mark (\`/mark\` picks which of their marks shows)`;
  } catch {
    return `couldn't give <@${reporter}> the Bug Hunter mark (\`/bughunter\` tries again)`;
  }
}

async function close(
  interaction: Interaction,
  outcome: Outcome,
  env: CloseEnv,
  fetcher: typeof fetch,
): Promise<void> {
  const threadId = interaction.channel_id ?? interaction.channel?.id ?? "";
  const user = userOf(interaction);
  const discord = (method: string, path: string, body?: unknown) =>
    fetcher(`${API}${path}`, {
      method,
      headers: {
        authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
        "content-type": "application/json",
        "x-audit-log-reason": encodeURIComponent(
          clip(`/close as ${outcome} by ${user?.username ?? "a moderator"}`, 512),
        ),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const reply = (content: string) =>
    editOriginal(interaction, { content, flags: EPHEMERAL }, fetcher).catch(() => {});

  const threadRes = await discord("GET", `/channels/${threadId}`);
  if (!threadRes.ok) {
    await reply(`Couldn't read this thread (Discord answered ${threadRes.status}).`);
    return;
  }
  const thread = (await threadRes.json()) as Channel;
  if (!isThread(thread.type)) {
    await reply("Run /close in the bug report or suggestion thread you want closed.");
    return;
  }
  const parentRes = thread.parent_id
    ? await discord("GET", `/channels/${thread.parent_id}`)
    : undefined;
  const parent = parentRes?.ok ? ((await parentRes.json()) as Channel) : undefined;
  const forum = parent && (parent.type === GUILD_FORUM || parent.type === GUILD_MEDIA);
  const tagged = forum
    ? closedTags(thread.applied_tags ?? [], parent.available_tags ?? [], outcome)
    : undefined;

  const fixedBug =
    outcome === "resolved" &&
    Boolean(env.ADHOC_API_SECRET) &&
    thread.parent_id != null &&
    thread.parent_id === env.BUG_REPORT_CHANNEL_ID;

  const notes: string[] = [];
  let message: DiscordMessage | undefined;
  if (env.GITHUB_TOKEN || fixedBug) {
    // A forum post's first message has the thread's ID; a thread on a
    // message in a text channel has that message's.
    const where = forum ? threadId : (thread.parent_id ?? threadId);
    const starter = await discord("GET", `/channels/${where}/messages/${threadId}`);
    message = starter.ok ? ((await starter.json()) as DiscordMessage) : undefined;
  }
  if (env.GITHUB_TOKEN) {
    const issue = linkedIssue(message, env.GITHUB_REPO || DEFAULT_GITHUB_REPO);
    if (issue) {
      notes.push(await closeIssue(issue, outcome, env, fetcher));
    }
  }

  const { label } = OUTCOMES[outcome];

  const closed = await discord("PATCH", `/channels/${threadId}`, {
    archived: true,
    locked: true,
    ...(tagged ? { applied_tags: tagged.tags } : {}),
  });
  if (!closed.ok) {
    const why =
      closed.status === 403
        ? "the bot needs Manage Threads here"
        : `Discord answered ${closed.status}`;
    await reply([`Couldn't lock this thread: ${why}.`, ...notes.map((n) => `It ${n}.`)].join("\n"));
    return;
  }
  if (forum && !tagged?.tag) notes.push(`found no ${label.toLowerCase()} tag in this forum to add`);
  else if (tagged?.tag) notes.push(`tagged it ${tagged.tag.name}`);
  if (fixedBug) notes.push(await rewardReporter(message, env, fetcher));
  await reply(
    [`Closed this thread as ${label.toLowerCase()}.`, ...notes.map((n) => `It ${n}.`)].join("\n"),
  );
}

/** Answers /close; undefined for any other interaction. */
export function closeInteraction(
  interaction: Interaction,
  env: CloseEnv,
  waitUntil: (work: Promise<unknown>) => void,
  fetcher: typeof fetch = fetch,
): InteractionResponse | undefined {
  if (
    interaction.type !== InteractionType.ApplicationCommand ||
    interaction.data?.name !== CLOSE_COMMAND
  )
    return undefined;
  if (!interaction.guild_id) return onlyYou("Threads are closed in a server.");
  if (!hasPermission(interaction, MANAGE_THREADS))
    return onlyYou("Only moderators (Manage Threads) can close threads.");
  if (!env.DISCORD_BOT_TOKEN)
    return onlyYou("Closing threads isn't set up on this bot (it needs its token).");
  const type = interaction.channel?.type;
  if (type !== undefined && !isThread(type))
    return onlyYou("Run /close in the bug report or suggestion thread you want closed.");
  const outcome: Outcome = optionValue(interaction, "as") === "rejected" ? "rejected" : "resolved";
  waitUntil(close(interaction, outcome, env, fetcher));
  return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
}
