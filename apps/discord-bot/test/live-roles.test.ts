/**
 * Live roles: what the cron works out from the ad hoc server's answers, what
 * it changes on Discord and what it remembers, and /liveroles.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { StatusMessage, type StatusNamespace } from "../src/adhoc-status.js";
import { createBot } from "../src/bot.js";
import { COMMANDS } from "../src/commands.js";
import { InteractionType, ResponseType, type Interaction } from "../src/discord.js";
import {
  changes,
  liveRoles,
  liveRolesInteraction,
  MAX_CHANGES,
  STALE_MS,
  stateStore,
  syncLiveRoles,
  wanted,
  type Account,
  type LiveRoles,
  type LiveRolesEnv,
  type LiveState,
  type Place,
  type StateStore,
} from "../src/live-roles.js";
import { context, index } from "./helpers.js";

const GUILD = "500";
const LINKED = "601";
const EARLY = "602";
const ONLINE = "603";
const VILLAGE = "604";
const HALL = "605";
const NOW = Date.parse("2027-01-10T00:00:00Z");

const env = (extra: Partial<LiveRolesEnv> = {}): LiveRolesEnv => ({
  ADHOC_API_SECRET: "s3cret",
  DISCORD_BOT_TOKEN: "bot",
  LIVE_ROLES_GUILD_ID: GUILD,
  LINKED_ROLE_ID: LINKED,
  EARLY_ROLE_ID: EARLY,
  EARLY_BEFORE: "2027-01-01",
  ONLINE_ROLE_ID: ONLINE,
  VILLAGE_ROLE_ID: VILLAGE,
  HALL_ROLE_ID: HALL,
  ...extra,
});

const roles = liveRoles(env())!;
const EARLY_AT = Date.parse("2026-12-20");
const LATE_AT = Date.parse("2027-01-05");

function memory(
  state: LiveState = { given: {} },
): StateStore & { state: LiveState; saves: number } {
  const s = {
    state,
    saves: 0,
    load: async () => structuredClone(s.state),
    save: async (next: LiveState) => {
      s.saves++;
      s.state = structuredClone(next);
    },
  };
  return s;
}

/** How Discord answers a role change. */
type Reply = (method: string, user: string, role: string) => Response;
const ok: Reply = () => new Response(null, { status: 204 });
const fail =
  (status: number, code?: number, headers: Record<string, string> = {}): Reply =>
  () =>
    Response.json(code === undefined ? {} : { code }, { status, headers });

interface World {
  accounts?: Account[] | "down" | "nonsense";
  online?: Place[] | "down";
  discord?: Reply;
}

function world(w: World) {
  const changed: string[] = [];
  const signed: string[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("http://adhoc")) {
      const path = new URL(url).pathname;
      signed.push(`${path} ${new Headers(init?.headers).has("x-link-signature")}`);
      const answer = path === "/linked" ? w.accounts : w.online;
      if (answer === "down") throw new TypeError("fetch failed");
      if (answer === "nonsense") return Response.json({ accounts: [{ discordId: 7 }] });
      return Response.json(
        path === "/linked" ? { accounts: answer ?? [] } : { online: answer ?? [] },
      );
    }
    const m = /\/guilds\/(\d+)\/members\/(\d+)\/roles\/(\d+)$/.exec(url);
    assert.ok(m, url);
    assert.equal(m[1], GUILD);
    const method = init?.method ?? "GET";
    const res = (w.discord ?? ok)(method, m[2]!, m[3]!);
    if (res.ok || res.status === 404) changed.push(`${method} ${m[2]} ${m[3]}`);
    else changed.push(`${method} ${m[2]} ${m[3]} → ${res.status}`);
    return res;
  }) as typeof fetch;
  return { fetcher, changed, signed };
}

const place = (discordId: string, village = false, halls: number[] = []): Place => ({
  discordId,
  village,
  halls,
});

describe("liveRoles", () => {
  it("needs the server, the bot's token and the API secret", () => {
    assert.equal(liveRoles(env({ LIVE_ROLES_GUILD_ID: undefined })), undefined);
    assert.equal(liveRoles(env({ LIVE_ROLES_GUILD_ID: "not an id" })), undefined);
    assert.equal(liveRoles(env({ DISCORD_BOT_TOKEN: undefined })), undefined);
    assert.equal(liveRoles(env({ ADHOC_API_SECRET: undefined })), undefined);
  });

  it("needs at least one role", () => {
    const none = {
      LINKED_ROLE_ID: undefined,
      EARLY_ROLE_ID: undefined,
      ONLINE_ROLE_ID: undefined,
      VILLAGE_ROLE_ID: undefined,
      HALL_ROLE_ID: undefined,
    };
    assert.equal(liveRoles(env(none)), undefined);
    assert.equal(liveRoles(env({ ...none, HALL_ROLE_ID: HALL }))?.hall, HALL);
    assert.equal(liveRoles(env({ ...none, LINKED_ROLE_ID: LINKED }))?.linked, LINKED);
  });

  it("drops a role ID that isn't one, and the early role without a date", () => {
    assert.equal(liveRoles(env({ ONLINE_ROLE_ID: "online" }))?.online, undefined);
    assert.equal(liveRoles(env({ EARLY_BEFORE: undefined }))?.early, undefined);
    assert.equal(liveRoles(env({ EARLY_BEFORE: "someday" }))?.early, undefined);
    assert.deepEqual(liveRoles(env())?.early, { role: EARLY, before: Date.parse("2027-01-01") });
  });
});

describe("wanted", () => {
  it("gives Linked to every account, and Early to those linked before the date", () => {
    const want = wanted(
      roles,
      [
        { discordId: "1", since: EARLY_AT },
        { discordId: "2", since: LATE_AT },
      ],
      [],
      { given: {} },
      NOW,
    );
    assert.deepEqual(want, { "1": [LINKED, EARLY], "2": [LINKED] });
  });

  it("gives Online, and Village or Hall where they are", () => {
    const want = wanted(
      roles,
      [],
      [place("1"), place("2", true), place("3", false, [4]), place("4", true, [1])],
      { given: {} },
      NOW,
    );
    assert.deepEqual(want, {
      "1": [ONLINE],
      "2": [ONLINE, VILLAGE],
      "3": [ONLINE, HALL],
      "4": [ONLINE, VILLAGE, HALL],
    });
  });

  it("keeps the account roles as they are when /linked doesn't answer", () => {
    const given = { "1": [LINKED, ONLINE] };
    assert.deepEqual(wanted(roles, undefined, [], { given }, NOW), { "1": [LINKED] });
  });

  it("keeps presence roles while /online is down a short while, then takes them off", () => {
    const given = { "1": [LINKED, ONLINE, VILLAGE] };
    const accounts = [{ discordId: "1", since: LATE_AT }];
    const fresh = { given, onlineAt: NOW - STALE_MS + 1 };
    assert.deepEqual(wanted(roles, accounts, undefined, fresh, NOW), {
      "1": [LINKED, ONLINE, VILLAGE],
    });
    const stale = { given, onlineAt: NOW - STALE_MS };
    assert.deepEqual(wanted(roles, accounts, undefined, stale, NOW), { "1": [LINKED] });
    assert.deepEqual(wanted(roles, accounts, undefined, { given }, NOW), { "1": [LINKED] });
  });
});

describe("changes", () => {
  it("only what differs: a role already there or already gone isn't sent", () => {
    const given = { "1": [LINKED], "2": [LINKED, ONLINE] };
    const want = { "1": [LINKED], "2": [LINKED] };
    assert.deepEqual(changes(roles, given, want), [{ user: "2", role: ONLINE, on: false }]);
    assert.deepEqual(changes(roles, given, given), []);
  });

  it("presence roles first, and taking off before giving", () => {
    const got = changes(roles, { "1": [LINKED, VILLAGE] }, { "1": [HALL], "2": [LINKED] });
    assert.deepEqual(got, [
      { user: "1", role: VILLAGE, on: false },
      { user: "1", role: HALL, on: true },
      { user: "1", role: LINKED, on: false },
      { user: "2", role: LINKED, on: true },
    ]);
  });

  it("takes off a role that's no longer set up", () => {
    const r: LiveRoles = { ...roles, linked: undefined };
    assert.deepEqual(changes(r, { "1": [LINKED] }, {}), [{ user: "1", role: LINKED, on: false }]);
  });
});

describe("syncLiveRoles", () => {
  it("does nothing, asking no one, when live roles aren't set up", async () => {
    const { fetcher, changed, signed } = world({});
    const store = memory();
    assert.equal(
      await syncLiveRoles(env({ LIVE_ROLES_GUILD_ID: undefined }), store, fetcher, NOW),
      undefined,
    );
    assert.deepEqual([changed, signed, store.saves], [[], [], 0]);
  });

  it("asks only for what its roles need, signed", async () => {
    const accountsOnly = env({ ONLINE_ROLE_ID: "", VILLAGE_ROLE_ID: "", HALL_ROLE_ID: "" });
    const a = world({});
    await syncLiveRoles(accountsOnly, memory(), a.fetcher, NOW);
    assert.deepEqual(a.signed, ["/linked true"]);
    const presenceOnly = env({ LINKED_ROLE_ID: "", EARLY_ROLE_ID: "" });
    const b = world({});
    await syncLiveRoles(presenceOnly, memory(), b.fetcher, NOW);
    assert.deepEqual(b.signed, ["/online true"]);
  });

  it("gives the roles once, then sends nothing while nothing changes", async () => {
    const w = world({
      accounts: [{ discordId: "1", since: LATE_AT }],
      online: [place("1", true)],
    });
    const store = memory();
    const first = await syncLiveRoles(env(), store, w.fetcher, NOW);
    assert.deepEqual(w.changed, [`PUT 1 ${ONLINE}`, `PUT 1 ${VILLAGE}`, `PUT 1 ${LINKED}`]);
    assert.equal(first?.left, 0);
    assert.deepEqual(store.state, { given: { "1": [ONLINE, VILLAGE, LINKED] }, onlineAt: NOW });
    w.changed.length = 0;
    const saves = store.saves;
    await syncLiveRoles(env(), store, w.fetcher, NOW + 60_000);
    assert.deepEqual(w.changed, []);
    // Only onlineAt moved.
    assert.equal(store.saves, saves + 1);
  });

  it("an account that turns live roles off loses them, and keeps Linked", async () => {
    const store = memory({ given: { "1": [LINKED, ONLINE, HALL] }, onlineAt: NOW });
    const w = world({ accounts: [{ discordId: "1", since: LATE_AT }], online: [] });
    await syncLiveRoles(env(), store, w.fetcher, NOW);
    assert.deepEqual(w.changed, [`DELETE 1 ${ONLINE}`, `DELETE 1 ${HALL}`]);
    assert.deepEqual(store.state.given, { "1": [LINKED] });
  });

  it("unlinking the last hunter takes Linked off; a hunter left keeps it", async () => {
    const store = memory({ given: { "1": [LINKED], "2": [LINKED, EARLY] } });
    // Account 1 still has a hunter; account 2 unlinked its last.
    const w = world({ accounts: [{ discordId: "1", since: LATE_AT }] });
    await syncLiveRoles(env(), store, w.fetcher, NOW);
    assert.deepEqual(w.changed, [`DELETE 2 ${LINKED}`, `DELETE 2 ${EARLY}`]);
    assert.deepEqual(store.state.given, { "1": [LINKED] });
  });

  it("a server that doesn't answer, or answers nonsense, changes nothing", async () => {
    for (const accounts of ["down", "nonsense"] as const) {
      const store = memory({ given: { "1": [LINKED] } });
      const w = world({ accounts, online: [] });
      await syncLiveRoles(env(), store, w.fetcher, NOW);
      assert.deepEqual(w.changed, [], accounts);
      assert.deepEqual(store.state.given, { "1": [LINKED] });
    }
  });

  it("a missing permission ends the run, remembers nothing, and the next run tries again", async () => {
    const store = memory();
    const w = world({
      accounts: [
        { discordId: "1", since: LATE_AT },
        { discordId: "2", since: LATE_AT },
      ],
      discord: fail(403, 50013),
    });
    const r = await syncLiveRoles(env(), store, w.fetcher, NOW);
    assert.equal(r?.stopped, "forbidden");
    assert.deepEqual(w.changed, [`PUT 1 ${LINKED} → 403`]);
    assert.deepEqual(store.state.given, {});
    const fixed = world({ accounts: [{ discordId: "1", since: LATE_AT }] });
    await syncLiveRoles(env(), store, fixed.fetcher, NOW);
    assert.deepEqual(fixed.changed, [`PUT 1 ${LINKED}`]);
  });

  it("each kind of Discord error that ends a run", async () => {
    const cases: [ReturnType<typeof fail> | (() => never), string][] = [
      [fail(401), "token"],
      [fail(429, 0, { "retry-after": "3" }), "rate limit"],
      [fail(500), "discord"],
      [fail(404, 10011), "no role"],
      [
        () => {
          throw new TypeError("network");
        },
        "unreachable",
      ],
    ];
    for (const [discord, why] of cases) {
      const store = memory();
      const w = world({ accounts: [{ discordId: "1", since: LATE_AT }], discord });
      const r = await syncLiveRoles(env(), store, w.fetcher, NOW);
      assert.equal(r?.stopped, why);
      assert.deepEqual(store.state.given, {}, why);
    }
  });

  it("a member who left, or a role taken off that's gone, counts as done", async () => {
    const store = memory({ given: { "2": [EARLY] } });
    const w = world({
      accounts: [{ discordId: "1", since: LATE_AT }],
      discord: (method) =>
        method === "PUT" ? fail(404, 10007)(method, "", "") : fail(404, 10011)(method, "", ""),
    });
    const r = await syncLiveRoles(env(), store, w.fetcher, NOW);
    assert.equal(r?.stopped, undefined);
    assert.deepEqual(store.state.given, { "1": [LINKED] });
  });

  it("an empty rate limit bucket with a long wait leaves the rest for the next run", async () => {
    const store = memory();
    const w = world({
      accounts: [
        { discordId: "1", since: LATE_AT },
        { discordId: "2", since: LATE_AT },
      ],
      discord: () =>
        new Response(null, {
          status: 204,
          headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset-after": "30" },
        }),
    });
    const r = await syncLiveRoles(env(), store, w.fetcher, NOW);
    assert.equal(r?.stopped, "rate limit");
    assert.equal(r?.left, 1);
    assert.deepEqual(store.state.given, { "1": [LINKED] });
  });

  it(`makes at most ${MAX_CHANGES} changes a run`, async () => {
    const accounts = Array.from({ length: MAX_CHANGES + 5 }, (_, k) => ({
      discordId: String(k + 1),
      since: LATE_AT,
    }));
    const store = memory();
    const w = world({ accounts });
    const r = await syncLiveRoles(env(), store, w.fetcher, NOW);
    assert.equal(w.changed.length, MAX_CHANGES);
    assert.equal(r?.left, 5);
    const next = world({ accounts });
    await syncLiveRoles(env(), store, next.fetcher, NOW);
    assert.equal(next.changed.length, 5);
  });
});

/** The STATUS_MESSAGE binding over one StatusMessage, as in the Worker. */
function namespace(): StatusNamespace {
  const values = new Map<string, unknown>();
  const object = new StatusMessage({
    storage: {
      get: async <T>(key: string) => values.get(key) as T | undefined,
      put: async (key, value) => void values.set(key, value),
    },
  });
  return {
    idFromName: (name) => name,
    get: () => ({ fetch: (url, init) => object.fetch(new Request(url, init)) }),
  };
}

describe("stateStore", () => {
  it("keeps its state beside the status message's ID, apart from it", async () => {
    const ns = namespace();
    const store = stateStore(ns);
    assert.deepEqual(await store.load(), { given: {} });
    await store.save({ given: { "1": [LINKED] }, onlineAt: 5 });
    assert.deepEqual(await store.load(), { given: { "1": [LINKED] }, onlineAt: 5 });
    const status = ns.get(ns.idFromName("x"));
    assert.equal(await (await status.fetch("https://status/")).text(), "");
  });
});

describe("the cron", () => {
  it("gives live roles with no status channel set", async () => {
    const w = world({ accounts: [{ discordId: "1", since: LATE_AT }] });
    const bot = createBot(index, { fetcher: w.fetcher });
    await bot.scheduled(undefined, {
      DISCORD_PUBLIC_KEY: "",
      ...env({ ONLINE_ROLE_ID: "", VILLAGE_ROLE_ID: "", HALL_ROLE_ID: "", EARLY_ROLE_ID: "" }),
      STATUS_MESSAGE: namespace(),
    });
    assert.deepEqual(w.changed, [`PUT 1 ${LINKED}`]);
  });

  it("a status message that fails doesn't stop the roles, and still fails the run", async () => {
    const w = world({ accounts: [{ discordId: "1", since: LATE_AT }] });
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/status")) return Response.json({ hunters: 0, village: 0, halls: [] });
      if (url.includes("/channels/")) return new Response(null, { status: 500 });
      return w.fetcher(input, init);
    }) as typeof fetch;
    const bot = createBot(index, { fetcher });
    await assert.rejects(
      bot.scheduled(undefined, {
        DISCORD_PUBLIC_KEY: "",
        ...env({ ONLINE_ROLE_ID: "", VILLAGE_ROLE_ID: "", HALL_ROLE_ID: "", EARLY_ROLE_ID: "" }),
        STATUS_CHANNEL_ID: "7",
        STATUS_MESSAGE: namespace(),
      }),
      /Posting the status: 500/,
    );
    assert.deepEqual(w.changed, [`PUT 1 ${LINKED}`]);
  });
});

const command = (show?: string): Interaction => ({
  id: "1",
  application_id: "app",
  type: InteractionType.ApplicationCommand,
  token: "tok",
  data: {
    name: "liveroles",
    options: show ? [{ name: "show", type: 3, value: show }] : [],
  },
  member: { user: { id: "42", username: "hunter" } },
});

/** /liveroles against a server that answers /presence with `answer`. */
async function run(
  interaction: Interaction,
  answer: ((body: { on?: boolean }) => unknown) | "down",
  e: LiveRolesEnv = env(),
) {
  const sent: unknown[] = [];
  let edited = "";
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/presence")) {
      if (answer === "down") return new Response(null, { status: 502 });
      const body = JSON.parse(String(init?.body)) as { on?: boolean };
      sent.push(body);
      return Response.json(answer(body));
    }
    edited = (JSON.parse(String(init?.body)) as { content: string }).content;
    return new Response(null, { status: 200 });
  }) as typeof fetch;
  const ctx = context();
  const res = await liveRolesInteraction(interaction, e, ctx.waitUntil, fetcher);
  await ctx.done();
  return { res, sent, edited };
}

describe("/liveroles", () => {
  it("is a command with an optional on/off choice", () => {
    const c = COMMANDS.find((x) => x.name === "liveroles");
    assert.ok(c && "options" in c);
  });

  it("answers nothing but its own command", async () => {
    const other = { ...command(), data: { name: "link" } };
    assert.equal((await run(other, () => ({}))).res, undefined);
    const button = { ...command(), type: InteractionType.MessageComponent };
    assert.equal((await run(button, () => ({}))).res, undefined);
  });

  it("says so when live roles, or their presence roles, aren't set up", async () => {
    for (const e of [
      env({ LIVE_ROLES_GUILD_ID: undefined }),
      env({ ONLINE_ROLE_ID: "", VILLAGE_ROLE_ID: "", HALL_ROLE_ID: "" }),
    ]) {
      const { res, sent } = await run(command("on"), () => ({}), e);
      assert.equal(res?.type, ResponseType.ChannelMessage);
      assert.match(JSON.stringify(res), /aren't set up/);
      assert.deepEqual(sent, []);
    }
  });

  it("needs to know who's asking, and keeps to the link limit", async () => {
    const { member: _m, ...anon } = command("on");
    assert.match(JSON.stringify((await run(anon, () => ({}))).res), /who you are/);
    const limited = env({ LINK_LIMITER: { limit: async () => ({ success: false }) } });
    const { res, sent } = await run(command("on"), () => ({}), limited);
    assert.match(JSON.stringify(res), /a lot at once/);
    assert.deepEqual(sent, []);
  });

  it("turns them on, off, or only reads them", async () => {
    const on = await run(command("on"), () => ({ on: true, linked: true }));
    assert.equal(on.res?.type, ResponseType.DeferredChannelMessage);
    assert.deepEqual(on.sent, [{ discordId: "42", on: true }]);
    assert.match(on.edited, /are on\. While a linked hunter is online/);
    assert.match(on.edited, new RegExp(`<@&${ONLINE}>`));
    const off = await run(command("off"), () => ({ on: false, linked: true }));
    assert.deepEqual(off.sent, [{ discordId: "42", on: false }]);
    assert.match(off.edited, /are off\. Nothing says where you are/);
    const readOn = await run(command(), () => ({ on: true, linked: true }));
    assert.deepEqual(readOn.sent, [{ discordId: "42" }]);
    assert.match(readOn.edited, /show:off/);
    const readOff = await run(command(), () => ({ on: false, linked: true }));
    assert.match(readOff.edited, /show:on/);
  });

  it("an account with no linked hunter is told to link one", async () => {
    const { edited } = await run(command("on"), () => ({ on: false, linked: false }));
    assert.match(edited, /Link a hunter first/);
  });

  it("a server that isn't answering is said so", async () => {
    const { edited } = await run(command("on"), "down");
    assert.match(edited, /isn't answering/);
  });
});
