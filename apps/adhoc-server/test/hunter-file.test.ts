import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { story } from "../src/dashboard/story.js";
import { type DayPlayer, Days } from "../src/days.js";
import {
  FILE_LINES,
  type HunterFile,
  type HunterPart,
  hunterPart,
  joinParts,
  readMac,
  readPart,
  SPAN_MS,
} from "../src/hunter-file.js";
import { dayOf, KEEP_DAYS, Records } from "../src/records.js";
import { startServer } from "../src/server.js";
import { DAY_MS } from "../src/stats.js";
import { until } from "./until.js";

const MAC = "020000000001";
const OTHER = "020000000002";
const MINUTE = 60_000;
const PLAYER = { name: "A", relay: true, noRelay: false };

function folder(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), "adhoc-hunter-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A folder of records as a server leaves them. */
function seed(
  dir: string,
  now: number,
  of: {
    pings?: { ago: number; lowMs: number; mac?: string; sent?: number; again?: number }[];
    lines?: { ago: number; text: string }[];
    days?: Record<number, Record<string, Partial<DayPlayer>>>;
  },
): void {
  mkdirSync(dir, { recursive: true });
  const write = (kind: string, values: { at: number }[]) => {
    for (const day of new Set(values.map((v) => dayOf(v.at))))
      writeFileSync(
        join(dir, `${kind}-${day}.jsonl`),
        values
          .filter((v) => dayOf(v.at) === day)
          .map((v) => `${JSON.stringify(v)}\n`)
          .join(""),
      );
  };
  write(
    "latency",
    (of.pings ?? []).map(({ ago, lowMs, mac = MAC, sent = 10, again = 0 }) => ({
      ...{ at: now - ago, mac, name: "A", ms: lowMs + 5, jitterMs: 1, lowMs, sent, again },
    })),
  );
  write(
    "log",
    (of.lines ?? []).map(({ ago, text }) => ({ at: now - ago, level: "info", text })),
  );
  for (const [ago, players] of Object.entries(of.days ?? {})) {
    const day = dayOf(now - Number(ago) * DAY_MS);
    const all = Object.entries(players).map(([mac, p]) => [mac, { ...PLAYER, ...p }]);
    writeFileSync(
      join(dir, `players-${day}.json`),
      JSON.stringify({ day, peak: 1, players: Object.fromEntries(all) }),
    );
  }
}

test("a MAC is read as it's written anywhere, and nothing else is", () => {
  assert.equal(readMac("02:00:00:00:00:0A"), "02000000000a");
  assert.equal(readMac("02000000000a"), "02000000000a");
  for (const bad of [null, "", "0200", "02000000000g", "../02000000000a", "02000000000a1"])
    assert.equal(readMac(bad), undefined, String(bad));
});

test("a server's part: the player's own pings by ten minutes, days and lines, and no one else's", async (t) => {
  const dir = folder(t);
  const now = Date.UTC(2026, 11, 23, 12, 5);
  const span = Math.floor((now - 3 * 3_600_000) / SPAN_MS) * SPAN_MS;
  const ago = (k: number) => now - span - k * MINUTE;
  seed(dir, now, {
    pings: [
      { ago: DAY_MS + MINUTE, lowMs: 999 }, // more than a day ago
      { ago: 20 * 3_600_000, lowMs: 70 }, // the day before
      { ago: ago(0), lowMs: 40, sent: 100, again: 1 },
      { ago: ago(1), lowMs: 300, sent: 100, again: 9 },
      { ago: ago(2), lowMs: 50 },
      { ago: ago(3), lowMs: 7, mac: OTHER },
    ],
    lines: [
      ...Array.from({ length: FILE_LINES + 40 }, (_, k) => ({
        ago: (100 - k) * MINUTE,
        text: `join ${MAC} "A" POKKE ${k}`,
      })),
      { ago: 3, text: `pact MHP2Q001 quest 2: vote open after 1 s with ${OTHER} "B", ${MAC} "A"` },
      { ago: 2, text: `shared MAC ${OTHER} "B": with ${MAC}` },
      { ago: 1, text: `logout ${MAC} "A" after 5 s: closed; group none` },
    ],
    days: { 1: { [MAC]: { seconds: 60.4, logins: 2 } }, 3: { [OTHER]: { seconds: 9, logins: 1 } } },
  });
  // A day that can't be read isn't the end of it.
  writeFileSync(join(dir, `players-${dayOf(now - 2 * DAY_MS)}.json`), "{");
  const records = new Records({ dir, now: () => now, onError: (e) => assert.fail(e) });
  const days = new Days({ now: () => now, save: () => {} });
  const part = await hunterPart(MAC, { records, days } as never, now);
  const spanOf = (at: number) => Math.floor(at / SPAN_MS) * SPAN_MS;
  assert.deepEqual(part.pings, [
    { at: spanOf(now - 20 * 3_600_000), ms: 70, worst: 70, sent: 10, again: 0 },
    { at: span, ms: 50, worst: 300, sent: 210, again: 10 },
  ]);
  assert.deepEqual(part.days, [{ day: dayOf(now - DAY_MS), seconds: 60, logins: 2 }]);
  assert.equal(part.lines.length, FILE_LINES);
  assert.match(part.lines.at(-1)!.text, /^logout/);
  // Midnight passed as it was read: the day that ended is in its file by now.
  const ended = now - DAY_MS;
  const late = await hunterPart(MAC, { records, days } as never, ended);
  assert.deepEqual(late.days, part.days);
  assert.match(part.lines.at(-2)!.text, /^pact/);
  assert.match(part.lines.at(-3)!.text, new RegExp(`POKKE ${FILE_LINES + 39}$`));
});

test("the servers' parts as one file: times added up, the busier server's ping, newest lines first", () => {
  const now = Date.UTC(2026, 11, 23, 12);
  const at = now - SPAN_MS;
  const today = dayOf(now);
  const part = (more: Partial<HunterPart>): HunterPart => ({
    ...{ pings: [], days: [], lines: [] },
    ...more,
  });
  const line = (n: number) => ({ at: n, level: "info" as const, text: `${n}` });
  const file = joinParts(
    [
      [
        0,
        part({
          pings: [
            { at: now - 5 * 3_600_000, ms: 1, worst: 1, sent: 1000, again: 1000 },
            { at, ms: 30, worst: 400, sent: 10, again: 1 },
          ],
          days: [{ day: today, seconds: 60, logins: 1 }],
          lines: [line(1), line(3)],
        }),
      ],
      [
        1,
        part({
          pings: [{ at, ms: 90, worst: 95, sent: 90, again: 1 }],
          // One from before the 30 days, as of a server whose clock is behind.
          days: [
            { day: today, seconds: 30, logins: 2 },
            { day: "2020-01-01", seconds: 9, logins: 9 },
          ],
          lines: [line(2)],
        }),
      ],
    ],
    [2],
    now,
  );
  assert.deepEqual(file.pings.at(-1), { at, ms: 90, worst: 400, sent: 100, again: 2 });
  // The last hour's alone.
  assert.equal(file.resent, 0.02);
  assert.equal(file.days.length, KEEP_DAYS);
  assert.deepEqual(file.days.at(-1), { day: today, seconds: 90, logins: 3 });
  assert.equal(file.days.filter((d) => d.logins).length, 1);
  assert.deepEqual(
    file.lines.map((l) => [l.text, l.server]),
    [
      ["3", 0],
      ["2", 1],
      ["1", 0],
    ],
  );
  assert.deepEqual(file.missing, [2]);
  assert.equal(joinParts([], [0], now).resent, undefined);
  // The one that sent the most says the ping, not the sum of those before it; one moment's lines stay newest first.
  const three = [40, 40, 70].map(
    (sent, k) => [k, part({ pings: [{ at, ms: k, worst: k, sent, again: 0 }] })] as const,
  );
  assert.equal(joinParts(three, [], now).pings[0]!.ms, 2);
  const tied = part({ lines: [line(5), { ...line(5), text: "after" }] });
  assert.equal(joinParts([[0, tied]], [], now).lines[0]!.text, "after");
  // Said by both servers of one moment, once; said again later, again.
  const back = (n: number) => part({ lines: [{ ...line(n), text: "back" }] });
  const twice = [[0, back(5000)] as const, [1, back(5300)] as const, [2, back(9000)] as const];
  assert.deepEqual(
    joinParts(twice, [], now).lines.map((l) => l.at),
    [9000, 5300],
  );
  const whole = part({ pings: [{ at, ms: 1, worst: 1, sent: 1, again: 0 }], lines: [line(1)] });
  assert.equal(readPart(whole), whole);
  const nulls = part({ days: [null as never] });
  for (const bad of [undefined, null, 7, {}, { pings: [], days: [] }, nulls])
    assert.equal(readPart(bad), undefined);
});

test("GET /hunter: what every linked server has of a player, from any of them, and who's missing", async (t) => {
  const root = folder(t);
  const now = Date.now();
  seed(join(root, "home"), now, {
    pings: [{ ago: 30 * MINUTE, lowMs: 200 }],
    lines: [{ ago: 3000, text: `login ${MAC} "A"` }],
    days: { 2: { [MAC]: { seconds: 100, logins: 1 } } },
  });
  seed(join(root, "edge"), now, {
    pings: [{ ago: 5 * MINUTE, lowMs: 40 }],
    lines: [{ ago: 1000, text: `join ${MAC} "A" POKKE` }],
    days: { 2: { [MAC]: { seconds: 20, logins: 1 } } },
  });
  const start = (
    name: string,
    linked?: object,
    recordsDir: string | undefined = join(root, name),
  ) =>
    startServer({
      ...{ host: "127.0.0.1", ctlPort: 0, poPort: 0, statsHost: "127.0.0.1", statsPort: 0 },
      ...{ statusPort: 0, flushMs: 0, sampleMs: 20, recordsDir },
      ...(linked && { linked: linked as never }),
    });
  const home = await start("home", { self: 0, secret: "s", below: [], port: 0 });
  t.after(() => home.close());
  const below = [{ id: 0, host: "127.0.0.1", port: home.peers!.port! }];
  const edge = await start("edge", { self: 1, secret: "s", below, port: 0 });
  let closed = false;
  t.after(() => closed || edge.close());
  const get = (port: number, query: string) => fetch(`http://127.0.0.1:${port}/hunter${query}`);
  const file = async (port: number) =>
    (await get(port, "?mac=02:00:00:00:00:01")).json() as Promise<HunterFile>;

  for (const server of [home, edge]) {
    await until("both parts", async () => {
      const { missing, pings } = await file(server.statsPort!);
      return !missing.length && pings.length === 2;
    });
    const all = await file(server.statsPort!);
    assert.deepEqual(
      all.pings.map((p) => p.ms),
      [200, 40],
    );
    assert.deepEqual(all.days.at(-3), { ...all.days.at(-3)!, seconds: 120, logins: 2 });
    assert.deepEqual(
      all.lines.map((l) => [l.text.slice(0, 5), l.server]),
      [
        ["join ", 1],
        ["login", 0],
      ],
    );
  }
  for (const bad of ["", "?mac=", "?mac=../etc"])
    assert.equal((await get(home.statsPort!, bad)).status, 400, bad);
  assert.equal((await get(home.statusPort!, `?mac=${MAC}`)).status, 404, "the public port");

  closed = true;
  await edge.close();
  await until("the other one missing", async () => {
    const { missing } = await file(home.statsPort!);
    return missing[0] === 1;
  });
  assert.equal((await file(home.statsPort!)).pings.length, 1);

  // Its own can't be read: that's its part missing, not the end of it.
  const day = dayOf(Date.now());
  rmSync(join(root, "home", `latency-${day}.jsonl`), { force: true });
  mkdirSync(join(root, "home", `latency-${day}.jsonl`));
  assert.deepEqual((await file(home.statsPort!)).missing.sort(), [0, 1]);

  // One server alone with no records.
  const bare = await startServer({
    ...{ host: "127.0.0.1", ctlPort: 0, poPort: 0, statsHost: "127.0.0.1", statsPort: 0 },
    flushMs: 0,
  });
  t.after(() => bare.close());
  const none = await file(bare.statsPort!);
  assert.deepEqual([none.missing, none.pings, none.lines], [[0], [], []]);
});

test("the log's lines as their hunter's file says them: no MACs, no addresses", () => {
  const who = `${MAC} "A b"`;
  for (const [text, says] of [
    [`login ${who} from EU 203.0.113.9, group none`, "Logged in"],
    [`logout ${who} after 65 s: closed; group POKKE`, /^Logged out after 1m.*: closed$/],
    [`join ${who} MHP2Q001`, "Into Gathering Hall 2"],
    [`something new of ${who} happened`, "something new of A b happened"],
    [
      `relay ${who}: first socket, port 20000 (3 earlier lines of this MAC's left out)`,
      "Relay connected, port 20000",
    ],
    [
      `relay ${MAC} from 203.0.113.9: port 20000 is in use from another address`,
      "relay: port 20000 is in use from another address",
    ],
    [`relay from 2001:db8::1 (MAC ${MAC}) dropped: closed`, "relay dropped: closed"],
    [`quest MHP2Q001 60023 "Its "Mega" name!?": ${who} fainted`, 'Its "Mega" name!?: fainted'],
    [`enter ${MAC}: linked "A" to "d"`, 'enter: linked "A" to "d"'],
    [`ctl ${MAC}: Error: no\n    at f (${MAC})`, "ctl: Error: no"],
    [`relay ${who}: first socket, port 20000`, "Relay connected, port 20000"],
    [`offset ${who}: PPSSPP port offset 5000`, "Port offset 5000"],
    [
      `name ${who}: not theirs to use, shown as Hunter: "Kew"`,
      "Name not theirs to use, shown as Hunter",
    ],
    [
      `pact MHP2Q001 quest 3101: none, as ${who}, ${OTHER} "B" can't have pacts`,
      "Pacts: none, as A b, B can't have pacts",
    ],
  ] as const) {
    const told = story(text);
    if (typeof says === "string") assert.equal(told, says);
    else assert.match(told, says);
    assert.doesNotMatch(told, /203\.|2001|0200/);
  }
});
