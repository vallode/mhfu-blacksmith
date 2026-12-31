import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { Edits } from "../src/edits.js";
import { loadGame } from "../src/game/load.js";
import { findHuntRejoin } from "../src/patches/hunt-rejoin.js";
import { applyMods } from "../src/mods.js";
import { findImports } from "../src/patches/code-loader.js";
import { codeSegment } from "../src/patches/mips.js";
import { ADHOC_STAT } from "../src/patches/more-imports.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { openDisc, realDisc } from "./real-discs.js";

/** The session with the party, the connects' table, the gossip's call and the monsters' send. */
const ON_DISC = {
  EU: [0x09a1d5d0, 0x09a11ef0, 0x088a8958, 0x09acd758],
  US: [0x09a1d710, 0x09a12030, 0x088a8958, 0x09acd858],
  JP: [0x09a19310, 0x09a0dc30, 0x088ab7dc, 0x09ac8a28],
  FUC: [0x09a19310, 0x09a0dc30, 0x088ab7dc, 0x09ac8a28],
} as const;

for (const [region, expected] of Object.entries(ON_DISC)) {
  const disc = realDisc(region as keyof typeof ON_DISC);
  test(`${region}: a quest's party and its parts are found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = findHuntRejoin(game);
    if (typeof found === "string") assert.fail(found);
    const { rf_rejoin_session, rf_rejoin_links, rf_rejoin_monster } = found.externs;
    assert.deepEqual(
      [rf_rejoin_session, rf_rejoin_links, found.calls[0]!.call, rf_rejoin_monster],
      expected,
    );

    // It goes in with the system call the game doesn't import.
    const edits = new Edits(game);
    const { testing } = applyMods(game, edits, defaultWhetstoneSettings(), { huntRejoin: true });
    assert.equal(testing.length, 2);
    assert.match(testing[0]!, /Item List is left out/);
    assert.match(testing[1]!, /gets back into it/);
    // Off with online play, it takes no room, so nothing makes way for it.
    if (region === "EU") {
      const settings = { ...defaultWhetstoneSettings(), "online.play": false };
      const { reports, testing } = applyMods(game, new Edits(game), settings, { huntRejoin: true });
      assert.ok(reports.some((r) => r.title === "Item List"));
      assert.deepEqual(testing, []);
    }
    const out = edits.eboot();
    const imports = findImports(out, codeSegment(out)!);
    assert.ok(imports.get(ADHOC_STAT.add.sceNetAdhocGetPdpStat!));

    // A send that can't go doesn't hold the game up: `li $t2, 0` was in the call's delay slot.
    const code = codeSegment(out)!;
    const at = (from: Buffer) => from.readUInt32LE(found.waits - code.vaddr + code.offset);
    assert.deepEqual([at(game.eboot), at(out)], [0x00005021, 0x240a0001]);

    // The gossip's call going anywhere else is a disc this doesn't know.
    const without = (at: number, word: number) => {
      const other = { ...game, eboot: Buffer.from(game.eboot) };
      const offset = other.eboot.readUInt32LE(0x1c);
      const from = other.eboot.readUInt32LE(offset + 4) - other.eboot.readUInt32LE(offset + 8);
      other.eboot.writeUInt32LE(word, at + from);
      return findHuntRejoin(other);
    };
    assert.equal(typeof without(found.calls[0]!.call, 0), "string");
    // As is one with another function where one of those it calls should be.
    for (const name of ["rf_rejoin_gear", "rf_rejoin_destroy", "rf_rejoin_create"])
      assert.equal(without(found.externs[name]! + 8, 0x00001021), `${name} doesn't match`);
  });
}
