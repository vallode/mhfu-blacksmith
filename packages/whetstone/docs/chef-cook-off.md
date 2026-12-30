# Chef cook-off

`house.chefDuel`: a Cook-off row on the Felyne Kitchen's board, above BBQ
Service, once the Village's 3★ urgent quest is cleared (`blob/chef-duel.c`,
`src/patches/chef-duel.ts`, calls of hook 8). Before that it's greyed and
buzzes, as are other rows the board refuses; it also needs two chefs hired.
There is one cook-off until the hunter sleeps in the House's bed or a quest
ends (cleared, failed or abandoned); until then the row is greyed and its help
says why. Loading a save opens it again: the bed saves before the blob hears
of the rest, so a cook-off kept as spent in the save would still be spent on
loading it. The rest comes from `blob/stay-in-bed.c`, so on a disc with both
Stay in bed and Resting moves the village on off, only a quest's end counts.
One of your chefs takes on a rival chef at the kitchen's stove, in under a
minute.

Choosing the row opens a list of your chefs beside the board, each with its
level and specialities: ▲ ▼ move, × picks one and closes the board, ○ goes
back to the board and △ shows the rules, which nothing else makes you read. A
save's first cook-off has a short tip (`cook_off_tip` in the save data).

## The rules

- Three whisks each; a chef that loses the turn drops one (two for a false
  call), and none left loses the cook-off.
- Each turn the rival serves a dish of two ingredients and shows its power: the
  stronger ingredient's, and one for the other. An ingredient's power is its
  tier (1 to 5: the more chefs hired, the better the ingredients) plus the
  chef's speciality in its category (0 to 3, the affinity the kitchen's skills
  use, by the chef's type).
- One dish in three is a bluff (one in two once the rival is on its last
  whisk): a pair that's one of the kitchen's real bad recipes at its tier, its
  power shown as 3 or 4 more. The rival gives it away with a look over its
  shoulders and a low grumble where a real dish has a chime.
- You answer from a hand of five, each card served replaced, one of two
  ways. × serves a card, which wins the turn if it's stronger than the dish
  ("TASTE THIS!") and loses it if not ("NO GOOD!"); one that makes an Attack
  or Defense meal with either ingredient has +3 ("ORDER UP!" when it wins).
  □ calls the dish out ("NYA-BJECTION!"): a bluff costs the rival the whisk
  and you no card, a real recipe costs you two ("HOLD IT!"). At one, objecting
  to every dish no card beats won as often as knowing the recipes.
- Cards show the power they'd have against the dish on the stove, in yellow for
  a meal pair and white for the rest. Whether that beats the dish, whose power
  is in the rival's line, is yours to see: nothing marks a card that can't,
  nor a bluff but the rival.
- Your chef earns experience, 50 for a win and 20 for a loss (a meal gives
  each chef who cooked it 10), with the kitchen's own XP routine, so level-ups
  count as they do after a meal.
- One win in eight, the winning chef looks for something in its dish ("WHAT'S
  THIS?"): a monster's part, sent to the Item Box. The monster is a large one
  from one of your last five hunts (those Hunt Statistics keeps, cleared or
  not), at that quest's rank; the part is one of its four rarest, each as
  likely. It fills in rather than farms: a part the box already holds 2 of
  isn't found, though another recent hunt's may be in its place, so fewer wins
  than one in eight find one as the box fills. A win uses up the hunts so far,
  whether it finds a part or not (`cook_off_hunt` in the save data, void if
  the hunts' numbers have started again below it), so sleeping for another
  cook-off, or loading a save made since, earns experience but no part until
  the next hunt. A loss finds nothing and uses up no hunts, nor does a win
  find any with no such hunt (no hunts kept, only quests that lend their gear,
  as the Arena's and the Training School's) or no room in the box.

### What's this?

The parts are in `blob/chef-duel-data.h`, written by
`scripts/chef-duel-data.ts` from the game data: for each large monster and
rank (low, high, G), its parts dropped by at most four large species, never
gathered, sold or made by combining, nor an Account Item (Carapaceon Brains,
Piscine Liver: the Guild's, for Pokke Points), at the best chance its tables at that
rank give them: its four rarest, rarest first. A rank with none borrows the
nearest one's (high, then G, for low; G, then low, for high; high, then low,
for G), and the Village's 1–2★ tables stand in for low rank where a monster
has no low rank ones. Each distinct list is kept once (`duel_find_rows`). A
hunt's rank is the one its record keeps, from the quest file's rank byte as
the quest ended (`HUNT_RANK`, [Hunt statistics](hunt-stats.md)), so any quest
has one, Server Quests too; hunts kept by older versions have none and find
nothing. A quest cleared by driving its monster off (an elder dragon's, a siege)
counts as a hunt of it.

The hunts come from `blob/hunt-log.c` (`rf_hunts_recent`), so without Hunt
Statistics (`quests.huntStats`) no part is found. The box calls are Send All's
(`can_store`, `add_to_box`, `item_seen`), with Combine's count (`count`,
which the 2-of-a-part limit needs) and the item names' text group; a disc where
any can't be found (all are found or none) has the cook-off without parts. The
duel test (`duelTest`) looks for a part on every win, in used hunts too.

## The stage

The rival is a name the kitchen doesn't use and a random type, played by
another of your chefs. The two stand on the stove's top, before its pots,
yours on the left, facing each other and turned to the camera, the hunter
behind it between them, facing them with their arms folded. The other chefs and the
Comrades wait out of shot, behind the camera. The camera looks straight at the
stove, cuts to each chef's close-up for its lines and looks down from above
while you pick, the hand clear of the chefs. Everyone is put back afterwards
where they were, doing what they were.

The lines type out in a box across the bottom, the speaker named in its top right corner,
with a plate for each chef at the top (its name and whisks, the one dropped
blinking as it falls). The rival's line for its dish has the two ingredients,
each after its category's icon, then the dish's power in larger figures, and
stays in the box while you pick. The box draws those from two codes of its own,
`~I` with the category's number and `~P00`, which the typing treats as it does
the game's. × shows the whole
line, then moves on; two presses in quick succession (within 15 frames) skip
straight past it. A press left over from the lines doesn't serve a card: the
pick takes none for its first 6 hook calls. The boxes are the game's
frames (`window()`'s style, `+0xB` of its rect; 5 and up draw nothing).

Each card is an ingredient's icon in a frying pan, the chosen one raised and
outlined in gold. The pan is drawn on a 17 by 16 grid in `scripts/duel-pan.ts`,
which writes `blob/duel-pan.h`: the rectangles of one colour that make it up,
for the HUD's fills, each of the grid's pixels 4 of the screen's. The outline is
the pan's ink grown by 3.

The shouts have no frame: huge red letters, each a little higher than the one
before so the word leans, over a black drop shadow, slammed in with a flash
and a shake. Each letter is a frameless window of its own, the letters drawn
at the rect's glyph size. [Light sensitivity
mode](start-menu.md#light-sensitivity-mode) leaves out the flash. While a chef is down to its last whisk the screen's
edges darken further and the lines' blips come twice as fast.

The pad is kept from the game from the Cook-off row on: while the chef list is
up and the board closes, the game gets no buttons and the stick is held at its
centre, so the hunter stays put and nothing else can open (backing out of the
list keeps the buttons from it until they're let go). Once a chef is picked the
screen fades to black while the board closes and the town comes back; the
cook-off starts as soon as no message or menu is up (4 hook calls of calm) and
fades in from black. A load (the hunter leaving) ends it.

The winner hops on the counter, a happy meow at each of its first three
take-offs, as confetti in six colours falls over the screen, each piece's
place worked out from its number and the time, and sparkles pop around it.

The music is the kitchen's cooking track, the one the chefs cook a meal to:
its first two bars, looped (0.167 to 3.599 seconds, eight beats at about 140 a
minute), before it builds to its end.

For testing, `duelTest` (see `src/mods.ts`) opens the row without the urgent
quest, and `"kitchen"` starts a cook-off as you enter the kitchen.

## What it uses of the game

The addresses are EU (US, JP and FUC have the same code
elsewhere, which the finder takes from Hall meals', the welcome window's,
the chef bubbles' and the merchant's finders):

- The Kitchen Board (`lobby_task`): its object's `+0` state (2 closes it),
  `+1` whether a row is open, `+2` step and `+5` row. Its list update moves
  the cursor with `nav(menus, row, 6)` (EU 0x09A688E0); × jumps through a
  table of six rows, and a row past them buzzes with `sound(menus, 7)` (EU
  0x09A688C8). The list draw (EU 0x09A6BA38) takes its row count from a
  template (`+0xA`), its row IDs from a table (EU 0x09B05502, the title's ID
  before it and a free slot after), greys BBQ Service and BBQ Pickup with
  bits 8 and 0x10, and prints each row with the plain print, which reads no
  `~C` codes (colour 10 is grey). The help is `help(board, row, 0)` (EU
  0x09A6BBC8), its text by row from a table. The patch makes the template
  seven rows and puts the title's ID in the table before BBQ Service, moving
  the two after it along and the greying bits with them; the blob shows its
  cursor row as the board's row 6, names it, greys it when locked, gives its
  help, and opens the cook-off at the buzz.
  The routines: `nav` EU 0x09A7BE60, `sound` 0x09A7BA50, the lobby's text getter
  0x09A7B790, and in the EBOOT `box(hud, rect, title, row, 0xff, 0)` 0x0882F580
  and the plain print 0x088915B0. The list's template is at 0x09B03180.
- The story: `story(town, 3)`, as [Merchant sells more gear](smithy.md#merchant-sells-more-gear)
  finds it, is the Village's 3★ urgent quest cleared.
- The chefs' actors: the chefs' check (see
  [Chef present bubbles](village.md#chef-present-bubbles)) gets one; the town's actors
  are linked through `+0x1C4` and `+0x1C8`. Person 28 is a chef (`+0x1E6` its
  save record), 32 a Comrade. Writing an actor's position (`+0x40`, `+0x200`,
  `+0x210`) and facing (`+0x1F4`, 0 faces +z, towards the camera, 0x4000 +x)
  each frame holds it in place; a Comrade's height snaps to the floor under
  it, so only chefs stand on the stove. The stove's top is 90 up; the chefs
  stand at x 4910 and 5090, z 4960, before its pots. The hunter stands at
  x 5000, z 4850.
- The red marker over whoever the hunter can talk to: the town picks the
  nearest person within 250 in the kitchen and 60° of the hunter's facing (EU
  0x09A79BC8, hunter `+0x2F4`), passing over one whose `+0x482` is 1. Their
  own update clears that byte each frame and then makes the chefs' check, so
  the blob sets it there.
- The chefs' motions: a town Felyne has one motion track (`+0x1A2`), not a
  body in halves, and plays a motion only when its own call is made, the
  vtable's `+0x28`, `play(actor, motion, 0, -1)` with the blend in frames as
  a float in `$f12` (EU 0x09ABDA18; `+0x24` is the same with no blend). Its
  motion at `+0x324` is what it last played: writing one there, as the
  hunter's call does, changes nothing but its props.
- The loops: no motion here ends in the pose it starts in, and at its end the
  chef's own script plays it again, a jump. The track (`+0x80`) has its frame at
  `+0x90` and its length at `+0x9C`, floats. Within 4 frames of the end the blob
  plays it again, or the stand, with a blend of 16 frames; the hunter's motion 660
  likewise. For the fall it stops the Felyne there instead, so it stays down:
  the town writes the track's speed (`+0x94`) each frame as 2 frames times the
  Felyne's own rate, a float at `+0x488`, which the blob sets to 0.
- The chefs' motions by moment are `motions[]` in `blob/chef-duel.c`, their
  records in the Felynes' pack plus 1000: 1001 the stand, 1087 the rival's entrance (arms
  folded), 1091 your chef's answer (a leap, a paw in the air), 1052 a dish
  served, 1004 a bluff (a look over each shoulder, used for nothing else),
  1075 a card that beats the dish, 1082 Nya-bjection! (an arm pointed and
  held), 1083 caught (paws to its head), 1045 a dish unbeaten, 1031 a whisk
  dropped (it reels and falls flat) and 1093 the winner. A motion lasts while
  its line is up, 1.7 seconds at least and 10 at most, then the chef stands.
  Never 1019 or 1020 (a pumpkin, which freezes the game) nor 1086 (crashes
  PPSSPP); 1018, 1068, 1077, 1078 and 1089 carry a prop, 1014 runs on all
  fours and 1098 runs off the stove.
- The hunter's pose: their town action (`+0x298` category, `+0x299`
  sub-action, `+0x1D5` step, which lobby_task's `set()` writes) plays its own
  motion every frame, so a motion written over it lasts a frame. Sub-action 8
  at step 1 waits on its motion and leaves it be: the blob holds the hunter
  there and plays motion 660, arms folded, and puts sub-action 0 back
  afterwards. Theirs is the motion call (EU 0x088D5C34) that writes the lower
  body's motion to `+0x324` and the upper's, the lower's + 100, to `+0x326`,
  and clears bits 0x180 of `+0x614` for the update to load them.
- The camera: the camera update (EU 0x08812BD0) eases the view's eye and
  target (renderer `+0xB40`, `+0xB50`) towards the camera's (`+0x20`,
  `+0x30`), then calls `look(renderer)` (EU 0x08815384) from its one call
  (EU 0x08812D98), which builds the view from the eased pair and only the up
  vector from the camera's own. The blob writes both pairs before that call,
  so a shot is a cut.
- The HUD: the town HUD's layer-11 draw, as the
  [welcome window](start-menu.md#welcome-window) finds it, runs the cook-off and draws it
  on top (layer 14, the printer's 5). Hidden meanwhile: the hunters' name
  plates (`names`, see [Hall meals](village.md#hall-meals)) and the names over the
  chefs' and Comrades' heads, `labels(hud)` (EU 0x088392F4, called once, EU
  0x0883464C), which reads the save's chefs, lifts each name 110 up and
  colours it by level with an outlined print (EU 0x0889198C). The speech
  bubbles over chefs and Comrades (`+0x484`, see
  [Chef present bubbles](village.md#chef-present-bubbles)) are cleared, and the
  chefs' check asking for one (third argument 1) is skipped until the
  cook-off ends; the game asks again after. The cook-off's hook is
  registered before the bubbles', so it answers that check first.
- The icons: the HUD's texture filter is `filter(hud, linear)` (EU
  0x08832B98), which queues GE command 0xC6 on the HUD's layer, nearest for 0
  and linear for 1. A window leaves it linear, which blurs a 16-pixel icon on
  an emulator drawing at a higher resolution, so each icon is drawn after
  `filter(hud, 0)`.
- The music: an object (EU `*0x08A62D8C`) with two channels, 0 the town's
  and 1 the kitchen's own. Ordering a meal (`lobby_task`) fades channel 0
  out (`fade(music, 0, 8)`, EU 0x08882B58) and pauses it
  (`pause(music, 0, 1)`, EU 0x08882F04), plays the menu's track (EU 0x19ED)
  on channel 1, then the cooking track as the chefs cook (EU 0x19F4, JP and
  FUC 0x19C0; another when no chef is in, which a cook-off never is). After
  the meal it unpauses channel 0 and brings it back up (`back(music, 0, 8)`,
  EU 0x08882BB8). The duel does the same, playing the track with
  `play(music, 1, track, 0x7f)` (EU 0x08882E24, at the music's own
  volume). The kitchen's tracks are in memory while the hunter is in it:
  `play()` (EU 0x08882D9C) finds a track's file in a table in another
  object (EU `*0x08A62D94`, from `+0x30`, 21 entries of
  `{file, size, size, id}`) and sets it on the channel's ATRAC3 player. The
  player loops a file with a loop (a `smpl` chunk, as the kitchen's other
  tracks have). The cooking track (`sound/stream/others/SD_KAIKO.at3`, the
  same file on all four discs) has none: a 7-second piece that builds and
  ends, as long as the meal's scene. For the cook-off the blob gives it one
  in place: the header is 0x4C bytes and a `smpl` chunk with a loop doesn't
  fit, so it writes the header over the first frame (0x180 bytes, the
  encoder's delay), the `smpl` chunk running to the data's new start, the
  `fact` chunk's length a frame shorter. It puts the 0x1CC bytes back after,
  if they're still its own. Should the loop not take, the duel plays the
  track again whenever `playing(music, 1)` (EU 0x08882F64) says it's over.
- The voices: sound banks (`sound/se/*.phd`, `.bd`, `.tsb` in DATA.BIN; the
  `.bd` is PSP ADPCM, `Vagi` in the `.phd` lists its samples, 20 bytes each:
  offset, size, 0, rate, 0) are loaded into numbered slots per place; in the
  kitchen slot 3 is `snd_ailuk`, the Felyne Kitchen's (EU, the slots' table
  at 0x08B59918, 20 bytes each). The menu's sound (`sound(object, bank, id,
…)`, EU 0x08883988) plays nothing from it; the town plays a Felyne's voice
  at the Felyne with the sound at a place, `soundAt(object, 3, id, 0, volume,
0, &actor[+0x200], 2, [sp] 0, 0, 0)` (EU 0x08883B54, 0x1CC after the
  menu's on every disc). The winner's meow is its 22, the rival's grumble its 2.
- The tables (chef names, ingredients, each chef type's speciality, the
  meals, good and bad) are the site's data, in `blob/chef-duel-data.h`, which
  `scripts/chef-duel-data.ts` writes; the names are English on every disc.
