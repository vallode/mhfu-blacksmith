# Code loader: design note

Gives Whetstone's own code and data room in memory, for everything the game
has no room for: every mod written in C (`blob/`) runs in it. Every disc has
it.

Whetstone's `applyMods` (`src/mods.ts`) links the loader with every mod's
blob code. A randomizer built on it, randomfu (`packages/randomfu`), adds
its own blob features (the Hunter's Pact and the Unknown Monster quests) as
`LoaderFeature`s, which `applyMods` links in the same blob. Their C sources
are in `packages/randomfu/blob/`, built against this package's headers
(`blob/rf.h`, `blob/monsters.h`) by randomfu's own `blob/build.mjs`. The
blob's `rf_` names and `rf.h` are from before the split, and stay.

Addresses are EU / JP (FUC).

## Space: after the game's memory

- The EBOOT is a fixed-address ELF (`ET_EXEC`). Its one `PT_LOAD` segment
  runs from 0x08804000 to 0x09D65480 / 0x09D60400 (`memsz`), BSS included,
  and holds the game's arenas, the save struct among them.
- The kernel gives the game a block of that size when it loads the EBOOT and
  zeroes what the file doesn't fill. After it, the user partition is mostly
  free: 2.2 MB in game on EU (a PPSSPP savestate), with thread stacks,
  `sceFont`, the network and the audio modules at its top.
- The loader raises the segment's `memsz` by the blob's size, rounded up to
  the kernel's 256 bytes (`P_MEMSZ` in `addCodeLoader`). The blob starts at
  the old end rounded up the same way, **0x09D65500 on EU**, so it's linked
  to one address per region.

The room is the game's from boot, so nothing has to be asked for in game, and
the modules the game loads later go elsewhere. It's zero until the loader
reads the blob into it at boot. A blob can be up to 1,920 KB (`BLOB_ROOM`).
It was 512 KB at first and grew with the features to 1,732 KB, the last ten
times by a few KB for one fix. On 2026-12-23 two things made room: the
village ghosts' armor cache left this memory for the game's load arena
([Village ghosts](village-ghosts.md), "Memory"), and the features only the town has
went to [the town bank](#the-town-bank) whole. With the defaults the blob is
1,593,856 bytes on every disc, 363 KB under its room, where it had 1.5 KB.

The memory only grows by the blob's own size. A 1,920 KB blob would end at
0x09F45500 on EU, inside the free block the [PRX
alternative](#prx-alternative-not-built) found in a PPSSPP savestate (up to
0x09FE1C00), with 625 KB above it, of which the modules the system loads after
the blob take about 340 KB. The cache used to take 192 KB of that or more, so a full
blob leaves the system no less than the discs before did. That's
PPSSPP only: real hardware, and the modules the game may load later (DLC
download's `sceHttp`/`sceSsl`), are open questions there.

### Room

A blob over `BLOB_ROOM`, or a loader past the Guild Card cave's free words
([If the cave runs out](#if-the-cave-runs-out)), makes no disc:
`addCodeLoader` throws a `LoaderRoomError` that says by how much, and the web
app shows it. Nothing is left out to make it fit. Two checks catch it first:

- `test/blob-room.test.ts` (in CI) adds up every committed object and
  requires 330 KB to be left for the tables and hook code built per disc (329.6 KB
  with the defaults on 2026-12-31, the [dyes](dyes.md) 106 KB of it), which leaves
  20 KB of the room with the [Dire monsters' scars](dire.md) in. It was 271 KB until the Hunter's Pact's pool held every
  [piece](pact.md) of equipment and photo mode had the Guild Card's
  [borders](camera.md), and 423 KB
  until the Bestiary's and the [Item List](item-list.md)'s pages [stayed on the
  disc](#tables-read-from-the-disc). The first was 430 KB
  until the village ghosts' meshes (198 KB) and equipment went to [the town
  bank](#the-town-bank), which the test holds to its own room, and 404 KB
  before that, which let an overflow through. It can't see a per-disc table
  that grows, so raise it when one does. randomfu's test of the same name
  adds its own objects, and runs in CI (`test-randomfu`) and with
  `pnpm test:randomfu`.
- `pnpm check:discs` fails on any disc that isn't made, and on a disc with
  the defaults that leaves anything out.

With the defaults at #743 the blob is 1,349,212 bytes on EU and US
(1,349,248 on JP, 1,348,992 on FUC): 383 KB of code, 96 KB of data, 490 KB
of zeroed buffers (the village ghosts' skinned vertices are 252 KB of it) and
379 KB of per-disc tables. The older, finer breakdown follows.

What takes the room, in bytes. Measured 2026-12-05 on `main` at #598 with the
area exit glow (#596, not merged then) added on top:

| Blob                      |  EU, US |      JP |     FUC |
| ------------------------- | ------: | ------: | ------: |
| Defaults                  | 499,236 | 496,912 | 496,912 |
| Every Whetstone option on | 581,092 | 573,588 | 573,588 |
| Every randomfu option on  | 607,112 | 578,540 | 587,696 |

Of EU's 607,112 with every randomfu option on:

- code, 258 KB: 257,664;
- zeroed buffers, 118 KB: 118,402, mostly `ratio.c` (32,828) and the area
  exits (29,964), then the weapon tree, item sets, new gear, favorites and
  Dire monsters (4 to 10 KB each);
- read-only data, 75 KB: 74,898, of which the Guild perks' is 62,713;
- per-disc tables, 152 KB: 152,160, of which the Bestiary's is 83 KB, then
  the Unknown Monster quests' (26 KB) and the pact's (23 KB);
- hook code, header and padding, 4 KB.

The zeroed buffers are in `WHTSTN.BIN` and count against the room like the
rest.

On 2026-12-31 both the blob and the bank were nearly full. Reading the
Bestiary's and the Item List's pages [from the disc](#tables-read-from-the-disc)
and [smaller code](#toolchain) made room, with the defaults, in bytes:

|              |      Blob |    Free | Town bank |    Free |
| ------------ | --------: | ------: | --------: | ------: |
| Before, EU   | 1,955,840 |  10,240 | 1,002,448 |   2,288 |
| After, EU/US | 1,765,376 | 200,704 |   982,480 |  22,256 |
| After, JP    | 1,765,376 | 200,704 |   937,616 |  68,656 |
| After, FUC   | 1,764,608 | 201,472 |   759,120 | 247,152 |

If it runs short again, what's left to do, none of it tried:

- **Buffers only a quest uses** (the hitboxes', 149 KB, 128 KB of it
  [shared with the shadows' meshes](monster-shadows.md#shadow-meshes), and the area exits',
  30 KB) could share their place with data only the town uses, as the two are
  never loaded at once. The Dire monsters' palettes and Pokke night's buffers do
  (`rf_stage_room`, `blob/rf.h`). The download quests' table, moved there, would leave
  its place in the bank to town features that are in the blob: village night,
  the hall's marks.
- **The dyes' table** (106 KB) could stay on the disc, read a piece at a time as
  armor loads: about 98 KB, but the reads come while playing, other hunters'
  armor online among them.
- **The download quests** pack to under half (223 KB to 99 KB): room in the bank.

### The town bank

Data and code only the town uses can live outside the blob's room, in game
memory that's free while the town is loaded: the town bank. `lobby_task.ovl` (the
village, Farm, House and offline hall) and `game_task.ovl` (a quest) load at
the same address, overlay region 1's (EU 0x09A5F200), and `game_task` is the
bigger: it fills the region up to `game_sub.ovl`, while `lobby_task` ends at
its base plus its header's code, data and zeroed sizes (`+0xC`, `+0x10`,
`+0x14`). From there, on a 64-byte line, to `game_sub` is the bank's room:
1,004,736 bytes on EU and US (0x09B23B40 to 0x09C19000), 1,006,272 on JP and
FUC (0x09B1E7C0 to 0x09C14280). Nothing in the town touches it; a quest's
overlay loads over it. With the defaults the village ghosts' meshes, equipment
table and buffers (about 517 KB), [the town's features](#features-whole-in-the-bank)
and the [download quests](quests.md#download-quests) (223 KB, all from the
file) use it.

How it's made (`src/blob/link.ts`, `src/patches/town-bank.ts`):

- `linkBlob`, given a bank (`TownBank`: its address, room and tables),
  places sections named `.town…` and the town tables there: a 32-byte header
  (magic `RFT1`, the build id, the bytes stored, the bytes in all, the address), the
  tables, sections with bytes, then zeroed ones. The header, tables and
  sections with bytes are stored in `WHTSTN.BIN` after the image, which is
  padded to 256 bytes so the loader's read of the image (its header's size)
  stops short of them. The build id covers both. It defines `rf_town_at`,
  `rf_town_stored`, `rf_town_bytes` and `rf_town_file` (the bank's place in
  the file); without a bank, or with nothing to go in one, the image is linked
  as before, `.town…` sections and tables included, and those symbols are 0.
- A bank past its room is a blob too big: `addCodeLoader` throws a
  `LoaderRoomError` ("The town bank is N bytes, room for M") and no disc is
  made ([Room](#room)). Its summary gives the bank's size and room.
- `findTownSites` finds the overlay loader's `finish(loader, file, region)`
  (EU 0x088901F8) by a masked signature, unique on every disc, and its call
  to `ready(base, size)` (EU 0x08890248 → 0x0890DD9C), which hook 8 takes, and
  `sceIoLseek`.
- `blob/runtime.c`: after the game's `ready()` for region 1, if the name at
  the base + 0x20 is `lobby_task.ovl`, the bank is read: open the file, seek
  to `rf_town_file`, read the stored bytes, zero the rest, write back the
  data cache and drop stale code, close, and check the magic and that the
  build is the blob's.
  A failed read is tried again 300 frames later from the pad hook, three
  tries a load at most. `rf_init` reads it too if the town is already there.
  The town's arrival costs a read from the disc of the stored part each time.

A feature's data goes in the bank with `RF_TOWN_BEGIN` and `RF_TOWN_END`
(`blob/rf.h`) round its zeroed statics, or `__attribute__((section(".town.data")))`
on one with bytes, and its per-disc tables in `LoaderPart.town` instead of
`data`. Single functions go there with `section(".town.text")`, as the
ones that read PPSSPP's settings do (`blob/ppsspp-setup.c`). What must hold:

- **Every read and write of the bank is behind `rf_town_ready()`**: 1
  without a bank; otherwise the bank was read for this load of `lobby_task`
  and its name is still at the region's base. The name changes before
  anything past `lobby_task`'s end is written, as an overlay streams in from
  its start, and ready stays 0 until the next `ready()` call even if
  `lobby_task` comes back: what loaded in between overwrote the bank.
- **Its state is in the bank, or reset at each read**: a fresh read zeroes the
  zeroed part, so a flag saying the bank's contents are made (`looks_made`)
  goes there too, not in the blob.
- **Nothing outlives the town that points into it**: a GE list built from the
  bank is drawn the frame after. Overlays load from the main thread's wait
  for the next frame at the earliest, after the town has stopped drawing
  (seen on EU and FUC in PPSSPP: the crowd's last draw two or three frames
  before the name changed).
- **Its room**: `test/blob-room.test.ts` counts every object's `.town…`
  sections against the smallest room less 220 KB for the tables.

#### Features whole in the bank

`TOWN_OBJECTS` (`src/patches/town-bank.ts`) lists the objects that go in the
bank whole, code, data and all, with no change to their C: the weapon tree,
the cook-off, item sets, favorites, hall entry and the like, 23 of them, 220 KB. That's
the place for a new feature that does nothing outside the town. To add one,
put its object in the list and, if it has them, its per-disc tables in
`LoaderPart.town`. What must hold:

- **It does nothing in a quest.** Check where its calls are: one of
  `game_task`'s, or an EBOOT screen that opens in a quest too, keeps it
  out. `weapon-rite.c` names weapons on Status and Equipment Details, and
  `harvest.c` replants the farm as a quest ends, so both stay in the blob. A
  call the quest makes too is fine if the feature leaves it alone there.
- **Its callbacks are the menu's and the pad's.** `rf_on` keeps them in a list
  of their own (`PER_TOWN` a hook) and drops any other hook's.
  `run` calls them among the rest in `inits.h`'s order, and skips them while
  the town isn't there, so the game's own code runs as if the feature were off.
- **It may start afresh.** Its init runs each time the bank is read, its data
  as the file has it. A zeroed static that must outlast a quest is marked
  `RF_RESIDENT` and stays in the blob (the item sets' cursor, the bird's place
  in its talks); the init must not clear it. The START menu keeps pointers to its
  settings, so a feature that adds one can't go.
- **Nothing outside refers to it.** `linkBlob` throws on any reference from
  the blob into a town object, but the runtime's to its init. One whose C
  checks `rf_town_ready()` first goes in `TOWN_GUARDED`.

A read that fails leaves these features off until a later try works.
`test/town-bank.test.ts` holds the list to the hooks and their room.

### Tables read from the disc

A table that's shown a page at a time needn't be in memory: `LoaderPart.disc`
puts it in `WHTSTN.BIN` after the image and the town bank, in no room at all.
The Bestiary's monsters (82 KB) and the Item List's lines (74 KB) are there; their
indexes, 2 and 18 KB, are in the blob. So are the monsters'
[shadow meshes](monster-shadows.md#shadow-meshes) (2 MB; index 1 KB).

- `linkBlob` gives the table's name the place it starts in the file, not an
  address, and the build id covers it. The image is padded to 256 bytes as with
  a bank, so the loader's read stops short of it.
- `rf_disc_page(at, bytes, check)` (`blob/disc-page.c`) reads a page, up to 12 KB
  (`RF_DISC_PAGE_BYTES`), into one buffer every such table shares, and gives it
  back at once while it's still there. A feature asks for its page each frame it
  uses it, or copies out what it needs, as the Item List does.
- It opens, seeks, reads and closes on the main thread, as the bank's read
  does: only do it where a screen opens or a cursor moves, never each frame of a
  hunt.
- `rf_disc_open(at)` is the open file, for a feature that keeps what it reads in a buffer of its own: the
  shadow meshes, 8 KB a frame as a kind of monster comes into view. That's in a hunt, but a patched
  disc is never a UMD, and the file is opened once a mesh.
  `rf_disc_check` is the checksum, of the pieces in turn.
- The index has each page's checksum. A read cut short, or a page of another
  build (a savestate from before the disc was patched again), isn't used:
  `rf_disc_page` gives 0, tries again every 30 frames it's asked, and the book says meanwhile that
  it can't be read, and to restart the game if it was patched again.

A feature takes the reader from `discPageReader` (`src/patches/disc-page.ts`).

## The cave

The loader has to be in the EBOOT, whose code has no room.
`src/patches/guild-card-space.ts` rewrites the received Guild Cards'
compaction (EU 0x08901A60, 351 words) as one pass in 75 words. That leaves 276
words of code cave. `prepareGuildCardSpace()` finds it and patches nothing
until `commit()`; from then on every caller for that image gets the same
object, and `allocateCave(words)` hands out its words. Commit before taking
any.

Words used, the same on EU, US, JP and FUC (the build log's `cave n of m
words`). Until 2026.12.03.13 the hooked calls went through a gate in the cave,
which checked that the blob was there:

| Disc                       | With the gate | Now |
| -------------------------- | ------------- | --- |
| Whetstone's defaults       | 257           | 86  |
| Whetstone, every option on | 260           | 86  |
| randomfu, every option on  | 265           | 86  |

The 86 are the loader's, whatever the options: a hook costs the cave nothing,
so 190 words are free. The calls added to the game's imports take 36 (below),
which leaves 154.

### Calls the game doesn't import

A system call the game doesn't import can join a library it does
(`src/patches/more-imports.ts`). A library's NIDs, and its stubs, are each in a
row, and other libraries' follow its own, so both lists are made again with the
new ones in the cave, 3 words a call, and the import table's entry pointed at
them. The game still calls the old stubs, which jump to the new ones. A
feature asks for them with `imports`, and declares them weak in C: on a disc
without the library or the room they aren't there.

| Library          | Added                                          | Words | For                                                                 |
| ---------------- | ---------------------------------------------- | ----- | ------------------------------------------------------------------- |
| `scePower`       | `scePowerSetClockFrequency`                    | 6     | [60 FPS](frame-rate.md)                                             |
| `sceNetAdhocctl` | `sceNetAdhocctlJoin`, `sceNetAdhocctlGetState` | 30    | [Entering a hall online](hall-entry.md), which joins with no dialog |

### Freed rooms

Code the game can no longer reach is room too: `addCaveRoom(edits, from, to)`
gives it to the cave, and `allocateCave` takes from the first room an
allocation fits in once the cave itself can't. `freeCaveWords` is the most
one allocation can take, so the build log's `cave n of m words` counts the
largest room once there is one. Rooms must be given before the code loader
takes its words, so the patch that frees one is in `EARLY_MODS`.

One so far: with DOWNLOAD and DATA INSTALL gone from the title, the
download's EBOOT code, 17278 words (EU and US 0x088DEE1C, JP 0x088E2104;
[No data install](boot.md#no-data-install)). Not on FUComplete, whose
discs that patch leaves alone. Nothing takes from it yet. Whatever does
must still go in on FUComplete, so it has to fit the cave there, or do
without.

### If the cave runs out

Only code that has to be in the EBOOT needs it: anything the blob can hold goes
there. Past the cave's 190 free words, there's the freed room above (not on
FUComplete). If neither is enough, these two moves give more, easiest first.
Both work because the blob is in memory from boot and is only read again by the
loader, which neither function reaches. Neither is built.

**1. The compaction into the blob: 75 words.** `assembleCompaction` already
assembles at any address, and the game calls it from one place.

| Disc   | Compaction | Its one `jal` |
| ------ | ---------- | ------------- |
| EU     | 0x08901A60 | 0x088F0EE0    |
| US     | 0x08901B84 | 0x088F0EE0    |
| JP/FUC | 0x08904688 | 0x088F41C8    |

- Link it into the blob as the hook code is (`linkBlob`'s `data`, with a
  function of its address), and point the `jal` at it. Find the `jal` by its
  target, and patch nothing unless there's exactly one.
- The cave then starts at the compaction's first word (`caveStart` in
  `prepareGuildCardSpace`): 351 words, the loader's 86 among them.
- `commit()` writes the compaction today, before the blob is linked. Its card
  bounds must still go in with it, or the game uses slot 95.

**2. The quest reward roll into the blob: 576 words.** The whole function's
body becomes room: EU and US 0x0886F894, JP and FUC 0x0886F88C
(`HookSites.rewardRoll`). Checked on all four discs, in the EBOOT and the
overlays:

- One caller, the quest results step (EU and US 0x08875284, JP and FUC
  0x0887527C), which hook 4 already takes. The hook's target becomes the copy,
  so the old place needs no jump.
- Nothing branches or points into it, and it has no jump table. Its branches
  are relative and its calls absolute, with no `j`, so its words can be copied
  as they are. It ends with `jr ra; addiu sp, sp, 64`; the two-word function
  right after it isn't part of it.
- Two patches write inside it, and have to write to the copy instead: Poogie's
  luck replaces its inline walk (`QUEST_REWARD_WORDS`, `poogie-luck.ts`), and
  the reward categories take its calls to the RNG and to the capture and break
  rewards (`reward-colors.ts`, hook 8's `calls`). Left as they are, they'd
  write over whatever moved in.
- The room isn't next to the cave, so `GuildCardSpace` needs a second range,
  and each `allocateCave` has to fit in one of them.

Then finish a quest with a capture and a break on EU and JP, with Poogie's luck
on, and check the reward screen's items and colours.

## Load moment

The blob is read once at boot, before the first hooked call, and again every
time a character starts: a save load or a new one. The EBOOT has four places
the loader takes:

| What               | Code                                                         | EU site    | JP site    |
| ------------------ | ------------------------------------------------------------ | ---------- | ---------- |
| Boot               | `setup(arena, 0x83C000)`, in the main loop's first call      | 0x0888FF0C | 0x0888FC14 |
| Save load          | `memcpy(save+0x4A0, buf+0x1000+slot×0x6B100, 0x6A938)`       | 0x088BD210 | 0x088BFDA8 |
| Save load (second) | same                                                         | 0x088BD474 | 0x088C0004 |
| New character      | `memset(save+0x4A58, 0, 0x62D00)`, called by `edit_task.ovl` | 0x08853CA4 | 0x08853BCC |

0x6A938 bytes is exactly the persistent part, `+0x4A0..+0x6ADD8`. The
same copy in the other direction (save into the file buffer) is how the
game saves, and isn't hooked. Each `jal` is pointed at an entry in the
cave that makes the game's call, then loads in the same frame. The delay
slot still sets the third argument, and `$v0` is passed back unchanged.

**Why at boot.** Some hooked calls run on the title screen (the pad read, the
flat draws) and in Load Game, which shows the hunter. And `game_task`, the
quests' overlay, doesn't need a save either: the title's Gallery plays its
monster scenes with it (entry 5 on). Until 2026.12.03.13 the blob came with the
first save and `game_task`'s calls went straight to it, so opening one of those
scenes before loading a save crashed (seen in PPSSPP).

**Why there.** The main loop (EU 0x0888FD38) calls the game's setup (EU
0x0888FDFC) before its first frame. The setup calls the disc's (EU 0x0884D878),
which waits for the UMD and opens DATA.BIN, then the hooked call. The first
thing in it that can draw (EU 0x0884B284) comes after.

The game's overlays, by the task switcher's number (EU 0x08895644, its table at
0x08931DC4), say what runs when:

| Task | Overlay                | Goes on to | Task | Overlay                                | Goes on to    |
| ---- | ---------------------- | ---------- | ---- | -------------------------------------- | ------------- |
| 2, 3 | `demo_task`: the title | 4–9        | 8, 9 | download, data install                 | 3             |
| 4    | `edit_task`: new game  | 3, 10      | 10   | `lobby_task`: the village and the hall | 3, 11, 13     |
| 5    | `cont_task`: Load Game | 3, 10      | 11   | `game_task`: quests                    | 7, 10, 13, 14 |
| 6    | options                | 3          | 13   | arcade                                 | 10, 11        |
| 7    | Gallery                | 3, **11**  | 14   | movies                                 | 10            |

At boot (`RF_BOOT`) `rf_init` registers only what the title's menus need (Swap ×
and ○'s pad callback, the button icons that follow it, [Last
played](boot.md#last-played)'s, [60 FPS](frame-rate.md#60-fps)'s, and Hide helmet's and the Wardrobe's for [the
hunters on the character select screen](boot.md#hunters-on-the-character-select-screen)) and returns, so every other stub makes the
game's call alone. What isn't on such a
list has to mind that `rf_save_data()` is 0 until a save is loaded: `rf_hook5`
and the entry hooks 9–11.

## Reading the file

Whetstone adds `WHTSTN.BIN` to the disc's root, next to `UMD_DATA.BIN`;
the root rather than `/PSP_GAME/USRDIR` because the loader keeps its path
in the cave, where `disc0:/WHTSTN.BIN` takes 5 words and the longer path 9.
Its data goes at the end of the image, a record goes into the directory
(which has room), and the volume size is updated
(`PatchableImage.writeFile`). No ISO rebuild is needed. The record copies
the shape of the directory's other files (a root with no file of its own
borrows `/PSP_GAME/PARAM.SFO`'s): UMD images name files without the `;1`
version and give each an XA field, and PPSSPP looks names up exactly, so a
`WHTSTN.BIN;1` record isn't found (the first demo build failed this way).
A file inside DATA.BIN would need the game's decrypting, asynchronous
reader. A loose file reads with plain synchronous calls the EBOOT already
imports: it opens `disc0:/PSP_GAME/USRDIR/DATA.BIN` itself.

The loader takes 88 cave words, path, status and the three entries included.
Each entry puts the game's function in `$t9` and the reason in `$t8` and
branches to one body, which makes the game's call and then, in the same
frame, loads:

1. `sceIoOpen("disc0:/WHTSTN.BIN", O_RDONLY)`, then `sceIoRead` it into
   the room (at most its size) and `sceIoClose`.
2. It checks that the bytes read equal the header's size, and that the
   build id matches what was baked into the loader. The build id hashes
   the rest of the image. On any failure it waits 10 ms
   (`sceKernelDelayThread`) and starts again at 1, as the game does with
   DATA.BIN: without the blob the hooked calls have nowhere to go. A disc
   whose `WHTSTN.BIN` was taken away or swapped stays on a black screen.
3. `sceKernelDcacheWritebackAll`, `sceKernelIcacheInvalidateAll`.
4. It calls `rf_init(reason, save, blob, kept)`, where `reason` is 0 for a save
   load, 1 for a new game and 2 for boot, and `kept` is below.

**Nothing runs the blob while it's read.** A save load reads it over itself,
and `sceIoRead` writes the start of the file before the rest. But the four
loading calls and every hooked call are the main thread's (`user_main`), and
`sceIoRead` is synchronous, so it holds them all up. None of the game's other
threads reaches a hooked call (checked on EU and FUC from each
`sceKernelCreateThread`): the file reader, SHA-1, the sound and its ATRAC3
decoders, the save's checksums, the exit check, the priority changer, the
download, Wake-on-LAN and JPEG ones, and the movie player's.

Five status words after the path (`STATUS`; the build log prints their
address) record how many times the loader ran, the last reason, and what
`sceIoOpen` and `sceIoRead` returned (−1 before a read). A savestate shows
from them when it last ran and why a blob didn't load. The fifth, `kept`, is
the blob's (`rf_kept`, `blob/rf.h`): every static is wiped when a save load
reads the blob in anew, and this word isn't, so it's for what must last until
the game closes.

The stubs are found by NID through the module info (the first program
header's `p_paddr`). This EBOOT's `sceIoClose` NID is 0x810C4BC3.

## Blob format

| Offset | Field                                                                 |
| ------ | --------------------------------------------------------------------- |
| 0x00   | magic `RFU1`, to know a blob by (nothing in the game checks it)       |
| 0x04   | build id: FNV-1a of the image with this field zeroed                  |
| 0x08   | size in bytes (the whole file)                                        |
| 0x0C   | `rf_init` address                                                     |
| 0x10   | `rf_hook0`…`rf_hook15` addresses (0 when not defined), for game hooks |
| 0x50   | code, read-only data, data, zeroed data, linked at the room's address |

Each region links to its own address, so each has its own build id. A blob
from another build or region is never run.

Persistent feature data can't live in the blob, which isn't in the save and is
reloaded. It belongs in Whetstone's save data (below).

## Save data

The save struct (0x6AF40 bytes) has no spare room, so Whetstone takes the last
six of its 96 received Guild Card slots, 4216 bytes each: slot 95 (save
`+0x666E0`; `SAVE_DATA`) for its save data, slot 94 (`+0x65668`;
`WEAPON_HISTORY`) for the [weapon histories](smithy.md#weapon-names), and slot
93 (`+0x645F0`; `SAVE_MORE`) for more save data, `struct rf_save_more`
(`rf_save_more()`, its magic `RFS2`, cleared with its card's summary and table
entry when the magic isn't there: until 2026-12 the game kept 94 cards, so a
save with more than 90 received cards loses those past 90). Slots 90 to 92
(`+0x61488`; `HUNTS_CARDS`) are for [every hunt's totals and the last
ones' records](hunt-stats.md#in-the-save): they're cleared with slot 93, so on
a save with `RFS2` they're empty until `blob/hunt-log.c` puts its own magic
(`RHT1`) in slot 90. Every loop
over the cards (7 in the EBOOT, 1 in `game_sub.ovl`) and the "96 − used" count
are bounded at 90 (`KEPT_CARDS`), so the game leaves them alone. It's at the same offset whatever features a build has, so what
features keep there carries over to a disc from another seed or settings.
`rf_init` checks its magic (`RFS1`) before any feature's init and
clears the slot when it isn't there (old Guild Card bytes, or a first load), marking the
[welcome window](start-menu.md#welcome-window) due;
a new character's memset clears it too. Its first word stays 0, the magic
is the second: the game takes a slot whose first halfword isn't 0 as a
received card, so on a disc without the loader the slot reads as empty, not
as a card of garbage (that game can still write a 96th card over it, or
clear it when it compacts the cards). Features read it with
`rf_save_data()`, a `struct rf_save_data` (`blob/rf.h`): new fields go at
the end, where a save that has the magic already has zeros.

**Saves from older discs.** Until 2026.12.03.12, discs kept 3 cards and loaded
the blob into slots 3–94, so a save played on one holds its bytes there, which
the game would list as cards. Those discs marked the save data slot's last word
(`RFC1`). `rf_init` clears slots 3–94 with their summaries and table entries
when it finds that mark, or `RFU1` at slot 3 (from discs before the mark), then
clears the mark. No real card is lost: that disc had already overwritten them.

## Game hooks

`src/patches/game-hooks.ts` points game calls at stubs in the blob
(`assembleHooks`, linked as the per-disc table `rf_hook_code`): the game's
`jal` goes straight to the call's stub. The blob is there from boot (see "Load
moment"), so nothing checks for it, a stub can be any size, and hooks take no
room in the EBOOT. A call may be in any overlay or the EBOOT, whenever it runs.

While a hooked call runs, its return address is in the blob's stub, so no
hooked call may reach the loader (a save load or a new character): that
reads the blob again under it. None of today's do (the HUD and pad
reads, the reward roll, the quest card, the quest loader, the hit's status
buildup, the quest and village START menus, the reward screen's label and
the follow camera); keep a new hook off any call that can.

A stub saves `$a0`, makes the game's call, then calls `dispatch(a0, k)`,
which jumps to the blob's `rf_hookK` when the header's entry isn't 0; the
call's `$v0` is passed back. A stub's 32-byte frame leaves `sp+0..15` free
for the O32 code it reaches.

| Hook | `rf_hookN`  | The call                                                                                     | EU site(s)                                                                                                                   | JP site(s)                                |
| ---- | ----------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| 0    | quest frame | `game_task`'s HUD update (EU 0x0883F270), playing and paused                                 | 0x09A627B0, 0x09A627D4                                                                                                       | 0x09A5DB20, 0x09A5DB44                    |
| 1    | HUD         | the hunter's gauges (EU 0x088405E4), in the update's layer 9                                 | 0x0883FA68                                                                                                                   | 0x0883FA84                                |
| 2    | pad         | the controller read in `padRead` (EU 0x08868F50), once a frame                               | 0x08868F64                                                                                                                   | 0x08868F5C                                |
| 3    | quest load  | the quest loader (EU 0x08870AEC), accepting and departing                                    | `lobby_task` +0x2F424, `game_task` +0x6B8                                                                                    | `lobby_task` +0x2F0B4, `game_task` +0x6A8 |
| 4    | rewards     | the quest reward roll (EU 0x0886F894), once a completed quest                                | 0x08875284                                                                                                                   | found by signature                        |
| 5    | pick        | replaces the weighted picker (`poogie-luck.ts`)                                              | 0x0887265C (the picker's first two words)                                                                                    | 0x08872654                                |
| 6    | quest card  | the quest counter's card (EU 0x09A8CA40), in town                                            | `lobby_task` 0x09A8BF08                                                                                                      | `lobby_task` 0x09A87078                   |
| 7    | hit         | the status buildup in the monster hit function (`game_sub`)                                  | 0x09C44C34                                                                                                                   | 0x09C3FC24                                |
| 8    | menu        | each START menu's label, choose, run and layer draw calls, and box()'s label call (Send All) | quest 0x08818F14, 0x08848F58, 0x08849024, 0x0883F854; village 0x08834A9C, 0x08834B84, 0x08834C4C, 0x088346C0; box 0x0882F8A8 | found by signature                        |

Hooks 0 and 1 pass the HUD object (EU 0x09A04BA0, right after the save
struct), hook 3 a `struct rf_load` (below), hook 4 the results step's
object, hook 6 the quest counter's object, hook 7 a `struct rf_hit` (Damage numbers, below), hook 8 a `struct rf_menu` (START menu, below). Hook 2 passes the system's `SceCtrlData` that `padRead` (called
once a frame by the main loop, EU 0x0888FD5C) reads into: buttons a u32 at
`+4`, the stick bytes at `+8`, `+9`. It runs before `padRead` checks the
game's input lock (the pad object's `+0x17`, which shops and dialogues
set): with it set, `padRead` clears the pad object and the hunter stands
still. A feature that sets the lock keeps reading the buttons here. The
gauge call only happens when the gauges show: the layer skips it in
cutscenes and when the HUD is off (HUD `+0x5DB`, save `+0x6AF1A`), and the
function itself returns at once when bit 1 of HUD `+0x1194` is set. So
anything drawn on hook 1 hides with the hunter's gauges. Every address is
found by signature: the two functions in the EBOOT, then the `jal`s to
them (exactly one in the EBOOT, two in `game_task`); hook 2's is
`padRead` `+0x14`. Hook 4's function is the one holding the reward walk
`poogie-luck.ts` finds (its start: the nearest `addiu $sp, $sp, -n` before
it), called from one place, the quest results step (EU 0x08874C58) that
`game_task` runs before the reward screen; it passes that step's object.
The roll has filled the save's reward box (`+0x390`, 32 slots) and sorted
it by then. The main loop's `jal padRead` (the one between `lui` and
`lw $a0`, its delay slot loading the pad object's global, and followed by
the printer's reset) gives the pad and printer globals.

Hook 5 isn't a call but a function: the picker's first two words (its
`addiu $sp` and `sw $ra`) become `j stub; nop`. The stub checks the header
entry like `dispatch`, then calls `rf_hook5` with the picker's `$a0` and
`$a1` in a 32-byte frame and returns its `$v0` to the picker's caller;
without `rf_hook5`, it runs the two words the jump replaced and jumps to the
picker's third. The
picker only calls the RNG, so the temporaries the stub uses are free. One feature defines `rf_hook5` (`blob/poogie.c`).

Hooks 9 and 10 (`blob/ratio.c`) are entry hooks (`EntryHook`): the routine's
words become a jump to a stub, as hook 5's do. It keeps `$a0`-`$a3`, `$v0`,
`$ra` and `$t0`-`$t3`, calls the blob's `rf_hookN` (a header entry of its own, not an `rf_on` list) with the
routine's arguments, then runs the words and goes on. Hook 9 takes the
first two words of the routine that links flat draws (EU 0x088596C8, about
300 calls a frame), hook 10 the `jr $ra` of the world-to-screen projection
(EU 0x088147C0), whose stub passes the game's `$ra` in `$a3` (`caller`) so
the sound's panning can be left alone. With them go the wider on-screen
checks (`src/patches/ratio.ts`, `BOUNDS_CHECKS`).

An entry hook with `regs` (hooks 12 and 13, the Hunter's Pact's Dry: `blob/pact-window.c` and `blob/pact-keep.c`, which `pact.c` includes) gets a pointer to the ten registers the stub saved, `u32[10]` in the order above, and the stub loads them back after it: a hook may rewrite the arguments the game's routine goes on with (13 sets a heal's amount to 0), and reads `$t0`-`$t3`, the fifth to eighth.

In the blob, `blob/runtime.c` defines `rf_init` and `rf_hook0`…, and
features register callbacks with `rf_on(RF_HOOK_*, fn)` from their init
(`blob/rf.h`). Each feature's init, a line in `blob/inits.h`, is a weak
symbol that the linker resolves to 0 when the feature isn't linked, so the runtime calls only the
ones chosen. A feature's settings are link-time constants: an extern
symbol whose "address" is the value (never 0, which clang assumes no
object has). An extern that can be 0, such as a track's "found" flag or a
routine a disc may lack, is declared weak: clang drops a test of a plain
extern's address against 0, and the code behind it runs on that disc.

## Monster health

`blob/monster-hp.c` on hook 1. Per frame it walks the 20 slots of
`game_task`'s monster manager (a global; `MANAGER_SIGNATURE`) and, for each
large monster that's active in the hunter's area with HP left, draws a
gauge with the routines the hunter's gauges use:

| Routine | Arguments                     | EU         | JP         | Found at gauge function + |
| ------- | ----------------------------- | ---------- | ---------- | ------------------------- |
| frame   | `(hud, x, y, w, h, sprite)`   | 0x0882AC18 | 0x0882B2B4 | 0x150                     |
| cap     | `(hud, x, y, sprite)`         | 0x0882A9DC | 0x0882B078 | 0x174                     |
| fill    | `(hud, x, y, w, h, r, g, b)`  | 0x0882D6F0 | 0x0882D934 | 0x220                     |
| map     | `(hud, monster)`: shows icon? | 0x08844578 | 0x08844528 | (own signature)           |
| sprite  | `(hud, x, y, w, h, sprite)`   | 0x0882AF70 | 0x0882B60C | icon panel + 0x30         |

Sprites 4 and 6 of the HUD's sprite table are the stamina gauge's frame and
end cap (3 and 5 are health's). The fill converts the colour to 5551 and
draws in the HUD's current layer. The hunter's fills are 2 pixels tall:
health green (0x10, 0xC0, 0x10), its recoverable part red (0xC0, 0x10,
0x10), stamina yellow (0xF0, 0xF0, 0x00). The monsters' gauges are red
with a yellow trail, 3 pixels tall and 288 wide, centred along the bottom edge
at (96, 259), below the item bar's name strip.

`blob/monster-gauge.h` draws one inside `rf_ratio_bottom` / `rf_ratio_middle_done`:
sprite 3's frame, sprite 4's over it 4 pixels lower, then the mirrored left cap,
the fills, the pegs (fills too, over the frame's big tooth at each third) and
the right cap. The sprite routine (the one the monster icon panel, EU
0x0882FDA4, draws its frame with) stretches a sprite record's texture cell to
any size, and it reads the record at `table + index × 12`. The blob keeps
records of its own and passes the index that wraps to each (the offset ÷ 4 ×
0xAAAAAAAB): both caps are sprite 6's eye and feathers in three pieces, which
leave out the lowest feather, with negative widths on the left end so the eye
and feathers mirror symmetrically. A crown (sprite 32) takes the right cap's
place and keeps its feathers. A first version led each gauge with the monster's
own icon (36-pixel cells of cockpit texture 0x8002, set 11, found through the
panel's species lookup) at half size; it drew correctly but looked out of
place. The cap routine isn't called any more, but its address is still matched,
to check the sprite table.

The Guild's Vitals perks (`blob/perks-vitals.c`) name more monsters to show:
the gauges' code asks `rf_vitals_shows` and draws them all itself. Vitals
draws its own only where monster health isn't linked (`rf_monster_gauges`).

Calls with more than four arguments use `rf_call8` (`blob/rf.h`), which
puts arguments 5–8 in `$t0`–`$t3` as EABI does. The gauges only read game
memory; the tests in `test/monster-hp.test.ts` run the blob in the
interpreter against a fake HUD and check it leaves the monsters, manager
and HUD as they were.

## Attack hitboxes

`blob/hitboxes.c` on the quest frame hook and hook 8's call of the scene's
draw (as the area exit glow's), with a setting in the START menu's Whetstone
entry (below). Each quest frame it walks `game_task`'s attack list (the
attack-object pool's `+0x502C`, then `+4`) and, for each object that can hit
(`+0x14` 2) owned by a monster (`+0xF`, slot `+0x15`) in the hunter's area
(`+0x18`), places its shapes as `game_sub` does (EU 0x09C37798) and lays
each on the floor under it (`blob/floor.h`), with a bubble facing the camera
(from the renderer's view) for one in the air, up to 24 a frame, 12 frames
of the floor's kept. On the scene's draw it puts an object of its own last
in the ground's layer (6), whose draw writes them as indexed triangle strips
between rings into the scene's list, the floor's newest first and then the
bubbles, each twice: shading, with the stencil, then with colour off,
clearing it.

| Extern       | What                                  | EU         | JP         |
| ------------ | ------------------------------------- | ---------- | ---------- |
| `rf_attacks` | global holding the attack-object pool | 0x09C18FD0 | 0x09C14250 |
| `rf_camera`  | global holding the renderer           | 0x089CBBE4 | 0x089C6CB4 |

The stage's collision (`rf_hitboxes_collision`) is the area exit glow's
global, and the scene's list and draw (`rf_hitboxes_list`,
`rf_hitboxes_draw`) the silhouette's, found the same way.

It's the one blob built with the FPU (`-mhard-float -msingle-float`):
Allegrex has single precision only, so it uses no doubles, and clang then
saves callee-saved FPU registers with `swc1`. No float is live across a
game call. The test CPU
runs single-precision FPU code for `test/hitboxes.test.ts`.

## Hunter silhouette

`blob/silhouette.c` takes a call of hook 8, the main loop's of the scene's
draw (`draw(scene)`), and a setting in the START menu's Whetstone entry. The
scene is 20 layers of buckets of objects, farthest bucket first, and layer 5
has the solid things that move. Before the draw, an object of the blob's takes
the player's hunter's place in their bucket, and another goes last in the
layer. The first calls the hunter's own draw and keeps where the GE
commands it wrote are, so the hunter is drawn when and as they always are
(what's see-through in front of them still blends over them). The last, with
every monster in the depth buffer, writes the silhouette: the hunter's
commands copied once, without what sets light, fog, colour, blend, depth test
and stencil.

- The hunter's own draw also marks where they show in the stencil (one bit;
  the game clears it each frame and doesn't use it). From then to the end of
  the layer the stencil clears the mark, so what's drawn over the hunter takes
  it off. Nothing is tinted where they show, even with another part of the
  hunter far behind.
- What's see-through takes the mark off too, and doesn't cover them: a cloaked
  monster, or a particle in that layer. When the commands between turn off
  depth writes or the depth test, the hunter's are copied one more time first,
  into the stencil alone, by the finished depth buffer.
- The copy passes what's farther than the depth buffer and not marked, and
  marks it, so each pixel is blended once, however many of the hunter's
  meshes cross it. It's blended by fixed amounts. Then the stencil goes off.
- It's one colour: the material's emissive colour is the silhouette's and
  its others are black, with the update from vertex colours off, so no light
  or vertex colour comes into it. The texture function is BLEND with the same
  colour, so the texture only gives its alpha.
- There's no test for whether anything hides the hunter, to skip the copy:
  with the game's camera no wall with collision comes between it and them,
  and what does (leaves, ledges, monsters) can't be told cheaply.
- In the copy the projection's depth term is scaled by
  `depth / (depth - 60)`, which brings the hunter 60 units nearer for the test.
- Then what it set goes back to the last the hunter's commands set it to, or
  the game's usual value.
- Commands with a jump in them, or over 0x2000 words of them, aren't copied:
  there's no silhouette. A frame's command buffer is 0x40000 bytes, and a
  hunter is some 2400 words of it.
- Photo mode is asked for with photo.c's `rf_photo_on`, not by the save's
  pause byte, which Hunter's Pact's window sets to the same value.

| Extern                 | What                                            | EU         |
| ---------------------- | ----------------------------------------------- | ---------- |
| `rf_silhouette_list`   | global holding where the next GE command goes   | 0x089CC000 |
| `rf_silhouette_camera` | global holding the renderer                     | 0x089CBBE4 |
| `rf_silhouette_draw`   | the scene's draw, called once (from 0x0888FDB0) | 0x0884BB58 |
| `rf_silhouette_mode`   | the disc's choice + 1                           |            |

## Monster boosts

`blob/monsters.c` scales large monsters for any feature that asks
(`blob/monsters.h`): each registers a booster with `rf_add_booster`, which
says how many percent of health, attack and defense to add to a monster;
boosters compose (+30% and +50% make +95%). On hook 0 it walks the
monster manager: health and max health are rescaled whenever the total
changes, by (100 + new) / (100 + old), so a boost that comes after the
monster spawned still applies; attack (`+0x380`) and defense (`+0x384`),
float multipliers the game writes again at spawn and at rage start and
end, are rescaled from the game's value whenever it writes them. Boosters
are asked every frame, before the scaling, and `rf_monster_is_new(slot)`
tells them when a monster is first seen: a new pointer or species, alive
after dead, a max health other than the one last written, or a new quest.
A quest has ended when `game_task` is gone (the village loads `lobby_task`
at its address, seen on EU), which the pad hook notices since it runs on
every frame; the clock going up counts too.

## Poogie's luck

`blob/poogie.c` defines `rf_hook5`, the game's weighted picker done as the
game does it (the game's RNG, `rf_pick_rand(*rf_pick_rng, 0)`, modulo the
list's total chance, then a walk), except that with event flag 0x1AC set
(a happy pet since the last hunt) it rolls 2, 3 or 4 times by how many
happy hunts the save has seen (50 and 200 are the steps) and keeps the entry
with the lowest chance. On hook 2 it counts a happy pet and a tumble (flag
0x1AB) once each, on the frame the flag is first seen set, in the save
data. `rf_poogie_test_rolls` is 1 for play and 1025 for `?poogie-test`.
`test/poogie-luck.test.ts` runs the stub, the blob and the quest reward
walk in the interpreter.

## Hunter's Pact

Whetstone's `blob/pact.c` (with the parts it includes, `blob/pact-*.c`) on
hooks 0, 1, 2 and 4, with `monsters.c`, and a reward pool made per disc
(`pactPool` in `src/patches/pact-pool.ts`; `pactFeature` in
`src/patches/pact.ts` hands it to `applyMods` as a `LoaderFeature`), linked in as
`rf_pact_pool` (`linkBlob`'s `data`).

- **Quest start.** Hook 0 sees a new quest when hook 2 saw `game_task`
  go since the last one, or when the clock (quest `+0x10`) goes up. It
  waits 20 quest frames, then until the loaded quest file's pointer (quest
  `+0x4C`) is in user memory, before it reads anything. It draws three
  penalties from different groups that fit the quest, each with a reward
  its weight picks from the quest's rank (header `+0x44`: 2 High, 5 G,
  else Low). While the window is open the game is stopped by its own pause
  with the byte at 2, as photo mode does (`blob/photo.c`), and the clock is
  held. Paused, the game skips the gauges and hook 1 with them, so hook 1
  opens the window and hook 0 draws it from then on. Every game
  pointer it follows (the file, the hunter, the printer, the pad object)
  is checked first.
- **What fits.** From the quest file: a large monster if its large
  monster tables (header `+0x14`; 16 bytes each until a u16 0, `+12` the
  list of 60-byte records until emID 0xFFFF) name one; a delivery if the
  quest type (`+0x4C`) is 2 and its item (`+0x70`, amount `+0x72`) isn't
  in the supply box. A delivery of what the supply box holds (the
  gathering quests' Paw Pass Ticket) has no pact window. A time limit
  pact needs a clock that can fail the quest: never on a type-2 quest
  with nothing to deliver or a Paw Pass to deliver, which time over wins. Delivering
  more raises the delivery goal's count as set in the quest object (quest
  `+0x738` + 8 × goal, `+6`; the game copies the file's goals there when
  the quest starts and checks them every frame), its count left with it
  (`+0x728`), `+0x72` to match, and each language's goal line (a copy with
  the new number).
- **Zenny** is a share, by weight, of the rank's pay for the quest's stars
  (`rank_pay`, header `+0x44` and `+0x66`); a quest of no rank (Training
  School, Treasure Hunting, Subjugation, Challenge) pays a share of its own
  (quest `+0x14`). It's worked out when the window draws and again at the
  seal, from the same values. Pacts pay no HRP.
- **Pool.** A header of spans (u16 first entry, u16 count) per rank and
  kind (items of grade 1, 2, 3, then equipment), then 8-byte entries (u16
  ID, u8 type: 0xFF an item, else the equipment box's; u8 amount; u16 name
  offset), then the names, ASCII.
- **Window.** Hook 1 draws it in the frame of the HUD's "Armor Sphere
  received." card: `window(hud, rect, text, 0xFF)` (EU 0x0882FC50, JP
  0x0882FE94) draws a framed box from a rect (u16 x, y, w, h; glyph size
  14×14 at `+8`, `+9`; colour `+0xA`; frame style `+0xB`, 0 for the card;
  text position `+0xC`; line height `+0x10`) and sets the printer's glyph
  size, colour and line height. The card's own code (EU 0x0885A23C) found
  it: traced from a savestate with the card up, through the `sprintf` of
  "`~C02%s~C00 received.`" left on the stack. The lines go through the
  print `window` calls at `+0xFC`, `print(printer, x, y, "%s", line)` (EU
  0x088920A8, JP 0x08891B68), which reads `~Cnn` colours and `~Bnn` button
  icons in the line; the other print (EU 0x08891474) shows them as text.
  The printer is the global the main loop resets right after `padRead`.
- **Layers.** The HUD queues its shapes into display lists by layer, 9 to
  14, which are drawn in order: the layer is the HUD object's `+0x534`
  byte when a shape is drawn, and the printer's text goes to 9 plus its
  `+0x12F` (0 to 5). The gauges draw in 9, the map and item bar later, so
  the pact sets both to the last (14 and 5) while it draws and puts them
  back after. Under the window, `fill(hud, x, y, w, h, r, g, b, alpha)`
  (EU 0x0882D8DC, JP 0x0882DB20; the ninth argument on the stack, as the
  game's fades pass it; `rf_call9`) darkens the screen, and again for the
  cursor's highlight. Its sibling just before (EU 0x0882D6F0, the gauges'
  fill) is opaque: its colour is 5551 with the alpha bit set.
- **Input.** Hook 2 reads the buttons (and the stick, as up and down)
  from the controller data. While the window is open, and after until
  every button is up, the pact sets the game's input lock (pad object
  `+0x17`), as shops and dialogues do, unless the game holds it already.
  If the window wasn't drawn for two frames (a cutscene, the HUD hidden),
  it lets go and asks again when the HUD shows.
- **Seal.** With nothing taken, nothing is written. Otherwise the
  penalties are applied once: the clock, monster health and attack (via
  `monsters.c`), a faint's penalty (quest `+0x18`; one cart sets it to
  the whole reward), the loaded quest file's supplies (`+0x08`, emptied by
  moving the end marker to the first entry), and the loader's last-file
  index (quest `+0x714`) set to 0xFFFF so the edited file is read again
  next time. Frail clamps the hunter's health each frame after. Zenny and HRP rewards are added to the quest's (`+0x14`,
  header `+0x3C`; the faint penalty `+0x18` keeps its share), which the
  game pays only on completion; luck goes in the hunter's skill ids for
  the reward roll.
- **Payout.** Hook 4, once a completed quest: items go in the reward box's
  first free slots (save `+0x390`, 32 of them; the quest's own rewards fill
  the first 16, captures' and breaks' the rest), equipment in the equipment
  box's first free slot (save `+0x548`, 12 bytes a slot: `01`, type, u16 ID,
  the rest 0). The game's own routine finds that slot (`freeSlot(save)`, EU
  0x088506A4, FUC 0x088505E8) in the 800 to 1000 slots the hunter's box has;
  where it isn't found, the blob searches the first 800. Equipment is offered
  only while the box has room for it, beside the other offers' pieces. A
  reward with no free slot in its box isn't paid; for items, that takes both
  halves of the reward box, which the roll caps at 16 each, being full. A
  quest left unfinished never reaches the hook, and the next quest forgets
  the pact.

`packages/whetstone/test/pact*.test.ts` run it in the interpreter against a fake quest, HUD,
hunter, pad, printer and save.

## Dire monsters

`blob/elite.c` registers a booster with the shared monster boosts
(`blob/monsters.c`, from randomfu's Hunter's Pact), which ask it once a frame,
on hook 0, about every active large monster, and scale HP and the attack
multiplier by what the boosters say. It also counts frames on hook 2,
where it sees `game_task` replaced by the village's `lobby_task`: a new
quest. It needs, per disc (`src/patches/elite.ts`), beside monster
health's manager and species table:

| Extern            | What                                             | EU         | JP         | Found by                             |
| ----------------- | ------------------------------------------------ | ---------- | ---------- | ------------------------------------ |
| `rf_quest`        | global holding the quest state                   | 0x08A62C7C | 0x08A5DD4C | `game_task`'s `lw`/`lb 0x116` of it  |
| `rf_rng`          | global holding the game's random number object   | 0x08A631A0 | 0x08A5E270 | what most `jal rand` load into `$a0` |
| `rf_rng_streams`  | where its u16 states are in it (a constant)      | 0xF7A56C   | 0xF7A3AC   | `rand`'s `lui`/`ori` (EU 0x088900C4) |
| `rf_apply_size`   | `game_task`: scale the model from its size `(m)` | 0x09AC7668 | 0x09AC2938 | its exact code                       |
| `rf_elite_chance` | the chance in percent (a constant)               |            |            | the setting                          |

A monster rolls the first frame the shared boosts see it set up and alive
([Dire monsters](monsters.md#dire-monsters) has what the roll is made
from; the random streams only start a save's first round); a new monster in
its slot, or a new quest, rolls again. For a Dire monster the booster adds 50%
HP and 30% attack, and writes the rest whenever the game has written it
anew: the speed bonus (`+0x769`) when it's 0; the rage threshold (`+0x570`)
when it equals the species' (`+0x1AC` of its table entry, then `+0`); the
rage time left (`+0x56C`) on the frame rage starts; the base scale (`+0x270`),
after which it calls `rf_apply_size`; and the tint.

The tint is in the monster's own materials. The EBOOT's model renderer
(EU 0x0886477C, called from `game_task` with the entity `+0x50`) sets each
mesh's GE material from a table that `+0x58` points to and `+0x5C` ends:
16 bytes each, diffuse RGB (`0x56`), alpha (`0x58`), ambient RGB (`0x55`),
then the texture index at `+8`. The table is a copy inside the entity
(Giadrome's at `+0x830`, 12 entries, on EU and JP savestates), so
changing it changes that monster only. Each frame the blob scales the
diffuse and ambient channels: red up to ×1.16, green and blue down to
×0.77 and ×0.82, pulsing between half and all of that every 150 frames. A
colour the game changes is taken as the new base.

Rewards are written in the quest file in memory (quest state `+0x50`; its
reward tables at `+0x5C`): the header's zenny (`+0x54`) and points
(`+0x3C`), the main table's draws (`+3`, at most 9 of the roll's 10
slots) and its items' chances. The blob keeps the values it found, so a
quest file it finds as it left it (not read again) is put back first.

The species' rage routines (meter, start, end, the per-frame countdown),
the animation speed code and the model renderer are the same words on EU
and JP but for addresses, and so are all the offsets above. Tests:
`test/elite.test.ts` runs the blob in the interpreter.

## Unknown Monster quests

randomfu's `packages/randomfu/blob/unknown-quests.c` on hook 3, a
`LoaderFeature` (`packages/randomfu/src/patches/unknown-quests.ts`;
`packages/randomfu/README.md` has what it does for the player). The quest loader, EU 0x08870AEC / JP 0x08870AE4, is
`(quest, u16 id, buf)`, a state machine its caller runs every frame until
it returns 1:

- Step 0 (`quest+0x716` is 0): maps the ID to its DATA.BIN file through a
  table of groups (EU 0x089A7CE8: by thousands below 10000, then 10xxx,
  11xxx, 2xxxx, 30xxx, 40xxx, 50xxx), returns 1 at once if `quest+0x714`
  says that file is loaded, else allocates 0x6800 bytes and starts reading.
- Step 1: when the read is done, decrypts the quest into `buf` (0: the
  default buffer, EU 0x08A5C440 / JP 0x08A57510), frees the read buffer
  and returns 1.

`lobby_task` calls it when a quest is accepted (`buf` is the town's quest
buffer) and `game_task` when it starts (the default buffer, the ID from the
save at `+0x6AF12`). The hook's stub is one for both, entered with the
phase in `$t4`: it stores `{quest, id, buf, result, phase}` at `sp+16`,
dispatches, makes the call with the arguments read back from there (so a
callback can change `id`), then stores `$v0` and dispatches again with
phase 2. 27 words.

The blob, on a new load (step 0) of one of its IDs, rolls (accepting) or
keeps the accepted roll (departing), sets `+0x714` to 0xFFFF so the file is
read again, and swaps the ID for the template's on every call of the load.
When the load returns 1 it rewrites the buffer: species at every large
monster record and preload entry, levels, the target and objectives,
`questId`, stars, size `+0x38`, size spread `+0x4A`, money, clears the
urgent and key bits, and writes the reward tables and one text block (all
seven languages point at it) after the quest's end, with the header's
pointers moved to them. `unknownTables` leaves out any roll whose rewards and
text wouldn't fit in the loader's 0x6800-byte buffer (`rewardBytes`,
`textBytes`).

The board lists and their pointer table (EU 0x089B1E64, JP 0x089AEF28)
are found from the function that counts them (`LIST_COUNT_SIGNATURE`), and
the system timer that seeds each roll is `sceKernelGetSystemTimeLow`,
imported by both EBOOTs. The tables are linked after the code as the
`rf_uq_data` symbol (`linkBlob`'s `data`), so the blob has them at a known
address; `packages/randomfu/test/unknown-quests.test.ts` runs the stub and blob against a fake
loader.

## Key quests

`blob/key-quests.c` on hook 6 ([Key quests](quests.md#key-quests) has what it does for the
player). The hook wraps `lobby_task`'s one call of the quest counter's
card function, so it runs every frame the card shows, after the card is
drawn. The blob reads the shown quest's type from the record copy the
card draws from (EU 0x09B03F40, JP 0x09AFECD8) and, with bit 26 set, draws
a yellow ★ in the card's top right corner with `print(printer, x, y, shadow,
colour, text, dx, dy)` (EU 0x0889198C, JP 0x0889144C), as the card draws
"CLEAR!!" in its top left. It sets the
printer's glyph size bytes (`+0x12C`, `+0x12D`, `+0x15F`) to 14 for the
print and puts them back: the bytes the game's setter (EU 0x08890DE8)
writes, which `findKeyQuestSites` checks in the EBOOT, since the line height
(`+0x15F`) can also be set on its own. The ★ is UTF-8, as both discs'
text is. Every address and the label's place are link-time constants that
`findKeyQuestSites` reads from `lobby_task`; the hook's call is patched in
the overlay (`code-loader.ts`, `hooks.questCard`). `test/key-quests.test.ts`
runs the stub and blob in the interpreter, and `test/code-loader.test.ts`
runs the patched call.

## Toolchain

Two routes were weighed:

- **Hand assembly** with `src/patches/mips.ts`. This is how the compaction
  and the loader are written. It needs no tools, and every word is
  reviewed and run in the test interpreter. It's slow to write and hard to
  change beyond a few dozen instructions.
- **C, compiled by clang** (chosen for blob code). Homebrew `llvm` (clang 23) has the Mips target. It compiles `--target=mipsel-unknown-none-elf
-march=mips2 -mstack-alignment=16 -msoft-float -mno-abicalls -fno-pic -G0 -Os -ffreestanding`.
  MIPS II is a subset Allegrex runs: no FPU, no `$gp`, no PIC. The game
  keeps `$sp` 16-byte aligned for its VFPU `sv.q` spills, which O32's own 8
  would break in game code the blob calls (PPSSPP's JIT with Fast Memory
  off crashes on it as a quest starts). There is no
  `ld.lld`, and it isn't needed. `src/blob/link.ts` (about 300 lines)
  links the objects at a given address with the four relocations such
  code uses (`R_MIPS_32/26/HI16/LO16`). Undefined symbols resolve to game
  functions found per disc (`sceIoOpen`, …). pspdev's psp-gcc would also
  work. It isn't installed here, it's a much larger dependency, and
  Allegrex-specific instructions (`ext`, `ins`, `min`, `max`, VFPU) aren't
  needed yet.

**Size.** Every file is built with `-Os` and with clang's delay slot filler
searching past the branch too, which it doesn't by default (`FILL_DELAY_SLOTS`,
`blob/compile.mjs`): 25 KB less in the blob, 5 KB in the bank, and never more
instructions run. A file with a line `/* @small: why */` before its first
`#include` is built with `-Oz`: another 17 KB and 15 KB from the 16 that have it.
That's slower: built so, all the code runs 12% more instructions (over the tests'
runs), the perks 16% and the pact 14%. So it's for screens and windows, not for
what works each frame of a hunt (a glance at the buttons each frame is fine).

**Calling convention.** clang's MIPS targets are O32, N32 and N64; it has no
EABI, which PSP code uses (arguments 5–8 in `$t0`–`$t3`, no argument area
on the stack). The two agree for up to four 32-bit integer or pointer
arguments and a 32-bit result, so calls between blob and game code must
stay within that (`blob/rf.h` says so), or go through `rf_call8`, which
sets `$t0`–`$t3` for calls into the game. An O32 callee may also store its
arguments in its caller's frame (`sp+0..15`), so the loader's frame leaves
that space free when it calls `rf_init`. psp-gcc would lift the limit.

**Prebuilt objects are committed** (`node blob/build.mjs` writes them as
base64 into `src/blob/*-object.ts`; randomfu's `blob/build.mjs` does
the same for its own, into `packages/randomfu/src/blob/`). Whetstone and
randomfu run in the browser (`apps/whetstone`, `apps/randomfu`), and
players shouldn't need a compiler. The objects are
relocatable, so one object serves all four discs (EU, US, JP, FUC). They're
regenerated files of single-line base64, from a few KB up to hundreds of KB
(`perks-object.ts` is about 296 KB), so review the C source, not the diff. The
catch:
whoever edits `blob/*.c` (or a header randomfu's C includes) must run the build script with clang installed.
Clang versions change the bytes, so `blob/compile.mjs` pins one, and CI
rebuilds the objects with it and compares (`node blob/build.mjs --check`).

## PRX alternative (not built)

Is there room to load a PRX with `sceKernelLoadModule`? The PPSSPP
savestate shows the kernel's user-memory allocator. The one in slot 1 (in
game, EU) had:

- the EBOOT image at 0x08804000–0x09D65500 (all the game's arenas are
  static, and its newlib heap is only 32 KB);
- `UserSbrk`, `sceFont_Library`, `net_common`, `net_adhoc`, `av_atrac3plus`
  and thread stacks at the top;
- **one free block of 0x22F200 bytes (2.2 MB) at 0x09DB2A00.** The blob's
  room is now at its start.

So a PRX would fit, in PPSSPP at least. The EBOOT doesn't import
`sceKernelLoadModule`, but it does import `sceKernelLoadModuleByID` (load
from an open file) and `sceKernelStartModule`, plus
`sceKernelAllocPartitionMemory`. Open questions:

- **Real hardware.** Untested. Infrastructure modules (`sceHttp`/`sceSsl`,
  imported for DLC download) may load later and need that memory.
- **Persistence.** A PRX or allocated block isn't saved with the save.
  That is fine for code, but feature data needs save space anyway.
- **Simpler variant.** The same blob in memory the loader takes with
  `sceKernelAllocPartitionMemory`, at a fixed address (`PSP_SMEM_Addr`). It was
  a prototype (`?loader-memory`, PR #450): it worked, but needed 30 more cave
  words than raising `memsz` and a word the hooks check, since a blob from an
  earlier boot can still be there, and another module could have had the memory
  first.
- **Signing.** An unsigned PRX needs CFW or PPSSPP. So does Whetstone's
  decrypted EBOOT already.

## Damage numbers

`blob/damage.c` on hooks 7, 0 and 1 ([Damage numbers](hud.md#damage-numbers) has what it does for the
player; `src/patches/damage.ts` finds the addresses).

**The hit.** `game_sub` works a hit on a monster out in one function (EU
0x09C43458 / JP 0x09C3E448), EABI `(attack, hunter, monster, ?, hitbox,
pos)`, keeping the attack in `$s5`, the hunter in `$s4`, the monster in
`$s3`, the hitbox in `$s2` and its hitzone row in `$s0`. The raw damage is
`attack+0x1E` × `attack+0x77` / 100 × hitzone × sharpness × the hunter's
`+0x380`; the element's share, a float in `$f26`, is added to it (EU
0x09C44A4C: `trunc.w.s $f0, $f26 … addu $a0, $s1, $a0`), and the sum, in
`$s1`, goes into the monster's part damage for the frame: `+0x3B8`, an s16
per hitbox part (`hitbox+6` & 7). The next call, with that store in its
delay slot, is the status buildup `(monster, attack)` (EU 0x09C44F08), and
hook 7 takes it (`HIT_SITE_SIGNATURE`, with `ELEMENT_ADD_SIGNATURE` at most
0x400 bytes before). The stub, a 64-byte frame and 22 words, stores `{$s3,
$s5, $s4, $s2, $s0, $s1, mfc1 $f26, $s6}` at `sp+16` as a `struct rf_hit`,
dispatches, then makes the call with `$a0`/`$a1` reloaded and passes its
`$v0` back. The runtime runs hook 7's callbacks, some of which add to the
part damage (a Guild perk's second helping, an open wound's extra), then
writes what they added, from the monster's part damage before and after, in
the struct's `added`, and runs the hit's readers (`rf_on_hit_taken`): damage
numbers and the hunt statistics show `damage + added`, so a feature that
adds to a hit is shown without telling them. The monster's update (`game_task` EU 0x09AC8350) takes each
part's damage times the defense multiplier `+0x384` off its HP: the damage
as a float times the multiplier, rounded to a float, cut to a whole number,
and at least 1 for a part with damage (EU 0x09AC8378). A multiplier such as
0.7, a float a hair under it, takes 7 from 10, where the exact product would
cut to 6. Damage numbers do the same per hit, where the game does it once a
frame for all of a part's hits, so several hits on one part in one frame can
show a little more or less than they take. The element's share (EU
0x09C44714) is the hit's element values, each times its hitzone (row bytes
4 to 8) over 100, summed and times one factor, and is cut and added to raw
after raw's own adjustments, so `$f26` is exactly what the hit adds. Then
Felyne Constructor (kitchen skill 43) makes the whole sum ten times on
breakable rocks (EU 0x09C44A64 to 0x09C44AC0): when `$s6`'s low byte is 1,
the kitchen skill check (EBOOT EU 0x088D6A54, `(hunter, 43)`) gives 1, and
the unit's class `+0x1E9` is 1 and its type `+0x1E8` 0x1D. The stub passes
`$s6` and damage numbers call the check, to grow the element's share with
it. Damage a
callback adds to the part's would be taken like the game's own (damage
numbers only read it).

**A hit on a monster another console runs.** Online, one console runs each
large monster. The hit function asks `(monster)` (EU 0x09C44ED8: 1 for a
unit that isn't a hunter and whose `+0x6DB` is 0) and, told 1, stops (EU
0x09C447D0 to 0x09C448AC), before the damage and hook 7. By then it has the
hitzone and sharpness (`$f29`), the hunter's attack multiplier (`$f27`) and
the element (`$f26`). Hook 16 takes that call (`ELSEWHERE_SIGNATURE`): the
stub, an 80-byte frame, makes the call and, when it says 1, passes a `struct
rf_hit_elsewhere` to the runtime's `rf_hook16`, which does the rest of the function's sum
(EU 0x09C448B0 to 0x09C44AC0) in its order and rounding: the attack's power
(`+0x1E`) by its percentage (`+0x77`), three times on a sleeping monster
(`+0x3CF` 2, `+0x4C0` run out), 1.1 times for `+0x3CF` 3 and 4, by `$f29` and
`$f27`, a quarter from a monster, at least 1, then the element and Felyne
Constructor (`rf_damage_elsewhere`, `blob/hit-sum.h`). It hands the hit to the
readers `rf_on_hit_elsewhere` registered: damage numbers, monster health,
hunt statistics, sleep grace and the Hunter's Pact (Bloodthirst's heal and Clean
cuts' bounce). `$fp` isn't 0 for a hit that does none. The answer matches the
other console's: the affinity in the power, and the swings that carry a
status, come from the hunter's `+0x322`, rolled as a move starts (EU
0x09A67584) and sent in its packet (EU 0x09A71BB4, 0x09A72250).
`test/hit-elsewhere.test.ts` runs the disc's own function both ways and
compares them. A call is either hook 7's or hook 16's, so a hit never shows
twice as a monster changes hands.

For melee hits the function writes the hit's quality, hitzone × sharpness,
to `attack+0x74` (and the hunter's `+0x397`): 3 at 1.0 and up, 2 at 0.45,
then 1 and 0; it's 0 for shots, so the blob takes a weak point as quality
2 or more, or quality 0 and a shot hitzone (row byte 3) of 45 or more. The
element flags are `attack+0x28`: 0x10 fire, 0x20 water, 0x40 thunder, 0x80
ice, 0x100 dragon (1, 2, 4, 8 are statuses). Affinity's roll is in
`attack+0x2B`: 0x80 a critical, 0x40 a negative one.

**Where to draw.** `jointPos(entity, out, joint)` (EU 0x08865F24 / JP
0x08865F1C) gives a joint's world position from its matrix; a hitbox's
first halfword is its joint. `project(camera, out, in)` (EU 0x08814674 /
JP 0x08815434) gives screen x and y in pixels, depth and w, with VFPU
`lv.q`/`sv.q`, so both vectors are 16-aligned in the blob. The camera is
behind the global every `jal project` loads into `$a0` (EU 0x089CBBE4 /
JP 0x089C6CB4); the game's own name tags project with it and print at the
result. The blob projects on hook 1 and prints with the code-aware print
(`pact.ts`) at the printer's bottom layer, setting the printer's glyph
size (`+0x12C` width, `+0x12D` height, `+0x15F` line height, as the setter
at EU 0x08890DE8 writes them) per number and putting it back.

**Time.** Numbers age by the quest clock (HUD `+0x1230`, ticks
left) on hook 0, so they stop while the game is paused; the clock going up
or `game_task` going away is a new quest, which clears them.

## START menu

`blob/menu.c` on hook 8, linked in with damage numbers
(`src/patches/menu.ts`; `game-hooks.ts` finds the sites).

**The menu** (EU) is EBOOT code on the HUD object (`hud`, EU 0x09A04BA0):
`+0x52D` is 1 while it's open, `+0x57C` 0 for the list and 1 while an
entry runs, `+0x57D` the cursor (0 to 11, kept between opens), `+0x5E8`
bit 2 the help bar. The HUD update (EU 0x0883F270) opens it on START and,
while it's open, calls its input (EU 0x08848E04) with the buttons pressed
this frame or auto-repeated (EU 0x0884FB6C, raw PSP bits). In the list ×
(0x4000) calls `select(hud, cursor)` (EU 0x08849120, a jump table of 12):
0 opens the entry (`+0x57C` = 1), anything else buzzes. ○ or START closes
the menu. While an entry runs, `run(hud, cursor, buttons)` (EU 0x08849214,
a table of 11) every frame: its result's 8 closes the menu, 0x2000 goes back
to the list; Options returns `buttons & 0x2008`. The list's draw (EU
0x08818C94, in the HUD's layer 10) labels each row with `msg1(obj, id)`
(game_task's getter for message table 1, EU 0x09A63198) from a u16 ID
table (EU 0x089B54E0: 0x6D Items … 0x77 Abandon Quest, then 0x78
`--------`), each row in the colour byte at `$s0` (0xA greys it). The last
entry, the placeholder, is greyed on both of the draw's paths, refused by
`select` and not in `run`'s table.

The HUD draws the menu in its layer 10 from one call (EU `jal 0x0883FAD4`
at 0x0883F854, `hud` in `$a0`).

**The village's menu** is other code on the same HUD object, with the same
shape: `+0x111D` open, `+0x1118` state, `+0x111C` cursor, 14 entries in two
pages of 7, the last (13) a greyed placeholder. Its list draw (EU
0x0883488C) gets each label from `lobby_task`'s getter (EU 0x09A7B790)
with `$s2` pointing at the row's u16 ID in a table in `lobby_task` (EU
0x09B051A0, found from the draw's `lui`/`addiu`), the colour byte at `$s0`.
Select is EU 0x08834D3C (called at 0x08834B84), run 0x08835098 (at
0x08834C4C, a table of 13), and the layer-10 draw call is at 0x088346C0
(`jal 0x08834730`, `hud` in `$a0`). The game draws nothing for the
placeholder while it runs, in either menu.

**The hook** takes each menu's four calls, each its function's only call
(`MENU_*_SIGNATURE` and `VILLAGE_*_SIGNATURE`, immediates masked). Each
call goes to two words that set `$t4` to its site (menu × 4 + `RF_MENU_*`)
and branch to one shared stub, with a table of the game's functions by
site (all in the blob). The stub has a 64-byte frame with a
`struct rf_menu` at `sp+16`: the call's `$a0`–`$a3`, `$s0` and `$s2` (the
label loops' row), the site, the game's function, `handled` (0) and
`result`. It dispatches; if the blob set `handled` it returns `result`,
otherwise it jumps to the game's function with the call's registers and
return address, as if called. With no setting to show, both menus are the game's.

The blob decides the rest:

- Label: the placeholder's row is the quest's ID in `$a1` (read from the
  ID table, extern `rf_quest_menu_id`) or the village's ID address in
  `$s2` (`rf_village_menu_id`). For it, `menu.c` returns its label and
  clears the row's colour byte at `$s0`, without the game's call.
- Choose and run: for the placeholder's cursor, `RF_MENU_SELECT` returns 0
  (opening it) and `RF_MENU_RUN` gets the buttons in `$a2`.
- Draw: `menu.c` makes the game's call, then draws its window.

Once a quest is over, `blob/quest-end.c` takes Abandon Quest's row (10) in the
same four calls: it's End Quest ([Quest end](quests.md#quest-end)). Its callback runs before
`menu.c`'s, making the draw call itself.

Other calls can share the stub (`calls` in `assembleHooks`, sites 8 on:
`RF_CALL_*` in `blob/rf.h`). Send All to Item Box (`blob/send-all.c`) takes `box()`'s call to the label
getter (EU 0x0882F8A8, `CALL_SITE.rewardLabel`), and its quest draw callback
runs before `menu.c`'s, making the game's call itself (`menu.c` then
doesn't). The target camera (`blob/target-camera.c`) takes the follow
camera's read of the yaw it turns to (EU 0x08887614): its call's `game` is
two words left in the projection update, `jr $ra; lh $v0, 0x80($a0)`, and
the blob knows its call by that address, since its site number depends on
whether Send All is on.

**How the calls get their numbers.** A call's site is `FIRST_CALL_SITE`
plus its place in the list, so the list's order is on the disc. Each
feature declares its own calls (`LoaderPart.calls`), and a call that blob
code knows by its number names the extern that gets it (`LoaderCall.site`,
such as `rf_bestiary_site`). The Guild perks give a group per track
(`Perks.calls`, `callTrack` in `perks.ts`), each naming the extern of its
first call (`rf_perks_fortune_site`), which is `NO_SITE` when the track
isn't in. `numberCalls` (`game-hooks.ts`) numbers the groups in order and
returns the calls and every site extern. The order is `CALL_ORDER` in
`mods.ts`: the features of `MENU_FEATURES` and photo mode, the target
camera's after Send All's, then the perks' tracks, which isn't the link
order. After them come the screen ratio's (`rf_ratio_pins`), Reward screen
categories' (whose capture/break pick is the Fortune perks' call when
they're in), scent's, the small monsters' calm, online play's and last
the pact's and a randomizer's features'. A feature with calls but no place
in `CALL_ORDER` is refused (`menuCallGroups` throws), and
`test/call-sites.test.ts` checks that every one of `MENU_FEATURES` has one.

A group may share a call an earlier one took, rather than hooking it
twice: the menu features' by address (a later taker's site is left unset,
as it always was), the pact's and a randomizer's by address and file.

`menu.c` gives the label "Whetstone" only when a feature has added a
setting. While the list's cursor is on it and the help bar shows (`+0x5E8`
bit 2), whose text for the placeholder is empty, the draw prints a
description in it, where the bar's rect (EU 0x0893B16C) puts
text. It takes the entry (clearing the bar's bit, and setting it back on
the way back to the list), moves its cursor, changes settings and turns
its tabs (a setting's `group`, `RF_GROUP_*`, with L and R; a tab's pages of 11
rows run on with up and down) from the buttons, and returns
`buttons & 0x2008` like Options. The game draws
nothing for an entry it has no draw for, so the window is drawn on the
menu's draw while that menu has the entry open, in the HUD's top layer (14)
above the rest, the way the village's Options draws (EU 0x08839824):

- `box(hud, list, title, cursor, alpha, names)` (EU 0x0882F580,
  `BOX_SIGNATURE` in `src/patches/menu.ts`) draws the frame (style 3), the
  title on its light bar, the lines between rows and the rows' names. Its
  list is window()'s rect followed by the rows, their names, the list's
  flags, and the cursor bar's and title's places; `menu.c` fills it as the
  game's template routine (EU 0x0882FA24) does for the village Options' (x
  232, y 40, 32 columns wide, a title), 16 higher. `names` 3 takes the names as string
  pointers (the others are message IDs for the game's getters); box() ends
  the list early at a u16 0xFFFF, so `menu.c` keeps the names 4-aligned.
  Cursor -1 draws no cursor bar, as Options: the bar is as green as the arrows, which
  can't be seen on it. The cursor is an arrow of fills in the column before the names, and its name in colour 5.
- Each value is printed in colour 5, a switch's OFF in white, centred on the list's x + 191 (5 left of the game's, for what's right of them) at 7
  pixels a column.
- `arrows(hud, x, y, w, alpha)` (EU 0x0882E6F0, `ARROWS_SIGNATURE`) draws
  the pulsing green arrows either side of the cursor's value, if it's a choice of several, at the text's
  x + 141 (the game's is 0x92), 0x46 wide, alpha 0xF0.
- The setting's help is in window(), in the help bar's frame (0) but left
  of the list (8, 24, 216 by 112: 28 columns, 6 lines), so the list can run
  down the screen; the village's Options puts it under its list (EU
  0x0893B180: 216, 152, 256 by 112).

Settings keep their choice through their own
`get` and `set`, in Whetstone's save data: monster health's is
`monster_hp`, damage numbers' `damage_numbers` and attack hitboxes'
`hitboxes`, the mode + 1 (0 for the disc's, which the blob gets as an
extern of its mode + 1, since an extern's address can't be 0). The three
features go in the blob on every disc, off or not, so the menu can turn
them on; rows are in the order the features' inits add them.

## Not yet tried

- On hardware, at all: that a real PSP's kernel gives the larger block as
  PPSSPP does, and that the network modules still fit after it.
- Receiving Guild Cards (exchange), up to the 94th.
- Damage numbers, in game at all: the text's size and advance at glyph
  sizes other than 14 (the blob assumes digits are half as wide as high),
  and the clock's rate (taken as 30 ticks a second).
- The START menu entry's window, in game at all (the village's label was
  seen as the game's placeholder before the village was hooked). That ×
  chooses and ○ goes back on EU is from the code (raw bits, no swap seen
  in the pad read).
- How long the blob, 308 KB with the default settings, takes to read from a
  real UMD, at boot and at each save load.
