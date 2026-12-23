# Monster status

## Sleep holds through a few hits

`monsterAi.sleepGrace` (`src/patches/sleep-grace.ts`, `blob/sleep-grace.c`)
keeps a monster that was put to sleep from being woken by the hits that were
already on their way.

- **Grace:** it sleeps through hits worth a tenth of its most health, after
  defense. The hit that uses the grace up is slept through too; the next one
  wakes it.
- **Those hits do their normal damage**, not the triple a sleeping monster
  takes, so the triple is kept for the hit that wakes it.
- **It ends 4 seconds after the last hit** (120 frames), whatever is left of
  it. From then on sleep is the game's own: any hit wakes the monster, for
  triple damage. So a planned wake-up (bombs, a charged Great Sword) works
  once everyone has stopped, and not while the party is still swinging.
- **Any hit counts as one**, a Comrade's or a Sleep S shot's (no damage) too:
  those start the 4 seconds again but use up none of the grace.
- **A trap that catches it, or a tranquilizer, ends it at once**, as the game
  throws both away during the grace. The game then answers that hit as it does
  on any sleeping monster. A trap that can't catch it (it's immune, or in one already)
  neither ends the grace nor counts as a hit.
- **A killing hit kills.** The game leaves a monster in its grace at 1 health,
  so a hit (with the frame's others) worth all it has left ends the grace first.
- **The first second is the game's own** (30 frames), and stays as it was: a
  trap or a tranquilizer is thrown away then, and a killing hit leaves 1
  health. The grace goes on after it.
- Poison, paralysis, sleep and KO don't build during the grace, as in the
  game's own second of it; [damage numbers](hud.md#damage-numbers) show none.
- Only the sleep status (weapons, shots, knives, drugged meat). A monster
  that goes off to rest wakes as it always did.
- Online, the game that runs the monster runs everyone's hits on it, so it's
  that player's game that needs Whetstone. The others follow the same hits, so
  their damage numbers show the ones slept through at normal damage too.

What the game does (EU `game_task` and `game_sub`, read statically):

- The status (0x09ACC3A0) sets the ailment (`+0x521`) and the state (`+0x3CF`)
  to 2, and the s8 at `+0x4C0` to 30: a grace of one second. A monster resting
  by itself gets only the state, from its AI script (0x09ABD208).
- The hit function (0x09C44958) triples the raw damage in state 2, but not
  while `+0x4C0` is above 0.
- The monster's answer to the frame's hits (0x09AC7908) with `+0x4C0` above 0
  keeps its health at 1 or more, skips the status buildup and gives no
  reaction. Otherwise a hit in state 2 is reaction 0xA, which wakes it
  (0x09AC81A4).
- The blob holds `+0x4C0` at 3 once a quest frame while the grace lasts (the
  monster's update takes one off first, 0x09AC6158), and starts one only as a
  monster falls asleep, with the count up.

Seen headless on EU (quest 10208, a Congalala of 1,260 health put to sleep
through its own sleep meter): with the hunter swinging on it slept through hits worth
about 140 at normal damage and woke at the next; left alone for 7 seconds, the first
hit woke it for 42, three times what the same swing did in the grace.
