import assert from "node:assert/strict";
import { test } from "node:test";
import { RELEASE_META } from "../src/release-meta.js";
import { RELEASES } from "../src/releases.js";
import { WHETSTONE_OPTIONS } from "../src/settings.js";
import { WHETSTONE_VERSION, formatWhetstoneVersion } from "../src/version.js";

test("releases are dated versions, newest first, and the newest is WHETSTONE_VERSION", () => {
  assert.equal(WHETSTONE_VERSION, RELEASES[0]!.version);
  const keys = new Set<string>(WHETSTONE_OPTIONS.map((o) => o.key));
  let after: [number, number] | null = null;
  for (const release of RELEASES) {
    const match = /^(\d{4})\.(\d{2})\.(\d{2})(?:\.([2-9]|[1-9]\d+))?$/.exec(release.version);
    assert.ok(match, `${release.version} is a date, then .2, .3 for later releases that day`);
    const [, y, m, d, nth] = match;
    const day = new Date(Date.UTC(+y!, +m! - 1, +d!));
    assert.equal(
      day.toISOString().slice(0, 10),
      `${y}-${m}-${d}`,
      `${release.version} is a real day`,
    );
    const at: [number, number] = [day.getTime(), nth ? +nth : 1];
    if (after) {
      assert.ok(
        at[0] < after[0] || (at[0] === after[0] && at[1] < after[1]),
        `${release.version} comes before the release above it`,
      );
    }
    after = at;
    assert.ok(release.changes.length > 0, `${release.version} says what changed`);
    for (const change of release.changes) {
      assert.ok(!change.option || keys.has(change.option), `${change.option} is an option`);
    }
  }
});

test("RELEASE_META is every release's version and save flag, in the same order", () => {
  assert.deepEqual(
    RELEASE_META,
    RELEASES.map(({ version, savesCarryOver }) => ({ version, savesCarryOver })),
  );
});

test("numbered versions from before the dates read as v6", () => {
  assert.equal(formatWhetstoneVersion(6), "v6");
  assert.equal(formatWhetstoneVersion("2026.12.01"), "2026.12.01");
});
