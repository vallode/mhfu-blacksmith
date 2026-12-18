import assert from "node:assert/strict";
import { test } from "node:test";
import { HEADER } from "../src/link.js";
import {
  RELEASE,
  Releases,
  VERSION_LEN,
  compareVersions,
  isReleaseAsk,
  parseNewest,
  releasesReader,
} from "../src/releases.js";
import { readRelease, releaseAsk } from "./release-packets.js";

test("compareVersions orders date versions by their numbers, a missing part as 0", () => {
  assert.ok(compareVersions("2026.12.09", "2026.12.09.2") < 0);
  assert.ok(compareVersions("2026.12.10", "2026.12.09.3") > 0);
  assert.ok(compareVersions("2027.01.01", "2026.12.31") > 0);
  assert.equal(compareVersions("2026.12.09", "2026.12.09.0"), 0);
});

test("parseNewest takes the newest of the site's list, and says why it won't take the rest", () => {
  const list = ["2026.12.16", "2026.12.20", "2026.12.13", "2026.12.16.2"];
  assert.deepEqual(parseNewest({ releases: list }), { newest: "2026.12.20" });
  const why = (json: unknown) => (parseNewest(json) as { why: string }).why;
  assert.equal(why(null), "no releases listed");
  assert.equal(why({}), "no releases listed");
  assert.equal(why({ releases: [] }), "no releases listed");
  assert.equal(why({ releases: ["v6"] }), 'not a version: "v6"');
  assert.equal(
    why({ releases: ["2026.12.20.12345678"] }),
    'not a version: "2026.12.20.12345678"',
    "longer than the packet's room",
  );
  assert.equal(
    why({ releases: [{ version: "2026.12.20" }] }),
    'not a version: {"version":"2026.12.20"}',
  );
});

test("isReleaseAsk wants the link magic, its type and room for a version", () => {
  assert.ok(isReleaseAsk(releaseAsk("2026.12.16")));
  assert.ok(!isReleaseAsk(releaseAsk("2026.12.16", RELEASE)));
  assert.ok(!isReleaseAsk(releaseAsk("2026.12.16").subarray(0, HEADER + VERSION_LEN - 1)));
  const wrong = releaseAsk("2026.12.16");
  wrong[0] = 0;
  assert.ok(!isReleaseAsk(wrong));
});

test("an older disc hears of the newest release", () => {
  const releases = new Releases();
  releases.set("2026.12.20");
  assert.equal(releases.newest, "2026.12.20");
  assert.equal(readRelease(releases.answer(releaseAsk("2026.12.16.2"))!), "2026.12.20");
  releases.set("2026.12.21");
  assert.equal(
    readRelease(releases.answer(releaseAsk("2026.12.16"))!),
    "2026.12.21",
    "a newer one",
  );
});

test("an up-to-date, newer or unreadable disc, or a server with no releases, gets no answer", () => {
  const releases = new Releases();
  assert.equal(releases.answer(releaseAsk("2026.12.16")), undefined, "nothing read yet");
  releases.set("2026.12.20");
  assert.equal(releases.answer(releaseAsk("2026.12.20")), undefined, "up to date");
  assert.equal(releases.answer(releaseAsk("2026.12.21")), undefined, "a newer build");
  assert.equal(releases.answer(releaseAsk("")), undefined);
  assert.equal(releases.answer(releaseAsk("garbage")), undefined);
});

test("releasesReader reads the site's list, keeps the last good one and logs only changes", async () => {
  const releases = new Releases();
  const lines: string[] = [];
  let reply: () => Response = () => Response.json({ releases: ["2026.12.16", "2026.12.20"] });
  const urls: string[] = [];
  const fetcher = (async (url: string) => {
    urls.push(url);
    return reply();
  }) as typeof fetch;
  const read = releasesReader(
    "https://site/releases.json",
    releases,
    (l) => lines.push(l),
    fetcher,
  );
  await read();
  await read();
  assert.deepEqual(urls, ["https://site/releases.json", "https://site/releases.json"]);
  assert.equal(releases.newest, "2026.12.20");
  assert.deepEqual(lines, ["releases: newest Whetstone 2026.12.20"]);
  reply = () => new Response("gone", { status: 404 });
  await read();
  reply = () => Response.json({ releases: [] });
  await read();
  reply = () => new Response("not json");
  await read();
  reply = () => {
    throw new Error("offline");
  };
  await read();
  await read();
  assert.equal(releases.newest, "2026.12.20", "kept");
  assert.equal(lines[1], "releases: https://site/releases.json answered 404");
  assert.equal(lines[2], "releases: https://site/releases.json: no releases listed");
  assert.match(lines[3]!, /^releases: https:\/\/site\/releases\.json: .*JSON/);
  assert.equal(lines[4], "releases: https://site/releases.json: offline");
  assert.equal(lines.length, 5, "the same failure is logged once");
  reply = () => Response.json({ releases: ["2026.12.24"] });
  await read();
  assert.equal(releases.newest, "2026.12.24");
  assert.equal(lines.at(-1), "releases: newest Whetstone 2026.12.24");
});
