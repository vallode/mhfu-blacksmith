/**
 * Hunter marks: /mark. A Discord account earns marks, small icons Whetstone
 * draws on its linked hunters' name tags in the Online Gathering Hall, in
 * place of the weapon icon (apps/adhoc-server/src/marks.ts keeps them). The
 * account shows one, or none; /mark lists them and picks.
 *
 * The ad hoc server answers `/marks` (api.ts) with the account's marks by
 * number, the one shown (0: none) and whether it has a linked hunter; with
 * `show`, it shows that mark from now on, if the account has it. Someone with
 * the Playtester role is sent as `playtester`, and gets Early Tester even if
 * they linked after its cutoff.
 */
import {
  editOriginal,
  EPHEMERAL,
  InteractionType,
  OptionType,
  optionValue,
  ResponseType,
  userOf,
  type Interaction,
  type InteractionResponse,
} from "./discord.js";
import { callServer, type LinkEnv } from "./link.js";

export const MARK_COMMAND = "mark";
/** /mark's `show` choice for no mark: the hunters show their weapon icon. */
export const NO_MARK = "none";
/** The Discord server's Playtester role: whoever has it gets Early Tester. */
export const PLAYTESTER_ROLE = "1577431334509346956";

/** The mark for reporting a bug that was fixed (bug-hunter.ts gives it). */
export const BUG_HUNTER = 4;

/** The marks by the number the server and the disc know them by, and how each is earned. */
export const MARKS = [
  { id: 1, name: "Early Tester", earned: "played Whetstone while it was in early testing" },
  { id: 2, name: "Hall Regular", earned: "spent 12 hours in the Online Gathering Halls" },
  { id: 3, name: "Team", earned: "are on the Whetstone team" },
  { id: BUG_HUNTER, name: "Bug Hunter", earned: "reported a bug that was fixed" },
] as const;

const markName = (id: number) => MARKS.find((m) => m.id === id)?.name ?? `Mark ${id}`;

/** /mark's options: one choice a mark, and none. */
export const MARK_OPTIONS = [
  {
    type: OptionType.String,
    name: "show",
    description: "The mark your hunters show; leave out to see your marks",
    choices: [
      ...MARKS.map((m) => ({ name: m.name, value: String(m.id) })),
      { name: "None (the weapon icon)", value: NO_MARK },
    ],
  },
] as const;

/** The server's answer to /marks. */
export interface MarksAnswer {
  linked: boolean;
  marks: number[];
  shown: number;
  changed?: boolean;
}

const onlyYou = (content: string): InteractionResponse => ({
  type: ResponseType.ChannelMessage,
  data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } },
});

/** What /mark says, from the server's answer and the mark asked to show (undefined: none asked). */
export function markMessage(r: MarksAnswer, asked?: number): string {
  const where = "on your hunters' name tags in the Online Gathering Hall";
  if (!r.marks.length) {
    return r.linked
      ? "You have no marks yet."
      : "You have no marks yet. Link a hunter with `/link` first: marks show on your linked hunters.";
  }
  if (asked !== undefined && r.changed === false)
    return `You don't have the ${markName(asked)} mark. \`/mark\` lists yours.`;
  const list = r.marks
    .map((id) => {
      const how = MARKS.find((m) => m.id === id)?.earned;
      return `- **${markName(id)}**${how ? `: ${how}` : ""}${id === r.shown ? " (shown)" : ""}`;
    })
    .join("\n");
  const unlinked = r.linked ? "" : "\nLink a hunter with `/link` to show it in game.";
  if (asked !== undefined) {
    const now = r.shown
      ? `Your hunters show **${markName(r.shown)}** ${where}.`
      : `Your hunters show their weapon icon ${where}, not a mark.`;
    return `${now}${unlinked}`;
  }
  const shown = r.shown
    ? `**${markName(r.shown)}** shows ${where}.`
    : `None shows: your hunters show their weapon icon ${where}.`;
  return `Your marks:\n${list}\n${shown} \`/mark show:\` picks another.${unlinked}`;
}

/** /mark: lists the caller's marks, or shows one (`show`). Undefined for anything else. */
export async function markInteraction(
  interaction: Interaction,
  env: LinkEnv,
  waitUntil: (work: Promise<unknown>) => void,
  fetcher: typeof fetch = fetch,
): Promise<InteractionResponse | undefined> {
  if (
    interaction.type !== InteractionType.ApplicationCommand ||
    interaction.data?.name !== MARK_COMMAND
  )
    return undefined;
  if (!env.ADHOC_API_SECRET) return onlyYou("Marks aren't set up yet.");
  const user = userOf(interaction);
  if (!user) return onlyYou("I can't tell who you are.");
  if (env.LINK_LIMITER && !(await env.LINK_LIMITER.limit({ key: user.id })).success)
    return onlyYou("That's a lot at once. Try again in a minute.");
  const show = optionValue(interaction, "show");
  const asked = show === undefined ? undefined : show === NO_MARK ? 0 : Number(show);
  if (asked !== undefined && !(Number.isInteger(asked) && asked >= 0 && asked < 256))
    return onlyYou("That isn't a mark. `/mark` lists yours.");

  const playtester = interaction.member?.roles?.includes(PLAYTESTER_ROLE);
  waitUntil(
    callServer<MarksAnswer>(
      env,
      "/marks",
      {
        discordId: user.id,
        ...(asked === undefined ? {} : { show: asked }),
        ...(playtester ? { playtester } : {}),
      },
      fetcher,
    )
      .then((r) => markMessage(r, asked))
      .catch(() => "Whetstone's server isn't answering. Try again in a minute.")
      .then((content) => editOriginal(interaction, { content }, fetcher))
      .catch(() => {}),
  );
  return { type: ResponseType.DeferredChannelMessage, data: { flags: EPHEMERAL } };
}
