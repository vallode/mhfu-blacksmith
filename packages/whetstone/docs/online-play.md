# Online play

A Whetstone disc goes online only with [online
play](multiplayer.md#online-play) (EU, US, JP and FUC together): village ghosts
and the Online Gathering Hall work on Whetstone's ad hoc server, and the Online
Gathering Hall also works offline on a local network ([LAN play](#lan-play)).
Public ad hoc servers are refused, so Whetstone discs meet only each other.
[`apps/adhoc-server`](../../../apps/adhoc-server/README.md) has Whetstone's
server, the measurements and how to deploy it.

## The server

PPSSPP plays ad hoc through two servers: the PRO ad hoc server (TCP 27312: log
in, join a group, learn who's in it) and, in relay mode, aemu_postoffice (TCP
27313), which carries the game's own packets so that no player's router
matters. Stock PPSSPP has relay mode from 1.20.

`apps/adhoc-server` is both, as one Node process, on a Hetzner CX33. Players
use any PPSSPP from 1.20 on, with `adhoc.vallode.com` as the ad hoc
server and packet relay set to Yes ([below](#pointing-ppsspp-at-it)); no special build. A Whetstone disc online logs in as
`WHST00002` ("WHST" and a version) rather than the game's own code, so it meets
only Whetstone discs (the server crosslinks version 2 with version 1, which
lacked only the hall's roster); the server keeps each code's
groups apart (vanilla MHFU's EU, US and JP codes share theirs).

Only this server lists the beacon: every scan by a `WHST` disc ends with a
group named `WHTSTN01` that nobody can join. Without it, village ghosts don't
connect and the Online Gathering Hall opens only when PPSSPP's effective ad hoc
server is a local address ([LAN play](#lan-play)), so public ad hoc servers
don't work, even with other Whetstone players on them.

A stock PPSSPP sends a broadcast as a copy per peer, so a moving player
uploads about 16 KB/s with 15 others in the village and about 65 KB/s with 63.
The server can optionally send each player every ghost packet of their
nearest N peers and the rest twice a second, a third of the download at 64.

## A hunter whose connection goes quiet

The games in a party count for themselves how long each of the others has been
silent, and drop one for good past a limit: the hunt goes on in two halves that
can't meet again ([Back into a hunt](hunt-rejoin.md) brings them back together). The game's limit is 20 seconds; `src/patches/net-patience.ts`
makes it 60 on every disc, so a short outage that
its connections outlive costs nothing but the wait. The server gives a hunter on
a quest 90 seconds.

- Every disc counts for itself: one without the patch still drops a silent
  hunter after 20 seconds.
- A connection that _breaks_ (reset, or given up by the player's own system)
  still loses the party at once: PPSSPP doesn't reopen the game's links.
- A hunter who's gone without a word stands still for the others for up to a
  minute. A quest that ends then doesn't wait for them.
- A large monster their game runs ([damage numbers](hud.md)) stands still for
  the others until they're back or dropped, as hits on it are that game's to
  count. Back in time, the others' copies are where it has got to within a few
  seconds, in another area too. Handing it on sooner would leave two of it to
  bring together.
- As the party loads into a quest the server gives a silent hunter only 10
  seconds, since the others wait on the loading screen for them. It knows the
  quest has begun by 3 seconds on end of the hunters' places, which the games
  send each other all through it, and otherwise only for a moment as they
  leave.

## A hunter whose PPSSPP loses the relay

PPSSPP keeps a login and a packet relay, and the relay can go by itself. A send
then waits until it's back, and the game waits for its own sends, with no limit:
it stood still, for good once PPSSPP gives the relay up after 15 seconds.
`blob/net-send.c` takes the game's one send of a datagram and gives it a quarter of
a second. Once one has run into that, the next on its socket aren't tried, but for one a
second that has a hundredth of one, until one goes at once.

- The party still loses that hunter, and they hunt on alone: only
  [Back into a hunt](hunt-rejoin.md) brings them back together.
- The game is told what didn't go. The hall keeps those packets in its queue and
  sends them once the relay is back, up to 7 KB: past that the newest are left out. In a quest the rest are the hunters' own
  movements, broadcast all the time, each making up for the last. Hits, monsters,
  faints and the rest of the quest go over the links between the games, which are
  sent as before.
- PPSSPP 2.0 says a broadcast went whether it did or not, so how long it took is what
  tells. Older versions say so, but time it on the computer's clock, not the game's.
- Only with `online.play`: the testing options that keep the network without it don't
  have this. A PSP's own broadcasts never wait, so nothing changes there.

## A hunter who leaves as the quest departs

Leaving on a quest, each game connects to every other of the party, and one who
quits or drops out right then never answers. The game tries them for 60 seconds
(EU `0x088A748C`, the session's `+0x134`) and checks nothing else, so everyone
waited a minute on the loading screen. The disc now gives up on a hunter who
has been off the console's list of peers for about 4 seconds (`blob/hall-marks.c`,
`meeting`), and the party loads on without them.

- The list is the console's own (`sceNetAdhocctlGetPeerList`), which the server
  keeps up to date, so a slow hunter who is still in the hall keeps their minute.
  One the server drops for 10 seconds of silence (above) is given up on about 4
  seconds after that.
- A hunter whose login breaks as the quest departs is off the list too, and is
  given up on. They would lose the party anyway: with the others waiting the
  whole minute, they still ended up in the quest alone.
- With the console's own login lost the list is empty, without even the beacon,
  and nobody is given up on. On a [LAN](#lan-play) there's no beacon, so there an
  empty list means the last of the others has gone. If two or more were there a
  moment before, it's the console's own login that was lost, and nobody is given
  up on: two who really leave within a frame of each other are waited for the whole minute. A Training School room on Whetstone's server has none
  either, so there the last hunter left still waits the minute.
- Every disc decides for itself: one without this still waits.
- The server can't do it. Refusing the connects at once left the wait at the
  same 63 seconds, with 1,622 tries instead of 21.

## Cost

The CX33 is already rented; its 20 TB a month of traffic covers 64 players
online all month (about 16 TB, estimated). Only a few hundred players online
around the clock would go over, at €1 a TB.

## Pointing PPSSPP at it

With the game closed, Settings › Networking: turn networking on, set the ad hoc
server to `adhoc.vallode.com`, set **Try to use server-provided packet relay**
to Yes, and set a nickname. PPSSPP greys the relay setting out while a game
runs. It's saved per game too: a game with its own config (a gear on its icon)
needs it set in that game's Game Settings, not the main ones.

## LAN play

Hunters on the same Wi-Fi network or phone hotspot, with no internet, can hunt
together in the Online Gathering Hall through PPSSPP's built-in PRO ad hoc
server. Every Whetstone disc—EU, US, JP and FUComplete—can host and join.

### Hosting and joining

1. **Close the game** on every device first (PPSSPP greys packet relay out while
   a game is running, and reads a game's own settings file at launch).
2. **Where to change settings:** if Whetstone has already created its own Game
   Settings in PPSSPP (a gear badge on the game's icon; see
   [The disc's own setup](#the-discs-own-setup)), open **Game Settings ›
   Networking** for Whetstone—changes in PPSSPP's main Settings are overridden
   by the game's own file. Otherwise use **Settings › Networking**.
3. **On the host device:**
   - Turn **Enable networking/WLAN** on.
   - Turn **Enable built-in PRO ad hoc server** on.
   - Check the device's Wi-Fi IP address (shown in PPSSPP's Networking screen or
     the device's Wi-Fi settings, e.g. `192.168.1.42`) and set **Change PRO ad
     hoc server address** to **that same Wi-Fi IP** (not `localhost` or
     `127.0.0.1`, which is only for instances on one computer: the built-in
     server tells guests the IP the host connected from).
   - Set **Try to use server-provided packet relay** to **No**.
4. **On every other device:**
   - Turn **Enable networking/WLAN** on.
   - Leave **Enable built-in PRO ad hoc server** off.
   - Set **Change PRO ad hoc server address** to the **host's Wi-Fi IP**.
   - Set **Try to use server-provided packet relay** to **No**.
5. Start the game and walk into the **Online Gathering Hall**. To switch back to
   Whetstone's online server later, close the game and set the ad hoc server
   back to `adhoc.vallode.com` and packet relay to **Yes** in the same
   Networking screen (and turn the built-in server off on the host).

### What works on LAN

- **Works on LAN:** the Online Gathering Hall across EU, US, JP and FUComplete
  discs (halls with hunters inside get a dot and "Hunters inside"), up to four
  hunters per quest with no pact vote wait, and player-to-player features (Dire
  monster rounds, smoother hall movement, Wardrobe looks and dyes, hall
  equipment changes, Hunt Statistics sync, away tags, spoken language tags in
  the hall, and Event Quest file transfer from the hunter who posts the quest).
- **Needs `adhoc.vallode.com`:** village hunters (START → Whetstone → **Online**
  shows **LAN** in the village), full hall rosters (hunter names and active
  quest details on the hall list), online Hunter's Pact votes, Back into a hunt
  (rejoin), server Event Quests, Discord link, Share Hunt Stats, Hunter marks
  and Signal bars.

**No** for everyone works with every PPSSPP. The built-in server has a relay of
its own from PPSSPP 2.0, so **Yes** for everyone should work too if the host has that, but hunters on
the relay and hunters off it can't reach each other, though they're in the same
hall. **Auto** is on the relay for a server PPSSPP has in its list of those with
one (`RelayAdhocServerList`), where it puts a server picked while the relay was on Yes. With
the relay on, the window beside the list of halls says "Packet relay is on", and to set it to No.

Without the beacon in a scan, the disc accepts `10.0.0.0/8`, `172.16.0.0/12`,
`192.168.0.0/16`, `127.0.0.0/8` and `localhost` as PPSSPP's effective
`proAdhocServer` (`WHST00001_ppsspp.ini` if it sets one, else `ppsspp.ini`).
Whetstone's own Node server (`apps/adhoc-server`) run on a local IP lists the
beacon and still uses packet relay **Yes**.

## The disc's own setup

A disc does the above itself (`blob/ppsspp-setup.c`). On entering a place in
the village, if the game has no settings of its own in PPSSPP and `ppsspp.ini`
lacks any of the three (unless it has networking on with a local server, which
is a [LAN](#lan-play)), it writes them to `ms0:/PSP/SYSTEM/WHST00001_ppsspp.ini`, PPSSPP's
settings for this game alone, without asking. PPSSPP reads that as the game
next starts, so from then on Online works by itself. Turned on before that
start, with PPSSPP's networking off, on another server (REFUSED), with no
relay (NO RELAY) or with no connection (RETRYING), Online opens a window that says to start the game again, and
the row says RESTART until then. The Online Gathering Hall's refusal and
Link to Discord say so too. If the settings couldn't be written, turning
Online on tries again, and the window says how to set them by hand.
Networking is read from the PSP's wireless switch, which PPSSPP answers with
its setting. A server that's down isn't a missing setting: with no restart due, that stays
RETRYING.

The disc looks on the hunter's first frame in each place, while the screen is
still black. Reading the files stops the game for 50 to 100 ms in PPSSPP, and
longer on slow storage; 20 frames later, as it was up to 2026.12.29, that was a
hitch just as the picture had faded in. An Online Gathering Hall goes offline a
few frames before it's left, still on screen: that isn't an arrival, so the look
waits for the next place.

- PPSSPP takes a game's buttons and post-processing shaders from its own file
  alone once it has one, defaults and none if they aren't in it. So the disc
  copies `[ControlMapping]` from `controls.ini`, and `[PostShaderSetting]` and
  `[PostShaderList]` from `ppsspp.ini`.
- The on-screen buttons' places and the custom buttons go to their defaults if
  the file has no section for them, though a setting missing from a section
  stays the player's (`ConfigSetting::ReadFromIniSection`, 1.20 to 2.0.2). So
  the file has `[TouchControls.Landscape]` and `[TouchControls.Portrait]`,
  empty. Discs of 2026.12.27 left them out. It has `[DisplayLayout.*]` and
  `[GestureControls.*]` empty too: without them PPSSPP looks in `[Graphics]` and
  `[General]`, which may have an older PPSSPP's.
- PPSSPP's nickname is per game too. Where the player never chose one
  (`ppsspp.ini` has PPSSPP's default, `PPSSPP`, or none), the file gives the
  hunter's name, as it is before the restart: Change Name doesn't change it
  after that. The
  nickname alone doesn't make the disc write a file.
- Nothing is written where the game already has a file: PPSSPP writes its own
  settings over it as the game closes. Nor where `ppsspp.ini` has all three
  already, as something else is wrong then (a blocked port, say), nor on a PSP.
  PPSSPP has no `ppsspp.ini` until its settings are closed or it is, the first
  time it's used, so where there is none the disc asks `kemulator:`, a device
  only an emulator has, whether it's on one. So a player with a file of their own sets the
  three in Game Settings, and one who deletes the disc's gets it again unless
  the main settings have the three, or a LAN's server with networking on.
- A PPSSPP before 1.20 reads a game's file differently: every per-game setting
  the file leaves out goes to PPSSPP's default (`Config::loadGameConfig` up to
  1.19.3), where 1.20 and later keep the player's. A game can't tell which PPSSPP
  it runs on. A `ppsspp.ini` with no `AdhocServerRelayMode` was saved by one
  before 1.20, but PPSSPP may have been updated since: it saves its settings only
  as they're closed or it is, and not where a phone kills it. So with no such
  line the disc writes the file with every
  section that has per-game settings copied from `ppsspp.ini`, under its own
  lines where it has some. PPSSPP takes the first of a section that's there twice.
- The line doesn't prove 1.20: an older PPSSPP keeps the lines it doesn't know, so
  after going back to one, or on a memory stick two versions share, the settings
  still go to their defaults. Copying them always would undo, on every newer
  PPSSPP, what the player changes in the main settings before the restart.
  Where there's no `ppsspp.ini` yet either, the file is written, and gets the
  settings once there is one.
- PPSSPP before 1.20 has no packet relay, so Online ends at NO RELAY there, and
  the row's help says it needs 1.20 or later.
- Discs of 2026.12.27 copied only buttons and shaders, which undid the player's
  frameskip, resolution, skip buffer effects and the rest before 1.20, and the
  on-screen buttons since. Where PPSSPP has written those defaults into the file,
  the player has to delete the game's settings, or set them again there. The
  disc can't: PPSSPP has the defaults loaded, and saves them as it closes.
- Until the restart, what's changed in PPSSPP still goes to the main files, so the
  disc copies it again, on entering a place in the village and as a save dialog
  opens, unless PPSSPP has written the game's file meanwhile. A change to
  something it copies made after the last of those is lost to the game.
- A savestate brings back whether a restart is due, as it was, so the disc
  tells it anew on entering a place in the village, as a save dialog opens and
  as Online is turned on: the file is in use if networking is on with
  `ppsspp.ini`'s off or PPSSPP has written it, and isn't if networking is off
  with the file's on (told only where there's a
  `ppsspp.ini`: RetroArch's PPSSPP has none and never reads the game's file, so
  it would be asked to restart for good). Where `ppsspp.ini` has networking on, neither can
  be told: a savestate from the first session can still say RESTART in the
  second, also while the server is down, and one from before the settings were written doesn't say it in the
  first. Closing the game and starting it again puts either right.
- That they're written is kept in the loader's `kept` word
  ([Reading the file](code-loader.md#reading-the-file)), so RESTART lasts when
  another save is loaded, and goes when the game closes.
- The settings go to `WHST00001_ppsspp.new` first, so a full memory stick
  leaves the file as it was. The game has no call to remove a file, so a write
  that fails, or one over a file that's there, leaves that one empty, and the
  next try writes over it.
- From then on Whetstone's settings are its own: PPSSPP writes them all to the
  file, and later changes to the main settings don't reach the game. The window
  says so, but only a player who turns Online on before the restart sees it.
- PPSSPPHeadless doesn't read a game's settings file, and turns networking on
  itself. To see the window there, pass an `--appendconfig` with
  `EnableWlan = False`; to see the file work, use the app.

## Finding other players

`whetstone.vallode.com/link` redirects to the Whetstone Discord
(`apps/whetstone/_redirects`). The welcome window, the Online row's help, the
server's welcome chat line and the Whetstone site all point there. Discs print
it, so it must keep working.
