/**
 * The network groundwork of an online hunt (scripts/hunt/online-net.ts): the
 * placeholders that hold the server's ports while it's down for a restart, and
 * the wait for a loopback address nothing else serves on. Every port here is
 * one the OS picked: 27312 and 27313 belong to whatever session holds them now.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { connect, createServer, type Server } from "node:net";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mock, test } from "node:test";
import { AdhocServer, freeHost, waitForHost, type AdhocPorts } from "../scripts/hunt/online-net.js";
import { tempDir } from "./temp.js";

const HOST = "127.0.0.1";
const LOOPBACK = /^127\.\d+\.\d+\.\d+$/;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A port the OS picked: never one of the real server's, which another session may be on. */
function osPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, HOST, () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

/** Binds `port` as another session's server would; rejects if it's already held. */
function take(port: number, host = HOST): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(port, host, () => resolve(server));
  });
}

const close = (server: Server) => new Promise<void>((done) => server.close(() => done()));

/** Both ports taken on every loopback address, as another session's server: freeHost looks at them all. */
function takeEverywhere(ports: AdhocPorts): Promise<Server[]> {
  const hosts = Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .map(({ address }) => address)
    .filter((address) => LOOPBACK.test(address));
  return Promise.all(hosts.flatMap((host) => [take(ports.ctl, host), take(ports.relay, host)]));
}

/**
 * What a game connecting to `port` meets: reset by a placeholder, refused when
 * nothing listens. Gives up on its own, so a test can't hang on it.
 */
function probe(port: number): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect({ host: HOST, port });
    const done = (what: string) => {
      socket.destroy();
      resolve(what);
    };
    socket.once("error", (error: NodeJS.ErrnoException) => done(error.code ?? String(error)));
    socket.once("data", () => done("answered"));
    socket.once("close", () => done("closed"));
    setTimeout(() => done("still connected"), 2000).unref();
  });
}

const bothPorts = async (): Promise<AdhocPorts> => ({ ctl: await osPort(), relay: await osPort() });

test("the placeholders hold both ports and reset every connection", async () => {
  const ports = await bothPorts();
  const server = new AdhocServer("", HOST, ports);
  await server.reserve();
  for (const port of [ports.ctl, ports.relay]) {
    const met = await probe(port);
    // A reset, not a refusal: to the games a server that's down, not no server.
    assert.ok(met === "ECONNRESET" || met === "EPIPE", `a game meets ${met} on ${port}`);
    await assert.rejects(take(port), { code: "EADDRINUSE" });
  }
  await server.stop();
});

test("stop lets go of the ports the placeholders held", async () => {
  const ports = await bothPorts();
  const server = new AdhocServer("", HOST, ports);
  await server.reserve();
  await server.stop();
  for (const port of [ports.ctl, ports.relay]) {
    assert.equal(await probe(port), "ECONNREFUSED", `${port} is still held`);
  }
});

test("stop with nothing running leaves nothing listening", async () => {
  const ports = await bothPorts();
  const server = new AdhocServer("", HOST, ports);
  await server.stop(); // party.ts's use: no server, no placeholders
  for (const port of [ports.ctl, ports.relay]) {
    assert.equal(await probe(port), "ECONNREFUSED");
  }
});

test("reserve fails at once when a port is taken, saying which", async () => {
  const ports = await bothPorts();
  const server = new AdhocServer("", HOST, ports);
  const holder = await take(ports.ctl); // the first port: nothing is held
  try {
    await assert.rejects(
      server.reserve(),
      new RegExp(`Can't hold the ports for a restart: Port ${ports.ctl} on ${HOST} is taken`),
    );
  } finally {
    await close(holder);
  }
  assert.equal(await probe(ports.relay), "ECONNREFUSED", "the other port was never touched");
});

test("a failed reserve lets go of the port it had taken", async () => {
  const ports = await bothPorts();
  const server = new AdhocServer("", HOST, ports);
  const holder = await take(ports.relay); // the second: the first is held, then lost
  try {
    await assert.rejects(server.reserve(), new RegExp(`Port ${ports.relay} on ${HOST} is taken`));
  } finally {
    await close(holder);
  }
  // All or nothing: whichever port it got is free again.
  await close(await take(ports.ctl));
  await close(await take(ports.relay));
});

test("a placeholder neither keeps a process alive nor survives its end", async () => {
  const ports = await bothPorts();
  const dir = tempDir();
  // A process whose only work is holding the ports: it must end by itself.
  // `.mts`: outside a module package, so a plain `.ts` would be CommonJS.
  const script = path.join(dir, "hold.mts");
  writeFileSync(
    script,
    `import { AdhocServer } from ${JSON.stringify(
      pathToFileURL(path.join(import.meta.dirname, "../scripts/hunt/online-net.ts")).href,
    )};
const server = new AdhocServer(${JSON.stringify(path.join(dir, "server.log"))}, ${JSON.stringify(HOST)}, ${JSON.stringify(ports)});
await server.reserve();
`,
  );
  const child = spawn(process.execPath, ["--import", "tsx", script], {
    cwd: path.join(import.meta.dirname, ".."),
    stdio: ["ignore", "pipe", "pipe"],
  });
  const said: string[] = [];
  child.stdout.on("data", (chunk) => said.push(String(chunk)));
  child.stderr.on("data", (chunk) => said.push(String(chunk)));
  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
  const hung = new Promise<null>((resolve) => setTimeout(() => resolve(null), 30000).unref());
  const code = await Promise.race([exited, hung]);
  assert.ok(code !== null, `the holding process never ended: ${said.join("")}`);
  assert.equal(code, 0, `the holding process failed: ${said.join("")}`);
  for (const port of [ports.ctl, ports.relay]) {
    assert.equal(await probe(port), "ECONNREFUSED", `${port} outlived the process`);
  }
});

test("a free address is taken at once, without a word", async () => {
  const ports = await bothPorts();
  const log = mock.method(console, "log", () => {});
  try {
    assert.match(await freeHost(ports), LOOPBACK);
    assert.match(await waitForHost(ports, 20, 100), LOOPBACK);
    assert.equal(log.mock.callCount(), 0);
  } finally {
    log.mock.restore();
  }
});

test("freeHost says so when every loopback address is taken", async () => {
  const ports = await bothPorts();
  const holders = await takeEverywhere(ports);
  try {
    await assert.rejects(freeHost(ports), /Another ad hoc server has every loopback address/);
  } finally {
    await Promise.all(holders.map(close));
  }
});

test("waitForHost keeps looking, says so once, then fails with freeHost's message", async () => {
  const ports = await bothPorts();
  const holders = await takeEverywhere(ports);
  const log = mock.method(console, "log", () => {});
  const started = Date.now();
  try {
    await assert.rejects(waitForHost(ports, 20, 120), /every loopback address/);
    assert.equal(log.mock.callCount(), 1, "the wait says so once");
    assert.match(String(log.mock.calls[0]!.arguments[0]), /Looking again every few seconds/);
    assert.ok(Date.now() - started >= 120, "it looks until its time is up");
  } finally {
    log.mock.restore();
    await Promise.all(holders.map(close));
  }
});

test("waitForHost waits for the address to come free", async () => {
  const ports = await bothPorts();
  const holders = await takeEverywhere(ports);
  const log = mock.method(console, "log", () => {});
  const waiting = waitForHost(ports, 20, 5000);
  try {
    await sleep(60); // a few looks fail first
    await Promise.all(holders.map(close));
    assert.match(await waiting, LOOPBACK);
    assert.equal(log.mock.callCount(), 1, "it said it was waiting, once");
  } finally {
    log.mock.restore();
  }
});
