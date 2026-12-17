/**
 * The viewer's three.js stage: renderer, scene and lights, camera and orbit
 * controls, and a render loop that draws only while something moves and the
 * viewer can be seen. Loaded with three.js, on demand (see `load.ts`).
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { GamePose } from "@/lib/bone-scaling";

/** A mixer the loop moves on while it's `active`, then its bone scaling. */
export interface StageAnimation {
  mixer: THREE.AnimationMixer;
  pose: GamePose | null;
  active: () => boolean;
}

export interface Stage {
  renderer: THREE.WebGLRenderer;
  canvas: HTMLCanvasElement;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  /** Aborted when the stage is disposed of, for listeners added to it. */
  signal: AbortSignal;
  /**
   * Frames the model; set once it loads, and re-run on resize so the fit
   * uses the viewer's real aspect ratio (it can still be laying out at
   * load time), until the visitor moves the camera.
   */
  fit: (() => void) | null;
  /** Whether the visitor has moved the camera or the size hunter. */
  interacted: boolean;
  /** Whether the visitor is dragging (the camera or the size hunter). */
  dragging: boolean;
  /** Moved on each frame, in the order added. */
  animations: Set<StageAnimation>;
  /** Called every frame, after the animations move on, in the order added. */
  frameHooks: Set<() => void>;
  /** Requests a render frame (and resumes the loop if animations are active). */
  requestRender: () => void;
  /** Whether the model shows yet: nothing is drawn before `show`. */
  readonly shown: boolean;
  /** Starts drawing, the first time; later, only requests a frame. */
  show: () => void;
  /** Discards the time that has passed, so a motion resumed doesn't jump ahead. */
  resetClock: () => void;
  /** Runs `dispose` with the stage's own (at once, if it's already disposed of). */
  onDispose: (dispose: () => void) => void;
  /** Stops the loop and frees the stage and everything handed to `onDispose`. */
  dispose: () => void;
}

/** Frees the meshes under `root`: their geometry, materials and textures. */
export function disposeTree(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const material of [mesh.material].flat()) {
      (material as THREE.MeshStandardMaterial).map?.dispose();
      material.dispose();
    }
  });
}

/** Sets up a stage drawing into `container`, which it follows in size. */
export function createStage(container: HTMLElement): Stage {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: "low-power",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const canvas = renderer.domElement;
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.touchAction = "none";
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(1, 2, 3);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 1e6);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.enablePan = false;
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  controls.autoRotate = !prefersReducedMotion;
  controls.autoRotateSpeed = 1.5;

  const abort = new AbortController();
  const disposers: (() => void)[] = [];
  let disposed = false;
  let frame = 0;
  let shown = false;
  let tabVisible = document.visibilityState !== "hidden";
  let inViewport = true;
  let dirty = true;
  const clock = new THREE.Clock();
  const prevPos = new THREE.Vector3();
  const prevTarget = new THREE.Vector3();

  const stage: Stage = {
    renderer,
    canvas,
    scene,
    camera,
    controls,
    signal: abort.signal,
    fit: null,
    interacted: false,
    dragging: false,
    animations: new Set(),
    frameHooks: new Set(),
    requestRender: () => {
      dirty = true;
      scheduleFrame();
    },
    get shown() {
      return shown;
    },
    show: () => {
      if (shown) {
        stage.requestRender();
        return;
      }
      shown = true;
      clock.getDelta();
      stage.requestRender();
    },
    resetClock: () => {
      clock.getDelta();
    },
    onDispose: (dispose) => {
      if (disposed) dispose();
      else disposers.push(dispose);
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      abort.abort();
      for (const { mixer } of stage.animations) mixer.stopAllAction();
      cancelAnimationFrame(frame);
      frame = 0;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      intersectionObserver?.disconnect();
      resizeObserver.disconnect();
      controls.dispose();
      for (const dispose of disposers) dispose();
      renderer.dispose();
      canvas.remove();
    },
  };

  const isContinuous = () => {
    if (controls.autoRotate || stage.dragging) return true;
    for (const animation of stage.animations) if (animation.active()) return true;
    return false;
  };

  const scheduleFrame = () => {
    if (disposed || frame !== 0 || !shown || !tabVisible || !inViewport) return;
    frame = requestAnimationFrame(animate);
  };

  const animate = () => {
    frame = 0;
    if (disposed || !tabVisible || !inViewport) return;
    const delta = Math.min(clock.getDelta(), 0.1);
    for (const { mixer, pose, active } of stage.animations) {
      if (!active()) continue;
      mixer.update(delta);
      pose?.update();
    }
    for (const hook of stage.frameHooks) hook();
    prevPos.copy(camera.position);
    prevTarget.copy(controls.target);
    controls.update();
    const dampingMoving =
      camera.position.distanceToSquared(prevPos) > 1e-8 ||
      controls.target.distanceToSquared(prevTarget) > 1e-8;
    renderer.render(scene, camera);
    dirty = false;
    if (isContinuous() || dampingMoving || dirty) scheduleFrame();
  };

  const syncVisibility = () => {
    if (!tabVisible || !inViewport) {
      if (frame !== 0) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      return;
    }
    // Discard elapsed hidden time so resumed animations don't jump ahead.
    clock.getDelta();
    if (isContinuous() || dirty) scheduleFrame();
  };

  const onVisibilityChange = () => {
    tabVisible = document.visibilityState !== "hidden";
    syncVisibility();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);

  const intersectionObserver =
    typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver((entries) => {
          inViewport = entries.some((entry) => entry.isIntersecting);
          syncVisibility();
        })
      : null;
  intersectionObserver?.observe(container);

  // Stop spinning once the visitor takes over; wake rendering on drag/zoom.
  controls.addEventListener("start", () => {
    controls.autoRotate = false;
    stage.interacted = true;
    stage.dragging = true;
    stage.requestRender();
  });
  controls.addEventListener("end", () => {
    stage.dragging = false;
    stage.requestRender();
  });
  controls.addEventListener("change", stage.requestRender);

  const resize = () => {
    const { clientWidth, clientHeight } = container;
    if (!clientWidth || !clientHeight) return;
    renderer.setSize(clientWidth, clientHeight, false);
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
    if (stage.fit && !stage.interacted) stage.fit();
    stage.requestRender();
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  resize();

  return stage;
}
