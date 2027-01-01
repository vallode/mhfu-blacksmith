# Hunter's Pact

`pact.enabled` (Monsters → Hunter's Pact in the web app) offers pacts at the
start of every quest, as Hades' Pact of Punishment does: penalties taken
for rewards. Online, the party votes on one set of pacts
([Online quests](pact-online.md)). In base camp the screen darkens and three parchment warrants
(using the HUD's own quest-parchment texture on `0x8001`, or its dark
weathered hide edged in gold for a jackpot) open above the rest of the HUD,
under the hunter's gauges, under a floating title and live payout row and
above a notched foot strip. A card is
a pact drawn at random: its tier at the top (1 to 3 gold stars by weight, or
the HUD's gold crown for a jackpot), its reward's icon directly on the
parchment (an item or piece of equipment with its own, as the pouch and
equipment box show it at twice the size; zenny the game's coin icon, Tigrex
Coin's in gold, and more quest rewards its "?", item 883's in white; item
IDs are the same on every disc), the reward's name, a rule, and the penalty
in white under a small red cross. Text too long for a card breaks into two
lines where its phrase does: after a colon or comma, else before a value
("Monsters' attack" over "+60%"). Left and right (or the stick) go along
the cards, round from one end to the other, and do nothing on the bottom
strip; up and down go from any card to the strip, and from the
strip back to the card last left.
The cursor is a pulsing yellow frame that lifts its card; the disc's confirm button (Cross on EU, Circle on JP) takes
a pact, which slams the HUD's crimson paw stamp onto its corner, updates the header's payout and marks, and turns its reward
yellow, or puts it back. The bottom strip seals them ("Hunt without a
pact" with none taken). The menu's sounds play as the cursor moves and a
pact is taken or put back. Sealing lets the cards not taken fall away,
lifts the taken ones and sends a gleam across each in turn, a chime each;
the text goes, the frames fade, and the window closes about a second
later (any button closes it at once); "Hunt without a pact" closes it
straight away. While the window is open the game is paused, so a monster
beside the hunter's start waits too: the pact uses the game's own pause, as
photo mode does (with the same patch, so without its dimming; [Photo mode](camera.md#photo-mode)),
and the gauges, map and item bar are hidden until it closes. It also holds
the game's input lock, as shops and dialogues do. The window opens
as the quest fades in from black, the second frame the quest file and the
hunter are loaded (up to a third of a second for the hunter). Penalties last
the quest. The cards are drawn from a round kept in the save
(`pact_round`) and the quest, not the moment: leaving a quest and taking it
again offers the same cards while the same penalties fit (a meal is spent as a
quest is left, so Empty stomach no longer does), and Second Look and Your Terms redraw the same
again too. The round moves on as the village does:
when a quest's end rolls the village and restocks the farm (the game's
`roll(save)`, EBOOT EU 0x08855428, its call in `game_task` hooked: see
[Resting moves the village on](village.md#resting-moves-the-village-on)),
and when the hunter's sleep in the House's bed rolls it
(`house.bedCycle`). Where that call isn't found,
a quest cleared moves it on instead. The Added monster is picked from
the round too. Online, the vote's seed deals them instead
([Online quests](pact-online.md)). Once sealed, the pacts taken (each
penalty, then its reward after a ★, as the window showed them; text can't
show the item icons) take the place of the quest's description, in every language, so the quest's info (Start, View
Quest Details, page 4, "Quest Details:") shows them for the rest of the
quest. Page 3's fail conditions have room for one more line only.

| Penalty                                   | Weight |
| ----------------------------------------- | ------ |
| Monsters' attack +30% / +60% / +100%      | 1/2/3  |
| Time limit: N minutes (a third / a fifth) | 2/3    |
| One cart: a faint fails                   | 3      |
| No supply box                             | 1      |
| Frail: health capped at 50                | 2      |
| Winded: seen, half stamina recovery       | 1      |
| Dull blade: a colour lower                | 2      |
| Brittle blade: twice the wear             | 1      |
| Deliver 50% more / twice as many          | 2/3    |
| Hunted: monsters follow you               | 2      |
| Unseen: being noticed fails               | 2      |
| Cloaked: monsters turn invisible          | 1/2/3  |
| Frenzied: rage comes sooner / at once     | 2/3    |
| Break a part, or fail                     | 2      |
| Quota: N gathers, or no pay               | 3      |
| Butterfingers: a hit drops a find         | 2      |
| Dry: no healing items                     | 3      |
| No Flash: a flash bomb fails              | 2      |
| No Traps: a trap fails                    | 2      |
| Capture or nothing: no kills              | 2      |
| No combines: only what's crafted          | 2      |
| Light pack: half the ammo                 | 2      |
| Jammed: a shot less a clip                | 2      |
| No rapid fire, Crag or Clust              | 2      |
| Solo: your Comrade stays home             | 1      |
| Cursed: a negative armor skill            | 1/2    |
| Added monster: another to hunt            | 2/3    |
| Soullink: Comrade / party shares health   | 2      |
| Bloodthirst: seen, drains, hits heal      | 2      |
| Infested: small monsters keep coming      | 2      |
| Instinct: your HUD is hidden              | 3      |
| Empty stomach: no kitchen buffs           | 1      |

Cursed gives the hunter a negative armor skill for the quest, named on its
card ("Cursed: Worry"). Its weight is the skill's tier, drawn from that
tier's pool; the harder and more annoying the skill, the more it pays:

| Weight | Skills                                                                                                              |
| ------ | ------------------------------------------------------------------------------------------------------------------- |
| 1      | Attack Down (Large), Defense -40, Hunger Increase Hi, Recovery Speed -2, Sharpening Half, Reloading Speed -3, Taunt |
| 2      | Reckless Abandon -3, Constitution -2, Flat Footed, Worry, Faint Duration x2                                         |

There's no curse of weight 3 yet.

The game keeps the hunter's active skills as six activation IDs (`hunter`
`+0x676` on EU, the EBOOT's activation table's IDs), and `has_skill(hunter,
skill)` (EU 0x088D6A1C, which searches them) is how every effect of a skill
asks for it: the attack and defense the hunter's stats are worked out from
as they change (Attack Down, Defense, Worry), the stamina code (Hunger, Flat
Footed, Constitution), red health's recovery, the whetstone, a bowgun's
reload, a faint, the monsters' choice of target. So the curse is its ID
written into a free slot when the pact is sealed; every frame of the quest
it's written again if the game built the list afresh, and once the quest is
over it's taken out. `findSkillList` finds `has_skill` by its code and reads
the list's offset from it; where it isn't found, no curse is offered.

A skill is offered only where it costs something: a slot is free, and no
skill of its own tree is active (the game asks for the positive ones first,
so Attack Up would win, and a curse the armor already has would cost
nothing), nor one the game asks about first from another tree (Stellar
Hunter's attack before Attack Down, Emboldened before Worry). Sharpening
Half is a Blademaster's, Reloading Speed a bowgunner's, Faint Duration
needs a large monster, and Taunt a large monster and a Comrade along, as it
only sways which of them a monster goes for; it never comes with Solo.
Recovery Speed never comes with Glass, Bleeding or Bloodthirst, which
leave no red health to recover. No window holds two curses. A quest left before it's
over (abandoned) takes the curse out as well.

No combines disables the START menu's Combine, the only way to combine in a
quest: hook 8 greys its row (label ID the second in the quest menu's table)
and refuses it when chosen (entry 1), as the game refuses its placeholder. A
Combine already open when the pact is sealed closes the menu. Gunners can't
make ammo, nor Blademasters Max Potions, traps or flashes. It is offered on
any quest on a disc with the START menu's hook.

Dry bars the healing items: every Potion, Mega Potion, Max Potion, Ancient
Potion, Supply Max Potion, First-Aid Med, Herbal Medicine, Health Flute, Herb
and Lifepowder stays where it is, and can't be used. Its icon is crossed out
in red wherever the game draws it (the item bar and the START menu's pouch),
and using one, as the game would an empty slot, plays the refusing sound, with
a strip at the top showing its icon. Herbs can still be picked up and combined,
the products just can't be used. No heal lands on the hunter at all: not a
Hunting Horn's healing songs, a Comrade's heal, another hunter's Health Flute
or Lifepowder. The bed in Base Camp and the red bar coming back are the game's
own and still work. It's offered where the pouch or the quest's supply box
holds a healing item.

What it hooks (`findDryHooks`, found by signature on every disc):

- **Use:** item use `item_use(hunter, mode)` (EU 0x09AA7480) looks up the slot
  in hand with `pouch_slot(save, hunter+0x648)` first; a count of 0 takes the
  game's own refusal (sound 0x15, and in mode 1 the hunter's `end` call). Hook 8
  takes that call, makes it itself, and answers a healing item's slot with an
  empty one. Every use goes through it: drinking and eating (action `+0x299`),
  and the effect lands later, in the dispatcher (EU 0x09AAB210). The slot is
  the live pouch's (save `+0x6AEA6`, or where More pouch slots moved it), not
  the save's `+0x43C8`: the game copies one to the other only as the quest
  starts and ends, so what the quest hands out (a supply box's First-Aid Meds)
  and uses is only in the live one.
- **Icon:** the item icon routine (EU 0x0882E0D0, `icon(hud, item, x, y, w, h,
..)`, whose last arguments are in `$t0`, `$t1`) draws the item bar's icon and
  the START menu's pouch. An entry hook (with the ten registers its
  stub saved) draws the X first, in the HUD's top layer; it runs inside the bar's own
  draw call, so the item bar's size and place carry to it.
- **Heal:** the hunter's health change (EU 0x088D6594, `add_health(hunter,
s16 delta)`, `vtable[0x68]` of the hunter class; items' effects call it with
  their amount, 20 for a Potion) is an entry hook as well; the blob sets the
  delta to 0 when it's positive on the quest's hunter with health left. The
  Hunting Horn's songs, a Comrade's heal (also `vtable[0x68]`, with 20 or 40)
  and another hunter's items reach it. Not seen in game yet for the Horn.
- **Red bar:** its refill (game_task EU 0x09A69A20, in the hunter's frame:
  every 60 frames, 15 to 240 with the recovery skills, where the health is
  under the red bar) heals through the same `vtable[0x68]`, by the gap or 1
  to 3, whichever is less. The heal hook lets a call through when its `$ra`
  is one of the refill's two calls' (EU 0x09A69AD4 and 0x09A69AEC), found by
  signature; without it Dry isn't offered.

The three gunner pacts are for a bowgun (the hunter's `+0x4E9` is 6; a bow
has no clip, and shoots from coatings), one of them a window (one group), and a pact
whose hunter at the seal isn't a bowgunner pays nothing. A bowgun's shots are
items in the pouch (96 Normal S Lv1 to 127 Armor S, bit `+0x55C` of the
shot loaded); the pouch the game uses in a quest is the live one
(`rf_pouch_live()`, or the save's `SAVE_LIVE_POUCH`), and the save's and the
hunter's (`+0x568`) are copies of it. `+0x67D` is a clip's size, which the
game sets from the weapon's shot table (`BGShotTable`) when the shot changes
or the gun reloads, `+0x67C` the shots loaded, and `+0x646` what a reload
takes from.

- Light pack keeps the upper half of each stack of shots, in the live pouch
  and its copies, and puts the lower half in the item
  box (what the box can't take stays). Offered with a stack of two or more.
- Jammed holds the clip a shot short (at least one) every frame, and the
  loaded shots to it. The game's own writes to the clip (a change of shot, a
  reload) are told from Jammed's by their value: another one is the game's,
  and loses its shot in turn. Offered with a clip of two or more.
- No rapid fire, Crag or Clust turns off the weapon's rapid fire by zeroing
  the flags of its entry in the game's rapid fire table (`{ u32 weapon ID, u32
flags }`, to ID 999; EU 0x08979488, found from the sharpness table's address
  like the extractor does), put back when the next quest starts. Crag S and
  Clust S (items 105 to 110) go to the item box, and are taken out of the
  pouch as they arrive (a supply box's); one loaded is emptied, with nothing
  left to reload from. Offered with rapid fire on the weapon, or those shots
  in the pouch.

Solo keeps the Felyne Comrade home, both with Second Comrade: it's only
offered with a Comrade along. Once the game runs again after the seal, it
takes each Comrade out of the quest with the game's own despawn, `despawn(units)` (EBOOT, EU 0x088DC8DC), the one
`game_task` calls at the quest's end (EU 0x09A61D6C). It reverses the quest
load's spawn: it takes slot 1's unit out of the unit table (the hunters' are
slots 0 to 3) and out of the list the game updates and draws its units from,
runs its destructor and frees it. A second Comrade is moved to slot 1 for it.
The save's roster is left as it is, so the quest's end counts the Comrades
chosen as usual, awards included (its test reads the save, not the unit). The
quest end's despawn reads slot 1's unit without testing for one, so an empty
slot would crash the game: that call comes through hook 8
(`findComradeDespawn` in `src/patches/two-comrades.ts`) and is skipped while
slot 1 is empty. The despawn waits for the window to close and the game to
run again (the first pad read without the pause, before the game's task
runs): paused, the game goes on drawing the scene as its last running frame
set it up, the Comrade included, and drawing the freed unit crashed it (EBOOT
EU 0x0886171C). The window opens, pausing the game, as the quest fades in, so
a Comrade has had 20 frames at most before the window, and stays in sight
behind it until it closes.
Solo is only offered where the unit manager and that call are both found
(they are on EU, US, JP and FUC).

Bloodthirst drains the hunter's health a point every two seconds (as
Bleeding does) while a large monster sees them, as [Winded and
Exhausted](#winded-and-exhausted) tell it, down to 1 (never a
faint of its own: at 1, the next hit is one). It stops a few frames after
the monster loses the hunter or they leave its area; Bleeding never does. The red health is held to
the hunter's health, seen or not, so wounds don't heal by themselves. The
drain counts the quest clock's ticks, so it stands still in a pause, a cut
scene and the pact's window, and stops once the quest is over. The hunter's own hits on a living
large monster heal an eighth of the health they take off it, up to the top of
their health; the rest of a point is kept for the next hit, so a pellet's
few HP count as much as a big hit's. What a hit takes is worked out as the
game does it (and as damage numbers show it, with the same float rounding):
its damage, with what a Guild perk or an open wound adds to it, times the
monster's defense, at least 1, and no more than the monster had left once
the frame's earlier hits are taken. Hits on small monsters heal nothing.
Items heal as usual, and Dry doesn't stop the hits' healing. The hits come
from the hit hook damage numbers and monster wounds use (hook 7,
`findHitSite`): a first callback notes the monster's part damage before the
others add to the hit, and the heal is the last callback
(`rf_pact_hits_init`, called after the perks' and wounds' in `rf_init`), so
it sees what they added. Online, the hunter's hits on a monster another
console runs never reach that hook, and heal from hook 16's (`thirst_elsewhere`;
[Code loader](code-loader.md)), up to the health that console last sent less
what the hunter's hits took since. Where the hook isn't found, Bloodthirst isn't
offered. It needs a large monster, and never comes with Glass or Bleeding,
nor with Unseen, where being noticed fails the quest before it drains.

### Winded and Exhausted

Winded (weight 1) halves the hunter's stamina recovery, and the Exhausted
jackpot cuts it to a fifth (80% less), while a large monster sees the
hunter, so getting to it costs nothing. Seen is one alive and not
captured, in the hunter's area (`+0x29A`), whose engagement bits (`+0x503`)
have the hunter's, as Unseen reads them, or a siege monster there (whether
one ever engages a hunter isn't known). The bits alone outlast an area
change: a monster keeps them for a minute or more. The bar keeps its length, so a roll, a
sprint or a guard still costs what it does; the recovery comes back once
the monster loses the hunter or they leave its area, a few frames after, and an Energy Drink's or
a rest's gain is the game's as ever. Both need a large monster, and only
one comes in a window.

Each frame the hunter's update in `game_task` (EU 0x09A694E0) looks at the
hunter's state (`+0x298`, `+0x299`) and, unless it's one that keeps the
stamina where it is, calls `stamina_add(hunter, 2)` (EU 0x09A6A1D0; US
0x09A6A2D0, JP and FUComplete 0x09A654D0), which adds to the stamina
(`+0x55A`) and holds it between 0 and the bar's length (`+0x62E`): 60 a
second. There are seven calls, one for each branch of the state; the block
ends with the run's drain, `stamina_use(hunter, -1)` (EU 0x09A6A270). The
pact takes the seven through hook 8 (`src/patches/pact-rest.ts`): while
the hunter is seen, Winded calls it with half the gain and Exhausted with
a fifth, each keeping what's left of a point for the next call (the game's
2 a frame becomes 1 a frame, and 2 every five frames). The other gains are other calls, which
it leaves alone. Where the block isn't found, neither is offered.

They were first caps on the bar (half, and a quarter, of its length at the
seal), which held a hunter at 25 stamina for the whole quest whatever they
did: no sprint, and nothing to play around.

### Soullink

Soullink (`blob/pact-soul.c`) makes one health of the hunter's and their
Felyne Comrades' (one or two, unit slots 1 to 3), offered with a Comrade
along; online it's the party's, the hunters on the quest
([Online quests](pact-online.md#soullink)). It never comes with Solo or Dry
(one group), nor beside Glass, whose 1 health would make any hit a fail,
nor Bleeding, whose drain would take everyone's health down with it.

- **One health, as shares.** The health is a share of a whole, and each
  member shows the same share of its own most health. Every quest frame,
  each member's change since the last (a monster's hit, poison, a Potion, a
  Comrade's horn) is taken as a share of its own most and added to the
  whole, at most full; each member is then set to the whole's share,
  rounded, and never to 0 while any is left. A hit that takes a third of a
  Comrade's health takes a third of the hunter's; a Potion heals the
  Comrades as well.
- **Red health.** A hunter's loss by another member's change takes their red
  health down as much, so the red left is their own hits', to win back as
  ever; a heal raises it with the health, as the game's own heal does.
- **Running out is one faint,** the hunter's, whoever's change it was: a
  member taken to 0, or changes in one frame that take more than is left.
  The Comrades fall with them (their health at 0, which they answer by
  burrowing away as they do when beaten), but for one already resting underground. The faint is the game's own: the
  hunter's health at 0 and a hit waiting (unit `+0x285` = 2, `+0x2F4` the
  hunter, reaction `+0x3CA` = 0xE), which the hunter's next step answers with
  the faint, its message, the reward's cut and the cart, as for any hit at 0
  health. The health at 0 alone isn't enough: the game checks it only as a
  hit lands (seen on EU headless from the `eu-quest-comrade` savestate: at 0
  health and nothing more the hunter stands on; with the hit waiting they
  faint, with an attacker of the hunter themselves, of none, or of a
  Comrade, and while they can't be hit, `+0x35E`). The reaction has to be one
  that can't be blocked, 0xE or 0xF: a hunter blocking (the check is EU
  0x09A6C868) takes only the recoil of any other, without the look at the
  health, and stood on at 0 when it was 1. A monster's hit in the same frame
  can still take the waiting one's place and be blocked, so a hunter standing
  at 0 health for three frames (action group not 3, fainted, which lasts until
  the cart gives the health back; posture `+0x280` not 2 or 3, thrown or
  lying, which end in the faint) gets the hit again. A heal before
  the faint (a Potion's, a horn's) is taken back: only health with the faint
  seen and over is the cart's. A Comrade at 0 health
  falls by itself.
- **A Comrade's rest is its own.** One that has burrowed away (action 0, with
  the underground bit 0x400 of `+0x111C`) is out of the link: the game heals it
  to full before it comes back, which would heal the hunter to full as well.
  Back above ground it takes the whole's share again. Idle, a Comrade at or
  under its style's share of health (100 less the byte at `+0x11EA`, percent)
  goes to rest, so one coming back to less would only leave again: it's held 4
  short of its most, and stays away, until the shared health is above that
  (half, for most styles; 5% to 85% for the rest). One already tunnelling back
  when the health drops comes up all the same.
- **After the faint.** Nothing is linked while the hunter is down; once
  they're back from the cart the whole is full again, and a Comrade that
  was down comes back to the whole's share.
- Nothing is changed once the quest is over, or on a member with no most
  health; but a hunter whose faint was lost just as it ended gets 1 health,
  rather than stand at 0.

Instinct turns the HUD off with the game's own switch, the one the quest
START menu's Options turn (HUD `+0x5DC`; the HUD's update copies it to
`+0x5DB` every frame, which its layers test, and the game zeroes it as a
quest's HUD is set up; the same offsets on every disc). It's set every frame
from the moment the window closes until the quest is over, so the Options
can't turn it back on; then it's put back as it was, for the game's banner,
the carving time and the rewards, and as a quest left before then is. The
game leaves `+0x5DB` 0, so the HUD on, while the hunter holds L to pick an
item (hunter `+0x614` bit 0), whatever the switch says; so Instinct also sets
`+0x5DB` itself, through hook 8 on the call the update makes right after
(EU 0x0883F5B8), before it draws anything. Picking an item with L still
works, unseen. The supply box's window isn't part of the HUD, and still
shows and works. What
the blob draws with the gauges (hook 1: the monsters' health, damage
numbers, the pacts' own strips) goes with them, as the game skips that hook
while the HUD is off. The START menu still works, Options too, but for
the HUD's own row: left and right on it are refused with the game's buzz
(as the game refuses its next row while the HUD is off), through hook 8 on
the menu's run of Options, its entry 9 on every disc, whose cursor is HUD
`+0x57F`. It's offered on any quest, online too.

Empty stomach takes the buffs of the Felyne Kitchen's meal; its drawbacks (a
meal's -5 defense) stay. The meal is in the save until the quest's end clears it:
whether there is one (`+0x69936`), its stats (stamina `+0x69938`, attack,
defense, health, then the five resistances to `+0x69941`) and its Felyne
skills (`+0x69942`, one a chef; the players table's copy at `+0xA9`). In a
quest the game reads the resistances every frame and a Felyne skill
(`kitchen_skill`, EU 0x088D6A54) as each is due from there, and the rest again
after a faint with Felyne Bonus Skills, so the buffs come out of that record.
What the quest's start set on the hunter from it (EU 0x09A654F0), which the
game goes by from then on, the pact takes off itself: the most health (100, the
meal's and the armor's Health skill, 150 at most; its copy at `+0x1142` too,
which the game puts back as a horn's health song ends) and stamina, and the attack
and defense that share a slot with Demondrug and Armorskin (`+0x38A`,
`+0x38B`). Lost stamina's health track starts over from the new most.
The meal doesn't come back: the game spends it as any quest ends, an abandoned
one too, and Leftovers has none to keep. It's offered offline only, to a hunter
whose meal raised their health (past the armor's, up to that 150), stamina,
attack or defense: resistances or Felyne skills alone may be worth nothing on
the quest. Never beside Frail, Glass or Bleeding, which take the health already.

The penalties that change the monsters (Hunted, Frenzied, Unseen, Cloaked,
Added monster and Infested) have [a page of their own](pact-monsters.md).

No Flash and No Traps fail the quest, as time over does, when the hunter
throws a flash bomb (or a supply box's) or sets a pitfall or shock trap
(or a supply box's): one fewer in the live pouch than a frame before, while it's
the item in use (the hunter's `+0x694`, which every use takes from; a Melynx's
steal or one thrown away doesn't, and doesn't count). They're
only offered on a quest with a large monster that time over fails (not a
horde quest or a siege, which it wins), to a hunter carrying one, and no
window holds either with Lost pouch. No Traps isn't offered where a goal
asks for a capture.

A pact that fails the quest (No Flash, No Traps, Break, Unseen) runs its
clock down to its last tick, and keeps the time played until then (the
loaded file's time limit, `+0x5C`, less the time left) for Quest Info's
time spent. The limit is left alone: the game measures from it too (the
HUD's clock dial, the quest card), and the clock run down already shows the
quest's end. Nor does a hurt elder dragon leave then, as it would with the
time gone, which would win the quest.

Capture or nothing: a kill is no pay, as a missed Quota is: neither the
quest's zenny nor any pact's reward (the draws added to the main table are
taken back too), and no marks ("Killed, not captured: no pay"). A kill is one of the quest's targets seen alive while the quest was
under way whose health reaches 0, the kill that completes the quest
included; a monster still alive once it's over and slain after isn't one.
The targets are the large monsters its goals hunt, the Added monster's
included once it's out ([Added monster](pact-monsters.md)); a monster no
goal names (one that wanders in) can be slain freely. It's offered only
where a goal hunts a large monster and every large monster the goals name
can be captured, and not where a goal asks for a capture already (a kill
fails that quest). No window holds it with
Unseen, which leaves a monster never fought, nor with No Traps, which leaves
no way to capture one.

Break names a part of the monster to break; the hunt can't complete until
it is, and a monster slain or captured with it whole fails the quest, as
time over does. It also takes up to 25% of the monster's health. It's only
offered on a hunt or capture of one monster, for a part whose break takes at
most half its health as it spawned, and the health taken off never goes past
that: a part breaks after a few flinches, each a set amount of damage to it,
and that damage is health too. Breaks that need dragon damage, low health or
an event aren't asked for, nor are Shogun Ceanataur's shells or severed
tails.

A quest won by turning in what its supply box holds from the start (the
gathering quests' Paw Pass Ticket, Treasure Hunting's Limited Paw Pass: the
file's first goal is a delivery of a supply item) has no pact window, since
it can be turned in at once. The horde quests (The Meeting of Daimyo, A Horde
of Congalalas, Kut-Ku Calamity! and the others that send 5 or 10 of a
monster) are hunts by their type, but won by a Paw Pass Ticket too, which
comes with the rest of their supply box (header `+0x46`, SupplyCond) only
once enough of the monsters are down. Their pacts are offered: the
monster ones, but not a time limit pact (time over wins them) or the Added
monster.

Monsters' health isn't a pact: more health made a hunt longer, not harder.
Two of the same kind (attack +30% and +60%) are never offered together,
and only penalties that mean something for the quest are, read from the
loaded quest file: monster penalties need a large monster in the quest,
delivery ones a delivery (they raise
the number to deliver, rounding up, and the goal line shows the new one). The
time limit pacts need a clock that can fail the quest, so a gathering quest
(a delivery of nothing, or of a Paw Pass) or a horde quest, which time over
wins, never offers either. Nor does a siege's: the Fortress or
Tower 2, or a quest with Lao-Shan Lung (or Ashen), Shen Gaoren or Yama
Tsukami. They share a group, so a window never offers both,
and each is named for the minutes it leaves, rounded down ("Time limit: 5
minutes"). They make the
loaded quest file's time limit (`+0x5C`, which the quest object's `+0x68`
points into) a third or a fifth of itself, and the clock that share less the
time played before the seal (little: the window holds the clock). The game
reads the limit only there, through `quest_time(quest, 1)` (EU 0x0886A35C, 8
calls) and one direct read (EU 0x0887D338), on every disc; it measures the
time played as the limit less the time left. So Quest Info's quest card
shows the third or the fifth, and its time spent the time actually played.
Where that share of the limit has already gone, the clock keeps that share
of what's left and the limit loses the same ticks.
An elder dragon hurt enough leaves, which wins the quest, once half the limit
is gone (EU 0x0886E478, one of the 8 calls): 25 minutes of 50, but 5 of a
fifth's 10. So under a time limit pact that call, through hook 8, has it stay
until the last 10 seconds (`elder_call` in `blob/pact-keep.c`): the hunter has
all of the cut limit to slay it, and one hurt enough still counts at the end.
Online, one game's goal met is the whole party's, and each game takes a lower
clock from another's, so this also holds for a hunter without the pact, or one
who isn't the one who failed it: a clock that falls at once by more than half
the limit, or to its end, was taken down by another's pact (`see_clock`). A
hunter on a release from before this still ends it early for everyone.
No supply box empties the box of
everything but the quest's key items (the Paw Pass Ticket and Limited Paw
Pass, Ballista S and Cannon S, and any item its goals ask for), both
the quest file's list, the kept items moved to its front, and the copy the
game hands out (the save's reward box, all 32 slots, where EU 0x08851078
copies the list when the quest loads); it isn't offered in High or G
Rank (hunters there bring their own loadout), nor where the box holds only key items, nor where
the game hands out supplies later (header +0x46, SupplyCond) and the box
holds a key item, since moving it up the list could change which part
comes later. The blade pacts (Dull and Brittle
blade, and the Clean cuts jackpot below) are only for a Blademaster, and
Dull and Brittle never come together.

The gathering pacts are offered on a delivery whose map
has gathering points (their items are what it pays, "Rewards" below). The
game counts a point's gathers down in the loaded quest file itself (+0x12
of each 24-byte point in the area lists at header +0x1C; Guild perks'
Master Surveyor reads the same), and Quota reads them there:

- Quota asks for a third of all the points' gathers, in fives (only where
  that's 10 or more); the card says how many. Each gather (a point's count
  going down: by one, or to 0 at once where a mining or bug point runs dry,
  as the game empties them: one gather for the point, whatever its count was;
  a perk's refill doesn't count) shows the tally
  in a small strip at the top, and "Quota met" once it's reached. A quest
  that ends short of it, completed or at time over, pays nothing: its zenny
  goes to 0, no pact reward is paid, a jackpot with it is lost, and no marks
  are counted. Fishing doesn't count.
- Butterfingers drops a find at each hit (health down 3 or more in a frame,
  so poison and heat don't), at most one a second: the delivery's item where
  the pouch holds more of it than at the seal, else another of the quest's
  gathered items it holds more of. What was carried in is never dropped. It
  comes off the live pouch, where finds go; a strip with the item's icon says
  so.
  Each penalty's weight picks its reward:

| Weight | Rewards                                                                                |
| ------ | -------------------------------------------------------------------------------------- |
| 1      | zenny (40%), quest rewards +1, 3 to 10 of a common item                                |
| 2      | zenny (80%), quest rewards +2, 2 to 5 of an uncommon item                              |
| 3      | zenny (160%), quest rewards +3, 1 to 3 of a rare item, parts that seldom drop included |

Zenny is a set amount for the quest's rank and stars (`rank_pay`), about
what its quests of those stars pay, so a gathering quest that pays 12z and a
hunt that pays 60000z of the same stars pay alike. Weight 1 pays 40% of it,
weight 2 80%, weight 3 160%. The window shows the amount:

| Rank | Stars: the rank's pay                                |
| ---- | ---------------------------------------------------- |
| Low  | 1★ 1000, 2★ 1500, 3★ 2000, 4★ 3000, 5★ 4500, 6★ 6000 |
| High | 6★ 5000, 7★ 7500, 8★ 10000, 9★ 12000                 |
| G    | 9★ 12000, 10★ 16000, 11★ 24000                       |

A quest of no rank (the Training School, Treasure Hunting, Subjugation
Training and the Challenge quests) pays a share of its own pay instead:
40%, 80% or 160% of it.

A piece of equipment is worth several hunts' materials, so only a hard
penalty (or a jackpot, below) pays one: weight 3 of its own, which Master's Due
doesn't raise a middling one to. It's rolled for first, at odds of its own
(`piece_percent`): 20%, or 30% with Armory. A window has one piece at most.

A gathering quest (a delivery whose map has gathering points) never offers
quest rewards: its pacts pay zenny, items or a piece.

Otherwise items come up twice as often as zenny or quest rewards. No two
pacts in a window pay zenny or quest rewards alike (the jackpot below aside,
which pays zenny on top of its item), or give the same item. Where the quest
has no item left of a pact's grade, it pays one of the grade below's, twice
as many, of those whose limit (below) allows any more. No doubling passes it.
A pact Master's Due raises a grade goes down as far as it would without the
perk, so a middling one can still pay a light one's item, twice as many. From
its own grade it pays as it would without the perk's raise: at the item's
limit too, and no further past it.

A piece comes from the hunted monsters' own parts, from the rest of what the
quest gives, or, rarely, from every piece that fits, weighted 70, 30 and 5
(`from`); where the quest's own parts or the rest of it has none, the other
takes its place, but never every piece that fits: a quest with none of its
own pays zenny, items or quest rewards, but for the rare card that draws from
every piece. A piece the hunter
already has (the same one in the equipment box, worn pieces included) weighs
a tenth of a new one (`HAD_ODDS`): it's in one card's draw in 10, so once
every piece for the quest's stars is owned, pacts mostly pay something else.

The exception is a piece whose recipes take the parts of one of the three
Fatalis, Akantor or Ukanlos (`BOSSES`), by the items only they drop (`bossParts`). Only a quest that gives
one of those parts pays it, whatever the card draws from, so a White Fatalis
bow never comes from a Remobra slaying. Its materials in the pool are those
parts alone: a Rathalos hunt doesn't pay a Shinobi Mask, which takes a
Rathalos scale but Fatalis Webbing too.

About one window in 10, on a quest with a large monster (every jackpot needs one: a gathering run never offers one), the last pact is
a jackpot, its card edged in gold with a gleam crossing it and its penalty
in bright yellow, drawn from those that fit
the quest:

| Jackpot                             | What it does                                                                                                                                               | Zenny (× pay) | Rare item | A piece instead | Leaves out                             |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | --------- | --------------- | -------------------------------------- |
| Glass: 1 health, a faint fails      | health (its red part and maximum too) held at 1, so any hit of a monster's faints, and so do poison and lava (heat and hunters' bombs don't); and one cart | 8×            | ×5        | 50%             | One cart, Frail, Soullink, Bloodthirst |
| Lost pouch: items to the box        | everything in the pouch goes to the item box when it's sealed (onto its stacks, then free slots), as if left home; a bowgunner keeps their shots           | 6.5×          | ×4        | 40%             |                                        |
| Bleeding: health drains to 1        | a point of health every two seconds, down to 1 (never a faint); no red health to win back                                                                  | 5.5×          | ×4        | 33%             | Frail, Soullink, Bloodthirst           |
| Exhausted: seen, -80% stamina regen | a fifth of the stamina recovery while a large monster sees the hunter (Winded, worse; [Winded and Exhausted](#winded-and-exhausted))                       | 4×            | ×3        | 25%             | Winded                                 |
| Clean cuts: a bounce loses it       | a hit of the hunter's that bounces off a large monster loses the jackpot, as a faint does; only for a Blademaster without Mind's Eye                       | 5.5×          | ×4        | 33%             |                                        |
| Brawl: stay close or bleed          | spotted by a large monster on the ground in the hunter's area, two seconds out of its reach, then three points of health a second, down to 1               | 5.5×          | ×4        | 33%             | Unseen                                 |

A bowgun can't hunt without its shots, so for a bowgunner Lost pouch leaves
them (items 96 to 127) in the pouch, past slot 24 too, and its card says
"Lost pouch: all but your shots". It's offered to one only where it would
take at least three stacks of something else (past slot 24 too), so the
jackpot costs what it pays for; any other hunter needs one. Only stacks the
item box can take count: onto a stack of the item with room, else into a free
slot. The seal reads the weapon again and goes by the one held then: if that
leaves too little to lose, it's neither held nor paid. A bow fires without its coatings, which go.

- **Glass** spares the hunter the heat, which would be a faint within seconds
  of the seal, and what isn't a danger of the hunt. Heat, poison and lava take
  health through one drain (game_task, EU 0x09A6DD70), with four calls:
  poison's, a carried Powderstone's or Khezu Whelp's, the heat's and hot
  ground's. Hook 8 takes the carried item's and the heat's (`findDrain`) and
  skips them (`drain_call`); poison and lava are the game's, and faint.
- Every other loss comes through `rf_hook13` (Dry's hook on `add_health`, EU
  0x088D6594), which lets only a monster's attack through, large or small. A
  hit's loss comes in the step after it lands: the hunter's `+0x285` is set
  and `+0x2F4` is the attacker, whose `+0x1E9` is 0 for a hunter or a Comrade.
  A bomb's blast has no attacker, and counts as whoever set it (the attack,
  `+0x2F0`, its `+0x10`): the hunters' own do nothing, a Felyne's faints. Items
  that hurt take nothing. Where the drain or Dry's hooks aren't found, Glass is
  still offered and every loss counts (reported). Read in the code, not seen
  in game.

Clean cuts and Brawl ask for skill rather than patience: neither makes the
hunt longer for a hunter who plays it well, and both are the same for every
weapon.

- **Clean cuts** judges each of the hunter's hits on a living large monster
  as the game does. The hit function (game_sub, EU 0x09C43C3C onward) grades
  a melee hit by hitzone × sharpness into the hunter's `+0x397`: 3 at 1.0 or
  more, 2 at 0.45, 1 (a bounce) at 0.25 or under (0.29 with a global flag),
  else 0, and copies it to the attack's `+0x74`. A bounce that Mind's Eye
  (activation 0x1F), or the weapon's own state (a charged swing), stops is
  set back to 0 in the hunter's byte but not the attack's, so the pact reads
  the hunter's on the hit hook (`clean_hit`): only a bounce the hunter sees
  loses it. The grade comes before the hit function stops for a monster another
  console runs, so online hook 16 judges those hits the same. A bounce off a small monster's shell doesn't count. It needs the
  hit hook (as Bloodthirst does), and isn't offered to a hunter whose active
  skills hold Mind's Eye, which would make it free (`NEEDS_BOUNCE`; online,
  not if any voter's do). Dull and Brittle blade can
  come beside it: they make more of the hunt's hits bounce.
- **Brawl** drains health while the hunter keeps away from the fight: a
  living large monster on the ground (`+0x280` 0: not in the air, nor under
  sand or lava) in the hunter's area that has spotted them (as for Unseen), and none of any large monster's joints
  (the world matrices at `+0x190`, `+0x1A4` of them) within 600 units of the
  hunter along the ground (about three hunters' height; 1200 for a gunner).
  After two seconds of that, a point of health every 10 quest frames, the red
  health with it, down to 1. Unspotted, or with the monster flying off, burrowed
  or in another area, nothing drains, so chasing it costs nothing; a siege monster, or one whose
  joints can't be read, holds it off. Back in reach, or once the monster is
  there to fight again (once it spots the hunter, or on its landing), the two
  seconds start over.

A capture must stay possible. Capture or nothing, and Lost pouch on a quest
with a capture goal, add to the supply box (the game's copy
in the save, after No supply box has emptied it) a trap that works for each
large monster and 2 Tranq Bombs for each. A species counts as many times as
the goals hunt it (two for Hunt 2 Purple Gypceros), a Server Quest's
swarm on top. A monster only one trap works on gets that one (a Supply Pitfall
Trap for each Gypceros, a Portable Shock Trap for each Giadrome); where both
work, the two in turn, and at least one of each. Tranq Bombs the box has
already count.

A slot of the supply box is taken once (EU `0x08847B74`, a bit a slot at save
`+0x410`): what the hunter can't carry of it is lost, and one with more than
fits beside the same item in the pouch isn't given (`0x088479D4`). So each trap,
carried one of a kind, has a slot of its own, and the bombs come up to 4 in one.
The party shares those bits by slot number, so what a slot holds must be the
same in every game, one that seals late or doesn't stock included: only slots
the quest leaves empty are used, from the last back, whatever was taken (an
[emergency](emergency-quests.md#the-pacts)'s second hunt, offline, also makes
room). The menu shows all 32 (8 by 4), gaps too. A nearly full box gets what
fits, the trap a monster can't do without and bombs first:
quests 2126 and 60024 have two
slots left, so one trap for their two and three monsters.

Each pays an item of the rank's hardest grade, that many times what a hard
pact gives (Rathalos Plate ×5 rather than ×1 for Glass, at most 99), and
that many times the rank's pay for its stars (Glass 10 times: 240000 on a G
11★ quest), up to a reward of 999999 (six digits, as much as
any disc quest shows; another zenny pact taken with it stays within that
too); only zenny where the rank's pool has no such item. No other pact in
the window gives its item.

At the odds in the table ("A piece instead", `jackpots[].piece`), it pays a
piece of equipment in place of that item (`jackpot_piece`): one or two
rarities above the most the quest's stars pay, as far as the rank's top, from
where any card's piece comes (the quest's own parts, the rest of it, rarely any piece).
A Low Rank 2★ Rathian hunt's ordinary cards pay none of her gear, which is
rarity 3 and up; its jackpot does, Rathian Guards say. Where the quest's own have no piece that high (High Rank
Nargacuga's gear stops at rarity 7, its 8★ hunts' jackpots want 8), it pays
the best of its own there is, down to the rarities its stars pay: a Hidden
weapon. Where it has none at all, or another card already pays a piece, it
pays its item. The window still has one piece at most: the
jackpot is drawn first, so the other cards then pay no piece. On a slaying of
small monsters (Slay 20 Genprey) a jackpot always pays its item, never a
piece, even where a large monster is about.

Every jackpot also asks for no faints, and pays for speed (neither the
window nor the quest's details spell this out):

- A faint while the quest is under way loses it whatever one cart does: the
  item isn't paid and its zenny comes off the reward. The faint's penalty
  is the third of the reward without the jackpot, so a cart costs what it
  would have without one, never the whole of a small quest's reward. A
  faint after the quest is completed (the banner and the wait after it)
  costs nothing.
- When the quest ends with time left, it pays its zenny again times the
  share of the time left since it was sealed: half the clock left, half
  again. A quest that times out gets none, nor a lost jackpot.

With `guild.perks` on too, the Guild perks' chart has a Pact
island ([Guild perks](guild-perks.md)), whose perks the pact reads as
it draws each window: zenny a quarter higher (not a jackpot's); jackpots one window in 8, in
6, or every window with a large monster; a jackpot outlasting the first
faint (its speed bonus goes instead); one more of an item or jackpot item,
one more quest reward draw; pieces from hard pacts more often; every pact a grade
up, a hard one paying twice (its zenny and items, but not rare parts); □ to draw the chosen
card again once a quest, which with Gambler's Eye can turn up a jackpot at
the window's jackpot odds; and R to turn a card's reward to another kind
it could pay (never equipment, and not a jackpot's). The bottom strip shows □ and R where
they're owned, in place of the D-pad's hint. Completing a quest with a
pact sealed adds each kept pact's weight to the save's pact marks (a kept
jackpot 6, and one to the jackpots kept), which gate the island's perks. A
test build (`pactTest` in `randomize`'s options, `?pact-test` on the web
app) starts a save at 600 marks, 10 jackpots and 1,000,000 Guild Points, for
every pact perk.

The quest's state (its object's `+0` byte: 0 under way, 1 completed or
timed out, 2 rewards) tells the two apart. Capture or nothing's monsters are
those the disc's own quests hunt (`capturableMonsters`; elder dragons,
Akantor, Ukanlos and the like aren't); a kill is a target seen alive
whose health reaches 0, as a captured one keeps its health. The targets are
read from the quest object's goals as set (`+0x738`: flags `0x11`, a hunt in
use, and the emID), which the Added monster's release writes its hunt into. The pouch and
item box are the save's `+0x43C8` (24 slots) and `+0x3428` (1000 slots,
item and amount, stacks of 99), the save file's offsets plus 0x4A0. In a
quest the game uses the live pouch, the save's `+0x6AEA6` (u16-aligned;
[More pouch slots](pouch-slots.md) moves it): what's used, thrown or found
changes there alone, and the save's pouch follows as the quest ends. The
hunter's own copy, `hunter+0x568`, stays as it was at departure. (EU: the
use of an item writes only the live pouch, 0x088D72A4, and savestates with
Potions drunk have it lower and the other two not.) So Lost pouch, Light
pack and No rapid fire move items out of all three, leaving in each what the
item box has no room for, and the pacts that watch the pouch (No Flash, No
Traps, Butterfingers, Dry) read the live one. The jackpot is offered only
where the three hold the same and it would take a stack the item box has
room for (three for a bowgunner, above), and if they differ by the time the
pact is sealed, it's neither held nor paid.

With the Belt Pouch, Field Satchel and Bottomless Pouch
[Guild perks](guild-perks.md) the pouch has up to 48 slots ([More pouch slots](pouch-slots.md)); slots past 24 live
only in the live pouch, so Lost pouch, Light pack, No rapid fire's Crag and
Clust S, Dry and Butterfingers reach them too (a find carried in isn't
dropped), while the checks on the other copies stay on the first 24. Slots
past 24 must also be as the hunter left with them, or as a pact's penalty
last left them (`rf_pouch_unchanged`): otherwise a pouch penalty isn't
offered, or held once sealed, and the jackpot isn't paid.

The blade pacts work on the hunter's sharpness (read from the code on the
EU and FUC discs):

- `hunter+0x10F2` (s16) is what's left; `hunter+0x60C` (s16) the bar's
  length, 50 × (SharpnessAmount + 3), 50 more or less with the Handicraft
  skills, within 150 to 450 (EBOOT EU 0x088DAAA0). The hunter's reset, at
  the quest's start and after a cart (game_task EU 0x09A65398,
  0x09A65678), sets the length and fills the bar.
- A hit's wear goes through game_task's `sharpen(hunter, amount, flag)`
  (EU 0x09A67E68): Razor Sharp halves it, its opposite doubles it, and
  the result is kept within 0 and the length.
- `level(hunter, sharpness)` (EBOOT EU 0x088DAB94, FUC 0x088DD4DC,
  `SHARPNESS_LEVEL_SIGNATURE`) is the colour: 0 for a gunner
  (`hunter+0x4E9`, the weapon's box type, isn't 5), else how many of the
  weapon's cumulative thresholds lie below it (0 red to 6 purple). Every
  melee hit asks it of the sharpness left, so writing that changes the
  damage at once.

Dull blade finds the top of the colour below the bar's best by asking
`level` (a binary search), then
hold both the length and what's left there every frame: a whetstone
sharpens up to it, and after a cart the game's refill is cut back. Dull
blade is only offered where the best colour is at least an eighth of the
bar (so a sliver of white doesn't make it free), and no blade pact on a
bar that's all red. A blade pact whose hunter can't be read when it's
sealed holds, and its penalty starts on the first frame the hunter can be
read. Brittle blade takes what the hits wore off since the last frame off again (never
below 0); a whetstone's sharpening isn't touched. Where `level` isn't found
the blade pacts aren't offered. A colour change the pact makes shows on
the HUD at the next hit, when `sharpen` next looks.

Rewards are paid only for a completed quest:

- zenny added to the quest's own (a faint costs the same share of the new
  reward as of the old);
- quest rewards as more draws from the quest's main reward table: the
  reward screen lists that many more of the quest's own rewards, marked
  **Pact Reward** ([Reward screen categories](quests.md#reward-screen-categories)). The game
  draws at most 9 times, so quest rewards +N is offered only where all N
  fit (+3 on a quest that draws 6 times or fewer) On an arena
  quest (one with arena sets, header `+0x7C`: the Training School's and the
  Challenge quests) the roll ignores the table's draws byte: it draws the
  main table 4 times, with no more for Luck (EU 0x0886FC1C, bit 4 of the
  players table's flags word `+0x6AF14`), so 21016's table, which says 0,
  still pays 4. There the pact offers up to +5 and makes its draws itself
  as the quest's rewards are put in the box: each item by its chance, as
  the roll picks, into the quest's own 16 slots after the roll's;
- items in the reward box, after the quest's own, on the reward screen;
- equipment in the equipment box's first free slot.

Items are the quest's own: something its large monsters carve, capture or
break for at its rank, or that its own reward tables give, as randomfu's
shuffles left them on its discs (a Tigrex hunt pays Tigrex parts, not Kirin or Velocidrome ones).
The blob reads the quest's large monsters and reward tables from the loaded
file, marks those items (`tie_quest`, from `rf_pact_drops`: each species'
drops by rank), and offers one of them. The pool (`tiedItems`, whatever
rank an item is first found at) holds every item any quest at that rank can
be tied to; the blob picks this quest's own, and only those. Where the
quest has none for a grade, nor for those below it goes down to (one, or two
for a middling pact with Master's Due), it offers no item reward
at all, never another quest's item and never one no quest is tied to.

On a gathering quest (any delivery, header `+0x4C` 2), the quest's own are
what its gathering points give instead: `tie_gathered` reads the points of
every area (header `+0x1C`, an offset an area; the map's areas are
`rf_pact_areas`) and the item tables they use (`+0x24`). All but one card
in 21 pay only those items, and equipment made from them with no monster's
parts; the rest (the rare card that draws from every piece) can pay
anything the quest is tied to, its large monsters' drops included. No gathering point in High or G Rank gives much as rare as a
monster's plate, so a hard penalty there pays a pile instead: 4 to 10 of
something gathered, worth at least a third of the grade's value
(`PILE_AMOUNTS`; Firecell Stone ×7, Mellanje Ore ×10). Only gathering
quests pay those. Its jackpots pay a gathered item too, of the middle grade where
none is in the hardest. On the FUC disc every one of Low Rank Tigrex's parts
is in the pool, and none of its hunts offers another monster's.

A Training School quest (IDs 20000 to 22999, header `+0x64`) is played over
and over for its coins and tickets, with the School's own gear and pouch, so
its pacts pay only in what it's played for:

- Items are its own reward tables' (Kut-Ku Coin, Legend Coin G, Small
  Goldenfish), never its monster's parts, and no equipment.
- Zenny is a share of its own pay, not of the rank's (40% of its 150z,
  not of 500z), a jackpot's too (Glass 8 times its pay).
- Jackpots come as on any quest, and pay one of the tickets or pickaxes it
  gives (`rf_pact_tokens`: Blackbelt and Expert Ticket, the Veggie Elder's
  tickets, Expand Pickaxe), that jackpot's amount of them (Glass ×5,
  Exhausted ×3), within the recipes' share; zenny alone where it gives none.
  Only a training quest's jackpot pays one of these, never a card that isn't a
  jackpot, nor another quest.
- Lost pouch, Dry and Light pack aren't offered: they put the pouch's items in
  the item box, and a training pouch is the School's loadout.
- One cart isn't offered where a faint already fails the quest: 21001 to
  21023, whose faint penalty is their whole reward. Any quest whose penalty
  is at least its reward is treated so (`one_faint`, `NEEDS_FAINTS`). The School's other
  quests allow three faints and keep it, and Glass stays everywhere, for its
  1 health.

More quest rewards are offered as on any quest (from its fixed 4 draws, so
up to +5; see the rewards above), and kept pacts count their marks. The blob reads these quests as Low Rank (their rank is 0, or 4 for
Subjugation Training), so their reward items are in Low Rank's pool
(`trainingRewards`) and graded as any other: Kut-Ku Coin ×3 for a light
penalty, Tigrex Coin ×3 or Legend Coin G ×1 for a hard one. What they give
with no price that stacks (`trainingTokens`) can't be graded, so it's in Low
Rank's hardest grade, one at a time, for the jackpots. Eggs are never a
pact's item.

Equipment comes from the quest's rank (Low, High or G). The pool holds every
weapon and armor of that rank's rarities (armor both sexes can wear; not what
takes a boss's parts that no quest of the rank gives, as above), some
1,150 a rank, and what ties each to the quests; the blob picks among those that
fit the quest, each as likely. (Until 2026-12-31 it held 3 pieces for each
quest, picked as the disc was made, so an 11★ Yama Tsukami paid
AncientDrgnwoodCan as its only weapon, of the 14 its parts make.)
A monster's own parts are what at most two species drop at the rank
(`ownParts`, marked in `rf_pact_drops`): Rathalos Scale, not Monster Bone+.
A piece that takes several monsters' parts is the one's it takes most of. A
slaying of
something else isn't about a large monster that happens to be there; what's
to slay is the header's goals' (`+0x6C`, [`goals.ts`](../src/game/goals.ts)), not
the kill trigger at `+0x28`, which many slayings leave empty and the Vespoid
Queen's quests fill with her Vespoids. A piece is made from a hunt's
materials when its crafting or upgrade recipe, as randomfu's shuffles left
it, takes something the quest's items are tied to (above) that at most a
tenth of the rank's quests give: Tigrex parts count, ores and bones half the
board pays don't. Where some of it is hunted monsters' own parts, only the parts
of the one it takes most of count (of each, where it takes as many of several). It's a gathering quest's when its recipes take something
the quest's points give and nothing only monsters drop. Each piece carries
all such materials, a gathering quest's marked
(`rf_pact_materials`), which the blob checks against the quest's. The few hunts with nothing made from what they give offer a
piece only on that rare card.

A piece also has to fit the quest's stars: the
quest's place among its rank's star levels on the disc is its place among
the rank's rarities (Low 1-5, High 6-8, G 9-10), and a piece is that
rarity or the next. On the FUC disc:

| Rank | Stars: rarities                             |
| ---- | ------------------------------------------- |
| Low  | 1-2★: 1-2, 3★: 2-3, 4★: 3-4, 5★: 4-5, 6★: 5 |
| High | 6-7★: 6-7, 8★: 7-8, 9★: 8                   |
| G    | 9-10★: 9-10, 11★: 10                        |

A slaying of small monsters (The Remobra Den, whatever large monster is about)
stops one short of its rank's top rarity, 5, 8 or 10, but on one card in 100
(`TOP_ODDS`, `fits_level`): the rank's best gear is for its hunts. A quest
whose stars pay only the top pays the rarity below.

So a hard penalty on a late quest never pays a starter weapon (Absolute
Power, Low Rank 5★, once offered Hunter's Dagger+, rarity 1).

An item's grade is what it's worth, by the item table's price (the
general store's for what it sells, and on the same scale for materials:
Iron Ore 600, Rathalos Plate 48500). Each grade aims at a value per rank,
and an item is in it if some amount within the grade's range comes within
60% to 160% of that value. So a hard penalty never pays a pile of
something cheap (but for what's gathered on a gathering quest, above), and a light one never a plate. An item can be in more
than one grade, in different amounts. Items with no price (supplies,
Commendations) or that don't stack (eggs) are never rewards.

No item reward, a jackpot's pile included, gives more than a third of what
every crafting and upgrade recipe on the disc needs of it (after randomfu's
recipe shuffles; at least 1), so a niche material never comes in a pile that
covers every craft it's for: Lost Umbrella, which seven light bowguns need
15 of, comes at most 5 at a time (a jackpot once gave 12). An item that
can't come in enough for its grade within that isn't in the grade. Items no
recipe needs (they only sell) have no such limit.

A price doesn't say how seldom something drops, so a monster's part that
seldom drops (15% at best, of any drop or quest reward at that rank or below)
is in grade 3 alone (`scarceParts`), for hard penalties and jackpots: a
Rathalos Plate, a Rathian Ruby. The pool marks it there (`RARE_ITEM`), as
Master's Due pays a middling penalty from grade 3 too, which then gets one of
the grade's other items, or where the quest has none, one of the grade below's
(`no_rare`, `items_of`). Nor does it pay a hard one twice in them
(`item_amount`): a Heavenly Rathalos Scale (4% at best) comes as 2, not 4.
Heavy Haul's one more still comes on top. One worth too little
for its rank's grade 3 no pact or jackpot pays: Bullfango Head (1300z, a 10%
drop in Low Rank), or a Rathalos Plate in G Rank, where Rubies are in it. Items no recipe takes
(armor spheres) don't count as rare, nor does what gathering points at that
rank or below also give. Quest rewards +N draw from the quest's own rewards as
ever, rare ones included.

| Rank | Value (grade 1/2/3)     | For example                                               |
| ---- | ----------------------- | --------------------------------------------------------- |
| Low  | 3000 / 10000 / 35000    | Iron Ore ×5, Rathian Scale ×2, Rathalos Plate ×1          |
| High | 12000 / 40000 / 120000  | Carbalite Ore ×2, Rathian Carapace ×2, Rathian Ruby ×1    |
| G    | 40000 / 120000 / 360000 | Eltalite Ore ×3, Hvy Rathalos Shl ×2, Fatalis Evil Eye ×1 |

Sealing with nothing taken ("Hunt without a pact") changes nothing at all. It
runs as blob code on the [code loader](../README.md#code-loader), and it works alongside
monster health. The shade, windows, cards, text and item icons are drawn with
the game's own routines (at most about 200 fills a frame, far below the HUD's
limit), and its sounds are the reward screen's menu sounds
(`findSoundExterns`, which also says which button chooses on the disc for the
controls' icon).

What it found (EU and JP; `src/patches/pact.ts`, `pact-pool.ts` and
`docs/code-loader.md` have the details):

- The quest object (the HUD object `+0x1220`) holds the clock (ticks left),
  the reward zenny and a faint's penalty (a third of the reward on nearly
  every disc quest; all of it on 21001 to 21023, and under a third on some
  Challenge quests), and the loaded quest file, whose supplies and delivery
  target the pact edits in place, and whose large monster tables and
  delivery say which penalties fit. The quest loader keeps the file when the
  same quest is taken again, so the pact clears its cache to have it read
  afresh.
- The quest's goals aren't read from the file once the quest is under way:
  when it starts, the game copies the file's two (header `+0x6C`, each a
  u32 of flags, 2 for a delivery, then the item or monster and the count,
  so a delivery's target is `+0x70` and `+0x72`) into the quest object,
  at `+0x728` with what's left and at `+0x738` as set (EU 0x0886E27C,
  FUC 0x0886E274). Every frame (EU 0x0886E36C, FUC 0x0886E364) it works
  out a delivery's left again as the count as set less what's been
  delivered, and the goal is met at 0; the quest's progress reads both. So
  the delivery penalties raise the count as set in the quest object, and
  the file's target to match. The header's `+0x28` pair (an item or a
  monster and a count, on some quests) isn't the delivery: no disc quest
  has its delivery's item there.
- The goal line is the quest's text, as the details are: each language's
  is copied with the new number in place of the old, in the digits it
  uses (ASCII on EU and FUC, full width on JP), and its offset pointed at
  the copy.
- The quest's text stays as offsets from the file's start in the loaded
  file (`header +0x60`, `src/game/quest-text.ts`), which the game adds to
  the file's address when it shows them (the info screen reads them each
  time it's drawn). The pact points each language block's details at its
  list in the blob. The info's four pages: reward, contract, time and zone;
  main monsters and special conditions; level, goal and fail conditions;
  client and details.
- The reward roll is handed the quest object and reads its reward tables
  through the pointer at its `+0x5C` (the Dire monsters' quest state is the same
  object), drawing the main table as many times as its byte `+3` says. It's
  called once, when a quest is completed, and fills the save's reward box
  (32 slots), which the reward screen shows; the pact adds its items after
  it (a new game hook). The equipment box is the save's `+0x548`, 12 bytes
  a slot.
- The HUD draws in layers 9 to 14, in order: its shapes in the layer in
  the HUD object's `+0x534`, the printer's text in 9 plus its `+0x12F`.
  The pact draws in 14, over the map and item bar. A second fill routine
  takes an alpha, which shades the screen. The print the card's window
  uses reads `~C` colours and `~B` button icons; the plain one doesn't.
- The pouch and item box draw an item's icon with one routine (EU
  0x0882E2C0) that takes the item and a size: its shape and colour come
  from the item table, the 16x16 sprite below 21 pixels wide and the 24x24
  one from there. A flag adds their overlays (ammo the gun can't load); the
  pact leaves it off. Another routine (EU 0x08831338) draws a piece of
  equipment's from its equipment box type and ID: the shape for its slot or
  weapon class, in its rarity's colour.
- Monster attack and defense are float multipliers (`+0x380`, `+0x384`)
  that the game sets again at spawn and when rage starts and ends; the
  shared `blob/monsters.c` scales them each time, and health once.

The pacts in the quest's info were first put in the fail conditions,
where they ran out of the box, so they go in the details.
Some quest starts crashed on the EU disc before the window showed (cause
not found yet); the pact now waits for the quest to settle and checks the
game's pointers before it reads or writes through them. Open: whether a faint takes the
quest's penalty off the reward and fails at 0 (one cart relies on it).
