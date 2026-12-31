import assert from "node:assert/strict";
import { test } from "node:test";
import { handleApi, isId, parseJsonObject, sign, verify, MAX_SKEW_S } from "../src/api.js";
import { Linker, MemoryStore, SEQUENCE_MS, type HunterRow } from "../src/link.js";
import { BUG_HUNTER, EARLY_TESTER, Marks } from "../src/marks.js";

const SECRET = "a shared secret";
const BODY = '{"discordId":"42"}';

function makeLinker(now = 1000) {
  const store = new MemoryStore();
  let call = 0;
  const random = (n: number) =>
    Uint8Array.from({ length: n }, (_, k) => {
      call++;
      return (call * 37 + k * 11) & 0xff;
    });
  return { store, linker: new Linker({ store, now: () => now, random }) };
}

function row(id: string, overrides: Partial<HunterRow> = {}): HunterRow {
  return {
    id,
    key: new Uint8Array(16).fill(1),
    discordId: "42",
    saveName: "Save",
    discordName: "Alice",
    linkedAt: 0,
    lastSeen: 0,
    ...overrides,
  };
}

const json = (body: unknown) => JSON.stringify(body);

test("verify: accepts a signature made by sign", () => {
  const t = 1_700_000_000;
  const header = sign(SECRET, t, "POST", "/link", BODY);
  assert.equal(verify(SECRET, header, "POST", "/link", BODY, t), true);
});

test("verify: refuses the wrong secret, body, path or method", () => {
  const t = 1_700_000_000;
  const header = sign(SECRET, t, "POST", "/link", BODY);
  assert.equal(verify("another secret", header, "POST", "/link", BODY, t), false);
  assert.equal(verify(SECRET, header, "POST", "/link", BODY + " ", t), false);
  assert.equal(verify(SECRET, header, "POST", "/unlink", BODY, t), false);
  assert.equal(verify(SECRET, header, "GET", "/link", BODY, t), false);
});

test("verify: refuses a missing or malformed header", () => {
  const t = 1_700_000_000;
  assert.equal(verify(SECRET, undefined, "POST", "/link", BODY, t), false);
  for (const header of [
    "",
    "nonsense",
    `t=${t}`,
    `v1=${"a".repeat(64)}`,
    `t=oops,v1=${"a".repeat(64)}`,
    `t=${t},v1=${"a".repeat(63)}`,
    `t=${t},v1=${"g".repeat(64)}`,
    `t=${t},v1=${"a".repeat(64)}x`,
  ]) {
    assert.equal(verify(SECRET, header, "POST", "/link", BODY, t), false, header);
  }
});

test("verify: accepts exactly 60 seconds of skew, refuses a second more either way", () => {
  const t = 1_700_000_000;
  const header = sign(SECRET, t, "POST", "/link", BODY);
  assert.equal(MAX_SKEW_S, 60);
  assert.equal(verify(SECRET, header, "POST", "/link", BODY, t + 60), true);
  assert.equal(verify(SECRET, header, "POST", "/link", BODY, t - 60), true);
  assert.equal(verify(SECRET, header, "POST", "/link", BODY, t + 61), false);
  assert.equal(verify(SECRET, header, "POST", "/link", BODY, t - 61), false);
});

test("handleApi: bad or non-object JSON is a 400", () => {
  const { linker } = makeLinker();
  assert.deepEqual(handleApi(linker, "/link", "{"), {
    status: 400,
    json: { error: "not JSON" },
  });
  for (const body of ["42", "null", '"a string"', "true"]) {
    assert.equal(handleApi(linker, "/link", body).status, 400, body);
  }
});

test("handleApi: /link is a 503 when the linker has no room", () => {
  const full = { start: () => undefined } as unknown as Linker;
  const body = json({ discordId: "42", discordName: "Alice", token: "tok" });
  assert.deepEqual(handleApi(full, "/link", body), { status: 503, json: { error: "busy" } });
});

test("handleApi: a missing or invalid discordId is a 400", () => {
  const { linker } = makeLinker();
  for (const input of [
    {},
    { discordId: 42 },
    { discordId: "abc" },
    { discordId: "" },
    { discordId: "1".repeat(25) },
  ]) {
    assert.equal(handleApi(linker, "/link", json(input)).status, 400);
  }
});

test("handleApi /link: needs a name and a token, otherwise 200 with eight buttons", () => {
  const { linker } = makeLinker(1000);
  const id = "42";
  for (const input of [
    { discordId: id },
    { discordId: id, discordName: "Alice" },
    { discordId: id, token: "tok" },
    { discordId: id, discordName: "", token: "tok" },
    { discordId: id, discordName: "A".repeat(101), token: "tok" },
    { discordId: id, discordName: "Alice", token: "" },
    { discordId: id, discordName: "Alice", token: "t".repeat(1001) },
  ]) {
    assert.equal(handleApi(linker, "/link", json(input)).status, 400);
  }
  const reply = handleApi(
    linker,
    "/link",
    json({ discordId: id, discordName: "Alice", token: "tok" }),
  );
  assert.equal(reply.status, 200);
  const { buttons, expiresAt } = reply.json as { buttons: number[]; expiresAt: number };
  assert.equal(buttons.length, 8);
  assert.ok(buttons.every((b) => b >= 0 && b < 8));
  assert.equal(expiresAt, 1000 + SEQUENCE_MS);
});

test("handleApi /unlink: a bad hunterId is a 400, otherwise it reports removed", () => {
  const { store, linker } = makeLinker();
  const id = "ab".repeat(16);
  store.put(row(id));
  for (const hunterId of [undefined, "short", "g".repeat(32), "AB".repeat(16)]) {
    assert.equal(handleApi(linker, "/unlink", json({ discordId: "42", hunterId })).status, 400);
  }
  assert.deepEqual(handleApi(linker, "/unlink", json({ discordId: "42", hunterId: id })), {
    status: 200,
    json: { removed: true },
  });
  assert.deepEqual(handleApi(linker, "/unlink", json({ discordId: "42", hunterId: id })), {
    status: 200,
    json: { removed: false },
  });
});

test("handleApi /hunters: lists the account's hunters", () => {
  const { store, linker } = makeLinker();
  store.put(row("aa".repeat(16), { saveName: "Alpha", linkedAt: 10, lastSeen: 2 }));
  store.put(row("bb".repeat(16), { saveName: "Beta", linkedAt: 20, lastSeen: 3 }));
  assert.deepEqual(handleApi(linker, "/hunters", json({ discordId: "42" })), {
    status: 200,
    json: {
      hunters: [
        { id: "aa".repeat(16), name: "Alpha", linkedAt: 10, lastSeen: 2 },
        { id: "bb".repeat(16), name: "Beta", linkedAt: 20, lastSeen: 3 },
      ],
    },
  });
});

test("handleApi: an unknown path is a 404", () => {
  const { linker } = makeLinker();
  assert.deepEqual(handleApi(linker, "/nope", json({ discordId: "42" })), { status: 404 });
});

test("handleApi /marks: the account's marks and the one shown; `show` picks one it has, or none", () => {
  const { store, linker } = makeLinker();
  const marks = new Marks({ links: store, store });
  const ask = (input: Record<string, unknown>) =>
    handleApi(linker, "/marks", json({ discordId: "42", ...input }), undefined, marks);

  assert.equal(handleApi(linker, "/marks", json({ discordId: "42" })).status, 404, "no marks");
  assert.deepEqual(ask({}), { status: 200, json: { linked: false, marks: [], shown: 0 } });

  store.put(row("aa".repeat(16)));
  store.give("42", 5);
  assert.deepEqual(ask({}), {
    status: 200,
    json: { linked: true, marks: [EARLY_TESTER, 5], shown: EARLY_TESTER },
  });
  assert.deepEqual(ask({ show: 5 }), {
    status: 200,
    json: { linked: true, marks: [EARLY_TESTER, 5], shown: 5, changed: true },
  });
  assert.deepEqual(ask({ show: 9 }).json, {
    linked: true,
    marks: [EARLY_TESTER, 5],
    shown: 5,
    changed: false,
  });
  assert.equal((ask({ show: 0 }).json as { shown: number }).shown, 0, "none");
  for (const show of [-1, 1.5, 256, "1", null])
    assert.equal(ask({ show }).status, 400, JSON.stringify(show));
});

test("handleApi /marks: `playtester` gives Early Tester past the cutoff, linked or not, for good", () => {
  const { store, linker } = makeLinker();
  const marks = new Marks({ links: store, store, earlyTesterUntil: 0 });
  const ask = (input: Record<string, unknown>) =>
    handleApi(linker, "/marks", json(input), undefined, marks).json;

  store.put(row("aa".repeat(16)));
  const late = { linked: true, marks: [], shown: 0 };
  assert.deepEqual(ask({ discordId: "42" }), late, "linked after the cutoff");
  for (const playtester of [false, "true", 1, null])
    assert.deepEqual(ask({ discordId: "42", playtester }), late, JSON.stringify(playtester));

  const given = { linked: true, marks: [EARLY_TESTER], shown: EARLY_TESTER };
  assert.deepEqual(ask({ discordId: "42", playtester: true, show: EARLY_TESTER }), {
    ...given,
    changed: true,
  });
  assert.deepEqual(ask({ discordId: "42" }), given, "kept without the role");
  assert.deepEqual(ask({ discordId: "43", playtester: true }), { ...given, linked: false });
});

test("handleApi /marks: `bugHunter` gives Bug Hunter, linked or not, for good", () => {
  const { store, linker } = makeLinker();
  const marks = new Marks({ links: store, store, earlyTesterUntil: 0 });
  const ask = (input: Record<string, unknown>) =>
    handleApi(linker, "/marks", json({ discordId: "42", ...input }), undefined, marks).json;

  const none = { linked: false, marks: [], shown: 0 };
  for (const bugHunter of [false, "true", 1, null])
    assert.deepEqual(ask({ bugHunter }), none, JSON.stringify(bugHunter));
  const given = { linked: false, marks: [BUG_HUNTER], shown: BUG_HUNTER };
  assert.deepEqual(ask({ bugHunter: true }), given);
  assert.deepEqual(ask({ bugHunter: true }), given, "again is no change");
  store.put(row("aa".repeat(16)));
  assert.deepEqual(ask({}), { ...given, linked: true }, "there once a hunter is linked");
  assert.equal(marks.markOf("aa".repeat(16)), BUG_HUNTER);
});

test("isId: a string of up to 24 digits", () => {
  for (const good of ["1", "9".repeat(24)]) assert.equal(isId(good), true);
  for (const bad of ["", "9".repeat(25), "12a", 12, null, undefined])
    assert.equal(isId(bad), false);
});

test("parseJsonObject: a body's object; undefined for anything else", () => {
  assert.deepEqual(parseJsonObject('{"a":1}'), { a: 1 });
  for (const bad of ["", "{", "null", "1", '"a"'])
    assert.equal(parseJsonObject(bad), undefined, bad);
});
