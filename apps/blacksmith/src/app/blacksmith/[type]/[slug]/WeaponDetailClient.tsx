"use client";

import { GearAvailability } from "@/components/AvailableFrom";
import { useState } from "react";
import SharpnessBar from "@/components/SharpnessBar";
import Icon from "@/components/Icon";
import AmmoName from "@/components/AmmoName";
import {
  DetailBody,
  DetailCard,
  DetailActions,
  DetailHeader,
  DetailName,
  DetailRule,
  MaterialList,
  Requirements,
  RequirementTabs,
  RequirementsPage,
  Slots,
  Stat,
  StatArrows,
  StatList,
  StatValue,
} from "@/components/DetailPanel";
import { RECOIL_LEVELS, RELOAD_LEVELS } from "game-data/gunner";
import { cn } from "@/lib/cn";
import {
  melodyDuration,
  melodyDurationBelow,
  melodyNote,
  melodyTable,
  statTable,
} from "@/styles/tables";
import type { WeaponType } from "@/lib/constants";
import { useWeapon, useMelodies } from "@/lib/client-data";
import WeaponModelViewer from "@/components/WeaponModelViewer";
import ModelPopover, { ModelButton } from "@/components/ModelPopover";
import { useWeaponModel } from "@/lib/models";
import { usePreferences } from "@/context/PreferencesContext";
import { useGameText, useLocale, useT } from "@/context/LanguageContext";
import { topSharpness, weaponEffectiveElement, weaponEffectiveRaw } from "@/lib/damage-buffs";
import Loading from "@/components/Loading";
import { sharpnessHits } from "@/lib/sharpness-hits";
import WishlistButton from "@/components/WishlistButton";
import DamageButton from "@/components/DamageButton";
import CompareButton from "@/components/CompareButton";

interface Props {
  type: WeaponType;
  slug: string;
}

function affinityClass(affinity: string | undefined): string {
  if (!affinity) return "";
  if (affinity.startsWith("-")) return "text-negative";
  if (!affinity.startsWith("0")) return "text-positive";
  return "";
}

/**
 * Recoil as kick arrows: a red down-arrow for each level heavier than the
 * lightest (VeryWeak), in the game's own order. Moderate, every light
 * bowgun's and most heavy bowguns', gets three. Null for a level the list
 * doesn't know (game-data's tests check the data has none).
 */
function recoilSteps(recoil: string): number | null {
  const i = (RECOIL_LEVELS as readonly string[]).indexOf(recoil);
  return i < 0 ? null : -(RECOIL_LEVELS.length - 1 - i);
}

/** Reload as arrows either side of Normal: green up when faster, red down when slower. */
function reloadSteps(reload: string): number | null {
  const i = (RELOAD_LEVELS as readonly string[]).indexOf(reload);
  return i < 0 ? null : i - RELOAD_LEVELS.indexOf("Normal");
}

/** Bow coatings in the game's order (English, matched against the data). */
const COATINGS = [
  "Power Coating",
  "Poison Coating",
  "CloseRngCoating",
  "ParalysisCoating",
  "Paint Coating",
  "Sleep Coating",
];

/** "3 mins", "1 min 30 s", "30 s" as minutes and seconds; null for anything else. */
function parseDuration(text: string): [number, number] | null {
  const match = /^(?:(\d+) mins?)?\s*(?:(\d+) s)?$/.exec(text.trim());
  if (!match || (!match[1] && !match[2])) return null;
  return [Number(match[1] ?? 0), Number(match[2] ?? 0)];
}

export default function WeaponDetailClient({ type, slug }: Props) {
  const { item: weapon, loading } = useWeapon(type, slug);
  const melodies = useMelodies(weapon?.notes);
  const modelUrl = useWeaponModel(type, weapon?.name);
  const { showRawValues } = usePreferences().prefs;
  const { formatNumber } = useLocale();
  // Open state is tied to the model, so navigating to another weapon closes it.
  const [openModel, setOpenModel] = useState<string | null>(null);
  const modelOpen = modelUrl !== null && openModel === modelUrl;
  const t = useT();
  const game = useGameText();
  const tw = t.equipment.weapon;
  const td = t.equipment.detail;
  /** A value from one of the data's closed sets, translated when the dictionary has it. */
  const lookup = (table: Record<string, string>, value: string) => table[value] ?? value;
  /** Whether the gun rapid fires this ammo at this level (any level when the data names none). */
  const rapidAt = (name: string, level: number) =>
    weapon?.rapid_fire?.some((a) => a.name === name && (a.level ?? level) === level) ?? false;
  /** An ammo table's capacity cell: grey when it can't load that level, green when it rapid fires it. */
  const capacityClass = (name: string, cap: number, level: number) =>
    cap === 0 ? "text-unavailable" : rapidAt(name, level) ? "text-positive" : "";
  /** Whether any of these ammo lists has rapid fire ammo, to note what the green means. */
  const rapidIn = (...lists: ({ name: string }[] | null | undefined)[]) =>
    lists.some((list) =>
      list?.some((ammo) => weapon?.rapid_fire?.some((a) => a.name === ammo.name)),
    );
  const duration = (text: string) => {
    const parsed = parseDuration(text);
    return parsed ? tw.duration(...parsed) : text;
  };

  // The page bar and the tree on the left come from the blacksmith layout
  // (WeaponShell), which stays mounted; this is only the detail panel.
  if (loading || !weapon) {
    return (
      <DetailCard>
        {loading ? <Loading>{t.common.loading}</Loading> : <p>{td.notFound}</p>}
      </DetailCard>
    );
  }

  const name = game.name("weapon", weapon.name);
  const effective = weaponEffectiveRaw(weapon);
  const effectiveElements = weaponEffectiveElement(weapon);
  const sharpnessColors = t.motionValues.sharpnessColors;
  const hits = sharpnessHits(weapon.sharpness);
  const hitsPlus = sharpnessHits(weapon.sharpness_plus);
  const hitColors = sharpnessColors
    .map((_, i) => i)
    .filter((i) => (hits[i] ?? 0) > 0 || (hitsPlus[i] ?? 0) > 0);

  return (
    <>
      <DetailCard>
        {/* Wider screens: one row that wraps (the rows are contents). Phones:
            the icon and name on one row, so a 20-character name fits, clear
            of the sheet's × above it; then the sharpness bars (if any) with
            the model and wishlist buttons. */}
        <DetailHeader>
          <div className="contents mobile:flex mobile:w-full mobile:items-center">
            <Icon
              type={weapon.type}
              size="large"
              rarity={weapon.rarity}
              color={weapon.color}
              alt={name}
            />
            <DetailName id="weapon_name" className="mobile:flex-1">
              {name}
            </DetailName>
            <DetailActions>
              {modelUrl && (
                <ModelButton
                  open={modelOpen}
                  onClick={() => setOpenModel(modelOpen ? null : modelUrl)}
                />
              )}
              <DamageButton weapon={{ type, slug }} />
              <CompareButton weapon={{ type, slug }} name={name} />
              <WishlistButton gear={{ kind: "weapon", type, slug }} name={name} />
            </DetailActions>
          </div>
          {(weapon.sharpness || weapon.sharpness_plus) && (
            <div className="relative ml-auto flex flex-col gap-[0.5rem] mobile:mt-[0.6rem] mobile:ml-0 mobile:gap-[0.4rem]">
              {weapon.sharpness && <SharpnessBar values={weapon.sharpness} />}
              {weapon.sharpness_plus && <SharpnessBar values={weapon.sharpness_plus} plus />}
            </div>
          )}
        </DetailHeader>

        {/* Stats + requirements */}
        <DetailBody>
          <StatList>
            {weapon.attack && (
              <Stat label={tw.attack}>
                <StatValue>{weapon.attack}</StatValue>
                {showRawValues && weapon.raw_attack && (
                  <StatValue className="ml-(--cell) opacity-20">[{weapon.raw_attack}]</StatValue>
                )}
                {weapon.shelling && (
                  <StatValue>
                    {tw.shellingType(lookup(tw.shellingTypes, weapon.shelling.type))}
                  </StatValue>
                )}
              </Stat>
            )}

            {weapon.max_attack && (
              <Stat label={tw.maxAttack}>
                <StatValue>{weapon.max_attack}</StatValue>
              </Stat>
            )}

            {weapon.recoil && (
              <Stat label={tw.recoil}>
                <StatArrows steps={recoilSteps(weapon.recoil)} />
                <StatValue>{lookup(tw.recoilValues, weapon.recoil)}</StatValue>
              </Stat>
            )}

            {weapon.reload && (
              <Stat label={tw.reload}>
                <StatArrows steps={reloadSteps(weapon.reload)} />
                <StatValue>{lookup(tw.reloadValues, weapon.reload)}</StatValue>
              </Stat>
            )}

            {weapon.affinity && (
              <Stat label={tw.affinity}>
                <StatValue className={affinityClass(weapon.affinity)}>{weapon.affinity}</StatValue>
              </Stat>
            )}

            <Stat label={td.slots}>
              <Slots count={weapon.slots} />
            </Stat>

            {weapon.shelling && (
              <p className="inline-block">
                <StatValue className="text-positive">
                  {tw.shellingLevel(weapon.shelling.level)}
                </StatValue>
              </p>
            )}

            {weapon.notes && (
              <div className="text-white">
                {tw.notesOpen}
                {weapon.notes.map((note, i) => (
                  <Icon key={i} type="note" color={`note-${note}`} alt={lookup(tw.notes, note)} />
                ))}
                {tw.notesClose}
              </div>
            )}

            {weapon.elements?.map((el, i) => (
              <p key={i} className="inline-block whitespace-normal text-element">
                {tw.elementAttrib(t.common.elements[el.name] ?? el.name)}{" "}
                <span className="whitespace-nowrap">{el.attack}</span>
                {showRawValues && typeof el.attack === "number" && (
                  <>
                    {" "}
                    <StatValue className="whitespace-nowrap opacity-20">
                      [{el.attack / 10}]
                    </StatValue>
                  </>
                )}
              </p>
            ))}

            {weapon.skills?.map((skill, i) => (
              <p key={i} className="inline-block whitespace-normal text-element">
                {game.name("skill", skill)}
              </p>
            ))}

            {weapon.bonus && (
              <p className="inline-block text-element">{tw.defenseBonus(String(weapon.bonus))}</p>
            )}
          </StatList>

          <DetailRule />

          {/* Requirements: one tab per page (materials, ammo, melodies, …) */}
          <Requirements>
            <RequirementTabs
              key={slug}
              label={tw.requirementsLabel(name)}
              tabs={[
                {
                  id: "materials",
                  label: tw.tabs.materials,
                  content: (
                    <RequirementsPage stacked>
                      {weapon.improve_mats && (
                        <MaterialList
                          label={td.improveCost}
                          cost={weapon.improve_cost}
                          materials={weapon.improve_mats}
                        />
                      )}

                      {weapon.create_mats && (
                        <MaterialList
                          label={td.createCost}
                          cost={weapon.create_cost}
                          materials={weapon.create_mats}
                        />
                      )}
                    </RequirementsPage>
                  ),
                },
                weapon.availability && {
                  id: "unlock",
                  label: t.equipment.availability.tab,
                  content: <GearAvailability availability={weapon.availability} name={name} />,
                },
                effective && {
                  id: "damage",
                  label: tw.tabs.damage,
                  content: (
                    <RequirementsPage>
                      <table className={statTable}>
                        <thead>
                          <tr>
                            <th>{tw.damage.effective}</th>
                            <th></th>
                            <th>{sharpnessColors[topSharpness(weapon.sharpness)]}</th>
                            {effective.plus !== null && (
                              <th title={td.sharpnessPlus}>
                                {tw.damage.plus(
                                  sharpnessColors[topSharpness(weapon.sharpness_plus)] ?? "",
                                )}
                              </th>
                            )}
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td className="text-stat">{tw.damage.raw}</td>
                            <td>:</td>
                            <td>{formatNumber(effective.normal)}</td>
                            {effective.plus !== null && <td>{formatNumber(effective.plus)}</td>}
                          </tr>
                          {effectiveElements.map((e) => (
                            <tr key={e.name}>
                              <td className="text-element">
                                {t.common.elements[e.name] ?? e.name}
                              </td>
                              <td>:</td>
                              <td>{formatNumber(e.normal)}</td>
                              {e.plus !== null && <td>{formatNumber(e.plus)}</td>}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </RequirementsPage>
                  ),
                },
                weapon.sharpness && {
                  id: "sharpness",
                  label: tw.tabs.sharpness,
                  content: (
                    <RequirementsPage>
                      <table className={statTable}>
                        <caption className="caption-bottom pt-[0.6rem] text-left text-fine text-muted">
                          {tw.sharpness.bounceNote}
                        </caption>
                        <thead>
                          <tr>
                            <th title={tw.sharpness.hitsTitle}>{tw.sharpness.hits}</th>
                            <th></th>
                            <th title={td.sharpness}>{tw.sharpness.base}</th>
                            {weapon.sharpness_plus && (
                              <th title={td.sharpnessPlus}>{tw.sharpness.plus}</th>
                            )}
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {hitColors.map((i) => (
                            <tr key={i}>
                              <td>
                                <span
                                  aria-hidden
                                  className="mr-(--cell) inline-block size-[0.8em] align-[-0.05em]"
                                  style={{ backgroundColor: `var(--color-sharpness-${i + 1})` }}
                                />
                                {sharpnessColors[i]}
                              </td>
                              <td>:</td>
                              <SharpnessHitsCell hits={hits[i] ?? 0} format={formatNumber} />
                              {weapon.sharpness_plus && (
                                <SharpnessHitsCell hits={hitsPlus[i] ?? 0} format={formatNumber} />
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </RequirementsPage>
                  ),
                },
                weapon.alternative_create_mats && {
                  id: "alt-recipe",
                  label: td.altRecipe,
                  content: (
                    <RequirementsPage>
                      <MaterialList
                        label={td.createCost}
                        cost={weapon.create_cost}
                        materials={weapon.alternative_create_mats}
                      />
                    </RequirementsPage>
                  ),
                },
                weapon.shots && {
                  id: "charge",
                  label: tw.tabs.charge,
                  content: (
                    <RequirementsPage>
                      <div className="flex flex-1 flex-col gap-[13px]">
                        <p>
                          <span className="text-stat">{tw.chargeAttack}</span>
                        </p>
                        {weapon.shots.map((shot, i) => {
                          // The last (strongest) level is highlighted green.
                          const last = i === weapon.shots!.length - 1;
                          return (
                            <p key={i} className={last ? "text-positive" : undefined}>
                              <span className={last ? "text-positive" : "text-warm"}>
                                <span
                                  className="text-warm"
                                  style={{ visibility: i === 0 ? "visible" : "hidden" }}
                                >
                                  {tw.chargeLevel}
                                </span>{" "}
                                {i + 1}:
                              </span>{" "}
                              {tw.chargeShot(lookup(tw.shotTypes, shot.name), shot.level)}
                            </p>
                          );
                        })}
                      </div>
                    </RequirementsPage>
                  ),
                },
                weapon.ammo && {
                  id: "ammo",
                  label: tw.tabs.ammo,
                  content: (
                    <RequirementsPage>
                      <table className={statTable}>
                        <thead>
                          <tr>
                            <th>{tw.capacity}</th>
                            <th>{tw.ammoLevel}</th>
                            <th>1</th>
                            <th>2</th>
                            <th>3</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {weapon.ammo.map((ammo, i) => (
                            <tr
                              key={i}
                              className={ammo.capacity.join("") === "000" ? "text-unavailable" : ""}
                            >
                              <AmmoName name={ammo.name} />
                              <td>:</td>
                              {ammo.capacity.map((cap, j) => (
                                <td key={j} className={capacityClass(ammo.name, cap, j + 1)}>
                                  {cap}
                                  {j < ammo.capacity.length - 1 ? "/" : ""}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>

                      {weapon.status_ammo && (
                        <table className={statTable}>
                          <thead>
                            <tr>
                              <th></th>
                              <th>{tw.ammoLevel}</th>
                              <th>1</th>
                              <th>2</th>
                              <th></th>
                            </tr>
                          </thead>
                          <tbody>
                            {weapon.status_ammo.map((ammo, i) => (
                              <tr
                                key={i}
                                className={
                                  ammo.capacity.join("") === "000" ? "text-unavailable" : ""
                                }
                              >
                                <AmmoName name={ammo.name} />
                                <td>:</td>
                                {ammo.capacity.map((cap, j) => (
                                  <td key={j} className={capacityClass(ammo.name, cap, j + 1)}>
                                    {cap}
                                    {j < ammo.capacity.length - 1 ? "/" : ""}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                      {rapidIn(weapon.ammo, weapon.status_ammo) && (
                        <p className="text-small text-positive">{tw.rapidFireLegend}</p>
                      )}
                    </RequirementsPage>
                  ),
                },
                weapon.element_ammo && {
                  id: "special-ammo",
                  label: tw.tabs.specialAmmo,
                  content: (
                    <RequirementsPage>
                      <table className={statTable}>
                        <thead>
                          <tr>
                            <th>{tw.capacity}</th>
                            <th></th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {weapon.element_ammo.map((ammo, i) => (
                            <tr
                              key={i}
                              className={ammo.capacity.join("") === "0" ? "text-unavailable" : ""}
                            >
                              <AmmoName name={ammo.name} />
                              <td>:</td>
                              {ammo.capacity.map((cap, j) => (
                                <td key={j} className={capacityClass(ammo.name, cap, j + 1)}>
                                  {cap}
                                  {j < ammo.capacity.length - 1 ? "/" : ""}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>

                      {weapon.misc_ammo && (
                        <table className={statTable}>
                          <thead>
                            <tr>
                              <th></th>
                              <th></th>
                              <th></th>
                            </tr>
                          </thead>
                          <tbody>
                            {weapon.misc_ammo.map((ammo, i) => (
                              <tr
                                key={i}
                                className={ammo.capacity.join("") === "0" ? "text-unavailable" : ""}
                              >
                                <AmmoName name={ammo.name} />
                                <td>:</td>
                                {ammo.capacity.map((cap, j) => (
                                  <td key={j} className={capacityClass(ammo.name, cap, j + 1)}>
                                    {cap}
                                    {j < ammo.capacity.length - 1 ? "/" : ""}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                      {rapidIn(weapon.element_ammo, weapon.misc_ammo) && (
                        <p className="text-small text-positive">{tw.rapidFireLegend}</p>
                      )}
                    </RequirementsPage>
                  ),
                },
                weapon.coatings && {
                  id: "coatings",
                  label: tw.tabs.coatings,
                  content: (
                    <RequirementsPage>
                      <div className="flex flex-1 flex-row flex-wrap content-start gap-[13px]">
                        <p className="w-full">
                          <span className="text-stat">{tw.usableCoating}</span>
                        </p>
                        {COATINGS.map((coating) => {
                          const key = coating.toLowerCase().replace(" coating", "").trim();
                          const usable = weapon.coatings!.some((c) =>
                            c.toLowerCase().includes(key),
                          );
                          return (
                            <p
                              key={coating}
                              className={cn(
                                "w-[calc(50%-13px)] mobile:w-full compact:w-full",
                                !usable && "text-unavailable",
                              )}
                            >
                              {lookup(tw.coatings, coating)}
                            </p>
                          );
                        })}
                      </div>
                    </RequirementsPage>
                  ),
                },
                melodies && {
                  id: "melodies",
                  label: tw.tabs.melodies,
                  content: (
                    <RequirementsPage>
                      <table className={melodyTable}>
                        <thead>
                          <tr>
                            <th>{tw.melodyCombo}</th>
                            <th>{tw.melodyEffect}</th>
                            <th className={melodyDuration}>{tw.melodyDuration}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {melodies.map((melody, i) => (
                            <tr key={i}>
                              <td>
                                <span className="flex">
                                  {melody.combo.map((note, j) => (
                                    <Icon
                                      key={j}
                                      type="note"
                                      color={`note-${note}`}
                                      alt={lookup(tw.notes, note)}
                                      className={melodyNote}
                                    />
                                  ))}
                                </span>
                              </td>
                              <td>
                                {melody.effect}
                                {melody.duration && (
                                  <span className={melodyDurationBelow}>
                                    {duration(melody.duration)}
                                  </span>
                                )}
                              </td>
                              <td className={melodyDuration}>
                                {melody.duration && duration(melody.duration)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </RequirementsPage>
                  ),
                },
              ]}
            />
          </Requirements>
        </DetailBody>
      </DetailCard>
      {modelOpen && (
        <ModelPopover title={name} onClose={() => setOpenModel(null)}>
          <WeaponModelViewer
            src={modelUrl}
            label={name}
            type={type}
            pair={type === "dual-blades"}
          />
        </ModelPopover>
      )}
    </>
  );
}

/** A colour's hits in the Sharpness tab: greyed out where the bar doesn't reach it. */
function SharpnessHitsCell({ hits, format }: { hits: number; format: (n: number) => string }) {
  return <td className={hits === 0 ? "text-unavailable" : undefined}>{format(hits)}</td>;
}
