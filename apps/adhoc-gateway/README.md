# adhoc-gateway

Whetstone's ad hoc gateway: the PRO ad hoc server and the aemu_postoffice
relay that PPSSPP talks to for ad hoc play, as a Cloudflare Worker with one
Durable Object per game, reached over WebSockets. It carries Whetstone's
village ghosts today and is built to carry the Gathering Hall's own online
play later; [Online play through a
gateway](../../packages/whetstone/docs/online-gateway.md) is the short
version.

A player's PPSSPP opens two kinds of WebSocket to it, each carrying the same
bytes a stock server gets over TCP:

| Path                     | Stream                                                    | Stock server port |
| ------------------------ | --------------------------------------------------------- | ----------------- |
| `/v1/ctl?game=ULES01213` | PRO ad hoc control: log in, join a group, hear who's in   | TCP 27312         |
| `/v1/po?game=ULES01213`  | aemu_postoffice: one per PDP socket, PTP listener or link | TCP 27313         |
| `/v1/stats?game=…`       | The object's counters, as JSON                            |                   |

What it does beyond a stock server pair:

- **Fan-out.** A PDP datagram sent to the broadcast MAC goes to everyone else
  in the sender's group with that port open. A stock PPSSPP sends a broadcast
  as one copy per peer, so a player with 63 peers uploads 63 copies; through
  the gateway it sends one, and the gateway is billed for one.
- **Batching.** What one player is sent within `FLUSH_MS` (16 ms) leaves as
  one WebSocket message.
- **Interest** (`INTEREST_NEAREST`, off by default). Each player gets every
  village ghost packet of its nearest N peers in the same place, and one every
  `INTEREST_FAR_MS` (500 ms) from the rest, or at once when they start, stop
  or change place. It reads Whetstone's 56-byte ghost packet (`src/ghost.ts`)
  and nothing else.
- **Hibernation.** The object uses the WebSocket Hibernation API. Each
  WebSocket's attachment keeps what the hub needs to rebuild it (MAC, name,
  group, the PDP port), so the object can be evicted while nobody sends. The
  fork's PPSSPP sends its control keepalive as the text `ping`, which the
  object answers with `pong` without waking.

`src/hub.ts` is the protocol and routing, with no Cloudflare in it
(`test/hub.test.ts` drives it with bytes); `src/gateway.ts` is the Worker and
the Durable Object around it; `src/protocol.ts` has the packet layouts. MHFU's
EU, US and JP product codes share one object, as a PRO server's crosslinks do.

## PPSSPP

The gateway needs PPSSPP's WebSocket transport, on the branch
`agent/adhoc-websocket` of the PPSSPP fork (`git@github.com:vallode/ppsspp.git`,
not pushed; worktree `~/ppsspp-worktrees/adhoc-websocket`). With it, the ad
hoc server address takes a URL:

```text
Settings › Networking › Ad hoc server address: ws://adhoc.example.com
```

and both streams go to that host as WebSockets (relay mode is implied).
Broadcasts go out once. The change is a socket layer under the aemu_postoffice
and adhocctl clients (`ext/aemu_postoffice_ws/ws_sock_impl.cpp`), with the
URL parsed where the server is resolved (`Core/HLE/proAdhoc.cpp`) and the
broadcast loop collapsed in `sceNetAdhocPdpSend`; any other server address
works as before. `Tools/adhoc_session.py --server ws://127.0.0.1:8787` runs
headless instances against a gateway.

## Run it locally

```bash
pnpm --filter adhoc-gateway dev
```

serves it on `http://127.0.0.1:8787` (`wrangler dev`, the same runtime as
production). Point PPSSPP at `ws://127.0.0.1:8787`. To load it without
PPSSPP:

```bash
pnpm --filter adhoc-gateway load --clients 64 --seconds 20
```

runs synthetic ghost clients (`--unicast` sends a copy per peer as a stock
PPSSPP does, `--groups 5` spreads them over five groups, `--moving 0.5` keeps
half standing) and prints what they sent and got, the delay, the gateway's
counters and workerd's CPU.

## Deploy

Nothing is deployed yet. On the account that runs the Discord bot:

1. `cd apps/adhoc-gateway && pnpx wrangler@4.152.0 deploy`. It needs the
   Workers Paid plan ($5 a month), which the Discord bot's Durable Object
   already does.
2. Give it a hostname: `"routes": [{ "pattern": "adhoc.example.com",
"custom_domain": true }]` in `wrangler.jsonc`, or use the
   `whetstone-adhoc-gateway.<account>.workers.dev` name.
3. Check `http://<host>/v1/stats?game=ULES01213` answers JSON over plain
   HTTP. The fork speaks `ws://` only (no TLS yet); if Always Use HTTPS or
   HSTS is on for the hostname, the upgrade gets a redirect and fails, so
   test before telling players. A `wss://` client needs a TLS library under
   `ws_sock_impl.cpp`.
4. Players set `ws://<host>` as the ad hoc server in the fork's PPSSPP.
5. To carry it in CI, add the app to `.github/workflows/cloudflare-deploy.yml`
   as the Discord bot is.

## Where it can run

Checked against the pages linked, 2026-12-05.

- **Workers and Durable Objects** take HTTP and WebSockets only. Inbound TCP
  reaches a Worker only through Spectrum with a Worker origin (public beta),
  which Pro and Business zones get for one app per zone, single port, as a
  paid add-on; arbitrary TCP/UDP Spectrum apps need Enterprise. PPSSPP needs
  27312 and 27313 on the same host, so a stock PPSSPP can't reach a Worker
  that way. No inbound UDP at all.
  ([connect handler](https://developers.cloudflare.com/workers/runtime-apis/handlers/connect/),
  [protocols per plan](https://developers.cloudflare.com/spectrum/protocols-per-plan))
- **Durable Object billing:** requests 1M a month included, then $0.15 per
  million; incoming WebSocket messages count 20 to a request; outgoing ones are
  free. Duration 400,000 GB-s included, then $12.50 per million GB-s, at 128 MB
  per active object; an object that is hibernating isn't billed for
  duration. It hibernates after 10 s with nothing to do (no timers, no
  requests), so an object with anyone moving never does.
  ([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/),
  [lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/))
- **Workers:** $5 a month minimum, 10M requests included; no egress or
  bandwidth charges. ([pricing](https://developers.cloudflare.com/workers/platform/pricing/))
- An object has a soft limit of 1,000 requests a second and up to 32,768
  WebSockets. ([limits](https://developers.cloudflare.com/durable-objects/platform/limits/))
- **Tunnel** publishes HTTP and WebSocket hostnames to anyone; raw TCP needs
  `cloudflared` on the player's machine too, and UDP only private networks.
- **Realtime (TURN/SFU):** $0.05/GB egress after 1,000 GB a month; it would
  need WebRTC in PPSSPP.
- **Upstream PPSSPP** has the relay: aemu_postoffice support (PR #21116,
  merged 2026-01-20) shipped in v1.20 (2026-03-03), with relay mode `Auto` by
  default; every server in its bundled list runs a relay. The fork's relay
  transport files are upstream's. The WebSocket transport is only in the fork.
- **aemu_postoffice** (GPL-3.0) bundles its own adhocctl server next to the
  relay: 27312 and 27313 over TCP and UDP, a status page on 8888.

## The options

|                            | (a) VPS: stock servers                                                                | (b) Cloudflare: this gateway                              | (c1) Gateway behind a local bridge                                 | (c2) This hub on a box behind Cloudflare Tunnel |
| -------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------- |
| Server                     | aemu_postoffice's `server_cpp` (adhocctl + relay) on a VPS; Cloudflare for DNS, stats | A Worker + a Durable Object per game                      | (b)                                                                | `src/hub.ts` under Node on a VPS or home PC     |
| Player setup               | Type the server's host in PPSSPP; relay mode Yes                                      | Type `ws://<host>` in the fork's PPSSPP                   | Run a helper that serves 127.0.0.1:27312/27313; server `127.0.0.1` | As (b)                                          |
| PPSSPP                     | Upstream 1.20 or later; any build for P2P                                             | The fork                                                  | Upstream 1.20 or later                                             | The fork                                        |
| NAT                        | Outbound TCP only: works behind any NAT                                               | Outbound HTTP only: works behind any NAT and most proxies | As (b)                                                             | As (b)                                          |
| Broadcast                  | One copy per peer, from the player                                                    | One send; the gateway fans out                            | The helper could merge the copies into one                         | As (b)                                          |
| Cost, 16 players           | €6–7 a month (CPX02 + IPv4; 1.2 TB of 20)                                             | $5–10                                                     | As (b)                                                             | The box; Tunnel and its traffic free            |
| Cost, 64                   | €6–7 (about 19 TB of 20 if all move all month)                                        | $7–24                                                     | As (b)                                                             | The box                                         |
| Cost, 300 (5 groups of 60) | €70+ (about 85 TB: 65 TB over at €1; a bigger server, not priced)                     | $13–110, with a data object per group                     | As (b)                                                             | The box, if it keeps up                         |
| What it takes              | A VPS to run and patch                                                                | A PPSSPP build for players                                | A helper app for every player, which phones can't easily run       | A box to run; the fork                          |

Costs are **estimated** from the rates measured below, for every player online
all month (the high figure, all moving) or four hours a day (the low one, half
moving). Without fan-out, Cloudflare isn't viable: 64 players sending a copy per
peer are 60,480 messages a second, about $1,200 a month in requests, and they
saturated the object in the load test.

(b) in detail, from the Durable Object prices above plus the $5 plan:

| Players | Online    | Moving | Messages in/s | Requests/month | Requests | Duration                      | Total   |
| ------- | --------- | ------ | ------------- | -------------- | -------- | ----------------------------- | ------- |
| 16      | all month | all    | 240           | 31.5M          | $4.58    | 328k GB-s, in the 400k: $0    | $9.58   |
| 64      | all month | all    | 960           | 126M           | $18.77   | $0                            | $23.77  |
| 300     | all month | all    | 4,500         | 591M           | $88.54   | 5 objects, 1.64M GB-s: $15.53 | $109.08 |
| 16      | 4 h a day | half   | 136           | 3.0M           | $0.30    | $0                            | $5.30   |
| 64      | 4 h a day | half   | 544           | 11.9M          | $1.64    | $0                            | $6.64   |
| 300     | 4 h a day | half   | 2,550         | 55.8M          | $8.22    | $0                            | $13.22  |

A moving player sends 15 messages a second and a standing one 2 (measured);
outgoing messages, and so the fan-out itself, cost nothing.

## Recommendation

**(b)**, this gateway on Cloudflare: it costs the plan the Discord bot already
pays for at 16 to 64 players, there's no server to keep up, NAT never matters,
and fan-out cuts each player's upload fifteenfold. It needs the fork's PPSSPP
until the transport is upstreamed. Keep (a) in mind for players who must use a stock
PPSSPP: the same groups can't span both, but a VPS running aemu_postoffice
costs a few euros a month.

For a few hundred players, one object isn't enough (below): the next step is a
data object per group, with the control stream's object (which needs the
whole game, for scans) only routing. The fork already knows the group when it
opens a PDP stream, so it can put it in the `/v1/po` URL.

## Measurements

**Measured, PPSSPP:** headless instances of the fork's build on the village
crowd test disc (EU), through `wrangler dev` on the same Mac, ghosts turned on
in RAM (`rf_ghost_box` +0x28 = 1), counted by the gateway (WebSocket
payloads) and `nettop` (each process's TCP bytes).

- **2 instances:** both joined `POKKE`; each drew the other's ghost.
- **16 instances:** all 16 joined (net state 3) and each heard the other 15,
  at 30 fps.

| 16 players, through the gateway | Up per player        | Down per player                     | Gateway in | Gateway out         |
| ------------------------------- | -------------------- | ----------------------------------- | ---------- | ------------------- |
| Standing                        | 2.0 msg/s, 140 B/s   | 15.6 msg/s, 2.1 KB/s                | 32 msg/s   | 249 msg/s, 33 KB/s  |
| Moving                          | 15.0 msg/s, 1.0 KB/s | 26 msg/s, 15.7 KB/s (225 datagrams) | 240 msg/s  | 415 msg/s, 251 KB/s |

`nettop` agreed for moving players: 1.0 KB/s out and 14.9 KB/s in per
PPSSPP. The same build on PPSSPP's stock relay (the first instance's built-in
PRO server and postoffice; 14 of the 16 joined, so 13 peers each): about
16 KB/s up and 14 KB/s down per moving player, its upload being a copy per
peer.

**Measured, load generator** (`scripts/load.ts`, synthetic ghosts on one
local workerd, CPU as a share of one core of this Mac; production objects run
on other hardware, so take the CPU column as relative):

| Players          | Settings          | In msg/s | Out msg/s | Out KB/s | Down per player   | Delay p50 / p99 | CPU                |
| ---------------- | ----------------- | -------- | --------- | -------- | ----------------- | --------------- | ------------------ |
| 16               | batch 16 ms       | 235      | 234       | 240      | 15 KB/s           | 20 / 22 ms      | 6%                 |
| 16               | no batching       | 235      | 3,524     | 241      | 15 KB/s           | 3 / 11 ms       | 13%                |
| 16               | copy per peer     | 3,525    | 238       | 241      | 15 KB/s           | 20 / 38 ms      | 31%                |
| 64               | batch 16 ms       | 939      | 935       | 4,028    | 64 KB/s           | 21 / 24 ms      | 19%                |
| 64               | standing          | 129      | 129       | 556      | 8.9 KB/s          | 20 / 31 ms      | 4%                 |
| 64               | interest, 16 near | 940      | 936       | 1,412    | 22.6 KB/s         | 20 / 23 ms      | 22%                |
| 64               | no batching       |          |           |          |                   |                 | saturated          |
| 64               | copy per peer     |          |           |          | nothing delivered |                 | saturated          |
| 128 in 2 groups  | batch 16 ms       | 1,881    | 1,881     | 8,063    | 64 KB/s           | 21 / 31 ms      | 37%                |
| 128 in one group | batch 16 ms       | 1,879    | 1,913     | 16,244   | 130 KB/s          | 24 / 40 ms      | 49%                |
| 192 in 3 groups  | batch 16 ms       | 2,811    | 3,197     | 12,091   | 64 KB/s           | 28 / 185 ms     | 67%                |
| 300 in 5 groups  | batch 16 ms       | 4,527    | 6,518     | 18,258   | 61 KB/s           | 51 / 208 ms     | 110%, at the limit |

Batching is what lets one object carry 64 moving players (it sends a
player's datagrams of a frame together); the delay it adds is the 16 ms
window. Interest cuts each player's download by two thirds for a little more
CPU. One object carries about 150 moving players before the delay grows.

**Estimated:** a VPS relay's traffic, at 122 bytes on the wire per relayed
datagram (56 of ghost, 14 of postoffice header, about 52 of TCP/IP): 16
moving players 3,600 datagrams a second (0.44 MB/s), 64 players 60,480
(7.4 MB/s), 300 in five groups of 60 265,500 (32 MB/s).
