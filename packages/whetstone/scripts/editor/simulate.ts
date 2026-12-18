/**
 * The Hunter's Pact's odds, from its own code: compiles `blob/pact.c` as
 * edited, runs it on the test CPU (test/pact-harness.ts) for many quests of
 * each kind, and counts what the window offers. The editor's server runs it
 * as a child process: a JSON request on stdin, the counts on stdout.
 *
 * Rewards come from the test's small pool (a few ores and two pieces), so
 * their kinds and zenny are real but their items aren't the game's.
 */
import { compileSource } from "../../blob/compile.mjs";
import { pactObjects } from "../../src/patches/pact.js";
import { readCurses, readPact } from "./tables.js";
import { HEADER, HUNTER, next, offers, quest, type Quest } from "../../test/pact-harness.js";

export interface SimRequest {
  /** pact.c's text to run, as edited. */
  source: string;
  /** Quests per scenario. */
  quests: number;
  /** The pact's Guild perks owned: bit k for RF_PACT_* k. */
  perks: number;
  /** The scenarios to run (by id); all by default. */
  scenarios?: string[];
}
export interface Offer {
  penalty: string;
  reward: string;
}
export interface ScenarioResult {
  id: string;
  label: string;
  quests: number;
  /** Windows with no offer: the pact sat the quest out. */
  empty: number;
  /** Windows whose last card is a jackpot. */
  jackpots: number;
  /** By penalty id: windows offering it, and its rewards by kind and total zenny. */
  penalties: Record<
    string,
    { offered: number; kinds: Record<string, number>; zenny: number; zennyCount: number }
  >;
  /** "a\tb" (sorted ids): windows offering both. */
  pairs: Record<string, number>;
  ms: number;
}

const BLADEMASTER = 5;
const FIND = 300;
const POINTS_AT = 0x400;

interface Scenario {
  id: string;
  label: string;
  setUp: (q: Quest) => void;
  draw: (q: Quest, n: number) => Offer[];
}
const blade = (q: Quest) => q.cpu.setU8(HUNTER + 0x4e9, BLADEMASTER);
/** A delivery on map 11 whose area 1 has six points, each left with 10 finds. */
function gathering(q: Quest, n: number) {
  q.setUpQuest(90000 + n, 1, "delivery");
  q.cpu.setU8(HEADER + 0x68, 11);
  q.cpu.setU32(HEADER + 0x1c, 0x200);
  q.cpu.setU32(HEADER + 0x24, 0x380);
  q.cpu.setU32(HEADER + 0x204, POINTS_AT);
  for (let k = 0; k < 6; k++) q.cpu.setU16(HEADER + POINTS_AT + k * 24 + 0x12, 10);
  q.cpu.setU32(HEADER + POINTS_AT + 6 * 24, 0xbf800000);
  q.cpu.load(HEADER + 0x380, [0x390]);
  q.cpu.load(HEADER + 0x390, [(FIND << 16) | 100, 0xffff]);
  q.settle();
  return offers(q.frame());
}
export const SCENARIOS: Scenario[] = [
  {
    id: "low-blade",
    label: "Low Rank hunt · Blademaster · map to roam",
    setUp: (q) => (blade(q), q.roam()),
    draw: (q, n) => next(q, n, 1, "hunt"),
  },
  {
    id: "low-gunner",
    label: "Low Rank hunt · Gunner",
    setUp: () => {},
    draw: (q, n) => next(q, n, 1, "hunt"),
  },
  {
    id: "high-blade",
    label: "High Rank hunt · Blademaster",
    setUp: (q) => (blade(q), q.roam()),
    draw: (q, n) => next(q, n, 2, "hunt"),
  },
  {
    id: "g-blade",
    label: "G Rank hunt · Blademaster",
    setUp: (q) => (blade(q), q.roam()),
    draw: (q, n) => next(q, n, 5, "hunt"),
  },
  {
    id: "delivery",
    label: "Delivery · no large monster",
    setUp: blade,
    draw: (q, n) => next(q, n, 1, "delivery"),
  },
  { id: "gathering", label: "Delivery · six gathering points", setUp: blade, draw: gathering },
];

/** A reward's kind, from its card (a jackpot's item carries zenny on top: "Ore x10 +240z"). */
export function rewardKind(reward: string): string {
  if (/^Zenny \+/.test(reward)) return "zenny";
  if (/^Quest rewards \+/.test(reward)) return "draws";
  if (/ x\d+( \+\d+z)?$/.test(reward)) return "item";
  return "equipment";
}
/** A zenny reward's amount; not the zenny a jackpot's item carries on top. */
export const zennyOf = (reward: string) => {
  const z = /^Zenny \+(\d+)z$/.exec(reward);
  return z ? Number(z[1]) : null;
};

/**
 * A card's penalty's id: its name in the table; Quota's carries its number,
 * Break's its part, Cursed's its skill (whose weight says which Cursed it is).
 */
export function penaltyIds(source: string, timeLimit = 90000) {
  const { penalties } = readPact(source);
  const exact = new Map(penalties.filter((p) => p.name).map((p) => [p.name, p.id]));
  for (const c of readCurses(source)) {
    const p = penalties.find((p) => p.name === "Cursed" && p.weight === c.weight);
    if (p) exact.set(`Cursed: ${c.name}`, p.id);
  }
  const byHead = new Map(
    penalties.filter((p) => p.name.includes(":")).map((p) => [p.name.split(":")[0]!, p.id]),
  );
  const jackpots = new Set(penalties.filter((p) => typeof p.weight !== "number").map((p) => p.id));
  // The time limit pacts are named for the minutes they leave on the quest's own limit.
  const timeId = (name: string, limit: number) => {
    for (const [id, by] of [
      ["THIRD_TIME", 3],
      ["FIFTH_TIME", 5],
    ] as const) {
      if (!penalties.some((p) => p.id === id)) continue;
      const minutes = Math.floor(limit / by / 1800);
      const text = `Time limit: ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
      if (name === text) return id;
    }
    return undefined;
  };
  const idOf = (name: string, limit = timeLimit) =>
    exact.get(name) ??
    timeId(name, limit) ??
    byHead.get(name.split(":")[0]!) ??
    (/^Break\b/.test(name) ? "BREAK" : `? ${name}`);
  return { idOf, jackpots };
}

export function simulate(req: SimRequest, objects = buildObjects(req.source)): ScenarioResult[] {
  const { idOf, jackpots } = penaltyIds(req.source);
  return SCENARIOS.filter((s) => !req.scenarios || req.scenarios.includes(s.id)).map((s) => {
    const start = performance.now();
    const q = quest(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      null,
      null,
      objects,
    );
    q.perks(req.perks);
    s.setUp(q);
    const result: ScenarioResult = {
      id: s.id,
      label: s.label,
      quests: req.quests,
      empty: 0,
      jackpots: 0,
      penalties: {},
      pairs: {},
      ms: 0,
    };
    for (let n = 1; n <= req.quests; n++) {
      // A new quest each time: the last window is left open, as the game's next quest replaces it.
      const list = s.draw(q, n);
      if (!list.length) result.empty++;
      const limit = q.cpu.u32(HEADER + 0x5c);
      const names = list.map((o) => idOf(o.penalty, limit));
      list.forEach((o, k) => {
        const id = names[k]!;
        const p = (result.penalties[id] ??= { offered: 0, kinds: {}, zenny: 0, zennyCount: 0 });
        p.offered++;
        const kind = jackpots.has(id) ? "jackpot" : rewardKind(o.reward);
        p.kinds[kind] = (p.kinds[kind] ?? 0) + 1;
        const z = zennyOf(o.reward);
        if (z !== null) {
          p.zenny += z;
          p.zennyCount++;
        }
        if (kind === "jackpot") result.jackpots++;
      });
      for (let i = 0; i < names.length; i++) {
        for (let j = i + 1; j < names.length; j++) {
          const key = [names[i], names[j]].sort().join("\t");
          result.pairs[key] = (result.pairs[key] ?? 0) + 1;
        }
      }
    }
    result.ms = Math.round(performance.now() - start);
    return result;
  });
}

/** The pact's objects with `pact.o` built from `source`. */
export function buildObjects(source: string) {
  const pact = compileSource(source, "pact.c");
  return pactObjects().map((o) => (o.name === "pact.o" ? { name: o.name, data: pact } : o));
}

// Run as the server's child: a request on stdin, the results on stdout.
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop()!)) {
  const chunks: Buffer[] = [];
  process.stdin.on("data", (c: Buffer) => chunks.push(c));
  process.stdin.on("end", () => {
    try {
      const req = JSON.parse(Buffer.concat(chunks).toString("utf8")) as SimRequest;
      process.stdout.write(JSON.stringify({ results: simulate(req) }));
    } catch (e) {
      const err = e as { stderr?: Buffer; message?: string };
      process.stdout.write(
        JSON.stringify({ error: err.stderr?.toString() || err.message || String(e) }),
      );
    }
  });
}
