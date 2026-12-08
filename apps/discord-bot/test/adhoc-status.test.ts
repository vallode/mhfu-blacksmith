import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fetchCounts,
  postStatus,
  statusEmbed,
  StatusMessage,
  type Counts,
  type StatusNamespace,
} from "../src/adhoc-status.js";
import { InteractionType, ResponseType } from "../src/discord.js";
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
  url: "http://x/status",
  channel: "7",
  token: "t",
  store: s,
});

test("the status is posted once, then edited", async () => {
  const { sent, fetcher } = world();
  const s = store();
  await postStatus(post(s), fetcher);
  await postStatus(post(s), fetcher);
  assert.deepEqual(sent, ["POST /channels/7/messages", "PATCH /channels/7/messages/99"]);
});

test("a deleted status is posted again; another refusal is not", async () => {
  const s = store();
  await postStatus(post(s), world().fetcher);
  const gone = world({ edit: 404 });
  await postStatus(post(s), gone.fetcher);
  assert.deepEqual(gone.sent, ["PATCH /channels/7/messages/99", "POST /channels/7/messages"]);
  const limited = world({ edit: 429 });
  await assert.rejects(postStatus(post(s), limited.fetcher), /429/);
  assert.deepEqual(limited.sent, ["PATCH /channels/7/messages/99"]);
  await assert.rejects(postStatus(post(store()), world({ post: 403 }).fetcher), /403/);
});

test("a server that doesn't answer, or answers nonsense, is down", async () => {
  let tries = 0;
  const dead = (async () => {
    tries++;
    throw new Error("refused");
  }) as typeof fetch;
  assert.equal(await fetchCounts("http://x/status", dead), undefined);
  assert.equal(tries, 2);
  for (const status of [{}, { ...counts, village: -1 }, { ...counts, halls: [{ hall: 1 }] }])
    assert.equal(await fetchCounts("http://x/status", world({ status }).fetcher), undefined);
  const error = (async () => new Response("", { status: 500 })) as typeof fetch;
  assert.equal(await fetchCounts("http://x/status", error), undefined);
  assert.match(statusEmbed(undefined).title!, /isn't answering/);
});

test("the embed shows each count, and lists only occupied halls", () => {
  const lines = (c: Counts) => statusEmbed(c, 5000).description!.split("\n");
  assert.equal(statusEmbed(counts).title, "3 hunters online");
  assert.deepEqual(lines(counts), [
    "🏘️ Pokke Village: **1**",
    "🏛️ Gathering Halls: **2**",
    "> Hall 01: **2**",
    "-# Checked <t:5:R> · adhoc.vallode.com",
  ]);
  const empty = { hunters: 0, village: 0, halls: [] };
  assert.equal(statusEmbed(empty).title, "No hunters online");
  assert.equal(lines(empty).length, 3);
  assert.equal(statusEmbed({ ...empty, hunters: 1 }).title, "1 hunter online");
  const halls = Array.from({ length: 24 }, (_, i) => ({ hall: i + 1, hunters: 6 }));
  const full = lines({ hunters: 144, village: 0, halls });
  assert.equal(full.filter((l) => l.startsWith("> ")).length, 8);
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
