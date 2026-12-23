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

A disc can do the above itself (`blob/ppsspp-setup.c`). When Online is turned
on with PPSSPP's networking off, on another server (REFUSED) or with no relay
(NO RELAY), a window asks to set PPSSPP up. On Yes it writes the three settings
to `ms0:/PSP/SYSTEM/WHST00001_ppsspp.ini`, PPSSPP's settings for this game
alone, which it reads as the game next starts. The row says RESTART until then.
Networking is read from the PSP's wireless switch, which PPSSPP answers with
its setting. A server that's down isn't a missing setting: that stays RETRYING.

- PPSSPP takes a game's buttons and post-processing shaders from its own file
  alone once it has one, defaults and none if they aren't in it. So the disc
  copies `[ControlMapping]` from `controls.ini`, and `[PostShaderSetting]` and
  `[PostShaderList]` from `ppsspp.ini`.
- Nothing is offered where the game already has a file: PPSSPP writes its own
  settings over it as the game closes. Nor where `ppsspp.ini` has all three
  already, as something else is wrong then (a blocked port, say), nor without
  a `ppsspp.ini`, as on a PSP.
- That they're written is kept in the loader's `kept` word
  ([Reading the file](code-loader.md#reading-the-file)), so RESTART lasts when
  another save is loaded, and goes when the game closes.
- The game has no call to remove a file, so a write that fails leaves an empty
  `WHST00001_ppsspp.new`, which the next try writes over.
- From then on Whetstone's settings are its own: PPSSPP writes them all to the
  file, and later changes to the main settings don't reach the game. The window
  says so.
- PPSSPPHeadless doesn't read a game's settings file, and turns networking on
  itself. To see the prompt there, pass an `--appendconfig` with
  `EnableWlan = False`; to see the file work, use the app.

## Finding other players

`whetstone.vallode.com/link` redirects to the Whetstone Discord
(`apps/whetstone/_redirects`). The welcome window, the Online row's help, the
server's welcome chat line and the Whetstone site all point there. Discs print
it, so it must keep working.
