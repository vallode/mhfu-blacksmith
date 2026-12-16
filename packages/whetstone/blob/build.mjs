// Compiles the blob's C sources to relocatable MIPS objects and writes them,
// base64, into src/blob/*-object.ts, so Whetstone (and randomfu, which links
// its own objects with them) links them per disc in Node and the browser
// without a compiler. Needs the clang compile.mjs pins, with the Mips target
// (Homebrew's llvm has it):
//
//   CLANG=/path/to/clang node blob/build.mjs [--check]
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findBlobs } from "./blobs.mjs";
import { buildBlobs } from "./compile.mjs";

await buildBlobs(path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), findBlobs());
