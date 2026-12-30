# Leaderboards for linked hunters

The server and bot side are in `apps/adhoc-server/src/stats.ts`, `hunts.ts` and
`boards.ts`, and `apps/mossie/src/leaderboard.ts`; the game's is
`packages/whetstone/blob/hunt-share.c`. Players share their hunts only if they
turn that on ([Sharing](#sharing)), as the community voted in December 2026.

Builds on [account linking](account-linking.md): once a hunter is linked and
has proven itself on a login, the ad hoc server knows which linked hunter is on
which connection, and which group it's in.

## Two kinds of numbers

**Seen by the server.** Online time, time in Pokke Village and in the
Gathering Halls, sessions, days online, and hunters played with. The server
works these out for itself, so they can't be made up by a player (short of
leaving a PPSSPP connected, which is what online time is).

**Reported by the game**, for hunters who share them. Each hunt's quest, result,
time, weapon, monsters, damage and the rest of what its Hunt Statistics page
counts. The server can't read what happens in a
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
hunts(hunter, log, seq, ..., corroborated)                          the game's records
board_hidden(discord_id, at)                                   names hidden (a row only while hidden)
```

No MACs, addresses, group names or chat, and nothing of who else was in a
hall: per-day sums by the random hunter ID, and the hall-with-others spans,
one row per stretch in a hall with company, so a few a session. A shared hunt
has the time it ended. Unlinking a hunter deletes its rows; a hunter
relinked (a new ID for the same save, or moved to another account) keeps its
numbers under the new ID.

Nothing is pruned: the data is kept for as long as the hunter stays linked,
so all time is exact. Backups of the database keep an unlinked hunter's rows for
up to 30 days more ([docs](adhoc-recovery.md#whats-backed-up)).

## Hunt records

### Sharing

**Share Hunt Stats**, a row under Online in the game's Whetstone window
([its docs](../packages/whetstone/docs/hunt-stats.md#sharing-hunts)), is off
until the player turns it on, in each save. Only a hunter linked to Discord can.
Only hunts finished while it's on are sent, never earlier ones.

The server's private log is apart from this: for 30 days it has how every hunter's Gathering Hall
quests went ([what](../apps/adhoc-server/README.md#a-hunters-quests)), sharing or not, and
`/unlink` doesn't delete that. None of it reaches the leaderboards.

Turning it off stops it, and what was sent stays. `/unlink` deletes the hunter's
hunts from the server, and its game turns sharing off the next time it's online.
Linking turns it off too, to the same account or another, and the window that
says so points to the row.

### When the game sends them

The game keeps a record of every hunt in its save (the last 64) and in a file
([layout](../packages/whetstone/docs/hunt-stats.md#the-file)). Once Online is on
in the village and the server has answered its HELLO with KNOWN (so this login
is proven), it sends those not shared yet, the oldest first, one at a time, the
next once HUNT_ACK names the last. In a hall the ghosts' socket is closed, so
records wait for the village, and a quest played offline is sent the next time
the hunter is online. Each party member's game reports its own hunter's quest.

### HUNT (game → server), type 9

Little endian, after link.ts's 8-byte header (`LNK1`, type, 0 0 0); 196 bytes in
all, or 164 from releases that send no extra. A longer one is read too, as a HUNT
only grows at its end. The offsets are after the header:

| At  | Field  | Size | What                                                                                        |
| --- | ------ | ---- | ------------------------------------------------------------------------------------------- |
| 0   | hunter | 16   | the hunter ID the save holds                                                                |
| 16  | sent   | u32  | when this was sent, by the console's clock, which the record's end is by                    |
| 20  | disc   | 4    | `EU`, `US`, `JP` or `FUC`, 0 after                                                          |
| 24  | log    | u32  | the hunter's file's ID, whose numbers the record's is one of                                |
| 28  | record | 128  | the hunt [as the file has it](../packages/whetstone/docs/hunt-stats.md#the-file), unchanged |
| 156 | extra  | 32   | [more of the hunt](../packages/whetstone/docs/hunt-stats.md#more-of-a-hunt), unchanged      |

The server places the quest's end by its own clock: `sent − ended` seconds
before the packet came. A PSP's clock may be wrong, but it's wrong the same
way twice. One that went back meanwhile (summer time's end) by up to a day puts
the end at the packet's arrival, or, when that would overlap another of the
hunter's hunts, before that one: several sent together line up back to back.

The `hunts` table has a column for most of it; `monsters` and `counts` (the 30
counters, by `COUNTERS`' names in `hunts.ts`) are JSON, which SQLite reads:
`counts ->> 'crits'`. Its `flags` have the
hunt's Hunter's Pacts: the cards offered, those taken, those that held and whether one ran the clock out
([the bits](../packages/whetstone/docs/hunt-stats.md#pacts-in-a-record)), 0 from releases
to 2026.12.29. The records hold no crown sizes: the game doesn't keep those yet.

**The extra** goes in `hunts.extra` as JSON (`HuntExtra` in `hunts.ts`): the
Hunter Rank and village stars, skills, armor, perks owned and defense, each
listed monster's health left and elites (`foes`, beside `monsters`), and what
caused the first faints. It's NULL when none was sent or it was all 0. The
server doesn't check its tag. One with a rank or stars over 9, or a faint cause that isn't 0, a monster's or one of `RF_FAINT_*`
is dropped and logged, and the hunt is kept without it. An older database gets
the column as the server opens it.

`monsters` also lists the large monsters that weren't beaten, `slain` and
`captured` both 0, whatever the result: every one on the quest, whether or not
the hunter met it, and a goal that never came, whose `left` is 31. On a cleared quest, one driven off has both 0 too:
its `left` in `foes` is 1. `foes`' elites are those on
the quest, met or not; both flags are also false where the disc couldn't tell. Without the extra (a hunt sent with 20 newer ones waiting has
none) the two can't be told apart.

**A save gone back on.** Its next hunts have the numbers of those that came
after it. A record with a kept one's number but another end or quest takes its
place, as in the game's own file. Numbers are told apart by `log`, so a new
hunter with the old one's name, which gets the old one's rows as it's linked,
adds to them rather than taking their places.

### HUNT_ACK (server → game), type 10

`seq` u32, `status` u8 (0 kept, 1 already had it, 2 refused), 0 0 0. The game
drops the record in every case. A refused record is one the server will never
take, so keeping it would only block the queue.

No answer at all, and the game keeps the record to send later:

- a packet shorter than a HUNT;
- a login that hasn't proven a hunter (no KNOWN yet this session);
- a record naming a hunter other than the one this login proved.

### Checks

A record is refused if it doesn't hang together (`implausible`): number 0, an
unknown result, a clock that couldn't be read, sent more than a day before it
ended or a year after, a quest that took no time, no such weapon class or disc,
no hunters or more than 6, over 255 large monsters, more of them listed than
counted, or fewer when the list had room for the rest. It's also refused past 300 records of that
hunter on one day. The log says why.

One that overlaps another of the hunter's quests by more than 2 minutes, or by
more than half the shorter of the two, whichever is less, is kept but never
ranks (`corroborated` is -1). One hunter can't be in two quests at once, but
village quests can be fast-forwarded, so by the game's time they may look it.
Two minutes allows for reading two clocks, and the half keeps that allowance
from letting two short quests at the same time through, the same record sent
under two numbers among them.

### Corroborated

A kept record counts on the hunts and monsters leaderboards only once it's
**corroborated**, one of two ways. `hunts.corroborated` says which, so
odd patterns can be looked into later: 0 reported, 1 by the party, 2 by the
hall.

1. **By the party:** another linked hunter sent a record with the same quest,
   number of hunters and result, ending within 3 minutes of it, and the server saw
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
cleared hunts): it has the quest, time, party size, weapon and monsters, and
how it was backed up.

## Names: who shows

Shown by default: every linked account's hunter names and Discord account
show on the leaderboards, and anyone can look up its `/stats`. A player hides
theirs with a button under their own `/stats` ("Hide my name on
leaderboards"; "Show my name on leaderboards" undoes it), which puts a row in
`board_hidden` for their Discord account, on the server, where the names are.
Hunts are there only for hunters who share them.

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

## Decided

On 2026-12-09:

- **Names:** shown by default; a player opts out.
- **Played with:** hall time only; the village isn't counted as playing
  together.
- **Hunts with unlinked players** rank when the server saw the hunter in a
  hall with others during the quest; solo hunts never rank.
- **Hunts** are shared only by players who turn that on (the community's vote,
  December 2026).
- **Retention:** nothing is pruned; the data is kept forever.
