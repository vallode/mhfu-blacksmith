/**
 * The machines the ad hoc server runs on, kept alike from here: what they should be is in deploy/ and
 * scripts/servers/list.ts, and this compares them with it and puts them right.
 *
 *   pnpm --filter adhoc-server servers status            how each is and where it differs; changes
 *                                                        nothing, and fails if one does
 *   pnpm --filter adhoc-server servers apply             setup.sh on each that differs
 *   pnpm --filter adhoc-server servers set <NAME>        a secret setting, on every server that has
 *                                                        it: asked for, or read from stdin
 *   pnpm --filter adhoc-server servers unset <NAME>      takes out a setting that list.ts no longer has
 *   pnpm --filter adhoc-server servers patch [--reboot]  the updates each takes by itself daily, now
 *
 *   --only sg,us     those alone
 *   --again          apply: setup.sh on each, also where nothing differs (after a change to it)
 *   --yes            don't ask first
 *   --reboot         then reboot the ones that wait for it (a new kernel, or a new unit's sandbox)
 *   --drop-players   reboot a machine with hunters on it
 *
 * Machines are changed one after another, each checked before the next, so what goes wrong does so
 * on one. Releases don't come from here: .github/workflows/deploy.yml sends them.
 *
 * It logs in as root, with your own SSH key.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";
import {
  driftOf,
  isWatched,
  linksKept,
  linksOf,
  linksWanted,
  needsReboot,
  odd,
  parseFacts,
  playersOf,
  troubles,
  unequalSecrets,
  wantedOf,
  type Drift,
  type Facts,
} from "./servers/check.js";
import {
  idOf,
  OPTIONAL,
  SERVERS,
  secretsOf,
  settingsOf,
  type ServerEntry,
} from "./servers/list.js";
import { Lost, Machine } from "./servers/remote.js";

const DEPLOY = fileURLToPath(new URL("../deploy/", import.meta.url));
const STATUS_PORT = 27314;
const USAGE =
  "usage: servers status | apply [--again] | set <NAME> | unset <NAME> | patch [--reboot [--drop-players]]  [--only sg,us,eu] [--yes]";

class Refused extends Error {}

async function ask(question: string, hidden = false): Promise<string> {
  if (!process.stdin.isTTY) throw new Refused(`${question.trim()} There's no terminal to ask on.`);
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const lines = createInterface({
    input: process.stdin,
    output: hidden ? silent : process.stderr,
    terminal: true,
  });
  lines.on("SIGINT", () => {
    lines.close();
    process.exit(130);
  });
  // Only now is the terminal's own echo off.
  if (hidden) process.stderr.write(question);
  // A value pasted over several lines: only the first would be taken.
  let more = false;
  lines.on("line", () => (more = true));
  try {
    const answer = await lines.question(hidden ? "" : question);
    if (hidden) {
      await sleep(200);
      if (more || lines.line) throw new Refused("That was more than one line. Nothing changed.");
    }
    return answer;
  } finally {
    lines.close();
    if (hidden) process.stderr.write("\n");
  }
}

/** Whether what players and Route 53's health check reach answers. */
const reachable = (server: ServerEntry) =>
  fetch(`http://${server.host}:${STATUS_PORT}/status`, { signal: AbortSignal.timeout(5000) }).then(
    (response) => response.ok,
    () => false,
  );

/** What to say if what's here isn't what's on main: an old checkout would put old files back. */
function unlikeMain(): string | undefined {
  const git = (...args: string[]) =>
    spawnSync("git", ["-C", DEPLOY, ...args], { timeout: 20_000, stdio: "ignore" }).status;
  const paths = [DEPLOY, fileURLToPath(new URL("servers/", import.meta.url))];
  if (git("fetch", "--quiet", "origin", "main") !== 0)
    return "Couldn't ask GitHub whether deploy/ and list.ts here are main's.";
  const more = spawnSync("git", [
    "-C",
    DEPLOY,
    "ls-files",
    "--others",
    "--exclude-standard",
    ...paths,
  ]);
  return git("diff", "--quiet", "FETCH_HEAD", "--", ...paths) === 0 && more.stdout.length === 0
    ? undefined
    : "NOT main's: deploy/ or scripts/servers/ here differ from it (git diff origin/main). Is this checkout old?";
}

const open = (facts: Facts) => facts.values.get("public") === "answers";

/** Not on a new machine, where it starts with the first release, nor where somebody stopped it. */
const runs = (facts: Facts) =>
  facts.values.has("current") && facts.values.get("service") !== "inactive";

export async function main(all: ServerEntry[], argv: string[]): Promise<number> {
  const { values: options, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      only: { type: "string" },
      again: { type: "boolean", default: false },
      yes: { type: "boolean", default: false },
      reboot: { type: "boolean", default: false },
      "drop-players": { type: "boolean", default: false },
    },
  });
  const [command, name, ...extra] = positionals;
  if (extra.length > 0 || (name !== undefined) !== (command === "set" || command === "unset"))
    throw new Refused(USAGE);
  if (
    (options.again && command !== "apply") ||
    (options.reboot && command !== "patch") ||
    (options["drop-players"] && !options.reboot)
  )
    throw new Refused(USAGE);
  const only = options.only?.split(",");
  const unknown = only?.find((n) => !all.some((server) => server.name === n));
  if (unknown !== undefined) throw new Refused(`There's no server "${unknown}". ${USAGE}`);
  let servers = all.filter((server) => !only || only.includes(server.name));

  const wanted = wantedOf(DEPLOY);
  const salt = randomBytes(16).toString("hex");
  const read = async (machine: Machine) => {
    const [said, open] = await Promise.all([machine.facts(salt), reachable(machine.server)]);
    try {
      const facts = parseFacts(said);
      facts.values.set("public", open ? "answers" : "SILENT");
      return facts;
    } catch (error) {
      throw new Error(`${machine.server.name}: ${(error as Error).message}`, { cause: error });
    }
  };
  const on = <T>(server: ServerEntry, use: (machine: Machine) => Promise<T>) =>
    Machine.with(server, DEPLOY, use);
  /** How each is. `servers` are those that answered from then on; `lost` says why the others didn't. */
  const look = async () => {
    const got = await Promise.allSettled(servers.map((server) => on(server, read)));
    servers = servers.filter((_, i) => got[i]!.status === "fulfilled");
    return {
      facts: got.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])),
      lost: got.flatMap((r) => (r.status === "rejected" ? [(r.reason as Error).message] : [])),
    };
  };
  const readAll = async () => {
    const { facts, lost } = await look();
    if (lost.length > 0)
      throw new Refused(`${lost.join("\n")}\nNothing changed. --only names the others.`);
    return facts;
  };
  const drifts = (facts: Facts[]) =>
    servers.map((server, i) => driftOf(server, facts[i]!, wanted, salt));
  const confirm = async (question: string) => {
    if (!options.yes && !/^y(es)?$/i.test(await ask(`${question} [y/N] `)))
      throw new Refused("Not done.");
  };

  /** Looks at a server until it's well, for a while: links take some seconds to come back. */
  const settle = async (
    server: ServerEntry,
    machine: Machine,
    before: Facts,
    links: number[],
  ): Promise<Facts> => {
    if (!runs(before)) return read(machine);
    for (let left = 12; ; left--) {
      let wrong: string[];
      try {
        const now = await read(machine);
        wrong = troubles(before, now, links, open(now) || !open(before));
        if (wrong.length === 0) return now;
      } catch (error) {
        // One look that failed says nothing of the server.
        wrong = [(error as Error).message];
      }
      if (left === 0) throw new Error(`${server.name} isn't well: ${wrong.join("; ")}`);
      await sleep(5000);
    }
  };

  /** Whether a release is being watched, on any server: each one's watch looks at its links. */
  const watched = async () => {
    const got = await Promise.allSettled(all.map((server) => on(server, read)));
    if (got.some((r) => r.status === "fulfilled" && isWatched(r.value))) return true;
    const silent = all.filter((_, i) => got[i]!.status === "rejected").map((s) => s.name);
    if (silent.length > 0) {
      const what = `${silent.join(", ")} can't be asked whether a release is being watched there.`;
      if (options.yes) console.log(`  ${what}`);
      else await confirm(`${what} Go on?`);
    }
    return false;
  };

  /** Before what parts servers. */
  const notWatched = async () => {
    if (await watched())
      throw new Refused(
        "Nothing changed: a release may be being watched (for 20 minutes after it), and servers that part would have it put back. Try later.",
      );
  };

  /** One after another, and none after one that fails. */
  const inTurn = async (all: ServerEntry[], use: (server: ServerEntry) => Promise<void>) => {
    for (const [i, server] of all.entries())
      try {
        await use(server);
      } catch (error) {
        const after = all.slice(i + 1).map((s) => s.name);
        if (after.length === 0) throw error;
        throw new Error(`${(error as Error).message}\nNot begun: ${after.join(", ")}.`, {
          cause: error,
        });
      }
  };

  /** Prints the lines of a script's that say what it did. */
  const tell = (said: string) => {
    for (const line of said.split("\n"))
      if (/^(changed|reloaded|NOT|Packages that will be upgraded|No packages found) ?/.test(line))
        console.log(`  ${line}`);
  };

  /** setup.sh on one server. */
  const setUp = (server: ServerEntry) =>
    on(server, async (machine) => {
      console.log(`\n${server.name}: setting up`);
      // As it is now: the first look may be long ago.
      const before = await read(machine);
      tell(await machine.change("setup.sh", [], settingsOf(server)));
      const now = await settle(server, machine, before, linksKept(before, server, all));
      const left = driftOf(server, now, wanted, salt).filter((d) => d.fix === "apply");
      if (left.length > 0)
        throw new Error(`${server.name} still differs: ${left.map((d) => d.what).join("; ")}`);
      if (runs(now)) console.log(`  well, with ${playersOf(now)} players`);
    });

  switch (command) {
    case "status": {
      const { facts, lost } = await look();
      const well = servers.length > 0 && report(all, servers, facts, drifts(facts));
      for (const line of lost) console.log(line);
      if (!well || lost.length > 0) return 1;
      console.log("Every machine is well, and as deploy/ and list.ts say.");
      return 0;
    }

    case "apply": {
      const facts = await readAll();
      const todo = drifts(facts).map((list) => list.filter((d) => d.fix === "apply"));
      const unlike = unlikeMain();
      if (unlike) console.log(`${unlike}\n`);
      list(servers, drifts(facts));
      const now = servers.map((_, i) => options.again || todo[i]!.length > 0);
      if (!now.includes(true)) {
        console.log("There's nothing for apply to do.");
        return 0;
      }
      await confirm(
        `Run setup.sh on ${servers
          .filter((_, i) => now[i])
          .map((s) => s.name)
          .join(", ")}, one at a time? Nobody is dropped.`,
      );
      // A new machine has no links yet.
      const parts = todo.some((list, i) => runs(facts[i]!) && list.some((d) => d.parts));
      if (parts) await notWatched();
      await inTurn(
        servers.filter((_, i) => now[i]),
        setUp,
      );
      // New links have come up only once both ends know of them.
      if (parts)
        for (const server of servers)
          await on(server, async (machine) =>
            settle(server, machine, await read(machine), linksWanted(server, servers, facts)),
          );
      return 0;
    }

    case "set": {
      const has = all.filter((server) => secretsOf(server).includes(name!));
      if (has.length === 0)
        throw new Refused(
          `list.ts has no secret ${name}. Settings that aren't secret go there, then: apply.`,
        );
      const hasnt = servers.filter((server) => only && !has.includes(server));
      if (hasnt.length > 0)
        throw new Refused(`${name} isn't for ${hasnt.map((s) => s.name).join(", ")}.`);
      servers = has.filter((server) => servers.includes(server));
      const without = has.filter((server) => !servers.includes(server)).map((s) => s.name);
      const value = (
        process.stdin.isTTY ? await ask(`${name}: `, true) : await text(process.stdin)
      ).trim();
      // systemd would read quotes and backslashes as its own.
      if (!value || /[\r\n"'\\]/.test(value))
        throw new Refused(`${name} has to be one line, with no quotes or backslashes.`);
      const facts = await readAll();
      // From a pipe there's nobody to ask, and the value was given on purpose.
      if (process.stdin.isTTY)
        await confirm(
          `Set ${name} on ${servers.map((s) => s.name).join(", ")}? Nobody is dropped.`,
        );
      // Nothing but this setting, so that all have it within seconds: until the last does, a new
      // PEER_SECRET parts the servers.
      const parts = name === "PEER_SECRET";
      if (parts) await notWatched();
      const done: string[] = [];
      const befores: Facts[] = [];
      try {
        for (const server of servers) {
          await on(server, async (machine) => {
            console.log(`\n${server.name}: setting ${name}`);
            const before = await read(machine);
            befores.push(before);
            tell(await machine.change("service.sh", ["settings"], { [name!]: value }));
            done.push(server.name);
            if (!parts) await settle(server, machine, before, linksKept(before, server, all));
          });
        }
        if (parts)
          for (const [i, server] of servers.entries())
            await on(server, (machine) =>
              settle(server, machine, befores[i]!, linksWanted(server, servers, facts)),
            );
      } catch (error) {
        const left = servers.map((s) => s.name).filter((n) => !done.includes(n));
        const unknown = error instanceof Lost ? left.shift() : undefined;
        throw new Error(
          [
            (error as Error).message,
            `${name} is new on ${done.join(", ") || "none"}${unknown ? `, maybe on ${unknown}` : ""}${left.length > 0 ? `, and as it was on ${left.join(", ")}` : ""}.`,
            // Refused by the first, it would be again.
            ...(unknown || (done.length > 0 && done.length < servers.length)
              ? ["Run this again with the same value."]
              : []),
          ].join("\n"),
          { cause: error },
        );
      }
      if (without.length > 0)
        console.log(`\nNOT on ${without.join(", ")}, with the old one still.`);
      console.log(`\n${name} is set. Keep a copy in the password manager.`);
      return 0;
    }

    case "unset": {
      const listed = (server: ServerEntry) =>
        name! in settingsOf(server) || (secretsOf(server).includes(name!) && !OPTIONAL.has(name!));
      const still = servers.filter(listed).map((s) => s.name);
      const facts = await readAll();
      const has = servers.filter((server, i) => !listed(server) && facts[i]!.settings.has(name!));
      if (still.length > 0) console.log(`It stays on ${still.join(", ")}, where list.ts has it.`);
      if (has.length === 0) {
        console.log(`There's no other ${name}.`);
        return 0;
      }
      await confirm(`Take ${name} out on ${has.map((s) => s.name).join(", ")}? Nobody is dropped.`);
      await inTurn(has, (server) =>
        on(server, async (machine) => {
          console.log(`\n${server.name}: taking ${name} out`);
          const before = await read(machine);
          tell(await machine.change("service.sh", ["settings"], { [name!]: undefined }));
          await settle(server, machine, before, linksKept(before, server, all));
        }),
      );
      return 0;
    }

    case "patch": {
      const facts = await readAll();
      const dropped = servers.flatMap((server, i) => {
        const players = needsReboot(facts[i]!) ? playersOf(facts[i]!) : 0;
        return players > 0 ? [`${players} on ${server.name}`] : [];
      });
      if (options["drop-players"])
        console.log(
          `A reboot drops everyone on the machine${dropped.length > 0 ? `: now ${dropped.join(", ")}` : ""}.`,
        );
      await confirm(
        `Update ${servers.map((s) => s.name).join(", ")}, one at a time${options.reboot ? `, and reboot those that need it` : ""}?`,
      );
      const waiting: string[] = [];
      try {
        await inTurn(servers, async (server) => {
          let before!: Facts;
          const now = await on(server, async (machine) => {
            console.log(`\n${server.name}: updating`);
            before = await read(machine);
            tell(await machine.change("patch.sh"));
            const patched = await settle(server, machine, before, linksKept(before, server, all));
            console.log(`  well, on Node ${patched.values.get("node")}`);
            if (!needsReboot(patched)) return patched;
            const wait = (why: string) =>
              void waiting.push(`${server.name} waits for a reboot${why}`);
            if (!options.reboot) wait(": patch --reboot");
            else if (await watched())
              wait(
                ", not done as a release may be being watched (for 20 minutes after it): try later",
              );
            else {
              const not = await machine.reboot(options["drop-players"]);
              if (not === undefined) {
                console.log("  rebooting");
                return undefined;
              }
              wait(`, not done: ${not}. Try later, or for players add --drop-players`);
            }
            return patched;
          });
          if (!now) await returned(server, before);
        });
      } finally {
        for (const line of waiting) console.log(line);
      }
      return options.reboot && waiting.length > 0 ? 1 : 0;
    }

    default:
      throw new Refused(USAGE);
  }

  /** Waits for a machine to be back from a reboot, and well. */
  async function returned(server: ServerEntry, before: Facts) {
    const until = Date.now() + 5 * 60_000;
    let why = "it hasn't gone down";
    while (Date.now() < until) {
      await sleep(5000);
      try {
        const now = await on(server, read);
        if (now.values.get("boot") === before.values.get("boot")) {
          why = "it hasn't gone down";
          continue;
        }
        const wrong = runs(before)
          ? troubles(before, now, linksKept(before, server, all), open(now) || !open(before), true)
          : [];
        if (needsReboot(now)) wrong.push("it still waits for a reboot");
        if (wrong.length === 0) {
          console.log(`  back, on kernel ${now.values.get("kernel")}`);
          return;
        }
        why = wrong.join("; ");
      } catch (error) {
        why = (error as Error).message;
      }
    }
    throw new Error(`${server.name} isn't well 5 minutes after its reboot: ${why}`);
  }
}

function list(servers: ServerEntry[], drifts: Drift[][]) {
  for (const [i, server] of servers.entries())
    for (const { what, fix } of drifts[i]!)
      console.log(
        `${server.name}: ${what}${fix === "apply" ? "" : ` (${fix === "hand" ? "by hand" : fix})`}`,
      );
}

/** Prints how the servers are, side by side; true if none differs from what it should be. */
function report(
  all: ServerEntry[],
  servers: ServerEntry[],
  facts: Facts[],
  drifts: Drift[][],
): boolean {
  const value = (name: string) => facts.map((f) => f.values.get(name) ?? "-");
  // The second: whether they should all be the same.
  const rows: [string, string[], boolean][] = [
    ["release", facts.map((f) => f.stats?.release.slice(0, 9) ?? "none"), true],
    ["service", value("service"), true],
    ["public port", value("public"), true],
    ["links", facts.map((f) => linksOf(f).join(" ") || "none"), false],
    ["players", facts.map((f) => String(playersOf(f))), false],
    ["errors", facts.map((f) => String(f.stats?.totals.errors ?? "-")), false],
    ["Node", value("node"), true],
    ["system", value("os"), true],
    ["kernel", value("kernel"), true],
    ["TCP", value("congestion"), true],
    ["swap", value("swap"), false],
    ["updates left", value("updates"), false],
  ];
  const cells = [
    ["", ...servers.map((server) => server.name)],
    ...rows.map(([label, row, same]) => {
      const out = same ? odd(row) : [];
      return [label, ...row.map((cell, i) => (out[i] ? `${cell} *` : cell))];
    }),
  ];
  const widths = cells[0]!.map((_, i) => Math.max(...cells.map((row) => row[i]!.length)));
  for (const row of cells)
    console.log(
      row
        .map((c, i) => c.padEnd(widths[i]!))
        .join("  ")
        .trimEnd(),
    );
  if (rows.some(([, row, same]) => same && odd(row).includes(true)))
    console.log("* unlike the others");
  console.log();

  list(servers, drifts);
  const unequal = unequalSecrets(facts);
  for (const name of unequal) console.log(`${name} isn't the same everywhere (set ${name})`);
  let well = true;
  for (const [i, server] of servers.entries()) {
    const links = all.filter((other) => other !== server).map(idOf);
    if (facts[i]!.values.has("busy")) {
      console.log(`${server.name}: something begun from here is still running there`);
      well = false;
    }
    // Compared with itself: how it is, not what became of it.
    for (const what of troubles(facts[i]!, facts[i]!, links, open(facts[i]!))) {
      console.log(`${server.name}: ${what}`);
      well = false;
    }
  }
  const alike = unequal.length === 0 && drifts.every((d) => d.length === 0);
  return well && alike;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(SERVERS, process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = error instanceof Refused ? 2 : 1;
  }
}
