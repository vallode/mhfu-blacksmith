# When the ad hoc server breaks

What's in place for Whetstone's online play, and what to do when it isn't enough.
It's sized for what there is: three servers, about 100 players a day and at most 17 at
once (**measured**, 23–27 December 2026), and one person to fix things.

## What happens by itself

| What breaks                           | What players see                                                | What fixes it                                                                                                                                                         |
| ------------------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The server process crashes            | Everyone on that server is dropped; discs in the village rejoin | systemd starts it again after 2 s, however often it crashes                                                                                                           |
| A release doesn't start               | Nothing                                                         | The deploy goes back to the last one (`deploy/receive.sh`)                                                                                                            |
| A release goes wrong within 5 minutes | Singapore's players may be dropped; the others notice nothing   | It goes to Singapore first, which gets the last one back; Germany and Miami never get it (`deploy/release.sh`)                                                        |
| Singapore is down                     | Its players are dropped, then reach Germany at a higher ping    | Route 53's health check takes it out of `adhoc.vallode.com`. Not tried yet: a minute or two, **estimated**                                                            |
| Miami is down                         | The same                                                        | The same                                                                                                                                                              |
| Germany, the home, is down            | The same, to another server. Villages, halls and hunts work     | The same: Miami had Europe within 2.5 minutes (**measured**, 31 December 2026). Linking, marks, leaderboards, pact votes, Soullink and event quests wait for the home |
| The link between two breaks           | Players on one don't see those on the other                     | It reconnects by itself                                                                                                                                               |

## Who says so

In the alerts' Discord channel:

- **The servers** post their own trouble: a crash, errors, slowness, the link down
  (`ALERT_WEBHOOK` in `/etc/adhoc-server.env`). The home, the one with a webhook, also says when any of
  them has been over 300 MB of memory for a minute, or a player port of theirs doesn't answer its own server.
- **Mossie** posts what they can't, from Cloudflare (`apps/mossie/src/watch.ts`): a server
  that hasn't answered 3 checks in a row, a minute apart, and no new backup for 3 hours; then once more when
  it's over. It asks each server by its own name (`eu.`, `sg.`, `us.`), as `adhoc.vallode.com` goes to
  whichever is up.

If Mossie or Discord is down, nobody says anything. Nor if the player ports (27312, 27313) can't be
reached from outside while 27314, which Mossie asks, can, such as by a firewall's rule. That's accepted.

## What's backed up

`links.db` on the home: linked hunters and their keys, marks, leaderboards. Every hour the
home copies it (`apps/adhoc-server/src/backup.ts`):

| Where                                        | Kept                                         | For                                  |
| -------------------------------------------- | -------------------------------------------- | ------------------------------------ |
| `/var/lib/adhoc-server/backups` on the home  | 24 hours                                     | a mistake, a bad release             |
| the R2 bucket `adhoc-backups`, on Cloudflare | every hour for 2 days, then one a day for 30 | the machine, or all of Hetzner, gone |

So at most an hour of links and leaderboard time is lost, or more if Mossie or R2 was down too: then
only the newest copy is sent once they're back. A hunter unlinked since the
backup is linked again when it's put back; one unlinked is gone from every backup after 30 days (if new ones stop coming, the last is kept longer).

**Not backed up**, because it can be made again or isn't worth keeping:

- `/etc/adhoc-server.env`, which holds the secrets: keep a copy in your password manager.
- Event quests (`/var/lib/adhoc-server/event-quests`): made again with Whetstone's
  `event-quest` script.
- The dashboard's history and the 30 days of records.
- The server itself is in git, and Singapore and Miami hold nothing of their own.

## Setting it up, once

1. In the Cloudflare dashboard, open R2 and turn it on (it asks for a card; 10 GB is free and this
   takes a few MB). Then make the bucket, **before** Mossie is deployed with it:

   ```bash
   pnpx wrangler@4.152.0 r2 bucket create adhoc-backups
   ```

2. Give Mossie the alerts' webhook, the same URL as `ALERT_WEBHOOK` on the home:

   ```bash
   cd apps/mossie && pnpx wrangler@4.152.0 secret put ALERT_WEBHOOK
   ```

3. Deploy Mossie, if it hasn't been since the bucket was made (its README, "Setting it up").

4. Give the home Mossie's address, `https://mhfu-discord-bot.<account>.workers.dev/backup`, which drops nobody:

   ```bash
   pnpm --filter adhoc-server servers set BACKUP_URL
   ```

5. Check one arrived, and that it can be read (below, "Getting a backup", then
   `sh restore.sh --check`). Do this again every few months: a backup nobody has opened is a hope.

## Getting a backup

From R2: the dashboard (R2 › `adhoc-backups`) lists and downloads them. Or, with a name from
that list:

```bash
pnpx wrangler@4.152.0 r2 object get --remote adhoc-backups/links-2026-12-27T0800Z.db.gz --file links.db.gz
```

From the home: `sudo ls /var/lib/adhoc-server/backups`.

See what's in one, on any machine with Node 26, changing nothing:

```bash
sh apps/adhoc-server/deploy/restore.sh --check links.db.gz
```

It holds players' keys and Discord accounts: delete the copy when done.

## Links, marks or leaderboards are wrong or damaged

Put back the last good copy, on the home. It drops everyone on that server for a few seconds:

```bash
scp apps/adhoc-server/deploy/restore.sh links.db.gz <you>@eu.adhoc.vallode.com:
ssh -t <you>@eu.adhoc.vallode.com "sudo sh restore.sh links.db.gz"
```

What was there is kept beside it as `links.db.before-<time>`. To undo, as root on the server. The
`rm` matters: SQLite would write a `-wal` left by the restored database into the old one.

```bash
cd /var/lib/adhoc-server
systemctl stop adhoc-server
rm -f links.db links.db-wal links.db-shm
mv links.db.before-<time> links.db
[ ! -e links.db.before-<time>-wal ] || mv links.db.before-<time>-wal links.db-wal
systemctl start adhoc-server
```

Once all is well, delete it (`sudo sh -c 'rm /var/lib/adhoc-server/links.db.before-*'`): nothing
else does, and it holds the keys and accounts of players who unlink later.

## A release broke something

If the deploy failed in "Watch it for 5 minutes", only Singapore had the release, and it has the last one back: nothing is
urgent. The run's summary says what went wrong. If it was no fault of the release (a server it's linked with
went down, say), run the failed jobs again; otherwise fix or revert it on main. If the summary says it was **not** put back, do
it by hand on Singapore, as below. The release from before may be gone from the machine then, as `receive.sh` removes one that
didn't come up: take the one before it.

If it got to all three, revert its commit on main: that deploys to Singapore, then 5 minutes later to the
others, dropping nobody. If that's too long to wait, put
`[skip ci]` in the revert's commit message, so that the push doesn't start a watched deploy the next one would have to wait for, and
once it's merged run Actions › Deploy by hand with "without watching" ticked. Do the latter too if the bad release keeps the fix from passing on
Singapore. If a server can't be kept up long enough for either, on each machine (the last five releases are there):

```bash
sudo ls -t /opt/adhoc-server/releases
sudo ln -sfn /opt/adhoc-server/releases/<commit> /opt/adhoc-server/current
sudo systemctl restart adhoc-server
```

## The home's machine is gone

First look at Hetzner's console and status page: a machine that will be back within hours is best
waited for, as everyone can play on the others meanwhile. If it's gone, make a new one, at Hetzner or
anywhere else:

1. A machine with Debian 13 and a public IPv4 and IPv6. TCP 27312–27314 open to all, 27315 to
   Singapore's and Miami's addresses only.
2. A new deploy key and `setup.sh` (the server's README, "Setting it up, once", 1 and 2), and the new machine's host key in
   `apps/adhoc-server/scripts/servers/list.ts`, with its address as `host` until step 6.
3. `/etc/adhoc-server.env` from your password manager, then `chmod 600` it. Without a copy:
   - `PEER_SECRET`: it's in Singapore's `/etc/adhoc-server.env`.
   - `LINK_SECRET`: make a new one (`openssl rand -hex 32`) and give it to Mossie too:
     `cd apps/mossie && pnpx wrangler@4.152.0 secret put ADHOC_API_SECRET`. Players' links don't depend on it.
   - `DISCORD_APPLICATION_ID`: the Developer Portal. `ALERT_WEBHOOK`: the Discord channel's
     Integrations. `BACKUP_URL`: above. `ACCESS_TEAM` and `ACCESS_AUD`: Cloudflare (the server's README, "The dashboard from anywhere"). `TEAM_ACCOUNTS`, if it was set (the
     server's README, "Protected names"): the same as Singapore's.

   Then `pnpm --filter adhoc-server servers apply --only eu` for the settings that aren't secret, and `servers status --only eu` says what's missing.

4. The newest backup from R2, put back with `restore.sh` (it doesn't need a release yet).
5. The GitHub environment `adhoc-server`: its three secrets, from the new machine. Then Actions ›
   Deploy › Run workflow, `adhoc-server`.
6. `eu.adhoc.vallode.com`'s `A` and `AAAA` in Cloudflare to the new addresses. Singapore, Miami and Mossie
   find it by that name.
7. In Route 53, the home's two records and its health check to the new addresses.
8. The dashboard's tunnel: `tunnel.sh` with the same token.
9. Check: `curl http://eu.adhoc.vallode.com:27314/status`, `/link` on Discord, and that Mossie says it's back.

If the old machine comes back after that, stop its server (`systemctl disable --now
adhoc-server`) before anything else: two homes would each keep their own links.

It was done as a whole on 31 December 2026, from a machine that still ran: the home was away for 30 seconds,
as the new one had been made ready beside it.

## A machine can't be trusted any more

Someone got into it, or may have. Don't clean it: make a new one, as above, and count every secret it held
as known. Take none of them, and no program, from the old machine.

1. Make the new machine ready beside the old, with a new deploy key, `LINK_SECRET` and `PEER_SECRET`, and event quests from
   your own copies (`packages/whetstone/event-quests`, which isn't in git).
2. Compare the newest backup with one from before it happened: a linked hunter's `key` and `discord_id` never change.
3. Wait for a running deploy to end, then put the new machine's three secrets in the GitHub environment.
4. Stop and disable the old server and its `cloudflared`, and put its last `links.db` on the new one, compared the same way.
5. In `apps/adhoc-server/scripts/servers/list.ts`, the new home's host key, and until the DNS has changed its address rather than its name: as its `host`, and in
   the others' `PEERS`. Then `pnpm --filter adhoc-server servers apply`, and `servers set PEER_SECRET`. `ADHOC_API_SECRET` on Mossie.
6. A new secret for the tunnel (Zero Trust › Networks › Tunnels), its old connections cut, then `tunnel.sh`.
7. The DNS, Route 53's health check too. Players go to another server until then. Then the name again in `list.ts`, and `servers apply`.
8. A new alerts webhook, on the home and Mossie; delete the old one.
9. Take a snapshot of the old machine and power it off.

The other machines' `PEER_SECRET` gives no login to them, but look at theirs too: who logged in, and whether
`server.mjs` is what its commit builds (the same bytes, if built with the lockfile's packages).

## Singapore's machine is gone

Nothing is lost, but releases go to Singapore first, so none gets out until then: run Actions › Deploy by hand with
another machine as the first. Its players use Germany until there's a new one, in this order, with its own names (`adhoc-server-sg`, `sg.`):

1. The home's steps 1, 2 and 6: the machine, its key and `setup.sh`, and `sg.`'s addresses.
2. Its settings, **before** its first release, which won't start with half of them: `pnpm --filter adhoc-server servers apply --only sg`, then
   `servers set PEER_SECRET` and `servers set TEAM_ACCOUNTS` if the home has one, with what's in its `/etc/adhoc-server.env`.
3. The home's steps 5 and 7: the release, and Route 53.

Open 27315 on the home to the new address, and on
the new one to Miami's.

## Miami's machine is gone

The same, with `adhoc-server-us`, `us.` and `--only us`. It's at Vultr, whose own firewall (`adhoc-us`) opens 22 and
27312–27314. Open 27315 to the new address on the home and on Singapore.

## The DNS is broken

`adhoc.vallode.com` needs both Cloudflare and Route 53. If Route 53 is the one down, replace its
`CNAME` in Cloudflare with the home's `A` and `AAAA` (the server's README, "The names"). If
Cloudflare is, players can type a server's address in PPSSPP as the ad hoc server; tell them on Discord.
