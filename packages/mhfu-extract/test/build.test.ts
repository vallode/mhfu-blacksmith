import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { readData, readRawData, readStringsDoc } from "game-data";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { CATEGORIES } from "../src/build/categories.js";
import { compareCategory, loadInputs } from "../src/build/compare.js";
import { canonical, percentValue, toSite, type FieldContext } from "../src/build/fields.js";
import { loadSiteIndex } from "../src/build/ids.js";
import { nameExtract, nameRecord, type Names } from "../src/build/name-extract.js";
import { writeNamedData } from "../src/build/legacy-data.js";
import { mergeCategory } from "../src/build/merge.js";
import { copyTargets, runBuildData } from "../src/cli/build-data.js";

// Real game IDs.
const LEATHER_HELM = 1;
const CHAIN_HELM = 2;
const IRON_ORE = 202;
const KELBI_HIDE = 328;

const helmetIds = [
  null,
  { name: "Leather Helm" },
  { name: "Chain Helm (site name)" },
  { name: "Site Only Helm" },
];
const equipmentIds = {
  leggings: [],
  helmet: helmetIds,
  plate: [],
  gauntlets: [],
  waist: [],
  melee: [],
  ranged: [],
};
const items = {
  items: [
    { id: IRON_ORE, name: "Iron Ore", name_jp: "" },
    { id: KELBI_HIDE, name: "Kelbi Hide", name_jp: "" },
  ],
};
/** Skill trees the helmets name, with the site's spellings as aliases. */
const skills = {
  skills: [
    { tree: "Defense", aliases: ["Defence"], skills: [{ name: "Defense +20", points: 10 }] },
    { tree: "Reload", aliases: ["Load"], skills: [{ name: "Reload Speed +1", points: 10 }] },
  ],
};
/** The committed files every fixture starts from, named as before IDs. */
const namedData = (helmets: Record<string, unknown> = committedHelmets) => ({
  "equipment-ids.json": equipmentIds,
  "items.json": items,
  "skills.json": skills,
  "armor/helmet.json": helmets,
});
/** A quest as extract writes it. */
const extractedQuest = {
  id: 1,
  hub: "village",
  rank: "low-rank",
  stars: 1,
  map: "Old Swamp",
  fee: 0,
  reward: 0,
  penalty: 0,
  time_limit_minutes: 50,
  target: null,
  supplies: [{ item: "Iron Ore", amount: 1 }],
  reward_tables: [],
  large_monsters: [],
  monster_size: null,
  small_monsters: [],
  title: "A Test Quest",
  goal: "Deliver an Iron Ore",
  details: null,
  fail: "Reward Zero",
  client: "Pokke Village Chief",
  requires: null,
  urgent: false,
  scales_flinch: false,
};

const committedHelmets = {
  armor: [
    {
      name: "Chain Helm (site name)",
      type: "helmet",
      hr: "1",
      defence: 4,
      sex: "Male/Female",
      rarity: 1,
      slots: 0,
      skills: [
        { name: "Defence", amount: 2 },
        { name: "Load", amount: 1 },
      ],
      create_mats: [{ name: "Iron Ore", amount: 2, type: "ore", color: "gray" }],
      rank: "low-rank",
    },
    {
      name: "Leather Helm",
      type: "helmet",
      hr: "1",
      defence: 2,
      rarity: 1,
      slots: 0,
      skills: null,
      create_mats: [{ name: "Kelbi Hide", amount: 1, type: "pelt", color: "blue" }],
      rank: "low-rank",
    },
    { name: "Site Only Helm", type: "helmet", defence: 1, rarity: 1, slots: 0, rank: "low-rank" },
  ],
};

/** Disc output for the same helmets, under other names, in ID order. */
const extractedHelmets = {
  armor: [
    {
      id: LEATHER_HELM,
      name: "Leather Helm",
      type: "helmet",
      rank: "low-rank",
      rarity: 1,
      slots: 1, // disagrees
      defence: 2,
      skills: null,
      create_mats: [{ name: "Kelbi Hide", amount: 1, type: "pelt", color: "blue" }],
    },
    {
      id: CHAIN_HELM,
      name: "Chain Helm",
      type: "helmet",
      rank: "low-rank",
      rarity: 1,
      slots: 0,
      defence: 4,
      // Same skills as the site, other order and MHP2G spelling.
      skills: [
        { name: "Reload", amount: 1 },
        { name: "Defense", amount: 2 },
      ],
      create_mats: [{ name: "Iron Ore", amount: 2, type: "ore", color: "gray" }],
    },
  ],
};

/** Chain Helm after a merge: the disc's skill order, in the site's spelling. */
const mergedChainHelm = {
  ...committedHelmets.armor[0],
  skills: [
    { name: "Load", amount: 1 },
    { name: "Defence", amount: 2 },
  ],
};

async function fixture(): Promise<{ root: string; data: string; extracted: string }> {
  const root = await mkdtemp(path.join(tmpdir(), "mhfu-extract-build-"));
  const data = path.join(root, "data");
  const extracted = path.join(root, "extracted");
  await mkdir(path.join(extracted, "armor"), { recursive: true });
  await mkdir(path.join(extracted, "quests"), { recursive: true });
  writeNamedData(data, namedData());
  await writeFile(
    path.join(extracted, "armor", "helmet.json"),
    JSON.stringify(extractedHelmets, null, 2),
  );
  await writeFile(
    path.join(extracted, "quests", "village.json"),
    JSON.stringify({ quests: [extractedQuest] }),
  );
  return { root, data, extracted };
}

test("site index resolves equipment through equipment-ids.json and items loosely", async () => {
  const { root, data } = await fixture();
  try {
    const site = loadSiteIndex(data);
    assert.equal(site.equipmentIdOf("helmet", { name: "Chain Helm (site name)" }), CHAIN_HELM);
    assert.equal(site.equipmentIdOf("helmet", { name: "Unknown" }), null);
    assert.equal(site.itemIdOf("IRON ORE"), IRON_ORE);
    assert.equal(site.itemIdOf("KelbiHide"), KELBI_HIDE);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("compareCategory pairs renamed items by ID and ignores skill order and spelling", async () => {
  const { root, data, extracted } = await fixture();
  try {
    const inputs = await loadInputs(extracted, data, ["armor"]);
    const result = compareCategory(
      CATEGORIES.armor,
      inputs.extracted.get("armor")!,
      inputs.committed.get("armor")!,
      inputs.site,
      inputs.spellings,
    );
    const helmet = result.files.find((f) => f.file === "armor/helmet.json")!;
    assert.equal(helmet.matched, 2);
    assert.equal(helmet.siteOnly, 1);
    assert.equal(helmet.discOnly, 0);
    const field = (name: string) => helmet.fields.find((f) => f.field === name)!;
    assert.deepEqual(field("skills"), { field: "skills", agree: 2, disagree: 0, siteMissing: 0 });
    assert.deepEqual(field("create_mats"), {
      field: "create_mats",
      agree: 2,
      disagree: 0,
      siteMissing: 0,
    });
    assert.deepEqual(field("slots"), { field: "slots", agree: 1, disagree: 1, siteMissing: 0 });
    assert.deepEqual(result.disagreements, [
      {
        file: "armor/helmet.json",
        name: "Leather Helm",
        id: LEATHER_HELM,
        field: "slots",
        site: 0,
        disc: 1,
      },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("mergeCategory takes disc values in disc order, keeps site-only fields and item order", async () => {
  const { root, data, extracted } = await fixture();
  try {
    const inputs = await loadInputs(extracted, data, ["armor"]);
    const result = mergeCategory(
      CATEGORIES.armor,
      inputs.extracted.get("armor")!,
      inputs.committed.get("armor")!,
      inputs.site,
      inputs.spellings,
      [],
    );
    const merged = result.files.get("armor/helmet.json")!;
    // Order, names, and fields the disc lacks are the committed ones.
    assert.deepEqual(
      merged.map((i) => i.name),
      ["Chain Helm (site name)", "Leather Helm", "Site Only Helm"],
    );
    // Skills that agree as a set are still rewritten in the disc's order.
    assert.deepEqual(merged[0], mergedChainHelm);
    assert.deepEqual(merged[1], { ...committedHelmets.armor[1], slots: 1 });
    assert.deepEqual(merged[2], committedHelmets.armor[2]);
    assert.deepEqual(Object.keys(merged[1]!), Object.keys(committedHelmets.armor[1]!));
    assert.deepEqual(result.changes, [
      {
        file: "armor/helmet.json",
        name: "Chain Helm (site name)",
        id: CHAIN_HELM,
        field: "skills",
        before: committedHelmets.armor[0]!.skills,
        after: mergedChainHelm.skills,
      },
      {
        file: "armor/helmet.json",
        name: "Leather Helm",
        id: LEATHER_HELM,
        field: "slots",
        before: 0,
        after: 1,
      },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("mergeCategory keeps a file's keepFields as committed", async () => {
  const { root, data, extracted } = await fixture();
  try {
    const inputs = await loadInputs(extracted, data, ["armor"]);
    const category = {
      ...CATEGORIES.armor,
      files: CATEGORIES.armor.files.map((f) =>
        f.file === "armor/helmet.json" ? { ...f, keepFields: ["slots", "skills"] } : f,
      ),
    };
    const result = mergeCategory(
      category,
      inputs.extracted.get("armor")!,
      inputs.committed.get("armor")!,
      inputs.site,
      inputs.spellings,
      [],
    );
    // Leather Helm's disc slots (1) disagree with the site (0) but aren't taken.
    assert.deepEqual(result.files.get("armor/helmet.json")![1], committedHelmets.armor[1]);
    // Nothing else the disc has differs.
    assert.deepEqual(result.changes, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("mergeCategory drops a committed optional field the disc says the item has none of", async () => {
  const { root, data, extracted } = await fixture();
  try {
    const disc = structuredClone(extractedHelmets);
    (disc.armor[1] as Record<string, unknown>).skills = null;
    await writeFile(path.join(extracted, "armor", "helmet.json"), JSON.stringify(disc));
    const inputs = await loadInputs(extracted, data, ["armor"]);
    const category = {
      ...CATEGORIES.armor,
      fields: CATEGORIES.armor.fields.map((f) =>
        f.field === "skills" ? { ...f, optional: true as const } : f,
      ),
    };
    const result = mergeCategory(
      category,
      inputs.extracted.get("armor")!,
      inputs.committed.get("armor")!,
      inputs.site,
      inputs.spellings,
      [],
    );
    const [chain, leather] = result.files.get("armor/helmet.json")!;
    assert.equal("skills" in chain!, false);
    // Leather Helm's committed null is a value like any other: removed too.
    assert.equal("skills" in leather!, false);
    assert.deepEqual(
      result.changes.filter((c) => c.field === "skills").map((c) => [c.name, c.after]),
      [
        ["Chain Helm (site name)", null],
        ["Leather Helm", null],
      ],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("roar, wind and tremor are optional: a re-extract can clear them", () => {
  for (const field of ["roar", "wind", "tremor"])
    assert.equal(CATEGORIES.monsters.fields.find((f) => f.field === field)?.optional, true);
});

test("every weapon file takes elements", () => {
  assert.ok(CATEGORIES.weapons.take.includes("elements"));
  assert.ok(CATEGORIES.weapons.files.every((f) => !f.keepFields?.includes("elements")));
});

test("mergeCategory writes new skills in the site's spelling and materials by their game name", async () => {
  const { root, data, extracted } = await fixture();
  try {
    const disc = structuredClone(extractedHelmets);
    disc.armor[1]!.skills = [
      { name: "Defense", amount: 3 },
      { name: "Reload", amount: 1 },
      { name: "Capacity", amount: 2 },
    ];
    disc.armor[0]!.create_mats = [
      { name: "Kelbi Hide", amount: 1, type: "pelt", color: "blue" },
      { name: "Iron Ore", amount: 5, type: "ore", color: "gray" },
    ];
    await writeFile(path.join(extracted, "armor", "helmet.json"), JSON.stringify(disc));
    const inputs = await loadInputs(extracted, data, ["armor"]);
    const result = mergeCategory(
      CATEGORIES.armor,
      inputs.extracted.get("armor")!,
      inputs.committed.get("armor")!,
      inputs.site,
      inputs.spellings,
      [],
    );
    const [chain, leather] = result.files.get("armor/helmet.json")!;
    // Disc order in the committed spellings; a skill new to the item gets
    // the MHP2G name when no committed item spells it otherwise.
    assert.deepEqual(chain!.skills, [
      { name: "Defence", amount: 3 },
      { name: "Load", amount: 1 },
      { name: "Capacity", amount: 2 },
    ]);
    // A material new to the item is written under its game name.
    assert.deepEqual(leather!.create_mats, [
      { name: "Kelbi Hide", amount: 1, type: "pelt", color: "blue" },
      { name: "Iron Ore", amount: 5, type: "ore", color: "gray" },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("mergeCategory keeps reviewed site values and rejects stale overrides", async () => {
  const { root, data, extracted } = await fixture();
  try {
    const inputs = await loadInputs(extracted, data, ["armor"]);
    const args = [
      CATEGORIES.armor,
      inputs.extracted.get("armor")!,
      inputs.committed.get("armor")!,
      inputs.site,
      inputs.spellings,
    ] as const;
    const keep = {
      file: "armor/helmet.json",
      id: LEATHER_HELM,
      name: "Leather Helm",
      field: "slots",
      reason: "test",
    };
    const result = mergeCategory(...args, [keep]);
    assert.equal(result.files.get("armor/helmet.json")![1]!.slots, 0);
    assert.deepEqual(
      result.changes.filter((c) => c.name === "Leather Helm"),
      [],
    );
    assert.deepEqual(result.kept, [{ ...keep, disc: 1 }]);

    assert.throws(() => mergeCategory(...args, [{ ...keep, field: "defence" }]), /no longer match/);
    // Entries are matched by ID; a name that isn't the record's is caught.
    assert.throws(
      () => mergeCategory(...args, [{ ...keep, name: "Chain Helm" }]),
      /ID 1 is "Leather Helm", not "Chain Helm"/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("runBuildData rewrites data/ in the committed layout and copies quests", async () => {
  const { root, data, extracted } = await fixture();
  try {
    const report = await runBuildData({ extracted, data, only: ["armor", "quests"] });
    assert.deepEqual(report.categories[0]!.filesWritten, ["armor/helmet.json"]);
    assert.deepEqual(report.copiedFiles, [path.join("quests", "village.json")]);

    // Read back, the file is the merge.
    assert.deepEqual(readData(data, "armor/helmet.json"), {
      armor: [
        mergedChainHelm,
        { ...committedHelmets.armor[1], slots: 1 },
        committedHelmets.armor[2],
      ],
    });
    // On disk: game IDs, skills by tree ID with the site's spelling as an
    // alias, materials by item ID; names stay in strings/en.json.
    const written = await readFile(path.join(data, "armor", "helmet.json"), "utf-8");
    assert.ok(written.endsWith("\n"));
    const raw = JSON.parse(written) as { armor: Record<string, unknown>[] };
    assert.deepEqual(
      raw.armor.map((a) => a.id),
      [CHAIN_HELM, LEATHER_HELM, 3],
    );
    assert.ok(raw.armor.every((a) => !("name" in a)));
    const en = readStringsDoc(data);
    const defense = Number(Object.keys(en.skill!).find((k) => en.skill![k] === "Defense"));
    const reload = Number(Object.keys(en.skill!).find((k) => en.skill![k] === "Reload"));
    assert.deepEqual(raw.armor[0]!.skills, [
      { skill: reload, alias: 0, amount: 1 },
      { skill: defense, alias: 0, amount: 2 },
    ]);
    assert.deepEqual(raw.armor[0]!.create_mats, [
      { item: IRON_ORE, amount: 2, type: "ore", color: "gray" },
    ]);
    assert.equal(en.helmet![String(CHAIN_HELM)], "Chain Helm (site name)");

    // The quest: its map and items by ID, its text in the strings.
    const quest = readRawData<{ quests: Record<string, unknown>[] }>(data, "quests/village.json")
      .quests[0]!;
    assert.equal(quest.map, 28);
    assert.deepEqual(quest.supplies, [{ item: IRON_ORE, amount: 1 }]);
    assert.ok(!("title" in quest));
    assert.equal(readStringsDoc(data).quest!["1"], "A Test Quest");
    assert.deepEqual(readData(data, "quests/village.json"), { quests: [extractedQuest] });

    // A second run is a no-op.
    const before = await readFile(path.join(data, "strings", "en.json"), "utf-8");
    const again = await runBuildData({ extracted, data, only: ["armor", "quests"] });
    assert.deepEqual(again.categories[0]!.filesWritten, []);
    assert.equal(await readFile(path.join(data, "armor", "helmet.json"), "utf-8"), written);
    assert.equal(await readFile(path.join(data, "strings", "en.json"), "utf-8"), before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a full build skips combinations extract didn't find", async () => {
  const { root, data, extracted } = await fixture();
  try {
    const { skipped } = await copyTargets(["combinations"], { extracted, data });
    assert.deepEqual(skipped, ["combinations.json"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a full build skips Veggie Elder trades that extract didn't find; named, they're copied or an error", async () => {
  const { root, data, extracted } = await fixture();
  try {
    // A full build (no `only`) leaves a missing trades file alone.
    const skipped = await copyTargets(["quests", "veggie-trades"], { extracted, data });
    assert.deepEqual(skipped, {
      copied: [path.join("quests", "village.json")],
      skipped: ["veggie-trades.json"],
    });
    // Asked for by name, a missing file is still an error.
    await assert.rejects(
      runBuildData({ extracted, data, only: ["veggie-trades"] }),
      /veggie-trades.json is missing/,
    );

    await writeFile(
      path.join(extracted, "veggie-trades.json"),
      JSON.stringify({
        rare_chance: 20,
        elders: [
          {
            maps: ["Old Swamp"],
            trades: [{ give: "Iron Ore", common: "Kelbi Hide", rare: "Iron Ore" }],
          },
        ],
      }),
    );
    const report = await runBuildData({ extracted, data, only: ["veggie-trades"] });
    assert.deepEqual(report.copiedFiles, ["veggie-trades.json"]);
    assert.deepEqual(report.skippedFiles, []);
    const written = JSON.parse(await readFile(path.join(data, "veggie-trades.json"), "utf-8"));
    assert.deepEqual(written.elders[0], {
      maps: [28],
      trades: [{ give: IRON_ORE, common: KELBI_HIDE, rare: IRON_ORE }],
    });
    assert.equal(written.rare_chance, 20);
    assert.deepEqual(
      readData<{ elders: { trades: unknown[] }[] }>(data, "veggie-trades.json").elders[0]!.trades,
      [{ give: "Iron Ore", common: "Kelbi Hide", rare: "Iron Ore" }],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Pokke Farm's points are copied when extract found them, and skipped otherwise", async () => {
  const { root, data, extracted } = await fixture();
  try {
    const skipped = await copyTargets(["farm"], { extracted, data });
    assert.deepEqual(skipped, { copied: [], skipped: ["farm.json"] });

    const point = {
      name: "Mining Point",
      spot: "mining",
      gathers: 3,
      most_gathers: 4,
      items: [{ item: "Iron Ore", chance: 100 }],
    };
    await writeFile(path.join(extracted, "farm.json"), JSON.stringify({ points: [point] }));
    const report = await runBuildData({ extracted, data, only: ["farm"] });
    assert.deepEqual(report.copiedFiles, ["farm.json"]);
    // On disk: items by ID, the point's name in the strings by its index.
    const written = JSON.parse(await readFile(path.join(data, "farm.json"), "utf-8"));
    assert.deepEqual(written.points, [
      { spot: "mining", gathers: 3, most_gathers: 4, items: [{ item: IRON_ORE, chance: 100 }] },
    ]);
    assert.equal(readStringsDoc(data).farm?.["0"], "Mining Point");
    assert.deepEqual(readData(data, "farm.json").points, [point]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the awards' text goes into the strings, by award index", async () => {
  const { root, data, extracted } = await fixture();
  try {
    const skipped = await copyTargets(["awards"], { extracted, data });
    assert.deepEqual(skipped, { copied: [], skipped: ["awards.json"] });

    const award = {
      id: 0,
      name: "Village Chief's Glove",
      description: "Proof of completing Pokke Beginner Quests.",
    };
    await writeFile(path.join(extracted, "awards.json"), JSON.stringify({ awards: [award] }));
    const report = await runBuildData({ extracted, data, only: ["awards"] });
    assert.deepEqual(report.copiedFiles, ["awards.json"]);
    const written = JSON.parse(await readFile(path.join(data, "awards.json"), "utf-8"));
    assert.deepEqual(written.awards, [{ id: 0 }]);
    assert.equal(readStringsDoc(data).award?.["0"], award.name);
    assert.equal(readStringsDoc(data).award_description?.["0"], award.description);
    assert.deepEqual(readData(data, "awards.json").awards, [award]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("runBuildData restyles material fields it doesn't take, by item ID", async () => {
  const { root, data, extracted } = await fixture();
  try {
    const committed = structuredClone(committedHelmets) as {
      armor: Record<string, unknown>[];
    };
    // Armor doesn't take alternative_create_mats, and Site Only Helm has no
    // disc match; both still get each item's one icon style.
    committed.armor[1]!.alternative_create_mats = [
      { name: "Iron Ore", amount: 3, type: "bone", color: "white" },
    ];
    committed.armor[2]!.create_mats = [
      { name: "Kelbi Hide", amount: 1, type: "bone", color: "white" },
    ];
    writeNamedData(data, namedData(committed));
    const report = await runBuildData({ extracted, data, only: ["armor"] });
    const written = readData<{
      armor: { alternative_create_mats?: unknown[]; create_mats?: unknown[] }[];
    }>(data, "armor/helmet.json");
    assert.deepEqual(written.armor[1]!.alternative_create_mats, [
      { name: "Iron Ore", amount: 3, type: "ore", color: "gray" },
    ]);
    assert.deepEqual(written.armor[2]!.create_mats, [
      { name: "Kelbi Hide", amount: 1, type: "pelt", color: "blue" },
    ]);
    assert.deepEqual(
      report.categories[0]!.materials.map((m) => [m.before.type, m.after.type, m.count]),
      [
        ["bone", "ore", 1],
        ["bone", "pelt", 1],
      ],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

/** `data/` names for a few IDs; the rest have none. */
const names: Names = {
  item: (id) => ({ 932: "SpecFamitsuTckt", [IRON_ORE]: "Iron Ore" })[id],
  monster: (id) => ({ 1: "Rathian" })[id],
  skill: (id) => ({ 36: "Defense" })[id],
  equipment: (_, id) => ({ 5: "Narga Blade", 6: "Narga Blade+" })[id],
};

test("nameExtract renames every reference by its ID and drops the ID", () => {
  const quest = {
    id: 1,
    supplies: [{ itemId: 932, item: "FamitsuCustomTkt", amount: 1 }],
    target: { monsterId: 1, monster: "Rathian (disc)", amount: 1 },
    reward_tables: [{ items: [{ itemId: 5000, item: "Not In Data", chance: 50, amount: 1 }] }],
    arena_sets: [{ equipment: [{ id: 5, decorations: ["Jwl"], decorationIds: [932] }] }],
    trades: [{ giveId: IRON_ORE, give: "x", commonId: 932, common: "y", rareId: 1, rare: "z" }],
  };
  assert.deepEqual(nameExtract({ quests: [quest] }, names), {
    quests: [
      {
        id: 1,
        supplies: [{ item: "SpecFamitsuTckt", amount: 1 }],
        target: { monster: "Rathian", amount: 1 },
        reward_tables: [{ items: [{ item: "Not In Data", chance: 50, amount: 1 }] }],
        arena_sets: [{ equipment: [{ id: 5, decorations: ["SpecFamitsuTckt"] }] }],
        trades: [{ give: "Iron Ore", common: "SpecFamitsuTckt", rare: "z" }],
      },
    ],
  });
});

test("nameRecord names a record, its recipe, skills and upgrade tree from data/", () => {
  const weapon = {
    id: 6,
    name: "Naruga Blade+",
    improve_from: "Naruga Blade",
    improveFromIds: [5],
    improve_to: ["Unlisted"],
    improveToIds: [7],
    create_mats: [{ itemId: IRON_ORE, name: "Iron", amount: 2 }],
  };
  assert.deepEqual(nameRecord(weapon, "melee", names), {
    id: 6,
    item: {
      name: "Narga Blade+",
      improve_from: "Narga Blade",
      improve_to: ["Unlisted"],
      create_mats: [{ name: "Iron Ore", amount: 2 }],
    },
  });
  const jewel = { id: IRON_ORE, name: "Jwl", skills: ["Defence +1"], skillIds: [36] };
  assert.deepEqual(nameRecord(jewel, "item", names).item, {
    name: "Iron Ore",
    skills: ["Defense +1"],
  });
});

test("nameRecord keeps a monster's ID and its drops' item IDs", () => {
  const drop = { itemId: IRON_ORE, name: "Iron", chance: 100, amount: 1 };
  assert.deepEqual(
    nameRecord({ id: 1, name: "x", drops: { low: { carve: [drop] } } }, "monster", names).item,
    { id: 1, name: "Rathian", drops: { low: { carve: [{ ...drop, name: "Iron Ore" }] } } },
  );
});

test("mergeCategory writes a skill the committed list repeats once", async () => {
  const { root, data, extracted } = await fixture();
  try {
    const committed = structuredClone(committedHelmets);
    committed.armor[0]!.skills = [
      { name: "Defence", amount: 2 },
      { name: "Defence", amount: 2 },
      { name: "Load", amount: 1 },
    ];
    writeNamedData(data, namedData(committed));
    const inputs = await loadInputs(extracted, data, ["armor"]);
    const result = mergeCategory(
      CATEGORIES.armor,
      inputs.extracted.get("armor")!,
      inputs.committed.get("armor")!,
      inputs.site,
      inputs.spellings,
      [],
    );
    assert.deepEqual(result.files.get("armor/helmet.json")![0]!.skills, [
      { name: "Load", amount: 1 },
      { name: "Defence", amount: 2 },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("percent fields compare by number and keep the committed spelling when they agree", () => {
  const spec = { field: "affinity", kind: "percent" as const };
  const ctx = {} as FieldContext;
  assert.equal(percentValue("0"), 0);
  assert.equal(percentValue("-10%"), -10);
  assert.equal(percentValue("15 %"), 15);
  assert.equal(percentValue("n/a"), null);
  assert.equal(canonical(spec, "0", "site", ctx), canonical(spec, "0%", "disc", ctx));
  assert.notEqual(canonical(spec, "10%", "site", ctx), canonical(spec, "5%", "disc", ctx));
  assert.equal(toSite(spec, "0%", { affinity: "0" }, ctx), "0");
  assert.equal(toSite(spec, "-5%", { affinity: "0" }, ctx), "-5%");
  assert.equal(toSite(spec, 20, { affinity: "10%" }, ctx), "20%");
});

test("ammo lists compare by ammo name and rapid fire as a trimmed set", () => {
  const ctx = {} as FieldContext;
  const ammo = { field: "ammo", kind: "ammo" as const };
  const site = [
    { name: "Normal S", capacity: [6, 6, 0] },
    { name: "Pierce S ", capacity: [3, 0, 0] },
  ];
  const disc = [
    { name: "Pierce S", capacity: [3, 0, 0] },
    { name: "Normal S", capacity: [6, 6, 0] },
  ];
  assert.equal(canonical(ammo, site, "site", ctx), canonical(ammo, disc, "disc", ctx));
  assert.notEqual(
    canonical(ammo, site, "site", ctx),
    canonical(ammo, [{ name: "Normal S", capacity: [6, 6, 9] }, disc[0]], "disc", ctx),
  );

  const rapid = { field: "rapid_fire", kind: "set" as const };
  const pellet = { name: "Pellet S", level: 1 };
  const pierce = { name: "Pierce S", level: 2 };
  assert.equal(
    canonical(rapid, [pellet, pierce], "site", ctx),
    canonical(rapid, [pierce, pellet], "disc", ctx),
  );
  assert.equal(canonical(rapid, null, "site", ctx), canonical(rapid, [], "disc", ctx));
  // The old joined string never agrees: build-data rewrites it as a list.
  assert.notEqual(
    canonical(rapid, "Pellet S Lv1|Pierce S Lv2", "site", ctx),
    canonical(rapid, [pellet, pierce], "disc", ctx),
  );
  // An agreeing list is still written in the disc's order.
  assert.deepEqual(toSite(rapid, [pierce, pellet], { rapid_fire: [pellet, pierce] }, ctx), [
    pierce,
    pellet,
  ]);
});

test("mergeCategory takes elements in bow and melee files alike", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "mhfu-extract-elements-"));
  try {
    const data = path.join(root, "data");
    const extracted = path.join(root, "extracted");
    for (const dir of [data, extracted])
      await mkdir(path.join(dir, "weapons"), { recursive: true });
    // Real weapon IDs: melee 1 "Carbalite Sword", ranged 1 "Shooter's Barrel".
    writeNamedData(data, {
      "equipment-ids.json": {
        ...equipmentIds,
        melee: [null, { name: "Carbalite Sword", type: "great-sword" }],
        ranged: [null, { name: "Shooter's Barrel", type: "bow" }],
      },
      "items.json": items,
      "weapons/bow.json": { weapons: [{ name: "Shooter's Barrel", type: "bow", elements: null }] },
      "weapons/great-sword.json": { weapons: [{ name: "Carbalite Sword", elements: null }] },
    });
    const write = (dir: string, file: string, item: object) =>
      writeFile(path.join(dir, "weapons", file), JSON.stringify({ weapons: [item] }));
    const poisonAdd = [{ name: "Poison", attack: "Add" }];
    await write(extracted, "bow.json", {
      id: 1,
      name: "Shooter's Barrel",
      type: "bow",
      elements: poisonAdd,
    });
    await write(extracted, "great-sword.json", {
      id: 1,
      name: "Carbalite Sword",
      elements: [{ name: "Fire", attack: 100 }],
    });

    const inputs = await loadInputs(extracted, data, ["weapons"]);
    const result = mergeCategory(
      CATEGORIES.weapons,
      inputs.extracted.get("weapons")!,
      inputs.committed.get("weapons")!,
      inputs.site,
      inputs.spellings,
      [],
    );
    assert.deepEqual(result.files.get("weapons/bow.json")![0]!.elements, poisonAdd);
    assert.deepEqual(result.files.get("weapons/great-sword.json")![0]!.elements, [
      { name: "Fire", attack: 100 },
    ]);
    assert.deepEqual(result.changes.map((c) => `${c.file} ${c.field}`).sort(), [
      "weapons/bow.json elements",
      "weapons/great-sword.json elements",
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("set fields that agree are still written in the disc's order", () => {
  const spec = { field: "elements", kind: "set" as const };
  const ctx = {} as FieldContext;
  // Twin Nails: the disc stores Fire first, the site listed Ice first.
  const disc = [
    { name: "Fire", attack: 300 },
    { name: "Ice", attack: 300 },
  ];
  const site = { elements: [disc[1], disc[0]] };
  assert.equal(canonical(spec, site.elements, "site", ctx), canonical(spec, disc, "disc", ctx));
  assert.deepEqual(toSite(spec, disc, site, ctx), disc);
});

test("signed-number compares bonus by number and keeps the committed spelling", () => {
  const spec = { field: "bonus", kind: "signed-number" as const };
  const ctx = {} as FieldContext;
  assert.equal(canonical(spec, "10", "site", ctx), canonical(spec, "+10", "disc", ctx));
  assert.equal(canonical(spec, null, "site", ctx), canonical(spec, null, "disc", ctx));
  assert.notEqual(canonical(spec, null, "site", ctx), canonical(spec, "+14", "disc", ctx));
  assert.notEqual(canonical(spec, "+8", "site", ctx), canonical(spec, "+10", "disc", ctx));
  assert.equal(toSite(spec, "+10", { bonus: "10" }, ctx), "10");
  assert.equal(toSite(spec, "+14", { bonus: null }, ctx), "+14");
});

test("melodies compare as a set of whole melodies, combo order included", () => {
  const spec = { field: "melodies", kind: "melodies" as const };
  const ctx = {} as FieldContext;
  const ww = { combo: ["w", "w"], effect: "Movement Speed Up", duration: "3 mins" };
  const wr = { combo: ["w", "r"], effect: "Attack Up [Lo]", duration: "2 mins" };
  assert.equal(canonical(spec, [ww, wr], "site", ctx), canonical(spec, [wr, ww], "disc", ctx));
  const rw = { ...wr, combo: ["r", "w"] };
  assert.notEqual(canonical(spec, [ww, wr], "site", ctx), canonical(spec, [ww, rw], "disc", ctx));
  const longer = { ...wr, duration: "3 mins" };
  assert.notEqual(canonical(spec, [wr], "site", ctx), canonical(spec, [longer], "disc", ctx));
});

test("armor's key materials compare as part of the recipe and are written with it", () => {
  const spec = { field: "create_mats", kind: "materials" as const };
  const ctx = {
    site: {
      itemIdOf: (name: string) =>
        ({ "Azure Rthlos Shl": 565, "Lg Monster Bone": 283 })[name] ?? null,
      items: new Map([
        [565, { name: "Azure Rthlos Shl" }],
        [283, { name: "Lg Monster Bone" }],
      ]),
    },
    spellings: { materialStyle: () => undefined },
  } as unknown as FieldContext;
  const shell = { name: "Azure Rthlos Shl", amount: 3, type: "shell", color: "blue" };
  const bone = { name: "Lg Monster Bone", amount: 2, type: "bone", color: "white" };
  const disc = [{ ...shell, key: true as const }, bone];
  // A committed recipe without the key disagrees, so build-data rewrites it.
  assert.notEqual(canonical(spec, [shell, bone], "site", ctx), canonical(spec, disc, "disc", ctx));
  assert.equal(canonical(spec, disc, "site", ctx), canonical(spec, disc, "disc", ctx));
  assert.deepEqual(toSite(spec, disc, { create_mats: [shell, bone] }, ctx), disc);
});
