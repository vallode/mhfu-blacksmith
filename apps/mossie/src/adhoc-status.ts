/**
 * Whetstone's ad hoc server in Discord: how many hunters are on it, where, and
 * what they're hunting, read from its public /status (apps/adhoc-server).
 * /online answers with it, to whoever asked alone, and the Worker's cron keeps
 * one message in a channel up to date, editing it every minute, and the count in
 * the channel's name. StatusMessage remembers that message's ID, so the bot needs
 * no permission to read the channel's history.
 *
 * It's shown as a card the site draws (blacksmith's src/lib/online-card.ts) with
 * the quests as text under it, or all as text when there's no card.
 */
import {
  HALL_COUNT,
  HOUR_COUNT,
  LANGUAGES,
  onlineCardPath,
  TILE_LANGUAGES,
  type OnlineCard,
  type OnlineHall,
  type Rank,
} from "blacksmith/src/lib/online-card.js";
import {
  API,
  clip,
  ComponentType,
  COMPONENTS_V2,
  type ComponentMessage,
  type TextDisplay,
} from "./discord.js";
import { linkButtonRow } from "./link.js";

export const ONLINE_COMMAND = "online";

/** A party out on a quest. What isn't known of the quest is left out. */
export interface Party {
  hunters: number;
  minutes: number;
  quest?: string;
  /** The game's number of the monster it's for. */
  monster?: number;
  /** 1-8, or 1-3 in G rank. */
  stars?: number;
  rank?: Rank;
  /** Its time limit in minutes. */
  limit?: number;
}

export interface Hall {
  hall: number;
  hunters: number;
  /** The parties out, longest first; an older server doesn't say. */
  out?: Party[];
  /** The rank of the last quest anyone in it came back from. */
  lastRank?: Rank;
  /** What its hunters speak, the most spoken first, by LANGUAGES' numbers; not there when nobody has said. */
  languages?: number[];
}

export interface Counts {
  hunters: number;
  village: number;
  halls: Hall[];
  /** In the Training School's Group Training; an older server doesn't say. */
  training?: number;
  /** The hunters' average ping, each to their own server; not there when too few are measured. */
  pingMs?: number;
  /** The most hunters on in each of the last 24 clock hours, oldest first; an older server doesn't say. */
  hours?: number[];
}

const ONLINE_COLOR = 0x57f287;
const OFFLINE_COLOR = 0xed4245;
/** How long the server may take to answer, each of the two tries. */
const ANSWER_MS = 4000;
/** ... and the site to draw the card. */
const CARD_MS = 10_000;
/** Between renames: Discord takes about two of a channel in 10 minutes. */
const RENAME_MS = 5 * 60_000;
/** The most quests listed under the card. */
const QUESTS_MAX = 8;
/** The card's ping goes by this many ms, so it isn't drawn again for every one. */
const PING_STEP = 5;

const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;
const isRank = (n: unknown) => n === undefined || n === 1 || n === 2 || n === 3;
const isMaybeCount = (n: unknown) => n === undefined || isCount(n);

const isParty = (p: Party) =>
  isCount(p.hunters) &&
  isCount(p.minutes) &&
  (p.quest === undefined || typeof p.quest === "string") &&
  [p.monster, p.stars, p.limit].every(isMaybeCount) &&
  isRank(p.rank);

const isHall = (h: Hall) =>
  isCount(h.hall) &&
  isCount(h.hunters) &&
  (h.out === undefined || (Array.isArray(h.out) && h.out.every(isParty))) &&
  isRank(h.lastRank) &&
  (h.languages === undefined || (Array.isArray(h.languages) && h.languages.every(isCount)));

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
        c.halls.every(isHall) &&
        isMaybeCount(c.training) &&
        isMaybeCount(c.pingMs) &&
        (c.hours === undefined || (Array.isArray(c.hours) && c.hours.every(isCount)))
      )
        return c;
    } catch {
      // Unreachable, too slow, or not JSON.
    }
  }
  return undefined;
}

const inHalls = (counts: Counts) => counts.halls.reduce((sum, h) => sum + h.hunters, 0);
const isListed = (h: Hall) => h.hall >= 1 && h.hall <= HALL_COUNT && h.hunters > 0;
const hallNumber = (hall: number) => String(hall).padStart(2, "0");
const people = (n: number) => `${n || "No"} ${n === 1 ? "hunter" : "hunters"} online`;

/** What's spoken in a hall, by number, but for a language newer than this list. */
const spokenIn = ({ languages = [] }: Hall) => languages.filter((n) => LANGUAGES[n - 1]);
/** The same as text, " EN ES", or nothing. */
const codesOf = (h: Hall) =>
  spokenIn(h)
    .map((n) => ` ${LANGUAGES[n - 1]}`)
    .join("");

/** A hall's tile on the card: its largest party's quest, of equals the one out longest. */
function tileOf(h: Hall): OnlineHall {
  const { hall, hunters, out = [], lastRank } = h;
  const languages = spokenIn(h).slice(0, TILE_LANGUAGES);
  const most = Math.max(...out.map((p) => p.hunters));
  const party = out.find((p) => p.hunters === most);
  const away = out.reduce((sum, p) => sum + p.hunters, 0);
  const rank = party ? party.rank : lastRank;
  return {
    ...{ hall, hunters, out: Math.min(away, hunters) },
    ...(rank ? { rank } : {}),
    ...(party?.monster ? { monster: party.monster } : {}),
    ...(languages.length ? { languages } : {}),
  };
}

/** What the card shows; undefined from a server that doesn't say enough for one. */
export function cardOf(counts: Counts): OnlineCard | undefined {
  const { hunters, village, halls, pingMs, hours } = counts;
  if (hours?.length !== HOUR_COUNT || halls.some((h) => !h.out)) return undefined;
  const ping = pingMs && Math.max(1, Math.round(pingMs / PING_STEP)) * PING_STEP;
  return {
    ...{ hunters, village, inHalls: inHalls(counts), hours },
    ...(ping ? { ping } : {}),
    halls: halls
      .filter(isListed)
      .sort((a, b) => a.hall - b.hall)
      .map(tileOf),
  };
}

/** The card's address, once the site has drawn it: Discord shows a gap for one that fails. */
async function drawnCard(
  site: string,
  counts: Counts,
  fetcher: typeof fetch,
): Promise<string | undefined> {
  const card = cardOf(counts);
  if (!card) return undefined;
  const url = `${site}${onlineCardPath(card)}`;
  try {
    const res = await fetcher(url, { signal: AbortSignal.timeout(CARD_MS) });
    await res.body?.cancel();
    if (res.ok && res.headers.get("content-type")?.startsWith("image/")) return url;
    console.error(`The online card: ${res.status}`);
  } catch (e) {
    console.error("The online card", e);
  }
  return undefined;
}

/** A quest's name as text: one of the server's own can have any characters in it. */
const plain = (name: string) => clip(name, 80).replace(/[\\`*_~|<>[\]()#@:-]/g, "\\$&");

/** The quests the halls are out on, longest first, a line each. */
export function questLines(halls: Hall[]): string {
  const parties = halls
    .filter(isListed)
    .flatMap(({ hall, out = [] }) => out.map((party) => ({ hall, ...party })))
    .sort((a, b) => b.minutes - a.minutes);
  const lines = parties
    .slice(0, QUESTS_MAX)
    .map(({ hall, quest, stars, rank, minutes, limit }) =>
      [
        `**${hallNumber(hall)}** ${quest ? plain(quest) : "On a quest"}`,
        ...(stars ? [`${rank === 3 ? "G★" : "★"}${stars}`] : []),
        `${minutes}${limit ? `/${limit}` : ""} min`,
      ].join(" · "),
    );
  const more = parties.length - lines.length;
  if (more > 0) lines.push(`-# and ${more} more ${more === 1 ? "hunt" : "hunts"}`);
  return lines.join("\n");
}

const textOf = (content: string): TextDisplay => ({ type: ComponentType.TextDisplay, content });

/** The status as a message: with the card at `cardUrl`, or without one all as text. */
export function statusMessage(
  counts: Counts | undefined,
  options: { cardUrl?: string; linkButton?: boolean; now?: number } = {},
): ComponentMessage {
  const { cardUrl, linkButton, now = Date.now() } = options;
  // A clock time, as a relative one ticks and resizes the message every second.
  const checked = textOf(`-# Checked at <t:${Math.floor(now / 1000)}:t> · adhoc.vallode.com`);
  const button = linkButton ? [linkButtonRow] : [];
  const message = (components: ComponentMessage["components"]) => ({
    flags: COMPONENTS_V2,
    components: [...components, ...button],
  });
  const boxed = (accent_color: number, ...texts: TextDisplay[]) =>
    message([{ type: ComponentType.Container, accent_color, components: [...texts, checked] }]);
  if (!counts) return boxed(OFFLINE_COLOR, textOf("### The server isn't answering"));

  const quests = questLines(counts.halls);
  const listed = quests ? [textOf(quests)] : [];
  const busy = counts.halls.filter(isListed);
  if (cardUrl) {
    const halls = busy.map((h) => `${hallNumber(h.hall)}: ${h.hunters}${codesOf(h)}`).join(", ");
    const description = [
      `${people(counts.hunters)}. ${counts.village} in Pokke Village, ${inHalls(counts)} in the Gathering Halls.`,
      ...(halls ? [`Hunters by hall: ${halls}.`] : []),
    ].join(" ");
    const items = [{ media: { url: cardUrl }, description: clip(description, 1024) }];
    return message([{ type: ComponentType.MediaGallery, items }, ...listed, checked]);
  }
  const lines = [
    `### ${people(counts.hunters)}`,
    `🏘️ Pokke Village: **${counts.village}**`,
    `🏛️ Gathering Halls: **${inHalls(counts)}**`,
    ...(counts.training === undefined ? [] : [`🎓 Training School: **${counts.training}**`]),
    ...(counts.pingMs === undefined ? [] : [`📶 Average ping: **${counts.pingMs} ms**`]),
    ...busy.map((h) => `\`${hallNumber(h.hall)}\` **${h.hunters}**${codesOf(h)}`),
  ];
  return boxed(ONLINE_COLOR, textOf(lines.join("\n")), ...listed);
}

/** Where the status is read from, and the site that draws its card. */
export interface StatusSource {
  url: string;
  site: string;
}

/** /online's reply, with the Link my hunter button when linking is set up. */
export async function statusReply(
  { url, site }: StatusSource,
  fetcher: typeof fetch = fetch,
  linkButton = false,
): Promise<ComponentMessage> {
  const counts = await fetchCounts(url, fetcher);
  const cardUrl = counts && (await drawnCard(site, counts, fetcher));
  return statusMessage(counts, { cardUrl, linkButton });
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
  channel: string;
  token: string;
  store: StatusNamespace;
  /** Put the Link my hunter button under it (linking is set up). */
  linkButton?: boolean;
}

/** The cron's job: the message and the channel's name, from one reading of the server. */
export async function updateStatus(
  { url, site }: StatusSource,
  post: StatusPost,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const counts = await fetchCounts(url, fetcher);
  const cardUrl = counts && (await drawnCard(site, counts, fetcher));
  // Each on its own: a rename Discord refuses doesn't stop the message.
  const failed = (
    await Promise.allSettled([
      postStatus(post, counts, fetcher, cardUrl),
      nameChannel(post, counts, fetcher),
    ])
  ).flatMap((r) => (r.status === "rejected" ? [r.reason as Error] : []));
  if (failed.length) throw new Error(failed.map((e) => e.message).join("; "));
}

/** Lowercase with no spaces: all Discord takes in a text channel's name. */
export const channelName = (counts: Counts | undefined) =>
  counts ? `online-${counts.hunters}` : "offline";

/**
 * Puts the count in the channel's name when it changed, RENAME_MS apart at
 * least. It compares with the name it last sent, so the bot needn't read the
 * channel.
 */
export async function nameChannel(
  post: StatusPost,
  counts: Counts | undefined,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<void> {
  const store = post.store.get(post.store.idFromName(post.channel));
  const saved = await (await store.fetch("https://status/name")).text();
  const last = saved ? (JSON.parse(saved) as { name: string; at: number }) : { name: "", at: 0 };
  const name = channelName(counts);
  if (name === last.name || now - last.at < RENAME_MS) return;
  const save = (sent: string) =>
    store.fetch("https://status/name", {
      method: "PUT",
      body: JSON.stringify({ name: sent, at: now }),
    });
  // A refused rename waits too, so the time is kept before Discord answers.
  await save(last.name);
  const renamed = await fetcher(`${API}/channels/${post.channel}`, {
    method: "PATCH",
    headers: { authorization: `Bot ${post.token}`, "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!renamed.ok) throw new Error(`Renaming the status channel: ${renamed.status}`);
  await save(name);
}

/** Edits the channel's status message, posting it first if there's none. */
export async function postStatus(
  post: StatusPost,
  counts: Counts | undefined,
  fetcher: typeof fetch = fetch,
  cardUrl?: string,
): Promise<void> {
  const store = post.store.get(post.store.idFromName(post.channel));
  const id = await (await store.fetch("https://status/")).text();
  const message = {
    ...statusMessage(counts, { cardUrl, linkButton: post.linkButton }),
    allowed_mentions: { parse: [] },
  };
  const messages = `${API}/channels/${post.channel}/messages`;
  const send = (method: string, url: string, body: object) =>
    fetcher(url, {
      method,
      headers: { authorization: `Bot ${post.token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  if (id) {
    // One from before the card is an embed, which has to go for components.
    const edited = await send("PATCH", `${messages}/${id}`, { ...message, embeds: null });
    if (edited.ok) return;
    // Only a message that's gone is posted again: anything else would fill the channel.
    if (edited.status !== 404) throw new Error(`Editing the status: ${edited.status}`);
  }
  const posted = await send("POST", messages, message);
  if (!posted.ok) throw new Error(`Posting the status: ${posted.status}`);
  const { id: fresh } = (await posted.json()) as { id: string };
  await store.fetch("https://status/", { method: "PUT", body: fresh });
}
