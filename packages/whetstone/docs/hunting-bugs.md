# Hunting bugs with bots

`scripts/hunt/` plays the EU disc in headless PPSSPP with bots, watches the
game's memory for things that can't be right, and keeps what's needed to see
each failure again. Whetstone's defaults are on, as players get them, with
`boot.skip` set to the village.

    pnpm --filter whetstone hunt list
    pnpm --filter whetstone hunt run --bot pactTaker --seeds 1-20 --jobs 4
    pnpm --filter whetstone hunt replay <hunt folder> --pictures

`--quest 10208` sends every hunt on that village quest, to go after a report;
otherwise bots take random ones from the Village Chief (1 to 6★) and Nekoht (7 to
9★). `--keep` leaves clean hunts' inputs too, to replay them.

`run` builds the disc and a savestate in the village the first time (about 20
seconds and 0.9 GB, in `~/.config/mhfu/hunts/<checkout>-<commit>/`, with a code
after the commit for another game, disc or save). `prepare --whetstone
<folder>` does that for another checkout, to see whether a bug is old.

It needs PPSSPP 2.0's `PPSSPPHeadless` (`HUNT_PPSSPP`), the EU disc
(`HUNT_DISC`) and a `WHSTONE_EU` save (`HUNT_SAVE`), which is only copied.

`HUNT_GAME=jp` or `fuc` before a command plays that disc instead, with its own
save folder; `layout.ts` has its addresses. JP borrows FUComplete's save when
there's no `WHSTONE_JP`. Parties run on both:

    HUNT_GAME=fuc pnpm --filter whetstone hunt party crowd

A party posts Guild quests, so its save needs their level: 5★ on EU, and 3★, which
every save has, on JP and FUComplete. `pact-cutscene` (4★) and `endless` (5★) don't
run on FUComplete's save yet, which hasn't got that far, nor `quest-board` on
FUComplete: its own first Event Quest takes no one in armor.

## How a hunt runs

- **In step.** PPSSPP only runs between two calls of its debugger, a tenth of
  a second at most, so the same seed plays the same hunt. Bots take every
  choice from `player.random`.
- **From one savestate.** What the save fixes is the same for every seed, so
  `takeQuest` moves the pacts' round on: a round deals a quest the same cards
  each time.
- **Recorded.** `inputs.jsonl` holds each step's buttons, stick and memory
  writes. A replay needs no bot, and with graphics plays the same as without.
- **Offline.** On a Mac, PPSSPP runs in a sandbox that allows no connection off
  the machine: with its debugger on it would write to report.ppsspp.org.

A failed hunt's folder has `hunt.json` (what and when), `hunt.log` (what the
bot was doing), `ppsspp.log`, and `before.ppst` for a hunt over a minute long:
a savestate from before the failure, to load in PPSSPP. A clean hunt keeps only
`hunt.json` and `hunt.log`.

## Bots

`bots/`, one a file, listed in `bots/index.ts`: `fighter`, `tourist` (every
area), `pactTaker`, `menus` and `carter` (faints until the quest fails, then
takes another). `online.ts` is apart: two or three hunters on a local ad hoc
server going online, offline and dropping.

    pnpm --filter whetstone exec tsx scripts/hunt/online.ts <prepared folder> <seed> [seconds] [hunters]

It never leaves 127.0.0.1, and packets keep the wall clock's time, so its
failures can't be replayed exactly. Nothing may talk to another machine either:
every process's sockets are checked every 5 emulated seconds, and at once after
each launch or server start, those checks being real time the games stand still
for. The hunt's log ends by saying how many real seconds its emulated ones took.

Its server has ports of its own, which it holds while the server is down on
purpose, so it runs beside other sessions ([Side by side](#side-by-side)).

## Parties

`party/` is for what hunters see of each other. Four go online on one local
server and do what a test in `party/tests.ts` says, through the game's own
menus:

    pnpm --filter whetstone hunt party layered-armor
    pnpm --filter whetstone hunt party names
    pnpm --filter whetstone hunt party gear --seed 2
    pnpm --filter whetstone hunt party late
    pnpm --filter whetstone hunt party bad-link
    pnpm --filter whetstone hunt party dropout --seed 1
    pnpm --filter whetstone hunt party quitter --seed 1
    pnpm --filter whetstone hunt party silence --seed 1
    pnpm --filter whetstone hunt party relay-lost --seed 1
    pnpm --filter whetstone hunt party hunt-rejoin --seed 1
    pnpm --filter whetstone hunt party hunt-rejoin-apart --seed 1
    pnpm --filter whetstone hunt party hunt-rejoin-shown --seed 1
    pnpm --filter whetstone hunt party hunt-rejoin-shown-two --seed 1
    pnpm --filter whetstone hunt party hunt-rejoin-next --seed 1
    pnpm --filter whetstone hunt party hunt-rejoin-third --seed 1
    pnpm --filter whetstone hunt party hunt-rejoin-vote --seed 1
    pnpm --filter whetstone hunt party hunt-rejoin-full
    pnpm --filter whetstone hunt party hunt-rejoin-mixed --seed 1
    pnpm --filter whetstone hunt party pact
    pnpm --filter whetstone hunt party pact-cutscene
    pnpm --filter whetstone hunt party wide-area
    pnpm --filter whetstone hunt party village-gone
    pnpm --filter whetstone hunt party join-race
    pnpm --filter whetstone hunt party gestures
    pnpm --filter whetstone hunt party new-gestures
    pnpm --filter whetstone hunt party unknown-gesture
    pnpm --filter whetstone hunt party village-dyes
    pnpm --filter whetstone hunt party village-quest
    pnpm --filter whetstone hunt party village-genders
    pnpm --filter whetstone hunt party village-join
    pnpm --filter whetstone hunt party away
    pnpm --filter whetstone hunt party languages
    pnpm --filter whetstone hunt party hall-smithy
    pnpm --filter whetstone hunt party crowd --seed 1
    pnpm --filter whetstone hunt party rejoin
    pnpm --filter whetstone hunt party quest-board --servers 2 --apart 174
    pnpm --filter whetstone hunt party hall-entry
    pnpm --filter whetstone hunt party hall-quests
    pnpm --filter whetstone hunt party hall-list
    pnpm --filter whetstone hunt party hall-crowd
    pnpm --filter whetstone hunt party hall-moves --others <folder>
    pnpm --filter whetstone hunt party endless
    pnpm --filter whetstone hunt party elites --seed 1
    pnpm --filter whetstone hunt party hud-display
    pnpm --filter whetstone hunt party herd-breaker
    pnpm --filter whetstone hunt party hunt-share
    pnpm --filter whetstone hunt party lan
    pnpm --filter whetstone hunt party layered-armor --whetstone <folder>

A test takes about four minutes. After each part it checks that all four games
draw every hunter in what that hunter's own save says (`judge.ts`): the gear in
the lists the games exchange, the weapon's type, and the model files loaded. It
works those out from the game's tables, not from the blob, so a mistake in the
blob shows. A picture of each game is kept when something is wrong, or always
with `--pictures`.

A test is written in named steps (`member.ts`): `joinHall`, `equip`, `wearLook`,
`postQuest`. Each waits for what it's after to show in the game's memory, and
stops the test by name when it never does. Two shortcuts skip what isn't being
tested: hunters are put in front of desks, and the box and the looks are written
into the save before the hall.

`crowd` is a busy hall: each round, everyone comes, goes, comes straight back,
changes gear or browses the smithy, at once and at random. Only those inside
are checked, and nobody who left may still be drawn. `rejoin` is only the coming and going, and `slow-join` a hunter coming back while their own
connection stalls.

`join-race` needs only the two hunters its `hunters` says and never enters a
hall: it forces a timing a random hunt found only by luck, one hunter leaving
the group exactly as another joins it in the village. Each case waits for the
join to reach a state — scanning, or joining — then takes the
only other hunter offline for 30 s, or offline and back on; the join must
still come up, both reach net 4 and count each other by their ghost boxes'
peer slots. A failed case doesn't stop the rest: circle clears whatever dialog
it left, both go offline for the next, and one error at the end names every
failed case with the net states seen.

`village-quest` has three hunters leave on a village quest while a fourth is online in
the village: one with the ghosts' hidden hunters slow to load, one with the blob having
lost track of them, which it must find again. Each must be alone on the quest.

`village-join` times Online coming on in the village: by Auto-connect, by hand, again in the
same session, and back from a hall. It fails past 2.5 seconds the first time and 1.5 after that.

`one-login` takes two hunters from the village to the list of halls, a hall and back, twice,
then turns Online off for one and breaks the other's login. `one-login-quest` has them hunt from
the hall. Both fail if the server counts more [logins](village-join.md#one-login) than it should,
or a relay socket stays open.

`silence` holds back one hunter's connections in a quest, the last guest's or,
with an even seed, the host's, by a proxy between the games and the server
(`party/weather.ts`). After 45 s of it every game must still show the others
where they stand; then the quest ends with that hunter quiet, and the rest must
be home within 60 s.

`relay-lost` breaks one hunter's relay connections in a quest and leaves the login:
8 seconds of it with seeds 1 and 2, 25 with 3 and 4, past where PPSSPP gives the relay
up, so they come home to a hall without one. Their quest clock must run on every second, the party must have split, and everyone must get home.

`hunt-rejoin` splits a party in its quest and has it put back together, twice
([Joining a hunt that's under way](hunt-rejoin.md#testing-it)).
`hunt-rejoin-apart` does it once, after each half went its own way. `hunt-rejoin-shown`,
and `-two` with a party of two, check what each hunter is told meanwhile, with pictures.
`hunt-rejoin-next` has the halves a monster apart, `hunt-rejoin-third` two, `hunt-rejoin-vote` a hunter cut off as the party
votes on its pacts, `hunt-rejoin-full` another hunter at the hall meanwhile, and `hunt-rejoin-mixed` one whose
disc hasn't the option.

`quest-board` times the Quest Board with three hunters: how long it takes to open,
in an empty hall and with the others there, one of them with no quest, and how
long a guest waits from picking a
posted quest until the board asks whether to join, for one of the Guild's
quests and for an Event Quest: the board's first, or the one the test's own
server hands out (`party/event-quest.ts`). With `--whetstone` it times another checkout the
same way. `hall-entry` times the list of halls and entering one, empty and not, fails past 1 and 2
seconds, and has hunters leave as soon as they're in and come back. `hall-quests` sends two hunters out on a quest while a third has the
list of halls up, reads the quest off it after SELECT, and joins the hall. `hall-list` opens the list from
inside a hall, and has it follow as the other hunter leaves. `hall-crowd` fills the halls with 91 hunters
that have no game (`stand-ins.ts`), more than the server can name, and reads how many are in each.

`elites` gives two hunters saves that roll differently, and checks that both games have the host's
Dire monster, or with an even seed none, with all of its health. Before they leave, it
checks that the guest's Quest Board has the purple band on the quest's page, or hasn't, in its
pictures (`page-…`, always kept). From seed 3 the second hunter
posts the quest.

`hud-display` has a hunter each on ALWAYS and HOLD L and two on AUTO, hurts one of those two, and
checks which of the HUD's parts every game shows: at rest, at 60% and 30% health, healed, and with L.

`signal-bars` puts delay between the hunters and their servers, then makes one's connection unsteady,
then silent, and checks what every game's bars go by; run it with `--servers 2 --apart 242`.

`herd-breaker` puts a Bullfango's charge on each of two hunters, without the Guild perk and with it,
and checks that the guest reacts as the host does.

`lan` is [LAN play](online-play.md#lan-play): the local server has nothing of Whetstone's in it
(`apps/adhoc-server/test/plain.ts`), and each `ppsspp.ini` names a local address. Four meet in a hall, hunt with no
wait for a vote and come home; then one's settings name a public server, which the hall must refuse. The
games' packets go through a relay: several PPSSPPs on one machine can't use direct connections, as LAN play
should. With packet relay on Yes in those settings, the list of halls must warn of it.

`hunt-share` links two hunters to made-up Discord accounts in the test's own server, hurts the monster
in the game that runs it, has the second hunter faint to it, and reads both hunts
back from the server's file: the same health left, what the faint was to, and the armor,
skills, defense and perks they had.

`hall-moves` times how late the others in the hall see a hunter start, walk
and stop, on the wall clock with the games running freely, and says how evenly
they saw it walk; `--seed` says who walks. With `--others` the hunters past the
first two, in any test, play another checkout's disc: how an update looks next
to players who haven't got it. Tests with two hunters are left out.

`--servers 2 --apart 174` spreads the hunters of any test over linked ad hoc
servers (`apps/adhoc-server`'s README, "Linked servers"), in turn, with that
round trip in ms between the servers: 174 is Germany to Singapore. The same
proxy sends each hunter to theirs, as all of them connect to one address.

A run's logs and pictures are in
`~/.config/mhfu/tour/party/<checkout>/<build>-<test>-<seed>/`, which the next run
of the same test empties. Its last line says how fast the games ran: well under
100% of real time, and a network test may have failed only because the Mac was
too busy, so run it again.

The judge can't see a model drawn badly from the right file, nor a missing one
whose files are loaded; look at the pictures for those.

## Side by side

Runs from several checkouts, and several from one, go at the same time, and
nothing one does reaches another:

- **Ports.** PPSSPP has an ad hoc server's two ports built in, and macOS has one
  loopback address unless `sudo` adds more. So `ports.c`, compiled the first time
  and loaded into each PPSSPP as it starts, sends it to the run's own ports
  instead (`ports.ts`). The PPSSPP on disk isn't changed. A game whose log
  doesn't say it's loaded is stopped before it goes online: `HUNT_PPSSPP` has
  to name the program itself, as macOS doesn't load it through a script.
- **Builds.** `party`, `tour`, `shot`, `compare` and the gestures' `play.ts` share
  `~/.config/mhfu/tour/builds/`, a folder for each source, game, `HUNT_DISC` and `HUNT_SAVE`. The game's own save is
  copied as a build is made: delete the build's folder to play it as it is now. One run makes a build while others
  that want the same one wait for it. The last four are kept, fewer when under
  2 GB of the disk is free, and never is one deleted that a run is using
  (`tour/keep.ts`).
- **Output** goes in a folder named for the checkout. The same test twice from one
  checkout gets a second folder, ending in `-2`.
- **The machine.** A run takes shares of the Mac's 16 (`room.ts`) and waits,
  saying so, until they're free: one for a game in real time, two for one going
  flat out. That's four parties of four. A tour takes what's free, up to
  `--jobs`. `party` with several tests and `run` with several hunts take theirs for one
  at a time, so others get in between.

The locks (`locks.ts`) are the system's own and go with the process, so a run
that's killed leaves none behind, whatever files are there; the emulators and the
server it started are killed with it (`orphans.ts`). `lsof <file>` says who has
one. Never delete a `.lock` or a file in `shares/` while hunts run: the
next run would make a new one, and hold it beside whoever has the old.

A checkout from before 2026-12-28 still takes its one lock,
`~/.config/mhfu/tour/lock`, for its whole run, and only waits for others of its
age. It keeps its builds and its server elsewhere, and four shares are left
free while it runs.

The 16 were measured on an M3 Pro (11 cores, 18 GB), on 2026-12-27, with the
`pact` test and other sessions' hunts running too:

| At once                                    | CPU idle | Games' speed        |
| ------------------------------------------ | -------- | ------------------- |
| 3 parties                                  | 56–67%   | 100–101%            |
| 5 parties, 26 games with the others'       | 37–68%   | 97–100%, all passed |
| 3 parties and 6 bots' hunts                | 49–56%   | 101%                |
| 3 parties and a tour, 8 emulators flat out | 0.4–3%   | 100–101%            |

## Checks

`checks/`, looked at after every step: the emulator crashing or hanging, the
game's frame count standing still or a load that never ends (`frozen`), health,
positions and the pouch out of range (`ranges`), a large monster stuck, fallen
or off the map (`monsters`), the load arena out of room (`memory`), and the
graphics chip handed an address outside memory (`drawing`, from PPSSPP's log,
which says so even with nothing drawn). A check
that cries wolf is worse than none: each needs a value the game itself never
has. em 18, say, is always given twice its most health, so `ranges` leaves
small monsters' health alone.

A quest where nothing moves is most often a screen the bot is in, so `settle`
(`bots/common.ts`) gets past the supply box and the rewards. One that hasn't
answered it for 90 seconds is a failure: when a bot gets stuck on a new screen,
teach `settle` that screen, and leave `frozen` as it is. `monsters` skips em 29,
the rocks to break, and never calls a Basarios stuck while it's disguised as one. A "hang" is the emulator itself giving no answer for 30
seconds of real time.

What they can't see: anything wrong only on screen, on a real PSP, on a disc
other than EU, or in PPSSPP builds before October 2026, which write jump words
over the game's code.

## Where the time goes

`profile` stops the game thousands of times in a few seconds of a scene and
adds up what it was running, by function and by feature, with what its display
list costs:

    pnpm --filter whetstone exec tsx scripts/hunt/profile.ts <prepared folder> ghosts24
    pnpm --filter whetstone exec tsx scripts/hunt/profile.ts <prepared folder> numbers-10208 --no-60
    pnpm --filter whetstone exec tsx scripts/hunt/profile.ts <prepared folder> fight-10501 --clock 222

The scenes are in `profile-scenes.ts`: the village, made-up ghosts in it, and a
fight on a village quest, with sixteen damage numbers up or none. Finding a
quest's monster takes about a minute the first time and is kept as a savestate
in the prepared folder. Compare two builds by preparing each. What it found is
in [Frame rate](frame-rate.md#what-a-frame-costs).

Waiting for the graphics chip counts as idle; builds from before "Less CPU use"
show it as `GE wait`.

It measures the PSP PPSSPP makes: below 30 game frames a second every device
slows down. It can't tell what a frame costs the device itself; the draw
batches and the JIT's recompiles are the nearest it has.

## Every night

    pnpm --filter whetstone hunt:install install --at 03:30

has launchd fetch origin/main into `~/.config/mhfu/hunts/checkout`, hunt it for
three hours with that night's seeds, play each new failure twice more, and
write `nightly/<date>/report.md` there. A notification comes only for
something new. `hunt:install uninstall` stops it, and `hunt:nightly` runs one
by hand. The disc is kept for the replays when something new was found, until
the next night.
