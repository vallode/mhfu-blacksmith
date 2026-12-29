import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  EVENTS_ASK,
  EVENTS_GET,
  EVENTS_LIST,
  EVENTS_MAX,
  EVENTS_PART,
  EventQuests,
  PART_BYTES,
  QUEST_MAX,
  SETTLE_MS,
  checkQuest,
  isEventsPacket,
  questDirReader,
  questDirReaderAsync,
  questVersion,
  readQuestDir,
  readQuestDirAsync,
  takeQuests,
} from "../src/events.js";
import { HEADER, LINK_MAGIC } from "../src/link.js";
import { questFile } from "./quest-file.js";

function ask(type: number, body: number[] = []): Uint8Array {
  const out = new Uint8Array(HEADER + body.length);
  new DataView(out.buffer).setUint32(0, LINK_MAGIC, true);
  out[4] = type;
  out.set(body, HEADER);
  return out;
}

function get(id: number, part: number): Uint8Array {
  return ask(EVENTS_GET, [id & 0xff, id >> 8, part & 0xff, part >> 8]);
}

const quest = (id: number, size?: number) => {
  const data = questFile(id, size);
  return { id, version: questVersion(data), data, source: `${id}.mib` };
};

test("checkQuest takes a plain event quest and says why it won't take the rest", () => {
  assert.equal(checkQuest(questFile(60100)), 60100);
  assert.equal(checkQuest(questFile(60000)), 60000);
  assert.equal(checkQuest(questFile(60999)), 60999);
  assert.match(checkQuest(new Uint8Array(101)) as string, /too short/);
  assert.match(checkQuest(questFile(60100, QUEST_MAX + 1)) as string, /more than a slot/);
  assert.equal(checkQuest(questFile(60100, QUEST_MAX)), 60100);
  const encrypted = questFile(60100);
  encrypted[0] = 0x12;
  assert.match(checkQuest(encrypted) as string, /not a plain quest/);
  const noMagic = questFile(60100);
  noMagic[5] = 0;
  assert.match(checkQuest(noMagic) as string, /not a plain quest/);
  assert.match(checkQuest(questFile(59999)) as string, /isn't an event quest/);
  assert.match(checkQuest(questFile(61000)) as string, /isn't an event quest/);
  assert.match(checkQuest(questFile(60001)) as string, /game's own/);
  assert.match(checkQuest(questFile(60038)) as string, /game's own/);
  assert.equal(checkQuest(questFile(60039)), 60039);
});

test("takeQuests keeps the first of an ID and at most EVENTS_MAX", () => {
  const files = [60100, 60100, 60101, 60102, 60103, 60104, 60105, 60106].map((id, k) => ({
    name: `${k}.mib`,
    data: questFile(id),
  }));
  files.splice(1, 0, { name: "bad.mib", data: new Uint8Array(10) });
  const { quests, skipped } = takeQuests(files);
  assert.deepEqual(
    quests.map((q) => q.id),
    [60100, 60101, 60102, 60103, 60104, 60105],
  );
  assert.equal(quests.length, EVENTS_MAX);
  assert.deepEqual(
    skipped.map((s) => s.source),
    ["bad.mib", "1.mib", "7.mib"],
  );
  assert.match(skipped[1]!.reason, /listed already/);
  assert.match(skipped[2]!.reason, /only 6/);
});

test("questVersion changes with the bytes and is never 0", () => {
  const a = questFile(60100);
  const b = questFile(60100, 2500, 0x34);
  assert.notEqual(questVersion(a), questVersion(b));
  assert.equal(questVersion(a), questVersion(questFile(60100)));
  assert.notEqual(questVersion(new Uint8Array(0)), 0);
});

test("readQuestDir reads the folder's .mib files by name: nothing else, none too big or unreadable", () => {
  const dir = mkdtempSync(join(tmpdir(), "events-"));
  try {
    writeFileSync(join(dir, "b.mib"), questFile(60101));
    writeFileSync(join(dir, "a.MIB"), questFile(60100));
    writeFileSync(join(dir, "notes.txt"), "hello");
    writeFileSync(join(dir, "c.mib"), new Uint8Array(QUEST_MAX + 1));
    mkdirSync(join(dir, "d.mib"));
    symlinkSync(join(dir, "gone"), join(dir, "e.mib")); // removed between the listing and the read
    const { quests, skipped } = readQuestDir(dir, Date.now() + SETTLE_MS + 1000);
    assert.deepEqual(
      quests.map((q) => [q.id, q.source]),
      [
        [60100, "a.MIB"],
        [60101, "b.mib"],
      ],
    );
    assert.deepEqual(skipped, [
      { source: "c.mib", reason: `${QUEST_MAX + 1} bytes, more than a slot's ${QUEST_MAX}` },
      { source: "d.mib", reason: "not a file" },
      { source: "e.mib", reason: skipped[2]!.reason },
    ]);
    assert.match(skipped[2]!.reason, /^can't be read: ENOENT/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("readQuestDir leaves a file changed in the last SETTLE_MS for the next reading", () => {
  const dir = mkdtempSync(join(tmpdir(), "events-"));
  try {
    writeFileSync(join(dir, "a.mib"), questFile(60100));
    const mtime = statSync(join(dir, "a.mib")).mtimeMs;
    const fresh = readQuestDir(dir, mtime + SETTLE_MS - 1);
    assert.deepEqual(fresh.quests, []);
    assert.deepEqual(fresh.skipped, [
      { source: "a.mib", reason: "changed just now: read at the next reload" },
    ]);
    assert.deepEqual(
      readQuestDir(dir, mtime + SETTLE_MS).quests.map((q) => q.id),
      [60100],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("readQuestDir keeps handing out the last reading's bytes for a file being replaced", () => {
  const dir = mkdtempSync(join(tmpdir(), "events-"));
  try {
    const old = questFile(60100);
    writeFileSync(join(dir, "a.mib"), old);
    writeFileSync(join(dir, "b.mib"), questFile(60101));
    const first = readQuestDir(dir, Date.now() + SETTLE_MS + 1000);
    assert.deepEqual([...first.files.keys()], ["a.mib", "b.mib"]);
    const next = questFile(60100, 2500, 0x34);
    writeFileSync(join(dir, "a.mib"), next);
    writeFileSync(join(dir, "c.mib"), questFile(60102));
    const mtime = statSync(join(dir, "a.mib")).mtimeMs;
    const settling = readQuestDir(dir, mtime + SETTLE_MS - 1, first.files);
    assert.deepEqual(
      settling.quests.map((q) => [q.id, q.version]),
      [
        [60100, questVersion(old)],
        [60101, questVersion(questFile(60101))],
      ],
      "a.mib as it was; c.mib, new, waits",
    );
    assert.deepEqual(settling.skipped, [
      { source: "c.mib", reason: "changed just now: read at the next reload" },
    ]);
    const settled = readQuestDir(dir, mtime + SETTLE_MS + 1000, settling.files);
    assert.deepEqual(
      settled.quests.map((q) => q.version),
      [questVersion(next), questVersion(questFile(60101)), questVersion(questFile(60102))],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("questDirReader logs what's handed out, or why the folder can't be read, only as that changes", () => {
  const dir = mkdtempSync(join(tmpdir(), "events-"));
  const said: string[] = [];
  const log = { log: (t: string) => said.push(t), error: (t: string) => said.push(`! ${t}`) };
  const events = new EventQuests();
  const read = questDirReader(join(dir, "week"), events, log, () => Date.now() + SETTLE_MS + 1000);
  const v100 = questVersion(questFile(60100)).toString(16);
  try {
    read();
    read();
    assert.equal(said.length, 1, "a missing folder: said once");
    assert.match(said[0]!, /^! event quests: can't read .*week/);
    mkdirSync(join(dir, "week"));
    read();
    read();
    assert.deepEqual(said.slice(1), ["event quests: none"]);
    writeFileSync(join(dir, "week", "a.mib"), questFile(60100));
    read();
    read();
    assert.deepEqual(said.slice(2), [`event quests: 60100 a.mib (${v100})`]);
    assert.deepEqual(
      events.list().map((q) => q.id),
      [60100],
    );
    rmSync(join(dir, "week"), { recursive: true });
    read();
    mkdirSync(join(dir, "week"));
    writeFileSync(join(dir, "week", "a.mib"), questFile(60100));
    read();
    assert.equal(said.length, 5, "gone, then back with the same quest: both said");
    assert.match(said[3]!, /^! /);
    assert.equal(said[4], `event quests: 60100 a.mib (${v100})`);
    const next = questFile(60100, 2500, 0x34);
    writeFileSync(join(dir, "week", "a.mib"), next);
    read();
    assert.deepEqual(
      said.slice(5),
      [`event quests: 60100 a.mib (${questVersion(next).toString(16)})`],
      "a new version under the same name is said",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("EVENTS_ASK gets the list: each quest's ID, size and version", () => {
  const events = new EventQuests([quest(60100, 2500), quest(60101, 300)]);
  const list = events.answer(ask(EVENTS_ASK))!;
  const view = new DataView(list.buffer);
  assert.equal(view.getUint32(0, true), LINK_MAGIC);
  assert.equal(list[4], EVENTS_LIST);
  assert.equal(list[HEADER], 2);
  assert.equal(list.length, HEADER + 4 + 2 * 8);
  assert.equal(view.getUint16(HEADER + 4, true), 60100);
  assert.equal(view.getUint16(HEADER + 6, true), 2500);
  assert.equal(view.getUint32(HEADER + 8, true), events.list()[0]!.version);
  assert.equal(view.getUint16(HEADER + 12, true), 60101);
  assert.equal(new EventQuests().answer(ask(EVENTS_ASK))![HEADER], 0, "none: an empty list");
});

test("EVENTS_GET gets a part: the quest's bytes from part * PART_BYTES, the last one short", () => {
  const q = quest(60100, 2500);
  const events = new EventQuests([q]);
  const parts = [0, 1, 2].map((n) => events.answer(get(60100, n))!);
  for (const [n, p] of parts.entries()) {
    const view = new DataView(p.buffer);
    assert.equal(p[4], EVENTS_PART);
    assert.equal(view.getUint16(HEADER, true), 60100);
    assert.equal(view.getUint16(HEADER + 2, true), n);
    assert.equal(view.getUint32(HEADER + 4, true), q.version);
    assert.deepEqual(p.subarray(HEADER + 8), q.data.subarray(n * PART_BYTES, (n + 1) * PART_BYTES));
  }
  assert.equal(parts[2]!.length, HEADER + 8 + 2500 - 2 * PART_BYTES);
  assert.equal(events.answer(get(60100, 3)), undefined, "past the end");
  assert.equal(events.answer(get(60101, 0)), undefined, "not listed");
  assert.equal(events.answer(ask(EVENTS_GET, [1, 2])), undefined, "too short");
});

test("only ASK and GET with the link magic are event packets; set() changes what's handed out", () => {
  assert.equal(isEventsPacket(ask(EVENTS_ASK)), true);
  assert.equal(isEventsPacket(get(60100, 0)), true);
  assert.equal(isEventsPacket(ask(EVENTS_LIST)), false, "the server's own");
  assert.equal(isEventsPacket(ask(11)), false, "MARKS_ASK");
  const wrong = ask(EVENTS_ASK);
  wrong[0] = 0;
  assert.equal(isEventsPacket(wrong), false);
  assert.equal(isEventsPacket(new Uint8Array(4)), false);
  const events = new EventQuests([quest(60100)]);
  assert.equal(events.answer(ask(11)), undefined);
  events.set([quest(60200)]);
  assert.equal(events.answer(get(60100, 0)), undefined);
  assert.ok(events.answer(get(60200, 0)));
});

function wirePacket(type: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(HEADER + body.length);
  new DataView(out.buffer).setUint32(0, LINK_MAGIC, true);
  out[4] = type;
  out.set(body, HEADER);
  return out;
}

function expectedList(quests: ReturnType<typeof quest>[]): Uint8Array {
  const body = new Uint8Array(4 + quests.length * 8);
  const view = new DataView(body.buffer);
  body[0] = quests.length;
  quests.forEach((q, k) => {
    view.setUint16(4 + k * 8, q.id, true);
    view.setUint16(4 + k * 8 + 2, q.data.length, true);
    view.setUint32(4 + k * 8 + 4, q.version, true);
  });
  return wirePacket(EVENTS_LIST, body);
}

function expectedPart(q: ReturnType<typeof quest>, part: number): Uint8Array {
  const bytes = q.data.subarray(part * PART_BYTES, (part + 1) * PART_BYTES);
  const body = new Uint8Array(8 + bytes.length);
  const view = new DataView(body.buffer);
  view.setUint16(0, q.id, true);
  view.setUint16(2, part, true);
  view.setUint32(4, q.version, true);
  body.set(bytes, 8);
  return wirePacket(EVENTS_PART, body);
}

test("EventQuests prebuilt list and part packets match the wire bytes across set() updates", () => {
  const cases = [
    [],
    [quest(60100, 2500)],
    [quest(60100, 2500), quest(60101, 300), quest(60200, PART_BYTES)],
    [quest(60200, PART_BYTES + 1), quest(60201)],
    [],
  ];
  const events = new EventQuests();
  for (const list of cases) {
    events.set(list);
    const kept = list.slice(0, EVENTS_MAX);
    assert.deepEqual(events.listPacket(), expectedList(kept));
    for (const q of kept) {
      const parts = Math.ceil(q.data.length / PART_BYTES);
      for (let part = 0; part <= parts; part++) {
        const want = part * PART_BYTES >= q.data.length ? undefined : expectedPart(q, part);
        assert.deepEqual(events.partPacket(q.id, part), want);
      }
    }
  }
});

test("questDirReaderAsync loads and reloads without overlapping, logging changes once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "events-async-"));
  const said: string[] = [];
  const log = { log: (t: string) => said.push(t), error: (t: string) => said.push(`! ${t}`) };
  const events = new EventQuests();
  const read = questDirReaderAsync(
    join(dir, "week"),
    events,
    log,
    () => Date.now() + SETTLE_MS + 1000,
  );
  const v100 = questVersion(questFile(60100)).toString(16);
  try {
    const first = read();
    const second = read();
    assert.equal(first, second, "an overlapping read shares the one under way");
    await first;
    assert.equal(said.length, 1);
    assert.match(said[0]!, /^! event quests: can't read .*week/);

    mkdirSync(join(dir, "week"));
    await read();
    assert.deepEqual(said.slice(1), ["event quests: none"]);

    writeFileSync(join(dir, "week", "a.mib"), questFile(60100));
    await read();
    assert.deepEqual(
      events.list().map((q) => q.id),
      [60100],
    );
    assert.deepEqual(said.slice(2), [`event quests: 60100 a.mib (${v100})`]);
    await read();
    assert.equal(said.length, 3, "unchanged reading isn't said again");

    const next = questFile(60100, 2500, 0x34);
    writeFileSync(join(dir, "week", "a.mib"), next);
    await read();
    assert.deepEqual(said.slice(3), [
      `event quests: 60100 a.mib (${questVersion(next).toString(16)})`,
    ]);

    rmSync(join(dir, "week"), { recursive: true });
    await read();
    await read();
    assert.equal(said.length, 5);
    assert.match(said[4]!, /^! event quests: can't read .*week/);

    await assert.rejects(readQuestDirAsync(join(dir, "absent")), /ENOENT/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
