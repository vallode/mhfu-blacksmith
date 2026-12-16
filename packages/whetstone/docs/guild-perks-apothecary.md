# The Apothecary

Part of [Guild perks](guild-perks.md) (`guild.perks`): an island south-east
of the Field Pouch whose perks shorten the flex, the pose the hunter strikes
after drinking something (`blob/perks-apothecary.c`). Its hub links from the
Field Pouch, and two roads run east from it: one for tonics, juices and
cures, one for heals. Each goes from a faster flex to rolling out of it to
none at all. They're owned by their bit in `starter_perks`, after the
starter perks', found in the chart by name as those are.

| Perk          | Guild Points | Gate             | What it does                                                                  |
| ------------- | -----------: | ---------------- | ----------------------------------------------------------------------------- |
| Apothecary    |        8,000 | none             | No flex after a Cool Drink or a Hot Drink                                     |
| Quick Swig    |       10,000 | 40 drinks taken  | The flex after a tonic, juice or cure is a third shorter                      |
| Swig and Roll |       25,000 | 120 drinks taken | × rolls out of the flex after a tonic, juice or cure                          |
| Down in One   |       60,000 | 250 drinks taken | No flex after a tonic, juice or cure                                          |
| Quick Potions |       30,000 | 100 heals taken  | The flex after a heal is a third shorter                                      |
| Potion Roll   |       78,000 | 300 heals taken  | × rolls out of the flex after a heal                                          |
| Bottoms Up    |      300,000 | 600 heals taken  | No flex after a Potion or Mega Potion; its health comes in over a few seconds |

- Tonics: Nutrients, Mega Nutrients, Demondrug, Mega Demondrug, Power Pill,
  Armorskin, Mega Armorskin, Armor Pill, Cool Drink, Hot Drink and
  Psychoserum. Juices: Power Juice, Mega Juice and Energy Drink. Cures:
  Antidote, Immunizer, Herbal Medicine and Antidote Herb. Heals: Potion,
  Mega Potion, Max Potion, Ancient Potion, Herb and First-aid Med.
- Drinks and heals taken are counted from when the disc is played, once per
  flex. Steaks and other food aren't drinks: their pose is the game's.
- The Quick perks stack with Quick Eating: the flex plays half as fast
  again either way.
- Max and Ancient Potions keep Potion Roll's roll out after Bottoms Up.
- Bottoms Up drips the heal in a point every 3 frames (a Potion's 30 over 3
  seconds); a faint or a new quest drops what's left. Only your own heal
  drips: Wide Area's share for hunters nearby still lands at once.

What it goes by (EU addresses; found by signature on every disc):

- Drinking is the sheathed action 0x58 (hunter `+0x298` group 0, `+0x299`
  the action). When its motion ends the local hunter goes to the flex,
  action 0x75 (`game_task` EU 0x09AA4A08). Its first frame calls the item
  effect dispatcher (EU 0x09AAB210) for the item in use (`+0x694`), so the
  effect lands as the flex starts; then it waits for the motion to end
  (130 frames at 2.0) and ends with end(hunter, 0, 4, 0) (EU 0x09A677F8).
  Eating is the same function's mode 1 (action 0x71), left alone.
- The dispatcher call is hooked: the blob makes it, counts the use, and for
  a perk that takes the flex away calls the flex's own end at once. Bottoms
  Up puts the heal back (health `+0x2E4`, red bar `+0x41C`) and adds it a
  point at a time from the quest frame, up to the most health (`+0x41E`).
- Each flex frame asks has_skill(hunter, 0xAD), Quick Eating, and sets both
  playback rates (`+0x94`, `+0xD4`) to 3.4 or 2.0. The call is hooked, and
  the blob rewrites the five words after it (from the quest frame, only
  while they're still the game's) to store its answer as both rates, so it
  answers 2.0, 3.4, or with a Quick perk 3.0 or 5.1.
- The blob tells which code is there by reading it back, but never a word
  that starts a JIT block: the return address of the hooked call does, and
  PPSSPP before 2.0 (its builds before 2026-10-11) writes its own word (an
  emuhack, `0x68xxxxxx`) over the first instruction of every block it has
  compiled. Reading that word left the perks working on a quest's first
  drink only. Its answers with Quick Eating are floats with a low byte of 1
  (3.39998, 5.09998), which the game's code would read as has_skill's 1, so
  no answer is wrong whichever code is there.
- A roll perk does what × does with the weapon sheathed (EU 0x09A9A474):
  with the run held (`+0x49E` at least 0x55) and 75 stamina (`+0x55A`),
  set_state(hunter, 0, 0x1C, 4), else set_state(hunter, 0, 8, 0)
  (EU 0x09A67778).
