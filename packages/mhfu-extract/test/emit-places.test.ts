/** emit/gathering.ts and emit/shops.ts: data/mhfu/gathering.json and data/mhfu/shops.json. */
import { checked } from "./ids.js";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { emitGathering } from "../src/emit/gathering.js";
import { emitShops } from "../src/emit/shops.js";
import type { FishTables, FishingTables } from "../src/quests/fishing.js";
import type { ParsedQuest } from "../src/quests/parser.js";
import type { ShopData } from "../src/shops/shops.js";
import { BinaryReader } from "../src/binary/reader.js";
import type { OvlFile } from "../src/container/ovl.js";
import {
  loadMapLayouts,
  projectToMap,
  readMapGeometry,
  type MapLayout,
} from "../src/tables/map-layout.js";
import {
  ITEM_ENTRY_SIZE,
  JP_BASE_ADDRESS,
  TABLE_COUNTS,
  tableOffset,
} from "../src/tables/offsets.js";
import { fixtureReader } from "./helpers.js";

// Real ItemID enum entries.
const POTION = 7;
const IRON_ORE = 202;
const ARMOR_SPHERE = 223;

const TOWN = 12; // 4 areas

interface Node {
  type: number;
  table: number;
  gathers?: number;
  most?: number;
  x?: number;
  z?: number;
}

/**
 * A quest payload holding only gathering points: `areas` by area index, each
 * node's item table from `tables` (`[chance, item]` pairs).
 */
function payload(tables: [number, number][][], areas: Record<number, Node[]>): Buffer {
  const buf = Buffer.alloc(0x1000);
  let at = 0x80;
  const place = (bytes: Buffer) => {
    const start = at;
    bytes.copy(buf, at);
    at += bytes.length + ((4 - (bytes.length % 4)) % 4);
    return start;
  };
  const tablePtrs = tables.map((pairs) => {
    const b = Buffer.alloc(pairs.length * 4 + 2);
    pairs.forEach(([chance, item], i) => {
      b.writeUInt16LE(chance, i * 4);
      b.writeUInt16LE(item, i * 4 + 2);
    });
    b.writeUInt16LE(0xffff, pairs.length * 4);
    return place(b);
  });
  const list = Buffer.alloc(tablePtrs.length * 4);
  tablePtrs.forEach((p, i) => list.writeUInt32LE(p, i * 4));
  const itemsPtr = place(list);
  const areaPtrs = Buffer.alloc(4 * 4);
  for (const [area, nodes] of Object.entries(areas)) {
    const b = Buffer.alloc(nodes.length * 24 + 4);
    nodes.forEach((n, i) => {
      b.writeFloatLE(n.x ?? 0, i * 24);
      b.writeFloatLE(n.z ?? 0, i * 24 + 8);
      b.writeUInt16LE(n.table, i * 24 + 16);
      b.writeUInt16LE(n.most ?? 6, i * 24 + 18);
      b.writeUInt16LE(n.type, i * 24 + 20);
      b.writeUInt16LE(n.gathers ?? 3, i * 24 + 22);
    });
    b.writeUInt32LE(0xbf800000, nodes.length * 24);
    areaPtrs.writeUInt32LE(place(b), Number(area) * 4);
  }
  buf.writeUInt32LE(place(areaPtrs), 28);
  buf.writeUInt32LE(itemsPtr, 36);
  return buf;
}

/** Only the fields the gathering emit reads. */
function quest(questId: number, title = "A quest"): ParsedQuest {
  return { header: { questId, map: TOWN, rank: 0 }, strings: { title } } as unknown as ParsedQuest;
}

test("emitGathering writes each set of points once, with the quests that use it", () => {
  const points = payload(
    [
      [
        [45, IRON_ORE],
        [10, 0], // a draw that gives nothing
      ],
      [[100, POTION]],
    ],
    {
      1: [
        { type: 3, table: 0 },
        { type: 3, table: 0 }, // the same point again: one entry, count 2
        { type: 0, table: 1, gathers: 255, most: 255 },
      ],
      3: [{ type: 4, table: 1 }],
    },
  );
  const other = payload([[[100, POTION]]], { 2: [{ type: 0, table: 0 }] });
  const { layouts, problems } = emitGathering([
    { parsed: quest(1002), payload: points },
    { parsed: quest(1001), payload: points },
    { parsed: quest(1003), payload: other },
    { parsed: quest(50001, "none"), payload: other }, // a placeholder: left out
    { parsed: quest(9999), payload: other }, // on no quest board: left out
  ]);
  assert.deepEqual(problems, []);
  assert.deepEqual(checked(layouts), [
    {
      map: "Town",
      quests: [1001, 1002],
      areas: [
        {
          area: 1,
          nodes: [
            {
              kind: "mine",
              count: 2,
              gathers: 3,
              most_gathers: 6,
              items: [{ item: "Iron Ore", chance: 45 }],
            },
            {
              kind: "gather",
              count: 1,
              gathers: null,
              most_gathers: null,
              items: [{ item: "Potion", chance: 100 }],
            },
          ],
        },
        {
          area: 3,
          nodes: [
            {
              kind: "bug",
              count: 1,
              gathers: 3,
              most_gathers: 6,
              items: [{ item: "Potion", chance: 100 }],
            },
          ],
        },
      ],
    },
    {
      map: "Town",
      quests: [1003],
      areas: [
        {
          area: 2,
          nodes: [
            {
              kind: "gather",
              count: 1,
              gathers: 3,
              most_gathers: 6,
              items: [{ item: "Potion", chance: 100 }],
            },
          ],
        },
      ],
    },
  ]);
});

test("emitGathering adds the rank's fish table as the area's fishing point", () => {
  const fishTables: FishTables = [
    [{ itemId: 240, chance: 25 }],
    [],
    [],
    [],
    [],
    [{ itemId: 242, chance: 5 }],
  ];
  const fishing: FishingTables = new Map([[TOWN, new Map([[1, fishTables]])]]);
  const points = payload([[[100, POTION]]], { 1: [{ type: 0, table: 0 }] });
  const { layouts, problems } = emitGathering(
    [{ parsed: quest(1001), payload: points }],
    undefined,
    fishing,
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(checked(layouts[0]!.areas[0]!.nodes), [
    {
      kind: "gather",
      count: 1,
      gathers: 3,
      most_gathers: 6,
      items: [{ item: "Potion", chance: 100 }],
    },
    {
      kind: "fish",
      count: 1,
      gathers: null,
      most_gathers: null,
      items: [{ item: "Small Goldenfish", chance: 25 }],
    },
  ]);
});

test("projectToMap adds the stage's origin and scales by the map's size and zoom", () => {
  const map = {
    width: 1500,
    depth: 3000,
    zoom: 1,
    stages: [1],
    origins: [[100, 200]] as [number, number][],
  };
  assert.deepEqual(projectToMap(map, 0, 50, 100), [15, 15]);
  const [u, v] = projectToMap({ ...map, zoom: 0.9 }, 0, 50, 100)!;
  assert.ok(Math.abs(u - 21.1) < 1e-9);
  assert.ok(Math.abs(v - 21.1) < 1e-9);
  assert.equal(projectToMap(map, 1, 0, 0), null);
});

/** Each region's table addresses and game_sub load address, as the discs have them. */
const TABLES = {
  eu: {
    sizes: 0x0893887c,
    zooms: 0x08938a7c,
    base: 0x09c19000,
    lists: 0x09ce4708,
    origins: 0x09cdef40,
  },
  us: {
    sizes: 0x0893899c,
    zooms: 0x08938b9c,
    base: 0x09c19100,
    lists: 0x09ce4808,
    origins: 0x09cdf040,
  },
  jp: {
    sizes: 0x08935dc4,
    zooms: 0x08935fc4,
    base: 0x09c14280,
    lists: 0x09cdf678,
    origins: 0x09cd9eb0,
  },
};

/** The map tables with Forest and Hills (map 2) and the Swamp (map 4) in them. */
function mapTables({ campX = 11400, swampZoom = 0.9, region = "eu" as keyof typeof TABLES } = {}) {
  const at = TABLES[region];
  const SIZES = at.sizes - JP_BASE_ADDRESS;
  const ZOOMS = at.zooms - JP_BASE_ADDRESS;
  const { buf: ebootBuf, reader: eboot } = fixtureReader(ZOOMS + 32 * 4);
  ebootBuf.writeFloatLE(45000, SIZES + 2 * 8);
  ebootBuf.writeFloatLE(50000, SIZES + 2 * 8 + 4);
  ebootBuf.writeFloatLE(1, ZOOMS + 2 * 4);
  ebootBuf.writeFloatLE(swampZoom, ZOOMS + 4 * 4);

  const base = at.base;
  const lists = at.lists - base;
  const origins = at.origins - base;
  const stageIds = lists + 32 * 8; // all stage 0
  const sub = Buffer.alloc(stageIds + 13 * 2);
  for (const [map, count] of [
    [2, 13],
    [4, 1],
  ] as const) {
    sub.writeUInt32LE(count, lists + map * 8);
    sub.writeUInt32LE(base + stageIds, lists + map * 8 + 4);
  }
  sub.writeFloatLE(campX, origins);
  sub.writeFloatLE(37000, origins + 4);
  const gameSub = {
    reader: new BinaryReader(sub),
    vaddrToOffset: (vaddr: number) => vaddr - base,
  } as unknown as OvlFile;
  return { eboot, gameSub };
}

test("readMapGeometry checks the tables against known maps", () => {
  const good = mapTables();
  assert.equal(readMapGeometry(good.eboot, good.gameSub).get(2)!.origins[0]![0], 11400);
  const moved = mapTables({ campX: 0 });
  assert.throws(() => readMapGeometry(moved.eboot, moved.gameSub), /EU addresses/);
  const zoom = mapTables({ swampZoom: 1 });
  assert.throws(() => readMapGeometry(zoom.eboot, zoom.gameSub), /EU addresses/);
});

test("readMapGeometry reads the JP disc's tables at their own addresses", () => {
  const jp = mapTables({ region: "jp" });
  assert.equal(readMapGeometry(jp.eboot, jp.gameSub, "jp").get(2)!.origins[0]![1], 37000);
  // Read at EU addresses, the JP tables are out of place (or out of the file).
  assert.throws(() => readMapGeometry(jp.eboot, jp.gameSub, "eu"), /EU addresses/);
  assert.throws(() => readMapGeometry(jp.eboot, jp.gameSub, "us"), /US addresses/);
});

test("readMapGeometry reads the US disc's tables at their own addresses", () => {
  const us = mapTables({ region: "us" });
  assert.equal(readMapGeometry(us.eboot, us.gameSub, "us").get(2)!.origins[0]![1], 37000);
  assert.throws(() => readMapGeometry(us.eboot, us.gameSub, "eu"), /EU addresses/);
});

test("loadMapLayouts stops on a bad texture, or when there are none", async () => {
  const { eboot, gameSub } = mapTables();
  const dir = await mkdtemp(path.join(tmpdir(), "area-maps-"));
  try {
    await assert.rejects(loadMapLayouts(dir, eboot, gameSub), /map2/);
    await mkdir(path.join(dir, "data-bin", "cockpit"), { recursive: true });
    await writeFile(path.join(dir, "data-bin", "cockpit", "map2.tmh"), "not a texture");
    await assert.rejects(loadMapLayouts(dir, eboot, gameSub), /TMH/);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("emitGathering places points on the map, and drops areas the map doesn't draw", () => {
  const maps = new Map<number, MapLayout>([
    [
      TOWN,
      {
        width: 1500,
        depth: 1500,
        zoom: 1,
        stages: [1, 2, 3],
        origins: [
          [0, 0],
          [0, 0],
          [1000, 1000],
        ],
        texture: "map12",
        onArt: (u) => u < 50,
      },
    ],
  ]);
  const points = payload([[[100, POTION]]], {
    1: [
      { type: 0, table: 0, x: 100, z: 200 },
      { type: 0, table: 0, x: 300, z: 400 },
      // A stray point off the art stays: its area has another point on it.
      { type: 3, table: 0, x: 1400, z: 0 },
    ],
    2: [{ type: 0, table: 0 }], // past the art
    3: [{ type: 0, table: 0 }], // no stage for this area
  });
  const { layouts } = emitGathering([{ parsed: quest(1001), payload: points }], maps);
  assert.equal(layouts[0]!.texture, "map12");
  const positions = layouts[0]!.areas.map((a) => a.nodes.map((n) => n.positions));
  assert.deepEqual(positions, [
    [
      [
        [10, 20],
        [30, 40],
      ],
      [[140, 0]],
    ],
    [undefined],
    [undefined],
  ]);
});

test("emitGathering reports nodes and quests it can't read", () => {
  const unknownType = payload([[[100, POTION]]], { 0: [{ type: 7, table: 0 }] });
  const pastTables = payload([[[100, POTION]]], { 0: [{ type: 0, table: 600 }] });
  const { layouts, problems } = emitGathering([
    { parsed: quest(1001), payload: unknownType },
    { parsed: quest(1002), payload: pastTables },
  ]);
  assert.deepEqual(checked(layouts), []);
  assert.equal(problems.length, 2);
  assert.deepEqual(problems[0], { questId: 1001, problem: "unknown node type 7" });
  assert.equal(problems[1]!.questId, 1002);
  assert.match(problems[1]!.problem, /item table 600/);
});

test("emitShops lists each item's stages and its item table price", () => {
  const base = tableOffset("itemTable");
  const { buf, reader } = fixtureReader(
    base + (TABLE_COUNTS.regularItems + TABLE_COUNTS.decorations) * ITEM_ENTRY_SIZE,
  );
  buf.writeUInt32LE(66, base + POTION * ITEM_ENTRY_SIZE + 12);
  buf.writeUInt32LE(30, base + IRON_ORE * ITEM_ENTRY_SIZE + 12);
  buf.writeUInt32LE(1000, base + ARMOR_SPHERE * ITEM_ENTRY_SIZE + 12);

  const shops: ShopData = {
    tables: [
      { at: 0, name: "Village general store", lists: [0x10, 0x20, 0x30], special: false },
      { at: 0, name: "Point Exchange", lists: [0x40], special: true },
    ],
    lists: new Map([
      [0x10, { offset: 0x10, items: [POTION] }],
      [0x20, { offset: 0x20, items: [POTION, IRON_ORE] }],
      [0x30, { offset: 0x30, items: [] }],
      [0x40, { offset: 0x40, items: [ARMOR_SPHERE] }],
    ]),
  };
  assert.deepEqual(checked(emitShops(shops, reader)), [
    {
      name: "Village general store",
      currency: "zenny",
      stage_count: 3,
      items: [
        { item: "Potion", price: 66, stages: [1, 2] },
        { item: "Iron Ore", price: 30, stages: [2] },
      ],
    },
    {
      name: "Point Exchange",
      currency: "pokke-points",
      stage_count: 1,
      // Its Pokke Point prices aren't the item table's.
      items: [{ item: "Armor Sphere", price: null, stages: [1] }],
    },
  ]);
});
