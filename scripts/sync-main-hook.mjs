#!/usr/bin/env node
// SessionStart hook shared by Antigravity (.agents/hooks.json) and Claude Code
// (.claude/settings.json). Fetches origin/main and either fast-forwards a clean
// local `main` checkout or injects a warning when the session starts behind
// origin/main.
//
//   node scripts/sync-main-hook.mjs --format=antigravity
//   node scripts/sync-main-hook.mjs --format=claude
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const FETCH_TIMEOUT_MS = 5000;

function parseArgs(argv) {
  let format = "antigravity";
  for (const arg of argv) {
    if (arg.startsWith("--format=")) {
      format = arg.slice("--format=".length);
    }
  }
  return { format };
}

function readStdinJson() {
  if (process.stdin.isTTY) return null;
  try {
    const raw = readFileSync(0, "utf8").trim();
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function git(cwd, args, options = {}) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    ...options,
  }).trim();
}

function emit(format, message) {
  if (!message) {
    process.stdout.write("{}\n");
    return;
  }
  const payload =
    format === "claude"
      ? {
          hookSpecificOutput: {
            hookEventName: "SessionStart",
            additionalContext: message,
          },
        }
      : {
          injectSteps: [
            {
              systemMessage: {
                systemMessage: message,
              },
            },
          ],
        };
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function syncMain(targetDir) {
  let repoRoot;
  try {
    repoRoot = git(targetDir, ["rev-parse", "--show-toplevel"]);
  } catch {
    return null;
  }

  let fetchFailed = false;
  try {
    execFileSync("git", ["fetch", "--quiet", "origin", "main"], {
      cwd: repoRoot,
      timeout: FETCH_TIMEOUT_MS,
      stdio: "ignore",
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
  } catch {
    fetchFailed = true;
  }

  try {
    git(repoRoot, ["rev-parse", "--verify", "--quiet", "origin/main"]);
  } catch {
    return null;
  }

  let branch = null;
  try {
    branch = git(repoRoot, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  } catch {
    branch = null;
  }

  let ahead = 0;
  let behind = 0;
  try {
    const [a, b] = git(repoRoot, ["rev-list", "--left-right", "--count", "HEAD...origin/main"])
      .split(/\s+/)
      .map(Number);
    ahead = Number.isFinite(a) ? a : 0;
    behind = Number.isFinite(b) ? b : 0;
  } catch {
    return null;
  }

  let dirty = false;
  try {
    dirty = git(repoRoot, ["status", "--porcelain"]).length > 0;
  } catch {
    dirty = true;
  }

  if (branch === "main" && behind > 0) {
    if (ahead === 0 && !dirty) {
      try {
        git(repoRoot, ["merge", "--ff-only", "--quiet", "origin/main"]);
        const sha = git(repoRoot, ["rev-parse", "--short", "HEAD"]);
        return `Fast-forwarded local main by ${plural(behind, "commit")} to origin/main (${sha}).`;
      } catch {
        return `Local main is ${plural(behind, "commit")} behind origin/main (auto fast-forward failed). Run \`git pull --ff-only\` before starting new work.`;
      }
    }
    const reasons = [];
    if (dirty) reasons.push("has uncommitted changes");
    if (ahead > 0) reasons.push(`is ahead by ${plural(ahead, "commit")}`);
    return `Local main is ${plural(behind, "commit")} behind origin/main (${reasons.join(" and ")}; not auto-updated). Pull or rebase onto origin/main before starting new work.`;
  }

  if (branch !== "main" && behind > 0) {
    const label = branch ? `Branch "${branch}"` : "Detached HEAD";
    if (ahead === 0) {
      return `${label} is ${plural(behind, "commit")} behind origin/main (0 ahead). Rebase or reset onto origin/main before starting new work.`;
    }
    return `${label} is ${plural(behind, "commit")} behind origin/main (${ahead} ahead). Consider rebasing onto origin/main if starting fresh work.`;
  }

  if (fetchFailed) {
    return "Could not fetch origin/main at session start (offline or restricted network); local branch status may be stale.";
  }

  return null;
}

try {
  const { format } = parseArgs(process.argv.slice(2));
  const input = readStdinJson();
  const targetDir =
    input?.cwd || input?.workspacePaths?.[0] || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  emit(format, syncMain(targetDir));
} catch {
  process.stdout.write("{}\n");
}
