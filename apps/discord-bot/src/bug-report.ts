/**
 * /bug for Whetstone playtesters: opens a modal for the bug summary, steps to
 * reproduce, platform/disc region, and optional build/options info, then posts
 * the report to the configured Discord channel (or forum) and/or opens a
 * GitHub issue.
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

const GUILD_FORUM = 15;
const GUILD_MEDIA = 16;

export interface BugReportEnv {
  DISCORD_BOT_TOKEN?: string;
  BUG_REPORT_CHANNEL_ID?: string;
  GITHUB_TOKEN?: string;
  GITHUB_REPO?: string;
}

interface BugFields {
  summary: string;
  details: string;
  platform: string;
  build: string;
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
      title: "Report a Whetstone bug",
      components: [
        textField({
          custom_id: "summary",
          style: TextInputStyle.Short,
          label: "Summary",
          placeholder: "e.g. Game freezes when opening item box in Kokoto",
          required: true,
          max_length: 100,
        }),
        textField({
          custom_id: "details",
          style: TextInputStyle.Paragraph,
          label: "What happened & how to reproduce",
          placeholder: "What you were doing, what happened, and what you expected...",
          required: true,
          max_length: 2000,
        }),
        textField({
          custom_id: "platform",
          style: TextInputStyle.Short,
          label: "Platform & disc region",
          placeholder: "e.g. PPSSPP 1.18.1 (Windows), ULES01213",
          required: true,
          max_length: 100,
        }),
        textField({
          custom_id: "build",
          style: TextInputStyle.Short,
          label: "Whetstone build / options (optional)",
          placeholder: "Paste from your patcher log, or list enabled mods",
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
    platform: (modalValue(interaction, "platform") ?? "").trim(),
    build: (modalValue(interaction, "build") ?? "").trim(),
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
    `**Platform & disc region:** ${fields.platform}`,
    ...(fields.build ? [`**Whetstone build / options:**\n\`\`\`\n${fields.build}\n\`\`\``] : []),
    `### Details\n${fields.details}`,
  ];
  const res = await fetcher(`https://api.github.com/repos/${repo}/issues`, {
    method: "POST",
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      "content-type": "application/json",
      "user-agent": "mhfu-discord-bot",
    },
    body: JSON.stringify({
      title: clip(`[Whetstone] ${fields.summary}`, 256),
      body: sections.join("\n\n"),
      labels: ["bug", "whetstone"],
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
    { name: "Platform & disc", value: clip(fields.platform, LIMITS.fieldValue), inline: true },
  ];
  if (fields.build) {
    embedFields.push({
      name: "Build / options",
      value: clip(fields.build, LIMITS.fieldValue),
    });
  }
  if (issue) {
    embedFields.push({
      name: "GitHub Issue",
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
    throw new Error(`Discord channel lookup answered ${infoRes.status}`);
  }
  const channel = (await infoRes.json()) as { type: number };
  const threadName = clip(fields.summary, 100);

  if (channel.type === GUILD_FORUM || channel.type === GUILD_MEDIA) {
    const res = await fetcher(`${API}/channels/${channelId}/threads`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: threadName,
        message: { embeds: [embed], allowed_mentions: { parse: [] } },
      }),
    });
    if (!res.ok) throw new Error(`Discord forum post answered ${res.status}`);
    const thread = (await res.json()) as { id: string };
    return { url: channelUrl(thread.id), threadCreated: true };
  }

  const msgRes = await fetcher(`${API}/channels/${channelId}/messages`, {
    method: "POST",
    headers,
    body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }),
  });
  if (!msgRes.ok) throw new Error(`Discord post answered ${msgRes.status}`);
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
  const reporterLabel = `@${user.username} (Discord ID: ${user.id})`;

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
    parts.push("Thanks — your bug report was submitted!");
    if (discordPost) {
      const hint = discordPost.threadCreated
        ? " (you can drop screenshots or logs in that thread)"
        : "";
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
  if (!fields.summary || !fields.details || !fields.platform) {
    return {
      type: ResponseType.ChannelMessage,
      data: {
        content: "Please fill in the summary, details, and platform.",
        flags: EPHEMERAL,
        allowed_mentions: { parse: [] },
      },
    };
  }

  waitUntil(submitBugReport(interaction, fields, env, fetcher));
  return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
}
