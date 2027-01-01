/** The log's lines about a hunter, as their file says them: without MACs or addresses. */
import { duration, place } from "./text.js";

/** `<MAC> "<nickname>"`, as the log names a player. */
const WHO = '[0-9a-f]{12} "[^"]*"';
const line = (pattern: string) => new RegExp("^" + pattern.replace(/WHO/g, WHO) + "$");

/** With the players' names alone. */
const named = (text: string) =>
  text
    .replace(/\b[0-9a-f]{12} "([^"]*)"/g, "$1")
    .replace(/ from (?:\d+(?:\.\d+){3}|[0-9a-f]*:[0-9a-f:.]*[0-9a-f])(?![\w.])/g, "")
    .replace(/ \(MAC [0-9a-f?]+\)| \b[0-9a-f]{12}\b/g, "");

const STORIES: [RegExp, (m: RegExpExecArray) => string][] = [
  [line("login WHO .*"), () => "Logged in"],
  [
    line("logout WHO after (\\d+) s: (.*?); group .*"),
    (m) => "Logged out after " + duration(+m[1]! * 1000) + ": " + m[2],
  ],
  [line("join WHO (\\S+)(?: \\(.*)?"), (m) => "Into " + place(m[1]!)],
  [line("relay WHO: first socket, port (\\d+)"), (m) => "Relay connected, port " + m[1]],
  [line("offset WHO: PPSSPP port offset (\\d+)"), (m) => "Port offset " + m[1]],
  [line('name WHO: (.*?)(?:: ".*")?'), (m) => "Name " + m[1]],
  [line("pact \\S+ quest \\d+: (.*)"), (m) => "Pacts: " + named(m[1]!)],
  // The rest is what the server told them.
  [
    line("no relay WHO: (\\d+) s in (\\S+).*"),
    (m) => m[1] + " s in " + place(m[2]!) + ", no relay",
  ],
  [line("shared MAC WHO: (.*?)(?:, from .*)?"), (m) => "Shared MAC: " + m[1]],
  [
    line("ptp WHO port \\d+ to (?:[0-9a-f]{12} )?(.*?) port \\d+ (failed|broke)(.*)"),
    (m) => "Link to " + m[1]!.replace(/^"(.*)"$/, "$1") + " " + m[2] + m[3],
  ],
  // A quest's name is in quotes too, if it has one. What it came to goes on for lines.
  [
    line('quest \\S+ (\\d+)(?: "(.*?)")?: WHO (.*)'),
    (m) => (m[2] || "Quest " + m[1]) + ": " + m[3]!.replace(/^(done after [^;]*;[^;]*);.*$/, "$1"),
  ],
];

export function story(text: string): string {
  // An error goes on with its stack, and a line may end with how many were left out before it.
  const said = text.split("\n")[0]!.replace(/ \(\d+ earlier lines of .* left out\)$/, "");
  for (const [pattern, tell] of STORIES) {
    const m = pattern.exec(said);
    if (m) return tell(m);
  }
  return named(said);
}
