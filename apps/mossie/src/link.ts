/**
 * Linking Whetstone hunters to Discord accounts (docs/account-linking.md):
 * /link, the status message's "Link my hunter" button, and /unlink.
 *
 * /link asks the ad hoc server (apps/adhoc-server, api.ts) for eight PSP
 * buttons and shows them to the caller only. The player presses them in game;
 * the server then edits this same reply itself, through the interaction's
 * token, to say the link is made. /unlink lists the caller's hunters as a
 * menu, and a pick unlinks one.
 *
 * Every call to the server is signed with ADHOC_API_SECRET (HMAC-SHA256 over
 * the time, method, path and body), which it shares; without the secret these
 * commands say linking isn't set up.
 */
import {
  ButtonStyle,
  ComponentType,
  EPHEMERAL,
  editOriginal,
  InteractionType,
  ResponseType,
  userOf,
  type ActionRow,
  type Interaction,
  type InteractionResponse,
  type MessageData,
} from "./discord.js";

export const LINK_COMMAND = "link";
export const UNLINK_COMMAND = "unlink";
/** The status message's button. */
export const LINK_BUTTON = "link:start";
const UNLINK_PICK = "unlink:pick";

/** The home server by its own name: linked ones don't answer these calls (the ad hoc server's README, "Linked servers"). */
const API_URL = "http://eu.adhoc.vallode.com:27314";
const ANSWER_MS = 8000;

/** The buttons by the number the server gives (link.ts's BUTTONS), as the game draws them. */
export const PSP_BUTTONS = ["△", "○", "×", "□", "↑", "→", "↓", "←"] as const;

export interface LinkEnv {
  /**
   * The way to the ad hoc server's API through its Cloudflare Tunnel (wrangler.jsonc's
   * vpc_services), so what's asked and answered isn't readable on the way. Without it, plain HTTP.
   */
  ADHOC_API?: { fetch: typeof fetch };
  /** The ad hoc server's API, with no trailing slash. */
  ADHOC_API_URL?: string;
  /** The API's shared secret (the server's LINK_SECRET). */
  ADHOC_API_SECRET?: string;
  /** Workers rate limiting binding (wrangler.jsonc), keyed by Discord user. */
  LINK_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

/** The button on the status message and /online's reply. */
export const linkButtonRow: ActionRow = {
  type: ComponentType.ActionRow,
  components: [
    {
      type: ComponentType.Button,
      style: ButtonStyle.Primary,
      label: "Link my hunter",
      custom_id: LINK_BUTTON,
    },
  ],
};

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** The server's X-Link-Signature for a request (apps/adhoc-server/src/api.ts). */
export async function signature(
  secret: string,
  t: number,
  method: string,
  path: string,
  body: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${t}\n${method}\n${path}\n${body}`),
  );
  return `t=${t},v1=${hex(mac)}`;
}

/** The server answered, with an error status. */
export class ServerError extends Error {
  constructor(readonly status: number) {
    super(`The server answered ${status}`);
  }
}

/** A signed POST to the server's API; its JSON answer, or an error (ServerError if it answered). */
export async function callServer<T>(
  env: LinkEnv,
  path: string,
  input: unknown,
  fetcher: typeof fetch = fetch,
  nowS = Math.floor(Date.now() / 1000),
): Promise<T> {
  const body = JSON.stringify(input);
  const send: typeof fetch = env.ADHOC_API
    ? (url, init) => env.ADHOC_API!.fetch(url, init)
    : fetcher;
  const res = await send(`${env.ADHOC_API_URL ?? API_URL}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-link-signature": await signature(env.ADHOC_API_SECRET!, nowS, "POST", path, body),
    },
    body,
    signal: AbortSignal.timeout(ANSWER_MS),
  });
  if (!res.ok) throw new ServerError(res.status);
  return (await res.json()) as T;
}

/** What the caller is called on Discord: their server nickname, display name or username. */
export function displayName(interaction: Interaction): string {
  const user = userOf(interaction);
  return interaction.member?.nick || user?.global_name || user?.username || "you";
}

/** The reply with the buttons to press. */
export function buttonsMessage(buttons: number[], expiresAt: number): MessageData {
  const sequence = buttons.map((b) => PSP_BUTTONS[b] ?? "?").join(" ");
  const dpad = buttons.every((b) => b >= 4 && b < 8) ? " on the d-pad" : "";
  return {
    content: [
      `In Whetstone, turn **Online** on, open **Link to Discord** (START › Whetstone, page 2) and press${dpad}:`,
      `# ${sequence}`,
      ...(buttons.length > 6 ? ["-# An older Whetstone takes only the first six."] : []),
      `-# Works until <t:${Math.floor(expiresAt / 1000)}:t>.`,
    ].join("\n"),
    components: [],
  };
}

interface Hunter {
  id: string;
  name: string;
  linkedAt: number;
}

/** /unlink's reply: a menu of the caller's hunters. */
export function unlinkMessage(hunters: Hunter[]): MessageData {
  if (!hunters.length) return { content: "You have no linked hunters.", components: [] };
  return {
    content: "Pick a hunter to unlink. It forgets the link the next time it goes online.",
    components: [
      {
        type: ComponentType.ActionRow,
        components: [
          {
            type: ComponentType.StringSelect,
            custom_id: UNLINK_PICK,
            placeholder: "Hunter",
            options: hunters.slice(0, 25).map((h) => ({
              label: `${h.name || "Unnamed hunter"} · linked ${new Date(h.linkedAt).toISOString().slice(0, 10)}`,
              value: h.id,
            })),
          },
        ],
      },
    ],
  };
}

const onlyYou = (content: string): InteractionResponse => ({
  type: ResponseType.ChannelMessage,
  data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } },
});

const NOT_ANSWERING = {
  content: "Whetstone's server isn't answering. Try again in a minute.",
  components: [],
};
const BUSY = {
  content: "Too many hunters are linking right now. Try again in a few minutes.",
  components: [],
};

/**
 * /link, the Link my hunter button, /unlink and its menu: the response, or
 * undefined for any other interaction.
 */
export async function linkInteraction(
  interaction: Interaction,
  env: LinkEnv,
  waitUntil: (work: Promise<unknown>) => void,
  fetcher: typeof fetch = fetch,
): Promise<InteractionResponse | undefined> {
  const command =
    interaction.type === InteractionType.ApplicationCommand ? interaction.data?.name : undefined;
  const component =
    interaction.type === InteractionType.MessageComponent ? interaction.data?.custom_id : undefined;
  const linking = command === LINK_COMMAND || component === LINK_BUTTON;
  const unlinking = command === UNLINK_COMMAND;
  const picked = component === UNLINK_PICK;
  if (!linking && !unlinking && !picked) return undefined;

  if (!env.ADHOC_API_SECRET) return onlyYou("Linking isn't set up yet.");
  const user = userOf(interaction);
  if (!user) return onlyYou("I can't tell who you are.");
  if (env.LINK_LIMITER && !(await env.LINK_LIMITER.limit({ key: user.id })).success)
    return onlyYou("That's a lot at once. Try again in a minute.");

  const reply = (work: () => Promise<MessageData>) =>
    waitUntil(
      work()
        .catch((e) => (e instanceof ServerError && e.status === 503 ? BUSY : NOT_ANSWERING))
        .then((m) => editOriginal(interaction, m, fetcher))
        .catch(() => {}),
    );

  if (linking) {
    reply(async () => {
      const { buttons, expiresAt } = await callServer<{ buttons: number[]; expiresAt: number }>(
        env,
        "/link",
        { discordId: user.id, discordName: displayName(interaction), token: interaction.token },
        fetcher,
      );
      return buttonsMessage(buttons, expiresAt);
    });
    // A new message only the caller sees, even from the status message's button.
    return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
  }

  if (unlinking) {
    reply(async () => {
      const { hunters } = await callServer<{ hunters: Hunter[] }>(
        env,
        "/hunters",
        { discordId: user.id },
        fetcher,
      );
      return unlinkMessage(hunters);
    });
    return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
  }

  const hunterId = interaction.data?.values?.[0] ?? "";
  reply(async () => {
    const { removed } = await callServer<{ removed: boolean }>(
      env,
      "/unlink",
      { discordId: user.id, hunterId },
      fetcher,
    );
    return {
      content: removed ? "Unlinked." : "That hunter isn't linked to you any more.",
      components: [],
    };
  });
  return { type: ResponseType.DeferredUpdateMessage };
}
