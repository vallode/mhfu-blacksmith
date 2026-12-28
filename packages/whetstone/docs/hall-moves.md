# Hunters on time

`online.hallMoves` (on, with `online.play`; `src/patches/hall-moves.ts`,
`blob/hall-moves.c`, in the [town bank](code-loader.md#the-town-bank)): in the
hall the others are seen to start, walk and stop about when they do. The
game shows them about 0.7 s late, whatever the ping.

What the game does (EU, `lobby_task`):

- The local hunter's unit sends its place, facing and action every 20 frames,
  packet 10 (0x09AB0A58; the count is at `+0x2A` of the town's object). An
  action that isn't standing or walking is said as it starts, packet 9
  (0x09AB07E8).
- Packet 10's handler (0x09AB0B10) makes the place the unit's target
  (`+0x650`) and starts a glide of 20 frames there (0x088D64E0): a twentieth of
  the way at `+0x660`, the frames left at `+0x670`; over 800 units it's put there.
  0x088D71B8 takes each frame's step.
- The follow code (0x09AAE308, called at 0x09AAAAE8 for every hunter but the
  local one, and again in the frame its action changes) picks the action by how far the
  target is: from standing it walks past 20 and runs past 150; a walk runs past 150
  and stands under 1; a run stops under 1, and walks within 150 when the glide has 19 frames left, the frame after a packet.

So sending more often makes the stop later, not sooner: each packet starts a
glide of 20 frames from where the unit has got to, a twentieth of what's left
each frame, and it only stands within 1 unit of the end.

What the blob does:

- **Packets.** On the [shared socket](online-hall.md#the-features-shared-socket), broadcast to
  the hall, 20 bytes: `MOV1`, the sender's frame (u16), its action (u8: 0 stands, 1 walks, 2 runs, 0xFF
  anything else; the half second in which a hunter sets off on a run, action 3, is said as a walk, since
  others' units have no such step), a pad byte, the way it's heading, or standing the way it faces (u16, and 2 bytes of padding), x and z (f32). Every other frame
  while it walks, as it starts and stops (three times, 2 frames apart), and every
  15 frames standing; an action of the last kind three times, then nothing. The
  game's own packets are sent as ever, so a hunter on an older disc sees what it always did, and
  one of theirs is shown here as it always was.
- **Following.** Hook 8 takes the follow code's call. The unit gets a target at
  the distance that has the game's code pick what the sender's unit does, and then a
  glide of one frame. It goes at the sender's speed about 2 frames
  behind the last place heard: up to twice as fast when further behind, down to 0.6 of it when nearer. It
  never goes past a place that was heard, so it doesn't overrun a stop and
  slide back. Caught up with a hunter who walks on (a packet came late), it's kept half a
  frame further behind from then on, 8 at most, which wears off in a few minutes. A walker not heard
  for 10 frames is taken to have stopped at the last place. A
  standing hunter less than 20 units off is moved without walking, as the game does.
  One whose way is blocked walks for 90 frames, stands for 90, and tries again.
- **The game's.** Sitting down, gestures and anything else in another action, on
  either side, and a hunter not heard for 45 frames, are left to the game's packets.

**Measured** with `hunt party hall-moves`, three hunters, 6 walks and 2 runs, the mean lateness in ms
from start to stop:

| Hunters                      | Start | Following | Stop |
| ---------------------------- | ----- | --------- | ---- |
| One server, the game's own   | 421   | 725       | 954  |
| One server, this             | 61    | 107       | 95   |
| 174 ms apart, the game's own | 585   | 835       | 1095 |
| 174 ms apart, this           | 142   | 190       | 176  |

**Traffic:** 15 packets a second for each other hunter while walking and 2 standing, 20 bytes each and
the relay's 14: what a village hunter sends (`apps/adhoc-server/README.md`, "Traffic").

The server, which is a peer in every hall, gets a copy too and drops it
(`isHallMove`, `apps/adhoc-server/src/hall.ts`): it would otherwise count
against the few link packets a second it takes from a player.
