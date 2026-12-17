/**
 * Shortcuts: slash commands the server's moderators make without a deploy,
 * for the questions that come up again and again (`/adhoc`, `/pacts`).
 *
 * - `/shortcut set name:` opens a form (a modal) to paste the answer into,
 *   filled in with the shortcut's current answer if it has one.
 * - Right-click a message › Apps › **Save as shortcut** opens the same form
 *   with that message's text in it: a good answer someone already wrote
 *   becomes a command in two clicks.
 * - `/shortcut remove name:` and `/shortcut list`.
 *
 * Saving registers `/<name>` as a guild command, so it shows in Discord's
 * command list like any other, and keeps its answer in a Durable Object of
 * the STATUS_MESSAGE namespace, one per server. Anyone can run a shortcut;
 * `for:` mentions who asked. Only members who can Manage Messages see the
 * moderator commands, and the bot checks that again itself.
 */
import {
  API,
  clip,
  CommandType,
  ComponentType,
  editOriginal,
  EPHEMERAL,
  InteractionType,
  modalValue,
  OptionType,
  ResponseType,
  TextInputStyle,
  userOf,
  type CommandOption,
  type Embed,
  type Interaction,
  type InteractionResponse,
  type MessageData,
  type TextInput,
} from "./discord.js";
import { EMBED_COLOR } from "./lookup.js";

export const SHORTCUT_COMMAND = "shortcut";
/** The message command: right-click a message › Apps. */
export const SAVE_SHORTCUT = "Save as shortcut";
const MODAL_PREFIX = "shortcut:";

/** Manage Messages, and Administrator, which implies it. */
const MANAGE_MESSAGES = 1n << 13n;
const ADMINISTRATOR = 1n << 3n;

/** Discord allows a server 100 commands of its own; leave room for a test copy of ours. */
export const MAX_SHORTCUTS = 50;
/** A modal's paragraph holds at most 4000 characters. */
export const MAX_ANSWER = 4000;

export interface Shortcut {
  name: string;
  /** What Discord shows under `/name` in the command list. */
  description: string;
  title: string;
  answer: string;
  /** The guild command's ID, to delete it. */
  commandId: string;
  /** Who saved it last, and when (ms). */
  by: string;
  at: number;
}

export interface ShortcutEnv {
  DISCORD_BOT_TOKEN?: string;
  STATUS_MESSAGE?: {
    idFromName(name: string): unknown;
    get(id: unknown): { fetch(url: string, init?: RequestInit): Promise<Response> };
  };
}

/** Only in servers, and only listed for members who can Manage Messages. */
const MODERATORS = {
  contexts: [0],
  integration_types: [0],
  default_member_permissions: String(MANAGE_MESSAGES),
} as const;

const nameOption = (description: string) =>
  ({
    type: OptionType.String,
    name: "name",
    description,
    required: true,
    autocomplete: true,
    max_length: 32,
  }) as const;

export const SHORTCUT_COMMANDS = [
  {
    name: SHORTCUT_COMMAND,
    description: "Make, change or remove a shortcut command like /adhoc (moderators)",
    ...MODERATORS,
    options: [
      {
        type: 1,
        name: "set",
        description: "Make a shortcut, or change one: a form to paste its answer into",
        options: [nameOption("The command's name, e.g. adhoc for /adhoc")],
      },
      {
        type: 1,
        name: "remove",
        description: "Remove a shortcut",
        options: [nameOption("The shortcut to remove")],
      },
      { type: 1, name: "list", description: "Every shortcut, and who saved it last" },
    ],
  },
  { type: CommandType.Message, name: SAVE_SHORTCUT, description: "", ...MODERATORS },
] as const;

/** Names Discord takes for a slash command, lowercase as it wants them. */
const NAME = /^[-_\p{Ll}\p{N}]{1,32}$/u;

export function normalizeName(typed: string): string {
  return typed.trim().replace(/^\//, "").toLowerCase().replace(/\s+/g, "-");
}

/** Why `name` can't be a shortcut, or undefined if it can. */
export function badName(name: string, builtIn: ReadonlySet<string>): string | undefined {
  if (!NAME.test(name))
    return "A name is 1 to 32 letters, numbers, - or _, with no spaces (like `adhoc`).";
  if (builtIn.has(name)) return `/${name} is already one of the bot's own commands.`;
  return undefined;
}

export function canModerate(interaction: Interaction): boolean {
  const bits = interaction.member?.permissions;
  if (!bits || !/^\d+$/.test(bits)) return false;
  const p = BigInt(bits);
  return (p & ADMINISTRATOR) !== 0n || (p & MANAGE_MESSAGES) !== 0n;
}

/** A server's shortcuts, by name, in a Durable Object of its own. */
export function shortcutStore(
  namespace: NonNullable<ShortcutEnv["STATUS_MESSAGE"]>,
  guild: string,
) {
  const object = namespace.get(namespace.idFromName(`shortcuts:${guild}`));
  const url = "https://status/shortcuts";
  return {
    async load(): Promise<Record<string, Shortcut>> {
      const text = await (await object.fetch(url)).text();
      try {
        const all = JSON.parse(text) as Record<string, Shortcut>;
        if (all && typeof all === "object") return all;
      } catch {
        // Never saved.
      }
      return {};
    },
    async save(all: Record<string, Shortcut>): Promise<void> {
      await object.fetch(url, { method: "PUT", body: JSON.stringify(all) });
    },
  };
}

/** What a shortcut posts. */
export function shortcutMessage(
  s: Pick<Shortcut, "title" | "answer">,
  mention?: string,
): MessageData {
  const embed: Embed = { description: s.answer, color: EMBED_COLOR };
  if (s.title) embed.title = s.title;
  return {
    ...(mention ? { content: `<@${mention}>` } : {}),
    embeds: [embed],
    allowed_mentions: { parse: [], ...(mention ? { users: [mention] } : {}) },
  };
}

const onlyYou = (content: string): InteractionResponse => ({
  type: ResponseType.ChannelMessage,
  data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } },
});

const field = (input: Omit<TextInput, "type">) => ({
  type: ComponentType.ActionRow,
  components: [{ type: ComponentType.TextInput, ...input }],
});

/** The form a shortcut is made or changed in; `was` is the name it had. */
export function shortcutModal(
  fill: Partial<Pick<Shortcut, "name" | "description" | "title" | "answer">>,
  was = "",
): InteractionResponse {
  const value = (v: string | undefined) => (v ? { value: v } : {});
  return {
    type: ResponseType.Modal,
    data: {
      custom_id: `${MODAL_PREFIX}${was}`,
      title: was ? `Change /${was}` : "New shortcut",
      components: [
        field({
          custom_id: "name",
          style: TextInputStyle.Short,
          label: "Command name (without the /)",
          placeholder: "adhoc",
          required: true,
          max_length: 32,
          ...value(fill.name),
        }),
        field({
          custom_id: "description",
          style: TextInputStyle.Short,
          label: "What Discord shows under it",
          placeholder: "How to play Whetstone online",
          required: true,
          max_length: 100,
          ...value(fill.description),
        }),
        field({
          custom_id: "title",
          style: TextInputStyle.Short,
          label: "Title (optional)",
          placeholder: "Playing online",
          required: false,
          max_length: 256,
          ...value(fill.title),
        }),
        field({
          custom_id: "answer",
          style: TextInputStyle.Paragraph,
          label: "Answer (Discord markdown and links work)",
          required: true,
          max_length: MAX_ANSWER,
          ...value(fill.answer && clip(fill.answer, MAX_ANSWER)),
        }),
      ],
    },
  };
}

const forOption = {
  type: OptionType.User,
  name: "for",
  description: "Someone to point the answer at (mentions them)",
  required: false,
};

async function discordCall(
  fetcher: typeof fetch,
  token: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  return fetcher(`${API}${path}`, {
    method,
    headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function whyRefused(res: Response): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { code?: number; message?: string };
  if (body.code === 30032) return "the server has as many commands as Discord allows";
  if (body.code === 50001 || res.status === 403)
    return "the bot can't add commands here (re-invite it with the applications.commands scope)";
  return `Discord answered ${res.status}${body.message ? `: ${body.message}` : ""}`;
}

interface Fields {
  name: string;
  description: string;
  title: string;
  answer: string;
}

async function saveShortcut(
  interaction: Interaction,
  fields: Fields,
  was: string,
  env: ShortcutEnv,
  fetcher: typeof fetch,
): Promise<void> {
  const guild = interaction.guild_id!;
  const token = env.DISCORD_BOT_TOKEN!;
  const store = shortcutStore(env.STATUS_MESSAGE!, guild);
  const reply = (content: string, extra: MessageData = {}) =>
    editOriginal(interaction, { content, ...extra, allowed_mentions: { parse: [] } }, fetcher);
  try {
    const all = await store.load();
    const isNew = !all[fields.name];
    if (isNew && Object.keys(all).length - (was && all[was] ? 1 : 0) >= MAX_SHORTCUTS) {
      await reply(`There are already ${MAX_SHORTCUTS} shortcuts. Remove one first.`);
      return;
    }
    const commands = `/applications/${interaction.application_id}/guilds/${guild}/commands`;
    // A POST with a name the server has replaces that command.
    const res = await discordCall(fetcher, token, "POST", commands, {
      name: fields.name,
      description: fields.description,
      options: [forOption],
    });
    if (!res.ok) {
      await reply(`Couldn't save /${fields.name}: ${await whyRefused(res)}.`);
      return;
    }
    const { id } = (await res.json()) as { id: string };
    const renamed = was && was !== fields.name ? all[was] : undefined;
    if (renamed) {
      const gone = await discordCall(fetcher, token, "DELETE", `${commands}/${renamed.commandId}`);
      if (gone.ok || gone.status === 404) delete all[was];
    }
    all[fields.name] = {
      ...fields,
      commandId: id,
      by: userOf(interaction)?.id ?? "",
      at: Date.now(),
    };
    await store.save(all);
    const verb = renamed ? `Renamed /${was} to` : isNew ? "Made" : "Changed";
    await reply(`${verb} /${fields.name}. It answers like this:`, {
      embeds: shortcutMessage(all[fields.name]!).embeds,
    });
  } catch {
    await reply(`Couldn't save /${fields.name}. Try again.`).catch(() => {});
  }
}

async function removeShortcut(
  interaction: Interaction,
  name: string,
  env: ShortcutEnv,
  fetcher: typeof fetch,
): Promise<void> {
  const guild = interaction.guild_id!;
  const store = shortcutStore(env.STATUS_MESSAGE!, guild);
  const reply = (content: string) =>
    editOriginal(interaction, { content, allowed_mentions: { parse: [] } }, fetcher);
  try {
    const all = await store.load();
    const s = all[name];
    if (!s) {
      await reply(`There's no shortcut called /${name}.`);
      return;
    }
    const path = `/applications/${interaction.application_id}/guilds/${guild}/commands/${s.commandId}`;
    const res = await discordCall(fetcher, env.DISCORD_BOT_TOKEN!, "DELETE", path);
    // Already gone from Discord is as good as removed.
    if (!res.ok && res.status !== 404) {
      await reply(`Couldn't remove /${name}: ${await whyRefused(res)}.`);
      return;
    }
    delete all[name];
    await store.save(all);
    await reply(`Removed /${name}.`);
  } catch {
    await reply(`Couldn't remove /${name}. Try again.`).catch(() => {});
  }
}

export function listMessage(all: Record<string, Shortcut>): MessageData {
  const rows = Object.values(all)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(
      (s) =>
        `**/${s.name}**: ${s.description}${s.by ? ` (<@${s.by}>, <t:${Math.floor(s.at / 1000)}:R>)` : ""}`,
    );
  return {
    content: rows.length
      ? clip(rows.join("\n"), 2000)
      : "No shortcuts yet. Make one with `/shortcut set`, or right-click a message › Apps › Save as shortcut.",
    flags: EPHEMERAL,
    allowed_mentions: { parse: [] },
  };
}

/** The subcommand run, with its options. */
function subcommand(
  interaction: Interaction,
): { name: string; options: CommandOption[] } | undefined {
  const sub = interaction.data?.options?.[0];
  return sub ? { name: sub.name, options: sub.options ?? [] } : undefined;
}

/**
 * The moderator side: /shortcut, Save as shortcut, the form and the name's
 * autocomplete. Undefined for any other interaction.
 */
export async function shortcutInteraction(
  interaction: Interaction,
  env: ShortcutEnv,
  /** The bot's own commands' names, which a shortcut can't take. */
  builtIn: ReadonlySet<string>,
  waitUntil: (work: Promise<unknown>) => void,
  fetcher: typeof fetch = fetch,
): Promise<InteractionResponse | undefined> {
  const data = interaction.data;
  const isModal =
    interaction.type === InteractionType.ModalSubmit && data?.custom_id?.startsWith(MODAL_PREFIX);
  const isCommand =
    (interaction.type === InteractionType.ApplicationCommand ||
      interaction.type === InteractionType.Autocomplete) &&
    (data?.name === SHORTCUT_COMMAND || data?.name === SAVE_SHORTCUT);
  if (!isModal && !isCommand) return undefined;

  const guild = interaction.guild_id;
  if (interaction.type === InteractionType.Autocomplete) {
    if (!guild || !env.STATUS_MESSAGE || !canModerate(interaction))
      return { type: ResponseType.AutocompleteResult, data: { choices: [] } };
    const typed = normalizeName(
      String(subcommand(interaction)?.options.find((o) => o.focused)?.value ?? ""),
    );
    const names = Object.keys(await shortcutStore(env.STATUS_MESSAGE, guild).load())
      .filter((n) => n.includes(typed))
      .sort()
      .slice(0, 25);
    return {
      type: ResponseType.AutocompleteResult,
      data: { choices: names.map((n) => ({ name: `/${n}`, value: n })) },
    };
  }

  if (!guild) return onlyYou("Shortcuts are made in a server.");
  if (!canModerate(interaction))
    return onlyYou("Only moderators (Manage Messages) can change shortcuts.");
  if (!env.DISCORD_BOT_TOKEN || !env.STATUS_MESSAGE)
    return onlyYou("Shortcuts aren't set up on this bot (it needs its token and STATUS_MESSAGE).");
  const store = shortcutStore(env.STATUS_MESSAGE, guild);

  if (interaction.type === InteractionType.ModalSubmit) {
    const was = data!.custom_id!.slice(MODAL_PREFIX.length);
    const fields: Fields = {
      name: normalizeName(modalValue(interaction, "name") ?? ""),
      description: (modalValue(interaction, "description") ?? "").trim(),
      title: (modalValue(interaction, "title") ?? "").trim(),
      answer: (modalValue(interaction, "answer") ?? "").trim(),
    };
    const bad = badName(fields.name, builtIn);
    if (bad) return onlyYou(`${bad} Nothing was saved.`);
    if (!fields.description || !fields.answer)
      return onlyYou("A shortcut needs a description and an answer. Nothing was saved.");
    waitUntil(saveShortcut(interaction, fields, was, env, fetcher));
    return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
  }

  if (data?.name === SAVE_SHORTCUT) {
    const target = data.resolved?.messages?.[data.target_id ?? ""];
    const text = [target?.content, ...(target?.embeds ?? []).map((e) => e.description)]
      .filter(Boolean)
      .join("\n\n")
      .trim();
    if (!text) return onlyYou("That message has no text to save.");
    return shortcutModal({ answer: text });
  }

  const sub = subcommand(interaction);
  const name = normalizeName(String(sub?.options.find((o) => o.name === "name")?.value ?? ""));
  if (sub?.name === "list") {
    return { type: ResponseType.ChannelMessage, data: listMessage(await store.load()) };
  }
  if (sub?.name === "remove") {
    waitUntil(removeShortcut(interaction, name, env, fetcher));
    return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
  }
  if (sub?.name === "set") {
    const bad = badName(name, builtIn);
    if (bad) return onlyYou(bad);
    const s = (await store.load())[name];
    return s ? shortcutModal(s, name) : shortcutModal({ name });
  }
  return onlyYou("I don't know that one.");
}

/** Anyone's run of a shortcut: its answer, or undefined if `name` isn't one here. */
export async function shortcutReply(
  interaction: Interaction,
  env: ShortcutEnv,
): Promise<InteractionResponse | undefined> {
  const name = interaction.data?.name;
  const guild = interaction.guild_id;
  if (
    interaction.type !== InteractionType.ApplicationCommand ||
    !name ||
    !guild ||
    !env.STATUS_MESSAGE
  )
    return undefined;
  const s = (await shortcutStore(env.STATUS_MESSAGE, guild).load())[name];
  if (!s) return undefined;
  const mention = interaction.data?.options?.find((o) => o.name === "for")?.value;
  return {
    type: ResponseType.ChannelMessage,
    data: shortcutMessage(s, mention === undefined ? undefined : String(mention)),
  };
}
