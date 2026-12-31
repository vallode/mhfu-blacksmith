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
import { findNetSend } from "../src/patches/net-send.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { openDisc, realDisc } from "./real-discs.js";

/** The session with the party, the connects' table, the gossip's call and the monsters' send. */
const ON_DISC = {
  EU: [0x09a1d5d0, 0x09a11ef0, 0x088a8958, 0x09acd758],
  US: [0x09a1d710, 0x09a12030, 0x088a8958, 0x09acd858],
  JP: [0x09a19310, 0x09a0dc30, 0x088ab7dc, 0x09ac8a28],
  FUC: [0x09a19310, 0x09a0dc30, 0x088ab7dc, 0x09ac8a28],
} as const;

/** The call that hears a message about the quest. */
const HEARD = { EU: 0x088ab918, US: 0x088ab918, JP: 0x088ae79c, FUC: 0x088ae79c };
/** The call that settles who runs a monster. */
const SETTLED = { EU: 0x09ac5b44, US: 0x09ac5c44, JP: 0x09ac0e14, FUC: 0x09ac0e14 };
/** The call that hands a monster the packet of its slot. */
const RECEIVED = { EU: 0x09ab35a4, US: 0x09ab36a4, JP: 0x09aae874, FUC: 0x09aae874 };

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
    assert.equal(found.calls[1]!.call, RECEIVED[region as keyof typeof RECEIVED]);
    assert.equal(found.calls[2]!.call, SETTLED[region as keyof typeof SETTLED]);
    assert.equal(found.calls[3]!.call, HEARD[region as keyof typeof HEARD]);

    // It goes in with the system call the game doesn't import.
    const edits = new Edits(game);
    const settings = defaultWhetstoneSettings();
    const goesIn = (reports: { summary?: string }[]) =>
      reports.some((r) => r.summary === "Back into a hunt: on");
    assert.ok(goesIn(applyMods(game, edits, settings).reports));
    // Off, or with online play off, it isn't there.
    if (region === "EU") {
      for (const key of ["online.play", "online.huntRejoin"] as const)
        assert.ok(!goesIn(applyMods(game, new Edits(game), { ...settings, [key]: false }).reports));
    }
    const out = edits.eboot();
    const imports = findImports(out, codeSegment(out)!);
    assert.ok(imports.get(ADHOC_STAT.add.sceNetAdhocGetPdpStat!));

    // The gossip's call going anywhere else is a disc this doesn't know.
    const without = (at: number, word: number) => {
      const other = { ...game, eboot: Buffer.from(game.eboot) };
      const offset = other.eboot.readUInt32LE(0x1c);
      const from = other.eboot.readUInt32LE(offset + 4) - other.eboot.readUInt32LE(offset + 8);
      other.eboot.writeUInt32LE(word, at + from);
      return findHuntRejoin(other);
    };
    assert.equal(typeof without(found.calls[0]!.call, 0), "string");
    // Nor without the send that net-send.ts gives a limit.
    const send = findNetSend(game.eboot);
    if (typeof send === "string") assert.fail(send);
    assert.match(String(without(send.call - 4, 0)), /sending a packet/);
    // As is one with another function where one of those it calls should be.
    for (const name of ["rf_rejoin_gear", "rf_rejoin_destroy", "rf_rejoin_create"])
      assert.equal(without(found.externs[name]! + 8, 0x00001021), `${name} doesn't match`);
  });
}
