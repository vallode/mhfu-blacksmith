/**
 * The 3×3 hitzone grid card (lib/hitzone-card.ts): every monster with
 * hitzones lays out with satori, the URL changes with its data, and the view
 * picks the side view for the Rath family.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import satori from "satori";
import { CARD, CARD_FONT, CARD_FONT_PATH } from "../src/lib/card-tree";
import {
  HITZONE_CARD_SPRITES,
  HITZONE_TYPES,
  hitzoneCardTree,
  hitzoneCardUrl,
  viewFor,
  type DamageType,
  type HitzoneCardSprites,
} from "../src/lib/hitzone-card";
import { getMonster, getMonsterCategories, getMonsters } from "../src/lib/monsters";

const font = fs.readFileSync(path.join(process.cwd(), "public", CARD_FONT_PATH));
// A 1×1 transparent PNG for every image: the layout is what's under test.
const pixel =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const images = Object.fromEntries(HITZONE_TYPES.map((t) => [t, pixel])) as Record<
  DamageType,
  string
>;
const sprites = Object.fromEntries(
  HITZONE_CARD_SPRITES.map((name) => [name, pixel]),
) as HitzoneCardSprites;

describe("hitzone card", () => {
  it("lays out every monster's grid", async () => {
    for (const category of getMonsterCategories()) {
      for (const m of getMonsters(category)) {
        if (!m.hitzones) continue;
        const svg = await satori(
          hitzoneCardTree(m, viewFor(m.name), images, pixel, sprites) as never,
          {
            width: CARD.width,
            height: CARD.height,
            fonts: [{ name: CARD_FONT, data: font, weight: 400, style: "normal" }],
          },
        );
        assert.match(svg, /^<svg /, m.slug);
      }
    }
  });

  it("uses the isometric view by default", () => {
    assert.equal(viewFor("Rathian"), "iso");
    assert.equal(viewFor("Rathalos"), "iso");
    assert.equal(viewFor("Tigrex"), "iso");
    assert.equal(viewFor("Rajang"), "iso");
  });

  it("gives a changed monster a new card URL", () => {
    const rathalos = getMonster("flying-wyvern", "rathalos")!;
    const url = hitzoneCardUrl(rathalos);
    assert.match(url, /^\/embed\/cards\/hitzones\/rathalos\.png\?v=\d+\.[0-9a-z]+$/);
    assert.equal(hitzoneCardUrl({ ...rathalos }), url);
    const changed = {
      ...rathalos,
      hitzones: { ...rathalos.hitzones, head: { ...rathalos.hitzones!.head, cut: "75" } },
    };
    assert.notEqual(hitzoneCardUrl(changed), url);
  });
});
