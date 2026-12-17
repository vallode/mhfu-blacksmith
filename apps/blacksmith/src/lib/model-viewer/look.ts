/**
 * The look of the hunter wearing armor (hunter-look.ts). Loaded with
 * three.js (see `load.ts`).
 */
import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  dressHunter,
  dyeHair,
  faceMask,
  hideFace,
  skinHunter,
  type DressSlot,
} from "@/lib/hunter-armor";
import {
  clampLook,
  DEFAULT_LOOK,
  fetchLookData,
  skinUrl,
  type HunterLook,
  type LookSex,
} from "@/lib/hunter-look";
import { lookPieces } from "./plan";

/**
 * Makes `relook`, which dresses `hunter` in a look around the armor it
 * wears (in `wornSlots`; `helmetId` is its helmet's model): its face, its
 * hairstyle under no helmet, its clothes in the slots it wears no armor in;
 * then dyes the hair, gives the skin the face's tone, and hides what the
 * helmet hides of the face. Only the latest call goes on, once its pieces
 * load, and none once `signal` aborts.
 */
export function lookDresser({
  loader,
  hunter,
  sex,
  wornSlots,
  helmetId,
  signal,
  requestRender,
}: {
  loader: GLTFLoader;
  hunter: THREE.Object3D;
  sex: LookSex;
  wornSlots: ReadonlySet<DressSlot>;
  helmetId: number | undefined;
  signal: AbortSignal;
  requestRender: () => void;
}): (look: HunterLook) => Promise<void> {
  // Each piece and skin image loads once, however often the look changes.
  const pieceLoads = new Map<string, Promise<{ scene: THREE.Object3D } | null>>();
  const loadPiece = (url: string) => {
    let load = pieceLoads.get(url);
    if (!load) {
      // A piece this export lacks is left off.
      load = loader.loadAsync(url).catch(() => null);
      pieceLoads.set(url, load);
    }
    return load;
  };
  const textureLoader = new THREE.TextureLoader();
  const skinLoads = new Map<string, Promise<THREE.Texture | null>>();
  const loadSkin = (url: string) => {
    let load = skinLoads.get(url);
    if (!load) {
      load = textureLoader.loadAsync(url).catch(() => null);
      skinLoads.set(url, load);
    }
    return load;
  };
  // The bare hunter comes dressed in the default look.
  let dressedIn = JSON.stringify(DEFAULT_LOOK);
  let latest = 0;
  return async (picked) => {
    const call = ++latest;
    const options = (await fetchLookData())?.[sex];
    if (signal.aborted || call !== latest || !options) return;
    const look = clampLook(picked, options);
    if (JSON.stringify(look) !== dressedIn) {
      const tone = options.faceSkinTones[look.face] ?? 0;
      const wanted = lookPieces(sex, look, options, tone, wornSlots);
      const [loaded, images] = await Promise.all([
        Promise.all(wanted.map(([, url]) => loadPiece(url))),
        Promise.all(
          Array.from({ length: options.skinImages }, (_, k) => loadSkin(skinUrl(sex, tone, k))),
        ),
      ]);
      if (signal.aborted || call !== latest) return;
      const pieces = wanted.flatMap(([slot], i) => {
        const piece = loaded[i];
        return piece ? [{ slot, model: piece.scene }] : [];
      });
      try {
        dressHunter(THREE, hunter, pieces);
      } catch (error) {
        // A piece that doesn't fit the hunter's skeleton: the hunter keeps its last look.
        console.error("ModelViewer: couldn't dress the hunter in a look", look, error);
        return;
      }
      dyeHair(hunter, look.hairColor);
      skinHunter(hunter, (k) => images[k] ?? undefined);
      dressedIn = JSON.stringify(look);
    }
    if (helmetId) hideFace(hunter, faceMask(options.faceMasks, helmetId));
    requestRender();
  };
}
