/**
 * Roles people give themselves: /color gives their name a color. Picking the
 * same one again takes the role off, and another color replaces the one they
 * have. The roles are one server's, by ID, so the command gives nothing in
 * any other.
 *
 * Giving out roles takes the bot's token (DISCORD_BOT_TOKEN), the bot in the
 * server with Manage Roles, and the bot's own role above the ones it gives.
 * Anyone can run the command, so a role that has come to moderate isn't given.
 * Each user gets a few /color changes an hour (color-limit.ts).
 */
import {
  COLOR_CHANGES,
  releaseChange,
  takeChange,
  type ColorLimiterNamespace,
} from "./color-limit.js";
import {
  EPHEMERAL,
  optionValue,
  ResponseType,
  type Interaction,
  type InteractionResponse,
} from "./discord.js";
import {
  answer,
  asBot,
  CHECK_MS,
  CHANGE_MS,
  DiscordError,
  MODERATING_PERMISSIONS,
  NOT_SET_UP,
  trouble,
  Unsure,
} from "./role-api.js";

export const COLOR_COMMAND = "color";

/** /color's choices, in the order Discord lists them, and the role of each. */
export const COLOR_ROLES = new Map([
  ["red", "1577772637881376819"],
  ["orange", "1577772471862427709"],
  ["yellow", "1577772393970147348"],
  ["green", "1577772075458760724"],
  ["blue", "1577771816171208735"],
  ["white", "1577771586247983164"],
  ["purple", "1577770922490724383"],
]);

const NO_ROLE = "This server doesn't have that role.";

const onlyYou = (content: string): InteractionResponse => ({
  type: ResponseType.ChannelMessage,
  data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } },
});

/**
 * The reply to /color, or null for any other command. It's
 * deferred, since it takes a request or more to Discord, and only the one who
 * ran the command sees it.
 */
export function roleCommand(
  interaction: Interaction,
  token: string | undefined,
  colorLimiter: ColorLimiterNamespace | undefined,
  waitUntil: (work: Promise<unknown>) => void,
  fetcher?: typeof fetch,
): InteractionResponse | null {
  if (interaction.data?.name !== COLOR_COMMAND) return null;
  const role = COLOR_ROLES.get(optionValue(interaction, "color") ?? "");
  if (!role) return onlyYou(`Pick a color: ${[...COLOR_ROLES.keys()].join(", ")}.`);
  const { guild_id: guildId, member } = interaction;
  if (!guildId || !member) return onlyYou("That only works in a server.");
  if (!token) return onlyYou(NOT_SET_UP);

  const colors = [...COLOR_ROLES.values()];
  const otherColors = (roles: string[]) => colors.filter((r) => r !== role && roles.includes(r));
  const has = member.roles ?? [];
  // With another color still on, a swap was cut short: finish it.
  const takeOff = has.includes(role) && otherColors(has).length === 0;
  // Only a new color counts: taking one off or finishing a swap is never turned away.
  const limiter = !has.includes(role) ? colorLimiter : undefined;
  /** Whether this gave a color they didn't have, or may have. */
  let gave = false;

  const change = async (): Promise<string> => {
    const deadline = Date.now() + CHANGE_MS;
    const memberPath = `/guilds/${guildId}/members/${member.user.id}`;
    const send = (method: "GET" | "PUT" | "DELETE", path: string, by = deadline) =>
      asBot(method, path, `Ran /${COLOR_COMMAND}`, token, by, fetcher);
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

    try {
      if (takeOff) {
        await setRole(role, false);
        return `You no longer have <@&${role}>.`;
      }
      const res = await send("GET", `/guilds/${guildId}/roles`);
      const found = ((await res.json()) as { id: string; permissions: string }[]).find(
        (r) => r.id === role,
      );
      if (!found) return NO_ROLE;
      if (BigInt(found.permissions) & MODERATING_PERMISSIONS)
        return `I can't give out <@&${role}>: it has moderator permissions.`;
      // Sent twice, the first may have given it by now, and that one counts.
      const isNew = !!limiter && !(await rolesNow()).includes(role);
      // The new color first: if it can't be given, the old one stays.
      try {
        await setRole(role, true);
        gave = isNew;
      } catch (e) {
        gave = isNew && e instanceof Unsure;
        throw e;
      }
    } catch (e) {
      return trouble(e);
    }
    try {
      // Read again, since another /color may have given one after this was sent.
      const others = otherColors(await rolesNow());
      for (const other of others) await setRole(other, false);
      // Two sent at once can each take the other's off.
      const now = others.length ? await rolesNow().catch(() => [role]) : [role];
      if (!now.includes(role)) {
        gave = false;
        return `Another /color sent at the same time took <@&${role}> off. Run this one again.`;
      }
    } catch (e) {
      return `You now have <@&${role}>, but another color may still be on. ${trouble(e)}`;
    }
    return `You now have <@&${role}>. Run the same command again to take it off.`;
  };

  const reply = (said: string) => answer(interaction, said, fetcher);
  /** Makes the change if the user has one left this hour. One that isn't made doesn't count. */
  const run = async (): Promise<void> => {
    if (!limiter) return reply(await change());
    const user = member.user.id;
    // A limiter that's down shouldn't take /color with it.
    const failed = (e: unknown) =>
      console.error("roles: color limiter:", e instanceof Error ? e.message : e);
    const taken = await takeChange(limiter, user).catch(failed);
    if (taken && "retryAt" in taken) {
      // Discord shows the time as "in 12 minutes", and keeps it current.
      const at = Math.ceil(taken.retryAt / 1000);
      return reply(
        `You can change your color ${COLOR_CHANGES} times an hour. Try again <t:${at}:R>.`,
      );
    }
    const said = await change();
    await Promise.all([
      reply(said),
      taken && !gave ? releaseChange(limiter, user, taken.at).catch(failed) : undefined,
    ]);
  };
  waitUntil(run());
  return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
}
