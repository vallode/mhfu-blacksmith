// Compiles randomfu's own blob code, the C sources here, to relocatable MIPS
// objects and writes them, base64, into src/blob/*-object.ts, as Whetstone's
// blob/build.mjs does for its own: randomfu links them with Whetstone's in
// the one code loader. They include Whetstone's headers (rf.h, monsters.h).
//
//   CLANG=/path/to/clang node blob/build.mjs [--check]
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBlobs } from "whetstone/blob/compile.mjs";

// name: [sources, where the object's TS goes]
const BLOBS = {
  unknownQuests: [["unknown-quests.c"], "src/blob"],
};

await buildBlobs(path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), BLOBS);
