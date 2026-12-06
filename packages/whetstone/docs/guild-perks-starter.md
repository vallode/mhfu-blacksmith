# The starter perks

Part of [Guild perks](guild-perks.md) (`guild.perks`): eight perks for a new
hunter's first few quests. Seven stand on the Guild Hall's own island, each
alone on a headland of it; Connections, the first of the quest rewards, is on
an island of its own north-east of it, with room for more. Careful Hand, on the
east, leads on to the Field Pouch's Tool Belt.
Each is linked from the Guild Hall, with no gate
(`blob/perks-starter.c`). They're owned by their bit in `starter_perks`, a
field at the end of the save's Whetstone data, found in the chart by name,
as Early Delivery's is.

| Perk              | Guild Points | What it does                                                      |
| ----------------- | -----------: | ----------------------------------------------------------------- |
| Guild Provisions  |          300 | 2 more Rations and 2 more First-aid Meds in the supply box        |
| Pack Mule         |          400 | Carrying an egg or ore drains a fifth less stamina                |
| Careful Hand      |          500 | Picks and nets break a quarter less often (about 62% with Sturdy) |
| Efficient Carving |          600 | One more carve from every small monster                           |
| Field Sharpening  |          800 | Sharpening is a quarter faster                                    |
| Connections       |          800 | Quests pay a tenth more zenny                                     |
| Guild Insurance   |        1,000 | The first faint of a quest doesn't cut the reward                 |
| Resilience        |        1,500 | Once a quest, a blow that would kill leaves 1 health              |

What they go by (EU addresses):

- The supply box hands out the save's copy of the quest's list (`+0x390`, 32
  slots; copied at EU 0x08851078), which Provisions adds to ten frames into
  the quest. A pact's No supply box seals later and takes them too. Early
  Delivery clears the quest's `+0x12D`, the SupplyCond the box waits on
  (EU 0x08869E20 sets it, 0x0886B940 clears it when it's met).
- Pack Mule takes the carry drain's three stamina calls (`game_task`, EU
  0x09A99264, 0x09A9928C, 0x09A9929C, after its Felyne Supercat check) and
  skips one in five. Careful Hand answers the break roll Sturdy Picks takes
  with a success on 2 frames in 8 (Sturdy alone 4, both 5).
- Efficient Carving adds a carve to a body or tail carve spot whose list
  belongs to a small monster (the Trophy perks' spot hook and species
  table). Field Sharpening raises the sharpening action's (97) animation
  rates to 2.5, as Quick Sheathe does the sheathe's.
- Connections raises the reward zenny (quest `+0x14`) a tenth and the faint
  penalty (`+0x18`) by the same share, as the pacts' zenny does. Insurance:
  a frame where the reward drops by more than the penalty did is a faint; the
  first one's cut goes back on the reward when the quest ends with some left,
  so three faints still fail it.
- Resilience is in the hurt code's call Hold the Line takes (`game_sub`, EU
  0x09C43268): damage that would take the last of the health (`+0x2E4`)
  leaves 1. Damage over time doesn't go through it.
