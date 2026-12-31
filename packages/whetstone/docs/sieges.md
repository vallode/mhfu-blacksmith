# Sieges

Lao-Shan Lung, Ashen Lao-Shan Lung and Shen Gaoren at the Fortress: how fast
they march, and where they can be slain.

## Siege monsters march faster

**Siege monsters march faster** (`monsterAi.siegeMarch`,
`src/patches/siege-march.ts` and `blob/siege-march.c`) has them walk through
the Fortress twice as fast while no hunter is in their area, so there's less
waiting for one to come. It's blob code, on every quest frame, and goes in
without the START menu entry, which doesn't switch it.

- With a hunter in its area, its pace is the game's, so a fight doesn't
  change. Any hunter of the party counts, and a Felyne Comrade.
- It's never faster in the last area (12), where it attacks the Fortress.
- On the Town, Shen Gaoren keeps to one area, so nothing changes there. Yama
  Tsukami isn't one of them: it doesn't walk a path.

What the game does (EU, watched in headless PPSSPP):

- The monster walks stages 14 (where the hunters start; Base Camp is 10), 30, 28, 11 and 12 in turn,
  whether anyone is there or not, at the pace of its walking animation. That
  is quickened by the monster's own speed bonus (`+0x769`, percent), as any
  monster's animations are ([Elite monsters](monsters.md#elite-monsters)).
  Some of Shen Gaoren's moves on the way last as long as before.
- Each frame it moves the animation on by its speed, and looks for the
  moments of the move (footsteps, the move's next step; `FRAME_AT`, EU
  0x08864348) in a window as wide as that speed. A raised bonus alone makes
  the next step longer than the window, so moments are lost. So the blob also
  moves the animation back by the difference (`blob/monster-pace.h`), and in
  the first frames of a motion, with no room to go back, waits.
  Every check of that kind, logged over a whole march each: none lost and none
  twice for Lao-Shan Lung (6,074 moments) and Shen Gaoren (5,084); with the
  bonus alone, Lao-Shan Lung lost one at the start of 14 of its walks.
  (Logged before 2026-12-31, when each motion's first step went back to the
  game's own speed; Lao-Shan Lung's times below are the same since.)
  As a hunter comes in the bonus alone is put back: none can be lost, but one
  in the last step may come twice.
- The quest fails if the Fortress falls or the 35 minutes run out.

Times into the quest each area is reached, with nobody fighting it, one run
of each with the option off and on (Ashen Lao-Shan Lung, only run with it
on, matched Lao-Shan Lung):

| Area | Lao-Shan Lung | faster | Shen Gaoren | faster |
| ---- | ------------: | -----: | ----------: | -----: |
| 30   |          2:46 |   2:46 |        1:46 |   1:46 |
| 28   |          9:59 |   6:29 |        9:42 |   6:53 |
| 11   |         15:32 |   9:16 |       17:19 |  11:41 |
| 12   |         23:48 |  13:30 |       25:42 |  16:55 |

The hunter stayed where the quest starts, in the monster's first area, which
is why that stretch is no faster; with them elsewhere Lao-Shan Lung is
through it by 1:36.

Left alone, the Fortress stands for about 20 minutes against Lao-Shan Lung
and 14 against Shen Gaoren. At the game's pace the time runs out first; with
this, one nobody fights can bring it down. Not yet tried: online, a real PSP,
and the US, JP and FUComplete discs in game.

## Slain anywhere

Every disc has this; it isn't an option (`src/patches/siege-cap.ts`, a patch
of `game_task` with no blob code).

In the game, a hit that leaves Lao-Shan Lung, Ashen Lao-Shan Lung or Shen
Gaoren under 1000 health outside the Fortress's last area (12) puts it back
to 1000, so none can be slain before it gets there. The checks are in the
monsters' answer to a hit, one for Lao-Shan Lung and Ashen (EU 0x09AC7E78) and
one for Shen Gaoren (0x09AC7EF4), whose own goes by the map too: on the Town
it never applied. The patch takes both out, so they can be slain in any area.

FUComplete has the same as a setting, "Lao/Shen cap removal", off as it
ships. It clears the same words as they load, so on its disc the two agree
(`FUC_SIEGE_CAPS`, `src/patches/fucomplete.ts`).

Checked on EU in headless PPSSPP, with the monster's health set to 20 and a
hunter's own hits: Lao-Shan Lung and Shen Gaoren fall in areas 14 and 30, the
quest is cleared and their bodies can be carved. With the game's words put
back, the same hits leave Lao-Shan Lung at 1000.
