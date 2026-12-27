/**
 * `pnpm --filter whetstone exec tsx scripts/gestures/bake.ts`: compiles the gestures Whetstone ships
 * (`NEW_GESTURES`) into `src/gestures/drafts.ts`, all but the breathing, which
 * comes from the player's disc. It takes half a second a gesture, too long to
 * do on a phone as a disc is made. Needs the extract cache (`pnpm link:cache`).
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { cachePaths } from "mhfu-extract/src/cli/paths.js";
import type { Bone } from "mhfu-extract/src/models/ahi.js";
import { writeMotion } from "mhfu-extract/src/models/motion-write.js";
import type { Pair } from "../../src/gestures/breathe.js";
import { NEW_GESTURES, readHunter } from "../../src/gestures/motions.js";
import { compileGesture, type Gesture } from "./compile.js";
import { flowing } from "./flow.js";
import { shrug } from "./shrug.js";
import { stepped } from "./steps.js";

const GESTURES: Record<(typeof NEW_GESTURES)[number], Gesture> = { shrug };

/** `drafts.ts`, for the hunter's skeleton and stand. */
export function bake({ bones, idle }: { bones: Bone[]; idle: Pair }): string {
  const drafts = NEW_GESTURES.map((name) => {
    const gesture = GESTURES[name];
    const { legs, upper } = compileGesture(gesture, bones, idle);
    const parts = stepped(gesture, flowing([legs, upper], gesture.loose), bones, idle);
    const text = parts.map((part) => `    "${writeMotion(part).toString("base64")}",\n`);
    return `  ${name}: [\n${text.join("")}  ],\n`;
  });
  return (
    "// Made by scripts/gestures/bake.ts: each new gesture's lower and upper body motion, in the\n" +
    "// game's format as base64, without the breathing (breathe.ts).\n" +
    `export const DRAFTS = {\n${drafts.join("")}} as const;\n`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = path.join(cachePaths().unpacked, "data-bin");
  const hunter = readHunter((name) => readFileSync(path.join(files, name)));
  if (typeof hunter === "string") throw new Error(hunter);
  const out = fileURLToPath(new URL("../../src/gestures/drafts.ts", import.meta.url));
  writeFileSync(out, bake(hunter));
  console.log(out);
}
