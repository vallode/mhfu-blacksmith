import assert from "node:assert/strict";
import { test } from "node:test";
import { patchCoverArt } from "../src/patches/icon.js";

test("the disc's icon is replaced with Whetstone's, at the size the PSP wants", () => {
  const files = new Map<string, Buffer>();
  patchCoverArt({ discFile: (p: string, d: Buffer) => files.set(p, d) } as never);
  const icon = files.get("/PSP_GAME/ICON0.PNG")!;
  assert.deepEqual([icon.readUInt32BE(16), icon.readUInt32BE(20)], [144, 80]);
});
