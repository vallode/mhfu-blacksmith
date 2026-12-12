// The savestates testing needs, listed in savestates.json and kept as named
// copies outside the repo (they hold game memory), so every worktree finds the
// same ones and saving over a PPSSPP slot loses nothing.
//
//   pnpm --filter whetstone states                      what there is and what's missing
//   pnpm --filter whetstone states path <name>          its file, for --state=
//   pnpm --filter whetstone states ram <name> <out>     its memory; offset 0 is 0x08000000
//   pnpm --filter whetstone states add <name> <slot> [--game ID] [--undo] [--force]
//
// `add` copies a PPSSPP slot, numbered as PPSSPP's menu numbers it (from 1).
// MHFU_STATES moves the library, PPSSPP_STATE_DIR says where the slots are.
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { zstdDecompressSync } from "node:zlib";

const library = process.env.MHFU_STATES ?? path.join(homedir(), ".config/mhfu/savestates");
const slots =
  process.env.PPSSPP_STATE_DIR ?? path.join(homedir(), ".config/ppsspp/PSP/PPSSPP_STATE");
const catalog = JSON.parse(readFileSync(new URL("../savestates.json", import.meta.url), "utf8"));

const ZSTD_MAGIC = Buffer.from("28b52ffd", "hex");
/** The first words of PSP memory, which follow a short header whose length varies. */
const RAM_START = Buffer.from("00081f3c0800e003", "hex");
const RAM_SIZE = 0x2000000;

const fileOf = (name, extension = "ppst") => path.join(library, `${name}.${extension}`);

function fail(message) {
  console.error(message);
  process.exit(1);
}

function entry(name) {
  return (
    catalog.find((state) => state.name === name) ??
    fail(`No state called ${name}. Names are in packages/whetstone/savestates.json.`)
  );
}

function existing(name) {
  entry(name);
  const file = fileOf(name);
  if (!existsSync(file)) fail(`${name} hasn't been saved yet: nothing at ${file}.`);
  return file;
}

function ramOf(file) {
  const state = readFileSync(file);
  const body = zstdDecompressSync(state.subarray(state.indexOf(ZSTD_MAGIC)));
  const start = body.subarray(0, 512).indexOf(RAM_START);
  if (start < 0) fail(`Can't find the memory in ${file}.`);
  return body.subarray(start, start + RAM_SIZE);
}

/** The PPSSPP that made a state, from its header: an older one can't load it. */
function madeBy(file) {
  const header = Buffer.alloc(32);
  const handle = openSync(file, "r");
  readSync(handle, header, 0, header.length, 0);
  closeSync(handle);
  return header.toString("latin1", 16).replace(/\0.*/s, "");
}

/** The Whetstone build a state was made on, by the version it keeps in memory. */
function buildOf(ram) {
  const version = ram.toString("latin1").match(/20\d\d\.\d\d\.\d\d(\.\d+)?/);
  return version ? `Whetstone ${version[0]}` : "no Whetstone";
}

const [command = "list", name, argument, ...rest] = process.argv.slice(2);

if (command === "list") {
  console.log(`Library: ${library}\n`);
  for (const state of catalog) {
    const note = fileOf(state.name, "json");
    const build = existsSync(note) ? JSON.parse(readFileSync(note, "utf8")).build : "MISSING";
    const ppsspp = existsSync(fileOf(state.name)) ? madeBy(fileOf(state.name)) : "";
    console.log(
      `${state.name.padEnd(20)} ${build.padEnd(26)} ${ppsspp.padEnd(8)} ${state.scene}; ${state.for}`,
    );
  }
} else if (command === "path") {
  console.log(existing(name));
} else if (command === "ram") {
  if (!argument) fail("states ram <name> <out>");
  // pnpm runs this in the package's folder; the path is meant from the caller's.
  writeFileSync(path.resolve(process.env.INIT_CWD ?? ".", argument), ramOf(existing(name)));
} else if (command === "add") {
  const { disc } = entry(name);
  const options = rest;
  const slot = Number(argument);
  if (!Number.isInteger(slot) || slot < 1) fail("states add <name> <slot, from 1>");
  const game = options.includes("--game")
    ? options[options.indexOf("--game") + 1]
    : { eu: "ULES01213", fuc: "ULJM05500" }[disc];
  const undo = options.includes("--undo") ? ".undo" : "";
  const source = path.join(slots, `${game}_1.01_${slot - 1}${undo}`);
  if (!existsSync(`${source}.ppst`)) fail(`No savestate at ${source}.ppst.`);
  if (existsSync(fileOf(name)) && !options.includes("--force")) {
    fail(`${name} is already saved; --force replaces it.`);
  }
  // The header holds the disc's title, and FUComplete's says so.
  const title = readFileSync(`${source}.ppst`).subarray(0x30, 0xb0).toString();
  const found = title.includes("COMPLETE") ? "fuc" : "eu";
  if (found !== disc) fail(`${name} is for the ${disc} disc, and this state is from ${found}.`);
  const build = buildOf(ramOf(`${source}.ppst`));
  mkdirSync(library, { recursive: true });
  copyFileSync(`${source}.ppst`, fileOf(name));
  if (existsSync(`${source}.jpg`)) copyFileSync(`${source}.jpg`, fileOf(name, "jpg"));
  writeFileSync(fileOf(name, "json"), JSON.stringify({ build, from: path.basename(source) }));
  console.log(`${name}: ${build}, from ${source}.ppst\nCheck the picture: ${fileOf(name, "jpg")}`);
} else {
  fail("states [list | path <name> | ram <name> <out> | add <name> <slot>]");
}
