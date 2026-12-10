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
use any PPSSPP from 1.20 on, with `adhoc.vallode.com` added as an ad hoc
server with relay mode ticked; no special build. A Whetstone disc online logs in as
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

Settings › Networking: turn networking on, add `adhoc.vallode.com` as an ad
hoc server with **Relay server mode** ticked and pick it, and set a nickname.

## Finding other players

`whetstone.vallode.com/link` redirects to the Whetstone Discord
(`apps/whetstone/_redirects`). The welcome window, the Online row's help, the
server's welcome chat line and the Whetstone site all point there. Discs print
it, so it must keep working.
