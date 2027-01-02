# Hunter's Pact: online quests

An online quest's [Hunter's Pact](pact.md) is the party's: every hunter on
the quest is offered the same three cards, votes on them, and what's
decided holds for each of them. It needs [online play](multiplayer.md#online-play)
(`pact.enabled` with `online.play`; `src/patches/pact-vote.ts`,
`blob/pact-vote.c`). A disc without it has no pacts online.

## The vote

The quest's host decides, seeing the others' votes. The host is the hunter
who took the quest, as the hall's state packets say
([Online Gathering Hall](online-hall.md)), or else the first to ask.

- The window opens as offline, and while every hunter on the quest is in the
  vote the game is paused, as offline: monsters, heat and cold, and the clock
  wait, and the sound stops. The game's own pause refuses online, so the pact
  makes its calls itself (the pause byte, the sound's mute and stop); the
  connection goes on underneath, as the EBOOT's own frame runs the session
  whatever the pause. Everyone's window opens with the vote and closes when
  it's decided, so the party stops and goes on together. A hunter on the quest
  who isn't in the vote (one who came late and can't have what was dealt)
  plays on, and then the game isn't paused for anyone, and the clock runs;
  the others are held still while their window is open.
- A quest that opens on a cutscene (Lao-Shan Lung's is over a minute) has its
  vote after it: the game draws no HUD during one, so no window, and the
  server's 20 seconds would run out behind it. The disc asks for the vote only
  once the cutscene is over (the cutscene object's `+0x88`, its global read from
  the HUD's update: `findCutscenes`). Online, the game skips a cutscene only
  when every hunter on the quest has pressed SELECT. A hunter whose cutscene
  ends later than the others' is one who asks late (below). A disc from before
  this asks as the quest loads, so with one in the party the vote can still be
  decided during the cutscene.
- Taking a card is a vote. Your own vote is the crimson stamp, as offline;
  each other hunter who has taken the card leaves a small paw print in their
  colour in its top left. Under the foot strip, a legend gives each colour's
  hunter by name, and says which is the host.
- The colours are Okabe-Ito's (sky blue, yellow, blue, vermilion, then
  orange, green, pink and grey): a quest holds four hunters, and the first
  four stay apart under every kind of colour blindness.
- The foot strip: the host's says "Seal the pact" or "Hunt without a pact",
  as offline; the others' "Ready?", which × marks as "Ready" (again to take
  it back). Beside it, "You decide" or "Host decides", how many are ready,
  and the seconds left.
- The host's seal decides, with the cards the host has taken. After 20
  seconds, what the host has taken then is decided.
- Every window then seals what was decided, whatever its own hunter took.
- No pacts for anyone where a hunter on the quest can't have them (the
  first urgent quest not cleared, an endless hunt, a ticket delivery), in a
  [LAN](online-play.md#lan-play) hall (which has no server to run the vote, and
  skips it at once without waiting), or
  where the server doesn't answer within 10 seconds. Once it has answered,
  a hunter waits 20 seconds of silence before going without (the relay
  socket opening again, or the server restarting: it saves the votes every
  2 seconds and goes on from them, `apps/adhoc-server/src/state-file.ts`),
  within the deadline below. The server keeps the hunter in the vote all
  the same, and decides it for the others.
- A hunter whose decision hasn't come 10 seconds after the vote's time ran
  out, as the first open vote it heard of counted it, goes without pacts,
  while the rest of the party keeps what was decided (a slow link, whose
  late answers would otherwise hold the hunter in the window for minutes).
  Later answers don't put the countdown back up.
- A hunter cut off during the vote who gets back in the party takes up what it decided
  ([Back into a hunt](hunt-rejoin.md#pacts)).

## The cards

- **Penalties.** The server hands every disc one seed for the penalties'
  draw, and the penalties that fit every hunter on the quest: each disc
  sends the ones that fit its own hunter (the blob's `NEEDS_*` bits, the
  low 32 of its 64: the bits above are penalties never offered online,
  `NEEDS_OFFLINE`), and the server keeps those all have. Each disc then draws the same penalties.
  Where a faint fails the quest already, a disc says it leaves One cart out
  in a bit of its own (`VOTE_ONE_FAINT`), so it's left out only when every
  disc in the vote as it opens knows to: with an older release among them,
  all of them deal it. An older release that loads in after that can't have
  what was dealt, so it plays on without pacts, as any such latecomer does.
  A penalty that has nothing left to pay a hunter pays zenny, rather than
  another being drawn, which would draw differently on each disc.
  Break's part is drawn from the seed too, so every disc names the same
  one.
- **Rewards.** The host's: every hunter's cards show and pay what the
  host's do, drawn for the host (pieces new to them, their Guild perks' more
  zenny, items or quest rewards). The host's disc sends what its three cards
  pay with its votes, the server hands it on, and the other discs put it over
  the rewards they drew (`blob/pact-share.c`). A guest's window waits up to
  1.5 seconds for it, its game stopped with the host's, then opens with the guest's own rewards, which the
  host's replace when they come. A guest's own stay where the host never says
  (a disc or server from before this), or for a card whose item or piece isn't
  in this disc's pool (another release's), or a piece the guest's equipment
  box has no room for. A guest may have the piece already.
- **Left out online:** the penalties about one hunter alone: Hunted and
  Unseen (monsters after "you"), Cursed (a skill drawn for each hunter),
  Empty stomach (each hunter's own meal), Infested,
  Solo and the Comrades' Soullink (no Comrades come online; the party's own
  Soullink takes its place). The jackpot odds are the window's own: the jackpot perks
  are one hunter's. Second Look's redraw is off. Your Terms is
  the host's alone, and changes the card for everyone (where the host's
  cards never came, a guest's changes its own).

## The server

`apps/adhoc-server/src/pacts.ts` runs the vote. A disc sends PACT, a link
packet, to the beacon from the online features' [shared socket](online-hall.md#the-features-shared-socket) (port 20109) every
second while it waits for a decision, and at once when its votes change: the
quest, whether it can have pacts, the penalties that fit its hunter, and its
votes; from the host, what its cards pay too.
The server answers each with PACT_STATE (the hunters voting and their votes,
what the host's cards pay, the seed, the penalties that fit all, the seconds left, the host, the
decision), and sends it to every voter when anything changes.

- The vote opens once every hunter out on the quest (by the hall's state
  packets: 3 with it taken, 4 at the gate, 5 out on it) has asked, or 4
  seconds after the first did, with those who have.
- The host is the hunter most of the hall's state packets name as the
  quest's taker; the first to ask if none do.
- A hunter who asks late (a slow load) joins the vote while it's open, or
  sees the decision (again, if its answer was lost). One who can't have pacts, or lacks what the dealt
  penalties need, has none, and the others' vote goes on.
- A hunter who leaves the hall leaves the vote; a host who leaves passes it
  to the next, whose cards pay what the old host's did
  until it uses Your Terms. With no host left, the time running out decides nothing
  taken.
- A decision is kept for 2 minutes, for a hunter who loads late (it sees the
  cards sealed at once). A hunter on another departure than its last ask
  named (each PACT carries the disc's number for this time out on the
  quest), or who wasn't on the quest, asking afresh about the same quest
  (the party went out on it again) starts a new vote. A vote not decided
  ends the same way only once nobody has asked about it for 4 seconds (every
  hunter lost the server during it): until then it's the others' still, and
  the hunter who comes back keeps their place in
  it, or has no pacts if their equipment no longer fits it. A disc from before
  departures were numbered starts one asking afresh once it has had the
  decision.
- A player's PACTs are answered at most 10 a second.

## Soullink

Soullink online ("Soullink: party shares health", weight 2) is the party's
health: every hunter on the quest shares one, as the Comrades do offline
([Soullink](pact.md#soullink): shares of each hunter's own most health, red
health, the faint). A disc offers it only with its talk linked, by a bit
of the penalties that fit (`NEEDS_PARTY`, 4); the server keeps that
bit only where two hunters or more vote, so a hunter alone online never has
it.

The whole is the server's (`apps/adhoc-server/src/souls.ts`), as one disc
can't tell another hunter's own hits from the changes it was handed. Once
sealed, the disc sends SOUL from the same socket: the vote's
seed, which names the quest, and its own hunter's changes since the seal as a
running sum of shares (a hit down, a heal up) and its hunter's faints as
the disc counts them, at most ten a second while
it changes and every half second while it doesn't. The server adds each
sum's growth to the whole, at most full, and answers with SOUL_STATE: the
whole, how much of that hunter's sum it has counted, and how many times the
whole ran out on that hunter's change. It sends the state to every hunter of
the quest when the whole changes.

- The disc shows the whole with what of its own sum the server hasn't
  counted yet, so a hit shows at once. While the whole is at 0 waiting
  for the server's word on whose faint it is, the hunter keeps 1 health.
- **Running out** is one faint, of the hunter whose change it was: their
  count goes up, they faint (as offline) and the whole is full again for
  everyone. Online, the quest's three faints are the party's, so the
  others don't faint with them.
- The game's own faint (a hit past the health shown) is one more faint in
  the disc's count, sent. The server takes a count ahead of its own as the
  whole run out (full again for everyone), and the disc takes the server's
  count when it's ahead, so a faint both sides saw is counted once. The
  hunter takes no part until they're back from the cart, and keeps their
  own health until the server has caught up; a cart's refill isn't a heal.
- With no word from the server for 10 seconds, the hunter's health is their
  own until it answers again; 20 seconds more, and the pact isn't held: no
  more link, and no reward or marks for it. A state for another quest's
  seed, or with a whole out of range, is ignored. Leaving the quest, or the
  net going down, closes the socket. The vote's socket stays open for 3
  seconds after it's decided, for the seal to take it up.
- A player's SOULs are answered at most 15 a second; a quest holds 8 hunters
  at most. A hall keeps 4 quests' at once (two parties, or a disc still on
  the last quest), the least lately heard from going first, until the hall's
  group is gone. A hunter's first SOUL to a quest sets where their sum and
  faints start, so a server restarted mid-quest counts nothing twice; the
  server saves the quests' health every 2 seconds and on stopping, and a
  restart within a minute goes on from it (`apps/adhoc-server/src/state-file.ts`),
  so only the changes since its last save are lost. A hunter who has left
  keeps their place and what they took off the whole, which is the party's
  health either way.
