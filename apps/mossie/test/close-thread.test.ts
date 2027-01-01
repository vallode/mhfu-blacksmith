/**
 * /close: a moderator locks a bug report or suggestion thread as resolved or
 * rejected. Discord's and GitHub's APIs are a stub recording what the bot asks.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { closedTags, linkedIssue, CLOSE_COMMAND } from "../src/close-thread.js";
import { COMMANDS } from "../src/commands.js";
import {
  EPHEMERAL,
  InteractionType,
  ResponseType,
  type CommandOption,
  type Interaction,
  type InteractionResponse,
  type MessageData,
} from "../src/discord.js";
import { call, context, interaction } from "./helpers.js";

const MANAGE_THREADS = String(1n << 34n);
const ADMIN = String(1n << 3n);
const REPO = "vallode/mhfu-blacksmith";

const TAGS = [
  { id: "t-whet", name: "Whetstone" },
  { id: "t-open", name: "Open" },
  { id: "t-prog", name: "In progress" },
  { id: "t-fixed", name: "Fixed" },
  { id: "t-wont", name: "Won't fix" },
  { id: "t-np", name: "Not planned" },
];

describe("the thread's tags once closed", () => {
  it("swap open and in-progress tags for the outcome's, keeping the rest", () => {
    const r = closedTags(["t-whet", "t-open", "t-prog"], TAGS, "resolved");
    assert.deepEqual(r.tags, ["t-whet", "t-fixed"]);
    assert.equal(r.tag?.name, "Fixed");
  });
  it("take off the other outcome's tag when a thread changes its mind", () => {
    assert.deepEqual(closedTags(["t-whet", "t-wont"], TAGS, "resolved").tags, [
      "t-whet",
      "t-fixed",
    ]);
    assert.deepEqual(closedTags(["t-fixed"], TAGS, "rejected").tags, ["t-wont"]);
  });
  it("read Not planned as a rejection, not an open thread", () => {
    assert.deepEqual(closedTags(["t-np"], TAGS, "resolved").tags, ["t-fixed"]);
    const forum = [{ id: "np", name: "Not planned" }];
    assert.deepEqual(closedTags([], forum, "rejected"), { tags: ["np"], tag: forum[0] });
  });
  it("keep a tag the forum no longer lists", () => {
    assert.deepEqual(closedTags(["gone"], TAGS, "resolved").tags, ["gone", "t-fixed"]);
  });
  it("add nothing when the forum has no tag for the outcome", () => {
    const forum = [
      { id: "a", name: "Whetstone" },
      { id: "b", name: "Open" },
    ];
    assert.deepEqual(closedTags(["a", "b"], forum, "rejected"), { tags: ["a"] });
  });
  it("stay within Discord's five", () => {
    const many = ["1", "2", "3", "4", "5"].map((id) => ({ id, name: `Area ${id}` }));
    const r = closedTags(["1", "2", "3", "4", "5"], [...many, ...TAGS], "resolved");
    assert.deepEqual(r.tags, ["1", "2", "3", "4", "t-fixed"]);
  });
  it("match suggestion forums' words too", () => {
    const forum = [
      { id: "i", name: "Implemented" },
      { id: "d", name: "Declined" },
      { id: "p", name: "Planned" },
    ];
    assert.deepEqual(closedTags(["p"], forum, "resolved").tags, ["i"]);
    assert.deepEqual(closedTags(["p"], forum, "rejected").tags, ["d"]);
  });
});

describe("the GitHub issue a report links to", () => {
  const post = (value: string) => ({
    id: "1",
    embeds: [
      {
        fields: [
          { name: "Area", value: "Whetstone" },
          { name: "GitHub Issue", value },
        ],
      },
    ],
  });
  it("is read from the report's GitHub Issue field", () => {
    assert.equal(linkedIssue(post(`[#42](https://github.com/${REPO}/issues/42)`), REPO), 42);
  });
  it("isn't one the reporter typed", () => {
    const report = post(`[#42](https://github.com/${REPO}/issues/42)`);
    const typed = { name: "Quest", value: `same as https://github.com/${REPO}/issues/12` };
    report.embeds[0]!.fields.unshift(typed);
    assert.equal(linkedIssue(report, REPO), 42);
    assert.equal(linkedIssue({ id: "1", embeds: [{ fields: [typed] }] }, REPO), undefined);
  });
  it("is only one on the bot's repository", () => {
    assert.equal(
      linkedIssue(post("[#42](https://github.com/someone/else/issues/42)"), REPO),
      undefined,
    );
  });
  it("is none for a post without one", () => {
    assert.equal(linkedIssue({ id: "1", content: "hi" }, REPO), undefined);
    assert.equal(linkedIssue(undefined, REPO), undefined);
  });
});

describe("the command", () => {
  it("is listed only for members who can Manage Threads, in servers", () => {
    const c = COMMANDS.find((x) => x.name === CLOSE_COMMAND) as
      { default_member_permissions?: string; contexts?: readonly number[] } | undefined;
    assert.equal(c?.default_member_permissions, MANAGE_THREADS);
    assert.deepEqual(c?.contexts, [0]);
  });
});

interface World {
  thread?: { type?: number; parent_id?: string | null; applied_tags?: string[]; status?: number };
  parent?: { type: number; available_tags?: typeof TAGS };
  /** The report's first message. */
  starter?: unknown;
  lock?: number;
  github?: number;
}

const FORUM_THREAD = { type: 11, parent_id: "forum", applied_tags: ["t-whet", "t-open"] };
const FORUM = { type: 15, available_tags: TAGS };
const REPORT = {
  id: "th",
  embeds: [
    { fields: [{ name: "GitHub Issue", value: `[#42](https://github.com/${REPO}/issues/42)` }] },
  ],
};

function world(w: World) {
  const sent: string[] = [];
  const bodies: Record<string, unknown> = {};
  const edits: MessageData[] = [];
  const fetcher = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.includes("/webhooks/")) {
      edits.push(JSON.parse(String(init?.body)) as MessageData);
      return Response.json({});
    }
    const path = url
      .replace("https://discord.com/api/v10", "")
      .replace("https://api.github.com", "GH ");
    sent.push(`${method} ${path}`);
    if (init?.body) bodies[`${method} ${path}`] = JSON.parse(String(init.body));
    if (path.startsWith("GH ")) {
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer gh");
      return Response.json({}, { status: w.github ?? 200 });
    }
    assert.equal(new Headers(init?.headers).get("authorization"), "Bot secret");
    if (method === "GET" && path === "/channels/th")
      return Response.json({ id: "th", ...w.thread }, { status: w.thread?.status ?? 200 });
    if (method === "GET" && path.startsWith("/channels/") && path.includes("/messages/"))
      return w.starter ? Response.json(w.starter) : Response.json({}, { status: 404 });
    if (method === "GET" && path === `/channels/${w.thread?.parent_id}`)
      return w.parent
        ? Response.json({ id: "p", ...w.parent })
        : Response.json({}, { status: 404 });
    // /close posts nothing, on Discord or GitHub.
    if (method === "POST") assert.fail(`posted to ${path}`);
    if (method === "PATCH") return Response.json({}, { status: w.lock ?? 200 });
    return Response.json({}, { status: 404 });
  }) as typeof fetch;
  return { sent, bodies, edits, fetcher };
}

function closing(
  as: string,
  opts: { permissions?: string; guild?: boolean; channelType?: number } = {},
): Interaction {
  const options: CommandOption[] = [{ name: "as", type: 3, value: as }];
  return {
    ...interaction(InteractionType.ApplicationCommand, CLOSE_COMMAND, options),
    ...(opts.guild === false ? {} : { guild_id: "100" }),
    channel_id: "th",
    ...(opts.channelType === undefined ? {} : { channel: { id: "th", type: opts.channelType } }),
    member: {
      user: { id: "42", username: "mod" },
      permissions: opts.permissions ?? MANAGE_THREADS,
    },
  };
}

async function run(body: Interaction, w: World, env: { github?: boolean; token?: boolean } = {}) {
  const d = world(w);
  const ctx = context();
  const res = await call(
    body,
    {
      ...(env.token === false ? {} : { DISCORD_BOT_TOKEN: "secret" }),
      ...(env.github ? { GITHUB_TOKEN: "gh" } : {}),
    },
    { fetcher: d.fetcher },
    ctx,
  );
  await ctx.done();
  return { res, ...d, said: d.edits.at(-1)?.content ?? "" };
}

const content = (r: InteractionResponse) =>
  r.type === ResponseType.ChannelMessage ? (r.data.content ?? "") : "";

describe("who and where", () => {
  it("refuses outside a server", async () => {
    const { res, sent } = await run(closing("resolved", { guild: false }), {});
    assert.match(content(res), /in a server/);
    assert.deepEqual(sent, []);
  });
  it("refuses a member who can't Manage Threads", async () => {
    const { res, sent } = await run(closing("resolved", { permissions: String(1n << 13n) }), {});
    assert.match(content(res), /Only moderators/);
    assert.deepEqual(sent, []);
  });
  it("lets an administrator", async () => {
    const { res } = await run(closing("resolved", { permissions: ADMIN }), {
      thread: FORUM_THREAD,
      parent: FORUM,
    });
    assert.deepEqual(res, {
      type: ResponseType.DeferredChannelMessage,
      data: { flags: EPHEMERAL },
    });
  });
  it("says so without the bot's token", async () => {
    const { res } = await run(closing("resolved"), {}, { token: false });
    assert.match(content(res), /isn't set up/);
  });
  it("refuses at once outside a thread, when Discord says where it was run", async () => {
    const { res, sent } = await run(closing("resolved", { channelType: 0 }), {});
    assert.match(content(res), /Run \/close in the/);
    assert.deepEqual(sent, []);
  });
  it("refuses once it reads the channel isn't a thread", async () => {
    const { said, sent } = await run(closing("resolved"), { thread: { type: 0 } });
    assert.match(said, /Run \/close in the/);
    assert.deepEqual(sent, ["GET /channels/th"]);
  });
  it("says so when it can't read the thread", async () => {
    const { said } = await run(closing("resolved"), { thread: { status: 403 } });
    assert.match(said, /Couldn't read this thread \(Discord answered 403\)/);
  });
});

describe("closing a forum thread", () => {
  it("swaps the tags, and locks and archives it, posting nothing", async () => {
    const { sent, bodies, said } = await run(closing("resolved"), {
      thread: FORUM_THREAD,
      parent: FORUM,
    });
    assert.deepEqual(sent, ["GET /channels/th", "GET /channels/forum", "PATCH /channels/th"]);
    assert.deepEqual(bodies["PATCH /channels/th"], {
      archived: true,
      locked: true,
      applied_tags: ["t-whet", "t-fixed"],
    });
    assert.equal(said, "Closed this thread as resolved.\nIt tagged it Fixed.");
  });

  it("closes as rejected", async () => {
    const { bodies, said } = await run(closing("rejected"), {
      thread: FORUM_THREAD,
      parent: FORUM,
    });
    assert.deepEqual((bodies["PATCH /channels/th"] as { applied_tags: string[] }).applied_tags, [
      "t-whet",
      "t-wont",
    ]);
    assert.match(said, /as rejected\.\nIt tagged it Won't fix\./);
  });

  it("says when the forum has no tag for it, and still locks it", async () => {
    const { bodies, said } = await run(closing("rejected"), {
      thread: { ...FORUM_THREAD, applied_tags: ["a"] },
      parent: { type: 15, available_tags: [{ id: "a", name: "Whetstone" }] },
    });
    assert.deepEqual(bodies["PATCH /channels/th"], {
      archived: true,
      locked: true,
      applied_tags: ["a"],
    });
    assert.match(said, /found no rejected tag in this forum/);
  });

  it("says why when Discord won't lock it", async () => {
    const forbidden = await run(closing("resolved"), {
      thread: FORUM_THREAD,
      parent: FORUM,
      lock: 403,
    });
    assert.match(forbidden.said, /^Couldn't lock this thread: the bot needs Manage Threads here\./);
    const other = await run(closing("resolved"), {
      thread: FORUM_THREAD,
      parent: FORUM,
      lock: 500,
    });
    assert.match(other.said, /Discord answered 500/);
  });
});

describe("a thread in a text channel", () => {
  it("is locked without tags", async () => {
    const { sent, bodies, said } = await run(closing("resolved"), {
      thread: { type: 11, parent_id: "chan" },
      parent: { type: 0 },
    });
    assert.deepEqual(sent, ["GET /channels/th", "GET /channels/chan", "PATCH /channels/th"]);
    assert.deepEqual(bodies["PATCH /channels/th"], { archived: true, locked: true });
    assert.equal(said, "Closed this thread as resolved.");
  });

  it("is locked when its parent can't be read", async () => {
    const { bodies } = await run(closing("resolved"), { thread: { type: 12, parent_id: "chan" } });
    assert.deepEqual(bodies["PATCH /channels/th"], { archived: true, locked: true });
  });

  it("reads the report from the parent channel for its GitHub issue", async () => {
    const { sent } = await run(
      closing("resolved"),
      { thread: { type: 11, parent_id: "chan" }, parent: { type: 0 }, starter: REPORT },
      { github: true },
    );
    assert.ok(sent.includes("GET /channels/chan/messages/th"));
    assert.ok(sent.includes("PATCH GH /repos/vallode/mhfu-blacksmith/issues/42"));
  });
});

describe("the report's GitHub issue", () => {
  it("is closed as completed", async () => {
    const { sent, bodies, said } = await run(
      closing("resolved"),
      { thread: FORUM_THREAD, parent: FORUM, starter: REPORT },
      { github: true },
    );
    assert.ok(sent.includes("GET /channels/th/messages/th"));
    assert.deepEqual(bodies["PATCH GH /repos/vallode/mhfu-blacksmith/issues/42"], {
      state: "closed",
      state_reason: "completed",
    });
    assert.match(
      said,
      /It closed \[#42\]\(https:\/\/github\.com\/vallode\/mhfu-blacksmith\/issues\/42\) on GitHub\./,
    );
  });

  it("is closed as not planned", async () => {
    const { bodies } = await run(
      closing("rejected"),
      { thread: FORUM_THREAD, parent: FORUM, starter: REPORT },
      { github: true },
    );
    assert.deepEqual(bodies["PATCH GH /repos/vallode/mhfu-blacksmith/issues/42"], {
      state: "closed",
      state_reason: "not_planned",
    });
  });

  it("says so when GitHub refuses, and still locks the thread", async () => {
    const { sent, said } = await run(
      closing("resolved"),
      { thread: FORUM_THREAD, parent: FORUM, starter: REPORT, github: 403 },
      { github: true },
    );
    assert.ok(sent.includes("PATCH /channels/th"));
    assert.match(said, /couldn't close GitHub issue #42 \(GitHub answered 403\)/);
  });

  it("is left alone without a GitHub token, or a linked issue", async () => {
    const without = await run(closing("resolved"), {
      thread: FORUM_THREAD,
      parent: FORUM,
      starter: REPORT,
    });
    assert.ok(!without.sent.some((s) => s.includes("GH ") || s.includes("/messages/th")));
    const noIssue = await run(
      closing("resolved"),
      { thread: FORUM_THREAD, parent: FORUM, starter: { id: "th", content: "a suggestion" } },
      { github: true },
    );
    assert.ok(!noIssue.sent.some((s) => s.includes("GH ")));
    const noStarter = await run(
      closing("resolved"),
      { thread: FORUM_THREAD, parent: FORUM },
      { github: true },
    );
    assert.ok(!noStarter.sent.some((s) => s.includes("GH ")));
  });
});
