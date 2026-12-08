/**
 * Releases what's in `changes/`: adds a release dated today to
 * `src/releases.ts` and one to randomfu's that names it, then deletes the
 * change files. `pnpm release:whetstone`, from the repo's root.
 */
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { RELEASES } from "../src/releases.js";
import { nextVersion, parseChanges, releaseNotes, toRelease } from "./changes.js";
import { writeIcon } from "./icon.js";

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const root = path("../../../");
const changesDir = path("../changes/");
const whetstone = path("../src/releases.ts");
const randomfu = path("../../randomfu/src/releases.ts");

const files = existsSync(changesDir)
  ? readdirSync(changesDir)
      .filter((f) => f.endsWith(".md"))
      .sort()
  : [];
if (!files.length) throw new Error("nothing to release: changes/ is empty");
const changes = files.flatMap((f) => parseChanges(f, readFileSync(changesDir + f, "utf8")));

const now = new Date();
const two = (n: number) => String(n).padStart(2, "0");
const today = `${now.getFullYear()}.${two(now.getMonth() + 1)}.${two(now.getDate())}`;
const release = toRelease(
  nextVersion(RELEASES[0]!.version, today),
  changes,
  process.env.RELEASE_INTRO,
);

/** `file`'s new source, with `entry` at the top of its `RELEASES`, formatted. */
function prepended(file: string, entry: (source: string) => string) {
  const source = readFileSync(file, "utf8");
  const head = /export const RELEASES: readonly Release\[\] = \[\n/;
  if (!head.test(source)) throw new Error(`${file}: no RELEASES list`);
  return execFileSync("pnpm", ["exec", "prettier", "--stdin-filepath", file], {
    cwd: root,
    encoding: "utf8",
    input: source.replace(head, (start) => `${start}${entry(source)},\n`),
  });
}

// Both are ready before either is written, so a failure changes nothing.
const sources = [
  [whetstone, prepended(whetstone, () => JSON.stringify(release))],
  [
    randomfu,
    prepended(randomfu, (source) => {
      const latest = /\{\s*version: (\d+)/.exec(source);
      if (!latest) throw new Error(`${randomfu}: no newest version`);
      return `{ version: ${Number(latest[1]) + 1}, whetstone: "${release.version}", changes: [] }`;
    }),
  ],
] as const;
await writeIcon(release.version);
for (const [file, source] of sources) writeFileSync(file, source);
for (const f of files) rmSync(changesDir + f);

console.log(
  `Whetstone ${release.version}: ${release.changes.length} changes${release.savesCarryOver ? "" : ", saves don't carry over"}.`,
);
// For release.yml's commit message and GitHub release.
if (process.env.GITHUB_OUTPUT)
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `version=${release.version}\nnotes<<END_OF_NOTES\n${releaseNotes(release)}\nEND_OF_NOTES\n`,
  );
