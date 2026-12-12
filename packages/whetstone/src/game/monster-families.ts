/**
 * Which large monsters are kin, which share code, and which maps are one
 * place by day and night: what moving a monster to another quest, or
 * making a quest from nothing (`quest-compose.ts`), has to respect.
 */

/** Variants that share their base species' skeleton, moves and overlay, by emID. */
export const MONSTER_FAMILIES: readonly (readonly number[])[] = [
  [1, 37, 42], // Rathian, Pink, Gold
  [11, 41, 49], // Rathalos, Silver, Azure
  [2, 36, 71], // Fatalis, Crimson, White
  [6, 38], // Yian Kut-Ku, Blue
  [20, 39], // Gypceros, Purple
  [78, 40], // Yian Garuga, Scarred
  [14, 43], // Diablos, Black
  [26, 44], // Monoblos, White
  [15, 45], // Khezu, Red
  [21, 46], // Plesioth, Green
  [17, 47], // Gravios, Black
  [48, 86], // Daimyo Hermitaur, Plum
  [67, 87], // Shogun Ceanataur, Terra
  [7, 50], // Lao-Shan Lung, Ash
  [51, 84], // Blangonga, Copper
  [52, 85], // Congalala, Emerald
  [53, 89], // Rajang, Furious
  [54, 60], // Kushala Daora, Rusted
  [65, 64], // Teostra, Lunastra
  [27, 28, 31, 77], // Velocidrome, Gendrome, Iodrome, Giadrome
];

const FAMILY = new Map<number, readonly number[]>();
for (const family of MONSTER_FAMILIES) for (const id of family) FAMILY.set(id, family);

/** A monster's family (itself and its variants), by emID. */
export function familyOf(emId: number): readonly number[] {
  return FAMILY.get(emId) ?? [emId];
}

/**
 * Large monsters whose code shares one `emNN.ovl`. All 17 overlays load at
 * the same address (EU 0x09D1A180), picked by species in `game_task`
 * (EU 0x09AB31C8, DATA.BIN files 6095-6111), so two monsters out at once
 * must need the same one, or one of them none (species not listed here).
 * No quest on the disc has two overlays out at once; 21 queue different
 * ones one after another.
 */
export const OVERLAY_GROUPS: readonly (readonly number[])[] = [
  [1, 11, 37, 41, 42, 49], // Rathian, Rathalos and their variants
  [2, 36, 71], // Fatalis
  [7, 50], // Lao-Shan Lung
  [14, 26, 43, 44], // Diablos, Monoblos
  [15, 45], // Khezu
  [17, 22, 47], // Gravios, Basarios
  [6, 20, 38, 39], // Yian Kut-Ku, Gypceros
  [21, 46], // Plesioth
  [33], // Kirin
  [40, 78], // Yian Garuga
  [54, 60, 64, 65], // Kushala Daora, Lunastra, Teostra
  [55], // Shen Gaoren
  [58], // Yama Tsukami
  [59], // Chameleos
  [75, 76, 81, 88], // Tigrex, Akantor, Nargacuga, Ukanlos
  [82], // Hypnocatrice
  [83], // Lavasioth
];

const OVERLAY = new Map<number, number>();
OVERLAY_GROUPS.forEach((group, k) => {
  for (const id of group) OVERLAY.set(id, k);
});

/** The index of the overlay a monster's code is in (`OVERLAY_GROUPS`), or null if it needs none. */
export function overlayOf(emId: number): number | null {
  return OVERLAY.get(emId) ?? null;
}

/** `questHeader.Map`: night versions share their day map's monsters. */
const NIGHT_TO_DAY: Record<number, number> = { 16: 2, 17: 3, 18: 4, 19: 5, 20: 6, 21: 11, 31: 30 };

export function habitat(map: number): number {
  return NIGHT_TO_DAY[map] ?? map;
}
