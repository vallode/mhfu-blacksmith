/**
 * Maps raw decoration tables onto `data/mhfu/decorations.json`'s schema shape.
 *
 * Confirmed end-to-end against a real JP EBOOT + the committed
 * `data/mhfu/decorations.json` (166/169 decorations name-resolved; of those,
 * rarity matched 166/166, skills 139/166 exactly with the rest differing
 * only in enum-vs-legacy-site abbreviation spelling — e.g. our "Reload"
 * vs. the site's "Load" for the same SkillID — not value, cost 164/166).
 */
import {
  readDecorationSkills,
  readDecorationValues,
  resolveDecorationSkill,
} from "../tables/decorations.js";
import { readEquipmentCreate } from "../tables/recipes.js";
import type { TableAddressResolver } from "../tables/resolver.js";
import { getNameResolver } from "../strings/names.js";
import { resolveMaterialStyle } from "../overlay/materials.js";
import type { BinaryReader } from "../binary/reader.js";
import {
  displayRarity,
  formatSignedAmount,
  groupEquipCreateByEquipId,
  halveCost,
  materialsOrNull,
  resolveMaterials,
} from "./common.js";

export interface EmittedDecoration {
  /** The jewel's ItemID. */
  id: number;
  name: string;
  skills: string[];
  /** `skills`' skill tree IDs, in the same order. */
  skillIds: number[];
  create_mats: ReturnType<typeof resolveMaterials> | null;
  color: string;
  slots: number;
  rarity: number;
  create_cost: number;
  type: "decoration";
  alternative_create_mats: ReturnType<typeof resolveMaterials> | null;
}

/** DecorationValues -> ItemID index offset (see tables/decorations.ts). */
export const DECORATION_ITEM_ID_OFFSET = 948;

export function emitDecorations(
  reader: BinaryReader,
  resolver?: TableAddressResolver,
): EmittedDecoration[] {
  const decoValues = readDecorationValues(reader, resolver);
  const decoSkillTable = readDecorationSkills(reader, resolver);
  const create = readEquipmentCreate(reader, resolver);
  const createByEquipId = groupEquipCreateByEquipId(create.decoration);
  const names = getNameResolver();

  // The game's crafting list order: the create table's, by each jewel's first
  // recipe (a jewel with two recipes has two entries in a row). Jewels with no
  // recipe follow, in item order.
  const craftOrder = [...createByEquipId.keys()];
  const position = (itemId: number) => {
    const i = craftOrder.indexOf(itemId);
    return i === -1 ? craftOrder.length + itemId : i;
  };
  const ordered = [...decoValues].sort(
    (a, b) =>
      position(a.index + DECORATION_ITEM_ID_OFFSET) - position(b.index + DECORATION_ITEM_ID_OFFSET),
  );

  const out: EmittedDecoration[] = [];
  for (const deco of ordered) {
    const itemId = deco.index + DECORATION_ITEM_ID_OFFSET;
    const name = names.resolve("ItemID", itemId);
    if (!name) continue; // dummy/placeholder slot, nothing to emit

    const skillEntry = resolveDecorationSkill(decoSkillTable, deco.skillTblId);
    // skillTblId=0 means "unset" (seen on exactly one real disc entry, the
    // very last decoration slot) — with no skill/slot data at all a
    // decoration isn't a valid, useful entry (slots would be 0, impossible
    // for a real jewel), so skip it rather than emit a bogus one.
    if (!skillEntry) continue;
    const points = skillEntry.skills.filter((s) => s.skill !== 0);
    const skills = points.map(
      (s) =>
        `${names.resolve("SkillID", s.skill) ?? `Skill${s.skill}`} ${formatSignedAmount(s.amount)}`,
    );

    const [primaryRecipe, altRecipe] = createByEquipId.get(itemId) ?? [];
    const createMats = primaryRecipe ? resolveMaterials(primaryRecipe.craft, names) : [];
    const altMats = altRecipe ? resolveMaterials(altRecipe.craft, names) : [];

    out.push({
      id: itemId,
      name,
      skills,
      skillIds: points.map((s) => s.skill),
      create_mats: materialsOrNull(createMats),
      color: resolveMaterialStyle(itemId).color,
      slots: skillEntry.reqSlots,
      rarity: displayRarity(deco.rarity),
      create_cost: halveCost(deco.price),
      type: "decoration",
      alternative_create_mats: materialsOrNull(altMats),
    });
  }
  return out;
}
