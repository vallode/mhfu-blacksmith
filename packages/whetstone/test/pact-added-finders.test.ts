/** Where the Added monster is held: the game's calls `prepareAdded` finds (pact-added.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { codeSegment, jalTo } from "../src/patches/mips.js";
import { findSoundTable } from "../src/patches/endless.js";
import {
  addedTables,
  findStartSpawnCall,
  findTrackCall,
  START_SPAWN_SIGNATURE,
} from "../src/patches/pact-added.js";
import { type Region, openDisc, realDisc } from "./real-discs.js";

const VADDR = 0x08804000;
const SPAWN = VADDR + 0x400;
const TASK = 0x09a5f000;

/** An EBOOT with the quest start's spawn (as many times as asked), and a game_task calling it `calls` times. */
function discWith({ spawns = 1, calls = 1, word = -1 } = {}) {
  const eboot = Buffer.alloc(0x2000);
  for (let s = 0; s < spawns; s++) {
    START_SPAWN_SIGNATURE.forEach((w, k) => eboot.writeUInt32LE(w, 0x400 + s * 0x200 + k * 4));
  }
  if (word >= 0) eboot.writeUInt32LE(0xffffffff, 0x400 + word * 4);
  const ovl = Buffer.alloc(0x1000);
  ovl.write("MWo3", 0, "latin1");
  ovl.writeUInt32LE(TASK, 0x08);
  ovl.writeUInt32LE(TASK + ovl.length, 0x1c);
  ovl.write("game_task.ovl", 0x20, "latin1");
  for (let c = 0; c < calls; c++) ovl.writeUInt32LE(jalTo(SPAWN), 0x200 + c * 0x40);
  const gameTask = { index: 1, ovl: parseOvl(ovl) };
  const segment = { offset: 0, vaddr: VADDR, size: eboot.length };
  return { eboot, segment, gameTask };
}

const find = (options: Parameters<typeof discWith>[0]) => {
  const { eboot, segment, gameTask } = discWith(options);
  return findStartSpawnCall(eboot, segment, gameTask);
};

test("the quest start's spawn and game_task's one call of it are found", () => {
  const { eboot, segment, gameTask } = discWith();
  assert.deepEqual(findStartSpawnCall(eboot, segment, gameTask), {
    call: TASK + 0x200,
    target: SPAWN,
    overlay: gameTask,
  });
});

test("a disc whose quest start spawn doesn't match, or is called other than once, says what", () => {
  const mismatch = "this EBOOT's quest start spawn doesn't match";
  assert.equal(find({ spawns: 0 }), mismatch, "none");
  assert.equal(find({ spawns: 2 }), mismatch, "two");
  assert.equal(find({ word: 0 }), mismatch, "its first word off");
  assert.equal(find({ word: START_SPAWN_SIGNATURE.length - 1 }), mismatch, "its last word off");
  assert.equal(find({ calls: 0 }), "this game calls its quest start spawn 0 times");
  assert.equal(find({ calls: 2 }), "this game calls its quest start spawn 2 times");
});

/** The per-frame track call and the quest start's spawn: [call, target] each, per disc. */
const CALLS = {
  EU: { track: [0x0886b2f4, 0x0886a648], start: [0x09a5fde4, 0x08871bc4] },
  US: { track: [0x0886b2f4, 0x0886a648], start: [0x09a5fee4, 0x08871bc4] },
  JP: { track: [0x0886b2ec, 0x0886a640], start: [0x09a5b154, 0x08871bbc] },
  FUC: { track: [0x0886b2ec, 0x0886a640], start: [0x09a5b154, 0x08871bbc] },
} as const;

for (const name of Object.keys(CALLS) as Region[]) {
  const disc = realDisc(name);
  test(
    `${name}: the track call and the quest start's spawn are found, and no monster waits for kills`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const segment = codeSegment(game.eboot!)!;
      const track = findTrackCall(game.eboot!, segment);
      const start = findStartSpawnCall(game.eboot!, segment, game.gameTask);
      assert.notEqual(typeof track, "string", String(track));
      assert.notEqual(typeof start, "string", String(start));
      const at = (c: typeof track) => {
        const { call, target } = c as Exclude<typeof c, string>;
        return [call, target];
      };
      assert.deepEqual(at(track), [...CALLS[name].track]);
      assert.deepEqual(at(start), [...CALLS[name].start]);
      const tables = addedTables(
        game,
        { questNow: (q) => q.file.payload },
        findSoundTable(game.eboot!, segment) as number,
      );
      if (typeof tables === "string") assert.fail(tables);
      const waiting = [...tables.maps].flatMap(([map, m]) =>
        m.monsters
          .filter((x) => x.em === 79 || x.em === 80)
          .map((x) => [map, x.em, x.record[6], Math.round(x.record.readFloatLE(0x24))]),
      );
      // [map, emID, kills to wait for, start height], Vespoid Queen (80) on the ground.
      assert.deepEqual(
        waiting.sort((a, b) => a[1]! - b[1]! || a[0]! - b[0]!),
        [
          [10, 79, 0, 0],
          [16, 79, 0, 0],
          [30, 79, 0, 61],
          [31, 79, 0, 61],
          [6, 80, 0, 37],
          [20, 80, 0, 37],
          [26, 80, 0, 38],
        ],
      );
    },
  );
}
