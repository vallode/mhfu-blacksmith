# START menu, buttons and accessibility

## The START menu entry

START opens the game's menu, in a quest or in the village, and its last
entry (on its second page, where the game keeps a greyed `--------`
placeholder) is now **Whetstone**, described in the menu's help bar. It
opens a window of settings that can be changed in game, drawn like the game's Options with the setting's help to its left:
monster health (Off, On map, Always), damage numbers (Off, Total, Split),
attack hitboxes (Off, On), screen ratio (16:9, 16:10, 3:2, 4:3, 18:9, 19.5:9, 20:9, 21:9, 32:9),
field of view (Normal, Wide, Wider, Widest), camera distance (Normal, Far,
Farther, Farthest), camera tilt (Steps, Slow, Smooth, Fast), the target
camera (Off, Tap, Follow), its mark (Off, On), photo mode (Off, On), the
helmet (Shown, Hidden), the hunter silhouette (Off, White, Blue, Green, Gold,
Red), the shadows (Off, On, Soft), the true raw and element (Off, On), the gathering icon (Off, On), the area exit glow (Off, On), the sharpness edge (Off, On) and climb by running (Off, Dash, Always). The disc's Whetstone version is at the right end of its title bar.
The settings are in nine tabs: HUD (HUD size, minimap size, item bar position, HUD at edges,
gathering icon, sharpness edge), HUD display ([when each part of
the HUD shows](hud-display.md)), Numbers (monster health, damage, status and Comrade
numbers, attack hitboxes, true raw and element), Camera (field
of view, camera distance and tilt, starting tilt, through walls, target camera
and its mark, photo mode), Graphics (shadows, screen ratio, hunter silhouette, area exit glow, 60 FPS),
Hunter (helmet, left-handed, climb by running), Sound (music and effects volume),
Accessibility (light sensitivity,
color-blind mode, button icons, Nighttime) and Online (Online, Auto-connect, Link to Discord, Share Hunt Stats,
Village hunters, Languages, Language tags, Signal bars). The
row under the title bar names the tab, which of how many it is, and L and R
either side: L and R turn the tabs, round, skipping any with nothing in it,
and keep the cursor on the same line (or the tab's last). Up and down pick a
setting in the tab, round, a small yellow arrow by its name, which is yellow too; ○ goes back to the
menu and START closes it. A row's look says what it takes (its `kind`, `RF_ROW_*`):
a switch has a tick box right of its ON or OFF, which left, right and × turn over; one that
opens a window (Languages, Link to Discord, HUD width) has the confirm button's icon, and only that button
opens it (Link to Discord is grey, with no icon, while it can't be used: with Online off, or out of town); and a choice of several has the game's green arrows while the cursor is on it. One of
more than two has, while you're on its row, a pip for each value under the one shown, the one it's on in yellow. Percentages and volumes have none: the number says where you are.
The boxes, the icons and the right arrow are under the tab row's R. The window is as tall as the tallest tab, so it
doesn't change size from tab to tab, and the tab stays the one last open
until the game is loaded again. A tab holds 11 rows a page; one with more
goes on into a second page as up and down reach it. The window has room for
56 settings in all. A setting names its tab in its `group` (`RF_GROUP_*`,
`struct rf_setting` in `blob/rf.h`), and its tab lists them in the order
they were added. The choice (but the Sound tab's, the
game's own: [Sound volume](#sound-volume)) is kept in Whetstone's save data, so it
lasts across saves and holds over the disc's mode, on discs from other seeds
too (`monster_hp`, `damage_numbers`, `hitboxes`, `camera_aspect`,
`camera_fov`, `camera_distance`, `camera_tilt`, `camera_start`,
`camera_target`, `camera_mark`, `photo_mode`, `helmet`, `silhouette`,
`left_handed`, `true_values`, `area_exits`, `sharpness_edge`, `button_icons`,
`share_hunts`, `village_hunters`, `signal_bars`, `auto_climb`, `auto_connect`, `gather_icon`, `monster_shadows`, `show_hud`, `show_vitals`, `show_blade`, `show_names`, `show_map`, `show_items` and `show_items_place` in `struct rf_save_data`).
Other Modifications can add their settings to the same window
(`rf_add_setting`, `blob/menu.c`).

What it found (EU, and the same code on JP; `src/patches/menu.ts` and
`docs/code-loader.md` have the details):

- The quest and village START menus are EBOOT code on the HUD object (12
  entries in pages of six, and 14 in pages of seven), the last a placeholder
  that's always greyed and refused. Game hook 8 takes their label, choose,
  run and draw calls for Whetstone's entry (`docs/code-loader.md`).

The menu entry has been played in PPSSPP on EU, in the village. The game's
help bar for the placeholder is empty, so the entry clears it
(`docs/code-loader.md`).

## Sound volume

The Whetstone window's **Sound** tab has **Music volume** and **Effects
volume**, OFF and 1 to 7: the title screen's BGM LEVEL and FX LEVEL, which the
game has nowhere else (its Options in the village and in a quest have only
SOUND, the stereo mode). Not an option: it's on every disc with the START menu
entry. The levels are the game's own, not in Whetstone's save data, so the
title screen shows what was set in game and the other way round, and the
next save of any kind keeps them, for all three characters. What's playing
changes at once for the music; a sound effect takes the new level when it next
plays (looping ambience within two seconds), and changing it plays the
cursor's sound to hear it by. Checked in PPSSPP on EU, in the village and a quest:
OFF for both is silent, and the levels come back after a save and a restart.

What it found (`src/patches/sound-levels.ts` has the details): the levels are
bytes in the save (`+0x6ADDA`, `+0x6ADDB`) and words in the sound object, and a
volume is multiplied by level / 7 as it's set, so the blob gives the music's
two channels theirs again, and a fade under way its two ends. At OFF the sound
object's music level is -7, not 0: just as silent, but the volumes the game sets
meanwhile keep what they are, so a track that starts or fades at OFF comes back
right.

The villagers' voices have a reverb of their own, which the game adds past the
level, from the title's FX LEVEL too: at a low level they were mostly echo. It
goes down with the level now, and at 7 nothing changes.

## START menu pages

Both START menus are longer than the game's: a page has room for 12 rows in
the village and 10 in a quest, down the right side of the screen, and the help
bar is in the bottom left corner while the list shows. The entries features
add (`rf_add_entry`, `blob/menu.c`) are under the game's on the first page:
**Save game** ([Save anywhere](village.md#save-anywhere)), **Wishlist**,
**Hunt Statistics**, **Requests** and **Photo mode** in the village, and all
but Save game in a quest (Photo mode starts [photo mode](camera.md) without the
L+R+START chord, once the menu has closed). Past the first page's room, they go
under the second's. Choosing one closes the menu and runs it. Left and right
turn the two pages, and up and down go round a page's rows. The game's entries
keep their pages and rows, so the windows it opens beside a row (Reference's,
and in the village Player Info's, Guild Card's, Give Comrade's and Receive's)
still meet it. The quest's hint ("□ Map Zoom In") is under the longer list.

What it found (`src/patches/menu-pages.ts`, EU addresses, the same code on
every disc):

- The menus are two pages of the same size, the quest's 12 entries in pages
  of 6 and the village's 14 in pages of 7, and the cursor moves in
  `nav(list, &cursor, buttons, count)` (EU 0x0881BF80), called from each
  menu's input (EU 0x08848E3C, 0x08834B64), which goes round half of `count`
  rows. Hook 8 takes the call, and with entries added the moves are the
  blob's, with the game's cursor and page-change sounds
  (`sound(object, 0, 0x11, ...)`, EU 0x08883988). An added entry's cursor is
  past the game's last: 12 or 14 and its place in the order they were added.
- The list's draw (EU 0x08818C94, 0x0883488C) works out its page, its title's
  page count and its rows' greys from the cursor, so on an added entry the
  blob has it draw with the page's first in the cursor's place, and puts the
  cursor's bar right in the list's `box()` call (EU 0x08818D8C, 0x08834954),
  which hook 8 takes. There it also makes the frame as tall as a page has room
  for.
- The rows' labels are a loop of the page's rows (`slti`, EU 0x08818F40,
  0x08834AE0), which the loader makes 10 and 12. The label call is hook 8's
  already: past the game's rows the blob gives each its entry's name, or none.
- The help bar shows the message at the HUD's `+0x5FC`, which the cursor's
  move sets to the cursor: on an added entry the blob sets it to the
  placeholder's, which is empty, and prints the entry's own help in the bar.
- The village's 12 rows from the game's 40 down would end 8 above the screen's
  bottom, where a phone's navigation bar covers about 11. So the menu is a row
  (16) higher than the game's, with 24 free above and below: the loader changes
  the lists' templates (EU 0x0893AF8C, 0x0893AFA0) and Reference's (EU
  0x0893AFB4), Guild Card's and Give Comrade's (EU 0x0893B340, 0x0893B354),
  and the `li $a2, 40` of Player Info's and Receive's windows (EU 0x08839FA4,
  0x0883AB70). Whetstone's settings window goes up as much, and HUD width's
  keeps as much below it. The full screens the entries open, which don't show
  the list, stay where the game has them.
- The bar's window is a rect in the EBOOT (EU 0x0893B16C: 216, 200, 256 by
  64). The blob moves it left and a row up as the list is drawn and back after the menu's
  draw, so the screens that show the bar without the list (Gestures) have it
  where the game does.
- The hint under the quest's list is a function of its own (EU 0x08818F74),
  whose three `li $a2, y` the loader moves down 48.
- Choosing an entry (`select` 0) and running it (`run` returns 8 to close the
  menu) never reach the game's jump tables, which stop at 12 and 13 entries;
  the layer draws' tables are bounded too.

## Welcome window

Not an option: on every disc with the START menu entry, the first time a save
is played with Whetstone (a new hunter, or a save copied over from the
unmodified game), a window opens over the town once it has faded in. It says
what Whetstone is and where its settings are (START, then Whetstone), with
the disc's Whetstone version and the close button at its foot. Confirm, back or
START closes it; the hunter keeps still while it shows. It opens once a save:
closing it marks the save, so it stays shut once the game has been saved.
It's drawn like the harvest card, in the frame of the game's help bar.

How it knows (`blob/intro.c`, `src/patches/intro.ts`):

- Whetstone's save data (`docs/code-loader.md`, "Save data") gets a byte,
  `intro`: `rf_init` sets it due when it sets the data up, which is when the
  save has none (a new character's memset, or a save from a disc without the
  loader). A save that had the data before the byte has a 0 there, which
  `intro.c` takes as seen, so a hunter already playing Whetstone isn't shown
  it. Closing the window sets it seen.
- It's drawn on a call of hook 8: the town HUD's update (EU 0x0883433C on)
  draws its layers every frame, each from a call with the HUD in `$a0`
  (`move $a0, $s1` in the delay slot): layer 10 (0x08834664), which draws the
  village START menu (hook 8's village draw site is in it), then layer 11
  (0x088346D8), whose call (EU 0x088343DC) is this one's. `intro.ts` finds
  layer 10 from the menu's draw site, its one call, and the call after it,
  checking layer 11 sets the HUD's layer to 11 first.
- It waits for 45 frames of calm in a row: the town's HUD drawn, the village
  START menu shut (HUD `+0x111D`) and the pad's input lock (`+0x17`) clear,
  which the game's dialogues, shops and menus set. So it waits out the
  fade-in and a new hunter's first talks. While it shows it sets the lock
  itself and reads the buttons on the pad hook, as the Guild perks' chart
  does, until every button is up after it closes.

## Button icons

**Button icons** (`mods.buttonIcons`, `src/patches/button-icons.ts`, `blob/button-icons.c`)
redraws the PSP's ○ × △ □ L R START SELECT, wherever the game draws them
(its text's `~B` icons and the HUD), as another set's, and can be switched
in game from the START menu's Whetstone entry (PSP, Xbox, Nintendo, PS,
Keyboard). `xbox` is the buttons
PPSSPP maps them to by default: B A Y X, LB RB, Menu and View. `nintendo` keeps
the Xbox's places with a Switch's letters (A ○, B ×, X △, Y □) and L R + −.
`playstation` draws coloured shapes (blue ×, red ○, pink □, green △), L1 R1,
Options (≡) and a touchpad rectangle. `keyboard` draws outlined keycaps with
PPSSPP's default keys: X ○, Z ×, S △, A □, Q W, Space (START) and Enter (SELECT); its keys are
drawn from scratch (outline 1, white top, 200 shade, 148/117 front, letters in
73 grey) rather than on the painted-out button, and take the nearest palette
entries too. START and SELECT exist only on the HUD sheet. They are sprites 50-58 of the HUD
sprite table (EU 0x089391A8, 12-byte rows of u16 u, v, w, h, texture, set),
all on texture 0x8001: the second image of `system/resides.tmh` (256x256,
8-bit swizzled, RGBA8888 palette; JP file 18, EU files 30-34, one per
language). The stick (56) and d-pad (59) stay. `system/demo.tmh`'s fourth
image (JP 17, EU 25-29) repeats the faces, L and R from (104, 144) in the
same art; what draws those isn't known, and they're redrawn too. Every
palette entry of the HUD sheet is in use, so nothing is added: each button
is the PSP one with its symbol painted out in its own body colour, and the
letters take the palette's nearest green, red, blue and yellow. A sheet is
drawn on only if its icons hash to the EU or FUC art (`PSP_ART`). The EU
file list's best fit for the system files (`filelist-eu.json`) names EU
33 and 34 `connect` and `demo`, but both hold `resides.tmh`, like 30-32.
At run time the blob finds the HUD sheet the way the game does. The sheet is
resident: `resides.tmh` is set 0 of the game's table of resident texture
files, whose base the EBOOT keeps in a global (EU 0x09A0B540, US 0x09A0B680,
JP and FUC 0x09A07280). The texture lookup (EU 0x088314A0) loads it for an
ID with 0x8000 set, which is how it's found (`RESIDENT_SETS_WORDS`). The
table holds 512 entries of u32 set, file, size from base + 0x83C030; the
sheet's pixels are 0x20 into the file's second image, which follows the
first (at +0x10) by the first's size (EU 0x09156A60, FUC 0x091527A0). The
game works this out on every draw and keeps no pointer to the pixels, and nor
does the blob: the table lists the file before it's read in, so on a slow disc
or memory stick an address kept from then came from an older file's sizes, and
the icons were drawn on the NOW LOADING picture, the file's first image. It
looks each frame, and draws only once both images are the sizes they should be. Once a
frame (the pad hook) the blob compares two words of the icons with the
chosen set's and writes the 8 icon cells when they differ; the START menu
and Swap × and ○ write them at once.

## Faster held D-pad

`mods.fastRepeat`: holding a direction in a menu starts repeating after 8
frames (267 ms) rather than 13 (433 ms), and then repeats every 2 frames
(15 a second) rather than every 3 (10 a second). Long lists, the Item Box
and shop quantities scroll faster. A static patch of two words in the
EBOOT's pad read, no blob code.

What it found (the EBOOT, EU; US, JP and FUC have the same code elsewhere,
which `src/patches/menu-speed.ts` finds by its words):

- The pad read (EU 0x08868F50) keeps the held, pressed, released and
  repeating buttons (EU 0x08A62C68 to 0x08A62C74). While the held buttons
  stay the same, the pad's `+0x14` counts frames; at 13 (`slti $at, $v1, 13`,
  EU 0x088693A4) the held buttons repeat and the count goes back to 10 (`li
$v1, 10`, EU 0x088693B0). The patch makes those 8 and 6.
- Menus read the pressed buttons and the repeating d-pad through one function
  (EU 0x0884FB6C, 93 calls); a few menus in town and in quests (`game_sub`) read the repeat word
  themselves, so they repeat faster too. Seen in PPSSPP on the EU disc: holding ↑ on a shop's quantity
  went from 1 to 58 in four seconds, not 38.

## Instant NPC text

`mods.instantText`: what people say in the village and the Gathering Hall
(shops, the Guild, the Chief) shows a whole page in the frame it opens, not
a letter at a time, so one × turns each page where it took two (one to
finish the page, one to turn it). A static patch of six words in the EBOOT,
no blob code.

What it found (the EBOOT, EU; US, JP and FUC have the same code elsewhere):

- The town's talk window (EU 0x0883095C, called only from `lobby_task`, 20
  calls) shows a letter for every 3 frames (`li $a1, 3`, EU 0x08830A58),
  and waits 15 after a full stop or a question mark (ASCII or full width)
  and 8 after a Japanese comma, so a 115-letter shop greeting took about 12
  seconds. × shows the rest of the page and the next × turns it.
- The patch makes each wait 0, so every letter of the page shows at once.
  Seen in PPSSPP on the EU disc: the greeting showed whole, and one × opened
  the shop's Buy and Sell.

## Light sensitivity mode

**Light sensitivity mode** (`mods.lightSensitivity`,
`src/patches/light-sensitivity.ts`, `blob/light-sensitivity.c`) hides
full-screen whiteout flashes such as Flash Bombs and Gypceros's head-crest
flash while leaving their gameplay effects unchanged, and can be switched
in game from the START menu's Whetstone entry.

- The stage object keeps a 16-bit flashbang state at `+0x3A0` (0 off, 1 fade
  in, 2 solid white, 3 fade out over 90 frames at `+0x3A2`), updated in
  `EBOOT.BIN` (EU `0x088CB004`).
- Its post-scene draw routine (EU `0x088CBD20`) checks `+0x3A0` at its second
  word and returns at once when it is 0; otherwise it emits GE commands for a
  480×272 white quad over the scene.
- `RF_HOOK_FLASH` (`11`) hooks the entry of that draw routine and clears
  `+0x3A0` when the setting is on.
- The blob's own flashes ask `rf_light_sensitivity_on`: the damage numbers'
  strobe, the pact window's and the white flash of a
  [cook-off](chef-cook-off.md)'s shouts.

## Swap × and ○

**Swap × and ○** (`mods.swapConfirm`, `src/patches/swap-confirm.ts`,
`blob/swap-confirm.c`) trades confirm and back: a European disc confirms on ×
and backs out on ○, a Japanese one the other way round, and this lets a player
have the one the disc doesn't. Menus, prompts and talking to people swap; the
hunter's actions (attacks, rolls, gathering, carving, the Supply Box, the item
bar) keep the disc's buttons. It can be switched in game from the START
menu's Whetstone entry and is off unless the disc's option or the save says
otherwise. It runs from boot, the title menu, Options, Download and Install
included, with the disc's option until a save is loaded and the save's after.

- The game has no setting for it. Each menu and prompt tests the pad's bits
  with an immediate (`andi v0, v1, 0x4000` for × on EU and US, `0x2000` for
  ○ on JP) in the EBOOT and every overlay, and the hunter's actions test the
  same bits. The EU release traded confirm and back test by test and left the
  actions as JP has them, so trading the bits in the pad read (as this first
  did) traded the actions too.
- So this trades what the EU release traded. `src/patches/swap-confirm-sites.ts`
  lists those tests (generated): every instruction with an immediate holding
  one of the two bits (`andi`, `ori`, `xori`, `addiu` from `$zero`), lined up
  with the other disc's by the code around it, where the other disc's has the
  bits traded. An EU or US disc has 740: 261 in the EBOOT, 262 in `lobby_task` (the
  town, talking to people included), 40 in `game_sub`, 9 in `game_task`
  (against its 66 the two discs share, the hunter's; one of the 9 is shared too,
  and was added by hand: the Veggie Elder's text, which goes on at × on every
  disc, and which a JP or FUComplete disc, with its 8, leaves alone), 29 in `edit_task`, 76 in
  `arcade_task` and the title's overlays: 7 in `demo_task` (Press START, the
  Game Menu and, on EU, the boot notice), 3 in `option_task`, 34 in
  `download_task` and 19 in `install_task`; a JP or FUComplete disc has 737
  (6 and 2 in the first two). EU and US have them at the same offsets, and JP
  and FUComplete likewise.
- The blob gets each site's address and which button the disc has in it
  (`rf_swap_sites`, about 3.7 KB: a file's first address, three bytes a site,
  the disc's words, and the branch before each site in a delay slot). On the pad hook, every frame before the game reads the pad, it
  writes each with its bits traded while this is on, and the disc's button
  while it's off, then writes back the data cache and drops the code cache.
  An overlay loaded again has the disc's words, and gets traded on the next
  frame. The overlays share their load address, so a file whose sites aren't
  at least three in four tests (`andi` and the like, with one of the bits) is
  another overlay's code, and is left alone, as is a single site another
  feature changed.
- PPSSPP before 2.0 (to 1.20.4) needs more than the words traded and
  `sceKernelIcacheInvalidateAll`, the only call the game has for it: it drops
  just the compiled blocks whose words changed, and doesn't count a block's
  last delay slot among them (its `originalSize` leaves it out). 282 of the
  sites are in one, such as the START menus' own back (EU 0x08834C70, after a
  `beqzl`), Status's and Reference's. A screen opened before the setting was
  switched kept the disc's button: Status couldn't be left, and Reference only
  with START (seen on EU and US). So after a trade the blob also changes the
  branch before each of those, drops the code, puts the branch back and drops
  it again. The branch may itself be hidden under PPSSPP's own word for a
  block's start (an emuhack), so the table has it. Seen on PPSSPP's JIT from
  before that change, EU and US: every screen of the village's START menu but
  Save game opens and backs out after switching on, and after switching off again.
- Whetstone's own menus test the confirm and back masks the patches found on
  the disc; they trade them through `rf_swap_mask` (`blob/runtime.c`), and choose
  their icons by the disc's, which the texture trades (below). Its controls
  that aren't menus (photo mode's △ ×, □ ○, Easy gathering's hold) keep the
  buttons, and the icons in their help follow (`rf_face_glyph`).
- The icons in the game's text (`~B00` ○, `~B01` ×) and HUD are cells of the
  HUD sheet, one texture (see [Button icons](#button-icons)). The HUD sprite
  table's rows 50 and 51 name those cells, but the text doesn't read them, so
  swapping the rows leaves a prompt's icon as it was (seen in game).
  `blob/button-icons.c` writes each icon set into that texture; with this on it
  writes the set with its circle and cross cells traded, and follows the setting
  as it changes. That code goes in with the START menu, so a disc without the
  menu, or where Button icons can't be applied (a HUD sheet that isn't the
  PSP's art), swaps the buttons and not their icons. The title screen's copy
  of the faces (`system/demo.tmh`) isn't in that texture and stays as it is.
- Training and tips text that names ○ or × for an action shows the traded icon.
- The setting is in the save, and most features register their hooks once a
  save is loaded. This one's pad callback registers at boot too (see "Load
  moment" in [code-loader.md](code-loader.md)): until a save is loaded
  (`rf_save_data()` is 0) it follows the disc's option, and the title menu,
  Options, Download and Install, which are all before the save, swap with it.
  The save's choice takes over when it loads.
  The first pass after each load checks every loaded file even with it off: the
  EBOOT may still have the words traded for the character played before.

## Colour-blind mode

**Colour-blind mode** (`mods.colourBlind`, `src/patches/colour-blind.ts`,
`blob/colour-blind.c`) is for colour-blind players. What the game tells by
colour alone gets colours further apart, for red-green (`redGreen`) or
blue-yellow (`blueYellow`) colour blindness: the sharpness bar and the glow on
the quest's blade, item and equipment icons, and the text colours of damage
numbers and rarities. The reward screen's categories have their own sets
(`blob/reward-colors.c`), and so do the gathering nodes on the area map
(`mods.nodeMap`), which are pictures: they keep the disc's setting whatever is
chosen in game. Monsters, maps and effects keep their colours.

In a quest a letter beside the blade gives its sharpness: R, O, Y, G, B, W
or P. The game draws one blade for yellow to purple, and only its glow
differs.

- The EBOOT reads these colours from tables as it draws: the sharpness bar's
  seven (EU `0x0893AC9C`), the blade's glow (`0x08938860`), eleven item tints
  (`0x0893AA5C`), the equipment icons' tints by rarity, then dimmed
  (`0x0893AECC`), and the text's `~C` colours (`0x08931B3C`). They're the same
  bytes on EU, US, JP and FUC, which is how they're found.
- The text printer copies the `~C` colours when it's made, to `+0x168`, red
  first, so the blob changes both.
- The blob writes the chosen set over the tables when a save is loaded and
  when the setting changes. `off` writes the disc's own colours back.
- A Gunlance's shells and a Hunting Horn's notes start 12 pixels right of the
  blade; the letter fits in the gap.
- Every colour keeps its name: it stays near its own hue and is told apart
  mostly by how light it is. `test/colour-blind.test.ts` simulates each kind
  (Machado et al. 2009) and requires an OKLab distance (× 100) of 12 between
  any two colours seen together, 8 for the reward categories' see-through
  tints. It also requires contrast with black, the sharpness bar's background
  and near the windows': 3 for sharpness, 4 for icons and 4.5 for text, or the
  game's own for water's blue. The game's own sharpness blue and purple are 0.9 apart to a
  red-blind player.
