"use client";

import { useLocale, useT } from "@/context/LanguageContext";

/**
 * A shot's or a charge's damage cell in the Shots and Arrows tables: its
 * damage with every projectile and hit on the one part, and under it each
 * one's damage (a hit's × how many it lands) when there is more than one hit.
 */
export default function HitsDamage({
  total,
  hits,
}: {
  total: number;
  /** Each projectile's damage a hit and its hits; left out under a single hit. */
  hits?: { damage: number; hits: number }[];
}) {
  const t = useT();
  const { formatNumber } = useLocale();
  const tm = t.motionValues;
  const many = hits && (hits.length > 1 || hits.some((h) => h.hits > 1));
  return (
    <td>
      {formatNumber(total)}
      {many && (
        <span className="block text-fine text-muted">
          {tm.arrows.arrows(
            hits.map((h) =>
              h.hits > 1
                ? tm.shots.hits(formatNumber(h.damage), formatNumber(h.hits))
                : formatNumber(h.damage),
            ),
          )}
        </span>
      )}
    </td>
  );
}
