/**
 * Cover art: a Whetstone disc's `PSP_GAME/ICON0.PNG` (the 144x80 picture the
 * PSP's menu and PPSSPP show for the game) is replaced with
 * `assets/ICON0.PNG`, so a patched disc is told apart from the unmodified
 * game. It shows Whetstone's version, drawn by `scripts/icon.ts` at each
 * release. Always on; not a setting. In a web app the image is a file of the
 * build, which the worker fetches and hands to the `node:fs` shim.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Edits } from "../edits.js";
import type { Report } from "../report.js";

const ICON = fileURLToPath(new URL("../../assets/ICON0.PNG", import.meta.url));

export function patchCoverArt(edits: Edits): Report {
  edits.discFile("/PSP_GAME/ICON0.PNG", readFileSync(ICON));
  return {
    title: "Cover art",
    notes: ["The game's icon (ICON0.PNG) is Whetstone's own."],
    lines: [],
    summary: "Cover art: Whetstone icon",
  };
}
