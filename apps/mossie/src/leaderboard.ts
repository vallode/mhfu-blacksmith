/**
 * Leaderboards for linked Whetstone hunters (docs/leaderboards.md):
 * /leaderboard and /stats, from the ad hoc server's signed API
 * (apps/adhoc-server/src/boards.ts) through link.ts's callServer.
 *
 * Names show unless the player hides them: the server names every linked
 * account but those that pressed "Hide my name on leaderboards" under their
 * own /stats, which keep their place on a board as a hidden hunter.
 * /leaderboard is posted in the channel; a caller who hid their name gets
 * their own place in a second message only they see.
 */
import {
  API,
  ButtonStyle,
  ComponentType,
  EPHEMERAL,
  editOriginal,
  InteractionType,
  OptionType,
  optionValue,
  ResponseType,
  userOf,
  type ActionRow,
  type Interaction,
  type InteractionResponse,
  type MessageData,
} from "./discord.js";
import { callServer, type LinkEnv } from "./link.js";

export const LEADERBOARD_COMMAND = "leaderboard";
export const STATS_COMMAND = "stats";
const SHOW_NAME = "stats:public:on";
const HIDE_NAME = "stats:public:off";

/** What the server ranks by (boards.ts's STATS), and what each is called here. */
export const STAT_LABELS = {
  playtime: "Time online",
  hall: "Time in Gathering Halls",
  village: "Time in Pokke Village",
  sessions: "Sessions",
  days: "Days online",
  partners: "Hunters played with",
  hunts: "Hunts cleared",
  monsters: "Monsters hunted",
} as const;
export type Stat = keyof typeof STAT_LABELS;
const TIMES = new Set<Stat>(["playtime", "hall", "village"]);
/** Counted from what games report: only hunts with others that the server could check. */
const REPORTED = new Set<Stat>(["hunts", "monsters"]);

export const PERIOD_LABELS = {
  week: "last 7 days",
  month: "last 30 days",
  all: "all time",
} as const;
export type Period = keyof typeof PERIOD_LABELS;

export const LEADERBOARD_OPTIONS = [
  {
    type: OptionType.String,
    name: "stat",
    description: "What to rank hunters by",
    required: true,
    choices: Object.entries(STAT_LABELS).map(([value, name]) => ({ name, value })),
  },
  {
    type: OptionType.String,
    name: "period",
    description: "Over what time (default: the last 7 days)",
    required: false,
    choices: Object.entries(PERIOD_LABELS).map(([value, name]) => ({ name, value })),
  },
];

export const STATS_OPTIONS = [
  {
    type: OptionType.User,
    name: "user",
    description: "Whose (default: yours). Others' show unless they hid theirs",
    required: false,
  },
];

/** Seconds as hours and minutes. */
export function duration(s: number): string {
  const minutes = Math.floor(s / 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export const formatValue = (stat: Stat, value: number) =>
  TIMES.has(stat) ? duration(value) : value.toLocaleString("en-US");

const escape = (s: string) => s.replace(/[\\*_~`|>]/g, "\\$&");

interface Entry {
  rank: number;
  value: number;
  name?: string;
  discordId?: string;
}

interface Mine {
  name: string;
  rank: number | null;
  value: number;
}

export interface Board {
  stat: Stat;
  period: Period;
  hunters: number;
  top: Entry[];
  you: Mine[];
  public: boolean;
}

const HUNTS_NOTE =
  "-# A hunt counts once it's checked: the server saw you in a Gathering Hall with others during it, or a linked party member reports it too. Solo hunts don't count. Only hunters who turned on Share Hunt Stats in game (Whetstone, Online) are counted.";

const yourLine = (stat: Stat, mine: Mine) =>
  mine.rank === null
    ? `**${escape(mine.name || "Your hunter")}** isn't on this board yet.`
    : `**${escape(mine.name || "Your hunter")}** is #${mine.rank} with ${formatValue(stat, mine.value)}.`;

/** The board as the channel sees it. */
export function boardMessage(board: Board): MessageData {
  const title = `**${STAT_LABELS[board.stat]}** · ${PERIOD_LABELS[board.period]}`;
  const lines = board.top.map((e) => {
    const who =
      e.name !== undefined
        ? `**${escape(e.name || "Unnamed hunter")}**${e.discordId ? ` (<@${e.discordId}>)` : ""}`
        : "*Hidden hunter*";
    return `${e.rank}. ${who} · ${formatValue(board.stat, e.value)}`;
  });
  const notes: string[] = [];
  if (!board.top.length) notes.push("Nobody yet. Link your hunter with /link and play online.");
  if (board.public) for (const mine of board.you) notes.push(`-# ${yourLine(board.stat, mine)}`);
  if (REPORTED.has(board.stat)) notes.push(HUNTS_NOTE);
  if (board.top.some((e) => e.name === undefined))
    notes.push("-# Hidden hunters chose to keep their place without a name.");
  return {
    content: [title, ...lines, ...notes].join("\n"),
    components: [],
    allowed_mentions: { parse: [] },
  };
}

export interface Summary {
  playtime: number;
  hall: number;
  village: number;
  sessions: number;
  days: number;
  partners: number;
  hunts: number;
  monsters: number;
  reportedHunts: number;
  reportedMonsters: number;
}

export interface StatsAnswer {
  hidden?: boolean;
  public?: boolean;
  hunters?: { name: string; week: Summary; all: Summary }[];
}

function hunterLines(h: { name: string; week: Summary; all: Summary }): string[] {
  const both = (f: (s: Summary) => string) => `${f(h.week)} · ${f(h.all)}`;
  return [
    `### ${escape(h.name || "Unnamed hunter")}`,
    "-# Last 7 days · all time",
    `Online: ${both((s) => duration(s.playtime))}`,
    `In Gathering Halls: ${both((s) => duration(s.hall))}`,
    `In Pokke Village: ${both((s) => duration(s.village))}`,
    `Sessions: ${both((s) => String(s.sessions))} · days online: ${both((s) => String(s.days))}`,
    `Hunters played with: ${both((s) => String(s.partners))}`,
    `Hunts cleared: ${both((s) => String(s.hunts))} (reported: ${both((s) => String(s.reportedHunts))})`,
    `Monsters hunted: ${both((s) => String(s.monsters))} (reported: ${both((s) => String(s.reportedMonsters))})`,
  ];
}

const nameButton = (shown: boolean): ActionRow => ({
  type: ComponentType.ActionRow,
  components: [
    {
      type: ComponentType.Button,
      style: ButtonStyle.Secondary,
      label: shown ? "Hide my name on leaderboards" : "Show my name on leaderboards",
      custom_id: shown ? HIDE_NAME : SHOW_NAME,
    },
  ],
});

/** /stats' reply: `own` when it's the caller's, with the name button. */
export function statsMessage(answer: StatsAnswer, own: boolean, who?: string): MessageData {
  if (answer.hidden)
    return { content: `<@${who}> keeps their stats to themselves.`, components: [] };
  const hunters = answer.hunters ?? [];
  if (!hunters.length)
    return {
      content: own
        ? "You have no linked hunters. Link one with /link, then play online."
        : `<@${who}> has no linked hunters.`,
      components: [],
    };
  const lines = hunters.flatMap(hunterLines);
  lines.push(HUNTS_NOTE);
  if (own)
    lines.push(
      answer.public
        ? "-# Your hunters' names and your account show on the leaderboards, and anyone can see your /stats."
        : "-# You're on the leaderboards as a hidden hunter, and only you see your /stats.",
    );
  return {
    content: lines.join("\n"),
    components: own ? [nameButton(Boolean(answer.public))] : [],
  };
}

const onlyYou = (content: string): InteractionResponse => ({
  type: ResponseType.ChannelMessage,
  data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } },
});

const NOT_ANSWERING: MessageData = {
  content: "Whetstone's server isn't answering. Try again in a minute.",
  components: [],
};

/** A second message on the interaction, only the caller sees. */
async function followUp(
  interaction: Interaction,
  message: MessageData,
  fetcher: typeof fetch,
): Promise<void> {
  const res = await fetcher(`${API}/webhooks/${interaction.application_id}/${interaction.token}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...message, flags: EPHEMERAL, allowed_mentions: { parse: [] } }),
  });
  if (!res.ok) throw new Error(`Discord answered ${res.status} to the follow-up`);
}

/**
 * /leaderboard, /stats and the name button: the response, or undefined for
 * any other interaction.
 */
export async function boardInteraction(
  interaction: Interaction,
  env: LinkEnv,
  waitUntil: (work: Promise<unknown>) => void,
  fetcher: typeof fetch = fetch,
): Promise<InteractionResponse | undefined> {
  const command =
    interaction.type === InteractionType.ApplicationCommand ? interaction.data?.name : undefined;
  const component =
    interaction.type === InteractionType.MessageComponent ? interaction.data?.custom_id : undefined;
  const board = command === LEADERBOARD_COMMAND;
  const stats = command === STATS_COMMAND;
  const toggle = component === SHOW_NAME || component === HIDE_NAME;
  if (!board && !stats && !toggle) return undefined;

  if (!env.ADHOC_API_SECRET) return onlyYou("Leaderboards aren't set up yet.");
  const user = userOf(interaction);
  if (!user) return onlyYou("I can't tell who you are.");
  if (env.LINK_LIMITER && !(await env.LINK_LIMITER.limit({ key: user.id })).success)
    return onlyYou("That's a lot at once. Try again in a minute.");

  const reply = (work: () => Promise<MessageData>, after?: () => Promise<void>) =>
    waitUntil(
      work()
        .catch(() => NOT_ANSWERING)
        .then((m) => editOriginal(interaction, m, fetcher))
        .then(() => after?.())
        .catch(() => {}),
    );

  if (board) {
    const stat = optionValue(interaction, "stat") as Stat;
    const period = (optionValue(interaction, "period") ?? "week") as Period;
    if (!(stat in STAT_LABELS) || !(period in PERIOD_LABELS))
      return onlyYou("I don't know that leaderboard.");
    let answer: Board | undefined;
    reply(
      async () => {
        answer = await callServer<Board>(
          env,
          "/leaderboard",
          { discordId: user.id, stat, period },
          fetcher,
        );
        return boardMessage(answer);
      },
      async () => {
        // The caller's own place, to them alone, when the board can't name them.
        if (!answer || answer.public || !answer.you.length) return;
        const lines = answer.you.map((mine) => yourLine(stat, mine));
        lines.push("-# Only you see this. Show your name on the boards again from /stats.");
        await followUp(interaction, { content: lines.join("\n") }, fetcher);
      },
    );
    return { type: ResponseType.DeferredChannelMessage };
  }

  if (stats) {
    const target = optionValue(interaction, "user") ?? user.id;
    const own = target === user.id;
    reply(async () => {
      const answer = await callServer<StatsAnswer>(
        env,
        "/stats",
        { discordId: user.id, target },
        fetcher,
      );
      return statsMessage(answer, own, target);
    });
    // Your own are yours to see; someone else's public ones are for the channel.
    return { type: ResponseType.DeferredChannelMessage, data: own ? { flags: EPHEMERAL } : {} };
  }

  const shown = component === SHOW_NAME;
  reply(async () => {
    await callServer(env, "/stats/public", { discordId: user.id, public: shown }, fetcher);
    const answer = await callServer<StatsAnswer>(env, "/stats", { discordId: user.id }, fetcher);
    return statsMessage(answer, true, user.id);
  });
  return { type: ResponseType.DeferredUpdateMessage };
}
