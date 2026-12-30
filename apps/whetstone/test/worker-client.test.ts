import assert from "node:assert/strict";
import { test } from "node:test";
import type { Request, Response } from "../protocol.js";
import { WorkerClient, type WorkerLike } from "../worker-client.js";

/** A worker that answers only when the test has it do so. */
class FakeWorker implements WorkerLike {
  asked: Request[] = [];
  terminated = false;
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  onmessageerror: WorkerLike["onmessageerror"] = null;
  constructor(private readonly refusal?: unknown) {}
  postMessage(request: Request) {
    if (this.refusal !== undefined) throw this.refusal;
    this.asked.push(request);
  }
  terminate() {
    this.terminated = true;
  }
  say(data: Response) {
    this.onmessage!.call(this as unknown as Worker, { data } as MessageEvent);
  }
  /** An error it didn't catch, or a script that didn't load, which has no message. */
  crash(message?: string) {
    this.onerror!.call(this as unknown as Worker, { message } as ErrorEvent);
  }
  garble() {
    this.onmessageerror!.call(this as unknown as Worker, {} as MessageEvent);
  }
}

const CHECK = (name: string): Request => ({ type: "check", iso: new File([], name) });
const RELEASED: Response = { type: "released" };

/** Lets the queue send what's next. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A client, the workers it has started and the crashes it has counted. `refusals` are thrown by the first workers' `postMessage`. */
function client(refusals: unknown[] = []) {
  const workers: FakeWorker[] = [];
  const crashes: string[] = [];
  const made = new WorkerClient(
    () => {
      const worker = new FakeWorker(refusals[workers.length]);
      workers.push(worker);
      return worker;
    },
    (error) => crashes.push(error),
  );
  return { client: made, workers, crashes };
}

test("requests are sent one at a time, each getting its own answer", async () => {
  const { client: c, workers } = client();
  assert.equal(c.running, false, "no worker before it's needed");
  const requests = [CHECK("a"), CHECK("b"), CHECK("c")];
  const answers: string[] = [];
  const asked = requests.map((request, i) =>
    c.ask(request).then((r) => answers.push(`${i}:${r.type === "error" ? r.message : r.type}`)),
  );
  for (let i = 0; i < requests.length; i++) {
    await settle();
    assert.deepEqual(workers[0]!.asked, requests.slice(0, i + 1));
    workers[0]!.say({ type: "error", message: `answer ${i}` });
  }
  await Promise.all(asked);
  assert.deepEqual(answers, ["0:answer 0", "1:answer 1", "2:answer 2"]);
  assert.equal(workers.length, 1, "one worker for them all");
  assert.equal(c.running, true);
});

test("a run's log and progress aren't its answer", async () => {
  const { client: c, workers } = client();
  const seen: unknown[] = [];
  c.onLog = (line) => seen.push(line);
  c.onProgress = (done) => seen.push(done);
  let answered = false;
  const answer = c.ask(CHECK("a")).then((r) => {
    answered = true;
    return r;
  });
  await settle();
  workers[0]!.say({ type: "log", line: "Reading" });
  workers[0]!.say({ type: "progress", done: 0.5 });
  await settle();
  assert.deepEqual(seen, ["Reading", 0.5]);
  assert.equal(answered, false);
  workers[0]!.say(RELEASED);
  assert.deepEqual(await answer, RELEASED);
});

test("a crash fails only what was asked; the next request gets a new worker", async () => {
  const { client: c, workers, crashes } = client();
  const first = c.ask(CHECK("a"));
  const second = c.ask(CHECK("b"));
  await settle();
  workers[0]!.crash("out of memory");
  assert.equal(c.running, false);
  assert.deepEqual(await first, { type: "error", message: "out of memory" });
  assert.equal(workers[0]!.terminated, true);

  await settle();
  assert.equal(workers.length, 2);
  assert.equal(workers[1]!.asked.length, 1, "the queued one, not the failed one again");
  workers[1]!.say(RELEASED);
  assert.deepEqual(await second, RELEASED);
  assert.deepEqual(crashes, ["out of memory"]);
});

test("a worker whose script doesn't load says so, and is tried again", async () => {
  const { client: c, workers, crashes } = client();
  const first = c.ask(CHECK("a"));
  await settle();
  workers[0]!.crash();
  assert.deepEqual(await first, { type: "error", message: "The background worker crashed." });
  assert.deepEqual(crashes, ["Worker failed to load"]);

  const second = c.ask(CHECK("a"));
  await settle();
  workers[1]!.say(RELEASED);
  assert.deepEqual(await second, RELEASED);
});

test("a crash with nothing asked is counted, and ends the worker", async () => {
  const { client: c, workers, crashes } = client();
  const answer = c.ask(CHECK("a"));
  await settle();
  workers[0]!.say(RELEASED);
  await answer;
  workers[0]!.crash("late");
  assert.deepEqual(crashes, ["late"]);
  assert.equal(c.running, false);
});

test("a message that can't be read or sent fails the request, and isn't a crash", async () => {
  const refusals = [undefined, new Error("could not be cloned"), "refused"];
  const { client: c, workers, crashes } = client(refusals);
  const unread = c.ask(CHECK("a"));
  await settle();
  workers[0]!.garble();
  assert.deepEqual(await unread, {
    type: "error",
    message: "Could not read a message from the background worker.",
  });
  for (const message of ["could not be cloned", "refused"]) {
    assert.deepEqual(await c.ask(CHECK("a")), { type: "error", message });
    assert.equal(c.running, false);
  }
  assert.ok(workers.every((worker) => worker.terminated));
  assert.deepEqual(crashes, []);
});

test("a browser that won't start a worker answers with why", async () => {
  const c = new WorkerClient(
    () => {
      throw new Error("blocked by policy");
    },
    () => assert.fail("not a crash"),
  );
  assert.deepEqual(await c.ask(CHECK("a")), { type: "error", message: "blocked by policy" });
  assert.equal(c.running, false);
});
