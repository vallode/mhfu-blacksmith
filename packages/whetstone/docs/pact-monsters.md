# Hunter's Pact: the monster pacts

The [Hunter's Pact](pact.md) penalties that change the quest's monsters:
Hunted, Frenzied, Unseen, Cloaked, Added monster and Infested. Their weights
are in the pact page's table. An online quest's pacts are voted on: see
[Online quests](pact-online.md).

## Hunted

Hunted keeps every large monster in the quest after the hunter: it knows of
them without seeing them, comes to their area, quicker on the way, and stays
while they're there. It sets off as soon as the hunter leaves Base Camp,
whatever it was at, though one in the air lands first. Base Camp is safe, from
Dire monsters that follow too. One setting off after the hunter as they come back is turned
back ([Turned back](monster-chase.md#turned-back)). A monster whose species has no path to the hunter's
area (the dromes keep to three areas of a map) goes about its own business
until they're somewhere it can go, and one that hasn't reached them in a minute
and a half leaves off until they change area. It isn't offered on a map that's only
a camp and one area, nor against the fortress siege monsters or Yama Tsukami, whose script waits on
its quest. Online, only the console that runs a monster (`+0x6DB`,
[Flutes](flutes.md)) sends it anywhere, for Dire monsters too.

Three things of the game's kept a monster from setting off (watched live,
headless, on the EU disc):

- One aware of a hunter who isn't in its area is held where it stands
  (`monster-chase.md`, [Held while aware](monster-chase.md#held-while-aware)).
- Made aware, it first finished what it was at: roaming, for up to half a
  minute, or walking to another area. So once for each pair of areas (its own
  and the hunter's) its AI goes back to state 0 (`rf_chase_restart`,
  `blob/chase.c`), and one standing about in a long idle move is made to think
  at once (`+0x4B5`). One in the air, taking off or landing is left to finish:
  without its route it drifted about and never came down.
- The dromes, Blangonga, Bulldrome, Diablos and Monoblos don't leave when their
  area time runs out: once aware, their scripts stand still and leave only on a
  call to move on. Hunted makes that call itself while they're apart, with the
  wait before a new area's calls count (`+0x54E`, op `29`) run out. These are
  the species with set 4 (`emChunk` `+0x152`) of the game's reasons to call one
  (0x09BCCA88, 8 bytes a set, limping first), which has the one reason. No other
  species is called: they leave on their area time, sooner than when called, and
  a script can answer a call in some maps' areas only. Daimyo Hermitaur's does
  in the Jungle's, and in the Desert's wandered where it was for as long as the
  call stood.

Basarios, disguised as a rock, isn't after the hunter until it's woken: the
script it hides by forgets them each time round (op `40 00`), and never leaves.

The exit such a monster takes (op `3F`) is changed to the one on the shortest
way to the hunter, as for Dire monsters (`blob/chase.c`).

While it's after the hunter, the game's own calls for a monster to move on to
another area are held off: its call priority (`+0x53D`) is kept at 0xFF,
above the game's highest (0x90), so the check before its AI (EU 0x09AD0CF8)
makes none, and a standing call (`+0x544`, reason `+0x545`) is cleared. The
species' scripts answer a call by walking off (op `1b 00 01`, then a jump to
an area). Without this, Bulldrome, which fights only in three areas of its
own (`emChunk` `+0x1A8`: stages 0x60, 0x74, 0x9F) and is called away from
any other once it limps, or any monster another calls away, walked off as
soon as it reached the hunter, was sent back, and walked off again. So a
Hunted monster doesn't limp off to rest while the hunter is about. The
priority is given back once Hunted leaves the monster be (the hunter in Base
Camp, after it gave up, the monster down, or the quest over), and kept while
the hunter is between areas.

A species only passes through some areas of a map, and the game doesn't
let a monster sense anything there, Flash Bombs among it. One Hunted brings
to such an area to fight is given its sight there all the same, so a flash
blinds it (`monster-ai.md`, [Out of its areas](monster-ai.md#out-of-its-areas)).

## Frenzied

Frenzied makes every large monster that enrages do so sooner and stay enraged
longer, as a Dire monster's rage does (`monsters.md`, "Dire monsters"): its rage
meter needs half (2) or a quarter (3) of its usual threshold, and the rage
lasts half again (2) or twice (3) as long. Monsters that don't enrage are
unchanged, and it's only offered where one is in the quest. With a Dire monster, the
lower threshold stands and the rage lengths multiply. No window holds two
Frenzied.

## Unseen

Unseen fails the quest, as time over does, the moment a large monster knows
of the hunter, by sight or a hit. It's only offered where the quest is won
without one: a delivery or a slaying of other
monsters, with a large monster about, starting in Base Camp, on a map of
more than a camp and one area. No window holds it with Hunted, monsters'
attack, or Capture or nothing.

## Cloaked

Cloaked fades every large monster of the quest to a faint shimmer, as
Chameleos turns invisible, for the whole quest: over about a second to an
eighth of its opacity, with a slow two-second shimmer over that. It shows
again, fading back in, while it's down: asleep, paralysed, knocked out (the
ailment, `+0x521`), held by a trap, dead or captured. A trap's hold sets a
byte to 5 each frame, which then counts down by itself: `+0x5F0` in a pitfall,
`+0x5F2` in a shock trap or a capture's collapse (either is the game's own
"already in a trap", EU 0x09AD8588). A Diablos stuck in the ground by a Sonic
Bomb is in no trap: it's a reaction (action group 4) with frames left at
`+0x77A`. The shock trap's own frames, `+0x414`, can't tell: every timed move
counts there, and one cut short by a stagger leaves its rest behind for as
long as no other timed move runs. A cloaked monster isn't on the map, painted
or not (nor for the Bestiary's Sighting and Tracks), has no gauge or crown
under [Monster health](hud.md#monster-health), and the [Target
camera](camera.md#target-camera) can't turn to it. It's offered on any quest
with a large monster, at the weight of its hardest one, so a harder monster
pays more: 1 for the dromes, Yian Kut-Ku, Bulldrome, King Shakalaka, Vespoid
Queen, Daimyo Hermitaur, Gypceros, Hypnocatrice, Congalala and Blangonga; 3
for Rajang (and Furious), Tigrex, Nargacuga, Akantor, Ukanlos, Yian Garuga
(and Scarred), Gold Rathian, Silver Rathalos, Black Diablos, White Monoblos
and the elder dragons; 2 for the rest (`cloak_weight` in `blob/pact-quest.c`,
by emID).

Chameleos's own cloak can't be lent: it's in its model. Some of its meshes
carry a draw callback (the EBOOT's per-mesh dispatcher, EU 0x088C7B68,
calls its vtable `+0x68`, em59 0x09D26788), which scrolls their texture
(GE `TEXOFFSETU`) by a fade counter (`+0x7EC`, 0 to 32 frames; `+0x794` is
its cloaked flag, which motion events set and clear). So Cloaked draws its
own fade (`blob/pact-cloak.c`). It takes the scene's draw (hook 8, as the
[Hunter silhouette](hud.md#hunter-silhouette) does): each cloaked monster in
the solid layer is drawn by an object of the pact's in its place, which has
it draw itself and then rewrites the GE commands it made. Each mesh's
material alpha (GE `0x58`, the model material's diffuse alpha, which every
mesh sends) is scaled to the cloak's, blending is turned on by the game's
alpha blend for meshes drawn without, and the alpha test's reference is
scaled with it, so fur keeps its shape. The blend, its mode and the alpha
test are put back as the monster left them. It writes no depth while faded
(GE `0xE7`), so what's drawn after it and behind it still shows through
rather than leaving a hole of its shape; the monster's own meshes aren't
sorted against each other then, which at a shimmer doesn't show. After it,
the blend, its mode and depth writes are put back as the monster left them,
or as the game usually has them (blending off, the alpha blend, depth
written) where it set none. Commands it can't rewrite (a jump, a branch or
a list's end among them, or more than 0x4000 words) are drawn as they are.
The map hides it through its per-monster test (EU 0x08844578), whose
three calls the pact takes, as Sighting does.

## Added monster

Added monster ("Added monster: Rathalos") puts another large monster in the
quest, out from the start beside the quest's own, and the quest then needs
it hunted (slain or captured) too: it's the quest's second goal, and both
must be met. At weight 2 it's of the quest's tier, the tiers Cloaked weighs
by (its hardest monster's: easy, middling or hard); at weight 3, of the tier
above. A window offers one of the two, never both.

It's only a monster the disc's own quests put on that map at that rank,
with a start of its own there (not one drawn from the quest's list), so it
knows its way about; it starts where that quest starts it, at the quest's
own level. It's never the quest's own species, nor Fatalis or a siege
monster (Lao-Shan Lung, Ashen, Shen Gaoren, Yama Tsukami). It isn't offered
on a Training School, Challenge, Treasure or Subjugation quest, online, nor
where the quest's second goal is taken, a monster is already out beside
the first (a quest of two at once), or the first goal is a Paw Pass Ticket's
(a horde quest, which time over wins). No window holds it with Break (whose goal
it takes) or Unseen, nor with Capture or nothing where it can't be captured.

Vespoid Queen is out from the start too, though most of her own quests hide
her until enough Vespoids are killed. Her record's `+6` (s8, the unit's
`+0x492`) is how many: 30 in quests 2013, 3007 and 11004 (read at EU
game_task 0x09B0F2DC and 0x09B11AFC), and 0 in 3002, where she comes out at
once. The Added monster's copy has 0. She also waits at a height of 2,500,
over a place other monsters start at on the ground, so she takes their
height there (`outAtOnce`, `src/patches/pact-added.ts`); a record that waits
where none starts isn't used. King Shakalaka's `+6` counts Shakalakas the
same way (10 in 3006 and 11002, 0 in his other five; 0x09B52014 and
0x09B528BC), and is cleared too, but only as a safeguard: every map the pact
can add him on has a record of his with 0 first.

The game runs a quest's large monsters as two tracks (quest `+0x768` and
`+0x794`, 44 bytes each): each table of the file's large monsters (a wave)
gives its first record to track 0 and its second to track 1. As the quest
starts (EU 0x08869904, after the departing load), the tracks are cleared and
filled from the tables (0x0886DB0C); the memory for each track's models and
sounds is set aside, sized for its largest (0x08870D40, 0x08871DCC); and the
overlay that the first wave's preload list names is loaded (0x08871444).
As the quest's opening fades in, the quest start's spawn (0x08871BC4, called
from `game_task`) spawns every record on the first wave's list at once: both
tracks' first monsters come out that way. Every frame after (0x0886A648,
called from 0x0886B2F4), a track whose unit slot is empty and whose
current wave isn't loaded yet (its "load requested" byte, `+0x25` + the
wave, still 0) has that wave's species loaded and spawned: the waves after
the first.

So the monster has to be in the file before the quest starts, which is
before the window opens. It's picked when the quest is departed on (the
quest load hook), and goes on track 1 of a quest whose tables never use it:
the file's tables point at a copy whose first wave has a second record (the
offsets wrap round to the blob's memory, as the details' do), and its
preload list names it too. Until the pact is sealed it's held, at both
calls, which come through hook 8: the quest start's spawn runs with the
copy's list ended after the quest's own record (and the record put back for
track 1 after), and the per-frame call with track 1's "load requested" byte
set. Sealed with the pact, it's let out at the next per-frame call by the
game's spawn (EU game_task 0x09AB2958, spawn(monsters, record)), the call
the quest start's spawn makes for each record on its list, so it comes out
as a quest's second monster does. It isn't let out by clearing the byte:
the per-frame call then sets it up as a later wave's monster, and one let
out that way froze the game as it came into the hunter's area (A Swarm of
Hermitaurs with a Velocidrome, seen in PPSSPP: the screen filled with
garbage and the GE was handed bad addresses), where the game's spawn
didn't. The spawn gives a large monster the first free unit slot, and each
track's per-frame call looks for its monster in its own (0 and 1), so while
the quest's own monster is still to come, it waits for it, two minutes at
most; with no slot free it tries again the next frame. Once it's out, the
per-frame call finds it in slot 1 and leaves track 1 be. Without the game's
spawn found, no Added monster is offered. Without the pact, or on a quest whose window doesn't open, the track is
emptied. The pact's own
readings of the quest's monsters (Cloaked's weight, the rewards, Capture or
nothing) leave it out until it's out.

What the game can hold at once comes from the disc's own quests
(`src/patches/pact-added.ts`). Two monsters out together need the same
`emNN.ovl`, or one of them none (`OVERLAY_GROUPS`); beside a quest whose
first track changes overlays from monster to monster, only one that needs
none comes. And the two tracks' largest models (DATA.BIN `emmodel/emNN.pac`)
and second sound files are no larger than the largest of that map's quests
with both tracks in use take; a map with no such quest (the arenas) takes no
Added monster. The finder and the tables work on EU, US, JP and FUC.

Its track's model also takes one of the four model slots the game shares
between the large monsters and an area's small monsters (EU 0x08870E88
loads an area's preload list into the slots the tracks leave), from the
quest's start, whether the pact is taken or not. So it's only added where
every group of small monsters the quest's file lists, in each spawn set and
area, names two species or fewer. An area that needed a third (Jungle
Menace's area of Vespoids, Hermitaurs and Felynes) loaded one species
too few, and the game's spawn, which doesn't check, crashed reading its
model as the hunter went in.

In 12 stages the game loads a species of its own first, em 10, whatever the
area's list says (EU 0x08870F40, by stage: 1, 16, 41, 54, 92, 101, 110, 148,
151, 194, 205 and 227), and it counts as one of the two. The Desert's area
148, with two on its list, crashed the same way without it (quest 10212,
found by the hunting bots); so Infested doesn't copy that group either.

Its model and sound, loaded from the quest's start, also take room in the
game's load arena, which the stage and an area's small monsters share, with
little to spare: about 580 KB in a quest with small monsters. So no area
loads more than the disc's own quests load there. A stage's room is the most
any of them loads while the hunter is in it: both tracks' largest model and
sound, and the models of the area's largest group of small monsters. The
monster is only added where, in every spawn set and area of the quest, the
quest's own monster, the Added monster and that area's small monsters stay
within the stage's room. Without it (2026.12.16), a quest whose areas hold
large small monsters, like the Desert's Cephalos or the Swamp's Conga, froze
or crashed as the hunter went into one, the pact taken or not.

## Infested

Infested ("Infested: small monsters keep coming", weight 2) keeps the quest's
small monsters coming. One killed is back 20 seconds of quest time later,
where it first came out, while the hunter stays in its area; leaving and
coming back lets out all of the area's again, as the game does. None runs
out, however many are killed; where an area has groups that follow one
another, the earlier ones run out as they would, so the next comes, and the
last never does. And every area the map has small monsters in,
in any of the disc's quests, has them in this one, but the Base Camp: an
area the quest leaves empty (or lists with none in it) gets the group the map's quests put there most
(`src/patches/pact-infest.ts`), 24 areas a map at most. The map's
herbivores (Kelbi, Mosswine, Aptonoth, Apceros, Anteka, Popo) become its
most common small monster that attacks: a raptor or pelagus where the map
has one (Velociprey, Genprey, Ioprey, Giaprey, Bullfango, Blango, Conga),
else Hornetaur, Hermitaur, Ceanataur, Vespoid or Remobra. Not where a goal
is a delivery, which may ask for what only the herbivores give (Kelbi
Horns, say). It isn't offered
online, on a Training School, Challenge or Treasure quest (IDs 20000–22999
and 61000–61999, header ranks 3 and 4), where a goal is to hunt a small
monster or one of the header's two triggers (`+0x28`, `+0x30`) counts a
small monster's kills (more would only help: quests 10 and 1018 deliver
what such a trigger lets out), on Snappy Litter! or an endless hunt (whose
own monsters need the free slots, as Added monster leaves them be), against
a siege monster (Lao-Shan Lung, Ashen Lao-Shan Lung, Shen Gaoren, Yama
Tsukami) or on their maps, the Fortress and Tower 2 (no quest there has small
monsters in more than one area, so there are none to copy), nor where small monsters would be in
one area at most. Nor beside an Added monster the quest holds (see Added
monster): its model and sound are loaded whether its pact is taken or not,
and its room was measured against the quest's own small monsters, which
Infested swaps for others and adds to. Nor, for the same reason, on a quest
that was loaded with an [emergency's](emergency-quests.md) monster.

How the game runs them (EU EBOOT):

- The quest object's `+0x718` points at the file's three spawn sets, `+0x20`
  is the one in use. Loading the quest (0x08869D84) sets it to the file
  plus header `+0x18`, so the file's own start where that's 0 (the pact
  then starts from no sets); nothing else writes it. `+0x71C` is another
  list, of record groups the setup and a kill's lookup read too
  (`overrun.c` adds its pack there), not a copy of `+0x718`'s. A set is a list of areas, each
  `{ u32 stage, u32 0, preload list, records }` (offsets from the file),
  until a stage of 0 (0x088697D4 finds an area's, through `+0x718`, as the
  kill's lookup, the leave's reset and the group chain all do). A record
  whose emID is 0xFFFE starts another group. An area's entry points at its
  current group: going in (0x0886D374), if every record of it is killed or
  slain (`+0x2E` & 5) and a 0xFFFE follows, the entry is moved on to the next
  group and the next preload list.
- Going into an area loads the species its preload list names (0x08870E88)
  into the model slots the two tracks of large monsters leave: four in all,
  so an area takes two species at most beside two tracks. Then every record
  not slain is let out with the game's spawn (0x088714F8, spawn(monsters,
  record), game_task 0x09AB2958), which sets its `+8` to the area. Nothing
  comes out while the hunter stays.
- A kill (0x0886AB7C) counts the record's `+4` down: with some left its
  state (`+0x2E`) is 4, killed with more to come, else 1, slain for good.
  Leaving the area (0x088718F4, 0x0886D2E4) turns 4 back into 2 with its
  health (`+0x32`) unset, so it's out again next time. A record out keeps
  its state, 2, and its slot (`+0x34`).
- The quest's setup (0x0886DC68, 0x0886D5E4) gives each record state 2,
  health -1, slot 0xFF, an index (`+0x2C`, by which and the slot a kill
  finds its record, 0x0886DD3C), size 100 (`+0x30`) and a flag from its
  species (`+0x35`, bit 2 of game_task's species table `+0x5C`). The spawn
  copies the index to the monster as a halfword (`+0x4AC`, 0x09AB2CC8) and
  the lookup compares the two as halfwords.
- The game tallies the quest's small monsters by species (0x08873554, from
  the quest's load and game_task): it walks every set's records through
  `+0x718`, marking each index in a 512-bit map at the quest object's
  `+0x56C` so a record listed in several sets counts once. Past it are the
  quest's own fields, so no index may reach 512.

Sealed, the pact copies the sets into the blob's memory, with each donor
area set up as the quest's setup would (indexes from 0x100 to 0x15F: past
any quest's, which has 70 records at most, and Snappy Litter!'s pack, from
0x40, and inside the tally's map), and points
`+0x718` at the copy; the last group's counts go to 99 and back up whenever
they're under 50. The copy is made only where the quest's file is in memory;
where it isn't, the pact isn't sealed or paid for.

The swap is the emID: a record is the same for every species but that
and the halfword after it (0 on most aggressive ones; the herbivores' 1–3
aren't kept), with the species' flag (`+0x35`) given again. Each group's
preload list (the area's `+8`, then 16 bytes on for each group after)
names the hunter once in the herbivores' place, so an area never names more
species than it did and still fits beside the large monsters. The quest
file is changed where it's loaded, which the sealed pact already has read
again for the next quest. The area the hunter is in when it's sealed has
its herbivores' models loaded and maybe out, so it's swapped only once
they've left it, before the game loads it again on their way back. Each quest frame it looks at the hunter's area: a record
killed (state 4) is noted with the clock, and 600 ticks later (20 s) its
state is 2 and health unset again and it's spawned; with no free slot it
tries again a second later. The Base Camp is the map's first stage
(Hunted's stage lists): without them no area is added.
