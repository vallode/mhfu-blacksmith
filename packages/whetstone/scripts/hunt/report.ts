/** Turns finished hunts into findings and a Markdown report; no files are read. */
import type { HuntResult } from "./hunt.js";
import type { Failure } from "./types.js";

/** One bug, and the hunts that found it. */
export interface Finding {
  signature: string;
  check: string;
  what: string;
  hunts: HuntResult[];
}

/** A decimal, negative, fraction or 0x hex number, but not a monster's em ID, which tells bugs apart. */
const NUMBER = /(?<!\bem \d*)-?(?:0x[0-9a-f]+|\d+(?:\.\d+)?|\.\d+)/gi;

function hex(value: number | null | undefined): string {
  return value == null ? "?" : (value >>> 0).toString(16).padStart(8, "0");
}

/** The same bug gives the same signature, whatever numbers its sentence holds. */
export function signature(failure: Failure, bot: string): string {
  if (failure.check === "crash") {
    // Addresses in our own code move with every build; its functions' names don't.
    if (failure.where) return `crash ${failure.where}`;
    return `crash pc=${hex(failure.pc)} ra=${hex(failure.ra)}`;
  }
  if (failure.check === "hang") return `hang ${bot}`;
  return `${failure.check}: ${failure.what.replace(NUMBER, "#")}`;
}

function renderFinding(finding: Finding, folder: (result: HuntResult) => string): string {
  const soonest = finding.hunts[0]!;
  const bots = [...new Set(finding.hunts.map((hunt) => hunt.bot))].sort();
  const count = finding.hunts.length;
  return [
    `### ${finding.check}: ${finding.what}`,
    "",
    `${count} ${count === 1 ? "hunt" : "hunts"} by ${bots.join(", ")}`,
    `Soonest: ${soonest.bot}, seed ${soonest.seed}, ${soonest.failure!.time.toFixed(1)}s`,
    `pnpm --filter whetstone hunt replay ${folder(soonest)} --pictures`,
  ].join("\n");
}

/** Groups a run's failures by signature, most hunts first. */
export function findings(results: HuntResult[]): Finding[] {
  const bySignature = new Map<string, Finding>();
  for (const result of results) {
    const failure = result.failure;
    if (!failure) continue;
    const key = signature(failure, result.bot);
    const found = bySignature.get(key);
    if (found) found.hunts.push(result);
    else {
      bySignature.set(key, {
        signature: key,
        check: failure.check,
        what: failure.what,
        hunts: [result],
      });
    }
  }
  const grouped = [...bySignature.values()];
  for (const finding of grouped) {
    finding.hunts.sort((a, b) => a.failure!.time - b.failure!.time);
    const soonest = finding.hunts[0]!;
    finding.check = soonest.failure!.check;
    finding.what = soonest.failure!.what;
  }
  return grouped.sort(
    (a, b) => b.hunts.length - a.hunts.length || a.signature.localeCompare(b.signature),
  );
}

/** A Markdown report of what a run found that is new and what was seen before. */
export function renderReport(options: {
  build: string;
  results: HuntResult[];
  known: Set<string>;
  folder: (result: HuntResult) => string;
}): string {
  const { build, results, known, folder } = options;
  const all = findings(results);
  const fresh = all.filter((finding) => !known.has(finding.signature));
  const seen = all.filter((finding) => known.has(finding.signature));
  const hours = results.reduce((sum, result) => sum + result.played, 0) / 3600;
  const bots = new Set(results.map((result) => result.bot));
  const areas = new Set(results.flatMap((result) => result.areas));
  const failures = results.filter((result) => result.failure !== null).length;
  const lines = [
    `# Hunt report: ${build}`,
    "",
    `**Totals:** ${results.length} hunts, ${hours.toFixed(1)} emulated hours, ${bots.size} bots, ${areas.size} areas visited, ${failures} failures`,
    "",
  ];
  if (!all.length) {
    lines.push("No failures in any hunt.", "");
  } else {
    if (fresh.length) {
      lines.push("## New", "");
      for (const finding of fresh) lines.push(renderFinding(finding, folder), "");
    }
    if (seen.length) {
      lines.push("## Seen before", "");
      for (const finding of seen) lines.push(renderFinding(finding, folder), "");
    }
  }
  const errors = results.filter((result) => result.botError !== null);
  if (errors.length) {
    lines.push("## Bot errors", "");
    for (const result of errors) {
      const first = result.botError!.split(/\r?\n/, 1)[0] ?? "";
      lines.push(`- ${result.bot}, seed ${result.seed}: ${first}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
