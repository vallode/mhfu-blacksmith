import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decodeSearchBundle, encodeSearchBundle, type SearchEntry } from "../src/lib/search-index";

describe("search-index", () => {
  const sample: SearchEntry[] = [
    {
      name: "Hunter's Bow I",
      slug: "hunter-s-bow-i",
      url: "/blacksmith/bow/hunter-s-bow-i/",
      category: "weapon",
      type: "bow",
      rank: "low-rank",
      rarity: 1,
      elements: "",
      skills: "",
    },
    {
      name: "Mafumofu Hood",
      slug: "mafumofu-hood-male",
      url: "/armorsmith/helmet/low-rank/mafumofu-hood-male/",
      category: "armor",
      type: "helmet",
      rank: "low-rank",
      rarity: 1,
      elements: "",
      skills: "Cold Res",
    },
    {
      name: "Gathering - Snowy Mountains",
      slug: "10101",
      url: "/quests/village/10101/",
      category: "quest",
      type: "village",
      rank: "Village 1★",
      rarity: 0,
      elements: "",
      skills: "",
    },
    {
      name: "Potion",
      slug: "potion",
      url: "/items/potion/",
      category: "item",
      type: "item-1",
      color: "item-2",
      rank: null,
      rarity: 1,
      elements: "",
      skills: "",
    },
    {
      name: "Veggie Elder",
      slug: "veggie-elder",
      url: "/veggie-elder/",
      category: "page",
      type: "mushroom",
      rank: null,
      rarity: 0,
      elements: "",
      skills: "trade trades swap exchange",
    },
  ];

  test("round-trips compact bundle losslessly", () => {
    const encoded = encodeSearchBundle(sample);
    // Slugs that match slugify(name) are omitted on the wire.
    assert.equal(encoded.items[0]!.s, undefined);
    assert.equal(encoded.items[1]!.s, "mafumofu-hood-male");
    assert.equal(encoded.items[2]!.s, "10101");
    // Empty/default fields are omitted.
    assert.equal(encoded.items[0]!.e, undefined);
    assert.equal(encoded.items[0]!.k, undefined);
    assert.equal(encoded.items[2]!.r, undefined);

    const decoded = decodeSearchBundle(encoded);
    assert.deepEqual(decoded, sample);
  });

  test("passes through legacy uncompacted arrays", () => {
    assert.deepEqual(decodeSearchBundle(sample), sample);
  });
});
