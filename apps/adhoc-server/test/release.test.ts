/**
 * deploy/release.sh, which decides whether a release goes on to the other machines: run as it is,
 * with `ssh` and `curl` standing in for the machine, a reading a line.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

const SCRIPT = join(import.meta.dirname, "../deploy/release.sh");
const OLD = "a".repeat(40);
const NEW = "b".repeat(40);

interface Reading {
  /** SSH doesn't get there. */
  unreachable?: boolean;
  /** The public status port says nothing. */
  shut?: boolean;
  service?: string;
  current?: string;
  /** What /stats says, or that it doesn't answer. */
  stats?: Record<string, unknown> | null;
}

const totals = { errors: 2, msgsIn: 5000, logins: 100 };
/** The server on a release, as /stats has it. */
const on = (release: string, more: Record<string, unknown> = {}) => ({
  release,
  startedAt: release === OLD ? 1000.5 : 2000.5,
  stateVersion: 1,
  stateReads: [1],
  wireVersion: 1,
  inherited: totals,
  totals,
  clients: {
    "020000000001": { logins: 1, name: "Secret\nservice: Name", addr: "::ffff:192.0.2.1" },
    "020000000002": { logins: 1, server: 2, name: "Far away" },
  },
  peers: [
    { id: 0, linked: true },
    { id: 2, linked: true },
  ],
  ...more,
});
const old = { current: OLD, stats: on(OLD) };
const well = { current: NEW, stats: on(NEW) };

/**
 * Runs release.sh against a machine that reads as `readings` say, the last one from then on, and
 * takes a release after refusing `refused` times, with the status `refusal`.
 */
async function run(
  t: TestContext,
  args: string[],
  readings: Reading[],
  before?: string,
  refused = 0,
  refusal = 1,
  looks = Math.max(3, readings.length),
) {
  const dir = mkdtempSync(join(tmpdir(), "release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  readings.forEach((r, k) => {
    const stats = r.stats ? JSON.stringify(r.stats) : "";
    const text = `current: ${r.current ?? "none"}\nservice: ${r.service ?? "active"}\n${stats}\n`;
    writeFileSync(join(dir, `reading-${k}`), text);
    if (r.unreachable) writeFileSync(join(dir, `unreachable-${k}`), "");
    if (r.shut) writeFileSync(join(dir, `shut-${k}`), "");
  });
  const stub = (name: string, body: string) => {
    writeFileSync(join(dir, name), `#!/bin/bash\ncd "${dir}"\n${body}`);
    chmodSync(join(dir, name), 0o755);
  };
  stub(
    "ssh",
    `if [[ "\${@: -1}" == release* ]]; then echo try >> tries
[ "$(wc -l < tries)" -gt ${refused} ] || exit ${refusal}
echo "\${@: -1}" > asked; cat > sent; exit; fi
n=$(cat turn 2> /dev/null || echo 0)
echo $((n < ${readings.length - 1} ? n + 1 : n)) > turn
echo "$n" > now
[ ! -e "unreachable-$n" ] || exit 255
cat "reading-$n"
`,
  );
  stub("curl", `[ ! -e "shut-$(cat now)" ]\n`);
  if (before !== undefined) writeFileSync(join(dir, "adhoc-before.json"), before);
  const env = {
    ...{
      SENT: process.env.SENT,
      PATH: `${dir}:${process.env.PATH}`,
      RUNNER_TEMP: dir,
      GITHUB_SHA: NEW,
    },
    ...{ GITHUB_OUTPUT: join(dir, "output"), GITHUB_STEP_SUMMARY: join(dir, "summary") },
    ...{
      SERVER: "adhoc-server-sg",
      HOST: "sg.test",
      SSH_KEY: "SECRET KEY",
      HOST_KEY: "ssh-ed25519 A",
    },
    ...{ LOOKS: String(looks), EVERY_S: "0", PATIENCE: "3" },
  };
  const { code, text } = await new Promise<{ code: number; text: string }>((resolve) => {
    execFile("bash", [SCRIPT, ...args], { env }, (error, stdout, stderr) =>
      resolve({ code: error ? Number(error.code) : 0, text: stdout + stderr }),
    );
  });
  const file = (name: string) => {
    try {
      return readFileSync(join(dir, name), "utf8");
    } catch {
      return "";
    }
  };
  // The logs are public, and the key is gone once it's done.
  assert.doesNotMatch(text + file("summary"), /Secret|Far away|192\.0\.2|0200000000|SECRET KEY/);
  assert.deepEqual(
    readdirSync(dir).filter((name) => name.startsWith("ssh.")),
    [],
  );
  return { code, text, file };
}

/** Reads the machine before the release, then watches it. */
async function watched(t: TestContext, before: Reading, readings: Reading[], looks?: number) {
  const first = await run(t, ["before"], [before]);
  assert.equal(first.code, 0, first.text);
  const watch = await run(
    t,
    ["watch", NEW],
    readings,
    first.file("adhoc-before.json"),
    0,
    1,
    looks,
  );
  return { ...watch, previous: /previous=(.*)/.exec(first.file("output"))![1] };
}

test("a release that does well goes on, and the last one is known", async (t) => {
  const { code, text, previous } = await watched(t, old, [well]);
  assert.equal(code, 0, text);
  assert.equal(previous, OLD);
  assert.match(text, /1 players, 0 logins and 0 caught errors since, linked with 0 and 2/);
  assert.match(text, /is well on adhoc-server-sg after \d+ s, with 1 players at most/);
});

const goesWrong: [what: string, readings: Reading[], why: RegExp][] = [
  [
    "a caught error",
    [well, { ...well, stats: on(NEW, { totals: { ...totals, errors: 3 } }) }],
    /1 caught error\(s\) since/,
  ],
  [
    "a caught error before the first look",
    [{ ...well, stats: on(NEW, { totals: { ...totals, errors: 3 } }) }],
    /1 caught error\(s\) since/,
  ],
  [
    "a crash, up again by the next look",
    [
      well,
      {
        ...well,
        stats: on(NEW, { inherited: null, startedAt: 3000, totals: { ...totals, msgsIn: 9000 } }),
      },
    ],
    /started again since the release/,
  ],
  [
    "a handover that failed, so it started from nothing",
    [
      {
        ...well,
        stats: on(NEW, { inherited: null, totals: { errors: 0, msgsIn: 9000, logins: 0 } }),
      },
    ],
    /did not take over/,
  ],
  ["another release", [well, old], /switched to another release/],
  ["no answer", [well, { current: NEW, stats: null }], /does not answer/],
  ["a crash loop", [{ current: NEW, service: "activating", stats: null }], /does not answer/],
  ["the machine out of reach", [well, { unreachable: true }], /SSH does not reach/],
  ["its public port shut", [{ ...well, shut: true }], /public status port/],
  [
    "a link that doesn't come back",
    [
      {
        ...well,
        stats: on(NEW, {
          peers: [
            { id: 0, linked: true },
            { id: 2, linked: false },
          ],
        }),
      },
    ],
    /not linked with server 2,/,
  ],
];
for (const [what, readings, why] of goesWrong)
  test(`it stops at ${what}`, async (t) => {
    const { code, text } = await watched(t, old, readings);
    assert.equal(code, 1, text);
    assert.match(text, why);
    assert.match(text, /::error::/);
  });

test("what passes in time is let go", async (t) => {
  const { code, text } = await watched(t, old, [
    { unreachable: true },
    { current: NEW, stats: null },
    well,
    { ...well, shut: true },
    { ...well, stats: on(NEW, { peers: [] }) },
    well,
  ]);
  assert.equal(code, 0, text);
});

test("a new STATE_VERSION starts afresh, as meant, and its errors count from 0", async (t) => {
  const fresh = (errors: number) => ({
    current: NEW,
    stats: on(NEW, {
      stateVersion: 2,
      stateReads: [2],
      inherited: null,
      totals: { errors, msgsIn: 3, logins: 0 },
    }),
  });
  const fine = await watched(t, old, [fresh(0)]);
  assert.equal(fine.code, 0, fine.text);
  assert.match(fine.text, /::warning::.*dropped everyone/);
  const failing = await watched(t, old, [fresh(0), fresh(1)]);
  assert.equal(failing.code, 1, failing.text);
});

test("a new WIRE_VERSION has no links until all have it", async (t) => {
  const { code, text } = await watched(t, old, [
    { current: NEW, stats: on(NEW, { wireVersion: 2, peers: [{ id: 0, linked: false }] }) },
  ]);
  assert.equal(code, 0, text);
});

test("a last release that doesn't say its versions, as those before this one", async (t) => {
  const {
    startedAt: _s,
    stateVersion: _v,
    stateReads: _r,
    wireVersion: _w,
    inherited: _i,
    ...stats
  } = on(OLD);
  const { code, text, previous } = await watched(t, { current: OLD, stats }, [well]);
  assert.equal(code, 0, text);
  assert.equal(previous, OLD);
  // The first state is the only one those had.
  const lost = await watched(t, { current: OLD, stats }, [
    { ...well, stats: on(NEW, { inherited: null, totals: { ...totals, errors: 0 } }) },
  ]);
  assert.equal(lost.code, 1, lost.text);
  assert.match(lost.text, /did not take over/);
});

test("the last release's errors aren't the new one's, up to the handover", async (t) => {
  const more = { ...totals, errors: 7 };
  const { code, text } = await watched(t, old, [
    { ...well, stats: on(NEW, { inherited: more, totals: more }) },
  ]);
  assert.equal(code, 0, text);
});

const other = "c".repeat(40);
const chosen = { current: other, stats: on(other) };
for (const [what, reading, astray, previous = OLD] of [
  ["on the new release", well, true],
  ["on the new release, silent", { current: NEW, stats: null }, true],
  ["out of reach", { unreachable: true }, true],
  ["on the new release, with none before it", well, true, ""],
  ["back on the last one", old, false],
  ["back on the last one, silent", { current: OLD, stats: null }, true],
  ["back on the last one, with another still running", { current: OLD, stats: on(NEW) }, true],
  ["down as it was before", { current: OLD, stats: null }, true, ""],
  ["on one chosen by hand", chosen, false],
  ["on one chosen by hand, silent", { current: other, stats: null }, false],
] as [string, Reading, boolean, string?][])
  test(`a machine ${what} ${astray ? "has to go back" : "is left alone"}`, async (t) => {
    const { code, text, file } = await run(t, ["astray", NEW, previous], [reading]);
    assert.equal(code, 0, text);
    assert.equal(file("output"), `astray=${astray}\n`);
  });

test("a machine whose release was cut short has to go back, unless one was chosen", async (t) => {
  process.env.SENT = "cancelled";
  t.after(() => delete process.env.SENT);
  for (const [reading, astray] of [
    [old, true],
    [chosen, false],
  ] as const) {
    const { file } = await run(t, ["astray", NEW, OLD], [reading]);
    assert.equal(file("output"), `astray=${astray}\n`);
  }
});

test("a new STATE_VERSION that reads the last one's has to take over", async (t) => {
  const { code, text } = await watched(t, old, [
    { ...well, stats: on(NEW, { stateVersion: 2, stateReads: [1, 2], inherited: null }) },
  ]);
  assert.equal(code, 1);
  assert.match(text, /did not take over/);
});

test("one from before /stats said all this, chosen by hand, is named as such", async (t) => {
  const { stateReads: _r, inherited: _i, ...stats } = on(other);
  const { code, text } = await watched(t, old, [well, { current: other, stats }]);
  assert.equal(code, 1);
  assert.match(text, /::error::.*switched to another release/);
});

test("one chosen by hand while the last was built isn't replaced", async (t) => {
  const { code, file } = await run(t, ["back", NEW, OLD, SCRIPT], [chosen]);
  assert.equal(code, 0);
  assert.equal(file("asked"), "");
  assert.match(file("summary"), /by hand/);
});

test("faults of different kinds in a row aren't one that lasts", async (t) => {
  const shut = { ...well, shut: true };
  const parted = { ...well, stats: on(NEW, { peers: [{ id: 0, linked: true }] }) };
  const passing = await watched(t, old, [shut, { unreachable: true }, parted, shut, well]);
  assert.equal(passing.code, 0, passing.text);
  // They have to stop, though: 6 looks past the last are the most they get.
  const turns = Array.from({ length: 12 }, (_, k) => (k % 2 ? shut : parted));
  const never = await watched(t, old, [...turns, well], 3);
  assert.equal(never.code, 1, never.text);
  assert.match(never.file("summary"), /went wrong/);
});

test("a machine that answers late is still known before the release", async (t) => {
  const late = [{ unreachable: true }, { stats: null }, old];
  const { code, file } = await run(t, ["before"], late);
  assert.equal(code, 0);
  assert.equal(file("output"), `previous=${OLD}\n`);
});

test("more players than an argument has room for", async (t) => {
  const clients = Object.fromEntries(
    Array.from({ length: 5000 }, (_, k) => [`02${k}`, { logins: 1, name: "x".repeat(300) }]),
  );
  const { code, text } = await run(t, ["before"], [{ current: OLD, stats: on(OLD, { clients }) }]);
  assert.equal(code, 0, text);
  assert.match(text, /with 5000 players/);
});

test("a connection lost while sending: watched if the release got there", async (t) => {
  const there = await run(t, ["send", NEW, SCRIPT], [old, well], undefined, 1, 255);
  assert.equal(there.code, 0, there.text);
  const not = await run(t, ["send", NEW, SCRIPT], [old], undefined, 1, 255);
  assert.equal(not.code, 1);
  const refused = await run(t, ["send", NEW, SCRIPT], [old], undefined, 1);
  assert.equal(refused.code, 1);
});

test("a server that was down, or has the release already, has none to put back", async (t) => {
  const down = await watched(t, { current: OLD, service: "failed", stats: null }, [well]);
  assert.equal(down.code, 0, down.text);
  assert.equal(down.previous, "");
  const again = await watched(t, well, [well]);
  assert.equal(again.code, 0, again.text);
  assert.equal(again.previous, "");
});

test("a reload meanwhile isn't a crash, and forgives no error", async (t) => {
  const reloaded = (errors: number) => {
    const now = { ...totals, errors };
    return { ...well, stats: on(NEW, { startedAt: 3000, inherited: now, totals: now }) };
  };
  const fine = await watched(t, old, [well, reloaded(2)]);
  assert.equal(fine.code, 0, fine.text);
  const failing = await watched(t, old, [well, reloaded(3)]);
  assert.equal(failing.code, 1, failing.text);
  assert.match(failing.text, /1 caught error\(s\) since/);
});

test("nothing is sent to a machine SSH doesn't reach", async (t) => {
  const { code, text } = await run(t, ["before"], [{ unreachable: true }]);
  assert.equal(code, 1);
  assert.match(text, /nothing was sent/);
});

test("putting one back says if everyone was dropped, or got there without the connection", async (t) => {
  const args = ["back", NEW, OLD, SCRIPT];
  const dropped = await run(t, args, [well, { ...old, stats: on(OLD, { inherited: null }) }]);
  assert.equal(dropped.code, 0);
  assert.match(dropped.file("summary"), /everyone .* was dropped/);
  const lost = await run(t, args, [well, old], undefined, 1, 255);
  assert.equal(lost.code, 0, lost.text);
  assert.doesNotMatch(lost.file("summary"), /dropped/);
});

test("a public port that was shut before is no fault of the release", async (t) => {
  const { code, text } = await watched(t, { ...old, shut: true }, [{ ...well, shut: true }]);
  assert.equal(code, 0, text);
});

test("nobody on it is said, as it proves less", async (t) => {
  const { code, text } = await watched(t, old, [{ ...well, stats: on(NEW, { clients: {} }) }]);
  assert.equal(code, 0);
  assert.match(text, /::warning::Nobody played/);
});

test("sending gives receive.sh the file", async (t) => {
  const { code, file } = await run(t, ["send", NEW, SCRIPT], [old]);
  assert.equal(code, 0);
  assert.equal(file("asked"), `release ${NEW}\n`);
  assert.equal(file("sent"), readFileSync(SCRIPT, "utf8"));
});

test("putting one back is tried again, but not for ever; sending isn't", async (t) => {
  const args = ["back", NEW, OLD, SCRIPT];
  const back = await run(t, args, [well], undefined, 2);
  assert.equal(back.code, 0, back.text);
  assert.equal(back.file("asked"), `release ${OLD}\n`);
  assert.match(back.file("summary"), /Put adhoc-server-sg back on a{40}/);
  assert.equal((await run(t, args, [well], undefined, 3)).code, 1);
  assert.equal((await run(t, ["send", OLD, SCRIPT], [well], undefined, 1)).code, 1);
});
