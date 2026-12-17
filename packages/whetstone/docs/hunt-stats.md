# Hunt statistics

`quests.huntStats` (on by default; off in randomfu) adds a page of what each
hunter did on the quest, a column a hunter or Felyne Comrade
(`src/patches/hunt-stats.ts`, `blob/hunt-stats.c`). The columns are named when
there's more than one.

## Where it opens

- **Over the reward screen**, with SELECT, as a box under the time left says.
  It never opens by itself, so the rewards come up as they always did. ×
  closes it. The reward screen's time runs on, so the page says how much is
  left.
- **On a quest**, from "Hunt Statistics" on the START menu's third page: the
  numbers so far. The game isn't stopped, and a blow closes the page.
- **In the village and the Gathering Hall**, from the same entry: the last
  hunt, until the next quest starts or the game is turned off. Nothing is
  saved.

L and R (or left and right) turn its five tabs, and it opens on the last one
shown on that quest. The game gets no buttons or
stick while the page is open, nor until what closed it is let go. With two or
more in the party, the most of each row is yellow, and the Attack tab has a
bar of each one's share of the damage.

## What each row counts

Attack:

| Row                 | Counts                                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------------------- |
| Damage dealt        | What hits took off monsters, large and small, perks and pacts included; a last hit counts only the health left |
| Share of the damage | Of the party's                                                                                                 |
| Damage a minute     | Over the hunter's time on the quest, not only in combat                                                        |
| Elemental damage    | The element's part of Damage dealt                                                                             |
| Bombs and shells    | Damage of the fixed kind                                                                                       |
| Average, Biggest    | The biggest is before a last hit is cut to the health left                                                     |
| Critical, Negative  | Affinity's roll, of the hits that have one: not bombs and shells                                               |
| Weak point hits     | The hits damage numbers show in orange ([Damage numbers](hud.md#damage-numbers))                               |

Effects: KO, poison, paralysis and sleep are the status built up on monsters
that can take it, as the status numbers show it ([Damage numbers](hud.md#damage-numbers)).
Finishing blows are large monsters', and small ones have a row of their own.

Defense:

| Row                   | Counts                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------- |
| Damage taken          | All health lost: blows, poison, heat                                                     |
| Times hit             | Blows only                                                                               |
| Health recovered      | All health won back, red health included; not what a faint gives back                    |
| Closest call          | The least health lived through                                                           |
| Longest without a hit | The quest's clock between blows                                                          |
| Evades                | Rolls and hops whose invincibility the Evade skills lengthen; not getting up from a blow |

Field: carves and gathers are the game's rolls, so one a carve, and for a
pickaxe or net one a swing. Drinks, food and whetstones count as they start.
A distance of 100 world units is written as a metre. Time in combat is the
time within ten seconds of a hit given or taken.

Quest: its time, the monsters slain and captured and the parts broken, the
party's totals and the reward.

A Comrade has "-" in the rows that can't be a Comrade's.

## How it counts

- **Hits** are the hit hook's, registered after every feature that changes a
  hit's damage. Critical, negative and weak point hits are the damage
  numbers' (`rf_hit_look`, `blob/rf-util.h`), and so are the poison,
  paralysis, sleep and KO (`rf_hit_statuses`, `blob/damage.c`), which are 0
  with [damage numbers](hud.md#damage-numbers) off.
- **Health** is compared frame by frame, as the game has no one place for
  damage taken. A loss of three or more is a blow, and so is a smaller one
  equal to the hunter's last blow (`s16` at hunter `+0x3B8`): strong armor
  takes a blow down to a point or two, as poison does. The first two seconds
  of a quest, and those after a faint, aren't compared.
- **Evades** are the calls of the roll's invincibility code (EU
  0x09A8B618), which Skin and Bone hooks too
  ([Guild perks](guild-perks.md)). Each of its five callers runs it in the
  evade's first step only, so a call is an evade. The timer it sets, `+0x35E`,
  also rises as a hunter gets up, so it can't tell.
- **Carves and gathers** are calls on hook 8, shared with the perks' by
  address.

## Online

Each disc counts its own hunter. Once a second, on a quest and its reward
screen, it broadcasts its running totals on a PDP socket of its own, port
20107 (PPSSPP adds its offset): `HST1`, the quest's ID, the hunter's ID, slot
and name, then every counter in order. As they're totals, a lost packet
costs nothing.

A packet counts only if it has that size and mark, is for this quest, and its
hunter ID is in the game's own record of a hunter on it. A hunter without the
page (an older release) has no column, and one who leaves keeps the last
totals heard. Two releases whose counters differ in number don't show each
other.
