// Which of a monster's looks (a mesh's material) the game hides, for scripts/shadow-mesh.ts: a broken horn's whole one,
// Nargacuga's spikes. Before each mesh of a model its draw calls a routine of the monster's own (+0x6C of its
// table) that gives the mesh's materials their alphas by the state it's in, and leaves out those at 0. That
// routine is run here, in the tests' CPU, over many states.
//
// Only what's drawn by itself comes of this: the blob looks at the alphas too, and one that isn't as
// found here has its whole model cast its shadow. EU's addresses, as the `unpack` output is EU's.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { readPmo } from "mhfu-extract/src/models/pmo.js";
import { lookOf, packageModel } from "../src/patches/shadow-mesh.js";
import { Cpu } from "../test/mips-cpu.js";

/** `game_task`'s table of where its monster maker goes, by species; and a monster's draw, 4th in its table. */
const MAKER = 0x09c0ccf8;
const SPECIES = 90;
const DRAW = 0x09ac4d30;
const STEP = 0x6c;
/** What a routine reads besides the monster: where the next GE command goes, and the clock. */
const LIST = 0x089cc000;
const CLOCK = 0x089cc438;

const UNIT = 0x09e00000;
const UNIT_BYTES = 0xc00;
const MATERIALS = 0x09e08000;
const MODEL = 0x09e10000;
const SCRATCH = 0x09f00000;
/** A monster's fields that aren't its state: its model, its materials, its species, its alpha. */
const MODEL_AT = 0x50;
const MATERIALS_AT = 0x58;
const SPECIES_AT = 0x1e8;
const ALPHA_AT = 0x230;
const STATES = 4000;
/** What em71's calls besides, on the vector unit, which the CPU here hasn't. */
const ELSEWHERE = [0x09d1b6d8];
/** How far past its start a routine's own code may go. */
const ROUTINE_BYTES = 0x1c00;

export class ShadowMaterials {
  private readonly eboot: { at: number; code: Buffer };
  private readonly game: { at: number; code: Buffer };
  private readonly routines = new Map<number, number>();
  private readonly tables = new Map<number, number>();

  constructor(private readonly from: string) {
    const elf = readFileSync(path.join(from, "../eboot.bin"));
    const header = elf.readUInt32LE(28);
    const offset = elf.readUInt32LE(header + 4);
    this.eboot = {
      at: 0x08804000,
      code: elf.subarray(offset, offset + elf.readUInt32LE(header + 16)),
    };
    this.game = this.overlay("game_task");
    const word = ({ at, code }: { at: number; code: Buffer }, address: number) =>
      address >= at && address + 4 <= at + code.length ? code.readUInt32LE(address - at) : 0;
    for (let id = 1; id < SPECIES; id++) {
      // It makes the object, then gives it its table: lui, addiu.
      let high = 0;
      const start = word(this.game, MAKER + id * 4);
      for (let at = start; at < start + 0xa0; at += 4) {
        const w = word(this.game, at);
        if (w >>> 26 === 0x0f) high = (w & 0xffff) << 16;
        if (w >>> 26 !== 0x09) continue;
        const table = (high + ((w << 16) >> 16)) >>> 0;
        if (word(this.eboot, table + 12) !== DRAW) continue;
        this.tables.set(id, table);
        this.routines.set(id, word(this.eboot, table + STEP));
        break;
      }
    }
  }

  private overlay(name: string) {
    const code = readFileSync(path.join(this.from, `overlay/${name}.ovl`));
    return { at: code.readUInt32LE(8), code };
  }

  /** The overlay a routine past `game_task` is in: that of one of the monsters it's for. */
  private overlayOf(id: number) {
    const table = this.tables.get(id);
    const names = readdirSync(path.join(this.from, "overlay"));
    for (const [other, its] of this.tables) {
      const name = `em${String(other).padStart(2, "0")}`;
      if (its === table && names.includes(`${name}.ovl`)) return this.overlay(name);
    }
    throw new Error(`em${id}: no overlay has its routine`);
  }

  /**
   * The looks that are hidden in some state, those always hidden at once together. Each is as it is when its mesh is
   * drawn: on a few monsters two meshes have a material in common, and only one of them shows it.
   */
  hidden(id: number): number[][] {
    const routine = this.routines.get(id);
    if (!routine) return []; // none the game ever makes
    const cpu = new Cpu();
    const parts = [this.eboot, this.game];
    if (routine >= this.game.at + this.game.code.length) parts.push(this.overlayOf(id));
    for (const { at, code } of parts) cpu.write(at, code);
    const pac = readFileSync(path.join(this.from, `emmodel/em${String(id).padStart(2, "0")}.pac`));
    const data = packageModel(pac)!;
    cpu.write(MODEL, data);
    for (const at of ELSEWHERE) if (id === 71) cpu.native.set(at, () => 0);
    const { materials, meshes } = readPmo(data);

    // What it reads of the monster: every load off some register at a state's offset.
    const fields = new Map<number, number>();
    const sizes: Record<number, number> = { 0x20: 1, 0x24: 1, 0x21: 2, 0x25: 2, 0x23: 4, 0x31: 4 };
    for (let at = routine; at < routine + ROUTINE_BYTES; at += 4) {
      const w = cpu.u32(at);
      const size = sizes[w >>> 26];
      const offset = w & 0xffff;
      if (!size || offset < SPECIES_AT || offset >= UNIT_BYTES) continue;
      if (offset !== SPECIES_AT && offset !== ALPHA_AT) fields.set(offset, size);
    }
    let seed = id;
    const random = (below: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return Math.floor(((seed >>> 8) / 0x1000000) * below);
    };
    const floats = [1, 100, -1, 0.5, 512];
    const looks = meshes.map(({ primitives }, mesh) =>
      [...new Set(primitives.map((p) => p.materialIndex))].map((material) => ({
        material,
        look: lookOf(mesh, material),
        seen: new Uint8Array(STATES),
      })),
    );
    const float = Buffer.alloc(4);
    for (let state = 0; state < STATES; state++) {
      cpu.fill(UNIT, UNIT_BYTES, 0);
      for (const [offset, size] of fields) {
        const kind = random(20);
        if (kind < 7) continue;
        if (size === 4 && kind < 13) {
          float.writeFloatLE(floats[random(floats.length)]!);
          cpu.setU32(UNIT + offset, float.readUInt32LE());
        } else if (size > 1 && kind < 15) cpu.setU16(UNIT + offset, random(0x10000));
        else if (kind < 17) cpu.setU8(UNIT + offset, random(8));
        else cpu.setU8(UNIT + offset, kind < 19 ? random(0x100) : 1 << random(8));
      }
      cpu.setU32(UNIT + MODEL_AT, MODEL);
      cpu.setU32(UNIT + MATERIALS_AT, MATERIALS);
      cpu.setU8(UNIT + SPECIES_AT, id);
      cpu.setU8(UNIT + ALPHA_AT, 0xff);
      cpu.setU32(CLOCK, SCRATCH);
      cpu.setU16(SCRATCH + 0x1c, random(0x10000));
      cpu.setU32(LIST, SCRATCH + 0x1000);
      materials.forEach(({ diffuse }, k) => cpu.setU32(MATERIALS + k * 16, diffuse));
      looks.forEach((own, mesh) => {
        cpu.call(routine, [UNIT, mesh], 20_000);
        for (const { material, seen } of own) seen[state] = cpu.u8(MATERIALS + material * 16 + 3);
      });
    }
    const classes = new Map<string, number[]>();
    for (const { look, seen } of looks.flat()) {
      if (!seen.includes(0)) continue;
      const key = Buffer.from(seen.map((alpha) => (alpha ? 1 : 0))).toString("latin1");
      classes.set(key, [...(classes.get(key) ?? []), look]);
    }
    return [...classes.values()];
  }
}
