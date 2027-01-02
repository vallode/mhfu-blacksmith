# Online play and more hunters

One setting, **Online** (`online.play`, on by default, every disc), and three
testing options, none of them settings players can pick: `ModsOptions`
(`online`, `sixHunters`, `extraHunter`, also in `RunOptions`), so only a test
build turns them on, as `pactTest` and `endlessTest` are. Every other disc is
offline ([No online play](boot.md#no-online-play)); `online` and `sixHunters`
keep the network, and say so in the report, even on a disc they don't go in on.

## Online play

`online.play` (`src/patches/online.ts`): a disc that plays online only with
other Whetstone discs, on Whetstone's ad hoc server (`adhoc.vallode.com`,
[Online play](online-play.md)) or, in the Online Gathering Hall, offline on a
local ad hoc server ([LAN play](online-play.md#lan-play)). It brings two parts,
[Village ghosts](village-ghosts.md) (the START menu's **Online** row) and the
[Online Gathering Hall](online-hall.md). Both are linked with the
START menu entry (left out with it when the blob is too big), and only
together: if either isn't found on the disc, neither goes in. The network is
kept only when both are in; otherwise the disc is offline as before. EU, US,
JP and FUC discs all play together: each part's addresses are found per disc
(US is EU's build with its data 0x120 on, FUC is JP's), and every one logs in
with the same product code. randomfu doesn't offer it: a randomized
disc stays offline. With it also comes a fix to the town's rebuild of the
hunter, which in an online hall broke another hunter's model
([Hall equipment](village.md#online-the-rebuild-keeps-the-others-models)).

- **Product code.** The game brings its network up with its product code
  (EU 0x089B2840, "ULES01213"; US "ULUS10391"; JP "ULJM05500"), passed by
  the hall's `begin(1, product)` (EU 0x088ACC60, called at EU 0x088ADD98);
  PPSSPP logs in to the ad hoc server with it, and servers keep each code's
  groups apart. The blob passes `WHST00002` ("WHST" and a version,
  `blob/beacon.h`) instead, from that call (hook 8) and from the ghosts' own,
  so a Whetstone disc of any region meets every other and never a vanilla
  disc, or one of another Whetstone online version, on any server. Version 2
  only added the hall's roster ([Online Gathering Hall](online-hall.md)), so
  Whetstone's server plays it with version 1 (its `CROSSLINKS`). The string
  isn't written over the game's: on FUC the boot copies the US and EU codes
  over JP's, the net's among them.
- **The beacon.** Whetstone's server ends every scan by a `WHST` disc with a
  group of its own, `WHTSTN01` with a fixed BSSID (`apps/adhoc-server`'s
  `BEACON` and `BEACON_BSSID`, `blob/beacon.h`), which nobody can join. Village
  ghosts go on only when it's listed with that BSSID; the Online Gathering Hall
  also goes on without it when PPSSPP's effective `proAdhocServer` is a local
  address (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `127.0.0.0/8` or
  `localhost`), so public ad hoc servers stay refused, even one that keeps
  `WHST` discs together; a group of that name made there has its creator's MAC as
  its BSSID. It's a gate, not security: a player who sets PPSSPP's MAC to the
  beacon's could still make one. PPSSPP puts each group a scan lists in front,
  so the beacon, sent last, is first in the list.
- **The row.** Online is OFF at each boot. ON shows JOINING until the village's
  group is joined. A scan without the beacon on a local server takes the
  village net down and shows LAN, with help noting that the Online Gathering
  Hall works on LAN (with packet relay No for everyone)
  and village hunters don't; on any other server it shows REFUSED, with help
  saying to close the game, pick `adhoc.vallode.com` and set packet relay to Yes,
  until the row is set again.
  A failed bring-up, scan or join shows RETRYING, with the same settings, and
  tries again by itself, the row still on: 5 seconds after the first failure,
  then twice as long after each one that follows, up to a minute
  (`RETRY_FIRST`, `RETRY_MOST`), and from 5 seconds again once it's on. So a
  server that restarts or crashes, or a network that drops, is joined again
  once it's back; setting the row tries again at once. The row is the village's: the
  Online Gathering Hall works without it, as picking it is going online, and
  the row's help says so.
- **No relay.** The server answers a session's first state at once
  (`GHA2`), so 8 seconds on (`SILENT`, 240 frames) with no answer
  means that nothing gets through the relay: PPSSPP's relay mode is off, or
  port 27313 is blocked. The row then says NO RELAY, with help naming the
  setting, until an answer comes. Online stays on. The setting is
  Settings › Networking › **Try to use server-provided packet relay**, which
  PPSSPP greys out while a game runs, so the help says to close the game and
  set it to Yes. (**Relay server mode** is only a box in PPSSPP's Add server
  window, with no way to tick it for a server already added.)
- **PPSSPP's settings.** Where one of them is missing, the disc writes them
  by itself, for the next start ([The disc's own setup](online-play.md#the-discs-own-setup)).
- **Not in a quest.** The join's connect dialog, for when it needs one
  ([Joining](village-join.md#joining)), needs the system's volatile
  memory, which a quest holds from its departure to its end
  (`sceKernelVolatileMemLock`): a dialog started then waits out the quest,
  and once the quest lets go of the memory it runs with nothing to run it,
  so the game's own save dialog can't start ("Checking for Memory Stick Duo"
  for good). Set in a quest, or with one taken (the town's quest-taken flag,
  as [contract fees in saves](village.md#contract-fees-in-saves) read it), the row says JOINING and joins once
  the hunter is in the village with no quest taken. A join given up on (its
  time is up, or the row is set OFF) while its dialog is open runs the
  dialog to its end before the net goes down: the system can't stop one,
  but the player can cancel it, and PPSSPP's gives up by itself after 15 s
  and waits for Back. The village's group going between the scan and the
  join isn't such a case: the server lists it with nobody in it too, so the
  dialog finds it and makes it (`apps/adhoc-server`'s README, "The village,
  always listed").
- **Not while saving.** Only one `sceUtility` dialog can run at a time: if
  `sceUtilitySavedataInitStart` or `sceUtilityMsgDialogInitStart` is called
  while the connect dialog is open, it fails with `INVALID_STATUS`, but the
  game sets its save-running byte (`+0x970` / `+0x971` on the save dialogs'
  object) regardless and then receives `WRONG_TYPE` from `GetStatus`
  forever, leaving the game stuck on Saving. (For example, sprinting from
  the Online Gathering Hall to the House's bed just as `after_hall` runs
  out.) A join with no dialog holds nothing up. Online doesn't start joining at the bed, in other town menus
  besides the START menu (`town != 0 && town != 12`), or while a save,
  message or keyboard dialog is open; and if a save or message dialog starts
  while Netconf is already running (`NET_JOIN` or `NET_SHUT`), hook 8 holds
  its `InitStart` and returns `INIT` from `GetStatus` until `NET_SHUT`
  finishes shutting Netconf down, then starts the dialog and joins again
  once saving ends.
- **Down on a village quest.** PPSSPP doesn't change its speed
  (fast-forward) while the game is connected to an ad hoc group, unless its
  own setting allows it. A village quest is played alone, so the session goes
  down as the quest starts (`RF_LOAD_DEPART`), with a goodbye to the others,
  and is joined again back in the village once no quest is taken. The row
  stays on and says PAUSED meanwhile. The hall's quests are on the game's own
  net and stay online. The server doesn't see a hunter on a village quest, so
  that time isn't counted as online (live roles, leaderboards).
- **Back after a session lost.** Whetstone's server answers every 4th
  state sent to its hub with a 4-byte `GHA2` from the hub
  (`apps/adhoc-server`'s `ALIVE_PACKET`), so at least every 60 frames at
  any emulation speed. Once it has answered, 240 frames (8 s) without an
  answer takes the session for lost, whatever else comes from other
  hunters: a gone state goes out, in case only what comes in stopped, and
  the net goes down with the row still ON (JOINING) and joins again. The
  frames are counted in the village with no quest taken only, as joining
  waits for it: with one taken, the net stays as it is until the quest starts. This is for PPSSPP back from
  Android's background: the server has logged the player out (after 3
  minutes of silence, or the connection was cut), and PPSSPP neither logs
  in again by itself nor tells the game; it opens the relay socket again,
  which the server holds without a login (PPSSPP would only open another,
  the game stuttering at each try). A server that has never answered is
  never taken for gone, and one that doesn't answer three sessions in a
  row after a silence is taken for an older one and isn't either. Seen headless on EU
  against a local server stopped and started again: the net went down
  after the silence and was ON again 6 s later, and stayed ON.
- **Link to Discord.** The row under Online links the save's hunter to a
  Discord account, over the ghosts' network ([Linking to
  Discord](#linking-to-discord)).
- **New release notices.** When a newer Whetstone is out, a window in
  town says so once Online is on ([New release notices](#new-release-notices)).

Seen headless across discs, on a local copy of Whetstone's server: an EU and
a FUC disc each showed the other's ghost and name in the village; FUC's
Online Gathering Hall listed EU's Hall 01 with its mark, and the two stood in
it together; a US disc's Online reached ON.

Seen on EU headless, before [LAN play](online-play.md#lan-play) let the hall open there: on PPSSPP's built-in server, Online scanned, went down
and joined nothing; the Online Gathering Hall showed the refusal and walked
the hunter out, twice in a row, the failure byte back at 0 in between (the
net's teardown clears it, so the next try scans again); and the Training
School's Group Training, whose scan is the same, showed the game's own
"A communications error has occurred." and went back to the school's menu
(its message isn't one of the four `lobby_task` calls the hall swaps). On
`apps/adhoc-server` run locally, two instances joined `WHST00001/POKKE` (version 1) and
saw each other, and the hall's list opened and marked the hall one of them
was in. The REFUSED row itself wasn't looked at.

## Online

`online` (testing) keeps the network that every disc otherwise cuts off: `applyMods`
leaves `src/patches/no-online.ts` out, so the Gathering Hall and the Training
School list and join rooms as on a vanilla disc, with the game's own product
code unless online play is in too. `sixHunters` implies it. Seen on EU:
Whetstone discs list and join halls over PPSSPP's ad hoc, six instances at once.

## Six hunters in a hall room

`sixHunters` (`src/patches/six-hunters.ts`, implies `online`): up to six hunters
in one Gathering Hall room, not four. What the game does (EU addresses):

- Joining a room, the game counts the group's other members
  (`sceNetAdhocctlGetPeerList`, EU 0x088B0604) and, with four there already,
  leaves with error 0x8052, "room is full" (`sltiu ,4` at EU 0x088AE324).
- The host's answer to a join request (EU 0x088AF55C, `slti ,4`) refuses a
  fifth with 0x8072, "communications error", and the net manager's add-member
  bounds (EU 0x0889C9A4 and 0x0889CB30) keep the members already in at four.
- The session (EU 0x09A1FDE0) holds the members at `+0xB8`, four records of
  0xC8 bytes (MAC, name), and the net manager (EU 0x09997048, pointer at
  `*0x09A0B544`) copies them to `+0x57C` and keeps a second list at `+0x89C`.
  Their fields follow the tables at once, so they can't grow in place.
- The hall object (EU `*0x09A0FDC4`) maps player to member MAC in four 8-byte
  entries at `+0x50`, with flags after them, so that map moves too, into a
  larger object.

The patch raises each of those gates to six, and moves the session's table
and the manager's two lists to the top 4 KB of the HUD printer's text pool,
right below the manager. The manager's offsets reach only 32 KB, and nothing
else that near is free. The pool (EU 0x09993FB8, 0x3000 bytes at the printer
0x099712C0 + 0x22CF8) holds the frame's text, and its two copy loops (EU
0x08891250, 0x088912A0, 0x088947F0, 0x08894844, `slti , 0x3000`, and the
offset they then set) now stop at 0x2000, 4,096 characters a frame. The
patch changes 13 `lui`/`addiu` pairs and the loops' bounds, 97 offsets from the manager in
the EBOOT and 22 in `lobby_task`, each checked against its word. The hall's
player map and the lobby's lookups (EU 0x0883B4CC, 0x09AAD47C) follow it, and
the hall's model pool gets templates for players 5 and 6. A site missed
crashes far from itself, in a lobby leaf that searches the old table, so the
sites were found with a register tracker over the EBOOT and overlays rather
than only with traces.

Seen on EU, six PPSSPP instances in Hall 01 at 60 fps: all six drawn, six
names in the roster window. Quests aren't done: monsters ignore hunters 5 and
6 (below), and their textures are borrowed.

## A fifth hunter on a quest

`extraHunter` (`src/patches/extra-hunter.ts`, `blob/extra-hunter.c`): a copy
of the hunter goes on every quest in the fifth player slot, offline. It is
the prototype for more than four hunters on a quest. What the game does (EU):

- The players table (`*0x089CC438`) holds six records of 0x8C bytes from
  `+0x30`; the quest's start (`game_task`, EU 0x09A62878) runs two loaders
  over them (EU 0x088DBEE0 and 0x088DC16C, `slti ,4`) and then spawns a hunter
  for each present record into the unit manager's six slots (`+0xC`).
- Each player's equipment loads into fixed buffers cut from one pool
  (`setPool(area, 0xA6000, 0x6A000)`, EU 0x09A5F310) by a template of 48
  entries (EU 0x09BB7180) whose last 16 are empty; a slot without an entry
  loads to address 0.
- A hunter that isn't the local one is hidden each frame unless `+0x111C`
  bit 1 is set (EU 0x09A66198).
- Each player's textures have a slice of a VRAM pool sized for four (texture
  address function EU 0x08866B8C).

The patch raises both loaders' bounds to six, shows a hunter that isn't the
local one, gives the fifth player the first's eight template entries (in
`lobby_task` and `game_task`, since the town sets the pool up and the quest
skips it) and lets it use the second's texture slice, so textures are right
only while the equipment matches. The blob copies the player's record to
the fifth on departing and places that hunter beside the real one.

Seen on EU headless: two hunters drawn in base camp, frames keep going.
Monsters don't see the fifth hunter: their presence and aggro loops (EU
0x09ACCAF8 and about 60 more) go over players 0 to 3, and their per-hunter
fields from `+0x53C` are four wide. Growing the VRAM texture pool freezes the
town at boot, so a real fifth hunter needs textures a new home.

## Online Gathering Hall

Part of [online play](#online-play): the hall list, who's in each hall, and
joining one, on a page of its own, [Online Gathering Hall](online-hall.md).

## Linking to Discord

Part of `online.play` (`blob/link.c`, in the village ghosts' part), with no
option of its own; the plan and what it's for are in the repository's
`docs/account-linking.md`. In Discord, `/link` or the status message's **Link
my hunter** button shows the player eight d-pad directions, to them only
(`apps/mossie/src/link.ts`). The **Link to Discord** row, under Online,
opens a window over the Whetstone window (`rf_menu_panel`, `blob/menu.c`)
that takes every button (a face button is just a wrong entry, as the server
only asks for directions): △ ○ × □ and the d-pad fill eight slots, drawn with the
disc's own icons (`~B` codes, so Xbox icons show as A B X Y) and the font's
arrows; SELECT takes the last back and START cancels. The eighth press sends
them to the server, which links the hunter to the account that asked and
answers with an ID and a key; the window says "Linked to _name_" and to save,
and the server edits the Discord reply itself. While the window waits for the
answer (10 seconds, then "No answer from the server"), it sends the sequence
again every 2 seconds (`RESEND_EVERY`), as a socket that broke or a buffer
that overflowed loses a packet: the server answers the same player's copy as
it did the first, with the same ID and key, or with a WRONG that costs no
second try (`RESENT_MS`). An answer that comes after the window gave up is
still taken. With no relay (above) the window says so as it opens, and takes no
buttons; the row's help points to Online's. While it waits, the back button
and START close it; once it has its answer, confirm does too. For half a second
after the eighth press only START does (`SETTLE`), as one press too many
would close the window on its answer.

- **Save data.** `discord_id` and `discord_key`, 16 bytes each, zero when not
  linked (`struct rf_save_data`). Not saving loses the link, and linking
  again from the same account replaces it.
- **Packets.** PDP datagrams on the ghosts' socket, to and from the beacon's
  MAC (`RF_BEACON_BSSID`), laid out as `apps/adhoc-server/src/link.ts` says.
  PPSSPP sends only to a MAC it has been told of, so the server announces the
  beacon as a peer in the ghosts' group (`POKKE`), and a broadcast reaches it
  too, which it ignores. On the relay the port carries PPSSPP's port offset
  (20100 + 10000 by default); the server takes any port and answers on it.
  The ghosts' read buffer is 128 bytes, as a datagram that doesn't fit stays
  first in PPSSPP's queue and every read after it fails.
- **Proof.** Each time Online comes on, a linked save sends HELLO with its ID
  (2, 8 and 20 seconds in, then every 10 seconds); the server sends a nonce
  and the game answers SipHash-2-4(key, nonce ‖ its MAC) (`blob/siphash.h`,
  checked against the reference vectors on the tests' CPU,
  `test/siphash.test.ts`), so the key crosses the network only once. A right
  proof brings the Discord name (KNOWN), for the row's help; an ID the server
  doesn't know brings FORGET, which clears the save's link (`/unlink`). Only
  those two end the HELLOs, not the CHALLENGE: a CHALLENGE, PROOF or KNOWN
  lost, or a server restarted between the challenge and the proof (it keeps
  challenges in memory, and a crash loses those after its last save), costs
  the wait for the next HELLO rather than the session's live roles, marks
  and leaderboard minutes. Each HELLO gets a new nonce, and a proof for an
  older one gets no answer, so a late proof costs one more round at worst.
  After 32 HELLOs (some 5 minutes) with neither, the save stops until Online
  comes on again. A save linked during the session says HELLO at once. The
  name is forgotten when Online goes off; `test/discord-link.test.ts` runs
  `blob/link.c` alone on the tests' CPU.
- **The row.** Its value is Link or Linked. Its help says to turn Online on
  and use `/link`, or how, or which account it's linked to. Choosing it does
  nothing while Online is off.
- **Wrong entries.** The server allows 5 a player, 5 an address (an IPv6
  address's /64) and 50 from everyone together every 10 minutes; the window
  says how many are left and empties the slots, or says to wait.

Seen on EU headless against a local server (`HOST=127.0.0.1 LINK_SECRET=…
LINK_DB=… pnpm --filter adhoc-server start`, a sequence asked for with the
bot's signed call): six presses linked the save's hunter and showed "Linked
to _name_"; a wrong sequence emptied the slots; Online off showed "Linked to
Discord." and back on, after the proof, "Linked to Discord as _name_";
linking the same save again replaced its row. Not seen: a FUC disc, Xbox
icons, a save reloaded after linking, or the Discord edit.

## New release notices

Part of `online.play`, not an option. When Online comes on, the disc names its
version (`rf_version`, the START menu window's) to Whetstone's server in a
`RELEASE_ASK`, 90, 300 and 900 frames after and then every 9000 (about 5
minutes) for as long as Online stays on, over
the ghosts' socket to the beacon as linking's packets go (`blob/release-notice.c`, linked into the
village ghosts' object). The server reads the Whetstone site's
`releases.json`, written by `apps/whetstone/build.mjs` from `RELEASES`, every
10 minutes, so it knows a release once the site can make discs of it
(`apps/adhoc-server/src/releases.ts`, README "New release notices"). It
answers only a disc that's behind, with `RELEASE`: the newest version. A disc
keeps asking after it hears one, for a later release.

The welcome window's code (`blob/intro.c`) then shows it, in the same window
and on the same calm wait, after the welcome when both are due:

```text
Whetstone 2026.12.20 is out
Update this disc at whetstone.vallode.com
```

Saves aren't mentioned: the site says whether they carry over when it updates
the disc. Closing it hides it for the session, until a newer release than the
one it named. It isn't kept in the save: Online starts off at each boot, so it
shows once a session that goes online, while the disc is behind. The version
must be digits and dots, so the server can't send colour codes. Only the
village's Online asks; the Gathering Hall's own net doesn't.

Tested on the CPU (`test/intro.test.ts`). Seen headless on EU (a defaults
disc with `boot.skip: village`, a local server reading a `releases.json` that
listed newer releases, Online switched on), after the welcome was closed.

## Wide Area shares more items

`hunter.wideArea` (on by default, with `online.play`, every disc): the Wide Area skill shares more
of what its hunter uses with the other hunters in the same area
(`blob/wide-area.c`, `src/patches/wide-area.ts`). The first row is the game's:

| Item                                     | Wide Area +1    | Wide Area +2     |
| ---------------------------------------- | --------------- | ---------------- |
| Potion, Herb, Power Seed, Armor Seed     | half            | all              |
| Antidote                                 | cures           | cures            |
| Mega Potion                              | 25 health       | 50 health        |
| First-Aid Med                            | 15 health       | 30 health        |
| Herbal Medicine                          | 5 health, cures | 10 health, cures |
| Antidote Herb                            | cures           | cures            |
| Cool Drink, Hot Drink, Immunizer         | 5 minutes       | 10 minutes       |
| Demondrug, Armorskin and their Mega ones | nothing         | all              |

- An Antidote Herb cures the others only when it cures its user: the game
  tosses a coin for it.
- A share never shortens a drink that has longer to go, nor weakens a stronger
  Demondrug or Armorskin. The receiver's own Item Duration skills and
  Acclimation perks lengthen it, and the drink's line ("Heat endurance
  increased!") shows as if they drank it. With defense down, an Armorskin clears that instead,
  as it does for its user.
- Max and Ancient Potions, food, Power Pill, Armor Pill and the juices aren't
  shared. Lifepowder is, by the game, with no skill.
- Under the party's [Soullink](pact-online.md#soullink) each hunter's share is a
  change of their own, so all of them add to the one health, as the game's own
  Potion share does.
- A share is given by the console of the hunter who gets it, so it needs this
  Whetstone on theirs; the user's only needs the skill.
- Felyne Comrades get the game's shares only.

What it goes by (EU addresses; the same code on every disc):

- An item's effect is `use(hunter)` (`game_task` 0x09AAB210), a switch on the
  item in use (hunter `+0x694`). The hunter's own player calls it from the
  pose after a drink or a bite (0x09AA4A6C); every other console calls it as
  that hunter's action packet comes in (0x09A71D7C). The second is the call
  taken here, so perks that cut the pose short don't stop a share.
- For the game's five items the switch then asks `has_skill(user, 0x5D)` and
  `0x5E` (Wide Area +1 and +2) and gives the local hunter, if in the same
  area (`+0x29A`), a share. The blob gives its own the same way, with the
  routines those cases call: heal 0x09AACE80, which counts the receiver's
  Recovery skills; the poison cure 0x09A703A8; the timers' length
  0x09AACCF8, which counts their Item Duration; and the sparkle 0x09C60CA0.
  A heal ends in the hunter's health change, which Dry stops.
- Demondrug's attack is the s8 at `+0x38A` (3, or 5 for a Mega) and
  Armorskin's defense the one at `+0x38B` (10 or 20), both until a faint;
  the drinks' timers are the u16s at `+0x624`, `+0x626` and `+0x628`.
- An Antidote Herb works when the action's random number (`+0x322`, sent in
  the packet) is odd, or with the kitchen skill 5 (0x088D6A54).

Tested on the CPU (`test/wide-area.test.ts`).
