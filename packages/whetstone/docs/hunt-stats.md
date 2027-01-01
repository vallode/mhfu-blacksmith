# Hunt statistics

`quests.huntStats` (on by default; off in randomfu) adds a page of what each
hunter did on the quest, a column a hunter or Felyne Comrade
(`src/patches/hunt-stats.ts`, `blob/hunt-stats.c`). The columns are named when
there's more than one. Every hunt is also kept, added up in the save and one by
one in a file beside it ([All hunts](#all-hunts)).

## Where it opens

- **Over the reward screen**, with SELECT, as a box under the time left says.
  It never opens by itself, so the rewards come up as they always did. ×
  closes it. The reward screen's time runs on, so the page says how much is
  left.
- **On a quest**, from "Hunt Statistics" on the START menu: the
  numbers so far. The game isn't stopped, and a blow closes the page.
- **In the village and the Gathering Hall**, from the same entry: the last
  hunt, until the next quest starts or the game is turned off. △ turns to every
  hunt so far and back; before the first quest after loading, every hunt is all
  there is.

L and R (or left and right) turn its tabs, and it opens on the last one
shown on that quest. The game gets no buttons or
stick while the page is open, nor until what closed it is let go. With two or
more in the party, the most of each row is yellow, and the Attack tab has a
bar of each one's share of the damage.

## What each row counts

Attack:

| Row                 | Counts                                                                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Damage dealt        | What hits took off monsters, large and small, perks and pacts included; a last hit counts only the health left; hits on the Veggie Elder and the miner count nowhere |
| Share of the damage | Of the party's                                                                                                                                                       |
| Damage a minute     | Over the hunter's time on the quest, not only in combat                                                                                                              |
| Elemental damage    | The element's part of Damage dealt                                                                                                                                   |
| Bombs and shells    | Damage of the fixed kind                                                                                                                                             |
| Average, Biggest    | The biggest is before a last hit is cut to the health left                                                                                                           |
| Critical, Negative  | Affinity's roll, of the hits that have one: not bombs and shells                                                                                                     |
| Weak point hits     | The hits damage numbers show in orange ([Damage numbers](hud.md#damage-numbers))                                                                                     |

Effects: KO, poison, paralysis and sleep are the status built up on monsters
that can take it, as the status numbers show it ([Damage numbers](hud.md#damage-numbers)).
Finishing blows are large monsters', and small ones have a row of their own.

Defense:

| Row                   | Counts                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------- |
| Damage taken          | All health lost: blows, poison, heat                                                     |
| Times hit             | Blows only                                                                               |
| Health recovered      | All health won back, red health included; not what a faint gives back                    |
| Closest call          | The least health lived through                                                           |
| Longest without a hit | The quest's clock between blows                                                          |
| Evades                | Rolls and hops whose invincibility the Evade skills lengthen; not getting up from a blow |

Field: carves and gathers are the game's rolls, so one a carve, and for a
pickaxe or net one a swing. Drinks, food and whetstones count as they start.
A distance of 100 world units is written as a metre. Time in combat is the
time within ten seconds of a hit given or taken.

Quest: its time, the monsters slain and captured and the parts broken, the
party's totals and the reward. With [Dire monsters](monsters.md#dire-monsters) on, also the Dire
monsters the party slew or captured (`blob/hunt-foes.h`, by `rf_elite_is`),
which all hunts add up too.

A Comrade has "-" in the rows that can't be a Comrade's.

## All hunts

The village's page, turned with △, has two columns: every hunt together, and
those with one weapon class, or with lent gear, which up and down change. It starts at the last
quest's weapon, or the one most hunted with. The rows are the same ones, added
up (the biggest hit, hardest hit taken, closest call and longest without a hit
are the best of any hunt), and the Quest tab counts the hunts, how they ended,
the party's monsters and parts, and the rewards.

A sixth tab, Monsters, is only here: each large monster the party has slain or
captured, the most first, with a bar of the slain (blue) and the captured
(yellow), how many that is, and the fastest hunt. That's the quickest quest
cleared whose only large monster it was (one driven off counts as another), so
one always hunted with others has "-". Twelve fit, and up and down turn the
page. Their names, and which are large ones, come from the disc as it's made
(`largeMonsterNames`), as the species table isn't loaded in the town.

A quest counts once it has been played for a frame, however it ends:

- **Cleared**: its rewards were rolled (`RF_HOOK_REWARDS`).
- **Failed**: the party's last faint (quest `+6` is 6) or no time left.
- **Abandoned**: any other end.

It's added before the save the game offers at the quest's end is copied, or
else as the town loads.

Quests that lend their gear (the Training School's and the Challenge quests,
which have arena sets) count as any other, in all and in their weapon's
column. As that weapon isn't the hunter's own, their records are flagged, and
they're added up once more in the "Lent gear" column.

### In the save

Guild Card slots 90 to 92 ([Save data](code-loader.md#save-data)), so the
totals go back with the save when an older one is loaded. Slot 90 is
`struct totals` (`blob/hunt-log.c`): `RHT1` at `+4`, the file's ID, the number
of hunts, then a `struct hunt_class` for each weapon class and a
`struct hunt_monster` for each species (the hunter's damage to it, how many were
slain and captured, the cleared hunts that was on, and the fastest alone, in
seconds), which the Monsters tab shows, and last a
`struct hunt_class` of the hunts with lent gear, which are in the others too.
Slots 91 and 92 are the last 64 hunts'
records, 32 a slot. Slot 90 ends with [more of](#more-of-a-hunt) the last 20.

### The file

`SAVEDATA/WHSTONE_<disc>/HUNTS_<ID>.BIN`, beside `MHP2NDG.BIN`: every hunt of
one hunter, oldest first, with no limit. The ID is eight hex digits made from
the clock and the hunter's name at the first hunt, so each hunter of the save's
three has a file; a save copied to play on separately shares its ID, and so its
file's name. It's on `ms0:` or, on a PSP Go with the save there, `ef0:`.

It's little-endian. A 128-byte header, then 128 bytes a hunt (`blob/hunt-log.h`;
fields are only ever added at the ends):

| Header  | Is                                                        |
| ------- | --------------------------------------------------------- |
| `+0`    | `WHH1`                                                    |
| `+4`    | u16 the header's size, u16 a record's size: step by these |
| `+8`    | u32 the ID                                                |
| `+0xC`  | u32 the first record's number                             |
| `+0x10` | u32 the last one's: ignore any after it                   |
| `+0x14` | the hunter's name, 10 UTF-16 characters                   |

| Record  | Is                                                                                                                                             |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `+0`    | u32 its number, or 0 for a hunt the file missed: skip it                                                                                       |
| `+4`    | u32 when it ended, the console's local time as seconds since 1970; 0 unknown                                                                   |
| `+8`    | u32 Whetstone's version, `20261217`                                                                                                            |
| `+0xC`  | u16 the quest, u16 the weapon (among melee or ranged ones)                                                                                     |
| `+0x10` | u8 its class, u8 1 cleared, 2 failed, 3 abandoned, u8 hunters, u8 Comrades                                                                     |
| `+0x14` | u32 the reward, u32 the party's damage                                                                                                         |
| `+0x1C` | u8 each: large monsters slain, captured, parts broken, the party's faints                                                                      |
| `+0x20` | u32 flags: 1 the quest lent the gear; bits 1–2 its rank, 1 low, 2 high, 3 G (0 from older versions); bits 3–30 its [pacts](#pacts-in-a-record) |
| `+0x24` | eight of u8 emID, u8 slain in the low four bits and captured in the high; both 0 for one driven off or [not beaten](#more-of-a-hunt)           |
| `+0x34` | u32 each: damage, elemental, to small ones, bombs and shells                                                                                   |
| `+0x44` | u16 each, the counters from `S_HITS` in order; distance in metres, times in seconds                                                            |

#### Pacts in a record

The flags' bits 3 to 30 are the quest's [Hunter's Pacts](pact.md)
(`rf_pact_record`, `blob/pact-share.c`); all 0 with none offered, on a quest left
before the cards were sealed, with an online party's vote lost, or from a version
before they were kept.

| Bits       | Are                                                                                                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 3–23       | the three cards as they were sealed, 7 bits each: a penalty's place in `pact.c`'s list from 1, or a jackpot's from 64                                                                                                                            |
| 24, 25, 26 | the first, second and third card was taken                                                                                                                                                                                                       |
| 27         | a pact failed the quest by running its clock out (Unseen, Break, No Flash...). One cart and Glass fail it by the game's own faints: result 2, with One cart held and Glass, a jackpot lost to the faint, not                                     |
| 28, 29, 30 | the first, second and third card, if taken, still held at the end. One that never applied (a blade pact on a gunner), a jackpot lost to a faint or a bounce, or one that stopped (Soullink with no server; every card, with Quota missed) didn't |

What a card paid isn't kept. The numbers don't change: a new penalty goes just before
the jackpots in the list and a new jackpot last, in `test/hunt-pacts.test.ts` too. The page
copies them each frame of the quest, as they're gone before an abandoned one
is kept.

**When it's written.** The two calls that copy the save into its file
(`memcpy(slot, save + 0x4A0, 0x6A938)`) are on hook 8. After one, the save
dialogs' object says when the memory stick's work is done (`+0x970`) and
whether it worked (`+0x34`, `sceUtilitySavedata`'s result). Only then, and
only in the town, whose memory it borrows, is the file opened, brought up to
date and closed, all in one frame, so none is open if the PSP is put to sleep.

**How.** The save's 64 records are compared with the file's, those that differ
are written, and the header last. So a write that failed is made good by the
next save, and a save with no new hunt writes nothing. After an older save is
loaded, its new hunts take the numbers, and the places, of those that came
after it. If over 64 hunts go by without a save (or with the file not
writable), the ones before those leave empty records.

Nothing that holds hunts is emptied: a file with that name that isn't this
hunter's is renamed to `.OL1` (to `.OL9`), and one that can't be read is left
for the next save. Deleting the file loses only the hunts older than the last
64; the totals are the save's.

### More of a hunt

A record can't grow, as an older release would read a save's or a file's at the
wrong places, so each hunt also has a 32-byte `struct hunt_extra`
(`blob/hunt-log.h` has its fields). Its first two bytes are a tag made from its
record's number, time and quest, never 0 (`tag_of`, `blob/hunt-log.c`): one
that isn't its record's is another hunt's and is ignored. All 32 bytes are 0
for a hunt with none.

The save has the last 20, at `+0xD78` of slot 90, hunt `n`'s at place
`(n - 1) % 20`. `HUNTX_<ID>.BIN`, beside the records' file, has every one: the same
header with `WHX1` and 32 for a record's size, so hunt `n`'s is at
`header + (n - first) * 32`. It's written after the records' file, and nothing
that goes wrong with it holds that one up. An extra in it stays once the save
has let go of it, unless the hunt in its place is now another one.

Its `foes` are beside the record's `monsters`, which list the large monsters
slain, captured or driven off, then those not beaten, with a count of 0. A
driven off one is marked beaten there, which tells the two apart. One whose health
was never known is listed too, as unknown. A release before
this reads a monster listed unbeaten as one driven off, so on a save taken back to it
Requests and the Chef's cook-off count it as hunted.

What the hunter's first three faints were to is a monster's emID and its attack
(1 + the row in the species' attack table, which is the same on every disc), or one of
`RF_FAINT_*` (poison, heat, a bomb and so on; `rf_faint_cause`, `blob/pact-keep.c`).
Rank, gear and defense are as the quest started. Skills are those last active before it
ended, so a Cursed pact's is among them.

## Sharing hunts

**Share Hunt Stats**, in the START menu's Whetstone window under Online
(`blob/hunt-share.c`, part of `online.play`), sends each new hunt to Whetstone's
server, for its leaderboards and charts. It's off until the player turns it on,
in each save, and only a hunter [linked to
Discord](multiplayer.md#linking-to-discord) can: the server keeps hunts by the ID
linking gave. The window that says a hunter is linked points to it. There's no
row on a disc without hunt statistics.

- **What's sent** is the hunt's record, the file's 128 bytes, and
  [more of it](#more-of-a-hunt), 32 bytes (the hunter's rank and village stars,
  armor, defense, skills and how many Guild perks they own, what they fainted to, the health
  left on each monster and which were Dire monsters), with the hunter's
  ID, the console's clock, the disc's region and the file's ID
  ([packet](../../../docs/leaderboards.md#hunt-game--server-type-9)). Turning the
  row on sets `hunts_shared` in the save to the last hunt so far, so none from
  before go, nor any from while it was off.
- **When:** with Online on in the village, once the server knows the hunter
  (KNOWN). The oldest first, one at a time: the next goes once the server has
  answered with this one's number, whether it kept it or not. With no answer it
  goes again every 5 seconds, 6 times, then not until Online comes on again. If
  over 64 hunts wait, only the last 64 are still in the save to send, and only the last 20 have
  more than their record.
- **Going back to an older save** takes `hunts_shared` back too, so its new hunts
  are sent, and the server puts them in place of the ones with their numbers.
- **`/unlink`** on Discord deletes them from the server ([its backups](../../../docs/adhoc-recovery.md#whats-backed-up) keep them up to 30 days more); the FORGET the game gets
  the next time it's online turns the row off. So does linking, to any account.

## How it counts

- **Hits** are the hit hook's, registered after every feature that changes a
  hit's damage. Critical, negative and weak point hits are the damage
  numbers' (`rf_hit_look`, `blob/rf-util.h`), and so are the poison,
  paralysis, sleep and KO (`rf_hit_statuses`, `blob/damage.c`), which are 0
  with [damage numbers](hud.md#damage-numbers) off. They count only what the
  monster takes in, as the status numbers show it. A hit that takes no HP
  (Sleep S) counts only the status it builds, not as a hit.
- **Health** is compared frame by frame, as the game has no one place for
  damage taken. A loss of three or more is a blow, and so is a smaller one
  equal to the hunter's last blow (`s16` at hunter `+0x3B8`): strong armor
  takes a blow down to a point or two, as poison does. The first two seconds
  of a quest, and those after a faint, aren't compared.
- **Evades** are the calls of the roll's invincibility code (EU
  0x09A8B618), which Skin and Bone hooks too
  ([Guild perks](guild-perks.md)). Each of its five callers runs it in the
  evade's first step only, so a call is an evade. The timer it sets, `+0x35E`,
  also rises as a hunter gets up, so it can't tell.
- **Carves and gathers** are calls on hook 8, shared with the perks' by
  address.

## Online

Each disc counts its own hunter. Once a second, on a quest and its reward
screen, it broadcasts its running totals on the online features' [shared socket](online-hall.md#the-features-shared-socket), port
20109 (PPSSPP adds its offset): `HST2`, the quest's ID, the hunter's ID, slot
and name, then every counter in order. As they're totals, a lost packet
costs nothing.

A large monster's hits are the exception. One disc runs each large monster
(`+0x6DB`), the first hunter's in its area until they leave it, and only the
hits that land on that disc take anything off it. The others' hit functions stop
before the hit hook, and what they see can differ: every disc looks for each
swing's hits itself, a moment apart, so with two EU discs on a local server a
swing landed on the hunter's own and not on the one that ran the monster. So the
disc that runs it counts every hunter's hits on it, by their place on the quest
(the same on every disc), and says them once a second in a packet of its own:
`HSC1`, the same quest, ID and slot; the large monsters it runs, a bit for each
place in the monster manager; when the sender's count started and the packet's
number; then for each of the four hunters the counters
from damage to the finishing blows, and the damage by species. These are totals
too. Each disc adds what's new in them to its own hunter's. One that comes late
or twice (its number isn't past the last one's) is dropped, and a new start
means the sender's totals are from 0 again.

It also says so at once when what it runs changes, and the others count none of
their own hits on a monster a disc has said it runs in the last five seconds.
On one no disc speaks for (its hunter has an older release, or no Whetstone), a
hunter's own disc counts the hits it saw, as the running one works them out
([the code](code-loader.md#damage-numbers)). Its copy of the monster's health
is seconds behind, so it can't tell a killing blow, which then counts as its
whole damage. Small monsters are each disc's own, and so are the hits on them.

A packet counts only if it has that size and mark, is for this quest, and its
hunter ID is in the game's own record of a hunter on it. A hunter without the
page (an older release) has no column, and one who leaves keeps the last
totals heard.

A party's discs are often of different releases, so a `HST2` packet counts with
any number of counters, and a disc takes the ones it knows: they're only added
at the end. Releases to 2026.12.22 say and take only `HST1`, the same without
the last counter (Dire monsters), so each disc says that too and takes both.
2026.12.23 and 2026.12.23.2 take only `HST2` with exactly their 34 counters, so
they show no one from 2026.12.22 or before, and one more counter would hide newer
discs from them. Releases to 2026.12.22 don't take `HSC1` either: such a
hunter's column has none of their damage to large monsters another disc runs.

For a hunt's record, the disc that runs a large monster also says its health
left, in `HSF1`: the quest, ID and slot; when the sender's count started and the
packet's number; then, for each of the manager's 20 slots, the species and its
health as `HUNT_LEFT_*` (0 for one it doesn't run). It goes once a second, and
at once as a monster is beaten. The others' copy of a monster lags, and can have
another most, so they use what they hear; a monster nobody says is unknown, unless
the quest's counts have it slain or captured (`blob/hunt-foes.h`).

### What the server's log hears

The ad hoc server reads each disc's `HST2` too, for its log only: a line a
faint, and the totals once the quest is over. What those don't say goes to it
alone in a `REPORT`, a link packet to the beacon once a second and at once when it
changes, but a quest's first only after its first `HST2` (`tell_server`; `apps/adhoc-server/src/quest-log.ts` has the layout):
how the quest ended and why it failed, the clock and zenny, the weapon, the
monsters hunted, and the hunter's [pacts](pact.md): the cards taken, what
each pays them, which still hold, what lost the jackpot and whether an item
was put in the rewards (`rf_pact_said`, `blob/pact-share.c`). It's sent online
only, whether or not Share Hunt Stats is on, and never reaches the leaderboards.
