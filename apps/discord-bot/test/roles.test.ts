/**
 * Role prompts: who may post one, for which roles, and what a press does.
 * Discord's API is a stub that records what the bot asks of it.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  EPHEMERAL,
  InteractionType,
  ResponseType,
  type Interaction,
  type InteractionResponse,
  type MessageData,
} from "../src/discord.js";
import { call, context, interaction } from "./helpers.js";

const GUILD = "100";
const MANAGE_ROLES = String(1 << 28);
const role = (id: string, position: number, permissions = "0", managed = false) => ({
  id,
  name: `Role ${id}`,
  position,
  permissions,
  managed,
});

const ROLES = [
  role(GUILD, 0),
  role("1", 1),
  role("2", 2),
  role("3", 3, String(1 << 13)), // Manage Messages
  role("4", 4, "0", true),
  role("5", 5, MANAGE_ROLES), // the author's
  role("6", 6),
  role("7", 7, MANAGE_ROLES), // the bot's
  role("8", 8),
];

interface Stub {
  roles?: typeof ROLES;
  owner?: string;
  botRoles?: string[];
  /** The status of a role change, or of every read. */
  changeStatus?: number;
  readStatus?: number;
  /** Discord's error code in those. */
  code?: number;
  /** Rate limits, or unknown-reply errors to the answer, before it goes through. */
  limited?: number;
  lateReply?: number;
  /** The change gets no answer; the member's roles are then these. */
  after?: string[];
}

function discord(stub: Stub = {}) {
  const changes: string[] = [];
  const edits: MessageData[] = [];
  let { limited = 0, lateReply = 0 } = stub;
  const fetcher = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace("/api/v10", "");
    if (path.startsWith("/webhooks/")) {
      if (lateReply-- > 0) return new Response("{}", { status: 404 });
      edits.push(JSON.parse(String(init.body)) as MessageData);
      return new Response("{}");
    }
    assert.equal(new Headers(init.headers).get("authorization"), "Bot secret");
    if (init.method !== "GET") {
      if (limited-- > 0)
        return new Response("{}", { status: 429, headers: { "retry-after": "0.01" } });
      changes.push(`${init.method} ${path}`);
      if (stub.after) throw new DOMException("timed out", "TimeoutError");
      if (stub.changeStatus)
        return Response.json({ code: stub.code }, { status: stub.changeStatus });
      return new Response(null, { status: 204 });
    }
    if (stub.readStatus) return Response.json({ code: stub.code }, { status: stub.readStatus });
    if (path === `/guilds/${GUILD}/members/42` && stub.after)
      return Response.json({ roles: stub.after });
    if (path === `/guilds/${GUILD}`)
      return Response.json({
        id: GUILD,
        owner_id: stub.owner ?? "1",
        roles: stub.roles ?? ROLES,
      });
    if (path === `/guilds/${GUILD}/members/app`)
      return Response.json({ roles: stub.botRoles ?? ["7"] });
    throw new Error(`unexpected ${path}`);
  }) as typeof fetch;
  return { fetcher, changes, edits };
}

const ENV = { DISCORD_BOT_TOKEN: "secret" };

function ask(roles: string[], has = ["5"], text?: string): Interaction {
  const options = roles.map((value, i) => ({ name: i ? `role${i + 1}` : "role", type: 8, value }));
  if (text) options.push({ name: "message", type: 3, value: text });
  return {
    ...interaction(InteractionType.ApplicationCommand, "roles", options),
    guild_id: GUILD,
    member: { user: { id: "42", username: "hunter" }, roles: has },
  };
}

function press(id: string, has: string[] = []): Interaction {
  return {
    ...interaction(InteractionType.MessageComponent, ""),
    data: { custom_id: `role:${id}`, component_type: 2 },
    guild_id: GUILD,
    member: { user: { id: "42", username: "hunter" }, roles: has },
  };
}

const dataOf = (r: InteractionResponse) => {
  assert.equal(r.type, ResponseType.ChannelMessage);
  return (r as { data: MessageData }).data;
};

const post = async (body: Interaction, stub?: Stub, env = ENV) =>
  dataOf(await call(body, env, { fetcher: discord(stub).fetcher }));

/** The reply is a refusal only the asker sees. */
function refused(data: MessageData, why: RegExp) {
  assert.match(data.content ?? "", why);
  assert.equal(data.flags, EPHEMERAL);
  assert.equal(data.components, undefined);
}

describe("/roles", () => {
  it("posts a button for each role, once each", async () => {
    const data = await post(ask(["1", "2", "1"], ["5"], "Pick your weapon @everyone"));
    assert.equal(data.content, "Pick your weapon @everyone");
    assert.deepEqual(data.allowed_mentions, { parse: [] });
    assert.equal(data.flags, undefined);
    assert.deepEqual(
      data.components?.[0]?.components.map((b) => [b.type === 2 && b.label, b.custom_id]),
      [
        ["Role 1", "role:1"],
        ["Role 2", "role:2"],
      ],
    );
  });

  it("turns away roles that moderate, belong to a bot, or are everyone's", async () => {
    refused(await post(ask(["1", "3"])), /<@&3>: it has moderator permissions/);
    refused(await post(ask(["4"])), /belongs to a bot/);
    refused(await post(ask([GUILD])), /everyone has it/);
  });

  it("turns away roles at or above the author's or the bot's", async () => {
    refused(await post(ask(["6"])), /below your highest role/);
    refused(await post(ask(["8"]), { owner: "42" }), /below my highest role/);
    assert.ok((await post(ask(["6"], []), { owner: "42" })).components);
  });

  it("ranks roles at one position by ID, the lower one higher", async () => {
    const tied = { roles: [role(GUILD, 0), role("5", 1, MANAGE_ROLES), role("6", 1)] };
    assert.ok((await post(ask(["6"]), { ...tied, botRoles: ["5"] })).components);
    tied.roles.push(role("4", 1));
    refused(await post(ask(["4"]), { ...tied, botRoles: ["5"] }), /below your highest role/);
  });

  it("needs Manage Roles in the server, whatever the channel allows", async () => {
    const body = ask(["1"], ["2"]);
    // What Discord sends for a member with Manage Permissions in the channel.
    Object.assign(body.member!, { permissions: MANAGE_ROLES });
    refused(await post(body), /You need the Manage Roles/);
    refused(await post(ask(["1"]), { botRoles: ["6"] }), /I need the Manage Roles/);
  });

  it("says what's missing when it can't ask Discord", async () => {
    refused(await post(ask(["1"]), { readStatus: 403 }), /Invite me with the bot scope/);
    refused(await post(ask(["1"]), { readStatus: 500 }), /Try again/);
    refused(await post(ask(["1"]), { readStatus: 401 }), /doesn't accept my bot token/);
    refused(dataOf(await call(ask(["1"]))), /token isn't set/);
    refused(await post({ ...ask(["1"]), guild_id: undefined }), /only work in a server/);
  });
});

describe("a role button", () => {
  const pressed = async (body: Interaction, stub?: Stub) => {
    const api = discord(stub);
    const ctx = context();
    const reply = await call(body, ENV, { fetcher: api.fetcher }, ctx);
    assert.deepEqual(reply, {
      type: ResponseType.DeferredChannelMessage,
      data: { flags: EPHEMERAL },
    });
    await ctx.done();
    assert.equal(api.edits.length, 1);
    return { changes: api.changes, said: api.edits[0]?.content ?? "" };
  };

  it("gives the role to who pressed it", async () => {
    const r = await pressed(press("1"));
    assert.deepEqual(r.changes, [`PUT /guilds/${GUILD}/members/42/roles/1`]);
    assert.equal(r.said, "You now have <@&1>.");
  });

  it("takes it back from who has it", async () => {
    const r = await pressed(press("1", ["1"]));
    assert.deepEqual(r.changes, [`DELETE /guilds/${GUILD}/members/42/roles/1`]);
    assert.equal(r.said, "You no longer have <@&1>.");
  });

  it("doesn't give a role that has become a moderator's, or is gone", async () => {
    const r = await pressed(press("3"));
    assert.deepEqual(r.changes, []);
    assert.match(r.said, /moderator permissions/);
    assert.match((await pressed(press("9"))).said, /gone/);
  });

  it("says so when Discord refuses", async () => {
    assert.match((await pressed(press("1"), { changeStatus: 403 })).said, /move my role above/);
    assert.match((await pressed(press("1"), { changeStatus: 401 })).said, /bot token/);
    assert.match((await pressed(press("1"), { changeStatus: 400 })).said, /Try again/);
  });

  it("tells a missing role from a missing server", async () => {
    const gone = await pressed(press("1"), { changeStatus: 404, code: 10011 });
    assert.match(gone.said, /role is gone/);
    const out = await pressed(press("1"), { readStatus: 404, code: 10004 });
    assert.match(out.said, /Invite me/);
  });

  it("waits out a rate limit", async () => {
    const r = await pressed(press("1"), { limited: 2 });
    assert.equal(r.changes.length, 1);
    assert.equal(r.said, "You now have <@&1>.");
  });

  it("sends the answer again when it beat the deferred reply", async () => {
    assert.equal((await pressed(press("1"), { lateReply: 1 })).said, "You now have <@&1>.");
  });

  it("checks what a change that got no answer did", async () => {
    assert.equal((await pressed(press("1"), { after: ["1"] })).said, "You now have <@&1>.");
    assert.match((await pressed(press("1"), { after: [] })).said, /Try again/);
    assert.match((await pressed(press("1"), { changeStatus: 500 })).said, /can't tell/);
  });
});
