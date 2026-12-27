# Away hunters

`online.away` (on, with `online.play`; `src/patches/away.ts`,
`blob/away.c`): a hunter whose player hasn't pressed a button or put the stick
far enough over to walk (40 of its 128 from the middle, so a worn stick's rest
isn't a touch) for 3 minutes (5,400 frames) has their name at half brightness, with two small
z's after it (one on a far hunter's small tag), on their name tag in the
village and the hall, on everyone's screen and their own. The next press ends
it. Only the game's buttons and stick count, so someone typing in PPSSPP's own
chat window goes away too. A quest's name plates don't show it. A hunter whose disc doesn't say it
(an older Whetstone) never shows as away.

- **In the village** a [state](village-ghosts.md) has its heading at half
  length, 64 for 127. Only its direction is drawn, so older discs show the
  hunter as ever and the server passes it on (to a far hunter
  within half a second, as any heading). It isn't a number of its own
  among the gestures: Wave, Cheer, Despair, Frustrtd, Praise, Taunt, Dance,
  Nod Head and Call all go on until a press, so an away hunter may be at one.
- **In the hall**, on the [shared socket](online-hall.md#the-features-shared-socket),
  broadcast to the hall: `WAY1` and a u32, 1 for away and 0 for back. Three times, 10 frames apart,
  when it changes, and every 3 seconds while away, for whoever
  joins. A hunter not heard for 10 seconds is no longer shown as away.
- **Drawing.** Hook 8 takes the tag loop's second print (EU 0x088359B8, JP
  and FUC 0x088359E0), which the village ghosts take too: the name in its
  colour, over the shadow. The printer (its colour byte at `+0x12E`) looks
  the colour up in its own table as the text is drawn (`+0x168`, a word each,
  numbers up to 47); the game fills it to 31, and the dimmed copies go at 36
  to 45. The loop's `$s0` is half the name's width, so the z's, drawn as
  fills, start where it ends.
