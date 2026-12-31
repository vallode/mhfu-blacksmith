// Compiles blob C sources to relocatable MIPS objects and writes them,
// base64, as TypeScript, for Whetstone's blob/build.mjs and randomfu's. With
// --check it writes nothing, and fails if a committed object isn't what its C
// compiles to, or isn't built from any.
//
// Clang versions compile the same C to different bytes, so the objects are all
// built by the one pinned here; CI (.github/workflows/ci.yml) checks them with
// the same one. To move to a newer clang, change CLANG_VERSION and run both
// build.mjs.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as prettier from "prettier";

export const CLANG_VERSION = "23.1.6";

const here = path.dirname(fileURLToPath(import.meta.url));

// MIPS II is a subset Allegrex runs; no FPU, no $gp, no PIC, no libc. Nothing
// of who packaged clang: no config file of theirs, no version string.
// The game keeps $sp 16-byte aligned and spills VFPU quads to the stack with
// sv.q, which needs it; o32's own 8 would leave game code the blob calls an
// unaligned stack (PPSSPP's JIT without fast memory crashes on it).
const FLAGS = [
  "--no-default-config",
  "--target=mipsel-unknown-none-elf",
  "-march=mips2",
  "-mstack-alignment=16",
  "-msoft-float",
  "-mno-abicalls",
  "-fno-pic",
  "-G0",
  "-Os",
  "-ffreestanding",
  "-fno-builtin",
  "-fno-common",
  "-fno-ident",
  "-nostdlib",
  "-mno-check-zero-division",
  "-Wall",
  "-Werror",
];

/**
 * How the IR becomes code: the instruction after a branch, which runs whether
 * it's taken or not, is filled from the code after it or where it goes to, not
 * only from before it. clang leaves those searches off, and a nop there: with
 * them the code is smaller and never runs more instructions.
 */
const FILL_DELAY_SLOTS = [
  ...["-mllvm", "-disable-mips-df-forward-search=false"],
  ...["-mllvm", "-disable-mips-df-succbb-search=false"],
];

/**
 * A line like this one before a file's first #include builds it as small as
 * clang can, for code that isn't run each frame of a hunt: it takes an eighth
 * more instructions or so (docs/code-loader.md, "Toolchain").
 *
 *   /* @small: why *\/
 */
export const SMALL = /^\/\* @small\b.*\*\/$/m;

/**
 * A string literal in clang's IR. A translated disc swaps the text of these as
 * it links (`src/blob/link.ts`), so the code may not know what they say.
 */
const LITERAL = /^(@(?:\.str|__const\.)\S* = private unnamed_addr )(constant \[\d+ x i8\])/gm;

/**
 * Compiles a C file to an object, its string literals kept opaque: clang would
 * write a literal's first letter and length into the loop that copies it, and
 * a translation would start with the English letter and stop at the English
 * length. `externally_initialized` tells it the text may be another by then.
 */
function compileObject(clang, input, out, extra) {
  const ir = `${out}.ll`;
  const flags = SMALL.test(readFileSync(input, "utf8")) ? [...FLAGS, "-Oz"] : FLAGS;
  const unoptimized = ["-S", "-emit-llvm", "-Xclang", "-disable-llvm-passes"];
  execFileSync(clang, [...flags, `-I${here}`, ...extra, ...unoptimized, input, "-o", ir], {
    stdio: "pipe",
  });
  writeFileSync(ir, readFileSync(ir, "utf8").replace(LITERAL, "$1externally_initialized $2"));
  execFileSync(clang, [...flags, ...FILL_DELAY_SLOTS, "-c", ir, "-o", out], { stdio: "pipe" });
}

function findClang() {
  const clang =
    process.env.CLANG ??
    ["/opt/homebrew/opt/llvm/bin/clang", "/usr/local/opt/llvm/bin/clang"].find(existsSync) ??
    "clang";
  const banner = execFileSync(clang, ["--version"], { encoding: "utf8" }).split("\n")[0];
  const version = /clang version (\d+\.\d+\.\d+)/.exec(banner)?.[1];
  if (version !== CLANG_VERSION) {
    throw new Error(
      `The blob objects are built by clang ${CLANG_VERSION}, and ${clang} is "${banner}".\n` +
        `Point CLANG at that version, or change CLANG_VERSION in whetstone/blob/compile.mjs and rebuild every object.`,
    );
  }
  return clang;
}

/**
 * Compiles C source text as the blob's own sources compile (its includes from
 * blob/), to an object's bytes: the editor's pact simulator builds edited C so.
 */
export function compileSource(text, name, extra = []) {
  const clang = findClang();
  const work = mkdtempSync(path.join(tmpdir(), "whetstone-blob-"));
  try {
    const input = path.join(work, name);
    const out = path.join(work, name.replace(/\.c$/, ".o"));
    writeFileSync(input, text);
    compileObject(clang, input, out, extra);
    return readFileSync(out);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Builds (or with --check, checks) `blobs`, by name: the sources in
 * `packageDir`/blob, where in the package the object's TS goes, and extra flags.
 */
export async function buildBlobs(packageDir, blobs) {
  const check = process.argv.includes("--check");
  const clang = findClang();
  const stale = [];
  const targets = new Set();
  const work = mkdtempSync(path.join(tmpdir(), "whetstone-blob-"));
  try {
    for (const [name, [sources, dir, extra = []]] of Object.entries(blobs)) {
      const objects = sources.map((source) => {
        const object = path.basename(source).replace(/\.c$/, ".o");
        const out = path.join(work, object);
        const input = path.join(packageDir, "blob", source);
        compileObject(clang, input, out, extra);
        return { name: object, base64: readFileSync(out).toString("base64") };
      });
      const file = name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
      const target = path.join(packageDir, dir, `${file}-object.ts`);
      targets.add(target);
      const constant = `${file.replace(/-/g, "_").toUpperCase()}_OBJECTS`;
      const text = await prettier.format(
        `// Generated by blob/build.mjs from ${sources.map((s) => `blob/${s}`).join(", ")}; don't edit.\n` +
          `export const ${constant}: readonly { name: string; base64: string }[] = ${JSON.stringify(objects, null, 2)};\n`,
        { ...(await prettier.resolveConfig(target)), filepath: target },
      );
      const shown = path.relative(process.cwd(), target);
      if (!check) {
        writeFileSync(target, text);
        console.log(`Wrote ${shown}`);
      } else if (!existsSync(target) || readFileSync(target, "utf8") !== text) {
        stale.push(shown);
      }
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  const strays = [...new Set([...targets].map((target) => path.dirname(target)))]
    .flatMap((dir) => readdirSync(dir).map((name) => path.join(dir, name)))
    .filter((file) => file.endsWith("-object.ts") && !targets.has(file))
    .map((file) => path.relative(process.cwd(), file));
  if (check && strays.length) {
    console.error(`Nothing blob/build.mjs builds writes:\n  ${strays.join("\n  ")}`);
    process.exitCode = 1;
  }
  if (stale.length) {
    console.error(
      `Not what their C compiles to; run node blob/build.mjs:\n  ${stale.join("\n  ")}`,
    );
    process.exitCode = 1;
  } else if (check && !strays.length) {
    console.log(`${Object.keys(blobs).length} objects match their C.`);
  }
}
