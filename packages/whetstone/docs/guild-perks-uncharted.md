# Uncharted perks

Part of [Guild perks](guild-perks.md). Two perks are out at sea, off every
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

| Perk                | Where                                 | Price     | What it does                                       |
| ------------------- | ------------------------------------- | --------- | -------------------------------------------------- |
| Message in a Bottle | North-west of the Guild Hall's island | 20,000 GP | Demondrugs and Armorskins, Mega ones too: 2 higher |
| Smuggler's Cache    | The chart's far south-east corner     | 60,000 GP | Max Potions and Lifepowders: 1 higher              |

Their stacks are the Field Pouch's (`blob/perks-tools-pouch.c`), so they're
for sale where those are found. The editor draws them with a dashed ring and
an "Uncharted" badge, and doesn't ask them to be on land.
