# Joining the village online

How [village ghosts](village-ghosts.md) get into their group (`blob/village-ghosts.c`),
and the setting that has them do it by themselves.

## Joining

About 2 seconds, and 1 back from a hall or a village quest; it was 3.6, and 6.9
back from a hall. `hunt party village-join` times it on a local server.

1. **Bring-up.** The game's own net code starts the libraries. PPSSPP logs in
   to the server on a thread of its own meanwhile, and a scan or a join
   stops the game until that's done, so the blob gives it 6 frames
   (`NET_LOGIN`, `LOGIN_WAIT`). On a login [kept from the last place](#one-login)
   there's nothing to wait for.
2. **Scan**, for the beacon, which only Whetstone's server lists
   (`sceNetAdhocctlScan`, with an adhocctl handler of the blob's own that hears
   its end: PPSSPP leaves the scanning state only with that event, a second in,
   and refuses a join before it as busy; up to 20 seconds). Without the beacon
   nothing is joined, and the row says REFUSED, or LAN on a [local server](online-play.md#lan-play).
3. **Join**, from `POKKE`'s entry in the scan (`join_direct`,
   `sceNetAdhocctlJoin`, 0.53 s). The game doesn't import that call, so the
   disc adds it (`ADHOC_JOIN`, `src/patches/more-imports.ts`). The game's net
   code stays in its connect phase without being stepped, since its step opens
   the system's connect dialog; its handler hears the connect all the same,
   which is what its way down goes by.

The entry is good for one join. The server's answer in the session it joined
(`GHA2`, which only Whetstone's sends) makes it good for the next, so coming up
again by itself (back from a hall or a village quest) skips the scan. A join that
fails or takes 5 seconds, a server that never answered or has gone silent, or the
player setting the row (PPSSPP's server can be changed while the game runs) has
the next try scan, for the beacon too.

**The dialog** is still there for when there's no entry to join from: the
scan didn't list `POKKE`, a join from it just failed, or the call couldn't
be added. It takes 2.3 s, as it opens, scans again, joins and closes. It's
JOIN_ADHOC when the scan listed `POKKE`, else CONNECT_ADHOC, which looks for the
group first and makes it. PPSSPP's JOIN_ADHOC rescans until the group is listed,
and doesn't end without the player if it never is, so the server lists `POKKE`
with nobody in it too; one that fails, or that the player cancels past 20
seconds, goes down and up again to connect. Only the dialog needs the system's
volatile memory, and only it can hold up a save's dialog ([Online
play](multiplayer.md#online-play)).

**One socket.** PPSSPP's relay mode connects a new PDP socket there and then,
and the game stops for a round trip, or up to 5 seconds if the server doesn't
answer. After a scan, which has shown the server is up and Whetstone's, it's opened as
the join starts, before the others appear; with no scan, once the hunter is in
the group. So a server that's down doesn't stop the game at each retry. The
online features' [shared socket](online-hall.md#the-features-shared-socket) is
this one in the village, not a second.

**After a hall** the net waits for the game's own to be down for 5 frames
(`AFTER_DOWN`), or 4 seconds at most (`AFTER_HALL`), where it always waited the 4.

## One login

The village, the list of Online Gathering Halls and each hall bring the net up
from nothing and take it all down again, and PPSSPP logs out of the server and in
again each time. From the village to the list, a hall, its quests and back is now
one login (`blob/net-keep.c`); it was a login for each of them but the quests.

The net code still goes through all its steps, and leaves its group, its handler
and its sockets behind in each place. Only its calls that end the libraries
(`sceNetAdhocctlTerm`, `sceNetAdhocTerm`, `sceNetTerm`) and start them again
(`sceNetInit`, `sceNetAdhocInit`, `sceNetAdhocctlInit`) are answered without
being made. All six have to be: any of them ends PPSSPP's login. The next bring-up
waits for the last group to be left (`sceNetAdhocctlGetState`, about 4 frames), as
PPSSPP refuses a scan or a join before that.

A login is kept when the net left its group with no error, and had got
through to Whetstone's server, or into a hall on a [LAN](online-play.md#lan-play). It ends, all the way down:

- with Online off, as soon as no hall is in the way;
- on a village quest;
- 20 seconds after the last net went down, if no other came up (`HOLD`);
- after 40 nets (`MOST`): PPSSPP remembers everyone met on a login, 256 at
  most, and then hears of nobody new;
- when the village's Online takes the net down by itself: a failure, a silent
  server, or the player;
- when a save is loaded.

A login lost while it's kept is one PPSSPP makes again by itself with the next
scan or join. `hunt party one-login` and `one-login-quest` count the logins on a
local server, and the sockets left open.

## Auto-connect

`online.autoConnect` (off; START → Whetstone → Auto-connect, on the Online tab,
kept in the save) turns Online on by itself, once each time a save is loaded, the
first time the hunter is in the village with no quest taken. Setting it ON does
so at once. The Online row has the last word: turned OFF, it stays off until the
game is closed, even through "Exit game" at the bed and another load
(`RF_KEPT_OFFLINE`, `blob/rf.h`), and Auto-connect set OFF leaves Online as it
is. On another server it's refused once, as when the player turns Online on, and
isn't tried again until the next load.

"Exit game" with Online on leaves the net up at the title. The next load takes
it down before anything brings it up again; before, it stayed up with the row OFF.

It's off by default because PPSSPP doesn't fast-forward while connected.
