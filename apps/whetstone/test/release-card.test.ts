import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import type { Release } from "whetstone/src/releases.js";
import { releaseCard, releaseCardAlt, releaseCardSvg } from "../release-card.js";

const color = () => "#80ff40";
const release: Release = {
  version: "2026.12.08.2",
  savesCarryOver: true,
  changes: [
    { kind: "fix", text: "Gathering Hall: eating no longer crashes." },
    { kind: "feature", text: "Item Box: press △ for <all> & more." },
    { kind: "feature", text: "Item Box: a second note." },
    { kind: "change", text: "Guild perks: zoom the chart." },
  ],
};

test("the card has the version, its day and a count of each kind, and warns of a new save", () => {
  const svg = releaseCardSvg(release, color);
  assert.match(svg, />2026\.12\.08\.2</);
  assert.match(svg, />8 December 2026</);
  assert.doesNotMatch(svg, /Item Box/);
  assert.match(svg, />2 new</);
  assert.doesNotMatch(svg, /other</);
  assert.doesNotMatch(svg, /Start a new save/);
  assert.match(releaseCardSvg({ ...release, savesCarryOver: false }, color), /Start a new save/);
  assert.throws(() => releaseCardSvg(release, () => "red"), /isn't a #rrggbb colour/);
  assert.equal(
    releaseCardAlt(release),
    "Whetstone 2026.12.08.2 patch notes: 2 new, 1 changed, 1 fixed.",
  );
});

test("the card is a 1200×630 JPEG", async () => {
  const { format, width, height } = await sharp(await releaseCard(release, color)).metadata();
  assert.deepEqual([format, width, height], ["jpeg", 1200, 630]);
});
