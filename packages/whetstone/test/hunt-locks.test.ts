/** What keeps hunts of several checkouts apart: locks, shares of the machine, builds, ports. */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import path from "node:path";
import { mock, test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { tryLock, lock, locked } from "../scripts/hunt/locks.js";
import { endWithUs } from "../scripts/hunt/orphans.js";
import { goesTo, through } from "../scripts/hunt/ports.js";
import { FLAT_OUT, SHARES, takeRoom } from "../scripts/hunt/room.js";
import { CHECKOUT, outputFolder } from "../scripts/hunt/tour/builds.js";
import { keepBuild, prune } from "../scripts/hunt/tour/keep.js";
import { tempDir } from "./temp.js";

const module = (file: string) =>
  JSON.stringify(pathToFileURL(path.join(import.meta.dirname, "../scripts/hunt", file)).href);

/** Another process running `code`, once it has said so; it's killed as the test ends. */
async function other(t: TestContext, code: string): Promise<{ child: ChildProcess; said: string }> {
  const script = path.join(tempDir(), "other.mts");
  writeFileSync(script, `${code}\nsetInterval(() => {}, 1000);\n`);
  const child = spawn(process.execPath, ["--import", "tsx", script], {
    cwd: path.join(import.meta.dirname, ".."),
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => child.kill("SIGKILL"));
  const said = await new Promise<string>((resolve, reject) => {
    child.stdout!.once("data", (data) => resolve(String(data).trim()));
    child.once("exit", (code) => reject(new Error(`the other process ended: ${code}`)));
  });
  return { child, said };
}

async function killed(child: ChildProcess): Promise<void> {
  const gone = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGKILL");
  await gone;
}

/** Waits for what another process's end brings about. */
async function until(done: () => boolean): Promise<void> {
  const end = Date.now() + 10_000;
  while (!done()) {
    assert.ok(Date.now() < end, "it never came");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Keeps "Waiting…" out of the test's own output, and counts it. */
function quiet(t: TestContext) {
  const log = mock.method(console, "log", () => {});
  t.after(() => log.mock.restore());
  return log.mock;
}

test("a lock is one's alone, or shared by many", () => {
  const file = path.join(tempDir(), "folders/are/made/lock");
  const [one, two] = [tryLock(file, true), tryLock(file, true)];
  assert.ok(one && two);
  assert.equal(tryLock(file), null);
  one.release();
  assert.equal(tryLock(file), null, "the other still has it");
  two.release();
  two.release(); // twice does no harm
  const alone = tryLock(file);
  assert.ok(alone);
  assert.equal(tryLock(file), null);
  assert.equal(tryLock(file, true), null);
  alone.release();
  assert.ok(tryLock(file));
});

test("a lock holds between processes, and goes with one that's killed", async (t) => {
  const file = path.join(tempDir(), "lock");
  const { child } = await other(
    t,
    `import { tryLock } from ${module("locks.ts")};
    console.log(tryLock(${JSON.stringify(file)}) ? "held" : "taken");`,
  );
  assert.equal(tryLock(file), null);
  assert.equal(tryLock(file, true), null);
  await killed(child);
  assert.ok(tryLock(file), "nothing to clean up");
});

test("waiting for a lock is said once, and ends as it's let go of", async (t) => {
  const log = quiet(t);
  const file = path.join(tempDir(), "lock");
  const first = tryLock(file)!;
  const second = lock(file, "Waiting.");
  setTimeout(() => first.release(), 1300); // a few looks later
  const got = await second;
  assert.equal(tryLock(file), null);
  got.release();
  assert.deepEqual(
    log.calls.map((c) => c.arguments[0]),
    ["Waiting."],
  );
});

test("work under a lock lets go of it when it fails", async () => {
  const file = path.join(tempDir(), "lock");
  const fails = locked(file, "", () => {
    assert.equal(tryLock(file), null);
    throw new Error("no");
  });
  await assert.rejects(fails, /no/);
  assert.ok(tryLock(file));
});

test("the machine's shares run out, and the next run gets those let go of", async (t) => {
  const log = quiet(t);
  const home = tempDir();
  const most = await takeRoom(1, SHARES - 1, home);
  assert.equal(most.shares, SHARES - 1);
  const last = await takeRoom(1, SHARES, home);
  assert.equal(last.shares, 1, "what's free, not what was wished for");
  assert.equal(log.callCount(), 0);
  let came = false;
  const next = takeRoom(4, 4, home).then((room) => {
    came = true;
    return room;
  });
  last.release(); // one is not enough for it
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal(came, false);
  most.release();
  assert.equal((await next).shares, 4);
  assert.equal(log.callCount(), 1);
  await assert.rejects(takeRoom(SHARES + 1, SHARES + 1, home), /shares/);
});

test("a killed run's shares are free again", async (t) => {
  const home = tempDir();
  const { child, said } = await other(
    t,
    `import { takeRoom } from ${module("room.ts")};
    console.log((await takeRoom(${SHARES}, ${SHARES}, ${JSON.stringify(home)})).shares);`,
  );
  assert.equal(said, String(SHARES));
  await killed(child);
  assert.equal((await takeRoom(SHARES, SHARES, home)).shares, SHARES);
});

test("a run of an older checkout, with its one lock, has its part of the machine", async () => {
  const home = tempDir();
  writeFileSync(path.join(home, "lock"), String(process.pid));
  const beside = await takeRoom(FLAT_OUT, SHARES, home);
  assert.equal(beside.shares, SHARES - 4);
  beside.release();
  // Killed, it leaves its lock behind: no process has this ID.
  writeFileSync(path.join(home, "lock"), "999999");
  assert.equal((await takeRoom(FLAT_OUT, SHARES, home)).shares, SHARES);
});

/** A folder of builds, the first used longest ago. */
function builds(count: number): { dir: string; names: string[]; left: () => string[] } {
  const dir = tempDir();
  const names = Array.from({ length: count }, (_, k) => String(k).repeat(12));
  names.forEach((name, k) => {
    mkdirSync(path.join(dir, name));
    writeFileSync(path.join(dir, name, "whetstone.iso"), "");
    utimesSync(path.join(dir, name), k + 1, k + 1);
  });
  mkdirSync(path.join(dir, "checkout"));
  return { dir, names, left: () => readdirSync(dir).filter((n) => /^\d+$/.test(n)) };
}

test("the last four builds are kept", () => {
  const { dir, names, left } = builds(6);
  prune(dir, 0);
  assert.deepEqual(left(), names.slice(2));
  assert.ok(existsSync(path.join(dir, "checkout")));
});

test("a build in use is never deleted, whoever uses it", async (t) => {
  const { dir, names, left } = builds(7);
  await keepBuild(path.join(dir, names[1]!), dir);
  const { child } = await other(
    t,
    `import { keepBuild } from ${module("tour/keep.ts")};
    await keepBuild(${JSON.stringify(path.join(dir, names[0]!))}, ${JSON.stringify(dir)});
    console.log("kept");`,
  );
  prune(dir, 0);
  assert.deepEqual(left(), [names[0], names[1], names[5], names[6]]);
  // Not even for a disk that's full, which takes every other one.
  prune(dir, Infinity);
  assert.deepEqual(left(), [names[0], names[1]]);
  await killed(child);
  prune(dir, Infinity);
  assert.deepEqual(left(), [names[1]]);
});

test("a disc anywhere else needs no keeping", async () => {
  const dir = path.join(tempDir(), "mine");
  await keepBuild(dir, path.join(tempDir(), "builds"));
  assert.ok(!existsSync(`${dir}.lock`));
});

test("each run has an output folder of its own, emptied", async (t) => {
  const home = tempDir();
  const script = (name: string) =>
    `import { outputFolder } from ${module("tour/builds.ts")};
    console.log(outputFolder("party", ${JSON.stringify(name)}, ${JSON.stringify(home)}));`;
  const at = path.join(home, "party", CHECKOUT);
  const { child, said } = await other(t, script("a-1"));
  assert.equal(said, path.join(at, "a-1"));
  writeFileSync(path.join(said, "party.log"), "theirs");
  assert.equal(outputFolder("party", "a-1", home), path.join(at, "a-1-2"));
  assert.ok(existsSync(path.join(said, "party.log")));
  await killed(child);
  assert.equal(outputFolder("party", "a-1", home), said);
  assert.ok(!existsSync(path.join(said, "party.log")));
});

test("what a killed run started is killed too", async (t) => {
  const { child, said } = await other(
    t,
    `import { spawn } from "node:child_process";
    import { endWithUs } from ${module("orphans.ts")};
    const game = spawn("/bin/sleep", ["60"]);
    endWithUs(game);
    console.log(game.pid);`,
  );
  const game = Number(said);
  assert.ok(alive(game));
  await killed(child);
  await until(() => !alive(game));
});

test("a watcher goes with what it watches", async () => {
  const game = spawn("/bin/sleep", ["60"]);
  endWithUs(game);
  const watchers = () => {
    try {
      return execFileSync("pgrep", ["-f", `kill -9 ${game.pid}$`], { encoding: "utf8" });
    } catch {
      return "";
    }
  };
  await until(() => !!watchers());
  await killed(game);
  await until(() => !watchers());
});

/** Listens on a port the OS picks, saying who's there. */
function serve(t: TestContext, name: string): Promise<number> {
  return new Promise((resolve) => {
    const server: Server = createServer((socket) => void socket.end(name));
    t.after(() => server.close());
    server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
  });
}

test(
  "a program looking for PPSSPP's two ports gets the hunt's, and any other as it asked",
  { skip: process.platform !== "darwin" && "ports.c is for macOS" },
  async (t) => {
    const ports = { ctl: await serve(t, "ctl"), relay: await serve(t, "relay") };
    const plain = await serve(t, "plain");
    const code = `const { connect } = require("node:net");
      for (const port of [27312, 27313, ${plain}])
        connect(port, "127.0.0.1").on("data", (d) => console.log(port + " " + d));`;
    const [command, ...args] = [
      ...through(ports, tempDir(), tempDir()),
      process.execPath,
      "-e",
      code,
    ];
    const child = spawn(command!, args, { stdio: ["ignore", "pipe", "pipe"] });
    let [out, log] = ["", ""];
    child.stdout.on("data", (d) => (out += String(d)));
    child.stderr.on("data", (d) => (log += String(d)));
    await new Promise((resolve) => child.once("close", resolve));
    assert.deepEqual(
      out.trim().split("\n").sort(),
      ["27312 ctl", "27313 relay", `${plain} plain`].sort(),
    );
    assert.ok(goesTo(log, ports));
    assert.ok(!goesTo(log, { ...ports, relay: 1 }));
  },
);
