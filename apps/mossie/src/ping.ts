/**
 * /ping: how far the caller's PPSSPP is from Whetstone's server. The bot
 * runs on Cloudflare, so it can't time the caller's own connection; the ad
 * hoc server can, as the kernel times every packet it sends a player. It
 * answers `/ping` (apps/adhoc-server/src/ping.ts) with each of the
 * account's linked hunters that is online now: where it is, its lowest round
 * trip lately, how long confirmations take, how much that varies and the share
 * of packets sent again. The lowest is given as the ping: many systems hold
 * confirmations back up to 40 ms, and the game's packets don't wait for them.
 * So it needs a linked hunter, online.
 */
import {
  editOriginal,
  EPHEMERAL,
  InteractionType,
  ResponseType,
  userOf,
  type Interaction,
  type InteractionResponse,
} from "./discord.js";
import { callServer, type LinkEnv } from "./link.js";

export const PING_COMMAND = "ping";

/** One online login of a linked hunter; the figures are left out when the server couldn't read them. */
export interface PingHunter {
  name: string;
  village: boolean;
  hall?: number;
  /** In the Training School's Group Training; an older server doesn't say. */
  training?: boolean;
  ms?: number;
  jitterMs?: number;
  lowMs?: number;
  resent?: number;
}

export interface PingAnswer {
  linked: boolean;
  hunters: PingHunter[];
}

const onlyYou = (content: string): InteractionResponse => ({
  type: ResponseType.ChannelMessage,
  data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } },
});

/** Milliseconds as shown: whole above 10, one decimal below. */
export const ms = (n: number) => `${n >= 10 ? Math.round(n) : Math.round(n * 10) / 10} ms`;

const percent = (share: number) => `${Math.round(share * 1000) / 10}%`;

function placeOf(h: PingHunter): string | undefined {
  if (h.village) return "Pokke Village";
  if (h.hall !== undefined) return `Gathering Hall ${h.hall}`;
  return h.training ? "Training School" : undefined;
}

/** One hunter's line. */
function hunterLine(h: PingHunter): string {
  const place = placeOf(h);
  const who = `**${h.name || "Your hunter"}**${place ? ` (${place})` : ""}`;
  if (h.ms === undefined) return `${who} is online, but the server couldn't measure it just now.`;
  const details = [
    h.lowMs !== undefined && `confirmed in ${ms(h.ms)} on average`,
    h.jitterMs !== undefined && `varies by ±${ms(h.jitterMs)}`,
    h.resent !== undefined && `${percent(h.resent)} of packets sent again`,
  ].filter(Boolean);
  return `${who}: **${ms(h.lowMs ?? h.ms)}** round trip${details.length ? ` (${details.join(", ")})` : ""}.`;
}

/** What /ping says, from the server's answer. */
export function pingMessage(r: PingAnswer): string {
  if (!r.linked)
    return (
      "Link a hunter with `/link` first: I measure the connection your linked hunter's " +
      "PPSSPP has open to Whetstone's server."
    );
  if (!r.hunters.length)
    return (
      "None of your linked hunters is online right now. Go online in Whetstone and try " +
      "again: I measure the connection your PPSSPP has open to the server."
    );
  const lines = r.hunters.map(hunterLine);
  const measured = r.hunters.filter((h) => h.ms !== undefined);
  if (!measured.length) return lines.join("\n");
  const how = measured.every((h) => h.lowMs !== undefined)
    ? "the lowest of the last few minutes. Your system may confirm packets later than that; the game doesn't wait for it."
    : "as the server measures it.";
  return `${lines.join("\n")}\nFrom Whetstone's server to your PPSSPP and back, ${how}`;
}

/** /ping: the caller's linked hunters' round trips to the server. Undefined for anything else. */
export async function pingInteraction(
  interaction: Interaction,
  env: LinkEnv,
  waitUntil: (work: Promise<unknown>) => void,
  fetcher: typeof fetch = fetch,
): Promise<InteractionResponse | undefined> {
  if (
    interaction.type !== InteractionType.ApplicationCommand ||
    interaction.data?.name !== PING_COMMAND
  )
    return undefined;
  if (!env.ADHOC_API_SECRET) return onlyYou("/ping isn't set up yet.");
  const user = userOf(interaction);
  if (!user) return onlyYou("I can't tell who you are.");
  if (env.LINK_LIMITER && !(await env.LINK_LIMITER.limit({ key: user.id })).success)
    return onlyYou("That's a lot at once. Try again in a minute.");

  waitUntil(
    callServer<PingAnswer>(env, "/ping", { discordId: user.id }, fetcher)
      .then(pingMessage)
      .catch(() => "Whetstone's server isn't answering. Try again in a minute.")
      .then((content) => editOriginal(interaction, { content }, fetcher))
      .catch(() => {}),
  );
  return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
}
