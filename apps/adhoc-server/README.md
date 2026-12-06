# adhoc-server

Whetstone's ad hoc server: the PRO ad hoc server and the aemu_postoffice relay
that PPSSPP talks to for ad hoc play, as one Node process. Any PPSSPP from 1.20
on reaches it with relay mode on, so players need no special build. It carries
Whetstone's village ghosts today and is built to carry the Gathering Hall's own
online play later; [Online play](../../packages/whetstone/docs/online-play.md)
is the short version.

| Port           | Stream                                                                         |
| -------------- | ------------------------------------------------------------------------------ |
| TCP 27312      | PRO ad hoc control: log in, join a group, hear who's in it                     |
| TCP 27313      | aemu_postoffice relay: one connection per PDP socket, PTP listener or PTP link |
| 127.0.0.1:8888 | `GET /stats`: the counters, CPU and memory, as JSON (local only)               |

The protocols are the stock servers' byte for byte (`src/protocol.ts`), so it
can stand in for them. On top:

- **Groups per game.** A group belongs to its game, as on a stock PRO server;
  MHFU's EU, US and JP product codes (FUC uses the JP one) are one game, so
  their players meet.
- **Interest** (`INTEREST_NEAREST`, off by default). Each player gets every
  village ghost packet of their nearest N peers in the same place, and one
  every `INTEREST_FAR_MS` (500 ms) from the rest, or at once when they start,
  stop or change place. It reads Whetstone's 56-byte ghost packet
  (`src/ghost.ts`) and nothing else. It cuts what each player downloads, not
  what they upload.
- **Batching.** What a player is sent within `FLUSH_MS` (2 ms) goes out in one
  write.

`src/hub.ts` is the protocol and routing, with no sockets in it
(`test/hub.test.ts` drives it with bytes); `src/server.ts` is the TCP
listeners around it (`test/server.test.ts` runs two clients through it).

## Playing on it

In PPSSPP 1.20 or later, Settings › Networking:

1. Turn on networking (WLAN).
2. Change the ad hoc server: add `adhoc.vallode.com` with **Relay server
   mode** ticked, and pick it. (Or type it as the server and set the relay
   setting to always on.)
3. Pick a nickname.

Relay mode matters: without it PPSSPP sends the game's packets straight to
the other players, which most home routers stop.

## Run it locally

```bash
pnpm --filter adhoc-server start
```

listens on 27312 and 27313, IPv4 and IPv6 (`HOST`, `CTL_PORT`, `PO_PORT` change
that). Point PPSSPP at `127.0.0.1` with relay mode on. To load it without
PPSSPP:

```bash
pnpm --filter adhoc-server load --clients 64 --seconds 20
```

runs synthetic ghost clients sending as a stock PPSSPP does, a copy per peer
(`--groups 5` spreads them over five groups, `--moving 0.5` keeps half
standing), and prints what they sent and got, the delay, and the server's
counters and CPU.

## Deploy

It runs on the Hetzner CX33 at `adhoc.vallode.com`, as a systemd service
beside the machine's Dokku, which it doesn't touch. Every push to main that changes
`apps/adhoc-server` deploys itself
(`.github/workflows/adhoc-server-deploy.yml`; Actions › Deploy the ad hoc
server › Run workflow does it on demand). The job tests the server, bundles it
into one file (`pnpm --filter adhoc-server build`: `dist/server.mjs`, which
needs only Node 26) and sends it over SSH to the CX33. There
`deploy/receive.sh` puts it in `/opt/adhoc-server/releases/<commit>`, points
`current` at it, restarts the service and waits for the new release to answer;
if it doesn't within 15 s, it switches back to the last one and the job fails
with the release's log. It keeps the last five. Players in a session drop and
rejoin when it restarts.

The job's key can do nothing else: its `authorized_keys` line forces
`receive.sh` and turns off shells, port forwarding and the rest, and the
deploy user's only sudo is restarting the service. The server itself runs as
a user that owns nothing.

### Setting it up, once

1. Make the deploy key, on your own machine:

   ```bash
   ssh-keygen -t ed25519 -N "" -C adhoc-server-deploy -f adhoc-server-deploy
   ```

2. Set up the CX33 (Ubuntu 22.04 or later, or Debian 12), as root. It installs
   Node 26 from NodeSource's apt repository and curl, the users, the systemd unit and
   the key; if sshd only lets listed users in (`AllowUsers`, as on the CX33),
   it adds `deploy` to the list; and it prints the machine's host key. With
   root logins off, through sudo:

   ```bash
   scp -r apps/adhoc-server/deploy <you>@<server>:adhoc-deploy
   ssh -t <you>@<server> "sudo sh adhoc-deploy/setup.sh '$(cat adhoc-server-deploy.pub)'"
   ```

3. In GitHub, Settings › Environments, make an environment named
   `adhoc-server`, limited to the `main` branch, with three secrets:
   `ADHOC_SERVER_HOST` (the server's IP or name), `ADHOC_SERVER_SSH_KEY` (the
   contents of `adhoc-server-deploy`, the private half) and
   `ADHOC_SERVER_HOST_KEY` (the `ssh-ed25519 AAAA...` line setup.sh printed).
   Then delete the private key from your machine.
4. Open TCP 27312 and 27313 in the Hetzner Cloud firewall, if it has one
   (setup.sh opens them in `ufw` if that's on). Keep 8888 closed:
   `ssh -L 8888:127.0.0.1:8888 <you>@<server>` reads the stats.
5. Run the workflow once (Actions › Deploy the ad hoc server › Run workflow).
6. Give it a name: `adhoc.vallode.com` has an `A` record to the server's IPv4
   and an `AAAA` to its IPv6 (Hetzner's `/64` with `::1` on the end). On
   Cloudflare DNS they must be **DNS only** (grey cloud): Cloudflare's proxy
   carries HTTP, not these ports.
7. Check from another machine: `nc -vz adhoc.vallode.com 27312` (and with
   `-6`), then two PPSSPPs on different networks joining the village.

Settings such as `INTEREST_NEAREST=16` go in `/etc/adhoc-server.env` on the
server, then `systemctl restart adhoc-server`. `journalctl -u adhoc-server`
shows its log; `ssh -i adhoc-server-deploy deploy@<server> status`, with the
deploy key, shows the running release and its stats. Running setup.sh again
is safe, and is how a changed `receive.sh` or unit, or a new key, gets there.

## Where it can run

PPSSPP talks plain TCP to two ports, so the server has to be a machine with a
public address. A WebSocket version on Cloudflare (a Worker and a Durable
Object, with PPSSPP changed to speak WebSockets and send a broadcast once) was
built and measured first, in commit `8e0062fd`, and dropped: players would
need that PPSSPP build. Cloudflare can't take the stock protocol: Workers take
HTTP and WebSockets only, Spectrum with a Worker origin is one port per zone
(Enterprise for arbitrary TCP), and Tunnel needs `cloudflared` on each
player's machine for raw TCP.
([connect handler](https://developers.cloudflare.com/workers/runtime-apis/handlers/connect/),
[protocols per plan](https://developers.cloudflare.com/spectrum/protocols-per-plan))

Upstream PPSSPP has had the relay since v1.20 (aemu_postoffice support,
PR #21116, released 2026-03-03), with relay mode `Auto` by default. The stock
alternative to this server is aemu_postoffice's own (GPL-3.0), which bundles
an adhocctl server next to the relay; this one adds groups per game, interest
and the stats, and is the code the tests cover.

## Cost

The CX33 is already rented, so this adds nothing up to the traffic it
includes: 20 TB a month out in Hetzner's EU locations, then €1 a TB. Traffic
in is free. What a stock PPSSPP sends is a copy per peer, so the server's
traffic grows with the square of a group's size:

| Players              | Online                   | Out a month | Over the 20 TB |
| -------------------- | ------------------------ | ----------- | -------------- |
| 16                   | 4 hours a day, half move | 0.1 TB      | €0             |
| 16                   | all month, all moving    | 0.9 TB      | €0             |
| 64                   | 4 hours a day, half move | 1.5 TB      | €0             |
| 64                   | all month, all moving    | 16 TB       | €0             |
| 300 (5 groups of 60) | 4 hours a day, half move | 6.6 TB      | €0             |
| 300 (5 groups of 60) | all month, all moving    | 70 TB       | about €50      |

**Estimated** from the measured rates below: 15 ghost packets a second moving
and 2 standing, each 70 bytes through the relay plus about 30 of TCP/IP once
writes are batched.

## Measurements

**Measured, PPSSPP:** 16 headless instances of upstream PPSSPP (the fork's
branch `agent/adhoc-session-server`, which is upstream plus a test-tool flag)
on the EU village crowd test disc, relay mode on, all pointed at this server
on the same Mac; ghosts turned on in RAM (`rf_ghost_box` +0x28 = 1). Counted
by the server and by `nettop` (each PPSSPP's TCP bytes), which agreed.

- All 16 joined `POKKE` (net state 3) and each heard the other 15, at 30 fps.
  Instances still on the welcome window don't start their ghosts until it's
  closed.

| 16 players | Up per player              | Down per player            | Server                                                |
| ---------- | -------------------------- | -------------------------- | ----------------------------------------------------- |
| Standing   | 30 datagrams/s, 2.1 KB/s   | 30 datagrams/s, 2.1 KB/s   | 473 datagrams/s each way, 33 KB/s                     |
| Moving     | 226 datagrams/s, 15.8 KB/s | 226 datagrams/s, 15.8 KB/s | 3,615 datagrams/s each way, 253 KB/s, 1.7% CPU, 41 MB |

A datagram through the relay is 70 bytes (56 of ghost packet, 14 of relay
header). A moving player sends 15 a second to each peer, a standing one 2.

**Measured, load generator** (`scripts/load.ts`, synthetic ghosts sending a
copy per peer, against the server on the same Mac; CPU as a share of one core
of this Mac, whose cores are faster than a CX33's shared vCPU, so take it as
relative; the server is one Node thread):

| Players         | Settings          | Datagrams in/s | Out KB/s | Up per player | Down per player | Delay p50 / p99 | CPU |
| --------------- | ----------------- | -------------- | -------- | ------------- | --------------- | --------------- | --- |
| 16              |                   | 3,576          | 250      | 15.6 KB/s     | 15.6 KB/s       | 3 / 9 ms        | 1%  |
| 64              |                   | 59,693         | 4,185    | 65 KB/s       | 65 KB/s         | 3 / 12 ms       | 8%  |
| 64              | half standing     | 34,064         | 2,379    | 37 KB/s       | 37 KB/s         | 3 / 7 ms        | 6%  |
| 64              | interest, 16 near | 60,191         | 1,460    | 65 KB/s       | 23 KB/s         | 3 / 10 ms       | 12% |
| 128 in 2 groups |                   | 119,866        | 8,391    | 65 KB/s       | 66 KB/s         | 5 / 16 ms       | 24% |
| 300 in 5 groups |                   | 264,114        | 18,462   | 61 KB/s       | 62 KB/s         | 7 / 22 ms       | 64% |

The load generator writes a player's copies for a tick in one go, so the
server reads them in one piece; a real PPSSPP writes each datagram on its own,
and that costs the server far more per datagram (below). Memory stayed under
140 MB.

**Measured, live:** 8 headless PPSSPPs on this Mac through
`adhoc.vallode.com` (the CX33, Node 26), all moving: all 8 joined `POKKE`
and each heard the other 7; the server relayed 839 datagrams a second at 4.6%
of one core (0.03% idle), 77 MB.

**Estimated:** at that cost, about 55 µs a datagram, one core relays about
18,000 datagrams a second from real PPSSPPs: about 35 players moving at once in
one village, more when some stand. Past that the server needs to do less per
datagram or run a process per group.

**Estimated:** the traffic table above, from the measured rates.
