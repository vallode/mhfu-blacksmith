/** /mark: the caller's marks from the ad hoc server, and the one their hunters show. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COMMANDS } from "../src/commands.js";
import { EPHEMERAL, InteractionType, ResponseType, type Interaction } from "../src/discord.js";
import type { LinkEnv } from "../src/link.js";
import { MARKS, markInteraction, markMessage, NO_MARK, PLAYTESTER_ROLE } from "../src/marks.js";
import { context } from "./helpers.js";

const env = (extra: Partial<LinkEnv> = {}): LinkEnv => ({ ADHOC_API_SECRET: "s3cret", ...extra });

const command = (show?: string): Interaction => ({
  id: "1",
  application_id: "app",
  type: InteractionType.ApplicationCommand,
  token: "tok",
  data: { name: "mark", options: show ? [{ name: "show", type: 3, value: show }] : [] },
  member: { user: { id: "42", username: "hunter" } },
});

type Answer = { linked: boolean; marks: number[]; shown: number; changed?: boolean };

/** /mark against a server that answers /marks with `answer`. */
async function run(
  interaction: Interaction,
  answer: ((body: { show?: number }) => Answer) | "down",
  e: LinkEnv = env(),
) {
  const sent: unknown[] = [];
  let edited = "";
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/marks")) {
      if (answer === "down") return new Response(null, { status: 502 });
      const body = JSON.parse(String(init?.body)) as { show?: number };
      sent.push(body);
      return Response.json(answer(body));
    }
    edited = (JSON.parse(String(init?.body)) as { content: string }).content;
    return new Response(null, { status: 200 });
  }) as typeof fetch;
  const ctx = context();
  const res = await markInteraction(interaction, e, ctx.waitUntil, fetcher);
  await ctx.done();
  return { res, sent, edited };
}

describe("/mark", () => {
  it("is a command whose choices are every mark and none", () => {
    const c = COMMANDS.find((x) => x.name === "mark");
    assert.ok(c && "options" in c);
    const values = c.options[0]!.choices!.map((ch) => ch.value);
    assert.deepEqual(values, [...MARKS.map((m) => String(m.id)), NO_MARK]);
  });

  it("answers nothing but its own command", async () => {
    assert.equal((await run({ ...command(), data: { name: "link" } }, "down")).res, undefined);
    const button = { ...command(), type: InteractionType.MessageComponent };
    assert.equal((await run(button, "down")).res, undefined);
  });

  it("says so when it isn't set up, can't tell who asks, or past the limit", async () => {
    const off = await run(command(), "down", env({ ADHOC_API_SECRET: undefined }));
    assert.match(JSON.stringify(off.res), /aren't set up/);
    const { member: _m, ...anon } = command();
    assert.match(JSON.stringify((await run(anon, "down")).res), /who you are/);
    const limited = env({ LINK_LIMITER: { limit: async () => ({ success: false }) } });
    const busy = await run(command("1"), "down", limited);
    assert.match(JSON.stringify(busy.res), /a lot at once/);
    assert.deepEqual(busy.sent, []);
  });

  it("refuses a value that isn't a mark without asking the server", async () => {
    for (const value of ["x", "1.5", "-1", "256"]) {
      const { res, sent } = await run(command(value), "down");
      assert.match(JSON.stringify(res), /isn't a mark/, value);
      assert.deepEqual(sent, []);
    }
  });

  it("lists the caller's marks, only to them", async () => {
    const { res, sent, edited } = await run(command(), () => ({
      linked: true,
      marks: [1],
      shown: 1,
    }));
    assert.deepEqual(res, {
      type: ResponseType.DeferredChannelMessage,
      data: { flags: EPHEMERAL },
    });
    assert.deepEqual(sent, [{ discordId: "42" }]);
    assert.match(edited, /\*\*Early Tester\*\*: played Whetstone .* \(shown\)/);
    assert.match(edited, /show:/);
  });

  it("shows a mark, or none", async () => {
    const shown = await run(command("1"), (b) => ({
      linked: true,
      marks: [1],
      shown: b.show!,
      changed: true,
    }));
    assert.deepEqual(shown.sent, [{ discordId: "42", show: 1 }]);
    assert.match(shown.edited, /Your hunters show \*\*Early Tester\*\*/);
    const none = await run(command(NO_MARK), () => ({
      linked: true,
      marks: [1],
      shown: 0,
      changed: true,
    }));
    assert.deepEqual(none.sent, [{ discordId: "42", show: 0 }]);
    assert.match(none.edited, /weapon icon/);
  });

  it("tells the server who has the Playtester role, and only them", async () => {
    const answer = () => ({ linked: true, marks: [1], shown: 1 });
    const withRoles = (roles: string[], show?: string): Interaction => {
      const c = command(show);
      return { ...c, member: { ...c.member!, roles } };
    };
    const tester = await run(withRoles(["7", PLAYTESTER_ROLE]), answer);
    assert.deepEqual(tester.sent, [{ discordId: "42", playtester: true }]);
    const picks = await run(withRoles([PLAYTESTER_ROLE], "1"), answer);
    assert.deepEqual(picks.sent, [{ discordId: "42", show: 1, playtester: true }]);
    assert.deepEqual((await run(withRoles(["7"]), answer)).sent, [{ discordId: "42" }]);
  });

  it("a server that isn't answering is said so", async () => {
    assert.match((await run(command(), "down")).edited, /isn't answering/);
  });
});

describe("markMessage", () => {
  it("no marks: link a hunter first if none is linked", () => {
    assert.match(markMessage({ linked: false, marks: [], shown: 0 }), /\/link/);
    assert.equal(markMessage({ linked: true, marks: [], shown: 0 }), "You have no marks yet.");
  });

  it("a mark the caller doesn't have", () => {
    assert.match(
      markMessage({ linked: true, marks: [1], shown: 1, changed: false }, 1),
      /don't have the Early Tester mark/,
    );
  });

  it("marks kept with no linked hunter say to link one to show them", () => {
    assert.match(markMessage({ linked: false, marks: [1], shown: 1 }), /Link a hunter/);
    assert.match(markMessage({ linked: false, marks: [1], shown: 1, changed: true }, 1), /Link/);
  });

  it("none shown, and a mark the bot doesn't know by name yet", () => {
    assert.match(markMessage({ linked: true, marks: [1], shown: 0 }), /None shows/);
    assert.match(markMessage({ linked: true, marks: [9], shown: 9 }), /\*\*Mark 9\*\* \(shown\)/);
  });
});
