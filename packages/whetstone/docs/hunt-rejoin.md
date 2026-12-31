# Joining a hunt that's under way

Design note, and a testing option (not a setting): `huntRejoin`
(`src/patches/hunt-rejoin.ts`, `blob/hunt-rejoin.c`), also in `RunOptions`. It
puts back together a party that a lost connection split in the middle of its
quest. Joining from outside the quest, after the game was closed or as someone
new, builds on the same code and isn't built: [below](#from-outside-the-quest).

## What the game does

Addresses are EU's.

- Each game keeps a session with its party (`0x09A1D5D0`): who they are, and a
  connection to each. A hunter whose connection breaks, or who is silent for too
  long ([online-play.md](online-play.md#a-hunter-whose-connection-goes-quiet)),
  is dropped, and nothing brings them back. Everyone also tells the others whom
  they've dropped, and those drop them too.
- A dropped hunter's quest goes on as well, alone. So one party becomes two,
  each in its own copy of the quest, with its own monsters.
- Neither copy forgets the other: the session keeps every hunter's MAC and place,
  and their record keeps their gear. The quest itself is loaded on both sides.
- The Gathering Hall already makes a hunter's unit in the middle of play, for
  one who walks in. Those routines are the EBOOT's, so a quest can call them.

## What it does

Every game of a split party broadcasts a small packet (`HRJ1`, on the features'
shared socket) twice a second: the hunt, whom it has, whom it hears, how far it has got, and
its quest clock. A whole party sends none, but for `LEFT` (10 of them) from each as their quest ends or they leave it.
One that lost a hunter while the quest loaded sends them too, as that hunter may be on the quest alone, but shows nothing of them:
most have quit.

| Stage     | Until                                                                                |
| --------- | ------------------------------------------------------------------------------------ |
| `APART`   | everyone hears everyone, for a second. One whose login is lost signs in again here   |
| `LINKING` | the connections to those lost are up, made by the game's own code                    |
| `LOADING` | their gear and motions are loaded and their units made, hidden                       |
| `READY`   | everyone else is ready too                                                           |
| `BACK`    | 12 seconds are up. They're in the party, and the two copies' differences are settled |

- Up to `READY` nothing the game itself goes by has changed, so a try that fails
  (30 seconds at most) leaves both halves hunting, and is made again 10 seconds later.
- What the copies of the quest differ in is put together: [below](#two-copies-of-one-quest).
- In `BACK`, an old packet that calls a hunter gone is not believed.

### Two copies of one quest

What a quest counts goes one way only, so everyone takes what's furthest on in
any copy, whoever did it. All that's lost is the damage one half did to a monster
that lives in both. It doesn't matter who hears what first, or twice:
the game's messages of a faint and of a count say "one more", so those are taken from another copy only
once both have held for 3 seconds. From `READY` on, each game says
what its copy came to (`HRJ2`, twice a second), and the others hand it to the
game's own reading of quest messages (`0x088702F0`).

| What                                 | Together                                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Clock                                | The lowest. It must never go up: pacts, elites and others take that for a new quest                           |
| A large monster slain in one copy    | It falls in the others                                                                                        |
| One captured in one copy             | It's captured in the others, once it has lain down there. If its body is gone by then, it falls there instead |
| One alive in all                     | As in the half that goes on: more hunters, or else the hunter who comes first                                 |
| Monsters that come one after another | The copy that's further on runs the next, once the others get to it                                           |
| Faints, and the reward they cost     | The most in any copy, not all together: a quest is never failed by meeting again                              |
| Goals, and what's left of a count    | Met if met in any, and the fewest left                                                                        |
| Deliveries                           | Each hunter's own, said again                                                                                 |
| Supply box                           | A stack taken in any copy is gone. Supplies that came in one have come                                        |
| Small monsters                       | Each game has its own of these anyway                                                                         |
| Broken parts                         | The monster's, as in the copy it's taken from                                                                 |

- A quest that's over in one half (cleared, failed or left) isn't gone back to.
- An endless hunt isn't put together: each half may be at another monster, with a clock of its own.
- A small monsters' count is the furthest half's, not both halves' together.
- Elites, Soullink and hunt statistics see a kill or a faint that's taken in as any other of the
  party's. Pacts whose own rounds went apart aren't put together.

A lost login: PPSSPP signs in again only when it's asked to join a group, and
the system's network dialog can't open in a quest. The disc joins the hall's
group without the dialog, as [the hall](hall-entry.md) does, once every link is gone. The first try is
after 5 seconds of hearing nobody, and the wait doubles up to a minute, as
the game may stand still while PPSSPP tries. Only where Whetstone's server has answered in this quest.
It goes on until the network lists somebody and packets come in, as the quest ends, and on the way to the hall.

Each try first ends and starts ad hoc (`sceNetAdhocTerm`, `sceNetAdhocInit`). PPSSPP needs it:

- A join that can't reach the server leaves it busy, and it refuses every other until then.
- After 15 seconds without its relay it gives the relay up: signed in, but with no packet either way.
  So a login that's there with nothing coming in is started again too, after 20 seconds.

That closes every socket, and the game takes a missing one for the end of its network. So
they're opened again at once, each under its old number. Once signed in, the other features take the
shared socket for a new one (`rf_net_opened`), as the server knows nothing of the new login.

The relay can also go without the login. PPSSPP then has a send wait until the relay is back, and the
game, which waits for its own, stands still, for good after those 15 seconds. The disc has the game not wait
(`SEND` in `src/patches/hunt-rejoin.ts`). Discs without the option still stand still.

## Testing it

    pnpm --filter whetstone hunt party hunt-rejoin --seed 1

It builds the disc with the option by itself (`HUNT_TESTING=huntRejoin` does so for
any other hunt). Three hunters, and two rounds a run. Seeds 1 and 2 have a guest's
or the host's network go quiet; 3 and 4 break it for 20 seconds, with the login: nothing connects meanwhile (`ports.c`).
Seeds 5 and 6 do that to the relay alone, and the login stays.
It checks that the party did split, that everyone sees everyone move
afterwards, that one game runs each large monster and all agree where it is and
how much health it has, that the clocks agree, that nobody is asked for pacts again, and that they all get home. The game's
silence is cut from a minute to 8 seconds for it.

    pnpm --filter whetstone hunt party hunt-rejoin-apart --seed 1

has each half go its own way: a monster that isn't the quest's is slain or captured in
one, someone faints in the other, and both take supplies. Seeds 1 to 4 are slain and captured by the
lost hunter, then by the others; 5 and 6 are 1 and 2 with the carcass gone before they meet.

    pnpm --filter whetstone hunt party hunt-rejoin-shown --seed 1

takes a picture of every game at each step and checks what it's told ([below](#whats-shown)); then a
hunter abandons the quest, who must show as nothing. `hunt-rejoin-shown-two` is a party of two.

## Before players can have it

1. **Pacts' own rounds**, where one was offered or settled in one half only.
2. **Other discs in the party.** One without this never answers, so nobody is
   brought back. Once it's on for everyone, the packet needs a version.
3. **Monsters that come one after another**, with one half a monster ahead: no test has it yet.
4. **Real networks and a PSP.** Seen only headless so far. How long the game stands still
   as PPSSPP signs in to a server it can't reach needs a look on a phone.

5. **A full hall.** Someone may walk into the place of a lost hunter, whose disc then makes five in the hall.
   The game counts those in the group as it enters, so the place would have to be held there.

6. **Room.** Its code is 17 KB, which didn't fit when it was written, so the testing disc leaves the Item List
   out for it. There's room for both since (`docs/code-loader.md`, "Room").

The server's part is done (`apps/adhoc-server`, `src/hub/groups.ts`): a hunter lost in the middle of
a quest is on it still if they're back in the hall within 5 minutes, and the quest log says
they were lost and are back.

## What's shown

`blob/hunt-rejoin-hud.c`. The hunt never stops, nobody is asked anything, and a lost
hunter is always let back in.

| When                        | The party sees                                                                                             | The lost hunter sees                                                                 |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Silent for 3 seconds        | Their name plate dims, with an hourglass and, for their health, how long the game still waits (60 seconds) |                                                                                      |
| 5 to 6 seconds              | "Bobby lost connection", for 5 seconds, or "Bobby, Carla lost connection"                                  | "You lost connection", "Reconnecting"; after 8 seconds only a strip, until it's over |
| The game has dropped them   | Their plate stays under the others', with the hourglass alone, for the 5 minutes the server keeps them     | "Rejoining the party" once their network is back                                     |
| Back                        | "Bobby is back"                                                                                            | "You're back with the party"                                                         |
| They end or leave the quest | Nothing: their game says so (`LEFT`), and nobody waits for them                                            |                                                                                      |

- **Whose connection it is**: the one who hears nothing at all, not even the server, whose answers
  come every second (Signal bars). So with two hunters it's told right too. Without a server nobody's is.
- The plate of one who was dropped is the game's own routine (`0x08841AB4`), given their unit, which
  the game only puts away.
- Back in reach with nobody of the party there for a minute (their hunt is over): the strip goes.

## From outside the quest

A hunter whose game closed has no quest to put back together. The way in is to
give them one: they leave on the same quest alone, already split from the party,
and `hunt-rejoin.c` does the rest.

1. The server keeps each hunt under way: its hall, its quest, and the MACs of the party in
   order. It has most of that for the quest log (`quest-log.ts`). Games say it
   as they leave.
2. A hunter who signs in and is on that list is offered it in the hall:
   "Return to your hunt". The server answers with the party.
3. Their game sets the quest up as it does for one who posts it, but with that party,
   order and own place, and with everyone else `GONE` from the start
   (`0x088A9914` sets up the session). The connects then have nobody to wait for.
4. In the quest they are in `APART`, with the same hunt key as the others, and
   the merge above brings them in. The others' records are empty, as they never met in this
   session, so each game has to send its hunter's (`HRJ1` needs a second packet
   for the record, about as the hall sends it).

Someone new takes the same way into a free place. The party's games then need the
new MAC in their session, a higher count, and the newcomer's record, and the hunt
key, which is made of the party's MACs, has to be the server's instead. That's
the last step, as it's also the one that needs rules: who may join, until when,
and what they're paid.
