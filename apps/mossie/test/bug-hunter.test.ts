/** The Bug Hunter mark: /bughunter, and /close giving it to a fixed bug's reporter. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BUG_HUNTER_COMMAND, reporterOf } from "../src/bug-hunter.js";
import { CLOSE_COMMAND } from "../src/close-thread.js";
import { COMMANDS } from "../src/commands.js";
import {
  InteractionType,
  type CommandOption,
  type DiscordMessage,
  type Interaction,
  type MessageData,
} from "../src/discord.js";
import { call, context, interaction } from "./helpers.js";

const MANAGE_THREADS = String(1n << 34n);

/** A /bug report's post, by the bot. */
const REPORT: DiscordMessage = {
  id: "th",
  author: { id: "1", username: "Mossie", bot: true },
  embeds: [{ fields: [{ name: "Reporter", value: "<@77> (finder)" }] }],
};

const moderator = (name: string, options: CommandOption[], permissions = MANAGE_THREADS) =>
  ({
    ...interaction(InteractionType.ApplicationCommand, name, options),
    guild_id: "100",
    channel_id: "th",
    member: { user: { id: "42", username: "mod" }, permissions },
  }) satisfies Interaction;

const give = (permissions?: string) =>
  moderator(BUG_HUNTER_COMMAND, [{ name: "user", type: 6, value: "77" }], permissions);
const close = (as: string) => moderator(CLOSE_COMMAND, [{ name: "as", type: 3, value: as }]);

interface World {
  /** The marks the server says they have after; "down" when it doesn't answer. */
  marks?: number[] | "down";
  linked?: boolean;
  starter?: DiscordMessage;
  parent?: string;
  lock?: number;
  secret?: boolean;
}

async function run(body: Interaction, w: World = {}) {
  const given: unknown[] = [];
  const edits: MessageData[] = [];
  const fetcher = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/webhooks/")) {
      edits.push(JSON.parse(String(init?.body)) as MessageData);
      return Response.json({});
    }
    if (url.endsWith("/marks")) {
      given.push(JSON.parse(String(init?.body)));
      if (w.marks === "down") return new Response(null, { status: 502 });
      return Response.json({ linked: w.linked ?? true, marks: w.marks ?? [4], shown: 4 });
    }
    if (init?.method === "PATCH") return Response.json({}, { status: w.lock ?? 200 });
    if (url.endsWith("/channels/th"))
      return Response.json({ id: "th", type: 11, parent_id: w.parent ?? "bugs" });
    if (url.includes("/messages/"))
      return w.starter ? Response.json(w.starter) : Response.json({}, { status: 404 });
    return Response.json({ id: w.parent ?? "bugs", type: 15, available_tags: [] });
  }) as typeof fetch;
  const ctx = context();
  const res = await call(
    body,
    {
      DISCORD_BOT_TOKEN: "secret",
      BUG_REPORT_CHANNEL_ID: "bugs",
      ...(w.secret === false ? {} : { ADHOC_API_SECRET: "s3cret" }),
    },
    { fetcher },
    ctx,
  );
  await ctx.done();
  return { res, given, said: edits.at(-1)?.content ?? "" };
}

describe("a report's reporter", () => {
  it("is who /bug names in the bot's post", () => {
    assert.equal(reporterOf(REPORT), "77");
  });
  it("is the author of a post made by hand, whatever its embeds say", () => {
    const author = { id: "88", username: "poster" };
    assert.equal(reporterOf({ ...REPORT, author }), "88");
  });
  it("is nobody for a bot's other posts, or no message", () => {
    assert.equal(reporterOf({ ...REPORT, embeds: [] }), undefined);
    assert.equal(reporterOf(undefined), undefined);
  });
});

describe("/bughunter", () => {
  it("is listed only for members who can Manage Threads", () => {
    const c = COMMANDS.find((x) => x.name === BUG_HUNTER_COMMAND) as
      { default_member_permissions?: string } | undefined;
    assert.equal(c?.default_member_permissions, MANAGE_THREADS);
  });
  it("gives the mark, and says when there's no hunter to show it on yet", async () => {
    const r = await run(give());
    assert.deepEqual(r.given, [{ discordId: "77", bugHunter: true }]);
    assert.match(r.said, /<@77> has the \*\*Bug Hunter\*\* mark\. `\/mark`/);
    assert.match((await run(give(), { linked: false })).said, /once they link a hunter/);
  });
  it("refuses anyone else, and without the server's secret", async () => {
    const r = await run(give(String(1n << 13n)));
    assert.match(JSON.stringify(r.res), /Only moderators/);
    assert.deepEqual(r.given, []);
    assert.match(JSON.stringify((await run(give(), { secret: false })).res), /aren't set up/);
  });
  it("says so when the server is down, or too old to know the mark", async () => {
    assert.match((await run(give(), { marks: "down" })).said, /Couldn't give the mark/);
    assert.match((await run(give(), { marks: [1] })).said, /Couldn't give the mark/);
  });
});

describe("/close in the bug report channel", () => {
  it("as resolved gives the reporter the mark", async () => {
    const r = await run(close("resolved"), { starter: REPORT });
    assert.deepEqual(r.given, [{ discordId: "77", bugHunter: true }]);
    assert.match(
      r.said,
      /It gave <@77> the Bug Hunter mark \(`\/mark` picks which of their marks shows\)\./,
    );
  });
  it("gives none as rejected, in another channel, or when the thread won't lock", async () => {
    assert.deepEqual((await run(close("rejected"), { starter: REPORT })).given, []);
    const elsewhere = await run(close("resolved"), { starter: REPORT, parent: "suggestions" });
    assert.deepEqual(elsewhere.given, []);
    assert.deepEqual((await run(close("resolved"), { starter: REPORT, lock: 403 })).given, []);
  });
  it("still closes, and says so, when it can't be given", async () => {
    const down = await run(close("resolved"), { starter: REPORT, marks: "down" });
    assert.match(down.said, /^Closed this thread as resolved\.[^]*couldn't give <@77>/);
    const unknown = await run(close("resolved"));
    assert.match(unknown.said, /^Closed this thread as resolved\.[^]*couldn't tell who reported/);
    assert.deepEqual(unknown.given, []);
  });
});
