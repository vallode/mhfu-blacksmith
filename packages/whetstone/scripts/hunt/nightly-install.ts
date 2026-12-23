/**
 * Has launchd run the nightly hunt: `tsx scripts/hunt/nightly-install.ts
 * install [--at 03:30] | uninstall | status`. The job runs from the hunts' own
 * checkout of origin/main, never from a worktree someone is working in.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { checkoutIn, fetchMain, HOME, repository, updateCheckout } from "./nightly.js";

export const LABEL = "com.vallode.whetstone-hunt";
const PLIST = path.join(homedir(), "Library/LaunchAgents", `${LABEL}.plist`);
const SCRIPT = "packages/whetstone/scripts/hunt/nightly.ts";

export function parseTime(at: string): { hour: number; minute: number } {
  const found = /^(\d{1,2}):(\d{2})$/.exec(at);
  const [hour, minute] = [Number(found?.[1]), Number(found?.[2])];
  if (!found || hour > 23 || minute > 59) throw new Error("--at takes a time, such as 03:30.");
  return { hour, minute };
}

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export interface Job {
  /** The node to run: launchd's PATH wouldn't find it. */
  node: string;
  home: string;
  hour: number;
  minute: number;
  env: Record<string, string>;
}

export function plist({ node, home, hour, minute, env }: Job): string {
  const checkout = checkoutIn(home);
  const string = (text: string) => `<string>${escape(text)}</string>`;
  const log = string(path.join(home, "launchd.log"));
  const vars = Object.entries(env)
    .map(([key, value]) => `    <key>${escape(key)}</key>${string(value)}`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${string(LABEL)}
  <key>ProgramArguments</key>
  <array>
    ${string(node)}
    <string>--import</string>
    <string>tsx</string>
    ${string(path.join(checkout, SCRIPT))}
  </array>
  <key>WorkingDirectory</key>${string(path.join(checkout, "packages/whetstone"))}
  <key>EnvironmentVariables</key>
  <dict>
${vars}
  </dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key><integer>${hour}</integer>
    <key>Minute</key><integer>${minute}</integer>
  </dict>
  <key>StandardOutPath</key>${log}
  <key>StandardErrorPath</key>${log}
</dict>
</plist>
`;
}

const domain = () => `gui/${process.getuid!()}`;

function launchctl(...args: string[]): string {
  return execFileSync("launchctl", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function unload(): void {
  try {
    launchctl("bootout", `${domain()}/${LABEL}`);
  } catch {
    // It wasn't loaded.
  }
}

/** What the job's PATH and environment need that launchd won't give it. */
function environment(): Record<string, string> {
  const pnpm = execFileSync("/usr/bin/which", ["pnpm"], { encoding: "utf8" }).trim();
  const PATH = [
    path.dirname(process.execPath),
    path.dirname(pnpm),
    "/usr/bin:/bin:/usr/sbin:/sbin",
  ];
  const env: Record<string, string> = { PATH: [...new Set(PATH)].join(":") };
  for (const key of ["HUNT_PPSSPP", "HUNT_DISC", "HUNT_SAVE"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

function install(at: string): void {
  const time = parseTime(at);
  const repo = repository();
  fetchMain(repo);
  try {
    execFileSync("git", ["-C", repo, "cat-file", "-e", `origin/main:${SCRIPT}`], {
      stdio: "ignore",
    });
  } catch (error) {
    throw new Error(
      `origin/main has no ${SCRIPT} yet, so there's nothing for the job to run: merge it, then install.`,
      { cause: error },
    );
  }
  updateCheckout(repo, checkoutIn(HOME));
  mkdirSync(path.dirname(PLIST), { recursive: true });
  const job = { node: process.execPath, home: HOME, ...time, env: environment() };
  writeFileSync(PLIST, plist(job));
  unload();
  launchctl("bootstrap", domain(), PLIST);
  console.log(`Installed: hunts every night at ${at}, logging to ${HOME}/launchd.log.`);
}

function status(): void {
  if (!existsSync(PLIST)) return console.log("Not installed.");
  try {
    console.log(launchctl("print", `${domain()}/${LABEL}`));
  } catch {
    console.log(`${PLIST} is there but not loaded.`);
  }
}

function main(argv: string[]): void {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { at: { type: "string", default: "03:30" } },
    allowPositionals: true,
  });
  switch (positionals.join(" ")) {
    case "install":
      return install(values.at);
    case "uninstall":
      unload();
      rmSync(PLIST, { force: true });
      return console.log("Uninstalled; the hunts' folder is kept.");
    case "status":
      return status();
    default:
      console.log("nightly-install.ts install [--at 03:30] | uninstall | status");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
