/** What a made link does: the account's marks, and the bot's reply on Discord. */
import type { HunterRow, Waiting } from "../link.js";
import type { Marks } from "../marks.js";

/** What the bot's reply becomes once its buttons are pressed in game. */
export function linkedMessage(row: HunterRow) {
  const name = (row.saveName || "your hunter").replace(/[\\*_~`|>]/g, "\\$&");
  return {
    content: `✔ Linked **${name}** to your account. Save your game in Whetstone to keep the link.`,
    embeds: [],
    components: [],
    // The name is the player's to choose: it pings nobody.
    allowed_mentions: { parse: [] },
  };
}

/** Edits the bot's reply through the interaction's own webhook: it needs no bot token. */
export function discordEditor(appId: string, fetcher: typeof fetch = fetch) {
  return (waiting: Waiting, row: HunterRow) => {
    const url = `https://discord.com/api/v10/webhooks/${appId}/${encodeURIComponent(waiting.token)}/messages/@original`;
    fetcher(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(linkedMessage(row)),
      signal: AbortSignal.timeout(10_000),
    }).then(
      (res) => {
        if (!res.ok) console.warn(`couldn't edit the link's Discord reply: HTTP ${res.status}`);
      },
      (error) =>
        console.warn(`couldn't edit the link's Discord reply: ${(error as Error).message}`),
    );
  };
}

/**
 * The linker's `linked`: the account's Early Tester, if it's due (marks.ts,
 * given as the link is made), then the bot's reply edited. `marks` is read
 * when a link is made, as it's made after the linker.
 */
export function onLinked(
  marks: () => Marks | undefined,
  edit?: (waiting: Waiting, row: HunterRow) => void,
): (waiting: Waiting, row: HunterRow) => void {
  return (waiting, row) => {
    marks()?.linked(row.discordId, row.linkedAt);
    edit?.(waiting, row);
  };
}
