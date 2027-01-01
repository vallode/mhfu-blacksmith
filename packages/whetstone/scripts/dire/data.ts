/** The Dire monsters' scars as the blob reads them (`blob/dire.c`): a page a species, `src/dire-data.ts`. */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { locateIndexedImage } from "mhfu-extract/src/models/tmh.js";
import { decodeVertexType } from "mhfu-extract/src/models/ge.js";
import type { PmoGroupRecord } from "mhfu-extract/src/models/pmo-write.js";
import { fnv1a } from "../../src/hash.js";
import { loadBody, type Body, type Triangle } from "./render.js";
import { SKINS, type Layer, type Skin } from "./skins.js";

/** Palette entries a texture's scars take, at most. */
export const MOST_ENTRIES = 48;
export const PIXELS = 128 * 128;
const SIDES = { left: 0, right: 1, patch: 2 } as const;
/** Where the blob looks before it takes a texture's whole checksum. */
const PEEK = 0x1000;

type Rgba = readonly [number, number, number, number];
/** How unlike two looks of a texel are. The game draws every texel with any alpha: only none is a hole. */
const unlike = (a: Rgba, b: Rgba) =>
  (!a[3] !== !b[3] ? 1e6 : 0) + a.reduce((sum, c, k) => sum + (c - b[k]!) ** 2, 0);
const apart = (a: readonly Rgba[], b: readonly Rgba[]) =>
  a.reduce((sum, c, k) => sum + unlike(c, b[k]!), 0);

function nearest(to: readonly Rgba[], among: readonly (readonly Rgba[])[]): number {
  let best = 0, far = Infinity; // prettier-ignore
  among.forEach((c, i) => {
    const d = apart(to, c);
    if (d < far) [best, far] = [i, d];
  });
  return best;
}

/** At most `most` entries for texels that each have a colour in every look: farthest first, then settled. */
function cluster(texels: readonly (readonly Rgba[])[], most: number): Rgba[][] {
  let entries: Rgba[][] = [[...texels[0]!]];
  while (entries.length < most) {
    let worst = 0, at = -1; // prettier-ignore
    texels.forEach((t, i) => {
      const d = apart(t, entries[nearest(t, entries)]!);
      if (d > worst) [worst, at] = [d, i];
    });
    if (at < 0) break;
    entries.push([...texels[at]!]);
  }
  for (let round = 0; round < 6; round++) {
    const groups = entries.map((): (readonly Rgba[])[] => []);
    for (const t of texels) groups[nearest(t, entries)]!.push(t);
    entries = entries.map((old, i) => {
      const mine = groups[i]!;
      if (!mine.length) return old;
      return old.map((c, look) => c.map((_, k) => Math.round(mine.reduce((s, t) => s + t[look]![k]!, 0) / mine.length)) as unknown as Rgba); // prettier-ignore
    });
  }
  return entries;
}

/** A texture's scars: the texels that change, and the entries they take in each of its looks. */
function texturePage(body: Body, of: number, layers: Layer[]) {
  const at = locateIndexedImage(body.tmh, of);
  if (!at || at.width * at.height !== PIXELS || at.paletteFormat !== 3)
    throw new Error(`texture ${of} isn't 128 × 128 with a 32-bit palette`);
  const pixels = body.tmh.subarray(at.pixels, at.pixels + PIXELS);
  const own = body.textures[of]!;
  // The file's order of texels: 16 × 8 blocks when swizzled.
  const place = (i: number) => {
    if (!at.swizzled) return i;
    const block = i >> 7, inside = i & 127; // prettier-ignore
    return ((block >> 3) * 8 + (inside >> 4)) * 128 + (block & 7) * 16 + (inside & 15);
  };
  const colour = (rgba: Buffer, i: number) => [...rgba.subarray(i * 4, i * 4 + 4)] as unknown as Rgba; // prettier-ignore
  const looks = [own, ...layers.map((l) => body.textures[l.texture]!)];
  const texels = new Map<number, Rgba[]>();
  for (let i = 0; i < PIXELS; i++) {
    const all = looks.map((l) => colour(l.rgba, place(i)));
    if (all.some((c) => c.some((v, k) => v !== all[0]![k]))) texels.set(i, all); // prettier-ignore
  }
  const entries = cluster(
    [...texels.values()],
    Math.min(...layers.map((l) => l.entries ?? MOST_ENTRIES)),
  );

  // The entries the rest of the texture uses least are freed for them: what used one takes the nearest left.
  const uses = new Array<number>(256).fill(0);
  pixels.forEach((v, i) => texels.has(i) || uses[v]!++);
  const palette = Array.from({ length: 256 }, (_, k) => colour(body.tmh.subarray(at.palette), k));
  const order = palette.map((_, k) => k).sort((a, b) => uses[a]! - uses[b]! || a - b);
  const free = order.slice(0, entries.length);
  const kept = order.slice(entries.length);
  const out = Buffer.from(pixels);
  let moved = 0;
  pixels.forEach((v, i) => {
    const mine = texels.get(i);
    if (mine) out[i] = free[nearest(mine, entries)]!;
    else if (free.includes(v)) {
      moved++;
      out[i] = kept[nearest([palette[v]!], kept.map((k) => [palette[k]!]))]!; // prettier-ignore
    }
  });
  // Runs: how many texels to leave, how many follow, and those.
  const runs: number[] = [];
  for (let i = 0, from = 0; i < PIXELS;) {
    if (out[i] === pixels[i]) {
      i++;
      continue;
    }
    let end = i;
    while (end < PIXELS && end - i < 255 && out[end] !== pixels[end]) end++;
    for (; i - from > 255; from += 255) runs.push(255, 0);
    runs.push(i - from, end - i, ...out.subarray(i, end));
    i = from = end;
  }
  const head = Buffer.alloc(16);
  head.writeUInt32LE(pixels.readUInt32LE(PEEK), 0);
  head.writeUInt32LE(fnv1a(pixels), 4);
  head.writeUInt32LE(fnv1a(out), 8);
  head.writeUInt16LE(runs.length, 12);
  head.writeUInt8(entries.length, 14);
  head.writeUInt8(
    layers.reduce((bits, l) => bits | (1 << SIDES[l.where as keyof typeof SIDES]), 0),
    15,
  );
  const colours = looks.flatMap((_, look) => entries.map((e) => Buffer.from(e[look]!)));
  const padded = Buffer.alloc((free.length + runs.length + 3) & ~3);
  Buffer.from([...free, ...runs]).copy(padded);
  return {
    bytes: Buffer.concat([head, ...colours, padded]),
    note: `texture ${of}: ${texels.size} texels scarred, ${moved} nudged, ${entries.length} entries`,
  };
}

/** `REPLACES`, `FROM_SHIFT` and `FROM_STEP` (blob/dire.c). */
const REPLACES = 0x80;
const FROM_SHIFT = 2;
const FROM_STEP = 16;

/** What a draw is known by: its vertex type, its first vertex and its first primitive. */
const key = (g: PmoGroupRecord) => [g.vertexType, ...g.vertices[0]!.position, ...Object.values(g.faces.flatMap((f) => f.prims)[0]!), ...g.indices.slice(0, 4)].join(); // prettier-ignore

/** `struct patch` (blob/dire.c): `corners` of a draw, over it or instead of it (`REPLACES`), of texture `of`. */
function patchOf(group: PmoGroupRecord, corners: number[], of: number, replaces = 0) {
  // Corners are a byte each, counted from `from` steps on in a draw with more than 256.
  const most = Math.max(...corners);
  const from = most > 255 ? Math.floor(Math.min(...corners) / FROM_STEP) : 0;
  if (most - from * FROM_STEP > 255 || from > 31 || corners.length > 255) throw new Error("a patch is too big"); // prettier-ignore
  const b = Buffer.alloc((20 + corners.length + 3) & ~3);
  const first = group.faces.flatMap((f) => f.prims)[0]!;
  b.writeUInt32LE(group.vertexType, 0);
  b.writeUInt32LE((0x04000000 | (first.type << 16) | first.count) >>> 0, 4);
  group.vertices[0]!.position.forEach((c, k) => b.writeInt16LE(c, 8 + k * 2));
  b.writeUInt8(corners.length, 14);
  b.writeUInt8(replaces | (from << FROM_SHIFT), 15);
  // As the draw has them, a byte or two each; the patch's own are a byte.
  if (decodeVertexType(group.vertexType).indexSize === 2)
    group.indices.slice(0, 2).forEach((v, k) => b.writeUInt16LE(v, 16 + k * 2)); // prettier-ignore
  else Buffer.from(group.indices.slice(0, 4)).copy(b, 16);
  Buffer.from(corners.map((c) => c - from * FROM_STEP)).copy(b, 20);
  return { b, of };
}

/** The draws that are made again without the triangles a `cut` took off them. */
function cuts(body: Body, layers: Layer[]) {
  return layers.flatMap((l) =>
    [...(l.groups ?? [])].map((group) => {
      if (body.triangles.some((t) => t.group !== group && key(t.group) === key(group))) throw new Error("another draw looks like one that's cut"); // prettier-ignore
      const corners = body.triangles.filter((t) => t.group === group).flatMap((t) => t.corners);
      if (!corners.length) throw new Error("a cut leaves nothing of a draw");
      return patchOf(group, corners, l.of, REPLACES);
    }),
  );
}

/** The draws a patch goes over, each with the triangles it takes there. */
function patches(body: Body, layers: Layer[]) {
  const on = layers.filter((l) => l.where === "patch");
  return on.flatMap((layer) => {
    const mine = body.textures[layer.texture]!;
    // What the patch goes over: the look of the draw's side (`rf_dire_drawn`), or the hide's own.
    const under = ({ group }: Triangle) => {
      const side = group.vertices[0]!.position[0]! > 0 ? "left" : "right";
      return body.textures[layers.find((l) => l.of === layer.of && l.where === side)?.texture ?? layer.of]!.rgba; // prettier-ignore
    };
    const draws = new Map<Body["triangles"][number]["group"], number[]>();
    for (const t of body.triangles) {
      if (!layer.on!(t)) continue;
      // Only a triangle that shows a changed texel, or one beside it, as the filter reads those.
      const [us, vs] = [0, 1].map((k) => t.uv.map((c) => c[k as 0 | 1] * 128)) as [number[], number[]]; // prettier-ignore
      const own = under(t);
      let shows = false;
      for (let y = Math.floor(Math.min(...vs)) - 1; y <= Math.max(...vs) + 1 && !shows; y++)
        for (let x = Math.floor(Math.min(...us)) - 1; x <= Math.max(...us) + 1 && !shows; x++) {
          const i = ((y & 127) * 128 + (x & 127)) * 4;
          shows = !own.subarray(i, i + 4).equals(mine.rgba.subarray(i, i + 4));
        }
      if (shows) draws.set(t.group, [...(draws.get(t.group) ?? []), ...t.corners]);
    }
    // Two draws that are the same (the calm eye and the enraged one) take the same patch.
    const known = new Map<string, string>();
    return [...draws].flatMap(([group, corners]) => {
      const same = known.get(key(group));
      if (same !== undefined) {
        if (same !== corners.join()) throw new Error("two draws can't be told apart");
        return [];
      }
      known.set(key(group), corners.join());
      const others = body.triangles.filter((t) => t.group !== group && !draws.has(t.group) && key(t.group) === key(group)); // prettier-ignore
      if (others.length) throw new Error("a draw without the scar looks like one with it");
      return [patchOf(group, corners, layer.of)];
    });
  });
}

/** A species' page, as blob/dire.c reads it, and what's in it. */
export function encodeSkin(skin: Skin): { page: Buffer; notes: string[]; body: Body } {
  const body = loadBody(`em${skin.em}`);
  const layers = skin.scar(body);
  const textures = [...new Set(layers.map((l) => l.of))];
  if (textures.length > 4) throw new Error(`${skin.name} scars more than four textures`);
  const pages = textures.map((of) => texturePage(body, of, layers.filter((l) => l.of === of && l.where !== "cut"))); // prettier-ignore
  const over = [...cuts(body, layers), ...patches(body, layers)];
  // A patch names its texture by its place in the page.
  for (const { b, of } of over) b.writeUInt8(textures.indexOf(of) | b[15]!, 15);
  const head = Buffer.from([skin.em, textures.length, over.length, 0]);
  const page = Buffer.concat([head, ...pages.map((p) => p.bytes), ...over.map(({ b }) => b)]);
  return { page, notes: [...pages.map((p) => p.note), `${over.length} draws patched, ${page.length} bytes`], body }; // prettier-ignore
}

const DATA_FILE = fileURLToPath(new URL("../../src/dire-data.ts", import.meta.url));

/** Writes every species' page. */
export function build(): void {
  const pages = SKINS.map((skin) => {
    const { page, notes } = encodeSkin(skin);
    console.log(`${skin.name}: ${notes.join("; ")}`);
    return `  // ${skin.name}\n  [\n${page.toString("base64").match(/.{1,92}/g)!.map((l) => `    "${l}",`).join("\n")}\n  ].join(""),`; // prettier-ignore
  });
  writeFileSync(
    DATA_FILE,
    `// Written by \`pnpm --filter whetstone dire build\` (docs/dire.md); don't edit.
/** A page (blob/dire.c) a species, base64. */
export const DIRE_DATA: readonly string[] = [
${pages.join("\n")}
];
`,
  );
}
