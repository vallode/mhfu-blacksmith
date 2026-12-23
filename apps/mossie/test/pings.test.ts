/**
 * /pings: the announcement and poll ping roles it gives and takes, and what
 * it says. Discord's API is a stub that records what the bot asks of it.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Env } from "../src/bot.js";
import { COMMANDS } from "../src/commands.js";
import {
  EPHEMERAL,
  InteractionType,
  ResponseType,
  type Interaction,
  type MessageData,
} from "../src/discord.js";
import { pingRoles } from "../src/pings.js";
import { call, context, interaction } from "./helpers.js";

const GUILD = "100";
const ANNOUNCEMENTS = "701";
const POLLS = "702";
const ENV: Partial<Env> = {
  DISCORD_BOT_TOKEN: "secret",
  ANNOUNCEMENT_ROLE_ID: ANNOUNCEMENTS,
  POLL_ROLE_ID: POLLS,
};

const ROLES = [
  { id: ANNOUNCEMENTS, permissions: "0" },
  { id: POLLS, permissions: "0" },
];

function command(options: Record<string, string> = {}, has: string[] = []): Interaction {
  return {
    ...interaction(
      InteractionType.ApplicationCommand,
      "pings",
      Object.entries(options).map(([name, value]) => ({ name, type: 3, value })),
    ),
    guild_id: GUILD,
    member: { user: { id: "42", username: "hunter" }, roles: has },
  };
}

interface Stub {
  /** The status of a role change, and Discord's error code in it. */
  status?: number;
  code?: number;
  /** The only change that fails, as "DELETE <role>"; every one if unset. */
  failing?: string;
  /** Changes get no answer: made all the same, not made, or not made and reads fail too. */
  silent?: "made" | "lost" | "down";
  /** The status of every read, with `code`. */
  readStatus?: number;
  /** The server's roles; by default the ping roles, with no permissions. */
  roles?: { id: string; permissions: string }[];
  /** Rate limits before the request goes through. */
  limited?: number;
  /** Unknown-reply errors to the answer, before it goes through. */
  lateReply?: number;
  limiter?: Env["LINK_LIMITER"];
}

/** Runs /pings: the role changes it made, as "PUT <role>", and its answer. */
async function run(body: Interaction, stub: Stub = {}, env: Partial<Env> = ENV) {
  const changes: string[] = [];
  const edits: MessageData[] = [];
  const now = new Set(body.member?.roles);
  let { limited = 0, lateReply = 0 } = stub;
  const fetcher = (async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname.replace("/api/v10", "");
    if (path.startsWith("/webhooks/")) {
      if (lateReply-- > 0) return new Response("{}", { status: 404 });
      edits.push(JSON.parse(String(init.body)) as MessageData);
      return new Response("{}");
    }
    const headers = new Headers(init.headers);
    assert.equal(headers.get("authorization"), "Bot secret");
    assert.equal(headers.get("x-audit-log-reason"), "Ran /pings");
    if (limited-- > 0)
      return new Response("{}", { status: 429, headers: { "retry-after": "0.01" } });
    const member = `/guilds/${GUILD}/members/42`;
    if (init.method === "GET") {
      if (stub.silent === "down" && changes.length) throw new DOMException("", "TimeoutError");
      if (stub.readStatus) return Response.json({ code: stub.code }, { status: stub.readStatus });
      if (path === `/guilds/${GUILD}/roles`) return Response.json(stub.roles ?? ROLES);
      assert.equal(path, member);
      return Response.json({ roles: [...now] });
    }
    assert.ok(path.startsWith(`${member}/roles/`), path);
    const id = path.slice(`${member}/roles/`.length);
    const change = `${init.method} ${id}`;
    changes.push(change);
    const fails = !stub.failing || stub.failing === change;
    if (fails && stub.status) return Response.json({ code: stub.code }, { status: stub.status });
    if (!fails || !stub.silent || stub.silent === "made") {
      if (init.method === "PUT") now.add(id);
      else now.delete(id);
    }
    if (fails && stub.silent) throw new DOMException("timed out", "TimeoutError");
    return new Response(null, { status: 204 });
  }) as typeof fetch;

  const ctx = context();
  const reply = await call(body, env, { fetcher }, ctx);
  assert.deepEqual(reply, {
    type: ResponseType.DeferredChannelMessage,
    data: { flags: EPHEMERAL },
  });
  await ctx.done();
  assert.equal(edits.length, 1);
  assert.deepEqual(edits[0]?.allowed_mentions, { parse: [] });
  return { changes, said: edits[0]?.content ?? "" };
}

/** The bot answers at once, to the asker only, and asks nothing of Discord. */
async function refused(body: Interaction, why: RegExp, env: Partial<Env> = ENV) {
  const fetcher = (() => assert.fail("asked Discord")) as unknown as typeof fetch;
  const reply = await call(body, env, { fetcher });
  assert.equal(reply.type, ResponseType.ChannelMessage);
  const { data } = reply as { data: MessageData };
  assert.match(data.content ?? "", why);
  assert.equal(data.flags, EPHEMERAL);
}

describe("/pings command", () => {
  it("offers on and off for announcements and polls", () => {
    const pings = COMMANDS.find((c) => c.name === "pings");
    assert.ok(pings);
    assert.deepEqual("options" in pings ? pings.options.map((o) => o.name) : [], [
      "announcements",
      "polls",
    ]);
    for (const option of "options" in pings ? pings.options : []) {
      assert.deepEqual("choices" in option ? option.choices.map((c) => c.value) : [], [
        "on",
        "off",
      ]);
    }
  });

  it("only accepts role IDs", () => {
    assert.deepEqual(pingRoles({}), []);
    assert.deepEqual(pingRoles({ ANNOUNCEMENT_ROLE_ID: "not an id", POLL_ROLE_ID: "12a" }), []);
    assert.deepEqual(pingRoles(ENV), [
      { option: "announcements", label: "Announcement pings", role: ANNOUNCEMENTS },
      { option: "polls", label: "Poll pings", role: POLLS },
    ]);
    assert.deepEqual(pingRoles({ POLL_ROLE_ID: POLLS }), [
      { option: "polls", label: "Poll pings", role: POLLS },
    ]);
  });
});

describe("/pings", () => {
  it("says which pings are on without changing anything", async () => {
    const r = await run(command({}, [ANNOUNCEMENTS]));
    assert.deepEqual(r.changes, []);
    assert.match(
      r.said,
      /^Announcement pings are on \(<@&701>\)\. Poll pings are off\. .*\/pings announcements:on.*\/pings polls:on/,
    );
  });

  it("turns announcements on and off", async () => {
    const on = await run(command({ announcements: "on" }));
    assert.deepEqual(on.changes, [`PUT ${ANNOUNCEMENTS}`]);
    assert.match(on.said, /Announcement pings are on \(<@&701>\)\./);
    assert.match(on.said, /Poll pings are off\./);

    const off = await run(command({ announcements: "off" }, [ANNOUNCEMENTS]));
    assert.deepEqual(off.changes, [`DELETE ${ANNOUNCEMENTS}`]);
    assert.match(off.said, /Announcement pings are off\./);
  });

  it("turns polls on and off", async () => {
    const on = await run(command({ polls: "on" }));
    assert.deepEqual(on.changes, [`PUT ${POLLS}`]);
    assert.match(on.said, /Poll pings are on \(<@&702>\)\./);
    assert.match(on.said, /Announcement pings are off\./);

    const off = await run(command({ polls: "off" }, [POLLS]));
    assert.deepEqual(off.changes, [`DELETE ${POLLS}`]);
    assert.match(off.said, /Poll pings are off\./);
  });

  it("turns both on in one go, and leaves the one not named alone", async () => {
    const both = await run(command({ announcements: "on", polls: "on" }));
    assert.deepEqual(both.changes, [`PUT ${ANNOUNCEMENTS}`, `PUT ${POLLS}`]);
    assert.match(
      both.said,
      /Announcement pings are on \(<@&701>\)\. Poll pings are on \(<@&702>\)\./,
    );

    const polls = await run(command({ polls: "on" }, [POLLS]));
    assert.deepEqual(polls.changes, []);
    assert.match(polls.said, /Announcement pings are off\. Poll pings are on \(<@&702>\)\./);
  });

  it("changes nothing when a ping is already as asked", async () => {
    const on = await run(command({ announcements: "on" }, [ANNOUNCEMENTS]));
    assert.deepEqual(on.changes, []);
    assert.match(on.said, /Announcement pings are on/);
    const off = await run(command({ polls: "off" }));
    assert.deepEqual(off.changes, []);
    assert.match(off.said, /Poll pings are off/);
  });

  it("says a ping that isn't set up isn't", async () => {
    const r = await run(
      command({ announcements: "on" }),
      {},
      { ...ENV, ANNOUNCEMENT_ROLE_ID: undefined },
    );
    assert.deepEqual(r.changes, []);
    assert.match(r.said, /Announcement pings aren't set up yet\./);
    assert.match(r.said, /Poll pings are off/);
    assert.doesNotMatch(r.said, /\/pings announcements/);
  });

  it("needs a server, the bot's token and a role to give", async () => {
    await refused(
      { ...command({ announcements: "on" }), guild_id: undefined },
      /only works in a server/,
    );
    await refused(command({ announcements: "on" }), /token isn't set/, {
      ANNOUNCEMENT_ROLE_ID: ANNOUNCEMENTS,
    });
    await refused(command({ announcements: "on" }), /aren't set up yet/, {
      DISCORD_BOT_TOKEN: "secret",
    });
    await refused(command({ announcements: "maybe" }), /Pick on or off/);
  });

  it("doesn't give a role the server doesn't have", async () => {
    const r = await run(command({ announcements: "on" }), {
      roles: [{ id: POLLS, permissions: "0" }],
    });
    assert.deepEqual(r.changes, []);
    assert.match(r.said, /doesn't have that role/);
  });

  it("doesn't give a role that has moderator permissions, but takes it off", async () => {
    const roles = [{ id: ANNOUNCEMENTS, permissions: String(1 << 13) }]; // Manage Messages
    const on = await run(command({ announcements: "on" }), { roles });
    assert.deepEqual(on.changes, []);
    assert.match(on.said, /moderator permissions/);

    const off = await run(command({ announcements: "off" }, [ANNOUNCEMENTS]), { roles });
    assert.deepEqual(off.changes, [`DELETE ${ANNOUNCEMENTS}`]);
    assert.match(off.said, /Announcement pings are off/);
  });

  it("sets off what it already did when the next change fails", async () => {
    const r = await run(command({ announcements: "on", polls: "on" }), {
      status: 403,
      failing: `PUT ${POLLS}`,
    });
    assert.deepEqual(r.changes, [`PUT ${ANNOUNCEMENTS}`, `PUT ${POLLS}`]);
    assert.match(r.said, /Announcement pings are on \(<@&701>\)\. Poll pings are off\./);
    assert.match(r.said, /move my role above/);
  });

  it("says what went wrong", async () => {
    const said = async (stub: Stub, body = command({ announcements: "on" })) =>
      (await run(body, stub)).said;
    assert.match(
      await said({ status: 404, code: 10011 }, command({ announcements: "off" }, [ANNOUNCEMENTS])),
      /doesn't have that role/,
    );
    assert.match(await said({ readStatus: 404, code: 10004 }), /Invite me/);
    assert.match(await said({ readStatus: 403, code: 50001 }), /Invite me/);
    assert.match(await said({ status: 401 }), /bot token/);
    assert.match(await said({ status: 400 }), /Try again/);
    assert.match(await said({ status: 500 }), /Try again/);
  });

  it("checks what a change that got no answer did", async () => {
    const said = async (stub: Stub, body = command({ announcements: "on" })) =>
      (await run(body, stub)).said;
    assert.match(await said({ silent: "made" }), /Announcement pings are on/);
    assert.match(
      await said({ silent: "made" }, command({ announcements: "off" }, [ANNOUNCEMENTS])),
      /Announcement pings are off/,
    );
    assert.match(await said({ silent: "lost" }), /Try again/);
    assert.match(await said({ silent: "down" }), /can't tell/);
  });

  it("waits out a rate limit and retries an answer that came too soon", async () => {
    const r = await run(command({ announcements: "on" }), { limited: 2, lateReply: 1 });
    assert.deepEqual(r.changes, [`PUT ${ANNOUNCEMENTS}`]);
    assert.match(r.said, /Announcement pings are on/);
  });

  it("lets each user change pings 5 times a minute", async () => {
    const keys: string[] = [];
    const limiter = (success: boolean) => ({
      limit: async ({ key }: { key: string }) => {
        keys.push(key);
        return { success };
      },
    });
    await refused(command({ announcements: "on" }), /a lot at once/, {
      ...ENV,
      LINK_LIMITER: limiter(false),
    });
    assert.deepEqual(keys, ["pings:42"]);
    const r = await run(command({ announcements: "on" }), { limiter: limiter(true) });
    assert.deepEqual(r.changes, [`PUT ${ANNOUNCEMENTS}`]);
  });
});
