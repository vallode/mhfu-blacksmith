#!/usr/bin/env node
// Claude Code PreToolUse hook (.claude/settings.json). Refuses a commit or pull
// request that credits Claude Code: the `attribution` setting only stops Claude
// Code asking for those lines, and the model also writes them unasked.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const CREDIT =
  /generated with \[?claude code\b|co-authored-by:\s*claude\b[^\n]*@anthropic\.com|^claude-session:/im;
const WRITES = /\bgit\b[^\n;|&]*\s(commit|merge)\b|\bgh\s+pr\s+(create|edit|merge)\b|\bgh\s+api\b/;
// The files a message or body is read from: -F, --file, --body-file.
const FILE_ARG = /(?:\s-F|\s--(?:body-)?file)(?:\s+|=)(?:"([^"]+)"|'([^']+)'|([^\s;|&]+))/g;

function textOf({ tool_name: tool, tool_input: input = {}, cwd = "." }) {
  if (tool !== "Bash") return JSON.stringify(input, null, 1).replaceAll("\\n", "\n");
  const command = input.command ?? "";
  if (!WRITES.test(command)) return "";
  const files = [...command.matchAll(FILE_ARG)].map((match) => {
    try {
      return readFileSync(resolve(cwd, match[1] ?? match[2] ?? match[3]), "utf8");
    } catch {
      return ""; // stdin, or a file the command itself writes
    }
  });
  return [command, ...files].join("\n");
}

let text = "";
try {
  text = textOf(JSON.parse(readFileSync(0, "utf8")));
} catch {
  // Never block a tool over input this can't read.
}
if (CREDIT.test(text)) {
  process.stderr.write(
    "This repo's commits and pull requests don't credit Claude Code. Remove the " +
      '"Generated with" footer and the Claude co-author or session lines, then run it again.\n',
  );
  process.exitCode = 2;
}
