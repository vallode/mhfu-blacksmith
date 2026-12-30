import assert from "node:assert/strict";
import { test } from "node:test";
import { decryptEboot } from "mhfu-extract/src/container/eboot.js";
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import { FileSource } from "mhfu-extract/src/container/source.js";
import {
  GAME_TASK_JP,
  MONSTER_CHUNK_COUNT,
  MONSTER_CHUNK_SIZE,
} from "mhfu-extract/src/monsters/hitzones.js";
import { EBOOT_PATH } from "../src/game/load.js";
import { EM_SPECIES } from "../src/request-data.js";
import { emergencyQuests } from "../src/patches/emergency.js";
import { SET_CLEARED, findSetCleared } from "../src/patches/early-tigrex.js";
import { TEXT_GROUPS, findItemName } from "../src/patches/game-sites.js";
import {
  MENU,
  QUEST_LOADER_SIGNATURE,
  type HookSites,
  type MenuSites,
} from "../src/patches/game-hooks.js";
import {
  EQUIPMENT_ICON_SIGNATURE,
  FILL_SIGNATURE,
  ITEM_ICON_SIGNATURE,
  ITEM_ICON_SIGNATURE_AT,
  TEXT_SETTERS,
  WINDOW_SIGNATURE,
} from "../src/patches/hud-text.js";
import { codeSegment, hi16, jalTo } from "../src/patches/mips.js";
import {
  ICON_PANEL_SIGNATURE,
  ICON_PANEL_SPRITE_CALL,
  MANAGER_SIGNATURE,
  SPRITE_TABLE_WORDS,
} from "../src/patches/monster-hp.js";
import { PAUSE_AT, UNPAUSE_AT, type PauseSites } from "../src/patches/photo.js";
import { STAGE_MAP_SIGNATURE, findStageGlobals } from "../src/patches/perks-charts.js";
import { STEPS, SYNC } from "../src/patches/quest-end.js";
import { HELP_DRAW_SIGNATURE, REWARD_UPDATE_SIGNATURE } from "../src/patches/send-all.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { VADDR, elfWith } from "./game.js";
import { realDisc, type Region } from "./real-discs.js";

const SIZE = 0x10000;
const SPRITE_TABLE = 0x089391a8;
const AT = {
  setters: VADDR + 0x2000,
  fill: VADDR + 0x2400,
  window: VADDR + 0x2800,
  itemIcon: VADDR + 0x2c00,
  equipmentIcon: VADDR + 0x3000,
  print: VADDR + 0x3400,
  pad: VADDR + 0x3800,
  padRead: VADDR + 0x3c00,
  steps: VADDR + 0x5000,
  help: VADDR + 0x5400,
  helpRect: VADDR + 0x5800,
  rewardUpdate: VADDR + 0x8000,
  sound: VADDR + 0x8c00,
  sync: VADDR + 0x9000,
  iconPanel: VADDR + 0x9400,
  sprite: VADDR + 0x9800,
  rewardRoll: VADDR + 0x9c00,
  /* The rest of the patch's chain, each part its own finder. */
  set: VADDR + 0xa000, // set_cleared, its bit's write after it
  names: VADDR + 0xa100, // the text getter's group stubs (findItemName)
  getter: VADDR + 0xa180, // the text getter both stubs jump to
  stageMap: VADDR + 0xa200, // the map draw, reading the stage manager
  elders: VADDR + 0xa300, // the loader that fills the save's elder health
  loader: VADDR + 0xa400, // the quest loader (its pinned words reach +0x224)
};
/** The EU addresses the synthetic game's parts stand in for. */
const PAUSED = 0x088567b4;
const PAUSE_SITES: PauseSites = { paused: PAUSED, dim: 0x0885658c, noPause: 0x0884fa5c };
const PAUSE_NOT_FOUND = "this EBOOT's pause code doesn't match";
const STAGE_MANAGER = 0x08a47060;
const STAGE_LISTS = 0x09ce470c;
const GAME_TASK_BASE = 0x09a5f200;
const LOBBY_TASK_BASE = 0x09a1c000;
const GAME_MANAGER = 0x09c121b0;
const DEFAULT_BUF = 0x08970000;
/** `set_cleared`'s bit's write, as shared-urgents.ts's SET_WORDS has it. */
const SET_WORDS = [0x8c834428, 0x00651825, 0xac834428] as const;
/** elder-health.ts's LOADER, which it keeps to itself: the save's elder health table. */
const ELDER_LOADER = [
  0x3c010006, 0x00c52821, 0x3421a54a, 0x00a12821, 0x84a60000, 0x54c0000b, 0x306300ff, 0x3c06089b,
  0x00043900, 0x24c6818c, 0x00c73821, 0x306600ff, 0x00063040, 0x00c73021, 0x84c60000, 0xa4a60000,
];
/** game-hooks.ts's pinned loader words, kept the same way. */
const QUEST_LOADER_PINS: readonly (readonly [number, number])[] = [
  [0x12c, 0x96430714],
  [0x1a8, 0xa6510714],
  [0x220, 0xa2400716],
];
/** overrun.ts's SPAWN_SIGNATURE, kept the same way: the game's spawn(monsters, record). */
const SPAWN_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0x00a08821, 0x90a50000, 0x0e6ac576,
  0x00809021, 0x00408021, 0x56000003, 0x3c0208a6, 0x1000003b, 0x8fbf000c, 0x8c442c5c, 0x3c020008,
  0x00821021, 0x8c420034, 0x54400005, 0x3c020008, 0x3c020008, 0x00821021, 0x10000008, 0xac500034,
];

/** The parts of `prepare`'s chain an EBOOT has, each with its own finder. */
type EbootParts = {
  cleared?: boolean;
  names?: boolean;
  stages?: boolean;
  elders?: boolean;
  loader?: boolean;
  /** The loader's default-buffer words with the wrong registers. */
  badBuffer?: boolean;
};

/**
 * An EBOOT enough for `findQuestEndExterns` and `findTextExterns`, and for
 * as much of the rest of `prepare`'s chain as `with` has.
 */
function eboot(parts: EbootParts = {}): Buffer {
  const out = elfWith([], { size: SIZE });
  const segment = codeSegment(out)!;
  const put = (vaddr: number, words: readonly number[]) =>
    words.forEach((w, k) =>
      out.writeUInt32LE(w >>> 0, segment.offset + vaddr - segment.vaddr + k * 4),
    );
  put(AT.setters, TEXT_SETTERS);
  put(AT.fill, FILL_SIGNATURE);
  put(AT.window, WINDOW_SIGNATURE);
  put(AT.window + 0xfc, [jalTo(AT.print)]);
  put(AT.itemIcon, [0x27bdffb0]);
  put(AT.itemIcon + ITEM_ICON_SIGNATURE_AT, ITEM_ICON_SIGNATURE);
  put(AT.equipmentIcon, EQUIPMENT_ICON_SIGNATURE);
  // `lui; jal padRead; lw` and the main loop's printer load after it.
  put(AT.pad - 4, [0x3c0208a6, jalTo(AT.padRead), 0x8c442c64]);
  put(AT.pad + 8, [0x3c0208a6, jalTo(AT.print), 0x8c4431a8]);
  put(AT.steps, STEPS);
  put(AT.sync, SYNC);
  put(AT.iconPanel, ICON_PANEL_SIGNATURE);
  put(AT.iconPanel + ICON_PANEL_SPRITE_CALL, [jalTo(AT.sprite)]);
  put(AT.sprite + SPRITE_TABLE_WORDS.sprite[0], [0x3c020000 | hi16(SPRITE_TABLE)]);
  put(AT.sprite + SPRITE_TABLE_WORDS.sprite[1], [0x24420000 | (SPRITE_TABLE & 0xffff)]);
  put(AT.help, HELP_DRAW_SIGNATURE);
  put(AT.help + 0x25c, [0x3c100000 | hi16(AT.helpRect), 0x26100000 | (AT.helpRect & 0xffff)]);
  put(AT.rewardUpdate, REWARD_UPDATE_SIGNATURE);
  for (const [offset, word] of [
    [0x6c, 0x3c0208a6] as const,
    [0x70, 0x8c442d8c] as const,
    [0x8c, jalTo(AT.sound)] as const,
    [0xf4, 0x3c0208a6] as const,
    [0x14c, 0x8c442d80] as const,
    [0x150, jalTo(AT.sound)] as const,
    [0x1a0, jalTo(AT.sound)] as const,
    [0x1c0, 0x30624000] as const,
    [0x1c8, 0x30622000] as const,
    [0x260, 0x92830000] as const,
    [0x268, 0x10620000] as const,
    [0x270, 0xa2820000] as const,
    [0x72c, jalTo(AT.sound)] as const,
    [0x74c, jalTo(AT.sound)] as const,
  ]) {
    put(AT.rewardUpdate + offset, [word]);
  }
  if (parts.cleared) {
    put(AT.set, SET_CLEARED);
    put(AT.set + SET_CLEARED.length * 4, SET_WORDS);
  }
  if (parts.names) {
    const jump = 0x08000000 | ((AT.getter >>> 2) & 0x03ffffff);
    put(AT.names, [TEXT_GROUPS[0]!, jump, TEXT_GROUPS[2]!, TEXT_GROUPS[3]!, jump, TEXT_GROUPS[5]!]);
  }
  if (parts.stages) {
    put(AT.stageMap, [
      0x3c020000 | hi16(STAGE_MANAGER),
      0x8c430000 | (STAGE_MANAGER & 0xffff),
      STAGE_MAP_SIGNATURE[2]!,
      STAGE_MAP_SIGNATURE[3]!,
      0x3c020000 | hi16(STAGE_LISTS),
      0x24420000 | (STAGE_LISTS & 0xffff),
      ...STAGE_MAP_SIGNATURE.slice(6),
    ]);
  }
  if (parts.elders) put(AT.elders, ELDER_LOADER);
  if (parts.loader) {
    put(AT.loader, QUEST_LOADER_SIGNATURE);
    for (const [offset, word] of QUEST_LOADER_PINS) put(AT.loader + offset, [word]);
    // `lui $s1; addiu $s1` of the default buffer (wrong registers with badBuffer).
    put(AT.loader + 0x1e4, [parts.badBuffer ? 0x3c120897 : 0x3c110897]);
    put(AT.loader + 0x1e8, [0x26310000]);
  }
  return out;
}

const EBOOT = eboot();
const SITE_SITES = {
  segment: codeSegment(EBOOT)!,
  pad: AT.pad,
  rewardRoll: AT.rewardRoll,
} as unknown as HookSites;
const MENUS = [{ menu: MENU.quest, abandon: 10 } as unknown as MenuSites];

/** A reader enough for `locateMonsterChunks`: u32 and f32 out of `buf`. */
const readerOf = (buf: Buffer) => ({
  buf,
  length: buf.length,
  u32: (at: number) => buf.readUInt32LE(at),
  f32: (at: number) => buf.readFloatLE(at),
});

/** game_task as findSpawn and findMonsterExterns read it, with as much of it as `with` has. */
function gameTask(
  parts: { spawn?: boolean; manager?: boolean; chunks?: boolean; jal?: boolean } = {},
) {
  const chunksAt = GAME_TASK_JP.monsterChunks - GAME_TASK_JP.loadBase;
  const buf = Buffer.alloc(chunksAt + MONSTER_CHUNK_COUNT * MONSTER_CHUNK_SIZE + 0x100);
  const put = (at: number, words: readonly number[]) =>
    words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at + k * 4));
  if (parts.spawn) put(0x2000, SPAWN_SIGNATURE);
  if (parts.manager) {
    put(0x1000, [
      MANAGER_SIGNATURE[0]!,
      MANAGER_SIGNATURE[1]!,
      0x3c020000 | hi16(GAME_MANAGER),
      0x8c420000 | (GAME_MANAGER & 0xffff),
      MANAGER_SIGNATURE[4]!,
      0x8c421220, // the slots at +0x1220, as the finder pins it
      MANAGER_SIGNATURE[6]!,
      MANAGER_SIGNATURE[7]!,
    ]);
  }
  if (parts.chunks) {
    for (let k = 0; k < MONSTER_CHUNK_COUNT; k++) {
      const base = chunksAt + k * MONSTER_CHUNK_SIZE;
      buf.writeFloatLE(1.0, base + 0x40); // a scale a monster's is
      buf.writeUInt32LE(0x08800000, base + 0x10c); // its hitzone table, a user address
    }
  }
  if (parts.jal) put(0x3000, [jalTo(AT.loader)]);
  return { reader: readerOf(buf), loadBase: GAME_TASK_BASE };
}

/** lobby_task, with its one call of the quest loader unless `jal` is off. */
function lobbyTask(jal = true) {
  const buf = Buffer.alloc(0x1000);
  if (jal) buf.writeUInt32LE(jalTo(AT.loader), 0x100);
  return { reader: readerOf(buf), loadBase: LOBBY_TASK_BASE };
}

/**
 * A game whose EBOOT has `eboot`'s parts, and whose two tasks have as much
 * of the chain as `parts` says; everything is in by default.
 */
function game(
  parts: {
    eboot?: Buffer;
    spawn?: boolean;
    manager?: boolean;
    chunks?: boolean;
    gameJal?: boolean;
    lobbyJal?: boolean;
  } = {},
) {
  return {
    eboot:
      parts.eboot ??
      eboot({ cleared: true, names: true, stages: true, elders: true, loader: true }),
    lobbyTask: { ovl: lobbyTask(parts.lobbyJal ?? true) },
    gameTask: {
      ovl: gameTask({
        spawn: parts.spawn ?? true,
        manager: parts.manager ?? true,
        chunks: parts.chunks ?? true,
        jal: parts.gameJal ?? true,
      }),
    },
  };
}

function settings(quests: { endless?: boolean; perks?: boolean } = {}) {
  return {
    ...defaultWhetstoneSettings(),
    "quests.endless": quests.endless ?? true,
    "guild.perks": quests.perks ?? true,
  };
}

function prepare(
  over: {
    settings?: ReturnType<typeof settings>;
    sites?: HookSites | string;
    menus?: readonly MenuSites[];
    pause?: PauseSites | string;
    game?: ReturnType<typeof game>;
  } = {},
) {
  return emergencyQuests.prepare({
    game: over.game ?? { eboot: EBOOT },
    settings: over.settings ?? settings(),
    sites: over.sites ?? SITE_SITES,
    menus: over.menus ?? MENUS,
    pause: over.pause ?? PAUSE_SITES,
  } as unknown as Parameters<typeof emergencyQuests.prepare>[0]);
}

test("on follows quests.emergency", () => {
  const base = defaultWhetstoneSettings();
  assert.equal(emergencyQuests.on!({ ...base, "quests.emergency": true }), true);
  assert.equal(emergencyQuests.on!({ ...base, "quests.emergency": false }), false);
});

test("prepare says why it can't go in: both reward grids off, bad sites, or no reward roll", () => {
  const bothOff =
    "it pays with the Endless hunts' or the Guild perks' reward grid, and both are off";
  const clear = "this EBOOT's quest clear doesn't match";
  assert.equal(prepare({ settings: settings({ endless: false, perks: false }) }), bothOff);
  assert.equal(prepare({ settings: settings({ endless: true, perks: false }) }), clear);
  assert.equal(prepare({ settings: settings({ endless: false, perks: true }) }), clear);
  const refusal = "this EBOOT's pad code doesn't match";
  assert.equal(prepare({ sites: refusal }), refusal);
  assert.equal(
    prepare({ settings: settings({ endless: false, perks: false }), sites: refusal }),
    refusal,
    "sites are checked before the reward grids",
  );
  assert.equal(
    prepare({ sites: { ...SITE_SITES, rewardRoll: 0 } as HookSites }),
    "this EBOOT's reward roll wasn't found",
  );
  assert.equal(prepare(), clear, "a reward roll lets it go on to the next finder");
});

test("the chain to the offer's parts: item names and the stage manager, each refusing its own", () => {
  assert.equal(
    prepare({ game: game({ eboot: eboot({ cleared: true }) }) }),
    "this EBOOT's item names weren't found",
    "the quest clear found",
  );
  assert.equal(
    prepare({ game: game({ eboot: eboot({ cleared: true, names: true }) }) }),
    "this game's map code doesn't match",
    "the item names found",
  );
});

test("the game's pause comes before the offer's parts, and its refusal is returned", () => {
  const upToPause = eboot({ cleared: true, names: true, stages: true });
  assert.equal(
    prepare({ game: game({ eboot: upToPause }), pause: PAUSE_NOT_FOUND }),
    PAUSE_NOT_FOUND,
  );
  const noPauseCheck = "this EBOOT's pause check doesn't match";
  assert.equal(prepare({ game: game({ eboot: upToPause }), pause: noPauseCheck }), noPauseCheck);
});

test("the game's monster spawn is found, or the offer's parts refuse it", () => {
  const upToSpawn = eboot({ cleared: true, names: true, stages: true });
  assert.equal(
    prepare({ game: game({ eboot: upToSpawn, spawn: false }) }),
    "this game's monster spawn doesn't match",
    "no spawn in game_task",
  );
  const two = game({ eboot: upToSpawn });
  const buf = two.gameTask.ovl.reader.buf as Buffer;
  buf.copy(buf, 0x2400, 0x2000, 0x2000 + SPAWN_SIGNATURE.length * 4);
  assert.equal(
    prepare({ game: two }),
    "this game's monster spawn doesn't match",
    "two spawns in game_task",
  );
});

test("the elders' health in the save is found, or the offer's parts refuse it", () => {
  const without = eboot({ cleared: true, names: true, stages: true });
  assert.equal(
    prepare({ game: game({ eboot: without }) }),
    "this EBOOT's elder dragons' health wasn't found in the save",
  );
});

test("the quest loader is found with its default buffer, or the offer's parts refuse it", () => {
  const upToLoader = { cleared: true, names: true, stages: true, elders: true } as const;
  assert.equal(
    prepare({ game: game({ eboot: eboot(upToLoader) }) }),
    "this EBOOT's quest loader doesn't match",
    "no loader in the EBOOT",
  );
  assert.equal(
    prepare({ game: game({ eboot: eboot({ ...upToLoader, loader: true, badBuffer: true }) }) }),
    "this EBOOT's quest loader doesn't match",
    "no default buffer in the loader",
  );
  const found = { cleared: true, names: true, stages: true, elders: true, loader: true } as const;
  assert.equal(
    prepare({ game: game({ eboot: eboot(found), lobbyJal: false }) }),
    "this game's quest loading calls don't match",
    "no call of the loader in lobby_task",
  );
  assert.equal(
    prepare({ game: game({ eboot: eboot(found), gameJal: false }) }),
    "this game's quest loading calls don't match",
    "no call of the loader in game_task",
  );
});

test("game_task's monster list is found, or the offer's parts refuse it", () => {
  const found = { cleared: true, names: true, stages: true, elders: true, loader: true } as const;
  assert.equal(
    prepare({ game: game({ eboot: eboot(found), manager: false }) }),
    "game_task's monster list code doesn't match",
    "no monster manager",
  );
  assert.equal(
    prepare({ game: game({ eboot: eboot(found), chunks: false }) }),
    "game_task's monster table wasn't found",
    "no per-species table",
  );
});

test("prepared, the offer's parts are wired to what was found", () => {
  const part = prepare({ game: game() });
  assert.ok(typeof part !== "string", typeof part === "string" ? part : "");
  assert.equal(part.externs.rf_emergency_pause, PAUSED + PAUSE_AT, "pause(save)");
  assert.equal(part.externs.rf_emergency_unpause, PAUSED + UNPAUSE_AT, "unpause(save)");
  assert.equal(part.externs.rf_emergency_spawn, GAME_TASK_BASE + 0x2000, "spawn(monsters, record)");
  assert.equal(part.externs.rf_emergency_elders, 0x6a54a, "the save's elder health table");
  assert.equal(
    part.externs.rf_emergency_default_buf,
    DEFAULT_BUF,
    "where the loader decrypts with buffer 0",
  );
  assert.equal(part.externs.rf_emergency_stages, STAGE_MANAGER, "the stage manager's global");
  assert.equal(part.externs.rf_monsters, GAME_MANAGER, "the unit manager's global");
  assert.deepEqual(part.questLoad, {
    loader: AT.loader,
    defaultBuffer: DEFAULT_BUF,
    lobby: 0x100,
    game: 0x3000,
  });
  const table = part.data?.rf_emergency_monsters;
  assert.ok(table, "the monster table is built");
  assert.ok(table.length > EM_SPECIES * 8, "a row per species, then the names");
  for (let em = 1; em < EM_SPECIES; em++) {
    assert.ok(table.readUInt32LE(em * 8) < table.length, `species ${em}'s name is in the table`);
  }
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region satisfies Region);
  test(
    `${region}: Emergency quests' EBOOT finders each find an address`,
    { skip: disc.skip },
    async () => {
      const source = new FileSource(disc.path);
      const iso = new Iso9660Reader(source);
      const eboot = await decryptEboot(iso.readFile(EBOOT_PATH));
      source.close();
      const segment = codeSegment(eboot);
      assert.ok(segment, "the EBOOT is an ELF");
      const cleared = findSetCleared(eboot, segment);
      if (typeof cleared === "string") assert.fail(cleared);
      assert.ok(cleared > 0);
      const itemName = findItemName(eboot, segment);
      assert.ok(itemName != null, "item names weren't found");
      assert.ok(itemName > 0);
      const stages = findStageGlobals(eboot, segment);
      if (typeof stages === "string") assert.fail(stages);
      assert.ok(stages.manager > 0);
      assert.ok(stages.lists > 0);
    },
  );
}
