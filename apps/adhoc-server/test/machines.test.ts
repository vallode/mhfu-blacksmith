import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  driftOf,
  isWatched,
  linksKept,
  odd,
  parseFacts,
  playersOf,
  troubles,
  unequalSecrets,
  wantedOf,
} from "../scripts/servers/check.js";
import { SERVERS, secretsOf, settingsOf, type ServerEntry } from "../scripts/servers/list.js";
import { parsePeers, parseServerId } from "../src/peers.js";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const WANTED = wantedOf(at("../deploy/"));
const SALT = "salt";
const hash = (value: string) =>
  createHash("sha256")
    .update(SALT + value)
    .digest("hex");

const stats = (over: object = {}) =>
  JSON.stringify({
    release: "abc",
    startedAt: 1,
    inherited: {},
    totals: { errors: 0 },
    clients: {
      a: { logins: 1 },
      b: { logins: 0 },
      c: { logins: 1, server: 0 },
    },
    peers: [
      { id: 1, linked: true, connected: true },
      // Broken moments ago.
      { id: 2, linked: true, connected: false },
    ],
    ...over,
  });

/** facts.sh's lines on a machine that's as it should be. */
function lines(server: ServerEntry): string[] {
  return [
    ...[...WANTED.files].map(([dest, is]) => `file ${dest} ${is}`),
    "env-mode 600 root:root",
    ...[...WANTED.sysctl].map(([name, is]) => `sysctl ${name} ${is}`),
    `swapfile ${WANTED.swap} 600`,
    "daily-updates enabled",
    "lock deploy",
    "deploy-key 600 deploy 0",
    `node v${WANTED.node}.1.0`,
    "passwords off",
    "enabled enabled",
    "stale ",
    ...Object.entries(settingsOf(server)).map(([name, value]) => `setting ${name} ${hash(value)}`),
    ...secretsOf(server).map((name) => `setting ${name} ${hash(`the ${name}`)}`),
    "service active",
    "current abc",
    `stats ${stats()}`,
  ];
}
const facts = (all: string[]) => parseFacts(all.join("\n"));
const eu = SERVERS.find((server) => server.name === "eu")!;

test("the list has the servers deploy.yml sends releases to, one home, and no secret's value", () => {
  const workflow = readFileSync(at("../../../.github/workflows/deploy.yml"), "utf8");
  const deployed = /^ +server: \[(.+)\]$/m.exec(workflow)![1]!.split(", ");
  assert.deepEqual(deployed.sort(), SERVERS.map((server) => server.environment).sort());
  const ids = SERVERS.map((server) => parseServerId(settingsOf(server).SERVER_ID));
  assert.deepEqual([...ids].sort(), [0, 1, 2]);
  for (const [i, server] of SERVERS.entries()) {
    // Each knows all those below it.
    const below = parsePeers(settingsOf(server).PEERS, ids[i]!).map((peer) => peer.id);
    assert.deepEqual(below.sort(), ids.filter((id) => id < ids[i]!).sort());
    for (const name of secretsOf(server)) assert.ok(!(name in settingsOf(server)), name);
    // systemd reads quotes and backslashes as its own.
    for (const value of Object.values(settingsOf(server))) assert.doesNotMatch(value, /["'\\\n]/);
    for (const name of Object.keys(settingsOf(server)))
      assert.doesNotMatch(name, /SECRET|WEBHOOK|TEAM_ACCOUNTS/);
  }
});

test("a machine as it should be has no drift", () => {
  for (const server of SERVERS)
    assert.deepEqual(driftOf(server, facts(lines(server)), WANTED, SALT), []);
});

test("what differs is named, with what puts it right", () => {
  const unit = "/etc/systemd/system/adhoc-server.service";
  const changed = lines(eu)
    .filter((line) => !line.includes("sudoers") && !line.startsWith("setting LINK_SECRET"))
    .map((line) => {
      if (line.includes(unit)) return `file ${unit} 644 root:root 0123`;
      if (line.startsWith("deploy-key")) return "deploy-key 600 root 0";
      if (line.startsWith("setting API_LOCAL")) return `setting API_LOCAL ${hash("0")}`;
      return line
        .replace("env-mode 600", "env-mode 644")
        .replace(/^swapfile .*/, "swapfile 2516582400");
    })
    .concat(
      "setting FLUSH_MS 00",
      "reboot yes",
      "stale node settings",
      "lock root",
      "passwords on",
      "sysctl net.ipv4.tcp_congestion_control bbr",
      "old-unit yes",
      "node v24.9.0",
      "sshd-stale yes",
    );
  const drift = driftOf(eu, facts(changed), WANTED, SALT);
  assert.deepEqual(
    drift.map(({ what, fix }) => `${fix}: ${what.split(" ").slice(0, 2).join(" ")}`),
    [
      "apply: /etc/sudoers.d/adhoc-server is",
      `apply: ${unit} differs`,
      "apply: API_LOCAL isn't",
      "set: LINK_SECRET isn't",
      "unset: FLUSH_MS is",
      "apply: the settings",
      "apply: net.ipv4.tcp_congestion_control is",
      "apply: Node is",
      "apply: its swap",
      "apply: its lock",
      "apply: the deploy",
      "hand: sshd takes",
      "apply: sshd runs",
      "apply: the server",
      "patch --reboot: an update",
      "patch --reboot: the server",
    ],
  );
});

test("a unit's lines wait for a restart, but for those a reload applies", (t) => {
  const unit = readFileSync(at("../deploy/adhoc-server.service"), "utf8");
  const lib = readFileSync(at("../deploy/lib.sh"), "utf8");
  const startLines = lib.match(/^start_lines\(\) \{\n[^]*?^\}/m)![0];
  const dir = mkdtempSync(join(tmpdir(), "unit-lines-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const lines = (text: string) => {
    // A file: Linux can't open a socket, which a child's stdin is, through /dev/stdin.
    writeFileSync(join(dir, "unit"), text);
    return spawnSync("sh", ["-c", `${startLines}\nstart_lines "$1"`, "sh", join(dir, "unit")], {
      encoding: "utf8",
    }).stdout;
  };
  const waits = (from: RegExp | string, to: string) => {
    const changed = unit.replace(from, to);
    assert.notEqual(changed, unit);
    return lines(changed) !== lines(unit);
  };
  assert.match(lines(unit), /^ProtectSystem=strict$/m);
  assert.ok(waits(" AF_NETLINK\n", "\n"));
  assert.ok(waits("ExecStart=/usr/bin/node", "ExecStart=/usr/bin/node --max-old-space-size=512"));
  assert.ok(waits("User=adhoc", "User=other"));
  assert.ok(waits("ProtectHome=true", "ProtectHome=read-only"));
  assert.ok(waits("StateDirectory=adhoc-server", "StateDirectory=adhoc-server more"));
  assert.ok(waits("[Install]", "ProtectProc=invisible\n\n[Install]"));
  assert.ok(waits("[Install]", "MemoryDenyWriteExecute=true\n\n[Install]"));
  assert.ok(waits("[Install]", "ExecPaths=/usr\n\n[Install]"));
  assert.ok(!waits("[Install]", "Environment=A=1\n\n[Install]"));
  assert.ok(!waits("MemoryMax=60%", "MemoryMax=50%"));
  assert.ok(!waits(/^ExecStartPre=.*\n/m, ""));
  assert.ok(!waits("Restart=always", "Restart=no"));
  assert.ok(!waits("[Unit]", "# Said otherwise.\n[Unit]"));
});

test("a server waits for a restart if it was started with another unit, or before the unit said", (t) => {
  const text = readFileSync(at("../deploy/adhoc-server.service"), "utf8");
  const lib = readFileSync(at("../deploy/lib.sh"), "utf8");
  const [, installed, copy] = text.match(/^ExecStartPre=.* (\S+) (\S+)$/m)!;
  assert.equal(lib.match(/^UNIT=(.*)$/m)![1], installed);
  assert.equal(lib.match(/^STARTED=(.*)$/m)![1], copy);
  const functions = lib.match(/^(start_lines|old_unit)\(\) \{\n[^]*?^\}/gm)!.join("\n");
  const dir = mkdtempSync(join(tmpdir(), "old-unit-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const waits = (unit: string, started?: string, pid = 1) => {
    // The path in the unit is the one it's looked for by.
    const [UNIT, STARTED] = [join(dir, "unit"), join(dir, "started")];
    writeFileSync(UNIT, unit.replaceAll(copy!, STARTED));
    rmSync(STARTED, { force: true });
    if (started !== undefined) writeFileSync(STARTED, started);
    return (
      spawnSync("sh", ["-c", `systemctl() { echo ${pid}; }\n${functions}\nold_unit`], {
        env: { ...process.env, UNIT, STARTED },
      }).status === 0
    );
  };
  const before = text.replace(/^ExecStartPre=.*\n/m, "");
  const other = text.replace("ProtectHome=true\n", "");
  assert.equal(waits(text, text), false);
  assert.equal(waits(text, before), false);
  assert.equal(waits(text, other), true);
  assert.equal(waits(text), true);
  // Stopped: it starts with the unit as it is. And one from before the copy: `apply` comes first.
  assert.equal(waits(text, other, 0), false);
  assert.equal(waits(before), false);
});

test("facts.sh gives the server's stats as they are, whatever a hunter is called", () => {
  const line = readFileSync(at("../deploy/facts.sh"), "utf8").match(/^stats=.*\n.*$/m)![0];
  const said = stats({ clients: { a: { logins: 1, name: String.raw`a\x\c` + "\n" } } });
  // As Debian's sh, whose echo isn't bash's.
  const ran = spawnSync("dash", ["-c", `curl() { printf %s "$SAID"; }\n${line}`], {
    env: { ...process.env, SAID: said },
    encoding: "utf8",
  });
  assert.equal(ran.stdout, `stats ${said}\n`);
  // Cut off partway.
  const cut = spawnSync("dash", ["-c", `curl() { printf '{"rel'; return 28; }\n${line}`], {
    encoding: "utf8",
  });
  assert.equal(cut.stdout, "stats null\n");
});

test("a shared secret that isn't the same everywhere is named", () => {
  const all = SERVERS.map((server) => facts(lines(server)));
  assert.deepEqual(unequalSecrets(all), []);
  all[1]!.settings.set("TEAM_ACCOUNTS", "other");
  assert.deepEqual(unequalSecrets(all), ["TEAM_ACCOUNTS"]);
  // A server does without it, but then all do.
  all[1]!.settings.delete("TEAM_ACCOUNTS");
  assert.deepEqual(driftOf(SERVERS[1]!, all[1]!, WANTED, SALT), []);
  assert.deepEqual(unequalSecrets(all), ["TEAM_ACCOUNTS"]);
  for (const one of all) one.settings.delete("TEAM_ACCOUNTS");
  assert.deepEqual(unequalSecrets(all), []);
});

test("after a change: down, silent, unlinked or started afresh is trouble; a reload isn't", () => {
  const before = facts(lines(eu));
  const now = (over: object, more: string[] = []) =>
    facts([...lines(eu).filter((l) => !l.startsWith("stats ")), `stats ${stats(over)}`, ...more]);
  assert.equal(playersOf(before), 1);
  assert.deepEqual(troubles(before, now({ startedAt: 2 }), [1], true), []);
  assert.match(troubles(before, before, [1, 2], true).join(), /server 2/);
  assert.match(troubles(before, before, [], false).join(), /public/);
  assert.match(troubles(before, now({ release: "old" }), [], true).join(), /current release/);
  const afresh = now({ startedAt: 2, inherited: null });
  assert.match(troubles(before, afresh, [], true).join(), /afresh/);
  assert.deepEqual(troubles(before, afresh, [], true, true), []);
  const down = facts(["service failed", "stats null"]);
  assert.equal(troubles(before, down, [1], false).length, 2);
});

test("a link that the list no longer makes isn't waited for", () => {
  const us = SERVERS.find((server) => server.name === "us")!;
  const linkedTo = (...ids: number[]) => {
    const peers = ids.map((id) => ({ id, linked: true, connected: true }));
    return facts(["service active", `stats ${stats({ peers })}`]);
  };
  assert.deepEqual(linksKept(linkedTo(0, 1), us, SERVERS), [0, 1]);
  const without = { ...us, settings: { ...us.settings, PEERS: "0=eu.adhoc.vallode.com" } };
  assert.deepEqual(linksKept(linkedTo(0, 1), without, [eu, without]), [0]);
  // Called by the other.
  assert.deepEqual(linksKept(linkedTo(2), eu, SERVERS), [2]);
});

test("a release is watched for some minutes", () => {
  assert.equal(isWatched(facts(["service active", "released 900"])), true);
  assert.equal(isWatched(facts(["service active", "released 6000"])), false);
  assert.equal(isWatched(facts(["service active"])), false);
});

test("the odd one out is marked, not the rest", () => {
  assert.deepEqual(odd(["a", "b", "a"]), [false, true, false]);
  assert.deepEqual(odd(["a", "a", "a"]), [false, false, false]);
  assert.deepEqual(odd([]), []);
});
