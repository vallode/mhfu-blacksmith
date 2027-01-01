# Monsters

## Monster aggression

**Monster aggression** (`monsterAi.aggression`, `makeMonstersAggressive` in
`src/patches/monster-ai.ts`) leans the monsters' AI choices towards attacks:
the weighted choices in their AI bytecode that randomfu's `monsterAi.branches`
rerolls (randomfu's README, "Monster behaviour"; read with `readScripts`,
the same file).

- Which entries lead to attacks can't be read without a disassembler, so it
  is data (`src/patches/monster-attacks.ts`), worked out from the EU disc
  as `docs/monster-ai.md` describes: for each script file, the choices that
  mix attacks with other moves (2,156 in 17 files), by their index in
  `findChoices`, with one letter per entry.
- An attack spawns a hit that knocks the hunter back or stuns; walking
  contact (no knockback, no stun) doesn't count, and em54's aura object
  (Kushala Daora, Teostra, Lunastra) does. Choices with an entry nobody
  could classify are left alone (38, mostly Great Thunderbug, Fatalis, the
  Vespoids and Bulldrome), as are the 2 that Hermitaur and Ceanataur share
  but disagree on.
- Attack entries' weights are multiplied by 2 (`more`) or 4 (`relentless`)
  and the choice is scaled back to 32, every possible entry keeping at
  least 1. On a randomfu disc it runs after `monsterAi.branches`, on the
  rerolled weights.
- A file is changed only if its choices and their vanilla weights hash to
  what the data was made from; the EU and FUC discs both match.
- Shorter pauses: every large monster stands in its idle between moves at
  most 30 frames (`more`, one second) or 10 (`relentless`), as blob code on
  the code loader (`src/patches/aggression.ts`, `blob/aggression.c`, on the
  shared monster boosts of `blob/monsters.c`). The idle (action group 0
  playing motion record 1, every species' looping stand) otherwise runs to
  the end of its loop before the AI goes on: Tigrex's is three seconds,
  then it turns to its next move. The blob sets the monster's "think now"
  flag (`+0x4B5`) once the cap is up, which is what the idle sets when its
  loop ends. No flag for "has seen a hunter" was found, so a monster that
  rests while it wanders rests less too. It goes in where `game_task`'s AI
  gate and AI match the EU code (EU and FUC do); elsewhere the odds still
  change and the report says the pauses don't.
- Quicker recoveries and turns: once a large monster's move is past its
  last hit (or roar, wind or tremor), the rest of it plays 50% faster
  (`more`) or twice as fast (`relentless`); a turn (a short motion whose
  only hits are light contact) plays faster all through. The monster
  update sets its animation speed every frame from a percent bonus at
  `+0x769` (u8) that some moves set for themselves (Tigrex's charge); the
  blob raises it for the rest of the move, keeps a move's own bonus where
  it's faster, and puts the game's back after. Where each move's last hit
  ends is data from the EU disc (`src/patches/monster-motions.ts`, from the
  attack sweep the site's attack viewer uses), by species and motion
  record. Moves whose hits the game's code spawns (Tigrex's charge) and
  walks aren't listed, so they run as they did. Nor are the moves whose
  code does something after the sweep's last hit that a faster move
  loses or cuts short (`CODE_SPAWNED_TAILS` in `src/patches/aggression.ts`):
  the game checks a frame against a window as wide as the speed it has, so
  with the bonus alone raised the frames just past where the speed-up starts
  are never checked. Plesioth's land beam spawned its jet there and mostly
  never fired; so did Cephadrome's and Cephalos's sand spit, Khezu's and
  Lavasioth's projectiles, Kushala Daora's breath, Rajang's beam and an
  effect of the Fatalis. Others, from Kirin's bolt to Akantor's and
  Ukanlos's breath, hit after it. Every raise of the bonus (an elite's, a
  chase's, a siege monster's march) now goes through `blob/monster-pace.h`,
  which moves the animation back by the difference so nothing is skipped, and
  waits for the motion's own first step: an elite's 10%, set as a move began,
  took that step past frame 2, where Khezu's discharge starts its
  electricity, so an elite Khezu shocked with nothing to see. A move's next
  motion begins with the bonus still on, so the game's own is put back once a
  motion ends, as a new action is picked (its step, `+0x1D5`, is 0) and while
  one blends in (`+0xBE`). One case is left: a move that
  cuts a motion short for another with no blend takes that one's first step in
  the same tick, before the blob runs, with the bonus on. It goes in where
  `game_task`'s speed code matches the EU code; elsewhere the report says
  so.

Tried in game on the EU disc at four times: Giadrome was clearly more
aggressive. Species with walking contact and the elder dragons haven't been
played. The shorter pauses were played against Tigrex on the EU disc at
`relentless` (better, but its turns and some recoveries were still slow,
which the quicker recoveries are for). With the quicker recoveries too,
Tigrex's turns felt much better.

## Small monsters near a large one

What Whetstone adds to small monsters' aggression is undone while a living
large monster is in their area (`src/patches/calm-smalls.ts`,
`blob/calm-smalls.c`):

- Monster aggression changes the choices of Cephalos, Vespoids, Hornetaurs,
  Blangos, Congas and Shakalakas, which run a large monster's AI script. The
  large monster and the small one read the same bytes, so the blob takes the
  one call the AI makes for a weighted choice, and for a small monster near a
  large one writes the old weights in for that pick. Monster reach's part of
  the weights stays.
- Liver of Legend!'s Cephalos get the game's distance bands back in the
  species table while a large monster is in the hunter's area, and swim off
  from their next move on.

Velociprey, Bullfango and the other small monsters are never changed.

## Monster reach

**Monster reach** (`monsterAi.reach`, `keepMonstersInReach` in
`src/patches/monster-ai.ts`) makes large monsters spend less of the fight
out of reach: fewer flights and burrows, and less wandering off.

- Which entries take a monster into the air or underground is data
  (`src/patches/monster-reach.ts`), worked out from the EU disc as
  `docs/monster-ai.md` ("Out of reach") describes, in the same form as the
  attack data: 534 choices in 5 files that mix taking off or digging in
  (`L`) with other moves, and 3 of Fatalis's that mix landing (`B`) with
  staying up. That's Rathian, Rathalos and their kin (306), Diablos and
  Monoblos and their kin (145), Yian Kut-Ku and Gypceros and their kin
  (42), Fatalis and its kin (40) and Chameleos (1).
- `L` entries' weights are divided by 3 (`less`) or 8 (`rarely`) and `B`
  entries' multiplied, and the choice is scaled back to 32, every possible
  entry keeping at least 1. On the EU disc that takes Rathalos's chance of
  taking off, where a choice offers it, from 22% on average to 12% (`less`)
  or 8% (`rarely`), and Diablos's of digging in from 36% to 17% or 8%. It
  runs after randomfu's `monsterAi.branches` and `monsterAi.aggression`, on their
  weights, so it stacks with both; an entry that is both an attack and a
  takeoff is leaned both ways.
- A flight or a burrow, once started, is a fixed sequence in one entry, and
  no choice a flying monster makes mixes landing with staying up (outside
  Fatalis's three), so flights and burrows get rarer, not shorter.
- Every species that's a large monster in some quest (after
  randomfu's `questMonsters` changes, on a randomfu disc) fights in each area for longer before it leaves
  mid-fight. While it's aware of a hunter, its `+0x550` (s16, frames)
  counts down, and at 0 it leaves the area even while engaged (seen on the
  EU disc in PPSSPP: a Yian Kut-Ku took off and flew to the next area the
  moment it ran out, with the hunter right there). Entering an area sets it
  from the species' area-time list (`emChunk` `+0x1C0`: `{ s16 stage, s16
frames }` pairs, then `{ -1, default }`), plus 0 to 3 minutes the game
  picks. Most species stay 5 minutes by default, 1 to 10 in listed areas
  (Lunastra and Teostra nearly 18 in one of the Tower's). Every value is
  multiplied by 2 or 4, at most 27,367 frames (about 15 minutes), so the
  added minutes can't wrap the countdown, and never lowered. The 23 lists
  sit in `game_task.ovl` or the family's `emNN.ovl` (no other overlay is
  tried, as they all load at the same addresses); species that share one
  change together. A stage above 1000 gets none of the added minutes, so
  its time is capped at 32767 instead.
- The same monsters keep after a hunter they can't see for longer:
  its `emChunk`'s `+0x146` (s16, frames) is the time it stays engaged once
  the hunter is out of sight, after which it decides to walk or fly off to
  another area. It's 1800 frames (60 s) for most, 900 for the dromes and
  2700 for Yian Garuga; `less` doubles it and `rarely` quadruples it (at
  most 32767). Dire monsters change with their species.
- A file's flights change only if its choices and their vanilla weights
  hash to what the data was made from; the EU and FUC discs both match. The
  area times and engagement time change on any disc where they read.

## Khezu hunts by scent

**Khezu hunts by scent** (`monsterAi.scent`, `src/patches/scent.ts` and
`blob/scent.c`) has Khezu and Red Khezu, which have no eyes, find hunters by
smell. It's blob code.

- They notice a hunter in their area and within the range their sight had
  (5000 units), whichever way they face and whatever is in between. Not
  while they lie down, when the game narrows every monster's senses, or in a
  reaction that has it turn them off (`+0x4B6`).
- A Smoke Bomb's cloud doesn't hide anyone from them.
- The first time one is inside a Dung Bomb's cloud (within 3000 units, in
  its area), it loses every hunter for 10 seconds, mid-fight or not. In a
  fight it finishes its move first and the count starts after that, or 10
  seconds after the bomb at the latest. It turns and looks about (or searches
  from the ceiling) and stays in the area. A hunter who hits it is found
  again; the others aren't. The next Dung Bomb works for 5 seconds, and every
  one after that for 2.5. A cloud counts once, and the next quest starts over.

What the game does (EU disc; `docs/monster-ai.md`, "Senses"):

- Khezu sees as Rathian does: a 30° half angle to 5000 units, cut off by
  walls and smoke. It ignores Dung Bombs: only the Rathians, Rathaloses,
  Kut-Kus and Gypceroses react, while unaware, by leaving the area.
- Each frame a monster's update settles whom it sees (`+0x513`), then makes
  one call (0x09AC9B08, from 0x09AC5F38) that turns those into whom it's
  after (`+0x503`), and then runs its AI. That call goes through the blob,
  which adds the hunters it smells to `+0x513`, or while its nose is gone
  clears them from both, with their timers and aggro. Whatever wrote them
  before (the Provoker perk, say) loses to it.
- With nobody to go for, Khezu's AI searches (state 5 of its root's first
  table): three moves, then it takes off and leaves the area. So while its
  nose is gone the blob puts where the AI goes on (`+0x4CC`) back after each
  of those moves, to the search's start or to a look about (action 0.13).
  Then it ends the script, and the AI picks a state anew: the fight, with
  the hunter in range. A turn or step of the fight's ends it too, so the
  attack that would follow doesn't come.
- US, JP and FUC have Khezu's sight records unchanged and the code at their
  own addresses (`findScentSites` finds it). JP and FUC's Dung Bomb check
  keeps the cloud in another register, which the search reads as the same.

The search's script is the same bytes for both Khezus on the EU, US, JP and
FUC discs. That the AI stays in it, and goes back to the fight after, was
checked by running the EU disc's AI code with the blob, not in a test (the
tests have no game data).

## Dung Bombs drive monsters off

**Dung Bombs drive monsters off** (`monsterAi.dung`, `src/patches/dung.ts`
and `blob/dung.c`) has a large monster caught in a Dung Bomb's cloud leave
the area, whether or not it has noticed anyone. It's blob code.

- It loses every hunter and sets off for another area, in a few seconds to
  about 20 (some up to 40 while unaware). A hunter who hits it is found
  again. If it can't get out (Plesioth in its lake, say), it gives up after
  45 seconds.
- It works on every large monster that moves between areas. Not in the
  arenas (Fortress, Castle Schrade, the Arenas, Battleground, Moat Arena,
  the Peak), nor on Fatalis, Lao-Shan Lung, Shen Gaoren, Yama Tsukami,
  Akantor, Ukanlos, King Shakalaka or the Vespoid Queen.
- With [Khezu hunts by scent](#khezu-hunts-by-scent) on, the Khezus keep
  that option's Dung Bomb.

What the game does (EU disc; `docs/monster-ai.md`, "Senses"): only the
Rathians, Rathaloses, Kut-Kus and Gypceroses test for the cloud, and act on
it only while unaware (`+0x4B9`), by running the flight at their AI root's
`+0x38`. A monster that has noticed a hunter never leaves for dung.

The blob takes the same call as scent. While a monster is repelled it clears
the hunters it senses and zeroes its time in the area (`+0x550`), and once,
after any reaction, it sends the AI to state 2 of the root's first table,
where it decides what to do next. Doing that again whenever it went back to
the fight kept Diablos, Rajang and Copper Blangonga from ever leaving: their
state 2 starts a fight, and they leave from further on.

That large monsters then change area on the multi-area maps the quests put
them on, apart from some that stay put on certain maps even without a fight
(Plesioth and Basarios, say), was checked by running the EU disc's AI code
with the blob, actions ending at once or after 1.5 seconds, not in a test
(the tests have no game data). In the same runs without a bomb, most never
left a fight.

## Monsters roam any map

**Monsters roam any map** (`monsterAi.roam`, `src/patches/roam.ts` and
`blob/roam.c`) lets a large monster that a quest puts on a map it never
appears on in the game (an event quest's Tigrex in the Swamp) move between
that map's areas as it would on its own. It's blob code.

- Without it, a monster whose AI has no part for the map either stands in
  one spot once its time in an area runs out, hitting only what comes into
  reach (Tigrex in the Swamp), or flies off at the start to an area of
  another map and stays in the sky for the whole quest (Rathalos in the
  Swamp).
- A species that a quest on the disc puts on the map, or on its day or night
  twin, is left alone, as is one whose AI names an area of the map. So
  are Lao-Shan Lung, Shen Gaoren and Yama Tsukami, whose scripts wait on
  their own quests.
- Diablos and Monoblos, which only burrow between areas, dig from area to
  area of the map, coming up in the middle of the area they go to. They dig
  only out of an area the hunter isn't in, as on their own maps.
- Otherwise it needs the species' AI to move by route lists. Species that
  don't (Gravios, Basarios, the Blangongas, the Rajangs, the Plesioths, the
  dromes) still stand where they are once their time is out; single-area
  maps never needed it.

How it works is in [Areas on another map](monster-ai.md#areas-on-another-map).
Checked on the EU disc in PPSSPP, with an event quest in the Swamp: Tigrex,
Rathalos and Nargacuga move between its areas, and Diablos burrows between
them. The middle of an area is where it comes up on any map, and isn't
checked against each area's ground: only the Swamp has been played.

## Large monsters scatter small ones

`monsterAi.smallHits` (`src/patches/small-hits.ts`, `blob/small-hits.c`)
changes what a large monster's attack does to a small monster it lands on:

- It does its full damage. The game quarters every monster's attack on a
  monster but breakable rocks, so a large monster's attack of power 45 did
  11 to a Velociprey of 70 health; now it does 44.
- The small monster gets the game's call to move on, the one Kelbi make for
  themselves when an aware large monster is in their area. Kelbi, Anteka,
  Aptonoth, Apceros, Popo, Felynes, Melynx, Cephalos, Blangos and Congas
  answer it by running off (their AI state 3). The raptors, Mosswine,
  Bullfango, Vespoids, Hornetaurs, Remobra, Hermitaur, Ceanataur,
  Shakalakas and the Great Thunderbug have no script that answers it, and
  only take the damage.

Large monsters' hits on each other, and on the Veggie Elder and the miner
Wyverian, are left as the game has them.

What the game does (EU `game_sub` and `game_task`, read statically; the
call to move on checked headless on Melynx beside a Yian Kut-Ku):

- The attacks' check (0x09C41E58) tests each live attack against the
  monsters, then the hunters, and a hit on a monster (0x09C43458) is the
  same function for both. For a monster's attack it takes the attack's
  power (`+0x1E`) times `+0x77`/100, then quarters it (0x09C44A00) unless
  the target is emID 29. The sum goes into the part's damage (`+0x3B8`)
  just before the call hook 7 takes, and the target gets the attack's
  reaction (`+0x3CA`) and a hit to answer (`+0x285`), as from a hunter.
  Online, the console that doesn't run the target skips all of it
  (0x09C44ED8, `+0x6DB`).
- The call to move on (0x09AD0F70) sets `+0x544` to 1, the reason at
  `+0x545` and the priority at `+0x53D`, never over a higher one, and
  `+0x638` bit 0x10. Limping large monsters get it too. The AI reads it
  with op `1b 00 01` (0x09ABEC10), "if the call is 1", which only the
  species above have in their scripts. A Melynx that's aware takes state 3
  on its next decision, at once; unaware ones only when their current
  state comes back round to its decision, up to about ten seconds later.

## Small monster bodies stay longer

`monsterAi.smallBodies` (`src/patches/small-bodies.ts`) keeps every slain
small monster's body for at least a minute, as long as the dromes'. The game
gives some only 10 seconds, so in a pack of Giaprey the first bodies faded
before the fight was over.

| Monster                                            | The game     | With the option |
| -------------------------------------------------- | ------------ | --------------- |
| Velociprey, Genprey, Ioprey, Giaprey               | 10 s         | 60 s            |
| Hermitaur, Ceanataur                               | 10 s         | 60 s            |
| Remobra                                            | 10 s         | 60 s            |
| Cephalos, Vespoid, Hornetaur, Bullfango            | 30 s         | 60 s            |
| Blango, Conga (and Blangonga's other monsters)     | 45 s or 60 s | 60 s            |
| The dromes, Bulldrome, Apceros                     | 60 s         | as the game     |
| Kelbi, Anteka, Mosswine, Aptonoth, Popo, Shakalaka | 80 s         | as the game     |
| Vespoid Queen                                      | 90 s         | as the game     |

What the game does (`game_task`, EU addresses; the US and JP overlays
match):

- The monster factory's switch (EU 0x09AB15D8, jump table 0x09C0CCF8 by
  emID) gives each species its class's vtable (EU 0x089BC074 + 0xFC a
  class), and each class has its own death actions. Once the death motion
  ends, they set the body's timer at `+0x414` (frames, 30 a second) and call
  `death` (EU 0x09AC93D8), which registers the body's carve spot. Several
  classes pick the time by emID (`+0x1E8`), the large monsters of a class
  getting longer: Hermitaur and Ceanataur 300 frames against Daimyo's and
  Shogun's 1800, say.
- Each frame after, the action counts the timer down while the spot has
  carves left (EU 0x09AC9558); at 0 it frees the spot (EU 0x09AC9608) and
  the body fades. Carves not taken by then are lost.
- The short times are 20 `li` instructions in 8 code patterns (`SITES` in
  the patch, each with its EU addresses), found the same number of times
  on every disc. The patch writes 1800 into each; the other branch of each
  pick already sets 1800 or more. A class whose code doesn't match is left
  as the game has it, and the report names it.

The 20 carve spots are the game's (EU 0x0886CC24 registers them): with all
20 taken, a new spot frees the oldest, as in the game.

## Monster wounds

`monsterAi.wounds` (`src/patches/wounds.ts`, `blob/wounds.c`) rewards
hitting one part of a large monster, after Monster Hunter Wilds' wounds, but
without what players there most often complain of: monsters "constantly
staggered and tripped" by wounds bursting.

- **A wound opens** at a part's third flinch since its last wound. Spread
  hits never open one, and a monster has one wound at a time: another part's
  flinches meanwhile still count towards its own. None opens while a burst
  still bleeds (18 frames): the next flinch after opens it.
- **While it's open** hunters' hits on that part do 15% more. Like the
  burst, that extra brings no flinch closer.
- **It bursts** at the wounded part's next flinch: the monster takes that
  part's flinch threshold more. The burst adds no flinch, trip or
  knockdown of its own. It only rides on the flinch the hit already earned.
- **It heals** after a minute without a burst, fading over its last three
  seconds. A part slow to flinch keeps it longer: 30 seconds more for each
  100 of its threshold over 200 (Gravios' tail, 700: three and a half
  minutes), so it lasts until its next flinch at a steady pace. Only time
  the game plays counts: paused, or with photo mode's time stopped, it
  neither heals nor drips.
- **A slain monster keeps it** on its carcass, open in full and healing no
  more. A wound that kills is kept too: one whose burst finished the
  monster, or whose part the killing hit flinched (that bleeds as a burst
  would, with no damage). Its flinch counts stop counting then (the carcass's
  may change as they like); a monster with health in its slot starts afresh.
- What it's worth: a wound takes four thresholds of damage on one part
  (three to open it, one more to burst it) and gives back a threshold, plus
  15% of the last. That's about 29% more on the part being focused, whatever
  the monster or rank, as thresholds and health scale together over a hunt.
  Focusing one part with about half the damage ends a hunt about an eighth
  sooner; spread hits gain little. On Yian Kut-Ku a burst is 5 to 8% of its
  base health.
- Only large monsters with a flinch counter for each part (mode 8 or 9
  below), parts 0 to 7. Monsters with one counter for the whole body (small
  monsters, some large ones) aren't wounded.
- With other hunters, the console that runs the monster adds the burst and
  the open wound's extra, for every hunter's hits: it's the only one whose
  hits reach the monster's health ([The code
  loader](code-loader.md), "A hit on a monster another console runs"). A
  part only Felyne Comrades or monsters have hit bursts for nothing. Hunters and
  Comrades are told apart as Cat Overboard does (the unit's kind `+0x1E9` 0,
  and its type `+0x1E8` 12 for a Comrade).

What it reads (EU addresses; `mhfu-extract`'s `src/monsters/hitzones.ts` describes the counters):

- The flinch counters (monster `+0x580`, 8 bytes a part: the s16 damage
  until the next flinch, then the u8 flinch count at `+0x582`), and the
  mode at `+0x4C2`. Once a quest frame, a count that went up by 1 to 15 is
  a flinch. A count that went down is a new monster in the slot, and every
  wound is forgotten outside a quest, so one quest's never carries into the
  next at the same address.
- The burst and the open wound's extra go in as the part's damage for the
  frame (`RF_HIT_PART_DAMAGE`, monster `+0x3B8`, s16 a part), as a hit's
  does: the monster's next update takes it off its health times its defense
  multiplier (`+0x384`) and kills it if that's the end of it. The same
  update takes it off the part's counter too, so the counter is first
  raised by as much (capped at the game's 4000). The burst is the counter
  just after the flinch refilled it: the game takes a frame's part damage
  off it once a frame and this reads it once a frame, so nothing comes off
  between. That's the threshold, so it scales as the thresholds do (G
  rank's multiplier, the species' marked parts); the heal time is read from
  it too, as the wound opens.
- Whether a hunter hit a part, where they stood, and the open wound's
  extra come from the hit hook (hook 7, the same site damage
  numbers use: `mods.ts` installs it for either). The extra is 15% of the
  hit's damage before defense (the hook's `damage`).

**The marks.** A wound is drawn into the monster's hide. It isn't text, an
icon or a glow.

- What: on a part of hide, four claw rakes side by side; on a part of shell,
  a jagged crack with three branches. Each is a 64 × 64 texture of four
  bits a texel (2 KB each), made as the blob starts, whose palette is a
  pale rim, a dark lip and red flesh down the middle. Its colours multiply
  the hide (blend `0x0A`, the source times the scene), so the hide's own
  texture and light show through. The palette is faded toward white (which
  multiplies by nothing; on a carapaceon the flesh and
  drops are navy, [Blue crab blood](blood.md#blue-crab-blood)) as a wound opens over 12 frames and heals, and a
  burst shows it at full for 18 frames, bleeding, then closes. A part is
  shell when the softest cut hitzone among its hitboxes is under 35
  (Rathalos' back, wings and tail; none of Yian Kut-Ku's). The rows are the
  species' hitzone table the monster uses (`emChunk +0x10C`, picked by the
  s8 at monster `+0x481`, 10 bytes a row, cut the second), the row a
  hitbox's u16 at `+4`, as the [Bestiary](#bestiary) reads them.
- Which side: the one the hit that opened it came from. Each hit remembers
  where its hunter stood (`+0x40`, raised 90 to the chest), a part each; as
  the wound opens, the way from the part's biggest hitbox capsule to there
  is kept in that capsule joint's own terms. The capsules are the species'
  (`emChunk +0x50`, game_task's table at EU 0x09BB89B0, 0x1D0 a species;
  `+6` the flinch part), their ends placed on their joints (`+0x190`, 0x250
  a joint, the matrix at `+0xD0`), radii times the model's size (`+0x220`),
  leaving out the body's collision records (flags 5 and 0x300) and those
  placed by code (joint 0x7D and up). A part with no other record keeps the
  flagged ones: every one of Blangonga's and Rajang's, and Congalala's parts
  2 and 3, has flags 0x101, and hits land on them. A hit with no hunter to remember
  leaves the side that faces the camera as it's first drawn.
- Where on the hide, baked: as it's first drawn, the blob reads the
  monster's mesh as the GE would draw it and finds where a ray from outside
  that side of the capsule (from twice its radius out to its far side; over
  its middle, then toward either end) meets hide facing it. It
  then keeps the wound in the UV space of the texture drawn there: the GE
  makes the wound texture's coordinates from each vertex's own UV (`TMAP`
  `0xC0000101`, the texgen matrix on the unscaled UV) by a matrix fixed for
  the wound's life. So the wound rides the hide exactly as the monster's own
  texture does, whatever its bones, the camera or the frame. The matrix
  comes from the hit triangle: its corners' places and UVs give how far a
  step in u and in v goes across the hide, and the wound is 260 units
  across times the model's size, turned up to 0.35 radians and mirrored by
  a seed taken as it opens. A wound whose ray meets no hide (a thin wing
  seen edge on) is projected from the model's positions every frame
  instead, which can slide a little as the monster moves. So is one on hide
  whose texture repeats close by (every tuft of Blangonga's tail is the same
  patch of fur) or is mirrored there, or it would show on each; the mesh is
  read once more for that, the frame after.
- Reading the mesh (Yian Kut-Ku on EU): the monster's draw sets the world
  matrix (`0x3A`/`0x3B`, model to camera: the GE's view is the identity),
  the texture (`0xA0`/`0xA8`), up to 8 bone matrices (`0x2A`, then 12
  `0x2B` each) and calls a list in VRAM for each piece (`BASE 0x04`). That
  list sets `ORIGIN`, then `IADDR` and `VADDR` from it, a `VTYPE` (Kut-Ku's
  `0x018B22`: 16-bit UVs, 8-bit normals, 16-bit positions, 8-bit weights,
  3 to 7 of them, 8-bit indices) and draws strips. Positions are skinned on
  the CPU as the GE does (the sum of each weight times the position by its
  bone), then taken by the world matrix; normals the same way, without the
  moves, to keep only hide facing the ray. It's done once a wound, a few
  thousand vertices, and once a frame more for each ray that misses.
- How it's drawn: for the frame, the wounded monster's object table (its
  first word) is swapped for a copy whose draw (the fourth entry) records
  the GE commands the game's own draw adds, then given back. An object of
  ours goes last among the scene's solid things (layer 5, as the [Area exit
  glow](hud.md#area-exit-glow)'s does) and draws the mesh again from them:
  only what places and draws it (bones, world matrix, `BASE`, `OFFSET`, the
  calls, vertex type and address, cull), and only the pieces drawn with the
  texture the wound is in, with depth test equal (GE `DE:2`) and no depth
  writes, so the marks land only on the hide the monster left in front.
  The pass sets `OFFSET` to 0 before its own drawing and again after the
  copy. It ends with the scene's own texture filter and wrap (`C6:107`,
  `C7:0`), which the game sets at the frame's start, in the list's layer 1,
  and the shadows, dust and blood drawn after count on. Two of the scene's
  draws set a filter themselves: one the same `C6:107` (EU 0x088DD2D8), one
  nearest for its own mesh and then `C6:101` (game_task.ovl +0x123FA0 and
  +0x1241C8). The pass can't read the filter back from the list behind it:
  the HUD's layers come earlier in its memory but are drawn later, and
  theirs is nearest, which had shadows, dust and blood pixelated while a
  wounded monster was in view (2026-12-24). The frame's GE list is 0x40000
  bytes, a few tens of KB of it used in a quest: a monster whose draw is
  over 0x2000 words, or passes over
  0x4000 words in all, has no wound drawn that frame.
- A box round the wound keeps it to its side of the part: from 0.4 of the
  capsule's radius inside its middle (or under the hide it's on, where that's
  past the middle) out past its hide, 0.6 of the wound's width each way. Its far faces mark the stencil where something is in front
  of them (`DE:6`), its near faces unmark what's in front of them, the wound
  draws only where marked, and the far faces clear it after. The stencil is
  the framebuffer's alpha: the pass writes only its top bit (GE `0xE9`
  keeps the other seven) and leaves it 0, as the game clears it. So a wound
  can't show through on the far side, or where the texture is used again
  (mirrored halves share one).
- Blood drops fall now and then from where the ray met the hide, kept in
  the joint's terms, while that side faces the camera; a burst sheds three.
- Seen headless on EU (`eu-quest-monster`, Yian Kut-Ku), the flinches and
  hits written by hand: rakes on the chest that stay put on the hide from
  frame to frame as it rears and turns, and hits from the left and the right
  wounding those flanks. Drawn again this way, a wounded monster costs its
  mesh's drawing twice.

## Dire monsters

`elites.enabled` makes some large monsters Dire, in the spirit of
World's Tempered and Sunbreak's Afflicted monsters. Each of a quest's
large monsters is Dire at `elites.chance` percent (12 by default) in
High and G Rank. Low Rank's Dire monsters are rare: 1% (never more than
`elites.chance`), from the Village's 2★ and the Gathering Hall's 1★, and
none in the Village's 1★. The rank and stars are the quest file's own
(`+0x44`: 2 High Rank, 5 G Rank, else Low; `+0x66` the stars), and a
Village quest is one numbered 10000 to 11999.

Which monsters are Dire is settled before the quest, so the quest card
can tell: a quest with one in it has a faint purple band behind its
name on the quest counter's card, on each of its pages. The roll is a hash
of the quest, which of its large monsters' records it is, how many of that
record are left and a round kept in the save (`elite_round`), which moves on when a quest ends (game_task
unloads) or the hunter sleeps, so the board rolls anew after each quest
and each night, and a retried quest rolls again. In a quest whose monster
comes back after each kill (10 Blangonga, on one record), each rolls on its
own: a kill or capture takes one off the record's quantity (`+0x4`), which is
in the hash. The card's band counts only the first of them, as the quest may
end before a later one: one of those can be a Dire monster unannounced. The patch lists each quest's large monster records
(`rf_elite_quests`: siege monsters left out), read from the quests on the
disc as patched. The Training School's quests are left out too: they
lend the gear and are set up for it. A quest not among the disc's own quest files
(the Event and Challenge Quests, server quests, the endless hunts) has no Dire monsters. The card's band needs the quest card hook Key quests uses
(`findKeyQuestSites`); without it, Dire monsters still roll, unannounced.

Online, a party's quest rolls in the round of the hunter who posted it, so it
has the same Dire monsters, and pays for them, on every screen (`blob/elite-share.c`).
Each disc in an Online Gathering Hall and on its quests broadcasts its round on
the [shared socket](online-hall.md#the-features-shared-socket) (`ELT1`, 8
bytes), at once, when it changes and every 2 seconds. Who posted the quest the game
keeps: a member in the net manager's lists has at `+0xB8` the MAC of the hunter
whose quest they've taken, from taking it to its end (seen on EU and FUComplete). The round is taken as the
quest loads, or from a poster not heard by then until the first large monster is there, and kept to its end. A host whose disc is from before
this says nothing, and then each hunter's quest rolls in their own round, as it did.
The record counts by its place among the quest's large monsters and not by its offset in the
file: those are the same on every disc, the offsets differ between EU or US and
JP or FUComplete, which play together. The card's band is of the hunter's own round, so it
holds for the quests they post. The Quest Board's page of a posted quest has the
same band in its poster's round, so it holds for one they join: the board draws that page itself
(EU 0x09A90858, `findBoardPage`), in the card's place, each frame while it asks whether to
join, with the quest's ID at `+4` of its object and a pointer to the poster's MAC at `+0x1C`. A
poster whose disc says no round has no band there. `hunt party elites` checks both with two
hunters: the Dire monsters themselves, and the band by the page's colours.

A monster packet has the health left as it is on the console that runs the
monster, and never the most it can have (EU 0x09ACD758 sends it, 0x09ACE878
writes it). That console's first goes out as the monster is set up, before its
blob scales it, and could reach a console that had: a Dire monster at two thirds of
its health there (4400 of 6600, seen on EU), and for everyone if that console took it over
before the next packet. So for 30 seconds after `blob/monsters.c` scales a
Dire monster another console runs, its exact full health from before is taken for the
scaled one, until its health is anything else or this console has taken it
over. That's only for a Dire monster rolled in its poster's round, as another's
disc may not have it as one.

It runs as blob code on the code loader. A
Dire monster:

- has half again its health (at most 32767), and hits 30% harder;
- moves 10% faster: its animations run 10% faster, except during moves
  that set their own speed;
- pauses less between moves: it stands in its idle at most 20 frames
  (two thirds of a second) before its next move, where the game would let
  the idle loop run out (Tigrex's three seconds). Monster aggression's cap
  applies too, and the shorter one wins;
- recovers and turns faster: past a move's last hit, and all through a
  turn, its animations run 50% faster (Monster aggression's, the faster
  one winning);
- enrages after 60% of the damage it would otherwise take, and stays
  enraged half again as long (monsters that don't enrage skip this);
- follows you: when it's after you and you go into another area its species
  can enter, it leaves within two seconds and takes the shortest route to
  yours (a bit quicker than usual), whether its species flies between areas
  or moves along exit paths (the dromes, Diablos, Gravios, Hermitaur,
  Ceanataur, Kirin, Rajang, Bulldrome and the rest). One that flies or leaps
  there keeps to the shortest way as you move to other areas
  ([In flight](monster-chase.md#in-flight)). If it's
  the one that walked off, leaving you in the area you fought in, it waits
  ten seconds instead, as you're likely on your way after it. If you walk
  into an area it's waiting in, it stays there with you, and one on its way
  out turns back ([Turned back](monster-chase.md#turned-back)): at once on
  foot, by coming in again and landing if it's flying. It stays after you for a minute after each change of area, however
  long it takes to get to you, and then for as long as its species keeps
  after a hunter it has lost (a minute for most). Base Camp and areas its
  species cannot enter are safe: it won't chase you there or leave its own
  area early, but it stays after you for that time and follows once you
  come back into an area it can reach. Once it's limping it's left alone to
  limp off to rest, and a wounded Dire monster resting in its nest stays there
  unless it heals above its limp threshold;
- never walks out of a fight: while it's after you in its area, its time
  there doesn't run out, so it leaves only when it's limping;
- is 15% bigger than the quest made it (at most 250%), which the Guild
  Card doesn't record: its size records stay what the quest rolled;
- has a very faint purple sheen: its hide turns 2% redder, 3% bluer and 4%
  darker in green at most, every five seconds or so, and half back. Other monsters of its species keep
  their colours, the next of a quest with several too: the game sets it up in
  the same body with the materials and the damage it takes to enrage as they
  were, so a Dire monster's are taken off it first;
- has scars of its own if it's a Diablos, a Khezu or a Tigrex ([Dire monsters' scars](dire.md)).

The game itself makes each monster that comes back in such a quest stronger
than the last: 5% bigger, up to its species' largest (EU 0x0886A8AC), and a
step up in health and attack. That goes for Dire monsters and others alike.

Each Dire monster in a quest adds a draw to the main reward (on top of what's
there, so the Hunter's Pact's extra draws stay: the pact offers only draws
that fit in the game's 9, so where both don't, it's the Dire monster's that's
lost) and half the quest's zenny and points again; the first also makes
the main reward's rarer items (those below the average chance) half again
as likely. A Dire monster the quest's goals name
(`rf_needed_monster`: to hunt, or to drive off as an elder dragon is) adds them as it shows up, and
so does an emergency's second monster. Another adds them once it's slain or captured, while the hunt is on: about
three in ten quests with a large monster have one the goals don't name, and the hunter may never meet
it (Slay 50 Hornetaurs' Daimyo Hermitaur). The earlier monsters of a "Hunt all" quest are such ones
too, as its goal names only the last: they've all paid by its end. The pact's offers leave its draw room
if it's out by then (`rf_elite_owed`), as they do a target's. A monster's [Fortune](guild-perks.md) doubles what a Dire monster made of the
chances, whichever comes first, and tells the rare rewards by the quest's own (`rf_elite_unraised`), as Poogie's luck does. The quest object has its own copy of
the zenny (`+0x14`), which is what's paid, made with the faint's penalty
(`+0x18`) as the quest is set up (EU 0x08869DC0), before any monster: the Dire monster's
share goes on that, up to 999,999z, and on the file's, which has no say in the pay.
The loader is made to read the file again next time, so a retry starts from the quest's own.
The penalty goes up by the same share, so a Dire monster, early or in a later wave,
leaves the hunter as many faints as before (the quest fails when one leaves no zenny).
An [emergency's](emergency-quests.md) second hunt starts from the zenny the first one's faints left,
and its Dire monsters' is taken back off that: the stake pays it already.
The Hunter's Pact is told (`rf_pact_reward_moved`), so a jackpot lost later leaves
the Dire monster's zenny, and tells back what it took (`rf_elite_zenny_moved`); so is Guild
Insurance. Connections' tenth goes on the Dire monsters' zenny too, whenever they come. On the reward screen, the draws
the Dire monsters added are tinted purple, labelled **Dire Reward** and stamped
with a purple gem ([Reward screen categories](quests.md#reward-screen-categories));
on an arena quest, whose roll makes a fixed number of draws, none would be
(only the Training School has those, and it has no Dire monsters).

Health and attack go through the monster boosts the Hunter's Pact
shares (`blob/monsters.c`), so the two compose, and all of it multiplies whatever
the quest ends up with, so it stacks on randomfu's
`monsterStats` and `questMonsters`.

What it found (EU, and the same code on JP; `src/patches/elite.ts` and
`docs/code-loader.md` have the details):

- The attack multiplier a monster's hits use is cached at `+0x380` (f32):
  the quest's stat row times its rage multiplier, written at spawn and when
  rage starts and ends.
- Rage: a species' parameters hang off its `game_task` table entry
  (`+0x1AC`): the meter's threshold, the rage's length, its speed, attack
  and defense multipliers, and the meter's gain by health left. A monster
  copies the threshold to `+0x570`, fills its meter at `+0x56E`, and when
  it's full enrages: bit `0x20` of `+0x638`, with `+0x56C` frames left.
- A monster's animations run at `2 × +0x4B0 × (100 + +0x769) / 100` each
  frame: `+0x4B0` is the move's speed (rage sets it too) and `+0x769` a
  bonus in percent some moves set and a change of move clears.
- Size is `+0x274` (percent), turned into the model's scale by a
  `game_task` function the game itself calls when a monster grows.
- Each monster has its own copy of its model's materials (`+0x58`), which
  the renderer reads every frame: diffuse, alpha and ambient colours per
  mesh.
- The reward screen draws the main reward table (kind `0x8000`) as many
  times as its byte `+3` (the quest file's "draws"), plus Luck skills', and
  picks each item by weight. It reads the quest file in memory, so the
  blob changes it there, and puts it back if the next quest finds it
  unread.

The quest counter's card (EU, `findEliteCard`): its function takes the
counter, and copies the shown quest's board record to `0x09B03F40` (its
ID at `+0x18`); the town HUD it draws on is a global it loads just
before the frame's x (`+0x84` on EU and US, `+0x70` on JP and FUComplete).
Its layout table (`0x09B04728`) has the card's left edge (`+0x18`, 232),
width (`+0x1C`, 240) and the title's row (`+0xDE`, 62); the band is the
card's width less 4 each side, 20 tall from 3 above the title, drawn with
the HUD's fill at alpha `0x28`.

Not yet tried in game (the band only as a probe drawing it on the card).

## Monster List

What the game keeps (the EBOOT, statically on EU and matched on JP), which
the Bestiary reads:

- The save keeps slain and captured apart: a u16 per emID of captures at
  `save + 0x44CC` and of kills at `+0x46E8`, each capped at 9999, beside the
  record sizes (`+0x4580` largest, `+0x4634` smallest). At a quest's end the
  quest object's own counts (`+0x29C` slain, `+0x350` captured, counted up
  by the kill and capture code, see [Monster health](hud.md#monster-health)) are added to them.
- A Monster List entry is a crown group, a list of emIDs (variants
  together). Two functions sum a group's slain and captured counts, and a
  third adds them, capped at 9999: that's what the game's card shows, as
  message 90 ("No. Hunted:%d"), and whether it shows the record sizes.
- The Guild Card's Monster Log stores only the sum, in 14 bits of the card
  that is traded with other hunters.

### Bestiary

`monsterList.bestiary` guts the Monster List (START, Reference) and puts a
monster book in its place, in quests and in the village, drawn full screen
over the menu (`blob/bestiary.c`; the look, `blob/book.h`, is the [Item
List](item-list.md)'s too): the families and their monsters in MHFU's
notched window frame (`rf_window`) on the left, and on the right a Guild Hall
folio page on native `0x8001` quest parchment (falling back to a leather
panel and flat page stack when the window or HUD sprite externs aren't
linked). The page is the chosen monster's, one of three:

- Overview: its name and family, the game's own description (read from
  EU and US discs, built in for JP), its large stylized monster sprite
  (36×36 cell on cockpit texture `0x8002` set 11, framed on the `0x8001`
  dark hide plaque), how many the hunter slew and captured (the save's
  counts above), the Guild Card's crowns for its group (its largest record
  across the group against the gold and silver sizes, its smallest against
  the mini, as the card checks; the HUD's gold and silver crowns, the gold
  one smaller for a mini, and a dark silhouette of each not yet won; none for a
  monster without crowns), what it's weak to (up to three native `0x8001` gold stars
  per element, from its named part that takes the element best: the
  Hermitaurs' and Ceanataurs' tables end in a row of 100s that no part is) and
  its weakest spot to cutting.
- Hitzones: a cutaway of the monster seen side on inside a dark translucent
  inset, each part coloured from grey to red by how well the chosen kind of
  damage goes in (cut, impact, shot or an element), and every part's values
  for all nine kinds.
- Status: the poison, paralysis, sleep and KO build-up that sets each one
  off, how much more it takes each time after, how long it lasts (with
  native `0x8001` status icons and colour-coded tolerance bars), and the
  monster's base HP.

A monster's pages open once its Info book is bought (Lynian Info to
Fatalis Info, items 831 to 859, sold in the Village, the Guild Hall and by
the Peddler; the game sets the item's bit in the save's item flags, at save
+0x6AC54). Until then it reads ??? in grey, and up, down, left and right
skip it. `BESTIARY_BOOKS` (`src/patches/bestiary.ts`) says which book opens
which monster: the family's book, or one of its own (Tigrex, Rajang, the
elder dragons and a few more); the Carapaceons' two books each open all
four. The Carapaceon and Pelagus assignments are by name only.

Up and down pick a monster, left and right jump a family, L and R turn the
page, △ and □ change the kind of damage. ○ goes back to Reference and
START closes the menu, as for the game's list.

Its tables (`src/patches/bestiary.ts`) are the list, `rf_bestiary`, and a page for
each monster, `rf_bestiary_pages`, which [stays on the
disc](code-loader.md#tables-read-from-the-disc) and is read as it's shown. They're
built per disc:
hitzones, base HP and tolerances from `game_task.ovl`'s monster table
(they're only in memory during a quest, so the blob can't read them in the
village), part names from mhfu-extract's monster overlay, names and
descriptions from the disc's messages, and the cutaways from
`src/bestiary-art.ts`, which `scripts/bestiary-art.mjs` draws from the
site's monster models in their bind pose, each cell taking the hitzone
row of the nearest hitbox capsule. Cut, impact and shot show as icons, over their columns, beside the
cutaway's kind and at the weak spot: the site's great sword, hammer and light
bowgun sprites, written into `blob/bestiary-icons.h` as rectangles by
`scripts/bestiary-icons.mjs`. Everything is drawn with the HUD's fills and
the code-reading print.

What it found (the EBOOT, EU addresses; the JP code is the same elsewhere):

- Reference (EU 0x0881E92C), a START menu entry's `run(menu, buttons)`,
  holds a list of three, the Combo List, the Monster List and Comrade Info:
  its row at the menu's `+0x57F`, `+0x57E` set while one is open. Each
  frame one is open it takes START (closing the menu) and ○ (back to its
  list) itself, then runs the open one: the Monster List's
  `run(menu, buttons)` (EU 0x088260D4).
- Reference's draw (EU 0x088180CC, `draw(menu)`, which both START menus'
  draws call by a jump table) draws its own list or the open one's: the
  Monster List's `draw(menu)` (EU 0x08819E10).
- The HUD's draw list takes about 3,600 fills a frame; the book draws
  about 900 at most. The text printer keeps up to 128 runs a layer a frame,
  and each colour code or line starts a run, so the hitzone table prints a
  line per row with at most one colour change in it.

Hook 8 takes the Monster List's run and draw calls, and the blob answers
them in place of the game's: nothing of the game's list runs or draws.
