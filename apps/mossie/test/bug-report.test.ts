/**
 * /bug: opens the Whetstone bug report modal, and on submit posts to the
 * configured Discord channel (text or forum) and/or opens a GitHub issue.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BUG_COMMAND, BUG_MODAL_ID } from "../src/bug-report.js";
import { COMMANDS } from "../src/commands.js";
import {
  ComponentType,
  EPHEMERAL,
  InteractionType,
  ResponseType,
  type Interaction,
  type MessageData,
} from "../src/discord.js";
import { call, context, interaction } from "./helpers.js";

function modalSubmit(fields: Record<string, string>, area?: string): Interaction {
  return {
    id: "2",
    application_id: "app",
    type: InteractionType.ModalSubmit,
    token: "tok",
    guild_id: "100",
    data: {
      custom_id: BUG_MODAL_ID,
      components: [
        ...(area
          ? [
              {
                type: ComponentType.Label,
                component: { type: ComponentType.StringSelect, custom_id: "area", values: [area] },
              },
            ]
          : []),
        ...Object.entries(fields).map(([custom_id, value]) => ({
          type: ComponentType.ActionRow,
          components: [{ type: ComponentType.TextInput, custom_id, value }],
        })),
      ],
    },
    member: { user: { id: "42", username: "hunter" } },
  };
}

interface Recorded {
  method: string;
  url: string;
  body: unknown;
}

function stubFetch(handlers: {
  channelType?: number;
  channelFlags?: number;
  availableTags?: Array<{ id: string; name: string; moderated?: boolean }>;
  githubStatus?: number;
  discordPostStatus?: number;
  forumPostStatus?: number;
  forumPostBody?: unknown;
}): { fetcher: typeof fetch; calls: Recorded[]; reply: () => MessageData | undefined } {
  const calls: Recorded[] = [];
  let editedReply: MessageData | undefined;

  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });

    if (url.endsWith("/messages/@original") && method === "PATCH") {
      editedReply = body as MessageData;
      return new Response("{}", { status: 200 });
    }
    if (url.startsWith("https://api.github.com/repos/")) {
      const status = handlers.githubStatus ?? 201;
      return new Response(
        JSON.stringify({
          number: 77,
          html_url: "https://github.com/vallode/mhfu-blacksmith/issues/77",
        }),
        { status },
      );
    }
    if (url.endsWith("/channels/999") && method === "GET") {
      return new Response(
        JSON.stringify({
          type: handlers.channelType ?? 0,
          ...(handlers.channelFlags !== undefined ? { flags: handlers.channelFlags } : {}),
          ...(handlers.availableTags !== undefined
            ? { available_tags: handlers.availableTags }
            : {}),
        }),
        { status: 200 },
      );
    }
    if (url.endsWith("/channels/999/messages") && method === "POST") {
      const status = handlers.discordPostStatus ?? 200;
      return new Response(JSON.stringify({ id: "555" }), { status });
    }
    if (url.endsWith("/channels/999/messages/555/threads") && method === "POST") {
      return new Response(JSON.stringify({ id: "666" }), { status: 200 });
    }
    if (url.endsWith("/channels/999/threads") && method === "POST") {
      const status = handlers.forumPostStatus ?? 200;
      return new Response(JSON.stringify(handlers.forumPostBody ?? { id: "777" }), { status });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  return { fetcher, calls, reply: () => editedReply };
}

/** The body of the GitHub issue a report with these fields opens. */
async function issueBody(fields: Record<string, string>): Promise<string> {
  const stub = stubFetch({});
  const ctx = context();
  await call(
    modalSubmit({ summary: "Freeze", details: "Froze.", ...fields }),
    { GITHUB_TOKEN: "ghp_test" },
    { fetcher: stub.fetcher },
    ctx,
  );
  await ctx.done();
  const issue = stub.calls.find((c) => c.url.includes("api.github.com"));
  assert.ok(issue);
  return (issue.body as { body: string }).body;
}

describe("/bug", () => {
  it("is registered as a server-only slash command", () => {
    const cmd = COMMANDS.find((c) => c.name === BUG_COMMAND);
    assert.ok(cmd);
    assert.deepEqual(cmd.contexts, [0]);
  });

  it("opens the report modal when invoked", async () => {
    const res = await call(interaction(InteractionType.ApplicationCommand, BUG_COMMAND));
    assert.equal(res.type, ResponseType.Modal);
    assert.equal(res.data.custom_id, BUG_MODAL_ID);
    assert.equal(res.data.components.length, 5);
    const ids = res.data.components.map((row) =>
      "component" in row ? row.component.custom_id : row.components[0]?.custom_id,
    );
    assert.deepEqual(ids, ["area", "summary", "details", "setup", "quest"]);
  });

  it("tells the user when bug reporting is not configured", async () => {
    const res = await call(
      modalSubmit({ summary: "Freeze in Pokke", details: "Opened the farm box" }),
    );
    assert.equal(res.type, ResponseType.ChannelMessage);
    assert.equal(res.data.flags, EPHEMERAL);
    assert.match(res.data.content ?? "", /not|isn't configured/i);
  });

  it("validates required fields on modal submit", async () => {
    const res = await call(modalSubmit({ summary: "  ", details: "Something broke" }), {
      GITHUB_TOKEN: "ghp_test",
    });
    assert.equal(res.type, ResponseType.ChannelMessage);
    assert.equal(res.data.flags, EPHEMERAL);
    assert.match(res.data.content ?? "", /summary/i);
  });

  it("creates a GitHub issue, posts to a Discord text channel with a thread, and replies with links", async () => {
    const stub = stubFetch({ channelType: 0 });
    const ctx = context();
    const res = await call(
      modalSubmit({
        summary: "Crash on quest depart",
        details: "Departing on Rathalos quest crashes.",
        setup:
          "Release (START > Whetstone): 2026.12.31\nDisc (EU, US, JP or FUC): EU\nOnline or offline: ",
        quest: "Absolute Power, area 6",
      }),
      {
        DISCORD_BOT_TOKEN: "bot_tok",
        BUG_REPORT_CHANNEL_ID: "999",
        GITHUB_TOKEN: "ghp_test",
      },
      { fetcher: stub.fetcher },
      ctx,
    );
    assert.equal(res.type, ResponseType.DeferredChannelMessage);
    assert.equal(res.data?.flags, EPHEMERAL);
    await ctx.done();

    const gh = stub.calls.find((c) => c.url.includes("api.github.com"));
    assert.ok(gh);
    const ghBody = gh.body as { title: string; body: string; labels: string[] };
    assert.equal(ghBody.title, "[Whetstone] Crash on quest depart");
    assert.match(
      ghBody.body,
      /Whetstone\): 2026\.12\.31\nDisc \(EU, US, JP or FUC\): EU\nOnline or offline:\n```/,
    );
    assert.match(ghBody.body, /Absolute Power, area 6/);
    assert.deepEqual(ghBody.labels, ["bug", "whetstone"]);

    const msg = stub.calls.find((c) => c.url.endsWith("/channels/999/messages"));
    assert.ok(msg);
    const { embeds } = msg.body as MessageData;
    assert.deepEqual(
      embeds?.[0]?.fields?.slice(2, 4).map((f) => [f.name, f.value]),
      [
        [
          "Setup",
          "Release (START > Whetstone): 2026.12.31\nDisc (EU, US, JP or FUC): EU\nOnline or offline:",
        ],
        ["Quest", "Absolute Power, area 6"],
      ],
    );
    const thread = stub.calls.find((c) => c.url.endsWith("/channels/999/messages/555/threads"));
    assert.ok(thread);

    const reply = stub.reply();
    assert.ok(reply);
    assert.match(reply.content ?? "", /https:\/\/discord\.com\/channels\/100\/666/);
    assert.match(reply.content ?? "", /#77/);
    assert.match(reply.content ?? "", /savestates or saves.*only to a moderator/);
  });

  it("posts the setup as typed once any of it is filled in", async () => {
    for (const setup of [
      "Release (START > Whetstone): \nDisc (EU, US, JP or FUC): EU\nOnline or offline:",
      "Disc (EU, US, JP or FUC):\n\nJP\nOnline or offline:\nonline",
      "Disc: EU",
    ]) {
      const body = await issueBody({ setup });
      assert.ok(body.endsWith(`### Setup\n\`\`\`\n${setup}\n\`\`\``), body);
    }
  });

  it("keeps indented and blank lines pasted into the setup", async () => {
    const body = await issueBody({
      setup: "Settings:\n[Network]\n  Relay = True\n\n[CPU]",
    });
    assert.match(body, /```\nSettings:\n\[Network\]\n  Relay = True\n\n\[CPU\]\n```/);
  });

  it("puts all the reporter typed in code blocks on GitHub that nothing in them ends", async () => {
    const body = await issueBody({
      details: "Log, @someone:\n```\nerror",
      setup: "````\nlog\n````",
      quest: "Absolute Power, area #6",
    });
    assert.ok(body.includes("### Details\n````\nLog, @someone:\n```\nerror\n````\n\n### Setup"));
    assert.ok(body.includes("### Setup\n`````\n````\nlog\n````\n`````\n\n### Quest"));
    assert.ok(body.endsWith("### Quest\n```\nAbsolute Power, area #6\n```"));
    assert.match(body, /`hunter` \(Discord ID: 42\)/);
  });

  it("wraps long lines in the GitHub issue, losing no words", async () => {
    const words = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const link = `https://example.com/${"a".repeat(150)}`;
    const body = await issueBody({ details: `${words}\n${link}\nshort line` });
    const lines = body.split("### Details\n```\n")[1]!.split("\n```")[0]!.split("\n");
    assert.ok(lines.every((line) => line.length <= 100 || line === link));
    assert.equal(lines.join(" "), `${words} ${link} short line`);

    const japanese = "アイテムボックスを開くとゲームが止まります。".repeat(12);
    const wrapped = (await issueBody({ details: japanese })).split("```\n")[1]!.split("\n");
    assert.ok(wrapped.length > 2 && wrapped.every((line) => line.length <= 100));
    assert.equal(wrapped.join("").replace("```", ""), japanese);
  });

  it("posts no setup when its lines are left as they came", async () => {
    const opened = await call(interaction(InteractionType.ApplicationCommand, BUG_COMMAND));
    assert.equal(opened.type, ResponseType.Modal);
    const setup = opened.data.components
      .flatMap((row) => ("components" in row ? row.components : []))
      .find((c) => c.custom_id === "setup");
    assert.ok(setup && "value" in setup && setup.value);

    const stub = stubFetch({ channelType: 0 });
    const ctx = context();
    await call(
      modalSubmit({ summary: "Broken filter", details: "Breaks.", setup: setup.value }, "website"),
      { DISCORD_BOT_TOKEN: "bot_tok", BUG_REPORT_CHANNEL_ID: "999" },
      { fetcher: stub.fetcher },
      ctx,
    );
    await ctx.done();
    const msg = stub.calls.find((c) => c.url.endsWith("/channels/999/messages"));
    assert.ok(msg);
    const names = (msg.body as MessageData).embeds?.[0]?.fields?.map((f) => f.name);
    assert.deepEqual(names, ["Reporter", "Area"]);
  });

  it("posts directly as a forum thread when the target channel is a forum", async () => {
    const stub = stubFetch({ channelType: 15 });
    const ctx = context();
    const res = await call(
      modalSubmit({
        summary: "Missing texture on Greatsword",
        details: "Bone Blade looks untextured.",
      }),
      {
        DISCORD_BOT_TOKEN: "bot_tok",
        BUG_REPORT_CHANNEL_ID: "999",
      },
      { fetcher: stub.fetcher },
      ctx,
    );
    assert.equal(res.type, ResponseType.DeferredChannelMessage);
    await ctx.done();

    const forumPost = stub.calls.find((c) => c.url.endsWith("/channels/999/threads"));
    assert.ok(forumPost);
    const reply = stub.reply();
    assert.ok(reply);
    assert.match(reply.content ?? "", /https:\/\/discord\.com\/channels\/100\/777/);
  });

  it("applies a non-moderated tag when a forum channel requires tags", async () => {
    const stub = stubFetch({
      channelType: 15,
      channelFlags: 1 << 4,
      availableTags: [
        { id: "tag_mod", name: "Triaged", moderated: true },
        { id: "tag_open", name: "Bug", moderated: false },
      ],
    });
    const ctx = context();
    await call(
      modalSubmit({ summary: "Audio crackle", details: "Crackles in guild hall." }),
      {
        DISCORD_BOT_TOKEN: "bot_tok",
        BUG_REPORT_CHANNEL_ID: "999",
      },
      { fetcher: stub.fetcher },
      ctx,
    );
    await ctx.done();

    const forumPost = stub.calls.find((c) => c.url.endsWith("/channels/999/threads"));
    assert.ok(forumPost);
    const body = forumPost.body as { applied_tags?: string[] };
    assert.deepEqual(body.applied_tags, ["tag_open"]);
  });

  it("tags the post by the area the reporter chose", async () => {
    const stub = stubFetch({
      channelType: 15,
      channelFlags: 1 << 4,
      availableTags: [
        { id: "tag_site", name: "Website" },
        { id: "tag_whet", name: "Whetstone" },
      ],
    });
    const ctx = context();
    await call(
      modalSubmit({ summary: "Broken filter", details: "Filter breaks." }, "website"),
      { DISCORD_BOT_TOKEN: "bot_tok", BUG_REPORT_CHANNEL_ID: "999" },
      { fetcher: stub.fetcher },
      ctx,
    );
    await ctx.done();
    const post = stub.calls.find((c) => c.url.endsWith("/channels/999/threads"));
    assert.ok(post);
    assert.deepEqual((post.body as { applied_tags?: string[] }).applied_tags, ["tag_site"]);
  });

  it("does not tag a Whetstone report Website when other tags fit better", async () => {
    const stub = stubFetch({
      channelType: 15,
      channelFlags: 1 << 4,
      availableTags: [
        { id: "tag_site", name: "Website" },
        { id: "tag_whet", name: "Whetstone" },
      ],
    });
    const ctx = context();
    await call(
      modalSubmit({ summary: "Crash", details: "Crashes." }),
      { DISCORD_BOT_TOKEN: "bot_tok", BUG_REPORT_CHANNEL_ID: "999" },
      { fetcher: stub.fetcher },
      ctx,
    );
    await ctx.done();
    const post = stub.calls.find((c) => c.url.endsWith("/channels/999/threads"));
    assert.ok(post);
    assert.deepEqual((post.body as { applied_tags?: string[] }).applied_tags, ["tag_whet"]);
  });

  it("surfaces Discord error details when forum post fails", async () => {
    const stub = stubFetch({
      channelType: 15,
      forumPostStatus: 400,
      forumPostBody: { code: 50035, message: "Invalid Form Body" },
    });
    const ctx = context();
    await call(
      modalSubmit({ summary: "Audio crackle", details: "Crackles in guild hall." }),
      {
        DISCORD_BOT_TOKEN: "bot_tok",
        BUG_REPORT_CHANNEL_ID: "999",
      },
      { fetcher: stub.fetcher },
      ctx,
    );
    await ctx.done();

    const reply = stub.reply();
    assert.ok(reply);
    assert.match(
      reply.content ?? "",
      /Discord forum post answered 400 \(code 50035: Invalid Form Body\)/,
    );
  });

  it("reports partial success if GitHub fails but Discord succeeds", async () => {
    const stub = stubFetch({ channelType: 0, githubStatus: 500 });
    const ctx = context();
    await call(
      modalSubmit({ summary: "Audio glitch", details: "BGM loops weirdly." }),
      {
        DISCORD_BOT_TOKEN: "bot_tok",
        BUG_REPORT_CHANNEL_ID: "999",
        GITHUB_TOKEN: "ghp_test",
      },
      { fetcher: stub.fetcher },
      ctx,
    );
    await ctx.done();

    const reply = stub.reply();
    assert.ok(reply);
    assert.match(reply.content ?? "", /submitted/i);
    assert.match(reply.content ?? "", /GitHub answered 500/);
  });
});
