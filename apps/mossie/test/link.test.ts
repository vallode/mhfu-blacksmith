/**
 * Linking hunters to Discord accounts: the signed calls to the ad hoc
 * server, the messages they turn into, and /link, /unlink and their button
 * and menu.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EPHEMERAL, InteractionType, ResponseType, type Interaction } from "../src/discord.js";
import {
  buttonsMessage,
  callServer,
  displayName,
  linkInteraction,
  signature,
  unlinkMessage,
  type LinkEnv,
} from "../src/link.js";

const SECRET = "s3cret";
const EXPIRES = 1765200123456;
const API = "http://eu.adhoc.vallode.com:27314";

const env = (extra: Partial<LinkEnv> = {}): LinkEnv => ({
  ADHOC_API_SECRET: SECRET,
  ...extra,
});

const base = (): Interaction => ({
  id: "1",
  application_id: "app",
  type: InteractionType.ApplicationCommand,
  token: "tok",
  data: { name: "link" },
  member: { user: { id: "42", username: "hunter" } },
});

const anonymous = (): Interaction => {
  const { user: _user, member: _member, ...rest } = base();
  return rest;
};
const command = (name: string): Interaction => ({ ...base(), data: { name } });
const press = (customId: string, values?: string[]): Interaction => ({
  ...base(),
  type: InteractionType.MessageComponent,
  data: { custom_id: customId, component_type: values ? 3 : 2, ...(values && { values }) },
});

interface Seen {
  url: string;
  method: string;
  body: string;
  headers: Headers;
}

/** The answer to one server path, or a refusal or throw of its own. */
type Answer = (body: string) => Response | Promise<Response>;

interface Answers {
  link?: Answer;
  hunters?: Answer;
  unlink?: Answer;
  edit?: Answer;
}

/** The ad hoc server and Discord, as `fetch` sees them, with every call recorded. */
function world(answers: Answers = {}) {
  const seen: Seen[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const body = String(init?.body ?? "");
    seen.push({ url, method, body, headers: new Headers(init?.headers) });
    if (url.startsWith("https://discord.com/api/v10/webhooks/"))
      return answers.edit ? answers.edit(body) : Response.json({});
    const path = new URL(url).pathname;
    if (path === "/link" && method === "POST")
      return answers.link
        ? answers.link(body)
        : Response.json({ buttons: [0, 1], expiresAt: EXPIRES });
    if (path === "/hunters" && method === "POST")
      return answers.hunters ? answers.hunters(body) : Response.json({ hunters: [] });
    if (path === "/unlink" && method === "POST")
      return answers.unlink ? answers.unlink(body) : Response.json({ removed: true });
    throw new Error(`unexpected ${method} ${url}`);
  }) as typeof fetch;
  return { seen, fetcher };
}

/** Waits for what `linkInteraction` hands `waitUntil`. */
function work() {
  const pending: Promise<unknown>[] = [];
  return {
    waitUntil: (p: Promise<unknown>) => void pending.push(p),
    done: async () => void (await Promise.all(pending)),
  };
}

const posts = (seen: Seen[], path: string) =>
  seen.filter((s) => s.method === "POST" && new URL(s.url).pathname === path);
const patches = (seen: Seen[]) => seen.filter((s) => s.method === "PATCH");
const fields = (s: Seen) => JSON.parse(s.body) as Record<string, unknown>;

/** The answer to a PATCH of the deferred reply. */
const edited = (seen: Seen[]) => {
  assert.equal(patches(seen).length, 1);
  return fields(patches(seen)[0]!);
};

/** The call's signature header, checked against the body it signs. */
async function assertSigned(s: Seen, path: string) {
  const header = s.headers.get("x-link-signature") ?? "";
  const match = /^t=(\d+),v1=/.exec(header);
  assert.ok(match, header);
  assert.equal(header, await signature(SECRET, Number(match![1]), "POST", path, s.body));
}

describe("signature", () => {
  it("signs the time, method, path and body the server's way", async () => {
    assert.equal(
      await signature("s3cret", 1765200000, "POST", "/link", '{"discordId":"1"}'),
      "t=1765200000,v1=595144c654c5465738f1f9c67ed12995a6a8732e09d6f3f568e1e4bdcac2f076",
    );
  });
});

describe("callServer", () => {
  it("goes through the tunnel when it's bound, signed the same", async () => {
    const asked: [string, RequestInit][] = [];
    const tunnel = {
      fetch: (async (url: string, init: RequestInit) => {
        asked.push([url, init]);
        return Response.json({ ok: 1 });
      }) as unknown as typeof fetch,
    };
    const never = (() => assert.fail("not in the clear")) as unknown as typeof fetch;
    assert.deepEqual(await callServer(env({ ADHOC_API: tunnel }), "/link", {}, never, 5), {
      ok: 1,
    });
    const [[url, init]] = asked as [[string, RequestInit]];
    assert.equal(new URL(url).pathname, "/link");
    const signed = await signature(SECRET, 5, "POST", "/link", "{}");
    assert.equal((init.headers as Record<string, string>)["x-link-signature"], signed);
  });

  it("POSTs the signed body to ADHOC_API_URL and reads the answer", async () => {
    const { seen, fetcher } = world({ link: () => Response.json({ buttons: [3], expiresAt: 7 }) });
    const answer = await callServer<{ buttons: number[]; expiresAt: number }>(
      env({ ADHOC_API_URL: "https://api.example" }),
      "/link",
      { discordId: "1" },
      fetcher,
      1765200000,
    );
    assert.deepEqual(answer, { buttons: [3], expiresAt: 7 });
    assert.equal(seen.length, 1);
    const [call] = seen;
    assert.equal(call!.method, "POST");
    assert.equal(call!.url, "https://api.example/link");
    assert.equal(call!.headers.get("content-type"), "application/json");
    assert.equal(call!.body, '{"discordId":"1"}');
    assert.equal(
      call!.headers.get("x-link-signature"),
      await signature(SECRET, 1765200000, "POST", "/link", call!.body),
    );
  });

  it("falls back to the public server", async () => {
    const { seen, fetcher } = world({ hunters: () => Response.json({ hunters: [] }) });
    await callServer(env(), "/hunters", { discordId: "42" }, fetcher, 1765200000);
    assert.equal(seen[0]!.url, `${API}/hunters`);
  });

  it("throws when the answer isn't ok", async () => {
    const { fetcher } = world({ link: () => new Response("", { status: 503 }) });
    await assert.rejects(callServer(env(), "/link", {}, fetcher), /503/);
  });
});

describe("displayName", () => {
  it("prefers the server nickname, then the display name, then the username", () => {
    assert.equal(
      displayName({
        ...base(),
        member: { nick: "Nick", user: { id: "1", username: "user", global_name: "Global" } },
      }),
      "Nick",
    );
    assert.equal(
      displayName({
        ...base(),
        member: { user: { id: "1", username: "user", global_name: "Global" } },
      }),
      "Global",
    );
    assert.equal(
      displayName({
        ...base(),
        member: { user: { id: "1", username: "user", global_name: null } },
      }),
      "user",
    );
    // A DM has no member, only the user.
    assert.equal(displayName({ ...anonymous(), user: { id: "1", username: "dm" } }), "dm");
  });

  it("falls through empty names and null to you", () => {
    assert.equal(
      displayName({
        ...base(),
        member: { nick: "", user: { id: "1", username: "", global_name: "" } },
      }),
      "you",
    );
    assert.equal(displayName(anonymous()), "you");
  });
});

describe("buttonsMessage", () => {
  it("draws the d-pad's directions as arrows, under a heading", () => {
    const m = buttonsMessage([4, 5, 6, 7, 4, 6], EXPIRES);
    assert.ok(m.content?.includes("press on the d-pad:\n# ↑ → ↓ ← ↑ ↓\n"), m.content);
    assert.ok(!m.content?.includes("Xbox"), m.content);
    assert.ok(m.content?.includes("<t:1765200123:t>"), m.content);
    assert.deepEqual(m.components, []);
  });

  it("says d-pad only when every button is a direction", () => {
    const m = buttonsMessage([0, 4], EXPIRES);
    assert.ok(m.content?.includes("page 2) and press:\n# △ ↑\n"), m.content);
  });

  it("marks a button it doesn't know", () => {
    const m = buttonsMessage([0, 99], EXPIRES);
    assert.ok(m.content?.includes("# △ ?"), m.content);
  });
});

describe("unlinkMessage", () => {
  it("says so when there are no hunters, with no menu", () => {
    assert.deepEqual(unlinkMessage([]), {
      content: "You have no linked hunters.",
      components: [],
    });
  });

  it("lists each hunter with its name and linked date", () => {
    const m = unlinkMessage([
      { id: "h1", name: "Ace", linkedAt: Date.UTC(2026, 0, 2) },
      { id: "h2", name: "", linkedAt: Date.UTC(2025, 11, 31) },
    ]);
    const row = m.components?.[0];
    assert.equal(row?.type, 1);
    const menu = row?.components[0];
    assert.equal(menu?.type, 3);
    assert.equal(menu?.type === 3 && menu.custom_id, "unlink:pick");
    assert.deepEqual(menu?.type === 3 && menu.options, [
      { label: "Ace · linked 2026-01-02", value: "h1" },
      { label: "Unnamed hunter · linked 2025-12-31", value: "h2" },
    ]);
  });

  it("offers at most 25 options", () => {
    const hunters = Array.from({ length: 30 }, (_, i) => ({
      id: `h${i}`,
      name: `Hunter ${i}`,
      linkedAt: 0,
    }));
    const menu = unlinkMessage(hunters).components?.[0]?.components[0];
    assert.equal(menu?.type === 3 && menu.options.length, 25);
  });
});

describe("linkInteraction", () => {
  it("leaves other interactions alone", async () => {
    for (const other of [
      command("monster"),
      press("mt:1:card"),
      press("link:other"),
      press("unlink:other"),
    ]) {
      const { seen, fetcher } = world();
      assert.equal(await linkInteraction(other, env(), () => {}, fetcher), undefined);
      assert.equal(seen.length, 0);
    }
  });

  it("says linking isn't set up without ADHOC_API_SECRET, and calls no one", async () => {
    const { seen, fetcher } = world();
    const r = await linkInteraction(command("link"), {}, () => {}, fetcher);
    assert.deepEqual(r, {
      type: ResponseType.ChannelMessage,
      data: {
        content: "Linking isn't set up yet.",
        flags: EPHEMERAL,
        allowed_mentions: { parse: [] },
      },
    });
    assert.equal(seen.length, 0);
  });

  it("says so when it can't tell who is asking", async () => {
    const r = await linkInteraction(anonymous(), env(), () => {}, world().fetcher);
    assert.equal((r as { data: { content: string } }).data.content, "I can't tell who you are.");
  });

  it("holds back a user the limiter refuses, without calling anyone", async () => {
    const { seen, fetcher } = world();
    const r = await linkInteraction(
      command("link"),
      env({ LINK_LIMITER: { limit: async () => ({ success: false }) } }),
      () => {},
      fetcher,
    );
    assert.deepEqual(r, {
      type: ResponseType.ChannelMessage,
      data: {
        content: "That's a lot at once. Try again in a minute.",
        flags: EPHEMERAL,
        allowed_mentions: { parse: [] },
      },
    });
    assert.equal(seen.length, 0);
  });

  it("goes on when the limiter allows, and when there is none", async () => {
    for (const limiter of [undefined, { limit: async () => ({ success: true }) }]) {
      const { seen, fetcher } = world();
      const ctx = work();
      const r = await linkInteraction(
        command("link"),
        env(limiter ? { LINK_LIMITER: limiter } : {}),
        ctx.waitUntil,
        fetcher,
      );
      assert.deepEqual(r, {
        type: ResponseType.DeferredChannelMessage,
        data: { flags: EPHEMERAL },
      });
      await ctx.done();
      assert.equal(posts(seen, "/link").length, 1);
    }
  });

  it("defers /link and the button, then posts and edits in the buttons", async () => {
    for (const linking of [command("link"), press("link:start")]) {
      const { seen, fetcher } = world({
        link: () => Response.json({ buttons: [0, 1], expiresAt: EXPIRES }),
      });
      const ctx = work();
      const r = await linkInteraction(linking, env(), ctx.waitUntil, fetcher);
      assert.deepEqual(r, {
        type: ResponseType.DeferredChannelMessage,
        data: { flags: EPHEMERAL },
      });
      await ctx.done();

      const [posted] = posts(seen, "/link");
      assert.equal(posted!.url, `${API}/link`);
      assert.deepEqual(fields(posted!), { discordId: "42", discordName: "hunter", token: "tok" });
      await assertSigned(posted!, "/link");

      const body = edited(seen);
      assert.equal(body.content, buttonsMessage([0, 1], EXPIRES).content);
      assert.deepEqual(body.components, []);
      assert.deepEqual(body.allowed_mentions, { parse: [] });
      assert.equal(
        patches(seen)[0]!.url,
        "https://discord.com/api/v10/webhooks/app/tok/messages/@original",
      );
    }
  });

  for (const [why, answer] of [
    ["a refusal", () => new Response("", { status: 500 })],
    [
      "a fetch that throws",
      () => {
        throw new Error("refused");
      },
    ],
  ] as const) {
    it(`edits in the server-isn't-answering message after ${why}`, async () => {
      const { seen, fetcher } = world({ link: answer });
      const ctx = work();
      const r = await linkInteraction(command("link"), env(), ctx.waitUntil, fetcher);
      assert.equal(r?.type, ResponseType.DeferredChannelMessage);
      await ctx.done();
      assert.equal(
        edited(seen).content,
        "Whetstone's server isn't answering. Try again in a minute.",
      );
    });
  }

  it("edits in a busy message when the server has no room (503)", async () => {
    const { seen, fetcher } = world({ link: () => new Response("", { status: 503 }) });
    const ctx = work();
    await linkInteraction(command("link"), env(), ctx.waitUntil, fetcher);
    await ctx.done();
    assert.equal(
      edited(seen).content,
      "Too many hunters are linking right now. Try again in a few minutes.",
    );
  });

  it("doesn't reject when Discord refuses the edit", async () => {
    const { seen, fetcher } = world({
      link: () => Response.json({ buttons: [0], expiresAt: EXPIRES }),
      edit: () => new Response("", { status: 500 }),
    });
    const ctx = work();
    const r = await linkInteraction(command("link"), env(), ctx.waitUntil, fetcher);
    assert.equal(r?.type, ResponseType.DeferredChannelMessage);
    await assert.doesNotReject(ctx.done());
    assert.equal(patches(seen).length, 1);
  });

  it("defers /unlink, then lists the caller's hunters", async () => {
    const hunters = [{ id: "h1", name: "Ace", linkedAt: Date.UTC(2026, 0, 2) }];
    const { seen, fetcher } = world({ hunters: () => Response.json({ hunters }) });
    const ctx = work();
    const r = await linkInteraction(command("unlink"), env(), ctx.waitUntil, fetcher);
    assert.deepEqual(r, {
      type: ResponseType.DeferredChannelMessage,
      data: { flags: EPHEMERAL },
    });
    await ctx.done();
    const [posted] = posts(seen, "/hunters");
    assert.deepEqual(fields(posted!), { discordId: "42" });
    await assertSigned(posted!, "/hunters");
    assert.deepEqual(edited(seen), {
      ...unlinkMessage(hunters),
      allowed_mentions: { parse: [] },
    });
  });

  it("defers /unlink even with no hunters to list", async () => {
    const { seen, fetcher } = world({ hunters: () => Response.json({ hunters: [] }) });
    const ctx = work();
    const r = await linkInteraction(command("unlink"), env(), ctx.waitUntil, fetcher);
    assert.deepEqual(r, {
      type: ResponseType.DeferredChannelMessage,
      data: { flags: EPHEMERAL },
    });
    await ctx.done();
    assert.deepEqual(edited(seen), {
      content: "You have no linked hunters.",
      components: [],
      allowed_mentions: { parse: [] },
    });
  });

  for (const [removed, content] of [
    [true, "Unlinked."],
    [false, "That hunter isn't linked to you any more."],
  ] as const) {
    it(`unlinks the picked hunter (removed: ${removed})`, async () => {
      const { seen, fetcher } = world({ unlink: () => Response.json({ removed }) });
      const ctx = work();
      const r = await linkInteraction(press("unlink:pick", ["h1"]), env(), ctx.waitUntil, fetcher);
      assert.deepEqual(r, { type: ResponseType.DeferredUpdateMessage });
      await ctx.done();
      const [posted] = posts(seen, "/unlink");
      assert.deepEqual(fields(posted!), { discordId: "42", hunterId: "h1" });
      await assertSigned(posted!, "/unlink");
      assert.deepEqual(edited(seen), {
        content,
        components: [],
        allowed_mentions: { parse: [] },
      });
    });
  }

  it("sends an empty hunter id when a pick carries no value", async () => {
    const { seen, fetcher } = world({ unlink: () => Response.json({ removed: true }) });
    const ctx = work();
    await linkInteraction(press("unlink:pick"), env(), ctx.waitUntil, fetcher);
    await ctx.done();
    assert.deepEqual(fields(posts(seen, "/unlink")[0]!), { discordId: "42", hunterId: "" });
  });
});
