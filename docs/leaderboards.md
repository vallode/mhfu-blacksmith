# Leaderboards for linked hunters

Status: the server and bot side are built (`apps/adhoc-server/src/stats.ts`,
`hunts.ts`, `boards.ts`; `apps/discord-bot/src/leaderboard.ts`). The game
doesn't send hunt records yet: that's the blob work at the end of this page,
which waits on review. Written 2026-12-09.

Builds on [account linking](account-linking.md): once a hunter is linked and
has proven itself on a login, the ad hoc server knows which linked hunter is on
which connection, and which group it's in.

## Two kinds of numbers

**Seen by the server.** Online time, time in Pokke Village and in the
Gathering Halls, sessions, days online, and hunters played with. The server
works these out for itself, so they can't be made up by a player (short of
leaving a PPSSPP connected, which is what online time is).

**Reported by the game.** Hunts cleared, monsters hunted, carts, crowns, the
weapon used, Hunter's Pact terms. The server can't read what happens in a
hall (the game's packets are opaque to it), so the game has to say. Anything
a game says can be made up, so these count on a leaderboard only when the
server can back them up: another linked hunter in the same party says the
same, or the server saw the hunter in a hall with others while the quest went
on (below).

## What the server keeps

Once a minute the server looks at who's logged in with a proven hunter
(`Hub.linkedPresence`) and adds a minute to each hunter's day
(`Tracker.sample`):

- a minute online; a minute in the village (group `POKKE`) or a hall
  (`MHP2Q000` to `MHP2Q023`), else neither (scanning, between groups);
- a session, if the hunter wasn't there the minute before;
- a minute together to each pair of linked hunters in the same hall. Only
  halls: the village is where everyone waits, so "played with" means a hall.
  The same hall is the same group, which the hub keys by game and name: two
  games' `MHP2Q003` are two halls;
- if the hunter is in a hall with anyone else (linked or not, its own other
  logins aside), the minute goes on its hall-with-others span: a run of such
  samples is one span, from the first to the last.

A hunter on two logins counts once: in a hall over the village over neither.

Unlinking a hunter, or relinking it, ends its old ID on every open login
(`Hub.forgetHunter`, from the linker's `replaced`): the old ID is sampled no
more and its HUNTs go unanswered. A relink's own login is the new ID from
then on; any other login that had the old one has to prove itself again. As
a second guard, the tracker and the hunt log skip an ID the links no longer
have.

Tables, in `links.db` beside `hunters`, each made if missing
(`CREATE TABLE IF NOT EXISTS`), so another branch's tables beside them change
nothing and no schema version is needed:

```
stat_days(hunter, day, online, village, hall, sessions)        seconds, per UTC day
stat_pairs(day, a, b, hall)                                    a < b, seconds together in a hall
hall_spans(hunter, since, until)                               ms, in a hall with someone else
hunt_reports(hunter, seq, ..., corroborated)                   the game's records
board_hidden(discord_id, at)                                   names hidden (a row only while hidden)
```

No MACs, addresses, group names or chat, and nothing of who else was in a
hall: per-day sums by the random hunter ID, and the hall-with-others spans,
which are the only times of day kept (one row per stretch in a hall with
company, so a few a session). Unlinking a hunter deletes its rows; a hunter
relinked (a new ID for the same save, or moved to another account) keeps its
numbers under the new ID.

Nothing is pruned: the data is kept for as long as the hunter stays linked,
so all time is exact.

## Hunt records

### When the game sends them

At the end of a quest the game saves a record (below) in its save. The next
time Online reaches ON in the village and the server has answered its HELLO
with KNOWN (so this login is proven), it sends each saved record as a HUNT
packet to the beacon, one at a time, and drops each once HUNT_ACK names it.
In a hall the ghosts' socket is closed, so records wait for the village, and
a quest played offline is sent the next time the hunter is online. Each party
member's game reports its own hunter's quest.

### HUNT (game → server), type 9

Little endian, after link.ts's 8-byte header (`LNK1`, type, 0 0 0); 132 bytes
in all, always (a packet of any other size isn't read):

| At  | Field     | Size  | What                                                                                                                  |
| --- | --------- | ----- | --------------------------------------------------------------------------------------------------------------------- |
| 0   | hunter    | 16    | the hunter ID the save holds                                                                                          |
| 16  | seq       | u32   | the save's record number, from 1, never reused                                                                        |
| 20  | ended     | u32   | when the quest ended, by the PSP's clock (unix seconds)                                                               |
| 24  | sent      | u32   | when this was sent, by the same clock                                                                                 |
| 28  | clear     | u32   | seconds from the quest's start to its end                                                                             |
| 32  | party     | u32   | the party's hash (below); 0 alone                                                                                     |
| 36  | pact      | u32   | the Hunter's Pact terms kept, a bit each; 0 for no pact                                                               |
| 40  | version   | u32   | Whetstone's version, YYYYMMDD                                                                                         |
| 44  | quest     | u16   | the quest's ID                                                                                                        |
| 46  | weapon    | u16   | the weapon's ID in its class                                                                                          |
| 48  | result    | u8    | 1 cleared, 2 failed (time or carts), 3 abandoned                                                                      |
| 49  | carts     | u8    | the hunter's own carts                                                                                                |
| 50  | class     | u8    | the weapon's class, in the game's order                                                                               |
| 51  | hunters   | u8    | hunters in the quest, 1 alone                                                                                         |
| 52  | region    | u8    | 0 EU, 1 US, 2 JP, 3 FUComplete                                                                                        |
| 53  | pactFlags | u8    | bit 0: a jackpot pact                                                                                                 |
| 54  | slain     | u16   | large monsters slain                                                                                                  |
| 56  | captured  | u16   | large monsters captured                                                                                               |
| 58  | count     | u8    | entries in `monsters`, up to 8                                                                                        |
| 59  | 0         | u8    |                                                                                                                       |
| 60  | monsters  | 8 × 8 | each: em u16, how u8 (1 slain, 2 captured), crown u8 (0 none, 1 small, 2 silver, 3 gold), size u16 (‰ of base), 0 u16 |

The server places the quest's end by its own clock: `sent − ended` seconds
before the packet came. A PSP's clock may be wrong, but it's wrong the same
way twice.

The party's hash is CRC-32 of the quest's ID (u16) followed by each party
member's name as the game keeps it (UTF-16, 10 characters, zero filled),
the names sorted by their bytes. Every member's game works out the same
number; the server can match records by it without being sent anyone's name
(`partyHash` in `hunts.ts`).

`count` covers the monsters shown; `slain` and `captured` count them all, so
an endless hunt that goes past eight still counts.

### HUNT_ACK (server → game), type 10

`seq` u32, `status` u8 (0 kept, 1 already had it, 2 refused), 0 0 0. The game
drops the record in every case. A refused record is one the server will never
take, so keeping it would only block the queue.

No answer at all, and the game keeps the record to send later:

- a packet that isn't exactly a HUNT's size, or says more than 8 monsters;
- a login that hasn't proven a hunter (no KNOWN yet this session);
- a record naming a hunter other than the one this login proved.

### Checks

A record is refused if it doesn't hang together (`implausible`): seq 0, an
unknown result, sent before it ended or more than 30 days after, a clear time
of 0 or over 6 hours, no hunters or more than 6, a party hash alone or none
in a party, more than 9 carts, more than 255 monsters, a monster that's
neither slain nor captured, a crown past gold, or more monsters listed than
counted.

It's also refused past 48 records of that hunter on one day, or if it
overlaps another of the hunter's quests by more than 2 minutes or by more
than half the shorter of the two, whichever is less (one hunter can't be in
two quests at once; two minutes allows for reading two clocks, and the half
keeps that allowance from letting two short quests at the same time through,
the same record sent under two numbers among them).

### Corroborated

A kept record counts on the hunts and monsters leaderboards only once it's
**corroborated**, one of two ways. `hunt_reports.corroborated` says which, so
odd patterns can be looked into later: 0 reported, 1 by the party, 2 by the
hall.

1. **By the party:** another linked hunter sent a record with the same quest,
   party hash and result, ending within 3 minutes of it, and the server saw
   the two in the same Gathering Hall that day or the day before. Both records
   are marked then (over a mark by the hall).
2. **By the hall:** a party of 2 or more, and the server saw this hunter in a
   Gathering Hall group with at least one other connected player, linked or
   not, at some point during the quest (from its start to its end, give or
   take the same 2 minutes the overlap rule allows). This is how a hunt with
   unlinked players ranks.

Solo hunts (a party of 1) never rank: they're kept as **reported**, which
`/stats` shows beside the corroborated count, as are party hunts neither way
backs up.

So a made-up hunt needs either two linked accounts that were really in a hall
together, both sending the same fiction, or one account really sitting in a
hall with someone else while it claims a quest. Both are possible, but rate
limited and visible: the records stay, with how each was backed up, so an
account that does it can be found and unlinked.

The same table feeds the hunt feed to come (a `#hunt-feed` channel posting
cleared hunts): it has the quest, time, party size, weapon, monsters, crowns
and pact, and how it was backed up.

## Names: who shows

Shown by default: every linked account's hunter names and Discord account
show on the leaderboards, and anyone can look up its `/stats`. A player hides
theirs with a button under their own `/stats` ("Hide my name on
leaderboards"; "Show my name on leaderboards" undoes it), which puts a row in
`board_hidden` for their Discord account, on the server, where the names are.
More opt-out UX (at linking, say) comes before release.

A hidden account is on the boards in its place with its number, as _Hidden
hunter_, with no name, hunter ID or Discord ID in what the server sends, and
its `/stats` is only its own. That keeps ranks honest (a named player at #3 is
third) while saying nothing of who the hidden ones are. Leaving them out
instead would let anyone guess them.

This flag is the leaderboards' own. Live presence roles (built alongside)
have their own opt-in; the plan keeps one per feature.

## The bot

| Command                        | Reply                                                                                           |
| ------------------------------ | ----------------------------------------------------------------------------------------------- |
| `/leaderboard stat: [period:]` | The top 10 for a stat over the last 7 days (default), 30 days or all time, in the channel       |
| `/stats [user:]`               | Your hunters' numbers, only to you, with the name button; someone else's unless they hid theirs |

`/leaderboard`'s message names the caller's place only if their name shows;
otherwise their place comes in a second message only they see.

## The server's API

Signed as the linking API is (`X-Link-Signature`, `LINK_SECRET`; see
`apps/adhoc-server/src/api.ts`), on the status port:

- `POST /leaderboard` `{discordId, stat, period}` →
  `{stat, period, hunters, top: [{rank, value, name?, discordId?}], you: [{name, rank, value}], public}`.
  Stats: `playtime`, `hall`, `village` (seconds), `sessions`, `days`,
  `partners`, `hunts`, `monsters`. Periods: `week`, `month`, `all`.
  `public` is whether the caller's names show; `name` and `discordId` are left
  out of a hidden account's places.
- `POST /stats` `{discordId, target?}` → `{public, hunters: [{name, week, all}]}`,
  or `{hidden: true}` for someone else's that's hidden.
- `POST /stats/public` `{discordId, public}` → `{public}`: `false` hides the
  caller's names, `true` shows them again (the default).

## Next: the blob (not built, for review)

Nothing under `packages/whetstone` changes until this is agreed.

- **Save:** a ring of 8 records in `struct rf_save_data` (`blob/rf.h`), 124
  bytes each (the HUNT body without hunter ID and `sent`, which are filled in
  when sending), plus the next `seq` (u32) and the ring's head and count:
  about 1 KB. Check the `_Static_assert` against `RF_SAVE_DATA_BYTES` (4216)
  first; if there's no room, 4 records (about 500 bytes) still cover a
  session of hunts between visits to the village, and a full ring drops the
  oldest. Only a linked save records (discord_id non-zero).
- **Quest end:** cleared quests on `RF_HOOK_REWARDS` (the hook Victory
  Spoils uses, `blob/perks-spoils.c`): the rewards are rolled, so the quest
  counts as cleared. Failed and abandoned quests where `blob/quest-end.c`
  watches the quest object's state, and Abandon Quest's menu entry. Read
  there: the quest ID, the quest timer (clear time), the hunter's carts, the
  equipped weapon's class and ID, the large monsters' slain/captured flags and
  sizes (the crown tables `hud.monsterHp`'s crown already uses), the Hunter's
  Pact terms in force (`blob/pact.c`), and the party's names from the hall's
  member list for the hash. The PSP's clock with `sceRtcGetCurrentTick`.
- **Sending:** in `blob/link.c`, after KNOWN: one HUNT at a time, the next
  once HUNT_ACK names it (any status), and again after a few seconds if no
  answer comes. HUNT_ACK goes through the same `LNK1` hand-off from
  `village-ghosts.c`'s receive loop as the other link packets.
- **Shown:** nothing new in game. Maybe later a line in the Link to Discord
  help: "N hunts waiting to send".
- **Checks:** headless on EU and FUC against a local server: clear a quest
  in a hall with two linked instances, back to the village, see two
  HUNT_ACKs and both records corroborated by the party; again with one
  unlinked instance, the linked one's corroborated by the hall; fail one; abandon one; a solo
  village quest reported. `pnpm check:discs --fit` at the end.

## Decided

On 2026-12-09:

- **Names:** shown by default; a player opts out.
- **Played with:** hall time only; the village isn't counted as playing
  together.
- **Hunts with unlinked players** rank when the server saw the hunter in a
  hall with others during the quest; solo hunts never rank.
- **Retention:** nothing is pruned; the data is kept forever.

## Open questions

- **Pact bits:** which bit is which term needs fixing in `pact.c`'s order
  (append-only, as the save's fields are).
