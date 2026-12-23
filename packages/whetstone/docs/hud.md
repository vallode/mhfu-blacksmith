# HUD and area map

## Monster health

`hud.monsterHp` (`painted` or `always`) draws a slim boss gauge for one large
monster in the hunter's area: the one the hunter hit last. It sits centred
along the bottom edge of the screen (`x = 96..384`, `y = 259`, clearing the
item bar's name strip underneath), and follows `HUD size` and `HUD at edges`
through `rf_ratio_bottom` while staying centred on wider screens. It's drawn by
the HUD's own routines from the HUD's own pieces, so it looks like the hunter's
bars: the health bar's frame with its teeth up over the stamina bar's with its
teeth down, a peg through it at each third, and the stamina bar's eye and
feathers on both ends (mirrored on the left with a negative sprite width). The
fill is 3 pixels of the hunter's health red, and a yellow trail drains three
pixels a frame after a hit (the same share of the 288-pixel bar as one pixel of
the old 96-pixel gauge), as the hunter's red recoverable health does. A monster
the Hunter's Pact's [Cloaked](pact-monsters.md#cloaked) hides has no gauge
while it's cloaked. It runs as blob code on the [code loader](../README.md#code-loader). Its code goes on every
disc, off or not: the option picks the mode a disc starts in, and the START
menu's Whetstone entry ([The START menu entry](start-menu.md#the-start-menu-entry)) changes it in game.

**Which monster.** There's one gauge, as quests like the eight Velocidromes
and server quest swarms have more large monsters out than a stack of gauges
could show. A hit of the hunter's own on a large monster moves it there: their
barrel bombs' too, but not a Comrade's or another hunter's, nor a hit on a
small monster, breakable rocks, or one already dead or captured. It stays
until the next hit, and the monster's HP is shown as it falls, trail and all.
Before the first hit, and once the monster it's on is dead, captured, gone out
of the area or inactive (or the mode doesn't show it any more: on the map, once
its mark wears off), it goes to the nearest large monster that has spotted the
hunter (the game's own "engaged with this hunter" bit, `+0x503`; a siege
monster always has, and a monster a Vitals perk shows counts as having), and stays on that one until a hit moves it. With none
that has, there's no gauge: a monster that hasn't noticed you has none until
you hit it. Nearest is by position on the ground. A quest's end clears it.
Online, a hit of yours on a monster another console runs moves the gauge too
([Damage numbers](#damage-numbers) says how it's known). The health it shows is
your console's copy, which follows the other's a moment behind.

- **`painted`** shows a monster's gauge while the map shows its icon: the
  game's own test, so from a Paintball hit until the mark wears off (18000
  frames).
- **`always`** shows the gauge for whichever monster it's on, painted or not.

The largest and smallest monsters get the HUD's gold crown in the end cap's
place, whenever the gauge shows: those that would get the Guild Card's gold or
mini crown, not its silver one. Both get the same crown. It goes by the Guild Card's check, as if
the monster were killed or captured now: its size against its species'
entry in the crown table, so a subspecies uses its base monster's
thresholds (mhfu-extract's README, "Monster size"). On a disc where the
crown code isn't found, the gauges show without crowns.

The Guild's Vitals perks show a monster's gauge too, in every mode, `off`
included: a monster they show is one the single gauge can be on. Monster
health draws those with its own, so a monster never gets two.

A captured monster's gauge goes once it's captured, though it lies asleep
with health left until the quest ends. On a disc where the capture code
isn't found, it keeps its gauge.

What it found (EU and JP; `src/patches/monster-hp.ts` has the details):

- A monster is an entity like the hunter: species `+0x1E8`, HP `+0x2E4`
  (s16), max HP `+0x41E`, area `+0x29A`, and bit 0 of `+4` set while it's
  active in the hunter's area. A Paintball sets `+0x3D0` and a timer at
  `+0x3D2`.
- `game_task` keeps every monster of the quest, large and small, in a
  manager behind a global (20 pointers at `+0x1220`). One that leaves the
  area stays in it, so the gauge checks the active bit and the area; a
  dead one's HP is 0.
- A species is large when its multiplier set in `game_task`'s monster
  table (`+0x14F`) isn't 0, but Great Thunderbug (emID 56): it has one
  (set 1, base HP 40) and is a small monster, so it gets no gauge.
- The HUD draws the hunter's gauges in one EBOOT function, only when they
  show (not in cutscenes, nor with the HUD hidden). The monster gauges are
  drawn right after it, from a hook on that call, so they show and hide
  with it.
- A monster's size in percent is a u16 at `+0x274`. `game_task` copies it
  from the quest's monster record (`+0x30`, where the size roll puts it)
  when the monster spawns, scales the model by it, and a kill or capture
  writes it to the quest's largest and smallest records (EBOOT
  `0x0886AC48`). Read live on EU: a Yian Kut-Ku's record and entity both
  held 98.
- The Guild Card's check (EU `0x08853F84`) gives a mini crown at most the
  entry's `mini`, gold at least `gold`, else silver at least `silver`. The
  blob finds the crown table through that check and the emID groups
  through their lookup (`0x0884FC74`); both match once on EU and JP.
- The quest object (`*0x08A62C7C`) keeps a 60-byte record per spawn, which
  an EBOOT lookup `(quest, monster)` (`0x0886DD3C`) finds or returns 0. The
  capture code (`0x0886AD58`, called from 7 places in `game_task`) sets 8
  in the record's state (`+0x2E`, s16), and the gauge hides a monster
  whose record has it. The blob finds the lookup through the capture code
  and the global through `game_task`'s calls to it; both match on EU and
  JP.
- The HUD texture (0x8001, in RAM while in a quest) has a silver and a gold
  crown, 16×12: sprites 31 and 32 of its sprite table. Seen in EU's
  texture and in game; JP's sprite table has the same records, but its
  texture wasn't looked at.

Tried in PPSSPP on EU: the gauge tracks damage, goes when the monster
dies or leaves the area, and `painted` shows it once a Paintball hits. Not
yet tried: JP in game, the gauge going on a capture, and two large
monsters in one area.

## Damage numbers

`hud.damageNumbers` (`total` or `split`), after World's damage numbers: each
of your hits on a monster, large or small, pops a number at the part it
struck, in the game's own font, made bold (printed twice, a pixel apart, with
its glyphs stretched an eighth wider) over a black drop shadow. It lands big
in a flash (bright yellow, or white for a coloured number) for three frames,
settles to its size in a few, then rises and shrinks away in a little over a
second; a weak point's number shakes as it lands. Bigger hits get bigger text.
The number is the health the hit takes: raw and element after the monster's
defense multiplier. It's white, or orange on a weak point: a melee hit whose
hitzone × sharpness is 0.45 or more (the test the game itself uses to pick its
bigger hit sparks), or a shot at a part whose shot hitzone is 45 or more.
`split` shows the element's share as a second, smaller number beside it, in
its colour: red fire, blue water, yellow thunder, cyan ice, magenta dragon.
The game takes defense off the hit as a whole, so the element's share is
scaled and cut on its own and the raw number is the rest: the two add up to
the health taken. A share that comes to nothing shows the hit as one number.
The game scales a part's damage once a frame, for all of that frame's hits
on it together, and the numbers scale each hit alone, so two hits on one
part in the same frame can show a little more or less between them than
they take. A
critical hit's number is one size (2 pixels) bigger and ends in a "!": it
slams in far bigger, squashes under its size, bounces back, strobes bright
yellow and red for six frames, hops up and comes back down, throws four "+"
sparks from its corners that fly out and shrink, and stays ten frames longer.
At 100 or more (the biggest text's hits) it ends in "!!", slams in 4 pixels
bigger and throws six sparks; it's otherwise the same, so big criticals stand
out without small ones losing theirs. The 100 is the whole hit's, element and
all, in either mode. At most four criticals throw sparks at once, as the
game's printer keeps 128 runs of text a layer a frame. Light sensitivity mode
holds the strobe at yellow. A negative critical's is light grey (`~C09`),
doesn't flash and sinks instead of rising. In `split`, only the raw number
celebrates, as a critical doesn't grow the element, but the two move together.
With `hud.statusNumbers` (Status numbers, off by default, also in the START
menu entry), a hit that builds a status shows how much right of its number
(after a split's element number), as `+` and the amount, sized and placed as
an element number of that amount would be, one after another: poison
lavender, paralysis amber, sleep light blue, KO peach. The amount is what
the hit adds to the monster's buildup, in the units of the
[Bestiary](monsters.md#bestiary)'s tolerances. A status the monster is
immune to shows nothing (a threshold below 1, as for KO on the small
monsters that have none), and nor does what the monster throws away: sleep,
paralysis or KO while it's already asleep, paralysed or knocked out, and
everything while it sleeps through hits after being put to sleep (`+0x4C0`): a
second in the game itself, 4 seconds or more with [Sleep holds through a few
hits](monster-status.md#sleep-holds-through-a-few-hits). KO's tenth more
comes from the Felyne Knock-Out meal skill. Status numbers move and go with their number. A
hit that takes no HP but builds a status (Sleep S, whose motion value is 0)
shows its status numbers on their own, the first where its number would be.
Seen in PPSSPPHeadless on EU, with poison and paralysis forced onto a Yian
Kut-Ku fight's hits.
A number starts on screen even when the part it struck is over the top of it
(a tall monster's head, seen from below) or under the bottom: it starts low
enough to rise in full view until it shrinks away (a critical a little lower,
as it shows longer), and no number's text goes past the left or top edge, on
any screen ratio. `split`'s element number is moved with its raw number, so
the two don't overlap by the edge. A part far off either side shows nothing.
With `hud.comradeNumbers` (Comrade numbers, off by default, also in the START
menu entry), a Felyne Comrade's hits show too: the same number two pixels
smaller and in green, and its element and status numbers as above, but never
a weak point's orange, a critical's or a negative's, as a Comrade's attacks
have no sharpness or affinity to tell (the hunter's weapon and skills aren't
read for them). A Comrade's hits come through the game's monster hit function
with the Comrade's unit as the attacker, told from a hunter's as Cat Overboard
does (kind `+0x1E9` 0, type `+0x1E8` 12).
Your barrel bombs' blasts show too, as fixed-damage hits (white, never a
critical or a weak point), and a Comrade's in green with Comrade numbers on.
Other hunters' hits, and their bombs', show nothing. The numbers are drawn with the
HUD, so they hide with it, under the map and the item bar. It runs as blob
code on the [code loader](../README.md#code-loader) and only reads game state. Like monster
health, its code goes on every disc.

Online, your hits show whoever runs the monster. Each large monster is run by
one console, the first hunter's in its area until they leave it (`+0x6DB`, 1
there and 0 on the others), and only that one takes the hits off it,
everyone's. On the others the hit function works out most of a hit, then
stops short of the damage and of the hook. So there the blob finishes the sum
([the code](code-loader.md#damage-numbers)) and shows your own hits: nothing
is sent, and the console that runs the monster needs no Whetstone. It's the
number that console takes: affinity isn't rolled a console at a time but from
a number rolled with the hunter's move and sent with it. Whether a swing lands is
each console's own to say, though, so with a slow connection a hit can show here
that the other console never had. What the other
console's own mods add to your hit is left out (Weighted Knives, when its
hunter has the perk). An open wound's extra isn't missing: each hunter's own
console adds it, so on a monster another one runs there is none.

The option picks the mode a disc starts in, and the [START menu
entry](start-menu.md#the-start-menu-entry) changes it in game.

What it found (EU, and the same code on JP; `src/patches/damage.ts` and
`docs/code-loader.md` have the details):

- `game_sub` works out a hit in one function: raw (the attack's power ×
  motion value × hitzone × sharpness × the hunter's attack multiplier)
  plus the element's share, added to the monster's damage for the frame at
  its part (`+0x3B8`, an s16 per part). The monster's update takes that
  times its defense multiplier (`+0x384`) off its HP. A game hook on the
  call right after (the status buildup) hands the blob the hit.
- A melee hit's quality (hitzone × sharpness: 3 at 1.0, 2 at 0.45, then 1
  and 0) is written to the attack (`+0x74`); the attack's `+0x28` flags
  say which element it carries.
- Affinity's roll is on the attack too (`+0x2B`: 0x80 a critical, 0x40 a
  negative one; see [Element by motion value](hunter.md#element-by-motion-value)). Fixed-damage attacks
  (type 0xB at `+0x1F`) never show one.
- A barrel bomb's blast comes through the same hit function with no
  attacker (`$s4` 0): its attack's `+0x0E` is 0xFF, which the attack loop
  (EU 0x09C41E58) reads as none. The bomb spawner (EU 0x09B82110) keeps
  whoever placed it at the attack's `+0x10`, so the blob takes the hit as
  theirs, and as fixed damage, as its type (2) isn't 0xB. The game asks no
  kitchen skill (Felyne Constructor, Felyne Knock-Out) of a hit with no
  attacker, nor does the blob. Seen in PPSSPPHeadless on EU: a bomb spawned
  by the Yian Kut-Ku and set off hit it for 80 with `$s4` 0, `+0x0E` 0xFF
  and the hunter at `+0x10`.
- The status buildup (`game_sub`, EU 0x09C44F08, `(monster, attack)`, the
  call the hook takes; Element by motion value's replacement also reads who
  attacked from the hit function's `$s4`, so the blob calls it with `$s4`
  set to the hit's hunter, as the game does) adds the attack's `+0x2A` to the monster's s16
  counter for each status flag in `+0x28`: 1 sleep (`+0x38C`), 2 poison
  (`+0x390`), 4 paralysis (`+0x392`), 8 tranquilizer (`+0x38E`). The blob
  runs it on those counters to read what the hit builds, then puts them
  back for the game's own call. Tranquilizers don't show.
- KO isn't a status flag. Right after that call the hit function adds the
  attack's KO value (`+0x30`) times the hitzone's KO (the row's tenth byte)
  over 100, in floats and cut to a whole number, to `+0x394`; a tenth more
  (cut again) with the KO skill (48) among the hunter's skills at `+0x676`,
  and none when the attack's `+0x0F` is set. The blob works it out the same
  way, rounding as the FPU does.
- The monster's update (`game_task`, EU 0x09AC84A8) takes each counter into
  a meter against a threshold its record gave it at the quest's start
  (EU 0x09ACC03C): sleep `+0x444`, tranquilizer `+0x44A`, poison `+0x450`,
  paralysis `+0x456`, KO `+0x566` (the record's `+0x124`, `+0x12E`,
  `+0x138`, `+0x110`, `+0x11A`: the extractor's sleep, fourth, poison,
  paralysis and KO tolerances). A threshold below 1 is skipped: the monster
  is immune. Seen in an EU savestate: a Yian Kut-Ku's sleep, tranquilizer,
  poison, paralysis and KO thresholds match its record's (110, 100, 100,
  100, 100), and the small monsters beside it have -1 for the tranquilizer.
- The number goes at the hitbox's joint (a game function gives its world
  position), put on screen by the game's projection with the camera its
  name tags use, and printed with the code-aware print at the size set in
  the printer (`+0x12C`, `+0x12D`).

Not yet tried in game: any of it. Then, in particular, the text's size and
spacing at sizes other than the game's 14 pixels, how the bold and the
black shadow (`~C01`, unused on the HUD by the game) look, the clock's rate
(numbers age by the quest clock, taken as about 30 ticks a second).

## HUD size

`hud.size` (`75` or `50`; "HUD size" in the START menu) draws the hunter's
panel and the item bar smaller in a quest. It's the same code as the minimap's
size (below): the HUD's calls to the panel (EU 0x0883F84C) and the item bar
(0x0883FD20) already go through `blob/ratio.c`, and what they draw flat moves
towards the part's own corner, (8, 8) and (472, 260).

- Text isn't drawn in the call but queued on the printer, which keeps each
  string's place, glyph size and line height (12 bytes: x, y, width, height,
  colour, line height, characters) and each button icon's place and size (8).
  After the call the blob shrinks what it queued. Narrow characters step half
  a glyph in whole pixels, so a string's width is only near the size asked
  for; it keeps its middle, so an item's name stays centred on its plate.
- What the panel's routine draws elsewhere keeps its size: the names over the
  world, a bowgun's scope and the shots in it. The loaded shots in the panel
  shrink with it.
- The item bar's selection (the list of shots or items that opens while L is
  held: its cursor, arrows and button icons) is drawn by a call of its own in
  the HUD's update, right after the minimap's (EU 0x0883FD44), and goes with the
  item bar. Left out, it stayed at full size beside a smaller list.
- Features that draw on the HUD hook are inside the panel's call. The comrade
  gauges sit under the name plates, so they shrink with it. The monster health
  and Vitals gauges are a part of their own (`rf_ratio_bottom`): they shrink
  towards the bottom middle, (240, 269), move to the bottom edge on narrower
  screens, and stay centred on wider ones. The quest end's prompt is a part of
  its own (`rf_ratio_corner`): it shrinks towards the bottom left corner,
  (8, 260), as the item bar does towards the other. Damage numbers wrap
  themselves in `rf_ratio_full`, the pact's window in `rf_ratio_middle`, and
  the target mark, the gathering cue and the hitboxes are covered by
  `rf_ratio_about` and `rf_ratio_hold`.
- The shrunk parts' vertices, the minimap's too, become floats, so they keep
  fractions of a pixel. Rounded to whole ones, the health gauge's fill sat half
  a pixel below its frame at 50% and was too thin at 75%, plain to see on an
  emulator that renders at several times the PSP's resolution. They need more
  room than the game's own, so the blob keeps 16 KB for each of the display
  list's two buffers, of which a quest's HUD takes about 6, and what doesn't
  fit stays whole pixels. Each flat block of the game's sets a base and an
  address for its vertices, and both are changed. The game writes the whole
  data cache back before it starts the list. A textured sprite's coordinates are
  floats too, 3/16 of a texel in from its edges: where an edge fell on a
  pixel's middle, the pixel came from the next sprite on the sheet. Text keeps
  whole pixels.
- Textures keep their filter (nearest), so 50% is hard to read at the PSP's
  own resolution; an emulator rendering at 2× or more has the pixels for it.

## Minimap size

`hud.minimapSize` (`75` or `50`; "Minimap size" in the START menu) draws the
quest's minimap smaller, with its top right corner where it was. It's part of
the code that keeps the HUD's shape on another screen ratio
(`src/patches/ratio.ts`, `blob/ratio.c`; [Camera](camera.md)), which already has
what it needs: the HUD's two calls to the minimap (EU 0x0883FBB4, 0x0883FD18)
and every flat draw made during them.

- The minimap's routine (EU 0x08842EE8) draws the map 152 × 152 at (316, 32),
  in the normal view and the zoomed one (□). Its icons, the hunter's arrow,
  the monsters' marks and an owned Survey's points are drawn in the same
  call, as "through" vertices with s16 positions; it prints no text.
- While a call runs, each vertex moves towards (468, 32) by the size, then is
  squashed for the screen ratio like the rest, so the two work together. At
  100% on a 16:9 screen nothing is touched.
- The map's texture keeps its filter (nearest), so at the PSP's own
  resolution a smaller map drops pixels; an emulator rendering at 2× or more
  shows it whole at 50%.

## Attack hitboxes

`hud.attackHitboxes` marks every monster attack that can hit the hunter
right now in red. One on the ground leaves a ring on the floor under it,
which fades out over the next 12 frames behind it, so a tail's sweep, a
charge or a body slam shows as a trail across the ground. One in the air, a
fireball or a raised head, gets a bubble round it, on a thin stem down to its
ring on the floor, so you can see both where it is and where on the ground
it will come down. It shows exactly what the game tests against the hunter,
frame by frame: an attack's marks appear when it becomes able to hit and
stop being added when it stops.

Each sphere or capsule is laid flat on the stage's floor under it (the
floor collision the [area exit glow](#area-exit-glow) lies on; at the
monster's feet where there's none) as a stadium: both ends' circles and the
band between them, a crisp red edge with the inside barely tinted. One
whose lowest point is more than 30 over the floor is in the air: it also
gets the same stadium facing the camera, clear in the middle and thickening
to a rim of the same width however big it is, as a glass ball looks. The
bubble is brought to the shape's front, so the limb it surrounds doesn't
hide it, and isn't trailed, so a moving head doesn't leave a stack of
rings. Under a bubble the floor's ring is at 0.8 of its strength, and it
fades with height: one higher over the floor than a hunter is tall (180)
fades, and one twice that high leaves no ring, as it can't hit a hunter
standing under it, though its bubble still shows. A bubble that takes up
much of the view (its radius over 0.18 of its nearest point's distance to
the camera) fades out by 0.3, and the floor's ring comes back to full, so
a tail swung past the camera doesn't cover the screen but still shows.

They're drawn in the 3D scene after all the ground, tested against its
depth, so the hunter and the monster stand in them and a rock hides them.
Each pixel is shaded once by the floor's rings and once by the bubbles, by
the newest on it, so a trail or overlapping shapes don't build up: the
stencil (the framebuffer alpha's top bit, as [monster
wounds](monsters.md#monster-wounds) use it) marks what's shaded, and the
same strips drawn again with colour off take the marks away.

It runs as blob code on the [code loader](../README.md#code-loader). Its code goes on every
disc, off or not: the option picks the mode a disc starts in, and the START
menu's Whetstone entry ([The START menu entry](start-menu.md#the-start-menu-entry)) changes it in game.

**Which monster.** There's one gauge, as quests like the eight Velocidromes
and server quest swarms have more large monsters out than a stack of gauges
could show. A hit of the hunter's own on a large monster moves it there: their
barrel bombs' too, but not a Comrade's or another hunter's, nor a hit on a
small monster, breakable rocks, or one already dead or captured. It stays
until the next hit, and the monster's HP is shown as it falls, trail and all.
Before the first hit, and once the monster it's on is dead, captured, gone out
of the area or inactive (or the mode doesn't show it any more: on the map, once
its mark wears off), it goes to the nearest large monster that has spotted the
hunter (the game's own "engaged with this hunter" bit, `+0x503`; a siege
monster always has, and a monster a Vitals perk shows counts as having), and stays on that one until a hit moves it. With none
that has, there's no gauge: a monster that hasn't noticed you has none until
you hit it. Nearest is by position on the ground. A quest's end clears it.
Online, a hit of yours on a monster another console runs moves the gauge too
([Damage numbers](#damage-numbers) says how it's known). The health it shows is
your console's copy, which follows the other's a moment behind.

- **`painted`** shows a monster's gauge while the map shows its icon: the
  game's own test, so from a Paintball hit until the mark wears off (18000
  frames).
- **`always`** shows the gauge for whichever monster it's on, painted or not.

The largest and smallest monsters get the HUD's gold crown in the end cap's
place, whenever the gauge shows: those that would get the Guild Card's gold or
mini crown, not its silver one. Both get the same crown. It goes by the Guild Card's check, as if
the monster were killed or captured now: its size against its species'
entry in the crown table, so a subspecies uses its base monster's
thresholds (mhfu-extract's README, "Monster size"). On a disc where the
crown code isn't found, the gauges show without crowns.

The Guild's Vitals perks show a monster's gauge too, in every mode, `off`
included: a monster they show is one the single gauge can be on. Monster
health draws those with its own, so a monster never gets two.

A captured monster's gauge goes once it's captured, though it lies asleep
with health left until the quest ends. On a disc where the capture code
isn't found, it keeps its gauge.

What it found (EU and JP; `src/patches/monster-hp.ts` has the details):

- A monster is an entity like the hunter: species `+0x1E8`, HP `+0x2E4`
  (s16), max HP `+0x41E`, area `+0x29A`, and bit 0 of `+4` set while it's
  active in the hunter's area. A Paintball sets `+0x3D0` and a timer at
  `+0x3D2`.
- `game_task` keeps every monster of the quest, large and small, in a
  manager behind a global (20 pointers at `+0x1220`). One that leaves the
  area stays in it, so the gauge checks the active bit and the area; a
  dead one's HP is 0.
- A species is large when its multiplier set in `game_task`'s monster
  table (`+0x14F`) isn't 0, but Great Thunderbug (emID 56): it has one
  (set 1, base HP 40) and is a small monster, so it gets no gauge.
- The HUD draws the hunter's gauges in one EBOOT function, only when they
  show (not in cutscenes, nor with the HUD hidden). The monster gauges are
  drawn right after it, from a hook on that call, so they show and hide
  with it.
- A monster's size in percent is a u16 at `+0x274`. `game_task` copies it
  from the quest's monster record (`+0x30`, where the size roll puts it)
  when the monster spawns, scales the model by it, and a kill or capture
  writes it to the quest's largest and smallest records (EBOOT
  `0x0886AC48`). Read live on EU: a Yian Kut-Ku's record and entity both
  held 98.
- The Guild Card's check (EU `0x08853F84`) gives a mini crown at most the
  entry's `mini`, gold at least `gold`, else silver at least `silver`. The
  blob finds the crown table through that check and the emID groups
  through their lookup (`0x0884FC74`); both match once on EU and JP.
- The quest object (`*0x08A62C7C`) keeps a 60-byte record per spawn, which
  an EBOOT lookup `(quest, monster)` (`0x0886DD3C`) finds or returns 0. The
  capture code (`0x0886AD58`, called from 7 places in `game_task`) sets 8
  in the record's state (`+0x2E`, s16), and the gauge hides a monster
  whose record has it. The blob finds the lookup through the capture code
  and the global through `game_task`'s calls to it; both match on EU and
  JP.
- The HUD texture (0x8001, in RAM while in a quest) has a silver and a gold
  crown, 16×12: sprites 31 and 32 of its sprite table. Seen in EU's
  texture and in game; JP's sprite table has the same records, but its
  texture wasn't looked at.

Tried in PPSSPP on EU: the gauge tracks damage, goes when the monster
dies or leaves the area, and `painted` shows it once a Paintball hits. Not
yet tried: JP in game, the gauge going on a capture, and two large
monsters in one area.

## Damage numbers

`hud.damageNumbers` (`total` or `split`), after World's damage numbers: each
of your hits on a monster, large or small, pops a number at the part it
struck, in the game's own font, made bold (printed twice, a pixel apart, with
its glyphs stretched an eighth wider) over a black drop shadow. It lands big
in a flash (bright yellow, or white for a coloured number) for three frames,
settles to its size in a few, then rises and shrinks away in a little over a
second; a weak point's number shakes as it lands. Bigger hits get bigger text.
The number is the health the hit takes: raw and element after the monster's
defense multiplier. It's white, or orange on a weak point: a melee hit whose
hitzone × sharpness is 0.45 or more (the test the game itself uses to pick its
bigger hit sparks), or a shot at a part whose shot hitzone is 45 or more.
`split` shows the element's share as a second, smaller number beside it, in
its colour: red fire, blue water, yellow thunder, cyan ice, magenta dragon.
The game takes defense off the hit as a whole, so the element's share is
scaled and cut on its own and the raw number is the rest: the two add up to
the health taken. A share that comes to nothing shows the hit as one number.
The game scales a part's damage once a frame, for all of that frame's hits
on it together, and the numbers scale each hit alone, so two hits on one
part in the same frame can show a little more or less between them than
they take. A
critical hit's number is one size (2 pixels) bigger and ends in a "!": it
slams in far bigger, squashes under its size, bounces back, strobes bright
yellow and red for six frames, hops up and comes back down, throws four "+"
sparks from its corners that fly out and shrink, and stays ten frames longer.
At 100 or more (the biggest text's hits) it ends in "!!", slams in 4 pixels
bigger and throws six sparks; it's otherwise the same, so big criticals stand
out without small ones losing theirs. The 100 is the whole hit's, element and
all, in either mode. At most four criticals throw sparks at once, as the
game's printer keeps 128 runs of text a layer a frame. Light sensitivity mode
holds the strobe at yellow. A negative critical's is light grey (`~C09`),
doesn't flash and sinks instead of rising. In `split`, only the raw number
celebrates, as a critical doesn't grow the element, but the two move together.
With `hud.statusNumbers` (Status numbers, off by default, also in the START
menu entry), a hit that builds a status shows how much right of its number
(after a split's element number), as `+` and the amount, sized and placed as
an element number of that amount would be, one after another: poison
lavender, paralysis amber, sleep light blue, KO peach. The amount is what
the hit adds to the monster's buildup, in the units of the
[Bestiary](monsters.md#bestiary)'s tolerances. A status the monster is
immune to shows nothing (a threshold below 1, as for KO on the small
monsters that have none), and nor does what the monster throws away: sleep,
paralysis or KO while it's already asleep, paralysed or knocked out, and
everything while it sleeps through hits after being put to sleep (`+0x4C0`): a
second in the game itself, 4 seconds or more with [Sleep holds through a few
hits](monster-status.md#sleep-holds-through-a-few-hits). KO's tenth more
comes from the Felyne Knock-Out meal skill. Status numbers move and go with their number. A
hit that takes no HP but builds a status (Sleep S, whose motion value is 0)
shows its status numbers on their own, the first where its number would be.
Seen in PPSSPPHeadless on EU, with poison and paralysis forced onto a Yian
Kut-Ku fight's hits.
A number starts on screen even when the part it struck is over the top of it
(a tall monster's head, seen from below) or under the bottom: it starts low
enough to rise in full view until it shrinks away (a critical a little lower,
as it shows longer), and no number's text goes past the left or top edge, on
any screen ratio. `split`'s element number is moved with its raw number, so
the two don't overlap by the edge. A part far off either side shows nothing.
With `hud.comradeNumbers` (Comrade numbers, off by default, also in the START
menu entry), a Felyne Comrade's hits show too: the same number two pixels
smaller and in green, and its element and status numbers as above, but never
a weak point's orange, a critical's or a negative's, as a Comrade's attacks
have no sharpness or affinity to tell (the hunter's weapon and skills aren't
read for them). A Comrade's hits come through the game's monster hit function
with the Comrade's unit as the attacker, told from a hunter's as Cat Overboard
does (kind `+0x1E9` 0, type `+0x1E8` 12).
Your barrel bombs' blasts show too, as fixed-damage hits (white, never a
critical or a weak point), and a Comrade's in green with Comrade numbers on.
Other hunters' hits, and their bombs', show nothing. The numbers are drawn with the
HUD, so they hide with it, under the map and the item bar. It runs as blob
code on the [code loader](../README.md#code-loader) and only reads game state. Like monster
health, its code goes on every disc.

Online, your hits show whoever runs the monster. Each large monster is run by
one console, the first hunter's in its area until they leave it (`+0x6DB`, 1
there and 0 on the others), and only that one takes the hits off it,
everyone's. On the others the hit function works out most of a hit, then
stops short of the damage and of the hook. So there the blob finishes the sum
([the code](code-loader.md#damage-numbers)) and shows your own hits: nothing
is sent, and the console that runs the monster needs no Whetstone. It's the
number that console takes: affinity isn't rolled a console at a time but from
a number rolled with the hunter's move and sent with it. Whether a swing lands is
each console's own to say, though, so with a slow connection a hit can show here
that the other console never had. What the other
console's own mods add to your hit is left out (Weighted Knives, when its
hunter has the perk). An open wound's extra isn't missing: each hunter's own
console adds it, so on a monster another one runs there is none.

The option picks the mode a disc starts in, and the [START menu
entry](start-menu.md#the-start-menu-entry) changes it in game.

What it found (EU, and the same code on JP; `src/patches/damage.ts` and
`docs/code-loader.md` have the details):

- `game_sub` works out a hit in one function: raw (the attack's power ×
  motion value × hitzone × sharpness × the hunter's attack multiplier)
  plus the element's share, added to the monster's damage for the frame at
  its part (`+0x3B8`, an s16 per part). The monster's update takes that
  times its defense multiplier (`+0x384`) off its HP. A game hook on the
  call right after (the status buildup) hands the blob the hit.
- A melee hit's quality (hitzone × sharpness: 3 at 1.0, 2 at 0.45, then 1
  and 0) is written to the attack (`+0x74`); the attack's `+0x28` flags
  say which element it carries.
- Affinity's roll is on the attack too (`+0x2B`: 0x80 a critical, 0x40 a
  negative one; see [Element by motion value](hunter.md#element-by-motion-value)). Fixed-damage attacks
  (type 0xB at `+0x1F`) never show one.
- A barrel bomb's blast comes through the same hit function with no
  attacker (`$s4` 0): its attack's `+0x0E` is 0xFF, which the attack loop
  (EU 0x09C41E58) reads as none. The bomb spawner (EU 0x09B82110) keeps
  whoever placed it at the attack's `+0x10`, so the blob takes the hit as
  theirs, and as fixed damage, as its type (2) isn't 0xB. The game asks no
  kitchen skill (Felyne Constructor, Felyne Knock-Out) of a hit with no
  attacker, nor does the blob. Seen in PPSSPPHeadless on EU: a bomb spawned
  by the Yian Kut-Ku and set off hit it for 80 with `$s4` 0, `+0x0E` 0xFF
  and the hunter at `+0x10`.
- The status buildup (`game_sub`, EU 0x09C44F08, `(monster, attack)`, the
  call the hook takes; Element by motion value's replacement also reads who
  attacked from the hit function's `$s4`, so the blob calls it with `$s4`
  set to the hit's hunter, as the game does) adds the attack's `+0x2A` to the monster's s16
  counter for each status flag in `+0x28`: 1 sleep (`+0x38C`), 2 poison
  (`+0x390`), 4 paralysis (`+0x392`), 8 tranquilizer (`+0x38E`). The blob
  runs it on those counters to read what the hit builds, then puts them
  back for the game's own call. Tranquilizers don't show.
- KO isn't a status flag. Right after that call the hit function adds the
  attack's KO value (`+0x30`) times the hitzone's KO (the row's tenth byte)
  over 100, in floats and cut to a whole number, to `+0x394`; a tenth more
  (cut again) with the KO skill (48) among the hunter's skills at `+0x676`,
  and none when the attack's `+0x0F` is set. The blob works it out the same
  way, rounding as the FPU does.
- The monster's update (`game_task`, EU 0x09AC84A8) takes each counter into
  a meter against a threshold its record gave it at the quest's start
  (EU 0x09ACC03C): sleep `+0x444`, tranquilizer `+0x44A`, poison `+0x450`,
  paralysis `+0x456`, KO `+0x566` (the record's `+0x124`, `+0x12E`,
  `+0x138`, `+0x110`, `+0x11A`: the extractor's sleep, fourth, poison,
  paralysis and KO tolerances). A threshold below 1 is skipped: the monster
  is immune. Seen in an EU savestate: a Yian Kut-Ku's sleep, tranquilizer,
  poison, paralysis and KO thresholds match its record's (110, 100, 100,
  100, 100), and the small monsters beside it have -1 for the tranquilizer.
- The number goes at the hitbox's joint (a game function gives its world
  position), put on screen by the game's projection with the camera its
  name tags use, and printed with the code-aware print at the size set in
  the printer (`+0x12C`, `+0x12D`).

Not yet tried in game: any of it. Then, in particular, the text's size and
spacing at sizes other than the game's 14 pixels, how the bold and the
black shadow (`~C01`, unused on the HUD by the game) look, the clock's rate
(numbers age by the quest clock, taken as about 30 ticks a second).

## HUD size

`hud.size` (`75` or `50`; "HUD size" in the START menu) draws the hunter's
panel and the item bar smaller in a quest. It's the same code as the minimap's
size (below): the HUD's calls to the panel (EU 0x0883F84C) and the item bar
(0x0883FD20) already go through `blob/ratio.c`, and what they draw flat moves
towards the part's own corner, (8, 8) and (472, 260).

- Text isn't drawn in the call but queued on the printer, which keeps each
  string's place, glyph size and line height (12 bytes: x, y, width, height,
  colour, line height, characters) and each button icon's place and size (8).
  After the call the blob shrinks what it queued. Narrow characters step half
  a glyph in whole pixels, so a string's width is only near the size asked
  for; it keeps its middle, so an item's name stays centred on its plate.
- What the panel's routine draws elsewhere keeps its size: the names over the
  world, a bowgun's scope and the shots in it. The loaded shots in the panel
  shrink with it.
- The item bar's selection (the list of shots or items that opens while L is
  held: its cursor, arrows and button icons) is drawn by a call of its own in
  the HUD's update, right after the minimap's (EU 0x0883FD44), and goes with the
  item bar. Left out, it stayed at full size beside a smaller list.
- Features that draw on the HUD hook are inside the panel's call. The comrade
  gauges sit under the name plates, so they shrink with it. The monster health
  and Vitals gauges are a part of their own (`rf_ratio_bottom`): they shrink
  towards the bottom middle, (240, 269), move to the bottom edge on narrower
  screens, and stay centred on wider ones. The quest end's prompt is a part of
  its own (`rf_ratio_corner`): it shrinks towards the bottom left corner,
  (8, 260), as the item bar does towards the other. Damage numbers wrap
  themselves in `rf_ratio_full`, the pact's window in `rf_ratio_middle`, and
  the target mark, the gathering cue and the hitboxes are covered by
  `rf_ratio_about` and `rf_ratio_hold`.
- The shrunk parts' vertices, the minimap's too, become floats, so they keep
  fractions of a pixel. Rounded to whole ones, the health gauge's fill sat half
  a pixel below its frame at 50% and was too thin at 75%, plain to see on an
  emulator that renders at several times the PSP's resolution. They need more
  room than the game's own, so the blob keeps 16 KB for each of the display
  list's two buffers, of which a quest's HUD takes about 6, and what doesn't
  fit stays whole pixels. Each flat block of the game's sets a base and an
  address for its vertices, and both are changed. The game writes the whole
  data cache back before it starts the list. A textured sprite's coordinates are
  floats too, 3/16 of a texel in from its edges: where an edge fell on a
  pixel's middle, the pixel came from the next sprite on the sheet. Text keeps
  whole pixels.
- Textures keep their filter (nearest), so 50% is hard to read at the PSP's
  own resolution; an emulator rendering at 2× or more has the pixels for it.

## Minimap size

`hud.minimapSize` (`75` or `50`; "Minimap size" in the START menu) draws the
quest's minimap smaller, with its top right corner where it was. It's part of
the code that keeps the HUD's shape on another screen ratio
(`src/patches/ratio.ts`, `blob/ratio.c`; [Camera](camera.md)), which already has
what it needs: the HUD's two calls to the minimap (EU 0x0883FBB4, 0x0883FD18)
and every flat draw made during them.

- The minimap's routine (EU 0x08842EE8) draws the map 152 × 152 at (316, 32),
  in the normal view and the zoomed one (□). Its icons, the hunter's arrow,
  the monsters' marks and an owned Survey's points are drawn in the same
  call, as "through" vertices with s16 positions; it prints no text.
- While a call runs, each vertex moves towards (468, 32) by the size, then is
  squashed for the screen ratio like the rest, so the two work together. At
  100% on a 16:9 screen nothing is touched.
- The map's texture keeps its filter (nearest), so at the PSP's own
  resolution a smaller map drops pixels; an emulator rendering at 2× or more
  shows it whole at 50%.

## Attack hitboxes

`hud.attackHitboxes` shades the ground red under every monster attack that
can hit the hunter right now, and each footprint fades out over the next 12
frames behind it, so a tail's sweep, a charge or a body slam shows as a
trail across the ground. It shows exactly what the game tests against the
hunter, frame by frame: an attack's footprint appears when it becomes able
to hit and stops being added when it stops.

Each sphere or capsule is laid flat on the stage's floor under it (the
floor collision the [area exit glow](#area-exit-glow) lies on; at the
monster's feet where there's none) as a stadium: both ends' circles and the
band between them, redder at the rim than the middle. One whose lowest point
is higher over the floor than a hunter is tall (180) fades, and one twice
that high leaves none: it can't hit a hunter standing under it. The
footprints are drawn in the 3D scene after all the ground, tested against
its depth, so the hunter and the monster stand in them and a rock hides
them. Each pixel is shaded once, by the newest footprint on it, so a trail
or overlapping shapes don't build up: the stencil (the framebuffer alpha's
top bit, as [monster wounds](monsters.md#monster-wounds) use it) marks what's shaded,
and the same fans drawn again with colour off take the marks away.

It runs as blob code on the [code loader](../README.md#code-loader)'s quest
frame hook and the scene's draw (hook 8's call). Like monster health, its
code goes on every disc: the option picks whether a disc starts with it on,
and Whetstone's [START menu entry](start-menu.md#the-start-menu-entry) turns
it on or off in game. The trail holds still while the game is paused, and
photo mode's pictures go without it.

Until 2026-12-20 it filled each shape's outline on screen instead, with the
HUD's translucent fill in strips 2 pixels tall (and before that, opaque red
outlines with the HUD's line routine, too loud). Overlapping shapes stacked
up nearly opaque, and the strips' steps were blocky at an emulator's higher
resolutions. Other looks for the floor's marks were tried in game and
dropped: added light (white-hot cooling to red as it fades, or cyan), the
ground darkened like a burn, warm light on the ground, and amber bands
running outward; the ring read best. For attacks in the air, a shadow that
shrinks with height, a ring where a projectile will land, and a ring level
at the shape's own height (which smears across the screen near eye level)
were tried and dropped too.

What it found (EU and JP; `src/patches/hitboxes.ts` has the details):

- Attacks are attack objects in a list behind a `game_task` global. Each
  frame `game_sub` tests those whose `+0x14` is 2 against the hunters, one
  shape at a time: the hurtboxes' 0x28-byte records, placed on the owning
  monster's joint matrices (`*(m + 0x190) + joint × 0x250 + 0xD0`) and
  scaled by its model scale. Projectiles carry their own two points
  instead.
- The camera's view matrix and the 3D projection sit in the renderer, at
  `+0xB80` and `+0xC00`. The GE itself never sees the view: the game
  multiplies it into every model's matrix.
- The HUD has a translucent fill (the Hunter's Pact shades the screen
  with it), and an opaque line routine next to the gauges' fill, which the
  earlier versions drew with.

Not drawn: shapes the monster's own code places (joint 0x7D), and hunters'
attacks. The footprints were seen on the EU disc headless, injected into a
savestate of a Yian Kut-Ku fight with Whetstone's defaults: under its pecks,
and trailing across the ground through a body slam, with the hunter
standing in them. JP isn't checked.

## Hunter silhouette

`hud.silhouette` (`white`, `blue`, `green`, `gold` or `red`; "Hunter
silhouette" in the START menu) shows the player's own hunter in a quest where
a monster, a wall or anything else solid hides them, as a flat shape in that
colour. It's meant to be subtle: the colour is 19% of the mix (`ALPHA` in
`blob/silhouette.c`), and a hunter in plain view is drawn exactly as the game
draws them. Other hunters and Comrades have none, and photo mode's pictures
go without. Like attack hitboxes, its code goes on every disc, and the START
menu turns it on or off.

- Only what's 60 units or more in front of the hunter counts as hiding them,
  so the ground and grass at their feet don't tint them.
- Grass, water and effects are drawn after the silhouette, over it.
- The hunter's meshes go through the GE three times instead of once while it's
  on, so it costs about as much as two more hunters in the quest. How that does
  on a real PSP isn't known.

How it draws is in `docs/code-loader.md` ("Hunter silhouette"), and what it
found in the game in `src/patches/silhouette.ts`.

## Area exit glow

`hud.areaExits` ("Area exit glow" in the START menu) makes the ground glow
in a quest wherever walking on takes the hunter to another area. Photo
mode's pictures go without. Its code goes on every disc, and the START menu
turns it on or off.

- The glow follows the edge of the game's own exit zone, a circle or a
  corridor (`src/patches/area-exits.ts`), not a guess from the map. It's
  brightest on the edge, where the area changes, and fades a few steps into
  the zone. Only the side facing into the area glows: where the way back from
  the next area sets the hunter down, which the patch reads from every area's
  overlay. A zone with no way back (25 of EU's 555) faces the middle of the
  area's floor.
- It's mostly the ground's own colour: it brightens what's drawn there by it,
  so it takes on the snow's, sand's or rock's. A faint grey is added on top,
  which is what shows on ground in deep shadow.
- Its outlines hold 3000 vertices, enough for the lit side of seven zones, an
  area's most.
- It's strongest near the edge, dims with distance, and breathes slowly.
- It lies on the floor's collision, 10 units above it, and tapers off where
  there's no floor within the zone's heights. Ground drawn higher than the
  collision hides that bit.
- Walls and monsters in front of it hide it, and so does water over it. It's
  drawn after all the ground, the wet sand drawn with the water included (the
  Jungle's sandbar between areas 3 and 10 by day), and before effects.
- Doors opened with □ (the village, the House) aren't zones, and have none.

## Sharpness edge

`hud.sharpnessEdge` ("Sharpness edge" in the START menu), after Monster Hunter
Wilds: in a quest, the cutting edge of the HUD's blade shows how much of the
current sharpness colour is left. It's in that colour, drains from the tip as
hits wear the weapon, and starts full again in the colour below. Only a
Blademaster has it, and it hides and shrinks with the blade.

The blob (`blob/sharpness-edge.c`) fills over the sprite's edge, and the
outline under it, after the game draws the blade. The game draws red and
orange with chipped sprites, whose edge is a zigzag: the bar takes the
zigzag's points, a row over it (every 4 columns on orange, 5 on red), and keeps
a straight bottom. Red's sprite is a row shorter, so its bar is a row higher. It asks the game's own routine which colour a sharpness is,
and searches it for where the current colour starts and ends under the bar's
length (`hunter+0x60C`), so each weapon's curve and Sharpness+1 count. See
`src/patches/sharpness-edge.ts`.

## Lost stamina

`hud.lostStamina` ("Lost stamina" in the START menu): in a quest, a dim track
runs on past the end of the stamina bar to where 150 stamina would end, with a
notch at each Ration's worth (25) from the bar's end. A notch inside the track
means a Ration fits in full. The health bar gets the same track, unnotched,
back to the most health the hunter had this quest (from the quest's start, a
Max Potion included), and no further than a sealed pact holds it: none past
Frail's 50 or Glass's 1, which can't be won back.

The game's gauge function (EU 0x088405E4) draws each bar's frame as long as
its maximum, from a layout table (EU 0x0893B57C, six u16s a bar: x, y, scale,
the frame's height, one more, the end cap's y): health `scale × (max × 0.01)`
wide (`+0x41E`), stamina `scale × (max × 1/300)` (`+0x62E`, kept three times
over, 75 to 450). Both scales are 264, so 150 of either ends at x 452. The
fills are 2 pixels tall, health's 5 under its frame's top and stamina's 1.
The blob (`blob/lost-stamina.c`) draws on the HUD hook, just after the
game's gauges, all with the text code's see-through fill (56%): from the
bar's end, a copy of the game's frame in greys (a black line each side of
the fill's rows, a dark one on the teeth's side, and a grey 2-pixel tooth
every 8 in a black outline, in phase with the frame's own), a grey stop
closing it at the ceiling, the notches, and then the game's end cap again
over the seam. The game's frame is brown wood; drawn in fills, the track
reads as the same bar, greyed out. It works the
widths out in single floats as the game does, so the cap lands on the same
pixel. The most health resets as a quest departs (the quest load hook). The
pact's cap is `rf_pact_health_cap` (`blob/pact-keep.c`). See
`src/patches/lost-stamina.ts`.

## Horn songs

`hud.hornSongs` ("Horn songs" in the START menu, `notes` by default):
in a quest with a Hunting Horn, holding L for a third of a second lists the
songs the horn can play in a window at the bottom left, as MHP3rd does, until
L is let go. Each song is its notes in playing order, then the song's effect.
The setting picks how the notes are drawn, and the START menu switches it at
any time:

- `notes`: as the HUD's staff under the sharpness bar draws them, the game's
  own note sprite in the note's colour, at three quarters of its size.
- `numbers`: each note as its number on the horn, numbered in the game's
  order, as the smithy's weapon info shows them: 1 is always its white or
  purple note. Each number is in its note's colour (white, magenta for
  purple, light blue, yellow, red, green, cyan for aqua).
- `off`: no list.

The songs come in the game's table order, so the list is the site's.
A note that a song lets the hunter play once more (white, white and a third
white) is left out, as the site leaves it out. The list isn't drawn while
the HUD is hidden, a menu is open or the game is paused.

What the game has (`game_task`, the same code on every disc, only addresses
moved; EU addresses): the HUD's note staff (EBOOT 0x08841520) runs for a
hunter whose weapon class (`+0x1E8`) is 8. Playing a note k (EU 0x09BB0FC8)
moves the notes at `+0x1103` on one, counts it at `+0x1102`, and puts
`sets[hunter[+0x5F5] * 3 + k]` first, from the EBOOT's note sets (EU
0x089B7E18, three colour bytes a set: 1 white, 2 purple, 3 blue, 4 yellow,
5 red, 6 green, 7 aqua). It then calls the song check (EU 0x09BB1088),
which reads the songs (EU 0x09C0BC38): 47 of four bytes, the notes last
played first, a note with `0x80` the optional one; then an all-zero entry;
then a byte a song, its effect (mhfu-extract `tables/horn.ts`).
`src/patches/horn-songs.ts` finds the note routine by its code and both
tables through it, and checks each table's shape. The staff (EBOOT, EU
0x088415D0) draws a note it shows with the tinted sprite routine
(`sprite(hud, x, y, w, h, r, g, b, [sp] alpha, [sp] sprite)`, EU 0x0882C11C),
sprite 0x177 at 12×16, tinted from a table of r, g, b, a by colour (EU
0x0893ACE0); the patch finds that code and reads the colours and sprite from
it, and takes the routine from the HUD text's finder (`rf_hud_sprite_rgba`,
`src/patches/hud-text.ts`) under a name of its own, as the Guild perks leave
that one out where its sheet isn't theirs. The blob
(`blob/horn-songs.c`) counts L's frames on the pad hook and draws on the
HUD hook, with the effects' names its own (English on every disc).

## Nodes on the map

**Nodes on the map** (`mods.nodeMap`, randomfu only, `src/patches/node-map.ts`) draws a
3x3 marker for every gathering (green), mining (orange) and bug catching
(yellow) node onto the map screen's textures (`cockpit/map<N>.tmh`, 160x160,
8-bit swizzled, RGBA8888 palette). Positions come from the quests' node
tables through the map screen's own formula (mhfu-extract README, "Area
maps"), so they need the EBOOT and the EU or JP disc (JP's table addresses
were found by searching for the EU tables' contents). A texture is shared by every
quest on the map, and nodes sit in the same places in all of them, so a
texture gets the union. The markers use palette entries the art leaves
unused (every map has over 200), so nothing else recolours and file sizes
are unchanged. Checked in PPSSPP on the Snowy Mountains map.

## Paint

`paint.stays` (randomfu only; Whetstone's discs have it as a Guild perk) keeps a
Paintball's mark for the rest of the quest: the
painted monster stays on the area map, where the game drops it after ten
minutes. It's a one-word patch of `game_task` (`src/patches/paint.ts`), no
blob.

What it found (`game_task.ovl`, statically on EU and matched on JP):

- A Paintball hit sets the monster's paint flag (`+0x3D0`, u8) to 1 and its
  timer (`+0x3D2`, s16) to 18000 frames. The map draws a monster's icon
  while the flag is set (the map's test, EU 0x08844578, see "Monster
  health").
- Each frame the monster's update counts the timer down while the flag is
  set and isn't 0xFF, and clears the flag at 0 (EU 0x09AC74E8, JP
  0x09AC27B8). That's the only countdown; the flag is otherwise cleared
  when a monster is set up (spawned, or reset) and by the ad hoc sync, which
  every Whetstone disc turns off ([No online play](boot.md#no-online-play)).
- A monster that leaves the area stays in the quest's monster list with its
  fields, paint included, so the mark follows it to the next area. Each
  monster has its own flag and timer.

The patch turns the countdown's decrement into a `nop`, so the timer is
written back unchanged. Not yet seen in game: the mark across area changes
and with two monsters painted are what the code says, not what's been
played.
