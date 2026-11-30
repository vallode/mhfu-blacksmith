/**
 * Works out the number the game's map art prints for each of a map's areas.
 * data/mhfu/gathering.json and the quests' monster spawns number areas by their
 * place in the map's stage list, which isn't the number on the art (the
 * Jungle's 6th stage is its area 9), and the game keeps no table of them: the
 * numerals are only drawn into the map art. So this reads the numerals off
 * each texture (white glyphs in public/images/area-maps/) and pairs every area
 * (the middle of its gathering points and spawns) with its nearest numeral,
 * minimising the total distance. An area the art gives no numeral is the
 * map's secret area (`SECRET_AREA`), whether it's drawn (the Swamp's) or off
 * the art with no points at all (the Snowy Mountains'). Writes
 * src/lib/area-numbers.json: texture -> number by stage index (0, the Base
 * Camp, has none).
 * Run after `generate-data`: pnpm tsx scripts/generate-area-numbers.ts
 */
import fs from "fs";
import path from "path";
import sharp from "sharp";
import { readData } from "game-data";
import { DATA_DIR, GAME, GAME_DATA_DIR } from "../src/lib/paths";
import { mapTextures } from "../src/lib/area-maps";
import { SECRET_AREA } from "../src/lib/area-numbers";
import type { GatheringFile } from "../src/lib/item-places";

interface QuestSpawns {
  map: string | null;
  large_monsters: { spawns?: { area: number; x: number; y: number }[] }[];
  small_monsters: { spawns?: { area: number; x: number; y: number }[] }[];
}

/** Pixels: what an area with no numeral of its own costs, against its nearest one. */
const UNNUMBERED = 45;

const MAPS = path.join(__dirname, "..", "public", "images", "area-maps");

/**
 * Numbers the matching gets wrong, by texture and stage index. The Swamp's
 * art prints its 2 between area 2 and the secret area (which has no
 * numeral), nearer the secret area, so the nearest-numeral pairing swaps them.
 */
const FIXED: Record<string, Record<number, number>> = {
  map4: { 2: 2, 10: SECRET_AREA },
};

/** The glyphs' pixels, 10 rows by their width, as the textures draw them. */
const GLYPHS: Record<string, string[]> = {
  "0": [
    ".#####.",
    "#######",
    "##...##",
    "##...##",
    "##...##",
    "##...##",
    "##...##",
    "##...##",
    "#######",
    ".#####.",
  ],
  "1": ["####", "####", "..##", "..##", "..##", "..##", "..##", "..##", "..##", "..##"],
  "2": [
    "########.",
    "#########",
    ".......##",
    ".......##",
    "#########",
    "########.",
    "##.......",
    "##.......",
    "#########",
    "#########",
  ],
  "3": [
    "########.",
    "#########",
    ".......##",
    ".......##",
    "..#######",
    "..#######",
    ".......##",
    ".......##",
    "#########",
    "########.",
  ],
  "4": [
    "##.....##",
    "##.....##",
    "##.....##",
    "##.....##",
    "#########",
    "#########",
    ".......##",
    ".......##",
    ".......##",
    ".......##",
  ],
  "5": [
    "#########",
    "#########",
    "##.......",
    "##.......",
    "########.",
    "#########",
    ".......##",
    ".......##",
    "#########",
    "########.",
  ],
  "6": [
    ".########",
    "#########",
    "##.......",
    "##.......",
    "########.",
    "#########",
    "##.....##",
    "##.....##",
    "#########",
    ".#######.",
  ],
  "7": [
    "#########",
    "#########",
    ".......##",
    ".......##",
    ".......##",
    ".......##",
    ".......##",
    ".......##",
    ".......##",
    ".......##",
  ],
  "8": [
    ".#######.",
    "#########",
    "##.....##",
    "##.....##",
    "#########",
    "#########",
    "##.....##",
    "##.....##",
    "#########",
    ".#######.",
  ],
  "9": [
    ".#######.",
    "#########",
    "##.....##",
    "##.....##",
    "#########",
    ".########",
    ".......##",
    ".......##",
    "#########",
    "########.",
  ],
};

interface Glyph {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  rows: string[];
}

/** The nearest glyph, comparing on a 9x10 grid. */
function classify(g: Glyph): string {
  const width = g.x1 - g.x0 + 1;
  const sample = (rows: string[], x: number, y: number, w: number) =>
    rows[y]![Math.min(w - 1, Math.floor(((x + 0.5) * w) / 9))] === "#";
  let best = "";
  let bestDistance = Infinity;
  for (const [digit, proto] of Object.entries(GLYPHS)) {
    let distance = 0;
    for (let y = 0; y < 10; y++)
      for (let x = 0; x < 9; x++)
        if (sample(g.rows, x, y, width) !== sample(proto, x, y, proto[0]!.length)) distance++;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = digit;
    }
  }
  return best;
}

/** The numbers printed on a texture, with their centres. */
async function readLabels(texture: string) {
  const { data, info } = await sharp(path.join(MAPS, `${texture}.png`))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = info;
  const white = (i: number) =>
    data[i * 4]! >= 250 &&
    data[i * 4 + 1]! >= 250 &&
    data[i * 4 + 2]! >= 250 &&
    data[i * 4 + 3]! >= 250;
  const seen = new Uint8Array(W * H);
  const glyphs: (Glyph & { digit: string })[] = [];
  for (let s = 0; s < W * H; s++) {
    if (seen[s] || !white(s)) continue;
    const stack = [s];
    seen[s] = 1;
    const px: number[] = [];
    while (stack.length) {
      const p = stack.pop()!;
      px.push(p);
      const x = p % W;
      const y = Math.floor(p / W);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const q = ny * W + nx;
          if (!seen[q] && white(q)) {
            seen[q] = 1;
            stack.push(q);
          }
        }
    }
    const xs = px.map((p) => p % W);
    const ys = px.map((p) => Math.floor(p / W));
    const g = {
      x0: Math.min(...xs),
      x1: Math.max(...xs),
      y0: Math.min(...ys),
      y1: Math.max(...ys),
      rows: [] as string[],
    };
    if (g.y1 - g.y0 < 8 || g.y1 - g.y0 > 11 || px.length < 10) continue;
    const set = new Set(px);
    for (let y = g.y0; y <= g.y1; y++) {
      let row = "";
      for (let x = g.x0; x <= g.x1; x++) row += set.has(y * W + x) ? "#" : ".";
      g.rows.push(row);
    }
    glyphs.push({ ...g, digit: classify(g) });
  }
  // Glyphs side by side on one row make a number.
  glyphs.sort((a, b) => a.x0 - b.x0);
  const used = new Set<number>();
  const labels: { number: number; x: number; y: number }[] = [];
  glyphs.forEach((g, i) => {
    if (used.has(i)) return;
    let text = g.digit;
    let last = g;
    glyphs.forEach((h, j) => {
      if (j <= i || used.has(j)) return;
      if (Math.abs(h.y0 - last.y0) <= 1 && h.x0 - last.x1 <= 4 && h.x0 > last.x1) {
        text += h.digit;
        used.add(j);
        last = h;
      }
    });
    labels.push({
      number: Number(text),
      x: (g.x0 + last.x1) / 2,
      y: (g.y0 + g.y1) / 2,
    });
  });
  return labels;
}

/** The assignment of areas to labels with the least total distance (n is small). */
function assign(cost: number[][]): number[] {
  const n = cost.length;
  const m = cost[0]!.length;
  // dp over subsets of labels
  const best = new Map<number, { total: number; picks: number[] }>();
  best.set(0, { total: 0, picks: [] });
  for (let i = 0; i < n; i++) {
    const next = new Map<number, { total: number; picks: number[] }>();
    for (const [mask, { total, picks }] of best) {
      for (let j = 0; j < m; j++) {
        if (mask & (1 << j)) continue;
        const key = mask | (1 << j);
        const t = total + cost[i]![j]!;
        const old = next.get(key);
        if (!old || t < old.total) next.set(key, { total: t, picks: [...picks, j] });
      }
    }
    best.clear();
    for (const [k, v] of next) best.set(k, v);
  }
  return [...best.values()].sort((a, b) => a.total - b.total)[0]!.picks;
}

async function main() {
  const gathering = readData<GatheringFile>(DATA_DIR, GAME, "gathering.json");
  const out: Record<string, number[]> = {};
  const centroids = new Map<string, Map<number, [number, number][]>>();
  const add = (texture: string, area: number, p?: [number, number]) => {
    const areas = centroids.get(texture) ?? new Map<number, [number, number][]>();
    centroids.set(texture, areas);
    const list = areas.get(area) ?? [];
    areas.set(area, list);
    if (p) list.push(p);
  };
  for (const layout of gathering.layouts) {
    if (!layout.texture) continue;
    // An area whose points are all off the art still needs a number.
    for (const { area, nodes } of layout.areas) {
      add(layout.texture, area);
      for (const node of nodes)
        for (const p of node.positions ?? []) add(layout.texture, area, p as [number, number]);
    }
  }
  // Monsters spawn in areas without gathering points too (the Arena's, the
  // Snowy Mountains' summit), so their places count as well.
  const textures = mapTextures(gathering);
  for (const file of fs.readdirSync(path.join(GAME_DATA_DIR, "quests")).sort()) {
    const { quests } = readData<{ quests: QuestSpawns[] }>(DATA_DIR, GAME, "quests", file);
    for (const quest of quests) {
      const texture = quest.map ? textures.get(quest.map) : undefined;
      if (!texture) continue;
      for (const monster of [...quest.large_monsters, ...quest.small_monsters])
        for (const { area, x, y } of monster.spawns ?? []) add(texture, area, [x, y]);
    }
  }
  for (const [texture, areas] of centroids) {
    const labels = await readLabels(texture);
    const all = [...areas.keys()].filter((a) => a > 0).sort((a, b) => a - b);
    // Only areas with points on the art can be paired with a numeral.
    const indices = all.filter((a) => areas.get(a)!.length > 0);
    const center = (a: number) => {
      const pts = areas.get(a)!;
      return [
        pts.reduce((s, p) => s + p[0], 0) / pts.length,
        pts.reduce((s, p) => s + p[1], 0) / pts.length,
      ] as const;
    };
    if (indices.length === 0) continue;
    if (labels.length === 0) {
      console.warn(`${texture}: no numbers on the art; kept as is`);
      continue;
    }
    const cost = indices.map((a) => {
      const [cx, cy] = center(a);
      const near = labels.map((l) => Math.hypot(l.x - cx, l.y - cy));
      // An area the art doesn't number matches a stand-in at a fixed distance.
      return [
        ...near,
        ...Array.from({ length: Math.max(0, indices.length - labels.length) }, () => UNNUMBERED),
      ];
    });
    const picks = assign(cost);
    const numbers: number[] = [];
    indices.forEach((a, i) => {
      const label = labels[picks[i]!];
      if (label) numbers[a] = label.number;
    });
    for (const a of all) numbers[a] ??= SECRET_AREA;
    for (const [a, n] of Object.entries(FIXED[texture] ?? {})) numbers[Number(a)] = n;
    // A gap (a stage with no points or spawns) keeps its index, as `areaNumber` does for a map without an entry.
    out[texture] = Array.from(numbers, (n, i) => n ?? i);
    const note = labels.length > all.length ? ` (${labels.length} numbers)` : "";
    console.log(`${texture}: ${all.map((a) => `${a}→${numbers[a]}`).join(" ")}${note}`);
  }
  fs.writeFileSync(
    path.join(__dirname, "..", "src", "lib", "area-numbers.json"),
    JSON.stringify(out, null, 1) + "\n",
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
