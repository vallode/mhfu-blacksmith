/**
 * The online server's card (lib/online-card.ts): its path carries all it
 * shows, only a path of its own reaches it, and it lays out with satori.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import satori from "satori";
import { route } from "../src/cloudflare/routes";
import { CARD_FONT, CARD_FONT_PATH } from "../src/lib/card-tree";
import {
  HOUR_COUNT,
  LANGUAGES,
  ONLINE_CARD,
  onlineCardPath,
  onlineCardTree,
  parseOnlineCardPath,
  type OnlineCard,
} from "../src/lib/online-card";

const hours = Array.from({ length: HOUR_COUNT }, (_, i) => i);
const busy: OnlineCard = {
  ...{ hunters: 12, village: 3, inHalls: 9, ping: 55, hours },
  halls: [
    { hall: 2, hunters: 3, out: 3, rank: 1, monster: 75, languages: [2, 1] },
    { hall: 12, hunters: 4, out: 3, rank: 3 },
    { hall: 24, hunters: 2, out: 0, languages: [16] },
  ],
};
const empty: OnlineCard = {
  ...{ hunters: 0, village: 0, inHalls: 0, halls: [] },
  hours: hours.map(() => 0),
};
const full: OnlineCard = {
  ...{ hunters: 9999, village: 9999, inHalls: 9999, ping: 9999 },
  hours: hours.map(() => 9999),
  halls: hours.map((i) => ({
    hall: i + 1,
    hunters: 8,
    out: 4,
    rank: 2,
    monster: 1,
    languages: [1, 9],
  })),
};
const pathOf = (card: OnlineCard) => onlineCardPath(card).split("?")[0]!;

describe("the online card's path", () => {
  it("carries all the card shows", () => {
    for (const card of [busy, empty, full])
      assert.deepEqual(parseOnlineCardPath(pathOf(card)), card);
  });

  it("routes to the Worker's card, GET and HEAD only", () => {
    const url = new URL(onlineCardPath(busy), "https://x.example");
    assert.deepEqual(route(url, "GET"), { kind: "online-card", card: busy });
    assert.deepEqual(route(url, "POST"), { kind: "asset" });
  });

  it("is refused when it isn't one a card has", () => {
    const code = (halls: string, day = hours.join(".")) =>
      `/embed/cards/online/12.3.9.55~${halls}~${day}.png`;
    assert.ok(parseOnlineCardPath(code("2.3.3.1.75")));
    assert.ok(parseOnlineCardPath(code("2.3.3.1.75-16-1")));
    for (const p of [
      code("25.3.3.1.75"), // no such hall
      code("0.3.3.1.75"),
      code("2.3.3.1.75_2.1.0.0.0"), // twice
      code("3.3.3.1.75_2.1.0.0.0"), // out of order
      code("2.0.0.0.0"), // nobody in it
      code("2.3.4.1.75"), // more out than in it
      code("2.3.3.4.75"), // no such rank
      code("02.3.3.1.75"), // a second path for the same card
      code("2.3.3.1.75-17"), // no such language
      code("2.3.3.1.75-0"),
      code("2.3.3.1.75-1-1"), // twice
      code("2.3.3.1.75-1-2-3"), // more than a tile has room for
      code("2.3.3.1.75", "1.2.3"),
      code("2.30000.3.1.75"),
      "/embed/cards/online/.png",
    ])
      assert.equal(parseOnlineCardPath(p), null, p);
  });
});

it("the online card lays out, empty and full", async () => {
  const pixel =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const assets = { frame: pixel, ticket: pixel, monsters: { 75: pixel, 1: pixel } };
  const data = fs.readFileSync(path.join(__dirname, "../public", CARD_FONT_PATH));
  const fonts = [{ name: CARD_FONT, data, weight: 400 as const, style: "normal" as const }];
  for (const card of [busy, empty, full]) {
    const tree = onlineCardTree(card, assets);
    const codes = JSON.stringify(tree).match(/"(EN|ES|JA|AR)"/g) ?? [];
    const listed = card.halls.flatMap((t) => t.languages ?? []).map((n) => `"${LANGUAGES[n - 1]}"`);
    assert.deepEqual(codes, listed);
    const svg = await satori(tree as never, { ...ONLINE_CARD, fonts });
    assert.match(svg, /width="1152" height="1440"/);
  }
});
