import assert from "node:assert/strict";
import net from "node:net";
import { test } from "node:test";
import { type Server, startServer } from "../src/server.js";
import { answers, PortChecks } from "../src/server/self-check.js";
import { until } from "./until.js";

async function start(t: { after: (fn: () => Promise<void>) => void }, more = {}) {
  const lines: string[] = [];
  const posted: string[] = [];
  const server: Server = await startServer({
    ...{
      host: "127.0.0.1",
      ctlPort: 0,
      poPort: 0,
      statsHost: "127.0.0.1",
      statsPort: 0,
      sampleMs: 50,
      flushMs: 2,
    },
    alertWebhook: "http://alerts.invalid/",
    fetcher: async (_url, init) => {
      posted.push((JSON.parse(init!.body as string) as { content: string }).content);
      return new Response(null, { status: 204 });
    },
    log: (line) => lines.push(line),
    ...more,
  });
  t.after(() => server.close());
  // Said as it starts.
  posted.length = 0;
  return { server, lines, posted };
}

test("both ports answer their check, which is no player and leaves no line in the log", async (t) => {
  const { server, lines, posted } = await start(t, { checkMs: 900 });
  const before = lines.length;
  let checked = 0;
  const { open } = server.hub;
  server.hub.open = function (...args) {
    checked++;
    return open.apply(this, args);
  };
  await until("three rounds", () => checked >= 6);
  await until("all closed", () => server.hub.summary().connections === 0);
  assert.equal(server.hub.totals.logins, 0);
  assert.equal(server.hub.totals.msgsIn, 0);
  assert.deepEqual(lines.slice(before), []);
  assert.deepEqual(posted, []);
});

test("a server that stops reading is said, and that it answers again", async (t) => {
  const { server, lines, posted } = await start(t, { checkMs: 600 });
  const { data } = server.hub;
  server.hub.data = () => {};
  await until("both said", () => posted.length >= 2);
  assert.deepEqual([...posted].sort(), [
    "deaf: the server's control port doesn't answer, so nobody can log in",
    "deaf: the server's relay port doesn't answer, so hunters can't see or play with each other",
  ]);
  server.hub.data = data;
  await until("both back", () => posted.length >= 4);
  assert.match(
    posted.slice(2).sort().join(),
    /^answering again: the server's control .*the server's relay port/,
  );
  assert.doesNotMatch(lines.join(), /dropped/); // the checks that failed
});

test("answers: not when it isn't listening, says nothing, closes at once or says something else", async (t) => {
  const listening = async (on: (socket: net.Socket) => void) => {
    const server = net.createServer(on);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    return server;
  };
  assert.equal(await answers(net.createServer(), 1000), false);
  assert.equal(await answers(await listening((s) => s.on("error", () => {})), 50), false);
  assert.equal(await answers(await listening((s) => s.destroy()), 5000), false);
  assert.equal(await answers(await listening((s) => s.end("no")), 5000), false);
  assert.equal(await answers(await listening((s) => s.pipe(s)), 5000), true);
});

test("a port is deaf, or answers again, only when it's so twice running", () => {
  const checks = new PortChecks();
  const after = (...answered: boolean[]) => {
    for (const one of answered) checks.add("relay", one);
    return checks.states.relay;
  };
  assert.equal(after(false), undefined);
  assert.equal(after(true, false, true), undefined);
  assert.equal(after(true), true);
  assert.equal(after(false, true, false), true);
  assert.equal(after(false), false);
  assert.equal(after(true, false, true), false);
  assert.equal(after(true), true);
});
