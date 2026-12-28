/** The data files' loaders (lib/client-data.ts): one that failed is asked for again. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getDictionaries } from "../src/lib/client-data";
import { fetchTurns } from "../src/lib/motions";

test("dictionaries.json that failed to load is fetched again on the next call", async (t) => {
  let up = false;
  t.mock.method(globalThis, "fetch", async () =>
    up ? Response.json({ found: true }) : new Response("", { status: 503 }),
  );
  await assert.rejects(getDictionaries());
  up = true;
  assert.deepEqual(await getDictionaries(), { found: true });
});

test("a monster's turns are fetched once, and again only after a failure", async (t) => {
  let up = false;
  const { mock } = t.mock.method(globalThis, "fetch", async () =>
    up ? Response.json({ turns: [{ slot: 4 }] }) : new Response("", { status: 404 }),
  );
  assert.equal((await fetchTurns("/em01.turns.json")).size, 0);
  up = true;
  assert.equal((await fetchTurns("/em01.turns.json")).size, 1);
  assert.equal((await fetchTurns("/em01.turns.json")).size, 1);
  assert.equal(mock.callCount(), 2);
});
