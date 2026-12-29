import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { TOP, handleBoards, type BoardEntry } from "../src/boards.js";
import { MemoryStore, type HunterRow } from "../src/link.js";
import { DAY_MS, PERIODS, STATS, StatsStore } from "../src/stats.js";
import { SqliteStore } from "../src/store.js";

const DAY = 20000;
const NOW = DAY * DAY_MS + 1000;
const id = (n: number) => n.toString(16).padStart(32, "0");

function row(n: number, discordId: string, saveName = `Hunter${n}`): HunterRow {
  return {
    id: id(n),
    key: new Uint8Array(16),
    discordId,
    saveName,
    discordName: "x",
    linkedAt: 0,
    lastSeen: 0,
  };
}

/** Hunters 1..n, each its own account (100 + k), with k minutes online today. */
function setup(n = 3) {
  const stats = new StatsStore(":memory:");
  const links = new MemoryStore();
  for (let k = 1; k <= n; k++) {
    links.put(row(k, String(100 + k)));
    stats.add(DAY, [{ hunter: id(k), online: 60 * k, village: 0, hall: 0, sessions: 1 }], []);
  }
  const call = (path: string, body: unknown) =>
    handleBoards(stats, links, path, typeof body === "string" ? body : JSON.stringify(body), NOW);
  return { stats, links, call };
}

test("bad JSON, a non-object, or a bad discordId is a 400 on every path", () => {
  const { call } = setup();
  for (const path of ["/leaderboard", "/stats", "/stats/public"]) {
    assert.deepEqual(call(path, "{"), { status: 400, json: { error: "not JSON" } });
    assert.deepEqual(call(path, "null"), { status: 400, json: { error: "not JSON" } });
    assert.deepEqual(call(path, { discordId: "abc" }), {
      status: 400,
      json: { error: "discordId" },
    });
  }
});

test("an unknown path is a 404", () => {
  const { call } = setup();
  assert.deepEqual(call("/nope", { discordId: "1" }), { status: 404 });
});

test("/leaderboard: a stat or period it doesn't know is a 400; the period defaults to a week", () => {
  const { call } = setup();
  assert.deepEqual(call("/leaderboard", { discordId: "1", stat: "gold" }), {
    status: 400,
    json: { error: "stat" },
  });
  assert.deepEqual(call("/leaderboard", { discordId: "1", stat: "playtime", period: "year" }), {
    status: 400,
    json: { error: "period" },
  });
  const ok = call("/leaderboard", { discordId: "1", stat: "playtime" });
  assert.equal(ok.status, 200);
  assert.equal((ok.json as { period: string }).period, "week");
});

test("/leaderboard: accounts are named unless hidden; hidden ones keep their place with no name", () => {
  const { stats, call } = setup();
  stats.setPublic("101", false, NOW);
  stats.setPublic("103", false, NOW);
  const got = call("/leaderboard", { discordId: "101", stat: "playtime", period: "all" });
  assert.deepEqual(got, {
    status: 200,
    json: {
      stat: "playtime",
      period: "all",
      hunters: 3,
      top: [
        { rank: 1, value: 180 },
        { rank: 2, value: 120, name: "Hunter2", discordId: "102" },
        { rank: 3, value: 60 },
      ],
      you: [{ name: "Hunter1", rank: 3, value: 60 }],
      public: false,
    },
  });
  // Nothing of a hidden hunter's ID or name anywhere in it.
  const text = JSON.stringify(got);
  assert.ok(!text.includes(id(3)) && !text.includes("Hunter3") && !text.includes("103"));
});

test("/leaderboard: equal values share a place; the caller off the board has no rank", () => {
  const { stats, links, call } = setup(2);
  stats.add(DAY, [{ hunter: id(9), online: 120, village: 0, hall: 0, sessions: 1 }], []);
  links.put(row(9, "109"));
  links.put(row(10, "110"));
  const got = call("/leaderboard", { discordId: "110", stat: "playtime" }).json as {
    top: { rank: number }[];
    you: unknown[];
  };
  assert.deepEqual(
    got.top.map((t) => t.rank),
    [1, 1, 3],
  );
  assert.deepEqual(got.you, [{ name: "Hunter10", rank: null, value: 0 }]);
});

test("/leaderboard: a hunter no longer linked is left out of the ranks", () => {
  const { links, call } = setup();
  links.delete(id(3));
  const got = call("/leaderboard", { discordId: "1", stat: "playtime" }).json as {
    hunters: number;
    top: { rank: number; value: number }[];
  };
  assert.equal(got.hunters, 2);
  assert.deepEqual(got.top[0], { rank: 1, value: 120, name: "Hunter2", discordId: "102" });
});

test("/leaderboard: at most TOP places", () => {
  const { call } = setup(TOP + 5);
  const got = call("/leaderboard", { discordId: "1", stat: "playtime" }).json as {
    hunters: number;
    top: unknown[];
  };
  assert.equal(got.hunters, TOP + 5);
  assert.equal(got.top.length, TOP);
});

test("/stats: your own numbers, public or not", () => {
  const { call } = setup();
  const got = call("/stats", { discordId: "101" });
  assert.equal(got.status, 200);
  const json = got.json as {
    public: boolean;
    hunters: { name: string; week: { playtime: number }; all: { sessions: number } }[];
  };
  assert.equal(json.public, true);
  assert.equal(json.hunters.length, 1);
  assert.equal(json.hunters[0]!.name, "Hunter1");
  assert.equal(json.hunters[0]!.week.playtime, 60);
  assert.equal(json.hunters[0]!.all.sessions, 1);
});

test("/leaderboard: a caller who didn't hide their name is public", () => {
  const { call } = setup();
  const got = call("/leaderboard", { discordId: "101", stat: "playtime", period: "all" }).json as {
    top: { name?: string }[];
    public: boolean;
  };
  assert.equal(got.public, true);
  assert.deepEqual(
    got.top.map((t) => t.name),
    ["Hunter3", "Hunter2", "Hunter1"],
  );
});

test("/stats: your own, hidden or not, says which", () => {
  const { stats, call } = setup();
  assert.equal((call("/stats", { discordId: "101" }).json as { public: boolean }).public, true);
  stats.setPublic("101", false, NOW);
  const got = call("/stats", { discordId: "101" }).json as {
    public: boolean;
    hunters: unknown[];
  };
  assert.equal(got.public, false);
  assert.equal(got.hunters.length, 1);
});

test("/stats: someone else's unless they hid theirs", () => {
  const { stats, call } = setup();
  stats.setPublic("102", false, NOW);
  assert.deepEqual(call("/stats", { discordId: "101", target: "102" }), {
    status: 200,
    json: { hidden: true },
  });
  stats.setPublic("102", true, NOW);
  const got = call("/stats", { discordId: "101", target: "102" }).json as {
    public: boolean;
    hunters: { name: string }[];
  };
  assert.equal(got.public, true);
  assert.deepEqual(
    got.hunters.map((h) => h.name),
    ["Hunter2"],
  );
  assert.deepEqual(call("/stats", { discordId: "101", target: 102 }), {
    status: 400,
    json: { error: "target" },
  });
});

test("/stats/public: sets the caller's flag; anything but a boolean is a 400", () => {
  const { stats, call } = setup();
  assert.deepEqual(call("/stats/public", { discordId: "101", public: "yes" }), {
    status: 400,
    json: { error: "public" },
  });
  assert.deepEqual(call("/stats/public", { discordId: "101", public: false }), {
    status: 200,
    json: { public: false },
  });
  assert.equal(stats.isPublic("101"), false);
  call("/stats/public", { discordId: "101", public: true });
  assert.equal(stats.isPublic("101"), true);
});

test("/leaderboard: from one file, one query for the board, with the answers of two stores apart", () => {
  const file = new SqliteStore(":memory:");
  const shared = new StatsStore(file.db);
  const apart = new StatsStore(":memory:");
  const memory = new MemoryStore();
  const add = (n: number, seconds: number) => {
    for (const stats of [shared, apart])
      stats.add(
        DAY,
        [{ hunter: id(n), online: seconds, village: 0, hall: seconds, sessions: 1 }],
        [{ a: id(n), b: id(99), hall: 60 }],
      );
  };
  // Accounts of two hunters each; ties; one hidden; one hunter no longer linked; one at 0.
  for (let n = 1; n <= TOP + 6; n++) {
    for (const links of [file, memory]) links.put(row(n, String(100 + (n >> 1))));
    add(n, 60 * (n >> 2));
  }
  add(50, 6000);
  for (const stats of [shared, apart]) stats.setPublic("107", false, NOW);
  const get = mock.method(file, "get");
  const isPublic = mock.method(shared, "isPublic");
  for (const stat of STATS)
    for (const period of PERIODS)
      for (const discordId of ["107", "103", "999"]) {
        const body = JSON.stringify({ discordId, stat, period });
        isPublic.mock.resetCalls();
        const got = handleBoards(shared, file, "/leaderboard", body, NOW);
        assert.deepEqual(got, handleBoards(apart, memory, "/leaderboard", body, NOW));
        assert.equal(isPublic.mock.callCount(), 1, "the caller's own");
      }
  assert.equal(get.mock.callCount(), 0);
  const body = JSON.stringify({ discordId: "107", stat: "playtime" });
  const json = handleBoards(shared, file, "/leaderboard", body, NOW).json as {
    hunters: number;
    top: BoardEntry[];
    public: boolean;
  };
  assert.equal(json.hunters, TOP + 3, "neither the unlinked one nor those at 0");
  assert.deepEqual(json.top[0], { rank: 1, value: 240, name: "Hunter16", discordId: "108" });
  assert.ok(json.top.some((t) => t.name === undefined && t.discordId === undefined));
  assert.equal(json.public, false);
  file.close();
});
