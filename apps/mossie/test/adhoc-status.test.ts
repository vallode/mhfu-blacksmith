import assert from "node:assert/strict";
import { test } from "node:test";
import {
  channelName,
  fetchCounts,
  nameChannel,
  postStatus,
  statusEmbed,
  statusReply,
  StatusMessage,
  updateStatus,
  type Counts,
  type StatusNamespace,
} from "../src/adhoc-status.js";
import { ComponentType, InteractionType, ResponseType } from "../src/discord.js";
import { linkButtonRow } from "../src/link.js";
import { call, context, interaction } from "./helpers.js";

const counts: Counts = { hunters: 3, village: 1, halls: [{ hall: 1, hunters: 2 }] };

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
  const linked = await statusReply("http://x/status", world().fetcher, true);
  const row = linked.components?.[0];
  assert.deepEqual(row, linkButtonRow);
  const button = row?.components[0];
  assert.equal(button?.type, ComponentType.Button);
  assert.equal(button?.type === 2 && button.custom_id, "link:start");
  assert.equal(button?.type === 2 && button.label, "Link my hunter");
  const plain = await statusReply("http://x/status", world().fetcher);
  assert.equal(plain.components, undefined);
});

test("the status message links when linking is set up", async () => {
  for (const [linkButton, expected] of [
    [true, [linkButtonRow]],
    [false, []],
    [undefined, []],
  ] as const) {
    const bodies: string[] = [];
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/status")) return Response.json(counts);
      bodies.push(String(init?.body));
      return Response.json({ id: "99" });
    }) as typeof fetch;
    await postStatus({ ...post(store()), linkButton }, counts, fetcher);
    assert.deepEqual(JSON.parse(bodies[0]!).components, expected);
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
    const error = await updateStatus("http://x/status", post(store()), fetcher).then(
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
  ])
    assert.equal(await fetchCounts("http://x/status", world({ status }).fetcher), undefined);
  const error = (async () => new Response("", { status: 500 })) as typeof fetch;
  assert.equal(await fetchCounts("http://x/status", error), undefined);
  assert.match(statusEmbed(undefined).title!, /isn't answering/);
});

test("the embed shows each count and every hall, occupied or not", () => {
  const e = statusEmbed(counts, 5000);
  assert.equal(e.title, "3 hunters online");
  assert.equal(e.author, undefined); // It would sit above the title.
  assert.equal(e.description, "🏘️ Pokke Village: **1**\n🏛️ Gathering Halls: **2**");
  assert.equal(e.fields!.length, 4);
  assert.deepEqual(
    e.fields!.slice(0, 3).map((f) => f.name),
    ["Halls 1–8", "Halls 9–16", "Halls 17–24"],
  );
  assert.ok(e.fields!.slice(0, 3).every((f) => f.inline && f.value.split("\n").length === 8));
  assert.match(e.fields![0].value, /^`01` \*\*2\*\*\n`02` ·/);
  assert.equal(e.fields![3].value, "-# Checked at <t:5:t> · adhoc.vallode.com");
  const empty = { hunters: 0, village: 0, halls: [] };
  assert.equal(statusEmbed(empty).title, "No hunters online");
  assert.equal(statusEmbed({ ...empty, hunters: 1 }).title, "1 hunter online");
  // A hall number outside the game's 24 is never shown.
  assert.doesNotMatch(
    JSON.stringify(statusEmbed({ ...empty, halls: [{ hall: 30, hunters: 1 }] })),
    /\*\*1\*\*\\n/,
  );
});

test("the Training School is shown when the server counts it, empty or not", async () => {
  for (const training of [0, 2]) {
    const { fetcher } = world({ status: { ...counts, training } });
    const got = await fetchCounts("http://x/status", fetcher);
    assert.equal(
      statusEmbed(got).description,
      `🏘️ Pokke Village: **1**\n🏛️ Gathering Halls: **2**\n🎓 Training School: **${training}**`,
    );
  }
  // A server from before it was counted.
  const old = await fetchCounts("http://x/status", world().fetcher);
  assert.doesNotMatch(statusEmbed(old).description!, /Training/);
});

test("the average ping is shown when the server gives one", async () => {
  const { fetcher } = world({ status: { ...counts, training: 0, pingMs: 42 } });
  const got = await fetchCounts("http://x/status", fetcher);
  assert.match(statusEmbed(got).description!, /\*\*0\*\*\n📶 Average ping: \*\*42 ms\*\*$/);
  const without = await fetchCounts("http://x/status", world().fetcher);
  assert.doesNotMatch(statusEmbed(without).description!, /ping/);
});

test("/online defers, then answers with the embed", async () => {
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
  await ctx.done();
  assert.match(reply, /3 hunters online/);
});
