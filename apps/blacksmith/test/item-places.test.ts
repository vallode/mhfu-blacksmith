/** Item places (lib/item-places.ts): gathering points and shops indexed by item. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import {
  buildItemPlaces,
  decodeItemPlaces,
  encodeItemPlaces,
  farmPlaceLabel,
  shopStagesLabel,
  type FarmFile,
  type GatheringFile,
  type ShopPlace,
  type ShopsFile,
} from "../src/lib/item-places";
import { gatherPointsLabel } from "../src/lib/i18n/place-labels";
import { en } from "../src/lib/i18n/messages/en";
import { buildAreaMaps } from "../src/lib/area-maps";
import { buildItemNameIndex, normalizeItemName, type ItemRecord } from "../src/lib/items";
import { DATA_DIR } from "../src/lib/paths";
import { readData } from "game-data";

const ITEM_IDS: Record<string, number> = { "Iron Ore": 1, Potion: 2, "Mountain Herbs": 3 };
const itemId = (name: string) => ITEM_IDS[name];

const node = (kind: "gather" | "mine" | "bug" | "fish", items: [string, number][]) => ({
  kind,
  count: 1,
  items: items.map(([item, chance]) => ({ item, chance })),
});

const gathering: GatheringFile = {
  layouts: [
    {
      map: "Snowy Mountains (Day)",
      quests: [1001, 1002, 1003, 30001],
      areas: [
        { area: 0, nodes: [node("gather", [["Potion", 100]])] },
        { area: 2, nodes: [node("mine", [["Iron Ore", 45]])] },
        { area: 5, nodes: [node("mine", [["Iron Ore", 20]]), node("bug", [["Iron Ore", 5]])] },
      ],
    },
    {
      // A gathering quest's own points on the same map and rank.
      map: "Snowy Mountains (Day)",
      quests: [10001],
      areas: [
        { area: 1, nodes: [node("gather", [["Mountain Herbs", 75]])] },
        { area: 2, nodes: [node("mine", [["Iron Ore", 90]])] },
      ],
    },
    {
      map: "Old Desert",
      texture: "map27",
      quests: [3001, 20001],
      areas: [
        {
          area: 3,
          nodes: [{ ...node("mine", [["Iron Ore", 30]]), positions: [[40, 50]] }],
        },
        // An area the map doesn't draw.
        { area: 11, nodes: [node("gather", [["Potion", 50]])] },
      ],
    },
  ],
};

const quests = [
  { id: 1001, hub: "guild", rank: "low-rank" },
  { id: 1002, hub: "guild", rank: "low-rank" },
  { id: 1003, hub: "village", rank: "low-rank" },
  { id: 10001, hub: "village", rank: "low-rank" },
  { id: 3001, hub: "guild", rank: "g-rank" },
  { id: 20001, hub: "training-school", rank: null },
  { id: 30001, hub: "guild", rank: "low-rank" }, // hidden
  { id: 60010, hub: "event", rank: "g-rank" },
];

const shops: ShopsFile = {
  shops: [
    {
      name: "Village general store",
      currency: "zenny",
      items: [
        { item: "Potion", price: 66, stages: [1, 2, 3] },
        { item: "Iron Ore", price: 30, stages: [3] },
      ],
    },
    {
      // Lists 3 and 4 are empty on the disc.
      name: "Peddler",
      currency: "zenny",
      items: [
        { item: "Potion", price: 66, stages: [5] },
        { item: "Mountain Herbs", price: 10, stages: [1, 2] },
      ],
    },
  ],
};

const farm: FarmFile = {
  points: [
    {
      name: "Mining Point",
      spot: "mining",
      gathers: 3,
      most_gathers: 4,
      items: [
        { item: "Iron Ore", chance: 24 },
        { item: "Unknown Ore", chance: 76 },
      ],
    },
    {
      name: "Modified Bee Hive",
      spot: "honey",
      gathers: 5,
      most_gathers: 6,
      // A 0% row never comes up.
      items: [
        { item: "Mountain Herbs", chance: 0 },
        { item: "Potion", chance: 100 },
      ],
    },
  ],
};

describe("item places", () => {
  const places = buildItemPlaces(gathering, shops, farm, quests, itemId);

  test("groups gathering by rank or board, then map, best chance first", () => {
    assert.deepEqual(places.get(1)!.gathering, [
      {
        group: "Low Rank",
        map: "Snowy Mountains (Day)",
        points: [
          { kind: "mine", areas: [2, 5] },
          { kind: "bug", areas: [5], chance: 5 },
        ],
        chance: 45,
      },
      {
        group: "G Rank",
        map: "Old Desert",
        points: [{ kind: "mine", areas: [3] }],
        chance: 30,
        mapQuest: 3001,
      },
      {
        group: "Training School",
        map: "Old Desert",
        points: [{ kind: "mine", areas: [3] }],
        chance: 30,
        mapQuest: 20001,
      },
    ]);
  });

  test("leaves out the downloaded quests' points, which no copy of the game has", () => {
    const event: GatheringFile = {
      layouts: [
        {
          map: "Old Desert",
          quests: [60010],
          areas: [{ area: 3, nodes: [node("mine", [["Iron Ore", 30]])] }],
        },
      ],
    };
    const only = buildItemPlaces(event, { shops: [] }, { points: [] }, quests, itemId);
    assert.equal(only.get(1)?.gathering.length ?? 0, 0);
  });

  test("names a quest's own points only for items the map's usual points don't give", () => {
    assert.deepEqual(places.get(3)!.gathering, [
      {
        group: "Low Rank",
        map: "Snowy Mountains (Day)",
        points: [{ kind: "gather", areas: [1] }],
        chance: 75,
        quests: [10001],
      },
    ]);
  });

  test("counts gathers, and adds a quest's unlimited points the usual ones lack", () => {
    const stone = (gathers: number | null, most: number | null, chance: number, count = 1) => ({
      ...node("gather", [["Iron Ore", chance]]),
      count,
      gathers,
      most_gathers: most,
    });
    const found = buildItemPlaces(
      {
        layouts: [
          {
            map: "Old Desert",
            quests: [1001, 1002],
            areas: [
              { area: 1, nodes: [stone(3, 6, 20, 2)] },
              { area: 2, nodes: [stone(2, 8, 45)] },
            ],
          },
          {
            map: "Old Desert",
            quests: [10001],
            areas: [
              { area: 2, nodes: [stone(2, 8, 45)] },
              { area: 6, nodes: [stone(null, null, 100)] },
            ],
          },
        ],
      },
      { shops: [] },
      { points: [] },
      quests,
      itemId,
    );
    assert.deepEqual(found.get(1)!.gathering, [
      {
        group: "Low Rank",
        map: "Old Desert",
        points: [{ kind: "gather", areas: [1, 2], spots: 3, gathers: [2, 8] }],
        chance: 45,
      },
      {
        group: "Low Rank",
        map: "Old Desert",
        points: [
          { kind: "gather", areas: [2], spots: 1, gathers: [2, 8], chance: 45 },
          { kind: "gather", areas: [6], spots: 1, gathers: null },
        ],
        chance: 100,
        quests: [10001],
      },
    ]);
    assert.deepEqual(decodeItemPlaces(encodeItemPlaces(found)), found);
  });

  test("adds a quest's unlimited points only where they beat or move the usual ones", () => {
    const rows = (area: number, chance: number) => {
      const layout = (quests: number[], at: number, percent: number) => ({
        map: "Old Desert",
        quests,
        areas: [
          {
            area: at,
            nodes: [{ ...node("gather", [["Iron Ore", percent]]), gathers: null }],
          },
        ],
      });
      const layouts = [layout([1001, 1002], 3, 14), layout([10001], area, chance)];
      return buildItemPlaces({ layouts }, { shops: [] }, { points: [] }, quests, itemId).get(1)!
        .gathering.length;
    };
    assert.equal(rows(3, 14), 1);
    assert.equal(rows(3, 10), 1);
    assert.equal(rows(3, 100), 2);
    assert.equal(rows(6, 14), 2);
  });

  test("keeps a lower chance on fishing points in the bundle", () => {
    const mixed = buildItemPlaces(
      {
        layouts: [
          {
            map: "Old Desert",
            quests: [1001],
            areas: [
              { area: 1, nodes: [node("fish", [["Iron Ore", 10]])] },
              {
                area: 2,
                nodes: [{ ...node("mine", [["Iron Ore", 30]]), gathers: 2, most_gathers: 4 }],
              },
            ],
          },
        ],
      },
      { shops: [] },
      { points: [] },
      quests,
      itemId,
    );
    assert.equal(mixed.get(1)!.gathering[0]!.points[1]!.chance, 10);
    assert.deepEqual(decodeItemPlaces(encodeItemPlaces(mixed)), mixed);
  });

  test("lists Pokke Farm's points apart from the quests' gathering", () => {
    assert.deepEqual(places.get(1)!.farm, [
      { point: "Mining Point", spot: "mining", chance: 24, amount: 1, gathers: 3, mostGathers: 4 },
    ]);
    assert.deepEqual(places.get(2)!.farm, [
      {
        point: "Modified Bee Hive",
        spot: "honey",
        chance: 100,
        amount: 1,
        gathers: 5,
        mostGathers: 6,
      },
    ]);
    assert.deepEqual(places.get(3)!.farm, []);
    assert.equal(farmPlaceLabel(places.get(1)!.farm[0]!), "Mining · 3-4 per quest");
  });

  test("numbers shop stages over the lists with items", () => {
    assert.deepEqual(places.get(2)!.shops, [
      {
        shop: "Village general store",
        currency: "zenny",
        price: 66,
        stages: [1, 2, 3],
        stageCount: 3,
      },
      { shop: "Peddler", currency: "zenny", price: 66, stages: [3], stageCount: 3 },
    ]);
  });

  test("names a map quest only where the map draws a point that gives the item", () => {
    const g = (id: number) => places.get(id)!.gathering.map((p) => [p.group, p.mapQuest]);
    assert.deepEqual(g(1), [
      ["Low Rank", undefined],
      ["G Rank", 3001],
      ["Training School", 20001],
    ]);
    assert.deepEqual(g(2), [
      ["Low Rank", undefined],
      ["G Rank", undefined],
      ["Training School", undefined],
    ]);
  });

  test("the bundle decodes to the same places", () => {
    const encoded = encodeItemPlaces(places);
    assert.deepEqual(encoded.mapQuests, { "1,1": 3001, "2,1": 20001 });
    assert.deepEqual(encoded.unmapped, ["2:1", "2:2", "3:0"]);
    const bundle = JSON.parse(JSON.stringify(encoded));
    assert.deepEqual(decodeItemPlaces(bundle), places);
  });

  test("shares a fishing place between the fish it gives", () => {
    const fish: GatheringFile = {
      layouts: [
        {
          map: "Snowy Mountains (Day)",
          quests: [1001],
          areas: [
            {
              area: 0,
              nodes: [
                node("fish", [
                  ["Goldenfish", 50],
                  ["Silverfish", 50],
                ]),
              ],
            },
          ],
        },
      ],
    };
    const fishPlaces = buildItemPlaces(
      fish,
      { shops: [] },
      { points: [] },
      quests,
      (name) => (({ Goldenfish: 241, Silverfish: 242 }) as Record<string, number>)[name],
    );
    const encoded = encodeItemPlaces(fishPlaces);
    assert.equal(encoded.fishPoints, "0");
    assert.deepEqual(encoded.fishing, [[0, [[0, [1714, 1842]]]]]);
    assert.deepEqual(decodeItemPlaces(encoded), fishPlaces);
  });

  test("labels", () => {
    assert.equal(
      gatherPointsLabel(en.items.gathering, [
        { kind: "mine", areas: [2, 5], spots: 3, gathers: [2, 8] },
        { kind: "gather", areas: [0, 3], spots: 1, gathers: [1, 1] },
        { kind: "gather", areas: [6], spots: 1, gathers: null, chance: 40 },
        { kind: "fish", areas: [-1, 4] },
      ]),
      "Mining: areas 2, 5 (3 points, 2–8 gathers each) · Gathering: Base Camp, area 3 (1 gather) · Gathering: area 6 (unlimited, 40%) · Fishing: area 4, Secret Area",
    );
    const shop = (stages: number[]): ShopPlace => ({
      shop: "s",
      currency: "zenny",
      price: 1,
      stages,
      stageCount: 5,
    });
    assert.equal(shopStagesLabel(shop([1, 2, 3, 4, 5])), "From the start");
    assert.equal(shopStagesLabel(shop([4, 5])), "From stage 4 of 5");
    assert.equal(shopStagesLabel(shop([2])), "Stage 2 of 5");
    assert.equal(shopStagesLabel(shop([1, 3, 5])), "Stages 1, 3 and 5 of 5");
  });

  test("every gathered or sold item in data/ resolves to an item", () => {
    const read = <T>(file: string) => readData(DATA_DIR, file) as T;
    const { index } = buildItemNameIndex(read<{ items: ItemRecord[] }>("items.json").items);
    const missing = new Set<string>();
    const resolve = (name: string) => {
      const id = index.get(normalizeItemName(name));
      if (id === undefined) missing.add(name);
      return id;
    };
    const all = fs
      .readdirSync(path.join(DATA_DIR, "quests"))
      .flatMap((f) => read<{ quests: typeof quests }>(path.join("quests", f)).quests);
    const real = buildItemPlaces(
      read<GatheringFile>("gathering.json"),
      read<ShopsFile>("shops.json"),
      read<FarmFile>("farm.json"),
      all,
      resolve,
    );
    assert.deepEqual([...missing], []);
    // Each place's map quest has an area map, and most of the places have one.
    const areaMaps = buildAreaMaps(read<GatheringFile>("gathering.json"));
    const rows = [...real.values()].flatMap((p) => p.gathering);
    for (const row of rows) {
      if (row.mapQuest) assert.ok(row.mapQuest in areaMaps.quests, `quest ${row.mapQuest}`);
    }
    assert.ok(rows.filter((r) => r.mapQuest).length > rows.length / 2);
    // Every Village quest has a rank, so none sit apart under a "Village" list
    // that would look like the Village's only maps.
    assert.deepEqual(
      rows.filter((r) => r.group === "Village").map((r) => r.map),
      [],
    );
    // Iron Ore is mined on many maps, and the general store sells Potions from the start.
    assert.ok(real.get(index.get(normalizeItemName("Iron Ore"))!)!.gathering.length > 10);
    // The fish account items come from fishing points (data/gathering.json's fish nodes).
    const fishing = (name: string) =>
      real
        .get(index.get(normalizeItemName(name))!)!
        .gathering.filter((p) => p.points.every((point) => point.kind === "fish"));
    assert.equal(
      fishing("Goldenfish").find((p) => p.group === "G Rank" && p.map === "Forest and Hills (Day)")
        ?.chance,
      15,
    );
    assert.equal(
      fishing("Silverfish").find((p) => p.group === "G Rank" && p.map === "Old Swamp")?.chance,
      15,
    );
    assert.equal(
      shopStagesLabel(real.get(index.get(normalizeItemName("Potion"))!)!.shops[0]!),
      "From the start",
    );
    // Pokke Farm's mining points are the only place to mine Armor Stone, and
    // only the last one gives Purecrystal.
    const farmed = (name: string) =>
      real.get(index.get(normalizeItemName(name))!)!.farm.map((p) => [p.point, p.chance]);
    const farmedFish = (name: string) =>
      real
        .get(index.get(normalizeItemName(name))!)!
        .farm.filter((p) => p.spot === "fishing")
        .map((p) => [p.point, p.chance, p.amount]);
    assert.deepEqual(farmedFish("Springnight Carp"), [
      ["Fishing Pier", 2, 1],
      ["Fishing Pier +1", 5, 1],
      ["Fishing Pier +2", 3, 1],
      ["Casting Machine", 5, 1],
    ]);
    assert.deepEqual(farmedFish("Tailed Frog"), [["Casting Machine", 5, 1]]);
    assert.deepEqual(farmedFish("Knife Mackerel"), [
      ["Fishing Pier", 28, 1],
      ["Casting Machine", 3, 3],
      ["Casting Machine", 5, 1],
    ]);
    assert.deepEqual(farmed("Armor Stone"), [["Mining Point", 1]]);
    assert.deepEqual(farmed("Purecrystal"), [["Mining Point +4", 4]]);
    assert.deepEqual(farmed("Machalite Ore"), [
      ["Mining Point", 7],
      ["Mining Point +1", 14],
      ["Mining Point +2", 23],
      ["Mining Point +3", 18],
    ]);
    // The Modified Bee Hive's 0% Insect Husk isn't a place.
    assert.deepEqual(farmed("Insect Husk"), [
      ["Insect Thicket", 4],
      ["Prototype Bee Hive", 10],
      ["Production Bee Hive", 5],
    ]);
  });
});
