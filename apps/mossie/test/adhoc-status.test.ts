import assert from "node:assert/strict";
import { test } from "node:test";
import { onlineCardPath, parseOnlineCardPath } from "blacksmith/src/lib/online-card.js";
import {
  cardOf,
  channelName,
  fetchCounts,
  nameChannel,
  postStatus,
  questLines,
  statusMessage,
  statusReply,
  StatusMessage,
  updateStatus,
  type Counts,
  type StatusNamespace,
} from "../src/adhoc-status.js";
import {
  COMPONENTS_V2,
  ComponentType,
  EPHEMERAL,
  InteractionType,
  ResponseType,
  type ComponentMessage,
} from "../src/discord.js";
import { linkButtonRow } from "../src/link.js";
import { call, context, interaction } from "./helpers.js";

const counts: Counts = { hunters: 3, village: 1, halls: [{ hall: 1, hunters: 2 }] };

/** What a server that says enough for the card answers. */
const full: Counts = {
  ...{ hunters: 9, village: 1, training: 0, pingMs: 53 },
  halls: [
    { hall: 12, hunters: 4, out: [{ hunters: 3, minutes: 8, quest: "Kirin", monster: 26 }] },
    { hall: 2, hunters: 2, out: [], lastRank: 3, languages: [2, 99, 1, 9] },
  ],
  hours: Array.from({ length: 24 }, (_, i) => i),
};
const source = { url: "http://x/status", site: "https://site" };

/** All a message says, a line per text. */
const said = (m: ComponentMessage) =>
  m.components
    .flatMap((c) => (c.type === ComponentType.Container ? c.components : [c]))
    .flatMap((c) => (c.type === ComponentType.TextDisplay ? [c.content] : []))
    .join("\n");

/** A Discord channel and the status server, as `fetch` sees them. */
function world(answers: { edit?: number; post?: number; status?: unknown } = {}) {
  const sent: string[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/status")) return Response.json(answers.status ?? counts);
    sent.push(`${init?.method} ${url.replace("https://discord.com/api/v10", "")}`);
    const code = init?.method === "PATCH" ? (answers.edit ?? 200) : (answers.post ?? 200);
    return Response.json({ id: "99" }, { status: code });
  }) as typeof fetch;
  return { sent, fetcher };
}

function store(): StatusNamespace {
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

const post = (s: StatusNamespace) => ({
  channel: "7",
  token: "t",
  store: s,
});

test("the status is posted once, then edited", async () => {
  const { sent, fetcher } = world();
  const s = store();
  await postStatus(post(s), counts, fetcher);
  await postStatus(post(s), counts, fetcher);
  assert.deepEqual(sent, ["POST /channels/7/messages", "PATCH /channels/7/messages/99"]);
});

test("the status reply links when linking is set up", async () => {
  const linked = await statusReply(source, world().fetcher, true);
  assert.deepEqual(linked.components.at(-1), linkButtonRow);
  const button = linkButtonRow.components[0];
  assert.equal(button?.type === ComponentType.Button && button.custom_id, "link:start");
  const plain = await statusReply(source, world().fetcher);
  assert.ok(!plain.components.some((c) => c.type === ComponentType.ActionRow));
});

test("the status message links when linking is set up", async () => {
  for (const [linkButton, expected] of [
    [true, true],
    [false, false],
    [undefined, false],
  ] as const) {
    const bodies: string[] = [];
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/status")) return Response.json(counts);
      bodies.push(String(init?.body));
      return Response.json({ id: "99" });
    }) as typeof fetch;
    await postStatus({ ...post(store()), linkButton }, counts, fetcher);
    const { components } = JSON.parse(bodies[0]!) as ComponentMessage;
    assert.equal(
      components.some((c) => c.type === ComponentType.ActionRow),
      expected,
    );
  }
});

test("a deleted status is posted again; another refusal is not", async () => {
  const s = store();
  await postStatus(post(s), counts, world().fetcher);
  const gone = world({ edit: 404 });
  await postStatus(post(s), counts, gone.fetcher);
  assert.deepEqual(gone.sent, ["PATCH /channels/7/messages/99", "POST /channels/7/messages"]);
  const limited = world({ edit: 429 });
  await assert.rejects(postStatus(post(s), counts, limited.fetcher), /429/);
  assert.deepEqual(limited.sent, ["PATCH /channels/7/messages/99"]);
  await assert.rejects(postStatus(post(store()), counts, world({ post: 403 }).fetcher), /403/);
});

/** Discord taking renames: the names sent, answered with `status`. */
function renames(status = 200) {
  const names: string[] = [];
  const fetcher = (async (_url: unknown, init?: RequestInit) => {
    names.push(JSON.parse(String(init?.body)).name);
    return Response.json({}, { status });
  }) as typeof fetch;
  return { names, fetcher };
}
const MINUTE = 60_000;
const START = 1_000 * MINUTE;

test("the channel is named after the count, only when it changes, 5 minutes apart", async () => {
  const s = store();
  const { names, fetcher } = renames();
  const at = (minute: number, hunters: number) =>
    nameChannel(post(s), { ...counts, hunters }, fetcher, START + minute * MINUTE);
  await at(0, 5);
  await at(1, 6); // too soon
  assert.deepEqual(names, ["online-5"]);
  await at(5, 7);
  await at(20, 7); // the same
  assert.deepEqual(names, ["online-5", "online-7"]);
  await at(21, 0);
  assert.equal(names.at(-1), "online-0");
  assert.equal(channelName(undefined), "offline");
});

test("a refused rename is tried again 5 minutes later", async () => {
  const s = store();
  const refused = renames(429);
  await assert.rejects(nameChannel(post(s), counts, refused.fetcher, START), /429/);
  await nameChannel(post(s), counts, refused.fetcher, START + MINUTE);
  assert.equal(refused.names.length, 1);
  const taken = renames();
  await nameChannel(post(s), counts, taken.fetcher, START + 5 * MINUTE);
  assert.deepEqual(taken.names, ["online-3"]);
});

test("the cron updates the message and the name, whichever of them fails", async () => {
  const run = async (fails: (path: string) => boolean) => {
    const sent: string[] = [];
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/status")) return Response.json(counts);
      const path = url.replace("https://discord.com/api/v10", "");
      sent.push(`${init?.method} ${path}`);
      return Response.json({ id: "99" }, { status: fails(path) ? 403 : 200 });
    }) as typeof fetch;
    const error = await updateStatus(source, post(store()), fetcher).then(
      () => "",
      (e: Error) => e.message,
    );
    assert.deepEqual(sent.sort(), ["PATCH /channels/7", "POST /channels/7/messages"]);
    return error;
  };
  assert.equal(await run(() => false), "");
  assert.equal(await run((p) => p === "/channels/7"), "Renaming the status channel: 403");
  assert.equal(await run((p) => p.endsWith("/messages")), "Posting the status: 403");
  assert.match(await run(() => true), /Posting the status: 403; Renaming/);
});

test("a server that doesn't answer, or answers nonsense, is down", async () => {
  let tries = 0;
  const dead = (async () => {
    tries++;
    throw new Error("refused");
  }) as typeof fetch;
  assert.equal(await fetchCounts("http://x/status", dead), undefined);
  assert.equal(tries, 2);
  for (const status of [
    {},
    { ...counts, village: -1 },
    { ...counts, halls: [{ hall: 1 }] },
    { ...counts, training: -1 },
    { ...counts, pingMs: "42" },
    { ...full, hours: [1, "2"] },
    { ...full, halls: [{ hall: 1, hunters: 1, out: [{ hunters: 1 }] }] },
    { ...full, halls: [{ hall: 1, hunters: 1, out: [], lastRank: 4 }] },
    { ...full, halls: [{ hall: 1, hunters: 1, out: [], languages: "EN" }] },
    { ...full, halls: [{ hall: 1, hunters: 1, out: [], languages: [-1] }] },
  ])
    assert.equal(await fetchCounts("http://x/status", world({ status }).fetcher), undefined);
  const error = (async () => new Response("", { status: 500 })) as typeof fetch;
  assert.equal(await fetchCounts("http://x/status", error), undefined);
  assert.match(said(statusMessage(undefined)), /isn't answering/);
});

test("the card shows each hall's largest party, and rounds the ping", () => {
  const card = cardOf({
    ...full,
    halls: [
      ...full.halls,
      {
        ...{ hall: 5, hunters: 5 },
        out: [
          { hunters: 1, minutes: 40, monster: 1, rank: 1 },
          { hunters: 2, minutes: 20, monster: 2, rank: 2 },
          { hunters: 2, minutes: 10, monster: 3, rank: 3 },
        ],
      },
      { hall: 7, hunters: 0, out: [] },
      { hall: 30, hunters: 1, out: [] },
    ],
  })!;
  assert.equal(card.ping, 55);
  assert.deepEqual(card.halls, [
    { hall: 2, hunters: 2, out: 0, rank: 3, languages: [2, 1] },
    { hall: 5, hunters: 5, out: 5, rank: 2, monster: 2 },
    { hall: 12, hunters: 4, out: 3, monster: 26 },
  ]);
  // The site takes it.
  assert.deepEqual(parseOnlineCardPath(onlineCardPath(card).split("?")[0]!), card);
  // An older server says neither the day nor who's out.
  assert.equal(cardOf(counts), undefined);
  assert.equal(cardOf({ ...full, hours: undefined }), undefined);
});

test("the quests are listed longest out first, up to 8", () => {
  const party = { hunters: 1, minutes: 3 };
  assert.equal(
    questLines([
      { hall: 1, hunters: 1, out: [party] },
      {
        ...{ hall: 12, hunters: 4 },
        out: [
          { ...party, minutes: 30, quest: "A *bold* @everyone", stars: 2, rank: 3, limit: 50 },
          { ...party, minutes: 8, quest: "Kirin", stars: 8, rank: 2, limit: 50 },
        ],
      },
    ]),
    [
      "**12** A \\*bold\\* \\@everyone · G★2 · 30/50 min",
      "**12** Kirin · ★8 · 8/50 min",
      "**01** On a quest · 3 min",
    ].join("\n"),
  );
  const halls = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ hall: i + 1, hunters: 1, out: [party] }));
  assert.equal(questLines(halls(8)).split("\n").length, 8);
  assert.match(questLines(halls(9)), /\n-# and 1 more hunt$/);
  assert.match(questLines(halls(10)), /\n-# and 2 more hunts$/);
  assert.equal(questLines([]), "");
});

test("the message shows the card once the site has drawn it, or all of it as text", async () => {
  const reply = async (answer: () => Response | Promise<Response>) => {
    const asked: string[] = [];
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === source.url) return Response.json(full);
      asked.push(url);
      return answer();
    }) as typeof fetch;
    const message = await statusReply(source, fetcher);
    assert.deepEqual(asked, [`https://site${onlineCardPath(cardOf(full)!)}`]);
    assert.equal(message.flags, COMPONENTS_V2);
    assert.match(said(message), /\*\*12\*\* Kirin · 8 min\n-# Checked at <t:\d+:t>/);
    return { message, url: asked[0]! };
  };
  const png = { headers: { "content-type": "image/png" } };
  const { message, url } = await reply(() => new Response("png", png));
  assert.deepEqual(message.components[0], {
    type: ComponentType.MediaGallery,
    items: [
      {
        media: { url },
        description:
          "9 hunters online. 1 in Pokke Village, 6 in the Gathering Halls. Hunters by hall: 12: 4, 02: 2 ES EN JA.",
      },
    ],
  });
  const log = console.error;
  console.error = () => {};
  try {
    for (const fails of [
      () => new Response("", { ...png, status: 500 }),
      () => new Response("<html>", { headers: { "content-type": "text/html" } }),
      () => Promise.reject(new Error("timed out")),
    ]) {
      const { message } = await reply(fails);
      assert.equal(message.components[0]?.type, ComponentType.Container);
      assert.match(said(message), /^### 9 hunters online\n/);
      assert.match(said(message), /^`02` \*\*2\*\* ES EN JA$/m);
    }
  } finally {
    console.error = log;
  }
});

test("without a card the counts are text, with what the server says", () => {
  const text = (c: Counts) => said(statusMessage(c, { now: 5000 }));
  assert.equal(
    text(counts),
    [
      "### 3 hunters online",
      "🏘️ Pokke Village: **1**",
      "🏛️ Gathering Halls: **2**",
      "`01` **2**",
      "-# Checked at <t:5:t> · adhoc.vallode.com",
    ].join("\n"),
  );
  assert.match(
    text({ ...counts, training: 0, pingMs: 42 }),
    /Training School: \*\*0\*\*\n📶 Average ping: \*\*42 ms\*\*/,
  );
  const empty = { hunters: 0, village: 0, halls: [] };
  assert.match(text(empty), /^### No hunters online/);
  assert.match(text({ ...empty, hunters: 1 }), /^### 1 hunter online/);
  // A hall number outside the game's 24 is never shown.
  assert.doesNotMatch(text({ ...empty, halls: [{ hall: 30, hunters: 1 }] }), /`30`/);
});

test("a message from before the card loses its embed when it's edited", async () => {
  const bodies: Record<string, unknown>[] = [];
  const fetcher = (async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({ id: "99" });
  }) as typeof fetch;
  const s = store();
  await postStatus(post(s), counts, fetcher);
  await postStatus(post(s), counts, fetcher);
  assert.ok(bodies.every((b) => b.flags === COMPONENTS_V2));
  assert.deepEqual(
    bodies.map((b) => b.embeds),
    [undefined, null],
  );
});

test("/online defers to the asker alone, then answers", async () => {
  let reply = "";
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).includes("/status")) return Response.json(counts);
    reply = String(init?.body);
    return new Response("{}");
  }) as typeof fetch;
  const ctx = context();
  const r = await call(
    interaction(InteractionType.ApplicationCommand, "online"),
    {},
    { fetcher },
    ctx,
  );
  assert.equal(r.type, ResponseType.DeferredChannelMessage);
  assert.deepEqual(r.data, { flags: EPHEMERAL });
  await ctx.done();
  assert.match(reply, /3 hunters online/);
});
