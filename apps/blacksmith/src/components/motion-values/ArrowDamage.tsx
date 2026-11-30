"use client";

import Loading from "@/components/Loading";
import Choice from "./Choice";
import type { HitzoneState } from "./hitzone-state";
import type { WeaponSettings } from "./weapon-settings";
import HitsDamage from "./HitsDamage";
import { useGameText, useLocale, useT } from "@/context/LanguageContext";
import {
  BOW_COATINGS,
  bowCharges,
  chargeHits,
  type ArrowMods,
  type BowCoating,
  type BowShotArrows,
} from "@/lib/arrows";
import { useShots } from "@/lib/client-data";
import {
  affinityKind,
  buffedAttack,
  hitElementValue,
  shotAffinity,
  weaponAttributes,
  type Buffs,
} from "@/lib/damage-buffs";
import type { HitKind } from "@/lib/motion-values";
import { SHOT_ELEMENTS, type ShotHitzones } from "@/lib/shots";
import type { Weapon } from "@/lib/types";
import { motionName, motionValueTable } from "@/styles/tables";

/** The weapons' coating names, keyed by the equipment text's coating names. */
const COATING_NAMES: Record<(typeof BOW_COATINGS)[number], string> = {
  power: "Power Coating",
  closerng: "CloseRngCoating",
  poison: "Poison Coating",
  paralysis: "ParalysisCoating",
  sleep: "Sleep Coating",
  paint: "Paint Coating",
};

/** The skill a bow's `load_up` charge level needs: Capacity Up (Load Up), the Capacity tree at +10. */
const LOAD_UP_TREE = "Capacity";
const LOAD_UP_POINTS = 10;

/** The page's buffs on the arrows: the S Up skills, Felyne Temper and Felyne Aim. */
const arrowMods = (b: Buffs): ArrowMods => ({
  normalUp: b.normalUp,
  pierceUp: b.pierceUp,
  pelletUp: b.pelletUp,
  temper: b.felyneTemper,
  aim: b.felyneAim,
});

/** The coatings the bow loads, in the game's order, after "none". */
const coatingsOf = (w: Weapon): BowCoating[] => [
  "none",
  ...BOW_COATINGS.filter((c) => w.coatings?.includes(c)),
];

/**
 * A bow's settings on the damage page: the distance stage its arrows hit
 * in, and the coating loaded.
 */
export function BowSettings({ weapon, settings }: { weapon: Weapon; settings: WeaponSettings }) {
  const t = useT();
  const ta = t.motionValues.arrows;
  const { formatNumber } = useLocale();
  const { shots: file } = useShots();
  const coatings = coatingsOf(weapon);
  const coating = coatings.includes(settings.coating) ? settings.coating : "none";
  return (
    <div className="flex flex-col gap-[0.4rem]">
      {file?.arrows && (
        <Choice
          label={ta.distance}
          options={file.arrows.distance_multipliers.map((m, i) =>
            ta.stageAt(ta.stages[i] ?? String(i), formatNumber(m)),
          )}
          index={settings.stage}
          hideCount
          onChange={settings.setStage}
        />
      )}
      {coatings.length > 1 && (
        <Choice
          label={ta.coating}
          options={coatings.map((c) =>
            c === "none"
              ? ta.noCoating
              : (t.equipment.weapon.coatings[COATING_NAMES[c]] ?? COATING_NAMES[c]),
          )}
          index={coatings.indexOf(coating)}
          hideCount
          onChange={(i) => settings.setCoating(coatings[i]!)}
        />
      )}
    </div>
  );
}

/**
 * A bow's damage table: each charge level, the shot it fires, its arrows'
 * motion values and the damage they deal on the page's target, in the
 * distance stage and with the coating picked, with the hunter's `buffs` on
 * the true attack and the element, and on a critical when the affinity
 * lands one. A shot's damage counts every arrow and hit on the part, each
 * arrow's under it. The damage page's calculator for the Bow, above its
 * melee rows.
 */
export default function ArrowDamage({
  weapon,
  buffs,
  settings,
  hitzone,
  defense = 1,
}: {
  weapon: Weapon;
  buffs: Buffs;
  settings: WeaponSettings;
  /** The hitzone struck, the page's, so it stays when the weapon changes. */
  hitzone: HitzoneState;
  /** The quest's defense multiplier for the monster struck. */
  defense?: number;
}) {
  const t = useT();
  const tm = t.motionValues;
  const ta = tm.arrows;
  const { formatNumber } = useLocale();
  const game = useGameText();
  const { shots: file, error } = useShots();
  const { zone, elementZones, spot } = hitzone;

  if (error) return <p className="text-negative">{ta.loadError}</p>;
  if (!file) return <Loading>{t.common.loading}</Loading>;
  // A disc whose arrow tables weren't found has none.
  const arrows = file.arrows;
  if (!arrows) return null;
  const charges = bowCharges(arrows, weapon);
  if (charges.length === 0) return null;

  const trueAttack = buffedAttack(weapon.raw_attack ?? 0, buffs);
  const attribute = weaponAttributes(weapon.elements).find((a) => a.type);
  const element = attribute?.type
    ? { type: attribute.type, value: hitElementValue(attribute.shown, buffs) }
    : null;
  const coating = coatingsOf(weapon).includes(settings.coating) ? settings.coating : "none";
  // A picked part has every column; values set by hand stand for the shot
  // column and for each element's.
  const struck: ShotHitzones = spot ?? {
    shot: zone,
    ...(Object.fromEntries(SHOT_ELEMENTS.map((e) => [e, elementZones[e]])) as Record<
      (typeof SHOT_ELEMENTS)[number],
      number
    >),
  };
  const shotTypes = t.equipment.weapon.shotTypes;
  const crit = affinityKind(shotAffinity(weapon, buffs));
  const dealt = (shot: BowShotArrows, charge: number, hit: HitKind) => {
    const hits = chargeHits(arrows, {
      trueAttack,
      charge,
      shot,
      element,
      zone: struck,
      stage: settings.stage,
      mods: { ...arrowMods(buffs), hit },
      coating,
      defense,
    });
    return <HitsDamage total={hits.reduce((sum, a) => sum + a.damage * a.hits, 0)} hits={hits} />;
  };

  return (
    <table className={motionValueTable}>
      <thead>
        <tr>
          <th className={motionName}>{ta.charge}</th>
          <th>
            <abbr className="no-underline" title={ta.mvHint}>
              {tm.mv}
            </abbr>
          </th>
          <th>
            <abbr className="no-underline" title={ta.damageHint}>
              {tm.damage}
            </abbr>
          </th>
          {crit && (
            <th>
              <abbr className="no-underline" title={tm.critHint[crit]}>
                {tm.crit[crit]}
              </abbr>
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {charges.map((shot, charge) =>
          shot ? (
            <tr key={charge}>
              <td className={motionName}>
                {ta.chargeShot(
                  formatNumber(charge + 1),
                  <span className="text-muted">
                    {ta.shot(shotTypes[shot.type] ?? shot.type, formatNumber(shot.level))}
                  </span>,
                )}
                {weapon.shots?.[charge]?.load_up && (
                  <span className="block text-fine text-muted">
                    {ta.needsSkill(game.name("skill", LOAD_UP_TREE), formatNumber(LOAD_UP_POINTS))}
                  </span>
                )}
              </td>
              <td>
                <span className="text-muted">
                  {ta.arrows(
                    shot.arrows.map((a) =>
                      a.hits
                        ? tm.shots.hits(formatNumber(a.motion_value), formatNumber(a.hits))
                        : formatNumber(a.motion_value),
                    ),
                  )}
                </span>
              </td>
              {dealt(shot, charge, "normal")}
              {crit && dealt(shot, charge, crit)}
            </tr>
          ) : null,
        )}
      </tbody>
    </table>
  );
}
