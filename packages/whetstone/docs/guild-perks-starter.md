# The starter perks

Part of [Guild perks](guild-perks.md) (`guild.perks`): ten perks for a new
hunter's first few quests. Eight stand on the Guild Hall's own island, each
alone round the Hall; Connections and Victory Spoils, the first of the quest
rewards, are on an island of their own north-east of it, with room for more.
Careful Hand leads on to the Field Pouch's Tool Belt.
Each is linked from the Guild Hall, with no gate, but Resilience, which comes
after [Iron Skull](#iron-skull-and-wyvern-skull)
(`blob/perks-starter.c`, Victory Spoils in `blob/perks-spoils.c`, Sprint in
`blob/perks-sprint.c`). The eight in `perks-starter.c` are owned by their bit
in `starter_perks` (alongside Early Delivery), found in the chart by name;
Victory Spoils has `victory_spoils`, and Sprint keeps its own save bit in
`perks_more` (`perk_bit`).

| Perk              | Guild Points | What it does                                                      |
| ----------------- | -----------: | ----------------------------------------------------------------- |
| Guild Provisions  |          300 | 2 more Rations and 2 more First-aid Meds in the supply box        |
| Pack Mule         |          400 | Carrying an egg or ore drains a fifth less stamina                |
| Careful Hand      |          500 | Picks and nets break a quarter less often (about 62% with Sturdy) |
| Efficient Carving |          600 | One more carve from every small monster                           |
| Field Sharpening  |          800 | Sharpening is a quarter faster                                    |
| Connections       |          800 | Quests pay a tenth more zenny                                     |
| Guild Insurance   |        1,000 | The first faint of a quest doesn't cut the reward                 |
| Sprint            |        1,000 | You run faster when not seen by a large monster                   |
| Resilience        |        1,500 | Once a quest, a blow that would kill leaves 1 health              |
| Victory Spoils    |        1,500 | Cleared quests reward the carves left on large monsters           |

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
  rates to 2.5; the animator keeps a rate above 2.0 for its motion, 0x19D
  ([Guild perks](guild-perks.md)).
- Connections raises the reward zenny (quest `+0x14`) a tenth and the faint
  penalty (`+0x18`) by the same share, as the pacts' zenny does. Insurance:
  a frame where the reward drops by more than the penalty did is a faint; the
  first one's cut goes back on the reward when the quest ends with some left,
  so three faints still fail it.
- Resilience is in the hurt code's call Hold the Line takes (`game_sub`, EU
  0x09C43268): damage that would take the last of the health (`+0x2E4`)
  leaves 1. Damage over time doesn't go through it.

## Iron Skull and Wyvern Skull

Two perks west of the Guild Hall for more stun before the hunter is dizzy:
Iron Skull is linked from the Hall and leads on to Wyvern Skull and to
Resilience. Wyvern Skull's 25 replaces Iron Skull's 10; they don't add up.
The Faint skills work as before, Faint Prob Halved's roll at the new mark.

| Perk         | Guild Points | Gate | Dizzy at (the game's is 50) |
| ------------ | -----------: | ---- | --------------------------: |
| Iron Skull   |        3,000 | none |                          60 |
| Wyvern Skull |       25,000 | HR 4 |                          75 |

They're owned by their bit in the save's `stun_perks`. How
(`blob/perks-stun.c`): the stun gauge is the hunter's `+0x440`
([Dizzy](../../mhfu-extract/docs/dizzy.md)), and `game_task` tests it with
`slti reg, reg, 50` in 14 places (`src/patches/perks-stun.ts`). One is the
gate that gets the hunter up quickly after a knockdown (EU 0x09A90DB8),
which the raised threshold covers too. The blob writes the owned threshold
into them each quest frame, and 50 back with neither owned.

## Victory Spoils

Winning is enough: when a quest is cleared, whether by End Quest or the time
running out, every body and severed tail carve still on its large monsters is
rolled and added to the rewards (tagged as bonus rewards), with the game's
picker on the monster's own list, Fortune's better odds and any extra carves
included. Bodies gone before the quest ended count too, including those from
earlier waves of an endless hunt. Shiny drops, the
carves of a living monster and Shen Gaoren's second carve don't, nor do
Treasure Hunting and training school lists. Account Items (Carapaceon Brains,
Piscine Liver), the Guild's for Pokke Points, are left out of the list as it's
rolled, so Fortune's better odds go to its rarest parts. Past the reward
screen's 32 kinds,
the rewards go on the [endless hunts'](quests.md#endless-hunts) grid of smaller
cells, which goes in with the Guild perks even with the endless hunts off; a
lost endless hunt gets none. Without the perk, [Out-of-reach
carves](quests.md#out-of-reach-carves) still pays a body the hunter never came
close enough to carve.

How (`blob/perks-spoils.c`, owned by the save's `victory_spoils`):

- The 20 carve spots are 0x20 bytes each, after the first word of the block
  `register_spot` reads from a global (EU `*0x09A4F060`). A spot is freed by
  writing 0xFFFF over its pointer number alone (EU 0x0886CE10), whether it was
  emptied or its timer ran out, so its count still reads after.
- Fatalis, Lao-Shan Lung, Shen Gaoren and Yama Tsukami register spots from
  their own `emXX.ovl`, past the Trophy perks' hooked calls, so the blob looks
  at the spots every quest frame instead and keeps what a freed or retaken
  slot had left.
- A monster-held carve (Lao-Shan Lung's while it lives, `em07.ovl` EU 0x09D1E7F8,
  and Shen Gaoren's second) takes its count from a byte on the monster; those
  lists are left out of the species table
  (`src/patches/perks-carves-rewards.ts`).

## Sprint

In a quest, holding R with the weapon away while no large monster has spotted
you is a sprint, so there's less reason to fast-forward the emulator to the
monster. It's the game's own dash, played faster: the same lean-forward run,
its rate raised from 2.5 to 3.25 (the motion 1.625 times as fast as the run's),
so the legs keep pace with the ground it covers. That's about 1.25 times the
dash and 1.9 times the run (EU, the first area of a quest, once up to speed:
29.2 a frame, against the dash's 23.7 and the run's 15.3). The moment a
living, uncaptured large monster in your area is engaged with you, or a siege
monster is there, the dash is the game's again, from the next frame. It costs
stamina as the dash does, about 16 a second. Running without R is the game's
run. Town has no dash, so it's left as it is. With the Guild perk Sprinter
([Guild perks](guild-perks.md)) the dash's 3.125 sprints at 4.0625: each 1.3
times as fast.

How (`blob/perks-sprint.c`, `src/patches/perks-sprint.ts`, found per disc
with Sprinter's finder):

- The stick alone runs: group 0's action 1 (also 36, the run straight after
  sheathing) playing `plcom_tbl`'s motion 3 (78 frames, its loop from frame 30) at the rate 2.0. R held is the dash, action 31 (EU 0x09A9E188): the
  same motion, its rate set to 2.5 every frame by four `lui $v0, 0x4020`
  (`+0x3C`, `+0x80`, `+0xAC`, `+0xD8`) and stored at `+0x94` and `+0xD4`,
  and a constant step of 5.0 a frame along the hunter's facing from two
  `lui $v1, 0x40A0` (`+0x1EC`, `+0x22C`). The hunter is in `$s1` throughout.
- Every frame after its first, right after storing its rates, the dash calls
  EU 0x09A6A380 with the hunter in `$a0` and -1 in `$a1` (`+0xE8`), before
  the animator reads them. Hook 8 intercepts that call; when Sprint is owned
  and the dashing hunter is the local hunter (`+0x1E6 == save[0x28]`) with no
  living, uncaptured large monster in their area engaged with them, the blob
  raises both rates by 1.3x.
- The monster manager and species table are the Vitals gauges' externs
  (`perks-vitals.c`), so Sprint is built when both those and the dash's call
  were found.
- `plcom_tbl` has one other run: motion 38 (32 frames, upright with the arms
  pumping), the run from a monster: the dash (31) turns into action 32 (EU
  0x09A9E590) when one is after the hunter (`+0x111C` bit `0x100`) and not
  within 45 degrees of ahead, and back into 70, the dash's code again. 69 is
  32 taken up again, and 34, motion 39, the tired dash, below 76 of stamina.
  Sprint used motion 38 once, on the stick
  run out of a fight; it looks like running away, so it isn't used. Town has
  no dash (the local hunter only walks).
