# Hunter's Pact: online quests

An online quest's [Hunter's Pact](pact.md) is the party's: every hunter on
the quest is offered the same three penalties, votes on them, and what's
decided holds for each of them. It needs [online play](multiplayer.md#online-play)
(`pact.enabled` with `online.play`; `src/patches/pact-vote.ts`,
`blob/pact-vote.c`). A disc without it has no pacts online.

## The vote

The quest's host decides, seeing the others' votes. The host is the hunter
who took the quest, as the hall's state packets say
([Online Gathering Hall](online-hall.md)), or else the first to ask.

- The window opens as offline, but the game isn't stopped and its clock
  runs: the others are playing. The hunter is held still while it's open, as
  offline.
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
  first urgent quest not cleared, an endless hunt, a ticket delivery), or
  where the server doesn't answer within 10 seconds.

## The cards

- **Penalties.** The server hands every disc one seed for the penalties'
  draw, and the penalties that fit every hunter on the quest: each disc
  sends the ones that fit its own hunter (the blob's `NEEDS_*` bits, the
  low 32 of its 64: the bits above are penalties never offered online,
  `NEEDS_OFFLINE`), and the server keeps those all have. Each disc then draws the same penalties.
  A penalty that has nothing left to pay a hunter pays zenny, rather than
  another being drawn, which would draw differently on each disc.
  Break's part is drawn from the seed too, so every disc names the same
  one.
- **Rewards.** Each disc draws its own, from its own pool: a reward fits its
  own hunter (pieces new to them, items for its weapon).
- **Left out online:** the penalties about one hunter alone: Hunted and
  Unseen (monsters after "you"), Cursed (a skill drawn for each hunter) and
  Solo. The jackpot odds are the window's own: the jackpot perks
  are one hunter's. Second Look's redraw is off. Your Terms still changes a
  card's reward, which is the hunter's own.

## The server

`apps/adhoc-server/src/pacts.ts` runs the vote. A disc sends PACT, a link
packet, to the beacon from a PDP socket of its own (port 20105) every
second while it waits for a decision, and at once when its votes change: the
quest, whether it can have pacts, the penalties that fit its hunter, and its
votes.
The server answers each with PACT_STATE (the hunters voting and their votes,
the seed, the penalties that fit all, the seconds left, the host, the
decision), and sends it to every voter when anything changes.

- The vote opens once every hunter out on the quest (by the hall's state
  packets: 3 with it taken, 4 at the gate, 5 out on it) has asked, or 4
  seconds after the first did, with those who have.
- The host is the hunter most of the hall's state packets name as the
  quest's taker; the first to ask if none do.
- A hunter who asks late (a slow load) joins the vote while it's open, or
  sees the decision. One who can't have pacts, or lacks what the dealt
  penalties need, has none, and the others' vote goes on.
- A hunter who leaves the hall leaves the vote; a host who leaves passes it
  to the next. With no host left, the time running out decides nothing
  taken.
- A decision is kept for 2 minutes, for a hunter who loads late (it sees the
  cards sealed at once). A hunter who has seen it, or who wasn't on the
  quest, asking afresh about the same quest (the party went out on it
  again) starts a new vote.
- A player's PACTs are answered at most 10 a second.
