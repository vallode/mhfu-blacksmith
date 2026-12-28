/** /ping: the caller's linked hunters' round trips, as the ad hoc server measures them. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COMMANDS } from "../src/commands.js";
import { EPHEMERAL, InteractionType, ResponseType, type Interaction } from "../src/discord.js";
import type { LinkEnv } from "../src/link.js";
import { ms, pingInteraction, pingMessage, type PingAnswer } from "../src/ping.js";
import { context } from "./helpers.js";

const env = (extra: Partial<LinkEnv> = {}): LinkEnv => ({ ADHOC_API_SECRET: "s3cret", ...extra });

const command = (): Interaction => ({
  id: "1",
  application_id: "app",
  type: InteractionType.ApplicationCommand,
  token: "tok",
  data: { name: "ping" },
  member: { user: { id: "42", username: "hunter" } },
});

/** /ping against a server that answers /ping with `answer`. */
async function run(interaction: Interaction, answer: PingAnswer | "down", e: LinkEnv = env()) {
  const sent: unknown[] = [];
  let edited = "";
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/ping")) {
      if (answer === "down") return new Response(null, { status: 502 });
      sent.push(JSON.parse(String(init?.body)));
      return Response.json(answer);
    }
    edited = (JSON.parse(String(init?.body)) as { content: string }).content;
    return new Response(null, { status: 200 });
  }) as typeof fetch;
  const ctx = context();
  const res = await pingInteraction(interaction, e, ctx.waitUntil, fetcher);
  await ctx.done();
  return { res, sent, edited };
}

const ALICE = {
  name: "Alice",
  village: true,
  ms: 172.4,
  jitterMs: 8.8,
  lowMs: 165.3,
  resent: 0.0042,
};

describe("/ping", () => {
  it("is a command", () => {
    assert.ok(COMMANDS.some((c) => c.name === "ping"));
  });

  it("answers nothing but its own command", async () => {
    assert.equal((await run({ ...command(), data: { name: "mark" } }, "down")).res, undefined);
    const button = { ...command(), type: InteractionType.MessageComponent };
    assert.equal((await run(button, "down")).res, undefined);
  });

  it("says so when it isn't set up, without asking the server", async () => {
    const { res, sent } = await run(command(), { linked: true, hunters: [] }, {});
    assert.equal(res?.type, ResponseType.ChannelMessage);
    assert.match(JSON.stringify(res), /isn't set up/);
    assert.equal(sent.length, 0);
  });

  it("can't tell who an interaction with no user is", async () => {
    const { member: _, ...noUser } = command();
    const { res, sent } = await run(noUser, { linked: true, hunters: [] });
    assert.match(JSON.stringify(res), /can't tell who you are/);
    assert.equal(sent.length, 0);
  });

  it("holds back a caller over the limit", async () => {
    const LINK_LIMITER = { limit: async () => ({ success: false }) };
    const { res, sent } = await run(
      command(),
      { linked: true, hunters: [] },
      env({ LINK_LIMITER }),
    );
    assert.match(JSON.stringify(res), /a lot at once/);
    assert.equal(sent.length, 0);
  });

  it("defers only to the caller, asks for their account, and edits in the answer", async () => {
    const LINK_LIMITER = { limit: async () => ({ success: true }) };
    const { res, sent, edited } = await run(
      command(),
      { linked: true, hunters: [ALICE] },
      env({ LINK_LIMITER }),
    );
    assert.deepEqual(res, {
      type: ResponseType.DeferredChannelMessage,
      data: { flags: EPHEMERAL },
    });
    assert.deepEqual(sent, [{ discordId: "42" }]);
    assert.match(edited, /\*\*Alice\*\* \(Pokke Village\): \*\*165 ms\*\* round trip/);
  });

  it("says the server isn't answering when it isn't", async () => {
    const { edited } = await run(command(), "down");
    assert.match(edited, /isn't answering/);
  });
});

describe("pingMessage", () => {
  it("asks an unlinked caller to link first", () => {
    assert.match(pingMessage({ linked: false, hunters: [] }), /`\/link` first/);
  });

  it("asks a linked caller with no hunter online to go online", () => {
    assert.match(
      pingMessage({ linked: true, hunters: [] }),
      /None of your linked hunters is online/,
    );
  });

  it("gives each online hunter's lowest round trip, confirmation time, variation and resends, and where it is", () => {
    const text = pingMessage({
      linked: true,
      hunters: [
        ALICE,
        { ...ALICE, name: "Bob", village: false, hall: 4, ms: 9.04, lowMs: 8.5, resent: 0 },
      ],
    });
    assert.equal(
      text,
      "**Alice** (Pokke Village): **165 ms** round trip (confirmed in 172 ms on average, varies by ±8.8 ms, 0.4% of packets sent again).\n" +
        "**Bob** (Gathering Hall 4): **8.5 ms** round trip (confirmed in 9 ms on average, varies by ±8.8 ms, 0% of packets sent again).\n" +
        "From Whetstone's server to your PPSSPP and back, the lowest of the last few minutes. Your system may confirm packets later than that; the game doesn't wait for it.",
    );
  });

  it("names the Training School", () => {
    const hunters = [{ name: "Alice", village: false, training: true, ms: 50 }];
    assert.match(pingMessage({ linked: true, hunters }), /^\*\*Alice\*\* \(Training School\): /);
  });

  it("leaves out the details the server didn't send, and a place it isn't in", () => {
    assert.equal(
      pingMessage({ linked: true, hunters: [{ name: "Alice", village: false, ms: 50 }] }),
      "**Alice**: **50 ms** round trip.\nFrom Whetstone's server to your PPSSPP and back, as the server measures it.",
    );
  });

  it("says a hunter online wasn't measured, with no footer when none was", () => {
    assert.equal(
      pingMessage({ linked: true, hunters: [{ name: "", village: true }] }),
      "**Your hunter** (Pokke Village) is online, but the server couldn't measure it just now.",
    );
  });

  it("shows whole milliseconds from 10 up, one decimal below", () => {
    assert.equal(ms(165.6), "166 ms");
    assert.equal(ms(10), "10 ms");
    assert.equal(ms(9.96), "10 ms");
    assert.equal(ms(3.25), "3.3 ms");
  });
});
