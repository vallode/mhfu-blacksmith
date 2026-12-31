/**
 * The tuning page: every model whose split looks doubtful, with other splits
 * to pick from, dyed and turned in 3D. One HTML file that works offline. It
 * holds the game's textures, so it's never committed or shared.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import type { Bone } from "mhfu-extract/src/models/ahi.js";
import {
  composeHunter,
  readHunterPiece,
  type HunterPiece,
} from "mhfu-extract/src/models/hunter.js";
import { FACE_MASK, FACE_MASKS, facePath } from "mhfu-extract/src/models/look.js";
import { isPmo, readPmo, type Pmo } from "mhfu-extract/src/models/pmo.js";
import type { TmhImage } from "mhfu-extract/src/models/tmh.js";
import {
  isWeapon,
  maskBytes,
  readModel,
  readModelFile,
  SEXES,
  tmhOf,
  type Armor,
  type Judged,
  type ModelFile,
  type Sex,
} from "./armor.js";
import { COLORS } from "./color.js";
import { UV_ONE, type Geometry, type PageData, type Question } from "./page/data.js";
import { BY_COLOR } from "./split.js";

const here = (file: string) => fileURLToPath(new URL(`./page/${file}`, import.meta.url));

/** The page's binary part, each thing on a word. */
class Blob {
  private readonly parts: Buffer[] = [];
  private size = 0;
  put(b: Buffer): number {
    const at = this.size;
    const pad = -b.length & 3;
    this.parts.push(b, Buffer.alloc(pad));
    this.size += b.length + pad;
    return at;
  }
  bytes = () => Buffer.concat(this.parts);
}

/** Units of a vertex to the meter, about. */
const POSITION_ONE = 200;
const clamp16 = (v: number) => Math.max(-32767, Math.min(32767, Math.round(v)));

/** A piece in the player's pose. Textures from `own` up are the skin's. */
const posed = (blob: Blob, piece: HunterPiece, skeleton: Bone[], own: number) =>
  geometry(blob, composeHunter([piece], skeleton).pmo, own);

/** A weapon as its file has it, folded. */
function weapon(blob: Blob, file: ModelFile): Geometry {
  const mesh = readModel(file).find((e) => isPmo(e.data));
  if (!mesh) throw new Error("no mesh");
  return geometry(blob, readPmo(mesh.data), 1);
}

function geometry(blob: Blob, pmo: Pmo, own: number): Geometry {
  const { scale } = pmo;
  const vertices: Buffer[] = [];
  const triangles: { own: number[]; skin: number[] } = { own: [], skin: [] };
  for (const mesh of pmo.meshes)
    for (const { geometry: g, materialIndex } of mesh.primitives) {
      const base = vertices.length;
      for (const v of g.vertices) {
        const b = Buffer.alloc(16);
        v.position.forEach((c, k) => b.writeInt16LE(clamp16(c * scale[k]! * POSITION_ONE), k * 2));
        const uv = v.uv ?? [0, 0];
        uv.forEach((c, k) =>
          b.writeInt16LE((Math.round(c * mesh.uvScale[k]! * UV_ONE) << 16) >> 16, 8 + k * 2),
        );
        const normal = (v.normal ?? [0, 0, 1]).map((c, k) => c * scale[k]!);
        const length = Math.hypot(...normal) || 1;
        normal.forEach((c, k) => b.writeInt8(Math.round((c / length) * 127), 12 + k));
        vertices.push(b);
      }
      const { textureIndex } = pmo.materials[materialIndex]!;
      const into = textureIndex < own ? triangles.own : triangles.skin;
      for (const t of g.triangles) into.push(...t.map((i) => i + base));
    }
  const indices = new Uint16Array([...triangles.own, ...triangles.skin]);
  return {
    vertices: blob.put(Buffer.concat(vertices)),
    vertexCount: vertices.length,
    indices: blob.put(Buffer.from(indices.buffer)),
    own: triangles.own.length,
    skin: triangles.skin.length,
  };
}

/** Colors of a piece far enough apart that it ought to have a trim. */
const HAS_TRIM = 0.05;

/** Why a split is worth a look; nothing for one that's fine. */
function doubts({ file, split, fit, piece }: Judged): string[] {
  const why: string[] = [];
  if (split.splotch > 0.05) why.push("splotchy");
  if (split.share < 0.12) why.push("little body");
  if (fit < 0.1) why.push("unlike its set");
  if (split.share > 0.97) {
    const colors = piece.groups
      .filter((g) => g.share > 0.03 && g.L > 0.15)
      .map((g) => {
        const hue = (g.hue * Math.PI) / 180;
        return [g.chroma * Math.cos(hue), g.chroma * Math.sin(hue)] as const;
      });
    // A weapon's trim is all that's dyed: with none, a dye does nothing.
    if (
      isWeapon(file) ||
      colors.some((p) => colors.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) > HAS_TRIM))
    )
      why.push("almost no trim");
  }
  return why;
}

const lightness = ({ piece }: Judged) => {
  const l = Float32Array.from(piece.texture.texels, (i) => piece.labs[i]![0]);
  const mean = l.reduce((s, v) => s + v, 0) / l.length;
  const off = l.map((v) => v - mean);
  const size = Math.hypot(...off) || 1;
  return off.map((v) => v / size);
};
/** Two textures this alike in light and shade (correlation) are one drawing in other colors. */
const LOOK_ALIKE = 0.93;

/** The doubtful models, look-alikes together, the most splotched first. */
function ask({ models, names }: Armor, wanted: readonly string[]): Question[] {
  const asked: { m: Judged; why: string[] }[] = [];
  for (const m of models.values()) {
    const named = names.get(m.file) ?? [];
    if (wanted.length) {
      const match = (name: string) =>
        wanted.some((w) => name.toLowerCase().includes(w.toLowerCase()));
      if (named.some(match)) asked.push({ m, why: ["asked for"] });
    } else if (!m.picked) {
      const why = doubts(m);
      if (why.length) asked.push({ m, why });
    }
  }
  asked.sort((a, b) => b.m.split.splotch - a.m.split.splotch);
  const groups: { folder: string; light: Float32Array; question: Question }[] = [];
  for (const { m, why } of asked) {
    const folder = isWeapon(m.file) ? "weapon" : m.file.split("/")[1]!;
    const light = lightness(m);
    const like = groups.find(
      (g) => g.folder === folder && g.light.reduce((s, v, i) => s + v * light[i]!, 0) > LOOK_ALIKE,
    );
    if (like) like.question.models.push(m.file);
    else groups.push({ folder, light, question: { models: [m.file], why } });
  }
  return groups.map((g) => g.question);
}

const BLANK: TmhImage = { width: 1, height: 1, rgba: Buffer.alloc(4), hasAlpha: false };
/** The skin's textures, which the page draws in one color. */
const SKIN = [BLANK, BLANK];

function pack(armor: Armor, questions: Question[]): Buffer {
  const { models, names, ramps } = armor;
  const blob = new Blob();
  const skeletons = Object.fromEntries(
    SEXES.map((sex) => {
      const legs = [...models.keys()].find((f) => f.startsWith(`${sex}/reg/`))!;
      return [sex, readHunterPiece("leggings", readModel(legs), SKIN).bones];
    }),
  ) as Record<Sex, Bone[]>;

  const data: PageData = { pieces: {}, questions, outfits: {}, ramps, faces: {} };
  const add = (file: ModelFile) => {
    if (data.pieces[file]) return;
    const { piece, body, split } = models.get(file)!;
    const { slot, sex } = isWeapon(file)
      ? { slot: "weapon" as const, sex: "" }
      : readModelFile(file);
    const { rgb } = piece.texture.palette;
    const { alpha, wide } = paletteAlpha(file);
    const palette = Buffer.alloc(COLORS * 4);
    rgb.forEach((c, i) => {
      c.forEach((v, k) => (palette[i * 4 + k] = Math.round(v)));
      palette[i * 4 + 3] = alpha[i]!;
    });
    let mesh: Geometry | null = null;
    try {
      mesh =
        slot === "weapon"
          ? weapon(blob, file)
          : posed(blob, readHunterPiece(slot, readModel(file), SKIN), skeletons[sex as Sex], 1);
    } catch (e) {
      console.warn(`${file}: no model (${e instanceof Error ? e.message : String(e)})`);
    }
    data.pieces[file] = {
      names: names.get(file) ?? [file],
      slot,
      sex,
      fiveBit: !wide,
      body: { hue: body.hue, strength: body.strength },
      bits: split.bits,
      ...(split.bits === BY_COLOR && { mask: maskBytes(split.mask).toString("hex") }),
      palette: blob.put(palette),
      texels: blob.put(Buffer.from(piece.texture.texels)),
      geometry: mesh,
    };
  };
  for (const file of questions.flatMap((q) => q.models)) {
    const { outfit } = models.get(file)!;
    data.outfits[file] = outfit;
    outfit.forEach(add);
  }
  for (const sex of SEXES) {
    const face = facePath(sex, 0).slice("player/".length, -".pac".length);
    data.faces[sex] = {
      geometry: posed(blob, readHunterPiece("face", readModel(face), SKIN), skeletons[sex], 0),
      hiddenBy: Object.entries(FACE_MASKS[sex])
        .filter(([, mask]) => mask & FACE_MASK.ALL)
        .map(([id]) => Number(id)),
    };
  }
  const json = Buffer.from(JSON.stringify(data));
  const padded = Buffer.concat([json, Buffer.alloc(-(json.length + 4) & 3, " ")]);
  const length = Buffer.alloc(4);
  length.writeUInt32LE(padded.length);
  return gzipSync(Buffer.concat([length, padded, blob.bytes()]), { level: 9 });
}

/** The palette's alpha, solid for one that uses none of its own. */
function paletteAlpha(file: ModelFile): { alpha: number[]; wide: boolean } {
  const tmh = tmhOf(file)!;
  const wide = tmh.readUInt32LE(0x1038) === 3;
  const alpha = Array.from({ length: COLORS }, (_, i) =>
    wide ? tmh[0x1040 + i * 4 + 3]! : (tmh.readUInt16LE(0x1040 + i * 2) >> 15) * 255,
  );
  const seen = tmh.subarray(0x30, 0x1030).some((i) => alpha[i]! > 0);
  return { alpha: seen ? alpha : alpha.map(() => 255), wide };
}

export async function writePage(out: string, armor: Armor, wanted: readonly string[]) {
  const questions = ask(armor, wanted);
  if (!questions.length) throw new Error("nothing to ask about");
  const script = await build({
    entryPoints: [here("app.ts")],
    bundle: true,
    minify: true,
    format: "iife",
    write: false,
  });
  const html = readFileSync(here("page.html"), "utf8")
    .replace("@@DATA@@", () => pack(armor, questions).toString("base64"))
    .replace("@@JS@@", () => script.outputFiles[0]!.text.replaceAll("</script", "<\\/script"));
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, html);
  console.log(`${questions.length} questions, ${(html.length / 1e6).toFixed(1)} MB: ${out}`);
}
