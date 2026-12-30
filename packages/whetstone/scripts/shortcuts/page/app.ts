/**
 * The shortcut viewer: an area as the game draws it, with a mouth carved by the
 * code that carves the disc's (`carve`), so what shows here is what goes in.
 * Walking uses the carved collision and the exit's own circle.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { readPac } from "mhfu-extract/src/models/pac.js";
import { readPmo, type MeshBlend } from "mhfu-extract/src/models/pmo.js";
import { readTmh } from "mhfu-extract/src/models/tmh.js";
import {
  ARRIVAL_DEPTH,
  carve,
  ZONE_DEPTH,
  ZONE_RADIUS,
} from "../../../src/patches/shortcut-ends.js";
import { readHits } from "../../../src/patches/stage-hits.js";
import { mouthAxes, type Mouth } from "../../../src/patches/stage-mouth.js";
import type { Option } from "../options.js";
import type { PageData } from "./data.js";

type Triple = [number, number, number];
type Side = 0 | 1;
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const data = JSON.parse(el("data").textContent) as PageData;

async function unpack(text: string): Promise<Buffer> {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return Buffer.from(await new Response(stream).arrayBuffer());
}
const packs = await Promise.all(data.packs.map(unpack));

/** The air of each pack's area, by eye from the game's own pictures. */
const AIR = [
  { color: 0x98979a, near: -500, far: 5200, gain: 1.35 },
  { color: 0x1d2b2b, near: 900, far: 9000, gain: 1.5 },
  { color: 0x27364a, near: 900, far: 12000, gain: 1.25 },
  { color: 0x141d2b, near: 900, far: 9000, gain: 1.5 },
] as const;
const HUNTER = { height: 175, radius: 45, run: 450 };

THREE.ColorManagement.enabled = false;
const canvas = el<HTMLCanvasElement>("view");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
const camera = new THREE.PerspectiveCamera(48, 1, 10, 40000);
const controls = new OrbitControls(camera, canvas);

// What's chosen.
let side: Side = 0;
let night = false;
let option = 0;
let all = false;
let walking = false;
const shows = { collision: false, exit: false, hunter: true, mist: true };
/** The options as they're being changed. */
const drafts = structuredClone(data.options);
const packOf = () => (night ? 2 : 0) + side;
const mouthOf = (o: number, k: Side = side): Mouth => ({
  ...data.ends[k].mouth,
  ...drafts[o]!.ends[k],
});

const textures = new Map<number, THREE.Texture[]>();
function texturesOf(pack: number): THREE.Texture[] {
  let own = textures.get(pack);
  if (!own) {
    own = readTmh(readPac(packs[pack]!)[1]!.data).map(({ width, height, rgba }) => {
      const t = new THREE.DataTexture(new Uint8Array(rgba), width, height);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.magFilter = THREE.LinearFilter;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.generateMipmaps = true;
      t.needsUpdate = true;
      return t;
    });
    textures.set(pack, own);
  }
  return own;
}

interface Wall {
  a: [number, number];
  b: [number, number];
  normal: [number, number];
}
interface Stage {
  scene: THREE.Scene;
  solid: THREE.Group;
  walls: Wall[];
  floor: Triple[][];
  collision: THREE.Object3D;
  exit: THREE.Object3D;
  hunter: THREE.Object3D;
  free: number;
  problem: string | null;
}

function modelOf(file: Buffer, pack: number): THREE.Group {
  const group = new THREE.Group();
  const pmo = readPmo(file);
  pmo.meshes.forEach((mesh, m) =>
    mesh.primitives.forEach((primitive, g) => {
      const { vertices, triangles } = primitive.geometry;
      const geometry = new THREE.BufferGeometry();
      const put = (name: string, size: number, of: (v: (typeof vertices)[number]) => number[]) =>
        geometry.setAttribute(name, new THREE.Float32BufferAttribute(vertices.flatMap(of), size));
      put("position", 3, (v) => v.position.map((p, k) => p * pmo.scale[k]));
      put("uv", 2, (v) => (v.uv ?? [0, 0]).map((t, k) => t * mesh.uvScale[k]));
      put("color", 4, (v) => v.color ?? [1, 1, 1, 1]);
      geometry.setIndex(triangles.flat());
      const texture = texturesOf(pack)[pmo.materials[primitive.materialIndex]?.textureIndex ?? -1];
      const blend: MeshBlend = mesh.blend ?? "opaque";
      const material = new THREE.MeshBasicMaterial({
        map: texture ?? null,
        vertexColors: true,
        color: new THREE.Color().setScalar(AIR[pack].gain),
        transparent: blend !== "opaque",
        depthWrite: blend !== "add" && blend !== "revsub",
        alphaTest: blend === "opaque" ? 0.5 : 0.1,
        blending: blend === "add" ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      const made = new THREE.Mesh(geometry, material);
      made.userData = { mesh: m, group: g };
      // Nearly every mesh of a stage is a blended one: the game draws them in the file's order.
      made.renderOrder = m + g / 100;
      group.add(made);
    }),
  );
  return group;
}

function hunterModel(): THREE.Group {
  const group = new THREE.Group();
  const cloth = new THREE.MeshBasicMaterial({ color: 0xb8462e });
  const skin = new THREE.MeshBasicMaterial({ color: 0xe0b48c });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(30, HUNTER.height - 100, 4, 12), cloth);
  body.position.y = (HUNTER.height - 40) / 2;
  const head = new THREE.Mesh(new THREE.SphereGeometry(19, 16, 12), skin);
  head.position.y = HUNTER.height - 19;
  const sword = new THREE.Mesh(new THREE.BoxGeometry(12, 150, 10), skin);
  sword.position.set(0, 100, -36);
  sword.rotation.z = 0.5;
  group.add(body, head, sword);
  return group;
}

/** The stage with an option's mouth, or as the game has it when that can't be cut. */
function makeStage(o: number): Stage {
  const pack = packOf();
  const mouth = mouthOf(o);
  const { world } = mouthAxes(mouth);
  let file = packs[pack]!;
  let [free, problem] = [0, null as string | null];
  try {
    const made = carve(file, mouth);
    if (typeof made === "string") problem = made;
    else {
      ({ free } = made);
      file = made.pack;
      if (free < 0) problem = `too big by ${-free} bytes`;
    }
  } catch (error) {
    problem = (error as Error).message;
  }
  const entries = readPac(file).map((e) => e.data);
  const [air, scene, solid] = [AIR[pack], new THREE.Scene(), new THREE.Group()];
  scene.background = new THREE.Color(air.color);
  scene.fog = new THREE.Fog(air.color, air.near, air.far);
  solid.add(modelOf(entries[0]!, pack));
  if (entries[2]?.length) solid.add(modelOf(entries[2], pack));

  const [wallHits, floorHits] = readPac(entries[5]!).map((e) => readHits(e.data).triangles);
  const points = (t: Buffer): Triple[] =>
    [0, 1, 2].map((c) => [0, 4, 8].map((at) => t.readFloatLE(4 + c * 12 + at)) as Triple);
  const walls: Wall[] = [];
  const drawn: number[] = [];
  for (const t of wallHits) {
    const p = points(t);
    drawn.push(...p.flat());
    const ends = p.filter(
      (q, k) => p.findIndex((r) => Math.hypot(r[0] - q[0], r[2] - q[2]) < 0.5) === k,
    );
    if (ends.length !== 2) continue;
    walls.push({
      a: [ends[0][0], ends[0][2]],
      b: [ends[1][0], ends[1][2]],
      normal: [t.readFloatLE(0x28), t.readFloatLE(0x30)],
    });
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute("position", new THREE.Float32BufferAttribute(drawn, 3));
  const collision = new THREE.Mesh(
    shape,
    new THREE.MeshBasicMaterial({
      color: 0xff5533,
      transparent: true,
      opacity: 0.3,
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
    }),
  );
  collision.renderOrder = 100;

  const { ground } = data.ends[side];
  const place = (o3: THREE.Object3D, s: number, y: number, d: number) => {
    const [x, , z] = world([s, 0, d]);
    o3.position.set(x, y, z);
    return o3;
  };
  const exit = new THREE.Group();
  const ring = (radius: number, height: number, color: number) =>
    new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, height, 40, 1, true),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.35,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false,
      }),
    );
  exit.add(
    place(ring(ZONE_RADIUS, 300, 0x44ccff), 0, ground + 130, ZONE_DEPTH),
    place(ring(HUNTER.radius, 200, 0x66ff77), 0, ground + 100, ARRIVAL_DEPTH),
  );
  const hunter = place(
    hunterModel(),
    330,
    floorAt(floorHits.map(points), ...groundOf(world([330, 0, -330])), 0),
    -330,
  );
  hunter.rotation.y = Math.atan2(mouth.into[0], mouth.into[1]);
  exit.traverse((o3) => (o3.renderOrder = 101));
  scene.add(solid, collision, exit, hunter);
  return {
    scene,
    solid,
    walls,
    floor: floorHits.map(points),
    collision,
    exit,
    hunter,
    free,
    problem,
  };
}

const groundOf = ([x, , z]: Triple): [number, number] => [x, z];

/** The highest floor at a place a hunter at `y` could stand on. */
function floorAt(floor: Triple[][], x: number, z: number, y: number): number {
  let best = -Infinity;
  for (const [a, b, c] of floor) {
    const area = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
    if (Math.abs(area) < 1) continue;
    const u = ((x - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (z - a[2])) / area;
    const v = ((b[0] - a[0]) * (z - a[2]) - (x - a[0]) * (b[2] - a[2])) / area;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const at = a[1] + (b[1] - a[1]) * u + (c[1] - a[1]) * v;
    if (at < y + 120 && at > best) best = at;
  }
  return Number.isFinite(best) ? best : y;
}

const stages = new Map<string, Stage>();
const keyOf = (o: number) => JSON.stringify([packOf(), mouthOf(o)]);
function stageOf(o: number): Stage {
  const key = keyOf(o);
  let stage = stages.get(key);
  if (!stage) {
    stage = makeStage(o);
    stages.set(key, stage);
    // Enough for every option at both ends; a slider's steps go first.
    for (const [old, { scene }] of stages) {
      if (stages.size <= 40) break;
      scene.traverse((o3) => {
        if (o3 instanceof THREE.Mesh) (o3.geometry as THREE.BufferGeometry).dispose();
      });
      stages.delete(old);
    }
  }
  return stage;
}

const VIEWS: Record<string, { eye: Triple; at: Triple }> = {
  Approach: { eye: [-300, 260, -1250], at: [0, 170, 0] },
  "Close up": { eye: [170, 190, -560], at: [0, 150, 120] },
  "From the side": { eye: [-900, 220, -480], at: [0, 160, 0] },
  "Looking out": { eye: [0, 150, 230], at: [0, 140, -900] },
  "From above": { eye: [-1300, 1500, -2300], at: [0, 0, -200] },
};
let view = "Approach";
function look(name = view) {
  view = name;
  const { world } = mouthAxes(all ? data.ends[side].mouth : mouthOf(option));
  camera.position.set(...world(VIEWS[name].eye));
  controls.target.set(...world(VIEWS[name].at));
  camera.position.y -= data.ends[side].mouth.y;
  controls.update();
}

// Walking.
const walker = { x: 0, y: 0, z: 0, facing: 0, turn: 0, tilt: 0.12 };
const keys = new Set<string>();
function arrive(depth: number) {
  const mouth = mouthOf(option);
  const [x, , z] = mouthAxes(mouth).world([0, 0, depth]);
  const out = Math.atan2(-mouth.into[0], -mouth.into[1]);
  Object.assign(walker, { x, z, y: data.ends[side].ground, facing: out, turn: out });
}
function walk(seconds: number) {
  const stage = stageOf(option);
  const held = (...names: string[]) => (names.some((n) => keys.has(n)) ? 1 : 0);
  const ahead = held("KeyW", "ArrowUp") - held("KeyS", "ArrowDown");
  const right = held("KeyD") - held("KeyA");
  walker.turn += (held("ArrowLeft") - held("ArrowRight")) * seconds * 2.2;
  if (ahead || right) {
    walker.facing = walker.turn - Math.atan2(right, ahead);
    const speed = HUNTER.run * (keys.has("ShiftLeft") ? 1.6 : 1) * seconds;
    walker.x += Math.sin(walker.facing) * speed;
    walker.z += Math.cos(walker.facing) * speed;
    if (right && !ahead) walker.turn -= right * seconds * 0.7;
  }
  for (const { a, b, normal } of stage.walls) {
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
    const t = ((walker.x - a[0]) * dx + (walker.z - a[1]) * dz) / (dx * dx + dz * dz);
    if (t < 0 || t > 1) continue;
    const away = (walker.x - a[0]) * normal[0] + (walker.z - a[1]) * normal[1];
    if (away < HUNTER.radius && away > -HUNTER.radius) {
      walker.x += normal[0] * (HUNTER.radius - away);
      walker.z += normal[1] * (HUNTER.radius - away);
    }
  }
  walker.y = floorAt(stage.floor, walker.x, walker.z, walker.y);
  const [zx, , zz] = mouthAxes(mouthOf(option)).world([0, 0, ZONE_DEPTH]);
  if (Math.hypot(walker.x - zx, walker.z - zz) < ZONE_RADIUS) {
    side = side ? 0 : 1;
    arrive(ARRIVAL_DEPTH);
    refresh();
    return;
  }
  stage.hunter.position.set(walker.x, walker.y, walker.z);
  stage.hunter.rotation.y = walker.facing;
  const back = 430 * Math.cos(walker.tilt);
  camera.position.set(
    walker.x - Math.sin(walker.turn) * back,
    walker.y + 140 + 430 * Math.sin(walker.tilt),
    walker.z - Math.cos(walker.turn) * back,
  );
  camera.lookAt(walker.x, walker.y + 150, walker.z);
}

// The panel.
const button = (text: string, act: (e: MouseEvent) => void, pressed?: boolean) => {
  const b = document.createElement("button");
  b.textContent = text;
  if (pressed !== undefined) b.setAttribute("aria-pressed", String(pressed));
  b.onclick = act;
  return b;
};
type Range = "half" | "height" | "lip" | "ragged";
const RANGES: [Range, string, number, number, number, number][] = [
  ["half", "Half width", 100, 270, 5, 230],
  ["height", "Height", 160, 800, 10, 330],
  ["lip", "Lip", 0, 2.5, 0.1, 1],
  ["ragged", "Unevenness", 0, 4, 0.1, 1],
];
/** Changes this end of the option, from what the draft was as a drag began. */
function change(to: Partial<Mouth>) {
  Object.assign(drafts[option].ends[side], to);
  refresh(false);
}
function slider(
  name: string,
  low: number,
  high: number,
  step: number,
  now: number,
  set: (v: number) => void,
) {
  const label = document.createElement("label");
  label.className = "slide";
  const input = Object.assign(document.createElement("input"), { type: "range" });
  Object.assign(input, { min: String(low), max: String(high), step: String(step) });
  input.value = String(now);
  const out = document.createElement("output");
  const show = () => (out.value = String(Math.round(Number(input.value) * 10) / 10));
  show();
  input.oninput = () => {
    show();
    set(Number(input.value));
  };
  label.append(name, input, out);
  return label;
}
function sliders() {
  const mouth = mouthOf(option);
  // Where and which way, from all three sliders at once: each would undo the others.
  const { world } = mouthAxes(mouth);
  const moved = { along: 0, depth: 0, turn: 0 };
  const move = (to: Partial<typeof moved>) => {
    Object.assign(moved, to);
    const [x, , z] = world([moved.along, 0, moved.depth]);
    const angle = ((turn + moved.turn) * Math.PI) / 180;
    change({ x: Math.round(x), z: Math.round(z), into: [Math.sin(angle), Math.cos(angle)] });
  };
  const turn = (Math.atan2(mouth.into[0], mouth.into[1]) * 180) / Math.PI;
  const check = (text: string, on: boolean, set: (on: boolean) => void) => {
    const label = document.createElement("label");
    const input = Object.assign(document.createElement("input"), { type: "checkbox", checked: on });
    input.onchange = () => set(input.checked);
    label.append(input, ` ${text}`);
    label.style.display = "block";
    return label;
  };
  el("sliders").replaceChildren(
    ...RANGES.map(([key, name, low, high, step, usual]) =>
      slider(name, low, high, step, mouth[key] ?? usual, (v) => change({ [key]: v })),
    ),
    slider("Darkness", -5, 7, 1, 0, (v) =>
      change({ shades: mouth.shades.map((s) => Math.max(-15, Math.min(15, s - v))) }),
    ),
    slider("Along", -1500, 1500, 10, 0, (along) => move({ along })),
    slider("Into rock", -300, 400, 10, 0, (depth) => move({ depth })),
    slider("Turn", -60, 60, 1, 0, (turn) => move({ turn })),
    check("Pointed", !!mouth.pointed, (pointed) => change({ pointed })),
    button("Undo changes to this option", () => {
      drafts[option] = structuredClone(data.options[option]);
      refresh();
    }),
  );
  el("shows").replaceChildren(
    ...(
      [
        ["hunter", "A hunter, for size"],
        ["collision", "Walls that stop a hunter"],
        ["exit", "Exit (blue) and arrival (green)"],
        ["mist", "The area's mist"],
      ] as const
    ).map(([key, text]) => check(text, shows[key], (on) => (shows[key] = on))),
  );
}

/** Draws the panel again; `whole` with its sliders, which a drag must keep. */
function refresh(whole = true) {
  el("side").replaceChildren(
    ...([0, 1] as const).map((k) =>
      button(`Area ${8 + k}`, () => go(() => (side = k)), side === k),
    ),
  );
  el("time").replaceChildren(
    ...[false, true].map((n) =>
      button(n ? "Night" : "Day", () => ((night = n), refresh()), night === n),
    ),
  );
  el("options").replaceChildren(
    ...drafts.map((o, k) => {
      const b = button(o.name, () => go(() => ((option = k), (all = false))), !all && option === k);
      const about = document.createElement("small");
      about.textContent = o.about;
      b.append(about);
      return b;
    }),
  );
  el("all").setAttribute("aria-pressed", String(all));
  el("views").replaceChildren(
    ...Object.keys(VIEWS).map((name) =>
      button(name, () => ((walking = false), look(name), refresh()), !walking && view === name),
    ),
    button(
      "Walk",
      () => {
        walking = !walking;
        all = false;
        if (walking) {
          arrive(-900);
          walker.facing = walker.turn += Math.PI;
          canvas.focus();
        } else look();
        refresh();
      },
      walking,
    ),
  );
  if (whole) sliders();
  const { free, problem } = stageOf(option);
  el("fit").textContent = problem
    ? `Doesn't fit here: ${problem}`
    : `Fits, with ${free.toLocaleString("en")} bytes to spare`;
  el("fit").className = problem ? "bad" : "";
  el("tip").textContent = walking
    ? "W A S D to run, arrows or drag to turn, Shift to dash. Walk into the cave to cross over."
    : "Drag to turn, scroll to zoom, right-drag to move. Shift-click a wall to put this end there.";
  controls.enabled = !walking;
}
function go(set: () => void) {
  set();
  if (walking) arrive(ARRIVAL_DEPTH);
  else look();
  refresh();
}
el("all").onclick = () => go(() => ((all = !all), (walking = false)));

const settings = (): Option => {
  const name = prompt("A name for it", `${drafts[option].name} 2`)?.trim();
  if (!name) throw new Error("no name");
  const id = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return { ...structuredClone(drafts[option]), id, name, about: "" };
};
const post = async (path: string, body: unknown) => {
  const answer = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!answer.ok) throw new Error(await answer.text());
  return answer.json() as Promise<{ pictures?: string[]; walks?: string[] }>;
};
const say = (text: string) => (el("tip").textContent = text);
el("keep").append(
  button("Copy settings", () => {
    void navigator.clipboard.writeText(JSON.stringify(drafts[option], null, 2)).then(
      () => say("Copied."),
      () => say("Couldn't copy."),
    );
  }),
);
if (data.served) {
  el("keep").append(
    button("Save as an option", () => {
      try {
        const [made, from] = [settings(), option];
        void post("/save", made).then(
          () => {
            drafts[from] = structuredClone(data.options[from]);
            // The one with its id is replaced, as in the file.
            const place = data.options.findIndex((o) => o.id === made.id);
            option = place < 0 ? data.options.length : place;
            data.options[option] = made;
            drafts[option] = structuredClone(made);
            refresh();
            say(`Saved ${made.name}.`);
          },
          (e: Error) => say(e.message),
        );
      } catch {
        // No name given.
      }
    }),
    button("See it in the game", ({ currentTarget }) => {
      const pressed = currentTarget as HTMLButtonElement;
      pressed.disabled = true;
      say("Taking pictures in PPSSPP…");
      void post("/shoot", { option: drafts[option], night })
        .then(
          ({ pictures = [], walks = [] }) => {
            el("shots").replaceChildren(
              button("Close", () => el("shots").replaceChildren()),
              ...pictures.map((src) => Object.assign(new Image(), { src, alt: "In the game" })),
            );
            say(walks.join("  "));
          },
          (e: Error) => say(e.message),
        )
        .finally(() => (pressed.disabled = false));
    }),
  );
}

// The view's own input.
addEventListener("keydown", (e) => {
  if (!walking || e.target instanceof HTMLInputElement) return;
  keys.add(e.code);
  if (e.code.startsWith("Arrow")) e.preventDefault();
});
addEventListener("keyup", (e) => keys.delete(e.code));
addEventListener("blur", () => keys.clear());
canvas.addEventListener("pointermove", (e) => {
  if (!walking || !e.buttons) return;
  walker.turn -= e.movementX * 0.006;
  walker.tilt = Math.max(-0.2, Math.min(1.2, walker.tilt + e.movementY * 0.004));
});
canvas.addEventListener("click", (e) => {
  if (!e.shiftKey || walking || all) return;
  const box = canvas.getBoundingClientRect();
  const at = new THREE.Vector2(
    ((e.clientX - box.left) / box.width) * 2 - 1,
    1 - ((e.clientY - box.top) / box.height) * 2,
  );
  const ray = new THREE.Raycaster();
  ray.setFromCamera(at, camera);
  const [hit] = ray.intersectObject(stageOf(option).solid.children[0]);
  if (!hit?.face) return;
  const { normal } = hit.face;
  const flat = Math.hypot(normal.x, normal.z);
  if (flat < 0.4) return say("That's ground: shift-click a wall.");
  change({
    x: Math.round(hit.point.x),
    z: Math.round(hit.point.z),
    into: [-normal.x / flat, -normal.z / flat],
  });
  sliders();
});

let last = performance.now();
function frame(now: number) {
  requestAnimationFrame(frame);
  const seconds = Math.min(0.05, (now - last) / 1000);
  last = now;
  const [w, h] = [canvas.clientWidth, canvas.clientHeight];
  const size = renderer.getSize(new THREE.Vector2());
  if (size.x !== w || size.y !== h) renderer.setSize(w, h, false);
  if (walking) walk(seconds);
  else controls.update();
  const shown = all ? drafts.map((_, k) => k) : [option];
  const across = all ? (w > h * 1.1 ? 3 : 2) : 1;
  const down = Math.ceil(shown.length / across);
  const [cw, ch] = [w / across, h / down];
  camera.aspect = cw / ch;
  camera.updateProjectionMatrix();
  renderer.setScissorTest(false);
  renderer.setClearColor(0x15181a);
  renderer.clear();
  renderer.setScissorTest(true);
  const names: HTMLElement[] = [];
  shown.forEach((o, k) => {
    const stage = stageOf(o);
    stage.collision.visible = shows.collision;
    stage.exit.visible = shows.exit;
    const [mist, air] = [stage.scene.fog as THREE.Fog, AIR[packOf()]];
    [mist.near, mist.far] = shows.mist ? [air.near, air.far] : [1e6, 2e6];
    stage.hunter.visible = walking || shows.hunter;
    const [x, y] = [(k % across) * cw, Math.floor(k / across) * ch];
    renderer.setViewport(x, h - y - ch, cw, ch);
    renderer.setScissor(x, h - y - ch, cw, ch);
    // One that's somewhere else is looked at from the same way off.
    const [from, to] = [mouthAxes(data.ends[side].mouth), mouthAxes(mouthOf(o))];
    if (all) {
      const keep = camera.position.clone();
      const toThere = (p: THREE.Vector3) =>
        new THREE.Vector3(...to.world(from.local([p.x, p.y, p.z])));
      camera.position.copy(toThere(camera.position));
      camera.lookAt(toThere(controls.target));
      renderer.render(stage.scene, camera);
      camera.position.copy(keep);
      const name = document.createElement("span");
      name.textContent = drafts[o].name;
      Object.assign(name.style, { left: `${x}px`, top: `${y}px` });
      names.push(name);
    } else renderer.render(stage.scene, camera);
  });
  if (el("names").children.length !== names.length || all) el("names").replaceChildren(...names);
}

/** For the pictures the tools take of it. */
Object.assign(globalThis, {
  viewer: (to: {
    side?: Side;
    night?: boolean;
    option?: number;
    all?: boolean;
    view?: string;
    /** From here instead, in the wall's axes. */
    eye?: Triple;
    at?: Triple;
  }) => {
    ({ side = side, night = night, option = option, all = all } = to);
    look(to.view ?? view);
    if (to.eye && to.at) {
      const { world } = mouthAxes(mouthOf(option));
      camera.position.set(...world(to.eye));
      controls.target.set(...world(to.at));
      controls.update();
    }
    refresh();
    return stageOf(option).problem ?? stageOf(option).free;
  },
});

look();
refresh();
requestAnimationFrame(frame);
