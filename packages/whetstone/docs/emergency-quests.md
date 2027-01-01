# Emergency quests

`quests.emergency` may offer a second, harder hunt once a High or G Rank
hunt of large monsters is cleared alone. As the hunter goes on to the
rewards the quest-giver may hold them back: the game stops, and a window
offers the second hunt over the quest's card, on the same map.

The first hunt's rewards are the stake. Stay and win, and they're paid
twice over, with the second hunt's own rewards and one of the second
monster's four rarest parts at that rank on top. Items and equipment from a
[pact](#the-pacts) are paid once. Stay and lose, and
nothing is paid: the hunter goes home as from any failed quest. The first
quest counts as cleared either way.

The chance is 5%, 3 points more for each such hunt cleared without an
offer; the tenth without one is sure to have an offer. The count is kept
in the save and starts again after any offer, taken or not; a hunt that
can't have one doesn't count. There's one offer a quest.

Staying means a hunt of 20 minutes on the same map, and the faints already
used still count: the game counts faints by cutting the quest's reward
money, and the second hunt starts with what was left, without what the
first one's [Dire monsters](monsters.md#dire-monsters) added, which the stake has. Going home pays the
first hunt's rewards as usual, and so does a hunter who falls while the first
monster's body is still being cleared away; from then on a faint is the second hunt's. The zenny of a win stops at 999,999, the
screens' six digits.

Left out, and not counted towards the odds:

- Low Rank hunts. Gathering quests, deliveries and small-monster hunts:
  the goal must be a hunt, of the last monster on the quest's first track.
- Hunts that fail or run out of time: only a cleared one gets the offer.
- Arena and Training School quests, which lend the School's own gear.
- Hunts whose last monster is a [siege monster](sieges.md).
- [Endless hunts](quests.md#endless-hunts),
  [Snappy Litter!](quests.md#snappy-litter) and
  [swarms](online-hall.md#swarms).
- Hunts whose first track has all five waves in use, with no room for one
  more.
- Hunts whose next faint would end them, with no reward money left to
  count faints by.
- Any hunt with others online: an emergency is offline only, as the
  party's games all have to go on together.
- Hunts that no kind below fits in memory.

## What comes

Five kinds of second hunt. Which one comes is drawn by odds among those
that fit in memory; a kind that doesn't fit is left out, and its share
goes to the rest.

| What comes       | Of 100 | How much tougher than the quest's own        |
| ---------------- | ------ | -------------------------------------------- |
| The mate         | 35     | 30% more health, 20% more attack             |
| The intruder     | 20     | 30% more health, 20% more attack             |
| The Dire monster | 25     | a Dire monster's own, which is more          |
| The pack         | 17     | each as tough, 20% more attack               |
| The elder        | 3      | the health it was left with, 20% more attack |

What fits is what the Hunter's Pact's [Added monster](pact-monsters.md) is
held to: the monster's model and sounds must fit beside the quest's own on
its first track. Without the pact's tables there's only the Dire monster. Each
comes at the quest's own difficulty: the record's level is the quest's own
last monster's.

- **The mate** is the last monster's partner, for those that have one:
  Rathian and Rathalos, Pink Rathian and Azure Rathalos, Gold Rathian and
  Silver Rathalos, Diablos and Black Diablos. A mate
  no quest on the map has comes by a record from any map, walked to this
  one as [Monsters roam any map](monsters.md#monsters-roam-any-map) walks
  a monster. One that quests have on the map's day or night twin finds its
  own way: its AI knows both.
- **The intruder** is one that no quest on the disc has on the map:
  Tigrex, Nargacuga or Diablos, walked in the same way. A monster walked
  in starts where the quest's own monster does, or where any other on the
  map does.
- **The Dire monster** is a monster of the map's own at the hunt's ranks, or the
  quest's own last monster, and is always an
  [Dire monster](monsters.md#dire-monsters): its boost is its own, which is more
  than the others get. The quest's own doesn't come again where it's one the
  Added monster leaves out (the Fatalis).
- **The pack** is three or four of a smaller monster at once: the dromes
  (Velocidrome, Gendrome, Iodrome, Giadrome) come in fours, and Bulldrome,
  the Yian Kut-Kus and Daimyo Hermitaur in threes. One comes as the
  hunt's own; the rest one at a time once it's out, each as tough as it,
  and the goal counts them as they come. When the units' heap has no room
  for another, or ten seconds pass without the next coming, the rest are
  given up and the goal keeps the ones that came.
- **The elder** is one of the five elder dragons below, that the hunter
  has met. An elder's own quest gets no elder. The goal is
  the game's own, and the dragon's health is the save's; see below.

Whether a hunt has an offer, and of what, is settled as the hunt is
departed on: the game sizes the room for a track's models and sounds by
its largest as the quest starts, so the wave has to be in the quest's
tables before they're read. In `blob/emergency-kinds.c`, `plan` (the quest
load hook) sees the quest's tables as they're decrypted, `choose` picks
the kind and its monster, and `put_by` takes the wave off the track again
on the quest's first frames. The monster's wave is written into a copy of
the file's tables, which the quest reads as its own; once the tracks are
filled the file's own tables are put back, so nothing else sees the copy,
which stays as the quest's load list, where a kill finds its record. The
odds of the offer itself are rolled at the same time, from the save's
count as it stands.

## The elder

The elder dragon is the game's own system: the game keeps its health in
the save between quests, and the second hunt only has to be made an
elder's quest and given the elder's goal. What it found (EU addresses):

- The save keeps a table at save + 0x6A54A: five rows of ranks (Village
  stars 1-6 and 7+, Guild stars 1-5, 6-8 and 9+), eight elders a row, each
  {s16 health left, u8 broken parts, u8}. The elders by species, a table
  at 0x089A8184: Kushala Daora, Rusted Kushala Daora, Lunastra, Teostra
  and Chameleos, then Fatalis, Crimson Fatalis and White Fatalis. The
  offer's elder is one of the five; the Fatalis family never comes.
- Full health by row is at 0x089A818C, and a floor it comes back with at
  0x089A81DC. The loader (0x088727CC) reads a dragon's health as it comes,
  when the quest object's flags (+0x28) have 0x80, and puts full health
  where it has none. The quest's end writes the health back (0x08872980),
  0 for a slain one.
- The goal is flags 0x18004 with a count n. It's met (checked each frame,
  0x0886E36C) once the dragon has lost n x 100 health since the quest
  began (its health as the quest began at quest +0x114, the dragon at
  quest +0x720) and half the time is gone, or it's slain. One with less than that left can
  only be slain. Every elder
  quest's n is a third of full health, and so is the offer's. Then "The
  injured elder dragon fled." shows, and the camera follows it off.

So only an elder the hunter has met comes: one with health left in the
save, or one slain before (a slain one comes again at full health). One
left wounded at the hunt's own ranks comes first, with the health it has
left; what's left of it is saved for next time. The quest is made an
elder's as the second hunt goes on, and the goal is put in once the dragon
is out (`want_elder`). `src/patches/elder-health.ts` finds the save's
table by the loader's code.

## The pacts

The pacts sealed on the first hunt stay in force in the second, which gets
no [pact](pact.md) window of its own. What was about the first hunt's
monster is over: the Break a part pact's part counts as broken, Capture or
nothing lets go of a monster that can't be captured. For one that can, a trap
that works and 2 Tranq Bombs, for each of a pack, go in the supply box as
[at the first hunt's start](pact.md), and the box opens at once, though most
of these quests' supplies come late (the quest's `+0x12D`, which refuses
every take until then). Offline no other game goes by its slots, so what was
taken and the first hunt's traps are cleared from it, then spare copies of
its supplies where there's still no room. A curse, which the
first hunt's end lifts, is laid again, and the quest's zenny
is put back as the hunt left it: a faint cut in its last frame counts, a bonus
as it ended doesn't. The quest's reward draws are rolled again,
so the pacts' rewards go on as at the first hunt's start.

Infested isn't offered on a quest that has an emergency's monster loaded,
whose room it would need.

The Time limit pact cuts the 20 minutes as it does a quest's own: to 7
minutes where it leaves a third, 4 where it leaves a fifth. An elder then
[stays until the last seconds](pact.md), not half of them.

What the reward screen tints as the pact's (its items, and the quest rewards
it adds, which the second hunt's roll has again) and the pact's equipment are
staked with the rest, but not doubled: paid once on a win or on going home,
and lost with everything else on a loss. The zenny a pact pays is part of the
quest's, and doubles with it.

## The offer

The offer pauses the game and hides the HUD, as the Hunter's Pact's window
does, and the buttons are kept from the game while it's up. The card, on
the game's parchment, has the monster's name and portrait, the map's name,
the time limit, the faints left, and the quest-giver's words for what came
("An elder dragon is passing! Drive it off, and we are all safe. Will you
stay?"). Its win line reads "Quest rewards x 2, and" the rare part by its
icon, with four "?" beside it.

The first hunt's rewards sit beside the card as the reward screen lays
them out, each tinted by [where it came
from](quests.md#reward-screen-categories), with the zenny the first hunt
pays. About two in seven are revealed, one at least; the rest are "?", a
gold "?" one of the first monster's two rarest parts at that rank. Left
and right go along the rewards, up and down choose between Accept
and End Quest. The menu starts on End Quest, the rewards on the first rare
one, and confirm waits 20 frames, so a press meant for the hunt decides
nothing.

## How it works

`blob/emergency.c` holds the quest's end at the last frame of its wait
([Quest end](quests.md#quest-end)): not over the START menu, and an area
loading is waited out, but not for ever (240 frames). The rewards are
rolled there, once, by the game's own roll and every feature's rewards
callback, into the box the supply box uses, and the supplies are put back;
the endless hunts' code holds the pile and pays it. Going on puts back the
four places the game keeps that the hunt is over (the quest's state and
step, its byte +6, its script's step and the save's phase), and the
monster comes as a later wave of the quest's first track, as an endless
hunt's does: its models and sounds are the quest's own. The first
monster's body is taken away first, as the game does at a body's own end,
or waited for up to three seconds. The quest file's pay goes back to what
it was before [Dire monsters](monsters.md#dire-monsters) added to it, and the
first hunt's captures and broken parts are put aside, so the second hunt's
roll is its own; both are put back for the records at the end. The clear
is marked before the second hunt, so a loss can't take it back.

At the real end the game rolls the quest's rewards again: those are the
second hunt's. The pile held is paid twice over on a win (`rf_endless_pay`,
which pays what's tagged Pact once), on the endless hunts' bigger grid past
the box's 32 kinds, and the zenny and points likewise. The other features' callbacks don't run for it either way
(`rf_emergency_rewards` in runtime.c): they've counted this clear. What
the perks pay for the second monster itself (carves left out of reach,
Victory Spoils, a Hoard) is paid on its own (`rf_perks_second_rewards`).
[Hunt Statistics](hunt-stats.md) counts one cleared hunt won or lost, with
no zenny on a loss.

Abandoning the second hunt is the game's own Abandon Quest: it gives the
pouch back as it was before the first one, and pays nothing. As on a loss,
the first hunt was cleared by then, so what's counted by hunts (requests,
a weapon's hunts, the pacts' marks) stays counted; Hunt Statistics alone
has the quest as abandoned. The second monster itself isn't counted, by the
Request Board or by the weapon's history: the clear they count is the
first hunt's. Poogie's Lingering Luck is spent on the first hunt too, so
the second one's own rewards go without it.
Poogie's luck shows on the first hunt's rewards where they're in the box.
`blob/emergency-kinds.c` is the five kinds, `blob/emergency-window.c` the
window, and `src/patches/emergency.ts` finds the game's addresses; it goes
in only where the [Endless hunts](quests.md#endless-hunts) or the Guild
perks do, whose reward grid it pays with. Setting `always` in the blob (as
the hunt kit can) offers one after every hunt that can have it; `want`
fixes the kind.
