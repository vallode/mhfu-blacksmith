import assert from "node:assert/strict";
import { test } from "node:test";
import { LINE_MAX, LogBook, parseLogQuery } from "../src/logbook.js";

test("the ring keeps only the newest lines, oldest first", () => {
  let now = 100;
  const book = new LogBook(3, () => now++);
  for (const text of ["a", "b", "c", "d", "e"]) book.add(text);
  assert.deepEqual(
    book.list().map((line) => line.text),
    ["c", "d", "e"],
  );
  assert.deepEqual(
    book.list().map((line) => line.at),
    [102, 103, 104],
  );
});

test("add defaults the level to info and stamps the line with now", () => {
  const book = new LogBook(3, () => 42);
  const line = book.add("hello");
  assert.deepEqual(line, { at: 42, level: "info", text: "hello" });
  assert.equal(book.add("careful", "warn").level, "warn");
});

test("a line over LINE_MAX is cut and ends with an ellipsis; one at LINE_MAX is not", () => {
  const book = new LogBook(3);
  const exact = book.add("x".repeat(LINE_MAX));
  assert.equal(exact.text, "x".repeat(LINE_MAX));

  const long = book.add("y".repeat(LINE_MAX + 1));
  assert.equal(long.text, "y".repeat(LINE_MAX) + "…");
});

test("find matches every word in any case, ignoring extra whitespace", () => {
  const book = new LogBook();
  book.add("Hunters dropped: peer refused");
  book.add("Hunters joined");
  book.add("peer connected");
  assert.deepEqual(
    book.find({ q: "  HUNTERS   peer " }).map((line) => line.text),
    ["Hunters dropped: peer refused"],
  );
  assert.deepEqual(
    book.find({ q: "hunters missing" }).map((line) => line.text),
    [],
  );
});

test("find matches a MAC written with colons against a colon-less MAC in the text", () => {
  const book = new LogBook();
  book.add("peer AABBCCDDEEFF connected");
  book.add("peer 112233445566 connected");
  assert.deepEqual(
    book.find({ q: "aa:bb:cc:dd:ee:ff" }).map((line) => line.text),
    ["peer AABBCCDDEEFF connected"],
  );
  assert.deepEqual(
    book.find({ q: "AA:BB:CC:DD:EE:FF" }).map((line) => line.text),
    ["peer AABBCCDDEEFF connected"],
  );
});

test("find's level keeps that level and worse: warn includes error, excludes info", () => {
  const book = new LogBook();
  book.add("an info", "info");
  book.add("a warning", "warn");
  book.add("an error", "error");

  assert.deepEqual(
    book.find().map((line) => line.text),
    ["an info", "a warning", "an error"],
  );
  assert.deepEqual(
    book.find({ level: "info" }).map((line) => line.text),
    ["an info", "a warning", "an error"],
  );
  assert.deepEqual(
    book.find({ level: "warn" }).map((line) => line.text),
    ["a warning", "an error"],
  );
  assert.deepEqual(
    book.find({ level: "error" }).map((line) => line.text),
    ["an error"],
  );
});

test("find's limit keeps the newest matching lines", () => {
  const book = new LogBook();
  for (const text of ["one", "two", "three", "four"]) book.add(text);
  assert.deepEqual(
    book.find({ limit: 2 }).map((line) => line.text),
    ["three", "four"],
  );
  assert.deepEqual(
    book.find({ limit: 10 }).map((line) => line.text),
    ["one", "two", "three", "four"],
  );
});

test("subscribe hears each new line until it unsubscribes", () => {
  const book = new LogBook();
  const heard: string[] = [];
  const stop = book.subscribe((line) => heard.push(line.text));
  book.add("first");
  book.add("second");
  stop();
  book.add("third");
  assert.deepEqual(heard, ["first", "second"]);
});

test("handOver returns the lines oldest first", () => {
  const book = new LogBook(2);
  book.add("old");
  book.add("new");
  assert.deepEqual(book.handOver(), { lines: book.list() });
  assert.deepEqual(
    book.handOver().lines.map((line) => line.text),
    ["old", "new"],
  );
});

test("takeOver puts the old lines before mine and trims to length", () => {
  const book = new LogBook(4, () => 10);
  book.add("mine1");
  book.add("mine2");
  const oldState = {
    lines: ["old1", "old2", "old3"].map((text, i) => ({ at: i, level: "info" as const, text })),
  };
  book.takeOver(oldState);
  assert.deepEqual(
    book.list().map((line) => line.text),
    ["old2", "old3", "mine1", "mine2"],
  );
});

test("takeOver(undefined) keeps the lines already logged", () => {
  const book = new LogBook(3, () => 5);
  book.add("a");
  book.add("b");
  book.add("c");
  book.add("d");
  book.takeOver(undefined);
  assert.deepEqual(
    book.list().map((line) => line.text),
    ["b", "c", "d"],
  );
  book.add("e");
  assert.deepEqual(
    book.list().map((line) => line.text),
    ["c", "d", "e"],
  );
});

test("parseLogQuery reads q, level and limit from the search string", () => {
  assert.deepEqual(parseLogQuery(new URLSearchParams("")), {
    q: undefined,
    level: undefined,
    limit: undefined,
  });
  assert.deepEqual(parseLogQuery(new URLSearchParams("q=hunters+aa%3Abb&level=error&limit=5")), {
    q: "hunters aa:bb",
    level: "error",
    limit: 5,
  });
  assert.deepEqual(parseLogQuery(new URLSearchParams("level=warn")), {
    q: undefined,
    level: "warn",
    limit: undefined,
  });
});

test("parseLogQuery accepts only warn or error as the level", () => {
  for (const level of ["info", "debug", "", "WARN", "nope"]) {
    assert.equal(
      parseLogQuery(new URLSearchParams({ level })).level,
      undefined,
      `level ${JSON.stringify(level)}`,
    );
  }
});

test("parseLogQuery accepts only positive integer limits", () => {
  for (const limit of ["0", "-1", "2.5", "abc", "", "Infinity"]) {
    assert.equal(
      parseLogQuery(new URLSearchParams({ limit })).limit,
      undefined,
      `limit ${JSON.stringify(limit)}`,
    );
  }
  assert.equal(parseLogQuery(new URLSearchParams("limit=1")).limit, 1);
  assert.equal(parseLogQuery(new URLSearchParams("limit=250")).limit, 250);
});
