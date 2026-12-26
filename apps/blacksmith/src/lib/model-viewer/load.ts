/**
 * Shows a .glb model in the 3D viewer: loads it (and the hunter that holds
 * or wears it, the rest of its set, the size hunter), lays it out, plays
 * its motions, and hands `components/ModelViewer.tsx` what it can do with
 * it. The component imports this on demand, so three.js, which every
 * module here imports, only loads on pages that show a model.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
// Models are meshopt-compressed (EXT_meshopt_compression; see packages/mhfu-extract).
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { fetchHunterClips, fetchHunterIdle, HUNTER_MODEL } from "@/lib/hunter";
import { dressHunter, type HunterOutfit } from "@/lib/hunter-armor";
import { DEFAULT_LOOK, type HunterLook } from "@/lib/hunter-look";
import { armorModelFile } from "@/lib/models";
import { fetchMotions, fetchTurns, type MotionClip, type MotionTurn } from "@/lib/motions";
import { idleStandIn, playMotions } from "./animate";
import { trackAttacks } from "./attacks";
import { jointMounts, showCapsules, skinMounts } from "./capsules";
import { createFraming } from "./framing";
import { makeGround } from "./ground";
import { lookDresser } from "./look";
import { bodyModelUrl, motionSource, wornPieces } from "./plan";
import { createStage, disposeTree } from "./stage";
import { addStandIn, placeableStandIn } from "./stand-in";
import type { MotionNow, MotionPlayer, MotionState, ViewerHandle } from "./types";
import { holdWeapon, layShieldApart, pairCopy } from "./weapon";

/** How long a model waits for its motions before showing still (see `showModel`). */
const MOTIONS_WAIT_MS = 1500;

/** What to show; see `ModelViewer`'s props of the same names. */
export interface ModelOptions {
  src: string;
  pair: boolean;
  shieldApart: boolean;
  hunter: string | undefined;
  parts: string[];
  wear: Pick<HunterOutfit, "slot" | "sex"> | undefined;
  sizeHunter: number | undefined;
  /** The look to dress the hunter wearing armor in, read once it loads. */
  look: () => HunterLook | undefined;
  /** Whether the size hunter shows, read once it loads. */
  showSizeHunter: () => boolean;
}

export interface ModelCallbacks {
  /** The model shows. */
  onReady: (handle: ViewerHandle) => void;
  /** The motion shown, or its playing, changed. */
  onMotion: (state: MotionState) => void;
  /** The model's motions loaded, played by `player`. */
  onPlayer: (player: MotionPlayer) => void;
}

/**
 * Draws an effect layer as the game does: a material whose `extras.blend`
 * (mhfu-extract's gltf.ts) is `add` adds its colour to what is behind it,
 * `revsub` takes it away. Both scale by the texture's alpha and leave the
 * depth buffer alone. Other materials are left as they are.
 */
function effectBlend(material: THREE.Material) {
  const blend = material.userData.blend;
  if (blend !== "add" && blend !== "revsub") return;
  material.transparent = true;
  material.depthWrite = false;
  material.blending = THREE.CustomBlending;
  material.blendEquation = blend === "add" ? THREE.AddEquation : THREE.ReverseSubtractEquation;
  material.blendSrc = THREE.SrcAlphaFactor;
  material.blendDst = THREE.OneFactor;
}

/**
 * Shows the model in `container` until `signal` aborts, which stops it
 * where it is (mid-load too) and frees what it made. Rejects if the model
 * can't be shown; never once `signal` has aborted.
 */
export async function showModel(
  container: HTMLElement,
  options: ModelOptions,
  callbacks: ModelCallbacks,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return;
  const { src, pair, shieldApart, hunter, parts, wear, sizeHunter } = options;
  const stage = createStage(container);
  signal.addEventListener("abort", stage.dispose, { once: true });
  const { scene, camera, controls } = stage;

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  // Without the hunter (an export that couldn't make one), the weapon
  // or armor shows alone.
  const bodyUrl = bodyModelUrl(wear, hunter);
  const standInLoad = sizeHunter
    ? loader.loadAsync(HUNTER_MODEL).catch(() => null)
    : Promise.resolve(null);
  const [body, own, ...extra] = await Promise.all([
    bodyUrl ? loader.loadAsync(bodyUrl).catch(() => null) : null,
    loader.loadAsync(src),
    // A part that can't load is left out.
    ...parts.map((url) => loader.loadAsync(url).catch(() => null)),
  ]);
  if (signal.aborted) return;

  // Each piece goes in the slot its file is for, one a slot.
  const worn =
    body && wear
      ? wornPieces(
          src,
          wear.slot,
          own.scene,
          parts,
          extra.map((part) => part?.scene ?? null),
        )
      : [];
  let wearing = false;
  if (body && wear) {
    try {
      dressHunter(THREE, body.scene, worn);
      wearing = true;
    } catch (error) {
      console.error(`ModelViewer: couldn't dress the hunter in ${src}; it shows alone`, error);
    }
  }
  let relook: ViewerHandle["relook"];
  if (wearing && body && wear) {
    const helmet = worn.find((piece) => piece.slot === "helmet");
    relook = lookDresser({
      loader,
      hunter: body.scene,
      sex: wear.sex === "female" ? "f" : "m",
      wornSlots: new Set(worn.map((piece) => piece.slot)),
      helmetId: helmet ? armorModelFile(helmet.url)?.id : undefined,
      signal,
      requestRender: stage.requestRender,
    });
    await relook(options.look() ?? DEFAULT_LOOK);
    if (signal.aborted) return;
  }

  const weapon = body && hunter ? own.scene : null;
  const gltf = weapon || wearing ? body! : own;
  const holding = weapon ? hunter : undefined;
  const model = gltf.scene;
  stage.onDispose(() => disposeTree(model));
  if (!wearing) for (const part of extra) if (part) model.add(part.scene);
  const copies: THREE.Object3D[] = [model];
  /** Moves the weapon between the hunter's hands and back; only with `hunter`. */
  let placeWeapon: ((sheathed: boolean) => void) | null = null;
  if (weapon && holding) {
    scene.add(model);
    const held = holdWeapon(model, weapon, holding);
    placeWeapon = held.place;
    // First among the frame hooks: the capsule effects read the pose after it.
    stage.frameHooks.add(held.hold);
  } else if (pair) {
    const second = pairCopy(model);
    copies.push(second);
    scene.add(model, second);
  } else if (shieldApart) {
    layShieldApart(model);
    scene.add(model);
  } else {
    scene.add(model);
  }

  // A skinned model moves away from its bind pose, which is all that
  // three.js's culling bounds cover.
  model.traverse((object) => {
    if ((object as THREE.SkinnedMesh).isSkinnedMesh) object.frustumCulled = false;
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) for (const material of [mesh.material].flat()) effectBlend(material);
  });

  // Capsules are placed on the bind pose, so read where they ride now,
  // while the model holds that pose.
  const mount = skinMounts(scene, model, pair);
  const joints = jointMounts(model, pair);

  // The size hunter, at the game's scale against the model's.
  const standIn = sizeHunter ? ((await standInLoad)?.scene ?? null) : null;
  if (signal.aborted) return;
  if (standIn && sizeHunter) {
    addStandIn(stage, standIn, sizeHunter, options.showSizeHunter());
    stage.onDispose(() => disposeTree(standIn));
  }

  const framing = createFraming(stage, copies, standIn);
  const placeStandIn =
    standIn && sizeHunter ? placeableStandIn(stage, framing, standIn, sizeHunter) : () => {};
  placeStandIn();
  framing.measure();
  camera.position.set(1, 0.35, 1);
  controls.target.set(0, 0, 0);
  framing.fit();

  /** The motion playing and its frame; set once motions load. */
  let now: () => MotionNow | null = () => null;
  const handle: ViewerHandle = {
    hasSizeHunter: standIn !== null,
    setSizeHunterVisible: (visible) => {
      if (!standIn) return;
      standIn.visible = visible;
      stage.requestRender();
    },
    relook,
    showCapsules: (capsules, style, resolveColor) => {
      const remove = showCapsules(scene, mount, capsules, style, resolveColor);
      stage.requestRender();
      return () => {
        remove();
        stage.requestRender();
      };
    },
    showAttacks: (attacks, attackOptions) => {
      const stop = trackAttacks(
        {
          scene,
          jointMount: (joint) => joints.get(joint) ?? null,
          frameHooks: stage.frameHooks,
          now: () => now(),
          sizeHunter: standIn,
        },
        attacks,
        attackOptions,
      );
      stage.requestRender();
      return () => {
        stop();
        stage.requestRender();
      };
    },
    onFrame: (hook) => {
      stage.frameHooks.add(hook);
      return () => {
        stage.frameHooks.delete(hook);
      };
    },
    now: () => now(),
  };
  const show = () => {
    if (stage.shown) {
      stage.requestRender();
      return;
    }
    stage.show();
    callbacks.onReady(handle);
  };

  // Motions come after the model, from the file its GLB names. The
  // model waits a moment for them, so it first shows already posed and
  // framed: its first pose can stand far from the bind pose (Rathian's
  // is ~320 units up). On a slow connection it shows still meanwhile.
  // Motions that can't load leave the model still.
  const source = motionSource({
    holding,
    wearing,
    motionsFile: (gltf.asset.extras as { motions?: unknown } | undefined)?.motions,
    pair,
    src,
    base: location.href,
  });
  const motions: Promise<MotionClip[]> =
    source.kind === "weapon"
      ? fetchHunterClips(source.type, signal).catch(() => [])
      : source.kind === "idle"
        ? fetchHunterIdle("idle", signal).catch(() => [])
        : source.kind === "monster"
          ? fetchMotions(source.motions, signal).catch(() => [])
          : Promise.resolve([]);
  const idle = standIn ? fetchHunterIdle("idle", signal).catch(() => []) : Promise.resolve([]);
  const turns =
    source.kind === "monster"
      ? fetchTurns(source.turns, signal).catch(() => new Map<number, MotionTurn>())
      : Promise.resolve(undefined);
  const extras = Promise.all([motions, idle, turns]);
  const early = await Promise.race([
    extras,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), MOTIONS_WAIT_MS)),
  ]);
  if (signal.aborted) return;
  if (early === null) show();
  const [loaded, standInIdle, monsterTurns] = early ?? (await extras);
  if (signal.aborted) return;
  if (standIn && standInIdle.length > 0) idleStandIn(stage, standIn, standInIdle);

  if (loaded.length > 0) {
    const played = playMotions(stage, framing, model, loaded, monsterTurns, {
      placeWeapon,
      onMotion: callbacks.onMotion,
    });
    now = played.now;
    callbacks.onPlayer(played.player);
    played.start();
    placeStandIn(Number.isFinite(played.floor) ? played.floor : undefined);
    framing.measure();
    // Frame the first motion's pose, unless the visitor has moved the camera.
    if (!stage.interacted) framing.fit();
    const ground = makeGround(framing.box, played.floor);
    if (ground) {
      scene.add(ground);
      stage.onDispose(() => disposeTree(ground));
    }
  } else if (standIn) {
    // The hunter is posed now; the model stands as it was.
    placeStandIn();
    framing.measure();
    if (!stage.interacted) framing.fit();
  }
  show();
}
