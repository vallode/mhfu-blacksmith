# Guild perks

`guild.perks`: Guild Points, which the game otherwise only counts (towards
an award, and the Village board's elder dragon quests), buy perks that last. The Guild Hall Felyne keeps them: talking to
her, she greets the hunter in her dialogue box ("× See the perks", "○
Leave"; ○ and × swap on JP), then opens the tree, drawn as an azure sea chart
framed underneath MHFU's crenellated card border (0x8001 window-border sprites),
with translucent latitude/longitude lines, turquoise coastal shoals, and a
compass in its corner. Each branch is a region of its own, apart from the
others across open sea: its hub on an islet, its roads on islands round it,
a keystone often on an islet of its own. The land has a vibrant biome palette
to suit it: sandstone at the Guild Hall, emerald meadow, deep jungle, marsh
swamp, golden desert, glacial snow or charcoal volcanic rock for an area's
island or a monster's home, crimson on the pact's; inland the islands carry
hills, trees, huts, volcanoes and rocks to suit their branch, and cerulean
waves and ships mark the sea. Perks are seals on them with the game's 16-pixel
item icons, joined within each island by high-contrast dotted routes: crimson
wax when owned, deep espresso ink when open to buy, muted slate-brown
otherwise. The Guild Hall at the root is the Guild's pennant, furled until the
first perk is bought, when it unfurls; it stands on a round island of its own
with the starter perks. Keystones are scalloped wax and the other perks
cushions, sized so the icon sits on the face. The analog stick moves the
cursor freely, faster zoomed out; the perk under it is the chosen one, and let
go, it glides onto that perk or one within a few pixels of it (out at sea
there is no panel). The D-pad jumps to the nearest perk that way,
one a route joins first, keeping to the chosen perk's region; past its last
perk that way, off the coast, it goes on to the nearest region that way.
SELECT lists the regions (Islands) in a notched window with a forest-green
highlight, each with how many of its perks are owned: × or ○ goes to the chosen
one's hub, the chart centred on it, and the back button or SELECT closes the
list. It shows ten rows and scrolls past them, a gold arrow at the top or
bottom when there are more that way. A region can start under fog (below). L zooms out and R back in, through
full, half, a quarter and an eighth size, easing between them; zoomed out the
chart is drawn plainer to stay within the fills a frame takes: from half size
the land is its shoal, coast and land only, without marks, and the seals are
rings round their icons, from a quarter the land is plain shapes and the seals
dots. The chart glides on a spring as the cursor pushes at the box round the
middle (or centres on it after a D-pad jump out of the box or a zoom; it
speeds up and slows down, without overshooting), seals keeping full opacity
until they pass off screen beneath the card border. The header bar, chosen perk
panel, Island List and Deposit Slip use MHFU's notched windows with
drop-shadowed typography and native 0x8001 gold stars for Village gates; the
panel names the chosen perk, what it does and what it costs. × buys it, △
refunds one at the tree's
edge (owned, and no owned perk links from it) for its price; ○ leaves. A
perk's price is about half the Guild Points the quests its conditions take
would pay (Low Rank quests pay about 140 to 960, High Rank 900 to 1,640, G
Rank 1,600 to 2,100): a monster's perks by its hunts at the rank it comes
in, an area's by its quests there, the rest 15, 30 or 60 quests (small,
notable, keystone) at the rank its gates ask. The early tree is cheaper, so a new hunter
buys a first perk within a few quests: the hubs off the Guild Hall cost 500
(Poogie's Pen 1,000), a road's first perk 1,500 and its second 4,000 to
8,000, and the islands of the Village's 1 and 2 star monsters a third of
the rest's rate and of its 3 and 4 star ones half (Bulldrome, a monster hunted a few times and then
left, less still). The whole tree costs about 7.6 million (8 million with
the Hunter's Pact), a monster's island 2,550 to 330,000 in hunt perks, so
Guild Points run out long before the tree does. With `guild.perks` on, a
cleared Village quest pays Guild Points too: half its Pokke points (the
quest file's clear points, `+0x3C`), on top of them, at the rewards hook. On the Guild Hall the panel is
gone and the chart fills the sheet. Owned perks are
bits in the save's Whetstone data (`struct rf_save_data`'s `perks`), so they carry over
to another disc made with it.

Some perks have conditions on top of their price, up to two each, shown on
the seal until they're met (the rank's number in red, else a padlock) and
in the panel: a Guild Hunter
Rank, the Village Elder's key quests of a star, a deposit of items from the
Item Box, or a milestone (a monster hunted, quests in an area, area charts
owned, monsters captured, pickaxes or bug nets broken, quests done with no
armor, meals eaten, drinks or heals taken, and more), whose count shows beside it in the panel ("Hunted 12/15"). × on a perk with a deposit opens a slip saying
what it takes and what's left in the box; × there pays and buys. A refund
gives back the Guild Points, not the deposit. A secret perk shows as a
locked seal with a question mark, its name and effect hidden until its
conditions are met.

The tree holds 282 perks past the Guild Hall, 294 with the Hunter's Pact, three of them [uncharted](guild-perks-uncharted.md). Perks change how a hunt goes rather than add to
a stat:

- The Bestiary (north): an island for each monster, no two the same shape,
  scattered over the sea north of the Guild Hall, those a new hunter meets
  first (the Village's 1 and 2 star quests) nearest it and the High and G
  Rank monsters farthest out. Each is a region of its own, named for its
  monster and under fog until that monster is first hunted or captured
  ([Fog of war](#fog-of-war)); its first perk is bought straight from the
  Guild Hall. A monster's perks open as that monster
  is hunted: Sighting (Psychoserum on it for the first 10 seconds) at 15 (5
  for the monsters of the Village's 1 and 2 star quests, 8 for those of its
  3 and 4 star quests),
  Captor (its map icon pulses when it can be captured) at 30, Tracks (Psychoserum
  all quest) and Nerve (its roars, wind and tremors don't stop you) at 50,
  Fortune (its rare rewards more common) at 75 and its Trophy (one more
  carve) at 100; rarer monsters sooner. Vitals (its health under the name
  plate) wants Tracks and a large fee instead of more hunts. Bulldrome's
  island is three perks of its own instead ([below](#bulldromes-island)).
  Elder dragons
  get no Psychoserum: Lore (quicker carves), Nerve, Fortune, Trophy and
  Hoard (one more quest reward) at 10 to 80 hunts.
- The Chart Room (west): an island per area. Its Chart (the map there, no
  Map needed) opens after 3 quests there, its Survey (gathering points on
  the map) after 25; in a hot or cold area, Acclimation (the drink lasts
  twice as long there) after 30, then Native (not in yet) after 50;
  in the Swamp, Mithridatism (Poison Negated there) after 30.
  Master Surveyor, past them, wants every Survey: gathering points refill
  once each quest.
- The Tactician (south): throwing knives, barrel bombs up to remote
  detonation, traps and aggro (Provoker: monsters enrage sooner and go for
  you), and footwork (rolls, running, sheathing). Bare Isle: perks for
  hunting with no armor (a weapon is fine), gated by quests done that way;
  its keystone, a true Evade +3, is secret.
- The Field Pouch (east): stacks, paint (twice as long, then all quest),
  tool belts (after the starter perks' Careful Hand), more pouch slots on an
  islet past Tool Belt, sturdier picks and nets
  and the gathering kits, gated by tools
  broken and deposits. The Forager, past them: gathering by hand, gated by
  points gathered that way (quicker, rarer finds, more gathers).
- The Felyne islands (south-west): Kitchen Hand is their hub, on an islet of
  its own; the kitchen's island lies west of it, and the comrades'
  south-west: the Comrade's Bell's islet, then the claws' island and the
  fur's.
- Poogie's Pen (south-east): Poogie's luck (`poogie.enabled`), stronger and
  more often, gated by Bonded: hunts cleared after a happy pet, from 20 to
  1,000. See [Poogie's Pen](poogie.md#poogies-pen) under Poogie's luck.
- The Pact island (south-east, past Poogie's Pen), only on a disc with Hunter's
  Pact on: the pact's rewards, gated by pact marks and jackpots kept.
- The starter perks (on the Guild Hall's island; Connections and Victory
  Spoils on the quest rewards' island north-east of it): ten small perks
  for a new hunter, 300 to 1,500, each bought straight from the Guild Hall
  but Resilience, which comes after Iron Skull.
  [Iron Skull and Wyvern Skull](guild-perks-starter.md#iron-skull-and-wyvern-skull)
  raise the stun it takes to get dizzy.
  See [The starter perks](guild-perks-starter.md).
- The Apothecary (south-east of the Field Pouch): a shorter flex after
  drinking, on a road for tonics, juices and cures and one for heals, gated
  by drinks and heals taken. See [The Apothecary](guild-perks-apothecary.md).

Notables are larger seals, keystones larger still. A perk that isn't in
yet shows "Not in yet" and can't be bought; every perk is in now. The rest:

The Bestiary: a monster's Sighting puts its icon on the map, in any area, for
the quest's first 10 seconds (after the Hunter's Pact window closes, even online
when the game isn't paused), as Psychoserum would, and Tracks for the whole
quest. Its
Captor pulses its map icon when it can be captured, exactly when Capture
Guru would. Its Nerve keeps its roars, wind pressure and tremors from
stopping the hunter, exactly as the skills that block them would (HG
Earplugs, the wind skills including dragon wind, Quake Res). Its Trophy
gives it one more carve, body and tail, before Carving Celebrity and Felyne
Dismantle add theirs. Its Vitals draw its health as a short gauge under the
name plates (as [Monster health](hud.md#monster-health)'s go), in the health gauge's own frame, end caps and red fill,
while it's alive in the hunter's area and the one gauge of
[Monster health](hud.md#monster-health) is on it (its code is on every disc,
and draws the Vitals' monsters itself, so no monster has two); the gauge goes
when it's slain or captured. Its Fortune makes its rarest rewards twice as likely in its body and
tail carves, its capture and break rewards, and the quest's rewards once
it's been slain or captured there (with Poogie's luck too, both apply).
An elder's Hoard adds one more main quest reward when it was slain or
captured in that quest, and its Lore speeds carving it as High Speed
Gathering speeds a gather (animation rate 2.6, the item timer to match); a
faster rate the game set is never lowered, and it covers the monster's
subspecies and rare species too.

Until 2026-12 the Bestiary had a keystone that every monster's island led
from, and five Field Guides up a spine from it, each carving its row's
monsters a little quicker. They're gone; a save that owned any gets its
Guild Points back for them (500 for the keystone; 5,000, 12,500, 50,000,
120,000 and 200,000 for the guides) when it loads.

The Chart Room: the Chart Room and the seven area Charts draw the quest's
minimap with no Map skill or Map in the pouch, an area Chart on its map (day
or night; the Snowy Mountains' Chart covers its peak too) and the Chart Room
in every Base Camp. The Natives take the heat and cold off their map
(Desert day and night and the Old Desert, Volcano day and night and the Old
Volcano, Snowy Mountains day, night and the peak), as Heat Cancel and Cold
Elimination [Hi] would: no health lost in the heat, red health recovers
there, the maximum stamina falls no faster in the cold, the gauges aren't
tinted and no drink is needed. Master Surveyor puts a
gathering point back once each quest when it runs out. The seven Surveys
mark their map's gathering points on the minimap while it shows (a Chart or
a Map makes it show): hand gathers green, mining orange and bugs yellow, 3×3
like [Nodes on the map](hud.md#nodes-on-the-map), dim once a point has no
gathers left. Day and night share a Survey and the peak counts as the Snowy
Mountains, and the marks show in the minimap's zoomed view (□) too. The
Acclimations double a drink's time on their map: the Desert's Hot and Cool
Drinks (day and night, and the Old Desert), the Volcano's Cool Drink (day
and night, and the Old Volcano), the Snowy Mountains' Hot Drink (its peak
too).

The gather cue: with `guild.perks` on, whether or not any perk is owned, an
icon for the spot the hunter stands in (by hand, the point's likeliest item: a herb, mushroom, berry, Dung, Stone and so on, and a Bone for any bone pile; a pickaxe, net or Worm at a mining or bug point or fishing spot) and the
button that gathers there show over their head: ○ by hand, and at a mining
or bug point or a fishing spot ○ with [Easier gathering](items.md#easier-gathering)
and □ without it. There the button is left out while no pickaxe, net
(a kit's counts) or bait is carried, a Frog only for □. A ○ cue isn't shown
while a carve is in reach, as ○ carves there. What it goes by (EU
addresses):

- The game takes the first of the area's nodes the hunter stands in, in list
  order, and gathers nothing there once its count is 0 (the check, `game_task`
  0x09A6F390, and the gather, 0x09AAAA40).
- ○ (a hand gather) and □ (the tool or bait in hand) both reach use-at-spot,
  0x09AA6D70, from the sheathed actions (`hunter+0x298` 0) that the
  dispatcher at 0x09A9A8E0 sends to 0x09AA5170 or 0x09AA9148; a hand gather
  also wants `hunter+0x48C` bit 0x100 clear. The cue shows only then. Only
  □ mines, nets or fishes there, unless Easier gathering makes ○ do it.
- ○ carves before it gathers when the game's carve test finds a carve in
  reach and that bit is clear ([Easier gathering](items.md#easier-gathering)
  has the addresses); □ never carves. The cue asks the same test
  (`src/patches/carve.ts`); without it, a note, and the ○ cue shows by a
  carve.
- Fishing spots are the stage's action zones of kind 0x17, asked of the
  game's own test (0x09AA6A18) once the stage manager it follows
  (0x09A4F060) is there.
- Its hexagon is drawn into the HUD sheet as five 30×6 strips on places that
  are clear on the EU, US and FUC discs and in their sprite tables
  (`src/patches/gather-cue-art.ts`). Without the Vitals track's sprite
  routine the cue is the bare icon; without damage numbers' projection it
  isn't shown, and the build says so.
- It's see-through (alpha 0xA0), so it doesn't hide a monster behind the
  hunter. The icon's routine takes an alpha; the hexagon and button are
  drawn with the sprite routine the item icon uses (EU 0x0882C11C,
  `sprite(hud, x, y, w, h, r, g, b, [sp] alpha, [sp] sprite)`, on the same
  sheet as the stretched one), found from the icon
  (`src/patches/hud-text.ts`). Without it they stay opaque.

The Tactician: Tactician makes Flash Bombs and Sonic Bombs always combine.
Demolitionist makes barrel bombs hit 1.5 times as hard, as Bombardier does,
and doesn't stack with it. Provoker has every large monster in the hunter's
area go for them, and after five seconds of it asks the game for a rage.
Hold the Line takes 30% off a hit while a large monster in the area is after
the hunter. Long Roll is Evade Distance Up. Weighted Knives makes a thrown
knife (Throwing, Poison, Sleep, Paralyze or Tranq) hit 1.5 times as hard to
the part, and a Poison, Sleep or Paralyze knife build 1.5 times the status.
Quick Trapper sets Pitfall and Shock Traps (the supply ones too) as fast as
Trap Master does. Remote Detonation sets off every Large Barrel-Bomb
(and the + one, and the supply one) the hunter has placed when SELECT is
pressed twice, with the same trigger a hit on the bomb uses. SELECT
is the kick too: while a bomb is down, two quick presses set them off with
no kick, and a single press still kicks, a moment late. Sprinter dashes 25% faster (the dash's step
5.0 to 6.25 a frame, its animation 2.5 to 3.125), and Quick Sheathe plays
the sheathe at 2.6 rather than 2.0, so it ends sooner (22 frames, not 28).

At Ease keeps the hunter's stamina full until a large monster in their area
has spotted them (the game's own engagement, `+0x503`); leaving the area or
being lost for long enough fills it again. Small monsters don't count, and
the max still drops with hunger. A living Lao-Shan Lung or Shen Gaoren in
the area always counts as a fight.

Bare Isle: while the hunter wears no armor (a weapon is fine), Light Feet
gives Runner, Nothing to Lose Adrenaline +1, Bare Instinct Evade +2 and Skin
and Bone a true Evade +3, two frames more than Evade +2.

The Field Pouch: its stack perks carry more: Field Pouch Potions, Mega
Potions, Antidotes and Whetstones 5 more, Knife Belt throwing knives 10 more,
Powder Kegs barrel bombs 2 more, Trapper's Pouch 2 of each trap, Tool Belt
pickaxes and bug nets to 10, Chart Table Hot and Cool Drinks 5 more. Belt
Pouch (HR 2), Field Satchel (HR 4) and Bottomless Pouch (HR 7), a road off
Tool Belt, each give the item pouch 8 more slots, from 24 to 32, 40 and 48:
the item bar scrolls through them all in a quest, and in town the pouch's
lists page through them (see [More pouch slots](pouch-slots.md)). A refund
waits until the 8 slots it takes away are empty, and the panel says so. Fresh
Paint makes paint last twice as long and Lasting Paint all quest. Sturdy
Picks and Sturdy Nets break half as often. Early Delivery (HR 4) puts the
supplies a quest hands out later in the box from the start, except on a
quest won by turning in one of them (the horde quests' Paw Pass Ticket,
which comes once enough of their monsters are down). The Pickaxe Kit and Bugnet Kit
let the gather button mine or net with no tool in the pouch, as an Iron
pickaxe or bug net would (a break takes nothing from the pouch); the Mega
kits mine and net as a Mega tool and never break.

The Forager: Bone Picker, Honey Hands and Green Thumb give one more hand
gather from a bone pile, a honey or berry point, or any hand point, once a
point each quest, and a new quest starts fresh whether the last was cleared,
failed or abandoned; Bulldrome's Truffle Snout does the same at a mushroom
point ([Bulldrome's island](#bulldromes-island)). Keen Eye makes rare herbs and mushrooms twice as common,
and Forager's Luck every rare find. Forager makes a hand gather ask High
Speed Gathering's own check, so it runs at that skill's speed; picks and
nets aren't changed.

The Felyne island: Kitchen Hand is its hub, off the Guild Hall. The chef
route runs west of it: Sous Chef, Fast Learners, Better BBQ, Head Chef,
Leftovers, Second Helpings, and the keystones Full Pantry and Banquet. The comrade route runs
south-west: the Comrade's Bell, Drill Sergeant, Comrade Attack Up, Sharp
Claws, Elemental Claws, Element Attack Up, Status Claws, Abnormal Status Up,
Partner in Arms (its keystone), Comrade Defense Up, Thick Fur, Hyperdrive,
Sticky Paws, Cat Burglar, Blast Paws, Big Barrel, Watchful Eye and Second Comrade.

| Perk               | Gate                              | Guild Points | What it does                                                     |
| ------------------ | --------------------------------- | -----------: | ---------------------------------------------------------------- |
| Kitchen Hand       |                                   |          500 | A meal's Felyne skills trigger 1.5 times as often                |
| Sous Chef          | 10 meals, HR 2                    |        1,500 | A meal's Felyne skills trigger twice as often                    |
| Fast Learners      | 25 meals, HR 3                    |        1,500 | A chef earns twice the experience from a meal                    |
| Better BBQ         | 50 meals, HR 4                    |        6,000 | The chefs' gifts come from two rows better                       |
| Head Chef          | 75 meals, HR 5                    |       39,000 | A meal's Felyne skills always trigger                            |
| Leftovers          | 100 meals, HR 6                   |       39,000 | A meal's boosts and skills last one more quest                   |
| Second Helpings    | 150 meals, HR 7                   |       78,000 | A meal's boosts and skills last two more quests                  |
| Full Pantry        | 3 max-level chefs, HR 6           |       78,000 | Every ingredient is on offer, whatever the chefs' levels         |
| Banquet            | 5 max-level chefs, 200 meals      |      120,000 | A meal's boosts are the best its tier can cook                   |
| Comrade's Bell     | Village 2 stars                   |        1,500 | A fainted comrade recovers faster                                |
| Drill Sergeant     | Comrade level 5, Village 3 stars  |        6,000 | At-home comrades earn twice the training's XP and Comrade Points |
| Comrade Attack Up  | Village 4 stars                   |        1,500 | The comrade has +40 attack                                       |
| Sharp Claws        | Comrade level 8                   |        1,500 | The comrade lands critical hits more often                       |
| Elemental Claws    | Comrade level 12, Village 6 stars |       39,000 | The comrade hits with its target's weakest element               |
| Element Attack Up  | Comrade level 15                  |        6,000 | The comrade's element is 1.125 times as strong                   |
| Status Claws       | Comrade level 12, Village 6 stars |       39,000 | The comrade inflicts the status its target resists least         |
| Abnormal Status Up | Comrade level 15                  |        6,000 | The comrade's status buildup is 1.125 times as strong            |
| Partner in Arms    | Comrade level 20, Village 9 stars |       78,000 | The comrade hits with the hunter's weapon element or status      |
| Comrade Defense Up | Village 4 stars                   |        1,500 | The comrade has +60 defense                                      |
| Thick Fur          | Comrade level 8                   |        1,500 | The comrade has 1.2 times the health                             |
| Hyperdrive         | Comrade level 10                  |        6,000 | The comrade moves 1.25 times as fast and gathers faster          |
| Sticky Paws        | Comrade level 10                  |        6,000 | The comrade sometimes steals from a monster it hits              |
| Cat Burglar        | Comrade level 16, HR 4            |       39,000 | The comrade steals, its chance doubled, up to 90%                |
| Blast Paws         | Comrade level 10                  |        1,500 | The comrade's bombs hit harder                                   |
| Big Barrel         | Comrade level 12                  |        6,000 | The comrade's small bombs sometimes come out large               |
| Watchful Eye       | Comrade level 10                  |        6,000 | A health line under each comrade's name plate                    |
| Second Comrade     | Comrade level 12, Village 6 stars |       78,000 | Two comrades come on quests                                      |

The chef route changes the Kitchen. The game rolls each working chef once
for a meal skill, its chance set by the chef's type and level, and triggers
the skill when the chance is at least `rand() % 10000`; Kitchen Hand, Sous
Chef and Head Chef answer that roll with one under 6,666, one under 5,000
and 0, so the strongest of the three owned applies. Fast Learners doubles
the 10 experience each working chef earns from a meal; the first working
chef's meal also counts a meal eaten, and meals eaten are counted from now
on (an old save starts at 0). A meal at the Gathering Hall's table (Hall
meals) counts and doubles as one in the Kitchen does. Full Pantry writes 16 into each of the nine
ingredient counts the menu offers by the first chef's level, so every
ingredient is on offer. Banquet makes each meal's two effects the best each
stat reaches in its tier, its negative effects too. Better BBQ moves each of
the 12 gift rows two rows better; a gift is picked from its row by the
chef's BBQ skill and level, though whether the game calls exactly that gift
"BBQ" isn't confirmed. Leftovers skips the quest-end clear once per meal, so
the meal's boosts and skills last a second quest, and Second Helpings (after
Leftovers) skips it twice, so they last a third; with either, the Kitchen
stays closed until the meal is cleared. After a faint without the Felyne Bonus Skills
kitchen skill the game zeroes the meal's element resistances, so those don't
carry.

The comrade route works through the comrade's own skills. Its init copies
them from the save record's bitset, and Whetstone gives it a copy with the
perks' skills set in its bits: Thick Fur the Health Up skill, Sharp Claws
Affinity Attack, Hyperdrive, Blast Paws Bomb Strength Up, Big Barrel Large
Barrel-Bomb, Element Attack Up, Abnormal Status Up, Sticky Paws and Cat
Burglar Rob 'em Blind, and Comrade's Bell grants the faint recovery skill
(bit 0x20). A comrade that has learned one of those skills itself gets a
second helping from its perk instead, per comrade (with Second Comrade, each
is judged by its own record): Thick Fur its health x1.2 again and Hyperdrive
its speed x1.25 again (both set once, the quest frame after it starts), Big
Barrel its large bomb chance and Sharp Claws its critical chance twice (at
most 100%), Element Attack Up and Abnormal Status Up its element or status
x1.125 again, Blast Paws half its strong bombs' blast again (x1.5 on the
skill's x1.5, which the damage numbers and hunt statistics count), Comrade's Bell its heal tick from 14 to 10 frames down and
from 7 to 5 resting, and Sticky Paws the steal chances x1.5, on top of Cat
Burglar's x2 (at most 90%), when the first comrade along knows Rob 'em
Blind. Comrade Attack Up and Defense Up answer the game's
`has_skill(owner, 0xC0)` and `has_skill(owner, 0xC1)`, so the game adds +40
attack and +60 defense as for the armor skills. Comrade's Bell shortens a
faint: the comrade's heal timer (its +0x15FC, in the state machine's state 4) ticks every 14 frames instead of 20 while skill bit 0x20 is set, so a
fainted comrade recovers faster. Drill Sergeant
notes each at-home comrade's XP and Comrade Points, makes the game's
post-quest training call, adds the gain again, and runs the game's level-ups
and unlocks again so the extra experience counts now. Elemental Claws asks
the attack for only the element the target's hit part is weakest to; Status
Claws for the status the target is furthest from resisting; with both, the
comrade's hits take turns.
Partner in Arms gives the hit the hunter's weapon's element, else its
status. Sticky Paws and Cat Burglar use Rob 'em Blind, whose steal is rolled
at the quest's end against two tables of chances by Fondness tier; Cat
Burglar doubles them, up to 90%.

The island's perks are found in the chart by name and owned by their own
bits in Whetstone's save data (`felyne_perks`), not the chart's perk bits, so
they don't count against its 256 perk bits, and the tree can grow past 256.
The six old Felyne perks (the Bell, the comrade's Attack and Defense, Kitchen
Hand, Sous Chef and Head Chef) move from `perks` to `felyne_perks` once;
owning any of them owns Kitchen Hand.

Poogie's Pen: its eight perks make Poogie's luck stronger and more frequent;
they're Poogie's luck's own (see [Poogie's Pen](poogie.md#poogies-pen) under Poogie's luck), so
without `poogie.enabled` they show "Not in yet".

The Pact island: perks for the Hunter's Pact (`pact.enabled`), which its `pact.c`
reads at each pact window through `rf_pact_perks()` (`blob/perks-pact.c`:
bit k for the island's perk k). Its seals, land and routes are drawn only
where the pact's blob code is linked (its weak `rf_pact_init`), so a disc
without the pact has no way to them. Its head, Hunter's Pact, has no gate;
the rest want pact marks, kept pacts by their weight (easy 1, medium 2,
hard 3, a jackpot 6), and some jackpots kept too:

| Perk          | Gate                   | Effect                                                                                          |
| ------------- | ---------------------- | ----------------------------------------------------------------------------------------------- |
| Hunter's Pact |                        | zenny a pact pays a quarter higher, not a jackpot's                                             |
| Lucky Star    | 10 marks               | jackpots one window in 8, not 10                                                                |
| Four-Leaf     | 200 marks, 3 jackpots  | jackpots one window in 6                                                                        |
| Second Wind   | 350 marks, 5 jackpots  | a jackpot outlasts the first faint; its speed bonus goes                                        |
| Fate's Favour | 600 marks, 10 jackpots | a jackpot in every window with a large monster                                                  |
| Heavy Haul    | 10 marks               | an item pact or jackpot gives one more                                                          |
| Deep Pockets  | 100 marks              | more quest rewards draw one more                                                                |
| Armory        | 200 marks              | pacts pay a weapon or armor piece more often                                                    |
| Master's Due  | 600 marks              | every pact pays a grade up, a hard one twice over                                               |
| Second Look   | 10 marks               | □ draws the chosen card again, once a quest                                                     |
| Gambler's Eye | 200 marks, 1 jackpot   | a card drawn again can be a jackpot                                                             |
| Your Terms    | 500 marks              | R turns a card's reward to another, never equipment; online, only the host's does, for everyone |

Where no other penalty fits the quest, as on a gunner's gathering quest
(three in all), Second Look draws the card another reward instead.

The gates count on a normal disc: the Guild Hunter Rank (the game's own),
the Village Elder's key quests by star, a monster's hunts (the save's
lifetime captures and kills, its subspecies and rare species together),
monsters captured, and a deposit from the real Item Box, which its slip pays
from. Quests cleared in each charted area, with no armor, and key quests
count a disc's clears from when it's first played, as do pickaxes and bug
nets broken (every real break; the Mega kits' never break) and points
gathered (every completed gather, by hand or with a tool); an old save
starts those at zero. Pact marks and jackpots kept (`pact_marks`,
`pact_jackpots`) count from the same start: the pact adds them as a
quest with a pact sealed is completed, a lost jackpot adding nothing.

A test build (`perksBoard` in `runWhetstone`'s options, `?perks-board` on the
web app) opens a design board at the Felyne instead: the seals, keystone,
notable and small, owned, open and locked; × goes on to the tree, where every
perk is for sale (at its price) and the gates' progress is made up (HR 4,
a filled Item Box, some monsters hunted and quests done).
Its second page shows each kind of gate's mark on an open and a locked
seal, and its third
counts how many fills the HUD draws in a frame, △ adding 250 at a time.

It's blob code (`blob/perks.c`, each group's perks in a `blob/perks-<group>.c`
it includes) on its calls of the START menu's hook, and the pad, HUD, quest
frame, quest load, hit and rewards hooks, so it goes in with the START menu
entry.

What it found (EU and JP (FUC), the same code at other addresses;
`src/patches/perks.ts` and each group's `perks-<group>.ts` have the details):

- The town's chat NPCs (those who only talk) talk through one routine in
  `lobby_task` (EU 0x09A95B70), called once a frame from one place with the
  talk object. It returns 2 to go on and 0 or 3 to end. Its first frame sets
  the NPC's talk ID at `+0x3B` (the Guild Hall Felyne 0x14) and its step at
  `+0x39` to 1. Its pages go through the EBOOT's `show_message(hud, text,
progress, kind, flag)` (EU 0x0883095C): 22 columns a line, `~C` colours
  and `~B` button icons, `progress` -1 for the whole text at once.
- Guild Points are the save's u32 at `+0x696EC`: the quest end's tally adds
  each quest's points to it (EU 0x0885058C, header `+0x3C` on a clear, `+0x40`
  on a fail), up to 9,999,999, and the game never takes from it. Its Village
  board reads it (`lobby_task`'s board filter, EU 0x09A8A778, through
  `game_sub`'s conditions, EU 0x09C19580): Kushala Daora's 4★ quests show
  once The Ruler of the Snow (10302) is cleared and it's 5,000 or more,
  Lunastra's and Chameleos's 5★ once Absolute Power (10401) is cleared and
  it's 10,000 and 15,000, Teostra's 6★ once A Troublesome Pair (10501) is
  cleared and it's 20,000. Once the first quest of a pair is cleared, the
  pair takes turns by save flags and the count isn't read again. So perks
  never take from it: the save's Whetstone data keeps what they cost
  (`points_spent`), the chart shows and spends the count less that, and a
  refund gives it back there (past it, for a perk never paid for, onto the
  count). Until 2026-12 perks took their price off the count, which could
  keep those quests off the board; a save from then gets what its owned perks
  cost back on the count, as spent, the first time it loads (`count_points`,
  after Bulldrome's refund), up to the game's cap of 99,999,999.
- The HUD draws about 3,600 fills a frame (`fill`, EU 0x0882D8DC): 3,588
  drew on the design board's fill page and 3,838 crashed the game. Text and
  the game's own HUD share the list, so the tree stops at 2,500; its busiest
  frame draws about 1,740.
- The quest's minimap asks `has_map(_, hunter)` (EU 0x08844654), from one
  place (EU 0x08843260), whether to draw: the Map skill (skill value 0x33 at
  0x85) or a Map (item 0x35F) in the pouch.
- The reaction handlers ask `has_skill(hunter, skill)` (EU 0x088D6A1C) once
  per effect: HG Earplug (0x5B, EU 0x09A6C1FC), Earplug (0x5A, 0x09A6C250),
  Windproof Low (0x82, 0x09A6BF30), High (0x83, 0x09A6BEC4) and Dragon (0x84,
  0x09A6BEE0 and 0x09A6BF64) and Quake Res (0xB5, 0x09A6C3D0). A non-zero
  answer takes the handler's blocked exit. The attacking monster is at the
  hunter's `+0x2F4` and its species (emID) at the monster's `+0x1E8`. The
  wind handler's 0xD5 check is left alone.
- The map draws each monster through one test, `(hud, monster)` (EU
  0x08844578), from each of three map views (EU 0x08843100, 0x088437E4 and
  0x08843F28): whether it's active and its area on the map's floor, then
  whether the map always shows it or Psychoserum, Detect or Autotracker
  reveals it.
  The icon's colour routine (EU 0x08844A78) asks the game's capture test,
  and only if it can be captured asks for Capture Guru (the call at EU
  0x08844B90); a yes builds the pulsing colour.
- A carve spot is a 0x20-byte record: its reward list's pointer number at
  `+0x10`, carves left at `+0x12` and its kind at `+0x14` (2 a body or
  tail). `register_spot(quest, spot, position)` (EU 0x0886CC24) copies it
  into the quest's 20 spots and adds Carving Celebrity's and Felyne
  Dismantle's carves; the body's calls are in `game_task` (EU 0x09AC951C and
  0x09AC9534), the tail's in `game_sub` (EU 0x09C69094). Every carve pointer
  belongs to one species, so a 1,088-byte table names a spot's monster.
- The quest's map is the stage manager's u32 at `+0x284` (the global at EU
  0x09A4F060), and a map's Base Camp the first of its stages in `game_sub`'s
  stage lists (EU 0x09CE470C); the hunter's stage is at its `+0x29A`. The
  areas' maps, day and night: Forest and Hills 2/16, Desert 3/17 (the Old
  Desert 27), Swamp 4/18, Volcano 5/19 (the Old Volcano 29), Jungle 6/20,
  Snowy Mountains 11/21 (its peak 23) and Great Forest 30/31.
- The hunter's `+0x55C` is the gunner's loaded shot/coating type, `+0x67C`
  the shots loaded in its clip and `+0x67D` the clip's size, not climate
  ([Hunter's Pact](pact.md)).
- An area's climate is the byte at `+0x3C` of the record the stage's area
  object returns (vtable `+0x28` of `**0x09A4F060`): 1 mild heat (the Desert
  by day), 2 strong heat (the Volcano), 3 mild cold (the Desert by night, the
  Snowy Mountains), 4 strong cold, 0 none. In heat, with no Cool Drink
  running (hunter `+0x624`), `game_task` (EU 0x09A6D7F0) counts the
  hunter's `+0x696` down and takes 1 health each time it runs out, and red
  health doesn't recover (EU 0x09A697B0); in cold, with no Hot Drink
  (`+0x626`), it runs the stamina timer `+0x632` faster (EU 0x09A69F50), so
  the maximum stamina falls sooner. All of them, and the sweating and
  shivering motions, ask `has_skill(hunter, 0x7B)` (Heat Cancel [Hi]) or
  `has_skill(hunter, 0x7F)` (Cold Elimination [Hi]), the skill in the call's
  delay slot: 11 and 9 calls in `game_task` on every disc. The HUD tints the
  health gauge in heat and the stamina gauge in cold (EBOOT EU 0x08840C24
  and 0x08840F30) unless `skill_of_tree(hunter, 0x30)` (Heat Res, EU
  0x088D6AC8) answers 0x7B, or `skill_of_tree(hunter, 0x31)` (Cold Res)
  0x7F. The Natives answer those 22 calls for the local hunter on their map.
- A hand gather completes in one `game_task` function (EU 0x09AAAA40): it
  finds the area's nearest gathering point, rolls its item and counts it
  down. A point is 24 bytes: position and radius, its item table at `+0x10`,
  gathers left at `+0x12` (0xFF endless) and its kind at `+0x14` (0 hand, 3
  mining, 4 bugs). Its table is `{u16 chance, u16 item}` pairs, and the
  picker (EU 0x0887265C) takes the RNG modulo the chances' sum, so doubling
  a chance raises its odds.
- `combine` (EU 0x0885B82C) asks its rate function (the call at EU
  0x0885B8A0) for the recipe's chance and rolls under it; Flash Bomb is items
  63 and 252, Sonic Bomb 35 and 266. A barrel bomb's spawner asks for
  Bombardier (`has_skill` 0x45, EU 0x09B82504) and scales the bomb's power
  (`+0x1E`) by 1.5, and asks again (EU 0x09B82684) to set its flag.
- Evade Distance Up is `has_skill(hunter, 0xBC)` in the evade code (EU
  0x09A9DCBC, 0x09A9F914 and 0x09AA43A4). A hit on the hunter is added up at
  its `+0x3B8` in `game_sub` (EU 0x09C42F00), with the store in the delay
  slot of a `has_skill` call (EU 0x09C43268). A monster's target hunter is
  its `+0x511`, its engagement a bit per hunter at `+0x503`, its aggro an
  s32 per hunter at `+0x554`, and bit 0x400 of `+0x638` asks its AI for a
  rage.
- The game asks `has_skill` for Runner (0xA8) in the stamina code (EU
  0x09A6A2F0, 0x09A6A40C, 0x09A99248 and 0x09AA9BB8), Adrenaline +1 (0xA3)
  in the potential code (EU 0x088D94BC) and Evade +2 (0xA2) in the roll's
  (EU 0x09A8B630). The stamina code's first two have a nop in their own
  delay slot, their `$a1` set earlier at 0x09A6A2B4 and 0x09A6A3D8 in the
  delay slot of a branch-likely (`src/patches/perks-bare-isle.ts` reads it
  from there). The roll's invincibility (EU 0x09A8B618, called from five
  places) sets the hunter's `+0x35E` to its base plus 6 with Evade +2; a
  true Evade +3 is base + 8. The hunter's armor is five 12-byte records at
  its `+0x4F4`, each piece's ID the u16 at `+2` (0 none).
- An item's carry limit is the byte at `+3` of its 24-byte record in the
  EBOOT's table (EU 0x0899D198), which about forty places read. The blob
  writes the raised limits there in RAM and puts back the disc's own, which
  the build passes it: the blob is loaded again on every save load and the
  table keeps what it wrote, so it can't read the game's values from RAM.
  Every pouch list draws a count in soft red when it's at the limit, so a
  full raised stack (15 Potions) is red as 10 is without the perk. A raised
  stack holds 99 at most.
- The monster update (called from EU 0x09AC5A1C) counts the paint timer (`+0x3D2`)
  down; 0xFF stops it. A mine or net's break roll takes the RNG from EU
  0x09AA1108.
- The Felyne island's Kitchen, found on the EU disc: a meal rolls each chef
  in `game_sub` (EU 0x09C1DBA0) and triggers when its chance is at least
  `rand() % 10000` (the call at EU 0x09C1DCD8). A working chef's meal
  experience is the game's XP call (EU 0x09C1E4B8 → 0x09C1C6D0) with 10, and
  the quest-end clear (EU 0x09A62080 → 0x09C1AE30) zeroes the meal. The
  Kitchen's tables in `game_sub` are the ingredients by the first chef's
  level (EU 0x09CCFA20), the 12 gift rows (EU 0x09CCF558) and the 5 tiers of
  28 meals (EU 0x09CCFA30).
- The island's comrade, found on the EU disc: its record comes from
  `game_task`'s init (EU 0x09A741BC → 0x08857C38), and its skills are the
  bits at record +0x34 and +0x38, copied to the comrade's +0x11E0 and
  +0x11E4. Its attack's element is asked at EU 0x09B9D1D8 → 0x09A87C78; the
  post-quest update is EU 0x09A61C54 → 0x09C1F6B8, with training
  0x09C25EE8, level-ups 0x09C26390 and unlocks 0x09C271A8. Comrade Attack Up
  and Defense Up answer `has_skill(owner, 0xC0)` and `0xC1` (EU 0x09A86AB0
  and 0x09A86CD8). Comrade's Bell sets bit 0x20 of its skills; the comrade
  state machine (EU 0x09A77DF8, state 4 at 0x09A7826C) resets its faint heal
  timer (+0x15FC) to 20 frames a tick, or 14 when that bit is set (tested at
  EU 0x09A77FBC and 0x09A782A4). Rob 'em Blind's chances are six u32
  by Fondness tier at EU 0x0893162C and 0x08931644, rolled at the quest's
  end (EU 0x08873CC0). Partner in Arms asks the EBOOT weapon getter (EU
  0x088DA398). Elemental and Status Claws find the target through the monster
  manager (EU `*0x09C121B0`, its 20 slots at +0x1220) and read its hitzones
  from the species' chunks (EU 0x09BB89B0) and its status thresholds on the
  monster (+0x444, +0x450 and +0x456).
- A monster's Vitals reuse what `hud.monsterHp` finds and draw on the HUD
  hook just after the hunter's own gauges (the call EU 0x0883FA68), centred
  along the bottom edge at y=259 (stacking upward 12 pixels apart when
  `hud.monsterHp` isn't linked).
- The weighted picker (EU 0x0887265C) rolls every carve, capture and break
  from a per-monster list. A carve's comes from the EBOOT's carve function
  (EU 0x0886CFA0), called from one `game_task` `jal` (EU 0x09AAA7C8); the
  capture and break filler calls the picker itself (EU 0x088725F4). Fortune
  doubles the list's rarest chances (the least and any within 1.25 times it,
  while the least is 20% or less) for the game's roll, then puts them back.
  An Account Item (Carapaceon Brains, Piscine Liver) counts as neither: it's
  the Guild's for Pokke Points, and rarer than the parts on some bodies.
  For the quest's rewards, the quest frame doubles them in each of the
  quest's reward lists once a covered monster is slain or captured, so the
  game's roll (or Poogie's picker) sees them, and the rewards hook puts them
  back; the quest object is the global the carve call loads (EU
  0x08A62C7C).
  The quest object's reward tables are at `*(quest + 0x5C)` (kind 0x8000 the
  main table) and its slain and captured counts are u16 per emID at `+0x29C`
  and `+0x350`; the reward box is 32 slots at the save's `+0x390`, 16 quest
  then 16 capture and break, and Hoard rolls the main table once more into
  the first free quest slot (none when all 16 are full).
- The hunter's action is a byte at `+0x299` (71 hand gather, 74 and 124
  carving, 31 dashing, 5 sheathing; all of group 0, the byte at `+0x298`). `game_task`'s action update (EU
  0x09AA0D08) sets the item timer `+0x414` to 60 and starts the carve
  motions at two calls; the hunter is released when the timer has run out
  and the motion ended, so a Lore changes the timer and the animator's rates
  (`+0x94`, `+0xD4`) together. The EBOOT's animator step (EU 0x088D5C7C)
  runs after the action update each frame and rewrites those rates: it
  leaves them for motions 3 (the dash's), 0x22, 0x23 and 0x731, clamps them
  to at least 2.0 for 0x195-0x1A7 (gathers, carves, sharpening), and sets
  them to 2.0 times the hunter's speed (`+0x69C`, f32) for every other
  motion. The action change (EU 0x09A67530) sets that speed to 1.0.
- The dash (action 31, EU 0x09A9E188, R held) writes its rates as 2.5 every
  frame and steps a constant 5.0 along the hunter's facing, on top of the
  ordinary movement. Sprinter rewrites the four `lui` words of the 2.5
  (`+0x3C`, `+0x80`, `+0xAC`, `+0xD8`) to 3.125 and the two of the 5.0 (EU
  0x09A9E374 and 0x09A9E3B4) to 6.25 while owned, and drops the caches.
  Several are branch targets, where PPSSPP before 2.0 shows its own word
  in place of compiled code, so the blob never reads them back: it writes
  them on the first quest frame after a quest load and when the perk is
  gained or lost. Headless on EU (2.0 and 1.20.4), the dash's first 20
  frames covered 221 units without it and 277 with it.
- The sheathe (action 5, EU 0x09A9C060) plays motions 0x3EA and 0x3EB
  (0x3E9 or 0x3F2 for some weapons) and waits on the animator's running bit
  (`+0xBC` bit 0). The animator sets these motions' rates itself, so Quick
  Sheathe sets the hunter's speed to 1.3 while the sheathe runs (a higher
  one stays), which the animator turns into 2.6; nothing else in the
  sheathe reads the speed. A hand gather asks High Speed Gathering
  (`has_skill` 0x8B, EU 0x09AA0DE4).
- The minimap's HUD dispatch (EU 0x08842EE8) calls the normal view (EU
  0x08842F70) with the map at (0x13C, 0x20), scale 1.0
  (FUComplete's "Minimap scale" rewrites it as it boots, so the hook reads it
  from the zoomed view's `lui`, EU 0x08842F24, a delay slot; the normal
  view's starts a JIT block, where PPSSPP before 2026-10-11 leaves its own
  word, and the map drew at a scale of 0). It places a monster's icon from its stage-local `+0x260`/`+0x268` as
  `x0 + local × 150 × zoom / size`, the zoom per map from the EBOOT's table
  (EU 0x08938A7C); a gathering point's x and z are the same coordinates.
  The save's `+0x6AF10` is the quest's map, and
  `get_area_nodes(quest, hunter + 0x29A)` the area's points. The zoomed
  view (EU 0x08843A7C, HUD `+0x576`, which □ toggles: "Map Zoom In") shows a 30.4-wide window of that 150-pixel frame round the hunter,
  its corner the hunter's place less 15.2 (clamped to the frame), 5 times
  as large: a point lands at `152 × 5 × (P − corner) / 150` from it.
- `game_task`'s item use calls the duration helper (EU 0x09AACCF8) with
  18,000 frames for a Cool Drink (item 0x15, EU 0x09AAB960) and a Hot Drink
  (0x16, EU 0x09AAB8DC) and stores the answer in the hunter's `+0x624` and
  `+0x626` (u16 frames, counted down each frame). Acclimation doubles it on
  the Desert, Old Desert, Volcano, Old Volcano and Snowy Mountains maps.
- A thrown item keeps its item ID at its attack's `+0x18` (0 for a melee
  attack). The status buildup (`game_sub` EU 0x09C44F08) is the hit hook's
  call: Weighted Knives adds half the hit to the part damage (`+0x3B8`) and
  half the attack's `+0x2A` to the counter the game just used (`+0x38C`
  sleep, `+0x390` poison, `+0x392` paralysis; poison's special state at
  `+0x1118`). Trap Master is `has_skill(hunter, 0xC2)` in the trap tool's
  code (EU 0x09AAD290); Quick Trapper answers yes for traps 78, 79, 868
  and 871. Placed bombs are objects in the manager's list at `+0x502C` (the
  manager's global EU 0x09C18FD0): kind `+0x0C` 0x0A, owner `+0x10`, item
  `+0x18`, grounded `+0x3C`, hit flag `+0x76`, fuse `+0xC2`. The attack
  code's trigger (EU 0x09B66D50) sets `+0x76` on a bomb near a hit, and the
  bomb's update (EU 0x09B85F60) then runs its fuse and blast; Remote
  Detonation sets the same flag. The kick is SELECT; the pad hook keeps it
  from the game while a bomb is down and gives a lone press back after.
- The gather button's use-at-spot function (EU 0x09AA6D70) reads the chosen
  pouch slot with `pouch_slot` (EU 0x08856884) from four calls and tests for
  a pickaxe or bug net; a kit answers those calls with an Iron or Mega
  tool's slot, and a Mega kit the break roll's RNG with a success. A break
  takes the tool at EU 0x09AA1218, which counts the picks and nets broken,
  and every gather ends in the item roll (EU 0x09AAAB28), which counts the
  points gathered.
- `quest_cleared(save, id)` (EU 0x0884FE80) tests a quest's cleared bit in
  the save's 64 bytes at `+0x4428`; the Hunter Rank is that test on eight
  urgent quests. The save keeps a monster's lifetime captures at `+0x44CC`
  and kills at `+0x46E8`, a u16 per emID, and the Item Box is 1,000
  four-byte slots at `+0x3428`. A cleared quest's rewards run
  `RF_HOOK_REWARDS` with the quest object, whose `+0x68` leads to its type
  (bit 26 a key quest), ID and map.

The blob takes the talk's call: for the Felyne, from the frame after the
game's talk sets up, it shows the greeting and the tree in place of her
chat and keeps the game's input locked (the pad object's `+0x17`) until the
buttons are up after she's done. Each other perk takes the game's calls
the same way: for an owned perk it answers the game's question (a skill, the
map, a capture, a pouch slot) or changes what the call is given or gives
back, and otherwise makes the game's call. The stacks, Provoker, Vitals,
Hoard, Weighted Knives, Remote Detonation, the carve, run and sheathe rates
and the gates' counts run on the pad, HUD, quest frame, hit and rewards
hooks.

## Bulldrome's island

Bulldrome is hunted a few times and left, so its island is short and its
perks are its own: Bulldrome Stand (300 GP, 1 hunt) keeps a limping
Bulldrome from running off, Herd Breaker (750, 3 hunts) makes a
Bullfango's knockback or knockdown only a flinch, and Truffle Snout (2,000,
15 hunts), the keystone, gives mushroom points one more gather by hand, as
boars root out mushrooms.

- Stand: a limping monster leaves by the game's call to move on (`+0x544`,
  its priority `+0x53D`), which the game skips while the priority is 0x80
  or more; the limp is `+0x546`. Each quest frame, a living Bulldrome
  (emID 68) in the monster manager with the limp set has the call cleared
  and the priority held at 0xFE, given back (0) when the limp ends or the
  perk isn't owned. Hunted (Hunter's Pact) holds at 0xFF and is left alone.
  It needs the manager Vitals finds.
- Herd Breaker: on Cat Overboard's call ahead of the quest's step (EU
  `game_task` 0x09A6B0F8's caller), a hit waiting on the hunter (`+0x285`)
  from a Bullfango (emID 5) in the monster manager with reaction (`+0x3CA`)
  2, 3 or 4, the game's knockback and knockdown, is made 1, the flinch. It
  needs Cat Overboard's call and the monster manager found.
- Truffle Snout: one of the Forager tree's extra gathers (Bone Picker,
  Honey Hands), in the gathering track: a hand point whose likeliest item
  is a mushroom (the one the gather cue shows) gets one more gather when it
  runs out, once a point. A herb point with a mushroom in its table isn't
  one. It needs the gathering code found.

Before these the island had seven perks (Sighting, Captor, Tracks, Vitals,
Nerve, Fortune, Trophy), whose bits are places 7 to 13 of `perks`. A save
from then gets back the price of any it owned and loses them, once, on
load (`struct rf_save_data`'s `bulldrome_island`, 0 until done). Places
7 to 9 hold the three new perks; 10 to 13 are retired (`RETIRED_FIRST`,
`RETIRED_PERKS`): never drawn, owned or sold, and hidden in the editor.

## Fog of war

Regions with a reveal in `regions[]` (`blob/perks-chart.h`) start hidden: a
gate (Hunter Rank, Village stars or a milestone counter) and/or a perk to own.
Under fog a region has no land, marks, seals or routes, the cursor and the
D-pad never stop on it, the Guild Hall's stub toward it isn't drawn, SELECT's
list leaves it out and the camera can't leave the chart for it (its fog is
inside the chart's edge, so it shows there).

The fog is one bank over the whole chart, rolling in from its edges to the
islands. As the chart opens, a coarse grid (64 chart pixels a node, 7 KB)
takes how far each node is from its nearest piece of land, and that land's
region. The view is a grid of cells 32 chart pixels across, doubled zoomed
out until a cell is 22 pixels on screen, each reading the coarse grid at its
middle: within 48 chart pixels of revealed land (or 5/8 of a cell, if that's
more, so no fog reaches a coast zoomed out) the sea is clear, then the fog
thickens over 50 to a full bank; land under fog, and the open sea out of
reach of land, is all bank. Each cell is blurred with the eight round it.

Drawn, the fog is a flat bank and round clouds over it. The bank is where the
fog passes 200 of 255: strips 4 pixels tall, each one fill from where the fog
(between the cells' middles) crosses 200 to where it crosses back. The clouds
sit on a lattice 0.7 of a cell apart, rows staggered, each point moved
anywhere in nine tenths of its place so no lattice shows. A cloud's size runs
from a quarter of the spacing in thin fog to 2.55 times it in the bank, give
or take 17%, and its alpha is the fog's under it; it's lit on top past 40%
fog, and drifts. A cloud is seven non-overlapping bands (one even alpha), five
when it's wholly in the bank and its neighbours hide the steps, and fewer
when it's small on screen (a step each way per 10 pixels of radius). The bank and the
clouds stop 300 fills short of the frame's budget, for what's drawn after
them; when what's left is short, every cloud in view is drawn plainer, then
only every few, so they thin out evenly. The
clouds in reach of the view are worked out with its cells, so a frame only
moves them. The look and its numbers come from the editor's fog lab
(`pnpm --filter whetstone editor`, then `/fog-lab`), which draws five ways of
doing the fog at the PSP's resolution with only fills, and counts them.

| Region                          | Reveal                                                                                                          |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Guild Hall, Field Pouch, Felyne | Always clear                                                                                                    |
| Chart Room                      | Hunter Rank 2                                                                                                   |
| Tactician                       | Chart Room's first perk owned                                                                                   |
| Each monster's island           | That monster hunted or captured once (its `CT_HUNT_` counter, which counts its subspecies and rare species too) |
| Quest Rewards                   | Hunter Rank 4                                                                                                   |
| Poogie's Pen                    | Bonded 20                                                                                                       |
| Hunter's Pact                   | Only with the pact (as before); no fog                                                                          |

The fog lifts for good: its bit is in `rf_save_data.regions_seen` (regions 16
on in `regions_more`), by the region's place, set when the reveal is met. When the chart is open and one is met (a purchase, or on opening
after the quest that earned it), the next region's fog thins out over about a
second, down to the clear sea round its coast, with the purchase sound, and the view glides to its first perk and
chooses it. One region at a time, a couple of seconds apart; with more than
two waiting (a save with many monsters hunted before their islands had fog),
all of them at once, the view going to the first. Region 1 was the Bestiary
until 2026-12 and is Bulldrome's island now: its bit is cleared once, on
load (`bestiary_split`), so Bulldrome's fog lifts on its own hunt. A save from before
the fog that already owns a perk in a region (and the design board's disc, and a
disc without the gates) has no fog there, with no ceremony. The editor's Fog
box previews it, and its inspector sets each region's reveal.

## Second Comrade

Owning it, two Felyne Comrades come on a quest. Choose one in the Comrade
list, then another from the Active Roster; a third takes the older one's
place, and No Comrade sends both home. The box over the list names both, and
the windows under it sit a line lower. Comrade Info (START, Reference) has a
page for each, side by side. Both fight, and both gain XP,
points, Fondness and the skills the quest's monsters teach. The items a
Comrade brings back are the first one's (the one higher in the roster), as
is anything else that reads "the Comrade", such as Rob 'em Blind (Watchful
Eye draws a health line under each Comrade's name plate). Without the perk, or with it refunded, the game
takes its one Comrade, and the list leaves only the first of two marked.
It's blob code (`blob/two-comrades.c`), linked with the perks.

What it found (EU, US and JP (FUC), the same code at other addresses but
for the list's draw; `src/patches/two-comrades.ts` has the details):

- The game takes the first Active Roster record whose "coming along" bit
  is set. The blob moves that bit to the second record around each of the
  game's own routines that has to act for it: the spawn, the unit's coat,
  the quest end's award and the monster-taught skills.
- The Comrade is a unit in the quest's table of 6, in slot 1. Slots 2 and
  3 are for hunters online, so the second takes slot 2. The first is
  taken out of slot 1 while the second spawns, as the stat code answers
  for whatever Comrade is there.
- The save holds one Comrade name, the last chosen one's; the names come
  from town's message files, which a quest doesn't have loaded. The blob
  keeps each chosen Comrade's name in Whetstone's save data.
- Comrade Info is one EBOOT function, `page(menu, x, y, record, 0)` (EU
  0x08833290, JP and FUC 0x088333C4), 224 of the screen's 480 wide, so the
  blob draws it again 224 to the right; its paw mark's x is the screen's, not
  the page's, so that call is hooked too. In town it looks the name and the
  coloration up by the record. In a quest it prints the save's one name and
  one coloration, the last chosen Comrade's, so the blob makes those the first
  one's, keeps the second's, and puts them in the save as its page is drawn.
  It reads the colorations' words once the hunter is free in town (the town's
  frame, `tick(town)`): the game registers town's text before it's read in.
  Its attack and defense are the unit's in slot 1, or the record's with none
  there: the second's unit stands in for its page, and in town the slot is
  emptied, as a hunter online can be in it (Village hunters), unless it's the
  player's own.
- Two Comrades with the same hunter to follow walk in the very same spot,
  so the blob pushes the second off the first when they overlap. The
  position is at the unit's `+0x200` (`+0x40` is drawn from it). The game
  doesn't hold a moved Comrade back from walls or off a drop (pushed in
  PPSSPP, it left the map, then walked back), so the push is toward the
  hunter, and only when the hunter is on the same level.
- The Comrade list's draw puts the saved name, or dashes, in a one-line box
  over the list (EU 0x09C253E8, JP and FUC 0x09C20498). Its layouts are in
  the overlay's data (EU 0x09CD06E0, JP and FUC 0x09CCB6A0): the box at
  x 344, y 8, lines 16 apart, one line; the list at y 102, four lines. The
  Select/Cancel box between them takes its y, 62, from an
  `addiu $s0, $zero, 62` (EU 0x09C25DD8, US 0x09C25ED8, JP and FUC
  0x09C20DD0). The blob sets the two layouts and rewrites that instruction
  as the list is drawn. The Japanese discs copy the layouts as halfwords, so
  their draw has a signature and print offsets of its own.
