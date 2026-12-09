# Uncharted perks

Part of [Guild perks](guild-perks.md). Three perks are out at sea, off every
island and route, and the chart doesn't show them: no seal, no land, no route,
nothing on the island list. The D-pad and the glide onto a near perk never stop
on them. Only the stick finds one, moving the cursor over where it is (within
half its seal across, 15 pixels, of the line the cursor took that frame, so a
cursor sweeping fast zoomed out finds one too). Found, it plays the START
menu's page turn (not the purchase sound), is chosen, and from then on is a
seal like any other, alone at sea with no route to it, bought (its `from` is
the Guild Hall) and refunded like the rest. It belongs to no island: the
D-pad reaches it only off a coast, as the nearest perk that way, and the
island list's counts leave it out. Its bit is in
`rf_save_data.uncharted_found`, and owning it in `uncharted_perks`, by its
place past `UNCHARTED_FIRST` (`blob/perks-chart.h`, the chart's last entries:
append only). The design board's disc shows them found, as it shows every
region clear.

| Perk                | Where                                 | Price     | What it does                                              |
| ------------------- | ------------------------------------- | --------- | --------------------------------------------------------- |
| Message in a Bottle | North-west of the Guild Hall's island | 4,000 GP  | Demondrugs and Armorskins, Mega ones too: 2 higher        |
| Smuggler's Cache    | Far out east                          | 60,000 GP | Max Potions and Lifepowders: 1 higher                     |
| Cat Overboard       | Far south-west of the Felyne island   | 1,000 GP  | Your hits send your Felyne comrade flying, with no damage |

The first two's stacks are the Field Pouch's (`blob/perks-tools-pouch.c`), so
they're for sale where those are found; Cat Overboard is for sale where its
code is found (below). The editor draws them with a dashed ring and
an "Uncharted" badge, and doesn't ask them to be on land.

## Cat Overboard

A hunter's attack that hits a Felyne Comrade sends it flying, the tumble a
monster's heavy blow gives it, in place of the stagger the game gives it. It
still takes no damage. Every Comrade on the quest is launched this way, the
[Second Comrade](guild-perks.md#second-comrade) too, by any hunter's hit. Where the game lets
no hit land on the Comrade, nothing changes: while it rests in camp, during its
invincibility frames, and while it's already flying. It's `blob/felyne-fling.c`
on a call of hook 8, linked with the perks when `src/patches/felyne-fling.ts`
finds its code; `perks-felyne.c` answers whether it's owned, by its name.

What it found (EU `game_task` and `game_sub`, read and run in PPSSPP;
`src/patches/felyne-fling.ts` checks the code on each disc):

- A frame of a quest that isn't paused is two calls (EU 0x09A6266C,
  0x09A62674): the step, which updates the units and the monsters and ends with
  the HUD's update (hook 0), and then the check of every live attack against
  the units (`game_sub`, EU 0x09C41D78).
- A hunter's attack hits the Comrade (a unit with `+0x1E8` 12, slot 1 of the
  unit table offline) like any other, with no damage. The hit sets its
  `+0x285` to 2 and the unit it came from at `+0x2F4`. Nothing hits a unit
  whose `+0x35E` is counting down, which a Comrade resting in camp holds at 30000.
- The next step, the Comrade picks its reaction (EU 0x09A75CBC): a launch
  (action `+0x299` = 0x22) if its knock-back, the s16 at `+0x458`, is above 0,
  and otherwise, for a hunter's hit, a stagger and a short slide back (action
  0x20). A monster's blow adds to `+0x458`. The launch tumbles it away from
  whatever hit it, and clears `+0x458`.
- So the blob goes ahead of the step's call, where last frame's hit is waiting
  and the Comrade hasn't reacted, and sets `+0x458` to 1 when the hit came from
  a hunter. The HUD's hook is too late: by then the Comrade has staggered.
