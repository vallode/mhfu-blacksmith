"use client";

/**
 * The Felyne Kitchen's meals, laid out like the Veggie Elder page: the menu's
 * ingredients for the chefs on shift down the left, by category, with a
 * selector at the bottom that steps through 1 to 5 chefs (the hunter's own
 * count when a save is loaded). Pick two and the meal they make shows on the
 * right, with each of the hunter's chefs' chance to trigger a skill on it,
 * over the table of every meal for that number of chefs.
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
import Icon from "@/components/Icon";
import KitchenNav from "@/components/KitchenNav";
import Loading from "@/components/Loading";
import SelectorBar, { SELECTOR_BAR_HEIGHT } from "@/components/SelectorBar";
import TreeScroll from "@/components/TreeScroll";
import { useGameText, useLocale, useT } from "@/context/LanguageContext";
import { useSave } from "@/context/SaveContext";
import { cn } from "@/lib/cn";
import { useKitchen } from "@/lib/client-data";
import { CATEGORY_ICONS, chefChance, mealFor, type Meal, type MealEffect } from "@/lib/kitchen";
import { listHeader } from "@/styles/list";

const note = "whitespace-normal text-white leading-[1.25]";

// Every meal for the chefs on shift: the pair, then its effects, which take
// the slack and wrap. Smaller on a phone and in a compact screen's pane.
const mealTable = [
  "w-full border-collapse text-sub leading-[1.25] mobile:text-small compact:text-small",
  "[&_th]:pr-[1rem] [&_th]:pb-[0.6rem] [&_th]:text-left [&_th]:font-normal [&_th]:text-warm",
  "[&_td]:py-[0.3rem] [&_td]:pr-[1rem] [&_td]:align-top [&_td:first-of-type]:whitespace-nowrap",
  "[&_td:last-of-type]:w-full [&_td:last-of-type]:pr-0",
].join(" ");

/** A meal's effects, coloured by sign: "Health +30, Attack +5". */
function Effects({ effects }: { effects: MealEffect[] }) {
  const t = useT();
  const { formatNumber } = useLocale();
  if (effects.length === 0) return <span className="text-muted">{t.kitchen.noEffect}</span>;
  return (
    <span className="flex flex-wrap gap-x-[1.2rem]">
      {effects.map((e) => (
        <span key={e.stat} className={e.value < 0 ? "text-negative" : "text-positive"}>
          {t.kitchen.effect(
            t.kitchen.stats[e.stat],
            `${e.value > 0 ? "+" : ""}${formatNumber(e.value)}`,
          )}
        </span>
      ))}
    </span>
  );
}

export default function KitchenClient() {
  const { kitchen, error } = useKitchen();
  const t = useT();
  const tk = t.kitchen;
  const game = useGameText();
  const { formatNumber } = useLocale();
  const { save } = useSave();
  const hunterChefs = save?.kitchenChefs ?? [];
  // The chef count picked, or the hunter's own (5 without a save).
  const [chosen, setChosen] = useState<number | null>(null);
  const chefs = chosen ?? (hunterChefs.length || 5);
  // The ingredients picked, by their place in the menu of the chef count they
  // were picked for: at most two. A new count (a save loading, the selector)
  // is a new menu, so the picks lapse.
  const [picks, setPicks] = useState<{ chefs: number; picked: number[] }>({
    chefs,
    picked: [],
  });
  const picked = picks.chefs === chefs ? picks.picked : [];

  if (error)
    return (
      <>
        <KitchenNav active="meals" />
        <p className="text-negative">{tk.loadError}</p>
      </>
    );
  if (!kitchen)
    return (
      <>
        <KitchenNav active="meals" />
        <Loading>{tk.loading}</Loading>
      </>
    );

  const count = kitchen.tiers.length;
  const tier = kitchen.tiers[chefs - 1]!;
  const ingredients = kitchen.ingredients[chefs - 1]!;
  const [a, b] = picked.map((i) => ingredients[i]!);
  const meal: Meal | null = a && b ? mealFor(kitchen, chefs, a.category, b.category) : null;
  const category = (c: number) => game.kitchen("category", c, kitchen.categories[c]!);
  const ingredientName = (i: { id: number; name: string }) =>
    game.kitchen("ingredient", i.id, i.name);
  const pair = (m: Meal) => tk.mealTitle(category(m.categories[0]), category(m.categories[1]));
  const percent = (n: number) => tk.percent(formatNumber(Math.round(n * 10) / 10));
  const price = t.common.zenny(formatNumber(tier.price));
  // The hunter's chefs on shift: the first `chefs` of them, in the kitchen's order.
  const onShift = hunterChefs.slice(0, chefs);

  const toggle = (i: number) =>
    setPicks({
      chefs,
      picked: picked.includes(i) ? picked.filter((x) => x !== i) : [...picked, i].slice(-2),
    });
  const step = (by: 1 | -1) => setChosen(((chefs - 1 + by + count) % count) + 1);

  return (
    <>
      <KitchenNav active="meals" />
      <div className="split-page">
        <CardBox data-tree-panel className="mobile:h-[50vh] mobile:flex-none">
          <Card variant="weapon-tree">
            <TreeScroll treeKey={`kitchen-${chefs}`}>
              <div className="flex flex-col">
                {kitchen.categories.map((name, c) => {
                  const rows = ingredients
                    .map((ingredient, i) => ({ ingredient, i }))
                    .filter(({ ingredient }) => ingredient.category === c);
                  if (rows.length === 0) return null;
                  const icon = CATEGORY_ICONS[c]!;
                  return (
                    <section key={c}>
                      <h2 className={listHeader}>{game.kitchen("category", c, name)}</h2>
                      <ul className="m-0 flex list-none flex-col p-0">
                        {rows.map(({ ingredient, i }) => {
                          const order = picked.indexOf(i);
                          const active = order >= 0;
                          return (
                            <li key={i}>
                              <button
                                type="button"
                                aria-pressed={active}
                                onClick={() => toggle(i)}
                                className={cn(
                                  "list-row w-full cursor-pointer border-0 text-left font-[inherit]",
                                  active
                                    ? "bg-(image:--gradient-hover-glow) text-gold"
                                    : "bg-transparent text-white",
                                )}
                              >
                                <Icon type={icon.type} color={icon.color} />
                                <p className="min-w-0 flex-1 truncate">
                                  {ingredientName(ingredient)}
                                </p>
                                {active && (
                                  <p className="flex-none pr-3 text-sub text-gold">
                                    {formatNumber(order + 1)}
                                  </p>
                                )}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  );
                })}
              </div>
            </TreeScroll>
            {/* Room to scroll the last rows clear of the chef selector. */}
            <div className="flex-none" style={{ height: SELECTOR_BAR_HEIGHT }} aria-hidden="true" />
          </Card>
          <SelectorBar
            label={tk.chefs(formatNumber(chefs))}
            groupLabel={tk.chefGroup}
            previousLabel={tk.previousChefs}
            nextLabel={tk.nextChefs}
            onStep={step}
            count={`${formatNumber(chefs)}/${formatNumber(count)}`}
            countLabel={tk.chefsOf(formatNumber(chefs), formatNumber(count))}
          />
        </CardBox>

        <DetailCard>
          <DetailHeader>
            {a && b ? (
              <DetailName>{tk.mealTitle(ingredientName(a), ingredientName(b))}</DetailName>
            ) : (
              <DetailName>{tk.allMeals(tk.chefs(formatNumber(chefs)))}</DetailName>
            )}
          </DetailHeader>
          <DetailBody>
            {meal ? (
              <StatList>
                <Stat label={tk.effects}>
                  <Effects effects={meal.effects} />
                </Stat>
                <Stat label={tk.taste}>
                  <StatValue>
                    {game.kitchen("taste", meal.taste, kitchen.tastes[meal.taste] ?? "")}
                  </StatValue>
                </Stat>
                <Stat label={tk.price}>
                  <StatValue>{price}</StatValue>
                </Stat>
                {onShift.length > 0 && (
                  <Stat label={tk.chefOdds}>
                    <StatValue>
                      {onShift
                        .map((c) =>
                          tk.chefChance(
                            game.kitchen("chef_name", c.name, kitchen.chefNames[c.name] ?? ""),
                            percent(chefChance(kitchen, c, meal.categories[0], meal.categories[1])),
                          ),
                        )
                        .join(", ")}
                    </StatValue>
                  </Stat>
                )}
              </StatList>
            ) : (
              <>
                <p className={note}>{picked.length === 1 ? tk.pickOneMore : tk.pickTwo}</p>
                <StatList>
                  <Stat label={tk.price}>
                    <StatValue>{price}</StatValue>
                  </Stat>
                </StatList>
              </>
            )}
            <DetailRule />
            <table className={mealTable}>
              <thead>
                <tr>
                  <th>{tk.pair}</th>
                  <th>{tk.effects}</th>
                </tr>
              </thead>
              <tbody>
                {tier.meals.map((m) => (
                  <tr
                    key={m.categories.join("-")}
                    className={cn(m === meal ? "text-gold" : "text-white")}
                  >
                    <td>{pair(m)}</td>
                    <td>
                      <Effects effects={m.effects} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DetailBody>
        </DetailCard>
      </div>
    </>
  );
}
