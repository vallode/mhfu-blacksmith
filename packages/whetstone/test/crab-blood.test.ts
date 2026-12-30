import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { Edits } from "../src/edits.js";
import { loadGame, type LoadedOverlay } from "../src/game/load.js";
import { applyMods } from "../src/mods.js";
import {
  BLOOD_COLOURS,
  COLOUR_LOOKUP,
  CRAB_BLUE,
  CRAB_ROW,
  patchCrabBlood,
} from "../src/patches/crab-blood.js";
import { monsterWounds } from "../src/patches/wounds.js";
import { applyWhetstoneSettings, defaultWhetstoneSettings } from "../src/settings.js";
import { Cpu } from "./mips-cpu.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";

/** Hermitaur, Daimyo, Shogun, Ceanataur, their Plum and Terra kin, and Shen Gaoren. */
const CRABS = [48, 55, 66, 67, 73, 86, 87];

test("a game whose blood colours don't match is left alone", () => {
  const data = Buffer.alloc((COLOUR_LOOKUP.length + BLOOD_COLOURS.length) * 4);
  COLOUR_LOOKUP.forEach((w, k) => data.writeUInt32LE(w >>> 0, k * 4));
  const overlay = { index: 0, ovl: { reader: { buf: data }, loadBase: 0x09c19000 } };
  const edits = {
    overlay: () => assert.fail("nothing is written"),
  } as unknown as Edits;
  const report = patchCrabBlood(overlay as unknown as LoadedOverlay, edits);
  assert.match(report.notes.join(), /don't match/);
});

for (const region of ["EU", "US", "JP", "FUC"] satisfies Region[]) {
  const disc = realDisc(region);
  test(
    `${region}: the carapaceons' row turns blue, and only theirs`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const { reader, loadBase } = game.gameSub.ovl;
      const run = (on: boolean) => {
        const edits = new Edits(game);
        const settings = applyWhetstoneSettings(defaultWhetstoneSettings(), {
          "monsterAi.blueCrabBlood": on,
        });
        const result = applyMods(game, edits, settings, {});
        return {
          sub: edits.overlay(game.gameSub),
          applied: result.reports.some((r) => r.summary === "Blue crab blood: on"),
        };
      };
      const off = run(false);
      const on = run(true);
      assert.ok(on.applied && !off.applied);

      // The disc's own lookup names each species' row.
      const lookup = Buffer.alloc(COLOUR_LOOKUP.length * 4);
      COLOUR_LOOKUP.forEach((w, k) => lookup.writeUInt32LE(w >>> 0, k * 4));
      const at = reader.buf.indexOf(lookup);
      const cpu = new Cpu();
      cpu.write(loadBase + at, lookup);
      const rows = Array.from({ length: 90 }, (_, em) => cpu.call(loadBase + at, [0, em]));
      assert.deepEqual(
        rows.flatMap((row, em) => (row === CRAB_ROW ? [em] : [])),
        CRABS,
      );

      const table = Buffer.alloc(BLOOD_COLOURS.length * 4);
      BLOOD_COLOURS.forEach((w, k) => table.writeUInt32LE(w >>> 0, k * 4));
      const row = reader.buf.indexOf(table) + CRAB_ROW * 4;
      assert.equal(on.sub.readUInt32LE(row), CRAB_BLUE);
      assert.equal(off.sub.readUInt32LE(row), BLOOD_COLOURS[CRAB_ROW]);
      // Every other colour is the game's.
      const rest = (sub: Buffer) =>
        Buffer.concat([
          sub.subarray(row - CRAB_ROW * 4, row),
          sub.subarray(row + 4, row - CRAB_ROW * 4 + table.length),
        ]);
      assert.deepEqual(rest(on.sub), rest(off.sub));

      // Wounds bleed blue only where hits do.
      const wounds = (game: Parameters<typeof applyMods>[0], option = true) => {
        const part = monsterWounds.prepare({
          game,
          settings: applyWhetstoneSettings(defaultWhetstoneSettings(), {
            "monsterAi.blueCrabBlood": option,
          }),
        } as Parameters<typeof monsterWounds.prepare>[0]);
        assert.ok(typeof part !== "string", String(part));
        return part.externs!.rf_wounds_blue;
      };
      assert.equal(wounds(game), 2);
      assert.equal(wounds(game, false), 1);
      const other = Buffer.from(reader.buf);
      other.writeUInt32LE(0, row);
      const gameSub = { ...game.gameSub, ovl: { reader: { buf: other }, loadBase } };
      assert.equal(wounds({ ...game, gameSub } as typeof game), 1);
    },
  );
}
