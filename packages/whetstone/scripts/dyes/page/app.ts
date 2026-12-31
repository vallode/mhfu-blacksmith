/**
 * The tuning page (docs/dyes.md): one doubtful piece at a time, dyed by each
 * split worth showing, to pick from or put right by hand. Picks stay in the
 * browser and are downloaded for `dyes apply`.
 */
import {
  COLORS,
  DYES,
  SIDE,
  TEXELS,
  toRgb,
  type Dye,
  type Palette,
  type Rgb,
  type Texture,
} from "../color.js";
import { recolor } from "../recolor.js";
import {
  BY_COLOR,
  chooseGroups,
  GROUPS,
  ownBody,
  sortPiece,
  SMOOTH,
  SMOOTHER,
  splitByColor,
  splitWith,
  type Piece,
  type Split,
} from "../split.js";
import { UV_ONE, VERTEX_BYTES, type Geometry, type PageData, type Question } from "./data.js";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}
const press = (id: string, on: boolean) => $(id).setAttribute("aria-pressed", String(on));

let data: PageData;
let binary: Uint8Array;

// ---- the pieces -----------------------------------------------------------

const pieces = new Map<string, Piece>();
function pieceOf(file: string): Piece {
  let piece = pieces.get(file);
  if (piece) return piece;
  const { palette, texels, fiveBit } = data.pieces[file];
  const rgb = Array.from({ length: COLORS }, (_, i) => {
    const color = Array.from(binary.subarray(palette + i * 4, palette + i * 4 + 3));
    return (fiveBit
      ? color.map((v) => (Math.round((v * 31) / 255) * 255) / 31)
      : color) as unknown as Rgb;
  });
  const picture = binary.subarray(texels, texels + TEXELS);
  const uses = Array<number>(COLORS).fill(0);
  for (const i of picture) uses[i]++;
  const texture: Texture = { palette: { rgb, uses } satisfies Palette, texels: picture };
  piece = sortPiece(texture);
  pieces.set(file, piece);
  return piece;
}
const sexOf = (file: string) => ({ m: "male", f: "female" })[data.pieces[file].sex];
const nameOf = (file: string) => {
  const sex = sexOf(file);
  return data.pieces[file].names[0] + (sex ? ` (${sex})` : "");
};

const splitAt = (file: string, bits: number) =>
  bits === BY_COLOR ? present(file) : splitWith(pieceOf(file), bits, data.pieces[file].body);
/** The split the disc has now. */
function present(file: string): Split {
  const { bits, mask } = data.pieces[file];
  if (!mask) return splitAt(file, bits);
  const byte = (i: number) => parseInt(mask.slice((i >> 3) * 2, (i >> 3) * 2 + 2), 16);
  return splitByColor(pieceOf(file), (i) => ((byte(i) >> (i & 7)) & 1) === 1);
}

/** How much of the piece two splits differ on. */
function apart(file: string, a: Split, b: Split, other = file) {
  const [x, y] = [pieceOf(file).texture.texels, pieceOf(other).texture.texels];
  let sum = 0;
  for (let i = 0; i < TEXELS; i++) sum += Math.abs(a.mask[x[i]] - b.mask[y[i]]);
  return sum / TEXELS;
}

interface Choice {
  split: Split;
  name: string;
}
const MAX_CHOICES = 7;
const choicesOf = new Map<string, Choice[]>();
/** The splits worth showing, the present one first, no two looking the same. */
function choices(file: string): Choice[] {
  const known = choicesOf.get(file);
  if (known) return known;
  const piece = pieceOf(file);
  const { body } = data.pieces[file];
  const out: Choice[] = [];
  const add = (split: Split, name: string) => {
    if (out.length >= MAX_CHOICES || out.some((o) => apart(file, o.split, split) < 0.04)) return;
    out.push({ split, name: out.some((o) => o.name === name) ? `${name}, again` : name });
  };
  const smoothed = (smooth: number, by = body) => splitAt(file, chooseGroups(piece, by, smooth));
  const now = present(file);
  add(now, "Now");
  for (const smooth of [SMOOTH, 0.5]) add(smoothed(smooth), "More detail");
  for (const smooth of SMOOTHER) add(smoothed(smooth), "Smoother");
  add(smoothed(SMOOTH, ownBody(piece)), "Its own main color");
  if (now.bits !== BY_COLOR) {
    const most = Math.max(5, out.length);
    const large = piece.groups
      .map(({ share }, k) => ({ share, k }))
      .filter((g) => g.share > 0.05)
      .sort((a, b) => b.share - a.share);
    for (const { k } of large) {
      if (out.length >= most) break;
      const bits = now.bits ^ (1 << k);
      if (bits) add(splitAt(file, bits), (now.bits >> k) & 1 ? "One color less" : "One color more");
    }
    const swapped = ALL_BODY & ~now.bits;
    if (swapped) add(splitAt(file, swapped), "Swapped");
  }
  add(splitAt(file, ALL_BODY), "All body");
  choicesOf.set(file, out);
  return out;
}
const ALL_BODY = (1 << GROUPS) - 1;

/** A pick taken to a look-alike, by where its body lies on the texture. */
function carry(from: string, bits: number, to: string): number {
  if (from === to || bits === BY_COLOR) return bits;
  const [a, b] = [pieceOf(from), pieceOf(to)];
  const votes = Array<number>(GROUPS).fill(0);
  for (let i = 0; i < TEXELS; i++) {
    const isBody = (bits >> a.groupOf[a.texture.texels[i]]) & 1;
    votes[b.groupOf[b.texture.texels[i]]] += isBody ? 1 : -1;
  }
  return votes.reduce((out, v, k) => (v > 0 ? out | (1 << k) : out), 0);
}

// ---- the picks, kept in the browser ---------------------------------------

type Pick = { bits: number; how: string } | { none: true };
interface Saved {
  picks: Record<string, Pick>;
  /** Look-alikes to be asked about on their own. */
  apart: string[];
  at: string;
}
const KEY = "whetstone-dye-picks-1";
let saved: Saved = { picks: {}, apart: [], at: "" };
let canSave = true;
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    canSave = false;
  }
  $("nosave").hidden = canSave;
}

let questions: Question[] = [];
let shownQuestions: Question[] = [];
let current: Question;
/** The look-alike on show. */
let seen = "";
/** A split being made by hand, until it's picked. */
let byHand: number | null = null;

const lead = (q: Question) => q.models[0];
const pickFor = (q: Question): Pick | undefined => saved.picks[lead(q)];
const questionOf = (file: string) => questions.find((q) => q.models.includes(file));
/** The pick's groups for a model, or undefined with none made. */
function pickedBits(file: string): number | undefined {
  const q = questionOf(file);
  const pick = q && pickFor(q);
  return pick && !("none" in pick) ? carry(lead(q), pick.bits, file) : undefined;
}

/** A look-alike the present split lands differently on is a question of its own. */
function partLookAlikes() {
  data.questions = data.questions.flatMap((q) => {
    const first = lead(q);
    const split = present(first);
    const alike = (file: string) =>
      split.bits !== BY_COLOR &&
      apart(first, split, splitAt(file, carry(first, split.bits, file)), file) <= 0.2;
    const others = q.models.slice(1);
    return [
      { models: [first, ...others.filter(alike)], why: q.why },
      ...others.filter((f) => !alike(f)).map((f) => ({ models: [f], why: q.why })),
    ];
  });
}
function listQuestions() {
  questions = data.questions.flatMap((q) => {
    const alone = q.models.slice(1).filter((f) => saved.apart.includes(f));
    return [
      { models: q.models.filter((f) => !alone.includes(f)), why: q.why },
      ...alone.map((f) => ({ models: [f], why: q.why })),
    ];
  });
}

/** What `dyes apply` reads: each palette entry whose group is body. */
function result() {
  const out = {
    version: 1,
    pieces: {} as Record<string, { body: string; how: string; from: string }>,
    wrong: [] as string[],
    state: saved,
  };
  for (const q of questions) {
    const pick = pickFor(q);
    if (!pick) continue;
    if ("none" in pick) {
      out.wrong.push(...q.models);
      continue;
    }
    if (pick.bits === BY_COLOR) continue; // as it already is
    for (const file of q.models) {
      if (present(file).bits === BY_COLOR) continue; // made by hand, for this one alone
      const bits = carry(lead(q), pick.bits, file);
      const bytes = new Uint8Array(COLORS / 8);
      pieceOf(file).groupOf.forEach((k, i) => {
        if ((bits >> k) & 1) bytes[i >> 3] |= 1 << (i & 7);
      });
      const body = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      out.pieces[file] = { body, how: pick.how, from: lead(q) };
    }
  }
  return out;
}

// ---- drawing --------------------------------------------------------------

/** The swatches' colors; a piece takes its own shade of them. */
const SWATCH: Record<Dye, string> = {
  Original: "",
  Red: "#b3392f",
  Orange: "#b9672a",
  Yellow: "#b8962f",
  Green: "#5d8a3a",
  Teal: "#2f8a86",
  Blue: "#3d6cb4",
  Purple: "#7a55ad",
  Pink: "#b8557f",
  White: "#dcdad3",
  Black: "#2c2b30",
};
const PINK = [235, 70, 190];
const dyes = { body: DYES.indexOf("Blue"), trim: 0 };
const isWeapon = (file: string) => data.pieces[file].slot === "weapon";
/** A weapon is only dyed on its trim: in the trim's dye, or the body's while the trim has none. */
const dyesOn = (file: string) =>
  isWeapon(file) ? { body: 0, trim: dyes.trim || dyes.body } : dyes;
let showSplit = false;
let wholeOutfit = false;
let yaw = 0.5;
let pitch = 0.12;
let zoom = 1;

function colorsOf(file: string, split: Split | null): readonly Rgb[] {
  const { palette } = pieceOf(file).texture;
  if (!split) return palette.rgb;
  if (showSplit)
    return palette.rgb.map(
      (c, i) => c.map((v, k) => v + (PINK[k] - v) * 0.55 * split.mask[i]) as unknown as Rgb,
    );
  // The game's splits are a bit a color.
  return recolor(palette, (i) => split.mask[i] >= 0.5, dyesOn(file), data.ramps, isWeapon(file));
}

const VERTEX_SHADER = `
attribute vec3 position; attribute vec2 uv; attribute vec3 normal;
uniform vec3 center; uniform vec4 turn; uniform vec2 scale;
varying vec2 at; varying vec3 facing;
vec3 turned(vec3 a) {
  a = vec3(a.x * turn.x + a.z * turn.y, a.y, a.z * turn.x - a.x * turn.y);
  return vec3(a.x, a.y * turn.z - a.z * turn.w, a.y * turn.w + a.z * turn.z);
}
void main() {
  vec3 p = turned(position - center) * scale.x;
  at = uv / ${UV_ONE}.0;
  facing = turned(normal);
  gl_Position = vec4(p.x / scale.y, p.y, -p.z * .5, 1.);
}`;
const FRAGMENT_SHADER = `
precision mediump float;
varying vec2 at; varying vec3 facing;
uniform sampler2D picture; uniform vec4 plain;
void main() {
  vec4 c = plain.a > 0. ? plain : texture2D(picture, at);
  if (c.a < .3) discard;
  vec3 n = normalize(facing);
  if (!gl_FrontFacing) n = -n;
  float light = .72 + .38 * max(0., dot(n, normalize(vec3(-.35, .6, .75))));
  gl_FragColor = vec4(c.rgb * light, 1.);
}`;
const ATTRIBUTES = ["position", "uv", "normal"] as const;
const UNIFORMS = ["center", "turn", "scale", "picture", "plain"] as const;
const SKIN_COLOR = [0.62, 0.5, 0.42, 1] as const;

/** One canvas draws every tile, as browsers allow few WebGL contexts. */
const stage = document.createElement("canvas");
const gl = stage.getContext("webgl", { preserveDrawingBuffer: true })!;
const uniform = {} as Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

function startGl() {
  const program = gl.createProgram()!;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX_SHADER],
    [gl.FRAGMENT_SHADER, FRAGMENT_SHADER],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(shader) ?? "a shader didn't compile");
    gl.attachShader(program, shader);
  }
  ATTRIBUTES.forEach((name, i) => gl.bindAttribLocation(program, i, name));
  gl.linkProgram(program);
  gl.useProgram(program);
  for (const name of UNIFORMS) uniform[name] = gl.getUniformLocation(program, name);
  gl.enable(gl.DEPTH_TEST);
}

interface Mesh {
  vertices: WebGLBuffer;
  indices: WebGLBuffer;
  low: number[];
  high: number[];
}
const meshes = new Map<number, Mesh>();
function meshOf(g: Geometry): Mesh {
  let mesh = meshes.get(g.vertices);
  if (mesh) return mesh;
  const bytes = binary.slice(g.vertices, g.vertices + g.vertexCount * VERTEX_BYTES);
  const [vertices, indices] = [gl.createBuffer()!, gl.createBuffer()!];
  gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
  gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
  const triangles = binary.slice(g.indices, g.indices + (g.own + g.skin) * 2);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, triangles, gl.STATIC_DRAW);
  const shorts = new Int16Array(bytes.buffer);
  const along = (k: number) =>
    Array.from({ length: g.vertexCount }, (_, i) => shorts[(i * VERTEX_BYTES) / 2 + k]);
  const axes = [0, 1, 2].map(along);
  mesh = {
    vertices,
    indices,
    low: axes.map((v) => Math.min(...v)),
    high: axes.map((v) => Math.max(...v)),
  };
  meshes.set(g.vertices, mesh);
  return mesh;
}

const textures = new Map<string, WebGLTexture>();
function useTexture(file: string, split: Split | null, key: string) {
  const known = textures.get(key);
  gl.bindTexture(gl.TEXTURE_2D, known ?? gl.createTexture());
  if (known) return;
  textures.set(key, gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture);
  const colors = colorsOf(file, split);
  const { palette } = data.pieces[file];
  const out = new Uint8Array(TEXELS * 4);
  pieceOf(file).texture.texels.forEach((i, at) =>
    out.set([...colors[i], binary[palette + i * 4 + 3]], at * 4),
  );
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, SIDE, SIDE, 0, gl.RGBA, gl.UNSIGNED_BYTE, out);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
}
function clearTextures() {
  for (const t of textures.values()) gl.deleteTexture(t);
  textures.clear();
}

interface Tile {
  canvas: HTMLCanvasElement;
  /** Null for the piece undyed. */
  split: Split | null;
}
let tiles: Tile[] = [];

function drawTile({ canvas, split }: Tile) {
  const { width, height } = canvas;
  if (stage.width !== width || stage.height !== height) Object.assign(stage, { width, height });
  gl.viewport(0, 0, width, height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  const worn = wholeOutfit ? (data.outfits[seen] ?? data.outfits[lead(current)] ?? []) : [];
  const drawn = [...new Set([seen, ...worn])].flatMap((file) => {
    const { geometry } = data.pieces[file];
    return geometry ? [{ file, geometry, mesh: meshOf(geometry) }] : [];
  });
  const axis = (k: number) =>
    [
      Math.min(...drawn.map((d) => d.mesh.low[k])),
      Math.max(...drawn.map((d) => d.mesh.high[k])),
    ] as const;
  const [x, y, z] = [axis(0), axis(1), axis(2)];
  const wide = Math.hypot(x[1] - x[0], z[1] - z[0]) / 2;
  const tall = (y[1] - y[0]) / 2 + wide * 0.12;
  const aspect = width / height;
  const middle = ([low, high]: readonly [number, number]) => (low + high) / 2;
  gl.uniform3f(uniform.center, middle(x), middle(y), middle(z));
  gl.uniform4f(uniform.turn, Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch));
  gl.uniform2f(uniform.scale, (0.92 * zoom) / Math.max(tall, wide / aspect), aspect);

  const face = data.faces[data.pieces[seen].sex]; // none with a weapon
  const helmet = drawn.find((d) => d.file.includes("/hair/"));
  const hidden = helmet && face?.hiddenBy.includes(Number(helmet.file.slice(-3)));
  const all: { file: string; geometry: Geometry; mesh: Mesh }[] = [...drawn];
  if (wholeOutfit && face?.geometry && !hidden)
    all.push({ file: "", geometry: face.geometry, mesh: meshOf(face.geometry) });

  for (const { file, geometry, mesh } of all) {
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vertices);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indices);
    ATTRIBUTES.forEach((_, i) => gl.enableVertexAttribArray(i));
    gl.vertexAttribPointer(0, 3, gl.SHORT, false, VERTEX_BYTES, 0);
    gl.vertexAttribPointer(1, 2, gl.SHORT, false, VERTEX_BYTES, 8);
    gl.vertexAttribPointer(2, 3, gl.BYTE, true, VERTEX_BYTES, 12);
    if (geometry.own) {
      const bits = pickedBits(file);
      const its =
        split && (file === seen ? split : bits === undefined ? present(file) : splitAt(file, bits));
      useTexture(file, its, [file, its?.bits, showSplit, dyes.body, dyes.trim].join());
      gl.uniform4f(uniform.plain, 0, 0, 0, 0);
      gl.drawElements(gl.TRIANGLES, geometry.own, gl.UNSIGNED_SHORT, 0);
    }
    if (geometry.skin) {
      gl.uniform4f(uniform.plain, ...SKIN_COLOR);
      gl.drawElements(gl.TRIANGLES, geometry.skin, gl.UNSIGNED_SHORT, geometry.own * 2);
    }
  }
  const to = canvas.getContext("2d")!;
  to.clearRect(0, 0, width, height);
  to.drawImage(stage, 0, 0);
}

let drawing = false;
function draw() {
  if (drawing) return;
  drawing = true;
  requestAnimationFrame(() => {
    drawing = false;
    const sharp = Math.min(2, devicePixelRatio || 1);
    for (const tile of tiles) {
      const box = tile.canvas.getBoundingClientRect();
      const width = Math.max(1, Math.round(box.width * sharp));
      const height = Math.max(1, Math.round(box.height * sharp));
      if (tile.canvas.width !== width || tile.canvas.height !== height)
        Object.assign(tile.canvas, { width, height });
      drawTile(tile);
    }
  });
}

/** Dragging turns every tile; a drag isn't a pick. */
function letTurn(canvas: HTMLCanvasElement) {
  let from: { x: number; y: number } | null = null;
  let moved = 0;
  canvas.addEventListener("pointerdown", (e) => {
    from = { x: e.clientX, y: e.clientY };
    moved = 0;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!from) return;
    const [dx, dy] = [e.clientX - from.x, e.clientY - from.y];
    moved += Math.abs(dx) + Math.abs(dy);
    from = { x: e.clientX, y: e.clientY };
    yaw += dx * 0.011;
    pitch = Math.max(-1.4, Math.min(1.4, pitch + dy * 0.008));
    draw();
  });
  const stop = () => (from = null);
  canvas.addEventListener("pointerup", stop);
  canvas.addEventListener("pointercancel", stop);
  canvas.addEventListener("click", (e) => {
    if (moved > 6) {
      e.stopPropagation();
      e.preventDefault();
    }
    moved = 0;
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoom = Math.max(0.6, Math.min(4, zoom * Math.exp(-e.deltaY * 0.004)));
      draw();
    },
    { passive: false },
  );
}

// ---- the question ---------------------------------------------------------

let shown: Choice[] = [];

function render() {
  const file = lead(current);
  const pick = pickFor(current);
  const piece = data.pieces[seen];
  clearTextures();
  saved.at = file;
  $("name").textContent = piece.names[0];
  const others = piece.names.slice(1);
  const more = others.length > 4 ? ` and ${others.length - 4} more` : "";
  $("sub").textContent =
    `${[sexOf(seen), piece.slot]
      .filter(Boolean)
      .join(" ")
      .replace(/^./, (c) => c.toUpperCase())}. ` +
    `Here because: ${current.why.join(", ")}.` +
    (others.length ? ` Same model: ${others.slice(0, 4).join(", ")}${more}.` : "");
  renderLookAlikes();

  const picked = pickedBits(seen);
  shown = [];
  for (const { split, name } of choices(file)) {
    const bits = carry(file, split.bits, seen);
    if (!shown.some((s) => s.split.bits === bits))
      shown.push({ split: seen === file ? split : splitAt(seen, bits), name });
  }
  for (const bits of [picked, byHand])
    if (bits !== undefined && bits !== null && !shown.some((s) => s.split.bits === bits))
      shown.push({ split: splitAt(seen, bits), name: "Yours" });

  const grid = $("grid");
  grid.replaceChildren();
  tiles = [];
  addTile(null, "Original", 0, false);
  shown.forEach(({ split, name }, i) => addTile(split, name, i + 1, split.bits === picked));

  renderHand();
  press("none", !!pick && "none" in pick);
  const at = shownQuestions.indexOf(current);
  $("pos").textContent = at < 0 ? "" : `${at + 1} of ${shownQuestions.length}`;
  $<HTMLButtonElement>("prev").disabled = at <= 0;
  $<HTMLButtonElement>("next").disabled = at === shownQuestions.length - 1;
  const decided = questions.filter(pickFor).length;
  Object.assign($("prog"), { max: questions.length, value: decided });
  $("progt").textContent = `${decided} of ${questions.length} decided`;
  save();
  draw();
}

function addTile(split: Split | null, name: string, key: number, on: boolean) {
  const tile = el(split ? "button" : "div", "tile");
  const canvas = el("canvas");
  letTurn(canvas);
  const caption = el("span", "cap");
  if (key) caption.append(el("kbd", "", String(key)));
  caption.append(el("span", "", name));
  if (on) caption.append(el("span", "on", "Picked"));
  if (split) {
    tile.setAttribute("aria-pressed", String(on));
    tile.setAttribute("aria-label", `Pick ${name}`);
    tile.onclick = () => choose(split.bits, name);
  }
  tile.append(canvas, caption);
  $("grid").append(tile);
  tiles.push({ canvas, split });
}

function renderLookAlikes() {
  const also = $("also");
  also.replaceChildren();
  also.hidden = current.models.length < 2;
  if (also.hidden) return;
  const count = current.models.length;
  also.append(el("p", "", `Your pick goes to these ${count} look-alikes. Select one to check it.`));
  const row = el("div", "chips");
  for (const file of current.models) {
    const chip = el("button", "chip", nameOf(file));
    chip.setAttribute("aria-pressed", String(file === seen));
    chip.onclick = () => {
      seen = file;
      byHand = null;
      render();
    };
    row.append(chip);
  }
  also.append(row);
  if (seen === lead(current)) return;
  const alone = el("button", "", "Judge this one separately");
  alone.onclick = () => {
    const file = seen;
    saved.apart.push(file);
    listQuestions();
    filter(false);
    go(questionOf(file)!);
  };
  also.append(alone);
}

/** The groups a split by hand starts from. */
function handBits(): number {
  const bits = byHand ?? pickedBits(seen) ?? shown[0].split.bits;
  // One made color by color has no groups: start from the usual split.
  return bits === BY_COLOR ? chooseGroups(pieceOf(seen), data.pieces[seen].body, SMOOTH) : bits;
}

function renderHand() {
  const { groups, groupOf, texture } = pieceOf(seen);
  const bits = handBits();
  const box = $("groups");
  box.replaceChildren();
  const listed = groups
    .map((g, k) => ({ ...g, k }))
    .filter((g) => g.share > 0.002)
    .sort((a, b) => b.share - a.share);
  for (const { L, chroma, hue, share, k } of listed) {
    const on = ((bits >> k) & 1) === 1;
    const group = el("button", "group");
    const swatch = el("i");
    const angle = (hue * Math.PI) / 180;
    const rgb = toRgb([L, chroma * Math.cos(angle), chroma * Math.sin(angle)]);
    swatch.style.background = `rgb(${rgb.map(Math.round).join()})`;
    const percent = `${Math.max(1, Math.round(share * 100))}%`;
    group.append(swatch, el("span", "", on ? "Body" : "Trim"), el("small", "", percent));
    group.setAttribute("aria-pressed", String(on));
    group.onclick = () => flip(k);
    box.append(group);
  }
  const flat = $<HTMLCanvasElement>("flat").getContext("2d")!;
  const picture = flat.createImageData(SIDE, SIDE);
  texture.texels.forEach((i, at) => {
    const on = (bits >> groupOf[i]) & 1;
    const color = texture.palette.rgb[i];
    picture.data.set([...color.map((v, k) => (on ? v + (PINK[k] - v) * 0.55 : v)), 255], at * 4);
  });
  flat.putImageData(picture, 0, 0);
  $<HTMLButtonElement>("usehand").disabled = byHand === null;
}
function flip(group: number) {
  byHand = handBits() ^ (1 << group);
  render();
}

function choose(bits: number, how: string) {
  const file = lead(current);
  saved.picks[file] = { bits: carry(seen, bits, file), how };
  byHand = null;
  advance();
}
let timer = 0;
/** Shows the pick for a moment, then the next question left. */
function advance() {
  const was = current;
  render();
  clearTimeout(timer);
  if (!$<HTMLInputElement>("auto").checked) return;
  timer = window.setTimeout(() => {
    if (current !== was) return;
    const after = shownQuestions.slice(shownQuestions.indexOf(current) + 1);
    const next = [...after, ...shownQuestions].find((q) => !pickFor(q));
    if (next) go(next);
    else $("progt").textContent += ", nothing left in this list";
  }, 450);
}
function go(q: Question) {
  clearTimeout(timer);
  current = q;
  seen = lead(q);
  byHand = null;
  render();
}
function step(by: number) {
  const q = shownQuestions[shownQuestions.indexOf(current) + by];
  if (q) go(q);
}

function filter(jump = true) {
  const what = $<HTMLSelectElement>("fwhat").value;
  const slot = $<HTMLSelectElement>("fslot").value;
  const matches = (q: Question) => {
    const pick = pickFor(q);
    if (what === "all") return true;
    if (what === "todo") return !pick || (q === current && !jump);
    if (what === "done") return !!pick;
    if (what === "none") return !!pick && "none" in pick;
    return q.why.includes(what);
  };
  shownQuestions = questions.filter(
    (q) => (!slot || data.pieces[lead(q)].slot === slot) && matches(q),
  );
  $("empty").hidden = shownQuestions.length > 0;
  $("ask").hidden = !shownQuestions.length;
  if (!jump || !shownQuestions.length) return;
  const here = shownQuestions.includes(current) ? current : undefined;
  go(here ?? shownQuestions.find((q) => !pickFor(q)) ?? shownQuestions[0]);
}

// ---- the page -------------------------------------------------------------

/** Dyes to choose from for a side; returns what redraws them. */
function swatches(side: "body" | "trim") {
  const row = $(side);
  const paint = () => {
    row.replaceChildren();
    DYES.forEach((dye, i) => {
      const button = el("button", "sw");
      button.title = dye;
      button.setAttribute("aria-label", dye);
      button.setAttribute("aria-pressed", String(dyes[side] === i));
      const color = el("i", SWATCH[dye] ? "" : "orig");
      color.style.background = SWATCH[dye];
      button.append(color);
      button.onclick = () => wear(i);
      row.append(button);
    });
  };
  const wear = (i: number) => {
    dyes[side] = i;
    showSplit = false;
    press("split", false);
    paint();
    clearTextures();
    draw();
  };
  paint();
  return () => wear((dyes[side] + 1) % DYES.length);
}

function listen() {
  const nextBody = swatches("body");
  const nextTrim = swatches("trim");
  const noneRight = () => {
    const pick = pickFor(current);
    if (pick && "none" in pick) {
      delete saved.picks[lead(current)];
      render();
    } else {
      saved.picks[lead(current)] = { none: true };
      advance();
    }
  };
  const toggleSplit = () => {
    showSplit = !showSplit;
    press("split", showSplit);
    clearTextures();
    draw();
  };
  const toggleOutfit = () => {
    wholeOutfit = !wholeOutfit;
    press("outfit", wholeOutfit);
    draw();
  };
  $("prev").onclick = () => step(-1);
  $("next").onclick = () => step(1);
  $("none").onclick = noneRight;
  $("clear").onclick = () => {
    delete saved.picks[lead(current)];
    byHand = null;
    render();
  };
  $("split").onclick = toggleSplit;
  $("outfit").onclick = toggleOutfit;
  $("usehand").onclick = () => byHand !== null && choose(byHand, "By hand");
  $("flat").onclick = (e) => {
    const box = $("flat").getBoundingClientRect();
    const at = (v: number, size: number) =>
      Math.max(0, Math.min(SIDE - 1, Math.floor((v / size) * SIDE)));
    const x = at(e.clientX - box.left, box.width);
    const y = at(e.clientY - box.top, box.height);
    const { groupOf, texture } = pieceOf(seen);
    flip(groupOf[texture.texels[y * SIDE + x]]);
  };
  $("fwhat").onchange = () => filter();
  $("fslot").onchange = () => filter();
  $("down").onclick = () => {
    const link = el("a");
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(result())], { type: "application/json" }),
    );
    link.download = "dye-picks.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  };
  const upload = $<HTMLInputElement>("up");
  upload.onchange = async () => {
    try {
      const { state } = JSON.parse(await upload.files![0].text()) as { state?: Saved };
      if (!state?.picks) throw new Error("no picks");
      saved = state;
      $("msg").textContent = "";
      listQuestions();
      filter();
    } catch {
      $("msg").textContent = "That file isn't a picks file from this page.";
    }
    upload.value = "";
  };
  const keys: Record<string, () => void> = {
    arrowright: () => step(1),
    arrowleft: () => step(-1),
    0: noneRight,
    s: toggleSplit,
    o: toggleOutfit,
    b: nextBody,
    t: nextTrim,
  };
  addEventListener("keydown", (e) => {
    const typing = e.target instanceof Element && /SELECT|INPUT/.test(e.target.tagName);
    if (e.metaKey || e.ctrlKey || e.altKey || typing || !shownQuestions.length) return;
    const key = e.key.toLowerCase();
    const choice = /^[1-9]$/.test(key) ? shown[Number(key) - 1] : undefined;
    if (choice) choose(choice.split.bits, choice.name);
    else if (keys[key]) keys[key]();
    else return;
    e.preventDefault();
  });
  addEventListener("resize", draw);
}

async function main() {
  try {
    const packed = Uint8Array.from(atob($("data").textContent!.trim()), (c) => c.charCodeAt(0));
    const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    const length = new DataView(bytes.buffer).getUint32(0, true);
    data = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length))) as PageData;
    binary = bytes.slice(4 + length);
    startGl();
  } catch (e) {
    $("load").textContent =
      `The page couldn't start: ${e instanceof Error ? e.message : String(e)}`;
    return;
  }
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "null") as Saved | null;
    if (kept?.picks) saved = kept;
  } catch {
    canSave = false;
  }
  partLookAlikes();
  listQuestions();
  $("load").hidden = true;
  $("app").hidden = false;
  listen();
  current = questions.find((q) => lead(q) === saved.at) ?? questions[0];
  filter();
}
// For checking the page from a script.
Object.assign(window, { dyeTuning: { choices, carry, result, all: () => questions } });
void main();
