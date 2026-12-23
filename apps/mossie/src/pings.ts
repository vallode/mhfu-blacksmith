/**
 * Ping roles: /pings. Two roles people opt in to, which moderators mention
 * when they post announcements or polls: Announcement pings
 * (ANNOUNCEMENT_ROLE_ID) and Poll pings (POLL_ROLE_ID). /pings turns either
 * on or off; with neither chosen, it says which are on.
 *
 * Giving out roles works as it does for /color (roles.ts, role-api.ts): the
 * bot's token, the server's roles by ID, and no role that has moderator
 * permissions is given.
 */
import {
  EPHEMERAL,
  InteractionType,
  OptionType,
  optionValue,
  ResponseType,
  type Interaction,
  type InteractionResponse,
} from "./discord.js";
import {
  answer,
  asBot,
  CHANGE_MS,
  CHECK_MS,
  DiscordError,
  MODERATING_PERMISSIONS,
  NOT_SET_UP,
  trouble,
  Unsure,
} from "./role-api.js";

export const PINGS_COMMAND = "pings";

export interface PingsEnv {
  DISCORD_BOT_TOKEN?: string;
  /** The role /pings gives for announcement pings. */
  ANNOUNCEMENT_ROLE_ID?: string;
  /** The role /pings gives for poll pings. */
  POLL_ROLE_ID?: string;
  /** Workers rate limiting binding (wrangler.jsonc), keyed by Discord user. */
  LINK_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

/** The pings /pings manages, in the order it lists them. */
export const PING_KINDS = [
  { option: "announcements", label: "Announcement pings", env: "ANNOUNCEMENT_ROLE_ID" },
  { option: "polls", label: "Poll pings", env: "POLL_ROLE_ID" },
] as const;

export type PingKind = (typeof PING_KINDS)[number];

/** /pings' options: on or off for each ping; leave either out to leave it be. */
export const PINGS_OPTIONS = [
  {
    type: OptionType.String,
    name: "announcements",
    description: "Get pinged for announcements",
    choices: [
      { name: "on", value: "on" },
      { name: "off", value: "off" },
    ],
  },
  {
    type: OptionType.String,
    name: "polls",
    description: "Get pinged for polls",
    choices: [
      { name: "on", value: "on" },
      { name: "off", value: "off" },
    ],
  },
] as const;

const isSnowflake = (v: string | undefined): v is string => !!v && /^\d{1,24}$/.test(v);

/** The ping roles set up in the env, ignoring IDs that aren't ones. */
export function pingRoles(env: PingsEnv) {
  return PING_KINDS.flatMap((kind) => {
    const role = env[kind.env];
    return isSnowflake(role) ? [{ option: kind.option, label: kind.label, role }] : [];
  });
}

const NO_ROLE = "This server doesn't have that role.";

const onlyYou = (content: string): InteractionResponse => ({
  type: ResponseType.ChannelMessage,
  data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } },
});

interface Pick {
  kind: PingKind;
  role?: string;
  asked?: boolean;
}

/** /pings: turns announcement and poll pings on or off, or says which are on. Undefined for anything else. */
export async function pingsInteraction(
  interaction: Interaction,
  env: PingsEnv,
  waitUntil: (work: Promise<unknown>) => void,
  fetcher: typeof fetch = fetch,
): Promise<InteractionResponse | undefined> {
  if (
    interaction.type !== InteractionType.ApplicationCommand ||
    interaction.data?.name !== PINGS_COMMAND
  )
    return undefined;
  const { guild_id: guildId, member } = interaction;
  if (!guildId || !member) return onlyYou("That only works in a server.");
  const token = env.DISCORD_BOT_TOKEN;
  if (!token) return onlyYou(NOT_SET_UP);
  const configured = pingRoles(env);
  if (!configured.length) return onlyYou("Ping roles aren't set up yet.");

  const picks: Pick[] = [];
  for (const kind of PING_KINDS) {
    const asked = optionValue(interaction, kind.option);
    if (asked !== undefined && asked !== "on" && asked !== "off")
      return onlyYou("Pick on or off for each ping.");
    picks.push({
      kind,
      role: configured.find((c) => c.option === kind.option)?.role,
      asked: asked === undefined ? undefined : asked === "on",
    });
  }
  if (
    env.LINK_LIMITER &&
    !(await env.LINK_LIMITER.limit({ key: `pings:${member.user.id}` })).success
  )
    return onlyYou("That's a lot at once. Try again in a minute.");

  const work = async (): Promise<string> => {
    const deadline = Date.now() + CHANGE_MS;
    const memberPath = `/guilds/${guildId}/members/${member.user.id}`;
    const send = (method: "GET" | "PUT" | "DELETE", path: string, by = deadline) =>
      asBot(method, path, `Ran /${PINGS_COMMAND}`, token, by, fetcher);
    const rolesNow = async (by?: number) =>
      ((await (await send("GET", memberPath, by)).json()) as { roles: string[] }).roles;
    const setRole = async (id: string, on: boolean) => {
      try {
        await send(on ? "PUT" : "DELETE", `${memberPath}/roles/${id}`);
      } catch (e) {
        if (e instanceof DiscordError && e.status < 500) throw e;
        // No answer, but Discord may have made the change, and "try again" would undo it.
        const roles = await rolesNow(deadline + CHECK_MS).catch(() => {
          throw new Unsure(e instanceof Error ? e.message : String(e));
        });
        if (roles.includes(id) !== on) throw e;
      }
    };

    const has = new Set(member.roles ?? []);
    const notes: string[] = [];
    const state = () =>
      picks
        .filter((p) => p.role)
        .map((p) => `${p.kind.label} are ${has.has(p.role!) ? `on (<@&${p.role}>)` : "off"}.`)
        .join(" ");
    const say = (last: string) => [state(), ...notes, last].filter(Boolean).join(" ");
    let rolesList: { id: string; permissions: string }[] | undefined;
    try {
      for (const pick of picks) {
        if (!pick.role) {
          if (pick.asked !== undefined) notes.push(`${pick.kind.label} aren't set up yet.`);
          continue;
        }
        if (pick.asked === undefined || pick.asked === has.has(pick.role)) continue;
        if (pick.asked) {
          rolesList ??= (await (await send("GET", `/guilds/${guildId}/roles`)).json()) as {
            id: string;
            permissions: string;
          }[];
          const found = rolesList.find((r) => r.id === pick.role);
          if (!found) return say(NO_ROLE);
          if (BigInt(found.permissions) & MODERATING_PERMISSIONS)
            return say(`I can't give out <@&${pick.role}>: it has moderator permissions.`);
        }
        await setRole(pick.role, pick.asked);
        if (pick.asked) has.add(pick.role);
        else has.delete(pick.role);
      }
    } catch (e) {
      return say(trouble(e));
    }
    const change = picks
      .filter((p) => p.role)
      .map((p) => `\`/pings ${p.kind.option}:on\``)
      .join(" or ");
    return say(`${change} changes them.`);
  };

  waitUntil(work().then((said) => answer(interaction, said, fetcher)));
  return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
}
