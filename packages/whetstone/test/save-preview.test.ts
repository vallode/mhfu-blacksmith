import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { NO_SITE } from "../src/patches/game-hooks.js";
import { DRAW, findSavePreview, savePreviewPart } from "../src/patches/save-preview.js";
import { elfWith } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";
import { PREVIEW } from "./save-preview-screen.js";

/** The drawing routine's words up to its first address. */
const DRAW_START = Buffer.from(Uint32Array.from(DRAW.slice(0, 12)).buffer);

test("an EBOOT without the screen's code is refused", () => {
  assert.equal(typeof findSavePreview(elfWith([], { size: 0x1000 })), "string");
  assert.equal(findSavePreview(Buffer.alloc(64)), "the EBOOT isn't an ELF");
});

test("a feature still goes in there, without the screen's calls, and says so", () => {
  const part = savePreviewPart(elfWith([], { size: 0x1000 }));
  assert.deepEqual(part.calls, []);
  assert.deepEqual(part.externs, {
    rf_last_played_select: 0,
    rf_preview_build_site: NO_SITE,
    rf_preview_draw_site: NO_SITE,
  });
  assert.equal(part.notes.length, 1);
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(
    `${region}: the character select screen's two calls are found`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const found = findSavePreview(game.eboot);
      assert.ok(typeof found !== "string", String(found));
      // Without the drawing routine's start: the shared extern stays right for Last played and 60 FPS.
      const broken = Buffer.from(game.eboot);
      broken.writeUInt32LE(0, broken.indexOf(DRAW_START));
      const part = savePreviewPart(broken);
      assert.equal(part.notes.length, 1);
      assert.equal(part.externs.rf_last_played_select, found.externs.rf_last_played_select);
      if (region !== "EU") return;
      assert.deepEqual(found, {
        externs: { rf_last_played_select: PREVIEW.select },
        calls: [
          { ...PREVIEW.build, site: "rf_preview_build_site" },
          { ...PREVIEW.draw, site: "rf_preview_draw_site" },
        ],
      });
    },
  );
}
