import assert from "node:assert/strict";
import { test } from "node:test";
import { Days, type Online, parseDay, totalsOf } from "../src/days.js";

const T = Date.UTC(2026, 11, 23, 23, 50);
const on = (mac: string, more: Partial<Online> = {}): Online => ({
  ...{ mac, name: `N${mac}`, relay: true, noRelay: false },
  ...more,
});

function make(files: Record<string, string> = {}) {
  const clock = { now: T };
  let saves = 0;
  const days = new Days({
    now: () => clock.now,
    save: (day, text) => (saves++, (files[day] = text)),
    saved: (day) => files[day],
  });
  const tick = (seconds: number, ...online: Online[]) => {
    for (let k = 0; k < seconds; k++) {
      clock.now += 1000;
      days.tick(online);
    }
  };
  return { days, clock, files, tick, saves: () => saves };
}

test("a day's totals: players, logins, playtime, the peak and who had no relay", () => {
  const { days, tick } = make();
  days.login("a", "A");
  days.login("a", "A2");
  days.login("gone", "in and out within a second");
  days.tick([]);
  tick(180, on("a"), on("b", { relay: false, noRelay: true }));
  tick(180, on("a"), on("c", { relay: false, noRelay: true }), on("d", { relay: false }));
  tick(1, on("c")); // turned the relay on
  const { players } = days.today;
  assert.deepEqual(players["a"], {
    name: "Na",
    seconds: 360,
    logins: 2,
    relay: true,
    noRelay: false,
  });
  assert.deepEqual(totalsOf(days.today), {
    ...{ day: "2026-12-23", players: 5, logins: 3, playtimeHours: 0.3, peakHunters: 3 },
    ...{ relayOff: 1, relayFixed: 1 },
  });
});

test("time the server wasn't running, or the clock went back, isn't counted", () => {
  const { days, clock, tick } = make();
  days.tick([on("a")]);
  assert.equal(days.today.players["a"]!.seconds, 0, "nothing before the first tick");
  clock.now += 5001;
  days.tick([on("a")]);
  assert.equal(days.today.players["a"]!.seconds, 0);
  clock.now += 5000;
  days.tick([on("a")]);
  assert.equal(days.today.players["a"]!.seconds, 5);
  clock.now -= 2000;
  days.tick([on("a")]);
  tick(1, on("a"));
  assert.equal(days.today.players["a"]!.seconds, 6);
});

test("it's saved every minute, and at midnight UTC for the last time as the next day begins", () => {
  const { days, clock, files, tick, saves } = make();
  tick(59, on("a"));
  assert.equal(saves(), 0);
  tick(1, on("a"));
  assert.equal(saves(), 1);
  assert.equal(parseDay(files["2026-12-23"])!.players["a"]!.seconds, 59);
  clock.now = Date.UTC(2026, 11, 23, 23, 59, 59);
  days.login("b", "B");
  clock.now += 1000;
  days.tick([on("a")]);
  assert.equal(parseDay(files["2026-12-23"])!.players["b"]!.logins, 1);
  assert.equal(days.today.day, "2026-12-24");
  assert.deepEqual(Object.keys(days.today.players), ["a"]);
  assert.equal(days.today.peak, 1);
});

test("a cold start goes on from today's file, and from no other", () => {
  const first = make();
  first.tick(10, on("a"));
  first.days.save();
  const next = make(first.files);
  next.days.resume();
  assert.equal(next.days.today.players["a"]!.seconds, 9);
  const wrong = make({ "2026-12-23": JSON.stringify({ day: "2026-12-22", peak: 9, players: {} }) });
  wrong.days.resume();
  assert.equal(wrong.days.today.peak, 0);
  const none = new Days({ now: () => T, save: () => {} });
  none.resume();
  assert.equal(none.today.day, "2026-12-23");
});

test("the next process goes on counting where the last stopped", () => {
  const old = make();
  old.tick(10, on("a"));
  const next = make();
  next.days.takeOver(structuredClone(old.days.handOver()));
  next.clock.now = old.clock.now;
  next.tick(1, on("a"));
  assert.equal(next.days.today.players["a"]!.seconds, 10);
});

test("a day holds so many players and no more; those it has still count", () => {
  const { days } = make();
  for (let k = 0; k < 20_000; k++) days.login(`p${k}`, "");
  days.login("late", "L");
  days.tick([on("late"), on("p1", { name: "One" })]);
  assert.equal(days.today.players["late"], undefined);
  assert.equal(days.today.players["p1"]!.name, "One");
  // The next process counts those handed over.
  const next = make().days;
  next.takeOver(days.handOver());
  next.login("late", "L");
  assert.equal(next.today.players["late"], undefined);
});

test("parseDay takes a saved day and refuses anything else", () => {
  const day = { day: "2026-12-23", peak: 1, players: {} };
  assert.deepEqual(parseDay(JSON.stringify(day)), day);
  for (const bad of [undefined, "{cut", "null", "7"]) assert.equal(parseDay(bad), undefined);
  for (const more of [{ day: 1 }, { peak: "1" }, { players: 3 }, { players: null }])
    assert.equal(parseDay(JSON.stringify({ ...day, ...more })), undefined);
});
