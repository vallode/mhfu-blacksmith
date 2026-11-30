"use client";

/**
 * The Felyne Comrades guide: down the left, the guide's pages (an overview,
 * the levels, the training regimens and the temperaments) over the 36
 * Comrade Skills in the Comrade Board's order, each with its cost. On the
 * right, the picked page, or the picked skill's line, cost, unlocks and what
 * it adds to the Comrade's stats.
 */
import Link from "next/link";
import { Fragment, useState } from "react";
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
import { cn } from "@/lib/cn";
import { useComrades } from "@/lib/client-data";
import {
  GAINS,
  mergeOutcomes,
  skillBonuses,
  STAT_BONUSES,
  type ComradesBundle,
  type ComradeSkill,
  type TrainingOutcome,
} from "@/lib/comrades";
import { listHeader } from "@/styles/list";

const note = "whitespace-normal text-white leading-[1.25]";
const heading = "m-0 font-normal";
const plainList = "m-0 flex list-none flex-col gap-[0.4rem] p-0 text-white";

// Right-aligned numbers after a left-aligned first column; normal tracking
// keeps five columns on a phone.
const numberTable = [
  "w-full border-collapse text-sub tracking-normal tabular-nums mobile:text-small compact:text-small",
  "[&_th]:pr-[1rem] [&_th]:pb-[0.4rem] [&_th]:text-right [&_th]:font-normal [&_th]:text-warm",
  "[&_th:first-of-type]:text-left [&_th:first-of-type]:text-gold",
  "[&_td]:py-[0.2rem] [&_td]:pr-[1rem] [&_td]:text-right [&_td]:text-white",
  "[&_td:first-of-type]:text-left [&_td:first-of-type]:text-stat",
  "[&_th:last-of-type]:pr-0 [&_td:last-of-type]:pr-0",
].join(" ");

// Two text columns: a name and what it gives.
const textTable = [
  "w-full border-collapse text-sub mobile:text-small compact:text-small",
  "[&_th]:pr-[1rem] [&_th]:pb-[0.4rem] [&_th]:text-left [&_th]:font-normal [&_th]:text-warm",
  "[&_th:first-of-type]:text-gold",
  "[&_td]:py-[0.2rem] [&_td]:pr-[1rem] [&_td]:text-left [&_td]:text-white",
  "[&_td:first-of-type]:text-stat",
  "[&_th:last-of-type]:pr-0 [&_td:last-of-type]:pr-0",
].join(" ");

const PAGES = ["overview", "levels", "training", "temperaments"] as const;
type Page = (typeof PAGES)[number];

/** What the card shows: one of the guide's pages, or a skill (by number). */
type Pick = { page: Page } | { skill: number };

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

function Overview({ comrades }: { comrades: ComradesBundle }) {
  const tc = useT().comrades;
  const game = useGameText();
  const { formatNumber } = useLocale();
  const n = (v: number) => formatNumber(v);
  // The hunter's armor skill: the locales translate skill trees, not the
  // skills they activate, so another language shows the tree's name.
  const hunterSkill = (tree: string, skill: string) => {
    const translated = game.name("skill", tree);
    return translated === tree ? game.name("skill", skill) : translated;
  };
  const rows = (["attack", "defense"] as const).map((stat) => ({
    stat,
    bonus: STAT_BONUSES[stat],
  }));
  return (
    <>
      {tc.overview.map((p) => (
        <p key={p} className={note}>
          {p}
        </p>
      ))}
      <DetailRule />
      <h3 className={heading}>{tc.statsTitle}</h3>
      <p className={note}>{tc.statsNote}</p>
      <table className={numberTable}>
        <thead>
          <tr>
            <th />
            <th>{tc.attack}</th>
            <th>{tc.defense}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>{tc.bonusFondness}</td>
            {rows.map(({ stat, bonus }) => (
              <td key={stat}>{tc.bonus(n(bonus.fondness))}</td>
            ))}
          </tr>
          <StatBonusRows comrades={comrades} />
          <tr>
            <td>{tc.bonusHunter(hunterSkill("ComradeAtk", "Comrade Attack Up"))}</td>
            <td>{tc.bonus(n(STAT_BONUSES.attack.hunter))}</td>
            <td />
          </tr>
          <tr>
            <td>{tc.bonusHunter(hunterSkill("ComradeDef", "Comrade Defense Up"))}</td>
            <td />
            <td>{tc.bonus(n(STAT_BONUSES.defense.hunter))}</td>
          </tr>
        </tbody>
      </table>
      <DetailRule />
      <h3 className={heading}>{tc.limitsTitle}</h3>
      {tc.limits.map((p) => (
        <p key={p} className={note}>
          {p}
        </p>
      ))}
    </>
  );
}

/** The skills that add to attack or defence, a row each. */
function StatBonusRows({ comrades }: { comrades: ComradesBundle }) {
  const { formatNumber } = useLocale();
  const tc = useT().comrades;
  const game = useGameText();
  return comrades.skills.map((s) => {
    const bonuses = skillBonuses(s.id);
    if (bonuses.length === 0) return null;
    const of = (stat: "attack" | "defense") => bonuses.find((b) => b.stat === stat)?.amount;
    return (
      <tr key={s.id}>
        <td>{game.comrade("skill", s.id, s.name)}</td>
        {(["attack", "defense"] as const).map((stat) => {
          const amount = of(stat);
          return <td key={stat}>{amount ? tc.bonus(formatNumber(amount)) : ""}</td>;
        })}
      </tr>
    );
  });
}

function Levels({ comrades }: { comrades: ComradesBundle }) {
  const tc = useT().comrades;
  const { formatNumber } = useLocale();
  return (
    <>
      <p className={note}>{tc.levelsNote}</p>
      <table className={numberTable}>
        <thead>
          <tr>
            <th>{tc.level}</th>
            <th>{tc.attack}</th>
            <th>{tc.defense}</th>
            <th>{tc.health}</th>
            <th>{tc.nextXp}</th>
          </tr>
        </thead>
        <tbody>
          {comrades.levels.map((l) => (
            <tr key={l.level}>
              <td>{tc.levelValue(formatNumber(l.level))}</td>
              <td>{formatNumber(l.attack)}</td>
              <td>{formatNumber(l.defense)}</td>
              <td>{formatNumber(l.health)}</td>
              <td>{l.next_xp ? formatNumber(l.next_xp) : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/** A regimen's outcomes: chance, then what it gains. */
function Outcomes({ outcomes }: { outcomes: TrainingOutcome[] }) {
  const tc = useT().comrades;
  const { formatNumber } = useLocale();
  return (
    <ul className={plainList}>
      {mergeOutcomes(outcomes).map((o) => {
        const gains = GAINS.filter((g) => o[g] !== 0)
          .map((g) => tc.gain(tc.gains[g], formatNumber(o[g])))
          .join(", ");
        return (
          <li key={gains} className="flex gap-[1rem]">
            <span className="w-cells-4 flex-none text-right text-stat">
              {tc.percent(formatNumber(o.chance))}
            </span>
            <span>{gains}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Training({ comrades }: { comrades: ComradesBundle }) {
  const tc = useT().comrades;
  const game = useGameText();
  return (
    <>
      <p className={note}>{tc.trainingNote}</p>
      <p className={note}>{tc.multiplierNote}</p>
      {comrades.training.map((r) => (
        <Fragment key={r.id}>
          <DetailRule />
          <h3 className={heading}>{game.comrade("training", r.id, r.name)}</h3>
          <p className={note}>{game.comrade("training_description", r.id, r.description)}</p>
          <Outcomes outcomes={r.outcomes} />
          {r.cappedOutcomes && (
            <>
              <p className={note}>{tc.cappedTitle}</p>
              <Outcomes outcomes={r.cappedOutcomes} />
            </>
          )}
        </Fragment>
      ))}
    </>
  );
}

function Temperaments({ comrades }: { comrades: ComradesBundle }) {
  const tc = useT().comrades;
  const game = useGameText();
  return (
    <>
      <p className={note}>{tc.temperamentsNote}</p>
      <table className={textTable}>
        <thead>
          <tr>
            <th>{tc.temperament}</th>
            <th>{tc.attackPref}</th>
          </tr>
        </thead>
        <tbody>
          {comrades.temperaments.map((m) => (
            <tr key={m.id}>
              <td>{game.comrade("temperament", m.id, m.name)}</td>
              <td>
                {game.comrade(
                  "attack_pref",
                  m.attackPref,
                  comrades.attackPrefs[m.attackPref] ?? "",
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function SkillCard({ comrades, skill }: { comrades: ComradesBundle; skill: ComradeSkill }) {
  const tc = useT().comrades;
  const game = useGameText();
  const { formatNumber } = useLocale();
  const n = (v: number) => formatNumber(v);
  const bonuses = skillBonuses(skill.id);
  return (
    <>
      <p className={note}>{game.comrade("skill_description", skill.id, skill.description)}</p>
      <StatList>
        <Stat label={tc.cost}>
          <StatValue>{tc.costValue(n(skill.cost))}</StatValue>
        </Stat>
        {bonuses.length > 0 && (
          <Stat label={tc.adds}>
            <StatValue>
              {bonuses.map((b) => tc.addsValue(tc[b.stat], n(b.amount))).join(", ")}
            </StatValue>
          </Stat>
        )}
      </StatList>
      <h3 className={heading}>{tc.unlocks}</h3>
      <ul className={plainList}>
        {skill.unlock.map((u) => {
          switch (u.kind) {
            case "start":
              return <li key="start">{tc.unlockStart}</li>;
            case "level":
              return <li key="level">{tc.unlockLevel(n(u.level))}</li>;
            case "fondness":
              return <li key="fondness">{tc.unlockFondness(n(u.fondness))}</li>;
            case "gift":
              return <li key="gift">{tc.unlockGift}</li>;
            case "monster":
              return (
                <li key="monster" className="flex flex-col gap-[0.4rem]">
                  <span>{tc.unlockMonster}</span>
                  <ul className={cn(plainList, "pl-[1.6rem]")}>
                    {u.monsters.map((id) => {
                      const m = comrades.monsters[id];
                      if (!m) return null;
                      const name = game.name("monster", m.name);
                      return (
                        <li key={id}>
                          {m.href ? (
                            <Link href={m.href} className="text-gold">
                              {name}
                            </Link>
                          ) : (
                            name
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
          }
        })}
      </ul>
    </>
  );
}

export default function ComradesClient() {
  const { comrades, error } = useComrades();
  const t = useT();
  const tc = t.comrades;
  const game = useGameText();
  const { formatNumber } = useLocale();
  const [pick, setPick] = useState<Pick>({ page: "overview" });

  if (error)
    return (
      <>
        <KitchenNav active="comrades" />
        <p className="text-negative">{tc.loadError}</p>
      </>
    );
  if (!comrades)
    return (
      <>
        <KitchenNav active="comrades" />
        <Loading>{tc.loading}</Loading>
      </>
    );

  const page = "page" in pick ? pick.page : undefined;
  const skill = "skill" in pick ? comrades.skills.find((s) => s.id === pick.skill) : undefined;

  return (
    <>
      <KitchenNav active="comrades" />
      <div className="split-page">
        <CardBox data-tree-panel className="mobile:h-[50vh] mobile:flex-none">
          <Card variant="weapon-tree">
            <TreeScroll treeKey="comrades">
              <section>
                <h2 className={listHeader}>{tc.guide}</h2>
                <ul aria-label={tc.guide} className="m-0 flex list-none flex-col p-0">
                  {PAGES.map((p) => (
                    <Row key={p} active={page === p} onClick={() => setPick({ page: p })}>
                      <p className="min-w-0 flex-1 truncate">{tc.pages[p]}</p>
                    </Row>
                  ))}
                </ul>
              </section>
              <section>
                <h2 className={listHeader}>{tc.skillList}</h2>
                <ul aria-label={tc.skillList} className="m-0 flex list-none flex-col p-0">
                  {comrades.skills.map((s) => (
                    <Row key={s.id} active={skill === s} onClick={() => setPick({ skill: s.id })}>
                      <p className="min-w-0 flex-1 truncate">
                        {game.comrade("skill", s.id, s.name)}
                      </p>
                      <p className="flex-none pr-3 text-fine text-muted">
                        {tc.points(formatNumber(s.cost))}
                      </p>
                    </Row>
                  ))}
                </ul>
              </section>
            </TreeScroll>
          </Card>
        </CardBox>

        <DetailCard>
          <DetailHeader>
            <DetailName>
              {skill ? game.comrade("skill", skill.id, skill.name) : tc.pages[page ?? "overview"]}
            </DetailName>
          </DetailHeader>
          <DetailBody>
            {skill && <SkillCard comrades={comrades} skill={skill} />}
            {page === "overview" && <Overview comrades={comrades} />}
            {page === "levels" && <Levels comrades={comrades} />}
            {page === "training" && <Training comrades={comrades} />}
            {page === "temperaments" && <Temperaments comrades={comrades} />}
          </DetailBody>
        </DetailCard>
      </div>
    </>
  );
}
