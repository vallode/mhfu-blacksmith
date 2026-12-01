import assert from "node:assert/strict";
import { test } from "node:test";
import { RELEASES as WHETSTONE_RELEASES } from "whetstone/src/releases.js";
import { RELEASES } from "../src/releases.js";
import { LOGIC_VERSION } from "../src/version.js";

test("releases count down by one from LOGIC_VERSION, each saying what changed", () => {
  assert.equal(LOGIC_VERSION, RELEASES[0]!.version);
  const whetstone = new Set(WHETSTONE_RELEASES.map((r) => r.version));
  RELEASES.forEach((release, k) => {
    if (k) assert.equal(release.version, RELEASES[k - 1]!.version - 1, "one less than the next");
    assert.ok(
      release.whetstone || release.changes.length,
      `logic ${release.version} says what changed`,
    );
    if (release.whetstone)
      assert.ok(whetstone.has(release.whetstone), `${release.whetstone} is a Whetstone release`);
  });
});

test("the newest Whetstone release is in a randomfu release", () => {
  assert.ok(RELEASES.some((r) => r.whetstone === WHETSTONE_RELEASES[0]!.version));
});
