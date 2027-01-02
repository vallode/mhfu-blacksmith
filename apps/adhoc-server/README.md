# adhoc-server

Whetstone's ad hoc server: the PRO ad hoc server and the aemu_postoffice relay
that PPSSPP talks to for ad hoc play, as one Node process. Any PPSSPP from 1.20
on reaches it with relay mode on, so players need no special build. It carries
Whetstone's online play: village ghosts and the Online Gathering Hall; [Online play](../../packages/whetstone/docs/online-play.md)
is the short version.

| Port           | Stream                                                                                                                                        |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| TCP 27312      | PRO ad hoc control: log in, join a group, hear who's in it                                                                                    |
| TCP 27313      | aemu_postoffice relay: one connection per PDP socket, PTP listener or PTP link                                                                |
| TCP 27314      | `GET /status`: how many hunters are online, where, on what quests, and their average ping, for anyone                                         |
| 127.0.0.1:8888 | `GET /`: the live dashboard; `/stats`: its counters as JSON; `/log`, `/latency`, `/days`, `/hunter`: [the records](#the-records) (local only) |

The protocols are the stock servers' byte for byte (`src/protocol.ts`), so it
can stand in for them. On top:

- **Groups per game.** A group belongs to its game, as on a stock PRO server;
  MHFU's EU, US and JP product codes (FUC uses the JP one) are one game, so
  their players meet. Whetstone's online discs log in as `WHST` and a version
  (`WHST00002`), each a game of its own, except that `CROSSLINKS` makes
  version 2 one game with version 1 (`WHST00001`).
- **The beacon.** A scan by a `WHST` disc ends with the group `WHTSTN01`
  (`BEACON`), which nobody can join: Whetstone's village ghosts and Online
  Gathering Hall go online only where a scan lists it, so only here.
- **The village, always listed.** A scan by a `WHST` disc lists the village
  group `POKKE` with nobody in it too, with the BSSID it would have. A disc
  that sees it listed joins it with PPSSPP's JOIN_ADHOC dialog, which rescans
  until the group is listed and never closes by itself: when the last hunter
  left between the disc's scan and the dialog's, it stayed on "An internal
  error has occurred" until the player pressed Back. Joining makes the group.
- **The hall roster** (`src/hall.ts`). To a version 2 disc a scan also lists
  all 24 halls, two entries a hunter (the name in the group name, the hall,
  place and quest state in the BSSID; whole halls, 64 hunters at most) and a
  `WHSTHALL` header (the halls in use and how many hunters are listed), and how
  many are in each hall when some were left out; all read
  from the hall's packets the relay passes on; a name may also come from
  Whetstone's village packets, before the hunter's first in the hall. In a hall, such a disc is told of
  the beacon as a peer, so a hunter alone still sends their packets here;
  the beacon drops them. Before all the other groups, so the first a full
  buffer loses, it lists what each party out is on and for how long: the quest's ID is in the PACTs (`src/pacts.ts`) its discs
  send, its name from `data/` (`src/labels.ts`) or the event quest's own file
  (`src/quest-names.ts`), which the home server tells the linked ones, and it
  stays within 160 entries, the counts aside. The names from `data/` are the build's:
  a change there alone doesn't deploy the server, so it shows from its next
  deploy on.
  A disc in a hall can't scan, so it asks for the same entries with
  `ROSTER_ASK` on port 20109, answered with `ROSTER` in a hall only, at most two a second.
- **The languages of a hall** (`src/languages.ts`). A disc in a hall tells the
  hall which languages its player speaks, as bits, on port 20109. The server
  keeps them on the login and tells the linked ones, and lists each hall's
  most spoken eight in an entry of the roster, sent before all the rest: a disc
  from before them takes it for another group, and a full buffer loses it first.
  In a hall a disc says in its `ROSTER_ASK` whether it takes them. The server
  doesn't know which bit is which language: the list is the disc's.
- **The hub.** Everyone in the village group `POKKE` is told of one more
  peer, which no player is: MAC `02:57:48:53:54:00`, nickname `Pokke`,
  IP 10.255.255.254 (no login is given it). It is told of it first on joining
  and never told it left. A `GHS2` or `GHI2` ghost packet sent to the hub, on any port, goes to
  everyone else in the group with that port open, as a broadcast to
  `ff:ff:ff:ff:ff:ff` does; so a newer disc uploads each packet once, where
  PPSSPP sends a broadcast as a copy per peer. A released disc's broadcast
  sends the hub a copy too, which is dropped (the others got theirs), as is
  anything else sent to it. The
  hub is not a user in `/stats` or `/status`, can't be logged in as, and a
  PTP connect to it fails at once.
- **Quiet joins.** PPSSPP's chat says "<name> Joined" for every peer it's told
  of, so a `WHST00002` disc joining `POKKE` is told of the hub ("Pokke Joined") and the beacon ("Guild Joined")
  but not of who is already there; they're told of it, and it of whoever comes
  later. Nor is it told again of a linked server's players when the link
  comes back, those who came while it was down included. The disc sends only to the hub and the beacon there, and PPSSPP's
  relay mode takes datagrams from a peer it wasn't told of. `WHST00001` discs may
  send to each peer, and in a hall the game needs its peers, so both are told
  of everyone.
- **Alive.** Every 4th `GHS2` state a relay socket sends to the hub (the
  first at once) is answered from the hub, on the port it went to, with the
  4 bytes `GHA2` (`ALIVE_PACKET`): counted in states, so it keeps pace with
  the disc at any emulation speed. A disc that has had one and then has
  none for 8 s takes its session for lost and joins again (in the
  village with no quest taken). A control connection is dropped after 3
  minutes with nothing from it (1 minute in a Gathering Hall's group, 90
  seconds while it's out on a quest, as discs keep a silent hunter in the
  party for 60 (`net-patience.ts`); 10
  seconds, with its relay sockets silent too, for the first minute after its
  party goes out on a quest, or until one of its games has sent its hunter's
  place for 3 seconds on end if that's sooner, which is the quest begun, as the others' games wait on the loading screen
  for a hunter who's gone until the server says so),
  counting only what comes in. The kernel's keepalive (`KEEP_ALIVE`) waits
  4 minutes, past them all. A dead relay socket whose player is still logged
  in has no limit in the hub: the keepalive ends it, or TCP's own retries if
  something was being sent to it.
  PPSSPP pings every 2 s even with the game
  paused, but Android freezes the app soon after it leaves the screen; a
  frozen player's ghost goes from the others' villages after 4 s without
  states all the same. A login on a MAC whose older login has said nothing
  for 10 s takes its place (the same PPSSPP back); a live one is still a
  shared MAC, which goes back to the older login when the newer one ends: the ended
  one's relay sockets go with it, or, with both players at one address, once
  silent for 3 minutes. A PDP relay socket whose player isn't logged in by the init
  limit (5 s) is held, its datagrams let go, until it has said nothing for
  3 minutes: PPSSPP opens another as soon as one is dropped, each a
  stutter in the game. A relay socket left open after its player's login is
  gone (a network lost without a word) goes after the same 3 minutes of
  silence. A player may have 8 held (the newest taking the
  oldest's place), an address 64 and the server 1000; past those, and for
  PTP, it's dropped as before. A held one is replaced by one opened again
  from the same address on the same port.
- **Lost in the middle of a quest.** A hunter whose login ends out on a quest, past its
  loading, may be back: a disc joins its hall's group again by itself
  ([Whetstone's side](../../packages/whetstone/docs/hunt-rejoin.md)). For 5
  minutes (`AWAY_MS`; `src/hub/groups.ts`) each server keeps what it knew of
  their quest by their MAC and name, and in the same hall they're on it again once their disc says it's out on it: their party, its
  minutes and the quest's longer idle limit. In another group, out on another quest, or later, it's
  over. The hall's Soullink is kept for them too, and its round of pacts for as long as any is
  (2 minutes from its vote's end: their disc keeps the pacts it took), but an open vote goes on without them.
  Where their disc gets them back into the quest (it says so on one, `HRJ0`, every few seconds), the hall holds their
  place for those 5 minutes, or until it says their quest is over: they're still in its list, and one who comes in as the hall is full with them is told of
  them as a peer, so their game counts four others and says it's full. With room left nobody is told, as a game waits to hear from each peer.
- **Ghost versions.** Released discs send 56-byte `GHS1` ghost packets, a
  copy per peer; newer ones send `GHS2` state (24 bytes) and `GHI2` identity
  (96 bytes: name and equipment) to the hub (`src/ghost.ts` has the
  layouts). Each relay socket's version is what it last sent, and the server
  translates for it: a v1 player is given `GHS1` built from a v2 state and
  that sender's last name; a v2 player is given `GHS2` and, made from the
  name, a `GHI2` with no equipment. A socket that has sent nothing yet gets
  states as they were sent, and no identities: a released disc stops reading
  at a packet of another size, so only a socket that has sent v2 gets a
  `GHI2`. Identities go to each player when they change, the first time, and
  otherwise at most every 2 s, with or without interest; a player that hasn't
  had a sender's yet gets the last one with that sender's next state.
- **Interest** (`INTEREST_NEAREST`, off by default). Each player gets every
  village ghost packet of their nearest N peers in the same place, and one
  every `INTEREST_FAR_MS` (500 ms) from the rest, or at once when they start,
  stop or change place. `INTEREST_MAX` (off by default) caps it for big
  crowds: past the nearest that many in the same place, a player gets
  nothing at all from them (nor their identity), until they come nearer or
  change place or leave the village, which still goes through so the player
  forgets them. Set alone, the nearest `INTEREST_MAX` get every packet. It
  reads Whetstone's ghost packets, either version, and nothing else. It cuts
  what each player downloads, not what they upload; the hub cuts uploads.
- **Away.** A player whose own last ghost state says they're out of the
  village (on a quest) draws no ghosts, so, always on, they get a peer's state
  only when the peer changes place, leaves the village or goes offline, and otherwise one
  every 3 s, enough for the disc to keep counting the peer online (it counts
  one for 10 s after its last state); no identities. Back in the village,
  their first state turns everything on again, and each peer's next state
  comes with its current identity.
- **Status.** `GET /status` is counts, quests and an average, with no names or addresses:
  `{"hunters":4,"village":1,"halls":[{"hall":1,"hunters":2,"out":[{"hunters":2,"minutes":8,"quest":"…","monster":26,"stars":8,"rank":2,"limit":50}],"languages":[1,2]}],"training":1,"pingMs":42,"hours":[…]}`.
  A hall's `out` is its parties on a quest, longest out first, with what the
  server knows of the quest: none of it for one it can't name, and no `rank`
  for the server's own event quests. `rank` is 1 low, 2 high, 3 G, and
  `lastRank` that of the last quest anyone still in the hall came back from.
  `languages` is what its hunters speak, by the disc's numbers for them, the most
  spoken first and up to eight; it isn't there when nobody has said.
  `hours` is the most hunters on in each of the last 24 clock hours, the
  current one last; it isn't there when the server keeps no records.
  `training` is the Pokke Training School's Group Training, the game's own
  groups `MHP2A000` to `MHP2A023`, which are only counted: nothing the server
  does in a hall goes on there. `hunters` is everyone logged in, so also those in
  none of the three. `pingMs` is the average ping of every linked server's
  hunters, each to their own server. It's read about once a minute, so it can lag
  the counts, and it's left out while fewer than three are online or could be
  measured, as it would be about those few's own connections. The Discord bot
  shows it ([`apps/mossie`](../mossie/README.md)), and Whetstone's site passes
  most of it on over HTTPS at `/online.json`
  ([`online.ts`](../whetstone/cloudflare/online.ts)), for its page and for widgets.
- **Batching.** A connection that was sent nothing for `FLUSH_MS` (3 ms) gets what
  comes at once; what follows within that time goes out in one write.
- **Errors.** A throw while the server handles a connection's bytes, its
  close, the idle sweep, a timer or a bot's API call (a bug, a SQLite write
  that fails) would end the process and every player's session with it. It's
  caught instead: logged with its stack (`error from <kind> <MAC>: ...`,
  `http <path>: error: ...`), counted in `/stats` as `totals.errors`, and only
  the connection it came from is dropped (an HTTP request gets a 500); everyone
  else goes on.
- **Linking** (with `LINK_SECRET`). Players link their hunters to Discord
  accounts: the bot asks for eight buttons and the player presses them in game
  (`src/link.ts`; the game's side is [Linking to
  Discord](../../packages/whetstone/docs/multiplayer.md#linking-to-discord)).
  The game's packets go to the beacon's MAC, which joining the village's
  group announces as a peer, and are answered from it, never relayed. Links
  are kept in SQLite (`src/store.ts`, `LINK_DB`, by default
  `$STATE_DIRECTORY/links.db`): a random ID and key, the Discord account and
  name, the save name, and the day last seen; no MACs or addresses. A
  linked game proves it holds its key each time it goes online, saying HELLO
  every 10 s until it hears KNOWN or FORGET; each HELLO gets a new
  challenge, and a proof for an older one, or one the server never sent
  (a restart lost it), gets no answer, so the next HELLO tries again. When two
  logins on one MAC prove different hunters, both hear that their PPSSPPs
  share a MAC. Each is only ever its own login's hunter, told apart by the
  address its relay socket comes from; with both at one address there's no
  telling, and it's the newer login's. In PPSSPP's network chat, a proven hunter's messages carry
  their Discord name in brackets (`[<discord>] <message>`, since PPSSPP cuts
  the chat nickname to 8 bytes). A game sends its entered buttons again every 2 s until it's
  answered: the same player entering a sequence that linked it, while the
  sequence's 10 minutes last and the link stands, is sent the same LINKED
  again, and the same wrong sequence again within `RESENT_MS` (15 s) the same
  WRONG, at no cost of a try.
- **Linking API**, for the bot, on the status port: `POST /link`
  (`{discordId, discordName, token}` → `{buttons, expiresAt}`), `POST
/unlink` and `POST /hunters`, each signed with `LINK_SECRET`
  (`X-Link-Signature: t=<seconds>,v1=<HMAC-SHA256 of "t\nMETHOD\npath\nbody">`,
  60 s of skew, and each `/link` signature answered once; `src/api.ts`). With `DISCORD_APPLICATION_ID`, a link edits
  the bot's reply in Discord through the interaction's token.
- **Live roles API** (`src/live.ts`), signed the same way, for the bot's
  roles: `POST /linked` (every account with a linked hunter and when it
  first linked), `POST /online` (linked accounts online now and where: Pokke
  Village, hall numbers), and `POST /presence` (`{discordId, on?}`, an
  account turning its live roles on or off). `/online` leaves out accounts
  that turned them off, a choice kept in the links file's `presence_off`
  table and dropped with the account's last hunter.
- **Ping** (`src/ping.ts`), signed the same way, for the bot's `/ping`:
  `POST /ping` (`{discordId}`) answers with each of the account's linked
  hunters online now, where it is, and its round trip to the server: the
  kernel's smoothed RTT on its busiest connection (control or relay), how
  much that varies, the lowest of any lately (`minrtt`) and the share of
  segments sent again. The lowest is the one the bot shows as the ping, and the one the
  dashboard and `/latency` go by: the smoothed RTT also counts how long the player's
  system holds its acknowledgements back, often 40 ms, which no packet of the game's waits
  for. They come from `ss -ti` on the control and relay
  ports, as neither PPSSPP nor the protocol answers anything the server
  could time. Without `ss` (macOS) a hunter online is listed without them.
  For a hunter on another of the [linked servers](#linked-servers), the home
  asks that server, and lists it without them if there's no answer in 3 s.
- **Hunter marks** (with `LINK_SECRET`; `src/marks.ts`). A Discord account
  earns marks, small icons Whetstone draws on its hunters' name tags in the
  Online Gathering Hall in place of the weapon icon, and in the village
  beside the name. All but Team are the account's
  for good, kept in the links file's `marks` table even when it unlinks every
  hunter. Early Tester goes to every account that links a hunter before
  `EARLY_TESTER_UNTIL` (a date, `2027-01-31`; by default the end of 22
  December 2026, Pacific time, before the holiday beta), as the link is made, so
  linking again later doesn't lose it (accounts linked before marks existed
  get it as the server starts, by when they first linked). Set empty, every
  link gets it. A mark given stays given, so a later date only adds
  accounts and an earlier one takes none away. A playtester who linked later,
  or hasn't yet, gets it by running the bot's `/mark`, which sends
  `playtester` for anyone with the Discord server's Playtester role. Hall Regular goes to
  an account whose linked hunters have spent 12 hours in the halls between
  them (the leaderboards' hall time), on its first ask after that. Team goes
  to the accounts in `TEAM_ACCOUNTS` (Discord IDs, with commas between; a
  reload reads it again), so players can tell the real ones from someone
  using their name; unlike the others it's gone once the account is off the
  list. Bug Hunter goes to whoever reported a bug that was fixed, linked or not,
  when a moderator closes the report as resolved with the bot's `/close` or
  names them with its `/bughunter`; the bot sends `bugHunter`. An account shows the mark it picks with the
  bot's `/mark` (`POST /marks`, signed as the linking API), or none; until it
  picks, Team if it has it, else its lowest. In a hall, a disc asks the beacon every few
  seconds (`MARKS_ASK`, a link packet, from its port 20103, or 20109, or in the village 20100), and is answered
  with the mark of each hunter in the hall who has one, by MAC. In the
  village (`POKKE`) the ask names the MACs whose tags the disc draws, and is
  answered for those in the village; an ask there that names none isn't. At
  most once a second a connection (`MARKS_ASK_GAP_MS`), as each answer looks its
  hunters up.
- **Protected names** (`src/names.ts`). An entry in `TEAM_ACCOUNTS` may be
  `name=id`, as `Vallode=123,Arxx=456` (one account may have several): only
  a hunter proven to be linked to that account may go by the name, and
  anyone else using it shows as "Hunter" to the others, and is told so in
  chat after half a minute. "Server", "Whetstone", "Pokke", "Guild" and "Mossie" are nobody's.
  It covers the PPSSPP nickname, the hunter's name in the village's, quest's and
  hall's packets, and the Discord name tagged onto chat, which people pick
  freely; a line typed to look tagged gets round brackets. Names match
  whole, in any case and with lookalike letters. A login in the hall gives
  its name before it can prove itself, so for six hours after a proof the
  same MAC at the same address keeps its name (not its mark).
- **Event quests** (with `EVENT_QUESTS_DIR`; `src/events.ts`). The plain
  quest files (`.mib`, QuestCipher off) in that folder, the first six by
  name, go to every Whetstone disc that asks, linked or not, and its Event
  Quest board lists them as if downloaded (the disc's `online.eventQuests`).
  The folder is read again every minute, so a week's quests change by
  changing its files; the log says what's handed out when that changes, and
  why a file is skipped. A quest's ID must be in 60000-60999 and not one of
  the game's own downloads (60001-60038), and it must fit a FUComplete
  download slot (0x22B0 bytes); Whetstone's `event-quest` script makes one
  ([docs](../../packages/whetstone/docs/online-hall.md#making-an-event-quest)).
  A file changed in the last few seconds waits for the next reading, as
  it may be half copied: write a quest elsewhere and rename it in. One
  that was handed out goes on being handed out as it was until then, so
  replacing a quest never drops it from the list. A disc
  asks only while it's in the Online Gathering Hall (the game's own online
  state, not the village's), though the hub answers wherever it asks
  from: first for the list (`EVENTS_ASK`, a link packet from its port
  20104, or 20109), then each quest's 1 KB parts (`EVENTS_GET`), at most 40 asks a
  second a player.
- **New release notices** (`src/releases.ts`). The server reads the
  Whetstone site's `releases.json` (each release's version, written by
  `apps/whetstone/build.mjs`) at start and every 10 minutes, from
  `RELEASES_URL` (default `https://whetstone.vallode.com/releases.json`; empty
  turns notices off), and logs the newest when it changes. A failed reading
  keeps the last good one. While a disc's village Online is on, it names
  its version now and then (`RELEASE_ASK`, a link packet from the ghosts' port
  20100); if a newer release is out, the hub answers with the newest version,
  and the disc shows a window in town saying so, once a session for each newer
  version. At most one answer a second a player.
- **Hunter's Pact votes** (`src/pacts.ts`). On an online quest, each disc
  sends PACT from its port 20105 (20109 since 2026.12.20) to the beacon every second until the vote
  is decided; the server waits for the hunters out on the quest, hands them
  one seed, the penalties that fit them all and what the host's cards pay, and sends each voter the
  vote's state when it changes. The host (who took the quest) decides by
  sealing, or after 20 seconds with what they had taken
  ([docs](../../packages/whetstone/docs/pact-online.md)). The log has a `pact` line as a
  vote opens (with whom, and who on the quest it went without), is decided, or
  gives nobody pacts, and why. A round nobody
  has asked about for 2 minutes goes (`Pacts.sweep`, each second).
- **Soullink** (`src/souls.ts`). With the party's Soullink pact sealed, each
  disc sends SOUL from the same port: its hunter's own changes to their
  health, as a running sum, and their faints. The server keeps the party's
  one health for each quest's seed, adds each change to it, and when it runs
  out (or a disc counts a faint of its own) counts a faint for that hunter;
  each hunter hears the health whenever it changes
  ([docs](../../packages/whetstone/docs/pact-online.md#soullink)).
- **The quest log** (`src/quest-log.ts`). On a hall's quest, each disc's own
  packets say how it's going, and the log keeps what helps with a player's
  report: each faint, a lost jackpot and why, and at the end what the hunter did and what
  their pacts paid ([the lines](#a-hunters-quests)). Nothing is answered.
- **Leaderboards** (with `LINK_SECRET`; [docs](../../docs/leaderboards.md)).
  Once a minute, each proven hunter's day gets a minute online, in the
  village or a hall, and with each hunter in the same hall (`src/stats.ts`);
  a minute in the Training School is only a minute online;
  games whose players turned on Share Hunt Stats report their hunts as HUNT
  link packets, kept if they hang together (the log says why one isn't) and ranked once a party member's record matches or the server saw the
  hunter in a hall with others during the quest (`src/hunts.ts`). Per-day
  sums by hunter ID in `links.db` kept forever, and hall-with-others spans kept for 367 days. The bot reads them signed: `POST
/leaderboard`, `POST /stats` and `POST /stats/public` (`src/boards.ts`).
- **No relay.** A player 10 s in a group (`NO_RELAY_MS`) without one relay
  socket has PPSSPP's relay off, or a network that blocks port 27313: the two
  look the same from here. It's logged once a login (`no relay <MAC>`), and a
  Whetstone disc's player is sent one chat line from Server saying which
  setting to check, at most once an hour per MAC however often they log in
  again, until a relay socket of theirs opens. `RELAY_HELP` changes the line;
  empty turns it off. The time counts from joining the group, not from the
  login, as a player reading the hall list has no socket to open yet.
- **Leaving with no group.** A DISCONNECT from a player in no group is let go,
  as aemu_postoffice does. The PRO server built into PPSSPP logs the player
  out for it, and this one did until December 2026. Some games send it twice,
  so each kick cost a login: PPSSPP waits for no reply to it, and logs in again
  at the next scan. The `logout` line counts them (`left with no group 2x`).
- **Welcome.** A Whetstone disc that logs in hears one chat line from Server,
  at most once a day per player: where to find others on Discord
  (`whetstone.vallode.com/link`). `WELCOME` changes it; empty turns it off.
- **Dashboard.** `GET /` on the stats port is a live page: hunters online and
  where, traffic, CPU and memory (with a line at 300 MB, `src/memory.ts`: past it a reload, two servers at once, may not fit in `MemoryMax` and swaps), the event loop's delay (how long a packet
  waited to be read: at worst, all but 1% of the time, and on average, with a line at 100 ms, about where players may notice), and logins, logouts and caught errors, charted over the
  last 10 minutes, 24 hours or 30 days, with every player
  (PPSSPP nickname, their hunter's name in brackets if it differs, MAC, place,
  quest, time online and ping). Beside the charts is the players' average ping: each player's round trip as the
  kernel measures it, the lowest of the last few minutes (`ss`, as for `/ping`; Linux only), read once a
  minute, dashboard open or not, as starting `ss` holds the server up for some 4 ms. There too is how many different
  players there were today, in 7 days and in 30 (`src/unique.ts`): by MAC, over whole UTC days, from [the records](#the-records), so
  dashes without them. **Returning players** is how many of the players who first
  joined 8 to 14 days ago played again in the last 7 days, on any server and in any game, not counting today (UTC). New is not on
  earlier in the 30 days kept, by MAC, so someone back from a few weeks away counts as new. It shows a dash until every server
  has 3 weeks of records, as everyone looks new when they begin (so again after one is added, or loses its records), after a
  restart if one was taken away within the 30 days, and
  whenever the unique players would. The hunter's name is read from the game's hall packets
  and Whetstone's village ones, so it shows once one has come. A chart groups its samples to suit
  its width (30 days always go by the viewer's local day), and logins, logouts and errors are bars of each group's total. It warns when groups hold more
  places than there are players, the mark of two PPSSPPs sharing a MAC, and
  when the server caught an error in the last 10 minutes. Each player is
  flagged for what the server can see is wrong: **Shared MAC** (two logins
  open on it), **No relay** (10 s in a group, no relay socket: PPSSPP's relay is
  off, or the port is blocked), **Drops out** (cut off 3 times or more in the last hour: the connection was lost
  or went silent, or closed with the player still in a group. Logins don't count, as the game makes one for each hall, list of halls and quest) and **Quiet** (nothing heard for 30 s). The Hunters tab lists everyone, those in the village, in halls, on a quest or with
  something wrong, and finds them by name, MAC, place or quest. Pick one for their file: what's wrong and why, ping, share sent again, drops, logins,
  weapon, traffic, port offset and whether they're linked, then from [the records](#the-records) their ping
  over the last 24 hours, their hours on each of the last 30 days, and their last 30 lines of the log since yesterday.
  One who leaves stays there until another is picked.
  With [linked servers](#linked-servers) it has each one's figures as well as everyone's, under its local time.
  Under most figures is a small line of the last 24 hours, by the half hour, on one scale across the row; pointing at it gives the
  values, and the 10-minute average where there is one. **More figures** adds the rows seldom needed (players in 7 days, connections, memory, the other delays, datagrams).
  `src/monitor.ts` samples the server each second and folds the samples into
  minutes and hours; `src/history.ts` appends each minute to `history.jsonl`
  and reads the last 30 days back on start, so the history outlives restarts
  and deploys (about 12 MB a month). On the server the file is in
  `/var/lib/adhoc-server`, the unit's `StateDirectory`; elsewhere
  `HISTORY_FILE` names it, and without it nothing is saved. `src/dashboard.ts`
  is the page's markup and style and `src/dashboard/` its script (checked with
  the DOM by a `tsconfig.json` of its own; `events.ts` types what it's sent), fed by `GET /events` (server-sent events; the history goes in
  small pieces, so opening the page doesn't hold the relay up): one screen, in the
  look of the Blacksmith and Whetstone sites. Their tokens, in-game frame,
  font and game sprites come from `apps/blacksmith` (and Whetstone's
  logomark from `apps/whetstone`) through `src/look.ts`, inlined, since the
  server ships as one file: `pnpm build` (`scripts/build.ts`) writes them
  and the page's script into the bundle. It shows names and
  MACs, so it stays on the local-only port; Cloudflare Access guards it from
  outside ([The dashboard from anywhere](#the-dashboard-from-anywhere)).
- **The log, without sudo.** `src/logbook.ts` keeps the log's last 5,000
  lines in memory too, handed over on a deploy (a restart starts it empty;
  [the records](#the-records) go back 30 days). The dashboard shows them live in its
  Log tab: type words or a MAC to search the whole book, or press **In the log** in a
  hunter's file for their lines. `GET /log` gives them as text, one a line as in the
  journal (`?q=words&level=warn|error&limit=n`, `&format=json` for JSON);
  with `days=` or `day=`, from the records on disk.
- **Alerts** (with `ALERT_WEBHOOK`, a Discord webhook URL, in `/etc/adhoc-server.env`; `src/alerts.ts`).
  Posts to a channel, mentioning nobody: a cold start (everyone was
  dropped), with the crash's stack if the last process crashed (`main`
  writes it to `crash.txt` in the `StateDirectory`, `CRASH_FILE` elsewhere,
  and the next start reports and removes it); the first caught error at
  once and then a count every 10 minutes while they go on; the event loop
  held up over 250 ms for 5 s running or 2 s at once; the control or relay
  port not answering the server's own check, every 30 s, twice running (`src/server/self-check.ts`),
  the linked servers' too, then once more when it does again; a mean of 85% of a core over a minute; a server over 300 MB of memory for a
  minute, the linked ones too, as only the home has a webhook; and the link to
  another server down for 60 s, then once more when it has been back for as long (a deploy
  breaks it for a second or so, which says nothing; both ends
  post, if both have a webhook, as either may be the one that's gone). Each
  kind but errors, ports and links says itself at most every 30 minutes (CPU, and each server's memory, every 6 hours).
  It can't say the server is down: Mossie does, from outside
  ([When the ad hoc server breaks](../../docs/adhoc-recovery.md)). Error
  lines carry MACs, so make the channel private.

`src/hub.ts` is the protocol and routing, with no sockets in it
(`test/hub.test.ts` drives it with bytes), its parts in `src/hub/`; `src/server.ts` is the
process around it (`test/server.test.ts` runs two clients through it), with
its sockets, HTTP ports, timers, start and end in `src/server/`;
`src/handover.ts` moves it all to another process.

## The records

30 days of what happened, on the server's disk, read on the stats port without
sudo (`src/records.ts`):

| Read                           | What                                                                                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/log?days=7&q=<MAC>`          | the log's lines, oldest first; also `day=2026-12-23`, `level`, `limit`, `format=json`                                                                  |
| `/latency?days=30`, `&q=<MAC>` | each player's median ping and time to a confirmation, lowest ping and share sent again, and the median ping over players                               |
| `/hunter?mac=<MAC>`            | a hunter's file as JSON: 24 hours of pings, 30 days of time online, latest log lines, from every linked server                                         |
| `/days?days=30`                | each day (UTC): players, logins, hours played, most hunters at once, how many had no relay (`relayOff`) and how many of those got it on (`relayFixed`) |
| `/days?day=2026-12-23`         | one day, with its players (`who`)                                                                                                                      |

```bash
ssh <you>@<server> "curl -s '127.0.0.1:8888/latency?days=30'"
```

The round trips are the kernel's (`ss`, as for `/ping`), one line a player a
minute, so there are none on macOS. They're to choose where the server should
stand: compare the medians with those of a machine elsewhere.

### A hunter's quests

Ask the home (Germany): the [other servers](#linked-servers) pass these packets on to it, and
their logs have none of these lines.

```bash
ssh <you>@<server> "curl -s '127.0.0.1:8888/log?days=2&q=<MAC>'"
```

- `pact <hall> quest <n>: decided …`: the cards taken and left, what each pays
  (the host's word, which every hunter's cards show), who voted for what, and
  whether the host sealed it or time ran out.
- `quest <hall> <n> "<name>": <MAC> "<nickname>" …`, from the hunter's own disc:
  - `out with …`: the weapon, Whetstone's version and the disc. \*
  - `sealed …`: the cards as this hunter has them. If they differ from the
    `decided` line's, the host's never reached them. \*
  - `fainted 4:32 in (1 so far)`.
  - `lost their connection`, or `left the hall's group` where their game says
    so (going home from a quest, too), or `was cut off with their server` as the link to it goes. Then `back after 1:35`, or the `done`
    line: once they're in the hall, or 5 minutes later.
  - `lost the jackpot to a faint` (or a bounce), \*
    `kept the jackpot with Second Wind`, \*
    `gets no pay: a pact wasn't met`, \*
    `lost the pact vote: no pacts`, \*
    `a pact failed the quest` (No Flash, Unseen and the like). \*
    With `earlier:` before it, the server only heard of the quest later.
  - `done after 7:12: …`: how it ended, the clock left, the zenny if it was cleared, what the party
    slew, captured and broke, what the pacts paid and didn't \*; then faints, damage dealt and
    taken, hits, healing, carves, gathers and the rest of the hunt statistics.

Those marked \* need a disc from after 2026.12.27; the rest any Whetstone disc
with hunt statistics. Quests out of a Gathering Hall (the village's, offline
ones) send nothing, so none are here. A pact is numbered by its place in
`packages/whetstone/blob/pact.c`, which a release can move: on a disc older or
newer than the server's names, the name can be the wrong one. The names are those of the server's last
deploy, so [deploy it](#deploy) after a release that adds or moves a pact. A disc's word
isn't checked, so this is for looking into reports, not for ranking.

**What is stored:** player nicknames and MACs in all three, IP addresses in the
log's `login` lines, how each hunter's hall quests went, and the Discord names links log. The files are in
`records/` in the `StateDirectory` (`RECORDS_DIR` elsewhere; without either
nothing is kept), readable by the service's user only:
`log-<day>.jsonl`, `latency-<day>.jsonl` and `players-<day>.json`. A day's
files are deleted after 30 days (`KEEP_DAYS`), and one stops growing at 32 MB.
None of it is on the public status port. [Linked servers](#linked-servers) send each other the MACs of each day's
players, over their encrypted link, and keep them in memory only. They also send what their records have of one player when a dashboard
opens that hunter's file, which isn't kept. The dashboard's hostname carries the
stats port, so whoever Cloudflare Access lets in can read it all.

Across a deploy one process writes at a time: the old release stops writing and
hands over what it hadn't written, and the day so far, with the connections.
Writes go out once a second, so a crash loses the last second of them; the
journal has those lines.

## Playing on it

In PPSSPP 1.20 or later, Settings › Networking:

1. Turn on networking (WLAN).
2. Change the ad hoc server: add `adhoc.vallode.com` with **Relay server
   mode** ticked, and pick it. (Or type it as the server and set the relay
   setting to always on.)
3. Pick a nickname.

Relay mode matters: without it PPSSPP sends the game's packets straight to
the other players, which most home routers stop.

## Linked servers

The server can run as several, each near its own players, that share one world
(`src/peers.ts`): hunters on different ones meet in the village and the halls and
hunt together, and two on the same one play over that one alone, however far off
the rest of their party is. Off unless `PEER_SECRET` is set.

| Setting        | What                                                                                                                                                                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SERVER_ID`    | this server's number; 0, the default, is the home                                                                                                                                                                             |
| `PEER_SECRET`  | the key they share, the same on all of them: long and random                                                                                                                                                                  |
| `PEERS`        | where the servers with lower numbers are: `0=adhoc.example.com,1=sg.example.com:27315`                                                                                                                                        |
| `PEER_PORT`    | where those with higher numbers connect (default 27315); open it to the other servers only                                                                                                                                    |
| `SERVER_NAMES` | what the dashboard and the alerts call them, short then long, then `@` and the time zone for its local time: `0=EU Germany @Europe/Berlin,1=SG Singapore @Asia/Singapore,2=US United States @America/New_York` is the default |

Three run: Germany, the home (`eu.adhoc.vallode.com`), Singapore (`sg.adhoc.vallode.com`) and
Miami, for the Americas (`us.adhoc.vallode.com`).
Players use `adhoc.vallode.com`, which the DNS answers with the closest that's up
([The names](#the-names)). `docs/adhoc-multi-server-plan.md` has what's next.

- **Every two are linked**, over one TLS connection made with the shared key. The
  one with the higher number connects.
- **Mirrors.** Each tells the others of its logins, relay sockets and groups, and
  keeps a mirror of theirs, so whatever the hub looks up finds players of every server. Each server alone
  says what becomes of its own players.
- **A datagram crosses once a server**, however many of the group are there; the
  hub at the other end sends it on, with its own interest and ghost version rules. PTP connections
  cross too.
- **The home** has what there can be only one of: links to Discord and `/hunters`,
  marks, leaderboards, pact votes, Soullink, event quests, the log of [hunters' quests](#a-hunters-quests). The others pass packets
  for the beacon on to it, but the signal bars' pings, which they answer themselves, with how many
  hunters are in the halls for the Online row's help
  (another server's hunter shows with the way between the two added). `LINK_SECRET`,
  `EVENT_QUESTS_DIR` and the bot's address are for the home only; `TEAM_ACCOUNTS`
  has to be the same on all (`servers status` says if it isn't). `/status` says the same everywhere.
- **A link that drops** isn't the end of it (`src/peer-session.ts`): what has to
  arrive is kept and sent again on the next connection, and datagrams meanwhile are lost. After 20 s
  without one (`RESUME_MS`) each server tells its players that the other's have left, and all of it is told again
  once they're back. A handover goes the same way, so deploying to one drops nobody.
- **Without the home**, the others go on: halls and hunts work, and what's the
  home's goes unanswered.
- **The same player on two servers** (moving, or two PPSSPPs that share a MAC) is as on one:
  the newest login has the MAC, by a stamp every server compares alike.
- **Figures** (`src/servers.ts`). Each server sends the others its sample of every second, and every
  5 s what only it knows of its players (traffic, connections, ping, when each was last heard). They go over the
  link, so the stats port stays closed. Any server's dashboard then shows all of them:
  a column a server beside one for all together, each link's state and round trip, each
  hunter's server, and graphs of all or of one. In the column for all, counts, traffic and memory are added up,
  the CPU and the worst and 99% delays are the highest server's, and the ping is weighted by players.
  The unique players of several servers can't be added up, as some play on more than one, so each server also sends who was on
  each of its last 30 days (and who of them was only still on from the day before, for the returning players), a day a second (today every other time), and those are put together; a time has a dash, for all too, until every server has said each
  of its days (a minute after one starts anew, and seconds after midnight UTC), once its link has been down for 4 minutes, or while one of them had over 1,000 players, which are made-up MACs, or can't be read.
  A server whose link is down, or whose release doesn't send figures yet, says so and
  has no figures, rather than zeros. Its minutes are kept beside this server's, in `history-<id>.jsonl`; one not heard of
  for 7 days is no longer shown.
- **Each server's own**: the log, the records, welcome lines and rate limits, so the
  dashboard's Log is the server's it is opened on. A hunter's file is the exception (`src/hunter-file.ts`): each server is asked for
  its part, and one that doesn't answer in 4 s, or whose release can't, is named in the file. `/stats` has every player, with `server` on
  another's, and the links under `peers`: `rttMs`, `downMs` while one is down, and
  `older` for a release that doesn't send figures.
- **Releases may differ** while a deploy goes from one server to the next, for [minutes](#one-machine-first), as long as `WIRE_VERSION`
  (`src/peer-wire.ts`) is the same: between two that differ in it there is no link. So
  something new is better added beside it, as the figures are: a server names what more it can
  read in its first message (`READS` in `src/peer-session.ts`), and is sent only that.

## Limits

As the stock relay's strict mode: a relay socket is only taken from a player
the control port has logged in (one that opens first waits for its login, as
stock does, and is dropped after 5 s), and a relay socket has 5 s to send its
init.
Connections are limited in all (`MAX_CONNS`, 4000), per address
(`MAX_PER_IP`, 256: a LAN or a carrier NAT shares one; an IPv6 address counts
as its /64, which one subscriber holds) and relay sockets per
player (`MAX_PER_MAC`, 20); the extra ones are closed and counted as
`refused` in `/stats`. A PTP connect has 5 s to find a listener and be
accepted, and a socket that stops reading is dropped past 1 MB of output. What waits
for the sockets of one address may come to 16 MB together, and everyone's to 128 MB
(`src/server/backlog.ts`): past the first the socket being written to goes, past the second
the one with the most of the address with the most. The unit's `MemoryMax` is the last resort.

On a full server a newcomer takes the place of a connection from the address with the most, if
that has more than 32 (`CROWD`) and twice the newcomer's: one that hasn't logged in if there is
any. So a few addresses can't keep everyone else out.

A control connection has 15 s to log in. Of its scans, 5 a second are answered at
once (`SCANS_PER_SECOND`), and any more by a single answer within a second, as a
scan is one byte in and every group and hall out. A player's link packets are
answered 5 a second (`LINKS_PER_SECOND`), their hunts 20 (`HUNTS_PER_SECOND`), and
any more let go unread and unlogged.

A control connection may join 10 groups at once and then one a second (`JOINS`), and an address
256, then 20 a second (`JOINS_PER_ADDRESS`), with at most 16 players per address in one group
(`MAX_GROUP_PER_ADDRESS`); an address may log in 256 times, then 10 a second
(`LOGINS_PER_ADDRESS`). Past those the connection is dropped. A player's datagrams are let go
past 6,000 a second (burst 12,000, `PDP_PACKETS`) or 512 KB a second (burst 512 KB, `PDP_BYTES`),
a broadcast charging the sender for at most 8 copies (`MAX_BROADCAST_CHARGE`) while the sender's
address pays for every delivered copy up to 20 times those limits (`PDP_ADDRESS_SHARE`); `/stats`
counts them as `totals.pdpLimited`. The log takes 20 lines at once and then 6 a minute of a
player's logins, joins, logouts and failed PTP connections (`LOG_LINES`), 20 times that of all the
players at one address (`LOG_ADDRESS_SHARE`), and of connections with no player of their own as
much as one player's per address (`LOG_ADDRESS_LINES`), with 2 a second for all of them together
(`LOG_STRANGER_LINES`); the next line says how many were left out. The status port takes 8
connections at once from an address (`STATUS_PER_IP`) and 512 in all (`STATUS_MAX`).

Anyone can say they have a player's MAC, so what a relay socket may do depends on the address
it's from:

- A port open from the address of a live login on the MAC (one heard in the last 10 s) stays with
  it. A PDP socket from another address that wants it is a _rival_: it's left open, reaches nobody
  and is reached by nobody, but may still prove its hunter (`src/link.ts`), and gets the port once
  the other lets go of it. A PTP one is closed ("in use from another address").
- For a minute after a player's socket goes (`RETURN_MS`, `src/hub/seats.ts`), its port is theirs to
  come back to, logged in from the same address: whoever had it meanwhile gives it up. So waiting on
  someone's MAC for their connection to drop wins nothing.
- A player who has proven a linked hunter (or, on the same server, did so from that address in the
  last 6 hours) takes the port from one who hasn't: a linked Discord account answers for what it
  does, and a squatter who came first has shown nothing. Between two who are proven, or two who
  aren't, the first keeps it. Unlinking a hunter ends this at once. If two linked servers hold the
  same port while their link comes back or proofs cross in flight, they may briefly disagree on
  which login is live or proven and each close its own socket; reopening takes the port at once,
  and all servers converge on one owner.
- A player's PPSSPP port offset is read only from sockets of their login's own address, once
  there's been one. Until then those from elsewhere say it, as a carrier may give each connection
  its own address. Two players on a shared MAC each have their own. If the first of the login's own
  fits both 0 and PPSSPP's default of 10000, it's the default if those in its IPv4 /24 say so.
- A carrier's player would be left out of their party's pact vote, so for the vote and its Soullink
  alone, an address in the login's IPv4 /24 counts as theirs (`Sessions.voteVoiceOf`). Not with
  another login on the MAC (one a lost connection left counts until it times out), nor while the login's own address has the port open that such packets
  come from. So someone in the same /24 who knows a player's MAC can spoil their party's pacts
  while that port is closed or at a carrier's other address. They can also have the player's offset
  read as the default, until the player opens a port that only fits 0.

## Testing

- `pnpm --filter adhoc-server test`: the hub's unit tests, seeded fuzzing of
  the hub (`test/fuzz.test.ts`) and of the real TCP layer
  (`test/tcp-fuzz.test.ts`), and handovers (`test/handover.test.ts`): a hub
  handed over at random moments against one that never is, and real releases
  following each other under players.
- Linked servers, there too: `test/linked.test.ts` has the same players do the same on one
  server and spread over three, and wants the same bytes sent to each; then lets everything cross
  on the way, links drop and servers hand over, and wants them all to agree in the end. `SEEDS=1000 SEEDS_FROM=5000`
  tries more of it.
- In the game: `pnpm --filter whetstone hunt party rejoin --servers 2 --apart 174` has four
  hunters in real PPSSPPs on two linked servers of this machine's, an ocean's delay apart
  (`packages/whetstone/docs/hunting-bugs.md`, "Parties").
- `differential`, below, against the stock server.
- `pnpm --filter adhoc-server soak --seconds 1800 --players 60`
  (`scripts/soak.ts`): a server started apart, under churning players who
  leave politely, by close, by reset or by going quiet, with hostile sockets
  beside them; it prints what the server holds beside what the players hold
  and checks the server empties at the end. Its header says how to start the
  server.

## Checking it against the stock server

`pnpm --filter adhoc-server differential` runs the same scripted PPSSPP
sessions (logins, groups, scans, PDP, PTP, protocol errors) against this
server and a running aemu_postoffice, and diffs what each sends back. Build
the stock server apart from this tree (it is GPL-3.0): clone
`github.com/Kethen/aemu_postoffice`, build `server_cpp`, and run it with
`config.json` set to ports 37312/37313, `"ip_addr": "::FFFF:127.0.0.1"` and
`"enable_enet": false`. `REF_CTL` and `REF_PO` name its ports. Chat is off in
stock's default config: run it with `"adhocctl_enable_chat": true` for the
chat scenarios (`REF_CHAT=on`, the default), and with the default config under
`REF_CHAT=off` for the disabled-chat one. Differences
that are intended are listed, with reasons, in `KNOWN` in
`scripts/differential.ts`; anything else fails the run.

## Run it locally

```bash
pnpm --filter adhoc-server start
```

listens on 27312 and 27313, IPv4 and IPv6 (`HOST`, `CTL_PORT`, `PO_PORT` change
that), with the dashboard at `http://localhost:8888/`. Point PPSSPP at
`127.0.0.1` with relay mode on. To load it without PPSSPP:

```bash
pnpm --filter adhoc-server load --clients 64 --seconds 20
```

runs synthetic ghost clients sending as a stock PPSSPP does, a copy per peer
(`--groups 5` spreads them over five groups, `--moving 0.5` keeps half
standing), and prints what they sent and got, the delay, and the server's
counters and CPU. `lost` counts the clients dropped before the end, and any
fails the run.

The clients log in as the EU disc (`ULES01213`). `--game WHST00001` makes them
Whetstone's players, whom the server welcomes in chat and lets hear the beacon.
Current discs log in as `WHST00002`, which plays with it, but in `POKKE` those
are told of nobody and send to the hub, which the script doesn't do: it refuses
that in one `POKKE` group, so give them another `--group`.

To load linked servers, start one run for each at once, with the same `--group`
and `--game` and its own `--first`, as a client's MAC comes from its number and
a second login on a MAC takes the first one's place:

```bash
pnpm --filter adhoc-server load --clients 8 --group MHP2Q00 &
pnpm --filter adhoc-server load --clients 8 --group MHP2Q00 --first 9 \
  --ctl-port 37312 --po-port 37313 --stats-port 38888
```

Each run reports its own clients and its own server. From one address the runs
share the 16 a group takes (`MAX_GROUP_PER_ADDRESS`), and the delay is only
right between runs on one machine's clock.

## Deploy

It runs on three machines, as a systemd service on each: the home is a small Hetzner
machine in Nuremberg (1 core, 1 GB), Singapore a Hetzner CPX02, and Miami a Vultr `vc2-1c-1gb` ([Linked servers](#linked-servers)). Nothing else
runs on any of them, so another service's hole can't let anyone at players' keys and accounts. Every push to main that changes
`apps/adhoc-server` deploys itself, unless it changes only Markdown, `test/`,
`deploy/` (the machines get that from [`servers apply`](#keeping-the-machines-alike); `release.sh` runs on GitHub, from the next deploy on) or the testing scripts
(`scripts/differential.ts`, `load.ts`, `soak.ts`, `servers.ts`)
(`.github/workflows/deploy.yml`; Actions › Deploy › Run workflow with
`adhoc-server` does it on demand, as after a failed deploy whose fix is only in
those files). The job tests the server, bundles it
into one file (`pnpm --filter adhoc-server build`: `dist/server.mjs`, which
needs only Node 26) and sends it over SSH to Singapore, then to the others once it has
[done well there](#one-machine-first). On each
`deploy/receive.sh` puts it in `/opt/adhoc-server/releases/<commit>`, points
`current` at it, reloads the service and waits for the new release to answer;
if it doesn't within 15 s, it switches back to the last one and the job fails
(why is in the machine's journal). It keeps the last five.

The job's key can do nothing else: its `authorized_keys` line forces
`receive.sh` and turns off shells, port forwarding and the rest, and the
deploy user's only sudo is reloading and restarting the service. The server itself runs as
a user that owns nothing.

### One machine first

A release goes to Singapore alone, and `deploy/release.sh` looks at it every 15 s for 5 minutes with
real players on it, through `receive.sh`'s `status`. Then Germany and Miami get it at once, a job
each: one that fails there leaves the other's alone. A deploy takes about 7 minutes (**estimated**).

It stops at once if, since the release:

- a caught error was counted (`totals.errors` in `/stats`, over what it `inherited` from the last release;
  all three servers had 0 on 30 December 2026, Germany since the 21st, **measured**);
- the process started again (`startedAt`): a crash, however soon systemd had it back;
- it `inherited` nothing though it can read the last one's state (`stateReads`): the handover failed;
- the machine runs another release. One chosen by hand is left as it is.

And if any of these lasts for 4 looks in a row, as it may be the network: SSH, `/stats` or the public status port
doesn't answer, systemd doesn't call it active, or a link it had before is gone. (A public port that was shut before doesn't count.)

- **Then Singapore gets the release from before back**, built again from its commit, and the workflow
  fails; Germany and Miami never had the new one. It's put back rather than left, as its players
  would go on with a bad release until someone looks, and a handover mostly drops nobody. If the bad release hangs,
  that takes a few minutes and a second try, as only a restart gets rid of it. A release that was already there
  (a deploy run again) or a server that was down before has nothing to be put back.
  Where the last release can't read the new one's state (another `STATE_VERSION`, or something it doesn't know in it), putting it back
  drops everyone on Singapore; the summary says so.
  A bad release that answers but won't hand over stays until it's restarted by hand, and the summary says it wasn't put back.
- **A run that's cancelled** while Singapore is watched puts it back too. GitHub gives that 5 minutes. Cancelled after
  that, Singapore keeps the new release and the others may not have it: run the rest again.
- **A fault of the last release** can keep the one that fixes it from passing: if it can't hand over, crashes as the
  new one is sent, or has a rare error the new one still has. Run the workflow by hand with "without watching" ticked, which
  sends it to Singapore and then straight on to the others.
- **What it doesn't see**: anything wrong for players that isn't an error, a crash or silence, or that takes longer than
  5 minutes. Nor what only the home does (linking, event quests, votes...): Singapore doesn't run that. It says so when nobody was on: someone was in 82% of 5-minute stretches from
  27 to 30 December, least from 20:00 to 23:00 UTC (**measured**).
- **Singapore down** stops every deploy. Run the workflow by hand with another machine as the first.
- **The servers' releases differ** meanwhile: [Releases may differ](#linked-servers). One that raises
  `WIRE_VERSION` parts Singapore's players from the others for all that time, not for seconds, and isn't stopped for it.
- The workflow's logs are public, and `status` has players' names and addresses in it, so the script prints counts only.

### Keeping the machines alike

A release is the server alone. The rest of a machine (the systemd unit, `receive.sh`, Node, apt's, sudo's, sshd's and TCP's settings,
2 GB of swap, the server's own settings) is described here, and one command compares all three machines with that and puts them right
(`scripts/servers.ts`). It runs on your own machine, with your SSH key, as root.

```bash
pnpm --filter adhoc-server servers status            # how each is, and where it differs
pnpm --filter adhoc-server servers apply             # put right what differs
pnpm --filter adhoc-server servers set PEER_SECRET   # a secret, on every server that has it
pnpm --filter adhoc-server servers patch             # Debian's and Node's updates, now
pnpm --filter adhoc-server servers patch --reboot    # and reboot those that wait for it
```

| To change                    | Edit                                                                            | Then                                                                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| a file on every machine      | it in `deploy/`; a new one gets a line in `deploy/files.txt`                    | `servers apply`                                                                                                        |
| a setting on every server    | `SHARED` in `scripts/servers/list.ts`                                           | `servers apply`                                                                                                        |
| one server's setting         | its entry there                                                                 | `servers apply`                                                                                                        |
| a secret                     | nothing: `list.ts` only names it, as this repository is public                  | `servers set <NAME>`                                                                                                   |
| Node's major version         | `deploy/files/nodesource.sources`, and `node-version` in `deploy.yml`, `ci.yml` | `servers apply`                                                                                                        |
| a file that's to go          | its line in `deploy/files.txt`, and an `rm -f` in `deploy/setup.sh`             | `servers apply --again`                                                                                                |
| the deploy key               | nothing                                                                         | `setup.sh` by hand with the new one, and its other half on GitHub ([Setting it up, once](#setting-it-up-once), 1 to 3) |
| anything else on the machine | `deploy/setup.sh`                                                               | `servers apply --again`                                                                                                |

- **One at a time**, Singapore first and the home last. Each has to be well before the next is touched: it answers,
  runs its release, has the links it had, and reloaded rather than started afresh. `--only sg,us` picks some.
- **Nobody is dropped** by `apply`, `set` or `patch`: they reload the server, and only if its unit, settings or Node
  changed. If it won't take them, it runs on with its unit and settings from before.
- **Stopped halfway**, a machine still works, and running the same command again does the rest. What runs there is a service of its own
  (`adhoc-servers`), so it goes on to its end if the connection is lost or you press Ctrl-C, and a second one doesn't
  start beside it. A file is replaced whole or not at all, and the service's unit and settings come last.
- **A secret** is set on all its servers within seconds, with nothing else changed: a new `PEER_SECRET` parts the servers until the last has it.
  If that fails on the way, it says which have it: run it again with the same value. With a machine gone, `--only` names the others.
- **A server somebody stopped** stays stopped, until a reboot.
- **A reboot drops everyone** on the machine, so `--reboot` leaves one with hunters on it alone, unless `--drop-players` is given. A
  new kernel needs one, and so do the unit's sandbox lines (`Protect...`), which a reload keeps as they were (`status` compares the unit with the one the server was started with, `/run/adhoc-server.started`).
  None is rebooted, nor are `PEER_SECRET` or `PEERS` changed, within 20 minutes of a release, whose watch would take it for a crash and put the release back.
- **`patch` takes what the machines take by themselves** every day (`unattended-upgrades`), all at the same time. Packages from
  other sources aren't among them: `updates left` counts those, to be updated by hand. `apply` updates nothing: it installs what's missing.
- **`apply` runs `setup.sh`** on the machines that differ. It can't see a change to what `setup.sh` does besides what `status` checks:
  `--again` runs it on the others too.
- **`status` fails** if a machine doesn't answer, differs or isn't well: files (with their owner and mode), settings, the kernel's TCP values as they are now, swap, password logins,
  Node's major version, daily updates, the release lock's owner, the deploy key's file, links. A setting that's on a machine but not in `list.ts` is named; `servers unset <NAME>` takes it out. Release, kernel and Node are only
  shown side by side, with a `*` at the odd one out.
- **What it doesn't see**: the hosts' own firewalls (Hetzner's, Vultr's), DNS, Route 53 and the tunnel.
- It takes no secret off a machine: `status` compares hashes, salted afresh each time.

### Nobody is dropped

`systemctl reload adhoc-server`, which every deploy uses, changes the server
under its players (`src/handover.ts`). The running server starts the next one
and, once that's ready, hands it every open socket, the listening ones too,
and all it knows (groups, pact votes, Soullink's health, links waiting for
their buttons, the dashboard's samples), then ends. No connection closes, so
PPSSPP and the game see only a pause. **Measured** on Debian 13 in a container,
with 74 players, 64 of them moving: mostly 12 to 20 ms, 72 ms at worst.
**Measured**, live, from two days of logs to 30 December 2026: 17 to 73 ms with
0 to 51 connections, typically 38 to 48 ms in Germany. What arrives in the pause waits
in the kernel, and nothing is lost.

- A release that doesn't start changes nothing: the old one runs on, and the
  deploy fails.
- A connection that has stopped reading (an app Android froze, its buffers
  full) is dropped: what it was still to be sent can't be handed over. If
  there is one, everyone's pause is 300 ms.
- The new release reads state the old one wrote. A change it can't allow for
  raises `STATE_VERSION`, and that one deploy restarts plainly;
  `test/handover.test.ts` fails if a change forgets to. A new part of the
  server with something to hand on is added to `PartStates`, and the type
  check names the places it's missing from.
- A crash, `systemctl restart` or rebooting still drop
  everyone: discs in the village rejoin, but a hall or a quest is over.
  What the parts keep in memory isn't lost with them, though:
  `src/state-file.ts` writes their handover states (pact votes, Soullink's
  health, links waiting for their buttons and wrong tries) to
  `state.bin` in the `StateDirectory` (`STATE_FILE` elsewhere; nothing
  without either) every 2 s and as the server stops, and a plain start
  goes on from each that is still young enough to matter: pact votes 2
  minutes old at most, Soullink 1 minute, links 10 minutes. So a link's
  buttons still work after a crash, and a vote or a Soullink goes on where
  it was for each disc that reaches the server again in time (whether
  PPSSPP takes a hunter in a hall or a quest back into its group hasn't been
  seen). A file of another `STATE_VERSION`, or one it
  can't make sense of, is passed over, with a line in the log. The groups and
  connections aren't kept: their sockets are gone.

### Setting it up, once

1. Make the deploy key, on your own machine:

   ```bash
   ssh-keygen -t ed25519 -N "" -C adhoc-server-deploy -f adhoc-server-deploy
   ```

2. Set up the server (Debian 12 or later; not Ubuntu, whose `needrestart` restarts the server at its daily updates), as root. It installs
   Node 26 from NodeSource's apt repository and curl, the users, the systemd unit and
   the key; if sshd only lets listed users in (`AllowUsers`),
   it adds `deploy` and `root` to the list; and it prints the machine's host key. Root
   needs your SSH key on it, as `servers` logs in as root: password logins end here, and a `PermitRootLogin no` gives way to root's with a key:

   ```bash
   ssh root@<server> rm -rf adhoc-deploy
   scp -r apps/adhoc-server/deploy root@<server>:adhoc-deploy
   ssh root@<server> "sh adhoc-deploy/setup.sh '$(cat adhoc-server-deploy.pub)'"
   ```

3. In GitHub, Settings › Environments, make an environment named
   `adhoc-server`, limited to the `main` branch, with three secrets:
   `ADHOC_SERVER_HOST` (the server's IP or name), `ADHOC_SERVER_SSH_KEY` (the
   contents of `adhoc-server-deploy`, the private half) and
   `ADHOC_SERVER_HOST_KEY` (the `ssh-ed25519 AAAA...` line setup.sh printed).
   Then delete the private key from your machine. Each server has an environment and a key
   of its own (`adhoc-server-sg` is Singapore's, `adhoc-server-us` Miami's), named in the workflow's `server` list.
4. Open TCP 27312, 27313 and 27314 in the host's firewall (Hetzner Cloud's, Vultr's), if it has one
   (setup.sh opens them in `ufw` if that's on). Keep 8888 closed:
   `ssh -L 8888:127.0.0.1:8888 <you>@<server>` reads the stats, and opens the
   dashboard at `http://localhost:8888/`; or put it behind Cloudflare Access
   ([The dashboard from anywhere](#the-dashboard-from-anywhere)).
5. Give it a name of its own, as `eu.adhoc.vallode.com`: an `A` record to the server's IPv4
   and an `AAAA` to its IPv6 (Hetzner's `/64` with `::1` on the end). On
   Cloudflare DNS they must be **DNS only** (grey cloud): Cloudflare's proxy
   carries HTTP, not these ports.
6. Add it to `scripts/servers/list.ts` (its host key is the line setup.sh printed), then give it its settings: `servers apply`, and
   `servers set` for each secret ([Keeping the machines alike](#keeping-the-machines-alike)).
   Then run the workflow once (Actions › Deploy › Run workflow, `adhoc-server`).
7. Check from another machine: `nc -vz eu.adhoc.vallode.com 27312` (and with
   `-6`), then two PPSSPPs on different networks joining the village.

With `API_LOCAL=1` the status port answers Mossie's API only to the machine itself, for when
Mossie comes through the tunnel ([below](#mossies-way-in)) and nothing it says has to cross the
internet in the clear.

Linking needs `LINK_SECRET` (any long random string, the bot's
`ADHOC_API_SECRET`) and `DISCORD_APPLICATION_ID` in `/etc/adhoc-server.env`.

`links.db` is copied every hour (`src/backup.ts`): a day's copies stay in
`/var/lib/adhoc-server/backups`, and with `BACKUP_URL` each goes to Mossie, which keeps
them in Cloudflare R2. `deploy/restore.sh` puts one back.
[When the ad hoc server breaks](../../docs/adhoc-recovery.md) has that, a lost
machine and the rest.

Settings such as `INTEREST_NEAREST=16` go in `scripts/servers/list.ts`, then `servers apply`, which drops nobody (addresses
and ports are the exception: those need `systemctl restart adhoc-server` after it). On the machine they're in `/etc/adhoc-server.env`. `journalctl -u adhoc-server`
shows its log (`sudo journalctl -u adhoc-server --since -1h | grep <MAC>` for
one player; the dashboard's log and `curl -s 'http://127.0.0.1:8888/log?q=<MAC>'`
need no sudo), a line for each step a player takes getting online:

- `login <MAC> "<nickname>" <product> from <address>`: PPSSPP reached the
  control port. "Another login on this MAC is still open" is two PPSSPPs
  sharing a MAC, which can't both be reached. PPSSPP gives every second window
  `00:02:02:02:02:02` and every third `00:03:03:03:03:03`, whatever its
  settings say, so two players with extra windows open share one.
- `shared MAC <MAC> "<nickname>": back to an older login`: the newer of those
  ended, and the one still open is reached again.
- `offset <MAC>: PPSSPP port offset N`: the offset read from its relay
  sockets' ports (`src/ports.ts`). PPSSPP adds it to every port, and the
  server translates ports between players whose offsets differ, so a player
  on 0 and one on PPSSPP's default 10000 still reach each other. In the
  village a disc has one socket, which fits several offsets that aren't round, so a second
  line may follow at once as it joins. Any other in the same login with
  another number is worth a look: an offset doesn't change.
- `ptp <MAC> ... to <MAC> ... failed` / `broke`: a connection between two
  players never got through (`no listener`, `not accepted`), or ended by a
  reset or a timeout, which the party sees as a communication error. At most
  one a player every 5 s.
- `relay <MAC> from <address>: port N is in use from another address`: a rival
  socket ([Limits](#limits)): two players share the MAC, or someone is using another's.
- `join <MAC> ... POKKE`: Online came on in the village (a hall is `HALL..`).
- `relay <MAC>: first socket`: PPSSPP's relay is on.
- `no relay <MAC> "<nickname>": N s in <group> with no relay socket`: it's off,
  or port 27313 is blocked on their network, so no ghost or link packet
  reaches the server.
- `took over from <release>: N connections, M hunters, in T ms`: a deploy or
  reload, and how long players' pause was.
- `went on from the saved state: pacts, souls, linker`: a plain start that
  found `state.bin` young enough; `state ... passed over: why` when it
  wasn't one this release can read.
- `logout <MAC> after N s: <reason>; group, relay sockets, hunter`: the reason
  tells PPSSPP closing the connection from a reset, a network that timed out,
  one that stopped reading, silence and the server stopping. With no group it
  says how far they got: `group none (never joined; 2 scans, the last 4 s
before)`, or `none (left POKKE 4 s before; ...)`.
- `relay from ... dropped` / `control from ... dropped before login`: why a
  connection ended.
- `link asked by "<Discord name>"`, then `enter <MAC>: linked`, `no link
waits` (wrong sequence) or `locked out`, or `link ... expired, never
entered`: a link asked for with no `enter` line never reached the server
  from the game. `hello`/`proof` lines are a linked hunter proving itself.
- `api <path>: refused, bad signature` or a status: the bot's call failed,
  which the bot shows as the server not answering (a secret that differs from
  the bot's, or a clock more than a minute off). `refused, replayed signature`
  is a call already answered, sent again. Refusals are logged once a minute at
  most, the next with how many were left out.

`ssh -i adhoc-server-deploy deploy@<server> status`, with the
deploy key, shows the running release and its stats.

### The names

| Name                                                                   | Where it goes                                            |
| ---------------------------------------------------------------------- | -------------------------------------------------------- |
| `adhoc.vallode.com`                                                    | the closest server that's up: what players and discs use |
| `eu.adhoc.vallode.com`, `sg.adhoc.vallode.com`, `us.adhoc.vallode.com` | always that server                                       |

`adhoc.vallode.com` is a `CNAME` in Cloudflare, **DNS only**, to `play.geo.vallode.com`.
`geo.vallode.com` is a zone in Route 53 (Cloudflare has `NS` records for it), where
`play` has an `A` and an `AAAA` a server, with latency routing and each server's health
check, which reads `/status` on 27314. The TTL is 60 s. Each record names the AWS region
nearest its server; Miami's is `us-east-1`.

- What has to reach one server uses its own name or address, never `adhoc.vallode.com`:
  `PEERS`, Mossie's signed calls (`ADHOC_API_URL`, which only the home answers) and the deploys.
- It goes by where the player's DNS resolver is, or their network if it passes that on. One
  sent the wrong way (a VPN, say) still plays with everyone, or can set a server's own name.
- To send everyone to the home again, replace the `CNAME` with the `A` and `AAAA` that
  `eu.adhoc.vallode.com` has.

### The dashboard from anywhere

A Cloudflare Tunnel puts the dashboard at `https://adhoc-dash.vallode.com`
without opening a port: `cloudflared` on the server connects out to
Cloudflare and carries requests back to `127.0.0.1:8888`. Cloudflare Access
stands in front, so only the emails you list get past its login (a code
mailed to them, or GitHub). The dashboard, `/events`, `/stats` and the records
all go through it; nothing changes on the server, and the SSH tunnel still works.
Free on Cloudflare's Zero Trust plan, up to 50 people.

1. In the Cloudflare dashboard, Zero Trust › Networks › Tunnels › Create a
   tunnel, of type Cloudflared, named `adhoc-dashboard`. Copy its token from
   the install command it shows (the long string after `service install`).
2. On the server, as root, with the token on stdin:

   ```bash
   scp apps/adhoc-server/deploy/tunnel.sh <you>@<server>:
   ssh -t <you>@<server> "sudo sh tunnel.sh"
   ```

   Paste the token, then Enter and Ctrl-D. The tunnel shows HEALTHY.

3. Before the hostname exists, guard it: Zero Trust › Access ›
   Applications › Add an application, Self-hosted, on
   `adhoc-dash.vallode.com`, with a policy that allows only your email (and
   anyone else who should see it). Its login methods are under Settings ›
   Authentication: One-time PIN is there by default; GitHub can be added.
4. In the tunnel's Public Hostnames, add `adhoc-dash` on `vallode.com`, of
   type HTTP, to `127.0.0.1:8888`. Cloudflare makes the DNS record. Open it
   in a private window: Access's login should come first.

5. Have the server check Access's login itself, so a mistake in those settings shows nobody the
   page: `servers set ACCESS_TEAM` with `<team>.cloudflareaccess.com`, and `servers set ACCESS_AUD` with
   the application's audience tag (its Overview). Requests
   made on the machine itself, and through an SSH tunnel, need no login (`src/server/access.ts`).

The page shows player names, MACs and addresses, so never add the hostname without the
Access application in front of it. When the server moves machines, run
`tunnel.sh` with the same token on the new one and `systemctl disable --now
cloudflared` on the old: a tunnel with two machines on it shares requests
between them. The dashboard is dark when the server is.

### Mossie's way in

Mossie's API is on the status port, whose HTTP is plain: signed, so nobody can change or make up a
request, but readable on the way. So Mossie calls it through the same tunnel, by a Workers VPC
service that points at `127.0.0.1:27314` on the tunnel's machine (`vpc_services` in
`apps/mossie/wrangler.jsonc`). There's no hostname for it: only Workers of the account reach it.
`API_LOCAL=1` then closes the other way in.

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

All three are rented for this. The home's price isn't recorded; traffic out of
Hetzner's EU locations is 20 TB a month included, then €1 a TB. Traffic in is free.

| Server              | Listed price, a month, untaxed | Traffic included |
| ------------------- | ------------------------------ | ---------------- |
| Singapore, CPX02    | €7.99 (on 19 December 2026)    | 0.5 TB a month   |
| Miami, `vc2-1c-1gb` | $5 (on 29 December 2026)       | not recorded     |

What those two charge for traffic past what's included isn't recorded here.

Every player is sent each of the others' ghosts, so the traffic out grows with
the square of a group's size. A version 1 disc also uploads a copy per peer; a
version 2 disc sends each packet once, to the hub, in fewer bytes.
Version 1, all on one server:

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
writes are batched. A version 2 state is 32 bytes smaller, so its traffic out is
about two thirds of this (**estimated**). Linked servers split the players between
them, and add a copy of what crosses from one to another.

## Measurements

**Measured, live,** 30 December 2026: the three linked servers, in short readings
(13 to 40 s) with 12 to 14 players on.

| Server    | Datagrams in/s | CPU of a core |
| --------- | -------------- | ------------- |
| Germany   | 105 to 286     | 5.8 to 9.4%   |
| Miami     | 177 to 213     | 4.5 to 6.4%   |
| Singapore | 36 to 99       | 2.5 to 3.1%   |

**Measured,** 30 December 2026, on one Mac: three linked servers, parties of 4
spread over them. The figures are the server's with the most clients. Delay was
3 ms at p50 and 5 to 8 ms at most.

| Load                | Datagrams in/s | CPU of a core |
| ------------------- | -------------- | ------------- |
| Parties of 4        | 358            | 2.45%         |
| Three times as many | 1,079          | 2.47%         |

Idle on the same Mac, a server used 0.12% of a core on its own and 0.22% linked.

From 27 December only what follows a write within `FLUSH_MS` waits, and that is
3 ms. **Measured** then, in a Linux container on this Mac (8 cores), 64 moving players: p50 from 10 to
5 ms, CPU from 20-25% to 27% of a core, writes from about 4,000 to 11,600 a second. Four
players sending at random times, on macOS: 9.7 ms on average before, 0.6 now.

**Cubic or BBR** (`deploy/files/sysctl.conf`), **measured** on 30 December 2026 in a VM with the machines' kernel (6.12.122), twice: 60 packets
of 100 or 400 bytes a second to each player, 85 ms each way, about 9,800 packets a figure. How late they came, in ms (the lower and the higher run):

| Loss | Cubic: half within | 99.9% within | Over 190 ms   | BBR: half within | 99.9% within | Over 190 ms   |
| ---- | ------------------ | ------------ | ------------- | ---------------- | ------------ | ------------- |
| none | 87                 | 99 to 108    | none          | 87               | 195 to 215   | 0.14 to 0.27% |
| 1%   | 88 to 89           | 323 to 387   | 6.0 to 6.8%   | 87 to 88         | 315 to 432   | 7.6 to 8.9%   |
| 3%   | 110 to 130         | 494 to 797   | 17.2 to 31.0% | 88 to 89         | 459 to 496   | 19.9 to 22.3% |

BBR holds packets up now and then on a way that loses none, and is better only on a bad one. Players' resends
were about 0.01% on 28 and 29 December (**measured**), so the machines use cubic, Debian's own. Miami had BBR from Vultr's image until then.

### Earlier, one server

What follows was measured in early December 2026, on one server, with version 1
discs, before `FLUSH_MS` became 3 ms on 27 December. The rates a player sends at
still hold for a version 1 disc; the CPU and delay figures are history.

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

**Measured, live:** 8 headless PPSSPPs on this Mac through
`adhoc.vallode.com` (then on a Hetzner CX33, the home until 31 December 2026; Node 26), all moving: all 8 joined `POKKE`
and each heard the other 7; the server relayed 839 datagrams a second at 4.6%
of one core, 77 MB.

**Measured, load generator** (`scripts/load.ts`: synthetic ghosts, each
datagram in its own write as PPSSPP sends them, everyone moving, one village).
CPU is a share of one core; the server is one Node thread. Per datagram the
cost is mostly reading and writing sockets, so the server batches its writes
(`FLUSH_MS`, 10 ms in this table) and does as little else as it can per datagram.

| Where                                 | Players | Datagrams in/s | Reads/s | Writes/s | CPU   | Per datagram | Delay p50 / p99 |
| ------------------------------------- | ------- | -------------- | ------- | -------- | ----- | ------------ | --------------- |
| CX33, load on the same machine, 10 ms | 32      | 15,024         | 5,278   | 2,456    | 21.6% | 14.4 µs      | 7 / 13 ms       |
| CX33, load on the same machine, 10 ms | 64      | 60,802         | 24,228  | 5,869    | 52.7% | 8.7 µs       | 8 / 14 ms       |
| This Mac, 10 ms                       | 64      | 60,348         | 12,495  | 2,983    | 14.5% | 2.4 µs       | 8 / 13 ms       |

With 10 ms, writes fell to a quarter of the first release's (2 ms batches); what's
left is mostly Node's cost per read, and reads go up as the server gets less busy (it
reads sooner, so each read holds fewer datagrams). With interest on (16 near),
each player's download at 64 fell from 65 to 23 KB/s. Memory stayed under
140 MB.

**Estimated:** one core of the CX33 carries one village of 64 moving players
at about half its time with 10 ms batches (3 ms ones cost more, but
weren't measured on it; the first release's 2 ms took 73%); players on many networks send reads less merged than
one load generator does, so leave room. Past that, groups can run in a
process each; one village past about 90 moving players would need a relay
that costs less per read than Node does.
