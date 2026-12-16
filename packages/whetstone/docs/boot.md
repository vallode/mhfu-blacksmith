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

## Faster loading

`boot.fastLoads`, on by default. Every DATA.BIN file loads without being
deciphered: the disc stores DATA.BIN without its cipher, and the game is
patched to read it as it is, as FUComplete's disc does. A data install on
the memory stick isn't used. `src/patches/plain-data.ts` does it; FUComplete's
disc is left as it is, as it does all this already.

Measured headless on EU (PPSSPP 2.0, a disc with only this patch against
the original, from the same savestates): a quest's departure, from □ at the
gate to the camp's HUD, takes 4.3 s instead of 5.1 s with instant reads,
and 7.3 s instead of 8.2 s with PPSSPP's simulated UMD timing; ending a
quest's reward screens to standing in Pokke takes 0.8 s less. A PSP's
CPU is slower than PPSSPP's, so it should save more there. The patched disc
boots, loads the village and the game's screens the same as the original on
EU, US and JP (and a full Whetstone EU disc boots into Pokke with its blob).
Area changes go through the same loader; not timed.

What the game does (EU addresses; US has the same, JP's are in
`PLAIN_DATA_SITES`; FUComplete's patches were read from its EBOOT):

- The loader (its object is `*0x089CC434`) reads DATA.BIN 128 KB at a time
  on one thread, and a second thread takes each chunk off the cipher
  (`jal 0x0884EA1C` at 0x0884E9F8) before the next read starts. Only when
  the request's "encrypted" byte is set, copied from the loader's
  (`loader + 0x30000 - 0x434`, set to 1 at 0x0884DB70 as it starts).
- The same byte turns on an integrity check: 5% of requests (a random
  number mod 100 under 5, 0x0884EFA4) SHA-1 the file once it's off the
  cipher and compare it with the EBOOT's table of every file's hash
  (0x08979804, 20 bytes a file; 5,832 of EU's 6,657 entries match its
  disc, the rest are zero). A file that doesn't match sends the loader back
  to the disc (state 7) and is read again. The files Whetstone edits never
  match, so before this they were re-read now and then.
- Three more calls take bytes off the cipher whatever the byte says: the
  table of contents and a table after it, as the loader starts (0x0884D964,
  0x0884D9B4), and a synchronous read (0x0884EEC8).
- The data install (Install Data on the title menu) copies DATA.BIN's files
  into `ms0:/PSP/SAVEDATA/ULES01213DAT/%08d`, and the loader reads them from
  there instead of the disc while the byte at `*0x089CC438 + 0x70000 -
0x5222` (read at 0x0884DEE4) says the install is there. An install holds
  the files of the disc it was made from, so an unpatched game's install
  would also have given a Whetstone disc the original of every file it edits.

The patch stores 0 in the "encrypted" byte, which skips the chunks' cipher
and the hash check; NOPs the four calls (as FUComplete does); and reads the
install's byte as 0 (FUComplete's own word, `ori $v0, $zero, 0`), so every
file comes from the disc. All six words are checked before any is written;
if one isn't the game's, nothing changes and DATA.BIN keeps its cipher.

How the disc is written (`src/write.ts`, `src/disc/databin.ts`,
`src/disc/image.ts`):

- `DataBinCipher` takes the cipher off, or puts it back on, any run of
  whole sectors: the table of contents and each file are their own stream,
  seeded from their start sector, and a run starting mid-file jumps the
  keystream ahead (each key times its multiplier to the word's power,
  modulo its prime). The files a disc stores raw stay raw.
- DATA.BIN is never held in memory: the output image marks it a
  transformed range of the original (`OverlaySource.transformOriginal`, an
  `ImageSegment` of kind `transformed`), made as it's read. The edited
  files are written plain over it, as anywhere else. EU's 773 MB come off
  the cipher in under a second on a desktop.
- The web app's worker makes that range a Blob 8 MB at a time
  (`apps/whetstone/segments.ts`), which the browser keeps, on disk past what
  it keeps in memory; the page puts the Blobs in the download with the
  user's file and the changed bytes.
- The undo record can't hold every sector of DATA.BIN, so a disc stored
  plain has a format 2 record, which says where DATA.BIN is and the disc's
  region. `RestoredSource` puts the cipher back on as it reads it, which
  gives the original's bytes exactly; made again plain, DATA.BIN's bytes
  come from the player's disc as they are (the two transforms cancel).

## Save folder

Every disc Whetstone writes saves in a folder of its own (not an option;
`applyMods` always does it, randomfu's discs too): `SAVEDATA/WHSTONE_EU`,
`WHSTONE_US`, `WHSTONE_JP` or `WHSTONE_FUC`, where the unmodified game uses
`ULES01213`, `ULUS10391` or `ULJM05500`. A patched disc never reads or
overwrites a vanilla save, and the four discs don't share one. To carry a
hunter over, copy the files from the old folder into the new one.
`src/patches/save-folder.ts` does it.

The game saves `MHP2NDG.BIN` in a folder named by a copy of its disc ID in
the EBOOT (EU 0x089B4DB8), which four places `strcpy` into
`sceUtilitySavedata`'s parameter block (save, load, check, delete). The
patch finds the string as the ID followed within 16 bytes by `MHP2NDG.BIN`,
and writes the folder name over it; the slot is 12 bytes, so names are 11
characters at most. The other copies of the ID (the data install's
`...DAT`, a game ID the network code uses, Freedom's `ULES00851`) stay.
FUComplete is told apart from JP, which shares `ULJM05500`, by the
`disc0:/FUC/PRELOAD.BIN` in its EBOOT. Its `PRELOAD.BIN` (installed in
`SAVEDATA/FUCDAT` on the memory stick) runs at boot and copies `ULUS10391`
(or `ULES01213`) over the game's three copies of the ID, so a name written
there is lost, and a FUC hunter shares the US save's folder. On FUC the
name goes in three words of padding after a function's return (0x0880D7B4:
nothing jumps, branches or points to it), and the four `lui`/`addiu` pairs
that load the ID's string point there. The patch finds the padding and the
pairs itself; the ID's string is left for `PRELOAD.BIN` to overwrite. Found
on all four discs; not played.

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
