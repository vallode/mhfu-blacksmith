/**
 * Whetstone's ad hoc server in Discord: how many hunters are on it and where,
 * read from its public /status (apps/adhoc-server). /online answers with it,
 * and the Worker's cron keeps one message in a channel up to date, editing it
 * every minute. StatusMessage remembers that message's ID, so the bot needs no
 * permission to read the channel's history.
 */
import { API, type Embed, type MessageData } from "./discord.js";
import { linkButtonRow } from "./link.js";

export const ONLINE_COMMAND = "online";

export interface Counts {
  hunters: number;
  village: number;
  halls: { hall: number; hunters: number }[];
}

/** The game has 24 halls. */
const HALLS_PER_COLUMN = 8;
const ONLINE_COLOR = 0x57f287;
const OFFLINE_COLOR = 0xed4245;
/** How long the server may take to answer, each of the two tries. */
const ANSWER_MS = 4000;

const isCount = (n: unknown) => Number.isInteger(n) && (n as number) >= 0;

/** The server's counts, or undefined if it doesn't answer twice running. */
export async function fetchCounts(
  url: string,
  fetcher: typeof fetch = fetch,
): Promise<Counts | undefined> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetcher(url, { signal: AbortSignal.timeout(ANSWER_MS) });
      if (!res.ok) continue;
      const c = (await res.json()) as Counts;
      if (
        isCount(c.hunters) &&
        isCount(c.village) &&
        Array.isArray(c.halls) &&
        c.halls.every((h) => isCount(h.hall) && isCount(h.hunters))
      )
        return c;
    } catch {
      // Unreachable, too slow, or not JSON.
    }
  }
  return undefined;
}

export function statusEmbed(counts: Counts | undefined, now = Date.now()): Embed {
  // Subtext in the description: Discord renders no timestamps in a footer.
  const checked = `-# Checked <t:${Math.floor(now / 1000)}:R> · adhoc.vallode.com`;
  const base = { author: { name: "Whetstone online" } };
  if (!counts) {
    return {
      ...base,
      color: OFFLINE_COLOR,
      title: "The server isn't answering",
      description: checked,
    };
  }
  const inHalls = counts.halls.reduce((sum, h) => sum + h.hunters, 0);
  const byHall = new Map(counts.halls.map((h) => [h.hall, h.hunters]));
  // Every hall, empty or not, in three inline columns of eight: the columns
  // are what make the embed take the whole width.
  const columns = [0, 1, 2].map((c) => {
    const first = c * HALLS_PER_COLUMN + 1;
    const lines = Array.from({ length: HALLS_PER_COLUMN }, (_, i) => {
      const hall = first + i;
      const n = byHall.get(hall) ?? 0;
      return `\`${String(hall).padStart(2, "0")}\` ${n ? `**${n}**` : "·"}`;
    });
    return {
      name: `Halls ${first}–${first + HALLS_PER_COLUMN - 1}`,
      value: lines.join("\n"),
      inline: true,
    };
  });
  return {
    ...base,
    color: ONLINE_COLOR,
    title: `${counts.hunters || "No"} ${counts.hunters === 1 ? "hunter" : "hunters"} online`,
    description: `🏘️ Pokke Village: **${counts.village}**\n🏛️ Gathering Halls: **${inHalls}**`,
    fields: [...columns, { name: "\u200b", value: checked }],
  };
}

/** /online's reply, with the Link my hunter button when linking is set up. */
export async function statusReply(
  url: string,
  fetcher?: typeof fetch,
  linkButton = false,
): Promise<MessageData> {
  return {
    embeds: [statusEmbed(await fetchCounts(url, fetcher))],
    ...(linkButton ? { components: [linkButtonRow] } : {}),
  };
}

/** What StatusMessage uses of a Durable Object's state. */
export interface StatusState {
  storage: {
    get<T>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
  };
}

/** The STATUS_MESSAGE binding (wrangler.jsonc). */
export interface StatusNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(url: string, init?: RequestInit): Promise<Response> };
}

/**
 * The status message's ID at "/": GET reads it, PUT sets it. Another path
 * keeps another value the same way (live-roles.ts keeps its state at
 * "/live-roles"), so the cron's other jobs need no binding of their own.
 */
export class StatusMessage {
  constructor(private readonly state: StatusState) {}

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    const key = path === "/" ? "id" : path.slice(1);
    if (request.method === "PUT") await this.state.storage.put(key, await request.text());
    return new Response((await this.state.storage.get<string>(key)) ?? "");
  }
}

export interface StatusPost {
  url: string;
  channel: string;
  token: string;
  store: StatusNamespace;
  /** Put the Link my hunter button under it (linking is set up). */
  linkButton?: boolean;
}

/** Edits the channel's status message, posting it first if there's none. */
export async function postStatus(post: StatusPost, fetcher: typeof fetch = fetch): Promise<void> {
  const store = post.store.get(post.store.idFromName(post.channel));
  const id = await (await store.fetch("https://status/")).text();
  const body = JSON.stringify({
    embeds: [statusEmbed(await fetchCounts(post.url, fetcher))],
    components: post.linkButton ? [linkButtonRow] : [],
    allowed_mentions: { parse: [] },
  });
  const messages = `${API}/channels/${post.channel}/messages`;
  const send = (method: string, url: string) =>
    fetcher(url, {
      method,
      headers: { authorization: `Bot ${post.token}`, "content-type": "application/json" },
      body,
    });
  if (id) {
    const edited = await send("PATCH", `${messages}/${id}`);
    if (edited.ok) return;
    // Only a message that's gone is posted again: anything else would fill the channel.
    if (edited.status !== 404) throw new Error(`Editing the status: ${edited.status}`);
  }
  const posted = await send("POST", messages);
  if (!posted.ok) throw new Error(`Posting the status: ${posted.status}`);
  const { id: fresh } = (await posted.json()) as { id: string };
  await store.fetch("https://status/", { method: "PUT", body: fresh });
}
