# Boot, saves and online play

## Faster start

`boot.skip` (Modifications → Boot in randomfu's web app): what the game shows from
power-on. `normal` is the game's own: on EU a language choice, then a
"Checking for Memory Stick Duo" read that autoloads the options and waits on
"Auto-loaded Game data.", a health notice, two logos and the intro movie
before Press START, then the title menu, Load Game's list of saves, "Load
this character?" and its confirmation.

- `title` goes from the autoload straight to Press START. The EU language
  choice is taken out (the game keeps the PSP's language), and the autoload's
  message is confirmed on its first frame.
- `village` goes on into the village with the hunter in the slot the game
  saved last (the game records it; else the first slot with a save), on a
  black screen with no button to press. A cold boot skips the autoload, so
  the save is read once, by Load Game: in PPSSPP about 1.7 s from the
  language choice's end to the village loading, against 3.7 s when the boot
  autoload ran too. Holding START, L or SELECT from power-on (while the save
  is read) fades in and shows Load Game as normal, to choose another slot or
  cancel to the title menu; once the list is up it's confirmed at once, so a
  later press is too late. A
  message (no save, a broken one) fades in too. Load Game from the title
  menu always shows the list.

Both are data patches of `demo_task.ovl` and `cont_task.ovl`, with no blob
and no code loader. The save loads exactly as
from the title menu (the same memcpy, which the code loader hooks), so the
blob and the START menu's settings load as ever. Played on EU in PPSSPP. JP
(FUC) builds (every address is found by signature, and its code was checked
against EU's) but hasn't been played.

What the game does (EU addresses; JP's in brackets where they matter):

- A task manager (`*0x08A8B1E8`) runs one task a slot. A task's handler is a
  pointer to member, `{0, -1, function}`, copied into the task at +4; a
  handler ends its task by setting byte +0x11 to 1 and +0x18 to the next
  task's ID. Task 2 is boot and the title screen (`demo_task.ovl`, loaded at
  EU 0x09A5F200, JP 0x09A5A580), task 3 the title menu, task 5 Load Game
  (`cont_task.ovl`, at the same address), task 10 the village.
- Task 2's handlers come from a table (EU 0x09A61B80, JP 0x09A5BD80): the
  language choice (EU only), two resource loads, the load step (EU
  0x09A5F670), then the notice (EU only), logos and movie, each followed by
  Press START (EU 0x09A60258). The second resource load goes on to the load
  step on a cold boot only (else to Press START), and sets the fade's state
  (`*0x089CC01C` +0x1C) to 0, keeping the old one, black, at +0x30 for the
  load step to put back. That load also switches the NOW LOADING display
  (`*0x089CC434`) on, which the load step switches off (EU 0x088B97A0: it
  clears the display's flags, at +0x30000-0x6CF8 on); nothing after does, so
  a screen that skips the load step shows it over everything. The load step autoloads with the select object
  (EU 0x088BE550; "Auto-loaded Game data." is its state 5, a 90-frame
  countdown or confirm), fades out, and applies the save's options to their
  working copy (EU 0x088572E8, JP 0x08857210: `save+0x6ADD8` on to
  `+0x6AF1C`). Task 2's EBOOT code sets the save's byte +0x494; the title
  menu's EBOOT stub (EU 0x0887F690) puts its cursor on Load Game while it's
  set, then clears it. Nothing else reads it.
- Load Game polls the select object (EU `*0x09A44C60`, its function EU
  0x088BC7F0, JP 0x088BF3F8) once a frame. Its state (+0xC): 0 and 1 read
  the saves (EU about 0.4 s in PPSSPP), 8 waits for the read to be
  processed (about 0.5 s) and puts the list's cursor on the slot saved
  last, 2 opens the list, 3 is the list, 4 "Load this character?" with Yes
  chosen, 5 its confirmation, 6 and 7 copy the slot into the save, 9 and up
  messages. States 3 to 5 wait for confirm in the frame's pressed buttons
  (EU 0x08A62C6C, held 4 bytes before; JP 0x08A5DD3C): × on EU, ○ on JP.
  Its byte +0x964 is a copy of an option byte (`save+0x6ADDC`, which the
  autoload reads): set, state 8 skips the list's opening animation and the
  hunter previews, and state 6 doesn't wait 41 frames. Once loaded, Load
  Game fades out, then (EU 0x09A5F5B4) runs its post-load step on the save.
  Its windows draw over the fade.

How Whetstone changes it (`src/patches/boot.ts`), new code in the overlays'
padding:

- Both: the autoload's call goes through 9 words that add confirm to the
  pressed buttons in its state 5. On EU the language choice's fade-in and
  fade-out calls and its wait for confirm are taken out. The load step's
  next handler becomes Press START.
- `village`: the load step's own table entry gets a 13-word handler that
  puts the fade's state back, switches NOW LOADING off and ends task 2 with
  next = 5. In Load Game:
  - its fade-in and its fade-out after a load go through 8 words that skip
    them while +0x494 is set;
  - its poll goes through 26 words: while +0x494 is set and a flag word of
    theirs isn't, they set +0x964 and add confirm in states 3 to 5; START, L or SELECT held
    in those states, or a message, goes to 18 words that set the flag,
    clear +0x494 and fade in, so the menu is the player's;
  - its post-load call goes through 5 words that apply the options first.
- Load Game's padding is 58 words on EU and JP, which these 57 fit.
- Tested on the CPU in `test/boot.test.ts`, with each state, the held buttons, the title
  menu's case and JP's ○, and traced in PPSSPP from the task slots, the
  select object, the fade and the options.

## Last played

`boot.lastPlayed`: on the character select screen, a tab on the top edge of
one card reads "Last played": the character last saved. A character loaded
and left without saving doesn't take it. The save screens draw the same cards,
so it shows there too. `src/patches/last-played.ts` finds the code and
`blob/last-played.c` draws the tab, with the file's layout from
`blob/save-file.h`.

What the game does (EU addresses; the code and the cards' places are the same
on EU, US, JP and FUC):

- The save file is read whole into a buffer of the select object's
  (`*0x09A44C60`, `+0x94C`). Its `+0x24` is the slot saved last, from 1 (0
  for none), which only a save (EU 0x088BB3E0) and a new character's first
  (EU 0x088BC4BC) set. Load Game puts its cursor there.
- The slots start at `+0x1000`, 0x6B100 bytes each, with the name first (8
  UTF-16 characters) and a used flag at `+0x12`.
- One routine, `cards(select, file)` (EU 0x088C0940), draws the three cards
  every frame: each one's window (EU 0x088BA5BC, 152 by 64 from x 12, y 56,
  124 and 192), its text, then a used slot's name with the plain print (the
  call at EU 0x088C0AEC, JP 0x088C3440).

After the three cards the same routine draws the selection highlight over the
chosen one (the call at EU 0x088C0B88), which would tint a tab drawn before
it.

Hook 8 takes both calls. At the last saved slot's name the blob notes where the
name goes, and at the highlight's call it has the game draw the highlight,
then draws the tab with two fills (the frame's orange round a dark one) and the
text over the card's edge. It isn't on the name's row because 8 full-width
characters on JP fill that. The screen
comes before any save is loaded, so `rf_init` registers this callback at boot
too ([Load moment](code-loader.md#load-moment)).

## Hunters on the character select screen

The screen's hunters wear what Whetstone draws them in once loaded: the layered
armor worn, its weapon and dyes, and no helmet with Hide helmet on, each by their
own save slot. `src/patches/save-preview.ts` finds the code,
`blob/save-preview.c` says which slot, and the Wardrobe and Hide helmet
(`blob/wardrobe.c`, `blob/helmet.c`) answer from it.

What the game does (EU addresses; the code is the same on EU, US, JP and FUC):

- In the select object's state 2 a step (EU 0x088C0E58, called at 0x088BCBFC) runs every
  frame until the hunters are built. It copies each used slot's looks and
  equipment from the file to player record n, the slot's number, and loads the
  parts with the quests' part loader, so every question goes through the
  getters by record that Hide helmet and the Wardrobe already hook.
- No save has loaded then, or the one loaded is the last one played: whose
  record is the local hunter's says nothing here.
- The states after it draw them with EU 0x088C1178, once a frame.

Hook 8 takes the step's call and one of the drawing routine's (EU 0x088C1260),
and the screen counts as up for 8 pad frames after either. They're told by their
site: the town moves its hunters with the second one's target too, and other
features hook those calls. The three features' callbacks are registered at boot
as well (`rf_init`, `RF_BOOT`), before any save has loaded.

## Save folder

Every disc Whetstone writes saves in a folder of its own (not an option;
`applyMods` always does it, randomfu's discs too): `SAVEDATA/WHSTONE_EU`,
`WHSTONE_US`, `WHSTONE_JP` or `WHSTONE_FUC`, where the unmodified game uses
`ULES01213`, `ULUS10391` or `ULJM05500`. A patched disc never reads or
overwrites a vanilla save, and the four discs don't share one. To carry a
hunter over, copy the files from the old folder into the new one.
`src/patches/save-folder.ts` does it.

The game saves `MHP2NDG.BIN` in a folder `sceUtilitySavedata` names by
joining two strings of its parameter block: the game's name, a copy of its
disc ID in the EBOOT (EU 0x089B4DB8), and the save's, the `<>` after it
(0x089B4DC4), which stands for none. Four places (save, load, check, delete)
`strcpy` both in. The patch finds the ID as the one followed within 16 bytes
by `MHP2NDG.BIN`, writes `WHSTONE` and `_EU` over its 12 bytes, and points
the four loads of the `<>` that follow a load of the ID at the second. The
other copies of the ID (the data install's `...DAT`, which no Whetstone disc
reads (see [No data install](#no-data-install)), a game ID the network code
uses, Freedom's `ULES00851`) stay, and so does the `<>`, which other places
use.

On an EU, US or JP disc whose code was changed so the loads aren't found, the
whole `WHSTONE_EU` goes over the ID instead: PPSSPP still saves apart from the
unmodified game, and the log says a PSP or a Vita can't save.

The two names matter on a PSP or a Vita. The firmware's savedata utility
takes only A to Z and 0 to 9 in the game's name, and refuses anything else
before it looks for a file: 0x80110308 for a load, 0x80110388 for a save,
0x801103C8 for the size check at startup. Discs up to 2026.12.22 gave it
`WHSTONE_EU` whole, underscore and all, so they could neither load nor save
there (a Vita player reported "load failed 80110308"). PPSSPP doesn't check.
The save's name may have an underscore, and the folder is the same, so saves
made in PPSSPP carry on. Checked by running the code of firmware 6.61's
`savedata_auto_dialog.prx` that checks the names, joins them and picks the
error, on what each of the four discs' code fills in: every request was
refused before and is taken now. Not yet seen on hardware.

FUComplete is told apart from JP, which shares `ULJM05500`, by the loader its
EBOOT reads: `disc0:/FUC/PRELOAD.BIN` (1.4.0) or `disc0:/FUC/loader.bin` (1.3.0
to 1.3.1). That loader (1.4.0's is installed in `SAVEDATA/FUCDAT` on the memory
stick) runs at boot and copies `ULUS10391`
(or `ULES01213`) over the game's three copies of the ID, so a name written
there is lost, and a FUC hunter shares the US save's folder. On FUC the
names go in four words of padding after a function's return (0x0880CE70:
nothing jumps, branches or points to it), and the `lui`/`addiu` pairs that
load the ID point there too. The patch finds the padding and the pairs
itself; the ID's string is left for the loader to overwrite.

FUComplete 1.2 and older have no loader: `ULUS10391` (or `ULES01213`) stands in
the ID's place in the EBOOT of a disc that says `ULJM05500`, which is how the
patch knows them. Only the save folder does; elsewhere they're taken for JP. So is
their Japanese build, which keeps the ID: it saves in `WHSTONE_JP`, as before.

Discs up to 2026.12.24.3 knew only FUComplete 1.4.0, so a hunter from an older
one is elsewhere, and its files need copying into `WHSTONE_FUC`:

- 1.3: Whetstone's names went over the ID, and the loader put `ULUS10391` over
  them. From 2026.12.23, when the name became two, the save's name starts at the
  ID's ninth character, its last digit: `ULUS103911` (`ULES012133` with
  FUComplete set to EU saves). Before that, `ULUS10391` or `ULES01213` itself.
- 1.3 set to JP saves, which leaves the ID alone: `WHSTONE_JP`.
- 1.2 and older in English, where no ID was found: `ULUS10391` or `ULES01213`.

The hunt history (`HUNTS_<ID>.BIN`) of a 1.3 disc was in `WHSTONE_JP` whatever its
saves, if that folder was there.

The site's disc check says so when such a disc is updated (`saveFolderMoved`).

## A save file changed since

The game stamps its save file with the time at each save, and keeps the stamp
of the file it last loaded or saved. To save, it reads the file again and
compares: if they differ, it says "The Memory Stick Duo used to start this
game is not inserted." and saves nothing, however often it's tried. Any save
from outside this session does it: a savestate loaded after a later save, a
second PPSSPP on the same memory stick, a folder that was synced or put back.

So every Whetstone disc with the START menu entry saves anyway when the
hunter's slot of the file still holds the same hunter: the same 8-byte ID,
which the game makes with each hunter for their Guild Card (save `+0x679A0`),
so one remade under an old name isn't replaced, and one renamed since
([Change Name](hunter.md#changing-the-name)) still is (not an option; `blob/save-check.c`, `src/patches/save-check.ts`). The game copies the
hunter over its own slot of the file it has just read, so the other two slots
keep what the file has. So do the five words of flags the three hunters share
(file `+0x10`, save `+0x6ADE8`): the blob adds the file's to the save's first,
as the game's other saves do. The options are the ones in play. A later save of the same hunter is replaced, as the
savestate's is the one being played. With an empty slot or another hunter in
it, the game's message stays, and so it does when there is no save file at
all, which shows the same one.

The check is `stamped(dialogs)` (EU 0x088C0554, the same 16 words on all four
discs), called once, by the save (0x088BC37C), and hook 8 takes the call. It
compares the save dialogs' object's `+0x980` with the file's `+0x16A0E0`.

## No data install

Every disc Whetstone writes reads all its files from the disc, never from a
data install on the memory stick (not an option; `applyMods` always does
it, randomfu's discs too), as FUComplete already does.
`src/patches/data-install.ts` does it.

The game's Options can install most of DATA.BIN (6339 of its 6657 files,
577 MB, the overlays left out) into `SAVEDATA/ULES01213DAT`
(`ULUS10391DAT`, `ULJM05500DAT`), and the choice is kept in the save. Which
files go where is worked out at boot from the disc in use: a file is
installed if its entry in the EBOOT's table of SHA-1s (EU 0x08979804, 20
bytes a file, of the decrypted file) isn't zero, packed in order into files
of at most 0x370000 bytes. Before each file the loader thread reads the
save's byte (EU 0x0884DEE4) and, if it's set, reads the file from the
install; it checks the SHA-1 on only about one load in 20, and a failed
check or open turns the install off, shows a system message and reads the
disc.

Whetstone edits files in place and its code is in overlays, which are never
installed. So a hunter copied over from the unmodified game with the
install on (and its install on the memory stick) got Whetstone's code with
the vanilla copies of the files it edits: Pokke's Item Box, the button
icons and quest changes were gone. Seen in PPSSPP headless with a vanilla
install written to that layout and the save's byte set: the files came from
the install and held the vanilla bytes, and from the disc with the byte
clear. The install gains nothing for Whetstone anyway: its discs are ISOs on
the memory stick (or a host disk), so there are no UMD seeks to save, and
in PPSSPP the village loaded no faster with it.

The patch turns both reads of the byte into `li $v0, 0`, the loader's and
the Options toggle's (EU 0x08839C88, which starts an install when it's
on), as FUComplete's EBOOT has them (JP 0x0884DE28 and 0x08839D04). So
nothing is read from an install, even for a save that has it on. The loader's read is also one of the words
[Faster loading](loading.md#faster-loading) changes, to the same word, so
either patch alone keeps the install out; this one also covers discs
without Faster loading.

And the title screen no longer offers it, or DOWNLOAD, as on FUComplete:

- The Game Menu (`demo_task.ovl`, EU 0x09A61530) lists NEW GAME, CONTINUE,
  GALLERY and OPTIONS: its four counts of six entries (the wrap up, the
  wrap down, the confirm's jump table and the drawing loop) are four.
  DOWNLOAD and DATA INSTALL were the last two, and each only started a task
  of its own (`download_task.ovl`, `install_task.ovl`, next tasks 8 and 9).
  DOWNLOAD asked to connect and fetched event quests and bonus content from
  Capcom's servers, long gone. Downloaded quests already in a save are read
  from the save as before. A save left with the cursor on either shows none
  picked until it moves. The four are spread over the place of the six: the
  first at y 88, not 70 (EU 0x09A61948), and 40 apart, not 32 (0x09A61B38),
  the same words as FUComplete's `demo_task.ovl` has.
- Options (`option_task.ovl`) has its DATA INSTALL row taken out, between
  BACKGROUND LOADING and DEFAULT SETTINGS: eight rows on EU and US, seven
  on JP (no LANGUAGE). The cursor's up and down step over it, and the
  drawing loop's step moves on two rows there but the line only one, so
  DEFAULT SETTINGS moves up. The rows keep their numbers, so each setting
  and its help is as it was. The new code (19 words) goes where the game
  started the install from that row, which the cursor no longer reaches.

With neither task left to start, the EBOOT code only they reach is
[room for the code loader's cave](code-loader.md#the-cave): 17278 words
(69 KB), from the download's first function to the function after its
last (EU and US 0x088DEE1C to 0x088EFC14, JP 0x088E2104 to 0x088F2EFC,
found by those two functions' words and the distance between them). On the
real EU, US and JP discs `test/data-install.test.ts` reads every overlay
but those two and the EBOOT for anything that could reach it: a jump,
branch or word with an address in it, or a `lui` an `addiu`, `ori`, load or
store makes one of. The only such are three tail calls from the function
just before it, which is itself called from inside it only. With
Whetstone's defaults no patch writes into it, and the loader still fits the
cave, so none of it is used yet. The rest of the two tasks' EBOOT code
(about 1900 more words in smaller pieces, not checked as closely) and their overlays in DATA.BIN
are left as they are.

FUComplete discs already have all of this and are left as they are. Found
on all four discs (EU and US at the same addresses); played headless on EU
(the loader with an install on the memory stick, both menus) and JP (both
menus, with every setting at its default, so DEFAULT SETTINGS is skipped
too), not on a real PSP. The four-entry Game Menu was seen headless on EU.

## Game ID

Every disc Whetstone writes has `DISC_ID` `WHST00001` in its `PARAM.SFO`
(not an option; `applyMods` always does it, randomfu's discs too), where
the unmodified game says `ULES01213`, `ULUS10391` or `ULJM05500`. PPSSPP
keys a game's cheats, savestates, per-game settings and textures by that
ID, so a patched disc doesn't share them with the unmodified game, or
FUComplete (also `ULJM05500`) with JP. One ID covers every region on
purpose: players patch the disc they play, and a cheat or savestate is
only good for the build it was made on. The ID no longer says the region,
so it goes in the field's spare bytes after the ID's NUL
(`WHST00001\0eu\0`; the field holds 16), and `loadGame` reads it back, so
a Whetstone disc still loads. `src/patches/disc-id.ts` rewrites the field
in place; the save folder (above) is the game's own copy of the ID and is
patched separately.

The same patch gives `PARAM.SFO`'s `TITLE`, the name PPSSPP's game list
shows, the game's name, `WHETSTONE` and Whetstone's version: `MONSTER
HUNTER FREEDOM UNITE WHETSTONE <version>` (for example `… WHETSTONE
2026.12.09`) on EU, US and FUComplete discs, `MONSTER HUNTER PORTABLE 2nd G
WHETSTONE <version>` on a plain JP disc. The unmodified game says `MONSTER
HUNTER FREEDOM UNITE™` (JP: `MONSTER HUNTER PORTABLE 2nd G`), FUComplete
`MONSTER HUNTER FREEDOM UNITE COMPLETE v1.4.0`. Every disc's field holds 128
bytes, a NUL-terminated string (format `0x0204`); the title is written in
place and its length updated, and a field of another format is left alone.
A title or game ID that doesn't fit is reported as "isn't in this image",
so `pnpm check:discs` fails.

## No online play

Every disc Whetstone writes is offline but for [online
play](multiplayer.md#online-play) (EU, Whetstone's server only), and so is
every randomfu disc, which goes through Whetstone's mods: a modded or
randomized disc plays a different game from anyone else's, so it doesn't
meet other hunters ad hoc (the Gathering Hall, the Training School) or reach
the download servers. It isn't an option; `applyMods` runs it on every disc
without online play. `src/patches/no-online.ts` does it.
Test builds can keep the network too ([Online](multiplayer.md#online)).

What the game does (EU addresses; found statically on the EU and JP discs):

- Before and during network play it reads the WLAN switch with
  `sceWlanGetSwitchState` (1 is on). The EBOOT polls it (EU 0x088ABE58,
  keeping `state == 1` at `+0x176`), and `lobby_task`, `game_sub` and
  `arcade_task` test it before going on, or flag the session to end (EU
  `*0x09A0B544 + 0x1AFC`) when it's off, as when the switch is flipped
  mid-session.
- The network starts with `sceNetInit`, in the EBOOT's net state machine
  (EU 0x088AC66C, which goes on to `sceNetAdhocInit` or `sceNetInetInit`
  and their control libraries) and once in `lobby_task`. A negative result
  puts the state machine in its error state (2).

The patch finds the two imports' stubs by NID and replaces every `jal` to
them, in the EBOOT and every `overlay/*.ovl`, with the result: the switch
reads 0 (off), so the game takes its own WLAN-off path, and `sceNetInit`
returns 0x80410000, so the network can't start even where the switch isn't
read. The calls' delay slots only set up arguments and still run. That's
22 calls on EU (5 in the EBOOT) and 19 on FUC (2). Since it changes the
EBOOT, every disc has the decrypted EBOOT (most did already: Poogie's luck,
on by default, patches it too).

Not yet played: what the Gathering Hall and the Training School show with
the switch off, and that single player in them still works, are unchecked.

This covers the disc, not the save. HunterVerse and similar services tunnel
PPSSPP's ad hoc traffic, so a Whetstone or randomfu disc can't reach them, and the game
can't tell them from any other network. A hunter copied from a Whetstone disc's save folder
into a vanilla disc's loads there and can go online from there. Saves are left
as they are on purpose: the save file is encrypted and never leaves the
player's machine, so a hidden "made with randomfu" mark is something no
server could check, and a visible one (on the Guild Card, say) or a separate
save folder hasn't been done. randomfu's FAQ (`apps/randomfu/faq.html`)
asks players not to.

How online play could come back, through a server only Whetstone players
use, is in [Online play](online-play.md).
