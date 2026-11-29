"use client";

/**
 * The Felyne Kitchen's skills: the 49 skills a chef can bring down the left,
 * in the game's order, under the hunter's own chefs when a save is loaded.
 * On the right, the picked skill's description (the Felyne article book's)
 * or the picked chef's skills and best meals, over the chance that a chef
 * triggers a skill after a meal, by the chef's level and the meal's affinity
 * with the chef.
 */
import { useState } from "react";
import Card from "@/components/Card";
import CardBox from "@/components/CardBox";
import {
  DetailBody,
  DetailCard,
  DetailHeader,
  DetailName,
  DetailRule,
  Stat,
  StatList,
  StatValue,
} from "@/components/DetailPanel";
import KitchenNav from "@/components/KitchenNav";
import Loading from "@/components/Loading";
import TreeScroll from "@/components/TreeScroll";
import { useGameText, useLocale, useT } from "@/context/LanguageContext";
import { useSave } from "@/context/SaveContext";
import { cn } from "@/lib/cn";
import { useKitchen } from "@/lib/client-data";
import { bestMeals, chefSkillOdds, triggerChance, type KitchenBundle } from "@/lib/kitchen";
import type { KitchenChef } from "@/lib/save-store";
import { listHeader } from "@/styles/list";

const note = "whitespace-normal text-white leading-[1.25]";

// Levels down, affinities 1-6 across (0 never triggers). Right-aligned
// numbers; normal tracking keeps seven columns on a phone.
const oddsTable = [
  "w-full border-collapse text-sub tracking-normal tabular-nums mobile:text-small compact:text-small",
  "[&_th]:pr-[1rem] [&_th]:pb-[0.4rem] [&_th]:text-right [&_th]:font-normal [&_th]:text-warm",
  "[&_th:first-of-type]:text-left [&_th:first-of-type]:text-gold",
  "[&_td]:py-[0.2rem] [&_td]:pr-[1rem] [&_td]:text-right [&_td]:text-white",
  "[&_td:first-of-type]:text-left [&_td:first-of-type]:text-stat",
  "[&_th:last-of-type]:pr-0 [&_td:last-of-type]:pr-0",
  // The picked chef's level.
  "[&_tr[aria-current]_td]:text-gold",
].join(" ");

/**
 * What the card shows: a chef of the hunter's, by name (the game keeps its
 * chefs' names unique), a skill (by number), or neither. A name, not a place
 * in the list, so a new save never turns the pick into another chef: the
 * pick lapses unless the save has a chef of that name.
 */
type Pick = { chef: number } | { skill: number } | null;

/** A chance in percent, to one decimal: "12.5%". */
function usePercent() {
  const t = useT();
  const { formatNumber } = useLocale();
  return (n: number) => t.kitchen.percent(formatNumber(Math.round(n * 10) / 10));
}

/** One row of the list: a button that picks it, lit while picked. */
function Row({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <li>
      <button
        type="button"
        aria-pressed={active}
        onClick={onClick}
        className={cn(
          "list-row w-full cursor-pointer border-0 text-left font-[inherit]",
          active ? "bg-(image:--gradient-hover-glow) text-gold" : "bg-transparent text-white",
        )}
      >
        {children}
      </button>
    </li>
  );
}

/** A chef of the hunter's: what it likes, its skills' odds at its level and its best meals. */
function ChefStats({ kitchen, chef }: { kitchen: KitchenBundle; chef: KitchenChef }) {
  const t = useT();
  const tk = t.kitchen;
  const game = useGameText();
  const percent = usePercent();
  const { formatNumber } = useLocale();
  const category = (c: number) => game.kitchen("category", c, kitchen.categories[c]!);
  const likes = (kitchen.chefTypes[chef.type] ?? [])
    .map((affinity, c) => ({ affinity, c }))
    .filter((l) => l.affinity > 0);
  const odds = chefSkillOdds(kitchen, chef);
  const best = bestMeals(kitchen, chef);
  return (
    <>
      <StatList>
        <Stat label={tk.level}>
          <StatValue>{formatNumber(chef.level)}</StatValue>
        </Stat>
        <Stat label={tk.likes}>
          <StatValue>
            {likes.length === 0
              ? tk.likesNothing
              : likes.map((l) => tk.like(category(l.c), formatNumber(l.affinity))).join(", ")}
          </StatValue>
        </Stat>
      </StatList>
      <h3 className="m-0 font-normal">{tk.chefSkills}</h3>
      <ul className="m-0 flex list-none flex-col gap-[0.4rem] p-0 text-white">
        {odds.map(({ skill, chance }) => (
          <li key={skill}>
            {tk.skillOdds(
              game.kitchen("skill", skill, kitchen.skills[skill] ?? ""),
              percent(chance),
            )}
          </li>
        ))}
      </ul>
      <p className={note}>{tk.chefSkillsNote(formatNumber(chef.level))}</p>
      {best.affinity > 0 && (
        <>
          <h3 className="m-0 font-normal">{tk.bestMeals}</h3>
          <ul className="m-0 flex list-none flex-col gap-[0.4rem] p-0 text-white">
            {best.pairs.map(([a, b]) => (
              <li key={`${a}-${b}`}>{tk.mealTitle(category(a), category(b))}</li>
            ))}
          </ul>
          <p className={note}>
            {tk.bestMealsNote(
              formatNumber(best.affinity),
              percent(triggerChance(kitchen, best.affinity, chef.level)),
            )}
          </p>
        </>
      )}
    </>
  );
}

export default function KitchenSkillsClient() {
  const { kitchen, error } = useKitchen();
  const { save } = useSave();
  const t = useT();
  const tk = t.kitchen;
  const game = useGameText();
  const { formatNumber } = useLocale();
  const percent = usePercent();
  const [pick, setPick] = useState<Pick>(null);

  if (error)
    return (
      <>
        <KitchenNav active="skills" />
        <p className="text-negative">{tk.loadError}</p>
      </>
    );
  if (!kitchen)
    return (
      <>
        <KitchenNav active="skills" />
        <Loading>{tk.loading}</Loading>
      </>
    );

  const chefs = save?.kitchenChefs ?? [];
  const chefName = (c: KitchenChef) =>
    game.kitchen("chef_name", c.name, kitchen.chefNames[c.name] ?? "");
  const skillName = (id: number) => game.kitchen("skill", id, kitchen.skills[id] ?? "");
  const affinities = kitchen.affinityChances.map((_, a) => a).slice(1);
  const toggle = (next: NonNullable<Pick>) =>
    setPick((p) =>
      p &&
      ("chef" in p
        ? "chef" in next && p.chef === next.chef
        : "skill" in next && p.skill === next.skill)
        ? null
        : next,
    );

  const chef = pick && "chef" in pick ? chefs.find((c) => c.name === pick.chef) : undefined;
  const skill = pick && "skill" in pick ? pick.skill : undefined;
  const english = skill === undefined ? null : kitchen.skillDescriptions[skill];
  const description =
    skill !== undefined && english ? game.kitchen("skill_description", skill, english) : null;
  const holders = skill === undefined ? [] : chefs.filter((c) => c.skills.includes(skill));

  return (
    <>
      <KitchenNav active="skills" />
      <div className="split-page">
        <CardBox data-tree-panel className="mobile:h-[50vh] mobile:flex-none">
          <Card variant="weapon-tree">
            <TreeScroll treeKey="kitchen-skills">
              {chefs.length > 0 && (
                <section>
                  <h2 className={listHeader}>{tk.yourChefs}</h2>
                  <ul aria-label={tk.yourChefs} className="m-0 flex list-none flex-col p-0">
                    {chefs.map((c) => (
                      <Row
                        key={c.name}
                        active={chef === c}
                        onClick={() => toggle({ chef: c.name })}
                      >
                        <p className="min-w-0 flex-1 truncate">{chefName(c)}</p>
                        <p className="flex-none pr-3 text-fine text-muted">
                          {tk.chefLevel(formatNumber(c.level))}
                        </p>
                      </Row>
                    ))}
                  </ul>
                </section>
              )}
              <section>
                {chefs.length > 0 && <h2 className={listHeader}>{tk.skillList}</h2>}
                <ul aria-label={tk.skillList} className="m-0 flex list-none flex-col p-0">
                  {kitchen.skills.map((_, id) =>
                    id === 0 ? null : (
                      <Row key={id} active={skill === id} onClick={() => toggle({ skill: id })}>
                        <p className="min-w-0 flex-1 truncate">{skillName(id)}</p>
                      </Row>
                    ),
                  )}
                </ul>
              </section>
            </TreeScroll>
          </Card>
        </CardBox>

        <DetailCard>
          <DetailHeader>
            <DetailName>
              {chef ? chefName(chef) : skill !== undefined ? skillName(skill) : tk.oddsTitle}
            </DetailName>
          </DetailHeader>
          <DetailBody>
            {chef && <ChefStats kitchen={kitchen} chef={chef} />}
            {skill !== undefined && (
              <>
                <p className={note}>{description ?? tk.noDescription}</p>
                {chefs.length > 0 && (
                  <StatList>
                    <Stat label={tk.withSkill}>
                      <StatValue>
                        {holders.length === 0
                          ? tk.noChefHasIt
                          : holders.map((c) => chefName(c)).join(", ")}
                      </StatValue>
                    </Stat>
                  </StatList>
                )}
              </>
            )}
            {(chef || skill !== undefined) && <DetailRule />}
            <p className={note}>{tk.oddsNote}</p>
            <table className={oddsTable}>
              <thead>
                <tr>
                  <th>{tk.affinity}</th>
                  {affinities.map((a) => (
                    <th key={a}>{formatNumber(a)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {kitchen.levels.map((l) => (
                  <tr key={l.level} aria-current={chef?.level === l.level || undefined}>
                    <td>{tk.chefLevel(formatNumber(l.level))}</td>
                    {affinities.map((a) => (
                      <td key={a}>{percent(triggerChance(kitchen, a, l.level))}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className={note}>{tk.pickNote}</p>
          </DetailBody>
        </DetailCard>
      </div>
    </>
  );
}
