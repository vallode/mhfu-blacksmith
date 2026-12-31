/**
 * /bug: opens a modal for what the report is about (Whetstone, randomfu, the
 * website, the bot), the bug summary, what happened, and optionally the setup
 * (release, disc, device, online) and the quest, then posts the report to the
 * configured Discord channel (or forum) and/or opens a GitHub issue.
 *
 * Posting to Discord takes DISCORD_BOT_TOKEN and BUG_REPORT_CHANNEL_ID.
 * Opening a GitHub issue takes GITHUB_TOKEN (with issues:write on GITHUB_REPO,
 * defaulting to vallode/mhfu-blacksmith).
 */
import {
  API,
  clip,
  ComponentType,
  editOriginal,
  EPHEMERAL,
  InteractionType,
  LIMITS,
  modalChoice,
  modalValue,
  ResponseType,
  TextInputStyle,
  userOf,
  type Embed,
  type Interaction,
  type InteractionResponse,
  type TextInput,
} from "./discord.js";
import { EMBED_COLOR } from "./lookup.js";

export const BUG_COMMAND = "bug";
export const BUG_MODAL_ID = "whetstone-bug-report";
export const DEFAULT_GITHUB_REPO = "vallode/mhfu-blacksmith";

/** What a report is about; picks the forum tag, issue title and label. */
const AREAS = [
  {
    value: "whetstone",
    label: "Whetstone (the overhaul)",
    title: "Whetstone",
    tag: /whetstone|overhaul/i,
  },
  {
    value: "randomfu",
    label: "randomfu (the randomizer)",
    title: "randomfu",
    tag: /randomfu|random/i,
  },
  {
    value: "website",
    label: "Website (MHFU Blacksmith)",
    title: "Website",
    tag: /website|site|blacksmith/i,
  },
  { value: "bot", label: "Mossie (this Discord bot)", title: "Bot", tag: /\bbot\b|discord/i },
  { value: "other", label: "Something else", title: "Other", tag: /\b(other|general)\b/i },
] as const;
type Area = (typeof AREAS)[number];

/** The setup field's lines, there to fill in. */
const SETUP_LINES = [
  "Release (START > Whetstone):",
  "Disc (EU, US, JP or FUC):",
  "Playing on (device, PPSSPP version):",
  "Online or offline:",
  "Settings you changed, or settings string:",
];

/** The setup as typed, or nothing if its lines were left as they came. */
function filledSetup(text: string): string {
  const touched = text.split("\n").some((line) => {
    const typed = line.trim();
    return typed && !SETUP_LINES.includes(typed);
  });
  return touched ? text.replace(/^\s*\n|\s+$/g, "") : "";
}

/** The field /close reads the report's issue from (close-thread.ts). */
export const ISSUE_FIELD = "GitHub Issue";

/**
 * What the reporter typed, for the GitHub issue: in a code block, where
 * "@name" notifies nobody, "#6" links nothing and no Markdown runs into the
 * next section. The fence is longer than any run of backticks in the text, and
 * long lines are wrapped (at a space, or Japanese punctuation), since GitHub
 * doesn't wrap them there. The Discord
 * post has it as typed, with its links.
 */
function typed(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const wrapped = text.replace(/(?=.{101})(.{1,100})(?:[ \t]+|(?<=[、。！？]))/g, "$1\n");
  return `${fence}\n${wrapped}\n${fence}`;
}

const areaOf = (value: string | undefined): Area =>
  AREAS.find((a) => a.value === value) ?? AREAS[0];

const GUILD_FORUM = 15;
const GUILD_MEDIA = 16;
const REQUIRE_TAG = 1 << 4;

interface ForumTag {
  id: string;
  name: string;
  moderated?: boolean;
}

interface DiscordChannel {
  type: number;
  flags?: number;
  available_tags?: ForumTag[];
}

export interface BugReportEnv {
  DISCORD_BOT_TOKEN?: string;
  BUG_REPORT_CHANNEL_ID?: string;
  GITHUB_TOKEN?: string;
  GITHUB_REPO?: string;
}

interface BugFields {
  summary: string;
  details: string;
  setup: string;
  quest: string;
  area: Area;
}

const textField = (input: Omit<TextInput, "type">) => ({
  type: ComponentType.ActionRow,
  components: [{ type: ComponentType.TextInput, ...input }],
});

/** Opens the /bug report modal. */
export function bugModal(): InteractionResponse {
  return {
    type: ResponseType.Modal,
    data: {
      custom_id: BUG_MODAL_ID,
      title: "Report a bug",
      components: [
        {
          type: ComponentType.Label,
          label: "What is it about?",
          component: {
            type: ComponentType.StringSelect,
            custom_id: "area",
            required: true,
            options: AREAS.map((a, i) => ({ label: a.label, value: a.value, default: i === 0 })),
          },
        },
        textField({
          custom_id: "summary",
          style: TextInputStyle.Short,
          label: "Summary",
          placeholder: "e.g. Game freezes when I open the item box in Pokke Village",
          required: true,
          max_length: 100,
        }),
        textField({
          custom_id: "details",
          style: TextInputStyle.Paragraph,
          label: "What happened, and how to make it happen",
          placeholder:
            "What you were doing, what happened, what you expected, and how often it happens",
          required: true,
          max_length: 2000,
        }),
        textField({
          custom_id: "setup",
          style: TextInputStyle.Paragraph,
          label: "Your setup (for Whetstone and randomfu)",
          value: SETUP_LINES.map((line) => `${line} `).join("\n"),
          required: false,
          max_length: 1000,
        }),
        textField({
          custom_id: "quest",
          style: TextInputStyle.Paragraph,
          label: "If it was in a quest (optional)",
          placeholder: "Quest name, area, monster, your weapon and any pact you took",
          required: false,
          max_length: 500,
        }),
      ],
    },
  };
}

function readFields(interaction: Interaction): BugFields {
  return {
    summary: (modalValue(interaction, "summary") ?? "").trim(),
    details: (modalValue(interaction, "details") ?? "").trim(),
    setup: filledSetup(modalValue(interaction, "setup") ?? ""),
    quest: (modalValue(interaction, "quest") ?? "").trim(),
    area: areaOf(modalChoice(interaction, "area")),
  };
}

async function createGitHubIssue(
  fields: BugFields,
  reporter: string,
  env: BugReportEnv,
  fetcher: typeof fetch,
): Promise<{ number: number; url: string }> {
  const repo = env.GITHUB_REPO || DEFAULT_GITHUB_REPO;
  const sections = [
    `**Reporter:** ${reporter}`,
    `### Details\n${typed(fields.details)}`,
    ...(fields.setup ? [`### Setup\n${typed(fields.setup)}`] : []),
    ...(fields.quest ? [`### Quest\n${typed(fields.quest)}`] : []),
  ];
  const res = await fetcher(`https://api.github.com/repos/${repo}/issues`, {
    method: "POST",
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      "content-type": "application/json",
      "user-agent": "mossie",
    },
    body: JSON.stringify({
      title: clip(`[${fields.area.title}] ${fields.summary}`, 256),
      body: sections.join("\n\n"),
      labels: ["bug", fields.area.value],
    }),
  });
  if (!res.ok) {
    throw new Error(`GitHub answered ${res.status}`);
  }
  const created = (await res.json()) as { number: number; html_url: string };
  return { number: created.number, url: created.html_url };
}

function bugEmbed(
  fields: BugFields,
  reporter: { id: string; username: string },
  issue?: { number: number; url: string },
): Embed {
  const embedFields: NonNullable<Embed["fields"]> = [
    { name: "Reporter", value: `<@${reporter.id}> (${reporter.username})`, inline: true },
    { name: "Area", value: fields.area.title, inline: true },
  ];
  if (fields.setup) {
    embedFields.push({ name: "Setup", value: clip(fields.setup, LIMITS.fieldValue) });
  }
  if (fields.quest) {
    embedFields.push({ name: "Quest", value: clip(fields.quest, LIMITS.fieldValue) });
  }
  if (issue) {
    embedFields.push({
      name: ISSUE_FIELD,
      value: `[#${issue.number}](${issue.url})`,
      inline: true,
    });
  }
  return {
    title: clip(fields.summary, 256),
    description: clip(fields.details, LIMITS.embedDescription),
    color: EMBED_COLOR,
    fields: embedFields,
  };
}

async function discordError(prefix: string, res: Response): Promise<Error> {
  try {
    const body = (await res.json()) as { code?: number; message?: string };
    const detail = [body.code !== undefined ? `code ${body.code}` : "", body.message]
      .filter(Boolean)
      .join(": ");
    if (detail) return new Error(`${prefix} ${res.status} (${detail})`);
  } catch {
    // Ignore non-JSON error bodies.
  }
  return new Error(`${prefix} ${res.status}`);
}

/**
 * A forum that requires tags needs one on every post. Pick the one matching
 * the reporter's area by name; failing that "Bug"/"Other"/"General", and only
 * when nothing fits the first tag (Discord rejects an untagged post).
 */
export function pickForumTag(channel: DiscordChannel, area: Area = AREAS[0]): string | undefined {
  if (((channel.flags ?? 0) & REQUIRE_TAG) === 0 || !channel.available_tags?.length) {
    return undefined;
  }
  const open = channel.available_tags.filter((t) => !t.moderated);
  for (const pattern of [area.tag, /\bbugs?\b/i, /\b(other|general)\b/i]) {
    const match = open.find((t) => pattern.test(t.name));
    if (match) return match.id;
  }
  return (open[0] ?? channel.available_tags[0])?.id;
}

async function postToDiscordChannel(
  fields: BugFields,
  reporter: { id: string; username: string },
  guildId: string | undefined,
  env: BugReportEnv,
  fetcher: typeof fetch,
  issue?: { number: number; url: string },
): Promise<{ url: string; threadCreated: boolean }> {
  const channelId = env.BUG_REPORT_CHANNEL_ID!;
  const headers = {
    authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
    "content-type": "application/json",
  };
  const embed = bugEmbed(fields, reporter, issue);
  const channelUrl = (id: string) =>
    guildId ? `https://discord.com/channels/${guildId}/${id}` : `<#${id}>`;

  const infoRes = await fetcher(`${API}/channels/${channelId}`, { headers });
  if (!infoRes.ok) {
    throw await discordError("Discord channel lookup answered", infoRes);
  }
  const channel = (await infoRes.json()) as DiscordChannel;
  const threadName = clip(fields.summary, 100);

  if (channel.type === GUILD_FORUM || channel.type === GUILD_MEDIA) {
    const tagId = pickForumTag(channel, fields.area);
    const res = await fetcher(`${API}/channels/${channelId}/threads`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: threadName,
        ...(tagId ? { applied_tags: [tagId] } : {}),
        message: { embeds: [embed], allowed_mentions: { parse: [] } },
      }),
    });
    if (!res.ok) throw await discordError("Discord forum post answered", res);
    const thread = (await res.json()) as { id: string };
    return { url: channelUrl(thread.id), threadCreated: true };
  }

  const msgRes = await fetcher(`${API}/channels/${channelId}/messages`, {
    method: "POST",
    headers,
    body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }),
  });
  if (!msgRes.ok) throw await discordError("Discord post answered", msgRes);
  const posted = (await msgRes.json()) as { id: string };

  // Start a thread on the message so the reporter can drop screenshots or logs.
  const threadRes = await fetcher(`${API}/channels/${channelId}/messages/${posted.id}/threads`, {
    method: "POST",
    headers,
    body: JSON.stringify({ name: threadName }),
  });
  if (threadRes.ok) {
    const thread = (await threadRes.json()) as { id: string };
    return { url: channelUrl(thread.id), threadCreated: true };
  }
  const msgUrl = guildId
    ? `https://discord.com/channels/${guildId}/${channelId}/${posted.id}`
    : `<#${channelId}>`;
  return { url: msgUrl, threadCreated: false };
}

async function submitBugReport(
  interaction: Interaction,
  fields: BugFields,
  env: BugReportEnv,
  fetcher: typeof fetch,
): Promise<void> {
  const user = userOf(interaction) ?? { id: "0", username: "unknown" };
  const reporterLabel = `\`${user.username}\` (Discord ID: ${user.id})`;

  const hasGitHub = Boolean(env.GITHUB_TOKEN);
  const hasDiscord = Boolean(env.DISCORD_BOT_TOKEN && env.BUG_REPORT_CHANNEL_ID);

  let issue: { number: number; url: string } | undefined;
  let discordPost: { url: string; threadCreated: boolean } | undefined;
  const errors: string[] = [];

  if (hasGitHub) {
    try {
      issue = await createGitHubIssue(fields, reporterLabel, env, fetcher);
    } catch (e) {
      errors.push(e instanceof Error ? e.message : "GitHub failed");
    }
  }

  if (hasDiscord) {
    try {
      discordPost = await postToDiscordChannel(
        fields,
        user,
        interaction.guild_id,
        env,
        fetcher,
        issue,
      );
    } catch (e) {
      errors.push(e instanceof Error ? e.message : "Discord failed");
    }
  }

  const parts: string[] = [];
  if (discordPost || issue) {
    parts.push("Thanks, your bug report was submitted!");
    if (discordPost) {
      // A savestate or save holds a linked hunter's key (docs/account-linking.md):
      // whoever has it can go online as them, so never ask for one in public.
      const where = discordPost.threadCreated ? "in that thread" : "with it";
      const hint = ` (post screenshots, videos or the patch log ${where}, but no savestates or saves: anyone who has yours can go online as your hunter, so send them only to a moderator)`;
      parts.push(`• **Discord:** ${discordPost.url}${hint}`);
    }
    if (issue) {
      parts.push(`• **GitHub:** [#${issue.number}](${issue.url})`);
    }
    if (errors.length) {
      parts.push(`\n*(Note: ${errors.join("; ")})*`);
    }
  } else {
    parts.push(`Couldn't submit the bug report (${errors.join("; ") || "unknown error"}).`);
  }

  await editOriginal(interaction, { content: parts.join("\n"), flags: EPHEMERAL }, fetcher).catch(
    () => {},
  );
}

/** Handles the /bug modal submission; returns undefined for other interactions. */
export function bugModalSubmit(
  interaction: Interaction,
  env: BugReportEnv,
  waitUntil: (work: Promise<unknown>) => void,
  fetcher: typeof fetch = fetch,
): InteractionResponse | undefined {
  if (
    interaction.type !== InteractionType.ModalSubmit ||
    interaction.data?.custom_id !== BUG_MODAL_ID
  ) {
    return undefined;
  }

  const hasGitHub = Boolean(env.GITHUB_TOKEN);
  const hasDiscord = Boolean(env.DISCORD_BOT_TOKEN && env.BUG_REPORT_CHANNEL_ID);
  if (!hasGitHub && !hasDiscord) {
    return {
      type: ResponseType.ChannelMessage,
      data: {
        content: "Bug reporting isn't configured on this bot yet.",
        flags: EPHEMERAL,
        allowed_mentions: { parse: [] },
      },
    };
  }

  const fields = readFields(interaction);
  if (!fields.summary || !fields.details) {
    return {
      type: ResponseType.ChannelMessage,
      data: {
        content: "Please fill in both the summary and details.",
        flags: EPHEMERAL,
        allowed_mentions: { parse: [] },
      },
    };
  }

  waitUntil(submitBugReport(interaction, fields, env, fetcher));
  return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
}
