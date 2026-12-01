/**
 * Renamed gear (lib/renamed-gear.ts): old pages, saved picks and links lead
 * to the piece's page now.
 */
import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { redirects, renamedGear } from "../scripts/lib/renamed-gear";
import { parseWeaponKey } from "../src/lib/damage-store";
import { currentArmorHref } from "../src/lib/renamed-gear";
import committed from "../src/lib/renamed-gear.json";
import { parseWishlist } from "../src/lib/wishlist-store";

const dataDir = path.join(import.meta.dirname, "../../../data");

describe("renamed gear", () => {
  it("lists every moved page in the committed file (run generate-data to update it)", () => {
    assert.deepEqual(committed, renamedGear(dataDir));
  });

  it("redirects an old address, with and without its slash", () => {
    assert.equal(
      redirects({ "armor/helmet/high-rank/naruga-helm-s": "narga-helm-s" }),
      "/armorsmith/helmet/high-rank/naruga-helm-s /armorsmith/helmet/high-rank/narga-helm-s/ 301\n" +
        "/armorsmith/helmet/high-rank/naruga-helm-s/ /armorsmith/helmet/high-rank/narga-helm-s/ 301\n",
    );
  });

  it("reads saved picks and links under the new name", () => {
    assert.equal(
      currentArmorHref("/armorsmith/helmet/high-rank/naruga-helm-s/"),
      "/armorsmith/helmet/high-rank/narga-helm-s/",
    );
    assert.equal(parseWeaponKey("heavy-bowgun/sand-driver")?.slug, "sand-diver");
    const [entry] = parseWishlist(
      JSON.stringify([
        { kind: "armor", slot: "helmet", rank: "high-rank", slug: "naruga-helm-s", addedAt: 1 },
      ]),
    );
    assert.equal(entry!.slug, "narga-helm-s");
  });
});
