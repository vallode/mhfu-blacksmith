# Flutes

The game's five flutes, and what Whetstone changes about them.

## The Flute calls monsters

**The Flute calls monsters** (`monsterAi.flute`, `src/patches/flute.ts` and
`blob/flute.c`) gives the plain Flute (item 156), which in the game only
plays, a use: playing it draws every large monster in the hunter's area to
them. It's blob code, on a hook 8 call and the quest frame.

- Each large monster in the hunter's area turns on them, as the moment the
  song sounds: one that hadn't noticed anyone notices them, and it goes for
  them for 10 seconds, whoever hits it. Then the fight is the game's again;
  by then the hunter has its full attention, which fades as the game's own
  does.
- It reaches as far as the game's other flutes: the whole area, at any
  distance. Small monsters, the sieges' (Lao-Shan Lung, Shen Gaoren and
  Jhen Mohran's place, emIDs 7, 50 and 55) and monsters elsewhere aren't
  called.
- The hold ends early if the hunter goes down or leaves the area, or the
  monster leaves, dies or is replaced in its slot. Another hunter's Flute
  takes a monster over; playing again starts the 10 seconds anew.
- The Flute still breaks 1 time in 5, as in the game.
- It doesn't change what Khezu smells: with
  [Khezu hunts by scent](monsters.md#khezu-hunts-by-scent) on, a Khezu
  whose nose a Dung Bomb took still searches.

What it writes is the Provoker perk's ([Guild perks](guild-perks.md)): the
monster's target (`+0x511`), its engagement bit (`+0x503`) and timer
(`+0x514[h]`, the species' `+0x146`), and its aggro (`+0x554[h]`, at least
9000, where the game keeps it engaged); and the Hunted pact's noticing
([The monster pacts](pact-monsters.md)): `+0x4B9` set and `+0x4BE` the
species' `+0x148`. While a monster is held each quest frame writes them
again, as Provoker does, so the game's own choice of target doesn't take
it off the hunter. Its init comes after the Guild perks', so a monster the
Flute calls goes for its hunter over Provoker's.

### Online

Online, the Flute calls monsters with nothing sent of its own: what the game
already sends carries it. Found by reading the EU code, not yet played
online.

- **Each console runs every hunter's song.** A hunter's console sends each
  action it starts (the action starter 0x09A67530 sends through the unit's
  `vtable+0x54`, 0x09A70930, for its own player only: the action, its group
  and the item in use). The other consoles start the same action on their
  copy of that hunter (receiver 0x09A719B0, `vtable+0x58`, through the same
  starter), so their copy plays the song too, and the second note's call
  (the one this takes) runs there for the remote hunter. The other flutes'
  effects are left out of that on purpose: the game gives them an action of
  their own in the receiver (0x63 → 0x09A71D58 → the effect), and the plain
  Flute has none.
- **One console runs each monster.** A monster's update (0x09AC5B44) first
  settles which console runs it (0x09AC6EF8): `+0x6DB` set where it's run
  here, `+0x6DC` that console's player, claimed by the console of the first
  player present. That console moves it and sends its state (0x09ACD758:
  place, area, health, action and the random roll its script picks moves
  with); the others play it back (0x09ACE878).
- **Senses and targets are every console's own.** What a monster sees, whom
  it's engaged with, its aggro and its target (`+0x513`, `+0x503`, `+0x514`,
  `+0x554`, `+0x511`) are worked out on each console from the hunters it
  has, and never sent. So the writes matter only on the console that runs the
  monster, and are made only there (`+0x6DB`): on a copy they'd fight the
  actions that console sends, as Provoker's did ([Guild perks](guild-perks.md)).
  The hold is kept on every console, so it goes on if another takes the
  monster over. A remote hunter's hits add
  their aggro the same way: the console running the monster sees the
  hunter's attack land itself.
- **The gap:** a console skips a remote hunter's update while that hunter is
  in another area than its own player (0x09A660B0). So if the console
  running the monster (the first player's) has its hunter in another area
  than the one who plays, the song's second note never runs there and the
  monster isn't called. The fix would be to watch the hunters' actions on
  the quest frame (the action itself still arrives) rather than the note.

## What the game's flutes do

EU addresses, in `game_task`; the US disc has the same code 0x100 higher,
JP and FUComplete at their own. Found by reading the code, not by playing.

- **Using one.** The item use (0x09AA6D70, the hunter's own player only)
  keeps the item at the hunter's `+0x694` and starts motion 98 for the
  Health, Antidote, Demon and Armor Flutes, 94 for the plain Flute. The song
  is two actions (the hunter's `+0x299`, through the table at 0x09C0C948):
  94 and 98 play the first note and wait for the motion; 95 and 99 (both
  0x09AA3638) run once, on the frame the second note sounds.
- **The plain Flute** plays its second note (sound 0x1A5) and goes straight
  to the break roll: it has no effect at all. Its note's call (0x09AA36A0,
  `jal` with the hunter in `$a0`, the odds in its delay slot) is the one the
  Flute calls monsters takes.
- **The others** call their effect (0x09AAADF0) for the hunter's own player;
  the other consoles get it from the hunter's action. It reaches every
  hunter in the same area (`+0x29A`), at any distance, and their Felyne
  Comrades (0x09A86300) the same:
  - Health Flute: +20 health (the unit's `vtable[0x68]`, as a Comrade's
    healing horn).
  - Antidote Flute: poison cured (0x09A703A8).
  - Demon Flute: attack `+0x3D4` = 10 for 5400 frames (`+0x3D6`), the same
    field as the Power Seed's and Power Pill's: the last one used wins.
  - Armor Flute: defense `+0x3D8` = 40 for 5400 frames (`+0x3DA`), or, if
    `+0x110E` is set, that cleared instead.
- **Breaking.** The odds are 1 in 5 for the Flute, 1 in 8 for the Demon and
  Armor Flutes and 1 in 12 for the Health and Antidote Flutes: the game
  draws a number (0x088900C4) and uses the flute up when its remainder by
  the odds is 0. Some of the hunter's skills or statuses (checked through
  0x088D6A1C: 0x8E and 0x8F, 0x8C, 0x8D and 0xBA) make it likelier or never;
  which skills they are wasn't looked into. The pouch loses it at
  0x09AA3954, on the hunter's own console only.
