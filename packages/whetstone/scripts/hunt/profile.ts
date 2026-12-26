/**
 * Where the game's time goes: samples the program counter as a scene runs and
 * adds up what the graphics chip is asked to draw.
 * `tsx scripts/hunt/profile.ts <prepared dir> <scene> [--clock 222] [--no-60] ...`
 * See docs/hunting-bugs.md, "Where the time goes".
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { GAME } from "./layout.js";
import { Player } from "./player.js";
import { prepare } from "./prepare.js";
import { Psp } from "./psp.js";
import { symbolsFor, type Symbols } from "./symbols.js";
import { SCENES, toFight } from "./profile-scenes.js";
import { listCost, type ListCost } from "./profile-ge.js";

const FRAMES = 0x09a06a54;
const SAVE_DATA = 0x09999c60 + 0x666e0;
const FRAMES60 = 3693;
const GFX = 0x08a62c40;

/** The game's wait for the graphics chip, a loop on a flag (EU). Now it sleeps (`spare-cpu.ts`): idle. */
const GE_WAIT = 0x088597d8;
/** Past this is the game's code; the idle thread's is before it. */
const EBOOT = 0x08804000;
if (GAME !== "eu") throw new Error("Only the EU disc can be profiled: these are its addresses.");

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    clock: { type: "string" },
    "no-60": { type: "boolean" },
    seconds: { type: "string", default: "4" },
    samples: { type: "string", default: "6000" },
    seed: { type: "string", default: "1" },
    top: { type: "string", default: "40" },
    out: { type: "string" },
    pictures: { type: "string" },
  },
});
const [dirArg, scene] = positionals;
if (!dirArg || !scene || !SCENES[scene]) {
  throw new Error(`profile.ts <prepared dir> <${Object.keys(SCENES).join("|")}>`);
}
const base = await prepare(path.resolve(dirArg));
const symbols = await symbolsFor(
  dirArg,
  base.iso,
  path.resolve(import.meta.dirname, "../.."),
  true,
);
const dir = mkdtempSync(path.join(tmpdir(), "profile-"));
cpSync(base.save, path.join(dir, "memstick/PSP/SAVEDATA", path.basename(base.save)), {
  recursive: true,
});
const args: string[] = [];
if (opt.clock) {
  const ini = path.join(dir, "clock.ini");
  writeFileSync(ini, `[CPU]\nCPUSpeed = ${opt.clock}\n`);
  args.push(`--appendconfig=${ini}`);
}
let state = base.state;
const id = /-(\d{5})$/.exec(scene)?.[1];
if (id) {
  state = path.join(path.resolve(dirArg), `fight-${id}.ppst`);
  if (!existsSync(state)) {
    const first = await Psp.launch({ iso: base.iso, dir, state: base.state });
    try {
      const player = await Player.start(first, {
        seed: 3,
        seconds: 900,
        quest: Number(id),
        checks: [],
        record: () => {},
        log: (l) => console.error(l),
      });
      await toFight(player);
      await first.saveState(state);
    } finally {
      await first.close();
    }
  }
}
const psp = await Psp.launch({ iso: base.iso, dir, state, args, graphics: !!opt.pictures });
try {
  const player = await Player.start(psp, {
    seed: Number(opt.seed),
    seconds: Infinity,
    checks: [],
    record: () => {},
    log: (l) => console.error(l),
  });
  await player.poke(SAVE_DATA + FRAMES60, Buffer.from([opt["no-60"] ? 1 : 2]));
  const act = await SCENES[scene]!(player, symbols);
  // For the scene to settle in, and the clock and the code 60 FPS changes with it.
  for (let k = 0; k < 15; k++) {
    await act(k);
    await psp.run(0.1);
  }
  const functions = new Map<string, number>(),
    callers = new Map<string, number>();
  const costs: ListCost[] = [];
  const seconds = Number(opt.seconds),
    n = Number(opt.samples);
  const ticks = Math.round(seconds * 10),
    per = Math.ceil(n / ticks);
  const ticks0 = Number((await psp.request("cpu.status")).ticks);
  const from = psp.us,
    f0 = await psp.u32(FRAMES);
  const jit0 = await psp.request("cpu.jitStats");
  let idle = 0,
    total = 0;
  const every = 100_000 / per;
  for (let t = 0; t < ticks; t++) {
    await act(10 + t);
    for (let k = 0; k < per; k++) {
      // Uneven steps, so no sample keeps in step with the frame.
      await psp.run((every * (0.5 + ((k * 0.618034) % 1))) / 1e6);
      const { pc, ra } = await psp.where();
      total++;
      const name = nameOf(symbols, pc);
      if (name === "idle") {
        idle++;
      }
      functions.set(name, (functions.get(name) ?? 0) + 1);
      const c = `${name} < ${nameOf(symbols, ra)}`;
      callers.set(c, (callers.get(c) ?? 0) + 1);
    }
    const cost = await listCost(psp, GFX);
    if (cost) costs.push(cost);
  }
  const f1 = await psp.u32(FRAMES);
  const mhz = (Number((await psp.request("cpu.status")).ticks) - ticks0) / (psp.us - from);
  const fps = ((f1 - f0) * 1e6) / (psp.us - from);
  const sorted = [...functions].sort((a, b) => b[1] - a[1]);
  console.log(
    `${scene} ${mhz.toFixed(0)} MHz, 60 FPS ${opt["no-60"] ? "off" : "on"}: ${fps.toFixed(1)} game frames/s, idle ${((100 * idle) / total).toFixed(1)}%`,
  );
  if (costs.length) {
    const mean = (f: (c: ListCost) => number) => costs.reduce((s, c) => s + f(c), 0) / costs.length;
    console.log(
      `GE ${(mean((c) => c.cycles) / 1e6).toFixed(2)}M cycles a list (max ${(Math.max(...costs.map((c) => c.cycles)) / 1e6).toFixed(2)}M), ${mean((c) => c.prims).toFixed(0)} prims, ${mean((c) => c.vertices).toFixed(0)} vertices, ${mean((c) => c.commands).toFixed(0)} commands; through ${mean((c) => c.through).toFixed(0)} prims ${(mean((c) => c.throughCycles) / 1e6).toFixed(2)}M`,
    );
    const layers = new Map<number, number>();
    for (const c of costs)
      c.layers.forEach((v, k) => layers.set(k, (layers.get(k) ?? 0) + v / costs.length));
    console.log(
      "layers (k cycles): " +
        [...layers]
          .filter(([, v]) => v > 5000)
          .map(([k, v]) => `${k}:${(v / 1e3).toFixed(0)}`)
          .join(" "),
    );
  }
  if (costs.length) {
    const c = costs[costs.length - 1]!;
    console.log(
      `batches ${(costs.reduce((s, c) => s + c.batches, 0) / costs.length).toFixed(0)}; by layer ${c.layerBatches
        .map((n, k) => (n ? `${k}:${n}` : ""))
        .filter(Boolean)
        .join(" ")}`,
    );
  }
  const jit1 = await psp.request("cpu.jitStats");
  const each = (k: string) => ((Number(jit1[k]) - Number(jit0[k])) / seconds).toFixed(1);
  console.log(
    `JIT a second: ${each("compiledBlocks")} compiled in ${each("compileMs")} ms, ${each("invalidations")} invalidations of ${each("invalidatedBlocks")} blocks in ${each("invalidateMs")} ms, ${each("changedCodeChecks")} checks, ${each("fullClears")} clears`,
  );
  const files = new Map<string, number>();
  for (const [name, count] of functions) {
    const file = name.includes(".c ")
      ? name.split(" ")[0]!
      : name === "idle"
        ? "idle"
        : name === GE_WAIT.toString(16)
          ? "GE wait"
          : "game";
    files.set(file, (files.get(file) ?? 0) + count);
  }
  console.log(
    [...files]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 22)
      .map(([f, n]) => `${f} ${((100 * n) / total).toFixed(1)}%`)
      .join(", "),
  );
  for (const [name, count] of sorted.slice(0, Number(opt.top))) {
    const by = [...callers]
      .filter(([c]) => c.startsWith(`${name} < `))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([c, v]) => `${c.split(" < ")[1]} ${v}`);
    console.log(`${((100 * count) / total).toFixed(2).padStart(6)}%  ${name}   [${by.join(", ")}]`);
  }
  if (opt.out) {
    mkdirSync(path.dirname(path.resolve(opt.out)), { recursive: true });
    writeFileSync(
      opt.out,
      JSON.stringify({ fps, mhz, idle: idle / total, costs, functions: sorted }),
    );
  }
  if (opt.pictures) writeFileSync(opt.pictures, await psp.screenshot());
} finally {
  await psp.close();
  rmSync(dir, { recursive: true, force: true });
}

function nameOf(symbols: Symbols, pc: number): string {
  if (pc < EBOOT) return "idle";
  const f = symbols.functions.find((f) => pc >= f.at && pc < f.at + f.size);
  if (f) return f.name;
  return (pc >>> 0).toString(16);
}
