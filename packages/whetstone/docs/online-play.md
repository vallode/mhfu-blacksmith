# Online play

Every Whetstone disc is offline today ([No online play](boot.md#no-online-play)).
Village ghosts, and later the Gathering Hall, need an ad hoc server that only
Whetstone players use. This page is the plan for one;
[`apps/adhoc-server`](../../../apps/adhoc-server/README.md) has the server,
the measurements and how to deploy it.

## The server

PPSSPP plays ad hoc through two servers: the PRO ad hoc server (TCP 27312: log
in, join a group, learn who's in it) and, in relay mode, aemu_postoffice (TCP
27313), which carries the game's own packets so that no player's router
matters. Stock PPSSPP has relay mode from 1.20.

`apps/adhoc-server` is both, as one Node process, on a Hetzner CX33. Players
use any PPSSPP from 1.20 on, with `adhoc.vallode.com` added as an ad hoc
server with relay mode ticked; no special build. MHFU's EU, US and JP codes
share groups, so EU, US, JP and FUC players meet.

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
