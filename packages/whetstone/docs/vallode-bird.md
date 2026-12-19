# Vallode, the bird

`village.bird`: a small bird sits on a fence post in Pokke Village, at the
fence above the cliff, by the plank at its end.
It's Vallode, who makes Whetstone. It sits there, always facing the same way (it
never turns after a hunter), and pecks now and then. It's an NPC as the village's are: with a hunter within 160
units a red arrow turns over it (a small pyramid on its point, as the game
draws over the NPCs a hunter can talk to), and the confirm button (× on EU and
US, ○ on JP and FUComplete, as the game's own menus have it) talks to it, in
the game's own message window typed out a page at a time, with its "Next".
Another press gives the page whole or goes on, and ○ or START leaves. The
hunter holds still while it talks, and the button that closed the talk doesn't
reach the game.

The words are six talks of one to three pages in `blob/village-bird.c`
(`talks`), a different one each time. A page is 21 columns and six lines at
most (the game's window wraps by characters, not words); `~C05` and `~C00`
colour a run as in the rest of the game's text.

## How it's drawn

Nothing in the game's files is changed: the bird is drawn by the blob
(`src/patches/village-bird.ts`, `blob/village-bird.c`), the way
[Pokke Village at night](village.md#pokke-village-at-night) draws its stars and
fireflies:

- Hook 8's call of the scene's draw (found by `prepareSilhouette`: the scene
  `draw(scene)`, the GE list's global and the renderer's) adds a node to the
  tail of layer 5, the solid things that move, while the town hunter's area
  is Pokke Village (`0x8B`). The node's draw writes the GE commands.
- Its call of the town HUD's layer-11 draw (`prepareIntro`, which also gives the
  pad's global) says where the hunter is (`UNIT_X` and `UNIT_Z`), and draws the
  window: while it talks, each frame it calls the EBOOT's
  `show_message(hud, text, progress, kind, flag)` (EU 0x0883095C, found by
  `perks.ts`' signature), the call the town's chat NPCs make (the Guild Hall
  Felyne's greeting). It stores what the HUD's message window shows next:
  `progress` counts the typing in the game's own units (3 a character, 15 on a
  full stop or question mark, -1 for the whole page), `kind` 0 is plain, 1 a
  Yes/No choice, 2 a page with "Next" and 3 shuts the window. A page's cost
  is worked out in the blob the same way to know when it's all typed.
- The pad hook reads the buttons and sets the pad object's lock (`+0x17`) while
  it talks, until every button is up. A shop's or a dialogue's lock (the game's,
  found set) means the talk isn't offered.

What it doesn't do that an NPC does: the NPC camera that closes in on them,
and the hunter turning to face them. The bird is no actor of the village's, so
there's none to hand the talk to; the message window is the game's, the rest
ours.

The bird is the game's own: the songbird that sits on the Hunter's House
windowsill when you walk in, whose meshes are in the effect pack
(`effect/ef_00.pac`, the same on every disc): mesh 28 perched (found by blanking it in a
savestate's RAM: the bird is gone in the House; the green and the brown bird
the House picks between are the one mesh with two textures). Meshes 29 to 31
are its take-off and flight; the blob uses none of them (a flying bird made
from them was tried and dropped). `scripts/bird-mesh.ts` reads it
from an unpacked disc (`--from <data-bin>`, default mhfu-extract's cache) and
writes `blob/bird-mesh.h`, which is committed so a build needs no disc: one
pose of vertex colours with its light baked in, feet at the origin, facing
+z. The blob has no textures, so each vertex takes the colour of the game's
texture where the model's UVs put it, recoloured to a palette (blue back,
cream belly, orange beak and feet: the `recolour` in the script). Run it, then
`pnpm --filter whetstone blob`.

The frame's pose gives it a world matrix: its facing (`REST_X`, `REST_Z`,
never changed), and a tip forward about its feet for a peck, so the feet stay
on the post. While it talks it hops on the spot instead, a couple of units up
and back, level and never below the post (tipping it there dipped its tail
below the fence). A
model unit is 1/32 of a game unit and the bird is drawn 1.5 times the model's
size (`BIRD_SIZE`: about 40 units from the ground to the crown, the hunter
176). By night (`village.night`) its colours, and the arrow's, are dimmed to
150/256. The arrow is a mesh of the blob's own: 16 vertices (a vertex a corner
of each side, so each is one flat colour, and a lighter top), drawn the same
way, turning and bobbing over the bird.

The vertex buffers are in the blob's own memory, written once (and again at
night) through the uncached view, so the GE sees them as they are: 96
vertices and 81 triangles, 12 bytes a vertex, 16-byte
aligned.

## Where it sits

`BIRD_X`, `BIRD_Y`, `BIRD_Z` in `blob/village-bird.c` are Pokke Village's
coordinates, the same on EU, US, JP and FUComplete (`village-night.c`'s
fires and lanterns are placed in them): (9463.6, -622.4, 9972.3), the top of
the post at the end of the plank fence by the cliff. It was placed in the game
itself, on FUComplete: a build with a tuner moved the bird about with the
buttons and snapped it to the hunter standing at the post, and the numbers
were read back from there; the same spot, seen in PPSSPP on the EU disc, is the
same post. There is no ground the blob could look up, so a move has to be
checked the same way. `TALK_RANGE`
(160) is how far from it a hunter is in reach.

The Peddling Granny's big pack walks about the village and can stand between
the camera and the post.

Checked headless on the EU disc (2026-12-18): the bird sits at the fence's
end, the arrow turns over it from within reach, × opens the game's message
window with typed pages and the red Next, the pages go on and the last one
shuts the window, and the hunter is held and let go. Not yet seen on the US, JP or FUComplete discs (the signature matches
the same code, by `perks.ts`).
