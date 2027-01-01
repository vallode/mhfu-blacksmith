# Village and Gathering Hall

## Hall meals

`hall.meals`: sitting down at the Gathering Hall's big table opens the Felyne
Kitchen's meal menu, the kitchen's own: the same ingredients (their tier by
the chefs hired, how many by the first chef's level) and the same price, so
the chefs are still worth hiring. It opens only when there's a chef, the
hunter hasn't eaten since the last quest and has the zenny; × leaves it and
the hunter stays seated. Once a meal's chosen and paid for, the hunter takes
the table's drink (as ○ does there), and a few lines show as it's drunk: the
stats the meal gave, whether a kitchen skill took effect and which chef
reached a new level. They're Whetstone's own, in English, not the kitchen's:
the hall's text doesn't hold the kitchen's, and showing it crashed the game.
The hunter keeps drinking until the last one is closed; then the table's
actions work as usual. The name plates are hidden from the menu until then, so
they don't cover it, and START, SELECT, △ and □ are held back while the menu
is up. The menu, here and in the kitchen, shows each ingredient's category as
an item's icon left of its name, as the site's kitchen page does: Raw Meat
(meat), Herb (vegetables), Speartuna (fish), Yellow Seed (bran), Armor Seed
(fruit), Cool Drink (milk) and Armorskin (drinks). Once the first ingredient
is picked, a window below the picks previews the meal's stat effects
against the highlighted second ingredient and, once chosen, the pair, and
[the chefs dream](#what-the-chefs-dream-of) of what they might cook. It's
blob code (`blob/hall-meals.c`) on the START menu's hook, so it goes in with
the START menu entry.

What it found (EU, US and JP (FUC), the same code at other addresses;
`src/patches/hall-meals.ts` has the details):

- The kitchen is an object in `game_sub.ovl` (EU `*0x09CFB898`), there in
  every town area, the hall too. lobby_task's kitchen calls `open(k)` (EU
  0x09C1CAF0), which starts the menu with the tier at `k+0x80` (chefs less
  one), then `run(k)` (EU 0x09C1CB38) every frame: it reads the buttons,
  draws the menu and pays, and gives 1 once a meal's chosen, -1 when the
  menu is left. Before it, `chefs(k)` and `price(k, chefs)` against the save's zenny.
- After the choice: `server(k)` picks the chef who serves, `rolls(k)` and
  `mark(k)` roll and mark the chefs' kitchen skills, `meal(k, player)`
  finds the meal the ingredients make (`k+0xD0`); `finish(k)` makes five
  calls: the meal's message, `effects(k)` (the meal's stats into the save
  at `+0x69938`, which the next quest takes), `skills(k)` (the kitchen
  skills, a byte a chef at `+0x69942`), the skills' messages, and the chefs'
  part (`xp(k, chef, 10)` for each who cooked, `+5` mood, the count of
  meals by how many cooked, and the level-ups' messages); `eaten(k)`
  sets the save's eaten flag (`+0x69936`, cleared by a quest); `unmark(k)`
  clears the marks.
- At the table the hunter's town action (category `+0x298`, sub-action
  `+0x299`, step `+0x1D5`) is 0/15 sitting down and 0/16 seated; the
  actions' switch in `lobby_task` calls `seated(hunter, sub)` (EU
  0x09AABFA8) for both, and at step 2 it reads the buttons: ○ drinks
  (`set(hunter, 0, 18)`), 0x8000 stands up, the rest are gestures. The
  message box's open byte is the HUD's (`*0x089CBBEC`) `+0x10F8`.
- The drink (EU 0x09AAC358, the switch's case for 18) plays motion 611 with
  `play(hunter, 611, 6, 0)` (EU 0x088D5C74) and, once the hunter's motion
  flags (`+0xBC`) have bit 0 clear, plays the seated motion and sets 16.
- The town HUD (EU 0x088351F0) draws every hunter's name plate (the name
  and its shadow, through the HUD's printer) with `names(hud, 0)` (EU
  0x08835470), from one call for each of its modes. Found by tracing the
  printer's calls in PPSSPP while the name showed.
- `run(k)` draws the menu: the list with `box(hud, list, title, cursor,
0xFF, 1)` (EU 0x0882F580; the list's rect EU 0x09CCFF38 has no names),
  then each row's name with the HUD printer at the rect's text x (`+0xC`),
  its text y (`+0xE`) plus the row times its line height (`+0x10`); then
  the two picks' windows, `window(hud, rect, title, 0xFF)` (EU 0x0882FC50,
  rects EU 0x09CCFF60 and 0x09CCFF74), each pick's name a line below the
  title, at the same text x. The rows are the ingredients `k+0x8C` (s32 ×
  16, eight a page, the page `k+0x7C`), as many as the first chef's level
  offers (s8 by level, 1-based, EU 0x09CCFA1F; that level is the save's
  `+0x696FF`); the picks `k+0x74` and `k+0x78` (-1 for none) and the list's
  cursor `k+0x84`. An ingredient's category is `categories[tier * 16 +
ingredient]` (EU `0x09CCF9D0`, the table `meal(k)` reads), and the meals
  table sits `0x60` bytes after it (EU `0x09CCFA30`: 5 tiers of 28 six-byte
  entries `{ u8 stat1, s8 value1, u8 stat2, s8 value2, u16 taste }`).

Hook 8 takes the switch's calls to `seated` and the drink, and the HUD's
four calls of the name plates, and `run(k)`'s calls of the list's box and the picks'
windows. There the blob
makes the game's call, draws the icons with `item_icon` and moves the
rect's text x 18 pixels right for the names the game prints next (back
first, for the box and the windows' titles); a window with no pick keeps
its dashes in line with its title. The picks' windows are moved to `x=2, w=146`
(the game's are at 146, 160 wide). After the second pick's window, once the first
ingredient is picked, it draws a Meal Effect window under them (`x=2, y=136, w=146,
h=64`, aligned with the list's bottom; 88 high at the hall's table) with
the meal's stat effects from the live meals table (positive in green,
negative in soft red, or "No effect" in grey) for the chosen pair or the
first pick with the highlighted ingredient. The blob runs the menu in place of step 2's
buttons and starts the drink; at its first frame of step 1 it finishes the
meal, with `finish(k)`'s parts but the messages (`effects`, `skills`, the
chefs' XP and mood: the hall's text isn't the kitchen's, and showing the
kitchen's crashed the game) and says its own lines with the message box's
call; and while a message is up it plays motion 611 again each time it
ends, in place of the drink's return to the seat. The name plates are
skipped from the menu until the table's buttons are back. The drink waits
20 frames after each message closes, for the next one. If the hunter's
action leaves the table (0/15 to 0/18) some other way, the blob lets go: a
meal already paid for still takes hold, and the name plates come back.

### What the chefs dream of

With a pair to go by, each hired chef shows what it makes of it, in a bubble
(over its hat in the kitchen): a hint of who might bring a kitchen skill and of
what kind, with no odds and no words (`blob/meal-dreams.c`).

- **Keen** (affinity 2 or more, a base chance of 15% and up): a dream of a kind
  of skill, and a leap as the pair wins the chef over. The six kinds are a great
  sword (attacks and bombs), a plate (defense and guarding), leggings
  (stamina, climbing and jumping), a pickaxe (gathering and carving), a Book of
  Combos (combining and cooking) and a coin (rewards and luck).
- **Lukewarm** (affinity 1): "...".
- **Not at all** (affinity 0, which never triggers): asleep.

A dream is the kind of one of the chef's skills, picked from all of them alike:
another may come, or none. It's picked by a count of meals kept in the save
(`meal_turn`), so it changes with a meal and not by opening the menu again or
loading the save. The chef's level raises its chance and shows nowhere. With
the Head Chef perk, whose chefs never fail, all of them dream.

The picks' and the effects' windows are at the left edge, so the kitchen's chefs
on the counter show; they stand a little closer together, clear of the list.
The hall's table has the same layout but no chefs: the bubbles are a row under
the meal's effects, in the order the chefs were hired.

What it found (EU):

- `rolls(k)` (0x09C1DBA0) reads each chef's tastes from 0x09CCF418: 32 types
  (the record's `+6`) of 8 s8, the affinity (0 to 3) for each category. The
  pair's affinity is their sum, one of them alone when both are the same.
- With the menu open a chef's actor (person `+0x480` 28, its record's index at
  `+0x1E6`) is in action 150 at x 4900 + 65 for each before it, y 90, z 4940,
  in motion 1001. Their check, which Chef present bubbles hooks too, gives the
  actors.
- Motion 1091 is two leaps in 214 frames; the blob ends it after one.

## Hall equipment

`hall.equipment`: the Gathering Hall's Item Box opens as the house's does,
with Change Equipment, so weapon and armor can be changed in the hall. The
rest comes with it: the camera turns to the hunter, the window beside the
list, and START hiding the menu. The farm's Item Box stays as it is. With
Whetstone's [online play](multiplayer.md#online-play) the hall can be
online, and it works there too: unlike FUComplete's own hall box, it doesn't
check. It's blob code (`blob/hall-equipment.c`) on one
call in `lobby_task`.

What it found (`lobby_task.ovl`, EU, US, JP and FUC, the same code at other
addresses; `src/patches/hall-equipment.ts` has the details):

- Opening an interaction point switches on its type (`+2` of the point at
  the hunter's `+0x554`, EU 0x09AAD950): 6 is the house's Item Box, 7 one
  without Change Equipment, the farm's and the Gathering Hall's.
- Both cases call `init(menu, farm)` (EU 0x09ADC998) on the town's menu
  object and set the town's state, 0x17 for the house's box and 0x19 for
  the other; each waits a frame and runs the same menu task. `farm`, kept at
  the menu's `+0x34`, is all that differs: it refuses Change Equipment
  (row 3) with a sound, has the list take the farm's row names, and leaves out the camera and
  screen effect on opening and closing, the window beside the list and
  START hiding the menu. Change Equipment's own code doesn't read it.
- The hunter's stage is its u16 `+0x29A`: 0x55 the Gathering Hall, 0x2E
  Pokke Farm (see [Harvest all](items.md#harvest-all)).

Hook 8 takes the type 7 case's `init` call: in the hall (the local hunter's
stage, from the interaction prompt's `hunter(*players, save[0x28])`) the
blob makes it with `farm` 0; elsewhere it's the game's call. The case keeps
the game's words, and the state 0x19. Seen in PPSSPP on the EU disc, from a
savestate in the hall, with the first version (the same `farm` and state):
the box opened as the house's, Change Equipment swapped the weapon (the save
and the hunter object both took the new one) and the menu closed back to the
hall.

That first version rewrote the case's words on the disc. FUComplete's
loader writes its own jumps over those words each time `lobby_task` loads,
when its "Full chest guildhall (offline)" is on (FUComplete/Patch,
`modloader/fileops.asm` and `mods/guildhall.asm`): `j` to its check over the
case's first word, which it moves into the delay slot, the fourth word
cleared, and `j` to its state over the fifth, the sixth cleared. Its check
sets `farm` and jumps back to the `init` call, and its state jumps on to the
seventh word. Over the rewritten case those jumps skipped `init`, so the town
ran the box's menu without it and the game jumped to 0 (the farm's and the
hall's boxes, on a FUComplete disc with that option). With the hook, either
way the box opens, and in the hall both pass `farm` 0.

### Online: a change reaches the records

The game never expects equipment to change in an online hall, so a change
there (Change Equipment, or the [Hall smithy](#hall-smithy) improving what's
worn) reached only the save and the town's hunter. A hunter's record in the
players table (`+0x10` to `+0x8B`) is sent when they join a hall and kept
in the net manager's member lists (`*0x09A0B544` `+0x57C`, `+0x89C`,
`+0xBC0`, 0xC8 a member, the record's `+0x10` on at the member's `+0x20`),
and a quest builds every hunter, the local one too, from those lists. So the
quest's hunter got the old weapon's class with the new one's model: a player
who changed from a Long Sword to a Heavy Bowgun had the spirit gauge and a
sharpness bar on a bowgun, and the others' games kept the Long Sword.

The record's equipment, `+0x2C` to `+0x77` (a word, then the weapon and the
five armour pieces, 12 bytes each), is the save character's `+0x1C` to
`+0x67` byte for byte, as the game's fill of record 0 copies it (EU
0x08852A60). With [online play](multiplayer.md#online-play) on, each frame
in an online hall the blob puts the save's into the local hunter's record
and that hunter's members (found by the record's hunter ID, `+0x81`, 8
bytes), and says a change on the online features' [shared socket](online-hall.md#the-features-shared-socket) (port
20109, beside the game's):
broadcast, `HEQ1`, the hunter ID and the 0x4C bytes, five frames in a row
and then every half second until every hunter in the hall has answered for
it. A change is any of the record, the members or the net manager's copy of the
record the hunter joined with (`+0x38`, the record's `+0x10` on, which the
game puts over the local hunter's member when a join's member list arrives,
EU 0x0889A444) holding other equipment than the save. The record alone can't
tell: the town's rebuild of the hunter ends with the game's fill of record 0,
and with [Quick equipment change](items.md#quick-equipment-change) that is done by the time the blob
sees the save's change. Going by the record, a change made in the menu was
never put into the members or said, so a hunter who swapped a hammer for a
bow left on the quest with the bow's model and the hammer's moves.

The game takes the whole member list only as it joins (the lobby's and
the arcade's joins call EU 0x08899BB0), so a hunter who leaves the hall and
comes back gets everyone's again. Nothing is asked of the others: it's a copy
of the members the network session knows by then (EU 0x09A1FE98, four of 0xC8
bytes), about 3 seconds after joining, or, with
[faster hall entry](hall-entry.md), as the hunter walks in and again once the
others have answered. From then on only a hunter who joins
later is added (EU 0x0889C914). With the connection stalled then,
the session knew only the hunter themselves, and the hall looked empty until
they left and came back, though the session had everyone once the connection
was back. So the blob gives the game's add any member the session has had for
60 frames that the list hasn't, while no request of the net manager's is under
way (`+0x12C0`). `hunt party slow-join` stalls a joining hunter's connection to
test it. That list has their equipment as it is, not
as they joined: once a second each game sends the record in its own member
again (EU 0x0889D6EC), which the blob keeps up to date. Seen with two EU
consoles: old equipment written into the other's lists was put right within
two seconds.

A hunter hearing a change checks it's the game's
(each piece absent, or present with its part's box type, armour 0 to 4 by
part, 5 a Blademaster's weapon, 6 a Gunner's, and an ID inside its table,
the largest in `data/` plus one), writes it into that hunter's members and
record and has the hall respawn them with the lobby's spawn request (the
Wardrobe's), so their new weapon and armour are drawn. In a quest only the
members take it. While there is no local hunter it isn't taken or answered,
so it's said again: that is the hunter's own respawn in the hall, but also a
quest's load (about 1.3 seconds). The same goes for a change of a hunter who
is being spawned, as the spawn loads what their record has. Once a member of
theirs holds it, the hunter answers the sender alone: `HEQA`, its own hunter
ID and the equipment it took, the same size as a change.

The answers make the sync heal itself. The changer keeps a hunter ID per
record that answered for the equipment as it is now, cleared at each change.
While a record in the hall has a hunter ID that hasn't answered, the change
is said again every half second, so a lost change, or a lost answer, is said
again, and a hunter who joins is told. A change made and departed on before
anyone answered still goes to that quest with the old equipment (a quest
takes no changes), but it's said again once the changer is back in the hall,
before the next. A disc from before the answers (2026.12.13 to 2026.12.18.2)
takes the change but never answers, so it's told every half second for as
long as both are in the hall; it takes the same equipment again without a
respawn. One from before 2026.12.13 has no sync at all.

A quest doesn't load the weapon's model again: it keeps the file the hall
loaded to draw the hunter, and takes the weapon's class from the record it
filled from its member list (the net manager's `+0xBC0`, made from the hall's
as the quest departs). When they differ in the number of parts the game
crashes: dual blades (class 6) draw a second object at the hunter's `+0x1094`,
which a hammer's or great sword's file doesn't have (EU 0x09A96358, FUC
0x09A91590 on; both seen by putting dual blades in the record of a hunter the
village drew with either).

The lists alone can't keep them the same. A change heard waits for its
respawn, which the quest may come before, and before 2026.12.23 a disc could
say a change its own members didn't have, and its game sends that old member
every second, over what the packet put there. So the blob keeps the equipment
each hunter's model was loaded with: their record, unless a respawn of theirs
waits, or the spawn request's once it loads (the queue's `+0x420` past 0).
Then, as the hall closes, hook 8 takes the call that puts the hunters' models
into the quest's order (EU 0x09A787A8, calling 0x09A79338 with the town's
object). It finds each member's model by comparing the member's MAC with the
town's (`+0x50`, 8 bytes a hunter), and the blob does the same: each other
hunter's member in the quest's list whose weapon or armour is of another kind
than their model's takes the piece their model was loaded with. The quest has
them in what they were last seen wearing. The new equipment is drawn back in
the hall.

The local hunter's member takes the save's equipment there. Their model is
always the save's by then: the hall closes only once its rebuild queue is empty
(EU 0x09A78600 to 0x09A78630). Nor does putting a change into the own record and
members wait for the shared socket, as it did up to 2026.12.24.3; only the
telling does. With no socket, a hunter who changed weapons in the hall left on
the quest with the new weapon's model and the old one's moves, in their own game
too: a Great Sword held as a Sword & Shield. `hunt party bad-link` takes one
hunter's socket away, and has the host never hear another's change.

Members are told apart by their MAC (the member's `+0`, the packet's
sender) as well as the hunter ID, which two players share when they play
copies of one save.

Seen on EU with two headless instances on a local server, Hall 01: the
second instance's weapon changed from a Blademaster's to a gun (save only, as
Change Equipment writes it); its own record and members took it, the first
instance's record, members and respawned hunter took it, and in the posted
G quest both games built it with the gun (no sharpness bar, a bowgun's
icon in the party list). Again with both instances on one save (one
hunter ID): each game changed only the changer's members and record, told
apart by MAC (the packet's sender is the member's `+0`), and respawned them
with the gun.

The answers, seen on EU with two headless instances on a local server that
could drop either kind of packet, both on one save, in Hall 01: joining, each
said its equipment once and was answered. A change (written to the save) went
out five frames in a row, each answered, then nothing. With the changes
dropped it was said every half second until they got through, then once
answered nothing more; with only the answers dropped the same, the other
game's record taking the change at once. Both held 30 frames a second.

The same run showed that the game itself carries a hunter's member to the
others in the hall: with every change and answer dropped, the other game's
members took the new weapon within half a second, from the changer's own
member, while its record (what it draws) kept the old. So for the quest
what matters most is the changer's own disc putting the change into its own
members; the packets carry it to the record and the hunter drawn in the
hall.

### Online: the rebuild keeps the others' models

A change to the local hunter's look in town (Change Equipment, [Hide
helmet](hunter.md#hide-helmet), the [Wardrobe](items.md#wardrobe)) asks the
town's rebuild queue (`lobby_task`, `*0x09B23690`) for a rebuild, and Change
Equipment's cursor for preloads of the piece under it. The queue was written
for the house, where the hunter is alone, and in an online hall it broke the
second hunter's model: changing weapon next to another hunter froze PPSSPP
(the display list never finished) or crashed it at address 0 (FUComplete,
Windows, "Bad Execution Address", PC in the hunter's draw calling its weapon
object's 0 entry).

What it found (EU addresses; `src/patches/hall-rebuild.ts`):

- The hunters' files are in the resource manager's slots (`*0x08A62C5C`,
  tables from `+0x80000`: the pool and buffer size `+0xA8`, 8 bytes a slot;
  the buffer `+0x258`; the file's size `+0x318`; its state `+0x3D8`, 3
  loaded; its file `+0x408`), eight a group (legs, face, head, chest, arms,
  waist, weapon, its motions) and a group a unit: the spawn of unit n loads
  group n. The lobby gives groups 0 to 3 buffers; 4 and 5 have none.
- The rebuild (request 3) loads the new files into group 1, swaps groups 0
  and 1 (`swap(res, 0, 1, 1)`, EU 0x09A7E064, copying the buffers' contents)
  and frees group 1 (`free(units, 1)`, which also clears the unit manager's
  `+0x28`). Requests 4 and 5 load a piece into group 1 too. In the house
  group 1 is spare; in an online hall it's the second hunter's.
- The queue runs only its first request, from `frame(queue)` (EU
  0x09A7C8C8), called by the town's frame and the hall's (EU 0x09A78604,
  0x09A6C198); 1 is a hunter's spawn, 2 their leaving.

Seen live on FUC with two headless instances on a local server: after one
change of weapon by the hunter in unit 0, with the other close by, group 1's
slots were all free (state 0, file 0xFFFF) while unit 1 still drew from
them, and the instance froze. With the other hunter far away it went on
until they came near. Alone in an online hall it never froze.

With online play the blob (`blob/hall-rebuild.c`, on the frame's calls of
hook 8) runs requests 3, 4 and 5, while unit 1 has a hunter, with group 1's
slot entries exchanged for those of a spare group, and exchanged back after.
The models point at the buffers, which stay where they are, so the hunter in
unit 1 keeps theirs. As only the first request runs, nobody spawns into or
leaves a group while a request of the rebuild's is under way, so each of its
frames finds the same spare group.

The spare group is the last group whose unit is empty and whose slots have
buffers: 3, then 2 (or 5 and 4, in a build that gives them buffers, as
[Six hunters in a hall room](multiplayer.md#six-hunters-in-a-hall-room)
does). With four hunters there's none, and group 4 is given a group's
buffers for the request (0x29000 bytes, cut as group 0's slots are) from the
heap the pool itself comes from: setPool (EU 0x08866AA4) takes the pool with
`alloc(heap, 2, size)` (EU 0x08898694, heap `*0x09A0B540`, the load arena)
the first time the town loads, and keeps it, in quests too. The heap keeps
a record of each block, its tag, address and size (`+0x83C030`, 12 bytes,
0x200 of them; the size is the one asked for), and frees and finds blocks by
their tag (EU 0x08898748 and 0x08898898, right after the allocator). The
blob's block has a tag of its own, 0x7266 (the game's are 1 to 0x19), and is
freed on the queue's first frame with no rebuild or preload, unless a file
is still loading into it (state 1 or 2), or on a quest's load; group 4's
slots are left without buffers again. So a preload's files don't stay for
the rebuild, which loads them again. A block the heap no longer holds is
forgotten, and group 4 cleared, and should the town's slot setup clear group
4 while the block is held, it is cut again. Should the heap have no room,
or a fifth hunter have group 4, the call is the game's.

Group 4 used to be part of the pool for good (0x29000 bytes more, from the
first town on, quests included). That comes out of the same arena as the town's own model files
(`load(table, entry, file, size)`, FUC 0x088E0EC0, takes a block there for
the entries below 0x15 and goes on with 0 when there's no room), and the
town builds a model's bones from its file without checking it. A player's
FUC disc crashed entering the Gathering Hall online in that build (PC
0x09AD6918, a read of 0xCE4: the bone build, FUC 0x09AD6778, called from
0x09AD64E8 for the town model table's entry 0x14), as a file at 0 would.

Seen on FUC with headless instances on a local server, the others beside the
box: with two hunters, eight changes of weapon in a row; with four, seven.
Every game went on at 30 fps and drew every hunter, the others' slots kept
their files, group 4 had its buffers and was freed after each rebuild, and
the changer's group 0 took the new weapon. That was with group 4 part of
the pool: groups 3 and 2 as spare and the block taken and freed for a
request have been run only on the CPU in the tests.

## Hall smithy

`hall.smithy`: the crate at the front of the Gathering Hall (towards the
camera, by the big table) opens the village smithy's own menu, Weaponcraft,
Armorcraft and Decorations, so a hunter crafts and improves weapons and armor
and attaches decorations in the hall (`blob/hall-smithy.c`,
`src/patches/hall-smithy.ts`). The smithy's task runs as it does in the
village, without its NPC: the NPC talk's begin, its greeting and farewell
(messages the hall has no text for) are skipped, so the start is silent, and
the cursor makes the Item Box menu's sound (9) instead of the NPC menus'. The
crate's button prompt reads as the Item Box's, since its point is a box.
× goes back to the hall. The hall's Item Box, at
the back (`hall.equipment`), is as it was. It's a blob feature on calls of
hook 8 with no change to the game's files, so it goes in and out with the
START menu entry.

What it found (`lobby_task.ovl`, EU, US, JP and FUC, the same code at other
addresses):

- The hunter's interaction point is found every frame by `sel(hunter)` (EU
  0x09AAF190, one call, from the hunter's update): it clears the hunter's
  point (`+0x554`), then takes the stage's first point (24 bytes each: u16
  id, u16 type, f32 x, y, z, f32 radius, ...) whose circle holds the hunter
  (position `+0x200`, `+0x204`, `+0x208`). The hall's points
  (`stage085.ovl`, `+0x490`, 8 of them) are the door (type 1), the big
  table's four seats (8), a type 9 one, an NPC (2) and the Item Box (7), at
  the back. The front crate has none, and the overlay has no room for one
  (its zero slack is 60 to 100 bytes in pieces).
- The town's frame is `tick(town)` (EU 0x09A7A578), called once from the
  main update (`lui $v0; jal tick; lw $a0, town($v0)`). It reads the town's
  state (`+0`) and runs the task for it from a chain of compares, each
  setting `$a0` in its delay slot.
- State 11 is the smithy (EU `jal 0x09AA1A18`, `$a0` = town + 0x40, its
  object). Its task state (`+0x20`) goes 0 (start: `begin`, the NPC-talk
  begin that starts the greeting, and the viewer object, allocated into the
  object's `+0x9E0C`), 1 (the greeting's message, which waits for the
  village's text and a button), 2 (running, with its screen's step at
  `+0x21`: 0 builds the first menu and runs it, 1 runs it, 2 the second
  menu), 3 (a farewell message when the first menu is left) and 4 (the
  exit). The menus' poll (EU 0x09A7EA20) reads the pad's buttons (`0x4000`
  confirms, `0x2000` cancels).
- The task's start begins the NPC's talk, `talk(town, npc)` (EU 0x09A95C08),
  which sets up the actor by its kind (`+0x480`), counts the talk in its
  `+0x483`, starts the greeting and plays sound event 12.
- The task's start reads the hunter's talk target (`+0x2F4`, an actor the
  village's NPC sets) and its `+0x480` and `+0x483`; with none it reads page
  zero and the game crashes. The hunter as its own target does (kind 0). The
  hunter's walk back from the smithy reads the target too: clearing it when
  the smithy ended crashed PPSSPP, so it stays set (the village's NPC leaves
  it set as well).
- The task's exit gives the camera back from the NPC's (a call with `$a1` 0
  on the camera object: EU 0x09A7E798, JP 0x09A79A08). In the hall no NPC
  camera was taken, so the camera's stack is empty and the camera's next
  frame reads before it: the game crashed on leaving the smithy.
- The Create screen's rotating weapon is drawn by the game's own preview
  (FUC 0x09AB0728), with its own scissor, depth and matrices. The hall's
  torch flames aren't drawn while it shows (they are behind Improve's box
  picker, which has no preview), so the shadows behind that screen look
  harsher. It's left as the game has it.
- The town's NPC sounds are `sfx(town, event)` (EU 0x09A7BA50), a switch of
  events that play sounds with `sound(object, 0, id, ...)` (EU 0x08883988):
  12 at the talk's begin (called from the smithy's start), 1 as the menus'
  cursor moves (EU 0x09A7BE60, two calls; sound 0x17, where the Item Box
  menu's is 9), choose and back (0x13 and 0x14, the Item Box menu's too).
- The smithy's screens draw in the hall: its menu labels and the equipment
  names are in the game's own text. Only the greeting and the farewell need
  the village's.

The blob hooks `sel`'s call: after the game's search, when the hunter has no
point, is the local one, is in the hall (stage 0x55) and within 260 of the
crate's place (5300, 5680, from a hunter standing by it; the big table's seats
are over 300 away), it sets the hunter's point to a box (type 7) of its own.
The game then shows the box's prompt and, on the button, runs the box's case
(`hall.equipment`'s, or the farm's): `init(menu, farm)`, the town's state 0x17
or 0x19. The blob's tick hook, ahead of the tick, sees that state with its
point and sets the town's state to 11 and the task's state to 0, with the
hunter as the talk target; each frame after it moves the task from the
greeting (1) to running and from the farewell (3) to the exit, and when the
town's state leaves 11 the smithy is done. It skips the
talk's begin and the exit's camera call while the hall's smithy runs. Its
calls of `sfx` from the cursor function (two) are the game's outside the
hall's smithy; in it they play sound 9.

## Enter house on a quest

`house.onQuest`: after taking a village quest, the hunter can still walk
into their House (and from there into the Felyne Kitchen) and back out to
Pokke Village without cancelling the quest. It's a 12-word in-place patch
of `lobby_task` (`src/patches/house-quest.ts`), with no blob code.

What it found (`lobby_task.ovl`, EU, US, JP and FUC):

- Interaction type 1 (area doors) looks up the destination entry (`+0` u16
  destination stage, `+2` bit 0 Gathering Hall online/offline flag) right
  before the main switch (EU 0x09AAD950).
- Pressing □ on a non-online door (EU 0x09AAD888) calls `isQuestAccepted`
  (EU 0x09A7BFA8) and shows "Quest under contract." (`showToast(town, 0)`)
  when a quest is contracted.
- Offline stage warps (EU 0x09A71338) only swap the stage overlay and map
  pack and update the save's stage ID; `lobby_task` stays resident and the
  contracted quest state remains intact.

The patch rewrites those 12 words so doors entering or leaving the House
(`stage == 0x42`: Village ↔ House and House ↔ Felyne Kitchen) bypass
`isQuestAccepted` and go straight to `startWarp`, while Pokke Farm,
Gathering Hall and Training School doors keep the existing check. Verified
in PPSSPP on the EU disc.

The bed is reachable with a quest taken, so a disc with this goes in with
[contract fees in saves](#contract-fees-in-saves).

## Contract fees in saves

With [Save anywhere](#save-anywhere) or
[Enter house on a quest](#enter-house-on-a-quest), a save can be made while a
quest is taken. The save doesn't keep the quest, and the game has already
taken its contract fee, so the file gets the fee back in its zenny
(`blob/contract-fee.c`, `src/patches/contract-fee.ts`). The zenny in play
doesn't change: canceling still gives the fee back, once. No setting of its
own.

What it found (EBOOT, EU addresses):

- Taking a quest keeps the fee at the save's `+0x47C` (`lobby_task` EU
  0x09A88AD0). Canceling or abandoning gives it back and zeroes it
  (`refund(save)`, EU 0x088553DC). Setting off leaves it there, so it's only
  added while the town object's `+0x12D91` says a quest is taken.
- A save file holds the save's `+0x4A0` to `+0x6ADD8`: the zenny (`+0x696F0`),
  not the fee or the quest. Two save dialogs copy that range into the file
  with `memcpy(slot, save + 0x4A0, 0x6A938)` (EU 0x088BB390 and 0x088BC46C),
  which hook 8 takes.

## Pokke Village Item Box

`village.chest`: places a full Item Box (with Change Equipment, `farm = 0`)
in Pokke Village square against the eastern wall opposite the Gathering
Hall (`(10220, -704, 9100)`, facing west), between the Village Chief stairs
and the Peddling Granny. No blob code and no `DATA.BIN` file size growth
(`src/patches/village-chest.ts`, matched across EU, US, JP and FUC).

- `stage/st139.pac` (Pokke Village) and `stage/st066.pac` (Hunter's House)
  ship with identical contents: one map pack with the village and the House
  interior, including the House Item Box as `mesh[19]` group 1 (168
  vertices, 105 triangles, texture already in the pack's `.TMH`) and the
  House's walls in `entry[5]`'s `HITS` collision sub-file.
- The Village → House and House → Village doors keep whichever pack is
  loaded: bit 3 of their `lobby_task` door entries (20-byte entries, `+0`
  destination stage, `+2` flags; EU 0x09B03F78, entries 2 and 3 on every
  disc; a stage overlay's door point names its entry at `+0x16`) skips both
  unloading the old pack (EU 0x09A71614) and loading the new one
  (EU 0x09A6D1DC). So after walking in from the village the House draws
  from `st139.pac`, and after the Gathering Hall or the Farm the village
  draws from `st066.pac`. The patch keeps the bit, so there's no load
  between them, and gives both packs the same edits, none of them to
  anything either stage draws. (Its first version moved the House's own
  chest and walls, which took them from the House once the hunter came in
  from the village, seen on FUC, 2026-12-01; until 2026-12-16 the patch
  cleared the bit instead.)
- The stage renderer (EU 0x088C7914 static list, 0x088C7CDC dynamic list)
  draws its static list from `entry[0]` and its dynamic list from
  `entry[2]`. A list entry is `[0]` type, `[1]` flags, `[2]` alpha-test
  reference, `[3]` mesh, then a pointer to the type's parameters. Type 5
  (EU 0x088C859C) draws a mesh scaled, turned about one axis and moved:
  `{u16 axes (2 = Y), f32 angle in radians at +4, position at +0x10, scale
at +0x20}`, with the turn `x' = x cos + z sin`, `z' = -x sin + z cos` and
  the move not turned. `entry[2]`'s 20 meshes are all drawn: the village
  draws 0-10, 18 and 19, the House 9 and 13-17, and until a Felyne chef is
  hired (save `+0x696F4` is 0) the House's own code (`stage066.ovl` `+0x270`,
  not its draw list) also draws 11 and 12, the woven screen across the
  Felyne Kitchen's doorway. (Until 2026-12-22 the patch took those two for
  unused and made them the chest, so a new hunter's House had a second,
  smaller Item Box in that doorway in place of the screen.)
- At stage load each model copies its display lists, from `dlBase` to its
  end, into VRAM, `entry[2]`'s straight after `entry[0]`'s, and the GE
  draws from those copies. So a group in `entry[2]` reaches `entry[0]`'s
  display lists at `offset - entry[0]'s length` (negative).
- `entry[2]` gets a 21st mesh, 20, the chest: group 0 points at the House
  chest's display list in `entry[0]` (`mesh[19]` group 1, 168 vertices, 105
  triangles, unchanged), and group 1 holds new back and side panels
  (mirrored from its wood-textured front and sides, plus a back lid closure)
  after the props' own display lists. Both use a 25th material, a copy of the
  chest's (texture already in the pack's `.TMH`). The game sizes its copies
  of a model's materials and flags from the model's own counts, and the
  panels add 0x190 bytes to the 0x4BF30 the pack takes of the 0x4E200 of VRAM
  kept for a stage's models.
- `HITS` (`entry[5]`'s first sub-file) is one grid of 501-unit cells for
  both stages, each slot holding its list of triangles, every empty cell
  with its own 4-byte end mark. Giving the empty cells one shared end mark
  frees about 5 KB: `HITS` gives up what `entry[2]` grows by (0x1E0 bytes),
  so the pack keeps its size and only what lies between them moves, and 6
  more triangles go after its own: a 3-sided box (front, north, south; its
  back is the village wall) listed in cells `(20, 17)` and `(20, 18)`. Every
  other cell keeps its triangles.
- `overlay/stage139.ovl` moves its 4 emitters, its dynamic draw parameters
  and its 5 dynamic draw entries (their only references are `StageInfo`
  and `RenderInfo`), using the 96-byte zero slack before the static
  constructor (`+0x7A0..+0x7FF`), to add a 7th interaction point (`type = 6`
  at `(10120, -704, 9100)`, `radius = 100`, facing east `0x4000`) and a 6th
  dynamic draw entry (`0x14800005`: type 5, `entry[2]`'s mesh 20) scaled by
  `entry[0]`'s scale over `entry[2]`'s, turned by 3π/4 and moved to the
  square.
- `village.night` tells the pack by its mesh and texture counts, so
  `pack_shapes` (`blob/village-night.c`) lists it with 20 props and with 21.
- Checked headless on the EU disc (2026-12-22), by day and by night: the
  chest draws whole in the square with its prompt, and the House, entered
  from the village with no Felyne chef hired, has the kitchen's screen and
  its own Item Box alone.

## Pokke Village at night

`village.night`: gives Pokke Village a 1-in-3 chance to appear at night
after saving in bed or finishing a quest and returning to town, with zero
`DATA.BIN` file size growth (`src/patches/village-night.ts`,
`blob/village-night.c`, same layout across EU, US, JP and FUC):

- `stage/st139.pac` stays untouched (daytime) on disc. Hook 8 on
  `lobby_task`'s `initStagePac(stageManager, pacBuf, reloadFlag)`
  (EU `0x09A6D2D0` → `0x088C6DF8`) runs right after `st139.pac` finishes
  loading into RAM and before the stage parses it or uploads `.TMH`
  textures to VRAM. When the destination stage is Pokke Village (`0x8b`)
  and `rf_save_data()->village_night` is 1, the blob transforms `pacBuf`
  in place:
  - `entry[3]` (170-byte lighting, fog and glare block): fog the colour of
    the sky's dark end from well past the hunter (`#040610`, range
    `500..9000`; vanilla has none to speak of, `0..100000`), so far roofs
    sink into the dark and not into a blue haze, and the daylight's glare over
    the screen cleared (`clear_glare`: RGBA a corner at `+0x8a..+0x96`, a pale
    haze at the top in the village, the House and the Kitchen, a fainter one all
    over the Gathering Hall, pink in all four corners on the Farm). `+0x7a` is where the sun is, for the lens flare and
    for characters' shadows, which fall away from it at one short length
    whatever its height; by night it stands far above the stage, so
    the hard-edged shadows gather under the feet. Nothing in the block sets
    how dark they are (the 4 bytes at `+0x86` and the four colours from
    `+0x9a` are the flare's). The block's character lights are three directions the
    light travels in (`+0x0e`, `+0x1a`, `+0x26`; the sun is `(-1, -1, 1)`),
    their colours (`+0x32`, `+0x3e`, `+0x4a`) and three ambient terms the
    game adds together (`+0x56`, `+0x62`, `+0x6e`). By night the first is a
    pale silver key coming down from where the moon is drawn, the second a
    faint fill from the other side, and the ambient is low and close to
    neutral, so the unlit side of armour is dark and not blue. In the
    village the fires take the first two over (below), so the moon is also
    written to the third, a little dimmer.
  - `entry[1]` (`.TMH0.14`, 42 indexed `RGBA8888` palettes): a near-black
    indigo sky dome (`tex[15]`, its own range of brightness mapped onto a few
    dark steps), clouds barely lighter than it (`tex[40]`), far slopes and
    peaks as dark shapes a little off the sky (`tex[16..17]`), dimmed sun flare
    (`tex[38]`), and untouched warm campfire flames (`tex[6]`), sparks
    (`tex[34]`) and warm glow halos (`tex[35]`). Every other palette goes
    through one curve (`night_grade`; the village's own, `village_grade`, is
    darker and holds all of the cool tint, as a tint in 4-bit vertex colours
    rounds to green and purple patches), not a flat blue multiply, which only
    tints the day scene: colours keep about a third of their saturation, dark
    colours are crushed towards black much harder than light ones (a tenth of
    their brightness against a half), and the cool tint grows with brightness,
    so only snow and pale stone read as moonlit. In `tex[14]`, which holds the
    campfire's logs beside the foliage, the orange embers stay lit (red well
    over green); its yellow flowers are graded with the rest. `tex[30]` is the
    shadows the sun casts off the buildings, a dark texture whose alpha (up to
    `0x7f`) is their strength: it keeps under a third of it, since moonlight
    throws a far fainter shadow, and from the other side of the sky. The
    village's walls, doors, curtains, food and stone (`LIT_TEXTURES`,
    `ROLE_LIT`) keep a bright palette instead: vertex colours can only darken a
    texture, so a near-black one can't be lit.
  - `entry[0]` (static PMO) and `entry[2]` (dynamic PMO): the vertex colours
    are the stage's baked daylight, and by night the baked shade deepens
    (`baked_shade`): a vertex that was dim by day goes to about a third, one in
    the open stays close to full. In the village each vertex's shade is also a
    few percent darker or lighter by a hash of its position, like moonlight
    through broken cloud. The bright-palette textures get all their dark here
    (`night_shade`), a neutral grey of one to four of the 15 steps, and their
    firelight. On top, ceiling-clipped warm light pools (snow on the roofs,
    above `SNOW_LINE`, stays moonlit) at the village campfire, Item Shop,
    Weapon/Armory Shop, Smithy forge, Gathering Hall doorway and House doorway,
    leaving `entry[0]` `mesh[0]` (sky dome) and `entry[2]` additive glow meshes
    (`0xdf0000a2`) untouched. A pool falls off as `(1 - q)² / (1 + 3q)`, with
    `q` the squared distance over the squared radius: a hot heart and a long
    faint edge, so the dark between the fires stays. Its light is added to the
    shade (`fire_light`) and reddens as it weakens, pale gold at the heart and
    ember red at the edge, where the shade's blue is taken out so the two don't
    make purple. The shops' lights hang at the front of their roofs, 500 units
    in reach: further, and it shows on the outside of the huts' walls. The
    House keeps more gold in its firelight than the village, and its room is
    never black: out of the fires' reach it keeps a warm share of the day's
    shade, and at least two of a 4-bit channel's 15 steps (`HOUSE_FLOOR`).
  - The village's far mountains (static `mesh[8]`) lose their fog flag (bit 2
    of the mesh's flags), so their snow stands out of the dark, and its sky
    dome (`mesh[0]`), which covers only the north, is dropped (`drop_mesh`)
    for one the blob draws.
- Characters are lit by the fires. The GE has four lights. The game turns
  lights 0-2 on once at boot (EU `0x0884B828`) and, before each
  character's draw, writes all three as directional lights (type,
  direction through the view at the renderer's `+0xBC0`, diffuse and
  ambient) from one of two routines: EU `0x08860EC0`, which ends by
  turning lighting on, and `0x08861184`, which writes direction before
  type and ends with the ambient colour 0 and lighting off. The EBOOT calls
  them from five places (the hunter's draw among them) and `lobby_task`
  from one each (`game_task`, `game_sub` and `edit_task` call them too, and
  are left alone); `findLightWriters` finds both by their first 24 words
  and the calls by their `jal`s, the same on EU, US, JP and FUC. In Pokke
  Village and the House at night, hook 8 follows each call with lights 0,
  1 and 3 as point lights (`GE_LT` `0x100`) in view space, 70 units above
  their sources (40 in the House). Light 2 keeps the game's, the moon, and
  Layer 5's head turns light 3, which the game never uses, on until its
  tail. Each character gets the three sources nearest it, not the hunter:
  the first writer's caller writes the character's world matrix next
  (`0x3a` and twelve `0x3b`, its translation the character's place in view
  space), draws it and then calls the second writer, all before the
  frame's list goes to the GE. So the hunter's three go in first, and when
  the second writer is called (or the first again, or Layer 5's tail), the
  blob looks for the matrix within 16 words of them and writes the
  character's own three over them. A character drawn some other way keeps
  the hunter's. A light
  is `1 / (0.25 + 0.0006 d + 0.0000045 d²)` strong at distance `d`, and
  its own ambient is a seventh of its colour, firelight thrown back by the
  snow and only near it. Its strength fades to nothing as the next source
  comes within 320 units as near, so the one that leaves when the nearest
  three change is dark already. The House has only its hearth and its
  candles, on lights 0 and 1. A hunter in bed is across the room from
  both, so there light 2 points down as a soft light from above, and the
  ambient is warmer than the moon alone would leave it
  (`apply_house_night_lighting`).
- Each source burns at its own level a frame (`flame_level`), from smooth
  noise: the campfire and the hearth dance, and now and then a gust
  flattens them for a moment; the forge glows up and down like bellows;
  the candles shiver; a lantern barely moves, but once in a while falters.
  A dimming flame also reddens: its green goes with the square of its
  level and its blue with the cube. The halos and the ground pools burn at
  the same levels as the characters' lights.
- `blob/village-night.c` (hook 8 on `draw(scene)` and the town HUD draw): while
  in Pokke Village at night, inserts nodes around Layer 5 (solid moving
  entities) for light 3, then draws warm additive halos at the six sources
  (each brought 130 units towards the camera, so the walls round it don't cut
  it off in straight lines) and five pools of firelight just above the ground
  (the campfire, and outside the Item Shop, Armory, Smithy and Gathering Hall):
  the night palettes leave the ground too dark for its vertex colours alone to
  show a doorway's light. A pool is three rings of ten points round its middle,
  and the mist's grid below has a point every 340 units; each lies on the
  stage's floor, read from its collision once a load (the global that
  `hud.areaExits` and `hud.attackHitboxes` find, `findStageCollision`), 14
  units above it for a pool and 24 for the mist. A point with no floor under
  it, past the cliff's edge, is dark. They once hung level at the campfire's
  height, and a rise of the ground higher than that hid them, so the grass
  patch round the fire showed as a dark green triangle with hard edges, in the
  middle of its glow. Without a collision, or with none under the square, they
  hang level as before. Last comes the ground mist: a 13 by 13 grid of additive
  triangles over the square, in one neutral grey sheet (two, or a bluish one,
  band in the 16-bit frame). Each grid point drifts between two random
  brightnesses at its own pace, the rim is always clear, and near a fire the
  pale grey takes the fire's colour. Layer 2's tail draws the village's sky
  (`glow_rings`: seven rings from a blue horizon to a near-black zenith,
  brighter towards the moon), before the stage so everything stands in front of
  it, then a 3D twinkling starfield (300 stars across 3 magnitudes) and glowing
  silver moon, with depth test and depth write OFF, so mountains, pines, roofs,
  and the House window frame are all drawn over them.
- Pokke Farm (`0x2e`), the Felyne Kitchen (`0x0d`) and the Gathering Hall
  (`0x55`) go into the night through the same hook, each by its own table
  of what its textures and meshes are (`texture_role`, `mesh_mode`). A pack
  is known by its mesh and texture counts (`pack_shapes`: 9, 73 and 44 for
  each of the Farm's 17 packs `st046*.pac`; 7, 47 and 49 for `st013.pac`;
  4, 9 and 29 for `st085.pac`); only the village and the House, which
  share a pack, are told apart by the save's stage, which names the stage
  being entered by the time its pack loads.
  - The Farm is outdoors: the village's fog (ending at 26000, since its far
    shore is much further off), moonlight and palette curve, a little lighter
    as it has no fires (`FARM_GAIN`), on everything, with its far slopes
    `tex[19..20]`, clouds `tex[33]`, sun flare `tex[38]` and rainbow `tex[36]`
    (gone by night). The rainbow's alpha goes too, since it is alpha blended.
    Its peaks (static `mesh[1]`) come out of the fog as the village's do. The
    blob draws the village's sky behind it, mirrored north to south so the
    moon hangs over the lake, in place of its dome (static `mesh[0]`) and the
    additive haze over that (dynamic `mesh[32]`). Its clouds (dynamic
    `mesh[30..31]`) are thinned to let the stars and the moon through, in one
    even shade near the sky's own (`MESH_CLOUD`), as their sheets have
    straight edges. Characters mostly stand with the moon behind them, so a
    second light comes from the other side. It has no fire, so no glows or
    mist. Fireflies light it instead (`emit_fireflies`, Layer 5's tail): 48
    additive glows, a pale hot core in a soft green halo that widens as the
    fly brightens, most of them about the hunter's head, many floating higher,
    up to about twice the hunter's height, and a few low over the grass, each
    drifting on smooth noise and flashing on its own beat every three to five
    seconds, with a faint ember between flashes. They keep their place in the
    world within a square 3200 units across that wraps around the hunter, so
    walking passes them by; they fade out towards its edge, where one leaving
    comes back on the far side. Their height is taken over the hunter's feet,
    eased so a step up or down doesn't lift them all at once. They light the
    characters too, on GE light 3, which the game never uses (the moon keeps
    lights 0-2): Layer 5's head turns it on as a green point light at the fly
    that lights the hunter the most, and after each of the game's light
    writers it is that fly again until the character's world matrix is in the
    list, when it becomes the fly that lights that character the most
    (`choose_fly`), as the village's fires do. The choice changes only where
    two flies light a character the same, so the light never jumps in
    strength. It is half as strong 80 units from the fly and gone within a few
    metres, so only a fly close by shows on armour. Layer 5's tail turns it
    off before drawing the flies.
  - The Kitchen keeps its fire and stays the warmest room. The view
    through its windows is graded (static `mesh[0..1]`: the mountain
    backdrop `tex[13]` and `tex[20..28]`), as are the icicles hanging
    outside them (`tex[18]`), the sunbeams `tex[42]` go, the room's vertex
    colours dim a little towards warm, and the light on the hunter and the
    chefs dims and turns to firelight. The room's vertex colours (static
    `mesh[2..6]`) hold the snow light falling in at its openings by day,
    bright and blue, which a flat dimming left looking like day behind the
    notice board. A vertex bluer than red loses its blue and its
    brightness above the room's shade first (`room_shade`); the rest, the
    fire's side among it, only dims. Three in four of those vertices are a
    single 4-bit step bluer than red, so one step takes most of the change.
  - Palettes are graded in whichever of the GE's four formats they are
    kept in (`read_entry`, `write_entry`). Most are RGBA8888, but a few are
    RGBA5551: the Kitchen's snowy greenery outside, `tex[22]`, which shows
    as a strip beside the notice board, and the Farm's `tex[39]`, the wood
    of two of its props (dynamic `mesh[9]` and `mesh[68]`). The Hall's
    three (`tex[6]`, `tex[7]`, `tex[23]`) are kept as by day. Those are the
    only 16-bit palettes in the stage packs. In 16 bits the sky, the baked
    shadows and what goes black are left: their few dark steps or faint
    alpha would not survive 5 bits or a 1-bit alpha. An entry is written
    back to its nearest step, so it isn't darkened by the rounding.
  - A graded texture's first pixel also moves to its palette's nearest
    other colour (`unlike_day`), the Training School's pictures' too. PPSSPP
    names what an HD texture pack replaces by a hash of the pixels, and most
    packs' entries ignore the palette, so a pack's daytime art covered the
    night. With one pixel changed the entry no longer matches, and the
    night's own art shows, at the game's resolution; what the night keeps as
    by day (fires, interiors) keeps the pack's. The change is the same every
    time, so a pack can name the night's textures and replace them too.
  - The Gathering Hall is torchlit by day already, so its fog and lights
    stay, and only the faint haze over the screen is cleared. What goes dark is the daylight: the mountains past its doorways
    (`tex[1]`, static `mesh[0]`), the snow outside (`tex[20]`), the light
    shafts (`tex[27..28]`) and the glare in the doorway, which is the
    first dynamic mesh, an additive sheet whose vertex colors drop to a
    trace of moonlight.
- The Training School is not a stage. Behind its menus are five pictures,
  256 by 256 with a 256-color palette each and stretched over the screen
  (a room with a view, the armory, the school's front, a doorway, the path
  up), in one texture file (`system/resides.tmh` in the file list, EU file
  35). `arcade_task` allocates their buffer (`alloc(heap, 0xf, size)`, EU
  call `0x09A5F828` → `0x08898694`), asks the file loader for the file, and
  waits a step for the loader to go idle; the next step's first call (EU
  `0x09A5F8A0` → `0x08881970`) runs with the file whole. The blob keeps
  the buffer from the first call and, at night, puts the palettes through
  the night curve at the second, the rooms less far (gain 1.9) than the
  two views outdoors (1.25). Both calls are found by the block between
  them (`findSchoolPictures`); a disc whose `arcade_task` doesn't match
  keeps the pictures as by day.
- Pokke Village and the House have their own music at night, "Pokke
  Night" (`assets/pokke-night.at3`, made by `scripts/night-track.ts`, whose
  comment has the steps). The game's music is ATRAC3 at 132 kbps in RIFF
  files, and the town loads each track it may play whole into a slot of its
  own when it loads, the village's (EU file 6382, JP and FUC 6330: the file
  list has JP 3 files off there, so `findVillageTrack` looks near its entry
  for the track's RIFF size) in a slot of 0x253000 bytes, exactly its size.
  The House plays the same track, more quietly. The tracks' table is an
  object (EU `*0x08A62D94`): two channels of 24 bytes (`+4` the track
  playing), then from `+0x30` 21 tracks of `{data, room, size, id}`, the
  id being the track's DATA.BIN file. A stage starts its track on channel 0
  with `play(music, 0, track, volume)` (EU `0x08882E24`, five calls in
  `lobby_task`, `findStageMusic`) whenever it isn't playing. Hook 8 takes
  those calls: before the village's track starts, the blob reads the
  night's track over it from the disc (`WSNIGHT.AT3`, which the patch adds)
  at night in the village or the House, and the day's back by day
  (`WSDAY.AT3`, a copy of the disc's own, so no DATA.BIN cipher is needed),
  when the slot holds the other: they are told apart by their RIFF sizes.
  It sets the track's size to what it read. The night track is 1.6 MB, so
  it fits. A read is about a second of UMD on a PSP, done as the stage
  starts, and only when the hour changes. Sleeping can change the hour in
  the House while the track plays: a roll that does so stops channel 0
  (`stop(music, 0)`, EU `0x08882F58`, `play` + 0x134), and the House starts
  the track again, the other one. If the night's track can't be read, the
  day's is read back and the night keeps the village's music; if neither
  can, the track doesn't start. Without `findStageMusic` or
  `findVillageTrack` the night keeps the village's music.
  - libatrac3plus refuses a track whose `fact` chunk counts every sample
    of its frames, as `atracdenc` writes it, so the script writes it as
    Sony's encoder does: the samples of sound and the delay before them
    (`DECODER_LAG` − 0x45, which starts the track on the input's first
    sample), then a `smpl` loop over the whole track. Seen headless (EU,
    night forced): the track plays from the start, loops every 96.018 s,
    and a day disc plays the village's own.
- Nighttime is a setting in game only, not an option: START → Whetstone →
  Accessibility → Nighttime (Sometimes, Night, Day), kept in the save's
  `night_when` byte (the choice + 1; 0 for the disc's). A disc starts it at
  Sometimes, or at Day when `village.night` is off (`rf_night_mode`, the
  choice + 1, an extern's address). `is_night()` answers 1 (Night) or 0 (Day)
  whatever the save's `village_night` byte says, so a save that was at day or
  night before follows, and the roll writes the same byte. The roll, the
  doors and the next load go by `is_night()`. What's drawn (the sky,
  the fires, the fireflies, the village bird's colours) goes by the pack that's
  loaded (`pack_at_night`, `rf_village_night_shown` to other features), so it
  always matches the stage it's drawn over. Choosing
  Night or Day rolls at once, which also puts the Village ↔ House doors'
  shared map pack right for it, so the village changes when it loads next:
  through a door, or back from a quest. Day is the game's own day with the
  night's hooks idle. Choosing Sometimes changes no roll, but can change
  the hour (from a forced one to the save's). Either way the music keeps the
  hour it plays for (`music_kept`) until a stage loads; there the village's
  track is stopped as a roll does, when it plays as the other hour's, and the
  stage starts it again. A stage calls `play` only if the last stage's track
  was another (the record at EU `*0x08A62D90`), so between the village and the
  House it only sets the volume (`volume(music, 0, 16, volume)`, EU
  `0x08882C24`), which leaves a stopped track silent. Hook 8 takes those calls
  too, and starts the track there if one was stopped (`track_owed`). A roll from a sleep or a quest still changes it at once.
- Rolling night/day: `rf_village_night_roll()` runs on any quest return
  (completed, failed, or abandoned via `RF_HOOK_QUEST_FRAME`) and when
  saving in bed (`stay-in-bed.c`'s `rested()`, or `rf_night_bed_poll` when
  `stay-in-bed` is off), rolling a 1-in-3 chance stored in
  `rf_save_data()->village_night`.
- `lobby_task`'s Village ↔ House doors keep the shared map pack
  (`DOOR_KEEP_MAP_PACK`, `0x08`, found by `village-chest.ts`'s
  `findHouseDoors`) by day, as on a plain disc. The blob clears the bit in
  memory (`night_doors`, externs `rf_night_door_a` and `_b`) while the
  loaded pack was graded for night or once a night is rolled, and sets it
  again otherwise, each time a pack loads and at each roll, only while the
  entry still names its stage (`lobby_task` is loaded). So by night each
  stage loads its own pack and is graded as itself, stepping outside after
  sleeping in bed shows Day ↔ Night at once, and entering the Hunter's
  House (`stage == 0x42`)
  at night keeps the interior warm, darkens only the outdoor window view
  (`tex[14, 15, 17, 40]` and `mesh[15..17]`), clears daytime window
  sunrays (`tex[37]`), and draws the 3D starfield through the window.

## Chef present bubbles

`house.chefBubbles`: a Felyne Kitchen chef with a present for the hunter has
the speech bubble people in town have (`blob/chef-bubble.c`,
`src/patches/chef-bubble.ts`, a call of hook 8). The game already shows it for
the first chef's presents for meals cooked, and for your Comrade's Comrade
Tickets.

What it found (`lobby_task.ovl`, EU addresses):

- An NPC's bubble is the byte at `+0x484`, drawn by EU 0x09AF2600. While it's
  clear, each frame runs the NPC's check by their person (`+0x480`) with its
  third argument 1 (EU 0x09A95938); with 0 it's the talk. A chef is person 28,
  check EU 0x09A9DEC8, which sets the bubble with EU 0x09A9ED58.
- A chef's talk flags are a byte at their save record's `+0x0E` (records of
  `0x70` bytes from the save's `+0x696FC`; `+0x1E6` of the NPC is which): 0x01
  met, 0x02 small talk from here on, 0x04 present, 0x08 asked for items, 0x20
  the thanks' present. The item and amount are at `+0x12` and `+0x14`. A quest
  clears all but 0x01.
- The talk rolls only when the chef is spoken to: with just 0x01, `rand() & 7`
  makes it small talk (5 in 8), a present (2) or a request (1). The blob makes
  that roll when the bubble is asked for, with the same odds, and sets the
  flag the talk then follows.

## Rename Felyne Comrades

`house.renameComrades`: in the Comrade list (Comrade Board, Active/Reserve,
SelComrade), SELECT on a Comrade whose Fondness is full opens the game's
keyboard, for up to 16 characters, what the list's windows fit. The game's copy
of the name in the save holds 19 bytes, so one with more than three accented
letters (2 bytes each) may be cut shorter. A quest's name plate has room for 11
before its icon (14 of the Japanese build's narrower letters) and shows a longer
one cut short. An empty name gives the game's own back. A dismissed Comrade's name goes with it. It's blob code (`blob/felyne-rename.c`);
`src/patches/felyne-rename.ts` has what it found in the game.

Names are kept in Whetstone's save data by the record's name byte. The town
looks every Comrade's name up in its text file, so the blob points that one
message at the new name. Another hunter's Guild Card showing a Comrade with the
same original name shows yours on your screen, and theirs shows your Comrade's
original name.

## Stay in bed

`house.stayInBed`: after resting in the House's bed, the hunter stays lying,
with the house's music, until △, ○, × or □, then gets up as usual
(`blob/stay-in-bed.c`, `src/patches/stay-in-bed.ts`, a call of hook 8).
Declining the first save question brings up Exit game, whose No stands the
hunter up without lying down, as the game does; its Yes still leaves.

What it found (`lobby_task.ovl`, EU addresses):

- The bed is the House's interaction point of type 5 (`stage066.ovl`). Its
  case sets the hunter's action 0/9 and the town's state 15.
- The hunter's actions of category 0 switch on `+0x299` (table EU
  0x09B0F180). 0/9 (EU 0x09AAB890) asks to save and lays the hunter down
  (motion 426). 0/10 (EU 0x09AABAC0) plays the lying motion (427) and calls
  the save and Exit game dialogs' `poll(hunter)` (EU 0x09AB13C0) every
  frame: 1 gets the hunter up (0/11, motion 429), 2 leaves the game.
- 0/10's step (`+0x1D5`) is 0 to start and 1 after; any other value runs as
  1, so 2 marks a hunter resting.

## Save anywhere

`village.saveAnywhere` (on by default): the village's first START
menu page ([START menu pages](start-menu.md#start-menu-pages)) gets **Save game**,
which closes the menu and saves with the game's own save window wherever the
hunter stands, so saving doesn't mean a walk to the House's bed. Choosing it
is the confirmation: the save starts without a "save?" question, which in the
game is the bed's own, and the bed's Exit game question follows
(`blob/save-anywhere.c`, `src/patches/save-anywhere.ts`). While the dialogs
are up they alone get the arrows, × and ○; the game gets no buttons or stick,
until the one that answered the last question is up. So ○ or × pressed over
"Saving..." doesn't talk to the villager behind it.

What it found (`lobby_task.ovl`, EU addresses; the same finder as
[Stay in bed](#stay-in-bed)):

- The bed's save and Exit game dialogs are one routine, `poll(hunter)`, run
  every frame. It keeps its step at `hunter+0x1114`, the tick it last ran at
  `+0x1118` (it does nothing twice in a tick) and a byte at `+0x111C`, which
  holds the Exit game question back while set (the bed's action zeroes it
  before each call);
  nothing else of the hunter is read in its first four steps. Step 0 opens
  the game's save window (a message dialog, EU global 0x09A44C60, `0x88BA760`
  with 0x19, whose bit 0x10 saves without a question), step 1 polls it
  (`0x88BA870`), then step 3 asks Exit game.
- Yes to Exit game with nothing saved leads to step 4, which asks again and
  can reopen the save prompt (back to step 1 or 2) before leaving.
- The dialogs read one input: the menus' newly pressed buttons (EU
  0x08A62C6C), which `padRead` works out from the pad object. The hunter
  copies the same word (`+0x484`) and talks on confirm with a villager in
  reach (EU 0x4000, JP and FUC 0x2000).
- The pad's input lock (`+0x17`) empties the pad object, and so that word, but
  the save dialog sets and clears it around its memory stick steps, so a lock
  taken once is gone by "Saving...".
- The blob gives it a small block of its own, placed so those three fields
  land in it, polls it from the town HUD's layer-11 draw (the welcome
  window's call, every frame the town draws, so the dialog's own drawing has
  a display list) through the Exit game question. Its pad hook, which runs
  before `padRead` checks the lock, sets the lock on every read, and the
  presses it saw go into that word for the length of each poll. Yes to Exit
  game calls the bed's own exit.

## Resting moves the village on

`house.bedCycle` (on by default): resting in the House's bed rolls the
village as clearing a quest does, so the Peddling Granny's stock, who is
about in town and the farm's spots change without a gathering quest and its
ticket
(`blob/stay-in-bed.c`, which it shares with
[Stay in bed](#stay-in-bed); `src/patches/stay-in-bed.ts`). It rolls once,
when the bed's save dialogs are done and the game would stand the hunter up,
with or without Stay in bed. The farm's spots are refilled, as after a
quest. If a disc's quest end isn't
found, Stay in bed still goes in and the log says the cycle didn't.

What it found (`game_task.ovl`, EU addresses):

- A quest's end (`game_task` 0x09A61C20, after a quest that wasn't aborted,
  unless the save's stage byte `+0x2E` is 7) calls three `game_sub`
  routines (0x09C1ADE0, 0x09C1F6B8, 0x09C28BE8: they reset the quest's own
  state and read its ID, save `+0x6AF12`) and then the village's roll,
  `roll(save)` at EBOOT 0x08855428. The save is the global at 0x089CC438.
  The third, 0x09C28BE8, is the farm's restock: it rolls the stock of every
  spot and table at `+0x6A238` and on (seen in game: a zeroed farm was filled
  again), with the quest's own ID gating a second table. The first and
  second only reset quest state.
- The roll sets or clears town flags (0x35 to 0x38, 0x1B9 to 0x1BE and more)
  each from `rand() % 10`, then rolls the Peddling Granny's stock
  (0x08856B24, see [Peddler's strap colors](peddler.md#peddlers-strap-colors)).
  Resting calls the roll and the farm's restock, as the other quest-end
  resets belong to a quest.
- It finds them as the third and fourth of four `lui; jal; lw $a0` in a row in
  `game_task`, the first three into the overlay and the fourth the EBOOT's.
