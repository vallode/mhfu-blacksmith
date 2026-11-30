/**
 * The number the game's map art prints for an area. data/mhfu/gathering.json
 * numbers areas by their place in the map's stage list, which isn't that
 * number on every map (the Jungle's 6th stage is its area 9). Quest monster
 * spawns number them the same way. The game keeps no table of these: the
 * numerals are only drawn into the map art, so the table is read off the
 * textures by scripts/generate-area-numbers.ts; a map without an entry keeps
 * the stage index.
 */
import numbers from "./area-numbers.json";

/**
 * The number for a map's secret area: the one area its art doesn't number,
 * drawn (the Swamp's) or off the map altogether (the Snowy Mountains').
 */
export const SECRET_AREA = -1;

const BY_TEXTURE: Record<string, number[] | undefined> = numbers;

/** The area number on the map for a stage index (0 is the Base Camp, `SECRET_AREA` the secret area). */
export function areaNumber(texture: string | undefined, index: number): number {
  const table = texture ? BY_TEXTURE[texture] : undefined;
  return table?.[index] ?? index;
}
