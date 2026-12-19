"use client";

/**
 * When gear can first be made, or an item first had: a table of the Village's
 * quests, the Guild's, both together and with the Event Quests (DLC) (lib/availability), each with its
 * star level and what decides it. Shown as a tab of the detail card.
 */
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { useGameText, useT } from "@/context/LanguageContext";
import { TRACKS, trackStars, type At, type Availability, type GearVia } from "@/lib/availability";
import { weaponHref } from "@/lib/equipment-ref";
import { itemHref } from "@/lib/item-sources";
import type { ItemSource } from "@/lib/min-rank";
import { questHref, type Quest } from "@/lib/quests";
import { slugify } from "@/lib/slug";

const link = "text-white underline-offset-4 hover:underline";
const cell = "pb-[1.3rem] align-baseline";

function AvailabilityTable<V>({
  availability,
  label,
  via,
}: {
  availability: Availability<V>;
  /** The table's accessible name. */
  label: string;
  /** What decides it on a track, or null when nothing does. */
  via: (at: At<V>) => ReactNode;
}) {
  const ta = useT().equipment.availability;
  return (
    <table aria-label={label} className="border-collapse leading-tight">
      <tbody>
        {TRACKS.map((track) => {
          const at = availability[track];
          if (!at) return null;
          const { g, stars } = trackStars(track, at.tier);
          return (
            <tr key={track} className="[&:last-child>*]:pb-0">
              <th
                scope="row"
                className={`${cell} pr-[1.6rem] text-left font-normal whitespace-nowrap text-stat`}
              >
                {ta.tracks[track]}
              </th>
              <td className={`${cell} pr-[1.6rem] text-right whitespace-nowrap text-white`}>
                {ta.stars(stars, g)}
              </td>
              <td className={`${cell} text-small whitespace-normal text-muted`}>{via(at)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** A list of item names, each linked to its page. */
function ItemLinks({ names, joiner }: { names: string[]; joiner: string }) {
  const game = useGameText();
  return names.map((name, i) => (
    <Fragment key={name}>
      {i > 0 && joiner}
      <Link href={itemHref(name)} prefetch={false} className={link}>
        {game.name("item", name)}
      </Link>
    </Fragment>
  ));
}

/** What decides when gear can be made on one track: the material or upgrade, and what it also takes. */
export function GearReason({ at: { via, also } }: { at: At<GearVia> }) {
  const t = useT();
  const game = useGameText();
  const ta = t.equipment.availability;
  const decides = !via ? null : via.kind === "material" ? (
    <ItemLinks names={[via.name]} joiner="" />
  ) : (
    ta.upgrade(
      <Link href={weaponHref(via.type, slugify(via.name))} prefetch={false} className={link}>
        {game.name("weapon", via.name)}
      </Link>,
    )
  );
  const extra = also?.length ? ta.also(<ItemLinks names={also} joiner=", " />) : null;
  if (!decides) return extra;
  return extra ? (
    <>
      {decides}, {extra}
    </>
  ) : (
    decides
  );
}

/**
 * When a weapon, armor piece or decoration can first be made: the earliest
 * star at which everything it takes can be had, which isn't when the smithy
 * lists it. Armor shows that too: its key materials (`keys`), found once.
 */
export function GearAvailability({
  availability,
  name,
  keys,
}: {
  availability: Availability<GearVia>;
  name: string;
  /** The materials whose finding lists it in the smithy. */
  keys?: string[];
}) {
  const ta = useT().equipment.availability;
  return (
    <div className="flex flex-col gap-[1.3rem]">
      {keys?.length ? (
        <>
          <p className="text-small text-muted">
            {ta.listed(<ItemLinks names={keys} joiner={` ${ta.and} `} />)}
          </p>
          <p className="text-small text-muted">{ta.madeFrom}</p>
        </>
      ) : null}
      <AvailabilityTable
        availability={availability}
        label={ta.tableLabel(name)}
        via={(at) => (at.via || at.also?.length ? <GearReason at={at} /> : null)}
      />
    </div>
  );
}

/**
 * Where an item is first had. Quests link to their pages once the quest list
 * has loaded; monsters, to theirs when the item's sources name them.
 */
export function ItemAvailability({
  availability,
  name,
  quests,
  monsterHref,
}: {
  availability: Availability<ItemSource>;
  name: string;
  quests: ReadonlyMap<number, Quest> | null;
  monsterHref: (name: string) => string | undefined;
}) {
  const t = useT();
  const game = useGameText();
  const ta = t.equipment.availability;
  const shops = t.items.shops.names;

  const quest = (id: number) => {
    const q = quests?.get(id);
    if (!q) return null;
    return (
      <Link href={questHref(q)} prefetch={false} className={link}>
        {game.quest(q.id, "title", q.title)}
      </Link>
    );
  };
  const monster = (name: string) => {
    const href = monsterHref(name);
    const text = game.name("monster", name);
    return href ? (
      <Link href={href} prefetch={false} className={link}>
        {text}
      </Link>
    ) : (
      <span className="text-white">{text}</span>
    );
  };

  return (
    <AvailabilityTable
      availability={availability}
      label={ta.tableLabel(name)}
      via={({ via }) => {
        if (!via) return null;
        switch (via.kind) {
          case "reward":
            return ta.reward(quest(via.quest));
          case "monster":
            return ta.monster(monster(via.monster), quest(via.quest));
          case "gather":
            return ta.gather(
              <span className="text-white">{game.name("map", via.map)}</span>,
              quest(via.quest),
            );
          case "combine":
            return ta.combine(<ItemLinks names={via.ingredients} joiner=" + " />);
          case "trade":
            return ta.trade(<ItemLinks names={[via.give]} joiner="" />);
          case "shop":
            return <span className="text-white">{shops[via.shop] ?? via.shop}</span>;
        }
      }}
    />
  );
}
