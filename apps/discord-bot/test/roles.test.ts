/**
 * /playtest and /color: which roles they give and take, and what they say.
 * Discord's API is a stub that records what the bot asks of it.
 */
import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import {
  COLOR_WINDOW_MS,
  ColorLimiter,
  type ColorLimiterNamespace,
  type LimiterState,
} from "../src/color-limit.js";
import { COMMANDS } from "../src/commands.js";
import {
  EPHEMERAL,
  InteractionType,
  ResponseType,
  type Interaction,
  type MessageData,
} from "../src/discord.js";
import { COLOR_ROLES, PLAYTEST_ROLE } from "../src/roles.js";
import { call, context, interaction } from "./helpers.js";

const GUILD = "100";
const RED = COLOR_ROLES.get("red")!;
const BLUE = COLOR_ROLES.get("blue")!;
const ENV = { DISCORD_BOT_TOKEN: "secret" };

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
  /** The server's roles; by default the bot's, with no permissions. */
  roles?: { id: string; permissions: string }[];
  /** A role another command gives while this one runs. */
  meanwhile?: string;
  /** Rate limits, or unknown-reply errors to the answer, before it goes through. */
  limited?: number;
  lateReply?: number;
  limiter?: ColorLimiterNamespace;
  /** A role given since Discord sent the command. */
  since?: string;
}

const ROLES = [PLAYTEST_ROLE, ...COLOR_ROLES.values()].map((id) => ({ id, permissions: "0" }));

function command(name: string, has: string[] = [], color?: string): Interaction {
  const options = color ? [{ name: "color", type: 3, value: color }] : [];
  return {
    ...interaction(InteractionType.ApplicationCommand, name, options),
    guild_id: GUILD,
    member: { user: { id: "42", username: "hunter" }, roles: has },
  };
}

/** Runs a command: the role changes it made, as "PUT <role>", and its answer. */
async function run(body: Interaction, stub: Stub = {}) {
  const changes: string[] = [];
  const edits: MessageData[] = [];
  const now = new Set(body.member?.roles);
  if (stub.since) now.add(stub.since);
  let { limited = 0, lateReply = 0 } = stub;
  const fetcher = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace("/api/v10", "");
    if (path.startsWith("/webhooks/")) {
      if (lateReply-- > 0) return new Response("{}", { status: 404 });
      edits.push(JSON.parse(String(init.body)) as MessageData);
      return new Response("{}");
    }
    const headers = new Headers(init.headers);
    assert.equal(headers.get("authorization"), "Bot secret");
    assert.equal(headers.get("x-audit-log-reason"), `Ran /${body.data?.name}`);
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
    if (stub.meanwhile) now.add(stub.meanwhile);
    if (fails && stub.silent) throw new DOMException("timed out", "TimeoutError");
    return new Response(null, { status: 204 });
  }) as typeof fetch;

  const ctx = context();
  const env = { ...ENV, COLOR_LIMITER: stub.limiter };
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

/** The COLOR_LIMITER binding, with each user's storage in memory. */
function colorLimiter() {
  const users = new Map<string, { limiter: ColorLimiter; stored: Map<string, unknown> }>();
  const limiter: ColorLimiterNamespace = {
    idFromName: (name) => name,
    get: (id) => {
      const user = String(id);
      if (!users.has(user)) {
        const stored = new Map<string, unknown>();
        const storage: LimiterState["storage"] = {
          get: async <T>(key: string) => stored.get(key) as T | undefined,
          put: async (key, value) => void stored.set(key, value),
          setAlarm: async () => {},
          deleteAll: async () => stored.clear(),
        };
        users.set(user, { limiter: new ColorLimiter({ storage }), stored });
      }
      return { fetch: (url, init) => users.get(user)!.limiter.fetch(new Request(url, init)) };
    },
  };
  return { limiter, users };
}

/** The bot answers at once, to the asker only, and asks nothing of Discord. */
async function refused(body: Interaction, why: RegExp, env = ENV) {
  const fetcher = (() => assert.fail("asked Discord")) as unknown as typeof fetch;
  const reply = await call(body, env, { fetcher });
  assert.equal(reply.type, ResponseType.ChannelMessage);
  const { data } = reply as { data: MessageData };
  assert.match(data.content ?? "", why);
  assert.equal(data.flags, EPHEMERAL);
}

describe("/playtest", () => {
  it("gives the playtest queue role, and leaves colors alone", async () => {
    const r = await run(command("playtest", [RED]));
    assert.deepEqual(r.changes, [`PUT ${PLAYTEST_ROLE}`]);
    assert.ok(r.said.startsWith(`You now have <@&${PLAYTEST_ROLE}>.`));
  });

  it("takes it off who has it", async () => {
    const r = await run(command("playtest", [PLAYTEST_ROLE]));
    assert.deepEqual(r.changes, [`DELETE ${PLAYTEST_ROLE}`]);
    assert.equal(r.said, `You no longer have <@&${PLAYTEST_ROLE}>.`);
  });
});

describe("/color", () => {
  it("offers each color it has a role for", async () => {
    const color = COMMANDS.find((c) => c.name === "color");
    const option = color && "options" in color ? color.options[0] : undefined;
    const choices = option && "choices" in option ? option.choices : [];
    assert.deepEqual(
      choices.map((c) => c.value),
      ["red", "orange", "yellow", "green", "blue", "white", "purple"],
    );
    for (const { value } of choices) {
      const r = await run(command("color", [], value));
      assert.deepEqual(r.changes, [`PUT ${COLOR_ROLES.get(value)}`]);
    }
  });

  it("replaces the color they have, and no other role", async () => {
    const r = await run(command("color", [PLAYTEST_ROLE, RED, "7"], "blue"));
    assert.deepEqual(r.changes, [`PUT ${BLUE}`, `DELETE ${RED}`]);
    assert.ok(r.said.startsWith(`You now have <@&${BLUE}>.`));
  });

  it("takes off the color they have", async () => {
    const r = await run(command("color", [RED], "red"));
    assert.deepEqual(r.changes, [`DELETE ${RED}`]);
    assert.equal(r.said, `You no longer have <@&${RED}>.`);
  });

  it("finishes a swap that was cut short", async () => {
    const r = await run(command("color", [RED, BLUE], "blue"));
    assert.deepEqual(r.changes, [`PUT ${BLUE}`, `DELETE ${RED}`]);
  });

  it("keeps the old color when it can't give the new one", async () => {
    const r = await run(command("color", [RED], "blue"), { status: 403 });
    assert.deepEqual(r.changes, [`PUT ${BLUE}`]);
    assert.match(r.said, /move my role above/);
  });

  it("takes off a color given since the command was sent", async () => {
    const r = await run(command("color", [], "blue"), { meanwhile: RED });
    assert.deepEqual(r.changes, [`PUT ${BLUE}`, `DELETE ${RED}`]);
  });

  it("says the new color is on when the old one won't come off", async () => {
    const stub = { status: 403, failing: `DELETE ${RED}` };
    const r = await run(command("color", [RED], "blue"), stub);
    assert.deepEqual(r.changes, [`PUT ${BLUE}`, `DELETE ${RED}`]);
    assert.match(r.said, new RegExp(`You now have <@&${BLUE}>, but another color may still be on`));
    assert.match(r.said, /move my role above/);
  });

  it("turns away a color it doesn't have", async () => {
    await refused(command("color", [], "pink"), /Pick a color: red, orange/);
    await refused(command("color"), /Pick a color/);
  });
});

describe("/color's limit", () => {
  const LIMITED = /^You can change your color 3 times an hour\. Try again <t:(\d+):R>\.$/;
  const START = 1_800_000_000_000;
  const clock = (t: TestContext) => t.mock.timers.enable({ apis: ["Date"], now: START });

  it("is three changes in any hour", async (t) => {
    clock(t);
    const { limiter } = colorLimiter();
    const minutes = (n: number) => t.mock.timers.setTime(START + n * 60_000);
    assert.equal((await run(command("color", [], "red"), { limiter })).changes.length, 1);
    minutes(20);
    assert.equal((await run(command("color", [RED], "blue"), { limiter })).changes.length, 2);
    minutes(40);
    assert.equal((await run(command("color", [BLUE], "red"), { limiter })).changes.length, 2);

    const r = await run(command("color", [], "red"), { limiter });
    assert.deepEqual(r.changes, []);
    assert.equal(Number(LIMITED.exec(r.said)?.[1]) * 1000, START + COLOR_WINDOW_MS);

    // The first has passed, and only the first.
    minutes(60);
    assert.equal((await run(command("color", [], "red"), { limiter })).changes.length, 1);
    assert.match((await run(command("color", [RED], "blue"), { limiter })).said, LIMITED);
  });

  it("doesn't count taking a color off, or stop it", async () => {
    const { limiter } = colorLimiter();
    const off = async () => (await run(command("color", [RED], "red"), { limiter })).said;
    for (let i = 0; i < 4; i++) assert.match(await off(), /You no longer have/);
    for (let i = 0; i < 3; i++)
      assert.match((await run(command("color", [], "red"), { limiter })).said, /You now have/);
    assert.match((await run(command("color", [], "red"), { limiter })).said, LIMITED);
    assert.match(await off(), /You no longer have/);
  });

  it("is each user's own, and not /playtest's", async () => {
    const { limiter, users } = colorLimiter();
    for (let i = 0; i < 3; i++) await run(command("color", [], "red"), { limiter });
    assert.match((await run(command("color", [], "red"), { limiter })).said, LIMITED);
    assert.match((await run(command("playtest"), { limiter })).said, /You now have/);
    assert.deepEqual([...users.keys()], ["42"]);
    const other = limiter.get(limiter.idFromName("43"));
    const taken = await (await other.fetch("https://color-limiter/take")).json();
    assert.ok("at" in (taken as object));
  });

  it("doesn't count a change that wasn't made", async () => {
    const { limiter } = colorLimiter();
    const red = command("color", [], "red");
    for (const stub of [{ status: 403 }, { silent: "lost" }, { roles: [] }, { readStatus: 500 }])
      assert.doesNotMatch((await run(red, { ...stub, limiter } as Stub)).said, /You now have/);
    for (let i = 0; i < 3; i++) assert.match((await run(red, { limiter })).said, /You now have/);
    assert.match((await run(red, { limiter })).said, LIMITED);
  });

  it("counts a change that may have been made", async () => {
    const { limiter } = colorLimiter();
    const red = command("color", [], "red");
    for (let i = 0; i < 3; i++) await run(red, { limiter, silent: "down" });
    assert.match((await run(red, { limiter })).said, LIMITED);
  });

  it("lets a swap that was cut short be finished", async () => {
    const { limiter } = colorLimiter();
    for (let i = 0; i < 3; i++) await run(command("color", [], "blue"), { limiter });
    const r = await run(command("color", [RED, BLUE], "blue"), { limiter });
    assert.deepEqual(r.changes, [`PUT ${BLUE}`, `DELETE ${RED}`]);
  });

  it("gives the color when the limiter is down", async () => {
    const limiter: ColorLimiterNamespace = {
      idFromName: (name) => name,
      get: () => ({ fetch: async () => new Response(null, { status: 500 }) }),
    };
    assert.match((await run(command("color", [], "red"), { limiter })).said, /You now have/);
  });

  it("doesn't count a color that was sent twice again", async () => {
    const { limiter } = colorLimiter();
    const red = command("color", [], "red");
    for (let i = 0; i < 4; i++)
      assert.match((await run(red, { limiter, since: RED })).said, /You now have/);
    for (let i = 0; i < 3; i++) await run(red, { limiter });
    assert.match((await run(red, { limiter })).said, LIMITED);
  });

  it("answers when the limiter doesn't", { timeout: 10_000 }, async () => {
    const { limiter } = colorLimiter();
    const stuckOn = (path: string): ColorLimiterNamespace => ({
      idFromName: (name) => name,
      get: (id) => ({
        fetch: (url, init) =>
          url.includes(path) ? new Promise(() => {}) : limiter.get(id).fetch(url, init),
      }),
    });
    const red = command("color", [], "red");
    const [take, release] = await Promise.all([
      run(red, { limiter: stuckOn("/take") }),
      run(red, { limiter: stuckOn("/release"), status: 403 }),
    ]);
    assert.match(take.said, /You now have/);
    assert.match(release.said, /move my role above/);
  });

  it("keeps nothing once the hour is over", async () => {
    const { limiter, users } = colorLimiter();
    await run(command("color", [], "red"), { limiter });
    const user = users.get("42")!;
    assert.equal(user.stored.size, 1);
    await user.limiter.alarm();
    assert.equal(user.stored.size, 0);
  });
});

describe("role commands", () => {
  it("need a server and the bot's token", async () => {
    await refused({ ...command("playtest"), guild_id: undefined }, /only works in a server/);
    await refused(command("playtest"), /token isn't set/, {} as typeof ENV);
  });

  it("say what went wrong", async () => {
    const said = async (stub: Stub) => (await run(command("playtest"), stub)).said;
    assert.match(await said({ status: 404, code: 10011 }), /doesn't have that role/);
    assert.match(await said({ readStatus: 404, code: 10004 }), /Invite me/);
    assert.match(await said({ readStatus: 403, code: 50001 }), /Invite me/);
    assert.match(await said({ readStatus: 500 }), /Try again/);
    assert.match(await said({ status: 401 }), /bot token/);
    assert.match(await said({ status: 400 }), /Try again/);
    assert.match(await said({ status: 500 }), /Try again/);
  });

  it("check what a change that got no answer did", async () => {
    const said = async (stub: Stub, has?: string[]) =>
      (await run(command("playtest", has), stub)).said;
    assert.match(await said({ silent: "made" }), /You now have/);
    assert.match(await said({ silent: "made" }, [PLAYTEST_ROLE]), /You no longer have/);
    assert.match(await said({ silent: "lost" }), /Try again/);
    assert.match(await said({ silent: "down" }), /can't tell/);
  });

  it("give nothing in a server without the roles", async () => {
    const r = await run(command("playtest"), { roles: [{ id: GUILD, permissions: "0" }] });
    assert.deepEqual(r.changes, []);
    assert.match(r.said, /doesn't have that role/);
  });

  it("don't give a role that has moderator permissions", async () => {
    const roles = [{ id: PLAYTEST_ROLE, permissions: String(1 << 13) }]; // Manage Messages
    const r = await run(command("playtest"), { roles });
    assert.deepEqual(r.changes, []);
    assert.match(r.said, /moderator permissions/);
  });

  it("wait out a rate limit", async () => {
    const r = await run(command("playtest"), { limited: 2 });
    assert.equal(r.changes.length, 1);
    assert.match(r.said, /You now have/);
  });

  it("send the answer again when it beat the deferred reply", async () => {
    assert.match((await run(command("playtest"), { lateReply: 1 })).said, /You now have/);
  });
});
