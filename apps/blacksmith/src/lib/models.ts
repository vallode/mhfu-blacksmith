"use client";

import { useEffect, useState } from "react";

/**
 * 3D models extracted from the game by packages/mhfu-extract (`export-site`)
 * live under public/models/. Which item has which model is listed per
 * category, so a page only fetches its own list:
 *
 *   /models/manifest/monsters.json        { "<monster name>": NN }
 *   /models/manifest/weapons/<type>.json  { "<weapon name>": NNN }
 *   /models/manifest/armor/<slot>.json    { "<name>" or "<name>|<Sex>": [maleNNN, femaleNNN] }
 *
 * Values are the game's model IDs (0 = none); the file paths are rebuilt
 * from them below.
 */
type Manifest = Record<string, number | [number, number]>;

const manifests = new Map<string, Promise<Manifest | null>>();
/** Manifests that have finished loading, so hooks can read them synchronously. */
const loadedManifests = new Map<string, Manifest | null>();

function loadManifest(name: string): Promise<Manifest | null> {
  let promise = manifests.get(name);
  if (!promise) {
    promise = fetch(`/models/manifest/${name}.json`)
      .then((res) => (res.ok ? (res.json() as Promise<Manifest>) : null))
      .catch(() => null)
      .then((m) => {
        loadedManifests.set(name, m);
        return m;
      });
    manifests.set(name, promise);
  }
  return promise;
}

/** Start loading a manifest ahead of the page that needs it (e.g. from a layout). */
export function prefetchManifest(name: string): void {
  void loadManifest(name);
}

const pad = (id: number, digits: number) => String(id).padStart(digits, "0");

/** Model folder per armor slot, as in the game's player/<m|f>/<folder>/ files. */
const ARMOR_FOLDER: Record<string, string> = {
  helmet: "hair",
  plate: "body",
  gauntlets: "arm",
  waist: "wst",
  leggings: "reg",
};

/** An armor model's slot, sex and model ID, read from its URL. */
export interface ArmorModelFile {
  slot: string;
  sex: "m" | "f";
  id: number;
}

/** The armor model at `url` (`.../m_hair065.glb`: helmet, male, 65), if it is one. */
export function armorModelFile(url: string): ArmorModelFile | undefined {
  const match = /\/([mf])_([a-z]+)(\d+)\.glb$/.exec(url);
  if (!match) return undefined;
  const slot = Object.keys(ARMOR_FOLDER).find((s) => ARMOR_FOLDER[s] === match[2]);
  return slot ? { slot, sex: match[1] as "m" | "f", id: Number(match[3]) } : undefined;
}

/** The armor slot an armor model's URL is for (`.../m_hair065.glb`: "helmet"), if it is one. */
export function armorModelSlot(url: string): string | undefined {
  return armorModelFile(url)?.slot;
}

/** Resolve a value from one manifest once it's loaded; null while loading, when absent, or offline without it. */
function useManifestValue<T>(
  manifest: string | null,
  item: string,
  pick: (m: Manifest) => T | null,
): T | null {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    let cancelled = false;
    setValue(null);
    if (!manifest) return;
    void loadManifest(manifest).then((m) => {
      const found = m ? pick(m) : null;
      if (!cancelled && found) setValue(found);
    });
    return () => {
      cancelled = true;
    };
    // `pick` only reads values `item` encodes, so it isn't a dependency itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manifest, item]);
  // An already-loaded manifest answers during render, so the model button
  // shows up with the rest of the page instead of a frame later.
  const loaded = manifest ? loadedManifests.get(manifest) : undefined;
  if (loaded !== undefined) return loaded ? pick(loaded) : null;
  return value;
}

/** URL of a monster's model. */
export function useMonsterModel(name: string | undefined): string | null {
  return useManifestValue(name ? "monsters" : null, name ?? "", (m) => {
    const id = name ? m[name] : undefined;
    return typeof id === "number" && id ? `/models/monsters/em${pad(id, 2)}.glb` : null;
  });
}

/** URL of a weapon's model. */
export function useWeaponModel(type: string, name: string | undefined): string | null {
  return useManifestValue(name ? `weapons/${type}` : null, name ?? "", (m) => {
    const id = name ? m[name] : undefined;
    return typeof id === "number" && id ? `/models/weapons/we${pad(id, 3)}.glb` : null;
  });
}

/**
 * An armor piece's [male, female] model IDs in its slot's manifest. Pieces
 * sold per sex under one name are keyed "<name>|<Sex>", so `sex` picks one.
 */
function armorModelIds(m: Manifest, name: string, sex: "Male" | "Female" | null): number[] | null {
  const ids = (sex ? m[`${name}|${sex}`] : undefined) ?? m[name];
  return Array.isArray(ids) ? ids : null;
}

/** The URL of a slot's armor model `id` for one sex; undefined for 0 (none). */
function armorModelUrl(folder: string, sex: "m" | "f", id: number | undefined): string | undefined {
  return id ? `/models/armor/${sex}_${folder}${pad(id, 3)}.glb` : undefined;
}

/** The URL of a slot's armor model `id` for one sex, 0 included (the clothes under armor). */
export function armorSlotModelUrl(slot: string, sex: "m" | "f", id: number): string {
  return `/models/armor/${sex}_${ARMOR_FOLDER[slot]}${pad(id, 3)}.glb`;
}

export interface ArmorModelUrls {
  male?: string;
  female?: string;
}

/** URLs of an armor piece's male and/or female models. `sex` is the piece's data value ("Male", "Female" or "Male/Female"). */
export function useArmorModel(
  slot: string,
  name: string | undefined,
  sex: string | undefined,
): ArmorModelUrls | null {
  const single = sex === "Male" || sex === "Female" ? sex : null;
  const folder = ARMOR_FOLDER[slot];
  const result = useManifestValue(
    name && folder ? `armor/${slot}` : null,
    `${name}|${single}`,
    (m) => {
      if (!name || !folder) return null;
      const ids = armorModelIds(m, name, single);
      if (!ids) return null;
      // A single-sex piece only shows that sex's model.
      const male = single === "Female" ? undefined : armorModelUrl(folder, "m", ids[0]);
      const female = single === "Male" ? undefined : armorModelUrl(folder, "f", ids[1]);
      return male || female ? { male, female } : null;
    },
  );
  return result;
}

/** Each sex's models of an armor set, one per slot that has one, in slot order. */
export interface ArmorSetModelUrls {
  male: string[];
  female: string[];
}

/**
 * The models of a set's pieces (`lib/armor-sets.ts`), per sex; null while the
 * manifests load or until there's a set. Armor models sit on the player's
 * skeleton (mhfu-extract's `export-site`), so one sex's pieces shown together
 * are worn as in the game.
 */
export function useArmorSetModels(
  set: Partial<Record<string, string | null>> | null,
): ArmorSetModelUrls | null {
  const pieces = set
    ? Object.entries(set).filter((entry): entry is [string, string] => !!entry[1])
    : [];
  const key = pieces.map(([slot, name]) => `${slot}\t${name}`).join("\n");
  const [found, setFound] = useState<{ key: string; urls: ArmorSetModelUrls } | null>(null);
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const entries = key.split("\n").map((entry) => entry.split("\t") as [string, string]);
    void Promise.all(entries.map(([slot]) => loadManifest(`armor/${slot}`))).then((manifests) => {
      const urls: ArmorSetModelUrls = { male: [], female: [] };
      entries.forEach(([slot, name], i) => {
        const m = manifests[i];
        const folder = ARMOR_FOLDER[slot];
        if (!m || !folder) return;
        const male = armorModelUrl(folder, "m", armorModelIds(m, name, "Male")?.[0]);
        const female = armorModelUrl(folder, "f", armorModelIds(m, name, "Female")?.[1]);
        if (male) urls.male.push(male);
        if (female) urls.female.push(female);
      });
      if (!cancelled) setFound({ key, urls });
    });
    return () => {
      cancelled = true;
    };
  }, [key]);
  return found && found.key === key ? found.urls : null;
}

/** One monster hitbox: a capsule in the model's space (see packages/mhfu-extract `monsters/hitboxes.ts`). */
export interface HitboxCapsule {
  /** Hitzone row the capsule takes its values from. */
  row: number;
  /** The monster's hitzone parts (`Monster.hitzones` keys) on that row. */
  parts: string[];
  /** Body part number (left and right separate): what `Monster.breaks` parts refer to. */
  part: number;
  radius: number;
  start: [number, number, number];
  end: [number, number, number];
}

/** An attack's element, in the order the game's damage code tries them. */
export const ATTACK_ELEMENTS = ["fire", "water", "thunder", "dragon", "ice"] as const;
export type AttackElement = (typeof ATTACK_ELEMENTS)[number];

/**
 * What an attack's hitboxes show it deals: an element, a physical hit, or
 * no damage (power 0: roars, wind and tremors, which only make the hunter react).
 */
export type AttackKind = AttackElement | "physical" | "harmless";

export function attackKind(attack: Pick<MonsterAttack, "power" | "element">): AttackKind {
  return attack.power > 0 ? (attack.element ?? "physical") : "harmless";
}

/** The legend's order: physical, the elements, then no damage. */
export const ATTACK_KINDS: readonly AttackKind[] = ["physical", ...ATTACK_ELEMENTS, "harmless"];

/** The colour a kind of attack's hitboxes take. */
export function attackColor(kind: AttackKind): string {
  return kind === "physical" ? "var(--color-attack)" : `var(--color-attack-${kind})`;
}

/** One attack a monster's motion makes (see packages/mhfu-extract `monsters/attacks.ts`). */
export interface MonsterAttack {
  /** The motion's slot (`MotionClip.slot`). */
  slot: number;
  /** Motion frames (60 fps) it can hit in: from `from` up to, not including, `to`. */
  from: number;
  to: number;
  power: number;
  reaction: number;
  /** The hunter's dizzy (faint) build-up; the gauge dizzies at 50. */
  stun: number;
  /** Guard knockback (absent in files exported before it was added). */
  guard?: number;
  /**
   * The resistance that cuts its damage, from the game's damage code; absent
   * for a physical hit. Dragon is also on many hits that look physical.
   */
  element?: AttackElement;
  /** Statuses it inflicts ("poison", …), with their buildup. */
  statuses?: string[];
  statusValue?: number;
  /** Its shapes, each on a joint (the model's `bone_<joint>`), placed in the bind pose. */
  capsules: {
    joint: number;
    radius: number;
    start: [number, number, number];
    end: [number, number, number];
  }[];
}

const sideFiles = new Map<string, Promise<Record<string, unknown[]> | null>>();

/**
 * A list from a file next to a monster's model (`emNN.<kind>.json`, read
 * as `{ [key]: [...] }`); undefined while loading, null if it has none.
 */
function useModelFile<T>(
  modelUrl: string | null,
  kind: string,
  key: string,
): T[] | null | undefined {
  const [items, setItems] = useState<T[] | null | undefined>(modelUrl ? undefined : null);
  useEffect(() => {
    let cancelled = false;
    setItems(modelUrl ? undefined : null);
    if (!modelUrl) return;
    const url = modelUrl.replace(/\.glb$/, `.${kind}.json`);
    let promise = sideFiles.get(url);
    if (!promise) {
      promise = fetch(url)
        .then((res) => (res.ok ? (res.json() as Promise<Record<string, unknown[]>>) : null))
        .catch(() => null);
      sideFiles.set(url, promise);
    }
    void promise.then((file) => {
      if (!cancelled) setItems(file?.[key]?.length ? (file[key] as T[]) : null);
    });
    return () => {
      cancelled = true;
    };
  }, [modelUrl, kind, key]);
  return items;
}

/**
 * A monster's hitboxes, from the file next to its model
 * (`/models/monsters/emNN.hitboxes.json`); undefined while loading, null if it has none.
 */
export function useMonsterHitboxes(modelUrl: string | null): HitboxCapsule[] | null | undefined {
  return useModelFile<HitboxCapsule>(modelUrl, "hitboxes", "capsules");
}

/**
 * Slots of a monster's motions that nothing in the game plays, from the
 * file next to its model (`/models/monsters/emNN.unused-motions.json`, see
 * packages/mhfu-extract `monsters/motion-use.ts`); undefined while loading,
 * null if it has none or they couldn't be told.
 */
export function useMonsterUnusedMotions(modelUrl: string | null): number[] | null | undefined {
  return useModelFile<number>(modelUrl, "unused-motions", "unused");
}

/**
 * A monster's attacks, from the file next to its model
 * (`/models/monsters/emNN.attacks.json`); undefined while loading, null if it has none.
 */
export function useMonsterAttacks(modelUrl: string | null): MonsterAttack[] | null | undefined {
  return useModelFile<MonsterAttack>(modelUrl, "attacks", "attacks");
}

/**
 * The slots of a monster model's motions, in the order the 3D viewer lists
 * them, from its attack file (`motions`); the Attacks tab numbers attacks
 * by them as the viewer does. Undefined while loading, null if the file
 * has none (one exported before it was added).
 */
export function useMonsterAttackMotions(modelUrl: string | null): number[] | null | undefined {
  return useModelFile<number>(modelUrl, "attacks", "motions");
}
