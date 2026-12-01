/**
 * Gear pages saved or linked before a piece was renamed (wishlists, compare
 * and damage picks, set builder locks, search links). Old page addresses
 * themselves redirect (`public/_redirects`, from `generate-data`).
 */
import renamed from "./renamed-gear.json";

const MOVED: Record<string, string | undefined> = renamed;

/** The slug the page at "weapon/<type>/<slug>" or "armor/<slot>/<rank>/<slug>" has now. */
export function currentGearSlug(prefix: string, slug: string): string {
  return MOVED[`${prefix}/${slug}`] ?? slug;
}

/** `/armorsmith/<slot>/<rank>/<slug>/` as the piece's page is now. */
export function currentArmorHref(href: string): string {
  const [, root, slot, rank, slug] = href.split("/");
  if (root !== "armorsmith" || !slug) return href;
  return `/armorsmith/${slot}/${rank}/${currentGearSlug(`armor/${slot}/${rank}`, slug)}/`;
}
