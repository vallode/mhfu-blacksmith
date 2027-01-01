# Smithy

## Improve pips

`smithy.improvePips` marks, in the box the smithy's Improve shows, each weapon
the hunter can improve right now with a small orange pip (3 × 3) in a dark
frame in its cell's top left corner. "Can improve" is the game's own test for
the list Improve opens on a weapon: at least one of the weapons it improves
into has every material in the pouch and box together, and the zenny. It's
blob code (`blob/improve-pips.c`) on the START menu's hook (a call in
`lobby_task`) and the pad hook, so it goes in with the START menu entry; a
disc whose loader only fits without the menu leaves it out. The weapon tree
leaves Improve Weapon as it is, so the pips go in with it.

Improve's box gets Change Equipment's "SELECT Sort" on its window, and
SELECT opens the same list ("Show", drawn with `box()` as [favorite
equipment](items.md)'s is): All, Can improve (the weapons with a pip) and Can
temper (those with ten notches, when [weapon names](#weapon-names) is on). A
filter with nothing in it is refused. The weapons it keeps are packed from
the first cell, as the Item Box's filters are, L and R going round from the last
page to the first, and the window says which filter shows.

- While the list is open every button is its own, and one held when it
  closes stays kept from the game until it's let go, so the × that chose
  doesn't also pick a weapon.
- The game's cursor (`+0x40`, the box slot) stays the real slot: the blob
  keeps its own place in the list, takes the d-pad, L and R from the pad
  hook while a filter is on, and sets `+0x40` to the slot under it each
  frame, so × and △ act on the weapon shown. With □'s info open (`+0x22`)
  the d-pad, L and R are the game's, to turn its pages, and SELECT does
  nothing.
- For the draw, `grid` gets the listed slots copied into the page it reads,
  the equipped pieces' marks moved with them, and the picker's cursor
  (`+0x42`) at the list's place; all of it is put back after.
- The filter goes back to All once the smithy leaves Improve, and its list is
  made again when the box shows after another screen (improving can change
  what's in it).

What it found (`lobby_task.ovl`, from RAM on FUC with the picker open, and
matched on EU; `src/patches/improve-pips.ts` has the addresses):

- The box picker draws a page with `grid(object, cursor, flags, layout)`,
  from eight places. Improve's picker passes 0x410: 0x10 the equipment box
  (`save + 0x548`, 12 bytes a slot: used, type, u16 ID), 0x400 dimming all
  but weapons (types 5 and 6). The layout is a row of a table of s16s: the
  first cell's x, y, width, height and the steps to the next column and
  row (Improve's is 244, 32, 18, 18, 22, 20).
- The list of what a weapon improves into reads its row of the EBOOT's
  upgrade table (28 bytes: four materials, then five targets at +16; a
  melee section and a ranged one, which a ranged weapon only uses when a
  check says it has a row). A target is greyed out when a material falls
  short (`has(_, item, amount)`) or the zenny does (`afford(_, cost)`, half
  its price). The blob calls those same functions.

Which cells get a pip is worked out once a page and kept while the picker
shows: again for a slot that changes, and for the page when the zenny does
or the picker's been closed. Not yet seen in game.

## Weapon tree

`smithy.weaponTree` makes the smithy's Create Weapon a weapon tree, laid out
as the website's weapon trees are, in place of the game's Create screen. ×
on Create Weapon, in Weaponcraft's menu, opens it and ○ goes back to that
menu. Improve Weapon stays the game's own: the equipment box, where a
weapon is picked to improve, and a Light or Heavy Bowgun is levelled up and
fitted with parts. The tree is drawn as the game's Create screen with its own routines: the title
bar, the zenny box, the list window with its green cursor bar and page
indicator (the class, 1 to 11), the weapons' icons and the window on the left.

The tree has only the weapons revealed to the hunter: those the game lists to
create (it does once their key materials have been found), those in the box,
those a weapon in the box improves into, and those the save has as seen: had
before, or, without `smithy.newGear`, listed before (with it, listed and
looked at). A weapon revealed past one that isn't goes under the nearest
revealed weapon above it, or at the top; a class with none says "No weapons".

- One class at a time (L and R change it), in the site's order. Roots are
  the weapons that improve from nothing, and the sibling class's that improve
  into this one (Great Sword and Long Sword, Sword and Shield and Dual
  Blades, Hammer and Hunting Horn, Lance and Gunlance), by rarity, dead ends
  last. Under each is what it improves into. A weapon with several parents
  sits under the first; under the others it's a dimmed alias row. One that
  only improves from another class's weapon (randomfu's any-type shuffle) is
  a root of its own class's tree.
- Last in a class are the Ancient and Rusted shards that make one of its
  weapons (once the game lists them), each by its shard's name (whatever a randomfu disc's recipes ask
  for instead of the shard). Create has them as "??????", for 1,000z:
  the game picks one of three weapons when it's polished, and nothing else
  makes those.
- The d-pad moves, left folds a branch (or goes to the parent), right
  unfolds it (or goes to the first child); a folded branch has a yellow +.
  Each row has the weapon's icon in its rarity's colour, its name (green in
  the box, white when the hunter can make it now, grey otherwise, as the
  game greys its lists). Lines join each weapon to what it
  improves from; a name too long for its depth is cut (between characters:
  the JP discs' are two columns wide).
- The window on the left is set out as the game's weapon card: the icon and
  the name in its rarity's colour, then yellow labels with their values:
  attack, sharpness (the game's gauge, which counts the hunter's skills, with
  +1 or -1 after it when they change it), each element in green and any
  defence, then affinity, rarity and slots. An element's value and the
  affinity count the hunter's skills, as the card's do; the card has an
  element white when no skill raises it, the tree always green. At the
  window's bottom is what × would take, to improve the weapon or else to
  create it: the zenny on the left, the materials' icons on the right, each
  with a pip in its corner, as Improve pips marks the box: green when the
  pouch and box hold enough, red when short. Colour-blind mode has its own
  green and red for them.
- □ shows the weapon itself in place of the window on the left, turning, as
  the Create screen does, with its name, attack and what it takes above it.
  It loads once the cursor has rested on a weapon for 8 frames. The shards
  have none, so □ on one opens its info.
- SELECT there turns it to the weapon's info and back, and □ opens on the one
  last shown until the tree closes. (Outside it SELECT is New gear's and the
  wishlist's filter.) The info is the game's own info window (□ on the Create
  screen) and, under it, that screen's window of what the weapon takes, the
  zenny and each material by name with how many are in the pouch, how many in
  the box and how many it needs, grey when that's too few. Left and
  right turn the info's pages: the stats (with a Hunting Horn's notes, a
  Gunlance's shelling type, a Bowgun's reload, recoil and level), the
  description (with the shelling level), then the shots a Bowgun loads, or a
  Bow's charges and its coatings. Up and down go on to the next weapon,
  L and R change the class, × makes the weapon, and □ or ○ closes the info.
- × on a weapon the hunter can make opens the smithy's own "make this?",
  with the weapon's stats beside the one it improves from (or the one the
  hunter carries). Yes makes it and asks whether to equip it, as from the
  menus; either answer comes back to the tree, with the box and materials as
  they are now. Improving uses up a spare copy before the equipped weapon,
  one with no decorations first. ×
  on any other weapon plays the refusal sound, and says so when the
  equipment box is full, when the hunter has what it takes but the game
  holds the weapon back (G rank's), or when it's to be improved from a weapon
  that isn't in the box ("Needs" and that weapon's name), as its pips and
  zenny can be all there without it. It names a weapon that improves into it
  itself, which may not be the row it's under, or be in the tree at all.
- A Light or Heavy Bowgun in the box has no improvements to go to: they're
  levelled up and fitted with parts. × on it makes another when the hunter
  can, and else opens the smithy's own Improve list for that bowgun, as × on
  it in Improve Weapon's box does, and ○ there comes back to the tree. △ goes
  from one to the other (Upgrade, Create). Their rows of the upgrade table are
  never read: the game's own check (JP 0x09AA1590) gives a ranged weapon a row
  only if it's a bow. The rows are empty on every disc we have, but a player's
  FUComplete game had junk in them (2026-12-23, cause not found), and the
  junk's item IDs crashed the game's text code. The Wishlist follows the same
  rule.
- A weapon that can be both improved and created, or created of two lots of
  materials, shows what can be done now first, improving before creating. △
  goes to the next way, named beside it in the help line (Create, Improve, or
  Materials for the other lot); × makes the weapon the way that's shown.

The blob builds a class's tree when it's shown, from what the game has in
memory: the EBOOT's tables as they are on disc (the weapons' records, what
each improves into, the create table, the class multipliers and dual
elements) and the game's own text for the names. So the
tree is the disc's own, a randomfu disc's shuffled recipes included, in its
language. A weapon this disc names "dummy" isn't in it: the EU and US discs'
Japanese collaboration weapons would be, but Whetstone
[names them](quests.md#names-for-japans-event-gear). On the EU disc's tables, with every weapon
revealed, the blob's tree is the site's, row for row, in all 11 classes, with
the shards after it, and has everything else Create and Improve can make.

The seen bits are `new_weapons` in Whetstone's save data (see
[New gear](#new-gear)).

What it found (`lobby_task.ovl`, EU from RAM in the smithy; matched on US,
JP and FUC; `src/patches/weapon-tree.ts` has the signatures):

- The smithy is an object the town runs with `task(object)` from one call
  (EU 0x09A7AB84 calling 0x09AA1A18), its state at `+0x20`, the step at
  `+0x21`, the screen at `+0x23`, the first menu's choice at `+0x24`
  (Weaponcraft 0) and the second's at `+0x25` (Create 0, Improve 1). The
  town is the object minus 0x40, which the sound call takes.
- × on the first menu sets the second's rows and goes to step 2,
  Weaponcraft's menu. × there on Create Weapon opens the tree in place of
  the task, from that frame, and ○ in the tree leaves the menu as it was.
- The info window is `cardWindow(hud, piece, x, y, flags, other, size)` (EU
  0x08830078; a piece is a box slot's 12 bytes, so any weapon can be shown),
  its page the flags' low three bits, of `cardPages(hud, piece, flags,
other)` (0x088303E8). A line of what a weapon takes is `material(hud, x, y,
item, amount)` (0x088380B4).
- The card works out a weapon's affinity (EU 0x088226F0) with the hunter
  holding it: `keen(hud, hunter)` (0x08822990) is 1 when there's one to show,
  `special(hunter, 8)` (0x088DA398) the affinity, skills included.
- The weapon viewer is `view(object)` (EU 0x09A85510), each frame on the
  weapon under the list's cursor: `+0x2C` 1 asks for its model, 2 waits for it
  and makes it, and then `+0x2B` is 0 and each call turns it. The model
  (`+0x9E0C`) is queued for drawing with `queue(drawer, 16, model, 1)` (EU
  0x0884C9B8); its place (by class) and its clip (12, 108 to 227, 251) are the
  game's own, so the preview has the Create screen's windows (8, 24, 224 x 80
  and 8, 104, 224 x 152), kept in the middle with HUD width. The tree hands it a
  list of one weapon. The game takes no buttons while a model loads; the tree
  keeps only × and ○ until then, and only for a model it asked for itself:
  `+0x2C` set with none asked for never clears. Writing 1 there under an open
  tree used to lock it up; what would set it in play isn't known.
- The menus read newly pressed buttons with `trigger(pad)` and play sounds
  with `sfx(town, n)` (0 confirm, 1 cursor, 3 back). The HUD object is a
  global the menu's drawing loads.
- Create entries are 26 bytes (the weapon's ID at `+2`, its materials at
  `+4`: four u16 item, u16 amount); the weapon sections run on, melee (511
  entries) then ranged (305). The last of each are the shards' (eight and
  two), with IDs from 1,501, past the weapons': `weaponClass(_, kind, id)`
  (EU 0x0885CD18) has their class, and Yes swaps in one of three weapons
  (EU 0x09AA6410, 5%, 25% and 70%). Upgrade rows are 28 bytes by weapon ID: what
  improving into it takes, then the five weapons it improves into at `+16`.
  Weapon records are 24 bytes (melee) and 28 (ranged): the model (its class
  by the model's byte in a table), rarity, price (a u32 at `+4`), attack
  (times the class's multiplier), sharpness, affinity, elements and slots.
- To make a weapon the tree calls what the menus' steps call, then lets the
  smithy's task run from step 8, "make this?". `list(object)` (EU
  0x09AA2408) fills Create's list, or Improve's box; `choose(object)`
  (0x09AA3958) is × on one of its weapons, `target(object)` (0x09AA51F0) ×
  on what one improves into, and `viewer(object)` (0x09A85B08) puts away the
  model the info window shows. Step 8's Yes takes the zenny and materials
  and gives the weapon; steps 9 to 13 ask about equipping it. Every way out
  leads to step 6 (the list), or 7 (what it improves into) for No on an
  improvement; there the tree puts the menus' fields back and shows itself
  again. The steps end each frame by drawing (`draw(object, 1)`, EU
  0x09A80560, then 0x09A80968 with 2), so hook 8 takes those two calls as
  well, and leaves them out on the frame the steps get back to a list.
- The list at `+0x10` has 16 bytes a weapon: u32 zenny, its name, s16 0 when
  it can be picked (none can with a full box), u16 kind, ID and create
  entry. `creatable(_, 1, entry, 0)` (EU 0x0885DFA0) is 2 when the hunter
  can make an entry; it holds back G rank's, so the tree checks that too
  (as new gear does, below, without calling it). 31 weapons have two create
  entries, of different materials.
- The confirm's title is the class list's row if the flags at `+0x4C` have
  2, else the second menu's (Create Weapon, Improve Weapon) if they have 1.
- The equipment box has 1,000 slots, each with its decorations in three u16s
  at `+6`; the equipped weapon's is the u16 at save `+0x44C0`.
- The text getter `text(_, group, id)` has a stub for each group, `name(_,
id)`: group 1 is the items' names, 3 the melee weapons', 5 the ranged
  weapons'.
- The Create screen (traced from a savestate: the town's menu drawer, EU
  0x09A80560, picks a screen routine by the object's `+0x29`) draws its
  title bar with `titleBar(hud, 220, 0, 140, 24)` and prints the title on
  it; `zenny(hud)` draws the zenny box; the list is `box()` in frame style
  6 (232, 24, 240 x 232, rows 16 apart from y 48, no title or names, the
  cursor bar at `bar_y + 16 × cursor` in the colour in the list's flags),
  its "Type" title printed in yellow and `pages(hud, 410, 32, page, pages)`
  beside it; each row is `equipmentIcon(hud, 5, id, 240, y - 1, 16, 16)`
  and the name and price printed, grey when it can't be made. On the left
  are `window()` in style 6 (8, 24, 224 x 80) and `frame(hud, 8, 104, 224,
152, alpha)`.

It's blob code (`blob/weapon-tree.c`) on the START menu's hook, so it goes
in with the START menu entry.

## Previews without SELECT

The smithy's lists and the gear shop show the weapon or armor under the cursor
by themselves, on every disc (not an option; `src/patches/equipment-previews.ts`).
The game does this only with its data install, which Whetstone
[turns off](boot.md#no-data-install), and otherwise waits for SELECT.
`lobby_task` picks by the install option's byte, read ten times from the
viewer on (EU 0x09A85C94 for the SELECT prompt, then three times in each of
three lists' steps, the first at 0x09AA0A50, 0x09AA2E60 and 0x09AA49D0). Each
load is `li …, 1`, so the lists also keep taking buttons while a model loads.
The option itself stays off. FUComplete has the same words in the same places
already.

The game's bugs there are fixed on every disc, FUComplete's too:

- A model loads through the lobby's queue (`*0x09B23690`, eight requests of
  0x84 bytes, a type first), which also has hunters arriving (1) and leaving
  (2) and the hunter's own new gear (3), each asked for once. The lists
  emptied all but its first place (0x09A7D3C0) as they asked for a preview, as
  the cursor moved and as an entry was picked, so a hunter who came to the
  Gathering Hall just then never showed. They no longer do, and ask for a
  preview only once the queue is empty.
- △ in Create Armor (whose armor) goes to the first row, and a model is asked
  for only when the row changes: from the first row, the last list's piece
  stayed. △ now counts as a move.
- The model could be cut by the hunters and the ground behind its window. It's
  drawn over the scene's depth, which its draw (EU 0x09AB5790) first covers with
  a clear sprite at the farthest depth, trusting what was drawn before to have
  left depth writes on and the alpha test off. HUD text in the last layer leaves
  the test on, which drops a clear sprite. The draw now writes depth and passes
  any alpha itself. A player's screenshot showed the cut; what set it off there
  isn't known, but either state left wrong gives the same picture on EU.

In the Gathering Hall's smithy online, nothing is shown while the hall's second
hunter is there or arriving (the Weapon Tree's □ opens on the stats). The viewer
builds its model from the resource slots of group 1, which are that hunter's,
so it would show their gear or draw from files going away
(`hold_previews`, `blob/hall-smithy.c`). The village's ghosts leave that group
free while a menu is open. The game also frees that group each time it puts
the viewer away or the smithy is left, so while that hunter is there the
smithy's frame runs with their slots noted before and given back after
(`rf_hall_rebuild_keep`, `blob/hall-rebuild.c`). A hunter's spawn also takes a
slot that's loaded as done, whichever file it has (EU 0x088673CC), so one who
came while a weapon was shown was drawn with it, and crashed the game: what a
preview left there goes as their spawn begins (`clear_for_spawn`).
`hunt party hall-smithy` has two hunters do all this online.

The House's hair styles read the byte too, and still wait for SELECT.

## Lists without the freeze

Always in, with the START menu entry (`src/patches/smithy-fill.ts`,
`blob/smithy-fill.c`). Opening Armorcraft's list of a part froze the game for
123 ms, the decorations' for 102 and a weapon class's for 63 (EU, a late save;
a frame there is 33). Now none takes longer than a frame.

- Each list is filled by one call, which asks `creatable` (EU 0x0885DFA0) of
  every entry, and that counts each material in the pouch and the whole box
  (EU 0x0885C33C). The decorations' also asks the box's room (EU 0x0885C3DC).
- The blob counts the box once as such a call starts, answers from that inside
  it, and forgets it as the call returns, so crafting, buying and tempering
  can't leave it old. The game's own code still picks the entries and colours.
- Half the wait was hook 8 itself: each count of the pouch went through every
  callback. `rf_hook8` (`blob/runtime.c`) now asks these two features' counts first.

## Wishlist

`smithy.wishlist` lets hunters list up to 32 weapons, armor pieces and
decorations at the smithy and track the materials needed for each piece or
across the whole wishlist, in town and on hunts.

- **Adding:** press START on any weapon in the Weapon Tree or Improve Weapon
  target list, any armor piece in Create Armor (or New Armor), or any
  decoration in Create Decoration to add or remove it (**Favorite** in the
  Weapon Tree's help). Wishlisted gear is marked
  with a gold star (7 × 7, as [favorite equipment](items.md#favorite-equipment)
  draws it).
- **Sorting and filtering at the smithy:** wishlisted armor pieces and
  decorations sort stably to the top when entering a Create Armor or Create
  Decoration list; in the Weapon Tree, SELECT cycles through All, New (when
  [new gear](#new-gear) is on) and Wishlist, with L and R stepping between
  classes that have wishlisted weapons.
- **Wishlist screen:** opened from a fourth **Wishlist** row on the smithy's
  first menu or from **Wishlist** on page 1 of the Village and Quest START
  menus. It turns pages of twelve, as the game's own lists do (← and →, or on
  past either end). **Items** shows each listed piece's zenny cost beside its
  name, its recipe with live `Pouch(Box)/Need` counts, and in the bottom
  corners how it's made and whether it can be (△ adjusts a decoration's
  quantity from 1 to 9 or switches a weapon between Improve and Create; SELECT
  removes the entry, after a Yes or No). A weapon to improve counts what it
  improves from as one more material while none is in the box. L and R switch to
  **Materials**, which aggregates every material across all wishlisted entries
  (short materials first, SELECT hides met materials), lists which entries need
  the highlighted material (seven at most, or six and how many more), and
  totals the zenny needed.
  In a quest the screen draws its own page counter: the smithy's takes its
  words from `lobby_task`, and `game_task` is at that address there, so calling
  it crashed the hunt. Anything new the screen calls has to stay clear of the
  town's overlay too.
- **Crafting from it:** at the smithy, the confirm button makes the piece under
  the cursor: the smithy's own "make this?" and what follows it, then back to
  the wishlist. It's set up as the [weapon tree](#weapon-tree) does it, by
  calling what the smithy's steps call. An improvement takes a copy with no
  decorations first and the equipped one last; a decoration is made one at a
  time. If it can't be made, a red line says why.
- **Auto-clear on craft:** crafting a wishlisted weapon or armor piece removes
  it from the wishlist; crafting a decoration decrements its wanted count and
  removes it once met.
- **Quest toast and rewards:** on a hunt, picking up a material the wishlist
  still needs shows a brief HUD toast in the bottom-left with the updated
  `have/need` total and announces when an entry becomes ready to craft. On the
  Quest Reward screen, needed drops are stamped with a gold star in the top
  right of their cell (clear of Dire monster gems and Poogie snouts), and hovering a
  wishlisted material shows live `Wishlist: have+take/need` progress beside the
  category box.

Up to 32 entries are stored in Whetstone's second save slot (`rf_save_more`:
`wishlist_kind`, `wishlist_flags`, `wishlist_id`, `wishlist_aux`, 192 bytes in
all). The blob code is `blob/wishlist.c` (with weak hooks called by
`blob/weapon-tree.c` and `blob/reward-colors.c`); `src/patches/wishlist.ts`
locates the EBOOT's decoration create table, item table and five armor value
tables alongside the smithy and town HUD calls.

## New gear

`smithy.newGear` marks what the smithy has newly listed with a yellow
"NEW", until the hunter has looked at it. The game lists a piece to create
once the hunter has found each of its key materials, so a new monster's
materials bring new gear, and the badges show where:

- On the first menu's Weaponcraft and Armorcraft, Weaponcraft's Create
  Weapon (with the tree), Armorcraft's Create Armor, and each part (Helmet to Leggings), while something there is new.
- In the armor lists, on each new piece, left of its price (after the name
  when that's long). It's seen once
  the cursor has been on it and moved off (or left the list).
- Armorcraft's part menu has a sixth row, New Armor: one list of every
  part's new pieces, its title the part of the piece under the cursor. ○
  goes back to it. Grey, and out of the cursor's reach, with nothing new.
- With `smithy.weaponTree`, in the tree: a badge on each new weapon and on
  its class's title. SELECT shows only the new weapons, L and R then going
  to the next class with any ("Nothing new" when none are); SELECT again
  shows the whole tree. A weapon is new when it's listed to create, or one
  in the box improves into it, and it isn't in the box; it's seen once the
  cursor's been on it, or once it's been in the box (so it isn't new again
  after it's sold or improved). The class's mark goes with its last new
  weapon seen; SELECT back to the whole tree keeps the cursor on its weapon.
  Without the tree there are no weapon badges.

New means newly listed, whether or not the hunter can make it yet. Armor
counts only what the list would show: the hunter's sex, and the type the
list is showing (Blademaster or Gunner). On the first visit with the option,
everything listed then is taken as seen, so an old save starts with no
badges.

The save keeps a bit per weapon (by the tree's order: melee, then ranged,
each with its shards) and per armor create entry, in Whetstone's save data
(`new_weapons`, `new_armor`), and `new_seeded`'s bits once each was seeded.

What it found (EU; matched on US, JP and FUC; `src/patches/new-gear.ts` has
the signature):

- `creatable(_, table, entry, where)` (EU 0x0885DFA0; table 0 armor, 1
  weapons, 2 decorations) is 2 when the hunter has the materials, 1 when
  it's only listed and 0 when it isn't. An entry is listed when its byte at
  `+1` is set (2 adds G rank's gate), or when the hunter has found each
  material its bytes at `+20` to `+23` flag as key (`found(_, item)`, EU
  0x0885C5CC; the gate is `gate(save, 14)`, EU 0x08857A80). `where` picks
  the materials counted: 0 the pouch and Item Box, 1 the pouch only, 2 the
  box only. It counts the pouch for each material, about a thousand
  instructions an entry, and with more pouch slots each count goes through
  hook 8: asked of all 2,972 armor and weapon entries whenever a menu
  showed, that was a lag spike on opening the smithy. So the blob doesn't
  call it: `blob/smithy-check.h` gives its answer from the entry's bytes,
  `found`, the gate and the blob's own counts, about 250,000 instructions
  for every entry. It follows `creatable`'s code: G rank's gate first, then
  enough of every material, then every key material found, then the byte
  at `+1` (which an entry with a key not yet found falls back to). On an EU
  save it gave the game's answer for every entry, though that save had no
  entry with both an unfound key and the byte set. `findSmithyCheck`
  (`src/patches/weapon-tree.ts`) checks `creatable`'s code word for word,
  but for the addresses that move between discs.
- The armor's create entries are 2,156 of 26 bytes in the EBOOT, the box
  kind at `+0` (0 legs, 1 head, 2 chest, 3 arms, 4 waist), the ID at `+2`,
  four materials at `+4`.
- Armorcraft's list builder (EU 0x09AA29B8, called by `list(object)` at its
  `+0xD0`) maps the part menu's row (`+0x26`) to a kind with a byte table
  (EU 0x09B078F8: 1, 2, 3, 4, 0), walks that kind's entries and lists those
  `creatable` lists whose wearers match. `armorFlags(_, piece)` (EU
  0x0885DC30) has bits 1 and 2 for the sexes (the hunter's is at `+0x4E0` of
  what the object's first word points at) and 4 and 8 for Blademaster and
  Gunner (the object's `+0x30`: 0 both, 1 Blademaster, 2 Gunner).
- The list's 16-byte rows are at the object's `+0x6C` (pointed to by
  `+0x10`), its count at `+0x48`, the cursor at `+0x40`, the page and its
  row at `+0x32` and `+0x3C`, the pages at `+0x34`; `+0x50` set keeps
  `list` quiet. A row's name is the pointer at its `+4`, the game's text.
  The list draws 8 rows from y 48, 16 apart, the name from x 265 (7 a
  column, a Japanese character two), the price right-aligned at about x 460; its windows have slid in when `+0x18` is 6.
- The menus' rows are title bars 140 × 24, 36 apart from (312, 32), their
  count at `+0x27`, where the cursor wraps. New Armor's row is a sixth bar
  the blob draws; it sets the count to 6 before the task runs and back to 5
  before the game draws. × on it opens Helmet's list, which the blob
  replaces before it's drawn with every part's `list` merged.

It's blob code (`blob/new-gear.c`, with the tree's in `blob/weapon-tree.c`)
on the weapon tree's calls of hook 8; the "NEW" marks are printed on layer 3
(HUD layer 12),
over the smithy's windows.

## Decoration names

`smithy.decorationNames` lets SELECT switch the smithy's decoration lists
(Create, Attach and Remove Decoration) between each decoration's name and
the skill it gives, as P3rd's smithy does: an Attack Jewel shows as
"Attack +1", a Fierce Jewel as "Attack +3". The skill is the decoration's
first, the one it's named for, with the game's own skill tree name. A
"SELECT Skills" (or "SELECT Names") hint sits in the window at the top
left while a list is in. The choice is kept in the save (`deco_skills` in
`struct rf_save_data`), and the info window under the list shows the same
name as the row. The question that asks to attach one has no name in it.

What the game does (EU addresses; US, JP and FUC have the same code
elsewhere):

- The smithy's object (EU 0x09B10000) is on the Decorations screen when its
  `+0x23` is 3, and its draw shows a list when its `+0x29` is 3 (4 is the
  equipment box Attach and Remove pick a piece from first). The screen's
  update (EU 0x09AA6B40) runs in place of the smithy's own steps and ends
  with its own two draws (EU 0x09AA71CC and 0x09AA71D8), the same routines
  the smithy's run ends with.
- Each of its three list builders (EU 0x09AA72C8, 0x09AA7630, 0x09AA77F0)
  writes 16-byte rows at `*(object + 0x10)`, `+0x48` of them: the name's
  pointer at `+4`, from the item's name (text group 1), and the item at
  `+0xC`. The list draws each row's name through that pointer every frame.
- `skills(_, item)` (EU 0x0885E834) gives a decoration's skills record: the
  item record's u16 at `+22` picks a 16-byte record (EU 0x089779D4), 0 for
  an item that isn't a decoration. A record's skills are (u8 tree, s8
  points) pairs from `+8`.
- A skill tree's name is text group 0's, through a table of u16 text IDs by
  tree (EU 0x089ACC70, "None" first at ID 806), as the equipment card's
  skill lines read it (EU 0x08823050).

It's blob code (`blob/decoration-names.c`) on the weapon tree's calls of
hook 8 and the Decorations screen's two draws
(`src/patches/decoration-names.ts`). It never takes a call: before the
frame's first draw it points each decoration's row at its skill's name, made
once in the town bank, or back at the game's name; the hint is printed on
layer 3 (HUD layer 12).

## Merchant sells more gear

`smithy.merchantGear`: the Felyne weapon merchant also sells equipment made
from monsters well behind the hunter, for four times its list price, which is
eight times the smithy's fee and no materials. The blob code is
`blob/merchant-gear.c` (hook 8); what the game does is in
`src/patches/merchant-gear.ts`, and what's sold in `src/game/merchant-stock.ts`,
worked out from the disc's recipes and monster drops (so a randomizer's
changes carry over).

A piece is sold when one way of making it (from scratch, upgrades included)
takes only materials that can be had at its rank: what the rank's (or Low
Rank's) gathering points give, whichever monsters drop it too (ores, mostly),
small monsters' parts and the parts of the monsters below. Anything else keeps
it off: the other large monsters (Rathalos, Rathian, Diablos, Gravios, Tigrex,
the elder dragons and so on), a part they give 3% of the time at best, tickets,
coins, items with no price, and higher ranks' parts. Rarities 1 to 4 count as
Low Rank and 6 to 8 as High Rank; rarity 5, 9 and 10 aren't sold. Rarity 3
waits for the third gate at least and rarity 4 for the fourth.

| Gate | Opens                                     | Large monsters' parts                           |
| ---- | ----------------------------------------- | ----------------------------------------------- |
| 0    | 2★ urgent cleared (or Hunter Rank as far) | None                                            |
| 1    | 3★ urgent                                 | Bulldrome and the drome leaders                 |
| 2    | 4★ urgent                                 | Yian Kut-Ku, Cephadrome, Congalala              |
| 3    | 5★ urgent                                 | Khezu, Gypceros, Plesioth, Daimyo Hermitaur     |
| 4    | 6★ urgent                                 | Blangonga, Monoblos, Shogun Ceanataur, Basarios |
| 5    | Guild 2120 or Village 11107 cleared       | High Rank, from the monsters of gates 0 to 2    |
| 6    | Guild 2201 or Village 11201 cleared       | High Rank, from those of gates 3 and 4          |

Gates 0 to 4 are the story's steps 2 to 6, which the merchant's own stock
grows by. On the EU disc the stock is 972 pieces and weapons (87, 15, 137,
125, 84, 260 and 264 by gate), after what the merchant sells anyway. His list
takes 1,260 rows; a disc whose stock wouldn't fit leaves the option out.

## Weapon names

`smithy.weaponNames`: a weapon keeps a record of the large monsters hunted
with it, and earns a notch for each cleared quest with one slain or captured
whose rank is at least its own. Rarity 1 to 3 weapons are Low Rank, 4 to 7
High and 8 to 10 G. In Improve Weapon's box, △ on a weapon with ten notches
tempers it, and a "△ Temper" hint on the box's window says when it can; ×
improves it as ever. Tempering names it with the game's keyboard or gives it
a boon
(`src/patches/weapon-history.ts`, `blob/weapon-history.c`,
`blob/weapon-rite.c`). The hunts and monsters are recorded, but no screen
shows them.

- Notches stop at what the weapon's boons need (10, 30 or 60), so hunting with
  it before an improvement doesn't open the next rank's boons.
- The quest's rank is its file's `+0x44` (2 High, 5 G, else Low). Treasure
  Hunting, the Training School and Challenges count for nothing.
- The first time a weapon has ten, the smith has a speech bubble (their check
  by person, 3, on hook 8, then the bubble [chef present
  bubbles](village.md#chef-present-bubbles) use) and says so in place of their
  greeting: the talk's message is pointed at five pages in the blob, and back
  after.
- Equipment Details and the Status screen's equipment list show the given name:
  the list's lookup and its card's call are hooked, for the equipped weapon.
- The counts are the quest object's `+0x29C` slain and `+0x350` captured, u16
  per emID: the whole party's. Large monsters are those the disc's quests list
  as large.
- A weapon has no identity but its equipment box slot, so a record is of a
  slot: it follows Arrange's swap and Sort ([favorite
  equipment](items.md)'s calls), stays through Improve, and goes once the slot
  is empty or holds armor.
- A given name is up to 20 characters, the length of the game's own longest
  weapon names, which its windows fit. It's kept in 24 bytes of UTF-8, so one
  with more than four accented letters (2 bytes each) may be cut shorter.
- 50 records of 84 bytes in the [slot before Whetstone's save
  data](code-loader.md#save-data), each with its name and its 24 most hunted
  monsters (up to 255 each). When all are in use, a new weapon takes the one
  with the fewest hunts among those under ten notches, and none if all have ten.
- Temper's windows are on the weapon tree's call of the smithy's task,
  before the tree's callback, and take it while they're open. Improve's box
  is step 6 with the second menu's choice 1, its cursor (`+0x40`) the box
  slot, and its windows slid in (`+0x18` 6). △ there is the blob's alone:
  the game does nothing with it in that step. While Temper's windows are
  open the blob makes the task's two draws itself.
- The weapon card (EU 0x0881EE84) keeps its piece in `$s3`, and looks the name
  up with `equipment_name(object, type, id)` (EU 0x0885C968), which has no
  slot. The blob takes the card's call before that, whose second argument is
  the piece, and then the lookup, answering with the given name when the piece
  is a box slot with one. Other lists keep the game's name.

### Boons

At ten notches a weapon can also take boons from Temper: a material and
zenny for good (`src/patches/weapon-boon.ts`, `blob/weapon-rite.c`,
`blob/weapon-boon.c`).

| Row         | Boon                                          |
| ----------- | --------------------------------------------- |
| Attack Up   | Attack +4%                                    |
| Affinity Up | Affinity +15%, to at most 100%                |
| Element Up  | Element or status +15%, if the weapon has one |

- The material is one the weapon is made from, in its create recipe or the
  improvement into it: a rare drop (plates, rubies, marrow and the like) if
  there is one, else the one of the highest rarity, then the one asked least
  of; a ticket, coin or Commendation only if there is nothing else. A weapon with no recipe takes no boon.
- The first, second and third boon take 1, 2 and 3 of a rare drop, or 3, 5 and
  8 of anything else, from the Item Box and then the pouch.
- Rarity 1 to 3 weapons hold one boon, 4 to 7 two and 8 to 10 three, opening at
  10, 30 and 60 notches, for 5,000z, 15,000z and 30,000z. The same boon can be
  taken again. Boons stay through Improve, as the record does.
- Attack is the hunter's own method (EU 0x088D8ED4), reached through five
  vtables, which the blob points at itself: it sets the attack (`+0x420`) and
  that over 100 (`+0x380`) from the start each time, for the player's hunter
  only.
- Affinity is the weapon getter (EU 0x088DA398) asked for kind 8, and element
  and status the routine after it that applies skills (EU 0x088DA740), each on
  hook 8 in the EBOOT and `game_task`.
- The Status screen's attack includes the boons. A weapon's info card shows the
  weapon's own figures.
