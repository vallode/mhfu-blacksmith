# Online play

A Whetstone disc goes online only with [online
play](multiplayer.md#online-play) (EU, US, JP and FUC together), and only on an ad hoc server that only
Whetstone players use: village ghosts and the Online Gathering Hall refuse any
other. This page is about that server;
[`apps/adhoc-server`](../../../apps/adhoc-server/README.md) has the server,
the measurements and how to deploy it.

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
group named `WHTSTN01` that nobody can join. A disc that scans without finding
it doesn't go online, so PPSSPP's own server and public ones don't work, even
with other Whetstone players on them.

A stock PPSSPP sends a broadcast as a copy per peer, so a moving player
uploads about 16 KB/s with 15 others in the village and about 65 KB/s with 63.
The server can optionally send each player every ghost packet of their
nearest N peers and the rest twice a second, a third of the download at 64.

## A hunter whose connection goes quiet

The games in a party count for themselves how long each of the others has been
silent, and drop one for good past a limit: the hunt goes on in two halves that
can't meet again. The game's limit is 20 seconds; `src/patches/net-patience.ts`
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
  and nobody is given up on. A Training School room has no beacon, so there the
  last hunter left still waits the minute.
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

## The disc's own setup

A disc does the above itself (`blob/ppsspp-setup.c`). On entering a place in
the village, if the game has no settings of its own in PPSSPP and `ppsspp.ini`
lacks any of the three, it writes them to `ms0:/PSP/SYSTEM/WHST00001_ppsspp.ini`, PPSSPP's
settings for this game alone, without asking. PPSSPP reads that as the game
next starts, so from then on Online works by itself. Turned on before that
start, with PPSSPP's networking off, on another server (REFUSED) or with no
relay (NO RELAY), Online opens a window that says to start the game again, and
the row says RESTART until then. The Online Gathering Hall's refusal and
Link to Discord say so too. If the settings couldn't be written, turning
Online on tries again, and the window says how to set them by hand.
Networking is read from the PSP's wireless switch, which PPSSPP answers with
its setting. A server that's down isn't a missing setting: that stays RETRYING.

- PPSSPP takes a game's buttons and post-processing shaders from its own file
  alone once it has one, defaults and none if they aren't in it. So the disc
  copies `[ControlMapping]` from `controls.ini`, and `[PostShaderSetting]` and
  `[PostShaderList]` from `ppsspp.ini`.
- The on-screen buttons' places and the custom buttons go to their defaults if
  the file has no section for them, though a setting missing from a section
  stays the player's (`ConfigSetting::ReadFromIniSection`, 1.20 to 2.0.2). So
  the file has `[TouchControls.Landscape]` and `[TouchControls.Portrait]`,
  empty. Discs of 2026.12.27 left them out.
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
  the main settings have the three.
- Nor by a PPSSPP before 1.20, told by a `ppsspp.ini` with no
  `AdhocServerRelayMode`. It has no packet relay, so it can't play online here,
  and it reads a game's file differently: every per-game setting the file leaves
  out goes to PPSSPP's default (`Config::loadGameConfig` up to 1.19.3), where
  1.20 and later keep the player's. Discs of 2026.12.27 did write it there,
  which undid the player's frameskip, resolution, skip buffer effects and the
  rest. PPSSPP has since written those defaults into the file, so the player
  has to delete the game's settings, or set them again there.
- Until the restart, buttons and shaders changed in PPSSPP still go to the main
  files, so the disc copies them again, on entering a place in the village and
  as a save dialog opens, unless PPSSPP has written the game's file meanwhile.
  A change made after the last of those is lost to the game.
- A savestate brings back whether a restart is due, as it was, so the disc
  tells it anew on entering a place in the village, as a save dialog opens and
  as Online is turned on: the file is in use if networking is on with
  `ppsspp.ini`'s off or PPSSPP has written it, and isn't if networking is off
  with the file's on (told only where there's a
  `ppsspp.ini`: RetroArch's PPSSPP has none and never reads the game's file, so
  it would be asked to restart for good). Where `ppsspp.ini` has networking on, neither can
  be told: a savestate from the first session can still say RESTART in the
  second, and one from before the settings were written doesn't say it in the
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
