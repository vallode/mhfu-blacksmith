/**
 * The Bug Hunter mark (marks.ts), for whoever reported a bug that was fixed.
 * It's given two ways, both a moderator's:
 *
 * - /close as resolved in a thread of the bug report channel gives it to the
 *   thread's reporter (close-thread.ts);
 * - /bughunter gives it to anyone, for a bug told some other way, or one
 *   closed before the mark existed.
 *
 * The ad hoc server keeps it for good (apps/adhoc-server/src/marks.ts), linked
 * to a hunter yet or not. Nobody is told but the moderator; `/mark` lists it.
 */
import {
  editOriginal,
  EPHEMERAL,
  hasPermission,
  InteractionType,
  optionValue,
  OptionType,
  ResponseType,
  type DiscordMessage,
  type Interaction,
  type InteractionResponse,
} from "./discord.js";
import { callServer, type LinkEnv } from "./link.js";
import { BUG_HUNTER, type MarksAnswer } from "./marks.js";

export const BUG_HUNTER_COMMAND = "bughunter";

const MANAGE_THREADS = 1n << 34n;

export const BUG_HUNTER_COMMANDS = [
  {
    name: BUG_HUNTER_COMMAND,
    description: "Give someone the Bug Hunter mark, for a bug they reported (moderators)",
    contexts: [0],
    integration_types: [0],
    default_member_permissions: String(MANAGE_THREADS),
    options: [
      { type: OptionType.User, name: "user", description: "Who reported it", required: true },
    ],
  },
] as const;

/** Gives the account the mark; whether it has a linked hunter to show it on. An error if it wasn't given. */
export async function giveBugHunter(
  discordId: string,
  env: LinkEnv,
  fetcher: typeof fetch = fetch,
): Promise<{ linked: boolean }> {
  const r = await callServer<MarksAnswer>(env, "/marks", { discordId, bugHunter: true }, fetcher);
  // A server from before the mark ignores `bugHunter`.
  if (!r.marks.includes(BUG_HUNTER)) throw new Error("The server doesn't know the mark");
  return { linked: r.linked };
}

/**
 * Who reported the bug a thread is about, from its first message: the
 * Reporter that /bug names in the bot's own post, else the message's author.
 */
export function reporterOf(message: DiscordMessage | undefined): string | undefined {
  if (!message?.author?.bot) return message?.author?.id;
  for (const embed of message.embeds ?? []) {
    const reporter = embed.fields?.find((f) => f.name === "Reporter")?.value;
    const m = /^<@(\d+)>/.exec(reporter ?? "");
    if (m) return m[1];
  }
  return undefined;
}

const onlyYou = (content: string): InteractionResponse => ({
  type: ResponseType.ChannelMessage,
  data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } },
});

/** Answers /bughunter; undefined for any other interaction. */
export function bugHunterInteraction(
  interaction: Interaction,
  env: LinkEnv,
  waitUntil: (work: Promise<unknown>) => void,
  fetcher: typeof fetch = fetch,
): InteractionResponse | undefined {
  if (
    interaction.type !== InteractionType.ApplicationCommand ||
    interaction.data?.name !== BUG_HUNTER_COMMAND
  )
    return undefined;
  if (!interaction.guild_id || !hasPermission(interaction, MANAGE_THREADS))
    return onlyYou("Only moderators (Manage Threads) can give the Bug Hunter mark.");
  if (!env.ADHOC_API_SECRET) return onlyYou("Marks aren't set up yet.");
  const user = optionValue(interaction, "user");
  if (!user) return onlyYou("Pick who reported the bug.");
  waitUntil(
    giveBugHunter(user, env, fetcher)
      .then(({ linked }) =>
        linked
          ? `<@${user}> has the **Bug Hunter** mark. \`/mark\` picks which of their marks shows.`
          : `<@${user}> has the **Bug Hunter** mark. It shows once they link a hunter with \`/link\`.`,
      )
      .catch(() => "Couldn't give the mark: Whetstone's server isn't answering, or is too old.")
      .then((content) =>
        editOriginal(interaction, { content, allowed_mentions: { parse: [] } }, fetcher),
      )
      .catch(() => {}),
  );
  return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
}
