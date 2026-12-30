# Blood

## Blue crab blood

`monsterAi.blueCrabBlood` (`src/patches/crab-blood.ts`, static data): the
carapaceons bleed blue. These are the seven the game counts as crabs:
Hermitaur, Daimyo and Plum Daimyo Hermitaur, Ceanataur, Shogun and Terra
Shogun Ceanataur, and Shen Gaoren.

A hit's blood is an effect that keeps its monster's species, and its draws
(EU `0x09C7C134`, `0x09C7C42C`, `0x09C7C618`, `0x09C59508` and two beside
it) ask `colour(_, species)` (EU `0x09C34250`, `game_sub.ovl`) for a row of
the table at EU `0x09CD3388`, 4 bytes a row: red, green, blue.

| Row | RGB        | Species                                                |
| --- | ---------- | ------------------------------------------------------ |
| 0   | 100, 0, 0  | everyone not named below                               |
| 2   | 0, 100, 0  | Vespoids and their Queen, Hornetaurs, Great Thunderbug |
| 6   | 50, 0, 0   | Cephalos and Cephadrome                                |
| 7   | 64, 64, 88 | the seven carapaceons, no one else                     |

So the game already sets crabs apart, but row 7 is so faint a blue-grey
that a hit reads as dust. The patch writes navy, 0, 50, 120, there.

- Other monsters' blood, in the same area or not, comes from their own rows.
- A hunter's own blood is row 0 (the effect keeps no species for a hunter),
  so it stays red, whatever hits them.
- Carving draws no blood.
- One effect takes row 0 by itself (EU `0x09C5FC10`, type 0 of the spawner
  at EU `0x09C5F6E0`). No carapaceon's code (`emXX.ovl`) spawns it, and
  watched on EU it never ran while a Daimyo Hermitaur was hit, died or was
  carved.
- [Monster wounds](monsters.md#monster-wounds) draws its own drops and mark, which the
  same option turns blue on a carapaceon. The mark multiplies the hide, so
  on a red shell it shows as a dark bruise rather than a bright blue.

The patch finds the lookup and the table by their words, on every disc, so a
disc that colours anyone differently is left alone and the report says so.
