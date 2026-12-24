# Buff timers

`hud.buffTimers` ("Buff timers" in the START menu, on by default): in a
quest, the hunter's active statuses and horn songs take turns in one spot
right of their name, 21 frames each as in the game. Holding L for a third of
a second, as for [Horn songs](hud.md#horn-songs), unfurls them into a row,
which folds back when L is let go.

An icon darkens from the top down as its time runs out, and in its last 10
seconds flashes to full and back, about twice a second, slow enough for Light
sensitivity. One without a timer (Demondrug, Armorskin, poison) stays lit. The
game itself has two spots there, one for statuses and one for songs; other
hunters' and Comrades' plates still do, as their timers aren't all known here.

An icon is full at what its timer last rose to: a timer doesn't say what it
started at, and one used again, longer or shorter, takes the old one's place.
Unfurled, more than 12 icons take turns, a row of 12 for two seconds each.

Attack up from a seed over a Demondrug drains and flashes, then is lit again,
as the Demondrug's part stays. An attack song has an icon of its own beside a
seed's: the two add up.

What the game has (EU addresses; `src/patches/buff-timers.ts` finds the code
on every disc):

- The quest name plate (EBOOT 0x08841AB4) draws one status at a time, 108
  right of the plate (100 on the Japanese disc and FUComplete, a u16 the row
  reads too), from the bits at hunter `+0x424`, then calls `songs`
  (0x088421C4) for one horn song at a time, 12 further right, from the bits at
  `+0x6CC`. Their sprites are two u16 tables by bit (0x0893ABEC and
  0x0893AC08), all 12×16; the last five songs share one, tinted by element.
  Hook 8 takes both calls, and the blob draws the row from the second, which
  is made whether there's a song or not.
- `game_task` sets the status bits each frame (0x09A6E090) and counts the
  timers down (0x09A68EC8), 30 a second:

  | Bit | Icon            | Lit by                                  | Timer                                 |
  | --- | --------------- | --------------------------------------- | ------------------------------------- |
  | 0   | Poison          | `+0x388`                                | none shown                            |
  | 1–3 | Asleep and such | the hunter's action                     | none                                  |
  | 4   | Attack up       | `+0x38A` (Demondrug) + `+0x3D4` (seeds) | `+0x3D6`; Long Sword's glow, `+0x610` |
  | 5   | Defense up      | `+0x38B` (Armorskin) + `+0x3D8` (seeds) | `+0x3DA`                              |
  | 6   | Snowman         | a check of its own (0x09A6E5A8)         | none                                  |
  | 7   | Blue flask      | its timer (Cool Drink)                  | `+0x624`                              |
  | 8   | Red flask       | its timer (Hot Drink)                   | `+0x626`                              |
  | 9   | Brown swirl     | its timer                               | `+0x10FA`                             |
  | 10  | Yellow flask    | its timer (stamina juice)               | `+0x628`                              |
  | 11  | Defense down    | its timer                               | `+0x110E`                             |
  | 12  | Sweating face   | its timer                               | `+0x1112`                             |

  The game reads `+0x3D6`, `+0x3DA`, `+0x624`, `+0x626` and `+0x628` as u16,
  and a Cool or Hot Drink made longer by a perk does pass 32767; the others
  are s16.

- The horn songs' timers are s16 by effect at `+0x6A0`: bits 0 to 4 are
  effects 0 to 4, bits 5 to 18 effects 7 to 20 (0x09A6E2F0).

The drained part is the same sprite drawn at a third of its brightness with the
tinted sprite routine ([Horn songs](hud.md#horn-songs)), and the rest a cut-down
copy of its record over it.
