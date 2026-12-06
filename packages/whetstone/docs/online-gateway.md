# Online play through a gateway

Every Whetstone disc is offline today ([No online play](boot.md#no-online-play)).
Village ghosts, and later the Gathering Hall, need an ad hoc server that only
Whetstone players reach. This page is the plan for one;
[`apps/adhoc-gateway`](../../../apps/adhoc-gateway/README.md) has the gateway,
the full comparison, the measurements and how to deploy it.

## The gateway

PPSSPP plays ad hoc through two servers: the PRO ad hoc server (TCP 27312:
log in, join a group, learn who's in it) and, in relay mode, aemu_postoffice
(TCP 27313), which carries the game's own packets so that no player's NAT
matters. Relay mode is in stock PPSSPP from 1.20.

`apps/adhoc-gateway` is both servers as a Cloudflare Worker with a Durable
Object per game, reached over WebSockets. PPSSPP needs a small change for it,
on the PPSSPP fork's branch `agent/adhoc-websocket`: the ad hoc server address
takes a URL (`ws://adhoc.example.com`) and both streams go there as
WebSockets. With it:

- A broadcast leaves PPSSPP once and the gateway copies it to the group, where
  a stock PPSSPP sends a copy per peer: a moving player uploads 1 KB/s instead
  of about 16 KB/s with 15 peers.
- What a player is sent within 16 ms leaves as one message, which is what lets
  one object carry 64 moving players.
- Optionally, a player gets every ghost packet of their nearest N peers and
  the rest twice a second, a third of the download at 64 players.

## Cost (estimated)

On the Workers Paid plan ($5 a month, which the Discord bot already uses), with
incoming WebSocket messages billed at 20 to a request and outgoing ones free,
from the measured message rates:

| Players | Playing                  | A month |
| ------- | ------------------------ | ------- |
| 16      | 4 hours a day, half move | $5.30   |
| 64      | 4 hours a day, half move | $6.64   |
| 300     | 4 hours a day, half move | $13.22  |
| 64      | all month, all moving    | $24     |
| 300     | all month, all moving    | $109    |

A VPS running the stock servers (aemu_postoffice) costs €5–7 a month and works
with any PPSSPP 1.20, but each player uploads a copy per peer.

## Measured

Headless instances of the fork's PPSSPP on the EU village crowd test disc,
through the gateway on one Mac (`wrangler dev`):

- 2 instances: both joined `POKKE` and each drew the other's ghost.
- 16 instances: all joined, each heard the other 15, at 30 fps. Per player:
  up 15 messages and 1.0 KB/s, down 26 messages and 15.7 KB/s while moving;
  up 2 messages and 140 B/s, down 2.1 KB/s while standing.

A load generator put one object's limit at about 150 moving players; a few
hundred need an object per group.

## Pointing PPSSPP at it

In the fork's PPSSPP: Settings › Networking › Ad hoc server address
`ws://<host>`. Relay mode is implied. Any other address works as before.
