# Plan: three linked ad hoc servers

2026-12-26. Replaces the draft of 19 December, which moved the one server to
Singapore first and linked others later. Since then the players turned out to be
spread over four regions, so the server stays where it is and gets two more
beside it.

**The aim:** three servers, in Europe, Southeast Asia and the US. Each hunter
connects to the closest. Hunters on the same server play over it alone, at its
low ping; when someone from another region joins, only what goes to and from
them crosses the ocean.

| Step | What                                                  | State                             |
| ---- | ----------------------------------------------------- | --------------------------------- |
| 1    | The link between servers, tested locally              | live since 26 December            |
| 2    | Singapore, on a test address, with testers from there | live and linked since 26 December |
| 3    | Everyone sent to the closest by the DNS               | live since 27 December            |
| 4    | The US server, in Miami                               | live since 29 December            |

## Where the players are

188 players, 23–26 December, from the live server's records. The regions are
approximate, looked up by address.

| Region         | Players | Hours played | Median ping to Germany |
| -------------- | ------- | ------------ | ---------------------- |
| Southeast Asia | 55      | 102          | 229 ms                 |
| North America  | 44      | 122          | 177 ms                 |
| South America  | 39      | 142          | 226 ms                 |
| Europe         | 28      | 116          | 59 ms                  |

- At most 16 hunters were online at once.
- About 60% of the time shared in a hall was between players of one region:
  that is what gets faster. The rest is no slower than the distance makes it.
- Measured round trips from Falkenstein: Ashburn 108 ms, Hillsboro 169 ms,
  Singapore 173 ms.

## Which servers

- **Falkenstein (server 0) stays, and is the home:** the links to Discord,
  marks, leaderboards, pact votes, Soullink and event quests stay on it. It has
  the shortest way to both others, and nothing has to move.
- **Singapore (server 1).**
- **The US on the east coast (server 2), planned for Ashburn, set up in Miami:** South America played more
  hours than any other region, and its lines mostly run through the east coast.
  Hillsboro is also 60 ms farther from the home.

Every two servers are linked directly, so Singapore to the US doesn't go through
Germany.

## Step 1: the link (built)

How it works is in the ad hoc server's README, "Linked servers". Without
`PEER_SECRET` a server is as it was: on its own.

**What's tested**, in `apps/adhoc-server/test/`:

- The same players doing the same on one server and spread over three are sent
  the same bytes (`linked.test.ts`).
- With messages crossing, links dropping, servers handing over and MACs
  shared, all in random order, the servers end up agreeing on who is where.
- What the link carries arrives once and in order over dropped connections
  (`peer-session.test.ts`).
- Two real server processes, each handed over in the middle of a hunt: no
  player hears of it (`handover.test.ts`).

- In the game: four PPSSPPs in turn on two servers of one Mac, 174 ms apart
  (`pnpm --filter whetstone hunt party <test> --servers 2 --apart 174`). They met in the
  Gathering Hall, changed gear, played a quest and came back, sealed a pact, and
  left and rejoined eight times over, with every game showing every hunter right.

**What isn't yet:** three servers in the game, a whole hunt fought by people,
lines that lose packets, and a server deployed over an ocean mid-hunt.

**What to know:**

- **Each large monster runs on one hunter's game**, and the others see it as
  late as they are far from that hunter. With a mixed party, the monster is
  smooth for those near the one who has it.
- Deploying to a server pauses what it exchanges with the others until they
  have reconnected: 0.2 s locally, perhaps a second over an ocean (**estimated**).
- With the link between two servers down, their players don't see each other,
  even if a third reaches both. They come back once the link does.
- The home being down takes what's the home's with it; halls and hunts go on.
- The link's version has to match: a link between two that speak different
  versions of it isn't made. What can be added beside it, as the dashboard's figures were, separates nobody. A change to the link's format separates the servers
  from the first one's deploy to the last one's, which is over 5 minutes (the server's README, "One machine first").

## Step 2: Singapore (live)

Players from Asia have used it since 27 December, and shared halls with players on
the home. A hunt finished by people on both servers hasn't been seen yet. The home's dashboard shows both servers' figures and the link between them, and
Discord is told when the link stays down.

1. Rent the server (the user). On 19 December Hetzner's smallest there was
   CPX02, €7.99 a month without VAT, with 0.5 TB of traffic; check the
   price and stock again. The live server uses at most 7% of a core and 116 MB.
2. Set it up as the README's "Setting it up, once" says. Open 27312–27314 to all.
   On the home, open 27315 to the other servers only.
3. Deploy to both: `.github/workflows/deploy.yml` has to take a list of servers
   (drafted in December for the move, not merged).
4. A new `PEER_SECRET` on both, `SERVER_ID=1` and
   `PEERS=0=eu.adhoc.vallode.com` in Singapore, and the same `TEAM_ACCOUNTS`.
5. The name `sg.adhoc.vallode.com`, and two or three testers from Discord who
   put it in PPSSPP. Everyone else stays on the home, and they all meet.
6. A few evenings: hunts among themselves, and with players on the home. Watch
   the dashboard, and compare pings.

Going back is step 3's: `adhoc.vallode.com` on the home alone.

## Step 3: the closest server for everyone (live)

`adhoc.vallode.com` answers by where the asker is, so players change nothing. How it's
set up, and how to go back, is in the ad hoc server's README, "The names". Route 53 does
it, by latency; Cloudflare has it only in its paid Load Balancing.

Asked on 27 December for networks in nine countries: Singapore, India, Indonesia,
Japan and Australia are sent to Singapore; Germany, the UK, the US and Brazil to the home.

A server that goes down leaves its players without one until its health check fails and
the 60 s TTL is over; that hasn't been tried.

## Step 4: the US

Put off on 27 December for its price: Hetzner's cheapest in Ashburn is €17.99 a month
without VAT. On 29 December Vultr's 1 GB machine in Miami was $5, before tax. Miami and not
Ashburn, as most players in the Americas are in Latin America.

1. The server, as Singapore: `SERVER_ID=2`,
   `PEERS=0=eu.adhoc.vallode.com,1=sg.adhoc.vallode.com`, the same `PEER_SECRET`
   and `TEAM_ACCOUNTS`. 27315 opens to it on the home and on Singapore.
2. A GitHub environment, `adhoc-server-us`, and its name in `deploy.yml`'s `server` list.
3. The name `us.adhoc.vallode.com`, and in Route 53 a health check and its two
   latency records (region `us-east-1`), last: players are sent there from then on.

Asked on 29 December, ten networks in nine countries of the Americas, from Canada to Argentina,
are sent to Miami; Europe and Kuwait still to the home, Asia and Australia to Singapore.
