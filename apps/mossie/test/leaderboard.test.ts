/**
 * /leaderboard, /stats and the name button: the signed calls to the ad hoc
 * server's boards API and the messages they turn into.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EPHEMERAL, InteractionType, ResponseType, type Interaction } from "../src/discord.js";
import {
  boardInteraction,
  boardMessage,
  duration,
  formatValue,
  statsMessage,
  type Board,
  type Summary,
} from "../src/leaderboard.js";
import { signature, type LinkEnv } from "../src/link.js";

const SECRET = "s3cret";
const env = (extra: Partial<LinkEnv> = {}): LinkEnv => ({ ADHOC_API_SECRET: SECRET, ...extra });

const command = (name: string, options: Record<string, string> = {}): Interaction => ({
  id: "1",
  application_id: "app",
  type: InteractionType.ApplicationCommand,
  token: "tok",
  data: {
    name,
    options: Object.entries(options).map(([n, value]) => ({ name: n, type: 3, value })),
  },
  member: { user: { id: "42", username: "hunter" } },
});
const press = (customId: string): Interaction => ({
  ...command("x"),
  type: InteractionType.MessageComponent,
  data: { custom_id: customId, component_type: 2 },
});

const zero: Summary = {
  playtime: 0,
  hall: 0,
  village: 0,
  sessions: 0,
  days: 0,
  partners: 0,
  hunts: 0,
  monsters: 0,
  reportedHunts: 0,
  reportedMonsters: 0,
};

function board(overrides: Partial<Board> = {}): Board {
  return {
    stat: "playtime",
    period: "week",
    hunters: 3,
    top: [
      { rank: 1, value: 7200, name: "Alpha", discordId: "7" },
      { rank: 2, value: 3600 },
    ],
    you: [{ name: "Mine", rank: 2, value: 3600 }],
    public: false,
    ...overrides,
  };
}

interface Seen {
  url: string;
  method: string;
  body: string;
  headers: Headers;
}

/** The ad hoc server and Discord as fetch sees them; `answers` by server path. */
function world(answers: Record<string, (body: string) => Response> = {}) {
  const seen: Seen[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seen.push({
      url,
      method: (init?.method ?? "GET").toUpperCase(),
      body: String(init?.body ?? ""),
      headers: new Headers(init?.headers),
    });
    if (url.startsWith("https://discord.com/")) return Response.json({});
    const answer = answers[new URL(url).pathname];
    if (!answer) throw new Error(`unexpected ${url}`);
    return answer(String(init?.body ?? ""));
  }) as typeof fetch;
  return { seen, fetcher };
}

function work() {
  const pending: Promise<unknown>[] = [];
  return {
    waitUntil: (p: Promise<unknown>) => void pending.push(p),
    done: async () => void (await Promise.all(pending)),
  };
}

const server = (seen: Seen[]) => seen.filter((s) => !s.url.startsWith("https://discord.com/"));
const discord = (seen: Seen[]) => seen.filter((s) => s.url.startsWith("https://discord.com/"));

async function run(
  interaction: Interaction,
  answers: Record<string, (body: string) => Response>,
  e = env(),
) {
  const { seen, fetcher } = world(answers);
  const w = work();
  const response = await boardInteraction(interaction, e, w.waitUntil, fetcher);
  await w.done();
  return { response, seen };
}

describe("duration and formatValue", () => {
  it("shows minutes, hours, or both", () => {
    assert.equal(duration(59), "0 min");
    assert.equal(duration(60 * 45), "45 min");
    assert.equal(duration(3600 * 2), "2 h");
    assert.equal(duration(3600 * 2 + 60 * 5), "2 h 5 min");
  });
  it("times as durations, counts as numbers", () => {
    assert.equal(formatValue("hall", 3600), "1 h");
    assert.equal(formatValue("hunts", 1234), "1,234");
  });
});

describe("boardMessage", () => {
  it("names hunters with their account, and hides those who hid theirs", () => {
    const m = boardMessage(board());
    assert.match(m.content!, /^\*\*Time online\*\* · last 7 days/);
    assert.match(m.content!, /1\. \*\*Alpha\*\* \(<@7>\) · 2 h/);
    assert.match(m.content!, /2\. \*Hidden hunter\* · 1 h/);
    assert.match(m.content!, /Hidden hunters chose to keep their place/);
    assert.doesNotMatch(m.content!, /Mine/); // a hidden caller isn't named in the channel
    assert.deepEqual(m.allowed_mentions, { parse: [] });
  });
  it("adds a public caller's own place, and its rank or absence", () => {
    assert.match(boardMessage(board({ public: true })).content!, /\*\*Mine\*\* is #2 with 1 h/);
    const off = boardMessage(
      board({ public: true, you: [{ name: "Mine", rank: null, value: 0 }] }),
    );
    assert.match(off.content!, /\*\*Mine\*\* isn't on this board yet/);
  });
  it("says hunts count once checked, and when the board is empty", () => {
    const hunts = boardMessage(board({ stat: "hunts" })).content!;
    assert.match(hunts, /in a Gathering Hall with others/);
    assert.match(hunts, /linked party member/);
    assert.match(hunts, /Solo hunts don't count/);
    assert.doesNotMatch(boardMessage(board()).content!, /Solo hunts/);
    const empty = boardMessage(board({ top: [], you: [] }));
    assert.match(empty.content!, /Nobody yet/);
    assert.doesNotMatch(empty.content!, /Hidden hunters/);
  });
  it("escapes markdown in names", () => {
    const m = boardMessage(
      board({ top: [{ rank: 1, value: 60, name: "*bold*", discordId: "7" }] }),
    );
    assert.match(m.content!, /\\\*bold\\\*/);
  });
});

describe("statsMessage", () => {
  const hunters = [
    {
      name: "Alpha",
      week: { ...zero, playtime: 3600 },
      all: { ...zero, playtime: 7200, hunts: 2, reportedHunts: 5 },
    },
  ];
  it("your own: the numbers and a button to show your name, or to hide it", () => {
    const hidden = statsMessage({ public: false, hunters }, true, "42");
    assert.match(hidden.content!, /### Alpha/);
    assert.match(hidden.content!, /Online: 1 h · 2 h/);
    assert.match(hidden.content!, /Hunts cleared: 0 · 2 \(reported: 0 · 5\)/);
    assert.match(hidden.content!, /hidden hunter, and only you see your \/stats/);
    const button = hidden.components![0]!.components[0]!;
    assert.equal("label" in button && button.label, "Show my name on leaderboards");
    const shown = statsMessage({ public: true, hunters }, true, "42");
    assert.match(shown.content!, /anyone can see your \/stats/);
    const hide = shown.components![0]!.components[0]!;
    assert.equal("label" in hide && hide.label, "Hide my name on leaderboards");
  });
  it("someone else's: no button; hidden or with no hunters, says so", () => {
    assert.deepEqual(statsMessage({ public: true, hunters }, false, "7").components, []);
    assert.match(statsMessage({ hidden: true }, false, "7").content!, /<@7> keeps their stats/);
    assert.match(
      statsMessage({ public: true, hunters: [] }, false, "7").content!,
      /<@7> has no linked/,
    );
    assert.match(
      statsMessage({ public: false, hunters: [] }, true, "42").content!,
      /You have no linked/,
    );
  });
});

describe("boardInteraction", () => {
  it("leaves other interactions alone", async () => {
    const { response, seen } = await run(command("monster"), {});
    assert.equal(response, undefined);
    assert.equal(seen.length, 0);
    assert.equal((await run(press("link:start"), {})).response, undefined);
  });

  it("without the secret, a user, or past the limit, says so and calls nobody", async () => {
    const off = await run(command("leaderboard", { stat: "playtime" }), {}, {});
    assert.match((off.response as { data: { content: string } }).data.content, /set up/);
    const { member: _m, ...anonymous } = command("stats");
    const who = await run(anonymous, {});
    assert.match((who.response as { data: { content: string } }).data.content, /who you are/);
    const limited = await run(
      command("stats"),
      {},
      env({
        LINK_LIMITER: { limit: async () => ({ success: false }) },
      }),
    );
    assert.match((limited.response as { data: { content: string } }).data.content, /a lot at once/);
    for (const r of [off, who, limited]) assert.equal(r.seen.length, 0);
  });

  it("an unknown stat or period is refused", async () => {
    const asked: Record<string, string>[] = [
      { stat: "gold" },
      { stat: "playtime", period: "year" },
    ];
    for (const options of asked) {
      const { response, seen } = await run(command("leaderboard", options), {});
      assert.equal((response as { data: { flags: number } }).data.flags, EPHEMERAL);
      assert.equal(seen.length, 0);
    }
  });

  it("/leaderboard: a signed call, the board in the channel, and the hidden caller's place to them", async () => {
    const { response, seen } = await run(
      command("leaderboard", { stat: "hall", period: "month" }),
      {
        "/leaderboard": () => Response.json(board({ stat: "hall", period: "month" })),
      },
    );
    assert.deepEqual(response, { type: ResponseType.DeferredChannelMessage });
    const [call] = server(seen);
    assert.deepEqual(JSON.parse(call!.body), { discordId: "42", stat: "hall", period: "month" });
    const header = call!.headers.get("x-link-signature")!;
    const t = Number(/^t=(\d+)/.exec(header)![1]);
    assert.equal(header, await signature(SECRET, t, "POST", "/leaderboard", call!.body));
    const [edit, follow] = discord(seen);
    assert.equal(edit!.method, "PATCH");
    assert.match(JSON.parse(edit!.body).content, /Time in Gathering Halls/);
    assert.equal(follow!.method, "POST");
    const followed = JSON.parse(follow!.body);
    assert.equal(followed.flags, EPHEMERAL);
    assert.match(followed.content, /\*\*Mine\*\* is #2/);
  });

  it("/leaderboard: no second message for a public caller or one with no hunters; a week by default", async () => {
    for (const b of [board({ public: true }), board({ you: [] })]) {
      const { seen } = await run(command("leaderboard", { stat: "playtime" }), {
        "/leaderboard": () => Response.json(b),
      });
      assert.equal(JSON.parse(server(seen)[0]!.body).period, "week");
      assert.deepEqual(
        discord(seen).map((s) => s.method),
        ["PATCH"],
      );
    }
  });

  it("the server down: the reply says so", async () => {
    const { seen } = await run(command("leaderboard", { stat: "playtime" }), {
      "/leaderboard": () => new Response("", { status: 500 }),
    });
    assert.match(JSON.parse(discord(seen)[0]!.body).content, /isn't answering/);
    assert.equal(discord(seen).length, 1);
  });

  it("/stats: yours only to you; someone else's in the channel", async () => {
    const answers = { "/stats": () => Response.json({ public: false, hunters: [] }) };
    const own = await run(command("stats"), answers);
    assert.deepEqual(own.response, {
      type: ResponseType.DeferredChannelMessage,
      data: { flags: EPHEMERAL },
    });
    assert.deepEqual(JSON.parse(server(own.seen)[0]!.body), { discordId: "42", target: "42" });
    const other = await run(command("stats", { user: "7" }), {
      "/stats": () => Response.json({ hidden: true }),
    });
    assert.deepEqual(other.response, { type: ResponseType.DeferredChannelMessage, data: {} });
    assert.deepEqual(JSON.parse(server(other.seen)[0]!.body), { discordId: "42", target: "7" });
    assert.match(JSON.parse(discord(other.seen)[0]!.body).content, /keeps their stats/);
  });

  it("the name button sets the flag, then redraws your stats", async () => {
    for (const [id, shown] of [
      ["stats:public:on", true],
      ["stats:public:off", false],
    ] as const) {
      const { response, seen } = await run(press(id), {
        "/stats/public": () => Response.json({ public: shown }),
        "/stats": () => Response.json({ public: shown, hunters: [] }),
      });
      assert.deepEqual(response, { type: ResponseType.DeferredUpdateMessage });
      const calls = server(seen);
      assert.deepEqual(
        calls.map((c) => [new URL(c.url).pathname, JSON.parse(c.body)]),
        [
          ["/stats/public", { discordId: "42", public: shown }],
          ["/stats", { discordId: "42" }],
        ],
      );
      assert.equal(discord(seen).length, 1);
    }
  });
});
