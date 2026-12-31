/** What a machine is like (deploy/facts.sh), against what it should be and what it was. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { idOf, OPTIONAL, SHARED, secretsOf, settingsOf, type ServerEntry } from "./list.js";

/** What's read of the server's own /stats. */
interface Stats {
  release: string;
  startedAt: number;
  /** The totals it took over in a reload; null: it was started, not reloaded. */
  inherited: object | null;
  totals: { errors: number };
  /** By MAC. */
  clients: Record<string, { server?: number | null; logins: number }>;
  peers?: { id: number; linked: boolean; connected: boolean }[];
}

export interface Facts {
  /** Mode and hash of each of files.txt's files that's there. */
  files: Map<string, string>;
  settings: Map<string, string>;
  sysctl: Map<string, string>;
  /** The rest of facts.sh's lines, and "public": whether its status port was reached from here. */
  values: Map<string, string>;
  stats: Stats | null;
}

export function parseFacts(text: string): Facts {
  const facts: Facts = {
    files: new Map(),
    settings: new Map(),
    sysctl: new Map(),
    values: new Map(),
    stats: null,
  };
  for (const line of text.split("\n")) {
    const space = line.indexOf(" ");
    if (space < 0) continue;
    const name = line.slice(0, space);
    const rest = line.slice(space + 1);
    const [first = "", ...more] = rest.split(" ");
    if (name === "file") facts.files.set(first, more.join(" "));
    else if (name === "setting") facts.settings.set(first, more.join(" "));
    else if (name === "sysctl") facts.sysctl.set(first, more.join(" "));
    else if (name === "stats") facts.stats = JSON.parse(rest) as Stats | null;
    else facts.values.set(name, rest);
  }
  if (!facts.values.has("service")) throw new Error("the machine didn't say how it is");
  return facts;
}

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

/** Where each of deploy/files.txt's files goes, and its mode and hash as facts.sh gives them. */
export function wantedFiles(deployDir: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const line of readFileSync(join(deployDir, "files.txt"), "utf8").split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const [mode, file, dest] = line.split(" ");
    files.set(dest!, `${mode} root:root ${sha256(readFileSync(join(deployDir, file!)))}`);
  }
  return files;
}

/** The kernel's settings in deploy/files/sysctl.conf. */
export function wantedSysctl(deployDir: string): Map<string, string> {
  const text = readFileSync(join(deployDir, "files/sysctl.conf"), "utf8");
  return new Map(
    [...text.matchAll(/^([a-z][\w.]*) *= *(.+)$/gm)].map((found) => [found[1]!, found[2]!.trim()]),
  );
}

/** What deploy/ says of every machine. */
export interface Wanted {
  files: Map<string, string>;
  sysctl: Map<string, string>;
  swap: number;
  /** Node's major version. */
  node: string;
}
export const wantedOf = (deployDir: string): Wanted => ({
  files: wantedFiles(deployDir),
  sysctl: wantedSysctl(deployDir),
  swap: wantedSwap(deployDir),
  node: wantedNode(deployDir),
});

/** The size of the swap file setup.sh makes, in bytes. */
export function wantedSwap(deployDir: string): number {
  const mb = /^SWAP_MB=(\d+)$/m.exec(readFileSync(join(deployDir, "lib.sh"), "utf8"));
  if (!mb) throw new Error("lib.sh doesn't say how much swap it makes");
  return Number(mb[1]) * 1048576;
}

/** The Node that deploy/files/nodesource.sources has setup.sh install. */
function wantedNode(deployDir: string): string {
  const text = readFileSync(join(deployDir, "files/nodesource.sources"), "utf8");
  const major = /\/node_(\d+)\.x/.exec(text);
  if (!major) throw new Error("nodesource.sources doesn't say which Node");
  return major[1]!;
}

export interface Drift {
  what: string;
  /** What puts it right. "hand": nothing here does. */
  fix: "apply" | "set" | "unset" | "patch --reboot" | "hand";
  /** Links go or come with it. */
  parts?: boolean;
}

/** How a machine differs from what the repository says. */
export function driftOf(
  server: ServerEntry,
  facts: Facts,
  { files, sysctl, swap, node }: Wanted,
  salt: string,
): Drift[] {
  const drift: Drift[] = [];
  const value = (name: string) => facts.values.get(name) ?? "";
  const apply = (what: string) => drift.push({ what, fix: "apply" });
  for (const [dest, wanted] of files) {
    const is = facts.files.get(dest);
    if (is !== wanted)
      drift.push({ what: `${dest} ${is ? "differs" : "is missing"}`, fix: "apply" });
  }
  const settings = settingsOf(server);
  const secrets = secretsOf(server);
  for (const [name, value] of Object.entries(settings)) {
    const is = facts.settings.get(name);
    if (is !== sha256(salt + value))
      drift.push({
        what: `${name} ${is ? "isn't" : "isn't set to"} ${value}`,
        fix: "apply",
        parts: name === "PEERS" || name === "SERVER_ID",
      });
  }
  for (const name of secrets)
    if (!facts.settings.has(name) && !OPTIONAL.has(name))
      drift.push({ what: `${name} isn't set`, fix: "set" });
  for (const name of facts.settings.keys())
    if (!(name in settings) && !secrets.includes(name))
      drift.push({ what: `${name} is set, and list.ts doesn't have it`, fix: "unset" });
  if (value("env-mode") !== "600 root:root" && facts.settings.size > 0)
    apply(`the settings are ${value("env-mode")}'s, not 600 root:root`);
  for (const [name, wanted] of sysctl)
    if (facts.sysctl.get(name) !== wanted)
      apply(`${name} is ${facts.sysctl.get(name)}, not ${wanted}`);
  if (!value("node").startsWith(`v${node}.`)) apply(`Node is ${value("node")}, not ${node}`);
  if (value("swapfile") !== `${swap} 600`)
    apply(`its swap file isn't ${swap / 2 ** 30} GB, or isn't on for good`);
  if (value("daily-updates") !== "enabled") apply("its daily updates are off");
  if (value("lock") !== "deploy" && value("lock") !== "none")
    apply("its lock isn't deploy's, so no release gets in");
  const [mode, owner, others] = value("deploy-key").split(" ");
  if (others !== "0")
    drift.push({
      what: others ? "the deploy key can do more than send releases" : "it has no deploy key",
      fix: "hand",
    });
  else if (mode !== "600" || owner !== "deploy")
    apply(`the deploy key's file is ${owner}'s with mode ${mode}, not deploy's with 600`);
  if (value("passwords") !== "off")
    drift.push({
      what:
        value("passwords") === "on"
          ? "sshd takes passwords"
          : "sshd doesn't say if it takes passwords",
      fix: "hand",
    });
  if (facts.values.has("sshd-stale")) apply("sshd runs on its settings from before a change");
  if (value("enabled") !== "enabled") apply("the service doesn't start with the machine");
  if (value("stale"))
    apply(`the server runs on its ${value("stale").replaceAll(" ", " and ")} from before a change`);
  if (facts.values.has("reboot"))
    drift.push({ what: "an update waits for a reboot", fix: "patch --reboot" });
  if (facts.values.has("old-unit"))
    drift.push({
      what: "the server was started with older unit lines (its sandbox, say), which a reload keeps",
      fix: "patch --reboot",
    });
  return drift;
}

/** What a reload can't do: a new kernel, or the unit's sandbox. */
export const needsReboot = (facts: Facts) =>
  facts.values.has("reboot") || facts.values.has("old-unit");

/** The secrets that should be the same everywhere and aren't. */
export function unequalSecrets(all: Facts[]): string[] {
  return SHARED.secrets.filter(
    (name) =>
      new Set(all.flatMap((facts) => facts.settings.get(name) ?? (OPTIONAL.has(name) ? "" : [])))
        .size > 1,
  );
}

/** Of values that should be alike on every machine, the most common (the first of equals). */
export function odd(values: string[]): boolean[] {
  const count = (value: string) => values.filter((v) => v === value).length;
  const most = values.reduce((a, b) => (count(b) > count(a) ? b : a), values[0] ?? "");
  return values.map((value) => value !== most);
}

/**
 * Whether a release went out so lately that release.sh may still be watching it: to that, a reboot
 * is a crash, and the release goes back. (deploy.yml gives that watch 15 minutes.)
 */
export const isWatched = (facts: Facts) => Number(facts.values.get("released") ?? Infinity) < 1200;

/** Hunters on the machine itself, counted as release.sh does. */
export const playersOf = (facts: Facts) =>
  Object.values(facts.stats?.clients ?? {}).filter((c) => c.server == null && c.logins > 0).length;

/** (`linked` alone outlasts the connection by RESUME_MS, src/peer-session.ts, a reload included.) */
export const linksOf = (facts: Facts) =>
  (facts.stats?.peers ?? []).filter((peer) => peer.linked && peer.connected).map((peer) => peer.id);

/** The links it had, but for those the list no longer makes: one of the two has the other in PEERS. */
export function linksKept(before: Facts, server: ServerEntry, all: ServerEntry[]): number[] {
  const calls = (from: ServerEntry, to: ServerEntry) =>
    (settingsOf(from).PEERS ?? "").split(",").some((peer) => peer.startsWith(`${idOf(to)}=`));
  const made = all.filter((other) => calls(server, other) || calls(other, server)).map(idOf);
  return linksOf(before).filter((id) => made.includes(id));
}

/** The servers this one should be linked with: the others of these that run. */
export const linksWanted = (server: ServerEntry, servers: ServerEntry[], facts: Facts[]) =>
  servers.filter((other, i) => other !== server && facts[i]!.stats).map(idOf);

/** Whether the service was started since, rather than reloaded: that drops everyone on it. */
const startedAfresh = (before: Facts, now: Facts) =>
  !!before.stats &&
  !!now.stats &&
  before.stats.startedAt !== now.stats.startedAt &&
  now.stats.inherited == null;

/**
 * What's wrong with a server after something was done to it. `links`: the ones it must have.
 * `reachable`: whether its public status port answers, or didn't before either (a network that blocks it).
 */
export function troubles(
  before: Facts,
  now: Facts,
  links: number[],
  reachable: boolean,
  rebooted = false,
): string[] {
  const wrong: string[] = [];
  if (now.values.get("service") !== "active") wrong.push("systemd doesn't call the service active");
  if (!now.stats) return [...wrong, "the server doesn't answer"];
  if (now.stats.release !== now.values.get("current"))
    wrong.push("it doesn't run the current release");
  if (!reachable) wrong.push("its public status port doesn't answer");
  const linked = linksOf(now);
  for (const id of links) if (!linked.includes(id)) wrong.push(`it isn't linked with server ${id}`);
  if (!rebooted && startedAfresh(before, now))
    wrong.push("it started afresh, which dropped everyone on it");
  return wrong;
}
