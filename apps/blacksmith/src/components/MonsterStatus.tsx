"use client";

import Link from "next/link";
import Icon from "@/components/Icon";
import { itemLink } from "@/components/MonsterDrops";
import { useGameText, useLocale } from "@/context/LanguageContext";
import { cn } from "@/lib/cn";
import { itemHref } from "@/lib/item-sources";
import { ITEM_EFFECT_ORDER, itemEffectRows, MEAT_ORDER } from "@/lib/monster-item-effects";
import { statusDuration, STATUS_ORDER, ticksToSeconds } from "@/lib/monster-status";
import type { MonsterItemEffects, MonsterTolerances } from "@/lib/types";
import { statusTable } from "@/styles/tables";

/**
 * A monster's status tolerances, one row per status: the buildup that first
 * triggers it, how much more each time after, how long it lasts, and how
 * fast the buildup wears off; then a key to the columns. "Immune" stands
 * in the first column of figures, right-aligned like them. Below, what
 * hunting items do to it (`itemEffects`): how long each holds, blinds or
 * stalls it, and whether it eats meat and what each status meat builds up.
 */
export default function MonsterStatus({
  tolerances,
  itemEffects,
}: {
  tolerances: MonsterTolerances;
  itemEffects?: MonsterItemEffects;
}) {
  const { t, formatNumber } = useLocale();
  const s = t.monsters.status;
  const seconds = (ticks: number) => formatNumber(ticksToSeconds(ticks));
  return (
    <div className="flex flex-col gap-4">
      <table className={statusTable}>
        <thead>
          <tr>
            <th>{s.columns.status}</th>
            <th>{s.columns.initial}</th>
            <th>{s.columns.increase}</th>
            <th>{s.columns.duration}</th>
            <th>{s.columns.recovery}</th>
          </tr>
        </thead>
        <tbody className="text-white">
          {STATUS_ORDER.map((status) => {
            const tol = tolerances[status];
            return (
              <tr key={status}>
                <td>
                  <span className="flex items-center gap-[0.6rem]">
                    <img
                      src={`/images/${status}.png`}
                      alt=""
                      title={s.names[status]}
                      className="size-[1.6rem] flex-none pixelated"
                    />
                    {/* A phone has room for the icon only. */}
                    <span className="mobile:sr-only">{s.names[status]}</span>
                  </span>
                </td>
                {tol ? (
                  <>
                    <td>{formatNumber(tol.initial)}</td>
                    <td>{s.increase(formatNumber(tol.increase))}</td>
                    <td>{s.seconds(seconds(statusDuration(tol)))}</td>
                    <td>{s.recovery(formatNumber(tol.recovery), seconds(tol.recovery_time))}</td>
                  </>
                ) : (
                  <>
                    <td className="text-unavailable">{s.immune}</td>
                    <td />
                    <td />
                    <td />
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-fine leading-[1.4] whitespace-normal text-muted">{s.note}</p>
      {itemEffects && <ItemEffects effects={itemEffects} />}
    </div>
  );
}

/** Each item's hold or blind time, or Immune; lines under it for the cases a time doesn't tell. */
function ItemEffects({ effects }: { effects: MonsterItemEffects }) {
  const { t, formatNumber } = useLocale();
  const game = useGameText();
  const s = t.monsters.status;
  const rows = itemEffectRows(effects);
  const secs = (ticks: number | undefined) =>
    ticks === undefined ? undefined : s.seconds(formatNumber(ticksToSeconds(ticks)));
  const pit = rows.find((r) => r.key === "pitfall_trap")!;
  const pitfall = game.name("item", "Pitfall Trap");
  // Where it gets out while enraged, its enraged hold is only the exception: leave it out.
  const pitEnraged = pit.escapes === "enraged" ? undefined : pit.enragedTicks;
  const note = "text-fine leading-[1.4] whitespace-normal text-muted";
  return (
    <>
      <table className={statusTable}>
        <thead>
          <tr>
            <th>{s.items.item}</th>
            <th>{s.columns.duration}</th>
          </tr>
        </thead>
        <tbody className="text-white">
          {rows.map((row) => {
            const item = ITEM_EFFECT_ORDER.find((i) => i.key === row.key)!;
            return (
              <tr key={row.key} className={cn(row.immune && "text-unavailable")}>
                <ItemCell item={item} unusable={row.immune} />
                {row.immune ? (
                  <td>{s.immune}</td>
                ) : row.ticks === undefined ? (
                  <td>{row.stumbles ? s.items.trips : s.items.affected}</td>
                ) : (
                  <td>{s.seconds(formatNumber(ticksToSeconds(row.ticks)))}</td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {(pit.unnoticedTicks || pitEnraged) && (
        <p className={note}>
          {s.items.pitfallTimes(pitfall, secs(pit.unnoticedTicks), secs(pitEnraged))}
        </p>
      )}
      {pit.escapes && <p className={note}>{s.items.pitfallEscapes[pit.escapes](pitfall)}</p>}
      {pit.stumbles && <p className={note}>{s.items.pitfallStumbles(pitfall)}</p>}
      {rows.some((r) => r.exceptBurrowed) && (
        <p className={note}>{s.items.exceptBurrowed(game.name("item", "Flash Bomb"))}</p>
      )}
      {rows.map(
        (r) =>
          r.only && (
            <p key={r.key} className={note}>
              {s.items.sonicOnly[r.only](game.name("item", "Sonic Bomb"))}
            </p>
          ),
      )}
      <Meat meat={effects.meat} />
    </>
  );
}

/** An item's icon and linked name; greyed out (`unusable`) where it does nothing to the monster. */
function ItemCell({
  item,
  unusable,
}: {
  item: { name: string; icon: string; color: string };
  unusable?: boolean;
}) {
  const game = useGameText();
  return (
    <td>
      <span className="flex items-center gap-[0.6rem]">
        <Icon
          type={item.icon}
          color={item.color}
          size="small"
          className={cn("mr-0", unusable && "opacity-45 grayscale")}
        />
        <Link href={itemHref(item.name)} className={itemLink}>
          {game.name("item", item.name)}
        </Link>
      </span>
    </td>
  );
}

/**
 * What each status meat adds to the monster and when it eats; greyed out,
 * under "It doesn't eat meat.", where it never does.
 */
function Meat({ meat }: { meat: MonsterItemEffects["meat"] }) {
  const { t, formatNumber } = useLocale();
  const s = t.monsters.status;
  return (
    <>
      <table className={statusTable}>
        <thead>
          <tr>
            <th>{s.items.meat}</th>
            <th>{s.items.buildup}</th>
          </tr>
        </thead>
        <tbody className="text-white">
          {MEAT_ORDER.map((m) => (
            <tr key={m.name} className={cn(!meat && "text-unavailable")}>
              <ItemCell item={m} unusable={!meat} />
              <td>
                {meat
                  ? s.items.meatBuildup(formatNumber(meat.buildup), s.names[m.status])
                  : s.items.notEaten}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-fine leading-[1.4] whitespace-normal text-muted">
        {!meat ? s.items.noMeat : meat.in_combat ? s.items.eatsMeatInCombat : s.items.eatsMeat}
      </p>
    </>
  );
}
